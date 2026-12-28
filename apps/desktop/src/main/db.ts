import {
  presetNameKey,
  AttemptEventPayloadSchema,
  AttemptEventSourceSchema,
  AttemptStatusSchema,
  ChallengeModeSchema,
  CheckpointKindSchema,
  CheckpointReasonSchema,
  DEFAULT_SYNC_SERVER_URL,
  GameIdSchema,
  GameSystemSchema,
  LevelCapOverrideSchema,
  OverlayModeSchema,
  RandomizerSettingsSchema,
  RomLanguageSchema,
  RoomLogPayloadSchema,
  RoomPhaseSchema,
  RoomSetupSchema,
  RunRulesSchema,
  SpriteStyleSchema,
  isValidRewindTargetSeq,
  normalizeRoomCode,
  resolveAttemptTimeline,
  resolveAttemptTimelineAtSeq,
  type AttemptCheckpointRecord,
  type AttemptEventPayload,
  type AttemptEventRecord,
  type AttemptEventSource,
  type AttemptRecord,
  type AttemptStatus,
  type ChallengeRecord,
  type ChallengeWithAttempts,
  type CheckpointKind,
  type CheckpointReason,
  type DebugPokemonRecord,
  type LevelCapOverride,
  type MemberRunBinding,
  type RandomizerPresetRecord,
  type RoomLogEntry,
  type RoomMemberInfo,
  type RoomPhase,
  type RoomSetup,
  type RulePresetRecord,
  type RunRules,
  type SoulLinkBattleGraceRecord,
  type TimelineRewindReason,
  type ToolSettings,
} from "@lockin/domain";
import { Context, Effect, Layer, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";
import { DEFAULT_AUTO_CHECKPOINT_POLICY } from "./checkpoints.ts";
import { EntityNotFoundError, InvalidOperationError } from "./errors.ts";

const DB_SCHEMA_VERSION = 3;

type SteadyRepelMode = "off" | "on" | "pending_clear";
const SteadyRepelModeSchema = Schema.Literals(["off", "on", "pending_clear"]);

const ChallengeRowSchema = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  mode: ChallengeModeSchema,
  gameId: GameIdSchema,
  gameCode: Schema.String,
  system: GameSystemSchema,
  language: RomLanguageSchema,
  baseRomPath: Schema.String,
  baseRomSha256: Schema.String,
  presetPath: Schema.NullOr(Schema.String),
  tmCompatByMove: Schema.BooleanFromBit,
  rules: Schema.fromJsonString(RunRulesSchema),
  createdAtMs: Schema.Number,
  updatedAtMs: Schema.Number,
});

const AttemptRowSchema = Schema.Struct({
  id: Schema.String,
  challengeId: Schema.String,
  attemptNumber: Schema.Number,
  status: AttemptStatusSchema,
  attemptDir: Schema.String,
  romPath: Schema.String,
  romSha256: Schema.String,
  randomized: Schema.BooleanFromBit,
  randomizerSeed: Schema.NullOr(Schema.String),
  latestCheckpointPath: Schema.NullOr(Schema.String),
  latestCheckpointAtMs: Schema.NullOr(Schema.Number),
  latestCheckpointEventSeq: Schema.Number,
  initialRules: Schema.fromJsonString(RunRulesSchema),
  createdAtMs: Schema.Number,
  updatedAtMs: Schema.Number,
});

const RulePresetRowSchema = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  rules: Schema.fromJsonString(RunRulesSchema),
  createdAtMs: Schema.Number,
  updatedAtMs: Schema.Number,
});

const RandomizerPresetRowSchema = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  settings: Schema.fromJsonString(RandomizerSettingsSchema),
  createdAtMs: Schema.Number,
  updatedAtMs: Schema.Number,
});

const AttemptCheckpointRowSchema = Schema.Struct({
  id: Schema.String,
  attemptId: Schema.String,
  kind: CheckpointKindSchema,
  reason: CheckpointReasonSchema,
  label: Schema.NullOr(Schema.String),
  filePath: Schema.String,
  fileSizeBytes: Schema.Number,
  eventSeq: Schema.Number,
  createdAtMs: Schema.Number,
  isLatest: Schema.BooleanFromBit,
});

const AttemptEventRowSchema = Schema.Struct({
  id: Schema.String,
  attemptId: Schema.String,
  seq: Schema.Number,
  source: AttemptEventSourceSchema,
  epoch: Schema.NullOr(Schema.Number),
  frame: Schema.NullOr(Schema.Number),
  observedServerSeq: Schema.Number,
  observedRoomKey: Schema.NullOr(Schema.String),
  payload: Schema.fromJsonString(AttemptEventPayloadSchema),
  createdAtMs: Schema.Number,
});

const NextRunVotesJsonSchema = Schema.fromJsonString(Schema.Array(Schema.String));

const SyncRoomRowSchema = Schema.Struct({
  id: Schema.String,
  challengeId: Schema.NullOr(Schema.String),
  serverUrl: Schema.String,
  roomCode: Schema.String,
  roomName: Schema.String,
  hostMemberId: Schema.String,
  phase: RoomPhaseSchema,
  setup: Schema.fromJsonString(RoomSetupSchema),
  rules: Schema.fromJsonString(RunRulesSchema),
  activeRunNumber: Schema.Number,
  nextRunVotes: NextRunVotesJsonSchema,
  localMemberId: Schema.String,
  localMemberToken: Schema.String,
  localDisplayName: Schema.String,
  appliedServerSeq: Schema.Number,
  createdAtMs: Schema.Number,
  updatedAtMs: Schema.Number,
});
export type SyncRoomRecord = Schema.Schema.Type<typeof SyncRoomRowSchema>;

const SyncMemberRowSchema = Schema.Struct({
  memberId: Schema.String,
  displayName: Schema.String,
  joinedAtMs: Schema.Number,
  leftAtMs: Schema.NullOr(Schema.Number),
});

const SyncBindingRowSchema = Schema.Struct({
  runNumber: Schema.Number,
  memberId: Schema.String,
  attemptId: Schema.String,
  updatedAtMs: Schema.Number,
});

const SyncOutboxBindingRowSchema = Schema.Struct({
  runNumber: Schema.Number,
  attemptId: Schema.String,
  ackedClientSeq: Schema.Number,
});

const SyncLogRowSchema = Schema.Struct({
  serverSeq: Schema.Number,
  entryId: Schema.String,
  payload: Schema.fromJsonString(RoomLogPayloadSchema),
  receivedAtMs: Schema.Number,
});

const SyncBattleGraceRowSchema = Schema.Struct({
  deathEventId: Schema.String,
  memberId: Schema.String,
  pokemonId: Schema.String,
  battleId: Schema.String,
});

const PendingSyncJoinRowSchema = Schema.Struct({
  serverUrl: Schema.String,
  roomCode: Schema.String,
  memberId: Schema.String,
  memberToken: Schema.String,
  createdAtMs: Schema.Number,
});
type PendingSyncJoinRecord = Schema.Schema.Type<typeof PendingSyncJoinRowSchema>;

const DebugPokemonRowSchema = Schema.Struct({
  instanceKey: Schema.String,
  identityKey: Schema.String,
  speciesId: Schema.Number,
  speciesName: Schema.String,
  displayName: Schema.String,
  createdAtMs: Schema.Number,
});

const RomLibraryRowSchema = Schema.Struct({
  id: Schema.String,
  filePath: Schema.String,
  fileSize: Schema.Number,
  mtimeMs: Schema.Number,
  sha256: Schema.String,
  system: GameSystemSchema,
  gameId: GameIdSchema,
  headerTitle: Schema.String,
  gameCode: Schema.String,
  makerCode: Schema.String,
  revision: Schema.Number,
  language: RomLanguageSchema,
  createdAtMs: Schema.Number,
  updatedAtMs: Schema.Number,
});
export type StoredRomLibraryRow = Schema.Schema.Type<typeof RomLibraryRowSchema>;

const encodeEventPayloadJson = Schema.encodeSync(Schema.fromJsonString(AttemptEventPayloadSchema));
const encodeRoomLogPayloadJson = Schema.encodeSync(Schema.fromJsonString(RoomLogPayloadSchema));
const encodeRoomSetupJson = Schema.encodeSync(Schema.fromJsonString(RoomSetupSchema));
const encodeNextRunVotesJson = Schema.encodeSync(NextRunVotesJsonSchema);
const encodeRunRulesJson = Schema.encodeSync(Schema.fromJsonString(RunRulesSchema));
const encodeRandomizerSettingsJson = Schema.encodeSync(
  Schema.fromJsonString(RandomizerSettingsSchema),
);
const encodeLevelCapOverrideJson = Schema.encodeSync(Schema.fromJsonString(LevelCapOverrideSchema));
const decodeLevelCapOverrideJson = Schema.decodeUnknownOption(
  Schema.fromJsonString(LevelCapOverrideSchema),
);
const decodeSpriteStyle = Schema.decodeUnknownOption(SpriteStyleSchema);
const decodeOverlayMode = Schema.decodeUnknownOption(OverlayModeSchema);
const decodeSteadyRepelMode = Schema.decodeUnknownOption(SteadyRepelModeSchema);
const decodeJsonObject = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
);

interface NewAttemptEventInput {
  readonly id: string;
  readonly source: AttemptEventSource;
  readonly epoch: number | null;
  readonly frame: number | null;
  readonly observedServerSeq?: number;
  readonly observedRoomKey?: string | null;
  readonly createdAtMs: number;
  readonly payload: AttemptEventPayload;
}

interface NewAttemptPayload {
  readonly id: string;
  readonly challengeId: string;
  readonly attemptNumber?: number;
  readonly status: AttemptStatus;
  readonly attemptDir: string;
  readonly romPath: string;
  readonly romSha256: string;
  readonly randomized: boolean;
  readonly randomizerSeed: string | null;
  readonly initialRules?: RunRules;
  readonly createdAtMs: number;
  readonly updatedAtMs: number;
}

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(value)));
}

function optionalNonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value : null;
}

function nonEmptyStringOr(value: unknown, fallback: string): string {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : fallback;
}

function boolOr(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function parseToolSettings(raw: string | undefined): ToolSettings {
  const obj: Readonly<Record<string, unknown>> =
    raw !== undefined ? Option.getOrElse(decodeJsonObject(raw), () => ({})) : {};
  return {
    bizhawkPath: optionalNonEmptyString(obj.bizhawkPath),
    randomizerJarPath: optionalNonEmptyString(obj.randomizerJarPath),
    javaPath: nonEmptyStringOr(obj.javaPath, "java"),
    syncServerUrl: nonEmptyStringOr(obj.syncServerUrl, DEFAULT_SYNC_SERVER_URL),
    hideUnseenTrainerPokemon: boolOr(obj.hideUnseenTrainerPokemon, true),
    showStatusEffects: boolOr(obj.showStatusEffects, false),
    showAbilitiesAndItems: boolOr(obj.showAbilitiesAndItems, false),
    spriteStyle: Option.getOrElse(
      decodeSpriteStyle(obj.spriteStyle),
      () => "gen5-animated" as const,
    ),
    overlayMode: Option.getOrElse(decodeOverlayMode(obj.overlayMode), () => "auto" as const),
    autoCheckpointEnabled: boolOr(
      obj.autoCheckpointEnabled,
      DEFAULT_AUTO_CHECKPOINT_POLICY.enabled,
    ),
    autoCheckpointIntervalMinutes: clampInt(
      obj.autoCheckpointIntervalMinutes,
      DEFAULT_AUTO_CHECKPOINT_POLICY.intervalMinutes,
      0,
      60,
    ),
    autoCheckpointOnMilestones: boolOr(
      obj.autoCheckpointOnMilestones,
      DEFAULT_AUTO_CHECKPOINT_POLICY.onMilestones,
    ),
    autoCheckpointMaxCount: clampInt(
      obj.autoCheckpointMaxCount,
      DEFAULT_AUTO_CHECKPOINT_POLICY.maxCount,
      1,
      20,
    ),
  };
}

function normalizeToolSettings(settings: ToolSettings): ToolSettings {
  return {
    ...settings,
    bizhawkPath: optionalNonEmptyString(settings.bizhawkPath),
    randomizerJarPath: optionalNonEmptyString(settings.randomizerJarPath),
    javaPath: nonEmptyStringOr(settings.javaPath, "java"),
    syncServerUrl: nonEmptyStringOr(settings.syncServerUrl, DEFAULT_SYNC_SERVER_URL),
    autoCheckpointIntervalMinutes: clampInt(
      settings.autoCheckpointIntervalMinutes,
      DEFAULT_AUTO_CHECKPOINT_POLICY.intervalMinutes,
      0,
      60,
    ),
    autoCheckpointMaxCount: clampInt(
      settings.autoCheckpointMaxCount,
      DEFAULT_AUTO_CHECKPOINT_POLICY.maxCount,
      1,
      20,
    ),
  };
}

const SCHEMA_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS challenges (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    mode TEXT NOT NULL,
    gameId TEXT NOT NULL,
    gameCode TEXT NOT NULL,
    system TEXT NOT NULL,
    language TEXT NOT NULL,
    baseRomPath TEXT NOT NULL,
    baseRomSha256 TEXT NOT NULL,
    presetPath TEXT,
    tmCompatByMove INTEGER NOT NULL DEFAULT 0,
    rules TEXT NOT NULL,
    createdAtMs INTEGER NOT NULL,
    updatedAtMs INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS attempts (
    id TEXT PRIMARY KEY,
    challengeId TEXT NOT NULL REFERENCES challenges(id) ON DELETE CASCADE,
    attemptNumber INTEGER NOT NULL,
    status TEXT NOT NULL,
    attemptDir TEXT NOT NULL,
    romPath TEXT NOT NULL,
    romSha256 TEXT NOT NULL,
    randomized INTEGER NOT NULL,
    randomizerSeed TEXT,
    latestCheckpointPath TEXT,
    latestCheckpointAtMs INTEGER,
    latestCheckpointEventSeq INTEGER NOT NULL DEFAULT 0,
    initialRules TEXT NOT NULL,
    starterRareCandiesAtMs INTEGER,
    battleStyleSetAtMs INTEGER,
    levelCapOverride TEXT,
    steadyRepelMode TEXT NOT NULL DEFAULT 'off',
    createdAtMs INTEGER NOT NULL,
    updatedAtMs INTEGER NOT NULL,
    UNIQUE(challengeId, attemptNumber)
  )`,
  `CREATE TABLE IF NOT EXISTS rule_presets (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    rules TEXT NOT NULL,
    createdAtMs INTEGER NOT NULL,
    updatedAtMs INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS randomizer_presets (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    settings TEXT NOT NULL,
    createdAtMs INTEGER NOT NULL,
    updatedAtMs INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS rom_library (
    id TEXT PRIMARY KEY,
    filePath TEXT NOT NULL UNIQUE,
    fileSize INTEGER NOT NULL,
    mtimeMs INTEGER NOT NULL,
    sha256 TEXT NOT NULL,
    system TEXT NOT NULL,
    gameId TEXT NOT NULL,
    headerTitle TEXT NOT NULL,
    gameCode TEXT NOT NULL,
    makerCode TEXT NOT NULL,
    revision INTEGER NOT NULL,
    language TEXT NOT NULL,
    createdAtMs INTEGER NOT NULL,
    updatedAtMs INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS attempt_events (
    id TEXT PRIMARY KEY,
    attemptId TEXT NOT NULL REFERENCES attempts(id) ON DELETE CASCADE,
    seq INTEGER NOT NULL,
    source TEXT NOT NULL,
    epoch INTEGER,
    frame INTEGER,
    observedServerSeq INTEGER NOT NULL DEFAULT 0,
    observedRoomKey TEXT,
    payload TEXT NOT NULL,
    createdAtMs INTEGER NOT NULL,
    UNIQUE(attemptId, seq)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_attempt_events_attempt_seq
    ON attempt_events(attemptId, seq)`,
  `CREATE TABLE IF NOT EXISTS sync_rooms (
    id TEXT PRIMARY KEY,
    challengeId TEXT UNIQUE REFERENCES challenges(id) ON DELETE SET NULL,
    serverUrl TEXT NOT NULL,
    roomCode TEXT NOT NULL,
    roomName TEXT NOT NULL,
    hostMemberId TEXT NOT NULL,
    phase TEXT NOT NULL,
    setup TEXT NOT NULL,
    rules TEXT NOT NULL,
    activeRunNumber INTEGER NOT NULL,
    nextRunVotes TEXT NOT NULL,
    localMemberId TEXT NOT NULL,
    localMemberToken TEXT NOT NULL,
    localDisplayName TEXT NOT NULL,
    appliedServerSeq INTEGER NOT NULL DEFAULT 0,
    createdAtMs INTEGER NOT NULL,
    updatedAtMs INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS sync_room_members (
    roomId TEXT NOT NULL REFERENCES sync_rooms(id) ON DELETE CASCADE,
    memberId TEXT NOT NULL,
    displayName TEXT NOT NULL,
    joinedAtMs INTEGER NOT NULL,
    leftAtMs INTEGER,
    PRIMARY KEY (roomId, memberId)
  )`,
  `CREATE TABLE IF NOT EXISTS sync_room_bindings (
    roomId TEXT NOT NULL REFERENCES sync_rooms(id) ON DELETE CASCADE,
    runNumber INTEGER NOT NULL,
    memberId TEXT NOT NULL,
    attemptId TEXT NOT NULL,
    updatedAtMs INTEGER NOT NULL,
    PRIMARY KEY (roomId, runNumber, memberId)
  )`,
  `CREATE TABLE IF NOT EXISTS sync_room_attempt_acks (
    roomId TEXT NOT NULL REFERENCES sync_rooms(id) ON DELETE CASCADE,
    runNumber INTEGER NOT NULL,
    memberId TEXT NOT NULL,
    attemptId TEXT NOT NULL,
    ackedClientSeq INTEGER NOT NULL DEFAULT 0,
    updatedAtMs INTEGER NOT NULL,
    PRIMARY KEY (roomId, runNumber, memberId, attemptId)
  )`,
  `CREATE TABLE IF NOT EXISTS sync_room_log (
    roomId TEXT NOT NULL REFERENCES sync_rooms(id) ON DELETE CASCADE,
    serverSeq INTEGER NOT NULL,
    entryId TEXT NOT NULL,
    payload TEXT NOT NULL,
    receivedAtMs INTEGER NOT NULL,
    PRIMARY KEY (roomId, serverSeq),
    UNIQUE (roomId, entryId)
  )`,
  `CREATE TABLE IF NOT EXISTS sync_battle_grace (
    roomId TEXT NOT NULL REFERENCES sync_rooms(id) ON DELETE CASCADE,
    deathEventId TEXT NOT NULL,
    memberId TEXT NOT NULL,
    pokemonId TEXT NOT NULL,
    battleId TEXT NOT NULL,
    createdAtMs INTEGER NOT NULL,
    PRIMARY KEY (roomId, deathEventId, memberId, pokemonId)
  )`,
  `CREATE TABLE IF NOT EXISTS sync_pending_joins (
    serverUrl TEXT NOT NULL,
    roomCode TEXT NOT NULL,
    memberId TEXT NOT NULL,
    memberToken TEXT NOT NULL,
    createdAtMs INTEGER NOT NULL,
    PRIMARY KEY (serverUrl, roomCode)
  )`,
  `CREATE TABLE IF NOT EXISTS attempt_debug_pokemon (
    attemptId TEXT NOT NULL REFERENCES attempts(id) ON DELETE CASCADE,
    instanceKey TEXT NOT NULL,
    identityKey TEXT NOT NULL,
    speciesId INTEGER NOT NULL,
    speciesName TEXT NOT NULL,
    displayName TEXT NOT NULL,
    createdAtMs INTEGER NOT NULL,
    PRIMARY KEY (attemptId, instanceKey)
  )`,
  `CREATE TABLE IF NOT EXISTS attempt_checkpoints (
    id TEXT PRIMARY KEY,
    attemptId TEXT NOT NULL REFERENCES attempts(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    reason TEXT NOT NULL,
    label TEXT,
    filePath TEXT NOT NULL,
    fileSizeBytes INTEGER NOT NULL,
    eventSeq INTEGER NOT NULL DEFAULT 0,
    createdAtMs INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_attempt_checkpoints_attempt_time
    ON attempt_checkpoints(attemptId, createdAtMs DESC)`,
];

function makeAttemptRecord(
  payload: NewAttemptPayload,
  attemptNumber: number,
  initialRules: RunRules,
): AttemptRecord {
  return {
    id: payload.id,
    challengeId: payload.challengeId,
    attemptNumber,
    status: payload.status,
    attemptDir: payload.attemptDir,
    romPath: payload.romPath,
    romSha256: payload.romSha256,
    randomized: payload.randomized,
    randomizerSeed: payload.randomizerSeed,
    latestCheckpointPath: null,
    latestCheckpointAtMs: null,
    latestCheckpointEventSeq: 0,
    initialRules,
    createdAtMs: payload.createdAtMs,
    updatedAtMs: payload.updatedAtMs,
  };
}

function findOneOrNull<Req extends Schema.Top, Res extends Schema.Top, E, R>(options: {
  readonly Request: Req;
  readonly Result: Res;
  readonly execute: (request: Req["Encoded"]) => Effect.Effect<ReadonlyArray<unknown>, E, R>;
}) {
  const query = SqlSchema.findOneOption(options);
  return (request: Req["Type"]) => query(request).pipe(Effect.map(Option.getOrNull));
}

const makeLockinDb = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const selectAllChallenges = SqlSchema.findAll({
    Request: Schema.Void,
    Result: ChallengeRowSchema,
    execute: () => sql`SELECT * FROM challenges ORDER BY updatedAtMs DESC`,
  });

  const getChallengeById = findOneOrNull({
    Request: Schema.String,
    Result: ChallengeRowSchema,
    execute: (id) => sql`SELECT * FROM challenges WHERE id = ${id}`,
  });

  const selectAllAttempts = SqlSchema.findAll({
    Request: Schema.Void,
    Result: AttemptRowSchema,
    execute: () => sql`SELECT * FROM attempts ORDER BY attemptNumber DESC`,
  });

  const getAttemptById = findOneOrNull({
    Request: Schema.String,
    Result: AttemptRowSchema,
    execute: (id) => sql`SELECT * FROM attempts WHERE id = ${id}`,
  });

  const selectAttemptByChallengeAndNumber = findOneOrNull({
    Request: Schema.Struct({ challengeId: Schema.String, attemptNumber: Schema.Number }),
    Result: AttemptRowSchema,
    execute: (req) => sql`
      SELECT * FROM attempts
      WHERE challengeId = ${req.challengeId} AND attemptNumber = ${req.attemptNumber}
    `,
  });

  const selectAttemptsByChallengeId = SqlSchema.findAll({
    Request: Schema.String,
    Result: AttemptRowSchema,
    execute: (challengeId) => sql`
      SELECT * FROM attempts WHERE challengeId = ${challengeId} ORDER BY attemptNumber DESC
    `,
  });

  const selectAllRulePresets = SqlSchema.findAll({
    Request: Schema.Void,
    Result: RulePresetRowSchema,
    execute: () => sql`SELECT * FROM rule_presets ORDER BY updatedAtMs DESC, name ASC`,
  });

  const selectAllRandomizerPresets = SqlSchema.findAll({
    Request: Schema.Void,
    Result: RandomizerPresetRowSchema,
    execute: () => sql`SELECT * FROM randomizer_presets ORDER BY updatedAtMs DESC, name ASC`,
  });

  const selectAttemptCheckpoints = SqlSchema.findAll({
    Request: Schema.String,
    Result: AttemptCheckpointRowSchema,
    execute: (attemptId) => sql`
      SELECT ac.*, CASE WHEN a.latestCheckpointPath = ac.filePath THEN 1 ELSE 0 END AS isLatest
      FROM attempt_checkpoints ac
      INNER JOIN attempts a ON a.id = ac.attemptId
      WHERE ac.attemptId = ${attemptId}
      ORDER BY ac.createdAtMs DESC, ac.id DESC
    `,
  });

  const selectAttemptCheckpointById = findOneOrNull({
    Request: Schema.Struct({ attemptId: Schema.String, checkpointId: Schema.String }),
    Result: AttemptCheckpointRowSchema,
    execute: (input) => sql`
      SELECT ac.*, CASE WHEN a.latestCheckpointPath = ac.filePath THEN 1 ELSE 0 END AS isLatest
      FROM attempt_checkpoints ac
      INNER JOIN attempts a ON a.id = ac.attemptId
      WHERE ac.attemptId = ${input.attemptId} AND ac.id = ${input.checkpointId}
    `,
  });

  const selectAttemptEvents = SqlSchema.findAll({
    Request: Schema.String,
    Result: AttemptEventRowSchema,
    execute: (attemptId) => sql`
      SELECT * FROM attempt_events WHERE attemptId = ${attemptId} ORDER BY seq ASC
    `,
  });

  const selectAllAttemptEvents = SqlSchema.findAll({
    Request: Schema.Void,
    Result: AttemptEventRowSchema,
    execute: () => sql`SELECT * FROM attempt_events ORDER BY attemptId ASC, seq ASC`,
  });

  const selectAttemptEventsAfterSeq = SqlSchema.findAll({
    Request: Schema.Struct({
      attemptId: Schema.String,
      afterSeq: Schema.Number,
      limit: Schema.Number,
    }),
    Result: AttemptEventRowSchema,
    execute: (req) => sql`
      SELECT * FROM attempt_events
      WHERE attemptId = ${req.attemptId} AND seq > ${req.afterSeq}
      ORDER BY seq ASC
      LIMIT ${req.limit}
    `,
  });

  const selectAllSyncRooms = SqlSchema.findAll({
    Request: Schema.Void,
    Result: SyncRoomRowSchema,
    execute: () => sql`SELECT * FROM sync_rooms ORDER BY updatedAtMs DESC`,
  });

  const getSyncRoomById = findOneOrNull({
    Request: Schema.String,
    Result: SyncRoomRowSchema,
    execute: (id) => sql`SELECT * FROM sync_rooms WHERE id = ${id}`,
  });

  const getSyncRoomByChallengeId = findOneOrNull({
    Request: Schema.String,
    Result: SyncRoomRowSchema,
    execute: (challengeId) => sql`SELECT * FROM sync_rooms WHERE challengeId = ${challengeId}`,
  });

  const selectSyncRoomMembers = SqlSchema.findAll({
    Request: Schema.String,
    Result: SyncMemberRowSchema,
    execute: (roomId) => sql`
      SELECT * FROM sync_room_members WHERE roomId = ${roomId} ORDER BY joinedAtMs ASC
    `,
  });

  const selectSyncRoomBindings = SqlSchema.findAll({
    Request: Schema.String,
    Result: SyncBindingRowSchema,
    execute: (roomId) => sql`
      SELECT * FROM sync_room_bindings WHERE roomId = ${roomId} ORDER BY runNumber ASC, updatedAtMs ASC
    `,
  });

  const selectLocalSyncOutboxBindings = SqlSchema.findAll({
    Request: Schema.Struct({ roomId: Schema.String, memberId: Schema.String }),
    Result: SyncOutboxBindingRowSchema,
    execute: (req) => sql`
      SELECT * FROM sync_room_attempt_acks
      WHERE roomId = ${req.roomId} AND memberId = ${req.memberId}
      ORDER BY runNumber ASC, updatedAtMs ASC
    `,
  });

  const selectSyncRoomLog = SqlSchema.findAll({
    Request: Schema.String,
    Result: SyncLogRowSchema,
    execute: (roomId) => sql`
      SELECT * FROM sync_room_log WHERE roomId = ${roomId} ORDER BY serverSeq ASC
    `,
  });

  const selectSyncRoomLogAfterSeq = SqlSchema.findAll({
    Request: Schema.Struct({ roomId: Schema.String, afterSeq: Schema.Number }),
    Result: SyncLogRowSchema,
    execute: (req) => sql`
      SELECT * FROM sync_room_log
      WHERE roomId = ${req.roomId} AND serverSeq > ${req.afterSeq}
      ORDER BY serverSeq ASC
    `,
  });

  const selectSyncBattleGrace = SqlSchema.findAll({
    Request: Schema.String,
    Result: SyncBattleGraceRowSchema,
    execute: (roomId) => sql`SELECT * FROM sync_battle_grace WHERE roomId = ${roomId}`,
  });

  const selectPendingSyncJoin = findOneOrNull({
    Request: Schema.Struct({ serverUrl: Schema.String, roomCode: Schema.String }),
    Result: PendingSyncJoinRowSchema,
    execute: (req) => sql`
      SELECT * FROM sync_pending_joins
      WHERE serverUrl = ${req.serverUrl} AND roomCode = ${req.roomCode}
    `,
  });

  const selectAttemptDebugPokemon = SqlSchema.findAll({
    Request: Schema.String,
    Result: DebugPokemonRowSchema,
    execute: (attemptId) => sql`
      SELECT * FROM attempt_debug_pokemon WHERE attemptId = ${attemptId} ORDER BY createdAtMs DESC
    `,
  });

  const selectAllRomLibrary = SqlSchema.findAll({
    Request: Schema.Void,
    Result: RomLibraryRowSchema,
    execute: () => sql`SELECT * FROM rom_library ORDER BY updatedAtMs DESC, id ASC`,
  });

  const insertChallenge = (record: ChallengeRecord) =>
    sql`
      INSERT INTO challenges (
        id, name, mode, gameId, gameCode, system, language,
        baseRomPath, baseRomSha256, presetPath, tmCompatByMove, rules, createdAtMs, updatedAtMs
      ) VALUES (
        ${record.id}, ${record.name}, ${record.mode}, ${record.gameId},
        ${record.gameCode}, ${record.system}, ${record.language},
        ${record.baseRomPath}, ${record.baseRomSha256}, ${record.presetPath},
        ${Number(record.tmCompatByMove)}, ${encodeRunRulesJson(record.rules)},
        ${record.createdAtMs}, ${record.updatedAtMs}
      )
    `.pipe(Effect.asVoid);

  const insertAttempt = (record: AttemptRecord) =>
    sql`
      INSERT INTO attempts (
        id, challengeId, attemptNumber, status, attemptDir,
        romPath, romSha256, randomized, randomizerSeed,
        latestCheckpointPath, latestCheckpointAtMs, latestCheckpointEventSeq,
        initialRules, createdAtMs, updatedAtMs
      ) VALUES (
        ${record.id}, ${record.challengeId}, ${record.attemptNumber}, ${record.status},
        ${record.attemptDir}, ${record.romPath}, ${record.romSha256},
        ${Number(record.randomized)}, ${record.randomizerSeed},
        ${record.latestCheckpointPath}, ${record.latestCheckpointAtMs}, ${record.latestCheckpointEventSeq},
        ${encodeRunRulesJson(record.initialRules)}, ${record.createdAtMs}, ${record.updatedAtMs}
      )
    `.pipe(Effect.asVoid);

  const updateAttemptLatestCheckpoint = (
    attemptId: string,
    checkpointPath: string | null,
    atMs: number | null,
    eventSeq: number,
    updatedAtMs = Date.now(),
  ) =>
    sql`
      UPDATE attempts
      SET latestCheckpointPath = ${checkpointPath},
          latestCheckpointAtMs = ${atMs},
          latestCheckpointEventSeq = ${eventSeq},
          updatedAtMs = ${updatedAtMs}
      WHERE id = ${attemptId}
    `.pipe(Effect.asVoid);

  const insertAttemptEvent = (row: {
    readonly id: string;
    readonly attemptId: string;
    readonly seq: number;
    readonly source: AttemptEventSource;
    readonly epoch: number | null;
    readonly frame: number | null;
    readonly observedServerSeq: number;
    readonly observedRoomKey: string | null;
    readonly payload: AttemptEventPayload;
    readonly createdAtMs: number;
  }) =>
    sql`
      INSERT INTO attempt_events (
        id, attemptId, seq, source, epoch, frame, observedServerSeq, observedRoomKey, payload, createdAtMs
      ) VALUES (
        ${row.id}, ${row.attemptId}, ${row.seq}, ${row.source},
        ${row.epoch}, ${row.frame}, ${row.observedServerSeq}, ${row.observedRoomKey},
        ${encodeEventPayloadJson(row.payload)}, ${row.createdAtMs}
      )
    `.pipe(Effect.asVoid);

  type PresetTable = "rule_presets" | "randomizer_presets";
  const presetNames = (table: PresetTable) =>
    sql<{ readonly id: string; readonly name: string }>`
      SELECT id, name FROM ${sql(table)} ORDER BY updatedAtMs DESC, id ASC
    `;

  const repairPresetNames = (table: PresetTable) =>
    sql.withTransaction(
      Effect.gen(function* () {
        const rows = yield* presetNames(table);
        const reserved = new Set(rows.map((row) => presetNameKey(row.name)));
        const seen = new Set<string>();
        for (const row of rows) {
          const key = presetNameKey(row.name);
          if (!seen.has(key)) {
            seen.add(key);
            continue;
          }
          let number = 2;
          let name: string;
          do {
            const suffix = ` (${number++})`;
            name =
              row.name
                .trim()
                .slice(0, 80 - suffix.length)
                .trimEnd() + suffix;
          } while (reserved.has(presetNameKey(name)));
          reserved.add(presetNameKey(name));
          yield* sql`UPDATE ${sql(table)} SET name = ${name} WHERE id = ${row.id}`;
        }
      }),
    );

  const initSchema = Effect.gen(function* () {
    yield* sql`PRAGMA foreign_keys = ON`;
    yield* sql`PRAGMA busy_timeout = 5000`;

    const versionRows = yield* sql<{ readonly user_version: number }>`PRAGMA user_version`;
    const currentVersion = versionRows[0]?.user_version ?? 0;
    const tableCountRows = yield* sql<{ readonly count: number }>`
      SELECT COUNT(*) AS count FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'
    `;
    if ((tableCountRows[0]?.count ?? 0) > 0 && currentVersion !== DB_SCHEMA_VERSION) {
      return yield* new InvalidOperationError({
        message: `Unsupported local database schema version (${currentVersion}; expected v${DB_SCHEMA_VERSION}).`,
      });
    }

    yield* sql.withTransaction(
      Effect.gen(function* () {
        for (const ddl of SCHEMA_STATEMENTS) {
          yield* sql.unsafe(ddl);
        }
        yield* repairPresetNames("rule_presets");
        yield* repairPresetNames("randomizer_presets");
        yield* sql`PRAGMA user_version = 3`;
      }),
    );
    return undefined;
  });

  const getToolSettings = sql<{ readonly value: string }>`
    SELECT value FROM settings WHERE key = 'toolSettings'
  `.pipe(Effect.map((rows) => parseToolSettings(rows[0]?.value)));

  const saveToolSettings = (settings: ToolSettings) => {
    const normalized = normalizeToolSettings(settings);
    return sql`
      INSERT INTO settings (key, value) VALUES ('toolSettings', ${JSON.stringify(normalized)})
      ON CONFLICT(key) DO UPDATE SET value = excluded.value
    `.pipe(Effect.as(normalized));
  };

  const listChallengesWithAttempts = Effect.gen(function* () {
    const [challenges, attempts] = yield* Effect.all([
      selectAllChallenges(undefined),
      selectAllAttempts(undefined),
    ]);
    const byChallenge = new Map<string, AttemptRecord[]>();
    for (const attempt of attempts) {
      const list = byChallenge.get(attempt.challengeId);
      if (list) list.push(attempt);
      else byChallenge.set(attempt.challengeId, [attempt]);
    }
    const result: ChallengeWithAttempts[] = [];
    for (const ch of challenges) {
      result.push({ ...ch, attempts: byChallenge.get(ch.id) ?? [] });
    }
    return result;
  });

  const allocateAndInsertAttempt = (payload: NewAttemptPayload) =>
    sql.withTransaction(
      Effect.gen(function* () {
        const maxRows = yield* sql<{ readonly maxNum: number | null }>`
          SELECT MAX(attemptNumber) AS maxNum FROM attempts WHERE challengeId = ${payload.challengeId}
        `;
        const attemptNumber = payload.attemptNumber ?? (maxRows[0]?.maxNum ?? 0) + 1;
        const parent = yield* getChallengeById(payload.challengeId);
        if (!parent) {
          return yield* new EntityNotFoundError({
            entity: "challenge",
            id: payload.challengeId,
            message: `Challenge ${payload.challengeId} does not exist.`,
          });
        }
        const record = makeAttemptRecord(
          payload,
          attemptNumber,
          payload.initialRules ?? parent.rules,
        );
        yield* insertAttempt(record);
        yield* sql`
          UPDATE challenges SET updatedAtMs = ${record.updatedAtMs} WHERE id = ${record.challengeId}
        `;
        return record;
      }),
    );

  const createChallengeWithFirstAttempt = (
    challenge: ChallengeRecord,
    firstAttempt: NewAttemptPayload,
    options?: { readonly linkSyncRoomId?: string },
  ) =>
    sql.withTransaction(
      Effect.gen(function* () {
        if (options?.linkSyncRoomId) {
          const room = yield* getSyncRoomById(options.linkSyncRoomId);
          if (!room) {
            return yield* new EntityNotFoundError({
              entity: "room",
              id: options.linkSyncRoomId,
              message: `Sync room ${options.linkSyncRoomId} no longer exists.`,
            });
          }
          if (room.challengeId) {
            return yield* new InvalidOperationError({
              message: `Sync room ${options.linkSyncRoomId} is already linked to a challenge.`,
            });
          }
        }
        yield* insertChallenge(challenge);
        const attemptRecord = makeAttemptRecord(
          firstAttempt,
          firstAttempt.attemptNumber ?? 1,
          firstAttempt.initialRules ?? challenge.rules,
        );
        yield* insertAttempt(attemptRecord);
        if (options?.linkSyncRoomId) {
          yield* sql`
            UPDATE sync_rooms
            SET challengeId = ${challenge.id}, updatedAtMs = ${challenge.updatedAtMs}
            WHERE id = ${options.linkSyncRoomId} AND challengeId IS NULL
          `;
        }
        return {
          challenge: { ...challenge, attempts: [attemptRecord] } satisfies ChallengeWithAttempts,
          attempt: attemptRecord,
        };
      }),
    );

  const savePreset = (
    table: PresetTable,
    payloadColumn: "rules" | "settings",
    preset: {
      readonly id: string;
      readonly name: string;
      readonly createdAtMs: number;
      readonly updatedAtMs: number;
    },
    payloadJson: string,
  ) =>
    sql.withTransaction(
      Effect.gen(function* () {
        const rows = yield* presetNames(table);
        const key = presetNameKey(preset.name);
        if (rows.some((row) => row.id !== preset.id && presetNameKey(row.name) === key)) {
          return yield* new InvalidOperationError({
            message: "A preset with this name already exists.",
          });
        }
        yield* sql`
          INSERT INTO ${sql(table)} (id, name, ${sql(payloadColumn)}, createdAtMs, updatedAtMs)
          VALUES (${preset.id}, ${preset.name}, ${payloadJson}, ${preset.createdAtMs}, ${preset.updatedAtMs})
          ON CONFLICT(id) DO UPDATE SET
            name = excluded.name,
            ${sql(payloadColumn)} = excluded.${sql(payloadColumn)},
            updatedAtMs = excluded.updatedAtMs
        `;
        return undefined;
      }),
    );

  const appendAttemptEvents = (
    attemptId: string,
    inputs: readonly NewAttemptEventInput[],
    options?: { readonly syncCheckpointAnchor?: boolean },
  ): Effect.Effect<readonly AttemptEventRecord[], unknown> =>
    inputs.length === 0
      ? Effect.succeed([])
      : sql.withTransaction(
          Effect.gen(function* () {
            const maxRows = yield* sql<{ readonly maxSeq: number | null }>`
              SELECT MAX(seq) AS maxSeq FROM attempt_events WHERE attemptId = ${attemptId}
            `;
            let nextSeq = (maxRows[0]?.maxSeq ?? 0) + 1;
            const appended: AttemptEventRecord[] = [];
            for (const input of inputs) {
              const row: AttemptEventRecord = {
                id: input.id,
                attemptId,
                seq: nextSeq++,
                source: input.source,
                epoch: input.epoch,
                frame: input.frame,
                observedServerSeq: input.observedServerSeq ?? 0,
                observedRoomKey: input.observedRoomKey ?? null,
                createdAtMs: input.createdAtMs,
                payload: input.payload,
              };
              yield* insertAttemptEvent(row);
              appended.push(row);
            }
            if (options?.syncCheckpointAnchor) {
              const last = appended.at(-1);
              if (last) {
                const attempt = yield* getAttemptById(attemptId);
                if (attempt) {
                  yield* sql`
                    UPDATE attempts
                    SET latestCheckpointEventSeq = ${last.seq}, updatedAtMs = ${last.createdAtMs}
                    WHERE id = ${attemptId}
                  `;
                  if (attempt.latestCheckpointPath) {
                    yield* sql`
                      UPDATE attempt_checkpoints
                      SET eventSeq = ${last.seq}
                      WHERE attemptId = ${attemptId} AND filePath = ${attempt.latestCheckpointPath}
                    `;
                  }
                }
              }
            }
            return appended;
          }),
        );

  const rewindAttemptToCheckpointInTx = (input: {
    readonly attemptId: string;
    readonly reason: TimelineRewindReason;
    readonly checkpointId: string | null;
    readonly checkpointLabel: string | null;
    readonly targetEventSeq: number;
    readonly observedServerSeq: number;
    readonly observedRoomKey: string | null;
    readonly eventId: string;
    readonly createdAtMs: number;
  }) =>
    Effect.gen(function* () {
      const existingEvents = yield* selectAttemptEvents(input.attemptId);
      if (!isValidRewindTargetSeq(existingEvents, input.targetEventSeq)) {
        return yield* new InvalidOperationError({
          message: `Invalid rewind target sequence ${String(input.targetEventSeq)} for attempt ${input.attemptId}.`,
        });
      }
      const current = resolveAttemptTimeline(existingEvents);
      const target = resolveAttemptTimelineAtSeq(existingEvents, input.targetEventSeq);
      if (current.activeTipSeq === target.activeTipSeq) {
        const rewoundEvent: AttemptEventRecord | null = null;
        return {
          rewoundEvent,
          effectiveEvents: current.effectiveEvents,
          allEvents: existingEvents,
          targetSeq: target.activeTipSeq,
          discardedEventCount: 0,
        };
      }
      const targetSeqSet = new Set(target.effectiveEvents.map((e) => e.seq));
      const discardedEventCount = current.effectiveEvents.filter(
        (ev) => !targetSeqSet.has(ev.seq),
      ).length;
      const rewoundEvent: AttemptEventRecord = {
        id: input.eventId,
        attemptId: input.attemptId,
        seq: (existingEvents.at(-1)?.seq ?? 0) + 1,
        source: input.reason === "checkpoint_restore" ? "player" : "auto",
        epoch: null,
        frame: null,
        observedServerSeq: input.observedServerSeq,
        observedRoomKey: input.observedRoomKey,
        createdAtMs: input.createdAtMs,
        payload: {
          type: "timeline_rewound",
          targetSeq: target.activeTipSeq,
          reason: input.reason,
          checkpointId: input.checkpointId,
          checkpointLabel: input.checkpointLabel,
        },
      };
      yield* insertAttemptEvent(rewoundEvent);
      return {
        rewoundEvent,
        effectiveEvents: target.effectiveEvents,
        allEvents: [...existingEvents, rewoundEvent],
        targetSeq: target.activeTipSeq,
        discardedEventCount,
      };
    });

  const rewindAttemptToCheckpoint = (input: {
    readonly attemptId: string;
    readonly reason: TimelineRewindReason;
    readonly checkpointId: string | null;
    readonly checkpointLabel: string | null;
    readonly targetEventSeq: number;
    readonly resolveTargetFromCheckpointId?: string;
    readonly updateLatestCheckpoint?: {
      readonly checkpointPath: string | null;
      readonly checkpointAtMs: number | null;
    };
    readonly observedServerSeq: number;
    readonly observedRoomKey: string | null;
    readonly eventId: string;
    readonly createdAtMs: number;
  }) =>
    sql.withTransaction(
      Effect.gen(function* () {
        let targetEventSeq = input.targetEventSeq;
        let checkpointId = input.checkpointId;
        let checkpointLabel = input.checkpointLabel;
        let latestUpdate = input.updateLatestCheckpoint;

        if (input.resolveTargetFromCheckpointId) {
          const freshCp = yield* selectAttemptCheckpointById({
            attemptId: input.attemptId,
            checkpointId: input.resolveTargetFromCheckpointId,
          });
          if (!freshCp) {
            return yield* new EntityNotFoundError({
              entity: "checkpoint",
              id: input.resolveTargetFromCheckpointId,
              message: "Checkpoint not found.",
            });
          }
          targetEventSeq = freshCp.eventSeq;
          checkpointId = freshCp.id;
          checkpointLabel = freshCp.label;
          if (latestUpdate) {
            latestUpdate = {
              checkpointPath: freshCp.filePath,
              checkpointAtMs: freshCp.createdAtMs,
            };
          }
        }

        const result = yield* rewindAttemptToCheckpointInTx({
          ...input,
          checkpointId,
          checkpointLabel,
          targetEventSeq,
        });

        if (latestUpdate) {
          yield* updateAttemptLatestCheckpoint(
            input.attemptId,
            latestUpdate.checkpointPath,
            latestUpdate.checkpointAtMs,
            result.targetSeq,
            input.createdAtMs,
          );
        }
        return result;
      }),
    );

  const upsertSyncMemberRow = (roomId: string, member: RoomMemberInfo, preserveLeftAt = false) =>
    preserveLeftAt
      ? sql`
          INSERT INTO sync_room_members (roomId, memberId, displayName, joinedAtMs, leftAtMs)
          VALUES (${roomId}, ${member.memberId}, ${member.displayName}, ${member.joinedAtMs}, ${member.leftAtMs})
          ON CONFLICT(roomId, memberId) DO UPDATE SET displayName = excluded.displayName
        `
      : sql`
          INSERT INTO sync_room_members (roomId, memberId, displayName, joinedAtMs, leftAtMs)
          VALUES (${roomId}, ${member.memberId}, ${member.displayName}, ${member.joinedAtMs}, ${member.leftAtMs})
          ON CONFLICT(roomId, memberId) DO UPDATE SET
            displayName = excluded.displayName,
            leftAtMs = excluded.leftAtMs
        `;

  const upsertSyncBindingRow = (roomId: string, binding: MemberRunBinding) =>
    Effect.gen(function* () {
      yield* sql`
        INSERT INTO sync_room_bindings (roomId, runNumber, memberId, attemptId, updatedAtMs)
        VALUES (${roomId}, ${binding.runNumber}, ${binding.memberId}, ${binding.attemptId}, ${binding.updatedAtMs})
        ON CONFLICT(roomId, runNumber, memberId) DO UPDATE SET
          attemptId = excluded.attemptId,
          updatedAtMs = excluded.updatedAtMs
      `;
      yield* sql`
        INSERT INTO sync_room_attempt_acks (roomId, runNumber, memberId, attemptId, ackedClientSeq, updatedAtMs)
        VALUES (${roomId}, ${binding.runNumber}, ${binding.memberId}, ${binding.attemptId}, 0, ${binding.updatedAtMs})
        ON CONFLICT(roomId, runNumber, memberId, attemptId) DO UPDATE SET
          updatedAtMs = excluded.updatedAtMs
      `;
    });

  const upsertSyncRoom = (params: {
    readonly room: SyncRoomRecord;
    readonly members: readonly RoomMemberInfo[];
    readonly bindings: readonly MemberRunBinding[];
  }) =>
    sql.withTransaction(
      Effect.gen(function* () {
        const r = params.room;
        yield* sql`
          INSERT INTO sync_rooms (
            id, challengeId, serverUrl, roomCode, roomName, hostMemberId,
            phase, setup, rules, activeRunNumber, nextRunVotes,
            localMemberId, localMemberToken, localDisplayName,
            appliedServerSeq, createdAtMs, updatedAtMs
          ) VALUES (
            ${r.id}, ${r.challengeId}, ${r.serverUrl}, ${r.roomCode}, ${r.roomName},
            ${r.hostMemberId}, ${r.phase}, ${encodeRoomSetupJson(r.setup)},
            ${encodeRunRulesJson(r.rules)}, ${r.activeRunNumber},
            ${encodeNextRunVotesJson(r.nextRunVotes)}, ${r.localMemberId}, ${r.localMemberToken},
            ${r.localDisplayName}, ${r.appliedServerSeq}, ${r.createdAtMs}, ${r.updatedAtMs}
          )
          ON CONFLICT(id) DO UPDATE SET
            challengeId = COALESCE(excluded.challengeId, sync_rooms.challengeId),
            roomName = excluded.roomName,
            hostMemberId = excluded.hostMemberId,
            phase = excluded.phase,
            setup = excluded.setup,
            rules = excluded.rules,
            activeRunNumber = excluded.activeRunNumber,
            nextRunVotes = excluded.nextRunVotes,
            updatedAtMs = excluded.updatedAtMs
        `;
        for (const m of params.members) {
          yield* upsertSyncMemberRow(r.id, m);
        }
        for (const b of params.bindings) {
          yield* upsertSyncBindingRow(r.id, b);
        }
        const normalizedRoomCode = normalizeRoomCode(r.roomCode) ?? r.roomCode;
        yield* sql`
          DELETE FROM sync_pending_joins
          WHERE serverUrl = ${r.serverUrl}
            AND (roomCode = ${r.roomCode} OR roomCode = ${normalizedRoomCode})
        `;
      }),
    );

  const applySyncedRoomSnapshotAndEntries = (params: {
    readonly roomId: string;
    readonly roomUpdate?: {
      readonly roomName: string;
      readonly hostMemberId: string;
      readonly phase: RoomPhase;
      readonly setup: RoomSetup;
      readonly rules: RunRules;
      readonly activeRunNumber: number;
      readonly nextRunVotes: readonly string[];
      readonly updatedAtMs: number;
    };
    readonly members?: readonly RoomMemberInfo[];
    readonly bindings?: readonly MemberRunBinding[];
    readonly entries: readonly RoomLogEntry[];
  }) =>
    sql.withTransaction(
      Effect.gen(function* () {
        const existingRoom = yield* getSyncRoomById(params.roomId);
        if (!existingRoom) {
          return { appliedServerSeq: 0, hasGap: false, localBindingUpdated: false };
        }

        let phase = params.roomUpdate?.phase ?? existingRoom.phase;
        const setup = params.roomUpdate?.setup ?? existingRoom.setup;
        let activeRunNumber = params.roomUpdate?.activeRunNumber ?? existingRoom.activeRunNumber;
        const nextRunVotes = params.roomUpdate?.nextRunVotes ?? existingRoom.nextRunVotes;
        let rules = params.roomUpdate?.rules ?? existingRoom.rules;
        let updatedAtMs = params.roomUpdate?.updatedAtMs ?? existingRoom.updatedAtMs;
        let localBindingUpdated = false;

        for (const m of params.members ?? []) {
          yield* upsertSyncMemberRow(params.roomId, m);
        }
        for (const b of params.bindings ?? []) {
          if (b.memberId === existingRoom.localMemberId) localBindingUpdated = true;
          yield* upsertSyncBindingRow(params.roomId, b);
        }

        // Durably store all received entries before advancing contiguous appliedServerSeq.
        for (const entry of params.entries) {
          yield* sql`
            INSERT OR IGNORE INTO sync_room_log (roomId, serverSeq, entryId, payload, receivedAtMs)
            VALUES (${params.roomId}, ${entry.serverSeq}, ${entry.entryId}, ${encodeRoomLogPayloadJson(entry.payload)}, ${entry.receivedAtMs})
          `;
        }

        let appliedSeq = existingRoom.appliedServerSeq;
        let hasGap = false;
        const pendingLogRows = yield* selectSyncRoomLogAfterSeq({
          roomId: params.roomId,
          afterSeq: appliedSeq,
        });
        for (const entry of pendingLogRows) {
          if (entry.serverSeq !== appliedSeq + 1) {
            hasGap = true;
            break;
          }
          appliedSeq = entry.serverSeq;
          updatedAtMs = Math.max(updatedAtMs, entry.receivedAtMs);

          const p = entry.payload;
          if (p.kind === "member_joined") {
            yield* upsertSyncMemberRow(
              params.roomId,
              {
                memberId: p.memberId,
                displayName: p.displayName,
                joinedAtMs: entry.receivedAtMs,
                leftAtMs: null,
              },
              true,
            );
          } else if (p.kind === "member_left") {
            yield* sql`
              UPDATE sync_room_members
              SET leftAtMs = ${entry.receivedAtMs}
              WHERE roomId = ${params.roomId} AND memberId = ${p.memberId}
            `;
          } else if (p.kind === "member_binding") {
            if (p.memberId === existingRoom.localMemberId) localBindingUpdated = true;
            yield* upsertSyncBindingRow(params.roomId, {
              runNumber: p.runNumber,
              memberId: p.memberId,
              attemptId: p.attemptId,
              updatedAtMs: entry.receivedAtMs,
            });
          } else if (p.kind === "run_started") {
            if (phase === "lobby") phase = "active";
            activeRunNumber = Math.max(activeRunNumber, p.runNumber);
          } else if (p.kind === "room_rules_updated") {
            rules = p.rules;
          }
        }

        yield* sql`
          UPDATE sync_rooms
          SET roomName = ${params.roomUpdate?.roomName ?? existingRoom.roomName},
              hostMemberId = ${params.roomUpdate?.hostMemberId ?? existingRoom.hostMemberId},
              phase = ${phase},
              setup = ${encodeRoomSetupJson(setup)},
              rules = ${encodeRunRulesJson(rules)},
              activeRunNumber = ${activeRunNumber},
              nextRunVotes = ${encodeNextRunVotesJson(nextRunVotes)},
              appliedServerSeq = ${appliedSeq},
              updatedAtMs = ${updatedAtMs}
          WHERE id = ${params.roomId}
        `;
        return { appliedServerSeq: appliedSeq, hasGap, localBindingUpdated };
      }),
    );

  const selectAttemptColumn = <T>(attemptId: string, column: string) =>
    sql<{ readonly value: T }>`
      SELECT ${sql(column)} AS value FROM attempts WHERE id = ${attemptId}
    `.pipe(Effect.map((rows) => rows[0]?.value));

  return {
    initSchema,
    getToolSettings,
    saveToolSettings,
    listChallengesWithAttempts,
    getChallengeById,
    getAttemptById,
    getAttemptByChallengeAndNumber: (challengeId: string, attemptNumber: number) =>
      selectAttemptByChallengeAndNumber({ challengeId, attemptNumber }),
    createChallengeWithFirstAttempt,
    deleteChallenge: (challengeId: string) =>
      sql`DELETE FROM challenges WHERE id = ${challengeId}`.pipe(Effect.asVoid),
    updateChallengeBaseRom: (
      challengeId: string,
      baseRomPath: string,
      baseRomSha256: string,
      updatedAtMs: number,
    ) =>
      sql`
        UPDATE challenges
        SET baseRomPath = ${baseRomPath}, baseRomSha256 = ${baseRomSha256}, updatedAtMs = ${updatedAtMs}
        WHERE id = ${challengeId}
      `.pipe(Effect.asVoid),
    updateChallengeRules: (challengeId: string, rules: RunRules, updatedAtMs: number) =>
      sql`
        UPDATE challenges
        SET rules = ${encodeRunRulesJson(rules)}, updatedAtMs = ${updatedAtMs}
        WHERE id = ${challengeId}
      `.pipe(Effect.asVoid),
    listRulePresets: selectAllRulePresets(undefined),
    saveRulePreset: (preset: RulePresetRecord) =>
      savePreset("rule_presets", "rules", preset, encodeRunRulesJson(preset.rules)),
    deleteRulePreset: (id: string) =>
      sql`DELETE FROM rule_presets WHERE id = ${id}`.pipe(Effect.asVoid),
    listRandomizerPresets: selectAllRandomizerPresets(undefined),
    saveRandomizerPreset: (preset: RandomizerPresetRecord) =>
      savePreset(
        "randomizer_presets",
        "settings",
        preset,
        encodeRandomizerSettingsJson(preset.settings),
      ),
    deleteRandomizerPreset: (id: string) =>
      sql`DELETE FROM randomizer_presets WHERE id = ${id}`.pipe(Effect.asVoid),
    allocateAndInsertAttempt,
    setAttemptLatestCheckpoint: updateAttemptLatestCheckpoint,
    recordAttemptCheckpoint: (input: {
      readonly id: string;
      readonly attemptId: string;
      readonly kind: CheckpointKind;
      readonly reason: CheckpointReason;
      readonly label: string | null;
      readonly filePath: string;
      readonly fileSizeBytes: number;
      readonly eventSeq: number;
      readonly createdAtMs: number;
    }): Effect.Effect<AttemptCheckpointRecord, unknown> =>
      sql.withTransaction(
        Effect.gen(function* () {
          yield* sql`
            INSERT INTO attempt_checkpoints (
              id, attemptId, kind, reason, label, filePath, fileSizeBytes, eventSeq, createdAtMs
            ) VALUES (
              ${input.id}, ${input.attemptId}, ${input.kind}, ${input.reason}, ${input.label},
              ${input.filePath}, ${input.fileSizeBytes}, ${input.eventSeq}, ${input.createdAtMs}
            )
          `;
          yield* updateAttemptLatestCheckpoint(
            input.attemptId,
            input.filePath,
            input.createdAtMs,
            input.eventSeq,
            input.createdAtMs,
          );
          return { ...input, isLatest: true };
        }),
      ),
    listAttemptCheckpoints: selectAttemptCheckpoints,
    getAttemptCheckpointById: (attemptId: string, checkpointId: string) =>
      selectAttemptCheckpointById({ attemptId, checkpointId }),
    deleteAttemptCheckpoints: (attemptId: string, checkpointIds: readonly string[]) =>
      checkpointIds.length === 0
        ? Effect.void
        : sql.withTransaction(
            Effect.gen(function* () {
              for (const id of checkpointIds) {
                yield* sql`DELETE FROM attempt_checkpoints WHERE attemptId = ${attemptId} AND id = ${id}`;
              }
            }),
          ),
    deleteAttemptCheckpointWithLatest: (input: {
      readonly attemptId: string;
      readonly checkpointId: string;
      readonly updateLatest: boolean;
      readonly nextLatestId: string | null;
      readonly nextLatestLabel: string | null;
      readonly nextLatestPath: string | null;
      readonly nextLatestAtMs: number | null;
      readonly nextLatestEventSeq: number;
      readonly updatedAtMs: number;
      readonly rewindOffline?: {
        readonly eventId: string;
        readonly observedServerSeq: number;
        readonly observedRoomKey: string | null;
      };
    }) =>
      sql.withTransaction(
        Effect.gen(function* () {
          yield* sql`
            DELETE FROM attempt_checkpoints
            WHERE attemptId = ${input.attemptId} AND id = ${input.checkpointId}
          `;
          if (!input.updateLatest) return null;

          let nextEventSeq = input.nextLatestEventSeq;
          let nextLabel = input.nextLatestLabel;
          let nextPath = input.nextLatestPath;
          let nextAtMs = input.nextLatestAtMs;
          if (input.nextLatestId) {
            const freshNext = yield* selectAttemptCheckpointById({
              attemptId: input.attemptId,
              checkpointId: input.nextLatestId,
            });
            if (freshNext) {
              nextEventSeq = freshNext.eventSeq;
              nextLabel = freshNext.label;
              nextPath = freshNext.filePath;
              nextAtMs = freshNext.createdAtMs;
            }
          }
          const rewound = input.rewindOffline
            ? yield* rewindAttemptToCheckpointInTx({
                attemptId: input.attemptId,
                reason: "checkpoint_restore",
                checkpointId: input.nextLatestId,
                checkpointLabel: nextLabel,
                targetEventSeq: nextEventSeq,
                observedServerSeq: input.rewindOffline.observedServerSeq,
                observedRoomKey: input.rewindOffline.observedRoomKey,
                eventId: input.rewindOffline.eventId,
                createdAtMs: input.updatedAtMs,
              })
            : null;
          yield* updateAttemptLatestCheckpoint(
            input.attemptId,
            nextPath,
            nextAtMs,
            rewound ? rewound.targetSeq : nextEventSeq,
            input.updatedAtMs,
          );
          return rewound;
        }),
      ),
    rewindAttemptToCheckpoint,
    updateAttemptStatus: (attemptId: string, status: AttemptStatus, atMs: number) =>
      sql`UPDATE attempts SET status = ${status}, updatedAtMs = ${atMs} WHERE id = ${attemptId}`.pipe(
        Effect.asVoid,
      ),
    listAttemptEvents: selectAttemptEvents,
    listAllAttemptEvents: selectAllAttemptEvents(undefined),
    listAttemptsByChallengeId: selectAttemptsByChallengeId,
    listAttemptEventsAfterSeq: (attemptId: string, afterSeq: number, limit: number) =>
      selectAttemptEventsAfterSeq({ attemptId, afterSeq, limit }),
    appendAttemptEvents,
    listSyncRooms: selectAllSyncRooms(undefined),
    getSyncRoomById,
    getSyncRoomByChallengeId,
    listSyncRoomMembers: selectSyncRoomMembers,
    listSyncRoomBindings: selectSyncRoomBindings,
    listLocalSyncOutboxBindings: (roomId: string, memberId: string) =>
      selectLocalSyncOutboxBindings({ roomId, memberId }),
    listSyncRoomLog: selectSyncRoomLog,
    listSyncBattleGrace: selectSyncBattleGrace,
    getPendingSyncJoin: (serverUrl: string, roomCode: string) =>
      selectPendingSyncJoin({ serverUrl, roomCode }),
    savePendingSyncJoin: (record: PendingSyncJoinRecord) => sql`
      INSERT INTO sync_pending_joins (serverUrl, roomCode, memberId, memberToken, createdAtMs)
      VALUES (${record.serverUrl}, ${record.roomCode}, ${record.memberId}, ${record.memberToken}, ${record.createdAtMs})
      ON CONFLICT(serverUrl, roomCode) DO UPDATE SET
        memberId = excluded.memberId,
        memberToken = excluded.memberToken,
        createdAtMs = excluded.createdAtMs
    `,
    deletePendingSyncJoin: (serverUrl: string, roomCode: string) => sql`
      DELETE FROM sync_pending_joins WHERE serverUrl = ${serverUrl} AND roomCode = ${roomCode}
    `,
    upsertSyncRoom,
    linkSyncRoomChallenge: (roomId: string, challengeId: string, updatedAtMs: number) =>
      sql`
        UPDATE sync_rooms SET challengeId = ${challengeId}, updatedAtMs = ${updatedAtMs}
        WHERE id = ${roomId}
      `.pipe(Effect.asVoid),
    applySyncedRoomSnapshotAndEntries,
    updateSyncBindingAck: (
      roomId: string,
      runNumber: number,
      memberId: string,
      attemptId: string,
      ackedClientSeq: number,
    ) =>
      sql`
        INSERT INTO sync_room_attempt_acks (roomId, runNumber, memberId, attemptId, ackedClientSeq, updatedAtMs)
        VALUES (${roomId}, ${runNumber}, ${memberId}, ${attemptId}, ${ackedClientSeq}, ${Date.now()})
        ON CONFLICT(roomId, runNumber, memberId, attemptId) DO UPDATE SET
          ackedClientSeq = MAX(sync_room_attempt_acks.ackedClientSeq, excluded.ackedClientSeq),
          updatedAtMs = excluded.updatedAtMs
      `.pipe(Effect.asVoid),
    recordSyncBattleGrace: (
      roomId: string,
      records: readonly SoulLinkBattleGraceRecord[],
      nowMs: number,
    ) =>
      records.length === 0
        ? Effect.void
        : sql.withTransaction(
            Effect.gen(function* () {
              for (const rec of records) {
                yield* sql`
                  INSERT OR IGNORE INTO sync_battle_grace (
                    roomId, deathEventId, memberId, pokemonId, battleId, createdAtMs
                  ) VALUES (
                    ${roomId}, ${rec.deathEventId}, ${rec.memberId}, ${rec.pokemonId}, ${rec.battleId}, ${nowMs}
                  )
                `;
              }
            }),
          ),
    deleteSyncRoom: (roomId: string) => sql`DELETE FROM sync_rooms WHERE id = ${roomId}`,
    hasStarterRareCandiesGranted: (attemptId: string) =>
      selectAttemptColumn<number | null>(attemptId, "starterRareCandiesAtMs").pipe(
        Effect.map((v) => v !== undefined && v !== null),
      ),
    markStarterRareCandiesGranted: (attemptId: string, atMs: number) =>
      sql`UPDATE attempts SET starterRareCandiesAtMs = ${atMs} WHERE id = ${attemptId}`.pipe(
        Effect.asVoid,
      ),
    hasBattleStyleSetApplied: (attemptId: string) =>
      selectAttemptColumn<number | null>(attemptId, "battleStyleSetAtMs").pipe(
        Effect.map((v) => v !== undefined && v !== null),
      ),
    markBattleStyleSetApplied: (attemptId: string, atMs: number) =>
      sql`UPDATE attempts SET battleStyleSetAtMs = ${atMs} WHERE id = ${attemptId}`.pipe(
        Effect.asVoid,
      ),
    getAttemptLevelCapOverride: (attemptId: string) =>
      selectAttemptColumn<string | null>(attemptId, "levelCapOverride").pipe(
        Effect.map((raw): LevelCapOverride | null =>
          raw !== undefined && raw !== null
            ? Option.getOrNull(decodeLevelCapOverrideJson(raw))
            : null,
        ),
      ),
    setAttemptLevelCapOverride: (attemptId: string, override: LevelCapOverride | null) =>
      sql`
        UPDATE attempts
        SET levelCapOverride = ${override ? encodeLevelCapOverrideJson(override) : null}
        WHERE id = ${attemptId}
      `.pipe(Effect.asVoid),
    getAttemptSteadyRepel: (attemptId: string) =>
      selectAttemptColumn<string>(attemptId, "steadyRepelMode").pipe(
        Effect.map((raw): SteadyRepelMode =>
          raw !== undefined ? Option.getOrElse(decodeSteadyRepelMode(raw), () => "off") : "off",
        ),
      ),
    setAttemptSteadyRepel: (attemptId: string, mode: SteadyRepelMode) =>
      sql`UPDATE attempts SET steadyRepelMode = ${mode} WHERE id = ${attemptId}`.pipe(
        Effect.asVoid,
      ),
    listAttemptDebugPokemon: selectAttemptDebugPokemon,
    upsertAttemptDebugPokemon: (attemptId: string, record: DebugPokemonRecord) =>
      sql`
        INSERT INTO attempt_debug_pokemon (
          attemptId, instanceKey, identityKey, speciesId, speciesName, displayName, createdAtMs
        ) VALUES (
          ${attemptId}, ${record.instanceKey}, ${record.identityKey},
          ${record.speciesId}, ${record.speciesName}, ${record.displayName}, ${record.createdAtMs}
        )
        ON CONFLICT(attemptId, instanceKey) DO UPDATE SET
          identityKey = excluded.identityKey,
          speciesId = excluded.speciesId,
          speciesName = excluded.speciesName,
          displayName = excluded.displayName,
          createdAtMs = excluded.createdAtMs
      `.pipe(Effect.asVoid),
    deleteAttemptDebugPokemon: (attemptId: string, instanceKey: string) =>
      sql`
        DELETE FROM attempt_debug_pokemon
        WHERE attemptId = ${attemptId} AND instanceKey = ${instanceKey}
      `.pipe(Effect.asVoid),
    listRomLibraryRecords: selectAllRomLibrary(undefined),
    upsertRomLibraryRecord: (row: StoredRomLibraryRow) =>
      sql`
        INSERT INTO rom_library (
          id, filePath, fileSize, mtimeMs, sha256, system, gameId, headerTitle,
          gameCode, makerCode, revision, language, createdAtMs, updatedAtMs
        ) VALUES (
          ${row.id}, ${row.filePath}, ${row.fileSize}, ${row.mtimeMs}, ${row.sha256},
          ${row.system}, ${row.gameId}, ${row.headerTitle}, ${row.gameCode}, ${row.makerCode},
          ${row.revision}, ${row.language}, ${row.createdAtMs}, ${row.updatedAtMs}
        )
        ON CONFLICT(filePath) DO UPDATE SET
          fileSize = excluded.fileSize,
          mtimeMs = excluded.mtimeMs,
          sha256 = excluded.sha256,
          system = excluded.system,
          gameId = excluded.gameId,
          headerTitle = excluded.headerTitle,
          gameCode = excluded.gameCode,
          makerCode = excluded.makerCode,
          revision = excluded.revision,
          language = excluded.language,
          updatedAtMs = excluded.updatedAtMs
      `.pipe(Effect.asVoid),
    updateRomLibraryRecordIfExists: (row: StoredRomLibraryRow) =>
      sql`
        UPDATE rom_library
        SET fileSize = ${row.fileSize},
            mtimeMs = ${row.mtimeMs},
            sha256 = ${row.sha256},
            system = ${row.system},
            gameId = ${row.gameId},
            headerTitle = ${row.headerTitle},
            gameCode = ${row.gameCode},
            makerCode = ${row.makerCode},
            revision = ${row.revision},
            language = ${row.language},
            updatedAtMs = ${row.updatedAtMs}
        WHERE id = ${row.id} AND filePath = ${row.filePath}
      `.pipe(Effect.asVoid),
    deleteRomLibraryRecord: (id: string) =>
      sql`DELETE FROM rom_library WHERE id = ${id}`.pipe(Effect.asVoid),
  } as const;
});

export type LockinDbService = Effect.Success<typeof makeLockinDb>;

export class LockinDb extends Context.Service<LockinDb, LockinDbService>()(
  "@lockin/desktop/LockinDb",
) {
  static readonly layer = Layer.effect(this, makeLockinDb);
}
