import type {
  AppInfo,
  ApplyBagEditsInput,
  ApplySoulLinkOverrideInput,
  AttemptCheckpointRecord,
  AttemptRecord,
  AttemptStatus,
  AttemptTrackerView,
  ChallengeWithAttempts,
  CreateChallengeInput,
  CreateSyncRoomInput,
  EditPartyPokemonInput,
  FilePickerKind,
  ImportedRnqsPreset,
  JoinSyncRoomInput,
  KickSyncMemberInput,
  LevelCapOverride,
  LiveBagState,
  LiveGameState,
  LivePokemonEditorState,
  LiveSessionStatus,
  PlayerCorrectionPayload,
  PromoteSyncRoomInput,
  RandomizerPresetRecord,
  RomIdentity,
  RomLibraryEntry,
  RulePresetRecord,
  SaveRandomizerPresetInput,
  SaveRulePresetInput,
  ScanRomFolderResult,
  SetDebugPokemonIgnoredInput,
  SoulLinkRoomSnapshot,
  SpawnPokemonInput,
  SpawnPokemonResult,
  SteadyRepelStatus,
  ToolSettings,
  ToolStatus,
  UndoPokemonEditResult,
  UpdateChallengeRulesInput,
  UpdateCheckResult,
  UpdateRoomSetupInput,
  UpdateSyncRulesInput,
  VoteNextRunInput,
} from "@lockin/domain";

export interface LockinDesktopApi {
  readonly platform: string;
  readonly getAppInfo: () => Promise<AppInfo>;
  readonly checkForUpdates: () => Promise<UpdateCheckResult>;
  readonly openReleaseUrl: (url: string) => Promise<void>;
  readonly pickFile: (kind: FilePickerKind) => Promise<string | null>;
  readonly getSettings: () => Promise<ToolSettings>;
  readonly saveSettings: (settings: ToolSettings) => Promise<ToolSettings>;
  readonly checkToolStatus: () => Promise<ToolStatus>;
  readonly inspectRom: (filePath: string) => Promise<RomIdentity>;
  readonly listRomLibrary: () => Promise<readonly RomLibraryEntry[]>;
  readonly addRomToLibrary: (filePath: string) => Promise<RomLibraryEntry>;
  readonly scanRomFolderToLibrary: (dirPath: string) => Promise<ScanRomFolderResult>;
  readonly removeRomFromLibrary: (id: string) => Promise<void>;
  readonly listChallenges: () => Promise<readonly ChallengeWithAttempts[]>;
  readonly createChallenge: (
    input: CreateChallengeInput,
  ) => Promise<{ readonly challenge: ChallengeWithAttempts; readonly attempt: AttemptRecord }>;
  readonly deleteChallenge: (challengeId: string) => Promise<void>;
  readonly updateChallengeRules: (input: UpdateChallengeRulesInput) => Promise<void>;
  readonly listRulePresets: () => Promise<readonly RulePresetRecord[]>;
  readonly saveRulePreset: (input: SaveRulePresetInput) => Promise<RulePresetRecord>;
  readonly deleteRulePreset: (id: string) => Promise<void>;
  readonly listRandomizerPresets: () => Promise<readonly RandomizerPresetRecord[]>;
  readonly saveRandomizerPreset: (
    input: SaveRandomizerPresetInput,
  ) => Promise<RandomizerPresetRecord>;
  readonly deleteRandomizerPreset: (id: string) => Promise<void>;
  readonly importRnqsPreset: (filePath: string) => Promise<ImportedRnqsPreset>;
  readonly createAttempt: (challengeId: string, randomize: boolean) => Promise<AttemptRecord>;
  readonly setAttemptStatus: (attemptId: string, status: AttemptStatus) => Promise<void>;
  readonly launchAttempt: (attemptId: string) => Promise<LiveSessionStatus>;
  readonly saveCheckpoint: () => Promise<string>;
  readonly listAttemptCheckpoints: (
    attemptId: string,
  ) => Promise<readonly AttemptCheckpointRecord[]>;
  readonly restoreAttemptCheckpoint: (
    attemptId: string,
    checkpointId: string,
    confirmWipeRollback?: boolean,
  ) => Promise<AttemptCheckpointRecord>;
  readonly deleteAttemptCheckpoint: (
    attemptId: string,
    checkpointId: string,
    confirmWipeRollback?: boolean,
  ) => Promise<void>;
  readonly closeSession: (saveBeforeClose: boolean) => Promise<void>;
  readonly getSessionStatus: () => Promise<LiveSessionStatus>;
  readonly onSessionStatus: (listener: (status: LiveSessionStatus) => void) => () => void;
  readonly getLiveGameState: () => Promise<LiveGameState | null>;
  readonly onLiveGameState: (listener: (state: LiveGameState | null) => void) => () => void;
  readonly getLiveBag: () => Promise<LiveBagState>;
  readonly applyBagEdits: (input: ApplyBagEditsInput) => Promise<LiveBagState>;
  readonly setSteadyRepel: (enabled: boolean) => Promise<SteadyRepelStatus>;
  readonly getLivePokemonEditor: () => Promise<LivePokemonEditorState>;
  readonly spawnPokemon: (input: SpawnPokemonInput) => Promise<SpawnPokemonResult>;
  readonly editPartyPokemon: (input: EditPartyPokemonInput) => Promise<LivePokemonEditorState>;
  readonly undoLastPokemonEdit: () => Promise<UndoPokemonEditResult>;
  readonly setDebugPokemonIgnored: (
    input: SetDebugPokemonIgnoredInput,
  ) => Promise<LivePokemonEditorState>;
  readonly getActiveTrackerView: () => Promise<AttemptTrackerView | null>;
  readonly onTrackerView: (listener: (view: AttemptTrackerView | null) => void) => () => void;
  readonly getAttemptTrackerView: (attemptId: string) => Promise<AttemptTrackerView>;
  readonly applyPlayerCorrection: (
    attemptId: string,
    payload: PlayerCorrectionPayload,
  ) => Promise<AttemptTrackerView>;
  readonly setAttemptLevelCapOverride: (
    attemptId: string,
    override: LevelCapOverride | null,
  ) => Promise<AttemptTrackerView>;
  readonly listSyncRooms: () => Promise<readonly SoulLinkRoomSnapshot[]>;
  readonly createSyncRoom: (input: CreateSyncRoomInput) => Promise<SoulLinkRoomSnapshot>;
  readonly joinSyncRoom: (input: JoinSyncRoomInput) => Promise<SoulLinkRoomSnapshot>;
  readonly leaveSyncRoom: (roomId: string, forceLocal?: boolean) => Promise<void>;
  readonly updateRoomSetup: (input: UpdateRoomSetupInput) => Promise<SoulLinkRoomSnapshot>;
  readonly promoteSyncRoom: (input: PromoteSyncRoomInput) => Promise<SoulLinkRoomSnapshot>;
  readonly kickSyncMember: (input: KickSyncMemberInput) => Promise<SoulLinkRoomSnapshot>;
  readonly voteNextRun: (input: VoteNextRunInput) => Promise<SoulLinkRoomSnapshot>;
  readonly retryRoomProvisioning: (roomId: string) => Promise<SoulLinkRoomSnapshot>;
  readonly switchToActiveRoomRun: (roomId: string) => Promise<LiveSessionStatus>;
  readonly updateSyncRules: (input: UpdateSyncRulesInput) => Promise<SoulLinkRoomSnapshot>;
  readonly applySoulLinkOverride: (
    input: ApplySoulLinkOverrideInput,
  ) => Promise<SoulLinkRoomSnapshot>;
  readonly onSyncRooms: (listener: (rooms: readonly SoulLinkRoomSnapshot[]) => void) => () => void;
  readonly hasDebugTrace: () => Promise<boolean>;
  readonly exportDebugTrace: () => Promise<string | null>;
}

declare global {
  interface Window {
    readonly lockin?: LockinDesktopApi;
  }
}
