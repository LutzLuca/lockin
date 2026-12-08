import type {
  ApplyBagEditsInput,
  ApplySoulLinkOverrideInput,
  AttemptStatus,
  AttemptTrackerView,
  CreateChallengeInput,
  CreateSyncRoomInput,
  EditPartyPokemonInput,
  FilePickerKind,
  JoinSyncRoomInput,
  KickSyncMemberInput,
  LevelCapOverride,
  LiveGameState,
  LiveSessionStatus,
  PlayerCorrectionPayload,
  PromoteSyncRoomInput,
  SaveRandomizerPresetInput,
  SaveRulePresetInput,
  SetDebugPokemonIgnoredInput,
  SoulLinkRoomSnapshot,
  SpawnPokemonInput,
  ToolSettings,
  UpdateChallengeRulesInput,
  UpdateRoomSetupInput,
  UpdateSyncRulesInput,
  VoteNextRunInput,
} from "@lockin/domain";
import { contextBridge, ipcRenderer } from "electron";
import type { LockinDesktopApi } from "./api.ts";

const api: LockinDesktopApi = {
  platform: process.platform,
  pickFile: (kind: FilePickerKind) => ipcRenderer.invoke("lockin:pickFile", kind),
  getSettings: () => ipcRenderer.invoke("lockin:getSettings"),
  saveSettings: (settings: ToolSettings) => ipcRenderer.invoke("lockin:saveSettings", settings),
  checkToolStatus: () => ipcRenderer.invoke("lockin:checkToolStatus"),
  inspectRom: (filePath: string) => ipcRenderer.invoke("lockin:inspectRom", filePath),
  listRomLibrary: () => ipcRenderer.invoke("lockin:listRomLibrary"),
  addRomToLibrary: (filePath: string) => ipcRenderer.invoke("lockin:addRomToLibrary", filePath),
  scanRomFolderToLibrary: (dirPath: string) =>
    ipcRenderer.invoke("lockin:scanRomFolderToLibrary", dirPath),
  removeRomFromLibrary: (id: string) => ipcRenderer.invoke("lockin:removeRomFromLibrary", id),
  listChallenges: () => ipcRenderer.invoke("lockin:listChallenges"),
  createChallenge: (input: CreateChallengeInput) =>
    ipcRenderer.invoke("lockin:createChallenge", input),
  deleteChallenge: (challengeId: string) =>
    ipcRenderer.invoke("lockin:deleteChallenge", { challengeId }),
  updateChallengeRules: (input: UpdateChallengeRulesInput) =>
    ipcRenderer.invoke("lockin:updateChallengeRules", input),
  listRulePresets: () => ipcRenderer.invoke("lockin:listRulePresets"),
  saveRulePreset: (input: SaveRulePresetInput) =>
    ipcRenderer.invoke("lockin:saveRulePreset", input),
  deleteRulePreset: (id: string) => ipcRenderer.invoke("lockin:deleteRulePreset", { id }),
  listRandomizerPresets: () => ipcRenderer.invoke("lockin:listRandomizerPresets"),
  saveRandomizerPreset: (input: SaveRandomizerPresetInput) =>
    ipcRenderer.invoke("lockin:saveRandomizerPreset", input),
  deleteRandomizerPreset: (id: string) =>
    ipcRenderer.invoke("lockin:deleteRandomizerPreset", { id }),
  importRnqsPreset: (filePath: string) =>
    ipcRenderer.invoke("lockin:importRnqsPreset", { filePath }),
  createAttempt: (challengeId: string, randomize: boolean) =>
    ipcRenderer.invoke("lockin:createAttempt", { challengeId, randomize }),
  setAttemptStatus: (attemptId: string, status: AttemptStatus) =>
    ipcRenderer.invoke("lockin:setAttemptStatus", { attemptId, status }),
  launchAttempt: (attemptId: string) => ipcRenderer.invoke("lockin:launchAttempt", attemptId),
  saveCheckpoint: () => ipcRenderer.invoke("lockin:saveCheckpoint"),
  listAttemptCheckpoints: (attemptId: string) =>
    ipcRenderer.invoke("lockin:listAttemptCheckpoints", attemptId),
  restoreAttemptCheckpoint: (
    attemptId: string,
    checkpointId: string,
    confirmWipeRollback?: boolean,
  ) =>
    ipcRenderer.invoke("lockin:restoreAttemptCheckpoint", {
      attemptId,
      checkpointId,
      ...(confirmWipeRollback !== undefined ? { confirmWipeRollback } : {}),
    }),
  deleteAttemptCheckpoint: (
    attemptId: string,
    checkpointId: string,
    confirmWipeRollback?: boolean,
  ) =>
    ipcRenderer.invoke("lockin:deleteAttemptCheckpoint", {
      attemptId,
      checkpointId,
      ...(confirmWipeRollback !== undefined ? { confirmWipeRollback } : {}),
    }),
  closeSession: (saveBeforeClose: boolean) =>
    ipcRenderer.invoke("lockin:closeSession", saveBeforeClose),
  getSessionStatus: () => ipcRenderer.invoke("lockin:getSessionStatus"),
  onSessionStatus: (listener: (status: LiveSessionStatus) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, status: LiveSessionStatus) => {
      listener(status);
    };
    ipcRenderer.on("lockin:sessionStatus", handler);
    return () => {
      ipcRenderer.removeListener("lockin:sessionStatus", handler);
    };
  },
  getLiveGameState: () => ipcRenderer.invoke("lockin:getLiveGameState"),
  onLiveGameState: (listener: (state: LiveGameState | null) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, state: LiveGameState | null) => {
      listener(state);
    };
    ipcRenderer.on("lockin:liveGameState", handler);
    return () => {
      ipcRenderer.removeListener("lockin:liveGameState", handler);
    };
  },
  getLiveBag: () => ipcRenderer.invoke("lockin:getLiveBag"),
  applyBagEdits: (input: ApplyBagEditsInput) => ipcRenderer.invoke("lockin:applyBagEdits", input),
  setSteadyRepel: (enabled: boolean) => ipcRenderer.invoke("lockin:setSteadyRepel", { enabled }),
  getLivePokemonEditor: () => ipcRenderer.invoke("lockin:getLivePokemonEditor"),
  spawnPokemon: (input: SpawnPokemonInput) => ipcRenderer.invoke("lockin:spawnPokemon", input),
  editPartyPokemon: (input: EditPartyPokemonInput) =>
    ipcRenderer.invoke("lockin:editPartyPokemon", input),
  undoLastPokemonEdit: () => ipcRenderer.invoke("lockin:undoLastPokemonEdit"),
  setDebugPokemonIgnored: (input: SetDebugPokemonIgnoredInput) =>
    ipcRenderer.invoke("lockin:setDebugPokemonIgnored", input),
  getActiveTrackerView: () => ipcRenderer.invoke("lockin:getActiveTrackerView"),
  onTrackerView: (listener: (view: AttemptTrackerView | null) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, view: AttemptTrackerView | null) => {
      listener(view);
    };
    ipcRenderer.on("lockin:trackerView", handler);
    return () => {
      ipcRenderer.removeListener("lockin:trackerView", handler);
    };
  },
  getAttemptTrackerView: (attemptId: string) =>
    ipcRenderer.invoke("lockin:getAttemptTrackerView", attemptId),
  applyPlayerCorrection: (attemptId: string, payload: PlayerCorrectionPayload) =>
    ipcRenderer.invoke("lockin:applyPlayerCorrection", { attemptId, payload }),
  setAttemptLevelCapOverride: (attemptId: string, override: LevelCapOverride | null) =>
    ipcRenderer.invoke("lockin:setAttemptLevelCapOverride", { attemptId, override }),
  listSyncRooms: () => ipcRenderer.invoke("lockin:listSyncRooms"),
  createSyncRoom: (input: CreateSyncRoomInput) =>
    ipcRenderer.invoke("lockin:createSyncRoom", input),
  joinSyncRoom: (input: JoinSyncRoomInput) => ipcRenderer.invoke("lockin:joinSyncRoom", input),
  leaveSyncRoom: (roomId: string, forceLocal?: boolean) =>
    ipcRenderer.invoke("lockin:leaveSyncRoom", {
      roomId,
      ...(forceLocal !== undefined ? { forceLocal } : {}),
    }),
  updateRoomSetup: (input: UpdateRoomSetupInput) =>
    ipcRenderer.invoke("lockin:updateRoomSetup", input),
  promoteSyncRoom: (input: PromoteSyncRoomInput) =>
    ipcRenderer.invoke("lockin:promoteSyncRoom", input),
  kickSyncMember: (input: KickSyncMemberInput) =>
    ipcRenderer.invoke("lockin:kickSyncMember", input),
  voteNextRun: (input: VoteNextRunInput) => ipcRenderer.invoke("lockin:voteNextRun", input),
  retryRoomProvisioning: (roomId: string) =>
    ipcRenderer.invoke("lockin:retryRoomProvisioning", { roomId }),
  switchToActiveRoomRun: (roomId: string) =>
    ipcRenderer.invoke("lockin:switchToActiveRoomRun", { roomId }),
  updateSyncRules: (input: UpdateSyncRulesInput) =>
    ipcRenderer.invoke("lockin:updateSyncRules", input),
  applySoulLinkOverride: (input: ApplySoulLinkOverrideInput) =>
    ipcRenderer.invoke("lockin:applySoulLinkOverride", input),
  onSyncRooms: (listener: (rooms: readonly SoulLinkRoomSnapshot[]) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, rooms: readonly SoulLinkRoomSnapshot[]) => {
      listener(rooms);
    };
    ipcRenderer.on("lockin:syncRooms", handler);
    return () => {
      ipcRenderer.removeListener("lockin:syncRooms", handler);
    };
  },
  hasDebugTrace: () => ipcRenderer.invoke("lockin:hasDebugTrace"),
  exportDebugTrace: () => ipcRenderer.invoke("lockin:exportDebugTrace"),
};

contextBridge.exposeInMainWorld("lockin", api);
