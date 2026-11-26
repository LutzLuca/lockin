import { Schema } from "effect";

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

export const FilePickerKindSchema = Schema.Literals(["bizhawk", "randomizer", "rom", "preset"]);
export type FilePickerKind = Schema.Schema.Type<typeof FilePickerKindSchema>;

export const ToolSettingsSchema = Schema.Struct({
  bizhawkPath: Schema.NullOr(Schema.String),
  randomizerJarPath: Schema.NullOr(Schema.String),
  javaPath: Schema.String,
});
export type ToolSettings = Schema.Schema.Type<typeof ToolSettingsSchema>;

export const CreateChallengeInputSchema = Schema.Struct({
  name: Schema.String,
  mode: ChallengeModeSchema,
  romPath: Schema.String,
  presetPath: Schema.NullOr(Schema.String),
  randomizeFirstAttempt: Schema.Boolean,
});
export type CreateChallengeInput = Schema.Schema.Type<typeof CreateChallengeInputSchema>;

export const CreateAttemptInputSchema = Schema.Struct({
  challengeId: Schema.String,
  randomize: Schema.Boolean,
});

export const SetAttemptStatusInputSchema = Schema.Struct({
  attemptId: Schema.String,
  status: AttemptStatusSchema,
});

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
  readonly createdAtMs: number;
  readonly updatedAtMs: number;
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
  readonly createdAtMs: number;
  readonly updatedAtMs: number;
}

export interface ChallengeWithAttempts extends ChallengeRecord {
  readonly attempts: readonly AttemptRecord[];
}

export type SessionState = "idle" | "launching" | "connected" | "disconnected" | "error";

export type MemoryProfileId = "cpud_rev0";

export interface LiveSessionStatus {
  readonly state: SessionState;
  readonly challengeId: string | null;
  readonly attemptId: string | null;
  readonly backend: "bizhawk" | null;
  readonly memoryProfile: MemoryProfileId | null;
  readonly frameCount: number;
  readonly emulatorGameName: string | null;
  readonly connectedAtMs: number | null;
  readonly lastHeartbeatMs: number | null;
  readonly lastCheckpointPath: string | null;
  readonly lastCheckpointAtMs: number | null;
  readonly restoreFailed: boolean;
  readonly errorMessage: string | null;
}

export type PokemonStatusCondition = "sleep" | "poison" | "burn" | "freeze" | "paralysis" | "toxic";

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
  readonly locationName: string;
  readonly caughtBattlerIdx: number;
  readonly activeSlots: readonly number[] | null;
  readonly enemies: readonly DecodedPartyPokemon[];
  readonly activeEnemyIndices: readonly number[];
}

export type LiveGameScene = "booting" | "title" | "overworld" | "battle";

export interface LiveTrainerInfo {
  readonly tid: number;
  readonly sid: number;
  readonly badges: number;
  readonly badgeCount: number;
}

export interface LiveLocationInfo {
  readonly mapHeaderId: number;
  readonly locationId: number | null;
  readonly name: string;
  readonly settled: boolean;
}

export interface LiveGameState {
  readonly profile: "cpud_rev0";
  readonly epoch: number;
  readonly seq: number;
  readonly frame: number;
  readonly updatedAtMs: number;
  readonly scene: LiveGameScene;
  readonly trainer: LiveTrainerInfo | null;
  readonly location: LiveLocationInfo | null;
  readonly party: readonly DecodedPartyPokemon[];
  readonly boxedCount: number;
  readonly currentBox: number | null;
  readonly boxedPokemon: readonly DecodedBoxPokemon[];
  readonly battle: LiveBattleState | null;
  readonly warning: string | null;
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

export function formatSlotKey(key: LinkSlotKey): string {
  return `${key.areaKey}:${key.kind}:${key.index}`;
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
