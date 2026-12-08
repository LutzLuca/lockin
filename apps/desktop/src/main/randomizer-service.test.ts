import { copyFile, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  DEFAULT_RANDOMIZER_SETTINGS,
  DEFAULT_RUN_RULES,
  DEFAULT_SYNC_SERVER_URL,
  decodeRnqsBytes,
  encodeRnqsBytes,
  type RandomizerSettings,
} from "@lockin/domain";
import { Effect } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import type * as RandomizerModule from "./randomizer.ts";
import { RandomizerError, type RandomizeSpec } from "./randomizer.ts";

const mockRunRandomizer = vi.fn<
  (spec: RandomizeSpec) => Effect.Effect<
    {
      readonly outputRomPath: string;
      readonly logPath: string | null;
      readonly seed: string | null;
    },
    RandomizerError
  >
>();

vi.mock("./randomizer.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof RandomizerModule>();
  return {
    ...actual,
    runRandomizer: (spec: RandomizeSpec) => mockRunRandomizer(spec),
  };
});

import { LockinService } from "./service.ts";

function createFakeFireRedRom(): Uint8Array {
  const romBytes = new Uint8Array(0xc0);
  const title = "POKEMON FIRE";
  const code = "BPRD";
  for (let i = 0; i < title.length; i++) romBytes[0xa0 + i] = title.charCodeAt(i);
  for (let i = 0; i < code.length; i++) romBytes[0xac + i] = code.charCodeAt(i);
  romBytes[0xb0] = "0".charCodeAt(0);
  romBytes[0xb1] = "1".charCodeAt(0);
  let sum = 0;
  for (let i = 0xa0; i <= 0xbc; i++) sum += romBytes[i] ?? 0;
  romBytes[0xbd] = -(sum + 0x19) & 0xff;
  return romBytes;
}

describe("LockinService randomizer profile generation, reuse, and validation", () => {
  afterEach(() => {
    mockRunRandomizer.mockReset();
  });

  it("generates a managed .rnqs file from settings, reuses it across attempts, and respects Race Mode saveLog=false", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "lockin-rando-svc-"));
    const svc = new LockinService(dataDir);
    try {
      await svc.init();
      const romPath = join(dataDir, "firered.gba");
      const jarPath = join(dataDir, "PokeRandoZX.jar");
      await writeFile(romPath, createFakeFireRedRom());
      await writeFile(jarPath, "fake-jar");
      await svc.saveSettings({
        bizhawkPath: null,
        randomizerJarPath: jarPath,
        javaPath: "java",
        syncServerUrl: DEFAULT_SYNC_SERVER_URL,
        hideUnseenTrainerPokemon: true,
        showStatusEffects: false,
        showAbilitiesAndItems: false,
        spriteStyle: "gen5-animated",
        autoCheckpointEnabled: true,
        autoCheckpointIntervalMinutes: 5,
        autoCheckpointOnMilestones: true,
        autoCheckpointMaxCount: 5,
      });

      let callNum = 0;
      mockRunRandomizer.mockImplementation((spec) =>
        Effect.promise(async () => {
          callNum++;
          await copyFile(spec.inputRomPath, spec.outputRomPath);
          return {
            outputRomPath: spec.outputRomPath,
            logPath: spec.saveLog === false ? null : `${spec.outputRomPath}.log`,
            seed: spec.saveLog === false ? null : `SEED-${callNum}`,
          };
        }),
      );

      const settings: RandomizerSettings = {
        ...DEFAULT_RANDOMIZER_SETTINGS,
        wildPokemonMod: "area_mapping",
        wildPokemonRestrictionMod: "similar_strength",
        trainersMod: "random",
      };

      const created = await svc.createChallenge({
        name: "FireRed Rando",
        mode: "solo",
        romPath,
        presetPath: null,
        randomizerSettings: settings,
        randomizeFirstAttempt: true,
        rules: DEFAULT_RUN_RULES,
      });

      expect(created.challenge.presetPath).toBe(
        join(dataDir, "challenges", created.challenge.id, "preset.rnqs"),
      );
      expect(created.attempt.randomized).toBe(true);
      expect(created.attempt.randomizerSeed).toBe("SEED-1");
      expect(mockRunRandomizer).toHaveBeenCalledTimes(1);
      expect(mockRunRandomizer.mock.calls[0]?.[0].saveLog).toBe(true);

      const writtenPresetBytes = new Uint8Array(await readFile(created.challenge.presetPath ?? ""));
      expect(decodeRnqsBytes(writtenPresetBytes).settings).toEqual(settings);

      // Run #2 reuses the exact same managed preset.rnqs and gets a fresh seed.
      const run2 = await svc.createAttempt(created.challenge.id, true);
      expect(run2.randomized).toBe(true);
      expect(run2.randomizerSeed).toBe("SEED-2");
      expect(mockRunRandomizer).toHaveBeenCalledTimes(2);
      expect(mockRunRandomizer.mock.calls[1]?.[0].presetPath).toBe(created.challenge.presetPath);

      // Race Mode suppresses spoiler log saving (saveLog: false).
      const raceSettings: RandomizerSettings = {
        ...settings,
        raceMode: true,
      };
      const raceCreated = await svc.createChallenge({
        name: "FireRed Race",
        mode: "solo",
        romPath,
        presetPath: null,
        randomizerSettings: raceSettings,
        randomizeFirstAttempt: true,
        rules: DEFAULT_RUN_RULES,
      });
      expect(mockRunRandomizer).toHaveBeenCalledTimes(3);
      expect(mockRunRandomizer.mock.calls[2]?.[0].saveLog).toBe(false);
      expect(raceCreated.attempt.randomizerSeed).toBeNull();
    } finally {
      await svc.dispose();
      await rm(dataDir, { recursive: true, force: true });
    }
  });

  it("copies external .rnqs files into managed challenge storage so moving the source does not break Run #2", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "lockin-rando-copy-"));
    const svc = new LockinService(dataDir);
    try {
      await svc.init();
      const romPath = join(dataDir, "firered.gba");
      const jarPath = join(dataDir, "PokeRandoZX.jar");
      const externalPreset = join(dataDir, "external.rnqs");
      await writeFile(romPath, createFakeFireRedRom());
      await writeFile(jarPath, "fake-jar");
      await writeFile(
        externalPreset,
        encodeRnqsBytes({
          ...DEFAULT_RANDOMIZER_SETTINGS,
          startersMod: "completely_random",
        }),
      );
      await svc.saveSettings({
        bizhawkPath: null,
        randomizerJarPath: jarPath,
        javaPath: "java",
        syncServerUrl: DEFAULT_SYNC_SERVER_URL,
        hideUnseenTrainerPokemon: true,
        showStatusEffects: false,
        showAbilitiesAndItems: false,
        spriteStyle: "gen5-animated",
        autoCheckpointEnabled: true,
        autoCheckpointIntervalMinutes: 5,
        autoCheckpointOnMilestones: true,
        autoCheckpointMaxCount: 5,
      });

      mockRunRandomizer.mockImplementation((spec) =>
        Effect.promise(async () => {
          await copyFile(spec.inputRomPath, spec.outputRomPath);
          return { outputRomPath: spec.outputRomPath, logPath: null, seed: "EXT-SEED" };
        }),
      );

      const created = await svc.createChallenge({
        name: "External File Run",
        mode: "solo",
        romPath,
        presetPath: externalPreset,
        randomizeFirstAttempt: true,
        rules: DEFAULT_RUN_RULES,
      });

      expect(created.challenge.presetPath).not.toBe(externalPreset);
      await rm(externalPreset);

      const run2 = await svc.createAttempt(created.challenge.id, true);
      expect(run2.randomized).toBe(true);
    } finally {
      await svc.dispose();
      await rm(dataDir, { recursive: true, force: true });
    }
  });

  it("validates target-game compatibility and cleans up challengeDir on randomizer failure", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "lockin-rando-cleanup-"));
    const svc = new LockinService(dataDir);
    try {
      await svc.init();
      const romPath = join(dataDir, "firered.gba");
      const jarPath = join(dataDir, "PokeRandoZX.jar");
      await writeFile(romPath, createFakeFireRedRom());
      await writeFile(jarPath, "fake-jar");
      await svc.saveSettings({
        bizhawkPath: null,
        randomizerJarPath: jarPath,
        javaPath: "java",
        syncServerUrl: DEFAULT_SYNC_SERVER_URL,
        hideUnseenTrainerPokemon: true,
        showStatusEffects: false,
        showAbilitiesAndItems: false,
        spriteStyle: "gen5-animated",
        autoCheckpointEnabled: true,
        autoCheckpointIntervalMinutes: 5,
        autoCheckpointOnMilestones: true,
        autoCheckpointMaxCount: 5,
      });

      // Gen 4-only pool rejected for FireRed (Gen 3) before touching disk.
      const gen4Only: RandomizerSettings = {
        ...DEFAULT_RANDOMIZER_SETTINGS,
        limitPokemon: true,
        genRestrictions: {
          allowGen1: false,
          allowGen2: false,
          allowGen3: false,
          allowGen4: true,
          allowGen5: false,
          allowGen6: false,
          allowGen7: false,
          allowEvolutionaryRelatives: false,
        },
      };
      await expect(
        svc.createChallenge({
          name: "Bad Pool",
          mode: "solo",
          romPath,
          presetPath: null,
          randomizerSettings: gen4Only,
          randomizeFirstAttempt: true,
          rules: DEFAULT_RUN_RULES,
        }),
      ).rejects.toThrow(/Gen 1-3/);

      // Mutually exclusive inputs rejected.
      await expect(
        svc.createChallenge({
          name: "Both Preset Sources",
          mode: "solo",
          romPath,
          presetPath: join(dataDir, "some.rnqs"),
          randomizerSettings: DEFAULT_RANDOMIZER_SETTINGS,
          randomizeFirstAttempt: false,
          rules: DEFAULT_RUN_RULES,
        }),
      ).rejects.toThrow(/not both/i);

      // Post-write randomizer failure cleans up the entire challengeDir including preset.rnqs.
      mockRunRandomizer.mockImplementation(() =>
        Effect.fail(new RandomizerError({ message: "Simulated Java crash" })),
      );
      await expect(
        svc.createChallenge({
          name: "Failing Rando",
          mode: "solo",
          romPath,
          presetPath: null,
          randomizerSettings: { ...DEFAULT_RANDOMIZER_SETTINGS, wildPokemonMod: "random" },
          randomizeFirstAttempt: true,
          rules: DEFAULT_RUN_RULES,
        }),
      ).rejects.toThrow(/Simulated Java crash/);

      expect(await svc.listChallenges()).toHaveLength(0);
      const challengeDirs = await readdir(join(dataDir, "challenges")).catch(() => []);
      expect(challengeDirs).toEqual([]);
    } finally {
      await svc.dispose();
      await rm(dataDir, { recursive: true, force: true });
    }
  });
});
