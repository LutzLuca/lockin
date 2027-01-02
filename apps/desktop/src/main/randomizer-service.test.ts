import { createHash } from "node:crypto";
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
import { Effect, Exit } from "effect";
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
    detectJavaVersion: () => Effect.succeed("openjdk 21"),
    runRandomizer: (spec: RandomizeSpec) => mockRunRandomizer(spec),
  };
});

import { BPRD_REV0_LAYOUT, FRLG_MAX_INTERNAL_SPECIES } from "./gen3/frlg-profile.ts";
import { readBit } from "./tm-compat-core.ts";
import { LockinService } from "./service.ts";

function createPatchableFireRedRom(tm01MoveId = 144): Buffer {
  const nationalDexTable = 0x10000;
  const tmHmMovesTable = 0x12000;
  const levelUpDataBase = 0x260000;
  const rom = Buffer.alloc(levelUpDataBase + (FRLG_MAX_INTERNAL_SPECIES + 1) * 8);
  const writePtr = (at: number, to: number): void => {
    rom.writeUInt32LE(0x08000000 + to, at);
  };
  rom.write("POKEMON FIRE", 0xa0, "ascii");
  rom.write("BPRD", 0xac, "ascii");
  rom.write("01", 0xb0, "ascii");
  rom[0xbc] = 0;
  let sum = 0;
  for (let i = 0xa0; i <= 0xbc; i++) sum += rom[i] ?? 0;
  rom[0xbd] = -(sum + 0x19) & 0xff;
  rom.writeUInt32LE(4, 0x100);
  rom.writeUInt32LE(5, 0x104);
  writePtr(BPRD_REV0_LAYOUT.pointerOffsets.nationalDex, nationalDexTable);
  writePtr(BPRD_REV0_LAYOUT.pointerOffsets.tmHmMoves, tmHmMovesTable);
  for (let internal = 1; internal <= 251; internal++) {
    rom.writeUInt16LE(internal, nationalDexTable + (internal - 1) * 2);
  }
  for (let internal = 252; internal <= 276; internal++) {
    rom.writeUInt16LE(387 + (internal - 252), nationalDexTable + (internal - 1) * 2);
  }
  for (let i = 0; i < 135; i++) {
    rom.writeUInt16LE(252 + i, nationalDexTable + (277 + i - 1) * 2);
  }
  for (let i = 0; i < 50; i++) {
    rom.writeUInt16LE(i === 0 ? tm01MoveId : i + 1, tmHmMovesTable + i * 2);
  }
  const hms = [15, 19, 57, 70, 148, 249, 127, 291];
  for (let i = 0; i < 8; i++) {
    rom.writeUInt16LE(hms[i] ?? 15, tmHmMovesTable + (50 + i) * 2);
  }
  for (let internal = 0; internal <= FRLG_MAX_INTERNAL_SPECIES; internal++) {
    const dataOffset = levelUpDataBase + internal * 8;
    writePtr(BPRD_REV0_LAYOUT.tableOffsets.levelUpLearnsets + internal * 4, dataOffset);
    rom.writeUInt16LE((1 << 9) | 33, dataOffset);
    rom.writeUInt16LE(0xffff, dataOffset + 2);
  }
  return rom;
}

function createFakeEmeraldRom(): Uint8Array {
  const romBytes = new Uint8Array(0xc0);
  const title = "POKEMON EMER";
  const code = "BPEE";
  romBytes[0xbc] = 1; // Only rev 0 supports the patcher.
  for (let i = 0; i < title.length; i++) romBytes[0xa0 + i] = title.charCodeAt(i);
  for (let i = 0; i < code.length; i++) romBytes[0xac + i] = code.charCodeAt(i);
  romBytes[0xb0] = "0".charCodeAt(0);
  romBytes[0xb1] = "1".charCodeAt(0);
  let sum = 0;
  for (let i = 0xa0; i <= 0xbc; i++) sum += romBytes[i] ?? 0;
  romBytes[0xbd] = -(sum + 0x19) & 0xff;
  return romBytes;
}

const CACHED_PATCHABLE_FIRERED_TM144_ROM = createPatchableFireRedRom(144); // TM01 = Transform
const CACHED_PATCHABLE_FIRERED_TM99_ROM = createPatchableFireRedRom(99);
const CACHED_FAKE_EMERALD_ROM = createFakeEmeraldRom();

function createUnpatchedTmBugFireRedRom(): Buffer {
  const rom = Buffer.from(CACHED_PATCHABLE_FIRERED_TM144_ROM);
  // Simulate PokeRandoZX setting TM01=1 on Charizard (6) (slot-based bug).
  rom[BPRD_REV0_LAYOUT.tableOffsets.tmHmCompat + 6 * 8] = 0x01;
  return rom;
}

const TM_COMPAT_SETTINGS: RandomizerSettings = {
  ...DEFAULT_RANDOMIZER_SETTINGS,
  tmsMod: "random",
  tmsHmsCompatibilityMod: "vanilla_by_move",
  fullHMCompat: true,
};

async function initTmCompatService(dataDir: string) {
  const svc = new LockinService(dataDir);
  await svc.init();
  const jarPath = join(dataDir, "PokeRandoZX.jar");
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
    overlayMode: "auto",
    autoCheckpointEnabled: true,
    autoCheckpointIntervalMinutes: 5,
    autoCheckpointOnMilestones: true,
    autoCheckpointMaxCount: 5,
  });
  return svc;
}

function mockStagedTmRandomizer(unpatchedRom: Buffer) {
  mockRunRandomizer.mockImplementation((spec) =>
    Effect.promise(async () => {
      const stagedRomPath = `${spec.outputRomPath}.staged`;
      const stagedLogPath = spec.saveLog === false ? null : `${spec.outputRomPath}.log.staged`;
      await writeFile(stagedRomPath, unpatchedRom);
      if (stagedLogPath) {
        await writeFile(stagedLogPath, "Random Seed: 424242\n", "utf8");
      }
      if (spec.postProcessRom) {
        await spec.postProcessRom({ stagedRomPath, stagedLogPath });
      }
      await copyFile(stagedRomPath, spec.outputRomPath);
      await rm(stagedRomPath, { force: true });
      let finalLogPath: string | null = null;
      if (stagedLogPath) {
        finalLogPath = `${spec.outputRomPath}.log`;
        await copyFile(stagedLogPath, finalLogPath);
        await rm(stagedLogPath, { force: true });
      }
      return {
        outputRomPath: spec.outputRomPath,
        logPath: finalLogPath,
        seed: finalLogPath ? "424242" : null,
      };
    }),
  );
}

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
        overlayMode: "auto",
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
        overlayMode: "auto",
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
        overlayMode: "auto",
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

  it("rejects attack-based TM compat on unsupported ROM builds before launching randomizer", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "lockin-rando-tm-unsup-"));
    const svc = await initTmCompatService(dataDir);
    try {
      const emeraldPath = join(dataDir, "emerald.gba");
      await writeFile(emeraldPath, CACHED_FAKE_EMERALD_ROM);
      await expect(
        svc.createChallenge({
          name: "Unsupported Emerald",
          mode: "solo",
          romPath: emeraldPath,
          presetPath: null,
          randomizerSettings: TM_COMPAT_SETTINGS,
          randomizeFirstAttempt: true,
          rules: DEFAULT_RUN_RULES,
        }),
      ).rejects.toThrow(/not supported for this ROM build/i);
      expect(mockRunRandomizer).toHaveBeenCalledTimes(0);
    } finally {
      await svc.dispose();
      await rm(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  });

  it("persists tmCompatByMove on vanilla-first challenge and patches Run #2 with updated SHA-256 and log summary", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "lockin-rando-tm-run2-"));
    const svc = await initTmCompatService(dataDir);
    try {
      const romPath = join(dataDir, "firered.gba");
      await writeFile(romPath, CACHED_PATCHABLE_FIRERED_TM144_ROM);
      mockStagedTmRandomizer(createUnpatchedTmBugFireRedRom());

      const vanillaFirst = await svc.createChallenge({
        name: "Vanilla First FireRed",
        mode: "solo",
        romPath,
        presetPath: null,
        randomizerSettings: TM_COMPAT_SETTINGS,
        randomizeFirstAttempt: false,
        rules: DEFAULT_RUN_RULES,
      });
      expect(vanillaFirst.challenge.tmCompatByMove).toBe(true);
      expect(vanillaFirst.attempt.randomized).toBe(false);
      expect(mockRunRandomizer).toHaveBeenCalledTimes(0);

      const run2 = await svc.createAttempt(vanillaFirst.challenge.id, true);
      expect(run2.randomized).toBe(true);
      expect(mockRunRandomizer).toHaveBeenCalledTimes(1);

      const patchedBytes = await readFile(run2.romPath);
      const actualPatchedSha = createHash("sha256").update(patchedBytes).digest("hex");
      expect(run2.romSha256).toBe(actualPatchedSha);
      expect(run2.romSha256).not.toBe(vanillaFirst.challenge.baseRomSha256);
      const charizardCompat = patchedBytes.subarray(
        BPRD_REV0_LAYOUT.tableOffsets.tmHmCompat + 6 * 8,
        BPRD_REV0_LAYOUT.tableOffsets.tmHmCompat + 6 * 8 + 8,
      );
      const dittoCompat = patchedBytes.subarray(
        BPRD_REV0_LAYOUT.tableOffsets.tmHmCompat + 132 * 8,
        BPRD_REV0_LAYOUT.tableOffsets.tmHmCompat + 132 * 8 + 8,
      );
      expect(readBit(charizardCompat, 0)).toBe(false); // Charizard cannot learn Transform TM01
      expect(readBit(dittoCompat, 0)).toBe(true); // Ditto can learn Transform TM01
      expect(readBit(charizardCompat, 50)).toBe(true); // fullHMCompat HM01
      expect(readBit(dittoCompat, 52)).toBe(true); // fullHMCompat Surf

      const logContent = await readFile(`${run2.romPath}.log`, "utf8");
      expect(logContent).toContain("Lockin Post-Patch: Attack-Based TM Compatibility");
    } finally {
      await svc.dispose();
      await rm(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  });

  it("suppresses randomizer log in Race Mode while still running TM compat post-patching", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "lockin-rando-tm-race-"));
    const svc = await initTmCompatService(dataDir);
    try {
      const romPath = join(dataDir, "firered.gba");
      await writeFile(romPath, CACHED_PATCHABLE_FIRERED_TM144_ROM);
      mockStagedTmRandomizer(createUnpatchedTmBugFireRedRom());

      const raceChallenge = await svc.createChallenge({
        name: "Race TM Patch",
        mode: "solo",
        romPath,
        presetPath: null,
        randomizerSettings: {
          ...TM_COMPAT_SETTINGS,
          wildPokemonMod: "random",
          raceMode: true,
        },
        randomizeFirstAttempt: true,
        rules: DEFAULT_RUN_RULES,
      });
      const raceFiles = await readdir(raceChallenge.attempt.attemptDir);
      expect(raceFiles.some((f) => f.endsWith(".log"))).toBe(false);
    } finally {
      await svc.dispose();
      await rm(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  });

  it("rejects TM compat post-patching if base ROM changes mid-randomization", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "lockin-rando-tm-tamper-"));
    const svc = await initTmCompatService(dataDir);
    try {
      const romPath = join(dataDir, "firered.gba");
      await writeFile(romPath, CACHED_PATCHABLE_FIRERED_TM144_ROM);
      const unpatchedRom = createUnpatchedTmBugFireRedRom();

      mockRunRandomizer.mockImplementationOnce((spec) =>
        Effect.promise(async () => {
          const stagedRomPath = `${spec.outputRomPath}.staged`;
          await writeFile(stagedRomPath, unpatchedRom);
          // Mutate base ROM bytes while "Java" runs.
          await writeFile(romPath, CACHED_PATCHABLE_FIRERED_TM99_ROM);
          if (spec.postProcessRom) {
            await spec.postProcessRom({ stagedRomPath, stagedLogPath: null });
          }
          await copyFile(stagedRomPath, spec.outputRomPath);
          return { outputRomPath: spec.outputRomPath, logPath: null, seed: "TAMPER" };
        }),
      );
      await expect(
        svc.createChallenge({
          name: "Tampered Base",
          mode: "solo",
          romPath,
          presetPath: null,
          randomizerSettings: TM_COMPAT_SETTINGS,
          randomizeFirstAttempt: true,
          rules: DEFAULT_RUN_RULES,
        }),
      ).rejects.toThrow(/changed during randomization/i);
    } finally {
      await svc.dispose();
      await rm(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  });

  it("cleans up .staging directory in production runRandomizer when execution fails", async () => {
    const actualRandomizer = await vi.importActual<typeof RandomizerModule>("./randomizer.ts");
    const workDir = await mkdtemp(join(tmpdir(), "lockin-rando-staging-"));
    try {
      const inputRom = join(workDir, "base.gba");
      const outputRom = join(workDir, "out", "game.gba");
      await writeFile(inputRom, "FAKE-ROM-BYTES");

      const exit = await Effect.runPromiseExit(
        actualRandomizer.runRandomizer({
          javaPath: process.execPath,
          randomizerJarPath: join(workDir, "missing.jar"),
          inputRomPath: inputRom,
          outputRomPath: outputRom,
          presetPath: join(workDir, "preset.rnqs"),
          saveLog: false,
        }),
      );
      expect(Exit.isFailure(exit)).toBe(true);
      const outEntries = await readdir(join(workDir, "out")).catch(() => []);
      expect(outEntries).not.toContain(".staging");
      expect(outEntries).not.toContain("game.gba");
    } finally {
      await rm(workDir, { recursive: true, force: true });
    }
  });
});
