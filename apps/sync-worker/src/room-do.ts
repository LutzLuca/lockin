import { DurableObject } from "cloudflare:workers";
import {
  CreateRoomRequestSchema,
  JoinRoomRequestSchema,
  MAX_WS_PAYLOAD_BYTES,
  MemberLobbyReadinessSchema,
  SYNC_PROTOCOL_VERSION,
  SyncClientMessageSchema,
  type MemberLobbyReadiness,
  type MemberLobbyState,
  type MemberPresence,
  type MemberTelemetry,
  type RoomJoinResponse,
  type SyncClientMessage,
  type SyncServerMessage,
} from "@lockin/domain";
import { Result, Schema } from "effect";
import { hashMemberToken, jsonResponse, verifyPresetPayloadChecksum } from "./room-code.ts";
import {
  RoomEngine,
  type RoomEngineResult,
  type RoomMutationSuccess,
  type SqlBinding,
  type SqlStorageLike,
} from "./room-storage.ts";

const MAX_PENDING_UNAUTH_SOCKETS = 32;
const UNAUTH_SOCKET_TIMEOUT_MS = 10_000;

interface SocketAttachment {
  readonly authenticated: boolean;
  readonly memberId: string | null;
  readonly connectedAtMs: number;
  readonly lobbyReadiness: MemberLobbyReadiness | null;
  readonly lobbyReadyRevision: number | null;
}

const SocketAttachmentSchema = Schema.Struct({
  authenticated: Schema.Boolean,
  memberId: Schema.NullOr(Schema.String),
  connectedAtMs: Schema.Number,
  lobbyReadiness: Schema.NullOr(MemberLobbyReadinessSchema),
  lobbyReadyRevision: Schema.NullOr(Schema.Number),
});

const decodeCreateRoomRequest = Schema.decodeUnknownSync(CreateRoomRequestSchema);
const decodeJoinRoomRequest = Schema.decodeUnknownSync(JoinRoomRequestSchema);
const decodeUnknownJson = Schema.decodeUnknownResult(Schema.fromJsonString(Schema.Unknown));
const decodeClientMessage = Schema.decodeUnknownResult(SyncClientMessageSchema);
const decodeAttachment = Schema.decodeUnknownSync(SocketAttachmentSchema);

const textEncoder = new TextEncoder();

function createDoSqlAdapter(storage: DurableObjectStorage): SqlStorageLike {
  return {
    exec(query: string, ...bindings: readonly SqlBinding[]): readonly Record<string, unknown>[] {
      return storage.sql.exec(query, ...bindings).toArray();
    },
    iterate(query: string, ...bindings: readonly SqlBinding[]): Iterable<Record<string, unknown>> {
      return storage.sql.exec(query, ...bindings);
    },
    transactionSync<T>(fn: () => T): T {
      return storage.transactionSync(fn);
    },
  };
}

function readSocketAttachment(ws: WebSocket): SocketAttachment | null {
  try {
    const raw: unknown = ws.deserializeAttachment();
    return raw === null || raw === undefined ? null : decodeAttachment(raw);
  } catch {
    return null;
  }
}

async function parseProtocolRequest<T>(
  request: Request,
  decode: (raw: unknown) => T,
  actionLabel: string,
): Promise<
  { readonly ok: true; readonly data: T } | { readonly ok: false; readonly response: Response }
> {
  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return {
      ok: false,
      response: jsonResponse({ code: "invalid_message", message: "Invalid JSON body." }, 400),
    };
  }
  if (
    typeof rawBody === "object" &&
    rawBody !== null &&
    "protocolVersion" in rawBody &&
    rawBody.protocolVersion !== SYNC_PROTOCOL_VERSION
  ) {
    return {
      ok: false,
      response: jsonResponse(
        {
          code: "protocol_mismatch",
          message: `Sync protocol mismatch (server v${SYNC_PROTOCOL_VERSION}). Update Lockin to ${actionLabel} this room.`,
        },
        426,
      ),
    };
  }
  try {
    return { ok: true, data: decode(rawBody) };
  } catch {
    return {
      ok: false,
      response: jsonResponse(
        { code: "invalid_message", message: `Invalid ${actionLabel} payload.` },
        400,
      ),
    };
  }
}

export class SoulLinkRoom extends DurableObject<unknown> {
  readonly #engine: RoomEngine;
  readonly #telemetryByMember = new Map<string, MemberTelemetry>();
  readonly #lobbyStateByMember = new Map<string, MemberLobbyState>();
  #hibernationRecoveryPending = true;

  constructor(ctx: DurableObjectState, env: unknown) {
    super(ctx, env);
    this.#engine = new RoomEngine(createDoSqlAdapter(ctx.storage));
  }

  #send(ws: WebSocket, message: SyncServerMessage): void {
    try {
      ws.send(JSON.stringify(message));
    } catch {
      // Closed or broken socket; close handler cleans up presence.
    }
  }

  #getAuthenticatedSockets(): {
    readonly ws: WebSocket;
    readonly memberId: string;
    readonly att: SocketAttachment;
  }[] {
    const result: {
      readonly ws: WebSocket;
      readonly memberId: string;
      readonly att: SocketAttachment;
    }[] = [];
    for (const ws of this.ctx.getWebSockets()) {
      if (ws.readyState !== WebSocket.OPEN) continue;
      const att = readSocketAttachment(ws);
      if (att?.authenticated && att.memberId) {
        result.push({ ws, memberId: att.memberId, att });
      }
    }
    return result;
  }

  #triggerHibernationRecovery(excludeWs?: WebSocket): void {
    if (!this.#hibernationRecoveryPending) return;
    this.#hibernationRecoveryPending = false;
    if (this.#getAuthenticatedSockets().some((entry) => entry.ws !== excludeWs)) {
      this.#broadcastAuthenticated({ type: "presence_request" }, excludeWs);
    }
  }

  #broadcastAuthenticated(message: SyncServerMessage, excludeWs?: WebSocket): void {
    const encoded = JSON.stringify(message);
    for (const { ws } of this.#getAuthenticatedSockets()) {
      if (ws === excludeWs) continue;
      try {
        ws.send(encoded);
      } catch {
        // Ignore stale socket write errors.
      }
    }
  }

  #collectPresences(excludeRequestWs?: WebSocket): MemberPresence[] {
    this.#triggerHibernationRecovery(excludeRequestWs);
    const connectedMembers = new Set(this.#getAuthenticatedSockets().map((e) => e.memberId));
    const snapshot = this.#engine.getSnapshot();
    if (!snapshot) return [];
    return snapshot.members
      .filter((m) => m.leftAtMs === null)
      .map((m) => {
        const connected = connectedMembers.has(m.memberId);
        return {
          memberId: m.memberId,
          connected,
          telemetry: connected ? (this.#telemetryByMember.get(m.memberId) ?? null) : null,
          lobbyState: connected ? (this.#lobbyStateByMember.get(m.memberId) ?? null) : null,
        };
      });
  }

  #sweepPendingUnauthSockets(nowMs: number): {
    readonly pendingCount: number;
    readonly nextExpiryMs: number | null;
  } {
    let pendingCount = 0;
    let nextExpiryMs: number | null = null;
    for (const ws of this.ctx.getWebSockets()) {
      const att = readSocketAttachment(ws);
      if (att?.authenticated) continue;
      const expiresAtMs = (att?.connectedAtMs ?? 0) + UNAUTH_SOCKET_TIMEOUT_MS;
      if (nowMs >= expiresAtMs) {
        try {
          ws.close(4001, "Authentication timeout");
        } catch {
          // Already closed.
        }
      } else {
        pendingCount += 1;
        nextExpiryMs = nextExpiryMs === null ? expiresAtMs : Math.min(nextExpiryMs, expiresAtMs);
      }
    }
    return { pendingCount, nextExpiryMs };
  }

  async #scheduleUnauthSweepAlarm(nextExpiryMs: number | null): Promise<void> {
    if (nextExpiryMs === null) return;
    const currentAlarm = await this.ctx.storage.getAlarm();
    if (currentAlarm === null || nextExpiryMs < currentAlarm) {
      await this.ctx.storage.setAlarm(nextExpiryMs);
    }
  }

  override async alarm(): Promise<void> {
    this.#triggerHibernationRecovery();
    const { nextExpiryMs } = this.#sweepPendingUnauthSockets(Date.now());
    await this.#scheduleUnauthSweepAlarm(nextExpiryMs);
  }

  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === "POST" && url.pathname === "/internal/create") {
      const roomCode = url.searchParams.get("roomCode");
      if (!roomCode) {
        return jsonResponse({ code: "invalid_message", message: "Missing roomCode." }, 400);
      }
      const parsed = await parseProtocolRequest(request, decodeCreateRoomRequest, "create");
      if (!parsed.ok) return parsed.response;
      const result = this.#engine.initRoom({
        roomCode,
        requestId: parsed.data.requestId,
        roomName: parsed.data.roomName,
        displayName: parsed.data.displayName,
        memberId: parsed.data.memberId,
        tokenHash: await hashMemberToken(parsed.data.memberToken),
        rules: parsed.data.rules,
        nowMs: Date.now(),
      });
      if (!result.ok) {
        return jsonResponse(
          { code: result.code, message: result.message },
          result.code === "conflict" ? 409 : 400,
        );
      }
      return jsonResponse(
        {
          protocolVersion: SYNC_PROTOCOL_VERSION,
          room: result.room,
          members: result.members,
          bindings: result.bindings,
          memberId: parsed.data.memberId,
          headServerSeq: result.headServerSeq,
        } satisfies RoomJoinResponse,
        result.created ? 201 : 200,
      );
    }

    if (request.method === "POST" && url.pathname === "/internal/join") {
      const parsed = await parseProtocolRequest(request, decodeJoinRoomRequest, "join");
      if (!parsed.ok) return parsed.response;
      const result = this.#engine.joinRoom({
        displayName: parsed.data.displayName,
        memberId: parsed.data.memberId,
        tokenHash: await hashMemberToken(parsed.data.memberToken),
        nowMs: Date.now(),
      });
      if (!result.ok) {
        const status =
          result.code === "room_not_found"
            ? 404
            : result.code === "unauthorized"
              ? 401
              : result.code === "room_full" || result.code === "invalid_phase"
                ? 409
                : 400;
        return jsonResponse({ code: result.code, message: result.message }, status);
      }
      if (result.appendedEntries.length > 0) {
        this.#broadcastAuthenticated({
          type: "room_state",
          room: result.room,
          members: result.members,
          bindings: result.bindings,
        });
        this.#broadcastAuthenticated({ type: "log_entries", entries: result.appendedEntries });
      }
      return jsonResponse(
        {
          protocolVersion: SYNC_PROTOCOL_VERSION,
          room: result.room,
          members: result.members,
          bindings: result.bindings,
          memberId: parsed.data.memberId,
          headServerSeq: result.headServerSeq,
        } satisfies RoomJoinResponse,
        200,
      );
    }

    if (request.method === "GET" && url.pathname === "/internal/ws") {
      if (!this.#engine.isInitialized()) {
        return jsonResponse({ code: "room_not_found", message: "Room not found." }, 404);
      }
      if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") {
        return jsonResponse(
          { code: "invalid_message", message: "Expected WebSocket upgrade." },
          426,
        );
      }
      const nowMs = Date.now();
      const { pendingCount } = this.#sweepPendingUnauthSockets(nowMs);
      if (pendingCount >= MAX_PENDING_UNAUTH_SOCKETS) {
        return jsonResponse(
          { code: "payload_too_large", message: "Too many pending unauthenticated connections." },
          429,
        );
      }
      const pair = new WebSocketPair();
      const clientWs = pair[0];
      const serverWs = pair[1];
      this.ctx.acceptWebSocket(serverWs);
      serverWs.serializeAttachment({
        authenticated: false,
        memberId: null,
        connectedAtMs: nowMs,
        lobbyReadiness: null,
        lobbyReadyRevision: null,
      } satisfies SocketAttachment);
      await this.#scheduleUnauthSweepAlarm(nowMs + UNAUTH_SOCKET_TIMEOUT_MS);
      return new Response(null, { status: 101, webSocket: clientWs });
    }

    return jsonResponse({ code: "room_not_found", message: "Not found." }, 404);
  }

  #dispatchMutationResult(
    ws: WebSocket,
    entryId: string,
    res: RoomEngineResult<RoomMutationSuccess>,
    triggerPresenceRequestOnNotReady: boolean,
  ): void {
    if (!res.ok) {
      if (triggerPresenceRequestOnNotReady && res.code === "not_ready") {
        this.#broadcastAuthenticated({ type: "presence_request" });
      }
      this.#send(ws, {
        type: "error",
        code: res.code,
        message: res.message,
        entryId,
        ...(res.currentSetupRevision !== undefined
          ? { currentSetupRevision: res.currentSetupRevision }
          : {}),
        ...(res.currentActiveRunNumber !== undefined
          ? { currentActiveRunNumber: res.currentActiveRunNumber }
          : {}),
      });
      return;
    }

    const effect = res.membershipEffect;
    if (effect) {
      const affectedMemberId = effect.kind === "kicked" ? effect.targetMemberId : effect.memberId;
      // Leave acknowledges the sender BEFORE closing their sockets; kick broadcasts first then acks host.
      if (effect.kind === "left") {
        this.#send(ws, { type: "mutation_ack", entryId, serverSeq: res.serverSeq });
      }
      this.#telemetryByMember.delete(affectedMemberId);
      this.#lobbyStateByMember.delete(affectedMemberId);

      const affectedSockets: WebSocket[] = [];
      const otherSockets: WebSocket[] = [];
      for (const entry of this.#getAuthenticatedSockets()) {
        if (entry.memberId === affectedMemberId) affectedSockets.push(entry.ws);
        else otherSockets.push(entry.ws);
      }

      if (!res.duplicate) {
        const outgoing: string[] = [];
        if (res.snapshot) {
          outgoing.push(
            JSON.stringify({
              type: "room_state",
              room: res.snapshot.room,
              members: res.snapshot.members,
              bindings: res.snapshot.bindings,
            } satisfies SyncServerMessage),
          );
        }
        if (res.entries.length > 0) {
          outgoing.push(
            JSON.stringify({
              type: "log_entries",
              entries: res.entries,
            } satisfies SyncServerMessage),
          );
        }
        outgoing.push(
          JSON.stringify({
            type: "presence_broadcast",
            presence: {
              memberId: affectedMemberId,
              connected: false,
              telemetry: null,
              lobbyState: null,
            },
          } satisfies SyncServerMessage),
        );
        const lobbyClosed = effect.kind === "left" && effect.lobbyClosed;
        for (const other of otherSockets) {
          try {
            for (const payload of outgoing) other.send(payload);
            if (lobbyClosed) other.close(4004, "Lobby closed by host");
          } catch {
            // Ignore closed sockets.
          }
        }
        if (lobbyClosed) {
          this.#telemetryByMember.clear();
          this.#lobbyStateByMember.clear();
        }
        if (effect.kind === "kicked") {
          const kickedErr = JSON.stringify({
            type: "error",
            code: "unauthorized",
            message: "You were kicked from the room by the host.",
          } satisfies SyncServerMessage);
          for (const targetWs of affectedSockets) {
            try {
              targetWs.send(kickedErr);
              targetWs.close(4003, "Kicked by host");
            } catch {
              // Already closed.
            }
          }
        }
      }

      if (effect.kind === "left") {
        for (const memberWs of affectedSockets) {
          try {
            memberWs.close(4003, "Left room");
          } catch {
            // Already closed.
          }
        }
      } else {
        this.#send(ws, { type: "mutation_ack", entryId, serverSeq: res.serverSeq });
      }
      return;
    }

    if (!res.duplicate) {
      if (res.snapshot) {
        this.#broadcastAuthenticated({
          type: "room_state",
          room: res.snapshot.room,
          members: res.snapshot.members,
          bindings: res.snapshot.bindings,
        });
      }
      if (res.entries.length > 0) {
        this.#broadcastAuthenticated({ type: "log_entries", entries: res.entries });
      }
    }
    this.#send(ws, { type: "mutation_ack", entryId, serverSeq: res.serverSeq });
  }

  override async webSocketMessage(ws: WebSocket, rawMessage: string | ArrayBuffer): Promise<void> {
    const byteLength =
      typeof rawMessage === "string"
        ? textEncoder.encode(rawMessage).byteLength
        : rawMessage.byteLength;
    if (byteLength > MAX_WS_PAYLOAD_BYTES) {
      this.#send(ws, {
        type: "error",
        code: "payload_too_large",
        message: "WebSocket frame exceeds maximum allowed size.",
      });
      return;
    }

    const text = typeof rawMessage === "string" ? rawMessage : new TextDecoder().decode(rawMessage);
    const parsedJson = decodeUnknownJson(text);
    if (Result.isFailure(parsedJson)) {
      this.#send(ws, {
        type: "error",
        code: "invalid_message",
        message: "Malformed JSON message.",
      });
      return;
    }

    const decodedMessage = decodeClientMessage(parsedJson.success);
    if (Result.isFailure(decodedMessage)) {
      const rawObj = parsedJson.success;
      if (
        typeof rawObj === "object" &&
        rawObj !== null &&
        "type" in rawObj &&
        rawObj.type === "hello" &&
        "protocolVersion" in rawObj &&
        rawObj.protocolVersion !== SYNC_PROTOCOL_VERSION
      ) {
        this.#send(ws, {
          type: "error",
          code: "protocol_mismatch",
          message: `Sync protocol mismatch (server v${SYNC_PROTOCOL_VERSION}). Update Lockin to connect to this room.`,
        });
        ws.close(4002, "Protocol mismatch");
        return;
      }
      this.#send(ws, {
        type: "error",
        code: "invalid_message",
        message: "Message failed schema validation.",
      });
      return;
    }

    const message: SyncClientMessage = decodedMessage.success;
    const att = readSocketAttachment(ws);
    const nowMs = Date.now();

    if (!att?.authenticated || !att.memberId) {
      if (message.type !== "hello") {
        this.#send(ws, {
          type: "error",
          code: "unauthorized",
          message: "Authenticate with hello before sending room messages.",
        });
        ws.close(4001, "Authentication required");
        return;
      }
      if (att && nowMs - att.connectedAtMs > UNAUTH_SOCKET_TIMEOUT_MS) {
        ws.close(4001, "Authentication timeout");
        return;
      }
      const member = this.#engine.authenticateMember(
        message.memberId,
        await hashMemberToken(message.memberToken),
      );
      if (!member) {
        this.#send(ws, {
          type: "error",
          code: "unauthorized",
          message: "Invalid room member credentials.",
        });
        ws.close(4001, "Unauthorized");
        return;
      }

      const wasConnected = this.#getAuthenticatedSockets().some(
        (entry) => entry.memberId === member.memberId,
      );
      ws.serializeAttachment({
        authenticated: true,
        memberId: member.memberId,
        connectedAtMs: att?.connectedAtMs ?? nowMs,
        lobbyReadiness: null,
        lobbyReadyRevision: null,
      } satisfies SocketAttachment);

      const snapshot = this.#engine.getSnapshot();
      if (!snapshot) {
        ws.close(4004, "Room not found");
        return;
      }
      const page = this.#engine.readLogPage(message.sinceServerSeq);
      this.#send(ws, {
        type: "welcome",
        protocolVersion: SYNC_PROTOCOL_VERSION,
        room: snapshot.room,
        members: snapshot.members,
        bindings: snapshot.bindings,
        headServerSeq: page.headServerSeq,
        entries: page.entries,
        hasMore: page.hasMore,
        nextSinceServerSeq: page.nextSinceServerSeq,
        presences: this.#collectPresences(ws),
      });

      if (snapshot.room.phase === "closed") {
        ws.close(4004, "Lobby closed by host");
        return;
      }
      if (!wasConnected) {
        this.#broadcastAuthenticated(
          {
            type: "presence_broadcast",
            presence: {
              memberId: member.memberId,
              connected: true,
              telemetry: this.#telemetryByMember.get(member.memberId) ?? null,
              lobbyState: this.#lobbyStateByMember.get(member.memberId) ?? null,
            },
          },
          ws,
        );
      }
      return;
    }

    const senderMemberId = att.memberId;
    this.#triggerHibernationRecovery();
    if (!this.#engine.isMemberActive(senderMemberId)) {
      this.#send(ws, {
        type: "error",
        code: "unauthorized",
        message: "Member is no longer active in this room.",
      });
      ws.close(4003, "Member inactive");
      return;
    }

    switch (message.type) {
      case "hello":
        this.#send(ws, {
          type: "error",
          code: "invalid_message",
          message: "Socket is already authenticated.",
        });
        return;

      case "ping":
        this.#send(ws, { type: "pong", atMs: message.atMs });
        return;

      case "sync_pull": {
        const page = this.#engine.readLogPage(message.sinceServerSeq);
        this.#send(ws, { type: "sync_page", ...page });
        return;
      }

      case "presence_update": {
        if (message.telemetry === null) this.#telemetryByMember.delete(senderMemberId);
        else this.#telemetryByMember.set(senderMemberId, message.telemetry);
        if (message.lobbyState === null) this.#lobbyStateByMember.delete(senderMemberId);
        else this.#lobbyStateByMember.set(senderMemberId, message.lobbyState);
        // Persist lobby readiness on the socket attachment so DO hibernation preserves it.
        ws.serializeAttachment({
          authenticated: true,
          memberId: senderMemberId,
          connectedAtMs: att.connectedAtMs,
          lobbyReadiness: message.lobbyState?.readiness ?? null,
          lobbyReadyRevision: message.lobbyState?.readySetupRevision ?? null,
        } satisfies SocketAttachment);
        this.#broadcastAuthenticated(
          {
            type: "presence_broadcast",
            presence: {
              memberId: senderMemberId,
              connected: true,
              telemetry: message.telemetry,
              lobbyState: message.lobbyState,
            },
          },
          ws,
        );
        return;
      }

      case "mutate": {
        let verifiedPresetSha256: string | undefined;
        let verifiedReadyMemberIds: string[] | undefined;

        if (message.mutation.action === "update_setup" && message.mutation.preset !== null) {
          const check = await verifyPresetPayloadChecksum(message.mutation.preset);
          if (!check.ok) {
            this.#send(ws, {
              type: "error",
              code: check.code,
              message: check.message,
              entryId: message.entryId,
            });
            return;
          }
          verifiedPresetSha256 = check.sha256;
        } else if (message.mutation.action === "promote_room") {
          const rev = message.mutation.expectedSetupRevision;
          const readyMembers = new Set<string>();
          for (const { memberId, att: sockAtt } of this.#getAuthenticatedSockets()) {
            const memLobby = this.#lobbyStateByMember.get(memberId);
            const ready =
              memLobby !== undefined
                ? memLobby.readiness === "ready" && memLobby.readySetupRevision === rev
                : sockAtt.lobbyReadiness === "ready" && sockAtt.lobbyReadyRevision === rev;
            if (ready) readyMembers.add(memberId);
          }
          verifiedReadyMemberIds = [...readyMembers];
        }

        const res = this.#engine.applyMutation({
          entryId: message.entryId,
          memberId: senderMemberId,
          mutation: message.mutation,
          ...(verifiedPresetSha256 !== undefined ? { verifiedPresetSha256 } : {}),
          ...(verifiedReadyMemberIds !== undefined ? { verifiedReadyMemberIds } : {}),
          nowMs,
        });
        this.#dispatchMutationResult(
          ws,
          message.entryId,
          res,
          message.mutation.action === "promote_room",
        );
        return;
      }

      case "push_events": {
        const res = this.#engine.pushEvents({
          memberId: senderMemberId,
          runNumber: message.runNumber,
          attemptId: message.attemptId,
          events: message.events,
          nowMs,
        });
        if (!res.ok) {
          this.#send(ws, {
            type: "error",
            code: res.code,
            message: res.message,
            ...(res.expectedClientSeq !== undefined
              ? { expectedClientSeq: res.expectedClientSeq }
              : {}),
          });
          return;
        }
        this.#send(ws, {
          type: "push_events_ack",
          runNumber: message.runNumber,
          attemptId: message.attemptId,
          ackedClientSeq: res.ackedClientSeq,
          results: res.results,
        });
        if (res.newlyAppended.length > 0) {
          this.#broadcastAuthenticated({ type: "log_entries", entries: res.newlyAppended });
        }
        return;
      }
    }
  }

  #handleSocketClosed(ws: WebSocket): void {
    const att = readSocketAttachment(ws);
    if (!att?.authenticated || !att.memberId) return;
    const memberId = att.memberId;
    if (
      !this.#getAuthenticatedSockets().some(
        (entry) => entry.ws !== ws && entry.memberId === memberId,
      )
    ) {
      this.#telemetryByMember.delete(memberId);
      this.#lobbyStateByMember.delete(memberId);
      this.#broadcastAuthenticated(
        {
          type: "presence_broadcast",
          presence: { memberId, connected: false, telemetry: null, lobbyState: null },
        },
        ws,
      );
    }
  }

  override webSocketClose(ws: WebSocket, code: number, reason: string): void {
    try {
      ws.close(code, reason);
    } catch {
      // Already closed.
    }
    this.#handleSocketClosed(ws);
  }

  override webSocketError(ws: WebSocket): void {
    this.#handleSocketClosed(ws);
  }
}
