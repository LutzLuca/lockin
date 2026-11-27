import { DurableObject } from "cloudflare:workers";
import {
  CreateRoomRequestSchema,
  JoinRoomRequestSchema,
  MAX_WS_PAYLOAD_BYTES,
  SYNC_PROTOCOL_VERSION,
  SyncClientMessageSchema,
  type MemberPresence,
  type MemberTelemetry,
  type RoomJoinResponse,
  type SyncClientMessage,
  type SyncServerMessage,
} from "@lockin/domain";
import { Schema } from "effect";
import { hashMemberToken } from "./room-code.ts";
import { RoomEngine, type SqlBinding, type SqlStorageLike } from "./room-storage.ts";

const MAX_PENDING_UNAUTH_SOCKETS = 32;
const UNAUTH_SOCKET_TIMEOUT_MS = 10_000;

interface SocketAttachment {
  readonly authenticated: boolean;
  readonly memberId: string | null;
  readonly connectedAtMs: number;
}

const SocketAttachmentSchema = Schema.Struct({
  authenticated: Schema.Boolean,
  memberId: Schema.NullOr(Schema.String),
  connectedAtMs: Schema.Number,
});

const decodeCreateRoomRequest = Schema.decodeUnknownSync(CreateRoomRequestSchema);
const decodeJoinRoomRequest = Schema.decodeUnknownSync(JoinRoomRequestSchema);
const decodeClientMessage = Schema.decodeUnknownSync(SyncClientMessageSchema);
const decodeAttachment = Schema.decodeUnknownSync(SocketAttachmentSchema);

const textEncoder = new TextEncoder();

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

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
    if (raw === null || raw === undefined) return null;
    return decodeAttachment(raw);
  } catch {
    return null;
  }
}

export class SoulLinkRoom extends DurableObject<unknown> {
  readonly #engine: RoomEngine;
  readonly #telemetryByMember = new Map<string, MemberTelemetry>();
  #hibernationRecoveryPending = true;

  constructor(ctx: DurableObjectState, env: unknown) {
    super(ctx, env);
    this.#engine = new RoomEngine(createDoSqlAdapter(ctx.storage));
  }

  #send(ws: WebSocket, message: SyncServerMessage): void {
    try {
      ws.send(JSON.stringify(message));
    } catch {
      // Closed or broken socket; close handler will clean up presence.
    }
  }

  #getAuthenticatedSockets(): { readonly ws: WebSocket; readonly memberId: string }[] {
    const result: { readonly ws: WebSocket; readonly memberId: string }[] = [];
    for (const ws of this.ctx.getWebSockets()) {
      if (ws.readyState !== WebSocket.OPEN) continue;
      const att = readSocketAttachment(ws);
      if (att?.authenticated && att.memberId) {
        result.push({ ws, memberId: att.memberId });
      }
    }
    return result;
  }

  #triggerHibernationRecovery(excludeWs?: WebSocket): void {
    if (!this.#hibernationRecoveryPending) return;
    this.#hibernationRecoveryPending = false;
    const otherOpen = this.#getAuthenticatedSockets().some((entry) => entry.ws !== excludeWs);
    if (otherOpen) {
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
    const connectedMembers = new Set<string>();
    for (const { memberId } of this.#getAuthenticatedSockets()) {
      connectedMembers.add(memberId);
    }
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
      const connectedAtMs = att?.connectedAtMs ?? 0;
      const expiresAtMs = connectedAtMs + UNAUTH_SOCKET_TIMEOUT_MS;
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
      let rawBody: unknown;
      try {
        rawBody = await request.json();
      } catch {
        return jsonResponse({ code: "invalid_message", message: "Invalid JSON body." }, 400);
      }
      let parsed: Schema.Schema.Type<typeof CreateRoomRequestSchema>;
      try {
        parsed = decodeCreateRoomRequest(rawBody);
      } catch {
        return jsonResponse({ code: "invalid_message", message: "Invalid create payload." }, 400);
      }
      const tokenHash = await hashMemberToken(parsed.memberToken);
      const result = this.#engine.initRoom({
        roomCode,
        requestId: parsed.requestId,
        roomName: parsed.roomName,
        displayName: parsed.displayName,
        memberId: parsed.memberId,
        tokenHash,
        ...(parsed.rules !== undefined ? { rules: parsed.rules } : {}),
        ...(parsed.boundAttemptId !== undefined ? { boundAttemptId: parsed.boundAttemptId } : {}),
        nowMs: Date.now(),
      });
      if (!result.ok) {
        const status = result.code === "conflict" ? 409 : 400;
        return jsonResponse({ code: result.code, message: result.message }, status);
      }
      const responseBody: RoomJoinResponse = {
        protocolVersion: SYNC_PROTOCOL_VERSION,
        room: result.room,
        members: result.members,
        bindings: result.bindings,
        memberId: parsed.memberId,
        headServerSeq: result.headServerSeq,
      };
      return jsonResponse(responseBody, result.created ? 201 : 200);
    }

    if (request.method === "POST" && url.pathname === "/internal/join") {
      let rawBody: unknown;
      try {
        rawBody = await request.json();
      } catch {
        return jsonResponse({ code: "invalid_message", message: "Invalid JSON body." }, 400);
      }
      let parsed: Schema.Schema.Type<typeof JoinRoomRequestSchema>;
      try {
        parsed = decodeJoinRoomRequest(rawBody);
      } catch {
        return jsonResponse({ code: "invalid_message", message: "Invalid join payload." }, 400);
      }
      const tokenHash = await hashMemberToken(parsed.memberToken);
      const result = this.#engine.joinRoom({
        displayName: parsed.displayName,
        memberId: parsed.memberId,
        tokenHash,
        ...(parsed.boundAttemptId !== undefined ? { boundAttemptId: parsed.boundAttemptId } : {}),
        nowMs: Date.now(),
      });
      if (!result.ok) {
        const status =
          result.code === "room_not_found"
            ? 404
            : result.code === "unauthorized"
              ? 401
              : result.code === "room_full"
                ? 409
                : 400;
        return jsonResponse({ code: result.code, message: result.message }, status);
      }
      if (result.appendedEntries.length > 0) {
        this.#broadcastAuthenticated({
          type: "log_entries",
          entries: result.appendedEntries,
        });
      }
      const responseBody: RoomJoinResponse = {
        protocolVersion: SYNC_PROTOCOL_VERSION,
        room: result.room,
        members: result.members,
        bindings: result.bindings,
        memberId: parsed.memberId,
        headServerSeq: result.headServerSeq,
      };
      return jsonResponse(responseBody, 200);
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
      } satisfies SocketAttachment);
      await this.#scheduleUnauthSweepAlarm(nowMs + UNAUTH_SOCKET_TIMEOUT_MS);

      return new Response(null, { status: 101, webSocket: clientWs });
    }

    return jsonResponse({ code: "room_not_found", message: "Not found." }, 404);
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
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(text);
    } catch {
      this.#send(ws, {
        type: "error",
        code: "invalid_message",
        message: "Malformed JSON message.",
      });
      return;
    }

    let message: SyncClientMessage;
    try {
      message = decodeClientMessage(parsedJson);
    } catch {
      this.#send(ws, {
        type: "error",
        code: "invalid_message",
        message: "Message failed schema validation.",
      });
      return;
    }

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

      const tokenHash = await hashMemberToken(message.memberToken);
      const member = this.#engine.authenticateMember(message.memberId, tokenHash);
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
      } satisfies SocketAttachment);

      const snapshot = this.#engine.getSnapshot();
      if (!snapshot) {
        ws.close(4004, "Room not found");
        return;
      }

      const page = this.#engine.readLogPage(message.sinceServerSeq);
      const presences = this.#collectPresences(ws);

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
        presences,
      });

      if (!wasConnected) {
        this.#broadcastAuthenticated(
          {
            type: "presence_broadcast",
            presence: {
              memberId: member.memberId,
              connected: true,
              telemetry: this.#telemetryByMember.get(member.memberId) ?? null,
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
      case "hello": {
        this.#send(ws, {
          type: "error",
          code: "invalid_message",
          message: "Socket is already authenticated.",
        });
        return;
      }

      case "ping": {
        this.#send(ws, { type: "pong", atMs: message.atMs });
        return;
      }

      case "sync_pull": {
        const page = this.#engine.readLogPage(message.sinceServerSeq);
        this.#send(ws, {
          type: "sync_page",
          headServerSeq: page.headServerSeq,
          entries: page.entries,
          hasMore: page.hasMore,
          nextSinceServerSeq: page.nextSinceServerSeq,
        });
        return;
      }

      case "presence_update": {
        if (message.telemetry === null) {
          this.#telemetryByMember.delete(senderMemberId);
        } else {
          this.#telemetryByMember.set(senderMemberId, message.telemetry);
        }
        this.#broadcastAuthenticated(
          {
            type: "presence_broadcast",
            presence: {
              memberId: senderMemberId,
              connected: true,
              telemetry: message.telemetry,
            },
          },
          ws,
        );
        return;
      }

      case "bind_attempt": {
        const res = this.#engine.bindAttempt({
          entryId: message.entryId,
          memberId: senderMemberId,
          runNumber: message.runNumber,
          attemptId: message.attemptId,
          nowMs,
        });
        if (!res.ok) {
          this.#send(ws, {
            type: "error",
            code: res.code,
            message: res.message,
            entryId: message.entryId,
          });
          return;
        }
        if (!res.duplicate) {
          this.#broadcastAuthenticated({ type: "log_entries", entries: [res.entry] });
        }
        this.#send(ws, {
          type: "mutation_ack",
          entryId: message.entryId,
          serverSeq: res.entry.serverSeq,
        });
        return;
      }

      case "start_run": {
        let res: ReturnType<RoomEngine["startRun"]>;
        try {
          res = this.#engine.startRun({
            entryId: message.entryId,
            memberId: senderMemberId,
            expectedActiveRunNumber: message.expectedActiveRunNumber,
            boundAttemptId: message.boundAttemptId,
            nowMs,
          });
        } catch (err) {
          this.#send(ws, {
            type: "error",
            code: "conflict",
            message: err instanceof Error ? err.message : "Failed to start new run.",
            entryId: message.entryId,
          });
          return;
        }
        if (!res.ok) {
          this.#send(ws, {
            type: "error",
            code: res.code,
            message: res.message,
            entryId: message.entryId,
            ...(res.currentActiveRunNumber !== undefined
              ? { currentActiveRunNumber: res.currentActiveRunNumber }
              : {}),
          });
          return;
        }
        if (!res.duplicate && res.entries.length > 0) {
          this.#broadcastAuthenticated({ type: "log_entries", entries: res.entries });
        }
        const firstEntry = res.entries[0];
        if (firstEntry) {
          this.#send(ws, {
            type: "mutation_ack",
            entryId: message.entryId,
            serverSeq: firstEntry.serverSeq,
          });
        }
        return;
      }

      case "update_rules": {
        const res = this.#engine.updateRules({
          entryId: message.entryId,
          memberId: senderMemberId,
          rules: message.rules,
          nowMs,
        });
        if (!res.ok) {
          this.#send(ws, {
            type: "error",
            code: res.code,
            message: res.message,
            entryId: message.entryId,
          });
          return;
        }
        if (!res.duplicate) {
          this.#broadcastAuthenticated({ type: "log_entries", entries: [res.entry] });
        }
        this.#send(ws, {
          type: "mutation_ack",
          entryId: message.entryId,
          serverSeq: res.entry.serverSeq,
        });
        return;
      }

      case "apply_link_override": {
        const res = this.#engine.applyLinkOverride({
          entryId: message.entryId,
          memberId: senderMemberId,
          runNumber: message.runNumber,
          override: message.override,
          nowMs,
        });
        if (!res.ok) {
          this.#send(ws, {
            type: "error",
            code: res.code,
            message: res.message,
            entryId: message.entryId,
          });
          return;
        }
        if (!res.duplicate) {
          this.#broadcastAuthenticated({ type: "log_entries", entries: [res.entry] });
        }
        this.#send(ws, {
          type: "mutation_ack",
          entryId: message.entryId,
          serverSeq: res.entry.serverSeq,
        });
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

      case "leave_room": {
        const res = this.#engine.leaveRoom({
          entryId: message.entryId,
          memberId: senderMemberId,
          nowMs,
        });
        if (!res.ok) {
          this.#send(ws, {
            type: "error",
            code: res.code,
            message: res.message,
            entryId: message.entryId,
          });
          return;
        }
        this.#send(ws, {
          type: "mutation_ack",
          entryId: message.entryId,
          serverSeq: res.entry.serverSeq,
        });
        this.#telemetryByMember.delete(senderMemberId);

        const memberSockets: WebSocket[] = [];
        const otherSockets: WebSocket[] = [];
        for (const entry of this.#getAuthenticatedSockets()) {
          if (entry.memberId === senderMemberId) {
            memberSockets.push(entry.ws);
          } else {
            otherSockets.push(entry.ws);
          }
        }
        if (!res.duplicate) {
          const logMsg = JSON.stringify({
            type: "log_entries",
            entries: [res.entry],
          } satisfies SyncServerMessage);
          const presenceMsg = JSON.stringify({
            type: "presence_broadcast",
            presence: { memberId: senderMemberId, connected: false, telemetry: null },
          } satisfies SyncServerMessage);
          for (const other of otherSockets) {
            try {
              other.send(logMsg);
              other.send(presenceMsg);
            } catch {
              // Ignore closed sockets.
            }
          }
        }
        for (const memberWs of memberSockets) {
          try {
            memberWs.close(4003, "Left room");
          } catch {
            // Already closed.
          }
        }
        return;
      }
    }
  }

  #handleSocketClosed(ws: WebSocket): void {
    const att = readSocketAttachment(ws);
    if (!att?.authenticated || !att.memberId) return;
    const memberId = att.memberId;
    const stillConnected = this.#getAuthenticatedSockets().some(
      (entry) => entry.ws !== ws && entry.memberId === memberId,
    );
    if (!stillConnected) {
      this.#telemetryByMember.delete(memberId);
      this.#broadcastAuthenticated(
        {
          type: "presence_broadcast",
          presence: { memberId, connected: false, telemetry: null },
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
