import { describe, expect, it } from "vitest";
import {
  DEFAULT_NEW_RANDOMIZER_SETTINGS,
  DEFAULT_RANDOMIZER_SETTINGS,
  MISC_TWEAK_BITS,
  activeRandomizerCategories,
  applyRandomizerPostOptions,
  decodeRandomizerPostOptions,
  extractRandomizerPostOptions,
  getRomRandomizerCapabilities,
  hasMiscTweak,
  isRandomizerSettingsModified,
  randomizerSettingsEqual,
  toggleMiscTweak,
  validateRandomizerSettings,
  type RandomizerSettings,
} from "./randomizer.ts";

import {
  RNQS_ENCODE_VERSION,
  decodeBase64Bytes,
  decodeEffectivePresetSettings,
  decodeRnqsBytes,
  decodeRnqsFromBase64,
  decodeRnqsString,
  encodeBase64Bytes,
  encodeRnqsBytes,
  encodeRnqsString,
} from "./rnqs.ts";

function crc32(bytes: Uint8Array, length: number): number {
  let crc = 0xffffffff;
  for (let i = 0; i < length; i++) {
    crc ^= bytes[i] ?? 0;
    for (let k = 0; k < 8; k++) {
      crc = (crc & 1) !== 0 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function buildVersionedRnqsFixture(
  version: number,
  settingsBytes: Uint8Array,
  romName = "",
): Uint8Array {
  const payloadLen = settingsBytes.length + 1 + romName.length;
  const block = new Uint8Array(payloadLen + 8);
  block.set(settingsBytes, 0);
  block[settingsBytes.length] = romName.length;
  for (let i = 0; i < romName.length; i++) {
    block[settingsBytes.length + 1 + i] = romName.charCodeAt(i);
  }
  const checksum = crc32(block, payloadLen);
  block[payloadLen] = (checksum >>> 24) & 0xff;
  block[payloadLen + 1] = (checksum >>> 16) & 0xff;
  block[payloadLen + 2] = (checksum >>> 8) & 0xff;
  block[payloadLen + 3] = checksum & 0xff;

  const b64 = encodeBase64Bytes(block);
  const file = new Uint8Array(8 + b64.length);
  file[0] = (version >>> 24) & 0xff;
  file[1] = (version >>> 16) & 0xff;
  file[2] = (version >>> 8) & 0xff;
  file[3] = version & 0xff;
  file[4] = (b64.length >>> 24) & 0xff;
  file[5] = (b64.length >>> 16) & 0xff;
  file[6] = (b64.length >>> 8) & 0xff;
  file[7] = b64.length & 0xff;
  for (let i = 0; i < b64.length; i++) {
    file[8 + i] = b64.charCodeAt(i);
  }
  return file;
}

describe("PokeRandoZX .rnqs codec", () => {
  it("round-trips default settings losslessly", () => {
    const bytes = encodeRnqsBytes(DEFAULT_RANDOMIZER_SETTINGS);
    const decoded = decodeRnqsBytes(bytes);

    expect(decoded.version).toBe(RNQS_ENCODE_VERSION);
    expect(decoded.settings).toEqual(DEFAULT_RANDOMIZER_SETTINGS);
    expect(isRandomizerSettingsModified(decoded.settings)).toBe(false);
    expect(randomizerSettingsEqual(decoded.settings, DEFAULT_RANDOMIZER_SETTINGS)).toBe(true);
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
    // Pin the v321 file layout independently of the shared encoder/decoder tables.
    expect(b64).toBe(
      "AAABQQAAAGhmL1BwL25FQUFBUUFoZ0d5d1NDbWdwMzRhZ2ZMNktnOUdEOSs1d0FBQUkwQVBBQ0l5dm1BK3BYajFPUUhDQU9tZncwaUVGQnZhMlZ0YjI0Z1VHeGhkR2x1ZFcyZjZyMXZBQUFBQUE9PQ==",
    );
    expect(decodeRnqsFromBase64(b64).settings).toEqual(custom);
    expect(decodeRnqsString(encodeRnqsString(custom))).toEqual(custom);

    expect(Object.values(activeRandomizerCategories(custom)).every(Boolean)).toBe(true);
  });

  it("recognizes standalone options even when the main mode is unchanged", () => {
    const cases: readonly [
      keyof ReturnType<typeof activeRandomizerCategories>,
      Partial<RandomizerSettings>,
    ][] = [
      ["moves_tms", { tmLevelUpMoveSanity: true }],
      ["moves_tms", { tutorLevelUpMoveSanity: true }],
      ["moves_tms", { reorderDamagingMoves: true }],
      ["trainers", { trainersForceFullyEvolved: true, trainersForceFullyEvolvedLevel: 35 }],
      ["wild", { randomizeWildPokemonHeldItems: true }],
      ["wild", { wildLevelsModified: true, wildLevelModifier: 10 }],
      ["items_tweaks", { fieldItemsMod: "shuffle" }],
      ["items_tweaks", { shopItemsMod: "shuffle" }],
      ["items_tweaks", { miscTweaksMask: MISC_TWEAK_BITS.fastestText }],
    ];

    for (const [category, patch] of cases) {
      const settings = { ...DEFAULT_RANDOMIZER_SETTINGS, ...patch };
      expect(isRandomizerSettingsModified(settings)).toBe(true);
      const active = activeRandomizerCategories(settings);
      expect(active[category]).toBe(true);
      expect(Object.values(active).filter(Boolean)).toHaveLength(1);
    }
  });

  it("compares generation choices only when the pool is restricted", () => {
    const original = DEFAULT_RANDOMIZER_SETTINGS;
    const updated = {
      ...original,
      genRestrictions: {
        ...original.genRestrictions,
        allowGen1: !original.genRestrictions.allowGen1,
      },
    };
    expect(randomizerSettingsEqual(original, updated)).toBe(true);
    expect(
      randomizerSettingsEqual(
        { ...original, limitPokemon: true },
        { ...updated, limitPokemon: true },
      ),
    ).toBe(false);
  });

  it("ignores hidden options when their parent mode is off", () => {
    expect(
      isRandomizerSettingsModified({
        ...DEFAULT_RANDOMIZER_SETTINGS,
        wildPokemonRestrictionMod: "similar_strength",
        wildLevelModifier: 20,
        blockWildLegendaries: true,
        banBadRandomStarterHeldItems: true,
      }),
    ).toBe(false);
  });

  it("validates target-game pool, race mode, wild rules, and custom starter caps", () => {
    expect(validateRandomizerSettings(DEFAULT_RANDOMIZER_SETTINGS, "firered")).toEqual([]);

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
    expect(validateRandomizerSettings(gen4Only, "platinum")).toEqual([]);
    expect(validateRandomizerSettings(gen4Only, "firered").length).toBeGreaterThan(0);

    const zeroPool: RandomizerSettings = {
      ...DEFAULT_RANDOMIZER_SETTINGS,
      limitPokemon: true,
      genRestrictions: {
        allowGen1: false,
        allowGen2: false,
        allowGen3: false,
        allowGen4: false,
        allowGen5: false,
        allowGen6: false,
        allowGen7: false,
        allowEvolutionaryRelatives: false,
      },
    };
    expect(validateRandomizerSettings(zeroPool, null).length).toBeGreaterThan(0);

    const badRace: RandomizerSettings = { ...DEFAULT_RANDOMIZER_SETTINGS, raceMode: true };
    expect(validateRandomizerSettings(badRace, "platinum").length).toBeGreaterThan(0);

    const badWildCombo: RandomizerSettings = {
      ...DEFAULT_RANDOMIZER_SETTINGS,
      wildPokemonMod: "global_mapping",
      wildPokemonRestrictionMod: "catch_em_all",
    };
    expect(validateRandomizerSettings(badWildCombo, "platinum").length).toBeGreaterThan(0);

    const deoxysStarter: RandomizerSettings = {
      ...DEFAULT_RANDOMIZER_SETTINGS,
      startersMod: "custom",
      customStarters: [386, 0, 0],
    };
    expect(validateRandomizerSettings(deoxysStarter, "firered").length).toBeGreaterThan(0);
    expect(validateRandomizerSettings(deoxysStarter, "platinum")).toEqual([]);

    const arceusStarter: RandomizerSettings = {
      ...DEFAULT_RANDOMIZER_SETTINGS,
      startersMod: "custom",
      customStarters: [493, 0, 0],
    };
    expect(validateRandomizerSettings(arceusStarter, "platinum").length).toBeGreaterThan(0);

    expect(getRomRandomizerCapabilities("platinum").supportsTimeBasedEncounters).toBe(false);
    expect(getRomRandomizerCapabilities("heartgold").supportsTimeBasedEncounters).toBe(true);
    expect(getRomRandomizerCapabilities("platinum").supportsStarterHeldItems).toBe(true);
    expect(getRomRandomizerCapabilities("platinum").supportsWildAltFormes).toBe(false);
  });

  it("rejects corrupted CRCs, trailing bytes, invalid base64 padding, and conflicting enum bits", () => {
    const bytes = encodeRnqsBytes(DEFAULT_RANDOMIZER_SETTINGS);

    const corrupted = new Uint8Array(bytes);
    const idx = corrupted.length - 6;
    corrupted[idx] = corrupted[idx] === 65 ? 66 : 65;
    expect(() => decodeRnqsBytes(corrupted)).toThrow(/CRC-32|Invalid|padding/);

    const withTrailing = new Uint8Array(bytes.length + 2);
    withTrailing.set(bytes, 0);
    withTrailing[bytes.length] = 0x20;
    withTrailing[bytes.length + 1] = 0x0a;
    expect(() => decodeRnqsBytes(withTrailing)).toThrow(/length does not match/);

    expect(() => decodeBase64Bytes("AB=C")).toThrow(/padding/);
    expect(() => decodeBase64Bytes("AB==")).toThrow(/Non-canonical/);

    const conflictingBytes = decodeBase64Bytes(encodeRnqsString(DEFAULT_RANDOMIZER_SETTINGS)).slice(
      0,
      51,
    );
    // Set both SHUFFLE (bit 2) and RANDOM (bit 1) alongside UNCHANGED (bit 3) in byte 1.
    conflictingBytes[1] = (conflictingBytes[1] ?? 0) | 0x06;
    const conflictingFile = buildVersionedRnqsFixture(321, conflictingBytes);
    expect(() => decodeRnqsBytes(conflictingFile)).toThrow(/Conflicting enum bits/);

    // Wild encounter restrictions span bytes 15 and 16.
    const wild = decodeBase64Bytes(encodeRnqsString(DEFAULT_RANDOMIZER_SETTINGS)).slice(0, 51);
    wild[16] = (wild[16] ?? 0) | 4;
    expect(() => decodeRnqsBytes(buildVersionedRnqsFixture(321, wild))).toThrow(
      /wildPokemonRestrictionMod/,
    );

    const futureVersion = new Uint8Array(bytes);
    futureVersion[0] = 0;
    futureVersion[1] = 0;
    futureVersion[2] = 0x01;
    futureVersion[3] = 0x8f;
    expect(() => decodeRnqsBytes(futureVersion)).toThrow(/newer version/);

    const ancientVersion = new Uint8Array(bytes);
    ancientVersion[0] = 0;
    ancientVersion[1] = 0;
    ancientVersion[2] = 0;
    ancientVersion[3] = 172;
    expect(() => decodeRnqsBytes(ancientVersion)).toThrow(/Unsupported \.rnqs version/);
  });

  it("validates original CRC before migrating legacy v311..v320 fixtures", () => {
    const base51 = decodeBase64Bytes(encodeRnqsString(DEFAULT_RANDOMIZER_SETTINGS)).slice(0, 51);

    // v311 (46 bytes)
    const v311Data = base51.slice(0, 46);
    v311Data[32] = 0;
    v311Data[33] = 0;
    v311Data[34] = 0x02; // forceChallengeMode bit (1 << 9) should be cleared by <315 migration
    v311Data[35] = 0x08; // fastestText (1 << 3) stays
    const v311Valid = buildVersionedRnqsFixture(311, v311Data, "FRLG");
    const decoded311 = decodeRnqsBytes(v311Valid);
    expect(decoded311.version).toBe(311);
    expect(decoded311.settings.miscTweaksMask).toBe(MISC_TWEAK_BITS.fastestText);
    expect(decoded311.settings.customStarters).toEqual([1, 1, 1]);

    // v314 (48 bytes)
    const v314Valid = buildVersionedRnqsFixture(314, base51.slice(0, 48));
    expect(decodeRnqsBytes(v314Valid).version).toBe(314);

    // v315 (49 bytes)
    const v315Valid = buildVersionedRnqsFixture(315, base51.slice(0, 49));
    expect(decodeRnqsBytes(v315Valid).version).toBe(315);

    // v317 (50 bytes)
    const v317Valid = buildVersionedRnqsFixture(317, base51.slice(0, 50));
    expect(decodeRnqsBytes(v317Valid).version).toBe(317);

    // v320 (51 bytes) with min catch rate level 3 stored in byte 16 bits 5..6 and valid original CRC
    const v320Data = base51.slice(0, 51);
    v320Data[16] = (v320Data[16] ?? 0) | 0x01 | (2 << 5);
    v320Data[50] = (v320Data[50] ?? 0) & ~0x38;
    const v320Valid = buildVersionedRnqsFixture(320, v320Data);
    const decoded320 = decodeRnqsBytes(v320Valid);
    expect(decoded320.version).toBe(320);
    expect(decoded320.settings.useMinimumCatchRate).toBe(true);
    expect(decoded320.settings.minimumCatchRateLevel).toBe(3);

    // Flipping a bit in a v320 fixture without recomputing its CRC MUST be rejected!
    let v320DamagedB64 = "";
    for (let i = 8; i < v320Valid.length; i++) {
      v320DamagedB64 += String.fromCharCode(v320Valid[i] ?? 0);
    }
    const v320Raw = decodeBase64Bytes(v320DamagedB64);
    v320Raw[0] = (v320Raw[0] ?? 0) ^ 0x01;
    const damagedStr = encodeBase64Bytes(v320Raw);
    const v320Damaged = new Uint8Array(8 + damagedStr.length);
    v320Damaged.set(v320Valid.subarray(0, 8), 0);
    for (let i = 0; i < damagedStr.length; i++) {
      v320Damaged[8 + i] = damagedStr.charCodeAt(i);
    }
    expect(() => decodeRnqsBytes(v320Damaged)).toThrow(/CRC-32/);
  });

  it("toggles misc tweak bitmasks cleanly", () => {
    let mask = 0;
    mask = toggleMiscTweak(mask, MISC_TWEAK_BITS.fastestText, true);
    mask = toggleMiscTweak(mask, MISC_TWEAK_BITS.fastDistortionWorld, true);
    expect(mask).toBe(MISC_TWEAK_BITS.fastestText | MISC_TWEAK_BITS.fastDistortionWorld);

    mask = toggleMiscTweak(mask, MISC_TWEAK_BITS.fastestText, false);
    expect(mask).toBe(MISC_TWEAK_BITS.fastDistortionWorld);
  });

  it("normalizes Lockin vanilla_by_move into ZX unchanged bytes, validates dependencies, and round-trips post-options", () => {
    const attackBased: RandomizerSettings = {
      ...DEFAULT_RANDOMIZER_SETTINGS,
      tmsMod: "random",
      tmsHmsCompatibilityMod: "vanilla_by_move",
      fullHMCompat: true,
      tmLevelUpMoveSanity: true,
      tmsFollowEvolutions: true,
    };

    expect(validateRandomizerSettings(attackBased, "platinum")).toEqual([]);
    expect(activeRandomizerCategories(attackBased).moves_tms).toBe(true);

    // Invalid combinations rejected.
    expect(
      validateRandomizerSettings({
        ...DEFAULT_RANDOMIZER_SETTINGS,
        tmsMod: "unchanged",
        tmsHmsCompatibilityMod: "vanilla_by_move",
      })[0],
    ).toMatch(/TM moves to be set to Random/i);
    expect(
      validateRandomizerSettings({
        ...attackBased,
        movesetsMod: "metronome_only",
      })[0],
    ).toMatch(/Metronome only/i);

    // Encoded .rnqs bytes match ZX unchanged + tmsFollowEvolutions=false verbatim.
    const equivalentZx: RandomizerSettings = {
      ...attackBased,
      tmsHmsCompatibilityMod: "unchanged",
      tmsFollowEvolutions: false,
    };
    const encodedAttackBased = encodeRnqsBytes(attackBased);
    const encodedZx = encodeRnqsBytes(equivalentZx);
    expect(encodedAttackBased).toEqual(encodedZx);
    expect(decodeRnqsBytes(encodedAttackBased).settings.tmsHmsCompatibilityMod).toBe("unchanged");
    expect(decodeRnqsBytes(encodedAttackBased).settings.fullHMCompat).toBe(true);
    expect(decodeRnqsBytes(encodedAttackBased).settings.tmLevelUpMoveSanity).toBe(true);

    // Post-options extraction, decoding, and reconstruction.
    const postOptions = extractRandomizerPostOptions(attackBased);
    expect(postOptions).toEqual({ tmCompatByVanillaLearnset: true });
    expect(extractRandomizerPostOptions(equivalentZx)).toBeNull();
    expect(decodeRandomizerPostOptions(null)).toBeNull();
    expect(decodeRandomizerPostOptions({ tmCompatByVanillaLearnset: false })).toBeNull();
    expect(decodeRandomizerPostOptions(postOptions)).toEqual({ tmCompatByVanillaLearnset: true });
    expect(() => decodeRandomizerPostOptions({ unknownFutureFlag: true })).toThrow(
      /Unsupported Lockin randomizer post-option/,
    );

    const reconstructed = decodeEffectivePresetSettings({
      bytesBase64: encodeBase64Bytes(encodedAttackBased),
      postOptions,
    });
    expect(reconstructed.settings).toEqual(applyRandomizerPostOptions(equivalentZx, postOptions));
    expect(reconstructed.settings.tmsHmsCompatibilityMod).toBe("vanilla_by_move");
    expect(reconstructed.settings.tmsFollowEvolutions).toBe(false);
  });

  it("enables fastestText by default for new randomizer drafts while keeping vanilla defaults clean", () => {
    expect(
      hasMiscTweak(DEFAULT_RANDOMIZER_SETTINGS.miscTweaksMask, MISC_TWEAK_BITS.fastestText),
    ).toBe(false);
    expect(isRandomizerSettingsModified(DEFAULT_RANDOMIZER_SETTINGS)).toBe(false);
    expect(
      hasMiscTweak(DEFAULT_NEW_RANDOMIZER_SETTINGS.miscTweaksMask, MISC_TWEAK_BITS.fastestText),
    ).toBe(true);
    expect(isRandomizerSettingsModified(DEFAULT_NEW_RANDOMIZER_SETTINGS)).toBe(true);
    expect(activeRandomizerCategories(DEFAULT_NEW_RANDOMIZER_SETTINGS).items_tweaks).toBe(true);
  });
});
