import { randomBytes, randomUUID } from "node:crypto";
import {
  DEFAULT_SYNC_SERVER_URL,
  formatRoomCodeFromRandomBytes,
  MAX_PUSH_EVENTS_PER_BATCH,
  normalizeRoomCode,
  ROOM_CODE_LENGTH,
  RoomJoinResponseSchema,
  SYNC_PROTOCOL_VERSION,
  SyncServerMessageSchema,
  type AttemptEventRecord,
  type MemberLobbyState,
  type MemberPresence,
  type MemberRunBinding,
  type MemberTelemetry,
  type PushAttemptEventItem,
  type RoomJoinResponse,
  type RoomLogEntry,
  type RoomMemberInfo,
  type RoomPresetPayload,
  type RoomSummary,
  type RuleApplyMode,
  type RunRules,
  type SoulLinkOverridePayload,
  type SyncClientMessage,
  type SyncConnectionState,
  type SyncServerMessage,
} from "@lockin/domain";
import { Option, Schema } from "effect";

const PRESENCE_MIN_INTERVAL_MS = 350;
const HEARTBEAT_INTERVAL_MS = 25_000;
const MUTATION_TIMEOUT_MS = 10_000;
const OUTBOX_BATCH_SIZE = Math.min(50, MAX_PUSH_EVENTS_PER_BATCH);

const decodeJoinResponse = Schema.decodeUnknownSync(RoomJoinResponseSchema);
const decodeServerMessageJson = Schema.decodeUnknownOption(
  Schema.fromJsonString(SyncServerMessageSchema),
);

export function generateClientRoomCode(): string {
  return formatRoomCodeFromRandomBytes(randomBytes(ROOM_CODE_LENGTH));
}

export function generateMemberToken(): string {
  return randomBytes(32).toString("hex");
}

export function normalizeSyncServerUrl(raw?: string | null): string {
  const trimmed = (raw ?? "").trim() || DEFAULT_SYNC_SERVER_URL;
  const parsed = new URL(trimmed);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Sync server URL must use http:// or https://.");
  }
  return `${parsed.origin}${parsed.pathname.replace(/\/+$/, "")}`;
}

function toWebSocketBaseUrl(httpBaseUrl: string): string {
  const parsed = new URL(httpBaseUrl);
  parsed.protocol = parsed.protocol === "https:" ? "wss:" : "ws:";
  return `${parsed.origin}${parsed.pathname.replace(/\/+$/, "")}`;
}

export function makeSyncRoomKey(serverUrl: string, roomCode: string): string {
  const normalizedUrl = normalizeSyncServerUrl(serverUrl);
  const normalizedCode = normalizeRoomCode(roomCode) ?? roomCode.trim().toUpperCase();
  return `${normalizedUrl}::${normalizedCode}`;
}

export class SyncHttpError extends Error {
  readonly statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.name = "SyncHttpError";
    this.statusCode = statusCode;
  }
}

async function parseErrorMessage(response: Response): Promise<string> {
  try {
    const body: unknown = await response.json();
    if (
      typeof body === "object" &&
      body !== null &&
      "message" in body &&
      typeof body.message === "string"
    ) {
      return body.message;
    }
  } catch {
    // Fallback to HTTP status text.
  }
  return `Sync server error (${response.status})`;
}

const HTTP_REQUEST_TIMEOUT_MS = 15_000;

export async function createRemoteRoom(params: {
  readonly serverUrl: string;
  readonly roomCode: string;
  readonly requestId: string;
  readonly roomName: string;
  readonly displayName: string;
  readonly memberId: string;
  readonly memberToken: string;
  readonly rules: RunRules;
}): Promise<RoomJoinResponse> {
  const baseUrl = normalizeSyncServerUrl(params.serverUrl);
  const response = await fetch(`${baseUrl}/api/rooms`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    signal: AbortSignal.timeout(HTTP_REQUEST_TIMEOUT_MS),
    body: JSON.stringify({
      protocolVersion: SYNC_PROTOCOL_VERSION,
      requestId: params.requestId,
      roomCode: params.roomCode,
      roomName: params.roomName,
      displayName: params.displayName,
      memberId: params.memberId,
      memberToken: params.memberToken,
      rules: params.rules,
    }),
  });
  if (!response.ok) {
    throw new SyncHttpError(response.status, await parseErrorMessage(response));
  }
  return decodeJoinResponse(await response.json());
}

export async function joinRemoteRoom(params: {
  readonly serverUrl: string;
  readonly roomCode: string;
  readonly displayName: string;
  readonly memberId: string;
  readonly memberToken: string;
}): Promise<RoomJoinResponse> {
  const baseUrl = normalizeSyncServerUrl(params.serverUrl);
  const response = await fetch(
    `${baseUrl}/api/rooms/${encodeURIComponent(params.roomCode.trim())}/join`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      signal: AbortSignal.timeout(HTTP_REQUEST_TIMEOUT_MS),
      body: JSON.stringify({
        protocolVersion: SYNC_PROTOCOL_VERSION,
        displayName: params.displayName,
        memberId: params.memberId,
        memberToken: params.memberToken,
      }),
    },
  );
  if (!response.ok) {
    throw new SyncHttpError(response.status, await parseErrorMessage(response));
  }
  return decodeJoinResponse(await response.json());
}

export interface OutboxBindingTarget {
  readonly runNumber: number;
  readonly attemptId: string;
  readonly ackedClientSeq: number;
}

export interface ApplyLogEntriesResult {
  readonly appliedServerSeq: number;
  readonly hasGap: boolean;
  readonly localBindingUpdated: boolean;
}

export interface RoomConnectionCallbacks {
  readonly getAppliedServerSeq: () => Promise<number>;
  readonly getLocalBindings: () => Promise<readonly OutboxBindingTarget[]>;
  readonly readAttemptEventsAfterSeq: (
    attemptId: string,
    afterSeq: number,
    limit: number,
  ) => Promise<readonly AttemptEventRecord[]>;
  readonly onApplyWelcome: (params: {
    readonly room: RoomSummary;
    readonly members: readonly RoomMemberInfo[];
    readonly bindings: readonly MemberRunBinding[];
    readonly entries: readonly RoomLogEntry[];
  }) => Promise<ApplyLogEntriesResult>;
  readonly onApplyRoomState: (params: {
    readonly room: RoomSummary;
    readonly members: readonly RoomMemberInfo[];
    readonly bindings: readonly MemberRunBinding[];
  }) => Promise<void>;
  readonly onApplyLogEntries: (entries: readonly RoomLogEntry[]) => Promise<ApplyLogEntriesResult>;
  readonly onCatchUpStarted?: () => void;
  readonly onCatchUpFinished: () => Promise<void>;
  readonly onPushAck: (params: {
    readonly runNumber: number;
    readonly attemptId: string;
    readonly ackedClientSeq: number;
  }) => Promise<void>;
  readonly onPresenceSnapshot: (presences: readonly MemberPresence[]) => void;
  readonly onPresenceUpdate: (presence: MemberPresence) => void;
  readonly onPresenceRequested?: () => void;
  readonly onStateChange: (state: SyncConnectionState, errorMessage: string | null) => void;
  readonly getLatestPresence: () => {
    readonly telemetry: MemberTelemetry | null;
    readonly lobbyState: MemberLobbyState | null;
  };
}

interface PendingMutation {
  readonly resolve: (serverSeq: number) => void;
  readonly reject: (err: Error) => void;
  readonly timer: NodeJS.Timeout;
}

interface OutboxInFlightBatch {
  readonly ws: WebSocket;
  readonly runNumber: number;
  readonly attemptId: string;
}

export class SoulLinkRoomConnection {
  readonly #serverUrl: string;
  readonly #roomCode: string;
  readonly #roomKey: string;
  readonly #memberId: string;
  readonly #memberToken: string;
  readonly #callbacks: RoomConnectionCallbacks;

  #ws: WebSocket | null = null;
  #connectionGen = 0;
  #state: SyncConnectionState = "disconnected";
  #lastError: string | null = null;
  #disposed = false;
  #reconnectAttempt = 0;
  #reconnectTimer: NodeJS.Timeout | null = null;
  #heartbeatTimer: NodeJS.Timeout | null = null;
  #presenceTimer: NodeJS.Timeout | null = null;
  #lastPresenceSentMs = 0;
  #pendingPresence:
    | {
        readonly telemetry: MemberTelemetry | null;
        readonly lobbyState: MemberLobbyState | null;
      }
    | undefined = undefined;

  #catchingUp = false;
  #bufferedLiveEntries: RoomLogEntry[] = [];
  #applyChain: Promise<void> = Promise.resolve();

  #outboxInFlight: OutboxInFlightBatch | null = null;
  #outboxDirty = false;
  #outboxSeqOverride = new Map<string, number>();
  #stalledBindings = new Set<string>();

  readonly #pendingMutations = new Map<string, PendingMutation>();

  constructor(params: {
    readonly serverUrl: string;
    readonly roomCode: string;
    readonly memberId: string;
    readonly memberToken: string;
    readonly callbacks: RoomConnectionCallbacks;
  }) {
    this.#serverUrl = normalizeSyncServerUrl(params.serverUrl);
    this.#roomCode = params.roomCode;
    this.#roomKey = makeSyncRoomKey(this.#serverUrl, params.roomCode);
    this.#memberId = params.memberId;
    this.#memberToken = params.memberToken;
    this.#callbacks = params.callbacks;
  }

  get state(): SyncConnectionState {
    return this.#state;
  }

  get lastError(): string | null {
    return this.#lastError;
  }

  start(): void {
    if (this.#disposed) return;
    this.#connect();
  }

  dispose(): void {
    this.#disposed = true;
    this.#connectionGen += 1;
    this.#clearTimers();
    this.#rejectAllPendingMutations(new Error("Sync connection closed."));
    const ws = this.#ws;
    this.#ws = null;
    if (ws) {
      try {
        ws.close(1000, "Client shutdown");
      } catch {
        // Ignore.
      }
    }
    this.#setState("disconnected", null);
  }

  notifyLocalEventsAppended(): void {
    this.#outboxDirty = true;
    if (this.#state === "connected" && !this.#catchingUp) {
      void this.#drainOutbox();
    }
  }

  publishPresence(
    telemetry: MemberTelemetry | null,
    lobbyState: MemberLobbyState | null,
    immediate = false,
  ): void {
    if (this.#state !== "connected") return;
    const now = Date.now();
    const elapsed = now - this.#lastPresenceSentMs;
    if (immediate || telemetry === null || elapsed >= PRESENCE_MIN_INTERVAL_MS) {
      if (this.#presenceTimer) {
        clearTimeout(this.#presenceTimer);
        this.#presenceTimer = null;
      }
      this.#pendingPresence = undefined;
      this.#lastPresenceSentMs = now;
      this.#send({ type: "presence_update", telemetry, lobbyState });
      return;
    }
    this.#pendingPresence = { telemetry, lobbyState };
    if (!this.#presenceTimer) {
      this.#presenceTimer = setTimeout(() => {
        this.#presenceTimer = null;
        if (this.#state === "connected" && this.#pendingPresence !== undefined) {
          const next = this.#pendingPresence;
          this.#pendingPresence = undefined;
          this.#lastPresenceSentMs = Date.now();
          this.#send({
            type: "presence_update",
            telemetry: next.telemetry,
            lobbyState: next.lobbyState,
          });
        }
      }, PRESENCE_MIN_INTERVAL_MS - elapsed);
    }
  }

  async bindAttempt(runNumber: number, attemptId: string): Promise<number> {
    const entryId = randomUUID();
    return this.#sendMutation(entryId, {
      type: "bind_attempt",
      entryId,
      runNumber,
      attemptId,
    });
  }

  async updateSetup(params: {
    readonly expectedSetupRevision: number;
    readonly gameId: string | null;
    readonly gameLabel: string | null;
    readonly preferredRomSha256: string | null;
    readonly preset: RoomPresetPayload | null;
    readonly rules?: RunRules;
  }): Promise<number> {
    const entryId = randomUUID();
    return this.#sendMutation(entryId, {
      type: "update_setup",
      entryId,
      expectedSetupRevision: params.expectedSetupRevision,
      gameId: params.gameId,
      gameLabel: params.gameLabel,
      preferredRomSha256: params.preferredRomSha256,
      preset: params.preset,
      ...(params.rules !== undefined ? { rules: params.rules } : {}),
    });
  }

  async promoteRoom(expectedSetupRevision: number): Promise<number> {
    const entryId = randomUUID();
    return this.#sendMutation(entryId, {
      type: "promote_room",
      entryId,
      expectedSetupRevision,
    });
  }

  async kickMember(targetMemberId: string): Promise<number> {
    const entryId = randomUUID();
    return this.#sendMutation(entryId, {
      type: "kick_member",
      entryId,
      targetMemberId,
    });
  }

  async voteNextRun(expectedActiveRunNumber: number, ready: boolean): Promise<number> {
    const entryId = randomUUID();
    return this.#sendMutation(entryId, {
      type: "vote_next_run",
      entryId,
      expectedActiveRunNumber,
      ready,
    });
  }

  async updateRules(rules: RunRules, applyMode: RuleApplyMode): Promise<number> {
    const entryId = randomUUID();
    return this.#sendMutation(entryId, {
      type: "update_rules",
      entryId,
      rules,
      applyMode,
    });
  }

  async applyLinkOverride(runNumber: number, override: SoulLinkOverridePayload): Promise<number> {
    const entryId = randomUUID();
    return this.#sendMutation(entryId, {
      type: "apply_link_override",
      entryId,
      runNumber,
      override,
    });
  }

  async leaveRoom(): Promise<number> {
    const entryId = randomUUID();
    const seq = await this.#sendMutation(entryId, {
      type: "leave_room",
      entryId,
    });
    this.dispose();
    return seq;
  }

  #setState(next: SyncConnectionState, errorMessage: string | null): void {
    if (this.#state === next && this.#lastError === errorMessage) return;
    this.#state = next;
    this.#lastError = errorMessage;
    this.#callbacks.onStateChange(next, errorMessage);
  }

  #clearTimers(): void {
    if (this.#reconnectTimer) {
      clearTimeout(this.#reconnectTimer);
      this.#reconnectTimer = null;
    }
    if (this.#heartbeatTimer) {
      clearInterval(this.#heartbeatTimer);
      this.#heartbeatTimer = null;
    }
    if (this.#presenceTimer) {
      clearTimeout(this.#presenceTimer);
      this.#presenceTimer = null;
    }
  }

  #rejectAllPendingMutations(err: Error): void {
    for (const [entryId, pending] of this.#pendingMutations.entries()) {
      clearTimeout(pending.timer);
      pending.reject(err);
      this.#pendingMutations.delete(entryId);
    }
  }

  #send(msg: SyncClientMessage): boolean {
    if (!this.#ws || this.#ws.readyState !== WebSocket.OPEN) return false;
    try {
      this.#ws.send(JSON.stringify(msg));
      return true;
    } catch {
      return false;
    }
  }

  async waitForApplied(): Promise<void> {
    await this.#applyChain.catch(() => undefined);
  }

  #sendMutation(entryId: string, message: SyncClientMessage): Promise<number> {
    if (
      this.#state !== "connected" ||
      this.#catchingUp ||
      !this.#ws ||
      this.#ws.readyState !== WebSocket.OPEN
    ) {
      return Promise.reject(
        new Error(
          this.#catchingUp
            ? "Sync room is still catching up. Try again in a moment."
            : "Sync room is currently offline. Connect before editing room state.",
        ),
      );
    }
    return new Promise<number>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#pendingMutations.delete(entryId);
        reject(new Error("Timed out waiting for sync server acknowledgement."));
      }, MUTATION_TIMEOUT_MS);
      this.#pendingMutations.set(entryId, { resolve, reject, timer });
      if (!this.#send(message)) {
        clearTimeout(timer);
        this.#pendingMutations.delete(entryId);
        reject(new Error("Failed to send message over WebSocket."));
      }
    });
  }

  #isActiveGeneration(gen: number): boolean {
    return !this.#disposed && gen === this.#connectionGen;
  }

  #connect(): void {
    if (this.#disposed) return;
    const gen = ++this.#connectionGen;
    this.#clearTimers();
    this.#catchingUp = true;
    this.#bufferedLiveEntries = [];
    this.#outboxInFlight = null;
    this.#stalledBindings.clear();
    this.#setState("connecting", this.#lastError);

    const wsUrl = `${toWebSocketBaseUrl(this.#serverUrl)}/api/rooms/${encodeURIComponent(this.#roomCode)}/ws`;
    const ws = new WebSocket(wsUrl);
    this.#ws = ws;

    ws.addEventListener("open", () => {
      if (!this.#isActiveGeneration(gen) || this.#ws !== ws) return;
      this.#setState("authenticating", null);
      void this.#callbacks
        .getAppliedServerSeq()
        .then((sinceServerSeq) => {
          if (!this.#isActiveGeneration(gen) || this.#ws !== ws) return;
          this.#send({
            type: "hello",
            protocolVersion: SYNC_PROTOCOL_VERSION,
            memberId: this.#memberId,
            memberToken: this.#memberToken,
            sinceServerSeq,
          });
        })
        .catch(() => {
          ws.close();
        });
    });

    ws.addEventListener("message", (event) => {
      if (!this.#isActiveGeneration(gen) || this.#ws !== ws) return;
      const text = typeof event.data === "string" ? event.data : "";
      const decoded = decodeServerMessageJson(text);
      if (Option.isNone(decoded)) return;
      this.#handleMessage(decoded.value, gen);
    });

    ws.addEventListener("close", (ev) => {
      if (!this.#isActiveGeneration(gen) || this.#ws !== ws) return;
      this.#ws = null;
      this.#clearTimers();
      this.#outboxInFlight = null;
      this.#rejectAllPendingMutations(new Error("Disconnected from sync server."));
      if (this.#disposed) return;

      if (ev.code === 4001 || ev.code === 4002 || ev.code === 4003 || ev.code === 4004) {
        this.#setState("error", this.#lastError || ev.reason || "Rejected by sync server.");
        return;
      }
      this.#setState("disconnected", this.#lastError);
      this.#scheduleReconnect();
    });

    ws.addEventListener("error", () => {
      if (!this.#isActiveGeneration(gen) || this.#ws !== ws) return;
      this.#lastError = `Unable to reach sync server at ${this.#serverUrl}.`;
    });
  }

  #scheduleReconnect(): void {
    if (this.#disposed || this.#reconnectTimer) return;
    const delayMs = Math.min(15_000, 1000 * 2 ** Math.min(this.#reconnectAttempt, 4));
    this.#reconnectAttempt += 1;
    this.#reconnectTimer = setTimeout(() => {
      this.#reconnectTimer = null;
      this.#connect();
    }, delayMs);
  }

  #enqueueApply(gen: number, fn: () => Promise<void>): void {
    this.#applyChain = this.#applyChain
      .catch(() => undefined)
      .then(async () => {
        if (!this.#isActiveGeneration(gen)) return;
        await fn();
      })
      .catch((err: unknown) => {
        if (!this.#isActiveGeneration(gen)) return;
        const msg = err instanceof Error ? err.message : String(err);
        this.#setState(this.#state, `Local sync apply failed: ${msg}`);
        // Force a clean reconnect so catch-up restarts from the durable SQLite appliedServerSeq.
        try {
          this.#ws?.close(4500, "Local sync apply failed");
        } catch {
          // Ignore close errors.
        }
      });
  }

  #handleMessage(message: SyncServerMessage, gen: number): void {
    switch (message.type) {
      case "welcome": {
        this.#reconnectAttempt = 0;
        this.#setState("connected", null);
        this.#callbacks.onPresenceSnapshot(message.presences);
        this.#heartbeatTimer = setInterval(() => {
          this.#send({ type: "ping", atMs: Date.now() });
        }, HEARTBEAT_INTERVAL_MS);

        this.#enqueueApply(gen, async () => {
          await this.#callbacks.onApplyWelcome({
            room: message.room,
            members: message.members,
            bindings: message.bindings,
            entries: message.entries,
          });
          if (!this.#isActiveGeneration(gen)) return;
          if (message.hasMore) {
            this.#send({ type: "sync_pull", sinceServerSeq: message.nextSinceServerSeq });
          } else {
            await this.#finishCatchUp(gen);
          }
        });
        return;
      }

      case "sync_page": {
        this.#enqueueApply(gen, async () => {
          if (message.entries.length > 0) {
            await this.#callbacks.onApplyLogEntries(message.entries);
            if (!this.#isActiveGeneration(gen)) return;
          }
          if (message.hasMore) {
            this.#send({ type: "sync_pull", sinceServerSeq: message.nextSinceServerSeq });
          } else {
            await this.#finishCatchUp(gen);
          }
        });
        return;
      }

      case "room_state": {
        this.#enqueueApply(gen, async () => {
          await this.#callbacks.onApplyRoomState({
            room: message.room,
            members: message.members,
            bindings: message.bindings,
          });
        });
        return;
      }

      case "log_entries": {
        if (this.#catchingUp) {
          this.#bufferedLiveEntries.push(...message.entries);
          return;
        }
        this.#enqueueApply(gen, async () => {
          const applied = await this.#callbacks.onApplyLogEntries(message.entries);
          if (!this.#isActiveGeneration(gen)) return;
          if (applied.hasGap) {
            this.#catchingUp = true;
            this.#callbacks.onCatchUpStarted?.();
            this.#send({ type: "sync_pull", sinceServerSeq: applied.appliedServerSeq });
          } else if (applied.localBindingUpdated) {
            this.notifyLocalEventsAppended();
          }
        });
        return;
      }

      case "push_events_ack": {
        const key = `${message.runNumber}:${message.attemptId}`;
        if (
          this.#outboxInFlight &&
          this.#outboxInFlight.runNumber === message.runNumber &&
          this.#outboxInFlight.attemptId === message.attemptId
        ) {
          this.#outboxInFlight = null;
        }
        this.#outboxSeqOverride.delete(key);
        this.#stalledBindings.delete(key);
        this.#enqueueApply(gen, async () => {
          await this.#callbacks.onPushAck({
            runNumber: message.runNumber,
            attemptId: message.attemptId,
            ackedClientSeq: message.ackedClientSeq,
          });
          if (!this.#isActiveGeneration(gen)) return;
          void this.#drainOutbox();
        });
        return;
      }

      case "mutation_ack": {
        const pending = this.#pendingMutations.get(message.entryId);
        if (pending) {
          clearTimeout(pending.timer);
          this.#pendingMutations.delete(message.entryId);
          void this.#applyChain
            .catch(() => undefined)
            .then(() => {
              pending.resolve(message.serverSeq);
            });
        }
        return;
      }

      case "presence_broadcast": {
        this.#callbacks.onPresenceUpdate(message.presence);
        return;
      }

      case "presence_request": {
        if (this.#callbacks.onPresenceRequested) {
          this.#callbacks.onPresenceRequested();
        } else {
          const { telemetry, lobbyState } = this.#callbacks.getLatestPresence();
          this.publishPresence(telemetry, lobbyState, true);
        }
        return;
      }

      case "error": {
        if (message.entryId) {
          const pending = this.#pendingMutations.get(message.entryId);
          if (pending) {
            clearTimeout(pending.timer);
            this.#pendingMutations.delete(message.entryId);
            pending.reject(new Error(message.message));
            return;
          }
        }
        const failedBatch = this.#outboxInFlight;
        if (failedBatch && failedBatch.ws === this.#ws) {
          this.#outboxInFlight = null;
          const bindingKey = `${failedBatch.runNumber}:${failedBatch.attemptId}`;
          if (message.code === "sequence_gap" && message.expectedClientSeq !== undefined) {
            const expectedSeq = message.expectedClientSeq;
            const resetTo = Math.max(0, expectedSeq - 1);
            void this.#callbacks
              .readAttemptEventsAfterSeq(failedBatch.attemptId, resetTo, 1)
              .then((rows) => {
                if (rows[0]?.seq === expectedSeq) {
                  this.#outboxSeqOverride.set(bindingKey, resetTo);
                  void this.#drainOutbox();
                } else {
                  this.#stalledBindings.add(bindingKey);
                  this.#setState(
                    this.#state,
                    `Missing local event #${expectedSeq} for bound attempt; upload paused for that binding.`,
                  );
                }
              });
            return;
          }
          if (
            message.code === "invalid_binding" ||
            message.code === "conflict" ||
            message.code === "payload_too_large" ||
            message.code === "invalid_message"
          ) {
            this.#stalledBindings.add(bindingKey);
          }
        }
        this.#setState(this.#state, message.message);
        return;
      }

      case "pong": {
        return;
      }
    }
  }

  async #drainBufferedLiveEntries(gen: number): Promise<boolean> {
    if (!this.#isActiveGeneration(gen)) return true;
    if (this.#bufferedLiveEntries.length === 0) return false;
    const buffered = this.#bufferedLiveEntries;
    this.#bufferedLiveEntries = [];
    const applied = await this.#callbacks.onApplyLogEntries(buffered);
    if (!this.#isActiveGeneration(gen)) return true;
    if (applied.hasGap) {
      this.#send({ type: "sync_pull", sinceServerSeq: applied.appliedServerSeq });
      return true;
    }
    return this.#drainBufferedLiveEntries(gen);
  }

  async #finishCatchUp(gen: number): Promise<void> {
    const pulledGap = await this.#drainBufferedLiveEntries(gen);
    if (pulledGap || !this.#isActiveGeneration(gen)) {
      return;
    }
    this.#catchingUp = false;
    await this.#callbacks.onCatchUpFinished();
    if (!this.#isActiveGeneration(gen)) return;
    const { telemetry, lobbyState } = this.#callbacks.getLatestPresence();
    if (telemetry || lobbyState) {
      this.publishPresence(telemetry, lobbyState, true);
    }
    void this.#drainOutbox();
  }

  #consumeOutboxDirty(): boolean {
    if (!this.#outboxDirty) return false;
    this.#outboxDirty = false;
    return true;
  }

  #clearOutboxIfSocket(ws: WebSocket): void {
    if (this.#outboxInFlight?.ws === ws) {
      this.#outboxInFlight = null;
    }
  }

  async #drainOutbox(): Promise<void> {
    if (this.#disposed || this.#state !== "connected" || this.#catchingUp || !this.#ws) return;
    if (this.#outboxInFlight) {
      this.#outboxDirty = true;
      return;
    }
    const activeWs = this.#ws;
    this.#outboxInFlight = { ws: activeWs, runNumber: 0, attemptId: "" };
    this.#outboxDirty = false;
    try {
      const bindings = await this.#callbacks.getLocalBindings();
      const target = await this.#findNextBatch(bindings);
      if (!target || this.#ws !== activeWs) {
        this.#clearOutboxIfSocket(activeWs);
        if (this.#consumeOutboxDirty()) {
          void this.#drainOutbox();
        }
        return;
      }
      this.#outboxInFlight = {
        ws: activeWs,
        runNumber: target.binding.runNumber,
        attemptId: target.binding.attemptId,
      };
      const items: PushAttemptEventItem[] = target.events.map((ev) => ({
        entryId: `${this.#memberId}:${ev.id}`,
        eventId: ev.id,
        clientSeq: ev.seq,
        source: ev.source,
        epoch: ev.epoch,
        frame: ev.frame,
        createdAtMs: ev.createdAtMs,
        observedServerSeq:
          ev.observedRoomKey && ev.observedRoomKey !== this.#roomKey ? 0 : ev.observedServerSeq,
        payload: ev.payload,
      }));
      const sent = this.#send({
        type: "push_events",
        runNumber: target.binding.runNumber,
        attemptId: target.binding.attemptId,
        events: items,
      });
      if (!sent) {
        this.#clearOutboxIfSocket(activeWs);
      }
    } catch {
      this.#clearOutboxIfSocket(activeWs);
    }
  }

  async #findNextBatch(bindings: readonly OutboxBindingTarget[]): Promise<{
    readonly binding: OutboxBindingTarget;
    readonly events: readonly AttemptEventRecord[];
  } | null> {
    const eligible = bindings.filter(
      (b) => !this.#stalledBindings.has(`${b.runNumber}:${b.attemptId}`),
    );
    const candidates = await Promise.all(
      eligible.map(async (binding) => {
        const overrideSeq = this.#outboxSeqOverride.get(
          `${binding.runNumber}:${binding.attemptId}`,
        );
        const afterSeq = overrideSeq !== undefined ? overrideSeq : binding.ackedClientSeq;
        const events = await this.#callbacks.readAttemptEventsAfterSeq(
          binding.attemptId,
          afterSeq,
          OUTBOX_BATCH_SIZE,
        );
        return { binding, events };
      }),
    );
    return candidates.find((c) => c.events.length > 0) ?? null;
  }
}
