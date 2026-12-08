import { SqliteClient } from "@effect/sql-sqlite-node";
import { describe, expect, it } from "@effect/vitest";
import {
  DEFAULT_RANDOMIZER_SETTINGS,
  DEFAULT_RUN_RULES,
  DEFAULT_SYNC_SERVER_URL,
  MISC_TWEAK_BITS,
} from "@lockin/domain";
import { Effect, Exit, Layer } from "effect";
import { LockinDb } from "./db.ts";

const TestDbLayer = LockinDb.layer.pipe(
  Layer.provideMerge(SqliteClient.layer({ filename: ":memory:" })),
);

describe("LockinDb (Effect SqlSchema)", () => {
  it.effect("returns defaults for unset keys in sparse settings table", () =>
    Effect.gen(function* () {
      const db = yield* LockinDb;
      const sql = yield* SqliteClient.SqliteClient;
      yield* db.initSchema;
      yield* sql`
        INSERT INTO settings (key, value) VALUES
          ('hideUnseenTrainerPokemon', 'false'),
          ('spriteStyle', 'game-native')
      `;

      expect(yield* db.getToolSettings).toMatchObject({
        hideUnseenTrainerPokemon: false,
        showStatusEffects: false,
        showAbilitiesAndItems: false,
        spriteStyle: "game-native",
      });
    }).pipe(Effect.provide(TestDbLayer)),
  );

  it.effect(
    "persists settings, creates challenges atomically with Attempt #1, and allocates concurrent attempts safely",
    () =>
      Effect.gen(function* () {
        const db = yield* LockinDb;
        yield* db.initSchema;

        const defaults = yield* db.getToolSettings;
        expect(defaults).toEqual({
          bizhawkPath: null,
          randomizerJarPath: null,
          javaPath: "java",
          syncServerUrl: "http://127.0.0.1:8787",
          hideUnseenTrainerPokemon: true,
          showStatusEffects: false,
          showAbilitiesAndItems: false,
          spriteStyle: "gen5-animated",
          autoCheckpointEnabled: true,
          autoCheckpointIntervalMinutes: 5,
          autoCheckpointOnMilestones: true,
          autoCheckpointMaxCount: 5,
        });

        const saved = yield* db.saveToolSettings({
          bizhawkPath: "C:\\BizHawk\\EmuHawk.exe",
          randomizerJarPath: "C:\\Tools\\PokeRandoZX.jar",
          javaPath: "java",
          syncServerUrl: DEFAULT_SYNC_SERVER_URL,
          hideUnseenTrainerPokemon: false,
          showStatusEffects: true,
          showAbilitiesAndItems: true,
          spriteStyle: "game-native",
          autoCheckpointEnabled: false,
          autoCheckpointIntervalMinutes: 10,
          autoCheckpointOnMilestones: false,
          autoCheckpointMaxCount: 3,
        });
        expect(saved.bizhawkPath).toBe("C:\\BizHawk\\EmuHawk.exe");
        expect(saved.hideUnseenTrainerPokemon).toBe(false);
        expect(saved.spriteStyle).toBe("game-native");
        expect(saved.autoCheckpointEnabled).toBe(false);
        expect(saved.autoCheckpointIntervalMinutes).toBe(10);
        expect(saved.autoCheckpointOnMilestones).toBe(false);
        expect(saved.autoCheckpointMaxCount).toBe(3);
        expect(yield* db.getToolSettings).toMatchObject({
          showStatusEffects: true,
          showAbilitiesAndItems: true,
        });

        expect(
          yield* db.saveToolSettings({
            ...saved,
            syncServerUrl: "",
            showStatusEffects: false,
            showAbilitiesAndItems: false,
          }),
        ).toMatchObject({
          syncServerUrl: DEFAULT_SYNC_SERVER_URL,
          hideUnseenTrainerPokemon: false,
          showStatusEffects: false,
          showAbilitiesAndItems: false,
          spriteStyle: "game-native",
        });

        expect(yield* db.hasBattleStyleSetApplied("att-1")).toBe(false);
        yield* db.markBattleStyleSetApplied("att-1", 1_700_000_000_000);
        expect(yield* db.hasBattleStyleSetApplied("att-1")).toBe(true);

        expect(yield* db.getAttemptLevelCapOverride("att-1")).toBeNull();
        yield* db.setAttemptLevelCapOverride("att-1", { kind: "custom", capLevel: 25 });
        expect(yield* db.getAttemptLevelCapOverride("att-1")).toEqual({
          kind: "custom",
          capLevel: 25,
        });
        yield* db.setAttemptLevelCapOverride("att-1", null);
        expect(yield* db.getAttemptLevelCapOverride("att-1")).toBeNull();

        const now = 1_700_000_000_000;
        const created = yield* db.createChallengeWithFirstAttempt(
          {
            id: "ch-1",
            name: "Jaullink",
            mode: "soul_link",
            gameId: "firered",
            gameCode: "BPRD",
            system: "gba",
            language: "de",
            baseRomPath: "C:\\ROMs\\firered.gba",
            baseRomSha256: "abc123",
            presetPath: "C:\\Presets\\fr.rnqs",
            rules: { ...DEFAULT_RUN_RULES, dupesMode: "branch", maxLegendariesInParty: 2 },
            createdAtMs: now,
            updatedAtMs: now,
          },
          {
            id: "att-1",
            challengeId: "ch-1",
            status: "active",
            attemptDir: "C:\\Data\\ch-1\\att-1",
            romPath: "C:\\Data\\ch-1\\att-1\\rom.gba",
            romSha256: "def456",
            randomized: true,
            randomizerSeed: "987654321",
            createdAtMs: now,
            updatedAtMs: now,
          },
        );
        expect(created.attempt.attemptNumber).toBe(1);

        const [a2, a3] = yield* Effect.all(
          [
            db.allocateAndInsertAttempt({
              id: "att-2",
              challengeId: "ch-1",
              status: "active",
              attemptDir: "C:\\Data\\ch-1\\att-2",
              romPath: "C:\\Data\\ch-1\\att-2\\rom.gba",
              romSha256: "aaa",
              randomized: false,
              randomizerSeed: null,
              createdAtMs: now + 10,
              updatedAtMs: now + 10,
            }),
            db.allocateAndInsertAttempt({
              id: "att-3",
              challengeId: "ch-1",
              status: "active",
              attemptDir: "C:\\Data\\ch-1\\att-3",
              romPath: "C:\\Data\\ch-1\\att-3\\rom.gba",
              romSha256: "bbb",
              randomized: false,
              randomizerSeed: null,
              createdAtMs: now + 20,
              updatedAtMs: now + 20,
            }),
          ],
          { concurrency: "unbounded" },
        );
        expect([a2.attemptNumber, a3.attemptNumber].toSorted((x, y) => x - y)).toEqual([2, 3]);

        yield* db.recordAttemptCheckpoint({
          id: "cp-1",
          attemptId: "att-1",
          kind: "manual",
          reason: "manual",
          label: "Manual",
          filePath: "C:\\Data\\ch-1\\att-1\\cp-1.state",
          fileSizeBytes: 123_456,
          eventSeq: 0,
          createdAtMs: now + 1000,
        });

        const challenges = yield* db.listChallengesWithAttempts;
        expect(challenges).toHaveLength(1);
        const att1 = challenges[0]?.attempts.find((a) => a.id === "att-1");
        expect(att1?.randomized).toBe(true);
        expect(att1?.latestCheckpointPath).toBe("C:\\Data\\ch-1\\att-1\\cp-1.state");

        const appended = yield* db.appendAttemptEvents("att-1", [
          {
            id: "ev-1",
            source: "auto",
            epoch: 1,
            frame: 120,
            createdAtMs: now + 2000,
            payload: {
              type: "challenge_started",
              trigger: "pokeballs_obtained",
              areaKey: "loc:16",
              areaName: "Route 201",
            },
          },
          {
            id: "ev-2",
            source: "player",
            epoch: null,
            frame: null,
            createdAtMs: now + 2100,
            payload: {
              type: "player_correction",
              action: "set_challenge_started",
              started: true,
            },
          },
        ]);
        expect(appended.map((e) => e.seq)).toEqual([1, 2]);
        const loaded = yield* db.listAttemptEvents("att-1");
        expect(loaded).toHaveLength(2);
        expect(loaded[0]?.payload.type).toBe("challenge_started");
        expect(loaded[1]?.payload.type).toBe("player_correction");

        expect(challenges[0]?.rules.dupesMode).toBe("branch");
        expect(att1?.initialRules.maxLegendariesInParty).toBe(2);

        yield* db.updateChallengeRules(
          "ch-1",
          { ...DEFAULT_RUN_RULES, maxEncounterAttempts: null, maxFossils: 2 },
          now + 3000,
        );
        const updatedCh = yield* db.getChallengeById("ch-1");
        expect(updatedCh?.rules.maxEncounterAttempts).toBeNull();
        expect(updatedCh?.rules.maxFossils).toBe(2);

        yield* db.saveRulePreset({
          id: "preset-1",
          name: "My BW2 Trio",
          rules: { ...DEFAULT_RUN_RULES, dupesMode: "branch", maxLegendariesInParty: 2 },
          createdAtMs: now + 3100,
          updatedAtMs: now + 3100,
        });
        const presets = yield* db.listRulePresets();
        expect(presets).toHaveLength(1);
        expect(presets[0]?.name).toBe("My BW2 Trio");
        expect(presets[0]?.rules.dupesMode).toBe("branch");

        yield* db.deleteRulePreset("preset-1");
        expect(yield* db.listRulePresets()).toHaveLength(0);

        yield* db.saveRandomizerPreset({
          id: "rando-1",
          name: "Platinum Standard Rando",
          settings: {
            ...DEFAULT_RANDOMIZER_SETTINGS,
            wildPokemonMod: "area_mapping",
            wildPokemonRestrictionMod: "similar_strength",
            trainersMod: "random",
            trainersLevelModified: true,
            trainersLevelModifier: 15,
            miscTweaksMask: MISC_TWEAK_BITS.fastestText | MISC_TWEAK_BITS.fasterHpAndExpBars,
          },
          createdAtMs: now + 3150,
          updatedAtMs: now + 3150,
        });
        const randoPresets = yield* db.listRandomizerPresets();
        expect(randoPresets).toHaveLength(1);
        expect(randoPresets[0]?.name).toBe("Platinum Standard Rando");
        expect(randoPresets[0]?.settings.wildPokemonMod).toBe("area_mapping");
        expect(randoPresets[0]?.settings.trainersLevelModifier).toBe(15);

        yield* db.deleteRandomizerPreset("rando-1");
        expect(yield* db.listRandomizerPresets()).toHaveLength(0);

        yield* db.upsertAttemptDebugPokemon("att-1", {
          instanceKey: "deadbeef:00010002:std",
          identityKey: "deadbeef:00010002",
          speciesId: 150,
          speciesName: "MEWTU",
          displayName: "MEWTU",
          createdAtMs: now + 3200,
        });
        const debugMons = yield* db.listAttemptDebugPokemon("att-1");
        expect(debugMons).toHaveLength(1);
        expect(debugMons[0]?.instanceKey).toBe("deadbeef:00010002:std");
        yield* db.deleteAttemptDebugPokemon("att-1", "deadbeef:00010002:std");
        expect(yield* db.listAttemptDebugPokemon("att-1")).toHaveLength(0);

        // Linking a new challenge to a missing sync room must fail atomically without creating orphan rows.
        const orphanExit = yield* Effect.exit(
          db.createChallengeWithFirstAttempt(
            {
              id: "ch-orphan",
              name: "Orphan",
              mode: "soul_link",
              gameId: "firered",
              gameCode: "BPRD",
              system: "gba",
              language: "de",
              baseRomPath: "C:\\ROMs\\firered.gba",
              baseRomSha256: "abc123",
              presetPath: null,
              rules: { ...DEFAULT_RUN_RULES },
              createdAtMs: now,
              updatedAtMs: now,
            },
            {
              id: "att-orphan",
              challengeId: "ch-orphan",
              status: "active",
              attemptDir: "C:\\Data\\ch-orphan\\att-1",
              romPath: "C:\\Data\\ch-orphan\\att-1\\rom.gba",
              romSha256: "abc123",
              randomized: false,
              randomizerSeed: null,
              createdAtMs: now,
              updatedAtMs: now,
            },
            { linkSyncRoomId: "non-existent-room" },
          ),
        );
        expect(Exit.isFailure(orphanExit)).toBe(true);
        expect(yield* db.getChallengeById("ch-orphan")).toBeNull();

        expect(yield* db.getAttemptSteadyRepel("att-1")).toBe("off");
        yield* db.setAttemptSteadyRepel("att-1", "on");
        expect(yield* db.getAttemptSteadyRepel("att-1")).toBe("on");
        yield* db.setAttemptSteadyRepel("att-1", "pending_clear");
        expect(yield* db.getAttemptSteadyRepel("att-1")).toBe("pending_clear");

        yield* db.deleteChallenge("ch-1");
        expect(yield* db.getChallengeById("ch-1")).toBeNull();
        expect(yield* db.listChallengesWithAttempts).toHaveLength(0);
        expect(yield* db.hasBattleStyleSetApplied("att-1")).toBe(false);
        expect(yield* db.getAttemptSteadyRepel("att-1")).toBe("off");
      }).pipe(Effect.provide(TestDbLayer)),
  );

  it.effect("records, lists, restores, and deletes attempt checkpoints cleanly", () =>
    Effect.gen(function* () {
      const db = yield* LockinDb;
      yield* db.initSchema;

      const now = 1_700_000_000_000;
      yield* db.createChallengeWithFirstAttempt(
        {
          id: "ch-cp",
          name: "Checkpoint Test",
          mode: "solo",
          gameId: "firered",
          gameCode: "BPRD",
          system: "gba",
          language: "de",
          baseRomPath: "C:\\ROMs\\firered.gba",
          baseRomSha256: "abc123",
          presetPath: null,
          rules: { ...DEFAULT_RUN_RULES },
          createdAtMs: now,
          updatedAtMs: now,
        },
        {
          id: "att-cp",
          challengeId: "ch-cp",
          status: "active",
          attemptDir: "C:\\Data\\ch-cp\\att-1",
          romPath: "C:\\Data\\ch-cp\\att-1\\rom.gba",
          romSha256: "abc123",
          randomized: false,
          randomizerSeed: null,
          createdAtMs: now,
          updatedAtMs: now,
        },
      );

      yield* db.recordAttemptCheckpoint({
        id: "cp-manual-1",
        attemptId: "att-cp",
        kind: "manual",
        reason: "manual",
        label: "Manual",
        filePath: "C:/Data/ch-cp/att-1/checkpoints/cp-manual-1.state",
        fileSizeBytes: 410_000,
        eventSeq: 1,
        createdAtMs: now + 100,
      });

      const initial = yield* db.listAttemptCheckpoints("att-cp");
      expect(initial).toHaveLength(1);
      expect(initial[0]).toMatchObject({
        id: "cp-manual-1",
        kind: "manual",
        reason: "manual",
        filePath: "C:/Data/ch-cp/att-1/checkpoints/cp-manual-1.state",
        eventSeq: 1,
        isLatest: true,
      });

      yield* db.recordAttemptCheckpoint({
        id: "cp-auto-1",
        attemptId: "att-cp",
        kind: "auto",
        reason: "badge",
        label: "Badge 1",
        filePath: "C:/Data/ch-cp/att-1/checkpoints/auto-1.state",
        fileSizeBytes: 420_000,
        eventSeq: 2,
        createdAtMs: now + 500,
      });
      yield* db.recordAttemptCheckpoint({
        id: "cp-auto-2",
        attemptId: "att-cp",
        kind: "auto",
        reason: "periodic",
        label: "Periodic",
        filePath: "C:/Data/ch-cp/att-1/checkpoints/auto-2.state",
        fileSizeBytes: 421_000,
        eventSeq: 3,
        createdAtMs: now + 1000,
      });

      const list = yield* db.listAttemptCheckpoints("att-cp");
      expect(list.map((c) => [c.id, c.isLatest])).toEqual([
        ["cp-auto-2", true],
        ["cp-auto-1", false],
        ["cp-manual-1", false],
      ]);

      // Restoring an older checkpoint flips isLatest cleanly.
      yield* db.setAttemptLatestCheckpoint(
        "att-cp",
        "C:/Data/ch-cp/att-1/checkpoints/auto-1.state",
        now + 500,
        2,
        now + 1200,
      );
      const afterRestore = yield* db.listAttemptCheckpoints("att-cp");
      expect(afterRestore.map((c) => [c.id, c.isLatest])).toEqual([
        ["cp-auto-2", false],
        ["cp-auto-1", true],
        ["cp-manual-1", false],
      ]);

      yield* db.deleteAttemptCheckpoints("att-cp", ["cp-auto-2"]);
      const afterDelete = yield* db.listAttemptCheckpoints("att-cp");
      expect(afterDelete.map((c) => c.id)).toEqual(["cp-auto-1", "cp-manual-1"]);

      // Atomic delete of active checkpoint promotes the fallback pointer in the same transaction.
      yield* db.deleteAttemptCheckpointWithLatest({
        attemptId: "att-cp",
        checkpointId: "cp-auto-1",
        updateLatest: true,
        nextLatestId: "cp-manual-1",
        nextLatestLabel: "Manual",
        nextLatestPath: "C:/Data/ch-cp/att-1/checkpoints/cp-manual-1.state",
        nextLatestAtMs: now + 100,
        nextLatestEventSeq: 1,
        updatedAtMs: now + 1500,
      });
      const afterAtomicFallback = yield* db.listAttemptCheckpoints("att-cp");
      expect(afterAtomicFallback.map((c) => [c.id, c.isLatest])).toEqual([["cp-manual-1", true]]);
    }).pipe(Effect.provide(TestDbLayer)),
  );

  it.effect(
    "anchors checkpoint event_seq, advances offline corrections, and rewinds atomically & idempotently",
    () =>
      Effect.gen(function* () {
        const db = yield* LockinDb;
        yield* db.initSchema;

        const now = 1_700_000_000_000;
        yield* db.createChallengeWithFirstAttempt(
          {
            id: "ch-rw",
            name: "Rewind DB Test",
            mode: "solo",
            gameId: "firered",
            gameCode: "BPRD",
            system: "gba",
            language: "de",
            baseRomPath: "C:\\ROMs\\firered.gba",
            baseRomSha256: "abc123",
            presetPath: null,
            rules: { ...DEFAULT_RUN_RULES },
            createdAtMs: now,
            updatedAtMs: now,
          },
          {
            id: "att-rw",
            challengeId: "ch-rw",
            status: "active",
            attemptDir: "C:\\Data\\ch-rw\\att-1",
            romPath: "C:\\Data\\ch-rw\\att-1\\rom.gba",
            romSha256: "abc123",
            randomized: false,
            randomizerSeed: null,
            createdAtMs: now,
            updatedAtMs: now,
          },
        );

        // Append 2 events, save checkpoint C1 at eventSeq = 2.
        yield* db.appendAttemptEvents("att-rw", [
          {
            id: "ev-1",
            source: "auto",
            epoch: 1,
            frame: 100,
            createdAtMs: now + 100,
            payload: {
              type: "challenge_started",
              trigger: "pokeballs_obtained",
              areaKey: "frlg:loc:1",
              areaName: "Route 1",
            },
          },
          {
            id: "ev-2",
            source: "auto",
            epoch: 1,
            frame: 200,
            createdAtMs: now + 200,
            payload: {
              type: "badges_updated",
              badgeCount: 1,
              badgesMask: 1,
              areaKey: null,
              areaName: null,
            },
          },
        ]);
        yield* db.recordAttemptCheckpoint({
          id: "cp-1",
          attemptId: "att-rw",
          kind: "manual",
          reason: "manual",
          label: "Badge 1",
          filePath: "C:/cp-1.state",
          fileSizeBytes: 1000,
          eventSeq: 2,
          createdAtMs: now + 250,
        });

        // Offline player correction advances both attempts.latest_checkpoint_event_seq and cp-1.event_seq.
        yield* db.appendAttemptEvents(
          "att-rw",
          [
            {
              id: "ev-3",
              source: "player",
              epoch: null,
              frame: null,
              createdAtMs: now + 300,
              payload: {
                type: "player_correction",
                action: "set_e4_items_used",
                count: 1,
              },
            },
          ],
          { syncCheckpointAnchor: true },
        );
        expect((yield* db.getAttemptById("att-rw"))?.latestCheckpointEventSeq).toBe(3);
        expect((yield* db.getAttemptCheckpointById("att-rw", "cp-1"))?.eventSeq).toBe(3);

        // Live event after checkpoint does not move anchor.
        yield* db.appendAttemptEvents("att-rw", [
          {
            id: "ev-4",
            source: "auto",
            epoch: 2,
            frame: 300,
            createdAtMs: now + 400,
            payload: {
              type: "badges_updated",
              badgeCount: 2,
              badgesMask: 3,
              areaKey: null,
              areaName: null,
            },
          },
        ]);
        expect((yield* db.getAttemptById("att-rw"))?.latestCheckpointEventSeq).toBe(3);

        // Rewind to anchor (3) appends timeline_rewound once; repeating is a no-op.
        const firstRewind = yield* db.rewindAttemptToCheckpoint({
          attemptId: "att-rw",
          reason: "unsaved_exit",
          checkpointId: "cp-1",
          checkpointLabel: "Badge 1",
          targetEventSeq: 3,
          observedServerSeq: 0,
          observedRoomKey: null,
          eventId: "ev-5-rw",
          createdAtMs: now + 500,
        });
        expect(firstRewind.rewoundEvent?.seq).toBe(5);
        expect(firstRewind.discardedEventCount).toBe(1);
        expect(firstRewind.effectiveEvents.map((e) => e.seq)).toEqual([1, 2, 3]);

        const secondRewind = yield* db.rewindAttemptToCheckpoint({
          attemptId: "att-rw",
          reason: "launch_reconcile",
          checkpointId: "cp-1",
          checkpointLabel: "Badge 1",
          targetEventSeq: 3,
          observedServerSeq: 0,
          observedRoomKey: null,
          eventId: "ev-6-noop",
          createdAtMs: now + 600,
        });
        expect(secondRewind.rewoundEvent).toBeNull();
        expect(secondRewind.discardedEventCount).toBe(0);
        expect(yield* db.listAttemptEvents("att-rw")).toHaveLength(5);

        // Deleting the active checkpoint offline rewinds to fallback seq 0 atomically.
        const delRewind = yield* db.deleteAttemptCheckpointWithLatest({
          attemptId: "att-rw",
          checkpointId: "cp-1",
          updateLatest: true,
          nextLatestId: null,
          nextLatestLabel: null,
          nextLatestPath: null,
          nextLatestAtMs: null,
          nextLatestEventSeq: 0,
          updatedAtMs: now + 700,
          rewindOffline: {
            eventId: "ev-6-del-rw",
            observedServerSeq: 0,
            observedRoomKey: null,
          },
        });
        expect(delRewind?.rewoundEvent?.seq).toBe(6);
        expect(delRewind?.effectiveEvents).toEqual([]);
        expect((yield* db.getAttemptById("att-rw"))?.latestCheckpointEventSeq).toBe(0);

        // Reject invalid future targetEventSeq at DB boundary without mutating anchor.
        const badExit = yield* Effect.exit(
          db.rewindAttemptToCheckpoint({
            attemptId: "att-rw",
            reason: "checkpoint_restore",
            checkpointId: null,
            checkpointLabel: null,
            targetEventSeq: 999,
            updateLatestCheckpoint: {
              checkpointPath: "/tmp/bad.state",
              checkpointAtMs: now + 800,
            },
            observedServerSeq: 0,
            observedRoomKey: null,
            eventId: "ev-bad",
            createdAtMs: now + 800,
          }),
        );
        expect(Exit.isFailure(badExit)).toBe(true);
        expect((yield* db.getAttemptById("att-rw"))?.latestCheckpointEventSeq).toBe(0);
      }).pipe(Effect.provide(TestDbLayer)),
  );

  it.effect(
    "upgrades legacy pre-anchor SQLite schemas while preserving existing checkpoint anchors and tracks historical Soul Link binding acks",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqliteClient.SqliteClient;
        const db = yield* LockinDb;
        const now = 1_700_000_000_000;

        // Create legacy pre-patch tables WITHOUT latest_checkpoint_event_seq or event_seq.
        yield* sql`
          CREATE TABLE challenges (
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
            rules_json TEXT NOT NULL,
            created_at_ms INTEGER NOT NULL,
            updated_at_ms INTEGER NOT NULL
          )
        `;
        yield* sql`
          CREATE TABLE attempts (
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
            initial_rules_json TEXT NOT NULL,
            created_at_ms INTEGER NOT NULL,
            updated_at_ms INTEGER NOT NULL,
            UNIQUE(challenge_id, attempt_number)
          )
        `;
        yield* sql`
          CREATE TABLE attempt_events (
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
          CREATE TABLE attempt_checkpoints (
            id TEXT PRIMARY KEY,
            attempt_id TEXT NOT NULL REFERENCES attempts(id) ON DELETE CASCADE,
            kind TEXT NOT NULL,
            reason TEXT NOT NULL,
            label TEXT,
            file_path TEXT NOT NULL,
            file_size_bytes INTEGER NOT NULL,
            created_at_ms INTEGER NOT NULL
          )
        `;

        const rulesJson = JSON.stringify(DEFAULT_RUN_RULES);
        yield* sql`
          INSERT INTO challenges VALUES (
            'ch-legacy', 'Legacy', 'solo', 'pokemon-firered', 'BPRD', 'gba', 'DE',
            '/roms/fr.gba', 'hash-fr', NULL, ${rulesJson}, ${now}, ${now}
          )
        `;
        yield* sql`
          INSERT INTO attempts VALUES (
            'att-saved', 'ch-legacy', 1, 'active', '/tmp/a1', '/tmp/a1/rom.gba', 'hash-fr', 0, NULL,
            '/tmp/a1/cp2.state', ${now + 200}, ${rulesJson}, ${now}, ${now + 200}
          )
        `;
        yield* sql`
          INSERT INTO attempts VALUES (
            'att-unsaved', 'ch-legacy', 2, 'active', '/tmp/a2', '/tmp/a2/rom.gba', 'hash-fr', 0, NULL,
            NULL, NULL, ${rulesJson}, ${now}, ${now}
          )
        `;
        const ev1Json = JSON.stringify({
          type: "challenge_started",
          trigger: "pokeballs_obtained",
          areaKey: null,
          areaName: null,
        });
        const ev2Json = JSON.stringify({
          type: "badges_updated",
          badgeCount: 1,
          badgesMask: 1,
          areaKey: null,
          areaName: null,
        });
        yield* sql`
          INSERT INTO attempt_events VALUES
            ('e1', 'att-saved', 1, 'auto', 'challenge_started', 1, 10, 0, NULL, ${ev1Json}, ${now + 50}),
            ('e2', 'att-saved', 2, 'auto', 'badges_updated', 1, 20, 0, NULL, ${ev2Json}, ${now + 150})
        `;
        yield* sql`
          INSERT INTO attempt_checkpoints VALUES
            ('cp-old', 'att-saved', 'auto', 'periodic', 'Early', '/tmp/a1/cp1.state', 64, ${now + 100}),
            ('cp-cur', 'att-saved', 'manual', 'close', 'Save & Close', '/tmp/a1/cp2.state', 64, ${now + 200})
        `;

        // Running initSchema upgrades existing tables cleanly without wiping history.
        yield* db.initSchema;
        expect((yield* db.getAttemptById("att-saved"))?.latestCheckpointEventSeq).toBe(2);
        expect((yield* db.getAttemptById("att-unsaved"))?.latestCheckpointEventSeq).toBe(0);
        const upgradedCps = yield* db.listAttemptCheckpoints("att-saved");
        expect(upgradedCps.find((c) => c.id === "cp-old")?.eventSeq).toBe(1);
        expect(upgradedCps.find((c) => c.id === "cp-cur")?.eventSeq).toBe(2);

        // Historical Soul Link bindings preserve ack cursors across rebinds in the same run.
        yield* db.upsertSyncRoom({
          room: {
            id: "room-hist",
            challengeId: "ch-legacy",
            serverUrl: "http://127.0.0.1:8787",
            roomCode: "ABCDEF",
            roomName: "Duo",
            hostMemberId: "m-alice",
            phase: "active",
            setup: {
              setupRevision: 1,
              gameId: "pokemon-firered",
              gameLabel: "FireRed",
              preferredRomSha256: null,
              preset: null,
            },
            rules: DEFAULT_RUN_RULES,
            activeRunNumber: 1,
            nextRunVotes: [],
            localMemberId: "m-alice",
            localMemberToken: "tok",
            localDisplayName: "Alice",
            createRequestId: null,
            appliedServerSeq: 0,
            createdAtMs: now,
            updatedAtMs: now,
          },
          members: [],
          bindings: [
            { runNumber: 1, memberId: "m-alice", attemptId: "att-saved", updatedAtMs: now },
          ],
        });
        yield* db.updateSyncBindingAck("room-hist", 1, "m-alice", "att-saved", 2);
        yield* db.applySyncedRoomSnapshotAndEntries({
          roomId: "room-hist",
          bindings: [
            { runNumber: 1, memberId: "m-alice", attemptId: "att-unsaved", updatedAtMs: now + 10 },
          ],
          entries: [],
        });

        const outbox = yield* db.listLocalSyncOutboxBindings("room-hist", "m-alice");
        expect(outbox).toHaveLength(2);
        expect(outbox).toEqual(
          expect.arrayContaining([
            { runNumber: 1, attemptId: "att-saved", ackedClientSeq: 2 },
            { runNumber: 1, attemptId: "att-unsaved", ackedClientSeq: 0 },
          ]),
        );
      }).pipe(Effect.provide(TestDbLayer)),
  );
});
