import { existsSync } from "node:fs";
import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { getGameBossMilestones, type GameRomProfile } from "./game-profile.ts";
import { loadFireRedRomProfile } from "./gen3/firered-profile.ts";
import { FIRERED_BOSS_MILESTONES } from "./gen3/progression.ts";
import { loadPlatinumRomProfile } from "./gen4/platinum-profile.ts";
import { PLATINUM_BOSS_MILESTONES } from "./gen4/progression.ts";

const LOCAL_FR_ROM =
  "C:\\Users\\LutzL\\Desktop\\Pokemon\\ROMs\\Originals\\FireRed-DE\\1678 - Pokemon Feuerrote (G)(Rising Sun).gba";
const LOCAL_PT_ROM =
  "C:\\Users\\LutzL\\Desktop\\Pokemon\\ROMs\\Originals\\Platinum-DE\\3783 - Pokemon - Platin Edition (DE)(PYRiDiA).nds";

describe("Boss milestone tables & ROM trainer ace level extraction", () => {
  it("defines unique milestone IDs and completion predicates for FireRed and Platinum", () => {
    for (const table of [FIRERED_BOSS_MILESTONES, PLATINUM_BOSS_MILESTONES]) {
      const ids = new Set<string>();
      const completions = new Set<string>();
      for (const item of table) {
        expect(ids.has(item.id)).toBe(false);
        ids.add(item.id);
        const compKey = `${item.completion.kind}:${item.completion.bit}`;
        expect(completions.has(compKey)).toBe(false);
        completions.add(compKey);
        expect(item.aceLevel).toBeGreaterThanOrEqual(5);
        expect(item.trainerIds.length).toBeGreaterThan(0);
      }
    }
    expect(FIRERED_BOSS_MILESTONES).toHaveLength(21);
    expect(FIRERED_BOSS_MILESTONES.find((m) => m.id === "fr_rival_route22_early")?.optional).toBe(
      true,
    );
    expect(PLATINUM_BOSS_MILESTONES).toHaveLength(27);
  });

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

  it.effect(
    "matches every FireRed boss ace level against the real BPRD rev 0 ROM when present",
    () =>
      Effect.gen(function* () {
        if (!existsSync(LOCAL_FR_ROM)) return;
        const profile = yield* loadFireRedRomProfile(LOCAL_FR_ROM);
        expect(profile.trainerMaxLevels.length).toBe(743);
        for (const spec of FIRERED_BOSS_MILESTONES) {
          const romMax = Math.max(
            ...spec.trainerIds.map((id) => profile.trainerMaxLevels[id] ?? 0),
          );
          expect(romMax, `FireRed ${spec.id}`).toBe(spec.aceLevel);
        }
      }),
  );

  it.effect(
    "matches every Platinum boss ace level against the real CPUD rev 0 ROM when present",
    () =>
      Effect.gen(function* () {
        if (!existsSync(LOCAL_PT_ROM)) return;
        const profile = yield* loadPlatinumRomProfile(LOCAL_PT_ROM);
        expect(profile.trainerMaxLevels.length).toBeGreaterThan(920);
        for (const spec of PLATINUM_BOSS_MILESTONES) {
          const romMax = Math.max(
            ...spec.trainerIds.map((id) => profile.trainerMaxLevels[id] ?? 0),
          );
          expect(romMax, `Platinum ${spec.id}`).toBe(spec.aceLevel);
        }
      }),
  );
});
