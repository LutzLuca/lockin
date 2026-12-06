import { SqliteClient } from "@effect/sql-sqlite-node";
import { describe, expect, it } from "@effect/vitest";
import { DEFAULT_RUN_RULES, DEFAULT_SYNC_SERVER_URL } from "@lockin/domain";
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
        createdAtMs: now + 100,
      });

      const initial = yield* db.listAttemptCheckpoints("att-cp");
      expect(initial).toHaveLength(1);
      expect(initial[0]).toMatchObject({
        id: "cp-manual-1",
        kind: "manual",
        reason: "manual",
        filePath: "C:/Data/ch-cp/att-1/checkpoints/cp-manual-1.state",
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
        nextLatestPath: "C:/Data/ch-cp/att-1/checkpoints/cp-manual-1.state",
        nextLatestAtMs: now + 100,
        updatedAtMs: now + 1500,
      });
      const afterAtomicFallback = yield* db.listAttemptCheckpoints("att-cp");
      expect(afterAtomicFallback.map((c) => [c.id, c.isLatest])).toEqual([["cp-manual-1", true]]);
    }).pipe(Effect.provide(TestDbLayer)),
  );
});
