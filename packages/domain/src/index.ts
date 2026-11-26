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

export interface LiveSessionStatus {
  readonly state: SessionState;
  readonly challengeId: string | null;
  readonly attemptId: string | null;
  readonly backend: "bizhawk" | null;
  readonly frameCount: number;
  readonly emulatorGameName: string | null;
  readonly connectedAtMs: number | null;
  readonly lastHeartbeatMs: number | null;
  readonly lastCheckpointPath: string | null;
  readonly lastCheckpointAtMs: number | null;
  readonly restoreFailed: boolean;
  readonly errorMessage: string | null;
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
