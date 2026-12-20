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
  type SpriteStyle,
  type TimelineRewindReason,
  type ToolSettings,
} from "@lockin/domain";
import { Context, Effect, Layer, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";
import { DEFAULT_AUTO_CHECKPOINT_POLICY } from "./checkpoints.ts";
import { EntityNotFoundError, InvalidOperationError } from "./errors.ts";

const DB_SCHEMA_VERSION = 2;

const SettingRowSchema = Schema.Struct({
  key: Schema.String,
  value: Schema.String,
});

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

const MaxAttemptRowSchema = Schema.Struct({
  maxNum: Schema.NullOr(Schema.Number),
});

const SaveCheckpointInputSchema = Schema.Struct({
  attemptId: Schema.String,
  checkpointPath: Schema.NullOr(Schema.String),
  atMs: Schema.NullOr(Schema.Number),
  eventSeq: Schema.Number,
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

const AttemptCheckpointByIdInputSchema = Schema.Struct({
  attemptId: Schema.String,
  checkpointId: Schema.String,
});

const InsertAttemptCheckpointInputSchema = Schema.Struct({
  id: Schema.String,
  attemptId: Schema.String,
  kind: CheckpointKindSchema,
  reason: CheckpointReasonSchema,
  label: Schema.NullOr(Schema.String),
  filePath: Schema.String,
  fileSizeBytes: Schema.Number,
  eventSeq: Schema.Number,
  createdAtMs: Schema.Number,
});

const UpdateAttemptStatusInputSchema = Schema.Struct({
  attemptId: Schema.String,
  status: AttemptStatusSchema,
  atMs: Schema.Number,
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

const InsertAttemptEventInputSchema = Schema.Struct({
  id: Schema.String,
  attemptId: Schema.String,
  seq: Schema.Number,
  source: AttemptEventSourceSchema,
  eventType: Schema.String,
  epoch: Schema.NullOr(Schema.Number),
  frame: Schema.NullOr(Schema.Number),
  observedServerSeq: Schema.Number,
  observedRoomKey: Schema.NullOr(Schema.String),
  payloadJson: Schema.String,
  createdAtMs: Schema.Number,
});

const MaxEventSeqRowSchema = Schema.Struct({
  maxSeq: Schema.NullOr(Schema.Number),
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

const decodeLevelCapOverrideJson = Schema.decodeUnknownOption(
  Schema.fromJsonString(LevelCapOverrideSchema),
);
const decodeSpriteStyle = Schema.decodeUnknownOption(SpriteStyleSchema);

function parseBoundedIntSetting(
  raw: string | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  if (raw === undefined) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isInteger(parsed)) return fallback;
  return Math.max(min, Math.min(max, parsed));
}

const makeLockinDb = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const selectToolSettings = SqlSchema.findAll({
    Request: Schema.Void,
    Result: SettingRowSchema,
    execute: () => sql`
      SELECT key, value FROM settings
      WHERE key IN (
        'bizhawkPath',
        'randomizerJarPath',
        'javaPath',
        'syncServerUrl',
        'hideUnseenTrainerPokemon',
        'showStatusEffects',
        'showAbilitiesAndItems',
        'spriteStyle',
        'autoCheckpointEnabled',
        'autoCheckpointIntervalMinutes',
        'autoCheckpointOnMilestones',
        'autoCheckpointMaxCount'
      )
    `,
  });

  const selectAllChallenges = SqlSchema.findAll({
    Request: Schema.Void,
    Result: ChallengeRowSchema,
    execute: () => sql`
      SELECT
        id,
        name,
        mode,
        game_id AS gameId,
        game_code AS gameCode,
        system,
        language,
        base_rom_path AS baseRomPath,
        base_rom_sha256 AS baseRomSha256,
        preset_path AS presetPath,
        tm_compat_by_move AS tmCompatByMove,
        rules_json AS rules,
        created_at_ms AS createdAtMs,
        updated_at_ms AS updatedAtMs
      FROM challenges
      ORDER BY updated_at_ms DESC
    `,
  });

  const selectChallengeById = SqlSchema.findOneOption({
    Request: Schema.String,
    Result: ChallengeRowSchema,
    execute: (id) => sql`
      SELECT
        id,
        name,
        mode,
        game_id AS gameId,
        game_code AS gameCode,
        system,
        language,
        base_rom_path AS baseRomPath,
        base_rom_sha256 AS baseRomSha256,
        preset_path AS presetPath,
        tm_compat_by_move AS tmCompatByMove,
        rules_json AS rules,
        created_at_ms AS createdAtMs,
        updated_at_ms AS updatedAtMs
      FROM challenges
      WHERE id = ${id}
    `,
  });

  const selectAllAttempts = SqlSchema.findAll({
    Request: Schema.Void,
    Result: AttemptRowSchema,
    execute: () => sql`
      SELECT
        id,
        challenge_id AS challengeId,
        attempt_number AS attemptNumber,
        status,
        attempt_dir AS attemptDir,
        rom_path AS romPath,
        rom_sha256 AS romSha256,
        randomized,
        randomizer_seed AS randomizerSeed,
        latest_checkpoint_path AS latestCheckpointPath,
        latest_checkpoint_at_ms AS latestCheckpointAtMs,
        latest_checkpoint_event_seq AS latestCheckpointEventSeq,
        initial_rules_json AS initialRules,
        created_at_ms AS createdAtMs,
        updated_at_ms AS updatedAtMs
      FROM attempts
      ORDER BY attempt_number DESC
    `,
  });

  const selectAttemptById = SqlSchema.findOneOption({
    Request: Schema.String,
    Result: AttemptRowSchema,
    execute: (id) => sql`
      SELECT
        id,
        challenge_id AS challengeId,
        attempt_number AS attemptNumber,
        status,
        attempt_dir AS attemptDir,
        rom_path AS romPath,
        rom_sha256 AS romSha256,
        randomized,
        randomizer_seed AS randomizerSeed,
        latest_checkpoint_path AS latestCheckpointPath,
        latest_checkpoint_at_ms AS latestCheckpointAtMs,
        latest_checkpoint_event_seq AS latestCheckpointEventSeq,
        initial_rules_json AS initialRules,
        created_at_ms AS createdAtMs,
        updated_at_ms AS updatedAtMs
      FROM attempts
      WHERE id = ${id}
    `,
  });

  const selectAttemptByChallengeAndNumber = SqlSchema.findOneOption({
    Request: Schema.Struct({
      challengeId: Schema.String,
      attemptNumber: Schema.Number,
    }),
    Result: AttemptRowSchema,
    execute: (req) => sql`
      SELECT
        id,
        challenge_id AS challengeId,
        attempt_number AS attemptNumber,
        status,
        attempt_dir AS attemptDir,
        rom_path AS romPath,
        rom_sha256 AS romSha256,
        randomized,
        randomizer_seed AS randomizerSeed,
        latest_checkpoint_path AS latestCheckpointPath,
        latest_checkpoint_at_ms AS latestCheckpointAtMs,
        latest_checkpoint_event_seq AS latestCheckpointEventSeq,
        initial_rules_json AS initialRules,
        created_at_ms AS createdAtMs,
        updated_at_ms AS updatedAtMs
      FROM attempts
      WHERE challenge_id = ${req.challengeId} AND attempt_number = ${req.attemptNumber}
    `,
  });

  const selectMaxAttemptNumber = SqlSchema.findOne({
    Request: Schema.String,
    Result: MaxAttemptRowSchema,
    execute: (challengeId) => sql`
      SELECT MAX(attempt_number) AS maxNum FROM attempts WHERE challenge_id = ${challengeId}
    `,
  });

  const insertChallengeQuery = SqlSchema.void({
    Request: ChallengeRowSchema,
    execute: (record) => sql`
      INSERT INTO challenges (
        id, name, mode, game_id, game_code, system, language,
        base_rom_path, base_rom_sha256, preset_path, tm_compat_by_move, rules_json, created_at_ms, updated_at_ms
      ) VALUES (
        ${record.id}, ${record.name}, ${record.mode}, ${record.gameId},
        ${record.gameCode}, ${record.system}, ${record.language},
        ${record.baseRomPath}, ${record.baseRomSha256}, ${record.presetPath}, ${record.tmCompatByMove},
        ${record.rules}, ${record.createdAtMs}, ${record.updatedAtMs}
      )
    `,
  });

  const insertAttemptRowQuery = SqlSchema.void({
    Request: AttemptRowSchema,
    execute: (record) => sql`
      INSERT INTO attempts (
        id, challenge_id, attempt_number, status, attempt_dir,
        rom_path, rom_sha256, randomized, randomizer_seed,
        latest_checkpoint_path, latest_checkpoint_at_ms, latest_checkpoint_event_seq, initial_rules_json, created_at_ms, updated_at_ms
      ) VALUES (
        ${record.id}, ${record.challengeId}, ${record.attemptNumber}, ${record.status},
        ${record.attemptDir}, ${record.romPath}, ${record.romSha256},
        ${record.randomized}, ${record.randomizerSeed},
        ${record.latestCheckpointPath}, ${record.latestCheckpointAtMs}, ${record.latestCheckpointEventSeq},
        ${record.initialRules}, ${record.createdAtMs}, ${record.updatedAtMs}
      )
    `,
  });

  const selectAllRulePresets = SqlSchema.findAll({
    Request: Schema.Void,
    Result: RulePresetRowSchema,
    execute: () => sql`
      SELECT
        id,
        name,
        rules_json AS rules,
        created_at_ms AS createdAtMs,
        updated_at_ms AS updatedAtMs
      FROM rule_presets
      ORDER BY updated_at_ms DESC, name ASC
    `,
  });

  const selectAllRandomizerPresets = SqlSchema.findAll({
    Request: Schema.Void,
    Result: RandomizerPresetRowSchema,
    execute: () => sql`
      SELECT
        id,
        name,
        settings_json AS settings,
        created_at_ms AS createdAtMs,
        updated_at_ms AS updatedAtMs
      FROM randomizer_presets
      ORDER BY updated_at_ms DESC, name ASC
    `,
  });

  const updateCheckpointQuery = SqlSchema.void({
    Request: SaveCheckpointInputSchema,
    execute: (input) => sql`
      UPDATE attempts
      SET latest_checkpoint_path = ${input.checkpointPath},
          latest_checkpoint_at_ms = ${input.atMs},
          latest_checkpoint_event_seq = ${input.eventSeq},
          updated_at_ms = ${input.updatedAtMs}
      WHERE id = ${input.attemptId}
    `,
  });

  const insertAttemptCheckpointQuery = SqlSchema.void({
    Request: InsertAttemptCheckpointInputSchema,
    execute: (input) => sql`
      INSERT INTO attempt_checkpoints (
        id, attempt_id, kind, reason, label, file_path, file_size_bytes, event_seq, created_at_ms
      )
      VALUES (
        ${input.id},
        ${input.attemptId},
        ${input.kind},
        ${input.reason},
        ${input.label},
        ${input.filePath},
        ${input.fileSizeBytes},
        ${input.eventSeq},
        ${input.createdAtMs}
      )
    `,
  });

  const selectAttemptCheckpoints = SqlSchema.findAll({
    Request: Schema.String,
    Result: AttemptCheckpointRowSchema,
    execute: (attemptId) => sql`
      SELECT
        ac.id,
        ac.attempt_id AS attemptId,
        ac.kind,
        ac.reason,
        ac.label,
        ac.file_path AS filePath,
        ac.file_size_bytes AS fileSizeBytes,
        ac.event_seq AS eventSeq,
        ac.created_at_ms AS createdAtMs,
        CASE WHEN a.latest_checkpoint_path = ac.file_path THEN 1 ELSE 0 END AS isLatest
      FROM attempt_checkpoints ac
      INNER JOIN attempts a ON a.id = ac.attempt_id
      WHERE ac.attempt_id = ${attemptId}
      ORDER BY ac.created_at_ms DESC, ac.id DESC
    `,
  });

  const selectAttemptCheckpointById = SqlSchema.findOneOption({
    Request: AttemptCheckpointByIdInputSchema,
    Result: AttemptCheckpointRowSchema,
    execute: (input) => sql`
      SELECT
        ac.id,
        ac.attempt_id AS attemptId,
        ac.kind,
        ac.reason,
        ac.label,
        ac.file_path AS filePath,
        ac.file_size_bytes AS fileSizeBytes,
        ac.event_seq AS eventSeq,
        ac.created_at_ms AS createdAtMs,
        CASE WHEN a.latest_checkpoint_path = ac.file_path THEN 1 ELSE 0 END AS isLatest
      FROM attempt_checkpoints ac
      INNER JOIN attempts a ON a.id = ac.attempt_id
      WHERE ac.attempt_id = ${input.attemptId} AND ac.id = ${input.checkpointId}
    `,
  });

  const updateStatusQuery = SqlSchema.void({
    Request: UpdateAttemptStatusInputSchema,
    execute: (input) => sql`
      UPDATE attempts
      SET status = ${input.status}, updated_at_ms = ${input.atMs}
      WHERE id = ${input.attemptId}
    `,
  });

  const selectAttemptEvents = SqlSchema.findAll({
    Request: Schema.String,
    Result: AttemptEventRowSchema,
    execute: (attemptId) => sql`
      SELECT
        id,
        attempt_id AS attemptId,
        seq,
        source,
        epoch,
        frame,
        observed_server_seq AS observedServerSeq,
        observed_room_key AS observedRoomKey,
        payload_json AS payload,
        created_at_ms AS createdAtMs
      FROM attempt_events
      WHERE attempt_id = ${attemptId}
      ORDER BY seq ASC
    `,
  });

  const selectAllAttemptEvents = SqlSchema.findAll({
    Request: Schema.Void,
    Result: AttemptEventRowSchema,
    execute: () => sql`
      SELECT
        id,
        attempt_id AS attemptId,
        seq,
        source,
        epoch,
        frame,
        observed_server_seq AS observedServerSeq,
        observed_room_key AS observedRoomKey,
        payload_json AS payload,
        created_at_ms AS createdAtMs
      FROM attempt_events
      ORDER BY attempt_id ASC, seq ASC
    `,
  });

  const selectAttemptsByChallengeId = SqlSchema.findAll({
    Request: Schema.String,
    Result: AttemptRowSchema,
    execute: (challengeId) => sql`
      SELECT
        id,
        challenge_id AS challengeId,
        attempt_number AS attemptNumber,
        status,
        attempt_dir AS attemptDir,
        rom_path AS romPath,
        rom_sha256 AS romSha256,
        randomized,
        randomizer_seed AS randomizerSeed,
        latest_checkpoint_path AS latestCheckpointPath,
        latest_checkpoint_at_ms AS latestCheckpointAtMs,
        latest_checkpoint_event_seq AS latestCheckpointEventSeq,
        initial_rules_json AS initialRules,
        created_at_ms AS createdAtMs,
        updated_at_ms AS updatedAtMs
      FROM attempts
      WHERE challenge_id = ${challengeId}
      ORDER BY attempt_number DESC
    `,
  });

  const selectAttemptEventsAfterSeq = SqlSchema.findAll({
    Request: Schema.Struct({
      attemptId: Schema.String,
      afterSeq: Schema.Number,
      limit: Schema.Number,
    }),
    Result: AttemptEventRowSchema,
    execute: (req) => sql`
      SELECT
        id,
        attempt_id AS attemptId,
        seq,
        source,
        epoch,
        frame,
        observed_server_seq AS observedServerSeq,
        observed_room_key AS observedRoomKey,
        payload_json AS payload,
        created_at_ms AS createdAtMs
      FROM attempt_events
      WHERE attempt_id = ${req.attemptId} AND seq > ${req.afterSeq}
      ORDER BY seq ASC
      LIMIT ${req.limit}
    `,
  });

  const selectMaxEventSeq = SqlSchema.findOne({
    Request: Schema.String,
    Result: MaxEventSeqRowSchema,
    execute: (attemptId) => sql`
      SELECT MAX(seq) AS maxSeq FROM attempt_events WHERE attempt_id = ${attemptId}
    `,
  });

  const insertAttemptEventQuery = SqlSchema.void({
    Request: InsertAttemptEventInputSchema,
    execute: (row) => sql`
      INSERT INTO attempt_events (
        id, attempt_id, seq, source, event_type, epoch, frame, observed_server_seq, observed_room_key, payload_json, created_at_ms
      ) VALUES (
        ${row.id}, ${row.attemptId}, ${row.seq}, ${row.source}, ${row.eventType},
        ${row.epoch}, ${row.frame}, ${row.observedServerSeq}, ${row.observedRoomKey}, ${row.payloadJson}, ${row.createdAtMs}
      )
    `,
  });

  const selectAllSyncRooms = SqlSchema.findAll({
    Request: Schema.Void,
    Result: SyncRoomRowSchema,
    execute: () => sql`
      SELECT
        id,
        challenge_id AS challengeId,
        server_url AS serverUrl,
        room_code AS roomCode,
        room_name AS roomName,
        host_member_id AS hostMemberId,
        phase,
        setup_json AS setup,
        rules_json AS rules,
        active_run_number AS activeRunNumber,
        next_run_votes_json AS nextRunVotes,
        local_member_id AS localMemberId,
        local_member_token AS localMemberToken,
        local_display_name AS localDisplayName,
        applied_server_seq AS appliedServerSeq,
        created_at_ms AS createdAtMs,
        updated_at_ms AS updatedAtMs
      FROM sync_rooms
      ORDER BY updated_at_ms DESC
    `,
  });

  const selectSyncRoomById = SqlSchema.findOneOption({
    Request: Schema.String,
    Result: SyncRoomRowSchema,
    execute: (id) => sql`
      SELECT
        id,
        challenge_id AS challengeId,
        server_url AS serverUrl,
        room_code AS roomCode,
        room_name AS roomName,
        host_member_id AS hostMemberId,
        phase,
        setup_json AS setup,
        rules_json AS rules,
        active_run_number AS activeRunNumber,
        next_run_votes_json AS nextRunVotes,
        local_member_id AS localMemberId,
        local_member_token AS localMemberToken,
        local_display_name AS localDisplayName,
        applied_server_seq AS appliedServerSeq,
        created_at_ms AS createdAtMs,
        updated_at_ms AS updatedAtMs
      FROM sync_rooms
      WHERE id = ${id}
    `,
  });

  const selectSyncRoomByChallengeId = SqlSchema.findOneOption({
    Request: Schema.String,
    Result: SyncRoomRowSchema,
    execute: (challengeId) => sql`
      SELECT
        id,
        challenge_id AS challengeId,
        server_url AS serverUrl,
        room_code AS roomCode,
        room_name AS roomName,
        host_member_id AS hostMemberId,
        phase,
        setup_json AS setup,
        rules_json AS rules,
        active_run_number AS activeRunNumber,
        next_run_votes_json AS nextRunVotes,
        local_member_id AS localMemberId,
        local_member_token AS localMemberToken,
        local_display_name AS localDisplayName,
        applied_server_seq AS appliedServerSeq,
        created_at_ms AS createdAtMs,
        updated_at_ms AS updatedAtMs
      FROM sync_rooms
      WHERE challenge_id = ${challengeId}
    `,
  });

  const selectSyncRoomMembers = SqlSchema.findAll({
    Request: Schema.String,
    Result: SyncMemberRowSchema,
    execute: (roomId) => sql`
      SELECT
        member_id AS memberId,
        display_name AS displayName,
        joined_at_ms AS joinedAtMs,
        left_at_ms AS leftAtMs
      FROM sync_room_members
      WHERE room_id = ${roomId}
      ORDER BY joined_at_ms ASC
    `,
  });

  const selectSyncRoomBindings = SqlSchema.findAll({
    Request: Schema.String,
    Result: SyncBindingRowSchema,
    execute: (roomId) => sql`
      SELECT
        run_number AS runNumber,
        member_id AS memberId,
        attempt_id AS attemptId,
        updated_at_ms AS updatedAtMs
      FROM sync_room_bindings
      WHERE room_id = ${roomId}
      ORDER BY run_number ASC, updated_at_ms ASC
    `,
  });

  const SyncOutboxBindingRowSchema = Schema.Struct({
    runNumber: Schema.Number,
    attemptId: Schema.String,
    ackedClientSeq: Schema.Number,
  });

  const selectLocalSyncOutboxBindings = SqlSchema.findAll({
    Request: Schema.Struct({ roomId: Schema.String, memberId: Schema.String }),
    Result: SyncOutboxBindingRowSchema,
    execute: (req) => sql`
      SELECT
        run_number AS runNumber,
        attempt_id AS attemptId,
        acked_client_seq AS ackedClientSeq
      FROM sync_room_attempt_acks
      WHERE room_id = ${req.roomId} AND member_id = ${req.memberId}
      ORDER BY run_number ASC, updated_at_ms ASC
    `,
  });

  const UserVersionRowSchema = Schema.Struct({
    user_version: Schema.Number,
  });

  const TableCountRowSchema = Schema.Struct({
    count: Schema.Number,
  });

  const selectUserVersion = SqlSchema.findAll({
    Request: Schema.Void,
    Result: UserVersionRowSchema,
    execute: () => sql`PRAGMA user_version`,
  });

  const selectUserTableCount = SqlSchema.findAll({
    Request: Schema.Void,
    Result: TableCountRowSchema,
    execute: () => sql`
      SELECT COUNT(*) AS count
      FROM sqlite_master
      WHERE type = 'table' AND name NOT LIKE 'sqlite_%'
    `,
  });

  const selectSyncRoomLog = SqlSchema.findAll({
    Request: Schema.String,
    Result: SyncLogRowSchema,
    execute: (roomId) => sql`
      SELECT
        server_seq AS serverSeq,
        entry_id AS entryId,
        payload_json AS payload,
        received_at_ms AS receivedAtMs
      FROM sync_room_log
      WHERE room_id = ${roomId}
      ORDER BY server_seq ASC
    `,
  });

  const selectSyncRoomLogAfterSeq = SqlSchema.findAll({
    Request: Schema.Struct({ roomId: Schema.String, afterSeq: Schema.Number }),
    Result: SyncLogRowSchema,
    execute: (req) => sql`
      SELECT
        server_seq AS serverSeq,
        entry_id AS entryId,
        payload_json AS payload,
        received_at_ms AS receivedAtMs
      FROM sync_room_log
      WHERE room_id = ${req.roomId} AND server_seq > ${req.afterSeq}
      ORDER BY server_seq ASC
    `,
  });

  const selectSyncBattleGrace = SqlSchema.findAll({
    Request: Schema.String,
    Result: SyncBattleGraceRowSchema,
    execute: (roomId) => sql`
      SELECT
        death_event_id AS deathEventId,
        member_id AS memberId,
        pokemon_id AS pokemonId,
        battle_id AS battleId
      FROM sync_battle_grace
      WHERE room_id = ${roomId}
    `,
  });

  const selectPendingSyncJoin = SqlSchema.findOneOption({
    Request: Schema.Struct({
      serverUrl: Schema.String,
      roomCode: Schema.String,
    }),
    Result: PendingSyncJoinRowSchema,
    execute: (req) => sql`
      SELECT
        server_url AS serverUrl,
        room_code AS roomCode,
        member_id AS memberId,
        member_token AS memberToken,
        created_at_ms AS createdAtMs
      FROM sync_pending_joins
      WHERE server_url = ${req.serverUrl}
        AND room_code = ${req.roomCode}
    `,
  });

  const selectAttemptDebugPokemon = SqlSchema.findAll({
    Request: Schema.String,
    Result: DebugPokemonRowSchema,
    execute: (attemptId) => sql`
      SELECT
        instance_key AS instanceKey,
        identity_key AS identityKey,
        species_id AS speciesId,
        species_name AS speciesName,
        display_name AS displayName,
        created_at_ms AS createdAtMs
      FROM attempt_debug_pokemon
      WHERE attempt_id = ${attemptId}
      ORDER BY created_at_ms DESC
    `,
  });

  const selectAllRomLibrary = SqlSchema.findAll({
    Request: Schema.Void,
    Result: RomLibraryRowSchema,
    execute: () => sql`
      SELECT
        id,
        file_path AS filePath,
        file_size AS fileSize,
        mtime_ms AS mtimeMs,
        sha256,
        system,
        game_id AS gameId,
        header_title AS headerTitle,
        game_code AS gameCode,
        maker_code AS makerCode,
        revision,
        language,
        created_at_ms AS createdAtMs,
        updated_at_ms AS updatedAtMs
      FROM rom_library
      ORDER BY updated_at_ms DESC, id ASC
    `,
  });

  type PresetTable = "rule_presets" | "randomizer_presets";
  const presetNames = (table: PresetTable) =>
    sql<{
      id: string;
      name: string;
    }>`SELECT id, name FROM ${sql(table)} ORDER BY updated_at_ms DESC, id ASC`;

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

    const versionRows = yield* selectUserVersion(undefined);
    const currentVersion = versionRows[0]?.user_version ?? 0;
    const tableCountRows = yield* selectUserTableCount(undefined);
    const existingTables = tableCountRows[0]?.count ?? 0;
    if (existingTables > 0 && currentVersion === 1) {
      yield* sql.withTransaction(
        Effect.gen(function* () {
          yield* sql`ALTER TABLE challenges ADD COLUMN tm_compat_by_move INTEGER NOT NULL DEFAULT 0`;
          yield* sql`PRAGMA user_version = 2`;
        }),
      );
    } else if (existingTables > 0 && currentVersion !== DB_SCHEMA_VERSION) {
      return yield* new InvalidOperationError({
        message: `Unsupported local database schema version (${currentVersion}; expected v${DB_SCHEMA_VERSION}).`,
      });
    }

    yield* sql`
      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      )
    `;
    yield* sql`
      CREATE TABLE IF NOT EXISTS challenges (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        mode TEXT NOT NULL,
        game_id TEXT NOT NULL,
        game_code TEXT NOT NULL,
        system TEXT NOT NULL,
        language TEXT NOT NULL,
        base_rom_path TEXT NOT NULL,
        base_rom_sha256 TEXT NOT NULL,
        preset_path TEXT,
        tm_compat_by_move INTEGER NOT NULL DEFAULT 0,
        rules_json TEXT NOT NULL,
        created_at_ms INTEGER NOT NULL,
        updated_at_ms INTEGER NOT NULL
      )
    `;
    yield* sql`
      CREATE TABLE IF NOT EXISTS attempts (
        id TEXT PRIMARY KEY,
        challenge_id TEXT NOT NULL REFERENCES challenges(id) ON DELETE CASCADE,
        attempt_number INTEGER NOT NULL,
        status TEXT NOT NULL,
        attempt_dir TEXT NOT NULL,
        rom_path TEXT NOT NULL,
        rom_sha256 TEXT NOT NULL,
        randomized INTEGER NOT NULL,
        randomizer_seed TEXT,
        latest_checkpoint_path TEXT,
        latest_checkpoint_at_ms INTEGER,
        latest_checkpoint_event_seq INTEGER NOT NULL DEFAULT 0,
        initial_rules_json TEXT NOT NULL,
        created_at_ms INTEGER NOT NULL,
        updated_at_ms INTEGER NOT NULL,
        UNIQUE(challenge_id, attempt_number)
      )
    `;
    yield* sql`
      CREATE TABLE IF NOT EXISTS rule_presets (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        rules_json TEXT NOT NULL,
        created_at_ms INTEGER NOT NULL,
        updated_at_ms INTEGER NOT NULL
      )
    `;
    yield* sql`
      CREATE TABLE IF NOT EXISTS randomizer_presets (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        settings_json TEXT NOT NULL,
        created_at_ms INTEGER NOT NULL,
        updated_at_ms INTEGER NOT NULL
      )
    `;
    yield* repairPresetNames("rule_presets");
    yield* repairPresetNames("randomizer_presets");
    yield* sql`
      CREATE TABLE IF NOT EXISTS rom_library (
        id TEXT PRIMARY KEY,
        file_path TEXT NOT NULL UNIQUE,
        file_size INTEGER NOT NULL,
        mtime_ms INTEGER NOT NULL,
        sha256 TEXT NOT NULL,
        system TEXT NOT NULL,
        game_id TEXT NOT NULL,
        header_title TEXT NOT NULL,
        game_code TEXT NOT NULL,
        maker_code TEXT NOT NULL,
        revision INTEGER NOT NULL,
        language TEXT NOT NULL,
        created_at_ms INTEGER NOT NULL,
        updated_at_ms INTEGER NOT NULL
      )
    `;
    yield* sql`
      CREATE TABLE IF NOT EXISTS attempt_events (
        id TEXT PRIMARY KEY,
        attempt_id TEXT NOT NULL REFERENCES attempts(id) ON DELETE CASCADE,
        seq INTEGER NOT NULL,
        source TEXT NOT NULL,
        event_type TEXT NOT NULL,
        epoch INTEGER,
        frame INTEGER,
        observed_server_seq INTEGER NOT NULL DEFAULT 0,
        observed_room_key TEXT,
        payload_json TEXT NOT NULL,
        created_at_ms INTEGER NOT NULL,
        UNIQUE(attempt_id, seq)
      )
    `;
    yield* sql`
      CREATE INDEX IF NOT EXISTS idx_attempt_events_attempt_seq
      ON attempt_events(attempt_id, seq)
    `;
    yield* sql`
      CREATE TABLE IF NOT EXISTS sync_rooms (
        id TEXT PRIMARY KEY,
        challenge_id TEXT UNIQUE REFERENCES challenges(id) ON DELETE SET NULL,
        server_url TEXT NOT NULL,
        room_code TEXT NOT NULL,
        room_name TEXT NOT NULL,
        host_member_id TEXT NOT NULL,
        phase TEXT NOT NULL,
        setup_json TEXT NOT NULL,
        rules_json TEXT NOT NULL,
        active_run_number INTEGER NOT NULL,
        next_run_votes_json TEXT NOT NULL,
        local_member_id TEXT NOT NULL,
        local_member_token TEXT NOT NULL,
        local_display_name TEXT NOT NULL,
        applied_server_seq INTEGER NOT NULL DEFAULT 0,
        created_at_ms INTEGER NOT NULL,
        updated_at_ms INTEGER NOT NULL
      )
    `;
    yield* sql`
      CREATE TABLE IF NOT EXISTS sync_room_members (
        room_id TEXT NOT NULL REFERENCES sync_rooms(id) ON DELETE CASCADE,
        member_id TEXT NOT NULL,
        display_name TEXT NOT NULL,
        joined_at_ms INTEGER NOT NULL,
        left_at_ms INTEGER,
        PRIMARY KEY (room_id, member_id)
      )
    `;
    yield* sql`
      CREATE TABLE IF NOT EXISTS sync_room_bindings (
        room_id TEXT NOT NULL REFERENCES sync_rooms(id) ON DELETE CASCADE,
        run_number INTEGER NOT NULL,
        member_id TEXT NOT NULL,
        attempt_id TEXT NOT NULL,
        updated_at_ms INTEGER NOT NULL,
        PRIMARY KEY (room_id, run_number, member_id)
      )
    `;
    yield* sql`
      CREATE TABLE IF NOT EXISTS sync_room_attempt_acks (
        room_id TEXT NOT NULL REFERENCES sync_rooms(id) ON DELETE CASCADE,
        run_number INTEGER NOT NULL,
        member_id TEXT NOT NULL,
        attempt_id TEXT NOT NULL,
        acked_client_seq INTEGER NOT NULL DEFAULT 0,
        updated_at_ms INTEGER NOT NULL,
        PRIMARY KEY (room_id, run_number, member_id, attempt_id)
      )
    `;
    yield* sql`
      CREATE TABLE IF NOT EXISTS sync_room_log (
        room_id TEXT NOT NULL REFERENCES sync_rooms(id) ON DELETE CASCADE,
        server_seq INTEGER NOT NULL,
        entry_id TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        received_at_ms INTEGER NOT NULL,
        PRIMARY KEY (room_id, server_seq),
        UNIQUE (room_id, entry_id)
      )
    `;
    yield* sql`
      CREATE TABLE IF NOT EXISTS sync_battle_grace (
        room_id TEXT NOT NULL REFERENCES sync_rooms(id) ON DELETE CASCADE,
        death_event_id TEXT NOT NULL,
        member_id TEXT NOT NULL,
        pokemon_id TEXT NOT NULL,
        battle_id TEXT NOT NULL,
        created_at_ms INTEGER NOT NULL,
        PRIMARY KEY (room_id, death_event_id, member_id, pokemon_id)
      )
    `;
    yield* sql`
      CREATE TABLE IF NOT EXISTS sync_pending_joins (
        server_url TEXT NOT NULL,
        room_code TEXT NOT NULL,
        member_id TEXT NOT NULL,
        member_token TEXT NOT NULL,
        created_at_ms INTEGER NOT NULL,
        PRIMARY KEY (server_url, room_code)
      )
    `;
    yield* sql`
      CREATE TABLE IF NOT EXISTS attempt_debug_pokemon (
        attempt_id TEXT NOT NULL REFERENCES attempts(id) ON DELETE CASCADE,
        instance_key TEXT NOT NULL,
        identity_key TEXT NOT NULL,
        species_id INTEGER NOT NULL,
        species_name TEXT NOT NULL,
        display_name TEXT NOT NULL,
        created_at_ms INTEGER NOT NULL,
        PRIMARY KEY (attempt_id, instance_key)
      )
    `;
    yield* sql`
      CREATE TABLE IF NOT EXISTS attempt_checkpoints (
        id TEXT PRIMARY KEY,
        attempt_id TEXT NOT NULL REFERENCES attempts(id) ON DELETE CASCADE,
        kind TEXT NOT NULL,
        reason TEXT NOT NULL,
        label TEXT,
        file_path TEXT NOT NULL,
        file_size_bytes INTEGER NOT NULL,
        event_seq INTEGER NOT NULL DEFAULT 0,
        created_at_ms INTEGER NOT NULL
      )
    `;
    yield* sql`
      CREATE INDEX IF NOT EXISTS idx_attempt_checkpoints_attempt_time
      ON attempt_checkpoints(attempt_id, created_at_ms DESC)
    `;

    yield* sql`PRAGMA user_version = 2`;
    return undefined;
  });

  const getToolSettings = selectToolSettings(undefined).pipe(
    Effect.map((rows): ToolSettings => {
      const map = new Map(rows.map((r) => [r.key, r.value]));
      const rawSpriteStyle = map.get("spriteStyle");
      const spriteStyle: SpriteStyle = rawSpriteStyle
        ? Option.getOrElse(decodeSpriteStyle(rawSpriteStyle), () => "gen5-animated" as const)
        : "gen5-animated";
      return {
        bizhawkPath: map.get("bizhawkPath") ?? null,
        randomizerJarPath: map.get("randomizerJarPath") ?? null,
        javaPath: map.get("javaPath") ?? "java",
        syncServerUrl: map.get("syncServerUrl") ?? DEFAULT_SYNC_SERVER_URL,
        hideUnseenTrainerPokemon: map.get("hideUnseenTrainerPokemon") !== "false",
        showStatusEffects: map.get("showStatusEffects") === "true",
        showAbilitiesAndItems: map.get("showAbilitiesAndItems") === "true",
        spriteStyle,
        autoCheckpointEnabled:
          map.get("autoCheckpointEnabled") !== undefined
            ? map.get("autoCheckpointEnabled") !== "false"
            : DEFAULT_AUTO_CHECKPOINT_POLICY.enabled,
        autoCheckpointIntervalMinutes: parseBoundedIntSetting(
          map.get("autoCheckpointIntervalMinutes"),
          DEFAULT_AUTO_CHECKPOINT_POLICY.intervalMinutes,
          0,
          60,
        ),
        autoCheckpointOnMilestones:
          map.get("autoCheckpointOnMilestones") !== undefined
            ? map.get("autoCheckpointOnMilestones") !== "false"
            : DEFAULT_AUTO_CHECKPOINT_POLICY.onMilestones,
        autoCheckpointMaxCount: parseBoundedIntSetting(
          map.get("autoCheckpointMaxCount"),
          DEFAULT_AUTO_CHECKPOINT_POLICY.maxCount,
          1,
          20,
        ),
      };
    }),
  );

  const saveToolSettings = (settings: ToolSettings) =>
    sql.withTransaction(
      Effect.gen(function* () {
        const autoInterval = Math.max(
          0,
          Math.min(60, Math.floor(settings.autoCheckpointIntervalMinutes)),
        );
        const autoMaxCount = Math.max(1, Math.min(20, Math.floor(settings.autoCheckpointMaxCount)));
        const entries: readonly (readonly [string, string | null])[] = [
          ["bizhawkPath", settings.bizhawkPath],
          ["randomizerJarPath", settings.randomizerJarPath],
          ["javaPath", settings.javaPath.trim() || "java"],
          ["syncServerUrl", settings.syncServerUrl.trim() || DEFAULT_SYNC_SERVER_URL],
          ["hideUnseenTrainerPokemon", String(settings.hideUnseenTrainerPokemon)],
          ["showStatusEffects", String(settings.showStatusEffects)],
          ["showAbilitiesAndItems", String(settings.showAbilitiesAndItems)],
          ["spriteStyle", settings.spriteStyle],
          ["autoCheckpointEnabled", String(settings.autoCheckpointEnabled)],
          ["autoCheckpointIntervalMinutes", String(autoInterval)],
          ["autoCheckpointOnMilestones", String(settings.autoCheckpointOnMilestones)],
          ["autoCheckpointMaxCount", String(autoMaxCount)],
        ];
        for (const [key, value] of entries) {
          if (value === null || value.trim().length === 0) {
            yield* sql`DELETE FROM settings WHERE key = ${key}`;
          } else {
            yield* sql`
              INSERT INTO settings (key, value) VALUES (${key}, ${value})
              ON CONFLICT(key) DO UPDATE SET value = excluded.value
            `;
          }
        }
        return yield* getToolSettings;
      }),
    );

  const listChallengesWithAttempts = Effect.gen(function* () {
    const [challenges, attempts] = yield* Effect.all([
      selectAllChallenges(undefined),
      selectAllAttempts(undefined),
    ]);
    const byChallenge = new Map<string, AttemptRecord[]>();
    for (const attempt of attempts) {
      const list = byChallenge.get(attempt.challengeId) ?? [];
      list.push(attempt);
      byChallenge.set(attempt.challengeId, list);
    }
    const result: ChallengeWithAttempts[] = [];
    for (const ch of challenges) {
      result.push({
        ...ch,
        attempts: byChallenge.get(ch.id) ?? [],
      });
    }
    return result;
  });

  const allocateAndInsertAttempt = (payload: NewAttemptPayload) =>
    sql.withTransaction(
      Effect.gen(function* () {
        const attemptNumber =
          payload.attemptNumber !== undefined
            ? payload.attemptNumber
            : ((yield* selectMaxAttemptNumber(payload.challengeId)).maxNum ?? 0) + 1;
        const parentRowOpt = yield* selectChallengeById(payload.challengeId);
        const parent = Option.getOrNull(parentRowOpt);
        if (!parent) {
          return yield* new EntityNotFoundError({
            entity: "challenge",
            id: payload.challengeId,
            message: `Challenge ${payload.challengeId} does not exist.`,
          });
        }
        const initialRules = payload.initialRules ?? parent.rules;
        const record: AttemptRecord = {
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
        yield* insertAttemptRowQuery(record);
        yield* sql`
          UPDATE challenges SET updated_at_ms = ${record.updatedAtMs}
          WHERE id = ${record.challengeId}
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
          const roomOpt = yield* selectSyncRoomById(options.linkSyncRoomId);
          const room = Option.getOrNull(roomOpt);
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
        yield* insertChallengeQuery(challenge);
        const initialRules = firstAttempt.initialRules ?? challenge.rules;
        const attemptRecord: AttemptRecord = {
          id: firstAttempt.id,
          challengeId: challenge.id,
          attemptNumber: firstAttempt.attemptNumber ?? 1,
          status: firstAttempt.status,
          attemptDir: firstAttempt.attemptDir,
          romPath: firstAttempt.romPath,
          romSha256: firstAttempt.romSha256,
          randomized: firstAttempt.randomized,
          randomizerSeed: firstAttempt.randomizerSeed,
          latestCheckpointPath: null,
          latestCheckpointAtMs: null,
          latestCheckpointEventSeq: 0,
          initialRules,
          createdAtMs: firstAttempt.createdAtMs,
          updatedAtMs: firstAttempt.updatedAtMs,
        };
        yield* insertAttemptRowQuery(attemptRecord);
        if (options?.linkSyncRoomId) {
          yield* sql`
            UPDATE sync_rooms
            SET challenge_id = ${challenge.id}, updated_at_ms = ${challenge.updatedAtMs}
            WHERE id = ${options.linkSyncRoomId} AND challenge_id IS NULL
          `;
        }
        return {
          challenge: {
            ...challenge,
            attempts: [attemptRecord],
          } satisfies ChallengeWithAttempts,
          attempt: attemptRecord,
        };
      }),
    );

  const deleteChallenge = (challengeId: string) =>
    sql.withTransaction(
      Effect.gen(function* () {
        const attempts = yield* selectAllAttempts(undefined);
        for (const att of attempts) {
          if (att.challengeId !== challengeId) continue;
          yield* sql`
            DELETE FROM settings
            WHERE key IN (
              ${`starterRareCandies:${att.id}`},
              ${`battleStyleSet:${att.id}`},
              ${`levelCapOverride:${att.id}`},
              ${`steadyRepel:${att.id}`}
            )
          `;
        }
        yield* sql`DELETE FROM challenges WHERE id = ${challengeId}`;
      }),
    );

  const updateChallengeBaseRom = (
    challengeId: string,
    baseRomPath: string,
    baseRomSha256: string,
    updatedAtMs: number,
  ) =>
    sql`
      UPDATE challenges
      SET base_rom_path = ${baseRomPath},
          base_rom_sha256 = ${baseRomSha256},
          updated_at_ms = ${updatedAtMs}
      WHERE id = ${challengeId}
    `.pipe(Effect.asVoid);

  const updateChallengeRules = (challengeId: string, rules: RunRules, updatedAtMs: number) =>
    sql`
      UPDATE challenges
      SET rules_json = ${encodeRunRulesJson(rules)},
          updated_at_ms = ${updatedAtMs}
      WHERE id = ${challengeId}
    `.pipe(Effect.asVoid);

  const checkPresetName = (table: PresetTable, preset: RulePresetRecord | RandomizerPresetRecord) =>
    Effect.gen(function* () {
      const rows = yield* presetNames(table);
      const key = presetNameKey(preset.name);
      if (rows.some((row) => row.id !== preset.id && presetNameKey(row.name) === key)) {
        return yield* new InvalidOperationError({
          message: "A preset with this name already exists.",
        });
      }
      return undefined;
    });

  const listRulePresets = selectAllRulePresets(undefined);

  const saveRulePreset = (preset: RulePresetRecord) =>
    sql.withTransaction(
      checkPresetName("rule_presets", preset).pipe(
        Effect.andThen(sql`
            INSERT INTO rule_presets (id, name, rules_json, created_at_ms, updated_at_ms)
            VALUES (
              ${preset.id},
              ${preset.name},
              ${encodeRunRulesJson(preset.rules)},
              ${preset.createdAtMs},
              ${preset.updatedAtMs}
            )
            ON CONFLICT(id) DO UPDATE SET
              name = excluded.name,
              rules_json = excluded.rules_json,
              updated_at_ms = excluded.updated_at_ms
          `),
        Effect.asVoid,
      ),
    );

  const deleteRulePreset = (id: string) =>
    sql`DELETE FROM rule_presets WHERE id = ${id}`.pipe(Effect.asVoid);

  const listRandomizerPresets = selectAllRandomizerPresets(undefined);

  const saveRandomizerPreset = (preset: RandomizerPresetRecord) =>
    sql.withTransaction(
      checkPresetName("randomizer_presets", preset).pipe(
        Effect.andThen(sql`
            INSERT INTO randomizer_presets (id, name, settings_json, created_at_ms, updated_at_ms)
            VALUES (
              ${preset.id},
              ${preset.name},
              ${encodeRandomizerSettingsJson(preset.settings)},
              ${preset.createdAtMs},
              ${preset.updatedAtMs}
            )
            ON CONFLICT(id) DO UPDATE SET
              name = excluded.name,
              settings_json = excluded.settings_json,
              updated_at_ms = excluded.updated_at_ms
          `),
        Effect.asVoid,
      ),
    );

  const deleteRandomizerPreset = (id: string) =>
    sql`DELETE FROM randomizer_presets WHERE id = ${id}`.pipe(Effect.asVoid);

  const appendAttemptEvents = (
    attemptId: string,
    inputs: readonly NewAttemptEventInput[],
    options?: { readonly syncCheckpointAnchor?: boolean },
  ): Effect.Effect<readonly AttemptEventRecord[], unknown> =>
    inputs.length === 0
      ? Effect.succeed([])
      : sql.withTransaction(
          Effect.gen(function* () {
            const maxRow = yield* selectMaxEventSeq(attemptId);
            let nextSeq = (maxRow.maxSeq ?? 0) + 1;
            const appended: AttemptEventRecord[] = [];
            for (const input of inputs) {
              const seq = nextSeq++;
              const observedServerSeq = input.observedServerSeq ?? 0;
              const observedRoomKey = input.observedRoomKey ?? null;
              const payloadJson = encodeEventPayloadJson(input.payload);
              yield* insertAttemptEventQuery({
                id: input.id,
                attemptId,
                seq,
                source: input.source,
                eventType: input.payload.type,
                epoch: input.epoch,
                frame: input.frame,
                observedServerSeq,
                observedRoomKey,
                payloadJson,
                createdAtMs: input.createdAtMs,
              });
              appended.push({
                id: input.id,
                attemptId,
                seq,
                source: input.source,
                epoch: input.epoch,
                frame: input.frame,
                observedServerSeq,
                observedRoomKey,
                createdAtMs: input.createdAtMs,
                payload: input.payload,
              });
            }
            if (options?.syncCheckpointAnchor) {
              const last = appended.at(-1);
              if (last) {
                const attemptOpt = yield* selectAttemptById(attemptId);
                const attempt = Option.getOrNull(attemptOpt);
                if (attempt) {
                  yield* sql`
                    UPDATE attempts
                    SET latest_checkpoint_event_seq = ${last.seq},
                        updated_at_ms = ${last.createdAtMs}
                    WHERE id = ${attemptId}
                  `;
                  if (attempt.latestCheckpointPath) {
                    yield* sql`
                      UPDATE attempt_checkpoints
                      SET event_seq = ${last.seq}
                      WHERE attempt_id = ${attemptId} AND file_path = ${attempt.latestCheckpointPath}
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
      let discardedEventCount = 0;
      for (const ev of current.effectiveEvents) {
        if (!targetSeqSet.has(ev.seq)) {
          discardedEventCount += 1;
        }
      }
      const nextSeq = (existingEvents.at(-1)?.seq ?? 0) + 1;
      const source: AttemptEventSource = input.reason === "checkpoint_restore" ? "player" : "auto";
      const payload: AttemptEventPayload = {
        type: "timeline_rewound",
        targetSeq: target.activeTipSeq,
        reason: input.reason,
        checkpointId: input.checkpointId,
        checkpointLabel: input.checkpointLabel,
      };
      const payloadJson = encodeEventPayloadJson(payload);
      yield* insertAttemptEventQuery({
        id: input.eventId,
        attemptId: input.attemptId,
        seq: nextSeq,
        source,
        eventType: payload.type,
        epoch: null,
        frame: null,
        observedServerSeq: input.observedServerSeq,
        observedRoomKey: input.observedRoomKey,
        payloadJson,
        createdAtMs: input.createdAtMs,
      });
      const rewoundEvent: AttemptEventRecord = {
        id: input.eventId,
        attemptId: input.attemptId,
        seq: nextSeq,
        source,
        epoch: null,
        frame: null,
        observedServerSeq: input.observedServerSeq,
        observedRoomKey: input.observedRoomKey,
        createdAtMs: input.createdAtMs,
        payload,
      };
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
          const freshCpOpt = yield* selectAttemptCheckpointById({
            attemptId: input.attemptId,
            checkpointId: input.resolveTargetFromCheckpointId,
          });
          const freshCp = Option.getOrNull(freshCpOpt);
          if (!freshCp) {
            return yield* Effect.fail(
              new EntityNotFoundError({
                entity: "checkpoint",
                id: input.resolveTargetFromCheckpointId,
                message: "Checkpoint not found.",
              }),
            );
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
          yield* updateCheckpointQuery({
            attemptId: input.attemptId,
            checkpointPath: latestUpdate.checkpointPath,
            atMs: latestUpdate.checkpointAtMs,
            eventSeq: result.targetSeq,
            updatedAtMs: input.createdAtMs,
          });
        }
        return result;
      }),
    );

  const upsertSyncMemberRow = (roomId: string, member: RoomMemberInfo, preserveLeftAt = false) =>
    preserveLeftAt
      ? sql`
          INSERT INTO sync_room_members (room_id, member_id, display_name, joined_at_ms, left_at_ms)
          VALUES (${roomId}, ${member.memberId}, ${member.displayName}, ${member.joinedAtMs}, ${member.leftAtMs})
          ON CONFLICT(room_id, member_id) DO UPDATE SET
            display_name = excluded.display_name
        `
      : sql`
          INSERT INTO sync_room_members (room_id, member_id, display_name, joined_at_ms, left_at_ms)
          VALUES (${roomId}, ${member.memberId}, ${member.displayName}, ${member.joinedAtMs}, ${member.leftAtMs})
          ON CONFLICT(room_id, member_id) DO UPDATE SET
            display_name = excluded.display_name,
            left_at_ms = excluded.left_at_ms
        `;

  const upsertSyncBindingRow = (roomId: string, binding: MemberRunBinding) =>
    Effect.gen(function* () {
      yield* sql`
        INSERT INTO sync_room_bindings (
          room_id, run_number, member_id, attempt_id, updated_at_ms
        ) VALUES (
          ${roomId}, ${binding.runNumber}, ${binding.memberId}, ${binding.attemptId}, ${binding.updatedAtMs}
        )
        ON CONFLICT(room_id, run_number, member_id) DO UPDATE SET
          attempt_id = excluded.attempt_id,
          updated_at_ms = excluded.updated_at_ms
      `;
      yield* sql`
        INSERT INTO sync_room_attempt_acks (
          room_id, run_number, member_id, attempt_id, acked_client_seq, updated_at_ms
        ) VALUES (
          ${roomId}, ${binding.runNumber}, ${binding.memberId}, ${binding.attemptId}, 0, ${binding.updatedAtMs}
        )
        ON CONFLICT(room_id, run_number, member_id, attempt_id) DO UPDATE SET
          updated_at_ms = excluded.updated_at_ms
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
        const setupJson = encodeRoomSetupJson(r.setup);
        const rulesJson = encodeRunRulesJson(r.rules);
        const nextRunVotesJson = encodeNextRunVotesJson(r.nextRunVotes);
        yield* sql`
          INSERT INTO sync_rooms (
            id, challenge_id, server_url, room_code, room_name, host_member_id,
            phase, setup_json, rules_json, active_run_number, next_run_votes_json,
            local_member_id, local_member_token, local_display_name,
            applied_server_seq, created_at_ms, updated_at_ms
          ) VALUES (
            ${r.id}, ${r.challengeId}, ${r.serverUrl}, ${r.roomCode}, ${r.roomName},
            ${r.hostMemberId}, ${r.phase}, ${setupJson}, ${rulesJson}, ${r.activeRunNumber},
            ${nextRunVotesJson}, ${r.localMemberId}, ${r.localMemberToken},
            ${r.localDisplayName}, ${r.appliedServerSeq},
            ${r.createdAtMs}, ${r.updatedAtMs}
          )
          ON CONFLICT(id) DO UPDATE SET
            challenge_id = COALESCE(excluded.challenge_id, sync_rooms.challenge_id),
            room_name = excluded.room_name,
            host_member_id = excluded.host_member_id,
            phase = excluded.phase,
            setup_json = excluded.setup_json,
            rules_json = excluded.rules_json,
            active_run_number = excluded.active_run_number,
            next_run_votes_json = excluded.next_run_votes_json,
            updated_at_ms = excluded.updated_at_ms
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
          WHERE server_url = ${r.serverUrl}
            AND (room_code = ${r.roomCode} OR room_code = ${normalizedRoomCode})
        `;
      }),
    );

  const linkSyncRoomChallenge = (roomId: string, challengeId: string, updatedAtMs: number) =>
    sql`
      UPDATE sync_rooms
      SET challenge_id = ${challengeId}, updated_at_ms = ${updatedAtMs}
      WHERE id = ${roomId}
    `.pipe(Effect.asVoid);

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
        const roomOpt = yield* selectSyncRoomById(params.roomId);
        const existingRoom = Option.getOrNull(roomOpt);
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

        if (params.members) {
          for (const m of params.members) {
            yield* upsertSyncMemberRow(params.roomId, m);
          }
        }
        if (params.bindings) {
          for (const b of params.bindings) {
            if (b.memberId === existingRoom.localMemberId) {
              localBindingUpdated = true;
            }
            yield* upsertSyncBindingRow(params.roomId, b);
          }
        }

        // 1. Durably store all received entries in sync_room_log first without skipping gaps.
        for (const entry of params.entries) {
          const payloadJson = encodeRoomLogPayloadJson(entry.payload);
          yield* sql`
            INSERT OR IGNORE INTO sync_room_log (room_id, server_seq, entry_id, payload_json, received_at_ms)
            VALUES (${params.roomId}, ${entry.serverSeq}, ${entry.entryId}, ${payloadJson}, ${entry.receivedAtMs})
          `;
        }

        // 2. Apply side effects strictly across the contiguous prefix above existingRoom.appliedServerSeq.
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
              SET left_at_ms = ${entry.receivedAtMs}
              WHERE room_id = ${params.roomId} AND member_id = ${p.memberId}
            `;
          } else if (p.kind === "member_binding") {
            if (p.memberId === existingRoom.localMemberId) {
              localBindingUpdated = true;
            }
            yield* upsertSyncBindingRow(params.roomId, {
              runNumber: p.runNumber,
              memberId: p.memberId,
              attemptId: p.attemptId,
              updatedAtMs: entry.receivedAtMs,
            });
          } else if (p.kind === "run_started") {
            if (phase === "lobby") {
              phase = "active";
            }
            activeRunNumber = Math.max(activeRunNumber, p.runNumber);
          } else if (p.kind === "room_rules_updated") {
            rules = p.rules;
          }
        }

        const setupJson = encodeRoomSetupJson(setup);
        const rulesJson = encodeRunRulesJson(rules);
        const nextRunVotesJson = encodeNextRunVotesJson(nextRunVotes);
        yield* sql`
          UPDATE sync_rooms
          SET room_name = ${params.roomUpdate?.roomName ?? existingRoom.roomName},
              host_member_id = ${params.roomUpdate?.hostMemberId ?? existingRoom.hostMemberId},
              phase = ${phase},
              setup_json = ${setupJson},
              rules_json = ${rulesJson},
              active_run_number = ${activeRunNumber},
              next_run_votes_json = ${nextRunVotesJson},
              applied_server_seq = ${appliedSeq},
              updated_at_ms = ${updatedAtMs}
          WHERE id = ${params.roomId}
        `;
        return { appliedServerSeq: appliedSeq, hasGap, localBindingUpdated };
      }),
    );

  const updateSyncBindingAck = (
    roomId: string,
    runNumber: number,
    memberId: string,
    attemptId: string,
    ackedClientSeq: number,
  ) =>
    sql`
      INSERT INTO sync_room_attempt_acks (
        room_id, run_number, member_id, attempt_id, acked_client_seq, updated_at_ms
      ) VALUES (
        ${roomId}, ${runNumber}, ${memberId}, ${attemptId}, ${ackedClientSeq}, ${Date.now()}
      )
      ON CONFLICT(room_id, run_number, member_id, attempt_id) DO UPDATE SET
        acked_client_seq = MAX(sync_room_attempt_acks.acked_client_seq, excluded.acked_client_seq),
        updated_at_ms = excluded.updated_at_ms
    `.pipe(Effect.asVoid);

  const recordSyncBattleGrace = (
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
                  room_id, death_event_id, member_id, pokemon_id, battle_id, created_at_ms
                ) VALUES (
                  ${roomId}, ${rec.deathEventId}, ${rec.memberId}, ${rec.pokemonId}, ${rec.battleId}, ${nowMs}
                )
              `;
            }
          }),
        );

  const savePendingSyncJoin = (record: PendingSyncJoinRecord) => sql`
    INSERT INTO sync_pending_joins (
      server_url, room_code, member_id, member_token, created_at_ms
    ) VALUES (
      ${record.serverUrl}, ${record.roomCode},
      ${record.memberId}, ${record.memberToken}, ${record.createdAtMs}
    )
    ON CONFLICT(server_url, room_code) DO UPDATE SET
      member_id = excluded.member_id,
      member_token = excluded.member_token,
      created_at_ms = excluded.created_at_ms
  `;

  const deletePendingSyncJoin = (serverUrl: string, roomCode: string) => sql`
    DELETE FROM sync_pending_joins
    WHERE server_url = ${serverUrl}
      AND room_code = ${roomCode}
  `;

  const deleteSyncRoom = (roomId: string) => sql`DELETE FROM sync_rooms WHERE id = ${roomId}`;

  const selectSettingByKey = SqlSchema.findOneOption({
    Request: Schema.String,
    Result: SettingRowSchema,
    execute: (key) => sql`SELECT key, value FROM settings WHERE key = ${key}`,
  });

  const hasStarterRareCandiesGranted = (attemptId: string) =>
    selectSettingByKey(`starterRareCandies:${attemptId}`).pipe(Effect.map(Option.isSome));

  const markStarterRareCandiesGranted = (attemptId: string, atMs: number) => sql`
    INSERT INTO settings (key, value)
    VALUES (${`starterRareCandies:${attemptId}`}, ${String(atMs)})
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `;

  const hasBattleStyleSetApplied = (attemptId: string) =>
    selectSettingByKey(`battleStyleSet:${attemptId}`).pipe(Effect.map(Option.isSome));

  const markBattleStyleSetApplied = (attemptId: string, atMs: number) =>
    sql`
      INSERT INTO settings (key, value)
      VALUES (${`battleStyleSet:${attemptId}`}, ${String(atMs)})
      ON CONFLICT(key) DO UPDATE SET value = excluded.value
    `.pipe(Effect.asVoid);

  const getAttemptLevelCapOverride = (attemptId: string) =>
    selectSettingByKey(`levelCapOverride:${attemptId}`).pipe(
      Effect.map((opt): LevelCapOverride | null =>
        Option.match(opt, {
          onNone: () => null,
          onSome: (row) => Option.getOrNull(decodeLevelCapOverrideJson(row.value)),
        }),
      ),
    );

  const setAttemptLevelCapOverride = (attemptId: string, override: LevelCapOverride | null) =>
    override === null
      ? sql`DELETE FROM settings WHERE key = ${`levelCapOverride:${attemptId}`}`.pipe(Effect.asVoid)
      : sql`
          INSERT INTO settings (key, value)
          VALUES (${`levelCapOverride:${attemptId}`}, ${JSON.stringify(override)})
          ON CONFLICT(key) DO UPDATE SET value = excluded.value
        `.pipe(Effect.asVoid);

  const getAttemptSteadyRepel = (attemptId: string) =>
    selectSettingByKey(`steadyRepel:${attemptId}`).pipe(
      Effect.map((opt): "off" | "on" | "pending_clear" =>
        Option.match(opt, {
          onNone: () => "off",
          onSome: (row) =>
            row.value === "1" ? "on" : row.value === "clear" ? "pending_clear" : "off",
        }),
      ),
    );

  const setAttemptSteadyRepel = (attemptId: string, mode: "off" | "on" | "pending_clear") =>
    mode === "off"
      ? sql`DELETE FROM settings WHERE key = ${`steadyRepel:${attemptId}`}`.pipe(Effect.asVoid)
      : sql`
          INSERT INTO settings (key, value)
          VALUES (${`steadyRepel:${attemptId}`}, ${mode === "on" ? "1" : "clear"})
          ON CONFLICT(key) DO UPDATE SET value = excluded.value
        `.pipe(Effect.asVoid);

  const upsertAttemptDebugPokemon = (attemptId: string, record: DebugPokemonRecord) =>
    sql`
      INSERT INTO attempt_debug_pokemon (
        attempt_id, instance_key, identity_key, species_id, species_name, display_name, created_at_ms
      ) VALUES (
        ${attemptId},
        ${record.instanceKey},
        ${record.identityKey},
        ${record.speciesId},
        ${record.speciesName},
        ${record.displayName},
        ${record.createdAtMs}
      )
      ON CONFLICT(attempt_id, instance_key) DO UPDATE SET
        identity_key = excluded.identity_key,
        species_id = excluded.species_id,
        species_name = excluded.species_name,
        display_name = excluded.display_name,
        created_at_ms = excluded.created_at_ms
    `.pipe(Effect.asVoid);

  const deleteAttemptDebugPokemon = (attemptId: string, instanceKey: string) =>
    sql`
      DELETE FROM attempt_debug_pokemon
      WHERE attempt_id = ${attemptId} AND instance_key = ${instanceKey}
    `.pipe(Effect.asVoid);

  const upsertRomLibraryRecord = (row: StoredRomLibraryRow) =>
    sql`
      INSERT INTO rom_library (
        id, file_path, file_size, mtime_ms, sha256, system, game_id, header_title,
        game_code, maker_code, revision, language, created_at_ms, updated_at_ms
      ) VALUES (
        ${row.id},
        ${row.filePath},
        ${row.fileSize},
        ${row.mtimeMs},
        ${row.sha256},
        ${row.system},
        ${row.gameId},
        ${row.headerTitle},
        ${row.gameCode},
        ${row.makerCode},
        ${row.revision},
        ${row.language},
        ${row.createdAtMs},
        ${row.updatedAtMs}
      )
      ON CONFLICT(file_path) DO UPDATE SET
        file_size = excluded.file_size,
        mtime_ms = excluded.mtime_ms,
        sha256 = excluded.sha256,
        system = excluded.system,
        game_id = excluded.game_id,
        header_title = excluded.header_title,
        game_code = excluded.game_code,
        maker_code = excluded.maker_code,
        revision = excluded.revision,
        language = excluded.language,
        updated_at_ms = excluded.updated_at_ms
    `.pipe(Effect.asVoid);

  const updateRomLibraryRecordIfExists = (row: StoredRomLibraryRow) =>
    sql`
      UPDATE rom_library
      SET file_size = ${row.fileSize},
          mtime_ms = ${row.mtimeMs},
          sha256 = ${row.sha256},
          system = ${row.system},
          game_id = ${row.gameId},
          header_title = ${row.headerTitle},
          game_code = ${row.gameCode},
          maker_code = ${row.makerCode},
          revision = ${row.revision},
          language = ${row.language},
          updated_at_ms = ${row.updatedAtMs}
      WHERE id = ${row.id} AND file_path = ${row.filePath}
    `.pipe(Effect.asVoid);

  const deleteRomLibraryRecord = (id: string) =>
    sql`DELETE FROM rom_library WHERE id = ${id}`.pipe(Effect.asVoid);

  return {
    initSchema,
    getToolSettings,
    saveToolSettings,
    listChallengesWithAttempts,
    getChallengeById: (id: string) =>
      selectChallengeById(id).pipe(Effect.map((opt) => Option.getOrNull(opt))),
    getAttemptById: (id: string) =>
      selectAttemptById(id).pipe(Effect.map((opt) => Option.getOrNull(opt))),
    getAttemptByChallengeAndNumber: (challengeId: string, attemptNumber: number) =>
      selectAttemptByChallengeAndNumber({ challengeId, attemptNumber }).pipe(
        Effect.map((opt) => Option.getOrNull(opt)),
      ),
    createChallengeWithFirstAttempt,
    deleteChallenge,
    updateChallengeBaseRom,
    updateChallengeRules,
    listRulePresets: () => listRulePresets,
    saveRulePreset,
    deleteRulePreset,
    listRandomizerPresets: () => listRandomizerPresets,
    saveRandomizerPreset,
    deleteRandomizerPreset,
    allocateAndInsertAttempt,
    setAttemptLatestCheckpoint: (
      attemptId: string,
      checkpointPath: string | null,
      atMs: number | null,
      eventSeq: number,
      updatedAtMs = Date.now(),
    ) => updateCheckpointQuery({ attemptId, checkpointPath, atMs, eventSeq, updatedAtMs }),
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
          yield* insertAttemptCheckpointQuery(input);
          yield* updateCheckpointQuery({
            attemptId: input.attemptId,
            checkpointPath: input.filePath,
            atMs: input.createdAtMs,
            eventSeq: input.eventSeq,
            updatedAtMs: input.createdAtMs,
          });
          return {
            id: input.id,
            attemptId: input.attemptId,
            kind: input.kind,
            reason: input.reason,
            label: input.label,
            filePath: input.filePath,
            fileSizeBytes: input.fileSizeBytes,
            eventSeq: input.eventSeq,
            createdAtMs: input.createdAtMs,
            isLatest: true,
          };
        }),
      ),
    listAttemptCheckpoints: (attemptId: string) => selectAttemptCheckpoints(attemptId),
    getAttemptCheckpointById: (attemptId: string, checkpointId: string) =>
      selectAttemptCheckpointById({ attemptId, checkpointId }).pipe(
        Effect.map((opt) => Option.getOrNull(opt)),
      ),
    deleteAttemptCheckpoints: (attemptId: string, checkpointIds: readonly string[]) =>
      checkpointIds.length === 0
        ? Effect.void
        : sql.withTransaction(
            Effect.gen(function* () {
              for (const id of checkpointIds) {
                yield* sql`
                  DELETE FROM attempt_checkpoints
                  WHERE attempt_id = ${attemptId} AND id = ${id}
                `;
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
            WHERE attempt_id = ${input.attemptId} AND id = ${input.checkpointId}
          `;
          if (input.updateLatest) {
            let nextEventSeq = input.nextLatestEventSeq;
            let nextLabel = input.nextLatestLabel;
            let nextPath = input.nextLatestPath;
            let nextAtMs = input.nextLatestAtMs;
            if (input.nextLatestId) {
              const freshNext = Option.getOrNull(
                yield* selectAttemptCheckpointById({
                  attemptId: input.attemptId,
                  checkpointId: input.nextLatestId,
                }),
              );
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
            yield* updateCheckpointQuery({
              attemptId: input.attemptId,
              checkpointPath: nextPath,
              atMs: nextAtMs,
              eventSeq: rewound ? rewound.targetSeq : nextEventSeq,
              updatedAtMs: input.updatedAtMs,
            });
            return rewound;
          }
          return null;
        }),
      ),
    rewindAttemptToCheckpoint,
    updateAttemptStatus: (attemptId: string, status: AttemptStatus, atMs: number) =>
      updateStatusQuery({ attemptId, status, atMs }),
    listAttemptEvents: (attemptId: string) => selectAttemptEvents(attemptId),
    listAllAttemptEvents: () => selectAllAttemptEvents(undefined),
    listAttemptsByChallengeId: (challengeId: string) => selectAttemptsByChallengeId(challengeId),
    listAttemptEventsAfterSeq: (attemptId: string, afterSeq: number, limit: number) =>
      selectAttemptEventsAfterSeq({ attemptId, afterSeq, limit }),
    appendAttemptEvents,
    listSyncRooms: () => selectAllSyncRooms(undefined),
    getSyncRoomById: (id: string) =>
      selectSyncRoomById(id).pipe(Effect.map((opt) => Option.getOrNull(opt))),
    getSyncRoomByChallengeId: (challengeId: string) =>
      selectSyncRoomByChallengeId(challengeId).pipe(Effect.map((opt) => Option.getOrNull(opt))),
    listSyncRoomMembers: (roomId: string) => selectSyncRoomMembers(roomId),
    listSyncRoomBindings: (roomId: string) => selectSyncRoomBindings(roomId),
    listLocalSyncOutboxBindings: (roomId: string, memberId: string) =>
      selectLocalSyncOutboxBindings({ roomId, memberId }),
    listSyncRoomLog: (roomId: string) => selectSyncRoomLog(roomId),
    listSyncBattleGrace: (roomId: string) => selectSyncBattleGrace(roomId),
    getPendingSyncJoin: (serverUrl: string, roomCode: string) =>
      selectPendingSyncJoin({ serverUrl, roomCode }).pipe(
        Effect.map((opt) => Option.getOrNull(opt)),
      ),
    savePendingSyncJoin,
    deletePendingSyncJoin,
    upsertSyncRoom,
    linkSyncRoomChallenge,
    applySyncedRoomSnapshotAndEntries,
    updateSyncBindingAck,
    recordSyncBattleGrace,
    deleteSyncRoom,
    hasStarterRareCandiesGranted,
    markStarterRareCandiesGranted,
    hasBattleStyleSetApplied,
    markBattleStyleSetApplied,
    getAttemptLevelCapOverride,
    setAttemptLevelCapOverride,
    getAttemptSteadyRepel,
    setAttemptSteadyRepel,
    listAttemptDebugPokemon: (attemptId: string) => selectAttemptDebugPokemon(attemptId),
    upsertAttemptDebugPokemon,
    deleteAttemptDebugPokemon,
    listRomLibraryRecords: () => selectAllRomLibrary(undefined),
    upsertRomLibraryRecord,
    updateRomLibraryRecordIfExists,
    deleteRomLibraryRecord,
  } as const;
});

export type LockinDbService = Effect.Success<typeof makeLockinDb>;

export class LockinDb extends Context.Service<LockinDb, LockinDbService>()(
  "@lockin/desktop/LockinDb",
) {
  static readonly layer = Layer.effect(this, makeLockinDb);
}
