import { createHash } from "node:crypto";
import {
  DEFAULT_RANDOMIZER_SETTINGS,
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

function makeLobbyEnv(supportsAttackBasedTmCompat: boolean): LocalLobbyEnvironment {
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
