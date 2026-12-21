import {
  DEFAULT_ROOM_SETUP,
  DEFAULT_RUN_RULES,
  MAX_PUSH_EVENTS_PER_BATCH,
  MAX_ROOM_MEMBERS,
  MAX_SYNC_PAGE_BYTES,
  MAX_SYNC_PAGE_ROWS,
  RoomLogPayloadSchema,
  RoomPhaseSchema,
  RoomSetupSchema,
  WireRunRulesSchema,
  type MemberRunBinding,
  type PushAttemptEventItem,
  type PushEventAckItem,
  type RoomLogEntry,
  type RoomLogPayload,
  type RoomMemberInfo,
  type RoomMutation,
  type RoomSetup,
  type RoomSummary,
  type RunRules,
  type SyncErrorCode,
} from "@lockin/domain";
import { Schema } from "effect";
import { timingSafeEqualHex, validatePresetShape } from "./room-code.ts";

export type SqlBinding = string | number | null;

export interface SqlStorageLike {
  exec(query: string, ...bindings: readonly SqlBinding[]): readonly Record<string, unknown>[];
  iterate?(query: string, ...bindings: readonly SqlBinding[]): Iterable<Record<string, unknown>>;
  transactionSync<T>(fn: () => T): T;
}

interface RoomEngineError {
  readonly ok: false;
  readonly code: SyncErrorCode;
  readonly message: string;
  readonly expectedClientSeq?: number;
  readonly currentActiveRunNumber?: number;
  readonly currentSetupRevision?: number;
}

export type RoomEngineResult<T> = ({ readonly ok: true } & T) | RoomEngineError;

export interface RoomStateSnapshot {
  readonly room: RoomSummary;
  readonly members: readonly RoomMemberInfo[];
  readonly bindings: readonly MemberRunBinding[];
}

export type RoomMembershipEffect =
  | { readonly kind: "kicked"; readonly targetMemberId: string }
  | { readonly kind: "left"; readonly memberId: string; readonly lobbyClosed: boolean };

export interface RoomMutationSuccess {
  readonly serverSeq: number;
  readonly duplicate: boolean;
  readonly entries: readonly RoomLogEntry[];
  readonly snapshot?: RoomStateSnapshot;
  readonly membershipEffect?: RoomMembershipEffect;
}

const SYSTEM_ENTRY_PREFIX = "sys:";
const textEncoder = new TextEncoder();

const NextRunVotesJsonSchema = Schema.fromJsonString(Schema.Array(Schema.String));

const RoomMetaRowSchema = Schema.Struct({
  room_code: Schema.String,
  name: Schema.String,
  host_member_id: Schema.String,
  create_request_id: Schema.String,
  phase: RoomPhaseSchema,
  setup_json: Schema.fromJsonString(RoomSetupSchema),
  rules_json: Schema.fromJsonString(WireRunRulesSchema),
  active_run_number: Schema.Number,
  next_run_votes_json: NextRunVotesJsonSchema,
  created_at_ms: Schema.Number,
  updated_at_ms: Schema.Number,
});
type RoomMetaRow = Schema.Schema.Type<typeof RoomMetaRowSchema>;

const MemberRowSchema = Schema.Struct({
  member_id: Schema.String,
  display_name: Schema.String,
  token_hash: Schema.String,
  joined_at_ms: Schema.Number,
  left_at_ms: Schema.NullOr(Schema.Number),
});

const BindingRowSchema = Schema.Struct({
  run_number: Schema.Number,
  member_id: Schema.String,
  attempt_id: Schema.String,
  updated_at_ms: Schema.Number,
});

const LogRowSchema = Schema.Struct({
  server_seq: Schema.Number,
  entry_id: Schema.String,
  payload_json: Schema.String,
  received_at_ms: Schema.Number,
});

const ReceiptRowSchema = Schema.Struct({
  entry_id: Schema.String,
  kind: Schema.String,
  fingerprint: Schema.String,
  server_seq: Schema.Number,
});

const EventIndexRowSchema = Schema.Struct({
  member_id: Schema.String,
  attempt_id: Schema.String,
  client_seq: Schema.Number,
  entry_id: Schema.String,
  server_seq: Schema.Number,
  fingerprint: Schema.String,
});

const RunNumberRowSchema = Schema.Struct({ run_number: Schema.Number });
const MaxSeqRowSchema = Schema.Struct({ max_seq: Schema.NullOr(Schema.Number) });
const CountRowSchema = Schema.Struct({ cnt: Schema.Number });
const SeqRowSchema = Schema.Struct({ seq: Schema.Number });

const decodeMeta = Schema.decodeUnknownSync(RoomMetaRowSchema);
const decodeMember = Schema.decodeUnknownSync(MemberRowSchema);
const decodeBinding = Schema.decodeUnknownSync(BindingRowSchema);
const decodeLog = Schema.decodeUnknownSync(LogRowSchema);
const decodeReceipt = Schema.decodeUnknownSync(ReceiptRowSchema);
const decodeEventIndex = Schema.decodeUnknownSync(EventIndexRowSchema);
const decodeRunNumber = Schema.decodeUnknownSync(RunNumberRowSchema);
const decodeMaxSeq = Schema.decodeUnknownSync(MaxSeqRowSchema);
const decodeCount = Schema.decodeUnknownSync(CountRowSchema);
const decodeSeq = Schema.decodeUnknownSync(SeqRowSchema);
const decodeLogPayloadJson = Schema.decodeUnknownSync(Schema.fromJsonString(RoomLogPayloadSchema));
const encodeLogPayloadJson = Schema.encodeSync(Schema.fromJsonString(RoomLogPayloadSchema));
const encodeRulesJson = Schema.encodeSync(Schema.fromJsonString(WireRunRulesSchema));
const encodeSetupJson = Schema.encodeSync(Schema.fromJsonString(RoomSetupSchema));
const encodeVotesJson = Schema.encodeSync(NextRunVotesJsonSchema);

function fail(
  code: SyncErrorCode,
  message: string,
  extra?: Pick<
    RoomEngineError,
    "expectedClientSeq" | "currentActiveRunNumber" | "currentSetupRevision"
  >,
): RoomEngineError {
  return { ok: false, code, message, ...extra };
}

function parseLogEntry(raw: Record<string, unknown>): RoomLogEntry {
  const row = decodeLog(raw);
  return {
    serverSeq: row.server_seq,
    entryId: row.entry_id,
    receivedAtMs: row.received_at_ms,
    payload: decodeLogPayloadJson(row.payload_json),
  };
}

function computeEventFingerprint(
  runNumber: number,
  attemptId: string,
  item: PushAttemptEventItem,
): string {
  return JSON.stringify([
    runNumber,
    attemptId,
    item.eventId,
    item.clientSeq,
    item.source,
    item.epoch,
    item.frame,
    item.createdAtMs,
    item.observedServerSeq,
    item.payload,
  ]);
}

export class RoomEngine {
  readonly #sql: SqlStorageLike;

  constructor(sql: SqlStorageLike) {
    this.#sql = sql;
    this.#initSchema();
  }

  #initSchema(): void {
    const ddls = [
      `CREATE TABLE IF NOT EXISTS room_meta (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        room_code TEXT NOT NULL,
        name TEXT NOT NULL,
        host_member_id TEXT NOT NULL,
        create_request_id TEXT NOT NULL,
        phase TEXT NOT NULL,
        setup_json TEXT NOT NULL,
        rules_json TEXT NOT NULL,
        active_run_number INTEGER NOT NULL,
        next_run_votes_json TEXT NOT NULL,
        created_at_ms INTEGER NOT NULL,
        updated_at_ms INTEGER NOT NULL
      )`,
      `CREATE TABLE IF NOT EXISTS members (
        member_id TEXT PRIMARY KEY,
        display_name TEXT NOT NULL,
        token_hash TEXT NOT NULL,
        joined_at_ms INTEGER NOT NULL,
        left_at_ms INTEGER
      )`,
      `CREATE TABLE IF NOT EXISTS member_run_bindings (
        run_number INTEGER NOT NULL,
        member_id TEXT NOT NULL,
        attempt_id TEXT NOT NULL,
        updated_at_ms INTEGER NOT NULL,
        PRIMARY KEY (run_number, member_id)
      )`,
      `CREATE TABLE IF NOT EXISTS member_attempt_runs (
        member_id TEXT NOT NULL,
        attempt_id TEXT NOT NULL,
        run_number INTEGER NOT NULL,
        PRIMARY KEY (member_id, attempt_id)
      )`,
      `CREATE TABLE IF NOT EXISTS room_log (
        server_seq INTEGER PRIMARY KEY AUTOINCREMENT,
        entry_id TEXT NOT NULL UNIQUE,
        kind TEXT NOT NULL,
        run_number INTEGER,
        member_id TEXT,
        payload_json TEXT NOT NULL,
        received_at_ms INTEGER NOT NULL
      )`,
      `CREATE TABLE IF NOT EXISTS mutation_receipts (
        entry_id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        fingerprint TEXT NOT NULL,
        server_seq INTEGER NOT NULL
      )`,
      `CREATE TABLE IF NOT EXISTS attempt_event_index (
        member_id TEXT NOT NULL,
        attempt_id TEXT NOT NULL,
        client_seq INTEGER NOT NULL,
        entry_id TEXT NOT NULL UNIQUE,
        server_seq INTEGER NOT NULL,
        fingerprint TEXT NOT NULL,
        PRIMARY KEY (member_id, attempt_id, client_seq)
      )`,
    ];
    for (const ddl of ddls) this.#sql.exec(ddl);
  }

  #queryOne<T>(
    decode: (raw: unknown) => T,
    query: string,
    ...bindings: readonly SqlBinding[]
  ): T | null {
    const first = this.#sql.exec(query, ...bindings)[0];
    return first ? decode(first) : null;
  }

  #readMeta(): RoomMetaRow | null {
    return this.#queryOne(decodeMeta, "SELECT * FROM room_meta WHERE id = 1");
  }

  #readSummary(): RoomSummary | null {
    const meta = this.#readMeta();
    if (!meta) return null;
    return {
      roomCode: meta.room_code,
      name: meta.name,
      hostMemberId: meta.host_member_id,
      phase: meta.phase,
      setup: meta.setup_json,
      rules: meta.rules_json,
      activeRunNumber: meta.active_run_number,
      nextRunVotes: meta.next_run_votes_json,
      createdAtMs: meta.created_at_ms,
      updatedAtMs: meta.updated_at_ms,
    };
  }

  #readMembers(): RoomMemberInfo[] {
    return this.#sql
      .exec(
        "SELECT member_id, display_name, token_hash, joined_at_ms, left_at_ms FROM members ORDER BY joined_at_ms ASC",
      )
      .map((raw) => {
        const r = decodeMember(raw);
        return {
          memberId: r.member_id,
          displayName: r.display_name,
          joinedAtMs: r.joined_at_ms,
          leftAtMs: r.left_at_ms,
        };
      });
  }

  #readActiveMembers(): RoomMemberInfo[] {
    return this.#readMembers().filter((m) => m.leftAtMs === null);
  }

  #readBindings(): MemberRunBinding[] {
    return this.#sql
      .exec(
        "SELECT run_number, member_id, attempt_id, updated_at_ms FROM member_run_bindings ORDER BY run_number ASC, updated_at_ms ASC",
      )
      .map((raw) => {
        const r = decodeBinding(raw);
        return {
          runNumber: r.run_number,
          memberId: r.member_id,
          attemptId: r.attempt_id,
          updatedAtMs: r.updated_at_ms,
        };
      });
  }

  #readStateSnapshot(): RoomStateSnapshot | null {
    const room = this.#readSummary();
    return room ? { room, members: this.#readMembers(), bindings: this.#readBindings() } : null;
  }

  #readHeadServerSeq(): number {
    return (
      this.#queryOne(decodeMaxSeq, "SELECT MAX(server_seq) AS max_seq FROM room_log")?.max_seq ?? 0
    );
  }

  #readMemberRow(memberId: string) {
    return this.#queryOne(
      decodeMember,
      "SELECT member_id, display_name, token_hash, joined_at_ms, left_at_ms FROM members WHERE member_id = ?",
      memberId,
    );
  }

  #findReceipt(entryId: string) {
    return this.#queryOne(
      decodeReceipt,
      "SELECT entry_id, kind, fingerprint, server_seq FROM mutation_receipts WHERE entry_id = ?",
      entryId,
    );
  }

  #findLogByEntryId(entryId: string): boolean {
    return (
      this.#sql.exec("SELECT 1 AS ok FROM room_log WHERE entry_id = ?", entryId)[0] !== undefined
    );
  }

  #appendLog(
    entryId: string,
    payload: RoomLogPayload,
    receivedAtMs: number,
    runNumber: number | null,
    memberId: string | null,
  ): RoomLogEntry {
    this.#sql.exec(
      `INSERT INTO room_log (entry_id, kind, run_number, member_id, payload_json, received_at_ms)
       VALUES (?, ?, ?, ?, ?, ?)`,
      entryId,
      payload.kind,
      runNumber,
      memberId,
      encodeLogPayloadJson(payload),
      receivedAtMs,
    );
    const serverSeq =
      this.#queryOne(decodeSeq, "SELECT last_insert_rowid() AS seq")?.seq ??
      this.#readHeadServerSeq();
    return { serverSeq, entryId, receivedAtMs, payload };
  }

  #maybeAdvanceRunFromVotesInTx(
    meta: RoomMetaRow,
    nextVotes: readonly string[],
    triggerEntryId: string,
    startedByMemberId: string,
    nowMs: number,
  ): RoomLogEntry | null {
    if (meta.phase !== "active") {
      this.#sql.exec(
        "UPDATE room_meta SET next_run_votes_json = ?, updated_at_ms = ? WHERE id = 1",
        encodeVotesJson(nextVotes),
        nowMs,
      );
      return null;
    }
    const activeMembers = this.#readActiveMembers();
    const voteSet = new Set(nextVotes);
    const filteredVotes = activeMembers
      .filter((m) => voteSet.has(m.memberId))
      .map((m) => m.memberId);

    if (activeMembers.length > 0 && filteredVotes.length === activeMembers.length) {
      const nextRunNumber = meta.active_run_number + 1;
      this.#sql.exec(
        "UPDATE room_meta SET active_run_number = ?, next_run_votes_json = '[]', updated_at_ms = ? WHERE id = 1",
        nextRunNumber,
        nowMs,
      );
      return this.#appendLog(
        triggerEntryId,
        { kind: "run_started", runNumber: nextRunNumber, startedByMemberId },
        nowMs,
        nextRunNumber,
        startedByMemberId,
      );
    }

    this.#sql.exec(
      "UPDATE room_meta SET next_run_votes_json = ?, updated_at_ms = ? WHERE id = 1",
      encodeVotesJson(filteredVotes),
      nowMs,
    );
    return null;
  }

  isInitialized(): boolean {
    return this.#readMeta() !== null;
  }

  getSnapshot(): (RoomStateSnapshot & { readonly headServerSeq: number }) | null {
    const snap = this.#readStateSnapshot();
    return snap ? { ...snap, headServerSeq: this.#readHeadServerSeq() } : null;
  }

  isMemberActive(memberId: string): boolean {
    if (!this.isInitialized()) return false;
    const row = this.#readMemberRow(memberId);
    return row !== null && row.left_at_ms === null;
  }

  authenticateMember(memberId: string, tokenHash: string): RoomMemberInfo | null {
    if (!this.isInitialized()) return null;
    const row = this.#readMemberRow(memberId);
    if (!row || row.left_at_ms !== null || !timingSafeEqualHex(row.token_hash, tokenHash)) {
      return null;
    }
    return {
      memberId: row.member_id,
      displayName: row.display_name,
      joinedAtMs: row.joined_at_ms,
      leftAtMs: row.left_at_ms,
    };
  }

  initRoom(params: {
    readonly roomCode: string;
    readonly requestId: string;
    readonly roomName: string;
    readonly displayName: string;
    readonly memberId: string;
    readonly tokenHash: string;
    readonly rules?: RunRules;
    readonly nowMs: number;
  }): RoomEngineResult<
    RoomStateSnapshot & { readonly headServerSeq: number; readonly created: boolean }
  > {
    return this.#sql.transactionSync(() => {
      const existing = this.#readMeta();
      if (existing) {
        if (
          existing.create_request_id === params.requestId &&
          existing.host_member_id === params.memberId &&
          this.authenticateMember(params.memberId, params.tokenHash)
        ) {
          const snap = this.getSnapshot();
          if (snap) return { ok: true, ...snap, created: false };
        }
        return fail("conflict", "Room code already exists.");
      }

      const roomName = params.roomName.trim();
      const displayName = params.displayName.trim();
      if (!roomName || !displayName) {
        return fail("invalid_message", "Room name and display name must not be empty.");
      }

      this.#sql.exec(
        `INSERT INTO room_meta (
           id, room_code, name, host_member_id, create_request_id, phase,
           setup_json, rules_json, active_run_number, next_run_votes_json,
           created_at_ms, updated_at_ms
         ) VALUES (1, ?, ?, ?, ?, 'lobby', ?, ?, 0, '[]', ?, ?)`,
        params.roomCode,
        roomName,
        params.memberId,
        params.requestId,
        encodeSetupJson(DEFAULT_ROOM_SETUP),
        encodeRulesJson(params.rules ?? DEFAULT_RUN_RULES),
        params.nowMs,
        params.nowMs,
      );
      this.#sql.exec(
        `INSERT INTO members (member_id, display_name, token_hash, joined_at_ms, left_at_ms)
         VALUES (?, ?, ?, ?, NULL)`,
        params.memberId,
        displayName,
        params.tokenHash,
        params.nowMs,
      );
      this.#appendLog(
        `${SYSTEM_ENTRY_PREFIX}join:${params.memberId}`,
        { kind: "member_joined", memberId: params.memberId, displayName },
        params.nowMs,
        null,
        params.memberId,
      );

      const snap = this.getSnapshot();
      return snap
        ? { ok: true, ...snap, created: true }
        : fail("internal_error", "Failed to create room.");
    });
  }

  joinRoom(params: {
    readonly displayName: string;
    readonly memberId: string;
    readonly tokenHash: string;
    readonly nowMs: number;
  }): RoomEngineResult<
    RoomStateSnapshot & {
      readonly headServerSeq: number;
      readonly appendedEntries: readonly RoomLogEntry[];
    }
  > {
    return this.#sql.transactionSync(() => {
      const meta = this.#readMeta();
      if (!meta) return fail("room_not_found", "Room not found.");

      const displayName = params.displayName.trim();
      if (!displayName) return fail("invalid_message", "Display name must not be empty.");

      const existingRow = this.#readMemberRow(params.memberId);
      if (existingRow) {
        if (!timingSafeEqualHex(existingRow.token_hash, params.tokenHash)) {
          return fail("unauthorized", "Member ID already exists with different credentials.");
        }
        if (existingRow.left_at_ms !== null) {
          return fail("unauthorized", "This member already left the room.");
        }
        if (meta.phase === "closed") {
          return fail("invalid_phase", "This lobby has been closed by the host.");
        }
        const snap = this.getSnapshot();
        return snap
          ? { ok: true, ...snap, appendedEntries: [] }
          : fail("internal_error", "Room metadata missing.");
      }

      if (meta.phase !== "lobby") {
        return fail(
          "invalid_phase",
          meta.phase === "closed"
            ? "This lobby has been closed by the host."
            : "This Soul Link has already started and is no longer accepting new players.",
        );
      }

      const activeCount =
        this.#queryOne(decodeCount, "SELECT COUNT(*) AS cnt FROM members WHERE left_at_ms IS NULL")
          ?.cnt ?? 0;
      if (activeCount >= MAX_ROOM_MEMBERS) {
        return fail(
          "room_full",
          `Room already has the maximum of ${MAX_ROOM_MEMBERS} active members.`,
        );
      }

      this.#sql.exec(
        `INSERT INTO members (member_id, display_name, token_hash, joined_at_ms, left_at_ms)
         VALUES (?, ?, ?, ?, NULL)`,
        params.memberId,
        displayName,
        params.tokenHash,
        params.nowMs,
      );
      this.#sql.exec("UPDATE room_meta SET updated_at_ms = ? WHERE id = 1", params.nowMs);
      const appended = [
        this.#appendLog(
          `${SYSTEM_ENTRY_PREFIX}join:${params.memberId}`,
          { kind: "member_joined", memberId: params.memberId, displayName },
          params.nowMs,
          null,
          params.memberId,
        ),
      ];
      const snap = this.getSnapshot();
      return snap
        ? { ok: true, ...snap, appendedEntries: appended }
        : fail("internal_error", "Room metadata missing.");
    });
  }

  // Canonical receipt-backed transaction runner for all 8 single-client room mutations.
  // Duplicate receipts are resolved BEFORE phase/revision guards so retries after state
  // transitions (e.g. replaying promote_room after room becomes active) stay idempotent.
  applyMutation(params: {
    readonly entryId: string;
    readonly memberId: string;
    readonly mutation: RoomMutation;
    readonly verifiedPresetSha256?: string;
    readonly verifiedReadyMemberIds?: readonly string[];
    readonly nowMs: number;
  }): RoomEngineResult<RoomMutationSuccess> {
    return this.#sql.transactionSync(() => {
      if (params.entryId.startsWith(SYSTEM_ENTRY_PREFIX)) {
        return fail("invalid_message", "Client entryId must not use reserved prefix.");
      }
      const meta = this.#readMeta();
      if (!meta) return fail("room_not_found", "Room not found.");

      const { mutation, entryId, memberId } = params;
      const prepared = this.#prepareMutationFingerprint(
        mutation,
        memberId,
        params.verifiedPresetSha256,
      );
      if (!prepared.ok) return prepared;

      const receipt = this.#findReceipt(entryId);
      if (receipt) {
        if (receipt.kind === mutation.action && receipt.fingerprint === prepared.fingerprint) {
          const snapshot = prepared.emitSnapshot ? this.#readStateSnapshot() : null;
          if (prepared.emitSnapshot && !snapshot) {
            return fail("internal_error", "Room metadata missing.");
          }
          const duplicateEffect: RoomMembershipEffect | undefined =
            mutation.action === "leave_room"
              ? { kind: "left", memberId, lobbyClosed: snapshot?.room.phase === "closed" }
              : mutation.action === "kick_member"
                ? { kind: "kicked", targetMemberId: mutation.targetMemberId }
                : undefined;
          return {
            ok: true,
            serverSeq: receipt.server_seq,
            duplicate: true,
            entries: [],
            ...(snapshot ? { snapshot } : {}),
            ...(duplicateEffect ? { membershipEffect: duplicateEffect } : {}),
          };
        }
        return fail("conflict", "Entry ID already used for a different mutation.");
      }
      if (this.#findLogByEntryId(entryId)) {
        return fail("conflict", "Entry ID already used for a different mutation.");
      }

      const exec = this.#executeMutationInTx(meta, params, prepared.normalizedSetup);
      if (!exec.ok) return exec;

      const serverSeq = exec.entries.at(-1)?.serverSeq ?? this.#readHeadServerSeq();
      this.#sql.exec(
        "INSERT INTO mutation_receipts (entry_id, kind, fingerprint, server_seq) VALUES (?, ?, ?, ?)",
        entryId,
        mutation.action,
        prepared.fingerprint,
        serverSeq,
      );

      const snapshot = prepared.emitSnapshot ? this.#readStateSnapshot() : null;
      if (prepared.emitSnapshot && !snapshot) {
        return fail("internal_error", "Room metadata missing.");
      }
      return {
        ok: true,
        serverSeq,
        duplicate: false,
        entries: exec.entries,
        ...(snapshot ? { snapshot } : {}),
        ...(exec.membershipEffect ? { membershipEffect: exec.membershipEffect } : {}),
      };
    });
  }

  #prepareMutationFingerprint(
    mutation: RoomMutation,
    memberId: string,
    verifiedPresetSha256?: string,
  ): RoomEngineResult<{
    readonly fingerprint: string;
    readonly emitSnapshot: boolean;
    readonly normalizedSetup?: {
      readonly gameId: string | null;
      readonly gameLabel: string | null;
      readonly preferredRomSha256: string | null;
    };
  }> {
    switch (mutation.action) {
      case "update_setup": {
        const gameId = mutation.gameId?.trim() || null;
        const gameLabel = gameId ? mutation.gameLabel?.trim() || null : null;
        const preferredRomSha256 = gameId ? mutation.preferredRomSha256?.trim() || null : null;
        if (gameId !== null && gameLabel === null) {
          return fail("invalid_message", "Game label is required when a game is selected.");
        }
        if (mutation.preset !== null) {
          const shape = validatePresetShape(mutation.preset);
          if (!shape.ok) return fail(shape.code, shape.message);
          if (
            verifiedPresetSha256 !== undefined &&
            !timingSafeEqualHex(verifiedPresetSha256, mutation.preset.sha256.toLowerCase())
          ) {
            return fail("invalid_message", "Preset SHA-256 checksum does not match payload bytes.");
          }
        }
        return {
          ok: true,
          emitSnapshot: true,
          normalizedSetup: { gameId, gameLabel, preferredRomSha256 },
          fingerprint: JSON.stringify([
            memberId,
            mutation.expectedSetupRevision,
            gameId,
            gameLabel,
            preferredRomSha256,
            mutation.preset,
            mutation.rules ?? null,
          ]),
        };
      }
      case "promote_room":
        return {
          ok: true,
          emitSnapshot: true,
          fingerprint: JSON.stringify([memberId, mutation.expectedSetupRevision]),
        };
      case "kick_member":
        return {
          ok: true,
          emitSnapshot: true,
          fingerprint: JSON.stringify([memberId, mutation.targetMemberId]),
        };
      case "vote_next_run":
        return {
          ok: true,
          emitSnapshot: true,
          fingerprint: JSON.stringify([memberId, mutation.expectedActiveRunNumber, mutation.ready]),
        };
      case "leave_room":
        return {
          ok: true,
          emitSnapshot: true,
          fingerprint: JSON.stringify([memberId]),
        };
      case "bind_attempt":
        return {
          ok: true,
          emitSnapshot: false,
          fingerprint: JSON.stringify([memberId, mutation.runNumber, mutation.attemptId]),
        };
      case "update_rules":
        return {
          ok: true,
          emitSnapshot: false,
          fingerprint: JSON.stringify([memberId, mutation.applyMode, mutation.rules]),
        };
      case "apply_link_override":
        return {
          ok: true,
          emitSnapshot: false,
          fingerprint: JSON.stringify([memberId, mutation.runNumber, mutation.override]),
        };
      default: {
        const exhaustive: never = mutation;
        return exhaustive;
      }
    }
  }

  #executeMutationInTx(
    meta: RoomMetaRow,
    params: {
      readonly entryId: string;
      readonly memberId: string;
      readonly mutation: RoomMutation;
      readonly verifiedReadyMemberIds?: readonly string[];
      readonly nowMs: number;
    },
    normalizedSetup?: {
      readonly gameId: string | null;
      readonly gameLabel: string | null;
      readonly preferredRomSha256: string | null;
    },
  ): RoomEngineResult<{
    readonly entries: readonly RoomLogEntry[];
    readonly membershipEffect?: RoomMembershipEffect;
  }> {
    const { mutation, entryId, memberId, nowMs } = params;

    switch (mutation.action) {
      case "update_setup": {
        if (meta.phase !== "lobby") {
          return fail("invalid_phase", "Room setup can only be modified while in the lobby.");
        }
        if (memberId !== meta.host_member_id) {
          return fail("forbidden", "Only the room host can update lobby setup.");
        }
        if (meta.setup_json.setupRevision !== mutation.expectedSetupRevision) {
          return fail(
            "stale_setup",
            `Setup is already at revision ${meta.setup_json.setupRevision}.`,
            {
              currentSetupRevision: meta.setup_json.setupRevision,
            },
          );
        }
        const nextSetup: RoomSetup = {
          setupRevision: meta.setup_json.setupRevision + 1,
          gameId: normalizedSetup?.gameId ?? null,
          gameLabel: normalizedSetup?.gameLabel ?? null,
          preferredRomSha256: normalizedSetup?.preferredRomSha256 ?? null,
          preset: mutation.preset,
        };
        this.#sql.exec(
          "UPDATE room_meta SET setup_json = ?, rules_json = ?, updated_at_ms = ? WHERE id = 1",
          encodeSetupJson(nextSetup),
          encodeRulesJson(mutation.rules ?? meta.rules_json),
          nowMs,
        );
        return { ok: true, entries: [] };
      }

      case "promote_room": {
        if (meta.phase !== "lobby") {
          return fail(
            "invalid_phase",
            meta.phase === "active"
              ? "Room has already started."
              : "Lobby has been closed and cannot be started.",
          );
        }
        if (memberId !== meta.host_member_id) {
          return fail("forbidden", "Only the room host can start the Soul Link.");
        }
        if (meta.setup_json.setupRevision !== mutation.expectedSetupRevision) {
          return fail(
            "stale_setup",
            `Setup is already at revision ${meta.setup_json.setupRevision}.`,
            {
              currentSetupRevision: meta.setup_json.setupRevision,
            },
          );
        }
        if (meta.setup_json.gameId === null) {
          return fail("not_ready", "Select a game before starting the Soul Link.");
        }
        const activeMembers = this.#readActiveMembers();
        if (activeMembers.length < 2) {
          return fail("not_ready", "At least 2 active players are required to start a Soul Link.");
        }
        const readySet = new Set(params.verifiedReadyMemberIds ?? []);
        const unready = activeMembers.filter((m) => !readySet.has(m.memberId));
        if (unready.length > 0) {
          return fail(
            "not_ready",
            `Waiting for players to be online and ready: ${unready.map((m) => m.displayName).join(", ")}.`,
          );
        }

        this.#sql.exec(
          "UPDATE room_meta SET phase = 'active', active_run_number = 1, next_run_votes_json = '[]', updated_at_ms = ? WHERE id = 1",
          nowMs,
        );
        const rulesEntry = this.#appendLog(
          `${SYSTEM_ENTRY_PREFIX}promote:rules`,
          {
            kind: "room_rules_updated",
            rules: meta.rules_json,
            updatedByMemberId: memberId,
            applyMode: "from_now",
          },
          nowMs,
          null,
          memberId,
        );
        const runEntry = this.#appendLog(
          entryId,
          { kind: "run_started", runNumber: 1, startedByMemberId: memberId },
          nowMs,
          1,
          memberId,
        );
        return { ok: true, entries: [rulesEntry, runEntry] };
      }

      case "kick_member": {
        if (meta.phase === "closed") return fail("invalid_phase", "Lobby is already closed.");
        if (memberId !== meta.host_member_id) {
          return fail("forbidden", "Only the room host can kick members.");
        }
        if (mutation.targetMemberId === memberId) {
          return fail("invalid_message", "Host cannot kick themselves.");
        }
        const targetRow = this.#readMemberRow(mutation.targetMemberId);
        if (!targetRow || targetRow.left_at_ms !== null) {
          return fail("conflict", "Target member is not active in this room.");
        }
        this.#sql.exec(
          "UPDATE members SET left_at_ms = ? WHERE member_id = ? AND left_at_ms IS NULL",
          nowMs,
          mutation.targetMemberId,
        );
        const entries: RoomLogEntry[] = [
          this.#appendLog(
            entryId,
            { kind: "member_left", memberId: mutation.targetMemberId },
            nowMs,
            null,
            mutation.targetMemberId,
          ),
        ];
        const remainingVotes = meta.next_run_votes_json.filter(
          (id) => id !== mutation.targetMemberId,
        );
        const advanced = this.#maybeAdvanceRunFromVotesInTx(
          meta,
          remainingVotes,
          `${SYSTEM_ENTRY_PREFIX}vote-advance:kick:${entryId}`,
          memberId,
          nowMs,
        );
        if (advanced) entries.push(advanced);
        return {
          ok: true,
          entries,
          membershipEffect: { kind: "kicked", targetMemberId: mutation.targetMemberId },
        };
      }

      case "vote_next_run": {
        if (meta.phase !== "active") {
          return fail(
            "invalid_phase",
            "Next-run votes are only allowed after the Soul Link has started.",
          );
        }
        if (meta.active_run_number !== mutation.expectedActiveRunNumber) {
          return fail("stale_run", `Active run is already #${meta.active_run_number}.`, {
            currentActiveRunNumber: meta.active_run_number,
          });
        }
        const nextVotes = new Set(meta.next_run_votes_json);
        if (mutation.ready) nextVotes.add(memberId);
        else nextVotes.delete(memberId);
        const advanced = this.#maybeAdvanceRunFromVotesInTx(
          meta,
          [...nextVotes],
          entryId,
          memberId,
          nowMs,
        );
        return { ok: true, entries: advanced ? [advanced] : [] };
      }

      case "bind_attempt": {
        if (meta.phase !== "active") {
          return fail(
            "invalid_phase",
            "Attempts can only be bound after the Soul Link has started.",
          );
        }
        if (
          !Number.isInteger(mutation.runNumber) ||
          mutation.runNumber < 1 ||
          mutation.runNumber > meta.active_run_number
        ) {
          return fail(
            "invalid_binding",
            `Run #${mutation.runNumber} does not exist (active run is #${meta.active_run_number}).`,
          );
        }
        const existingRun =
          this.#queryOne(
            decodeRunNumber,
            "SELECT run_number FROM member_attempt_runs WHERE member_id = ? AND attempt_id = ?",
            memberId,
            mutation.attemptId,
          )?.run_number ?? null;
        if (existingRun !== null && existingRun !== mutation.runNumber) {
          return fail(
            "conflict",
            `Attempt ${mutation.attemptId} is already bound to Run #${existingRun}.`,
          );
        }
        this.#sql.exec(
          "INSERT INTO member_attempt_runs (member_id, attempt_id, run_number) VALUES (?, ?, ?) ON CONFLICT(member_id, attempt_id) DO NOTHING",
          memberId,
          mutation.attemptId,
          mutation.runNumber,
        );
        this.#sql.exec(
          `INSERT INTO member_run_bindings (run_number, member_id, attempt_id, updated_at_ms)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(run_number, member_id) DO UPDATE
           SET attempt_id = excluded.attempt_id, updated_at_ms = excluded.updated_at_ms`,
          mutation.runNumber,
          memberId,
          mutation.attemptId,
          nowMs,
        );
        this.#sql.exec("UPDATE room_meta SET updated_at_ms = ? WHERE id = 1", nowMs);
        const entry = this.#appendLog(
          entryId,
          {
            kind: "member_binding",
            runNumber: mutation.runNumber,
            memberId,
            attemptId: mutation.attemptId,
          },
          nowMs,
          mutation.runNumber,
          memberId,
        );
        return { ok: true, entries: [entry] };
      }

      case "update_rules": {
        if (meta.phase !== "active") {
          return fail(
            "invalid_phase",
            "Use lobby setup to edit rules before the Soul Link starts.",
          );
        }
        this.#sql.exec(
          "UPDATE room_meta SET rules_json = ?, updated_at_ms = ? WHERE id = 1",
          encodeRulesJson(mutation.rules),
          nowMs,
        );
        const entry = this.#appendLog(
          entryId,
          {
            kind: "room_rules_updated",
            rules: mutation.rules,
            updatedByMemberId: memberId,
            applyMode: mutation.applyMode,
          },
          nowMs,
          null,
          memberId,
        );
        return { ok: true, entries: [entry] };
      }

      case "apply_link_override": {
        if (meta.phase !== "active") {
          return fail(
            "invalid_phase",
            "Link overrides are only allowed after the Soul Link has started.",
          );
        }
        if (
          !Number.isInteger(mutation.runNumber) ||
          mutation.runNumber < 1 ||
          mutation.runNumber > meta.active_run_number
        ) {
          return fail("invalid_binding", `Run #${mutation.runNumber} does not exist.`);
        }
        this.#sql.exec("UPDATE room_meta SET updated_at_ms = ? WHERE id = 1", nowMs);
        const entry = this.#appendLog(
          entryId,
          {
            kind: "link_override",
            runNumber: mutation.runNumber,
            byMemberId: memberId,
            override: mutation.override,
          },
          nowMs,
          mutation.runNumber,
          memberId,
        );
        return { ok: true, entries: [entry] };
      }

      case "leave_room": {
        if (meta.phase === "closed") return fail("invalid_phase", "Lobby is already closed.");
        this.#sql.exec(
          "UPDATE members SET left_at_ms = ? WHERE member_id = ? AND left_at_ms IS NULL",
          nowMs,
          memberId,
        );
        const entries: RoomLogEntry[] = [
          this.#appendLog(entryId, { kind: "member_left", memberId }, nowMs, null, memberId),
        ];
        const lobbyClosed = meta.phase === "lobby" && memberId === meta.host_member_id;
        if (lobbyClosed) {
          this.#sql.exec(
            "UPDATE room_meta SET phase = 'closed', next_run_votes_json = '[]', updated_at_ms = ? WHERE id = 1",
            nowMs,
          );
        } else {
          const remainingVotes = meta.next_run_votes_json.filter((id) => id !== memberId);
          const advanced = this.#maybeAdvanceRunFromVotesInTx(
            meta,
            remainingVotes,
            `${SYSTEM_ENTRY_PREFIX}vote-advance:leave:${entryId}`,
            memberId,
            nowMs,
          );
          if (advanced) entries.push(advanced);
        }
        return {
          ok: true,
          entries,
          membershipEffect: { kind: "left", memberId, lobbyClosed },
        };
      }
      default: {
        const exhaustive: never = mutation;
        return exhaustive;
      }
    }
  }

  pushEvents(params: {
    readonly memberId: string;
    readonly runNumber: number;
    readonly attemptId: string;
    readonly events: readonly PushAttemptEventItem[];
    readonly nowMs: number;
  }): RoomEngineResult<{
    readonly ackedClientSeq: number;
    readonly results: readonly PushEventAckItem[];
    readonly newlyAppended: readonly RoomLogEntry[];
  }> {
    if (params.events.length > MAX_PUSH_EVENTS_PER_BATCH) {
      return fail(
        "payload_too_large",
        `At most ${MAX_PUSH_EVENTS_PER_BATCH} events may be pushed per batch.`,
      );
    }

    return this.#sql.transactionSync(() => {
      const meta = this.#readMeta();
      if (!meta) return fail("room_not_found", "Room not found.");
      if (meta.phase !== "active") {
        return fail("invalid_phase", "Events can only be pushed after the Soul Link has started.");
      }

      const boundRun =
        this.#queryOne(
          decodeRunNumber,
          "SELECT run_number FROM member_attempt_runs WHERE member_id = ? AND attempt_id = ?",
          params.memberId,
          params.attemptId,
        )?.run_number ?? null;
      if (boundRun !== params.runNumber) {
        return fail(
          "invalid_binding",
          `Attempt ${params.attemptId} is not bound to Run #${params.runNumber} for this member.`,
        );
      }

      let currentMaxClientSeq =
        this.#queryOne(
          decodeMaxSeq,
          "SELECT MAX(client_seq) AS max_seq FROM attempt_event_index WHERE member_id = ? AND attempt_id = ?",
          params.memberId,
          params.attemptId,
        )?.max_seq ?? 0;

      const sortedEvents = params.events.toSorted((a, b) => a.clientSeq - b.clientSeq);
      const results: PushEventAckItem[] = [];
      const newlyAppended: RoomLogEntry[] = [];
      const pendingInserts: {
        readonly item: PushAttemptEventItem;
        readonly fingerprint: string;
      }[] = [];
      const seenIds = new Set<string>();
      const seenSeqs = new Set<number>();
      let expectedNextSeq = currentMaxClientSeq + 1;

      // Validate the entire batch before mutating so partial batches never commit on error.
      for (const item of sortedEvents) {
        if (
          item.entryId.startsWith(SYSTEM_ENTRY_PREFIX) ||
          !Number.isInteger(item.clientSeq) ||
          item.clientSeq < 1 ||
          !Number.isInteger(item.observedServerSeq) ||
          item.observedServerSeq < 0
        ) {
          return fail("invalid_message", "Invalid entryId, clientSeq, or observedServerSeq.");
        }
        if (seenIds.has(item.entryId) || seenSeqs.has(item.clientSeq)) {
          return fail(
            "conflict",
            `Duplicate entryId or clientSeq within push_events batch (${item.entryId} / #${item.clientSeq}).`,
          );
        }
        seenIds.add(item.entryId);
        seenSeqs.add(item.clientSeq);

        const fingerprint = computeEventFingerprint(params.runNumber, params.attemptId, item);
        const byId = this.#queryOne(
          decodeEventIndex,
          "SELECT member_id, attempt_id, client_seq, entry_id, server_seq, fingerprint FROM attempt_event_index WHERE entry_id = ?",
          item.entryId,
        );
        if (byId) {
          if (
            byId.member_id === params.memberId &&
            byId.attempt_id === params.attemptId &&
            byId.client_seq === item.clientSeq &&
            byId.fingerprint === fingerprint
          ) {
            results.push({
              entryId: byId.entry_id,
              clientSeq: byId.client_seq,
              serverSeq: byId.server_seq,
            });
            continue;
          }
          return fail(
            "conflict",
            `Event ${item.entryId} conflicts with an already persisted event.`,
          );
        }

        const seqConflict = this.#sql.exec(
          "SELECT 1 AS ok FROM attempt_event_index WHERE member_id = ? AND attempt_id = ? AND client_seq = ?",
          params.memberId,
          params.attemptId,
          item.clientSeq,
        )[0];
        if (seqConflict) {
          return fail(
            "conflict",
            `Client sequence #${item.clientSeq} already exists with a different event.`,
          );
        }

        if (this.#findLogByEntryId(item.entryId) || this.#findReceipt(item.entryId)) {
          return fail("conflict", `Entry ID ${item.entryId} is already used in the room log.`);
        }

        if (item.clientSeq !== expectedNextSeq) {
          return fail(
            "sequence_gap",
            `Expected clientSeq ${expectedNextSeq}, received ${item.clientSeq}.`,
            { expectedClientSeq: expectedNextSeq },
          );
        }

        pendingInserts.push({ item, fingerprint });
        expectedNextSeq += 1;
      }

      for (const { item, fingerprint } of pendingInserts) {
        const entry = this.#appendLog(
          item.entryId,
          {
            kind: "attempt_event",
            eventId: item.eventId,
            runNumber: params.runNumber,
            memberId: params.memberId,
            attemptId: params.attemptId,
            clientSeq: item.clientSeq,
            source: item.source,
            epoch: item.epoch,
            frame: item.frame,
            createdAtMs: item.createdAtMs,
            observedServerSeq: item.observedServerSeq,
            payload: item.payload,
          },
          params.nowMs,
          params.runNumber,
          params.memberId,
        );
        this.#sql.exec(
          `INSERT INTO attempt_event_index (
             member_id, attempt_id, client_seq, entry_id, server_seq, fingerprint
           ) VALUES (?, ?, ?, ?, ?, ?)`,
          params.memberId,
          params.attemptId,
          item.clientSeq,
          item.entryId,
          entry.serverSeq,
          fingerprint,
        );
        newlyAppended.push(entry);
        results.push({
          entryId: item.entryId,
          clientSeq: item.clientSeq,
          serverSeq: entry.serverSeq,
        });
        currentMaxClientSeq = Math.max(currentMaxClientSeq, item.clientSeq);
      }

      if (newlyAppended.length > 0) {
        this.#sql.exec("UPDATE room_meta SET updated_at_ms = ? WHERE id = 1", params.nowMs);
      }

      return { ok: true, ackedClientSeq: currentMaxClientSeq, results, newlyAppended };
    });
  }

  readLogPage(
    sinceServerSeq: number,
    maxRows = MAX_SYNC_PAGE_ROWS,
    maxBytes = MAX_SYNC_PAGE_BYTES,
  ): {
    readonly headServerSeq: number;
    readonly entries: readonly RoomLogEntry[];
    readonly hasMore: boolean;
    readonly nextSinceServerSeq: number;
  } {
    const safeSince = Number.isInteger(sinceServerSeq) && sinceServerSeq >= 0 ? sinceServerSeq : 0;
    const headServerSeq = this.#readHeadServerSeq();
    const query = `SELECT server_seq, entry_id, payload_json, received_at_ms
       FROM room_log WHERE server_seq > ? ORDER BY server_seq ASC LIMIT ?`;
    const rowIterable = this.#sql.iterate
      ? this.#sql.iterate(query, safeSince, maxRows + 1)
      : this.#sql.exec(query, safeSince, maxRows + 1);

    const entries: RoomLogEntry[] = [];
    let byteCount = 0;
    let hasMore = false;

    for (const raw of rowIterable) {
      if (entries.length >= maxRows) {
        hasMore = true;
        break;
      }
      const row = decodeLog(raw);
      const rowBytes =
        textEncoder.encode(row.payload_json).byteLength +
        textEncoder.encode(row.entry_id).byteLength +
        96;
      if (entries.length > 0 && byteCount + rowBytes > maxBytes) {
        hasMore = true;
        break;
      }
      entries.push(parseLogEntry(raw));
      byteCount += rowBytes;
    }

    const lastEntry = entries.at(-1);
    return {
      headServerSeq,
      entries,
      hasMore,
      nextSinceServerSeq: lastEntry ? lastEntry.serverSeq : Math.min(safeSince, headServerSeq),
    };
  }
}
