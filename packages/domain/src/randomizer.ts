import { Schema } from "effect";
import { NonEmptyStringSchema } from "./rules.ts";

export const RNQS_ENCODE_VERSION = 321;
export const RNQS_MAX_SUPPORTED_VERSION = 322;
export const RNQS_MIN_SUPPORTED_VERSION = 311;
export const RNQS_SETTINGS_DATA_LENGTH = 51;

export const MISC_TWEAK_BITS = {
  bwExpPatch: 1 << 0,
  nerfXAccuracy: 1 << 1,
  fixCritRate: 1 << 2,
  fastestText: 1 << 3,
  runningShoesIndoors: 1 << 4,
  randomizePcPotion: 1 << 5,
  allowPikachuEvolution: 1 << 6,
  nationalDexAtStart: 1 << 7,
  updateTypeEffectiveness: 1 << 8,
  forceChallengeMode: 1 << 9,
  lowerCasePokemonNames: 1 << 10,
  randomizeCatchingTutorial: 1 << 11,
  banLuckyEgg: 1 << 12,
  noFreeLuckyEgg: 1 << 13,
  banBigManiacItems: 1 << 14,
  sosBattlesForAll: 1 << 15,
  balanceStaticLevels: 1 << 16,
  retainAltFormes: 1 << 17,
  runWithoutRunningShoes: 1 << 18,
  fasterHpAndExpBars: 1 << 19,
  fastDistortionWorld: 1 << 20,
  updateRotomFormeTyping: 1 << 21,
  disableLowHpMusic: 1 << 22,
} as const;

export const BaseStatisticsModSchema = Schema.Literals(["unchanged", "shuffle", "random"]);
export type BaseStatisticsMod = Schema.Schema.Type<typeof BaseStatisticsModSchema>;

export const ExpCurveModSchema = Schema.Literals(["legendaries", "strong_legendaries", "all"]);
export type ExpCurveMod = Schema.Schema.Type<typeof ExpCurveModSchema>;

export const ExpCurveSchema = Schema.Literals([
  "medium_fast",
  "erratic",
  "fluctuating",
  "medium_slow",
  "fast",
  "slow",
]);
export type ExpCurve = Schema.Schema.Type<typeof ExpCurveSchema>;

export const AbilitiesModSchema = Schema.Literals(["unchanged", "randomize"]);
export type AbilitiesMod = Schema.Schema.Type<typeof AbilitiesModSchema>;

export const StartersModSchema = Schema.Literals([
  "unchanged",
  "custom",
  "completely_random",
  "random_with_two_evolutions",
]);
export type StartersMod = Schema.Schema.Type<typeof StartersModSchema>;

export const TypesModSchema = Schema.Literals([
  "unchanged",
  "random_follow_evolutions",
  "completely_random",
]);
export type TypesMod = Schema.Schema.Type<typeof TypesModSchema>;

export const EvolutionsModSchema = Schema.Literals(["unchanged", "random", "random_every_level"]);
export type EvolutionsMod = Schema.Schema.Type<typeof EvolutionsModSchema>;

export const MovesetsModSchema = Schema.Literals([
  "unchanged",
  "random_prefer_same_type",
  "completely_random",
  "metronome_only",
]);
export type MovesetsMod = Schema.Schema.Type<typeof MovesetsModSchema>;

export const TrainersModSchema = Schema.Literals([
  "unchanged",
  "random",
  "distributed",
  "main_playthrough",
  "type_themed",
  "type_themed_elite4_gyms",
]);
export type TrainersMod = Schema.Schema.Type<typeof TrainersModSchema>;

export const WildPokemonModSchema = Schema.Literals([
  "unchanged",
  "random",
  "area_mapping",
  "global_mapping",
]);
export type WildPokemonMod = Schema.Schema.Type<typeof WildPokemonModSchema>;

export const WildPokemonRestrictionModSchema = Schema.Literals([
  "none",
  "similar_strength",
  "catch_em_all",
  "type_theme_areas",
]);
export type WildPokemonRestrictionMod = Schema.Schema.Type<typeof WildPokemonRestrictionModSchema>;

export const StaticPokemonModSchema = Schema.Literals([
  "unchanged",
  "random_matching",
  "completely_random",
  "similar_strength",
]);
export type StaticPokemonMod = Schema.Schema.Type<typeof StaticPokemonModSchema>;

export const TotemPokemonModSchema = Schema.Literals(["unchanged", "random", "similar_strength"]);
export type TotemPokemonMod = Schema.Schema.Type<typeof TotemPokemonModSchema>;

export const AuraModSchema = Schema.Literals(["unchanged", "random", "same_strength"]);
export type AuraMod = Schema.Schema.Type<typeof AuraModSchema>;

export const TMsModSchema = Schema.Literals(["unchanged", "random"]);
export type TMsMod = Schema.Schema.Type<typeof TMsModSchema>;

export const MoveCompatModSchema = Schema.Literals([
  "unchanged",
  "random_prefer_type",
  "completely_random",
  "full",
]);
export type MoveCompatMod = Schema.Schema.Type<typeof MoveCompatModSchema>;

export const InGameTradesModSchema = Schema.Literals([
  "unchanged",
  "randomize_given",
  "randomize_given_and_requested",
]);
export type InGameTradesMod = Schema.Schema.Type<typeof InGameTradesModSchema>;

export const FieldItemsModSchema = Schema.Literals([
  "unchanged",
  "shuffle",
  "random",
  "random_even",
]);
export type FieldItemsMod = Schema.Schema.Type<typeof FieldItemsModSchema>;

export const ShopItemsModSchema = Schema.Literals(["unchanged", "shuffle", "random"]);
export type ShopItemsMod = Schema.Schema.Type<typeof ShopItemsModSchema>;

export const PickupItemsModSchema = Schema.Literals(["unchanged", "random"]);
export type PickupItemsMod = Schema.Schema.Type<typeof PickupItemsModSchema>;

export const GenRestrictionsSchema = Schema.Struct({
  allowGen1: Schema.Boolean,
  allowGen2: Schema.Boolean,
  allowGen3: Schema.Boolean,
  allowGen4: Schema.Boolean,
  allowGen5: Schema.Boolean,
  allowGen6: Schema.Boolean,
  allowGen7: Schema.Boolean,
  allowEvolutionaryRelatives: Schema.Boolean,
});
export type GenRestrictions = Schema.Schema.Type<typeof GenRestrictionsSchema>;

export const DEFAULT_GEN_RESTRICTIONS: GenRestrictions = {
  allowGen1: true,
  allowGen2: true,
  allowGen3: true,
  allowGen4: true,
  allowGen5: true,
  allowGen6: true,
  allowGen7: true,
  allowEvolutionaryRelatives: false,
};

const LevelModifierSchema = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(-50),
  Schema.isLessThanOrEqualTo(50),
);
const PercentSchema = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(0),
  Schema.isLessThanOrEqualTo(100),
);
const AdditionalTrainerMonSchema = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(0),
  Schema.isLessThanOrEqualTo(5),
);
const CustomStarterSlotSchema = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(0),
  Schema.isLessThanOrEqualTo(2000),
);

export const RandomizerSettingsSchema = Schema.Struct({
  limitPokemon: Schema.Boolean,
  genRestrictions: GenRestrictionsSchema,
  raceMode: Schema.Boolean,
  banIrregularAltFormes: Schema.Boolean,

  baseStatisticsMod: BaseStatisticsModSchema,
  baseStatsFollowEvolutions: Schema.Boolean,
  baseStatsFollowMegaEvolutions: Schema.Boolean,
  assignEvoStatsRandomly: Schema.Boolean,
  updateBaseStats: Schema.Boolean,
  updateBaseStatsToGeneration: Schema.Int.check(
    Schema.isGreaterThanOrEqualTo(0),
    Schema.isLessThanOrEqualTo(9),
  ),
  standardizeExpCurves: Schema.Boolean,
  selectedExpCurve: ExpCurveSchema,
  expCurveMod: ExpCurveModSchema,

  typesMod: TypesModSchema,
  typesFollowMegaEvolutions: Schema.Boolean,
  dualTypeOnly: Schema.Boolean,

  abilitiesMod: AbilitiesModSchema,
  allowWonderGuard: Schema.Boolean,
  abilitiesFollowEvolutions: Schema.Boolean,
  abilitiesFollowMegaEvolutions: Schema.Boolean,
  banTrappingAbilities: Schema.Boolean,
  banNegativeAbilities: Schema.Boolean,
  banBadAbilities: Schema.Boolean,
  weighDuplicateAbilitiesTogether: Schema.Boolean,
  ensureTwoAbilities: Schema.Boolean,

  evolutionsMod: EvolutionsModSchema,
  evosSimilarStrength: Schema.Boolean,
  evosSameTyping: Schema.Boolean,
  evosMaxThreeStages: Schema.Boolean,
  evosForceChange: Schema.Boolean,
  evosAllowAltFormes: Schema.Boolean,
  changeImpossibleEvolutions: Schema.Boolean,
  makeEvolutionsEasier: Schema.Boolean,
  removeTimeBasedEvolutions: Schema.Boolean,

  startersMod: StartersModSchema,
  customStarters: Schema.Tuple([
    CustomStarterSlotSchema,
    CustomStarterSlotSchema,
    CustomStarterSlotSchema,
  ]),
  allowStarterAltFormes: Schema.Boolean,
  randomizeStartersHeldItems: Schema.Boolean,
  banBadRandomStarterHeldItems: Schema.Boolean,

  staticPokemonMod: StaticPokemonModSchema,
  limitMainGameLegendaries: Schema.Boolean,
  limit600: Schema.Boolean,
  allowStaticAltFormes: Schema.Boolean,
  swapStaticMegaEvos: Schema.Boolean,
  staticLevelModified: Schema.Boolean,
  staticLevelModifier: LevelModifierSchema,
  correctStaticMusic: Schema.Boolean,

  inGameTradesMod: InGameTradesModSchema,
  randomizeInGameTradesNicknames: Schema.Boolean,
  randomizeInGameTradesOTs: Schema.Boolean,
  randomizeInGameTradesIVs: Schema.Boolean,
  randomizeInGameTradesItems: Schema.Boolean,

  randomizeMovePowers: Schema.Boolean,
  randomizeMoveAccuracies: Schema.Boolean,
  randomizeMovePPs: Schema.Boolean,
  randomizeMoveTypes: Schema.Boolean,
  randomizeMoveCategory: Schema.Boolean,
  updateMoves: Schema.Boolean,
  updateMovesToGeneration: Schema.Int.check(
    Schema.isGreaterThanOrEqualTo(0),
    Schema.isLessThanOrEqualTo(9),
  ),
  updateMovesLegacy: Schema.Boolean,

  movesetsMod: MovesetsModSchema,
  startWithGuaranteedMoves: Schema.Boolean,
  guaranteedMoveCount: Schema.Int.check(
    Schema.isGreaterThanOrEqualTo(2),
    Schema.isLessThanOrEqualTo(4),
  ),
  reorderDamagingMoves: Schema.Boolean,
  movesetsForceGoodDamaging: Schema.Boolean,
  movesetsGoodDamagingPercent: PercentSchema,
  blockBrokenMovesetMoves: Schema.Boolean,
  evolutionMovesForAll: Schema.Boolean,

  trainersMod: TrainersModSchema,
  rivalCarriesStarterThroughout: Schema.Boolean,
  trainersUsePokemonOfSimilarStrength: Schema.Boolean,
  trainersMatchTypingDistribution: Schema.Boolean,
  trainersBlockLegendaries: Schema.Boolean,
  trainersBlockEarlyWonderGuard: Schema.Boolean,
  randomizeTrainerNames: Schema.Boolean,
  randomizeTrainerClassNames: Schema.Boolean,
  trainersForceFullyEvolved: Schema.Boolean,
  trainersForceFullyEvolvedLevel: Schema.Int.check(
    Schema.isGreaterThanOrEqualTo(1),
    Schema.isLessThanOrEqualTo(100),
  ),
  trainersLevelModified: Schema.Boolean,
  trainersLevelModifier: LevelModifierSchema,
  eliteFourUniquePokemonNumber: Schema.Int.check(
    Schema.isGreaterThanOrEqualTo(0),
    Schema.isLessThanOrEqualTo(2),
  ),
  allowTrainerAlternateFormes: Schema.Boolean,
  swapTrainerMegaEvos: Schema.Boolean,
  additionalBossTrainerPokemon: AdditionalTrainerMonSchema,
  additionalImportantTrainerPokemon: AdditionalTrainerMonSchema,
  additionalRegularTrainerPokemon: AdditionalTrainerMonSchema,
  randomizeHeldItemsForBossTrainerPokemon: Schema.Boolean,
  randomizeHeldItemsForImportantTrainerPokemon: Schema.Boolean,
  randomizeHeldItemsForRegularTrainerPokemon: Schema.Boolean,
  consumableItemsOnlyForTrainerPokemon: Schema.Boolean,
  sensibleItemsOnlyForTrainerPokemon: Schema.Boolean,
  highestLevelOnlyGetsItemsForTrainerPokemon: Schema.Boolean,
  doubleBattleMode: Schema.Boolean,
  shinyChance: Schema.Boolean,
  betterTrainerMovesets: Schema.Boolean,

  wildPokemonMod: WildPokemonModSchema,
  wildPokemonRestrictionMod: WildPokemonRestrictionModSchema,
  useTimeBasedEncounters: Schema.Boolean,
  blockWildLegendaries: Schema.Boolean,
  useMinimumCatchRate: Schema.Boolean,
  minimumCatchRateLevel: Schema.Int.check(
    Schema.isGreaterThanOrEqualTo(1),
    Schema.isLessThanOrEqualTo(5),
  ),
  randomizeWildPokemonHeldItems: Schema.Boolean,
  banBadRandomWildPokemonHeldItems: Schema.Boolean,
  balanceShakingGrass: Schema.Boolean,
  wildLevelsModified: Schema.Boolean,
  wildLevelModifier: LevelModifierSchema,
  allowWildAltFormes: Schema.Boolean,

  totemPokemonMod: TotemPokemonModSchema,
  allyPokemonMod: TotemPokemonModSchema,
  auraMod: AuraModSchema,
  randomizeTotemHeldItems: Schema.Boolean,
  totemLevelsModified: Schema.Boolean,
  totemLevelModifier: LevelModifierSchema,
  allowTotemAltFormes: Schema.Boolean,

  tmsMod: TMsModSchema,
  tmsHmsCompatibilityMod: MoveCompatModSchema,
  tmLevelUpMoveSanity: Schema.Boolean,
  keepFieldMoveTMs: Schema.Boolean,
  fullHMCompat: Schema.Boolean,
  tmsForceGoodDamaging: Schema.Boolean,
  tmsGoodDamagingPercent: PercentSchema,
  blockBrokenTMMoves: Schema.Boolean,
  tmsFollowEvolutions: Schema.Boolean,

  moveTutorMovesMod: TMsModSchema,
  moveTutorsCompatibilityMod: MoveCompatModSchema,
  tutorLevelUpMoveSanity: Schema.Boolean,
  keepFieldMoveTutors: Schema.Boolean,
  tutorsForceGoodDamaging: Schema.Boolean,
  tutorsGoodDamagingPercent: PercentSchema,
  blockBrokenTutorMoves: Schema.Boolean,
  tutorFollowEvolutions: Schema.Boolean,

  fieldItemsMod: FieldItemsModSchema,
  banBadRandomFieldItems: Schema.Boolean,

  shopItemsMod: ShopItemsModSchema,
  banBadRandomShopItems: Schema.Boolean,
  banRegularShopItems: Schema.Boolean,
  banOPShopItems: Schema.Boolean,
  balanceShopPrices: Schema.Boolean,
  guaranteeEvolutionItems: Schema.Boolean,
  guaranteeXItems: Schema.Boolean,

  pickupItemsMod: PickupItemsModSchema,
  banBadRandomPickupItems: Schema.Boolean,

  miscTweaksMask: Schema.Int.check(
    Schema.isGreaterThanOrEqualTo(0),
    Schema.isLessThanOrEqualTo(0x7fffffff),
  ),
});
export type RandomizerSettings = Schema.Schema.Type<typeof RandomizerSettingsSchema>;

export const DEFAULT_RANDOMIZER_SETTINGS: RandomizerSettings = {
  limitPokemon: false,
  genRestrictions: { ...DEFAULT_GEN_RESTRICTIONS },
  raceMode: false,
  banIrregularAltFormes: false,

  baseStatisticsMod: "unchanged",
  baseStatsFollowEvolutions: false,
  baseStatsFollowMegaEvolutions: false,
  assignEvoStatsRandomly: false,
  updateBaseStats: false,
  updateBaseStatsToGeneration: 6,
  standardizeExpCurves: false,
  selectedExpCurve: "medium_fast",
  expCurveMod: "legendaries",

  typesMod: "unchanged",
  typesFollowMegaEvolutions: false,
  dualTypeOnly: false,

  abilitiesMod: "unchanged",
  allowWonderGuard: false,
  abilitiesFollowEvolutions: false,
  abilitiesFollowMegaEvolutions: false,
  banTrappingAbilities: false,
  banNegativeAbilities: false,
  banBadAbilities: false,
  weighDuplicateAbilitiesTogether: false,
  ensureTwoAbilities: false,

  evolutionsMod: "unchanged",
  evosSimilarStrength: false,
  evosSameTyping: false,
  evosMaxThreeStages: false,
  evosForceChange: false,
  evosAllowAltFormes: false,
  changeImpossibleEvolutions: false,
  makeEvolutionsEasier: false,
  removeTimeBasedEvolutions: false,

  startersMod: "unchanged",
  customStarters: [0, 0, 0],
  allowStarterAltFormes: false,
  randomizeStartersHeldItems: false,
  banBadRandomStarterHeldItems: false,

  staticPokemonMod: "unchanged",
  limitMainGameLegendaries: false,
  limit600: false,
  allowStaticAltFormes: false,
  swapStaticMegaEvos: false,
  staticLevelModified: false,
  staticLevelModifier: 0,
  correctStaticMusic: false,

  inGameTradesMod: "unchanged",
  randomizeInGameTradesNicknames: false,
  randomizeInGameTradesOTs: false,
  randomizeInGameTradesIVs: false,
  randomizeInGameTradesItems: false,

  randomizeMovePowers: false,
  randomizeMoveAccuracies: false,
  randomizeMovePPs: false,
  randomizeMoveTypes: false,
  randomizeMoveCategory: false,
  updateMoves: false,
  updateMovesToGeneration: 6,
  updateMovesLegacy: false,

  movesetsMod: "unchanged",
  startWithGuaranteedMoves: false,
  guaranteedMoveCount: 2,
  reorderDamagingMoves: false,
  movesetsForceGoodDamaging: false,
  movesetsGoodDamagingPercent: 0,
  blockBrokenMovesetMoves: false,
  evolutionMovesForAll: false,

  trainersMod: "unchanged",
  rivalCarriesStarterThroughout: false,
  trainersUsePokemonOfSimilarStrength: false,
  trainersMatchTypingDistribution: false,
  trainersBlockLegendaries: true,
  trainersBlockEarlyWonderGuard: true,
  randomizeTrainerNames: false,
  randomizeTrainerClassNames: false,
  trainersForceFullyEvolved: false,
  trainersForceFullyEvolvedLevel: 30,
  trainersLevelModified: false,
  trainersLevelModifier: 0,
  eliteFourUniquePokemonNumber: 0,
  allowTrainerAlternateFormes: false,
  swapTrainerMegaEvos: false,
  additionalBossTrainerPokemon: 0,
  additionalImportantTrainerPokemon: 0,
  additionalRegularTrainerPokemon: 0,
  randomizeHeldItemsForBossTrainerPokemon: false,
  randomizeHeldItemsForImportantTrainerPokemon: false,
  randomizeHeldItemsForRegularTrainerPokemon: false,
  consumableItemsOnlyForTrainerPokemon: false,
  sensibleItemsOnlyForTrainerPokemon: false,
  highestLevelOnlyGetsItemsForTrainerPokemon: false,
  doubleBattleMode: false,
  shinyChance: false,
  betterTrainerMovesets: false,

  wildPokemonMod: "unchanged",
  wildPokemonRestrictionMod: "none",
  useTimeBasedEncounters: false,
  blockWildLegendaries: true,
  useMinimumCatchRate: false,
  minimumCatchRateLevel: 1,
  randomizeWildPokemonHeldItems: false,
  banBadRandomWildPokemonHeldItems: false,
  balanceShakingGrass: false,
  wildLevelsModified: false,
  wildLevelModifier: 0,
  allowWildAltFormes: false,

  totemPokemonMod: "unchanged",
  allyPokemonMod: "unchanged",
  auraMod: "unchanged",
  randomizeTotemHeldItems: false,
  totemLevelsModified: false,
  totemLevelModifier: 0,
  allowTotemAltFormes: false,

  tmsMod: "unchanged",
  tmsHmsCompatibilityMod: "unchanged",
  tmLevelUpMoveSanity: false,
  keepFieldMoveTMs: false,
  fullHMCompat: false,
  tmsForceGoodDamaging: false,
  tmsGoodDamagingPercent: 0,
  blockBrokenTMMoves: false,
  tmsFollowEvolutions: false,

  moveTutorMovesMod: "unchanged",
  moveTutorsCompatibilityMod: "unchanged",
  tutorLevelUpMoveSanity: false,
  keepFieldMoveTutors: false,
  tutorsForceGoodDamaging: false,
  tutorsGoodDamagingPercent: 0,
  blockBrokenTutorMoves: false,
  tutorFollowEvolutions: false,

  fieldItemsMod: "unchanged",
  banBadRandomFieldItems: false,

  shopItemsMod: "unchanged",
  banBadRandomShopItems: false,
  banRegularShopItems: false,
  banOPShopItems: false,
  balanceShopPrices: false,
  guaranteeEvolutionItems: false,
  guaranteeXItems: false,

  pickupItemsMod: "unchanged",
  banBadRandomPickupItems: false,

  miscTweaksMask: 0,
};

export const RandomizerPresetRecordSchema = Schema.Struct({
  id: NonEmptyStringSchema,
  name: NonEmptyStringSchema.check(Schema.isMaxLength(80)),
  settings: RandomizerSettingsSchema,
  createdAtMs: Schema.Finite,
  updatedAtMs: Schema.Finite,
});
export type RandomizerPresetRecord = Schema.Schema.Type<typeof RandomizerPresetRecordSchema>;

export const SaveRandomizerPresetInputSchema = Schema.Struct({
  id: Schema.optionalKey(NonEmptyStringSchema),
  name: NonEmptyStringSchema.check(Schema.isMaxLength(80)),
  settings: RandomizerSettingsSchema,
});
export type SaveRandomizerPresetInput = Schema.Schema.Type<typeof SaveRandomizerPresetInputSchema>;

export const DeleteRandomizerPresetInputSchema = Schema.Struct({
  id: NonEmptyStringSchema,
});
export type DeleteRandomizerPresetInput = Schema.Schema.Type<
  typeof DeleteRandomizerPresetInputSchema
>;

export const ImportRnqsPresetInputSchema = Schema.Struct({
  filePath: NonEmptyStringSchema,
});
export type ImportRnqsPresetInput = Schema.Schema.Type<typeof ImportRnqsPresetInputSchema>;

export interface ImportedRnqsPreset {
  readonly fileName: string;
  readonly settings: RandomizerSettings;
  readonly sourceVersion: number;
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function computeCrc32(bytes: Uint8Array, length: number): number {
  let crc = 0xffffffff;
  for (let i = 0; i < length; i++) {
    crc = (CRC32_TABLE[(crc ^ (bytes[i] ?? 0)) & 0xff] ?? 0) ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

const BASE64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const BASE64_LOOKUP = (() => {
  const table = new Int16Array(128).fill(-1);
  for (let i = 0; i < BASE64_ALPHABET.length; i++) {
    table[BASE64_ALPHABET.charCodeAt(i)] = i;
  }
  return table;
})();

export function encodeBase64Bytes(bytes: Uint8Array): string {
  let out = "";
  let i = 0;
  for (; i + 2 < bytes.length; i += 3) {
    const n = ((bytes[i] ?? 0) << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    out +=
      (BASE64_ALPHABET[(n >>> 18) & 63] ?? "") +
      (BASE64_ALPHABET[(n >>> 12) & 63] ?? "") +
      (BASE64_ALPHABET[(n >>> 6) & 63] ?? "") +
      (BASE64_ALPHABET[n & 63] ?? "");
  }
  const rem = bytes.length - i;
  if (rem === 1) {
    const n = (bytes[i] ?? 0) << 16;
    out +=
      (BASE64_ALPHABET[(n >>> 18) & 63] ?? "") + (BASE64_ALPHABET[(n >>> 12) & 63] ?? "") + "==";
  } else if (rem === 2) {
    const n = ((bytes[i] ?? 0) << 16) | ((bytes[i + 1] ?? 0) << 8);
    out +=
      (BASE64_ALPHABET[(n >>> 18) & 63] ?? "") +
      (BASE64_ALPHABET[(n >>> 12) & 63] ?? "") +
      (BASE64_ALPHABET[(n >>> 6) & 63] ?? "") +
      "=";
  }
  return out;
}

export function decodeBase64Bytes(input: string): Uint8Array {
  const cleaned = input.replaceAll(/\s+/g, "");
  if (cleaned.length === 0 || cleaned.length % 4 !== 0) {
    throw new Error("Invalid base64 payload in .rnqs settings.");
  }
  let padding = 0;
  if (cleaned.endsWith("==")) padding = 2;
  else if (cleaned.endsWith("=")) padding = 1;

  const outLen = (cleaned.length / 4) * 3 - padding;
  const out = new Uint8Array(outLen);
  let outIdx = 0;

  for (let i = 0; i < cleaned.length; i += 4) {
    const c0 = cleaned.charCodeAt(i);
    const c1 = cleaned.charCodeAt(i + 1);
    const c2 = cleaned.charCodeAt(i + 2);
    const c3 = cleaned.charCodeAt(i + 3);
    const v0 = c0 < 128 ? (BASE64_LOOKUP[c0] ?? -1) : -1;
    const v1 = c1 < 128 ? (BASE64_LOOKUP[c1] ?? -1) : -1;
    const isPad2 = c2 === 61;
    const isPad3 = c3 === 61;
    const v2 = isPad2 ? 0 : c2 < 128 ? (BASE64_LOOKUP[c2] ?? -1) : -1;
    const v3 = isPad3 ? 0 : c3 < 128 ? (BASE64_LOOKUP[c3] ?? -1) : -1;
    if (v0 < 0 || v1 < 0 || v2 < 0 || v3 < 0) {
      throw new Error("Invalid base64 character in .rnqs settings.");
    }
    const triple = (v0 << 18) | (v1 << 12) | (v2 << 6) | v3;
    if (outIdx < outLen) out[outIdx++] = (triple >>> 16) & 0xff;
    if (!isPad2 && outIdx < outLen) out[outIdx++] = (triple >>> 8) & 0xff;
    if (!isPad3 && outIdx < outLen) out[outIdx++] = triple & 0xff;
  }
  return out;
}

function makeByteSelected(...bools: readonly boolean[]): number {
  let result = 0;
  for (let i = 0; i < bools.length; i++) {
    if (bools[i]) {
      result |= 1 << i;
    }
  }
  return result;
}

function bit(byte: number, index: number): boolean {
  return ((byte >>> index) & 1) === 1;
}

function writeInt32BE(buf: Uint8Array, offset: number, value: number): void {
  const v = value >>> 0;
  buf[offset] = (v >>> 24) & 0xff;
  buf[offset + 1] = (v >>> 16) & 0xff;
  buf[offset + 2] = (v >>> 8) & 0xff;
  buf[offset + 3] = v & 0xff;
}

function readInt32BE(buf: Uint8Array, offset: number): number {
  return (
    (((buf[offset] ?? 0) << 24) |
      ((buf[offset + 1] ?? 0) << 16) |
      ((buf[offset + 2] ?? 0) << 8) |
      (buf[offset + 3] ?? 0)) >>>
    0
  );
}

function writeUint16LE(buf: Uint8Array, offset: number, value: number): void {
  buf[offset] = value & 0xff;
  buf[offset + 1] = (value >>> 8) & 0xff;
}

function readUint16LE(buf: Uint8Array, offset: number): number {
  return (buf[offset] ?? 0) | ((buf[offset + 1] ?? 0) << 8);
}

function expCurveToByte(curve: ExpCurve): number {
  switch (curve) {
    case "medium_fast":
      return 0;
    case "erratic":
      return 1;
    case "fluctuating":
      return 2;
    case "medium_slow":
      return 3;
    case "fast":
      return 4;
    case "slow":
      return 5;
    default:
      return 0;
  }
}

function expCurveFromByte(value: number): ExpCurve {
  switch (value) {
    case 1:
      return "erratic";
    case 2:
      return "fluctuating";
    case 3:
      return "medium_slow";
    case 4:
      return "fast";
    case 5:
      return "slow";
    default:
      return "medium_fast";
  }
}

function genRestrictionsToInt(g: GenRestrictions): number {
  return makeByteSelected(
    g.allowGen1,
    g.allowGen2,
    g.allowGen3,
    g.allowGen4,
    g.allowGen5,
    g.allowGen6,
    g.allowGen7,
    g.allowEvolutionaryRelatives,
  );
}

function genRestrictionsFromInt(mask: number): GenRestrictions {
  if (mask === 0) {
    return { ...DEFAULT_GEN_RESTRICTIONS };
  }
  return {
    allowGen1: (mask & 1) !== 0,
    allowGen2: (mask & 2) !== 0,
    allowGen3: (mask & 4) !== 0,
    allowGen4: (mask & 8) !== 0,
    allowGen5: (mask & 16) !== 0,
    allowGen6: (mask & 32) !== 0,
    allowGen7: (mask & 64) !== 0,
    allowEvolutionaryRelatives: (mask & 128) !== 0,
  };
}

function clampInt(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.trunc(value)));
}

function restoreEnumFromBits<T extends string>(
  byte: number,
  entries: readonly (readonly [T, number])[],
  fallback: T,
): T {
  for (const [label, bitIdx] of entries) {
    if (bit(byte, bitIdx)) return label;
  }
  return fallback;
}

export function encodeRnqsString(
  settings: RandomizerSettings,
  options?: { readonly romName?: string; readonly customNamesChecksum?: number },
): string {
  const romNameStr = options?.romName ?? "";
  const romNameBytes = new Uint8Array(Math.min(255, romNameStr.length));
  for (let i = 0; i < romNameBytes.length; i++) {
    const code = romNameStr.charCodeAt(i);
    romNameBytes[i] = code <= 0x7f ? code : 0x3f;
  }

  const payloadLen = RNQS_SETTINGS_DATA_LENGTH + 1 + romNameBytes.length;
  const out = new Uint8Array(payloadLen + 8);

  out[0] = makeByteSelected(
    settings.changeImpossibleEvolutions,
    settings.updateMoves,
    settings.updateMovesLegacy,
    settings.randomizeTrainerNames,
    settings.randomizeTrainerClassNames,
    settings.makeEvolutionsEasier,
    settings.removeTimeBasedEvolutions,
  );

  out[1] = makeByteSelected(
    settings.baseStatsFollowEvolutions,
    settings.baseStatisticsMod === "random",
    settings.baseStatisticsMod === "shuffle",
    settings.baseStatisticsMod === "unchanged",
    settings.standardizeExpCurves,
    settings.updateBaseStats,
    settings.baseStatsFollowMegaEvolutions,
    settings.assignEvoStatsRandomly,
  );

  out[2] = makeByteSelected(
    settings.typesMod === "random_follow_evolutions",
    settings.typesMod === "completely_random",
    settings.typesMod === "unchanged",
    settings.raceMode,
    false,
    settings.limitPokemon,
    settings.typesFollowMegaEvolutions,
    settings.dualTypeOnly,
  );

  out[3] = makeByteSelected(
    settings.abilitiesMod === "unchanged",
    settings.abilitiesMod === "randomize",
    settings.allowWonderGuard,
    settings.abilitiesFollowEvolutions,
    settings.banTrappingAbilities,
    settings.banNegativeAbilities,
    settings.banBadAbilities,
    settings.abilitiesFollowMegaEvolutions,
  );

  out[4] = makeByteSelected(
    settings.startersMod === "custom",
    settings.startersMod === "completely_random",
    settings.startersMod === "unchanged",
    settings.startersMod === "random_with_two_evolutions",
    settings.randomizeStartersHeldItems,
    settings.banBadRandomStarterHeldItems,
    settings.allowStarterAltFormes,
  );

  // PokeRandoZX stores (customStarters[i] - 1) where 0 means "Random" and 1+ is species index.
  writeUint16LE(out, 5, clampInt(settings.customStarters[0], 0, 2000));
  writeUint16LE(out, 7, clampInt(settings.customStarters[1], 0, 2000));
  writeUint16LE(out, 9, clampInt(settings.customStarters[2], 0, 2000));

  const guaranteedMoveCount = clampInt(settings.guaranteedMoveCount, 2, 4);
  out[11] =
    makeByteSelected(
      settings.movesetsMod === "completely_random",
      settings.movesetsMod === "random_prefer_same_type",
      settings.movesetsMod === "unchanged",
      settings.movesetsMod === "metronome_only",
      settings.startWithGuaranteedMoves,
      settings.reorderDamagingMoves,
    ) |
    ((guaranteedMoveCount - 2) << 6);

  out[12] =
    (settings.movesetsForceGoodDamaging ? 0x80 : 0) |
    clampInt(settings.movesetsGoodDamagingPercent, 0, 100);

  out[13] = makeByteSelected(
    settings.trainersMod === "unchanged",
    settings.trainersMod === "random",
    settings.trainersMod === "distributed",
    settings.trainersMod === "main_playthrough",
    settings.trainersMod === "type_themed",
    settings.trainersMod === "type_themed_elite4_gyms",
  );

  out[14] =
    (settings.trainersForceFullyEvolved ? 0x80 : 0) |
    clampInt(settings.trainersForceFullyEvolvedLevel, 1, 100);

  out[15] = makeByteSelected(
    settings.wildPokemonRestrictionMod === "catch_em_all",
    settings.wildPokemonMod === "area_mapping",
    settings.wildPokemonRestrictionMod === "none",
    settings.wildPokemonRestrictionMod === "type_theme_areas",
    settings.wildPokemonMod === "global_mapping",
    settings.wildPokemonMod === "random",
    settings.wildPokemonMod === "unchanged",
    settings.useTimeBasedEncounters,
  );

  out[16] = makeByteSelected(
    settings.useMinimumCatchRate,
    settings.blockWildLegendaries,
    settings.wildPokemonRestrictionMod === "similar_strength",
    settings.randomizeWildPokemonHeldItems,
    settings.banBadRandomWildPokemonHeldItems,
    false,
    false,
    settings.balanceShakingGrass,
  );

  out[17] = makeByteSelected(
    settings.staticPokemonMod === "unchanged",
    settings.staticPokemonMod === "random_matching",
    settings.staticPokemonMod === "completely_random",
    settings.staticPokemonMod === "similar_strength",
    settings.limitMainGameLegendaries,
    settings.limit600,
    settings.allowStaticAltFormes,
    settings.swapStaticMegaEvos,
  );

  out[18] = makeByteSelected(
    settings.tmsHmsCompatibilityMod === "completely_random",
    settings.tmsHmsCompatibilityMod === "random_prefer_type",
    settings.tmsHmsCompatibilityMod === "unchanged",
    settings.tmsMod === "random",
    settings.tmsMod === "unchanged",
    settings.tmLevelUpMoveSanity,
    settings.keepFieldMoveTMs,
    settings.tmsHmsCompatibilityMod === "full",
  );

  out[19] = makeByteSelected(
    settings.fullHMCompat,
    settings.tmsFollowEvolutions,
    settings.tutorFollowEvolutions,
  );

  out[20] =
    (settings.tmsForceGoodDamaging ? 0x80 : 0) | clampInt(settings.tmsGoodDamagingPercent, 0, 100);

  out[21] = makeByteSelected(
    settings.moveTutorsCompatibilityMod === "completely_random",
    settings.moveTutorsCompatibilityMod === "random_prefer_type",
    settings.moveTutorsCompatibilityMod === "unchanged",
    settings.moveTutorMovesMod === "random",
    settings.moveTutorMovesMod === "unchanged",
    settings.tutorLevelUpMoveSanity,
    settings.keepFieldMoveTutors,
    settings.moveTutorsCompatibilityMod === "full",
  );

  out[22] =
    (settings.tutorsForceGoodDamaging ? 0x80 : 0) |
    clampInt(settings.tutorsGoodDamagingPercent, 0, 100);

  out[23] = makeByteSelected(
    settings.inGameTradesMod === "randomize_given_and_requested",
    settings.inGameTradesMod === "randomize_given",
    settings.randomizeInGameTradesItems,
    settings.randomizeInGameTradesIVs,
    settings.randomizeInGameTradesNicknames,
    settings.randomizeInGameTradesOTs,
    settings.inGameTradesMod === "unchanged",
  );

  out[24] = makeByteSelected(
    settings.fieldItemsMod === "random",
    settings.fieldItemsMod === "shuffle",
    settings.fieldItemsMod === "unchanged",
    settings.banBadRandomFieldItems,
    settings.fieldItemsMod === "random_even",
  );

  out[25] = makeByteSelected(
    settings.randomizeMovePowers,
    settings.randomizeMoveAccuracies,
    settings.randomizeMovePPs,
    settings.randomizeMoveTypes,
    settings.randomizeMoveCategory,
    settings.correctStaticMusic,
  );

  out[26] = makeByteSelected(
    settings.evolutionsMod === "unchanged",
    settings.evolutionsMod === "random",
    settings.evosSimilarStrength,
    settings.evosSameTyping,
    settings.evosMaxThreeStages,
    settings.evosForceChange,
    settings.evosAllowAltFormes,
    settings.evolutionsMod === "random_every_level",
  );

  out[27] = makeByteSelected(
    settings.trainersUsePokemonOfSimilarStrength,
    settings.rivalCarriesStarterThroughout,
    settings.trainersMatchTypingDistribution,
    settings.trainersBlockLegendaries,
    settings.trainersBlockEarlyWonderGuard,
    settings.swapTrainerMegaEvos,
    settings.shinyChance,
    settings.betterTrainerMovesets,
  );

  writeInt32BE(out, 28, settings.limitPokemon ? genRestrictionsToInt(settings.genRestrictions) : 0);
  writeInt32BE(out, 32, settings.miscTweaksMask >>> 0);

  out[36] =
    (settings.trainersLevelModified ? 0x80 : 0) |
    (clampInt(settings.trainersLevelModifier, -50, 50) + 50);

  out[37] = makeByteSelected(
    settings.shopItemsMod === "random",
    settings.shopItemsMod === "shuffle",
    settings.shopItemsMod === "unchanged",
    settings.banBadRandomShopItems,
    settings.banRegularShopItems,
    settings.banOPShopItems,
    settings.balanceShopPrices,
    settings.guaranteeEvolutionItems,
  );

  out[38] =
    (settings.wildLevelsModified ? 0x80 : 0) | (clampInt(settings.wildLevelModifier, -50, 50) + 50);

  out[39] = makeByteSelected(
    settings.expCurveMod === "legendaries",
    settings.expCurveMod === "strong_legendaries",
    settings.expCurveMod === "all",
    settings.blockBrokenMovesetMoves,
    settings.blockBrokenTMMoves,
    settings.blockBrokenTutorMoves,
    settings.allowTrainerAlternateFormes,
    settings.allowWildAltFormes,
  );

  out[40] =
    (settings.doubleBattleMode ? 0x01 : 0) |
    ((clampInt(settings.additionalBossTrainerPokemon, 0, 5) & 0x07) << 1) |
    ((clampInt(settings.additionalImportantTrainerPokemon, 0, 5) & 0x07) << 4) |
    (settings.weighDuplicateAbilitiesTogether ? 0x80 : 0);

  out[41] =
    (clampInt(settings.additionalRegularTrainerPokemon, 0, 5) & 0x07) |
    (settings.auraMod === "unchanged" ? 0x08 : 0) |
    (settings.auraMod === "random" ? 0x10 : 0) |
    (settings.auraMod === "same_strength" ? 0x20 : 0) |
    (settings.evolutionMovesForAll ? 0x40 : 0) |
    (settings.guaranteeXItems ? 0x80 : 0);

  out[42] = makeByteSelected(
    settings.totemPokemonMod === "unchanged",
    settings.totemPokemonMod === "random",
    settings.totemPokemonMod === "similar_strength",
    settings.allyPokemonMod === "unchanged",
    settings.allyPokemonMod === "random",
    settings.allyPokemonMod === "similar_strength",
    settings.randomizeTotemHeldItems,
    settings.allowTotemAltFormes,
  );

  out[43] =
    (settings.totemLevelsModified ? 0x80 : 0) |
    (clampInt(settings.totemLevelModifier, -50, 50) + 50);

  out[44] = clampInt(settings.updateBaseStatsToGeneration, 0, 9);
  out[45] = clampInt(settings.updateMovesToGeneration, 0, 9);
  out[46] = expCurveToByte(settings.selectedExpCurve);
  out[47] =
    (settings.staticLevelModified ? 0x80 : 0) |
    (clampInt(settings.staticLevelModifier, -50, 50) + 50);

  out[48] = makeByteSelected(
    settings.randomizeHeldItemsForBossTrainerPokemon,
    settings.randomizeHeldItemsForImportantTrainerPokemon,
    settings.randomizeHeldItemsForRegularTrainerPokemon,
    settings.consumableItemsOnlyForTrainerPokemon,
    settings.sensibleItemsOnlyForTrainerPokemon,
    settings.highestLevelOnlyGetsItemsForTrainerPokemon,
    settings.ensureTwoAbilities,
  );

  out[49] = makeByteSelected(
    settings.pickupItemsMod === "random",
    settings.pickupItemsMod === "unchanged",
    settings.banBadRandomPickupItems,
    settings.banIrregularAltFormes,
  );

  out[50] =
    (clampInt(settings.eliteFourUniquePokemonNumber, 0, 2) & 0x07) |
    (((clampInt(settings.minimumCatchRateLevel, 1, 5) - 1) & 0x07) << 3);

  out[RNQS_SETTINGS_DATA_LENGTH] = romNameBytes.length;
  out.set(romNameBytes, RNQS_SETTINGS_DATA_LENGTH + 1);

  const crc = computeCrc32(out, payloadLen);
  writeInt32BE(out, payloadLen, crc);
  writeInt32BE(out, payloadLen + 4, options?.customNamesChecksum ?? 0);

  return encodeBase64Bytes(out);
}

export function encodeRnqsBytes(
  settings: RandomizerSettings,
  options?: {
    readonly version?: number;
    readonly romName?: string;
    readonly customNamesChecksum?: number;
  },
): Uint8Array {
  const b64 = encodeRnqsString(settings, options);
  const out = new Uint8Array(8 + b64.length);
  writeInt32BE(out, 0, options?.version ?? RNQS_ENCODE_VERSION);
  writeInt32BE(out, 4, b64.length);
  for (let i = 0; i < b64.length; i++) {
    out[8 + i] = b64.charCodeAt(i);
  }
  return out;
}

function upgradeLegacySettingsBlock(oldVersion: number, raw: Uint8Array): Uint8Array {
  const buf = new Uint8Array(Math.max(256, raw.length + 16));
  buf.set(raw, 0);
  let len = raw.length;

  const insertByte = (position: number, value: number) => {
    for (let j = len; j > position; j--) {
      buf[j] = buf[j - 1] ?? 0;
    }
    buf[position] = value & 0xff;
    len++;
  };

  if (oldVersion < 314) {
    insertByte(46, 0);
    insertByte(47, 50);
  }

  if (oldVersion < 315) {
    const oldTweaks = readInt32BE(buf, 32);
    writeInt32BE(buf, 32, oldTweaks & ~MISC_TWEAK_BITS.forceChallengeMode);
    insertByte(48, 0);
  }

  if (oldVersion < 317) {
    insertByte(49, 0);
    const genMask = readInt32BE(buf, 28) & 127;
    writeInt32BE(buf, 28, genMask);
  }

  if (oldVersion < 319) {
    for (const offset of [5, 7, 9]) {
      writeUint16LE(buf, offset, (readUint16LE(buf, offset) + 1) & 0xffff);
    }
    insertByte(50, 0);
  }

  if (oldVersion < 321) {
    const oldMinCatchRate = (((buf[16] ?? 0) & 0x60) >>> 5) + 1;
    buf[16] = (buf[16] ?? 0) & ~0x60;
    buf[50] = (buf[50] ?? 0) | ((oldMinCatchRate - 1) << 3);
  }

  const crc = computeCrc32(buf, len - 8);
  writeInt32BE(buf, len - 8, crc);
  return buf.slice(0, len);
}

export function decodeRnqsString(settingsString: string): RandomizerSettings {
  const data = decodeBase64Bytes(settingsString);
  return decodeSettingsDataBlock(data);
}

function decodeSettingsDataBlock(data: Uint8Array): RandomizerSettings {
  if (data.length < RNQS_SETTINGS_DATA_LENGTH + 9) {
    throw new Error("Invalid .rnqs payload: data block is too short.");
  }

  const payloadLen = data.length - 8;
  const expectedCrc = readInt32BE(data, payloadLen);
  const actualCrc = computeCrc32(data, payloadLen);
  if (expectedCrc !== actualCrc) {
    throw new Error("Invalid .rnqs payload: CRC-32 checksum mismatch.");
  }

  const romNameLen = data[RNQS_SETTINGS_DATA_LENGTH] ?? 0;
  if (RNQS_SETTINGS_DATA_LENGTH + 1 + romNameLen !== payloadLen) {
    throw new Error("Invalid .rnqs payload: unexpected ROM name length.");
  }

  const b = (idx: number) => data[idx] ?? 0;

  const customStarter = (offset: number): number => {
    const raw = readUint16LE(data, offset);
    if (raw === 0xffff) return 0;
    return clampInt(raw, 0, 2000);
  };

  const genMask = readInt32BE(data, 28);
  const miscTweaksMask = readInt32BE(data, 32) & 0x7fffffff;

  const wildRestriction: WildPokemonRestrictionMod = bit(b(15), 2)
    ? "none"
    : bit(b(16), 2)
      ? "similar_strength"
      : bit(b(15), 0)
        ? "catch_em_all"
        : bit(b(15), 3)
          ? "type_theme_areas"
          : "none";

  return {
    limitPokemon: bit(b(2), 5),
    genRestrictions: genRestrictionsFromInt(genMask),
    raceMode: bit(b(2), 3),
    banIrregularAltFormes: bit(b(49), 3),

    baseStatisticsMod: restoreEnumFromBits<BaseStatisticsMod>(
      b(1),
      [
        ["unchanged", 3],
        ["shuffle", 2],
        ["random", 1],
      ],
      "unchanged",
    ),
    baseStatsFollowEvolutions: bit(b(1), 0),
    baseStatsFollowMegaEvolutions: bit(b(1), 6),
    assignEvoStatsRandomly: bit(b(1), 7),
    updateBaseStats: bit(b(1), 5),
    updateBaseStatsToGeneration: clampInt(b(44), 0, 9),
    standardizeExpCurves: bit(b(1), 4),
    selectedExpCurve: expCurveFromByte(b(46)),
    expCurveMod: restoreEnumFromBits<ExpCurveMod>(
      b(39),
      [
        ["legendaries", 0],
        ["strong_legendaries", 1],
        ["all", 2],
      ],
      "legendaries",
    ),

    typesMod: restoreEnumFromBits<TypesMod>(
      b(2),
      [
        ["unchanged", 2],
        ["random_follow_evolutions", 0],
        ["completely_random", 1],
      ],
      "unchanged",
    ),
    typesFollowMegaEvolutions: bit(b(2), 6),
    dualTypeOnly: bit(b(2), 7),

    abilitiesMod: restoreEnumFromBits<AbilitiesMod>(
      b(3),
      [
        ["unchanged", 0],
        ["randomize", 1],
      ],
      "unchanged",
    ),
    allowWonderGuard: bit(b(3), 2),
    abilitiesFollowEvolutions: bit(b(3), 3),
    abilitiesFollowMegaEvolutions: bit(b(3), 7),
    banTrappingAbilities: bit(b(3), 4),
    banNegativeAbilities: bit(b(3), 5),
    banBadAbilities: bit(b(3), 6),
    weighDuplicateAbilitiesTogether: bit(b(40), 7),
    ensureTwoAbilities: bit(b(48), 6),

    evolutionsMod: restoreEnumFromBits<EvolutionsMod>(
      b(26),
      [
        ["unchanged", 0],
        ["random", 1],
        ["random_every_level", 7],
      ],
      "unchanged",
    ),
    evosSimilarStrength: bit(b(26), 2),
    evosSameTyping: bit(b(26), 3),
    evosMaxThreeStages: bit(b(26), 4),
    evosForceChange: bit(b(26), 5),
    evosAllowAltFormes: bit(b(26), 6),
    changeImpossibleEvolutions: bit(b(0), 0),
    makeEvolutionsEasier: bit(b(0), 5),
    removeTimeBasedEvolutions: bit(b(0), 6),

    startersMod: restoreEnumFromBits<StartersMod>(
      b(4),
      [
        ["unchanged", 2],
        ["custom", 0],
        ["completely_random", 1],
        ["random_with_two_evolutions", 3],
      ],
      "unchanged",
    ),
    customStarters: [customStarter(5), customStarter(7), customStarter(9)],
    allowStarterAltFormes: bit(b(4), 6),
    randomizeStartersHeldItems: bit(b(4), 4),
    banBadRandomStarterHeldItems: bit(b(4), 5),

    staticPokemonMod: restoreEnumFromBits<StaticPokemonMod>(
      b(17),
      [
        ["unchanged", 0],
        ["random_matching", 1],
        ["completely_random", 2],
        ["similar_strength", 3],
      ],
      "unchanged",
    ),
    limitMainGameLegendaries: bit(b(17), 4),
    limit600: bit(b(17), 5),
    allowStaticAltFormes: bit(b(17), 6),
    swapStaticMegaEvos: bit(b(17), 7),
    staticLevelModified: bit(b(47), 7),
    staticLevelModifier: clampInt((b(47) & 0x7f) - 50, -50, 50),
    correctStaticMusic: bit(b(25), 5),

    inGameTradesMod: restoreEnumFromBits<InGameTradesMod>(
      b(23),
      [
        ["unchanged", 6],
        ["randomize_given", 1],
        ["randomize_given_and_requested", 0],
      ],
      "unchanged",
    ),
    randomizeInGameTradesNicknames: bit(b(23), 4),
    randomizeInGameTradesOTs: bit(b(23), 5),
    randomizeInGameTradesIVs: bit(b(23), 3),
    randomizeInGameTradesItems: bit(b(23), 2),

    randomizeMovePowers: bit(b(25), 0),
    randomizeMoveAccuracies: bit(b(25), 1),
    randomizeMovePPs: bit(b(25), 2),
    randomizeMoveTypes: bit(b(25), 3),
    randomizeMoveCategory: bit(b(25), 4),
    updateMoves: bit(b(0), 1),
    updateMovesToGeneration: clampInt(b(45), 0, 9),
    updateMovesLegacy: bit(b(0), 2),

    movesetsMod: restoreEnumFromBits<MovesetsMod>(
      b(11),
      [
        ["unchanged", 2],
        ["random_prefer_same_type", 1],
        ["completely_random", 0],
        ["metronome_only", 3],
      ],
      "unchanged",
    ),
    startWithGuaranteedMoves: bit(b(11), 4),
    guaranteedMoveCount: clampInt(((b(11) & 0xc0) >>> 6) + 2, 2, 4),
    reorderDamagingMoves: bit(b(11), 5),
    movesetsForceGoodDamaging: bit(b(12), 7),
    movesetsGoodDamagingPercent: clampInt(b(12) & 0x7f, 0, 100),
    blockBrokenMovesetMoves: bit(b(39), 3),
    evolutionMovesForAll: bit(b(41), 6),

    trainersMod: restoreEnumFromBits<TrainersMod>(
      b(13),
      [
        ["unchanged", 0],
        ["random", 1],
        ["distributed", 2],
        ["main_playthrough", 3],
        ["type_themed", 4],
        ["type_themed_elite4_gyms", 5],
      ],
      "unchanged",
    ),
    rivalCarriesStarterThroughout: bit(b(27), 1),
    trainersUsePokemonOfSimilarStrength: bit(b(27), 0),
    trainersMatchTypingDistribution: bit(b(27), 2),
    trainersBlockLegendaries: bit(b(27), 3),
    trainersBlockEarlyWonderGuard: bit(b(27), 4),
    randomizeTrainerNames: bit(b(0), 3),
    randomizeTrainerClassNames: bit(b(0), 4),
    trainersForceFullyEvolved: bit(b(14), 7),
    trainersForceFullyEvolvedLevel: clampInt(b(14) & 0x7f, 1, 100),
    trainersLevelModified: bit(b(36), 7),
    trainersLevelModifier: clampInt((b(36) & 0x7f) - 50, -50, 50),
    eliteFourUniquePokemonNumber: clampInt(b(50) & 0x07, 0, 2),
    allowTrainerAlternateFormes: bit(b(39), 6),
    swapTrainerMegaEvos: bit(b(27), 5),
    additionalBossTrainerPokemon: clampInt((b(40) & 0x0e) >>> 1, 0, 5),
    additionalImportantTrainerPokemon: clampInt((b(40) & 0x70) >>> 4, 0, 5),
    additionalRegularTrainerPokemon: clampInt(b(41) & 0x07, 0, 5),
    randomizeHeldItemsForBossTrainerPokemon: bit(b(48), 0),
    randomizeHeldItemsForImportantTrainerPokemon: bit(b(48), 1),
    randomizeHeldItemsForRegularTrainerPokemon: bit(b(48), 2),
    consumableItemsOnlyForTrainerPokemon: bit(b(48), 3),
    sensibleItemsOnlyForTrainerPokemon: bit(b(48), 4),
    highestLevelOnlyGetsItemsForTrainerPokemon: bit(b(48), 5),
    doubleBattleMode: bit(b(40), 0),
    shinyChance: bit(b(27), 6),
    betterTrainerMovesets: bit(b(27), 7),

    wildPokemonMod: restoreEnumFromBits<WildPokemonMod>(
      b(15),
      [
        ["unchanged", 6],
        ["random", 5],
        ["area_mapping", 1],
        ["global_mapping", 4],
      ],
      "unchanged",
    ),
    wildPokemonRestrictionMod: wildRestriction,
    useTimeBasedEncounters: bit(b(15), 7),
    blockWildLegendaries: bit(b(16), 1),
    useMinimumCatchRate: bit(b(16), 0),
    minimumCatchRateLevel: clampInt(((b(50) & 0x38) >>> 3) + 1, 1, 5),
    randomizeWildPokemonHeldItems: bit(b(16), 3),
    banBadRandomWildPokemonHeldItems: bit(b(16), 4),
    balanceShakingGrass: bit(b(16), 7),
    wildLevelsModified: bit(b(38), 7),
    wildLevelModifier: clampInt((b(38) & 0x7f) - 50, -50, 50),
    allowWildAltFormes: bit(b(39), 7),

    totemPokemonMod: restoreEnumFromBits<TotemPokemonMod>(
      b(42),
      [
        ["unchanged", 0],
        ["random", 1],
        ["similar_strength", 2],
      ],
      "unchanged",
    ),
    allyPokemonMod: restoreEnumFromBits<TotemPokemonMod>(
      b(42),
      [
        ["unchanged", 3],
        ["random", 4],
        ["similar_strength", 5],
      ],
      "unchanged",
    ),
    auraMod: restoreEnumFromBits<AuraMod>(
      b(41),
      [
        ["unchanged", 3],
        ["random", 4],
        ["same_strength", 5],
      ],
      "unchanged",
    ),
    randomizeTotemHeldItems: bit(b(42), 6),
    totemLevelsModified: bit(b(43), 7),
    totemLevelModifier: clampInt((b(43) & 0x7f) - 50, -50, 50),
    allowTotemAltFormes: bit(b(42), 7),

    tmsMod: restoreEnumFromBits<TMsMod>(
      b(18),
      [
        ["unchanged", 4],
        ["random", 3],
      ],
      "unchanged",
    ),
    tmsHmsCompatibilityMod: restoreEnumFromBits<MoveCompatMod>(
      b(18),
      [
        ["unchanged", 2],
        ["random_prefer_type", 1],
        ["completely_random", 0],
        ["full", 7],
      ],
      "unchanged",
    ),
    tmLevelUpMoveSanity: bit(b(18), 5),
    keepFieldMoveTMs: bit(b(18), 6),
    fullHMCompat: bit(b(19), 0),
    tmsForceGoodDamaging: bit(b(20), 7),
    tmsGoodDamagingPercent: clampInt(b(20) & 0x7f, 0, 100),
    blockBrokenTMMoves: bit(b(39), 4),
    tmsFollowEvolutions: bit(b(19), 1),

    moveTutorMovesMod: restoreEnumFromBits<TMsMod>(
      b(21),
      [
        ["unchanged", 4],
        ["random", 3],
      ],
      "unchanged",
    ),
    moveTutorsCompatibilityMod: restoreEnumFromBits<MoveCompatMod>(
      b(21),
      [
        ["unchanged", 2],
        ["random_prefer_type", 1],
        ["completely_random", 0],
        ["full", 7],
      ],
      "unchanged",
    ),
    tutorLevelUpMoveSanity: bit(b(21), 5),
    keepFieldMoveTutors: bit(b(21), 6),
    tutorsForceGoodDamaging: bit(b(22), 7),
    tutorsGoodDamagingPercent: clampInt(b(22) & 0x7f, 0, 100),
    blockBrokenTutorMoves: bit(b(39), 5),
    tutorFollowEvolutions: bit(b(19), 2),

    fieldItemsMod: restoreEnumFromBits<FieldItemsMod>(
      b(24),
      [
        ["unchanged", 2],
        ["shuffle", 1],
        ["random", 0],
        ["random_even", 4],
      ],
      "unchanged",
    ),
    banBadRandomFieldItems: bit(b(24), 3),

    shopItemsMod: restoreEnumFromBits<ShopItemsMod>(
      b(37),
      [
        ["unchanged", 2],
        ["shuffle", 1],
        ["random", 0],
      ],
      "unchanged",
    ),
    banBadRandomShopItems: bit(b(37), 3),
    banRegularShopItems: bit(b(37), 4),
    banOPShopItems: bit(b(37), 5),
    balanceShopPrices: bit(b(37), 6),
    guaranteeEvolutionItems: bit(b(37), 7),
    guaranteeXItems: bit(b(41), 7),

    pickupItemsMod: restoreEnumFromBits<PickupItemsMod>(
      b(49),
      [
        ["unchanged", 1],
        ["random", 0],
      ],
      "unchanged",
    ),
    banBadRandomPickupItems: bit(b(49), 2),

    miscTweaksMask,
  };
}

export function decodeRnqsBytes(bytes: Uint8Array): {
  readonly version: number;
  readonly settings: RandomizerSettings;
} {
  if (bytes.length < 16) {
    throw new Error("Invalid .rnqs file: file is too small.");
  }
  const version = readInt32BE(bytes, 0);
  if (version < RNQS_MIN_SUPPORTED_VERSION) {
    throw new Error(
      `Unsupported .rnqs version (${version}). Only Universal Pokemon Randomizer ZX v4.0+ files are supported.`,
    );
  }
  if (version > RNQS_MAX_SUPPORTED_VERSION) {
    throw new Error(
      `Unsupported .rnqs version (${version}). This file was created by a newer version of PokeRandoZX.`,
    );
  }
  const strLength = readInt32BE(bytes, 4);
  if (strLength <= 0 || 8 + strLength > bytes.length) {
    throw new Error("Invalid .rnqs file: declared settings length is out of bounds.");
  }
  let settingsString = "";
  for (let i = 0; i < strLength; i++) {
    settingsString += String.fromCharCode(bytes[8 + i] ?? 0);
  }

  let data = decodeBase64Bytes(settingsString);
  if (version < RNQS_ENCODE_VERSION) {
    data = upgradeLegacySettingsBlock(version, data);
  }
  return {
    version,
    settings: decodeSettingsDataBlock(data),
  };
}

export function decodeRnqsFromBase64(bytesBase64: string): {
  readonly version: number;
  readonly settings: RandomizerSettings;
} {
  return decodeRnqsBytes(decodeBase64Bytes(bytesBase64));
}

export function getGameGeneration(gameId: string | null | undefined): 3 | 4 | 5 | null {
  if (!gameId) return null;
  switch (gameId) {
    case "firered":
    case "leafgreen":
    case "ruby":
    case "sapphire":
    case "emerald":
      return 3;
    case "diamond":
    case "pearl":
    case "platinum":
    case "heartgold":
    case "soulsilver":
      return 4;
    case "black":
    case "white":
    case "black2":
    case "white2":
      return 5;
    default:
      return null;
  }
}

export function hasMiscTweak(mask: number, tweakBit: number): boolean {
  return (mask & tweakBit) !== 0;
}

export function toggleMiscTweak(mask: number, tweakBit: number, enabled: boolean): number {
  return enabled ? (mask | tweakBit) >>> 0 : (mask & ~tweakBit) >>> 0;
}

export type RandomizerCategoryId =
  | "general"
  | "traits"
  | "evolutions"
  | "starters_statics"
  | "wild"
  | "trainers"
  | "moves_tms"
  | "items_tweaks";

export function countCategoryChanges(s: RandomizerSettings): Record<RandomizerCategoryId, number> {
  const general =
    (s.limitPokemon ? 1 : 0) + (s.banIrregularAltFormes ? 1 : 0) + (s.raceMode ? 1 : 0);

  const traits =
    (s.baseStatisticsMod !== "unchanged" ? 1 : 0) +
    (s.updateBaseStats ? 1 : 0) +
    (s.standardizeExpCurves ? 1 : 0) +
    (s.typesMod !== "unchanged" ? 1 : 0) +
    (s.abilitiesMod !== "unchanged" ? 1 : 0);

  const evolutions =
    (s.evolutionsMod !== "unchanged" ? 1 : 0) +
    (s.changeImpossibleEvolutions ? 1 : 0) +
    (s.makeEvolutionsEasier ? 1 : 0) +
    (s.removeTimeBasedEvolutions ? 1 : 0);

  const startersStatics =
    (s.startersMod !== "unchanged" ? 1 : 0) +
    (s.randomizeStartersHeldItems ? 1 : 0) +
    (s.staticPokemonMod !== "unchanged" ? 1 : 0) +
    (s.staticLevelModified ? 1 : 0) +
    (s.inGameTradesMod !== "unchanged" ? 1 : 0);

  const wild =
    (s.wildPokemonMod !== "unchanged" ? 1 : 0) +
    (s.useMinimumCatchRate ? 1 : 0) +
    (s.randomizeWildPokemonHeldItems ? 1 : 0) +
    (s.wildLevelsModified ? 1 : 0);

  const trainers =
    (s.trainersMod !== "unchanged" ? 1 : 0) +
    (s.trainersLevelModified ? 1 : 0) +
    (s.doubleBattleMode ? 1 : 0) +
    (s.additionalBossTrainerPokemon > 0 ||
    s.additionalImportantTrainerPokemon > 0 ||
    s.additionalRegularTrainerPokemon > 0
      ? 1
      : 0) +
    (s.randomizeHeldItemsForBossTrainerPokemon ||
    s.randomizeHeldItemsForImportantTrainerPokemon ||
    s.randomizeHeldItemsForRegularTrainerPokemon
      ? 1
      : 0) +
    (s.betterTrainerMovesets ? 1 : 0) +
    (s.randomizeTrainerNames || s.randomizeTrainerClassNames ? 1 : 0);

  const movesTms =
    (s.randomizeMovePowers ||
    s.randomizeMoveAccuracies ||
    s.randomizeMovePPs ||
    s.randomizeMoveTypes ||
    s.randomizeMoveCategory
      ? 1
      : 0) +
    (s.updateMoves ? 1 : 0) +
    (s.movesetsMod !== "unchanged" ? 1 : 0) +
    (s.tmsMod !== "unchanged" ? 1 : 0) +
    (s.tmsHmsCompatibilityMod !== "unchanged" || s.fullHMCompat ? 1 : 0) +
    (s.moveTutorMovesMod !== "unchanged" ? 1 : 0) +
    (s.moveTutorsCompatibilityMod !== "unchanged" ? 1 : 0);

  let tweakCount = 0;
  let m = s.miscTweaksMask >>> 0;
  while (m !== 0) {
    tweakCount += m & 1;
    m >>>= 1;
  }

  const itemsTweaks =
    (s.fieldItemsMod !== "unchanged" ? 1 : 0) +
    (s.shopItemsMod !== "unchanged" ? 1 : 0) +
    (s.pickupItemsMod !== "unchanged" ? 1 : 0) +
    (tweakCount > 0 ? 1 : 0);

  return {
    general,
    traits,
    evolutions,
    starters_statics: startersStatics,
    wild,
    trainers,
    moves_tms: movesTms,
    items_tweaks: itemsTweaks,
  };
}

export function isRandomizerSettingsModified(s: RandomizerSettings): boolean {
  const counts = countCategoryChanges(s);
  return Object.values(counts).some((c) => c > 0);
}

export function formatRandomizerSummaryParts(s: RandomizerSettings): readonly string[] {
  const parts: string[] = [];

  if (s.wildPokemonMod !== "unchanged") {
    const modeLabel =
      s.wildPokemonMod === "area_mapping"
        ? "Area 1:1"
        : s.wildPokemonMod === "global_mapping"
          ? "Global 1:1"
          : "Random";
    const ruleSuffix =
      s.wildPokemonRestrictionMod === "similar_strength"
        ? " (Similar BST)"
        : s.wildPokemonRestrictionMod === "catch_em_all"
          ? " (Catch 'Em All)"
          : s.wildPokemonRestrictionMod === "type_theme_areas"
            ? " (Type Areas)"
            : "";
    parts.push(`Wild: ${modeLabel}${ruleSuffix}`);
  }

  if (s.trainersMod !== "unchanged") {
    const modeLabel =
      s.trainersMod === "type_themed"
        ? "Type Themed"
        : s.trainersMod === "type_themed_elite4_gyms"
          ? "Gym/E4 Types"
          : s.trainersMod === "distributed"
            ? "Even Spread"
            : s.trainersMod === "main_playthrough"
              ? "Even Main"
              : "Random";
    const lvSuffix =
      s.trainersLevelModified && s.trainersLevelModifier !== 0
        ? ` ${s.trainersLevelModifier > 0 ? "+" : ""}${s.trainersLevelModifier}%`
        : "";
    parts.push(`Trainers: ${modeLabel}${lvSuffix}`);
  } else if (s.trainersLevelModified && s.trainersLevelModifier !== 0) {
    parts.push(`Trainer Lv ${s.trainersLevelModifier > 0 ? "+" : ""}${s.trainersLevelModifier}%`);
  }

  if (s.startersMod !== "unchanged") {
    const starterLabel =
      s.startersMod === "random_with_two_evolutions"
        ? "3-Stage Random"
        : s.startersMod === "custom"
          ? "Custom"
          : "Random";
    parts.push(`Starters: ${starterLabel}`);
  }

  if (s.staticPokemonMod !== "unchanged") {
    parts.push(
      s.staticPokemonMod === "random_matching"
        ? "Statics: Matched"
        : s.staticPokemonMod === "similar_strength"
          ? "Statics: Similar BST"
          : "Statics: Random",
    );
  }

  if (s.abilitiesMod === "randomize") parts.push("Random Abilities");
  if (s.typesMod !== "unchanged") parts.push("Random Types");
  if (s.baseStatisticsMod !== "unchanged") {
    parts.push(s.baseStatisticsMod === "shuffle" ? "Shuffled Stats" : "Random Stats");
  }
  if (s.movesetsMod !== "unchanged") {
    parts.push(s.movesetsMod === "metronome_only" ? "Metronome Only" : "Random Movesets");
  }
  if (s.evolutionsMod !== "unchanged") {
    parts.push(s.evolutionsMod === "random_every_level" ? "Evo Every Level" : "Random Evos");
  }
  if (s.changeImpossibleEvolutions) parts.push("Fix Impossible Evos");
  if (s.makeEvolutionsEasier) parts.push("Easier Evos");
  if (s.tmsMod === "random") parts.push("Random TMs");
  if (s.fieldItemsMod !== "unchanged") parts.push("Random Field Items");
  if (s.shopItemsMod !== "unchanged") parts.push("Random Shops");
  if (s.useMinimumCatchRate) {
    parts.push(
      s.minimumCatchRateLevel === 5
        ? "Guaranteed Catch"
        : `Min Catch Lv ${s.minimumCatchRateLevel}`,
    );
  }
  if (s.doubleBattleMode) parts.push("Double Battles");

  let tweakCount = 0;
  let m = s.miscTweaksMask >>> 0;
  while (m !== 0) {
    tweakCount += m & 1;
    m >>>= 1;
  }
  if (tweakCount > 0) {
    parts.push(`${tweakCount} ROM ${tweakCount === 1 ? "Tweak" : "Tweaks"}`);
  }

  return parts;
}
