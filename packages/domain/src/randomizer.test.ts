import { describe, expect, it } from "vitest";
import {
  DEFAULT_RANDOMIZER_SETTINGS,
  MISC_TWEAK_BITS,
  RNQS_ENCODE_VERSION,
  countCategoryChanges,
  decodeBase64Bytes,
  decodeRnqsBytes,
  decodeRnqsFromBase64,
  decodeRnqsString,
  encodeBase64Bytes,
  encodeRnqsBytes,
  encodeRnqsString,
  formatRandomizerSummaryParts,
  isRandomizerSettingsModified,
  toggleMiscTweak,
  type RandomizerSettings,
} from "./randomizer.ts";

describe("PokeRandoZX .rnqs codec", () => {
  it("round-trips default settings losslessly", () => {
    const bytes = encodeRnqsBytes(DEFAULT_RANDOMIZER_SETTINGS);
    const decoded = decodeRnqsBytes(bytes);

    expect(decoded.version).toBe(RNQS_ENCODE_VERSION);
    expect(decoded.settings).toEqual(DEFAULT_RANDOMIZER_SETTINGS);
    expect(isRandomizerSettingsModified(decoded.settings)).toBe(false);
    expect(formatRandomizerSummaryParts(decoded.settings)).toEqual([]);
  });

  it("round-trips a heavily customized settings profile across all 51 bytes", () => {
    const custom: RandomizerSettings = {
      ...DEFAULT_RANDOMIZER_SETTINGS,
      limitPokemon: true,
      genRestrictions: {
        allowGen1: true,
        allowGen2: false,
        allowGen3: true,
        allowGen4: true,
        allowGen5: false,
        allowGen6: false,
        allowGen7: false,
        allowEvolutionaryRelatives: true,
      },
      raceMode: true,
      banIrregularAltFormes: true,

      baseStatisticsMod: "random",
      baseStatsFollowEvolutions: true,
      baseStatsFollowMegaEvolutions: true,
      assignEvoStatsRandomly: true,
      updateBaseStats: true,
      updateBaseStatsToGeneration: 7,
      standardizeExpCurves: true,
      selectedExpCurve: "medium_slow",
      expCurveMod: "strong_legendaries",

      typesMod: "random_follow_evolutions",
      typesFollowMegaEvolutions: true,
      dualTypeOnly: true,

      abilitiesMod: "randomize",
      allowWonderGuard: true,
      abilitiesFollowEvolutions: true,
      abilitiesFollowMegaEvolutions: true,
      banTrappingAbilities: true,
      banNegativeAbilities: true,
      banBadAbilities: true,
      weighDuplicateAbilitiesTogether: true,
      ensureTwoAbilities: true,

      evolutionsMod: "random",
      evosSimilarStrength: true,
      evosSameTyping: true,
      evosMaxThreeStages: true,
      evosForceChange: true,
      evosAllowAltFormes: true,
      changeImpossibleEvolutions: true,
      makeEvolutionsEasier: true,
      removeTimeBasedEvolutions: true,

      startersMod: "custom",
      customStarters: [0, 4, 390],
      allowStarterAltFormes: true,
      randomizeStartersHeldItems: true,
      banBadRandomStarterHeldItems: true,

      staticPokemonMod: "similar_strength",
      limitMainGameLegendaries: true,
      limit600: true,
      allowStaticAltFormes: true,
      swapStaticMegaEvos: true,
      staticLevelModified: true,
      staticLevelModifier: -12,
      correctStaticMusic: true,

      inGameTradesMod: "randomize_given_and_requested",
      randomizeInGameTradesNicknames: true,
      randomizeInGameTradesOTs: true,
      randomizeInGameTradesIVs: true,
      randomizeInGameTradesItems: true,

      randomizeMovePowers: true,
      randomizeMoveAccuracies: true,
      randomizeMovePPs: true,
      randomizeMoveTypes: true,
      randomizeMoveCategory: true,
      updateMoves: true,
      updateMovesToGeneration: 8,
      updateMovesLegacy: true,

      movesetsMod: "random_prefer_same_type",
      startWithGuaranteedMoves: true,
      guaranteedMoveCount: 4,
      reorderDamagingMoves: true,
      movesetsForceGoodDamaging: true,
      movesetsGoodDamagingPercent: 65,
      blockBrokenMovesetMoves: true,
      evolutionMovesForAll: true,

      trainersMod: "type_themed_elite4_gyms",
      rivalCarriesStarterThroughout: true,
      trainersUsePokemonOfSimilarStrength: true,
      trainersMatchTypingDistribution: true,
      trainersBlockLegendaries: false,
      trainersBlockEarlyWonderGuard: false,
      randomizeTrainerNames: true,
      randomizeTrainerClassNames: true,
      trainersForceFullyEvolved: true,
      trainersForceFullyEvolvedLevel: 38,
      trainersLevelModified: true,
      trainersLevelModifier: 24,
      eliteFourUniquePokemonNumber: 2,
      allowTrainerAlternateFormes: true,
      swapTrainerMegaEvos: true,
      additionalBossTrainerPokemon: 2,
      additionalImportantTrainerPokemon: 1,
      additionalRegularTrainerPokemon: 3,
      randomizeHeldItemsForBossTrainerPokemon: true,
      randomizeHeldItemsForImportantTrainerPokemon: true,
      randomizeHeldItemsForRegularTrainerPokemon: true,
      consumableItemsOnlyForTrainerPokemon: true,
      sensibleItemsOnlyForTrainerPokemon: true,
      highestLevelOnlyGetsItemsForTrainerPokemon: true,
      doubleBattleMode: true,
      shinyChance: true,
      betterTrainerMovesets: true,

      wildPokemonMod: "area_mapping",
      wildPokemonRestrictionMod: "similar_strength",
      useTimeBasedEncounters: true,
      blockWildLegendaries: false,
      useMinimumCatchRate: true,
      minimumCatchRateLevel: 5,
      randomizeWildPokemonHeldItems: true,
      banBadRandomWildPokemonHeldItems: true,
      balanceShakingGrass: true,
      wildLevelsModified: true,
      wildLevelModifier: -50,
      allowWildAltFormes: true,

      totemPokemonMod: "similar_strength",
      allyPokemonMod: "random",
      auraMod: "same_strength",
      randomizeTotemHeldItems: true,
      totemLevelsModified: true,
      totemLevelModifier: 50,
      allowTotemAltFormes: true,

      tmsMod: "random",
      tmsHmsCompatibilityMod: "random_prefer_type",
      tmLevelUpMoveSanity: true,
      keepFieldMoveTMs: true,
      fullHMCompat: true,
      tmsForceGoodDamaging: true,
      tmsGoodDamagingPercent: 75,
      blockBrokenTMMoves: true,
      tmsFollowEvolutions: true,

      moveTutorMovesMod: "random",
      moveTutorsCompatibilityMod: "full",
      tutorLevelUpMoveSanity: true,
      keepFieldMoveTutors: true,
      tutorsForceGoodDamaging: true,
      tutorsGoodDamagingPercent: 40,
      blockBrokenTutorMoves: true,
      tutorFollowEvolutions: true,

      fieldItemsMod: "random_even",
      banBadRandomFieldItems: true,

      shopItemsMod: "random",
      banBadRandomShopItems: true,
      banRegularShopItems: true,
      banOPShopItems: true,
      balanceShopPrices: true,
      guaranteeEvolutionItems: true,
      guaranteeXItems: true,

      pickupItemsMod: "random",
      banBadRandomPickupItems: true,

      miscTweaksMask:
        MISC_TWEAK_BITS.fastestText |
        MISC_TWEAK_BITS.nationalDexAtStart |
        MISC_TWEAK_BITS.runWithoutRunningShoes |
        MISC_TWEAK_BITS.fasterHpAndExpBars |
        MISC_TWEAK_BITS.fastDistortionWorld |
        MISC_TWEAK_BITS.updateRotomFormeTyping,
    };

    const bytes = encodeRnqsBytes(custom, { romName: "Pokemon Platinum" });
    const decoded = decodeRnqsBytes(bytes);

    expect(decoded.version).toBe(RNQS_ENCODE_VERSION);
    expect(decoded.settings).toEqual(custom);
    expect(isRandomizerSettingsModified(decoded.settings)).toBe(true);

    const b64 = encodeBase64Bytes(bytes);
    expect(decodeRnqsFromBase64(b64).settings).toEqual(custom);

    const counts = countCategoryChanges(custom);
    expect(counts.general).toBe(3);
    expect(counts.traits).toBe(5);
    expect(counts.evolutions).toBe(4);
    expect(counts.wild).toBe(4);
    expect(counts.items_tweaks).toBe(4);

    const summary = formatRandomizerSummaryParts(custom);
    expect(summary).toContain("Wild: Area 1:1 (Similar BST)");
    expect(summary).toContain("Trainers: Gym/E4 Types +24%");
    expect(summary).toContain("Guaranteed Catch");
    expect(summary).toContain("6 ROM Tweaks");
  });

  it("encodes and decodes settings strings directly", () => {
    const profile: RandomizerSettings = {
      ...DEFAULT_RANDOMIZER_SETTINGS,
      startersMod: "random_with_two_evolutions",
      wildPokemonMod: "global_mapping",
      wildPokemonRestrictionMod: "catch_em_all",
      trainersMod: "distributed",
      evolutionsMod: "random_every_level",
      movesetsMod: "metronome_only",
      fieldItemsMod: "shuffle",
      shopItemsMod: "shuffle",
      inGameTradesMod: "randomize_given",
      staticPokemonMod: "random_matching",
      baseStatisticsMod: "shuffle",
      typesMod: "completely_random",
      tmsHmsCompatibilityMod: "completely_random",
      moveTutorsCompatibilityMod: "completely_random",
      expCurveMod: "all",
      selectedExpCurve: "fluctuating",
    };

    const str = encodeRnqsString(profile);
    expect(decodeRnqsString(str)).toEqual(profile);
  });

  it("rejects corrupted CRC-32 checksums and unsupported versions", () => {
    const bytes = encodeRnqsBytes(DEFAULT_RANDOMIZER_SETTINGS);
    const corrupted = new Uint8Array(bytes);
    // Flip a character inside the base64 payload.
    const idx = corrupted.length - 6;
    corrupted[idx] = corrupted[idx] === 65 ? 66 : 65;
    expect(() => decodeRnqsBytes(corrupted)).toThrow(/CRC-32|Invalid/);

    const futureVersion = encodeRnqsBytes(DEFAULT_RANDOMIZER_SETTINGS, { version: 399 });
    expect(() => decodeRnqsBytes(futureVersion)).toThrow(/newer version/);

    const ancientVersion = encodeRnqsBytes(DEFAULT_RANDOMIZER_SETTINGS, { version: 172 });
    expect(() => decodeRnqsBytes(ancientVersion)).toThrow(/Unsupported \.rnqs version/);
  });

  it("upgrades v4.5.1 (version 320) minimum catch rate bits cleanly", () => {
    // Construct a v320 settings block where minimum catch rate level 3 was stored in byte 16 bits 5..6.
    const base = encodeRnqsBytes(
      {
        ...DEFAULT_RANDOMIZER_SETTINGS,
        useMinimumCatchRate: true,
        minimumCatchRateLevel: 1,
      },
      { version: 320 },
    );

    const strLen =
      (((base[4] ?? 0) << 24) | ((base[5] ?? 0) << 16) | ((base[6] ?? 0) << 8) | (base[7] ?? 0)) >>>
      0;
    let b64 = "";
    for (let i = 0; i < strLen; i++) {
      b64 += String.fromCharCode(base[8 + i] ?? 0);
    }

    // Re-encode with level 3 (encoded value 2 -> 2 << 5 = 0x40) in byte 16 and 0 in byte 50 bits 3..5.
    const raw = decodeBase64Bytes(b64);
    raw[16] = (raw[16] ?? 0) | (2 << 5);
    raw[50] = (raw[50] ?? 0) & ~0x38;
    const upgradedB64 = encodeBase64Bytes(raw);
    const v320File = new Uint8Array(8 + upgradedB64.length);
    v320File.set(base.subarray(0, 4), 0);
    v320File[4] = (upgradedB64.length >>> 24) & 0xff;
    v320File[5] = (upgradedB64.length >>> 16) & 0xff;
    v320File[6] = (upgradedB64.length >>> 8) & 0xff;
    v320File[7] = upgradedB64.length & 0xff;
    for (let i = 0; i < upgradedB64.length; i++) {
      v320File[8 + i] = upgradedB64.charCodeAt(i);
    }

    const decoded = decodeRnqsBytes(v320File);
    expect(decoded.version).toBe(320);
    expect(decoded.settings.useMinimumCatchRate).toBe(true);
    expect(decoded.settings.minimumCatchRateLevel).toBe(3);
  });

  it("toggles misc tweak bitmasks cleanly", () => {
    let mask = 0;
    mask = toggleMiscTweak(mask, MISC_TWEAK_BITS.fastestText, true);
    mask = toggleMiscTweak(mask, MISC_TWEAK_BITS.fastDistortionWorld, true);
    expect(mask).toBe(MISC_TWEAK_BITS.fastestText | MISC_TWEAK_BITS.fastDistortionWorld);

    mask = toggleMiscTweak(mask, MISC_TWEAK_BITS.fastestText, false);
    expect(mask).toBe(MISC_TWEAK_BITS.fastDistortionWorld);
  });
});
