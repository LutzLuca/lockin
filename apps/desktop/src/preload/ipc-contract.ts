import type {
  AppInfo,
  ApplyBagEditsInput,
  ApplyPlayerCorrectionInput,
  ApplySoulLinkOverrideInput,
  AttemptCheckpointRecord,
  AttemptRecord,
  AttemptStatus,
  AttemptTrackerView,
  ChallengeWithAttempts,
  CreateChallengeInput,
  CreateSyncRoomInput,
  DeleteChallengeInput,
  DeleteCheckpointInput,
  DeleteRandomizerPresetInput,
  DeleteRulePresetInput,
  EditPartyPokemonInput,
  FilePickerKind,
  ImportRnqsPresetInput,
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
  RetryRoomProvisioningInput,
  RomIdentity,
  RomLibraryEntry,
  RulePresetRecord,
  SaveRandomizerPresetInput,
  SaveRulePresetInput,
  ScanRomFolderResult,
  SetAttemptLevelCapOverrideInput,
  SetDebugPokemonIgnoredInput,
  SetSteadyRepelInput,
  SoulLinkRoomSnapshot,
  SpawnPokemonInput,
  SpawnPokemonResult,
  SteadyRepelStatus,
  SwitchToActiveRoomRunInput,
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
  readonly "lockin:getAppInfo": { readonly input: undefined; readonly output: AppInfo };
  readonly "lockin:checkForUpdates": {
    readonly input: undefined;
    readonly output: UpdateCheckResult;
  };
  readonly "lockin:openReleaseUrl": { readonly input: string; readonly output: void };
  readonly "lockin:pickFile": { readonly input: FilePickerKind; readonly output: string | null };
  readonly "lockin:getSettings": { readonly input: undefined; readonly output: ToolSettings };
  readonly "lockin:saveSettings": { readonly input: ToolSettings; readonly output: ToolSettings };
  readonly "lockin:checkToolStatus": { readonly input: undefined; readonly output: ToolStatus };
  readonly "lockin:inspectRom": { readonly input: string; readonly output: RomIdentity };
  readonly "lockin:listRomLibrary": {
    readonly input: undefined;
    readonly output: readonly RomLibraryEntry[];
  };
  readonly "lockin:addRomToLibrary": { readonly input: string; readonly output: RomLibraryEntry };
  readonly "lockin:scanRomFolderToLibrary": {
    readonly input: string;
    readonly output: ScanRomFolderResult;
  };
  readonly "lockin:removeRomFromLibrary": { readonly input: string; readonly output: void };
  readonly "lockin:listChallenges": {
    readonly input: undefined;
    readonly output: readonly ChallengeWithAttempts[];
  };
  readonly "lockin:createChallenge": {
    readonly input: CreateChallengeInput;
    readonly output: { readonly challenge: ChallengeWithAttempts; readonly attempt: AttemptRecord };
  };
  readonly "lockin:deleteChallenge": {
    readonly input: DeleteChallengeInput;
    readonly output: void;
  };
  readonly "lockin:updateChallengeRules": {
    readonly input: UpdateChallengeRulesInput;
    readonly output: void;
  };
  readonly "lockin:listRulePresets": {
    readonly input: undefined;
    readonly output: readonly RulePresetRecord[];
  };
  readonly "lockin:saveRulePreset": {
    readonly input: SaveRulePresetInput;
    readonly output: RulePresetRecord;
  };
  readonly "lockin:deleteRulePreset": {
    readonly input: DeleteRulePresetInput;
    readonly output: void;
  };
  readonly "lockin:listRandomizerPresets": {
    readonly input: undefined;
    readonly output: readonly RandomizerPresetRecord[];
  };
  readonly "lockin:saveRandomizerPreset": {
    readonly input: SaveRandomizerPresetInput;
    readonly output: RandomizerPresetRecord;
  };
  readonly "lockin:deleteRandomizerPreset": {
    readonly input: DeleteRandomizerPresetInput;
    readonly output: void;
  };
  readonly "lockin:importRnqsPreset": {
    readonly input: ImportRnqsPresetInput;
    readonly output: ImportedRnqsPreset;
  };
  readonly "lockin:createAttempt": {
    readonly input: { readonly challengeId: string; readonly randomize: boolean };
    readonly output: AttemptRecord;
  };
  readonly "lockin:setAttemptStatus": {
    readonly input: { readonly attemptId: string; readonly status: AttemptStatus };
    readonly output: void;
  };
  readonly "lockin:launchAttempt": { readonly input: string; readonly output: LiveSessionStatus };
  readonly "lockin:saveCheckpoint": { readonly input: undefined; readonly output: string };
  readonly "lockin:listAttemptCheckpoints": {
    readonly input: string;
    readonly output: readonly AttemptCheckpointRecord[];
  };
  readonly "lockin:restoreAttemptCheckpoint": {
    readonly input: RestoreCheckpointInput;
    readonly output: AttemptCheckpointRecord;
  };
  readonly "lockin:deleteAttemptCheckpoint": {
    readonly input: DeleteCheckpointInput;
    readonly output: void;
  };
  readonly "lockin:closeSession": { readonly input: boolean; readonly output: void };
  readonly "lockin:getSessionStatus": {
    readonly input: undefined;
    readonly output: LiveSessionStatus;
  };
  readonly "lockin:getLiveGameState": {
    readonly input: undefined;
    readonly output: LiveGameState | null;
  };
  readonly "lockin:getLiveBag": { readonly input: undefined; readonly output: LiveBagState };
  readonly "lockin:applyBagEdits": {
    readonly input: ApplyBagEditsInput;
    readonly output: LiveBagState;
  };
  readonly "lockin:setSteadyRepel": {
    readonly input: SetSteadyRepelInput;
    readonly output: SteadyRepelStatus;
  };
  readonly "lockin:getLivePokemonEditor": {
    readonly input: undefined;
    readonly output: LivePokemonEditorState;
  };
  readonly "lockin:spawnPokemon": {
    readonly input: SpawnPokemonInput;
    readonly output: SpawnPokemonResult;
  };
  readonly "lockin:editPartyPokemon": {
    readonly input: EditPartyPokemonInput;
    readonly output: LivePokemonEditorState;
  };
  readonly "lockin:undoLastPokemonEdit": {
    readonly input: undefined;
    readonly output: UndoPokemonEditResult;
  };
  readonly "lockin:setDebugPokemonIgnored": {
    readonly input: SetDebugPokemonIgnoredInput;
    readonly output: LivePokemonEditorState;
  };
  readonly "lockin:getActiveTrackerView": {
    readonly input: undefined;
    readonly output: AttemptTrackerView | null;
  };
  readonly "lockin:getAttemptTrackerView": {
    readonly input: string;
    readonly output: AttemptTrackerView;
  };
  readonly "lockin:applyPlayerCorrection": {
    readonly input: ApplyPlayerCorrectionInput;
    readonly output: AttemptTrackerView;
  };
  readonly "lockin:setAttemptLevelCapOverride": {
    readonly input: SetAttemptLevelCapOverrideInput;
    readonly output: AttemptTrackerView;
  };
  readonly "lockin:listSyncRooms": {
    readonly input: undefined;
    readonly output: readonly SoulLinkRoomSnapshot[];
  };
  readonly "lockin:createSyncRoom": {
    readonly input: CreateSyncRoomInput;
    readonly output: SoulLinkRoomSnapshot;
  };
  readonly "lockin:joinSyncRoom": {
    readonly input: JoinSyncRoomInput;
    readonly output: SoulLinkRoomSnapshot;
  };
  readonly "lockin:leaveSyncRoom": { readonly input: LeaveSyncRoomInput; readonly output: void };
  readonly "lockin:updateRoomSetup": {
    readonly input: UpdateRoomSetupInput;
    readonly output: SoulLinkRoomSnapshot;
  };
  readonly "lockin:promoteSyncRoom": {
    readonly input: PromoteSyncRoomInput;
    readonly output: SoulLinkRoomSnapshot;
  };
  readonly "lockin:kickSyncMember": {
    readonly input: KickSyncMemberInput;
    readonly output: SoulLinkRoomSnapshot;
  };
  readonly "lockin:voteNextRun": {
    readonly input: VoteNextRunInput;
    readonly output: SoulLinkRoomSnapshot;
  };
  readonly "lockin:retryRoomProvisioning": {
    readonly input: RetryRoomProvisioningInput;
    readonly output: SoulLinkRoomSnapshot;
  };
  readonly "lockin:switchToActiveRoomRun": {
    readonly input: SwitchToActiveRoomRunInput;
    readonly output: LiveSessionStatus;
  };
  readonly "lockin:updateSyncRules": {
    readonly input: UpdateSyncRulesInput;
    readonly output: SoulLinkRoomSnapshot;
  };
  readonly "lockin:applySoulLinkOverride": {
    readonly input: ApplySoulLinkOverrideInput;
    readonly output: SoulLinkRoomSnapshot;
  };
  readonly "lockin:hasDebugTrace": { readonly input: undefined; readonly output: boolean };
  readonly "lockin:exportDebugTrace": { readonly input: undefined; readonly output: string | null };
}

export type IpcInvokeChannel = keyof IpcInvokeContract;
export type IpcVoidChannel = {
  [K in IpcInvokeChannel]: IpcInvokeContract[K]["input"] extends undefined ? K : never;
}[IpcInvokeChannel];
export type IpcPayloadChannel = Exclude<IpcInvokeChannel, IpcVoidChannel>;

export interface IpcEventContract {
  readonly "lockin:sessionStatus": LiveSessionStatus;
  readonly "lockin:liveGameState": LiveGameState | null;
  readonly "lockin:trackerView": AttemptTrackerView | null;
  readonly "lockin:syncRooms": readonly SoulLinkRoomSnapshot[];
}

export type IpcEventChannel = keyof IpcEventContract;
