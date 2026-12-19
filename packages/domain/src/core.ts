import { Schema } from "effect";
import { RandomizerSettingsSchema } from "./randomizer.ts";
import {
  NonEmptyStringSchema,
  RuleApplyModeSchema,
  RunRulesSchema,
  type LevelCapRule,
  type RunRules,
} from "./rules.ts";

export const GameSystemSchema = Schema.Literals(["gba", "nds"]);
export type GameSystem = Schema.Schema.Type<typeof GameSystemSchema>;

export const GameIdSchema = Schema.Literals([
  "firered",
  "leafgreen",
  "ruby",
  "sapphire",
  "emerald",
  "diamond",
  "pearl",
  "platinum",
  "heartgold",
  "soulsilver",
  "black",
  "white",
  "black2",
  "white2",
  "unknown",
]);
export type GameId = Schema.Schema.Type<typeof GameIdSchema>;

export const RomLanguageSchema = Schema.Literals([
  "en",
  "de",
  "fr",
  "es",
  "it",
  "jp",
  "eu",
  "unknown",
]);
export type RomLanguage = Schema.Schema.Type<typeof RomLanguageSchema>;

export const ChallengeModeSchema = Schema.Literals(["soul_link", "solo"]);
export type ChallengeMode = Schema.Schema.Type<typeof ChallengeModeSchema>;

export const AttemptStatusSchema = Schema.Literals(["active", "completed", "failed"]);
export type AttemptStatus = Schema.Schema.Type<typeof AttemptStatusSchema>;

export const FilePickerKindSchema = Schema.Literals([
  "bizhawk",
  "randomizer",
  "java",
  "rom",
  "rom_folder",
  "preset",
]);
export type FilePickerKind = Schema.Schema.Type<typeof FilePickerKindSchema>;

export interface AppInfo {
  readonly version: string;
  readonly isPackaged: boolean;
}

export interface UpdateCheckResult {
  readonly status: "up_to_date" | "update_available" | "unavailable";
  readonly currentVersion: string;
  readonly latestVersion: string | null;
  readonly releaseUrl: string | null;
  readonly publishedAt: string | null;
  readonly checkedAtMs: number;
  readonly errorMessage: string | null;
}

export const LevelCapOverrideSchema = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("milestone"),
    milestoneId: NonEmptyStringSchema.check(Schema.isMaxLength(80)),
  }),
  Schema.Struct({
    kind: Schema.Literal("custom"),
    capLevel: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1), Schema.isLessThanOrEqualTo(100)),
  }),
]);
export type LevelCapOverride = Schema.Schema.Type<typeof LevelCapOverrideSchema>;

export const SetAttemptLevelCapOverrideInputSchema = Schema.Struct({
  attemptId: NonEmptyStringSchema,
  override: Schema.NullOr(LevelCapOverrideSchema),
});
export type SetAttemptLevelCapOverrideInput = Schema.Schema.Type<
  typeof SetAttemptLevelCapOverrideInputSchema
>;

export const SpriteStyleSchema = Schema.Literals(["gen5-animated", "gen5-static", "game-native"]);
export type SpriteStyle = Schema.Schema.Type<typeof SpriteStyleSchema>;

export const CheckpointKindSchema = Schema.Literals(["manual", "auto"]);
export type CheckpointKind = Schema.Schema.Type<typeof CheckpointKindSchema>;

export const CheckpointReasonSchema = Schema.Literals([
  "manual",
  "close",
  "periodic",
  "badge",
  "catch",
]);
export type CheckpointReason = Schema.Schema.Type<typeof CheckpointReasonSchema>;

export const RestoreCheckpointInputSchema = Schema.Struct({
  attemptId: NonEmptyStringSchema,
  checkpointId: NonEmptyStringSchema,
  confirmWipeRollback: Schema.optionalKey(Schema.Boolean),
});
export type RestoreCheckpointInput = Schema.Schema.Type<typeof RestoreCheckpointInputSchema>;

export const DeleteCheckpointInputSchema = Schema.Struct({
  attemptId: NonEmptyStringSchema,
  checkpointId: NonEmptyStringSchema,
  confirmWipeRollback: Schema.optionalKey(Schema.Boolean),
});
export type DeleteCheckpointInput = Schema.Schema.Type<typeof DeleteCheckpointInputSchema>;

export interface AttemptCheckpointRecord {
  readonly id: string;
  readonly attemptId: string;
  readonly kind: CheckpointKind;
  readonly reason: CheckpointReason;
  readonly label: string | null;
  readonly filePath: string;
  readonly fileSizeBytes: number;
  readonly eventSeq: number;
  readonly createdAtMs: number;
  readonly isLatest: boolean;
  readonly rewindsPastWipe?: boolean;
  readonly deleteRewindsPastWipe?: boolean;
}

export const ToolSettingsSchema = Schema.Struct({
  bizhawkPath: Schema.NullOr(Schema.String),
  randomizerJarPath: Schema.NullOr(Schema.String),
  javaPath: Schema.String,
  syncServerUrl: Schema.String,
  hideUnseenTrainerPokemon: Schema.Boolean,
  showStatusEffects: Schema.Boolean,
  showAbilitiesAndItems: Schema.Boolean,
  spriteStyle: SpriteStyleSchema,
  autoCheckpointEnabled: Schema.Boolean,
  autoCheckpointIntervalMinutes: Schema.Int.check(
    Schema.isGreaterThanOrEqualTo(0),
    Schema.isLessThanOrEqualTo(60),
  ),
  autoCheckpointOnMilestones: Schema.Boolean,
  autoCheckpointMaxCount: Schema.Int.check(
    Schema.isGreaterThanOrEqualTo(1),
    Schema.isLessThanOrEqualTo(20),
  ),
});
export type ToolSettings = Schema.Schema.Type<typeof ToolSettingsSchema>;

export const CreateChallengeInputSchema = Schema.Struct({
  name: Schema.String,
  mode: ChallengeModeSchema,
  romPath: Schema.String,
  presetPath: Schema.NullOr(Schema.String),
  randomizerSettings: Schema.optionalKey(Schema.NullOr(RandomizerSettingsSchema)),
  randomizeFirstAttempt: Schema.Boolean,
  rules: RunRulesSchema,
});
export type CreateChallengeInput = Schema.Schema.Type<typeof CreateChallengeInputSchema>;

export const DeleteChallengeInputSchema = Schema.Struct({
  challengeId: NonEmptyStringSchema,
});
export type DeleteChallengeInput = Schema.Schema.Type<typeof DeleteChallengeInputSchema>;

export const CreateAttemptInputSchema = Schema.Struct({
  challengeId: Schema.String,
  randomize: Schema.Boolean,
});

export const SetAttemptStatusInputSchema = Schema.Struct({
  attemptId: Schema.String,
  status: AttemptStatusSchema,
});

export const BagPocketIdSchema = Schema.Literals([
  "medicine",
  "items",
  "pokeballs",
  "berries",
  "battle_items",
  "tms",
  "hms",
]);
export type BagPocketId = Schema.Schema.Type<typeof BagPocketIdSchema>;

export const BagItemEditSchema = Schema.Struct({
  itemId: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1), Schema.isLessThanOrEqualTo(9999)),
  quantity: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0), Schema.isLessThanOrEqualTo(999)),
});
export type BagItemEdit = Schema.Schema.Type<typeof BagItemEditSchema>;

export const ApplyBagEditsInputSchema = Schema.Struct({
  edits: Schema.Array(BagItemEditSchema).check(Schema.isMinLength(1), Schema.isMaxLength(40)),
});
export type ApplyBagEditsInput = Schema.Schema.Type<typeof ApplyBagEditsInputSchema>;

export interface BagSlotItem {
  readonly slotIndex: number;
  readonly itemId: number;
  readonly quantity: number;
  readonly name: string;
  readonly spriteSlug?: string | null;
  readonly maxQuantity: number;
  readonly editable: boolean;
}

export interface BagPocketState {
  readonly id: BagPocketId;
  readonly label: string;
  readonly capacity: number;
  readonly items: readonly BagSlotItem[];
  readonly lockedReason?: string | null;
}

export interface ItemCatalogEntry {
  readonly itemId: number;
  readonly name: string;
  readonly spriteSlug?: string | null;
  readonly pocket: BagPocketId;
  readonly maxQuantity: number;
}

export interface QuickItemPreset {
  readonly id: string;
  readonly label: string;
  readonly itemId: number;
  readonly spriteSlug?: string | null;
  readonly pocket: BagPocketId;
  readonly quantity: number;
}

export interface LiveBagState {
  readonly supported: boolean;
  readonly canEdit: boolean;
  readonly disabledReason: string | null;
  readonly pockets: readonly BagPocketState[];
  readonly catalog: readonly ItemCatalogEntry[];
  readonly quickPresets: readonly QuickItemPreset[];
}

export const PokemonIvSpreadSchema = Schema.Struct({
  hp: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0), Schema.isLessThanOrEqualTo(31)),
  atk: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0), Schema.isLessThanOrEqualTo(31)),
  def: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0), Schema.isLessThanOrEqualTo(31)),
  spa: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0), Schema.isLessThanOrEqualTo(31)),
  spd: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0), Schema.isLessThanOrEqualTo(31)),
  spe: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0), Schema.isLessThanOrEqualTo(31)),
});
export type PokemonIvSpread = Schema.Schema.Type<typeof PokemonIvSpreadSchema>;

export const PokemonEvSpreadSchema = Schema.Struct({
  hp: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0), Schema.isLessThanOrEqualTo(255)),
  atk: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0), Schema.isLessThanOrEqualTo(255)),
  def: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0), Schema.isLessThanOrEqualTo(255)),
  spa: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0), Schema.isLessThanOrEqualTo(255)),
  spd: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0), Schema.isLessThanOrEqualTo(255)),
  spe: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0), Schema.isLessThanOrEqualTo(255)),
});
export type PokemonEvSpread = Schema.Schema.Type<typeof PokemonEvSpreadSchema>;

export const SpawnPokemonInputSchema = Schema.Struct({
  speciesId: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1), Schema.isLessThanOrEqualTo(1025)),
  level: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1), Schema.isLessThanOrEqualTo(100)),
  nickname: Schema.optionalKey(Schema.NullOr(Schema.String.check(Schema.isMaxLength(12)))),
  shiny: Schema.optionalKey(Schema.Boolean),
  natureId: Schema.optionalKey(
    Schema.Int.check(Schema.isGreaterThanOrEqualTo(0), Schema.isLessThanOrEqualTo(24)),
  ),
  abilitySlot: Schema.optionalKey(Schema.Literals([0, 1])),
  heldItemId: Schema.optionalKey(
    Schema.Int.check(Schema.isGreaterThanOrEqualTo(0), Schema.isLessThanOrEqualTo(999)),
  ),
  moves: Schema.optionalKey(
    Schema.Array(
      Schema.Int.check(Schema.isGreaterThanOrEqualTo(0), Schema.isLessThanOrEqualTo(999)),
    ).check(Schema.isMaxLength(4)),
  ),
  ivs: Schema.optionalKey(PokemonIvSpreadSchema),
  evs: Schema.optionalKey(PokemonEvSpreadSchema),
  boxIndex: Schema.optionalKey(
    Schema.NullOr(
      Schema.Int.check(Schema.isGreaterThanOrEqualTo(0), Schema.isLessThanOrEqualTo(31)),
    ),
  ),
  slotIndex: Schema.optionalKey(
    Schema.NullOr(
      Schema.Int.check(Schema.isGreaterThanOrEqualTo(0), Schema.isLessThanOrEqualTo(29)),
    ),
  ),
  ignoreInTracker: Schema.optionalKey(Schema.Boolean),
});
export type SpawnPokemonInput = Schema.Schema.Type<typeof SpawnPokemonInputSchema>;

export const EditPartyPokemonInputSchema = Schema.Struct({
  slot: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0), Schema.isLessThanOrEqualTo(5)),
  expectedInstanceKey: NonEmptyStringSchema.check(Schema.isMaxLength(128)),
  heal: Schema.optionalKey(Schema.Boolean),
  level: Schema.optionalKey(
    Schema.Int.check(Schema.isGreaterThanOrEqualTo(1), Schema.isLessThanOrEqualTo(100)),
  ),
  moves: Schema.optionalKey(
    Schema.Array(
      Schema.Int.check(Schema.isGreaterThanOrEqualTo(0), Schema.isLessThanOrEqualTo(999)),
    ).check(Schema.isMinLength(1), Schema.isMaxLength(4)),
  ),
  restoreMovePp: Schema.optionalKey(Schema.Boolean),
  heldItemId: Schema.optionalKey(
    Schema.Int.check(Schema.isGreaterThanOrEqualTo(0), Schema.isLessThanOrEqualTo(999)),
  ),
  ivs: Schema.optionalKey(PokemonIvSpreadSchema),
  evs: Schema.optionalKey(PokemonEvSpreadSchema),
});
export type EditPartyPokemonInput = Schema.Schema.Type<typeof EditPartyPokemonInputSchema>;

export const SetDebugPokemonIgnoredInputSchema = Schema.Struct({
  instanceKey: NonEmptyStringSchema.check(Schema.isMaxLength(128)),
  ignored: Schema.Boolean,
});
export type SetDebugPokemonIgnoredInput = Schema.Schema.Type<
  typeof SetDebugPokemonIgnoredInputSchema
>;

export interface EditablePartyMove {
  readonly moveId: number;
  readonly name: string;
  readonly pp: number;
  readonly maxPp: number;
  readonly ppUps: number;
}

export interface EditablePartyStats {
  readonly hp: number;
  readonly maxHp: number;
  readonly atk: number;
  readonly def: number;
  readonly spa: number;
  readonly spd: number;
  readonly spe: number;
}

export interface EditablePartyPokemon {
  readonly slot: number;
  readonly instanceKey: string;
  readonly speciesId: number;
  readonly speciesName: string;
  readonly displayName: string;
  readonly nickname: string;
  readonly isEgg: boolean;
  readonly isShiny: boolean;
  readonly natureId: number;
  readonly natureName: string;
  readonly level: number;
  readonly exp: number;
  readonly abilityId: number;
  readonly abilityName: string | null;
  readonly heldItemId: number;
  readonly heldItemName: string | null;
  readonly statusRaw: number;
  readonly statusConditions: readonly PokemonStatusCondition[];
  readonly stats: EditablePartyStats;
  readonly ivs: PokemonIvSpread;
  readonly evs: PokemonEvSpread;
  readonly moves: readonly EditablePartyMove[];
  readonly isDebugIgnored: boolean;
}

export interface PokemonCatalogSpecies {
  readonly speciesId: number;
  readonly name: string;
  readonly abilities: readonly [string | null, string | null];
}

export interface PokemonCatalogMove {
  readonly moveId: number;
  readonly name: string;
  readonly basePp: number;
}

export interface PokemonCatalogItem {
  readonly itemId: number;
  readonly name: string;
  readonly spriteSlug?: string | null;
}

export interface PcBoxOccupancySummary {
  readonly boxIndex: number;
  readonly name: string;
  readonly occupiedSlots: readonly number[];
  readonly firstEmptySlot: number | null;
}

export interface PokemonEditorUndoSummary {
  readonly id: string;
  readonly summary: string;
  readonly createdAtMs: number;
}

export interface DebugPokemonRecord {
  readonly instanceKey: string;
  readonly identityKey: string;
  readonly speciesId: number;
  readonly speciesName: string;
  readonly displayName: string;
  readonly createdAtMs: number;
}

export interface LivePokemonEditorState {
  readonly supported: boolean;
  readonly canEdit: boolean;
  readonly disabledReason: string | null;
  readonly boxCount: number;
  readonly slotsPerBox: number;
  readonly party: readonly EditablePartyPokemon[];
  readonly boxes: readonly PcBoxOccupancySummary[];
  readonly speciesCatalog: readonly PokemonCatalogSpecies[];
  readonly moveCatalog: readonly PokemonCatalogMove[];
  readonly itemCatalog: readonly PokemonCatalogItem[];
  readonly pendingUndo: PokemonEditorUndoSummary | null;
  readonly undoDepth: number;
  readonly debugPokemon: readonly DebugPokemonRecord[];
}

export interface SpawnPokemonResult {
  readonly state: LivePokemonEditorState;
  readonly spawned: {
    readonly boxIndex: number;
    readonly slotIndex: number;
    readonly displayName: string;
    readonly instanceKey: string;
  };
}

export interface UndoPokemonEditResult {
  readonly state: LivePokemonEditorState;
  readonly undoneSummary: string;
}

export interface RomIdentity {
  readonly system: GameSystem;
  readonly gameId: GameId;
  readonly headerTitle: string;
  readonly gameCode: string;
  readonly makerCode: string;
  readonly revision: number;
  readonly language: RomLanguage;
  readonly sha256: string;
  readonly sizeBytes: number;
}

export interface ToolStatus {
  readonly bizhawkOk: boolean;
  readonly randomizerOk: boolean;
  readonly javaOk: boolean;
  readonly javaVersion: string | null;
}

export interface ChallengeRecord {
  readonly id: string;
  readonly name: string;
  readonly mode: ChallengeMode;
  readonly gameId: GameId;
  readonly gameCode: string;
  readonly system: GameSystem;
  readonly language: RomLanguage;
  readonly baseRomPath: string;
  readonly baseRomSha256: string;
  readonly presetPath: string | null;
  readonly tmCompatByMove: boolean;
  readonly rules: RunRules;
  readonly createdAtMs: number;
  readonly updatedAtMs: number;
}

export interface AttemptSummaryStats {
  readonly badgesReached: number | null;
  readonly caughtCount: number;
  readonly aliveCount: number;
  readonly directDeaths: number;
  readonly linkedLosses: number;
  readonly wipeCount: number;
}

export interface ChallengeHistoryStats {
  readonly totalAttempts: number;
  readonly completedAttempts: number;
  readonly failedAttempts: number;
  readonly bestBadgesReached: number | null;
  readonly totalDirectDeaths: number;
  readonly totalLinkedLosses: number;
  readonly totalWipes: number;
}

export interface AttemptRecord {
  readonly id: string;
  readonly challengeId: string;
  readonly attemptNumber: number;
  readonly status: AttemptStatus;
  readonly attemptDir: string;
  readonly romPath: string;
  readonly romSha256: string;
  readonly randomized: boolean;
  readonly randomizerSeed: string | null;
  readonly latestCheckpointPath: string | null;
  readonly latestCheckpointAtMs: number | null;
  readonly latestCheckpointEventSeq: number;
  readonly initialRules: RunRules;
  readonly summary?: AttemptSummaryStats;
  readonly createdAtMs: number;
  readonly updatedAtMs: number;
}

export interface ChallengeWithAttempts extends ChallengeRecord {
  readonly attempts: readonly AttemptRecord[];
  readonly historyStats?: ChallengeHistoryStats;
}

export type SessionState = "idle" | "launching" | "connected" | "disconnected" | "error";

export const MEMORY_PROFILE_IDS = [
  "cpud_rev0",
  "bprd_rev0",
  "bpgd_rev0",
  "bped_rev0",
  "ired_rev0",
] as const;
export const MemoryProfileIdSchema = Schema.Literals(MEMORY_PROFILE_IDS);
export type MemoryProfileId = Schema.Schema.Type<typeof MemoryProfileIdSchema>;

export interface MemoryProfileMeta {
  readonly id: MemoryProfileId;
  readonly gameId: GameId;
  readonly system: GameSystem;
  readonly gameCode: string;
  readonly revision: number;
  readonly displayName: string;
}

export const MEMORY_PROFILE_META: Readonly<Record<MemoryProfileId, MemoryProfileMeta>> = {
  cpud_rev0: {
    id: "cpud_rev0",
    gameId: "platinum",
    system: "nds",
    gameCode: "CPUD",
    revision: 0,
    displayName: "German Platinum (CPUD rev 0)",
  },
  ired_rev0: {
    id: "ired_rev0",
    gameId: "black2",
    system: "nds",
    gameCode: "IRED",
    revision: 0,
    displayName: "German Black 2 (IRED rev 0)",
  },
  bprd_rev0: {
    id: "bprd_rev0",
    gameId: "firered",
    system: "gba",
    gameCode: "BPRD",
    revision: 0,
    displayName: "German FireRed (BPRD rev 0)",
  },
  bpgd_rev0: {
    id: "bpgd_rev0",
    gameId: "leafgreen",
    system: "gba",
    gameCode: "BPGD",
    revision: 0,
    displayName: "German LeafGreen (BPGD rev 0)",
  },
  bped_rev0: {
    id: "bped_rev0",
    gameId: "emerald",
    system: "gba",
    gameCode: "BPED",
    revision: 0,
    displayName: "German Emerald (BPED rev 0)",
  },
};

export function formatMemoryProfileList(
  ids: readonly MemoryProfileId[] = MEMORY_PROFILE_IDS,
): string {
  const names = ids.map((id) => MEMORY_PROFILE_META[id].displayName);
  if (names.length === 0) return "no ROM builds";
  if (names.length === 1) return names[0] ?? "";
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

export const SessionCapabilitiesSchema = Schema.Struct({
  bagEditor: Schema.Boolean,
  pokemonEditor: Schema.Boolean,
  steadyRepel: Schema.Boolean,
  autoBattleStyle: Schema.Boolean,
});
export type SessionCapabilities = Schema.Schema.Type<typeof SessionCapabilitiesSchema>;

export const EMPTY_SESSION_CAPABILITIES: SessionCapabilities = {
  bagEditor: false,
  pokemonEditor: false,
  steadyRepel: false,
  autoBattleStyle: false,
};

export const RomPostPatchCapabilitiesSchema = Schema.Struct({
  attackBasedTmCompat: Schema.Boolean,
});
export type RomPostPatchCapabilities = Schema.Schema.Type<typeof RomPostPatchCapabilitiesSchema>;

export const EMPTY_ROM_POST_PATCH_CAPABILITIES: RomPostPatchCapabilities = {
  attackBasedTmCompat: false,
};

export const RomLibraryEntrySchema = Schema.Struct({
  id: NonEmptyStringSchema,
  filePath: NonEmptyStringSchema,
  fileSize: Schema.Number,
  mtimeMs: Schema.Number,
  sha256: NonEmptyStringSchema,
  system: GameSystemSchema,
  gameId: GameIdSchema,
  headerTitle: Schema.String,
  gameCode: Schema.String,
  makerCode: Schema.String,
  revision: Schema.Int,
  language: RomLanguageSchema,
  memoryProfile: Schema.NullOr(MemoryProfileIdSchema),
  postPatchCapabilities: RomPostPatchCapabilitiesSchema,
  available: Schema.Boolean,
  createdAtMs: Schema.Number,
  updatedAtMs: Schema.Number,
});
export type RomLibraryEntry = Schema.Schema.Type<typeof RomLibraryEntrySchema>;

export function areSoulLinkGamesCompatible(a: string, b: string): boolean {
  return (
    a === b || (a === "firered" && b === "leafgreen") || (a === "leafgreen" && b === "firered")
  );
}

export function matchRomLibraryEntry(
  entries: readonly RomLibraryEntry[],
  target: {
    readonly gameId: string;
    readonly preferredSha256?: string | null;
    readonly preferredGameCode?: string | null;
    readonly preferredRevision?: number | null;
  },
): RomLibraryEntry | null {
  const available = entries.filter((entry) => entry.available && entry.memoryProfile !== null);
  const eligible = available.filter((entry) => entry.gameId === target.gameId);
  if (eligible.length === 0) {
    return (
      available.find((entry) => areSoulLinkGamesCompatible(entry.gameId, target.gameId)) ?? null
    );
  }
  if (target.preferredSha256) {
    const targetSha = target.preferredSha256.toLowerCase();
    const exactHash = eligible.find((entry) => entry.sha256.toLowerCase() === targetSha);
    if (exactHash) return exactHash;
  }
  if (target.preferredGameCode) {
    const exactBuild = eligible.find(
      (entry) =>
        entry.gameCode === target.preferredGameCode &&
        (target.preferredRevision === null ||
          target.preferredRevision === undefined ||
          entry.revision === target.preferredRevision),
    );
    if (exactBuild) return exactBuild;
  }
  return eligible[0] ?? null;
}

export const ScanRomFolderResultSchema = Schema.Struct({
  added: Schema.Int,
  updated: Schema.Int,
  skippedUnsupported: Schema.Int,
  entries: Schema.Array(RomLibraryEntrySchema),
});
export type ScanRomFolderResult = Schema.Schema.Type<typeof ScanRomFolderResultSchema>;

export const SetSteadyRepelInputSchema = Schema.Struct({
  enabled: Schema.Boolean,
});
export type SetSteadyRepelInput = Schema.Schema.Type<typeof SetSteadyRepelInputSchema>;

export interface SteadyRepelStatus {
  readonly enabled: boolean;
  readonly pending: boolean;
  readonly reason: string | null;
}

export interface AttemptRewindNotice {
  readonly id: string;
  readonly attemptId: string;
  readonly reason: TimelineRewindReason;
  readonly targetSeq: number;
  readonly discardedEventCount: number;
  readonly checkpointLabel: string | null;
  readonly atMs: number;
}

export interface LiveSessionStatus {
  readonly state: SessionState;
  readonly challengeId: string | null;
  readonly attemptId: string | null;
  readonly backend: "bizhawk" | null;
  readonly memoryProfile: MemoryProfileId | null;
  readonly capabilities: SessionCapabilities;
  readonly frameCount: number;
  readonly emulatorGameName: string | null;
  readonly connectedAtMs: number | null;
  readonly lastHeartbeatMs: number | null;
  readonly lastCheckpointPath: string | null;
  readonly lastCheckpointAtMs: number | null;
  readonly lastCheckpointKind: CheckpointKind | null;
  readonly lastCheckpointLabel: string | null;
  readonly lastRewind: AttemptRewindNotice | null;
  readonly restoreFailed: boolean;
  readonly errorMessage: string | null;
  readonly steadyRepel: SteadyRepelStatus;
}

export const LiveGameSceneSchema = Schema.Literals(["booting", "title", "overworld", "battle"]);
export type LiveGameScene = Schema.Schema.Type<typeof LiveGameSceneSchema>;

export const PokemonStatusConditionSchema = Schema.Literals([
  "sleep",
  "poison",
  "burn",
  "freeze",
  "paralysis",
  "toxic",
]);
export type PokemonStatusCondition = Schema.Schema.Type<typeof PokemonStatusConditionSchema>;

export type PokemonGender = "male" | "female" | "genderless" | null;

export interface DecodedPokemonSummary {
  readonly identityKey: string;
  readonly instanceKey: string;
  readonly pid: number;
  readonly otId: number;
  readonly speciesId: number;
  readonly speciesName: string;
  readonly nickname: string;
  readonly displayName: string;
  readonly isNicknamed: boolean;
  readonly isEgg: boolean;
  readonly isShiny: boolean;
  readonly gender: PokemonGender;
  readonly form: number;
  readonly abilityId: number;
  readonly abilityName: string | null;
  readonly heldItemId: number;
  readonly heldItemName: string | null;
  readonly metLocationId: number;
  readonly metLocationName: string;
  readonly eggLocationId: number;
  readonly eggLocationName: string | null;
  readonly metLevel: number;
  readonly originGameId: number;
}

export interface DecodedPartyPokemon extends DecodedPokemonSummary {
  readonly slot: number;
  readonly level: number;
  readonly hp: number;
  readonly maxHp: number;
  readonly statusRaw: number;
  readonly statusConditions: readonly PokemonStatusCondition[];
}

export interface DecodedBoxPokemon extends DecodedPokemonSummary {
  readonly box: number;
  readonly boxName: string;
  readonly slot: number;
}

export type BattleKind =
  | "wild"
  | "trainer"
  | "safari"
  | "roaming"
  | "static"
  | "tutorial"
  | "unsupported"
  | "unknown";

export type BattleOutcome =
  | "in_progress"
  | "win"
  | "lose"
  | "draw"
  | "captured"
  | "fled"
  | "enemy_fled"
  | "unknown";

export interface LiveBattleState {
  readonly dtoAddr: number;
  readonly kind: BattleKind;
  readonly isDouble: boolean;
  readonly isPartner: boolean;
  readonly inLiveLoop: boolean;
  readonly battleType: number;
  readonly outcome: BattleOutcome;
  readonly rawOutcomeCode: number;
  readonly mapHeaderId: number;
  readonly locationId: number | null;
  readonly locationName: string;
  readonly caughtBattlerIdx: number;
  readonly activeSlots: readonly number[] | null;
  readonly enemies: readonly DecodedPartyPokemon[];
  readonly activeEnemyIndices: readonly number[];
  readonly seenEnemyIndices: readonly number[];
  readonly trainerId: number | null;
  readonly trainerId2?: number | null;
  readonly trainerItemsUsed?: number;
  readonly playerItemsUsed?: number;
}

export interface LiveTrainerInfo {
  readonly tid: number;
  readonly sid: number;
  readonly badges: number;
  readonly badgeCount: number;
  readonly bossProgressMask: number;
  /** Confirmed victory awaiting the post-battle script's badge or story flag. */
  readonly pendingMilestoneId?: string;
}

export interface LiveLocationInfo {
  readonly mapHeaderId: number;
  readonly locationId: number | null;
  readonly name: string;
  readonly settled: boolean;
}

export interface LiveGameState {
  readonly profile: MemoryProfileId;
  readonly epoch: number;
  readonly seq: number;
  readonly frame: number;
  readonly updatedAtMs: number;
  readonly scene: LiveGameScene;
  readonly trainer: LiveTrainerInfo | null;
  readonly location: LiveLocationInfo | null;
  readonly hasPokeballs: boolean | null;
  readonly party: readonly DecodedPartyPokemon[];
  readonly boxedCount: number;
  readonly currentBox: number | null;
  readonly boxedPokemon: readonly DecodedBoxPokemon[];
  readonly battle: LiveBattleState | null;
  readonly e4HealingItemCount: number | null;
  readonly repelSteps: number | null;
  readonly warning: string | null;
  readonly partyUnsettled?: boolean;
  readonly pcUnsettled?: boolean;
}

export const BattleKindSchema = Schema.Literals([
  "wild",
  "trainer",
  "safari",
  "roaming",
  "static",
  "tutorial",
  "unsupported",
  "unknown",
]);

export const BattleOutcomeSchema = Schema.Literals([
  "in_progress",
  "win",
  "lose",
  "draw",
  "captured",
  "fled",
  "enemy_fled",
  "unknown",
]);

export const SlotKindSchema = Schema.Literals([
  "starter",
  "wild",
  "static",
  "gift",
  "egg",
  "fossil",
  "shiny_standalone",
]);

export const PokemonOriginKindSchema = Schema.Literals([
  "starter",
  "wild_capture",
  "static_capture",
  "safari_capture",
  "roaming_capture",
  "shedinja_split",
  "unclassified",
]);
export type PokemonOriginKind = Schema.Schema.Type<typeof PokemonOriginKindSchema>;

export const EncounterTrackKindSchema = Schema.Literals(["wild", "static", "safari", "roaming"]);
export type EncounterTrackKind = Schema.Schema.Type<typeof EncounterTrackKindSchema>;

export const ChallengeStartedPayloadSchema = Schema.Struct({
  type: Schema.Literal("challenge_started"),
  trigger: Schema.Literals(["pokeballs_obtained", "manual"]),
  areaKey: Schema.NullOr(Schema.String),
  areaName: Schema.NullOr(Schema.String),
});

export const PokemonObtainedPayloadSchema = Schema.Struct({
  type: Schema.Literal("pokemon_obtained"),
  pokemonId: Schema.String,
  identityKey: Schema.String,
  instanceKey: Schema.String,
  speciesId: Schema.Finite,
  speciesName: Schema.String,
  nickname: Schema.String,
  displayName: Schema.String,
  isShiny: Schema.Boolean,
  isEgg: Schema.Boolean,
  metLocationId: Schema.Finite,
  metLocationName: Schema.String,
  eggLocationId: Schema.Finite,
  eggLocationName: Schema.NullOr(Schema.String),
  originKind: PokemonOriginKindSchema,
  areaKey: Schema.NullOr(Schema.String),
  areaName: Schema.NullOr(Schema.String),
  sourcePokemonId: Schema.NullOr(Schema.String),
  sourceSpeciesId: Schema.NullOr(Schema.Finite),
  linkedEncounterEventId: Schema.NullOr(Schema.String),
});

export const PokemonUpdatedPayloadSchema = Schema.Struct({
  type: Schema.Literal("pokemon_updated"),
  pokemonId: Schema.String,
  change: Schema.Literals(["evolved", "hatched", "renamed"]),
  fromSpeciesId: Schema.Finite,
  fromSpeciesName: Schema.String,
  toSpeciesId: Schema.Finite,
  toSpeciesName: Schema.String,
  nickname: Schema.String,
  displayName: Schema.String,
  metLocationId: Schema.Finite,
  metLocationName: Schema.String,
  areaKey: Schema.NullOr(Schema.String),
  areaName: Schema.NullOr(Schema.String),
  newInstanceKey: Schema.optionalKey(Schema.String),
});

export const EncounterResolvedPayloadSchema = Schema.Struct({
  type: Schema.Literal("encounter_resolved"),
  areaKey: Schema.String,
  areaName: Schema.String,
  mapHeaderId: Schema.Finite,
  locationId: Schema.NullOr(Schema.Finite),
  encounterKind: EncounterTrackKindSchema,
  speciesId: Schema.Finite,
  speciesName: Schema.String,
  level: Schema.Finite,
  isShiny: Schema.Boolean,
  outcome: BattleOutcomeSchema,
  caughtPokemonId: Schema.NullOr(Schema.String),
});

export const PokemonFaintedPayloadSchema = Schema.Struct({
  type: Schema.Literal("pokemon_fainted"),
  pokemonId: Schema.String,
  speciesId: Schema.Finite,
  speciesName: Schema.String,
  displayName: Schema.String,
  level: Schema.Finite,
  areaKey: Schema.NullOr(Schema.String),
  areaName: Schema.NullOr(Schema.String),
  inBattle: Schema.Boolean,
  battleKind: Schema.NullOr(BattleKindSchema),
  opponentSpeciesId: Schema.NullOr(Schema.Finite),
  opponentSpeciesName: Schema.NullOr(Schema.String),
});

export const PartyWipeDetectedPayloadSchema = Schema.Struct({
  type: Schema.Literal("party_wipe_detected"),
  areaKey: Schema.NullOr(Schema.String),
  areaName: Schema.NullOr(Schema.String),
  inBattle: Schema.Boolean,
  battleKind: Schema.NullOr(BattleKindSchema),
  faintedPokemonIds: Schema.Array(Schema.String),
});

export const E4ItemUsedPayloadSchema = Schema.Struct({
  type: Schema.Literal("e4_item_used"),
  count: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1), Schema.isLessThanOrEqualTo(99)),
  areaKey: Schema.NullOr(Schema.String),
  areaName: Schema.NullOr(Schema.String),
});

export const BadgesUpdatedPayloadSchema = Schema.Struct({
  type: Schema.Literal("badges_updated"),
  badgeCount: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0), Schema.isLessThanOrEqualTo(8)),
  badgesMask: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0), Schema.isLessThanOrEqualTo(255)),
  areaKey: Schema.NullOr(Schema.String),
  areaName: Schema.NullOr(Schema.String),
});

export const PlayerCorrectionPayloadSchema = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("player_correction"),
    action: Schema.Literal("revive_pokemon"),
    pokemonId: Schema.String,
    reason: Schema.NullOr(Schema.String),
  }),
  Schema.Struct({
    type: Schema.Literal("player_correction"),
    action: Schema.Literal("mark_pokemon_dead"),
    pokemonId: Schema.String,
    reason: Schema.NullOr(Schema.String),
  }),
  Schema.Struct({
    type: Schema.Literal("player_correction"),
    action: Schema.Literal("classify_pokemon"),
    pokemonId: Schema.String,
    slotKind: SlotKindSchema,
    areaKey: Schema.NullOr(Schema.String),
    areaName: Schema.NullOr(Schema.String),
    ignore: Schema.Boolean,
  }),
  Schema.Struct({
    type: Schema.Literal("player_correction"),
    action: Schema.Literal("override_area_slot"),
    areaKey: Schema.String,
    encounterKind: EncounterTrackKindSchema,
    status: Schema.Literals(["open", "failed", "caught", "ignored"]),
    reason: Schema.NullOr(Schema.String),
  }),
  Schema.Struct({
    type: Schema.Literal("player_correction"),
    action: Schema.Literal("set_challenge_started"),
    started: Schema.Boolean,
  }),
  Schema.Struct({
    type: Schema.Literal("player_correction"),
    action: Schema.Literal("set_rules"),
    rules: RunRulesSchema,
    applyMode: RuleApplyModeSchema,
  }),
  Schema.Struct({
    type: Schema.Literal("player_correction"),
    action: Schema.Literal("set_e4_items_used"),
    count: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0), Schema.isLessThanOrEqualTo(999)),
  }),
]);
export type PlayerCorrectionPayload = Schema.Schema.Type<typeof PlayerCorrectionPayloadSchema>;

export const ApplyPlayerCorrectionInputSchema = Schema.Struct({
  attemptId: NonEmptyStringSchema,
  payload: PlayerCorrectionPayloadSchema,
});
export type ApplyPlayerCorrectionInput = Schema.Schema.Type<
  typeof ApplyPlayerCorrectionInputSchema
>;

export const TimelineRewindReasonSchema = Schema.Literals([
  "checkpoint_restore",
  "unsaved_exit",
  "launch_reconcile",
]);
export type TimelineRewindReason = Schema.Schema.Type<typeof TimelineRewindReasonSchema>;

export const TimelineRewoundPayloadSchema = Schema.Struct({
  type: Schema.Literal("timeline_rewound"),
  targetSeq: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  reason: TimelineRewindReasonSchema,
  checkpointId: Schema.NullOr(Schema.String),
  checkpointLabel: Schema.NullOr(Schema.String),
});
export type TimelineRewoundPayload = Schema.Schema.Type<typeof TimelineRewoundPayloadSchema>;

export const AttemptEventPayloadSchema = Schema.Union([
  ChallengeStartedPayloadSchema,
  PokemonObtainedPayloadSchema,
  PokemonUpdatedPayloadSchema,
  EncounterResolvedPayloadSchema,
  PokemonFaintedPayloadSchema,
  PartyWipeDetectedPayloadSchema,
  E4ItemUsedPayloadSchema,
  BadgesUpdatedPayloadSchema,
  PlayerCorrectionPayloadSchema,
  TimelineRewoundPayloadSchema,
]);
export type AttemptEventPayload = Schema.Schema.Type<typeof AttemptEventPayloadSchema>;

export const AttemptEventSourceSchema = Schema.Literals(["auto", "player"]);
export type AttemptEventSource = Schema.Schema.Type<typeof AttemptEventSourceSchema>;

export interface AttemptEventRecord {
  readonly id: string;
  readonly attemptId: string;
  readonly seq: number;
  readonly source: AttemptEventSource;
  readonly epoch: number | null;
  readonly frame: number | null;
  readonly createdAtMs: number;
  readonly observedServerSeq: number;
  readonly observedRoomKey: string | null;
  readonly payload: AttemptEventPayload;
}

export type SlotKind =
  | "starter"
  | "wild"
  | "static"
  | "gift"
  | "egg"
  | "fossil"
  | "shiny_standalone";

export interface LinkSlotKey {
  readonly areaKey: string;
  readonly kind: SlotKind;
  readonly index: number;
}

export type TrackedPokemonStatus = "alive" | "dead" | "ignored";

export type SoulLinkPokemonEffectiveStatus =
  | "alive"
  | "dead"
  | "linked_dead"
  | "linked_dead_grace"
  | "link_broken"
  | "ignored";

export type TrackedPokemonLocationKind = "party" | "boxed" | "missing" | "unknown";

export type AreaSlotStatus = "open" | "caught" | "failed" | "ignored";

export interface TrackedSpeciesStep {
  readonly speciesId: number;
  readonly speciesName: string;
}

export interface TrackedPokemonDeath {
  readonly eventId: string;
  readonly atMs: number;
  readonly level: number | null;
  readonly areaKey: string | null;
  readonly areaName: string | null;
  readonly inBattle: boolean;
  readonly battleKind: BattleKind | null;
  readonly opponentSpeciesId: number | null;
  readonly opponentSpeciesName: string | null;
  readonly manual: boolean;
  readonly reason: string | null;
}

export interface TrackedPokemonAssignedSlot {
  readonly slotKey: string;
  readonly areaKey: string;
  readonly areaName: string;
  readonly slotKind: SlotKind | EncounterTrackKind;
  readonly isAlternative: boolean;
}

export interface TrackedPokemonView {
  readonly pokemonId: string;
  readonly identityKey: string;
  readonly instanceKey: string;
  readonly obtainedSpeciesId: number;
  readonly obtainedSpeciesName: string;
  readonly currentSpeciesId: number;
  readonly currentSpeciesName: string;
  readonly familyRootId: number;
  readonly speciesHistory: readonly TrackedSpeciesStep[];
  readonly nickname: string;
  readonly displayName: string;
  readonly isShiny: boolean;
  readonly isEgg: boolean;
  readonly originKind: PokemonOriginKind;
  readonly areaKey: string | null;
  readonly areaName: string | null;
  readonly metLocationId: number;
  readonly metLocationName: string;
  readonly eggLocationId: number;
  readonly eggLocationName: string | null;
  readonly sourcePokemonId: string | null;
  readonly sourceSpeciesId: number | null;
  readonly status: TrackedPokemonStatus;
  readonly unresolved: boolean;
  readonly assignedSlot: TrackedPokemonAssignedSlot | null;
  readonly death: TrackedPokemonDeath | null;
  readonly preChallengeFaints: number;
  readonly overridden: boolean;
  readonly location: TrackedPokemonLocationKind;
  readonly partySlot: number | null;
  readonly box: number | null;
  readonly boxName: string | null;
  readonly level: number | null;
  readonly hp: number | null;
  readonly maxHp: number | null;
  readonly warnings: readonly string[];
  readonly obtainedAtMs: number;
}

export interface FailedEncounterView {
  readonly eventId: string;
  readonly speciesId: number;
  readonly speciesName: string;
  readonly familyRootId: number;
  readonly level: number;
  readonly isShiny: boolean;
  readonly outcome: BattleOutcome;
  readonly atMs: number;
}

export interface DupeRerollView {
  readonly eventId: string;
  readonly speciesId: number;
  readonly speciesName: string;
  readonly familyRootId: number;
  readonly level: number;
  readonly isShiny: boolean;
  readonly outcome: BattleOutcome;
  readonly atMs: number;
}

export interface AreaSlotView {
  readonly slotKey: string;
  readonly areaKey: string;
  readonly areaName: string;
  readonly encounterKind: EncounterTrackKind;
  readonly status: AreaSlotStatus;
  readonly primaryPokemonId: string | null;
  readonly alternativePokemonIds: readonly string[];
  readonly extraPokemonIds: readonly string[];
  readonly failedEncounter: FailedEncounterView | null;
  readonly rerolls: readonly DupeRerollView[];
  readonly overridden: boolean;
  readonly overrideReason: string | null;
  readonly firstSeenAtMs: number;
  readonly updatedAtMs: number;
}

export interface WipeEventView {
  readonly eventId: string;
  readonly atMs: number;
  readonly areaKey: string | null;
  readonly areaName: string | null;
  readonly inBattle: boolean;
  readonly battleKind: BattleKind | null;
  readonly faintedPokemonIds: readonly string[];
  readonly enforced: boolean;
}

export interface LiveEncounterEnemyHint {
  readonly slot: number;
  readonly speciesId: number;
  readonly speciesName: string;
  readonly level: number;
  readonly isShiny: boolean;
  readonly familyRootId: number;
  readonly isDuplicateFamily: boolean;
}

export interface LiveEncounterHint {
  readonly areaKey: string;
  readonly areaName: string;
  readonly encounterKind: EncounterTrackKind;
  readonly slotStatus: AreaSlotStatus;
  readonly challengeStarted: boolean;
  readonly attemptsUsed: number;
  readonly maxAttempts: number | null;
  readonly exemptFromDupes: boolean;
  readonly linkBrokenReason?: string | null;
  readonly enemies: readonly LiveEncounterEnemyHint[];
}

export type TrackerWarningCode =
  | "dead_in_party"
  | "extra_area_capture"
  | "duplicate_family_capture"
  | "duplicate_species_in_party"
  | "duplicate_branch_evolution"
  | "fossil_limit_exceeded"
  | "legendary_limit_exceeded"
  | "e4_item_cap_exceeded"
  | "unclassified_pokemon"
  | "party_wipe";

export interface TrackerWarning {
  readonly code: TrackerWarningCode;
  readonly message: string;
  readonly pokemonId?: string;
  readonly slotKey?: string;
}

export interface AreaChoice {
  readonly areaKey: string;
  readonly areaName: string;
}

export type BossMilestoneKind = "gym" | "rival" | "boss" | "e4" | "champion";

export interface LevelCapMilestoneChoice {
  readonly id: string;
  readonly label: string;
  readonly kind: BossMilestoneKind;
  readonly aceLevel: number;
  readonly defeated: boolean;
  readonly optional?: boolean;
}

export interface LevelCapViolation {
  readonly instanceKey: string;
  readonly displayName: string;
  readonly level: number;
  readonly maxAllowedLevel: number;
  readonly reason: string;
}

export interface LiveLevelCapView {
  readonly rule: LevelCapRule;
  readonly ruleLabel: string;
  readonly ruleSummary: string;
  readonly ruleSource: "local" | "room";
  readonly active: boolean;
  readonly source: "auto" | "override";
  readonly override: LevelCapOverride | null;
  readonly milestoneId: string | null;
  readonly milestoneLabel: string | null;
  readonly milestoneKind: BossMilestoneKind | null;
  readonly capLevel: number | null;
  readonly rawMilestoneAceLevel: number | null;
  readonly clampedFromPriorBoss: boolean;
  readonly inBattleGraceActive: boolean;
  readonly allMilestonesCleared: boolean;
  readonly violations: readonly LevelCapViolation[];
  readonly milestones: readonly LevelCapMilestoneChoice[];
}

export interface AttemptTrackerView {
  readonly attemptId: string;
  readonly eventCount: number;
  readonly lastEventSeq: number;
  readonly challengeStarted: boolean;
  readonly challengeStartTrigger: "pokeballs_obtained" | "manual" | null;
  readonly challengeStartedAtSeq: number | null;
  readonly pokemon: readonly TrackedPokemonView[];
  readonly areaSlots: readonly AreaSlotView[];
  readonly availableAreas: readonly AreaChoice[];
  readonly excludedFamilyRootIds: readonly number[];
  readonly lockedBranchKeys: readonly number[];
  readonly occupiedSharedBaseRoots: readonly number[];
  readonly wipes: readonly WipeEventView[];
  readonly warnings: readonly TrackerWarning[];
  readonly liveEncounterHint: LiveEncounterHint | null;
  readonly currentAreaKey: string | null;
  readonly currentAreaName: string | null;
  readonly activeRules: RunRules;
  readonly e4ItemsUsed: number;
  readonly e4GauntletActive: boolean;
  readonly fossilsClaimed: number;
  readonly badgesReached: number | null;
  readonly linkedStatusByPokemonId?: Readonly<Record<string, SoulLinkPokemonEffectiveStatus>>;
  readonly levelCap?: LiveLevelCapView | null;
}

export function formatSlotKey(key: LinkSlotKey): string {
  return `${key.areaKey}:${key.kind}:${key.index}`;
}

export function formatFailedEncounterReason(
  outcome: BattleOutcome | null | undefined,
  speciesName: string,
  actorName?: string,
): string {
  if (outcome === "win") {
    return actorName ? `${actorName} defeated ${speciesName}` : `Defeated ${speciesName}`;
  }
  if (outcome === "fled") {
    return actorName ? `${actorName} fled from ${speciesName}` : `Fled from ${speciesName}`;
  }
  if (outcome === "enemy_fled") {
    return actorName ? `${speciesName} fled from ${actorName}` : `${speciesName} fled`;
  }
  if (outcome === "lose") {
    return actorName ? `${actorName} lost to ${speciesName}` : `Lost to ${speciesName}`;
  }
  if (outcome === "draw") {
    return actorName ? `${actorName} drew with ${speciesName}` : `Drew with ${speciesName}`;
  }
  return actorName ? `${actorName} missed ${speciesName}` : `Missed ${speciesName}`;
}

export function formatGameDisplayName(gameId: GameId, language: RomLanguage): string {
  const names: Record<GameId, string> = {
    firered: "Pokemon FireRed",
    leafgreen: "Pokemon LeafGreen",
    ruby: "Pokemon Ruby",
    sapphire: "Pokemon Sapphire",
    emerald: "Pokemon Emerald",
    diamond: "Pokemon Diamond",
    pearl: "Pokemon Pearl",
    platinum: "Pokemon Platinum",
    heartgold: "Pokemon HeartGold",
    soulsilver: "Pokemon SoulSilver",
    black: "Pokemon Black",
    white: "Pokemon White",
    black2: "Pokemon Black 2",
    white2: "Pokemon White 2",
    unknown: "Unknown Pokemon ROM",
  };
  const langLabel = language === "unknown" ? "" : ` (${language.toUpperCase()})`;
  return `${names[gameId]}${langLabel}`;
}
