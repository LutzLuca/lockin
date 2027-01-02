import {
  ALL_LEAGUE_TRAINER_SPRITE_SLUGS,
  EMPTY_ROM_POST_PATCH_CAPABILITIES,
  EMPTY_SESSION_CAPABILITIES,
  LEAGUE_SPECS_BY_GAME,
  MEMORY_PROFILE_IDS,
  MEMORY_PROFILE_META,
} from "@lockin/domain";
import { describe, expect, it } from "vitest";
import {
  BIZHAWK_BRIDGE_PROFILES,
  BizHawkSession,
  classifyLuaErrorCode,
  createIdleSessionStatus,
} from "./bizhawk.ts";
import {
  PROFILE_POLICIES,
  PROFILE_REGISTRY,
  buildProfileKnownAreas,
  detectMemoryProfile,
  formatSupportedGamesForCapability,
  getAreaKeyNamespace,
  getGameBossMilestones,
  getGameRomPatchAdapter,
  getRomPostPatchCapabilities,
  getSessionCapabilities,
  isE4GauntletActive,
  isHealingBerryItem,
  isTrackableLocationId,
  isTrackableLocationIdForPrefix,
  resolveProfileAreaName,
} from "./game-profile.ts";
import { cryptDsPokemon, DS_BLOCK_POSITIONS } from "./nds-pokemon.ts";
import { pcBoxRegionName } from "./safe-ram.ts";
import { parseTrainerSpriteUrl } from "./sprite-cache.ts";

describe("game profile registration and policies", () => {
  it.each([
    ["bpre_rev0", "bprd_rev0", "RED", 4],
    ["cpue_rev0", "cpud_rev0", "DAWN", 12],
  ] as const)(
    "keeps %s capabilities and English spawn data without a ROM catalog",
    (id, sibling, name, origin) => {
      expect(getSessionCapabilities(id)).toEqual(getSessionCapabilities(sibling));
      expect(getRomPostPatchCapabilities(id).attackBasedTmCompat).toBe(true);
      expect(getGameBossMilestones(id)).toEqual(getGameBossMilestones(sibling));
      expect(getAreaKeyNamespace(id)).toBe(getAreaKeyNamespace(sibling));
      const adapter = PROFILE_REGISTRY[id].pokemon;
      if (!adapter) throw new Error("Missing Pokémon adapter");
      const trainer = adapter.decodeTrainerInfo(new Uint8Array(28).fill(0xff));
      expect(trainer.otName).toBe(name);
      const { bytes, decoded } = adapter.encodeBoxedSpawn({
        input: { speciesId: 25, level: 5 },
        trainer,
        profile: null,
      });
      expect(decoded.originGameId).toBe(origin);
      if (id === "bpre_rev0") {
        expect(bytes[0x12]).toBe(2);
        expect(decoded.metLocationName).toBe("Fateful encounter");
      } else {
        const raw = Buffer.from(bytes);
        const positions = DS_BLOCK_POSITIONS[((raw.readUInt32LE(0) >>> 13) & 31) % 24];
        if (!positions) throw new Error("Missing DS block order");
        const plain = cryptDsPokemon(raw.subarray(8), raw.readUInt16LE(6));
        expect(plain[positions[0] * 32 + 15]).toBe(2);
      }
    },
  );

  it("shares Kanto rules and capabilities but preserves the selected build without ROM metadata", () => {
    expect(getAreaKeyNamespace("bpgd_rev0")).toBe("frlg");
    expect(getGameBossMilestones("bpgd_rev0")).toEqual(getGameBossMilestones("bprd_rev0"));
    expect(getSessionCapabilities("bpgd_rev0")).toEqual(getSessionCapabilities("bprd_rev0"));
    const spawn = {
      input: { speciesId: 25, level: 5 },
      trainer: { otName: "ASH", otGender: 0, tid: 1, sid: 2 },
      profile: null,
    } as const;
    expect(PROFILE_REGISTRY.bpgd_rev0.pokemon?.encodeBoxedSpawn(spawn).decoded.originGameId).toBe(
      5,
    );
    expect(PROFILE_REGISTRY.bprd_rev0.pokemon?.encodeBoxedSpawn(spawn).decoded.originGameId).toBe(
      4,
    );
    expect(PROFILE_REGISTRY.bped_rev0.pokemon?.encodeBoxedSpawn(spawn).decoded.originGameId).toBe(
      3,
    );
    expect(PROFILE_REGISTRY.bped_rev0.pokemon?.encodeBoxedSpawn(spawn).bytes[0x12]).toBe(5);
    const english = PROFILE_REGISTRY.bpee_rev0.pokemon?.encodeBoxedSpawn({
      ...spawn,
      input: { ...spawn.input, heldItemId: 376 },
    });
    expect(english?.decoded).toMatchObject({
      heldItemId: 376,
      metLocationName: "Fateful encounter",
    });
    expect(english?.bytes[0x12]).toBe(2);
    expect(english?.decoded.originGameId).toBe(3);
    expect(PROFILE_REGISTRY.bped_rev0.bag?.starterRareCandyQty).toBe(99);
    expect(getAreaKeyNamespace("bped_rev0")).toBe("hoenn");
    expect(isTrackableLocationId(0, "bped_rev0")).toBe(true);
    expect(isTrackableLocationId(0x57, "bped_rev0")).toBe(false);
    expect(isTrackableLocationId(0x58, "bped_rev0")).toBe(false);
    expect(isTrackableLocationId(0xc5, "bped_rev0")).toBe(true);
    expect(isE4GauntletActive("bped_rev0", 1 << 9)).toBe(true);
    expect(isE4GauntletActive("bped_rev0", (1 << 9) | (1 << 13))).toBe(false);
    const hoennAreas = buildProfileKnownAreas({
      profileId: "bped_rev0",
      locations: ["WURZELHEIM", "ROSALSTADT"],
    });
    expect(hoennAreas).toEqual([
      { areaKey: "hoenn:loc:0", areaName: "WURZELHEIM" },
      { areaKey: "hoenn:loc:1", areaName: "ROSALSTADT" },
    ]);
  });

  it.each([
    ["bpee_rev0", "bped_rev0", "0x08085E05", "0x08085E21"],
    ["ireo_rev0", "ired_rev0", "0x021410F4", "0x02141034"],
  ] as const)(
    "shares %s gameplay policies while isolating the bridge layout",
    (en, de, enPointer, dePointer) => {
      expect(getSessionCapabilities(en)).toEqual(getSessionCapabilities(de));
      expect(getRomPostPatchCapabilities(en)).toEqual({ attackBasedTmCompat: true });
      expect(getGameBossMilestones(en)).toEqual(getGameBossMilestones(de));
      expect(getAreaKeyNamespace(en)).toBe(getAreaKeyNamespace(de));
      const { luaSource } = BIZHAWK_BRIDGE_PROFILES[en];
      expect(luaSource).toContain(en);
      expect(luaSource).toContain(enPointer);
      expect(luaSource).not.toContain(dePointer);
      expect(luaSource).not.toContain(de);
      expect(BIZHAWK_BRIDGE_PROFILES[de].luaSource).toContain(dePointer);
    },
  );

  it("registers every MemoryProfileId across metadata, policies, runtime, bridge, and milestones", () => {
    for (const id of MEMORY_PROFILE_IDS) {
      const meta = MEMORY_PROFILE_META[id];
      expect(meta.id).toBe(id);
      expect(
        detectMemoryProfile({
          system: meta.system,
          gameId: meta.gameId,
          headerTitle: meta.displayName,
          gameCode: meta.gameCode,
          makerCode: "01",
          revision: meta.revision,
          language: meta.gameCode.endsWith("D") ? "de" : "en",
          sizeBytes: 1024,
        }),
      ).toBe(id);

      expect(PROFILE_POLICIES[id]).toBeDefined();
      const entry = PROFILE_REGISTRY[id];
      expect(entry.id).toBe(id);
      expect(getSessionCapabilities(id).catchOdds, id).toBe(true);
      expect(Array.isArray(getGameBossMilestones(id))).toBe(true);

      // Every writable PC box advertised by a Pokemon adapter must have a safe-RAM transport region.
      if (entry.pokemon) {
        for (let boxIdx = 0; boxIdx < entry.pokemon.boxCount; boxIdx++) {
          expect(pcBoxRegionName(boxIdx)).toBe(`pc_box_${boxIdx}`);
        }
      }

      const bridge = BIZHAWK_BRIDGE_PROFILES[id];
      expect(bridge.luaSource.length).toBeGreaterThan(0);
      expect(classifyLuaErrorCode(`${bridge.errorPrefix}: sample`)).toBe(bridge.errorCode);
    }

    // Profiles sharing an area-key namespace must agree on trackable location bounds.
    const byNamespace = new Map<string, (locId: number) => boolean>();
    for (const id of MEMORY_PROFILE_IDS) {
      const policy = PROFILE_POLICIES[id];
      const prefix = policy.areaKeyNamespace ? `${policy.areaKeyNamespace}:loc:` : "loc:";
      const prev = byNamespace.get(prefix);
      if (prev) {
        for (const probe of [0, 1, 0x57, 0x58, 0xc4, 0xc5, 1999, 2000]) {
          expect(policy.isTrackableLocationId(probe)).toBe(prev(probe));
        }
      } else {
        byNamespace.set(prefix, policy.isTrackableLocationId);
      }
    }

    expect(getGameBossMilestones("cpud_rev0").length).toBeGreaterThan(0);
    expect(getGameBossMilestones("bprd_rev0").length).toBeGreaterThan(0);
    expect(classifyLuaErrorCode("Unexpected socket error")).toBe("bridge_error");
    expect(detectMemoryProfile(null)).toBeNull();
  });

  it("enables Black 2 ROM patching and all live editors", () => {
    const header = {
      ...MEMORY_PROFILE_META.ired_rev0,
      headerTitle: "POKEMON B2",
      makerCode: "01",
      language: "de",
      sizeBytes: 536870912,
    } as const;
    expect(detectMemoryProfile({ ...header, revision: 1 })).toBeNull();
    expect(detectMemoryProfile({ ...header, gameCode: "IREO" })).toBe("ireo_rev0");
    expect(getSessionCapabilities("ired_rev0")).toEqual({
      bagEditor: true,
      pokemonEditor: true,
      autoBattleStyle: true,
      catchOdds: true,
      steadyRepel: true,
    });
    expect(getRomPostPatchCapabilities("ired_rev0")).toEqual({ attackBasedTmCompat: true });
    expect(formatSupportedGamesForCapability("bagEditor")).toContain("IRED");
    expect(getAreaKeyNamespace("ired_rev0")).toBe("b2w2");
    expect(getGameBossMilestones("ired_rev0")[0]?.id).toBe("b2_rival_ranch");
    expect(isE4GauntletActive("ired_rev0", 8)).toBe(true);
    expect(isE4GauntletActive("ired_rev0", 31)).toBe(false);
  });

  it("derives trainer sprite allowlist directly from domain league definitions", () => {
    expect(ALL_LEAGUE_TRAINER_SPRITE_SLUGS.length).toBeGreaterThan(0);
    for (const spec of Object.values(LEAGUE_SPECS_BY_GAME)) {
      for (const trainer of spec.trainers) {
        expect(parseTrainerSpriteUrl(`lockin-sprite://trainer/${trainer.trainerSlug}.png`)).toBe(
          trainer.trainerSlug,
        );
      }
    }
  });

  it("preserves persisted area-key namespaces, trackable location bounds, and area resolution", () => {
    expect(getAreaKeyNamespace("cpud_rev0")).toBeNull();
    expect(getAreaKeyNamespace("bprd_rev0")).toBe("frlg");
    expect(getAreaKeyNamespace(null)).toBeNull();

    // Platinum trackable range: 1..1999
    expect(isTrackableLocationId(0, "cpud_rev0")).toBe(false);
    expect(isTrackableLocationId(42, "cpud_rev0")).toBe(true);
    expect(isTrackableLocationId(2000, "cpud_rev0")).toBe(false);

    // FireRed trackable range: 0x58..0xC4 inclusive
    expect(isTrackableLocationId(0x57, "bprd_rev0")).toBe(false);
    expect(isTrackableLocationId(0x58, "bprd_rev0")).toBe(true);
    expect(isTrackableLocationId(0xc4, "bprd_rev0")).toBe(true);
    expect(isTrackableLocationId(0xc5, "bprd_rev0")).toBe(false);

    expect(isTrackableLocationIdForPrefix(0x58, "frlg:loc:", () => false)).toBe(true);
    expect(isTrackableLocationIdForPrefix(0x57, "frlg:loc:", () => true)).toBe(false);
    expect(isTrackableLocationIdForPrefix(42, "loc:", () => false)).toBe(true);
    expect(isTrackableLocationIdForPrefix(42, "custom:loc:", (id) => id === 42)).toBe(true);

    const ptLocations = ["", "Zweiblattdorf", "-", "Route 201"];
    expect(
      resolveProfileAreaName({ profileId: "cpud_rev0", locations: ptLocations }, "loc:3"),
    ).toBe("Route 201");
    expect(
      resolveProfileAreaName({ profileId: "cpud_rev0", locations: ptLocations }, "frlg:loc:3"),
    ).toBeNull();
    expect(buildProfileKnownAreas({ profileId: "cpud_rev0", locations: ptLocations })).toEqual([
      { areaKey: "loc:1", areaName: "Zweiblattdorf" },
      { areaKey: "loc:3", areaName: "Route 201" },
    ]);

    const frLocations = Array.from({ length: 0x59 }, () => "");
    frLocations[0x58] = "ALABASTIA";
    expect(
      resolveProfileAreaName({ profileId: "bprd_rev0", locations: frLocations }, "frlg:loc:88"),
    ).toBe("ALABASTIA");
  });

  it("checks per-game healing berry bounds and Elite Four gauntlet bits accurately", () => {
    expect(isHealingBerryItem(132, "bprd_rev0")).toBe(false);
    expect(isHealingBerryItem(133, "bprd_rev0")).toBe(true);
    expect(isHealingBerryItem(147, "bprd_rev0")).toBe(true);
    expect(isHealingBerryItem(148, "bprd_rev0")).toBe(false);

    expect(isHealingBerryItem(148, "cpud_rev0")).toBe(false);
    expect(isHealingBerryItem(149, "cpud_rev0")).toBe(true);
    expect(isHealingBerryItem(163, "cpud_rev0")).toBe(true);
    expect(isHealingBerryItem(164, "cpud_rev0")).toBe(false);
    expect(isHealingBerryItem(155, null)).toBe(false);

    // Platinum: Aaron (bit 14) beaten and Cynthia (bit 18) not beaten
    expect(isE4GauntletActive("cpud_rev0", 1 << 14)).toBe(true);
    expect(isE4GauntletActive("cpud_rev0", (1 << 14) | (1 << 18))).toBe(false);
    expect(isE4GauntletActive("cpud_rev0", 0)).toBe(false);
    expect(isE4GauntletActive("cpud_rev0", null)).toBe(false);

    // FireRed: Lorelei (bit 7) beaten and Champion (bit 11) not beaten
    expect(isE4GauntletActive("bprd_rev0", 1 << 7)).toBe(true);
    expect(isE4GauntletActive("bprd_rev0", (1 << 7) | (1 << 11))).toBe(false);
    expect(isE4GauntletActive(null, 1 << 7)).toBe(false);
  });

  it("derives session capabilities from registered adapters and suppresses unsupported Repel", async () => {
    expect(getSessionCapabilities(null)).toEqual(EMPTY_SESSION_CAPABILITIES);
    expect(createIdleSessionStatus().capabilities).toEqual(EMPTY_SESSION_CAPABILITIES);
    expect(getSessionCapabilities("cpud_rev0")).toEqual({
      catchOdds: true,
      bagEditor: true,
      pokemonEditor: true,
      steadyRepel: true,
      autoBattleStyle: true,
    });
    expect(getRomPostPatchCapabilities(null)).toEqual(EMPTY_ROM_POST_PATCH_CAPABILITIES);
    expect(getRomPostPatchCapabilities("cpud_rev0")).toEqual({ attackBasedTmCompat: true });
    expect(getRomPostPatchCapabilities("bprd_rev0")).toEqual({ attackBasedTmCompat: true });
    expect(getGameRomPatchAdapter("cpud_rev0")).not.toBeNull();
    expect(getGameRomPatchAdapter("bprd_rev0")).not.toBeNull();
    expect(getGameRomPatchAdapter(null)).toBeNull();
    expect(formatSupportedGamesForCapability("bagEditor")).toContain("CPUD rev 0");
    expect(formatSupportedGamesForCapability("bagEditor")).toContain("BPRD rev 0");

    // Read-only / unsupported Repel capability must not arm persisted Steady Repel on launch.
    const readOnlySession = new BizHawkSession({
      bizhawkExePath: "C:\\fake\\EmuHawk.exe",
      dataDir: "C:\\fake\\data",
      challengeId: "ch-1",
      attemptId: "att-1",
      attemptDir: "C:\\fake\\attempt",
      romPath: "C:\\fake\\game.nds",
      restoreCheckpointPath: null,
      memoryProfile: "cpud_rev0",
      capabilities: {
        ...EMPTY_SESSION_CAPABILITIES,
        bagEditor: true,
      },
      initialSteadyRepelMode: "on",
      onStatusChange: () => undefined,
      onCheckpointSaved: async () => undefined,
    });

    expect(readOnlySession.status.capabilities).toEqual({
      bagEditor: true,
      pokemonEditor: false,
      steadyRepel: false,
      autoBattleStyle: false,
      catchOdds: false,
    });
    expect(readOnlySession.status.steadyRepel).toEqual({
      enabled: false,
      pending: false,
      reason: null,
    });
    await expect(readOnlySession.setSteadyRepel(true)).rejects.toThrow(/unavailable/i);
  });
});
