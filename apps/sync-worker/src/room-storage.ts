import {
  DEFAULT_SOUL_LINK_RULES,
  MAX_PUSH_EVENTS_PER_BATCH,
  MAX_ROOM_MEMBERS,
  MAX_SYNC_PAGE_BYTES,
  MAX_SYNC_PAGE_ROWS,
  RoomLogPayloadSchema,
  SoulLinkRulesSchema,
  levelCapRulesEqual,
  type MemberRunBinding,
  type PushAttemptEventItem,
  type PushEventAckItem,
  type RoomLogEntry,
  type RoomLogPayload,
  type RoomMemberInfo,
  type RoomSummary,
  type RuleApplyMode,
  type SoulLinkOverridePayload,
  type SoulLinkRules,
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

function isReservedClientEntryId(entryId: string): boolean {
  return entryId.startsWith(SYSTEM_ENTRY_PREFIX);
}

export interface RoomEngineError {
  readonly ok: false;
  readonly code: SyncErrorCode;
  readonly message: string;
  readonly expectedClientSeq?: number;
  readonly currentActiveRunNumber?: number;
}

export type RoomEngineResult<T> = ({ readonly ok: true } & T) | RoomEngineError;

const RoomMetaRowSchema = Schema.Struct({
  room_code: Schema.String,
  name: Schema.String,
  host_member_id: Schema.String,
  create_request_id: Schema.String,
  rules_json: Schema.fromJsonString(SoulLinkRulesSchema),
  active_run_number: Schema.Number,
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
const decodeEventIndexRow = Schema.decodeUnknownSync(AttemptEventIndexRowSchema);
const decodeMaxSeqRow = Schema.decodeUnknownSync(MaxSeqRowSchema);
const decodeCountRow = Schema.decodeUnknownSync(CountRowSchema);
const decodeLastInsertRow = Schema.decodeUnknownSync(LastInsertRowSchema);
const decodeLogPayloadJson = Schema.decodeUnknownSync(Schema.fromJsonString(RoomLogPayloadSchema));
const encodeLogPayloadJson = Schema.encodeSync(Schema.fromJsonString(RoomLogPayloadSchema));
const encodeRulesJson = Schema.encodeSync(Schema.fromJsonString(SoulLinkRulesSchema));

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

function mergeSoulLinkRules(current: SoulLinkRules, incoming: SoulLinkRules): SoulLinkRules {
  const pick = <K extends keyof SoulLinkRules>(key: K) =>
    incoming[key] !== undefined
      ? { [key]: incoming[key] }
      : current[key] !== undefined
        ? { [key]: current[key] }
        : {};
  return {
    sharedDupesClause: incoming.sharedDupesClause,
    primaryTypeClause: incoming.primaryTypeClause,
    ...pick("dupesMode"),
    ...pick("maxEncounterAttempts"),
    ...pick("failedEncounterExcludesSpecies"),
    ...pick("exemptSpecialFromDupes"),
    ...pick("maxFossils"),
    ...pick("shinyClause"),
    ...pick("starterRareCandies"),
    ...pick("levelCapRule"),
    ...pick("levelCapScope"),
    ...pick("battleStyleSet"),
    ...pick("inBattleItems"),
    ...pick("eliteFourOutOfBattleItemCap"),
    ...pick("maxLegendariesInParty"),
  };
}

function incomingRulesMatchStored(stored: SoulLinkRules, incoming: SoulLinkRules): boolean {
  if (
    stored.sharedDupesClause !== incoming.sharedDupesClause ||
    stored.primaryTypeClause !== incoming.primaryTypeClause
  ) {
    return false;
  }
  if (
    incoming.levelCapRule !== undefined &&
    !levelCapRulesEqual(stored.levelCapRule, incoming.levelCapRule)
  ) {
    return false;
  }
  const scalarKeys = [
    "dupesMode",
    "maxEncounterAttempts",
    "failedEncounterExcludesSpecies",
    "exemptSpecialFromDupes",
    "maxFossils",
    "shinyClause",
    "starterRareCandies",
    "levelCapScope",
    "battleStyleSet",
    "inBattleItems",
    "eliteFourOutOfBattleItemCap",
    "maxLegendariesInParty",
  ] as const;
  for (const key of scalarKeys) {
    if (incoming[key] !== undefined && stored[key] !== incoming[key]) {
      return false;
    }
  }
  return true;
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
        rules_json TEXT NOT NULL,
        active_run_number INTEGER NOT NULL,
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
      rules: meta.rules_json,
      activeRunNumber: meta.active_run_number,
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
    readonly rules?: SoulLinkRules;
    readonly boundAttemptId?: string | null;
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

      const rules = params.rules ?? DEFAULT_SOUL_LINK_RULES;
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
           id, room_code, name, host_member_id, create_request_id, rules_json,
           active_run_number, created_at_ms, updated_at_ms
         ) VALUES (1, ?, ?, ?, ?, ?, 1, ?, ?)`,
        params.roomCode,
        roomName,
        params.memberId,
        params.requestId,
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
        `${SYSTEM_ENTRY_PREFIX}rules:init`,
        { kind: "room_rules_updated", rules, updatedByMemberId: params.memberId },
        params.nowMs,
        null,
        params.memberId,
      );

      this.#appendLog(
        `${SYSTEM_ENTRY_PREFIX}join:${params.memberId}`,
        { kind: "member_joined", memberId: params.memberId, displayName },
        params.nowMs,
        null,
        params.memberId,
      );

      const boundAttemptId = params.boundAttemptId?.trim() || null;
      if (boundAttemptId) {
        this.#bindAttemptInTx(1, params.memberId, boundAttemptId, params.nowMs);
        this.#appendLog(
          `${SYSTEM_ENTRY_PREFIX}initbind:1:${params.memberId}`,
          {
            kind: "member_binding",
            runNumber: 1,
            memberId: params.memberId,
            attemptId: boundAttemptId,
          },
          params.nowMs,
          1,
          params.memberId,
        );
      }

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
    readonly boundAttemptId?: string | null;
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

      const appended: RoomLogEntry[] = [];
      appended.push(
        this.#appendLog(
          `${SYSTEM_ENTRY_PREFIX}join:${params.memberId}`,
          { kind: "member_joined", memberId: params.memberId, displayName },
          params.nowMs,
          null,
          params.memberId,
        ),
      );

      const boundAttemptId = params.boundAttemptId?.trim() || null;
      if (boundAttemptId) {
        const bindErr = this.#bindAttemptInTx(
          meta.active_run_number,
          params.memberId,
          boundAttemptId,
          params.nowMs,
        );
        if (!bindErr) {
          appended.push(
            this.#appendLog(
              `${SYSTEM_ENTRY_PREFIX}joinbind:${meta.active_run_number}:${params.memberId}`,
              {
                kind: "member_binding",
                runNumber: meta.active_run_number,
                memberId: params.memberId,
                attemptId: boundAttemptId,
              },
              params.nowMs,
              meta.active_run_number,
              params.memberId,
            ),
          );
        }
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
        appendedEntries: appended,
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

  startRun(params: {
    readonly entryId: string;
    readonly memberId: string;
    readonly expectedActiveRunNumber: number;
    readonly boundAttemptId: string | null;
    readonly nowMs: number;
  }): RoomEngineResult<{
    readonly entries: readonly RoomLogEntry[];
    readonly newRunNumber: number;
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

      const targetRunNumber = params.expectedActiveRunNumber + 1;
      const boundAttemptId = params.boundAttemptId?.trim() || null;
      const runPayload: RoomLogPayload = {
        kind: "run_started",
        runNumber: targetRunNumber,
        startedByMemberId: params.memberId,
      };
      const expectedJson = encodeLogPayloadJson(runPayload);
      const existing = this.#findLogByEntryId(params.entryId);
      if (existing) {
        if (existing.payloadJson === expectedJson) {
          const existingBind = this.#findLogByEntryId(
            `${SYSTEM_ENTRY_PREFIX}runbind:${params.entryId}`,
          );
          const existingBoundAttemptId =
            existingBind?.entry.payload.kind === "member_binding"
              ? existingBind.entry.payload.attemptId
              : null;
          if (existingBoundAttemptId !== boundAttemptId) {
            return {
              ok: false,
              code: "conflict",
              message: "Entry ID already used with a different boundAttemptId.",
            };
          }
          return {
            ok: true,
            entries: existingBind ? [existing.entry, existingBind.entry] : [existing.entry],
            newRunNumber: targetRunNumber,
            duplicate: true,
          };
        }
        return {
          ok: false,
          code: "conflict",
          message: "Entry ID already used for a different mutation.",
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

      if (boundAttemptId) {
        const bindErr = this.#bindAttemptInTx(
          targetRunNumber,
          params.memberId,
          boundAttemptId,
          params.nowMs,
        );
        if (bindErr) return bindErr;
      }

      this.#sql.exec(
        "UPDATE room_meta SET active_run_number = ?, updated_at_ms = ? WHERE id = 1",
        targetRunNumber,
        params.nowMs,
      );

      const entries: RoomLogEntry[] = [
        this.#appendLog(params.entryId, runPayload, params.nowMs, targetRunNumber, params.memberId),
      ];

      if (boundAttemptId) {
        entries.push(
          this.#appendLog(
            `${SYSTEM_ENTRY_PREFIX}runbind:${params.entryId}`,
            {
              kind: "member_binding",
              runNumber: targetRunNumber,
              memberId: params.memberId,
              attemptId: boundAttemptId,
            },
            params.nowMs,
            targetRunNumber,
            params.memberId,
          ),
        );
      }

      return { ok: true, entries, newRunNumber: targetRunNumber, duplicate: false };
    });
  }

  updateRules(params: {
    readonly entryId: string;
    readonly memberId: string;
    readonly rules: SoulLinkRules;
    readonly applyMode?: RuleApplyMode;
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

      const currentRules = meta.rules_json;
      const mergedRules = mergeSoulLinkRules(currentRules, params.rules);

      const existing = this.#findLogByEntryId(params.entryId);
      if (existing) {
        if (existing.entry.payload.kind === "room_rules_updated") {
          const prevRules = existing.entry.payload.rules;
          const sameApplyMode =
            params.applyMode === undefined || existing.entry.payload.applyMode === params.applyMode;
          if (sameApplyMode && incomingRulesMatchStored(prevRules, params.rules)) {
            return { ok: true, entry: existing.entry, duplicate: true };
          }
        }
        return {
          ok: false,
          code: "conflict",
          message: "Entry ID already used for a different mutation.",
        };
      }

      const payload: RoomLogPayload = {
        kind: "room_rules_updated",
        rules: mergedRules,
        updatedByMemberId: params.memberId,
        ...(params.applyMode !== undefined ? { applyMode: params.applyMode } : {}),
      };
      this.#sql.exec(
        "UPDATE room_meta SET rules_json = ?, updated_at_ms = ? WHERE id = 1",
        encodeRulesJson(mergedRules),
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

      const payload: RoomLogPayload = {
        kind: "member_left",
        memberId: params.memberId,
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

      this.#sql.exec(
        "UPDATE members SET left_at_ms = ? WHERE member_id = ? AND left_at_ms IS NULL",
        params.nowMs,
        params.memberId,
      );
      this.#sql.exec("UPDATE room_meta SET updated_at_ms = ? WHERE id = 1", params.nowMs);
      const entry = this.#appendLog(params.entryId, payload, params.nowMs, null, params.memberId);
      return { ok: true, entry, duplicate: false };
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
        if (existingRoomLog) {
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
