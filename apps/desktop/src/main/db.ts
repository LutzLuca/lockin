import {
  AttemptEventPayloadSchema,
  AttemptEventSourceSchema,
  AttemptStatusSchema,
  ChallengeModeSchema,
  GameIdSchema,
  GameSystemSchema,
  RomLanguageSchema,
  type AttemptEventPayload,
  type AttemptEventRecord,
  type AttemptEventSource,
  type AttemptRecord,
  type AttemptStatus,
  type ChallengeRecord,
  type ChallengeWithAttempts,
  type ToolSettings,
} from "@lockin/domain";
import { Context, Effect, Layer, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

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
  createdAtMs: Schema.Number,
  updatedAtMs: Schema.Number,
});

const MaxAttemptRowSchema = Schema.Struct({
  maxNum: Schema.NullOr(Schema.Number),
});

const SaveCheckpointInputSchema = Schema.Struct({
  attemptId: Schema.String,
  checkpointPath: Schema.String,
  atMs: Schema.Number,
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
  payloadJson: Schema.String,
  createdAtMs: Schema.Number,
});

const MaxEventSeqRowSchema = Schema.Struct({
  maxSeq: Schema.NullOr(Schema.Number),
});

const encodeEventPayloadJson = Schema.encodeSync(Schema.fromJsonString(AttemptEventPayloadSchema));

export interface NewAttemptEventInput {
  readonly id: string;
  readonly source: AttemptEventSource;
  readonly epoch: number | null;
  readonly frame: number | null;
  readonly createdAtMs: number;
  readonly payload: AttemptEventPayload;
}

export interface NewAttemptPayload {
  readonly id: string;
  readonly challengeId: string;
  readonly status: AttemptStatus;
  readonly attemptDir: string;
  readonly romPath: string;
  readonly romSha256: string;
  readonly randomized: boolean;
  readonly randomizerSeed: string | null;
  readonly createdAtMs: number;
  readonly updatedAtMs: number;
}

const makeLockinDb = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const selectToolSettings = SqlSchema.findAll({
    Request: Schema.Void,
    Result: SettingRowSchema,
    execute: () => sql`
      SELECT key, value FROM settings
      WHERE key IN ('bizhawkPath', 'randomizerJarPath', 'javaPath')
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
        created_at_ms AS createdAtMs,
        updated_at_ms AS updatedAtMs
      FROM attempts
      WHERE id = ${id}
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
        base_rom_path, base_rom_sha256, preset_path, created_at_ms, updated_at_ms
      ) VALUES (
        ${record.id}, ${record.name}, ${record.mode}, ${record.gameId},
        ${record.gameCode}, ${record.system}, ${record.language},
        ${record.baseRomPath}, ${record.baseRomSha256}, ${record.presetPath},
        ${record.createdAtMs}, ${record.updatedAtMs}
      )
    `,
  });

  const insertAttemptRowQuery = SqlSchema.void({
    Request: AttemptRowSchema,
    execute: (record) => sql`
      INSERT INTO attempts (
        id, challenge_id, attempt_number, status, attempt_dir,
        rom_path, rom_sha256, randomized, randomizer_seed,
        latest_checkpoint_path, latest_checkpoint_at_ms, created_at_ms, updated_at_ms
      ) VALUES (
        ${record.id}, ${record.challengeId}, ${record.attemptNumber}, ${record.status},
        ${record.attemptDir}, ${record.romPath}, ${record.romSha256},
        ${record.randomized}, ${record.randomizerSeed},
        ${record.latestCheckpointPath}, ${record.latestCheckpointAtMs},
        ${record.createdAtMs}, ${record.updatedAtMs}
      )
    `,
  });

  const updateCheckpointQuery = SqlSchema.void({
    Request: SaveCheckpointInputSchema,
    execute: (input) => sql`
      UPDATE attempts
      SET latest_checkpoint_path = ${input.checkpointPath},
          latest_checkpoint_at_ms = ${input.atMs},
          updated_at_ms = ${input.atMs}
      WHERE id = ${input.attemptId}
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
        payload_json AS payload,
        created_at_ms AS createdAtMs
      FROM attempt_events
      WHERE attempt_id = ${attemptId}
      ORDER BY seq ASC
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
        id, attempt_id, seq, source, event_type, epoch, frame, payload_json, created_at_ms
      ) VALUES (
        ${row.id}, ${row.attemptId}, ${row.seq}, ${row.source}, ${row.eventType},
        ${row.epoch}, ${row.frame}, ${row.payloadJson}, ${row.createdAtMs}
      )
    `,
  });

  const initSchema = Effect.gen(function* () {
    yield* sql`PRAGMA foreign_keys = ON`;
    yield* sql`PRAGMA busy_timeout = 5000`;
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
        created_at_ms INTEGER NOT NULL,
        updated_at_ms INTEGER NOT NULL,
        UNIQUE(challenge_id, attempt_number)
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
        payload_json TEXT NOT NULL,
        created_at_ms INTEGER NOT NULL,
        UNIQUE(attempt_id, seq)
      )
    `;
    yield* sql`
      CREATE INDEX IF NOT EXISTS idx_attempt_events_attempt_seq
      ON attempt_events(attempt_id, seq)
    `;
  });

  const getToolSettings = selectToolSettings(undefined).pipe(
    Effect.map((rows): ToolSettings => {
      const map = new Map(rows.map((r) => [r.key, r.value]));
      return {
        bizhawkPath: map.get("bizhawkPath") ?? null,
        randomizerJarPath: map.get("randomizerJarPath") ?? null,
        javaPath: map.get("javaPath") ?? "java",
      };
    }),
  );

  const saveToolSettings = (settings: ToolSettings) =>
    sql.withTransaction(
      Effect.gen(function* () {
        const entries: readonly (readonly [string, string | null])[] = [
          ["bizhawkPath", settings.bizhawkPath],
          ["randomizerJarPath", settings.randomizerJarPath],
          ["javaPath", settings.javaPath.trim() || "java"],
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
    const result: ChallengeWithAttempts[] = challenges.map((ch) => ({
      id: ch.id,
      name: ch.name,
      mode: ch.mode,
      gameId: ch.gameId,
      gameCode: ch.gameCode,
      system: ch.system,
      language: ch.language,
      baseRomPath: ch.baseRomPath,
      baseRomSha256: ch.baseRomSha256,
      presetPath: ch.presetPath,
      createdAtMs: ch.createdAtMs,
      updatedAtMs: ch.updatedAtMs,
      attempts: byChallenge.get(ch.id) ?? [],
    }));
    return result;
  });

  const allocateAndInsertAttempt = (payload: NewAttemptPayload) =>
    sql.withTransaction(
      Effect.gen(function* () {
        const maxRow = yield* selectMaxAttemptNumber(payload.challengeId);
        const attemptNumber = (maxRow.maxNum ?? 0) + 1;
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
  ) =>
    sql.withTransaction(
      Effect.gen(function* () {
        yield* insertChallengeQuery(challenge);
        const attemptRecord: AttemptRecord = {
          id: firstAttempt.id,
          challengeId: challenge.id,
          attemptNumber: 1,
          status: firstAttempt.status,
          attemptDir: firstAttempt.attemptDir,
          romPath: firstAttempt.romPath,
          romSha256: firstAttempt.romSha256,
          randomized: firstAttempt.randomized,
          randomizerSeed: firstAttempt.randomizerSeed,
          latestCheckpointPath: null,
          latestCheckpointAtMs: null,
          createdAtMs: firstAttempt.createdAtMs,
          updatedAtMs: firstAttempt.updatedAtMs,
        };
        yield* insertAttemptRowQuery(attemptRecord);
        return {
          challenge: { ...challenge, attempts: [attemptRecord] } satisfies ChallengeWithAttempts,
          attempt: attemptRecord,
        };
      }),
    );

  const appendAttemptEvents = (
    attemptId: string,
    inputs: readonly NewAttemptEventInput[],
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
              const payloadJson = encodeEventPayloadJson(input.payload);
              yield* insertAttemptEventQuery({
                id: input.id,
                attemptId,
                seq,
                source: input.source,
                eventType: input.payload.type,
                epoch: input.epoch,
                frame: input.frame,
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
                createdAtMs: input.createdAtMs,
                payload: input.payload,
              });
            }
            return appended;
          }),
        );

  return {
    initSchema,
    getToolSettings,
    saveToolSettings,
    listChallengesWithAttempts,
    getChallengeById: (id: string) =>
      selectChallengeById(id).pipe(Effect.map((opt) => Option.getOrNull(opt))),
    getAttemptById: (id: string) =>
      selectAttemptById(id).pipe(Effect.map((opt) => Option.getOrNull(opt))),
    createChallengeWithFirstAttempt,
    allocateAndInsertAttempt,
    updateAttemptCheckpoint: (attemptId: string, checkpointPath: string, atMs: number) =>
      updateCheckpointQuery({ attemptId, checkpointPath, atMs }),
    updateAttemptStatus: (attemptId: string, status: AttemptStatus, atMs: number) =>
      updateStatusQuery({ attemptId, status, atMs }),
    listAttemptEvents: (attemptId: string) => selectAttemptEvents(attemptId),
    appendAttemptEvents,
  } as const;
});

export type LockinDbService = Effect.Success<typeof makeLockinDb>;

export class LockinDb extends Context.Service<LockinDb, LockinDbService>()(
  "@lockin/desktop/LockinDb",
) {
  static readonly layer = Layer.effect(this, makeLockinDb);
}
