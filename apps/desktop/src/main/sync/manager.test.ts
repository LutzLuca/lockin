import { createHash } from "node:crypto";
import {
  DEFAULT_RANDOMIZER_SETTINGS,
  HGSS_PROFILE_IDS,
  MEMORY_PROFILE_META,
  DEFAULT_RUN_RULES,
  MemberLobbyStateSchema,
  encodeBase64Bytes,
  encodeRnqsBytes,
  type RandomizerSettings,
  type RomLibraryEntry,
  type RoomPresetPayload,
} from "@lockin/domain";
import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import type { SyncRoomRecord } from "../db.ts";
import { evaluateLocalLobbyState, type LocalLobbyEnvironment } from "./manager.ts";

const decodeLobbyState = Schema.decodeUnknownSync(MemberLobbyStateSchema);

function makeRoomWithPreset(preset: RoomPresetPayload | null): SyncRoomRecord {
  const now = 1_700_000_000_000;
  return {
    id: "room-1",
    challengeId: null,
    serverUrl: "http://127.0.0.1:8787",
    roomCode: "ABCDEF",
    roomName: "Test Lobby",
    hostMemberId: "mem-host",
    phase: "lobby",
    setup: {
      setupRevision: 2,
      gameId: "platinum",
      gameLabel: "Pokémon Platinum (DE)",
      preferredRomSha256: "a".repeat(64),
      preset,
    },
    rules: DEFAULT_RUN_RULES,
    activeRunNumber: 0,
    nextRunVotes: [],
    localMemberId: "mem-host",
    localMemberToken: "tok-1234567890123456",
    localDisplayName: "Host",
    appliedServerSeq: 0,
    createdAtMs: now,
    updatedAtMs: now,
  };
}

function makeLobbyEnv(
  supportsAttackBasedTmCompat: boolean,
  overrides: Partial<RomLibraryEntry> = {},
): LocalLobbyEnvironment {
  const rom: RomLibraryEntry = {
    id: "rom-plat",
    filePath: "C:\\ROMs\\platinum.nds",
    fileSize: 134_217_728,
    mtimeMs: 1_700_000_000_000,
    sha256: "a".repeat(64),
    system: "nds",
    gameId: "platinum",
    headerTitle: "POKEMON PL",
    gameCode: "CPUD",
    makerCode: "01",
    revision: 0,
    language: "de",
    memoryProfile: "cpud_rev0",
    postPatchCapabilities: { attackBasedTmCompat: supportsAttackBasedTmCompat },
    available: true,
    createdAtMs: 1_700_000_000_000,
    updatedAtMs: 1_700_000_000_000,
    ...overrides,
  };
  return {
    romLibrary: [rom],
    toolStatus: {
      bizhawkOk: true,
      randomizerOk: true,
      javaOk: true,
      javaVersion: "openjdk 21",
    },
  };
}

function makePresetPayload(
  settings: RandomizerSettings = {
    ...DEFAULT_RANDOMIZER_SETTINGS,
    tmsMod: "random",
    tmsHmsCompatibilityMod: "vanilla_by_move",
    fullHMCompat: true,
  },
  postOptions?: Readonly<Record<string, unknown>>,
): RoomPresetPayload {
  const bytes = encodeRnqsBytes(settings);
  return {
    fileName: "duo.rnqs",
    sha256: createHash("sha256").update(bytes).digest("hex"),
    bytesBase64: encodeBase64Bytes(bytes),
    ...(postOptions !== undefined ? { postOptions } : {}),
  };
}

describe("mixed-language Soul Link", () => {
  it("prefers the selected language across Platinum dumps while giving an exact hash priority", () => {
    const room = makeRoomWithPreset(null);
    const env = makeLobbyEnv(true);
    const german = env.romLibrary[0];
    if (!german) throw new Error("Missing German Platinum fixture");
    const english: RomLibraryEntry = {
      ...german,
      id: "rom-plat-en",
      gameCode: "CPUE",
      language: "en",
      memoryProfile: "cpue_rev0",
      filePath: "C:\\ROMs\\platinum-en.nds",
      sha256: "b".repeat(64),
    };
    const select = (preferredRomSha256: string, romLibrary: readonly RomLibraryEntry[]) =>
      evaluateLocalLobbyState(
        {
          ...room,
          setup: { ...room.setup, gameLabel: "Pokémon Platinum (EN)", preferredRomSha256 },
        },
        { ...env, romLibrary },
      );
    const otherDump = "c".repeat(64);
    const result = select(otherDump, [german, english]);
    expect(result.matchedRomPath).toBe(english.filePath);
    expect(result.lobbyState?.matchedRomLabel).toBe("Pokémon Platinum (EN)");
    expect(select(german.sha256, [english, german]).matchedRomPath).toBe(german.filePath);
    expect(select(otherDump, [german]).matchedRomPath).toBe(german.filePath);
  });

  it.each([
    ["bprd_rev0", "bpre_rev0"],
    ["cpud_rev0", "cpue_rev0"],
    ["bped_rev0", "bpee_rev0"],
    ["ired_rev0", "ireo_rev0"],
  ] as const)("advertises %s and %s separately and honors the selected hash", (de, en) => {
    const german = MEMORY_PROFILE_META[de];
    const english = MEMORY_PROFILE_META[en];
    const env = makeLobbyEnv(true, {
      gameId: german.gameId,
      gameCode: german.gameCode,
      system: german.system,
      memoryProfile: de,
    });
    const second = makeLobbyEnv(true, {
      gameId: english.gameId,
      gameCode: english.gameCode,
      system: english.system,
      memoryProfile: en,
      language: "en",
      sha256: "b".repeat(64),
      filePath: "english",
    });
    const room = makeRoomWithPreset(null);
    const result = evaluateLocalLobbyState(
      {
        ...room,
        setup: { ...room.setup, gameId: english.gameId, preferredRomSha256: "b".repeat(64) },
      },
      { ...env, romLibrary: [...env.romLibrary, ...second.romLibrary, ...env.romLibrary] },
    );
    expect(decodeLobbyState(result.lobbyState).availableGames.map((game) => game.sha256)).toEqual([
      "a".repeat(64),
      "b".repeat(64),
    ]);
    expect(result.matchedRomPath).toBe("english");
  });

  it.each([
    ["bprd_rev0", "bpre_rev0"],
    ["cpud_rev0", "cpue_rev0"],
    ["bped_rev0", "bpee_rev0"],
    ["bpee_rev0", "bped_rev0"],
    ["bpre_rev0", "bprd_rev0"],
    ["cpue_rev0", "cpud_rev0"],
    ["ired_rev0", "ireo_rev0"],
    ["ireo_rev0", "ired_rev0"],
  ] as const)("allows a %s host to pair with %s", (host, local) => {
    const room = makeRoomWithPreset(null);
    const target = MEMORY_PROFILE_META[host];
    const build = MEMORY_PROFILE_META[local];
    const language = build.gameCode.endsWith("D") ? "de" : "en";
    const env = makeLobbyEnv(true, {
      gameId: build.gameId,
      system: build.system,
      gameCode: build.gameCode,
      language,
      memoryProfile: local,
      sha256: "b".repeat(64),
      filePath: build.gameCode + "." + build.system,
    });
    const result = evaluateLocalLobbyState(
      { ...room, setup: { ...room.setup, gameId: target.gameId, gameLabel: target.displayName } },
      env,
    );
    expect(result.lobbyState?.readiness).toBe("ready");
    expect(result.lobbyState?.matchedRomLabel).toContain("(" + language.toUpperCase() + ")");
    expect(result.matchedRomPath).toBe(build.gameCode + "." + build.system);
  });
});

describe("evaluateLocalLobbyState randomizer post-option validation", () => {
  it("reports ready when ROM supports attack-based TM compat and preset is valid", () => {
    const preset = makePresetPayload(undefined, { tmCompatByVanillaLearnset: true });
    const result = evaluateLocalLobbyState(makeRoomWithPreset(preset), makeLobbyEnv(true));
    expect(result.lobbyState?.readiness).toBe("ready");
    expect(result.lobbyState?.missingToolsReason).toBeNull();
  });

  it("blocks readiness when matched ROM build lacks attack-based TM compat capability", () => {
    const preset = makePresetPayload(undefined, { tmCompatByVanillaLearnset: true });
    const result = evaluateLocalLobbyState(makeRoomWithPreset(preset), makeLobbyEnv(false));
    expect(result.lobbyState?.readiness).toBe("missing_tools");
    expect(result.lobbyState?.missingToolsReason).toMatch(/not supported for this ROM build/i);
  });

  it("blocks readiness when effective settings are invalid (tmsMod unchanged + attack-based TM compat)", () => {
    const preset = makePresetPayload(
      {
        ...DEFAULT_RANDOMIZER_SETTINGS,
        tmsMod: "unchanged",
        tmsHmsCompatibilityMod: "unchanged",
      },
      { tmCompatByVanillaLearnset: true },
    );
    const result = evaluateLocalLobbyState(makeRoomWithPreset(preset), makeLobbyEnv(true));
    expect(result.lobbyState?.readiness).toBe("missing_tools");
    expect(result.lobbyState?.missingToolsReason).toMatch(/TM moves to be set to Random/i);
  });

  it("bounds missingToolsReason to 240 chars so oversized unknown postOptions keys remain schema-valid", () => {
    const hugeKey = `future_${"x".repeat(320)}`;
    const preset = makePresetPayload(undefined, { [hugeKey]: true });
    const result = evaluateLocalLobbyState(makeRoomWithPreset(preset), makeLobbyEnv(true));
    expect(result.lobbyState?.readiness).toBe("missing_tools");
    expect(result.lobbyState?.missingToolsReason?.length).toBeLessThanOrEqual(240);
    expect(() => decodeLobbyState(result.lobbyState)).not.toThrow();
  });
});

it.each(HGSS_PROFILE_IDS)(
  "accepts all four HGSS host builds with a local %s cartridge",
  (memoryProfile) => {
    const local = MEMORY_PROFILE_META[memoryProfile];
    const environment = makeLobbyEnv(true);
    const base = environment.romLibrary[0];
    if (!base) throw new Error("Missing lobby fixture");
    const filePath = local.gameCode + ".nds";
    const rom: RomLibraryEntry = {
      ...base,
      filePath,
      gameId: local.gameId,
      gameCode: local.gameCode,
      language: local.gameCode.endsWith("D") ? "de" : "en",
      memoryProfile,
      sha256: "b".repeat(64),
    };
    const room = makeRoomWithPreset(
      makePresetPayload(undefined, { tmCompatByVanillaLearnset: true }),
    );
    for (const host of HGSS_PROFILE_IDS) {
      const { gameId, displayName } = MEMORY_PROFILE_META[host];
      const result = evaluateLocalLobbyState(
        { ...room, setup: { ...room.setup, gameId, gameLabel: displayName } },
        { ...environment, romLibrary: [rom] },
      );
      expect(result.lobbyState?.readiness, host).toBe("ready");
      expect(result.matchedRomPath).toBe(filePath);
    }
  },
);
