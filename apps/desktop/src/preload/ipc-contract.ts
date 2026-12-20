import type {
  AppInfo,
  ApplyBagEditsInput,
  ApplyPlayerCorrectionInput,
  ApplySoulLinkOverrideInput,
  AttemptCheckpointRecord,
  AttemptRecord,
  AttemptTrackerView,
  ChallengeWithAttempts,
  CreateAttemptInput,
  CreateChallengeInput,
  CreateSyncRoomInput,
  DeleteCheckpointInput,
  EditPartyPokemonInput,
  FilePickerKind,
  ImportedRnqsPreset,
  JoinSyncRoomInput,
  KickSyncMemberInput,
  LeaveSyncRoomInput,
  LiveBagState,
  LiveGameState,
  LivePokemonEditorState,
  LiveSessionStatus,
  PromoteSyncRoomInput,
  RandomizerPresetRecord,
  RestoreCheckpointInput,
  RomIdentity,
  RomLibraryEntry,
  RulePresetRecord,
  SaveRandomizerPresetInput,
  SaveRulePresetInput,
  ScanRomFolderResult,
  SetAttemptLevelCapOverrideInput,
  SetAttemptStatusInput,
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

export interface IpcInvokeContract {
  readonly getAppInfo: { readonly input: undefined; readonly output: AppInfo };
  readonly checkForUpdates: { readonly input: undefined; readonly output: UpdateCheckResult };
  readonly openReleaseUrl: { readonly input: string; readonly output: void };
  readonly pickFile: { readonly input: FilePickerKind; readonly output: string | null };
  readonly getSettings: { readonly input: undefined; readonly output: ToolSettings };
  readonly saveSettings: { readonly input: ToolSettings; readonly output: ToolSettings };
  readonly checkToolStatus: { readonly input: undefined; readonly output: ToolStatus };
  readonly inspectRom: { readonly input: string; readonly output: RomIdentity };
  readonly listRomLibrary: {
    readonly input: undefined;
    readonly output: readonly RomLibraryEntry[];
  };
  readonly addRomToLibrary: { readonly input: string; readonly output: RomLibraryEntry };
  readonly scanRomFolderToLibrary: {
    readonly input: string;
    readonly output: ScanRomFolderResult;
  };
  readonly removeRomFromLibrary: { readonly input: string; readonly output: void };
  readonly listChallenges: {
    readonly input: undefined;
    readonly output: readonly ChallengeWithAttempts[];
  };
  readonly createChallenge: {
    readonly input: CreateChallengeInput;
    readonly output: { readonly challenge: ChallengeWithAttempts; readonly attempt: AttemptRecord };
  };
  readonly deleteChallenge: { readonly input: string; readonly output: void };
  readonly updateChallengeRules: {
    readonly input: UpdateChallengeRulesInput;
    readonly output: void;
  };
  readonly listRulePresets: {
    readonly input: undefined;
    readonly output: readonly RulePresetRecord[];
  };
  readonly saveRulePreset: {
    readonly input: SaveRulePresetInput;
    readonly output: RulePresetRecord;
  };
  readonly deleteRulePreset: { readonly input: string; readonly output: void };
  readonly listRandomizerPresets: {
    readonly input: undefined;
    readonly output: readonly RandomizerPresetRecord[];
  };
  readonly saveRandomizerPreset: {
    readonly input: SaveRandomizerPresetInput;
    readonly output: RandomizerPresetRecord;
  };
  readonly deleteRandomizerPreset: { readonly input: string; readonly output: void };
  readonly importRnqsPreset: { readonly input: string; readonly output: ImportedRnqsPreset };
  readonly createAttempt: { readonly input: CreateAttemptInput; readonly output: AttemptRecord };
  readonly setAttemptStatus: { readonly input: SetAttemptStatusInput; readonly output: void };
  readonly launchAttempt: { readonly input: string; readonly output: LiveSessionStatus };
  readonly saveCheckpoint: { readonly input: undefined; readonly output: string };
  readonly listAttemptCheckpoints: {
    readonly input: string;
    readonly output: readonly AttemptCheckpointRecord[];
  };
  readonly restoreAttemptCheckpoint: {
    readonly input: RestoreCheckpointInput;
    readonly output: AttemptCheckpointRecord;
  };
  readonly deleteAttemptCheckpoint: {
    readonly input: DeleteCheckpointInput;
    readonly output: void;
  };
  readonly closeSession: { readonly input: boolean; readonly output: void };
  readonly getSessionStatus: { readonly input: undefined; readonly output: LiveSessionStatus };
  readonly getLiveGameState: { readonly input: undefined; readonly output: LiveGameState | null };
  readonly getLiveBag: { readonly input: undefined; readonly output: LiveBagState };
  readonly applyBagEdits: { readonly input: ApplyBagEditsInput; readonly output: LiveBagState };
  readonly setSteadyRepel: { readonly input: boolean; readonly output: SteadyRepelStatus };
  readonly getLivePokemonEditor: {
    readonly input: undefined;
    readonly output: LivePokemonEditorState;
  };
  readonly spawnPokemon: { readonly input: SpawnPokemonInput; readonly output: SpawnPokemonResult };
  readonly editPartyPokemon: {
    readonly input: EditPartyPokemonInput;
    readonly output: LivePokemonEditorState;
  };
  readonly undoLastPokemonEdit: {
    readonly input: undefined;
    readonly output: UndoPokemonEditResult;
  };
  readonly setDebugPokemonIgnored: {
    readonly input: SetDebugPokemonIgnoredInput;
    readonly output: LivePokemonEditorState;
  };
  readonly getActiveTrackerView: {
    readonly input: undefined;
    readonly output: AttemptTrackerView | null;
  };
  readonly getAttemptTrackerView: { readonly input: string; readonly output: AttemptTrackerView };
  readonly applyPlayerCorrection: {
    readonly input: ApplyPlayerCorrectionInput;
    readonly output: AttemptTrackerView;
  };
  readonly setAttemptLevelCapOverride: {
    readonly input: SetAttemptLevelCapOverrideInput;
    readonly output: AttemptTrackerView;
  };
  readonly listSyncRooms: {
    readonly input: undefined;
    readonly output: readonly SoulLinkRoomSnapshot[];
  };
  readonly createSyncRoom: {
    readonly input: CreateSyncRoomInput;
    readonly output: SoulLinkRoomSnapshot;
  };
  readonly joinSyncRoom: {
    readonly input: JoinSyncRoomInput;
    readonly output: SoulLinkRoomSnapshot;
  };
  readonly leaveSyncRoom: { readonly input: LeaveSyncRoomInput; readonly output: void };
  readonly updateRoomSetup: {
    readonly input: UpdateRoomSetupInput;
    readonly output: SoulLinkRoomSnapshot;
  };
  readonly promoteSyncRoom: {
    readonly input: PromoteSyncRoomInput;
    readonly output: SoulLinkRoomSnapshot;
  };
  readonly kickSyncMember: {
    readonly input: KickSyncMemberInput;
    readonly output: SoulLinkRoomSnapshot;
  };
  readonly voteNextRun: { readonly input: VoteNextRunInput; readonly output: SoulLinkRoomSnapshot };
  readonly retryRoomProvisioning: { readonly input: string; readonly output: SoulLinkRoomSnapshot };
  readonly switchToActiveRoomRun: { readonly input: string; readonly output: LiveSessionStatus };
  readonly updateSyncRules: {
    readonly input: UpdateSyncRulesInput;
    readonly output: SoulLinkRoomSnapshot;
  };
  readonly applySoulLinkOverride: {
    readonly input: ApplySoulLinkOverrideInput;
    readonly output: SoulLinkRoomSnapshot;
  };
  readonly hasDebugTrace: { readonly input: undefined; readonly output: boolean };
  readonly exportDebugTrace: { readonly input: undefined; readonly output: string | null };
}

export type IpcInvokeName = keyof IpcInvokeContract;
export type IpcVoidName = {
  [K in IpcInvokeName]: IpcInvokeContract[K]["input"] extends undefined ? K : never;
}[IpcInvokeName];
export type IpcPayloadName = Exclude<IpcInvokeName, IpcVoidName>;

export interface IpcEventContract {
  readonly sessionStatus: LiveSessionStatus;
  readonly liveGameState: LiveGameState | null;
  readonly trackerView: AttemptTrackerView | null;
  readonly syncRooms: readonly SoulLinkRoomSnapshot[];
}

export type IpcEventName = keyof IpcEventContract;
