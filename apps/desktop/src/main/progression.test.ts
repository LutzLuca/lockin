import {
  HGSS_PROFILE_IDS,
  MEMORY_PROFILE_META,
  hasWildEncounterAreaKey,
  resolveLiveLevelCapView,
} from "@lockin/domain";
import { existsSync } from "node:fs";
import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { getGameBossMilestones, PROFILE_REGISTRY, type GameRomProfile } from "./game-profile.ts";
import {
  BPGD_REV0_LAYOUT,
  BPRD_REV0_LAYOUT,
  BPRE_REV0_LAYOUT,
  loadFrlgRomProfile,
} from "./gen3/frlg-profile.ts";
import { FRLG_BOSS_MILESTONES } from "./gen3/progression.ts";
import {
  CPUD_REV0_LAYOUT,
  CPUE_REV0_LAYOUT,
  loadPlatinumRomProfile,
} from "./gen4/platinum-profile.ts";
import { loadHgssRomProfile } from "./gen4/hgss-profile.ts";
import { HGSS_BOSS_MILESTONES, PLATINUM_BOSS_MILESTONES } from "./gen4/progression.ts";
import { IRED_REV0_LAYOUT, loadBlack2RomProfile } from "./gen5/black2-profile.ts";
import { BLACK2_BOSS_MILESTONES } from "./gen5/progression.ts";

const LOCAL_FR_ROM = process.env["LOCKIN_TEST_FIRERED_ROM"] ?? "";
const LOCAL_PT_ROM = process.env["LOCKIN_TEST_PLATINUM_ROM"] ?? "";
const LOCAL_B2_ROM = process.env["LOCKIN_TEST_BLACK2_ROM"] ?? "";

const nextBlack2Cap = (
  badges: number,
  bossProgressMask: number,
  scope: "all_major" | "gyms_and_league" = "all_major",
) =>
  resolveLiveLevelCapView({
    milestones: BLACK2_BOSS_MILESTONES,
    progress: { badges, bossProgressMask },
    scope,
    override: null,
    rule: { kind: "flat", offset: 0 },
    ruleSource: "local",
    party: [],
    inBattle: false,
  });

describe("Boss milestone tables & ROM trainer ace level extraction", () => {
  it("defines unique milestone IDs and completion predicates per game", () => {
    for (const { milestones } of Object.values(PROFILE_REGISTRY)) {
      const ids = new Set<string>();
      const completions = new Set<string>();
      for (const item of milestones) {
        expect(ids.has(item.id)).toBe(false);
        ids.add(item.id);
        const compKey = `${item.completion.kind}:${item.completion.bit}`;
        expect(completions.has(compKey)).toBe(false);
        completions.add(compKey);
        expect(item.aceLevel).toBeGreaterThanOrEqual(5);
        expect(item.trainerIds.length).toBeGreaterThan(0);
      }
    }
    expect(FRLG_BOSS_MILESTONES).toHaveLength(21);
    expect(FRLG_BOSS_MILESTONES.find((m) => m.id === "fr_rival_route22_early")?.optional).toBe(
      true,
    );
    expect(PLATINUM_BOSS_MILESTONES).toHaveLength(27);
    expect(BLACK2_BOSS_MILESTONES).toHaveLength(27);
  });

  it("uses Black 2 story flags only for all-major caps and keeps the League independent", () => {
    expect(nextBlack2Cap(0, 0)).toMatchObject({ milestoneId: "b2_rival_ranch", capLevel: 8 });
    const ranch = 1 << 6;
    expect(nextBlack2Cap(0, ranch)).toMatchObject({ milestoneId: "b2_cheren", capLevel: 13 });
    expect(nextBlack2Cap(0, 0, "gyms_and_league").milestoneId).toBe("b2_cheren");
    expect(nextBlack2Cap(7, ranch)).toMatchObject({
      milestoneId: "b2_colress_route4",
      capLevel: 24,
      clampedFromPriorBoss: true,
    });
    expect(nextBlack2Cap(7, ranch, "gyms_and_league").milestoneId).toBe("b2_elesa");
    const story = (1 << 20) - ranch;
    expect(nextBlack2Cap(255, story | 15).milestoneId).toBe("b2_iris");
    expect(nextBlack2Cap(255, story | 31).allMilestonesCleared).toBe(true);
  });

  it.effect(
    "matches Black 2 Normal Mode ace levels against the real IRED rev 0 ROM when present",
    () =>
      Effect.gen(function* () {
        if (!LOCAL_B2_ROM || !existsSync(LOCAL_B2_ROM)) return;
        const profile = yield* loadBlack2RomProfile(LOCAL_B2_ROM, IRED_REV0_LAYOUT);
        for (const spec of BLACK2_BOSS_MILESTONES) {
          const romMax = Math.max(
            ...spec.trainerIds.map((id) => profile.trainerMaxLevels[id] ?? 0),
          );
          expect(romMax, spec.id).toBe(spec.aceLevel);
        }
      }),
  );

  it("applies randomized ROM trainerMaxLevels overrides while falling back cleanly to vanilla levels", () => {
    const trainerMaxLevels = Array.from({ length: 500 }, () => 0);
    // Simulate PokeRandoZX +20% trainer level boost on Brock (414) and Rival Cerulean (332..334).
    trainerMaxLevels[414] = 17;
    trainerMaxLevels[332] = 21;
    trainerMaxLevels[333] = 22;
    trainerMaxLevels[334] = 21;

    const fakeProfile: GameRomProfile = {
      profileId: "bprd_rev0",
      gameCode: "BPRD",
      revision: 0,
      speciesNames: [],
      abilities: [],
      items: [],
      moves: [],
      movePps: [],
      tmHmMoves: [],
      locations: [],
      speciesPrimaryTypes: [],
      speciesBaseStats: [],
      speciesGrowthRates: [],
      speciesAbilities: [],
      speciesGenderRatios: [],
      speciesBaseFriendship: [],
      trainerMaxLevels,
    };

    const resolved = getGameBossMilestones("bprd_rev0", fakeProfile);
    expect(resolved.find((m) => m.id === "fr_brock")?.aceLevel).toBe(17);
    expect(resolved.find((m) => m.id === "fr_rival_cerulean")?.aceLevel).toBe(22);
    // Trainer not populated in fakeProfile falls back to vanilla Misty Lv 21.
    expect(resolved.find((m) => m.id === "fr_misty")?.aceLevel).toBe(21);
  });

  for (const [layout, path] of [
    [BPRD_REV0_LAYOUT, LOCAL_FR_ROM],
    [BPRE_REV0_LAYOUT, process.env["LOCKIN_TEST_BPRE_ROM"] ?? ""],
    [BPGD_REV0_LAYOUT, process.env["LOCKIN_TEST_LEAFGREEN_ROM"] ?? ""],
  ] as const) {
    it.effect(
      `matches every boss ace level against the real ${layout.gameCode} rev 0 ROM when present`,
      () =>
        Effect.gen(function* () {
          if (!path || !existsSync(path)) return;
          const profile = yield* loadFrlgRomProfile(path, layout);
          expect(profile.trainerMaxLevels.length).toBe(743);
          if (layout.gameCode === "BPRE") {
            expect(profile.speciesNames[252]).toBe("TREECKO");
            expect(profile.moves[354]).toBe("PSYCHO BOOST");
            expect(profile.items[68]).toBe("RARE CANDY");
            expect(profile.locations[profile.mapLocations[0x300] ?? -1]).toBe("PALLET TOWN");
            expect(profile.tmHmMoves).toHaveLength(58);
            expect(profile.tmHmMoves[0]).toBe(264);
            expect(profile.tmHmMoves[57]).toBe(291);
          }
          for (const spec of FRLG_BOSS_MILESTONES) {
            const romMax = Math.max(
              ...spec.trainerIds.map((id) => profile.trainerMaxLevels[id] ?? 0),
            );
            expect(romMax, `${layout.gameCode} ${spec.id}`).toBe(spec.aceLevel);
          }
        }),
    );
  }

  for (const id of HGSS_PROFILE_IDS) {
    const { gameCode, gameId } = MEMORY_PROFILE_META[id];
    const path = process.env["LOCKIN_TEST_" + gameCode + "_ROM"];
    if (!path) continue;
    it.effect(
      "extracts localized text, encounters and all boss levels from " + gameCode + " rev 0",
      () =>
        Effect.gen(function* () {
          const profile = yield* loadHgssRomProfile(path, id);
          const german = gameCode.endsWith("D");
          expect(profile.speciesNames[152]).toBe(german ? "ENDIVIE" : "CHIKORITA");
          expect(profile.trainerNames[20]).toBe(german ? "Falk" : "Falkner");
          expect(profile.items[494]).toBe(german ? "Köderball" : "Lure Ball");
          expect(profile.locations[126]).toBe(german ? "Neuborkia" : "New Bark Town");
          expect(profile.mapSections).toHaveLength(540);
          expect(profile.mapSections[33]).toBe(177);
          expect(profile.mapSections[403]).toBe(121);
          expect(profile.mapSections[10]).toBe(150);
          expect(profile.wildSpeciesByMap[10]).toContain(gameId === "heartgold" ? 10 : 13);
          expect(profile.contestSpecies).toContain(123);
          expect(profile.headbuttSpeciesByMap.flat()).toContain(214);
          const wildSections = new Set(
            profile.mapSections.filter(
              (_, header) =>
                (profile.wildSpeciesByMap[header]?.length ?? 0) > 0 ||
                (profile.headbuttSpeciesByMap[header]?.length ?? 0) > 0,
            ),
          );
          for (const section of new Set(profile.mapSections)) {
            const key = "hgss:loc:" + section;
            expect(hasWildEncounterAreaKey(key), key).toBe(wildSections.has(section));
          }
          expect(profile.speciesWeights[152]).toBe(64);
          expect(profile.speciesCatchRates[152]).toBe(45);
          expect(profile.tmHmMoves.slice(0, 4)).toEqual([264, 337, 352, 347]);
          expect(profile.tmHmMoves[96]).toBe(250);
          expect(profile.trainerMaxLevels).toHaveLength(738);
          for (const spec of HGSS_BOSS_MILESTONES) {
            expect(
              Math.max(...spec.trainerIds.map((trainer) => profile.trainerMaxLevels[trainer] ?? 0)),
              spec.id,
            ).toBe(spec.aceLevel);
          }
        }),
      { timeout: 30000 },
    );
  }
  for (const [layout, path] of [
    [CPUD_REV0_LAYOUT, LOCAL_PT_ROM],
    [CPUE_REV0_LAYOUT, process.env["LOCKIN_TEST_CPUE_ROM"] ?? ""],
  ] as const) {
    it.effect(
      `matches every boss ace level against the real ${layout.gameCode} rev 0 ROM when present`,
      () =>
        Effect.gen(function* () {
          if (!path || !existsSync(path)) return;
          const profile = yield* loadPlatinumRomProfile(path, layout);
          expect(profile.profileId).toBe(layout.profileId);
          expect(profile.gameCode).toBe(layout.gameCode);
          if (layout.gameCode === "CPUE") {
            expect(profile.saveDataPointer).toBe(0x021c0794);
            expect(profile.fieldSystemPointer).toBe(0x021c07dc);
            expect(profile.speciesNames[493]).toBe("ARCEUS");
            expect(profile.moves[467]).toBe("Shadow Force");
            expect(profile.items[50]).toBe("Rare Candy");
            expect(profile.locations[1]).toBe("Twinleaf Town");
            expect(profile.tmHmMoves).toHaveLength(100);
            expect(profile.tmHmMoves[0]).toBe(264);
            expect(profile.tmHmMoves[99]).toBe(431);
          }
          expect(profile.trainerMaxLevels.length).toBeGreaterThan(920);
          for (const spec of PLATINUM_BOSS_MILESTONES) {
            const romMax = Math.max(
              ...spec.trainerIds.map((id) => profile.trainerMaxLevels[id] ?? 0),
            );
            expect(romMax, `Platinum ${spec.id}`).toBe(spec.aceLevel);
          }
        }),
    );
  }
});
