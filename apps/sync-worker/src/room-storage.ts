import {
  DEFAULT_ROOM_SETUP,
  DEFAULT_RUN_RULES,
  MAX_POST_OPTIONS_JSON_BYTES,
  MAX_PRESET_DECODED_BYTES,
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
  type RoomPresetPayload,
  type RoomSetup,
  type RoomSummary,
  type RuleApplyMode,
  type RunRules,
  type SoulLinkOverridePayload,
  type SyncErrorCode,
} from "@lockin/domain";
import { Schema } from "effect";
import { timingSafeEqualHex } from "./room-code.ts";

export type SqlBinding = string | number | null;

export interface SqlStorageLike {
  exec(query: string, ...bindings: readonly SqlBinding[]): readonly Record<string, unknown>[];
  iterate?(query: string, ...bindings: readonly SqlBinding[]): Iterable<Record<string, unknown>>;
  transactionSync<T>(fn: () => T): T;
}

const SYSTEM_ENTRY_PREFIX = "sys:";
const BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;
const SHA256_HEX_PATTERN = /^[0-9a-f]{64}$/i;

function isReservedClientEntryId(entryId: string): boolean {
  return entryId.startsWith(SYSTEM_ENTRY_PREFIX);
}

function validatePresetPayload(
  preset: RoomPresetPayload,
  verifiedSha256?: string,
): RoomEngineError | null {
  const b64 = preset.bytesBase64;
  if (b64.length === 0 || b64.length % 4 !== 0 || !BASE64_PATTERN.test(b64)) {
    return {
      ok: false,
      code: "invalid_message",
      message: "Preset payload is not valid base64.",
    };
  }
  if (!SHA256_HEX_PATTERN.test(preset.sha256)) {
    return {
      ok: false,
      code: "invalid_message",
      message: "Preset SHA-256 must be a 64-character hex digest.",
    };
  }
  if (
    verifiedSha256 !== undefined &&
    !timingSafeEqualHex(verifiedSha256, preset.sha256.toLowerCase())
  ) {
    return {
      ok: false,
      code: "invalid_message",
      message: "Preset SHA-256 checksum does not match payload bytes.",
    };
  }
  const padding = b64.endsWith("==") ? 2 : b64.endsWith("=") ? 1 : 0;
  const decodedBytes = (b64.length / 4) * 3 - padding;
  if (decodedBytes <= 0) {
    return {
      ok: false,
      code: "invalid_message",
      message: "Preset payload must not be empty.",
    };
  }
  if (decodedBytes > MAX_PRESET_DECODED_BYTES) {
    return {
      ok: false,
      code: "payload_too_large",
      message: `Preset exceeds maximum size of ${MAX_PRESET_DECODED_BYTES} bytes.`,
    };
  }
  if (preset.postOptions !== undefined) {
    const encodedSize = textEncoder.encode(JSON.stringify(preset.postOptions)).byteLength;
    if (encodedSize > MAX_POST_OPTIONS_JSON_BYTES) {
      return {
        ok: false,
        code: "payload_too_large",
        message: `Preset post-options exceed maximum size of ${MAX_POST_OPTIONS_JSON_BYTES} bytes.`,
      };
    }
  }
  return null;
}

export interface RoomEngineError {
  readonly ok: false;
  readonly code: SyncErrorCode;
  readonly message: string;
  readonly expectedClientSeq?: number;
  readonly currentActiveRunNumber?: number;
  readonly currentSetupRevision?: number;
}

export type RoomEngineResult<T> = ({ readonly ok: true } & T) | RoomEngineError;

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

const AttemptRunRowSchema = Schema.Struct({
  run_number: Schema.Number,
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

const AttemptEventIndexRowSchema = Schema.Struct({
  member_id: Schema.String,
  attempt_id: Schema.String,
  client_seq: Schema.Number,
  entry_id: Schema.String,
  server_seq: Schema.Number,
  fingerprint: Schema.String,
});

const MaxSeqRowSchema = Schema.Struct({
  max_seq: Schema.NullOr(Schema.Number),
});

const CountRowSchema = Schema.Struct({
  cnt: Schema.Number,
});

const LastInsertRowSchema = Schema.Struct({
  seq: Schema.Number,
});

const decodeRoomMetaRow = Schema.decodeUnknownSync(RoomMetaRowSchema);
const decodeMemberRow = Schema.decodeUnknownSync(MemberRowSchema);
const decodeBindingRow = Schema.decodeUnknownSync(BindingRowSchema);
const decodeAttemptRunRow = Schema.decodeUnknownSync(AttemptRunRowSchema);
const decodeLogRow = Schema.decodeUnknownSync(LogRowSchema);
const decodeReceiptRow = Schema.decodeUnknownSync(ReceiptRowSchema);
const decodeEventIndexRow = Schema.decodeUnknownSync(AttemptEventIndexRowSchema);
const decodeMaxSeqRow = Schema.decodeUnknownSync(MaxSeqRowSchema);
const decodeCountRow = Schema.decodeUnknownSync(CountRowSchema);
const decodeLastInsertRow = Schema.decodeUnknownSync(LastInsertRowSchema);
const decodeLogPayloadJson = Schema.decodeUnknownSync(Schema.fromJsonString(RoomLogPayloadSchema));
const encodeLogPayloadJson = Schema.encodeSync(Schema.fromJsonString(RoomLogPayloadSchema));
const encodeRulesJson = Schema.encodeSync(Schema.fromJsonString(WireRunRulesSchema));
const encodeSetupJson = Schema.encodeSync(Schema.fromJsonString(RoomSetupSchema));
const encodeNextRunVotesJson = Schema.encodeSync(NextRunVotesJsonSchema);

const textEncoder = new TextEncoder();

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

function parseLogEntry(raw: Record<string, unknown>): RoomLogEntry {
  const row = decodeLogRow(raw);
  return {
    serverSeq: row.server_seq,
    entryId: row.entry_id,
    receivedAtMs: row.received_at_ms,
    payload: decodeLogPayloadJson(row.payload_json),
  };
}

export class RoomEngine {
  readonly #sql: SqlStorageLike;

  constructor(sql: SqlStorageLike) {
    this.#sql = sql;
    this.#initSchema();
  }

  #initSchema(): void {
    this.#sql.exec(`
      CREATE TABLE IF NOT EXISTS room_meta (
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
      )
    `);
    this.#sql.exec(`
      CREATE TABLE IF NOT EXISTS members (
        member_id TEXT PRIMARY KEY,
        display_name TEXT NOT NULL,
        token_hash TEXT NOT NULL,
        joined_at_ms INTEGER NOT NULL,
        left_at_ms INTEGER
      )
    `);
    this.#sql.exec(`
      CREATE TABLE IF NOT EXISTS member_run_bindings (
        run_number INTEGER NOT NULL,
        member_id TEXT NOT NULL,
        attempt_id TEXT NOT NULL,
        updated_at_ms INTEGER NOT NULL,
        PRIMARY KEY (run_number, member_id)
      )
    `);
    this.#sql.exec(`
      CREATE TABLE IF NOT EXISTS member_attempt_runs (
        member_id TEXT NOT NULL,
        attempt_id TEXT NOT NULL,
        run_number INTEGER NOT NULL,
        PRIMARY KEY (member_id, attempt_id)
      )
    `);
    this.#sql.exec(`
      CREATE TABLE IF NOT EXISTS room_log (
        server_seq INTEGER PRIMARY KEY AUTOINCREMENT,
        entry_id TEXT NOT NULL UNIQUE,
        kind TEXT NOT NULL,
        run_number INTEGER,
        member_id TEXT,
        payload_json TEXT NOT NULL,
        received_at_ms INTEGER NOT NULL
      )
    `);
    this.#sql.exec(`
      CREATE TABLE IF NOT EXISTS mutation_receipts (
        entry_id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        fingerprint TEXT NOT NULL,
        server_seq INTEGER NOT NULL
      )
    `);
    this.#sql.exec(`
      CREATE TABLE IF NOT EXISTS attempt_event_index (
        member_id TEXT NOT NULL,
        attempt_id TEXT NOT NULL,
        client_seq INTEGER NOT NULL,
        entry_id TEXT NOT NULL UNIQUE,
        server_seq INTEGER NOT NULL,
        fingerprint TEXT NOT NULL,
        PRIMARY KEY (member_id, attempt_id, client_seq)
      )
    `);
  }

  #readMeta(): Schema.Schema.Type<typeof RoomMetaRowSchema> | null {
    const rows = this.#sql.exec("SELECT * FROM room_meta WHERE id = 1");
    const first = rows[0];
    return first ? decodeRoomMetaRow(first) : null;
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
    const rows = this.#sql.exec(
      "SELECT member_id, display_name, token_hash, joined_at_ms, left_at_ms FROM members ORDER BY joined_at_ms ASC",
    );
    return rows.map((raw) => {
      const row = decodeMemberRow(raw);
      return {
        memberId: row.member_id,
        displayName: row.display_name,
        joinedAtMs: row.joined_at_ms,
        leftAtMs: row.left_at_ms,
      };
    });
  }

  #readActiveMembers(): RoomMemberInfo[] {
    return this.#readMembers().filter((m) => m.leftAtMs === null);
  }

  #readBindings(): MemberRunBinding[] {
    const rows = this.#sql.exec(
      "SELECT run_number, member_id, attempt_id, updated_at_ms FROM member_run_bindings ORDER BY run_number ASC, updated_at_ms ASC",
    );
    return rows.map((raw) => {
      const row = decodeBindingRow(raw);
      return {
        runNumber: row.run_number,
        memberId: row.member_id,
        attemptId: row.attempt_id,
        updatedAtMs: row.updated_at_ms,
      };
    });
  }

  #readHeadServerSeq(): number {
    const rows = this.#sql.exec("SELECT MAX(server_seq) AS max_seq FROM room_log");
    const first = rows[0];
    if (!first) return 0;
    return decodeMaxSeqRow(first).max_seq ?? 0;
  }

  #findReceipt(entryId: string): Schema.Schema.Type<typeof ReceiptRowSchema> | null {
    const rows = this.#sql.exec(
      "SELECT entry_id, kind, fingerprint, server_seq FROM mutation_receipts WHERE entry_id = ?",
      entryId,
    );
    const first = rows[0];
    return first ? decodeReceiptRow(first) : null;
  }

  #recordReceipt(entryId: string, kind: string, fingerprint: string, serverSeq: number): void {
    this.#sql.exec(
      `INSERT INTO mutation_receipts (entry_id, kind, fingerprint, server_seq)
       VALUES (?, ?, ?, ?)`,
      entryId,
      kind,
      fingerprint,
      serverSeq,
    );
  }

  #appendLog(
    entryId: string,
    payload: RoomLogPayload,
    receivedAtMs: number,
    runNumber: number | null,
    memberId: string | null,
  ): RoomLogEntry {
    const payloadJson = encodeLogPayloadJson(payload);
    this.#sql.exec(
      `INSERT INTO room_log (entry_id, kind, run_number, member_id, payload_json, received_at_ms)
       VALUES (?, ?, ?, ?, ?, ?)`,
      entryId,
      payload.kind,
      runNumber,
      memberId,
      payloadJson,
      receivedAtMs,
    );
    const idRow = this.#sql.exec("SELECT last_insert_rowid() AS seq")[0];
    const serverSeq = idRow ? decodeLastInsertRow(idRow).seq : this.#readHeadServerSeq();
    return {
      serverSeq,
      entryId,
      receivedAtMs,
      payload,
    };
  }

  #findLogByEntryId(
    entryId: string,
  ): { readonly entry: RoomLogEntry; readonly payloadJson: string } | null {
    const rows = this.#sql.exec(
      "SELECT server_seq, entry_id, payload_json, received_at_ms FROM room_log WHERE entry_id = ?",
      entryId,
    );
    const first = rows[0];
    if (!first) return null;
    const row = decodeLogRow(first);
    return {
      entry: parseLogEntry(first),
      payloadJson: row.payload_json,
    };
  }

  #bindAttemptInTx(
    runNumber: number,
    memberId: string,
    attemptId: string,
    nowMs: number,
  ): RoomEngineError | null {
    const existingAttemptRunRows = this.#sql.exec(
      "SELECT run_number FROM member_attempt_runs WHERE member_id = ? AND attempt_id = ?",
      memberId,
      attemptId,
    );
    const existingAttemptRun = existingAttemptRunRows[0]
      ? decodeAttemptRunRow(existingAttemptRunRows[0]).run_number
      : null;
    if (existingAttemptRun !== null && existingAttemptRun !== runNumber) {
      return {
        ok: false,
        code: "conflict",
        message: `Attempt ${attemptId} is already bound to Run #${existingAttemptRun}.`,
      };
    }

    this.#sql.exec(
      `INSERT INTO member_attempt_runs (member_id, attempt_id, run_number)
       VALUES (?, ?, ?)
       ON CONFLICT(member_id, attempt_id) DO NOTHING`,
      memberId,
      attemptId,
      runNumber,
    );
    this.#sql.exec(
      `INSERT INTO member_run_bindings (run_number, member_id, attempt_id, updated_at_ms)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(run_number, member_id) DO UPDATE
       SET attempt_id = excluded.attempt_id, updated_at_ms = excluded.updated_at_ms`,
      runNumber,
      memberId,
      attemptId,
      nowMs,
    );
    return null;
  }

  #maybeAdvanceRunFromVotesInTx(
    meta: Schema.Schema.Type<typeof RoomMetaRowSchema>,
    nextVotes: readonly string[],
    triggerEntryId: string,
    startedByMemberId: string,
    nowMs: number,
  ): { readonly advancedEntry: RoomLogEntry | null; readonly newRunNumber: number } {
    if (meta.phase !== "active") {
      this.#sql.exec(
        "UPDATE room_meta SET next_run_votes_json = ?, updated_at_ms = ? WHERE id = 1",
        encodeNextRunVotesJson(nextVotes),
        nowMs,
      );
      return { advancedEntry: null, newRunNumber: meta.active_run_number };
    }

    const activeMembers = this.#readActiveMembers();
    const voteSet = new Set(nextVotes);
    const filteredVotes = activeMembers
      .filter((m) => voteSet.has(m.memberId))
      .map((m) => m.memberId);

    if (activeMembers.length > 0 && filteredVotes.length === activeMembers.length) {
      const nextRunNumber = meta.active_run_number + 1;
      this.#sql.exec(
        `UPDATE room_meta
         SET active_run_number = ?, next_run_votes_json = ?, updated_at_ms = ?
         WHERE id = 1`,
        nextRunNumber,
        encodeNextRunVotesJson([]),
        nowMs,
      );
      const entry = this.#appendLog(
        triggerEntryId,
        {
          kind: "run_started",
          runNumber: nextRunNumber,
          startedByMemberId,
        },
        nowMs,
        nextRunNumber,
        startedByMemberId,
      );
      return { advancedEntry: entry, newRunNumber: nextRunNumber };
    }

    this.#sql.exec(
      "UPDATE room_meta SET next_run_votes_json = ?, updated_at_ms = ? WHERE id = 1",
      encodeNextRunVotesJson(filteredVotes),
      nowMs,
    );
    return { advancedEntry: null, newRunNumber: meta.active_run_number };
  }

  isInitialized(): boolean {
    return this.#readMeta() !== null;
  }

  getSnapshot(): {
    readonly room: RoomSummary;
    readonly members: readonly RoomMemberInfo[];
    readonly bindings: readonly MemberRunBinding[];
    readonly headServerSeq: number;
  } | null {
    const room = this.#readSummary();
    if (!room) return null;
    return {
      room,
      members: this.#readMembers(),
      bindings: this.#readBindings(),
      headServerSeq: this.#readHeadServerSeq(),
    };
  }

  #readMemberRow(memberId: string): Schema.Schema.Type<typeof MemberRowSchema> | null {
    const rows = this.#sql.exec(
      "SELECT member_id, display_name, token_hash, joined_at_ms, left_at_ms FROM members WHERE member_id = ?",
      memberId,
    );
    const first = rows[0];
    return first ? decodeMemberRow(first) : null;
  }

  isMemberActive(memberId: string): boolean {
    if (!this.isInitialized()) return false;
    const row = this.#readMemberRow(memberId);
    return row !== null && row.left_at_ms === null;
  }

  authenticateMember(memberId: string, tokenHash: string): RoomMemberInfo | null {
    if (!this.isInitialized()) return null;
    const row = this.#readMemberRow(memberId);
    if (!row || row.left_at_ms !== null) return null;
    if (!timingSafeEqualHex(row.token_hash, tokenHash)) return null;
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
  }): RoomEngineResult<{
    readonly room: RoomSummary;
    readonly members: readonly RoomMemberInfo[];
    readonly bindings: readonly MemberRunBinding[];
    readonly headServerSeq: number;
    readonly created: boolean;
  }> {
    return this.#sql.transactionSync(() => {
      const existing = this.#readMeta();
      if (existing) {
        if (
          existing.create_request_id === params.requestId &&
          existing.host_member_id === params.memberId
        ) {
          const auth = this.authenticateMember(params.memberId, params.tokenHash);
          const room = auth ? this.#readSummary() : null;
          if (room) {
            return {
              ok: true,
              room,
              members: this.#readMembers(),
              bindings: this.#readBindings(),
              headServerSeq: this.#readHeadServerSeq(),
              created: false,
            };
          }
        }
        return {
          ok: false,
          code: "conflict",
          message: "Room code already exists.",
        };
      }

      const rules = params.rules ?? DEFAULT_RUN_RULES;
      const roomName = params.roomName.trim();
      const displayName = params.displayName.trim();
      if (!roomName || !displayName) {
        return {
          ok: false,
          code: "invalid_message",
          message: "Room name and display name must not be empty.",
        };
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
        encodeRulesJson(rules),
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

      const room = this.#readSummary();
      if (!room) {
        return { ok: false, code: "internal_error", message: "Failed to create room." };
      }
      return {
        ok: true,
        room,
        members: this.#readMembers(),
        bindings: this.#readBindings(),
        headServerSeq: this.#readHeadServerSeq(),
        created: true,
      };
    });
  }

  joinRoom(params: {
    readonly displayName: string;
    readonly memberId: string;
    readonly tokenHash: string;
    readonly nowMs: number;
  }): RoomEngineResult<{
    readonly room: RoomSummary;
    readonly members: readonly RoomMemberInfo[];
    readonly bindings: readonly MemberRunBinding[];
    readonly headServerSeq: number;
    readonly appendedEntries: readonly RoomLogEntry[];
  }> {
    return this.#sql.transactionSync(() => {
      const meta = this.#readMeta();
      if (!meta) {
        return { ok: false, code: "room_not_found", message: "Room not found." };
      }

      const displayName = params.displayName.trim();
      if (!displayName) {
        return {
          ok: false,
          code: "invalid_message",
          message: "Display name must not be empty.",
        };
      }

      const existingRow = this.#readMemberRow(params.memberId);

      if (existingRow) {
        if (!timingSafeEqualHex(existingRow.token_hash, params.tokenHash)) {
          return {
            ok: false,
            code: "unauthorized",
            message: "Member ID already exists with different credentials.",
          };
        }
        if (existingRow.left_at_ms !== null) {
          return {
            ok: false,
            code: "unauthorized",
            message: "This member already left the room.",
          };
        }
        if (meta.phase === "closed") {
          return {
            ok: false,
            code: "invalid_phase",
            message: "This lobby has been closed by the host.",
          };
        }
        const room = this.#readSummary();
        if (!room) {
          return { ok: false, code: "internal_error", message: "Room metadata missing." };
        }
        return {
          ok: true,
          room,
          members: this.#readMembers(),
          bindings: this.#readBindings(),
          headServerSeq: this.#readHeadServerSeq(),
          appendedEntries: [],
        };
      }

      if (meta.phase !== "lobby") {
        return {
          ok: false,
          code: "invalid_phase",
          message:
            meta.phase === "closed"
              ? "This lobby has been closed by the host."
              : "This Soul Link has already started and is no longer accepting new players.",
        };
      }

      const activeCountRow = this.#sql.exec(
        "SELECT COUNT(*) AS cnt FROM members WHERE left_at_ms IS NULL",
      )[0];
      const activeCount = activeCountRow ? decodeCountRow(activeCountRow).cnt : 0;
      if (activeCount >= MAX_ROOM_MEMBERS) {
        return {
          ok: false,
          code: "room_full",
          message: `Room already has the maximum of ${MAX_ROOM_MEMBERS} active members.`,
        };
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

      const room = this.#readSummary();
      if (!room) {
        return { ok: false, code: "internal_error", message: "Room metadata missing." };
      }
      return {
        ok: true,
        room,
        members: this.#readMembers(),
        bindings: this.#readBindings(),
        headServerSeq: this.#readHeadServerSeq(),
        appendedEntries: appended,
      };
    });
  }

  updateSetup(params: {
    readonly entryId: string;
    readonly memberId: string;
    readonly expectedSetupRevision: number;
    readonly gameId: string | null;
    readonly gameLabel: string | null;
    readonly preferredRomSha256: string | null;
    readonly preset: RoomPresetPayload | null;
    readonly verifiedPresetSha256?: string;
    readonly rules?: RunRules;
    readonly nowMs: number;
  }): RoomEngineResult<{
    readonly room: RoomSummary;
    readonly members: readonly RoomMemberInfo[];
    readonly bindings: readonly MemberRunBinding[];
    readonly serverSeq: number;
    readonly duplicate: boolean;
  }> {
    return this.#sql.transactionSync(() => {
      if (isReservedClientEntryId(params.entryId)) {
        return {
          ok: false,
          code: "invalid_message",
          message: "Client entryId must not use reserved prefix.",
        };
      }
      const meta = this.#readMeta();
      if (!meta) return { ok: false, code: "room_not_found", message: "Room not found." };

      const normalizedGameId = params.gameId?.trim() || null;
      const normalizedGameLabel = normalizedGameId ? params.gameLabel?.trim() || null : null;
      const normalizedSha = normalizedGameId ? params.preferredRomSha256?.trim() || null : null;
      if (normalizedGameId !== null && normalizedGameLabel === null) {
        return {
          ok: false,
          code: "invalid_message",
          message: "Game label is required when a game is selected.",
        };
      }
      if (params.preset !== null) {
        const presetErr = validatePresetPayload(params.preset, params.verifiedPresetSha256);
        if (presetErr) return presetErr;
      }

      const fingerprint = JSON.stringify([
        params.memberId,
        params.expectedSetupRevision,
        normalizedGameId,
        normalizedGameLabel,
        normalizedSha,
        params.preset,
        params.rules ?? null,
      ]);
      const receipt = this.#findReceipt(params.entryId);
      if (receipt) {
        if (receipt.kind === "update_setup" && receipt.fingerprint === fingerprint) {
          const room = this.#readSummary();
          if (!room) {
            return { ok: false, code: "internal_error", message: "Room metadata missing." };
          }
          return {
            ok: true,
            room,
            members: this.#readMembers(),
            bindings: this.#readBindings(),
            serverSeq: receipt.server_seq,
            duplicate: true,
          };
        }
        return {
          ok: false,
          code: "conflict",
          message: "Entry ID already used for a different mutation.",
        };
      }
      if (this.#findLogByEntryId(params.entryId)) {
        return {
          ok: false,
          code: "conflict",
          message: "Entry ID already used for a different mutation.",
        };
      }

      if (meta.phase !== "lobby") {
        return {
          ok: false,
          code: "invalid_phase",
          message: "Room setup can only be modified while in the lobby.",
        };
      }
      if (params.memberId !== meta.host_member_id) {
        return {
          ok: false,
          code: "forbidden",
          message: "Only the room host can update lobby setup.",
        };
      }
      if (meta.setup_json.setupRevision !== params.expectedSetupRevision) {
        return {
          ok: false,
          code: "stale_setup",
          message: `Setup is already at revision ${meta.setup_json.setupRevision}.`,
          currentSetupRevision: meta.setup_json.setupRevision,
        };
      }

      const nextSetup: RoomSetup = {
        setupRevision: meta.setup_json.setupRevision + 1,
        gameId: normalizedGameId,
        gameLabel: normalizedGameLabel,
        preferredRomSha256: normalizedSha,
        preset: params.preset,
      };
      const nextRules = params.rules ?? meta.rules_json;
      this.#sql.exec(
        `UPDATE room_meta
         SET setup_json = ?, rules_json = ?, updated_at_ms = ?
         WHERE id = 1`,
        encodeSetupJson(nextSetup),
        encodeRulesJson(nextRules),
        params.nowMs,
      );

      const serverSeq = this.#readHeadServerSeq();
      this.#recordReceipt(params.entryId, "update_setup", fingerprint, serverSeq);
      const room = this.#readSummary();
      if (!room) {
        return { ok: false, code: "internal_error", message: "Room metadata missing." };
      }
      return {
        ok: true,
        room,
        members: this.#readMembers(),
        bindings: this.#readBindings(),
        serverSeq,
        duplicate: false,
      };
    });
  }

  promoteRoom(params: {
    readonly entryId: string;
    readonly memberId: string;
    readonly expectedSetupRevision: number;
    readonly verifiedReadyMemberIds: readonly string[];
    readonly nowMs: number;
  }): RoomEngineResult<{
    readonly room: RoomSummary;
    readonly members: readonly RoomMemberInfo[];
    readonly bindings: readonly MemberRunBinding[];
    readonly entries: readonly RoomLogEntry[];
    readonly serverSeq: number;
    readonly duplicate: boolean;
  }> {
    return this.#sql.transactionSync(() => {
      if (isReservedClientEntryId(params.entryId)) {
        return {
          ok: false,
          code: "invalid_message",
          message: "Client entryId must not use reserved prefix.",
        };
      }
      const meta = this.#readMeta();
      if (!meta) return { ok: false, code: "room_not_found", message: "Room not found." };

      const fingerprint = JSON.stringify([params.memberId, params.expectedSetupRevision]);
      const receipt = this.#findReceipt(params.entryId);
      if (receipt) {
        if (receipt.kind === "promote_room" && receipt.fingerprint === fingerprint) {
          const room = this.#readSummary();
          if (!room) {
            return { ok: false, code: "internal_error", message: "Room metadata missing." };
          }
          return {
            ok: true,
            room,
            members: this.#readMembers(),
            bindings: this.#readBindings(),
            entries: [],
            serverSeq: receipt.server_seq,
            duplicate: true,
          };
        }
        return {
          ok: false,
          code: "conflict",
          message: "Entry ID already used for a different mutation.",
        };
      }
      if (this.#findLogByEntryId(params.entryId)) {
        return {
          ok: false,
          code: "conflict",
          message: "Entry ID already used for a different mutation.",
        };
      }

      if (meta.phase !== "lobby") {
        return {
          ok: false,
          code: "invalid_phase",
          message:
            meta.phase === "active"
              ? "Room has already started."
              : "Lobby has been closed and cannot be started.",
        };
      }
      if (params.memberId !== meta.host_member_id) {
        return {
          ok: false,
          code: "forbidden",
          message: "Only the room host can start the Soul Link.",
        };
      }
      if (meta.setup_json.setupRevision !== params.expectedSetupRevision) {
        return {
          ok: false,
          code: "stale_setup",
          message: `Setup is already at revision ${meta.setup_json.setupRevision}.`,
          currentSetupRevision: meta.setup_json.setupRevision,
        };
      }
      if (meta.setup_json.gameId === null) {
        return {
          ok: false,
          code: "not_ready",
          message: "Select a game before starting the Soul Link.",
        };
      }

      const activeMembers = this.#readActiveMembers();
      if (activeMembers.length < 2) {
        return {
          ok: false,
          code: "not_ready",
          message: "At least 2 active players are required to start a Soul Link.",
        };
      }
      const readySet = new Set(params.verifiedReadyMemberIds);
      const unready = activeMembers.filter((m) => !readySet.has(m.memberId));
      if (unready.length > 0) {
        const names = unready.map((m) => m.displayName).join(", ");
        return {
          ok: false,
          code: "not_ready",
          message: `Waiting for players to be online and ready: ${names}.`,
        };
      }

      this.#sql.exec(
        `UPDATE room_meta
         SET phase = 'active', active_run_number = 1, next_run_votes_json = '[]', updated_at_ms = ?
         WHERE id = 1`,
        params.nowMs,
      );

      const rulesEntry = this.#appendLog(
        `${SYSTEM_ENTRY_PREFIX}promote:rules`,
        {
          kind: "room_rules_updated",
          rules: meta.rules_json,
          updatedByMemberId: params.memberId,
          applyMode: "from_now",
        },
        params.nowMs,
        null,
        params.memberId,
      );
      const runEntry = this.#appendLog(
        params.entryId,
        {
          kind: "run_started",
          runNumber: 1,
          startedByMemberId: params.memberId,
        },
        params.nowMs,
        1,
        params.memberId,
      );

      this.#recordReceipt(params.entryId, "promote_room", fingerprint, runEntry.serverSeq);
      const room = this.#readSummary();
      if (!room) {
        return { ok: false, code: "internal_error", message: "Room metadata missing." };
      }
      return {
        ok: true,
        room,
        members: this.#readMembers(),
        bindings: this.#readBindings(),
        entries: [rulesEntry, runEntry],
        serverSeq: runEntry.serverSeq,
        duplicate: false,
      };
    });
  }

  kickMember(params: {
    readonly entryId: string;
    readonly memberId: string;
    readonly targetMemberId: string;
    readonly nowMs: number;
  }): RoomEngineResult<{
    readonly room: RoomSummary;
    readonly members: readonly RoomMemberInfo[];
    readonly bindings: readonly MemberRunBinding[];
    readonly entries: readonly RoomLogEntry[];
    readonly serverSeq: number;
    readonly duplicate: boolean;
  }> {
    return this.#sql.transactionSync(() => {
      if (isReservedClientEntryId(params.entryId)) {
        return {
          ok: false,
          code: "invalid_message",
          message: "Client entryId must not use reserved prefix.",
        };
      }
      const meta = this.#readMeta();
      if (!meta) return { ok: false, code: "room_not_found", message: "Room not found." };

      const fingerprint = JSON.stringify([params.memberId, params.targetMemberId]);
      const receipt = this.#findReceipt(params.entryId);
      if (receipt) {
        if (receipt.kind === "kick_member" && receipt.fingerprint === fingerprint) {
          const room = this.#readSummary();
          if (!room) {
            return { ok: false, code: "internal_error", message: "Room metadata missing." };
          }
          return {
            ok: true,
            room,
            members: this.#readMembers(),
            bindings: this.#readBindings(),
            entries: [],
            serverSeq: receipt.server_seq,
            duplicate: true,
          };
        }
        return {
          ok: false,
          code: "conflict",
          message: "Entry ID already used for a different mutation.",
        };
      }
      if (this.#findLogByEntryId(params.entryId)) {
        return {
          ok: false,
          code: "conflict",
          message: "Entry ID already used for a different mutation.",
        };
      }

      if (meta.phase === "closed") {
        return {
          ok: false,
          code: "invalid_phase",
          message: "Lobby is already closed.",
        };
      }
      if (params.memberId !== meta.host_member_id) {
        return {
          ok: false,
          code: "forbidden",
          message: "Only the room host can kick members.",
        };
      }
      if (params.targetMemberId === params.memberId) {
        return {
          ok: false,
          code: "invalid_message",
          message: "Host cannot kick themselves.",
        };
      }
      const targetRow = this.#readMemberRow(params.targetMemberId);
      if (!targetRow || targetRow.left_at_ms !== null) {
        return {
          ok: false,
          code: "conflict",
          message: "Target member is not active in this room.",
        };
      }

      this.#sql.exec(
        "UPDATE members SET left_at_ms = ? WHERE member_id = ? AND left_at_ms IS NULL",
        params.nowMs,
        params.targetMemberId,
      );

      const leftEntry = this.#appendLog(
        params.entryId,
        { kind: "member_left", memberId: params.targetMemberId },
        params.nowMs,
        null,
        params.targetMemberId,
      );
      const entries: RoomLogEntry[] = [leftEntry];

      const remainingVotes = meta.next_run_votes_json.filter((id) => id !== params.targetMemberId);
      const { advancedEntry } = this.#maybeAdvanceRunFromVotesInTx(
        meta,
        remainingVotes,
        `${SYSTEM_ENTRY_PREFIX}vote-advance:kick:${params.entryId}`,
        params.memberId,
        params.nowMs,
      );
      if (advancedEntry) {
        entries.push(advancedEntry);
      }

      const finalSeq = entries.at(-1)?.serverSeq ?? leftEntry.serverSeq;
      this.#recordReceipt(params.entryId, "kick_member", fingerprint, finalSeq);
      const room = this.#readSummary();
      if (!room) {
        return { ok: false, code: "internal_error", message: "Room metadata missing." };
      }
      return {
        ok: true,
        room,
        members: this.#readMembers(),
        bindings: this.#readBindings(),
        entries,
        serverSeq: finalSeq,
        duplicate: false,
      };
    });
  }

  voteNextRun(params: {
    readonly entryId: string;
    readonly memberId: string;
    readonly expectedActiveRunNumber: number;
    readonly ready: boolean;
    readonly nowMs: number;
  }): RoomEngineResult<{
    readonly room: RoomSummary;
    readonly members: readonly RoomMemberInfo[];
    readonly bindings: readonly MemberRunBinding[];
    readonly entries: readonly RoomLogEntry[];
    readonly advanced: boolean;
    readonly newRunNumber: number;
    readonly serverSeq: number;
    readonly duplicate: boolean;
  }> {
    return this.#sql.transactionSync(() => {
      if (isReservedClientEntryId(params.entryId)) {
        return {
          ok: false,
          code: "invalid_message",
          message: "Client entryId must not use reserved prefix.",
        };
      }
      const meta = this.#readMeta();
      if (!meta) return { ok: false, code: "room_not_found", message: "Room not found." };

      const fingerprint = JSON.stringify([
        params.memberId,
        params.expectedActiveRunNumber,
        params.ready,
      ]);
      const receipt = this.#findReceipt(params.entryId);
      if (receipt) {
        if (receipt.kind === "vote_next_run" && receipt.fingerprint === fingerprint) {
          const room = this.#readSummary();
          if (!room) {
            return { ok: false, code: "internal_error", message: "Room metadata missing." };
          }
          return {
            ok: true,
            room,
            members: this.#readMembers(),
            bindings: this.#readBindings(),
            entries: [],
            advanced: room.activeRunNumber > params.expectedActiveRunNumber,
            newRunNumber: room.activeRunNumber,
            serverSeq: receipt.server_seq,
            duplicate: true,
          };
        }
        return {
          ok: false,
          code: "conflict",
          message: "Entry ID already used for a different mutation.",
        };
      }
      if (this.#findLogByEntryId(params.entryId)) {
        return {
          ok: false,
          code: "conflict",
          message: "Entry ID already used for a different mutation.",
        };
      }

      if (meta.phase !== "active") {
        return {
          ok: false,
          code: "invalid_phase",
          message: "Next-run votes are only allowed after the Soul Link has started.",
        };
      }
      if (meta.active_run_number !== params.expectedActiveRunNumber) {
        return {
          ok: false,
          code: "stale_run",
          message: `Active run is already #${meta.active_run_number}.`,
          currentActiveRunNumber: meta.active_run_number,
        };
      }

      const nextVotesSet = new Set(meta.next_run_votes_json);
      if (params.ready) {
        nextVotesSet.add(params.memberId);
      } else {
        nextVotesSet.delete(params.memberId);
      }

      const { advancedEntry, newRunNumber } = this.#maybeAdvanceRunFromVotesInTx(
        meta,
        [...nextVotesSet],
        params.entryId,
        params.memberId,
        params.nowMs,
      );
      const entries = advancedEntry ? [advancedEntry] : [];
      const serverSeq = advancedEntry ? advancedEntry.serverSeq : this.#readHeadServerSeq();
      this.#recordReceipt(params.entryId, "vote_next_run", fingerprint, serverSeq);
      const room = this.#readSummary();
      if (!room) {
        return { ok: false, code: "internal_error", message: "Room metadata missing." };
      }
      return {
        ok: true,
        room,
        members: this.#readMembers(),
        bindings: this.#readBindings(),
        entries,
        advanced: advancedEntry !== null,
        newRunNumber,
        serverSeq,
        duplicate: false,
      };
    });
  }

  bindAttempt(params: {
    readonly entryId: string;
    readonly memberId: string;
    readonly runNumber: number;
    readonly attemptId: string;
    readonly nowMs: number;
  }): RoomEngineResult<{
    readonly entry: RoomLogEntry;
    readonly duplicate: boolean;
  }> {
    return this.#sql.transactionSync(() => {
      if (isReservedClientEntryId(params.entryId)) {
        return {
          ok: false,
          code: "invalid_message",
          message: "Client entryId must not use reserved prefix.",
        };
      }
      const meta = this.#readMeta();
      if (!meta) return { ok: false, code: "room_not_found", message: "Room not found." };
      if (meta.phase !== "active") {
        return {
          ok: false,
          code: "invalid_phase",
          message: "Attempts can only be bound after the Soul Link has started.",
        };
      }

      if (
        !Number.isInteger(params.runNumber) ||
        params.runNumber < 1 ||
        params.runNumber > meta.active_run_number
      ) {
        return {
          ok: false,
          code: "invalid_binding",
          message: `Run #${params.runNumber} does not exist (active run is #${meta.active_run_number}).`,
        };
      }

      const payload: RoomLogPayload = {
        kind: "member_binding",
        runNumber: params.runNumber,
        memberId: params.memberId,
        attemptId: params.attemptId,
      };
      const expectedJson = encodeLogPayloadJson(payload);
      const existing = this.#findLogByEntryId(params.entryId);
      if (existing) {
        if (existing.payloadJson === expectedJson) {
          return { ok: true, entry: existing.entry, duplicate: true };
        }
        return {
          ok: false,
          code: "conflict",
          message: "Entry ID already used for a different mutation.",
        };
      }
      if (this.#findReceipt(params.entryId)) {
        return {
          ok: false,
          code: "conflict",
          message: "Entry ID already used for a different mutation.",
        };
      }

      const bindErr = this.#bindAttemptInTx(
        params.runNumber,
        params.memberId,
        params.attemptId,
        params.nowMs,
      );
      if (bindErr) return bindErr;

      this.#sql.exec("UPDATE room_meta SET updated_at_ms = ? WHERE id = 1", params.nowMs);
      const entry = this.#appendLog(
        params.entryId,
        payload,
        params.nowMs,
        params.runNumber,
        params.memberId,
      );
      return { ok: true, entry, duplicate: false };
    });
  }

  updateRules(params: {
    readonly entryId: string;
    readonly memberId: string;
    readonly rules: RunRules;
    readonly applyMode: RuleApplyMode;
    readonly nowMs: number;
  }): RoomEngineResult<{
    readonly entry: RoomLogEntry;
    readonly duplicate: boolean;
  }> {
    return this.#sql.transactionSync(() => {
      if (isReservedClientEntryId(params.entryId)) {
        return {
          ok: false,
          code: "invalid_message",
          message: "Client entryId must not use reserved prefix.",
        };
      }
      const meta = this.#readMeta();
      if (!meta) return { ok: false, code: "room_not_found", message: "Room not found." };
      if (meta.phase !== "active") {
        return {
          ok: false,
          code: "invalid_phase",
          message: "Use lobby setup to edit rules before the Soul Link starts.",
        };
      }

      const payload: RoomLogPayload = {
        kind: "room_rules_updated",
        rules: params.rules,
        updatedByMemberId: params.memberId,
        applyMode: params.applyMode,
      };
      const expectedJson = encodeLogPayloadJson(payload);
      const existing = this.#findLogByEntryId(params.entryId);
      if (existing) {
        if (existing.payloadJson === expectedJson) {
          return { ok: true, entry: existing.entry, duplicate: true };
        }
        return {
          ok: false,
          code: "conflict",
          message: "Entry ID already used for a different mutation.",
        };
      }
      if (this.#findReceipt(params.entryId)) {
        return {
          ok: false,
          code: "conflict",
          message: "Entry ID already used for a different mutation.",
        };
      }

      this.#sql.exec(
        "UPDATE room_meta SET rules_json = ?, updated_at_ms = ? WHERE id = 1",
        encodeRulesJson(params.rules),
        params.nowMs,
      );
      const entry = this.#appendLog(params.entryId, payload, params.nowMs, null, params.memberId);
      return { ok: true, entry, duplicate: false };
    });
  }

  applyLinkOverride(params: {
    readonly entryId: string;
    readonly memberId: string;
    readonly runNumber: number;
    readonly override: SoulLinkOverridePayload;
    readonly nowMs: number;
  }): RoomEngineResult<{
    readonly entry: RoomLogEntry;
    readonly duplicate: boolean;
  }> {
    return this.#sql.transactionSync(() => {
      if (isReservedClientEntryId(params.entryId)) {
        return {
          ok: false,
          code: "invalid_message",
          message: "Client entryId must not use reserved prefix.",
        };
      }
      const meta = this.#readMeta();
      if (!meta) return { ok: false, code: "room_not_found", message: "Room not found." };
      if (meta.phase !== "active") {
        return {
          ok: false,
          code: "invalid_phase",
          message: "Link overrides are only allowed after the Soul Link has started.",
        };
      }

      if (
        !Number.isInteger(params.runNumber) ||
        params.runNumber < 1 ||
        params.runNumber > meta.active_run_number
      ) {
        return {
          ok: false,
          code: "invalid_binding",
          message: `Run #${params.runNumber} does not exist.`,
        };
      }

      const payload: RoomLogPayload = {
        kind: "link_override",
        runNumber: params.runNumber,
        byMemberId: params.memberId,
        override: params.override,
      };
      const expectedJson = encodeLogPayloadJson(payload);
      const existing = this.#findLogByEntryId(params.entryId);
      if (existing) {
        if (existing.payloadJson === expectedJson) {
          return { ok: true, entry: existing.entry, duplicate: true };
        }
        return {
          ok: false,
          code: "conflict",
          message: "Entry ID already used for a different mutation.",
        };
      }
      if (this.#findReceipt(params.entryId)) {
        return {
          ok: false,
          code: "conflict",
          message: "Entry ID already used for a different mutation.",
        };
      }

      this.#sql.exec("UPDATE room_meta SET updated_at_ms = ? WHERE id = 1", params.nowMs);
      const entry = this.#appendLog(
        params.entryId,
        payload,
        params.nowMs,
        params.runNumber,
        params.memberId,
      );
      return { ok: true, entry, duplicate: false };
    });
  }

  leaveRoom(params: {
    readonly entryId: string;
    readonly memberId: string;
    readonly nowMs: number;
  }): RoomEngineResult<{
    readonly room: RoomSummary;
    readonly members: readonly RoomMemberInfo[];
    readonly bindings: readonly MemberRunBinding[];
    readonly entries: readonly RoomLogEntry[];
    readonly lobbyClosed: boolean;
    readonly serverSeq: number;
    readonly duplicate: boolean;
  }> {
    return this.#sql.transactionSync(() => {
      if (isReservedClientEntryId(params.entryId)) {
        return {
          ok: false,
          code: "invalid_message",
          message: "Client entryId must not use reserved prefix.",
        };
      }
      const meta = this.#readMeta();
      if (!meta) return { ok: false, code: "room_not_found", message: "Room not found." };

      const fingerprint = JSON.stringify([params.memberId]);
      const receipt = this.#findReceipt(params.entryId);
      if (receipt) {
        if (receipt.kind === "leave_room" && receipt.fingerprint === fingerprint) {
          const room = this.#readSummary();
          if (!room) {
            return { ok: false, code: "internal_error", message: "Room metadata missing." };
          }
          return {
            ok: true,
            room,
            members: this.#readMembers(),
            bindings: this.#readBindings(),
            entries: [],
            lobbyClosed: room.phase === "closed",
            serverSeq: receipt.server_seq,
            duplicate: true,
          };
        }
        return {
          ok: false,
          code: "conflict",
          message: "Entry ID already used for a different mutation.",
        };
      }
      if (this.#findLogByEntryId(params.entryId)) {
        return {
          ok: false,
          code: "conflict",
          message: "Entry ID already used for a different mutation.",
        };
      }

      if (meta.phase === "closed") {
        return {
          ok: false,
          code: "invalid_phase",
          message: "Lobby is already closed.",
        };
      }

      this.#sql.exec(
        "UPDATE members SET left_at_ms = ? WHERE member_id = ? AND left_at_ms IS NULL",
        params.nowMs,
        params.memberId,
      );
      const leftEntry = this.#appendLog(
        params.entryId,
        { kind: "member_left", memberId: params.memberId },
        params.nowMs,
        null,
        params.memberId,
      );
      const entries: RoomLogEntry[] = [leftEntry];

      const lobbyClosed = meta.phase === "lobby" && params.memberId === meta.host_member_id;
      if (lobbyClosed) {
        this.#sql.exec(
          "UPDATE room_meta SET phase = 'closed', next_run_votes_json = '[]', updated_at_ms = ? WHERE id = 1",
          params.nowMs,
        );
      } else {
        const remainingVotes = meta.next_run_votes_json.filter((id) => id !== params.memberId);
        const { advancedEntry } = this.#maybeAdvanceRunFromVotesInTx(
          meta,
          remainingVotes,
          `${SYSTEM_ENTRY_PREFIX}vote-advance:leave:${params.entryId}`,
          params.memberId,
          params.nowMs,
        );
        if (advancedEntry) {
          entries.push(advancedEntry);
        }
      }

      const finalSeq = entries.at(-1)?.serverSeq ?? leftEntry.serverSeq;
      this.#recordReceipt(params.entryId, "leave_room", fingerprint, finalSeq);
      const room = this.#readSummary();
      if (!room) {
        return { ok: false, code: "internal_error", message: "Room metadata missing." };
      }
      return {
        ok: true,
        room,
        members: this.#readMembers(),
        bindings: this.#readBindings(),
        entries,
        lobbyClosed,
        serverSeq: finalSeq,
        duplicate: false,
      };
    });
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
      return {
        ok: false,
        code: "payload_too_large",
        message: `At most ${MAX_PUSH_EVENTS_PER_BATCH} events may be pushed per batch.`,
      };
    }

    return this.#sql.transactionSync(() => {
      const meta = this.#readMeta();
      if (!meta) return { ok: false, code: "room_not_found", message: "Room not found." };
      if (meta.phase !== "active") {
        return {
          ok: false,
          code: "invalid_phase",
          message: "Events can only be pushed after the Soul Link has started.",
        };
      }

      const boundRunRows = this.#sql.exec(
        "SELECT run_number FROM member_attempt_runs WHERE member_id = ? AND attempt_id = ?",
        params.memberId,
        params.attemptId,
      );
      const boundRun = boundRunRows[0] ? decodeAttemptRunRow(boundRunRows[0]).run_number : null;
      if (boundRun === null || boundRun !== params.runNumber) {
        return {
          ok: false,
          code: "invalid_binding",
          message: `Attempt ${params.attemptId} is not bound to Run #${params.runNumber} for this member.`,
        };
      }

      const maxSeqRow = this.#sql.exec(
        `SELECT MAX(client_seq) AS max_seq
         FROM attempt_event_index
         WHERE member_id = ? AND attempt_id = ?`,
        params.memberId,
        params.attemptId,
      )[0];
      let currentMaxClientSeq = maxSeqRow ? (decodeMaxSeqRow(maxSeqRow).max_seq ?? 0) : 0;

      const sortedEvents = params.events.toSorted((a, b) => a.clientSeq - b.clientSeq);
      const results: PushEventAckItem[] = [];
      const newlyAppended: RoomLogEntry[] = [];

      // Validate the entire batch before mutating so partial batches never commit on error.
      const pendingInserts: {
        readonly item: PushAttemptEventItem;
        readonly fingerprint: string;
      }[] = [];
      const seenBatchEntryIds = new Set<string>();
      const seenBatchSeqs = new Set<number>();
      let expectedNextSeq = currentMaxClientSeq + 1;

      for (const item of sortedEvents) {
        if (
          isReservedClientEntryId(item.entryId) ||
          !Number.isInteger(item.clientSeq) ||
          item.clientSeq < 1 ||
          !Number.isInteger(item.observedServerSeq) ||
          item.observedServerSeq < 0
        ) {
          return {
            ok: false,
            code: "invalid_message",
            message: "Invalid entryId, clientSeq, or observedServerSeq.",
          };
        }
        if (seenBatchEntryIds.has(item.entryId) || seenBatchSeqs.has(item.clientSeq)) {
          return {
            ok: false,
            code: "conflict",
            message: `Duplicate entryId or clientSeq within push_events batch (${item.entryId} / #${item.clientSeq}).`,
          };
        }
        seenBatchEntryIds.add(item.entryId);
        seenBatchSeqs.add(item.clientSeq);

        const fingerprint = computeEventFingerprint(params.runNumber, params.attemptId, item);

        const byIdRaw = this.#sql.exec(
          "SELECT member_id, attempt_id, client_seq, entry_id, server_seq, fingerprint FROM attempt_event_index WHERE entry_id = ?",
          item.entryId,
        )[0];
        if (byIdRaw) {
          const existing = decodeEventIndexRow(byIdRaw);
          if (
            existing.member_id === params.memberId &&
            existing.attempt_id === params.attemptId &&
            existing.client_seq === item.clientSeq &&
            existing.fingerprint === fingerprint
          ) {
            results.push({
              entryId: existing.entry_id,
              clientSeq: existing.client_seq,
              serverSeq: existing.server_seq,
            });
            continue;
          }
          return {
            ok: false,
            code: "conflict",
            message: `Event ${item.entryId} conflicts with an already persisted event.`,
          };
        }

        const bySeqRaw = this.#sql.exec(
          `SELECT member_id, attempt_id, client_seq, entry_id, server_seq, fingerprint
           FROM attempt_event_index
           WHERE member_id = ? AND attempt_id = ? AND client_seq = ?`,
          params.memberId,
          params.attemptId,
          item.clientSeq,
        )[0];
        if (bySeqRaw) {
          return {
            ok: false,
            code: "conflict",
            message: `Client sequence #${item.clientSeq} already exists with a different event.`,
          };
        }

        const existingRoomLog = this.#findLogByEntryId(item.entryId);
        if (existingRoomLog || this.#findReceipt(item.entryId)) {
          return {
            ok: false,
            code: "conflict",
            message: `Entry ID ${item.entryId} is already used in the room log.`,
          };
        }

        if (item.clientSeq !== expectedNextSeq) {
          return {
            ok: false,
            code: "sequence_gap",
            message: `Expected clientSeq ${expectedNextSeq}, received ${item.clientSeq}.`,
            expectedClientSeq: expectedNextSeq,
          };
        }

        pendingInserts.push({ item, fingerprint });
        expectedNextSeq += 1;
      }

      for (const { item, fingerprint } of pendingInserts) {
        const logPayload: RoomLogPayload = {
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
        };
        const entry = this.#appendLog(
          item.entryId,
          logPayload,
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

      return {
        ok: true,
        ackedClientSeq: currentMaxClientSeq,
        results,
        newlyAppended,
      };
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
       FROM room_log
       WHERE server_seq > ?
       ORDER BY server_seq ASC
       LIMIT ?`;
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
      const row = decodeLogRow(raw);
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
    const nextSinceServerSeq = lastEntry ? lastEntry.serverSeq : Math.min(safeSince, headServerSeq);

    return {
      headServerSeq,
      entries,
      hasMore,
      nextSinceServerSeq,
    };
  }
}
