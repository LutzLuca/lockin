import { Schema } from "effect";
import { NonEmptyStringSchema } from "./rules.ts";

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

export const TmCompatModSchema = Schema.Literals([
  "unchanged",
  "vanilla_by_move",
  "random_prefer_type",
  "completely_random",
  "full",
]);
export type TmCompatMod = Schema.Schema.Type<typeof TmCompatModSchema>;

export const RandomizerPostOptionsSchema = Schema.Struct({
  tmCompatByVanillaLearnset: Schema.Boolean,
});
export type RandomizerPostOptions = Schema.Schema.Type<typeof RandomizerPostOptionsSchema>;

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
  tmsHmsCompatibilityMod: TmCompatModSchema,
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

export type RandomizerSettingKey<T> = {
  [K in keyof RandomizerSettings]: RandomizerSettings[K] extends T ? K : never;
}[keyof RandomizerSettings];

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

export const DEFAULT_NEW_RANDOMIZER_SETTINGS: RandomizerSettings = {
  ...DEFAULT_RANDOMIZER_SETTINGS,
  miscTweaksMask: MISC_TWEAK_BITS.fastestText,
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

export interface RomRandomizerCapabilities {
  readonly generation: 3 | 4 | 5 | null;
  readonly maxSelectableGen: 3 | 4 | 5;
  readonly maxCustomStarterDex: number;
  readonly excludedFinalDexName: string | null;
  readonly supportsStarterHeldItems: boolean;
  readonly starterHeldItemsNeedsV461: boolean;
  readonly supportsTimeBasedEncounters: boolean;
  readonly supportsWildAltFormes: boolean;
  readonly supportsStaticAltFormes: boolean;
  readonly supportsTrainerAltFormes: boolean;
  readonly supportsEvoAltFormes: boolean;
  readonly supportsStaticMusicFix: boolean;
  readonly supportsPhysicalSpecialSplit: boolean;
  readonly supportsShopRandomization: boolean;
  readonly supportsShakingGrass: boolean;
  readonly supportsMoveTutors: boolean;
  readonly supportsMainPlaythroughTrainers: boolean;
  readonly supportsBanIrregularAltFormes: boolean;
}

export function getRomRandomizerCapabilities(
  gameId: string | null | undefined,
): RomRandomizerCapabilities {
  const normalized = !gameId || gameId === "unknown" ? null : gameId;
  const gen = getGameGeneration(normalized);
  const isDpPt = normalized === "diamond" || normalized === "pearl" || normalized === "platinum";
  const isHgss = normalized === "heartgold" || normalized === "soulsilver";

  return {
    generation: gen,
    maxSelectableGen: gen ?? 5,
    // PokeRandoZX Settings.tweakForRom checks customStarters[i] >= romPokemon.size() after +1,
    // which rejects the very last species index (#386 Deoxys, #493 Arceus, #649 Genesect).
    maxCustomStarterDex: gen === 3 ? 385 : gen === 4 ? 492 : 648,
    excludedFinalDexName:
      gen === 3 ? "#386 Deoxys" : gen === 4 ? "#493 Arceus" : gen === 5 ? "#649 Genesect" : null,
    supportsStarterHeldItems: normalized === null || gen === 3 || isDpPt,
    starterHeldItemsNeedsV461: isDpPt,
    supportsTimeBasedEncounters: normalized === null || isHgss || gen === 5,
    supportsWildAltFormes: normalized === null || gen === 5,
    supportsStaticAltFormes: normalized === null || gen === 5,
    supportsTrainerAltFormes: normalized === null || gen === 4 || gen === 5,
    supportsEvoAltFormes: normalized === null || gen === 5,
    supportsStaticMusicFix: normalized === null || gen === 4 || gen === 5,
    supportsPhysicalSpecialSplit: normalized === null || gen === 4 || gen === 5,
    supportsShopRandomization: normalized === null || gen === 4 || gen === 5,
    supportsShakingGrass: normalized === null || gen === 5,
    supportsMoveTutors:
      normalized === null ||
      (normalized !== "ruby" &&
        normalized !== "sapphire" &&
        normalized !== "diamond" &&
        normalized !== "pearl"),
    supportsMainPlaythroughTrainers: normalized === null || gen === 5,
    supportsBanIrregularAltFormes: normalized === null || gen === 5,
  };
}

export interface ValidateRandomizerOptions {
  readonly supportsAttackBasedTmCompat?: boolean;
}

export function validateRandomizerSettings(
  settings: RandomizerSettings,
  gameId?: string | null,
  options?: ValidateRandomizerOptions,
): readonly string[] {
  const errors: string[] = [];
  const caps = getRomRandomizerCapabilities(gameId);

  if (settings.limitPokemon) {
    const gr = settings.genRestrictions;
    const anyAllowedForGame =
      gr.allowGen1 ||
      gr.allowGen2 ||
      gr.allowGen3 ||
      (caps.maxSelectableGen >= 4 && gr.allowGen4) ||
      (caps.maxSelectableGen >= 5 && gr.allowGen5) ||
      (caps.generation === null && (gr.allowGen6 || gr.allowGen7));
    if (!anyAllowedForGame) {
      errors.push(
        caps.generation !== null
          ? `Allowed generation pool has no Gen 1-${caps.generation} species enabled for this ROM.`
          : "Choose at least one generation in General.",
      );
    }
  }

  if (
    settings.raceMode &&
    settings.wildPokemonMod === "unchanged" &&
    settings.trainersMod === "unchanged"
  ) {
    errors.push("Race Mode requires either Wild Pokemon or Trainer Pokemon randomization.");
  }

  if (
    settings.wildPokemonMod === "global_mapping" &&
    (settings.wildPokemonRestrictionMod === "catch_em_all" ||
      settings.wildPokemonRestrictionMod === "type_theme_areas")
  ) {
    errors.push("In Wild Pokémon, choose a different replacement rule for Once per game.");
  }

  if (settings.startersMod === "custom" && caps.generation !== null) {
    for (let i = 0; i < 3; i++) {
      const dex = settings.customStarters[i] ?? 0;
      if (dex > caps.maxCustomStarterDex) {
        errors.push(
          `Custom Starter #${i + 1} (#${dex}) exceeds the maximum supported Dex #${caps.maxCustomStarterDex} for Gen ${caps.generation} in PokeRandoZX.`,
        );
      }
    }
  }

  if (settings.tmsHmsCompatibilityMod === "vanilla_by_move") {
    if (settings.movesetsMod === "metronome_only") {
      errors.push("Attack-based TM compatibility cannot be used with Metronome only.");
    } else if (settings.tmsMod !== "random") {
      errors.push("Attack-based TM compatibility requires TM moves to be set to Random.");
    } else if (options?.supportsAttackBasedTmCompat === false) {
      errors.push("Attack-based TM compatibility is not supported for this ROM build.");
    }
  }

  return errors;
}

const decodeRandomizerPostOptionsSync = Schema.decodeUnknownSync(RandomizerPostOptionsSchema);
const KNOWN_POST_OPTION_KEYS = new Set<string>(Object.keys(RandomizerPostOptionsSchema.fields));

export function extractRandomizerPostOptions(
  settings: RandomizerSettings,
): RandomizerPostOptions | null {
  if (settings.tmsHmsCompatibilityMod !== "vanilla_by_move") {
    return null;
  }
  return {
    tmCompatByVanillaLearnset: true,
  };
}

export function decodeRandomizerPostOptions(
  raw: Readonly<Record<string, unknown>> | null | undefined,
): RandomizerPostOptions | null {
  if (raw === undefined || raw === null) {
    return null;
  }
  for (const key of Object.keys(raw)) {
    if (!KNOWN_POST_OPTION_KEYS.has(key)) {
      throw new Error(
        `Unsupported Lockin randomizer post-option "${key}". Update Lockin to use this preset.`,
      );
    }
  }
  const decoded = decodeRandomizerPostOptionsSync(raw);
  return decoded.tmCompatByVanillaLearnset ? decoded : null;
}

export function applyRandomizerPostOptions(
  settings: RandomizerSettings,
  postOptions: RandomizerPostOptions | null | undefined,
): RandomizerSettings {
  if (!postOptions?.tmCompatByVanillaLearnset) {
    return settings;
  }
  return {
    ...settings,
    tmsHmsCompatibilityMod: "vanilla_by_move",
    tmsFollowEvolutions: false,
  };
}

const equivalentSettings = Schema.toEquivalence(RandomizerSettingsSchema);

export function randomizerSettingsEqual(a: RandomizerSettings, b: RandomizerSettings): boolean {
  // ZX omits the generation mask when the pool is unrestricted.
  if (!a.limitPokemon && !b.limitPokemon) {
    return equivalentSettings(a, { ...b, genRestrictions: a.genRestrictions });
  }
  return equivalentSettings(a, b);
}

// Sub-options can remain set while their parent mode is off. Only standalone
// settings should trigger ROM generation or mark a category as changed.
export function activeRandomizerCategories(
  s: RandomizerSettings,
): Record<RandomizerCategoryId, boolean> {
  return {
    general: s.limitPokemon || s.banIrregularAltFormes || s.raceMode,
    traits:
      s.baseStatisticsMod !== "unchanged" ||
      s.updateBaseStats ||
      s.standardizeExpCurves ||
      s.typesMod !== "unchanged" ||
      s.abilitiesMod === "randomize",
    evolutions:
      s.evolutionsMod !== "unchanged" ||
      s.changeImpossibleEvolutions ||
      s.makeEvolutionsEasier ||
      s.removeTimeBasedEvolutions,
    starters_statics:
      s.startersMod !== "unchanged" ||
      s.randomizeStartersHeldItems ||
      s.staticPokemonMod !== "unchanged" ||
      s.staticLevelModified ||
      s.inGameTradesMod !== "unchanged" ||
      s.totemPokemonMod !== "unchanged" ||
      s.allyPokemonMod !== "unchanged" ||
      s.auraMod !== "unchanged" ||
      s.totemLevelsModified ||
      s.randomizeTotemHeldItems,
    wild:
      s.wildPokemonMod !== "unchanged" ||
      s.useMinimumCatchRate ||
      s.wildLevelsModified ||
      s.randomizeWildPokemonHeldItems,
    trainers:
      s.trainersMod !== "unchanged" ||
      s.trainersLevelModified ||
      s.trainersForceFullyEvolved ||
      s.doubleBattleMode ||
      s.additionalBossTrainerPokemon > 0 ||
      s.additionalImportantTrainerPokemon > 0 ||
      s.additionalRegularTrainerPokemon > 0 ||
      s.betterTrainerMovesets ||
      s.randomizeHeldItemsForBossTrainerPokemon ||
      s.randomizeHeldItemsForImportantTrainerPokemon ||
      s.randomizeHeldItemsForRegularTrainerPokemon ||
      s.shinyChance ||
      s.randomizeTrainerNames ||
      s.randomizeTrainerClassNames,
    moves_tms:
      s.updateMoves ||
      s.randomizeMovePowers ||
      s.randomizeMoveAccuracies ||
      s.randomizeMovePPs ||
      s.randomizeMoveTypes ||
      s.randomizeMoveCategory ||
      s.movesetsMod !== "unchanged" ||
      s.reorderDamagingMoves ||
      s.tmsMod === "random" ||
      s.tmsHmsCompatibilityMod !== "unchanged" ||
      s.fullHMCompat ||
      s.tmLevelUpMoveSanity ||
      s.moveTutorMovesMod === "random" ||
      s.moveTutorsCompatibilityMod !== "unchanged" ||
      s.tutorLevelUpMoveSanity,
    items_tweaks:
      s.fieldItemsMod !== "unchanged" ||
      s.shopItemsMod !== "unchanged" ||
      s.pickupItemsMod === "random" ||
      s.miscTweaksMask !== 0,
  };
}

export function isRandomizerSettingsModified(s: RandomizerSettings): boolean {
  return Object.values(activeRandomizerCategories(s)).some(Boolean);
}
