import { contextBridge, ipcRenderer } from "electron";
import type { LockinDesktopApi } from "./api.ts";
import type {
  IpcEventChannel,
  IpcEventContract,
  IpcInvokeContract,
  IpcPayloadChannel,
  IpcVoidChannel,
} from "./ipc-contract.ts";

function invokeVoid<K extends IpcVoidChannel>(channel: K): Promise<IpcInvokeContract[K]["output"]> {
  return ipcRenderer.invoke(channel);
}

function invokeWith<K extends IpcPayloadChannel>(
  channel: K,
  input: IpcInvokeContract[K]["input"],
): Promise<IpcInvokeContract[K]["output"]> {
  return ipcRenderer.invoke(channel, input);
}

function subscribeEvent<K extends IpcEventChannel>(
  channel: K,
  listener: (payload: IpcEventContract[K]) => void,
): () => void {
  const handler = (_event: Electron.IpcRendererEvent, payload: IpcEventContract[K]) => {
    listener(payload);
  };
  ipcRenderer.on(channel, handler);
  return () => {
    ipcRenderer.removeListener(channel, handler);
  };
}

const api: LockinDesktopApi = {
  platform: process.platform,
  getAppInfo: () => invokeVoid("lockin:getAppInfo"),
  checkForUpdates: () => invokeVoid("lockin:checkForUpdates"),
  openReleaseUrl: (url) => invokeWith("lockin:openReleaseUrl", url),
  pickFile: (kind) => invokeWith("lockin:pickFile", kind),
  getSettings: () => invokeVoid("lockin:getSettings"),
  saveSettings: (settings) => invokeWith("lockin:saveSettings", settings),
  checkToolStatus: () => invokeVoid("lockin:checkToolStatus"),
  inspectRom: (filePath) => invokeWith("lockin:inspectRom", filePath),
  listRomLibrary: () => invokeVoid("lockin:listRomLibrary"),
  addRomToLibrary: (filePath) => invokeWith("lockin:addRomToLibrary", filePath),
  scanRomFolderToLibrary: (dirPath) => invokeWith("lockin:scanRomFolderToLibrary", dirPath),
  removeRomFromLibrary: (id) => invokeWith("lockin:removeRomFromLibrary", id),
  listChallenges: () => invokeVoid("lockin:listChallenges"),
  createChallenge: (input) => invokeWith("lockin:createChallenge", input),
  deleteChallenge: (challengeId) => invokeWith("lockin:deleteChallenge", { challengeId }),
  updateChallengeRules: (input) => invokeWith("lockin:updateChallengeRules", input),
  listRulePresets: () => invokeVoid("lockin:listRulePresets"),
  saveRulePreset: (input) => invokeWith("lockin:saveRulePreset", input),
  deleteRulePreset: (id) => invokeWith("lockin:deleteRulePreset", { id }),
  listRandomizerPresets: () => invokeVoid("lockin:listRandomizerPresets"),
  saveRandomizerPreset: (input) => invokeWith("lockin:saveRandomizerPreset", input),
  deleteRandomizerPreset: (id) => invokeWith("lockin:deleteRandomizerPreset", { id }),
  importRnqsPreset: (filePath) => invokeWith("lockin:importRnqsPreset", { filePath }),
  createAttempt: (challengeId, randomize) =>
    invokeWith("lockin:createAttempt", { challengeId, randomize }),
  setAttemptStatus: (attemptId, status) =>
    invokeWith("lockin:setAttemptStatus", { attemptId, status }),
  launchAttempt: (attemptId) => invokeWith("lockin:launchAttempt", attemptId),
  saveCheckpoint: () => invokeVoid("lockin:saveCheckpoint"),
  listAttemptCheckpoints: (attemptId) => invokeWith("lockin:listAttemptCheckpoints", attemptId),
  restoreAttemptCheckpoint: (attemptId, checkpointId, confirmWipeRollback) =>
    invokeWith("lockin:restoreAttemptCheckpoint", {
      attemptId,
      checkpointId,
      ...(confirmWipeRollback !== undefined ? { confirmWipeRollback } : {}),
    }),
  deleteAttemptCheckpoint: (attemptId, checkpointId, confirmWipeRollback) =>
    invokeWith("lockin:deleteAttemptCheckpoint", {
      attemptId,
      checkpointId,
      ...(confirmWipeRollback !== undefined ? { confirmWipeRollback } : {}),
    }),
  closeSession: (saveBeforeClose) => invokeWith("lockin:closeSession", saveBeforeClose),
  getSessionStatus: () => invokeVoid("lockin:getSessionStatus"),
  onSessionStatus: (listener) => subscribeEvent("lockin:sessionStatus", listener),
  getLiveGameState: () => invokeVoid("lockin:getLiveGameState"),
  onLiveGameState: (listener) => subscribeEvent("lockin:liveGameState", listener),
  getLiveBag: () => invokeVoid("lockin:getLiveBag"),
  applyBagEdits: (input) => invokeWith("lockin:applyBagEdits", input),
  setSteadyRepel: (enabled) => invokeWith("lockin:setSteadyRepel", { enabled }),
  getLivePokemonEditor: () => invokeVoid("lockin:getLivePokemonEditor"),
  spawnPokemon: (input) => invokeWith("lockin:spawnPokemon", input),
  editPartyPokemon: (input) => invokeWith("lockin:editPartyPokemon", input),
  undoLastPokemonEdit: () => invokeVoid("lockin:undoLastPokemonEdit"),
  setDebugPokemonIgnored: (input) => invokeWith("lockin:setDebugPokemonIgnored", input),
  getActiveTrackerView: () => invokeVoid("lockin:getActiveTrackerView"),
  onTrackerView: (listener) => subscribeEvent("lockin:trackerView", listener),
  getAttemptTrackerView: (attemptId) => invokeWith("lockin:getAttemptTrackerView", attemptId),
  applyPlayerCorrection: (attemptId, payload) =>
    invokeWith("lockin:applyPlayerCorrection", { attemptId, payload }),
  setAttemptLevelCapOverride: (attemptId, override) =>
    invokeWith("lockin:setAttemptLevelCapOverride", { attemptId, override }),
  listSyncRooms: () => invokeVoid("lockin:listSyncRooms"),
  createSyncRoom: (input) => invokeWith("lockin:createSyncRoom", input),
  joinSyncRoom: (input) => invokeWith("lockin:joinSyncRoom", input),
  leaveSyncRoom: (roomId, forceLocal) =>
    invokeWith("lockin:leaveSyncRoom", {
      roomId,
      ...(forceLocal !== undefined ? { forceLocal } : {}),
    }),
  updateRoomSetup: (input) => invokeWith("lockin:updateRoomSetup", input),
  promoteSyncRoom: (input) => invokeWith("lockin:promoteSyncRoom", input),
  kickSyncMember: (input) => invokeWith("lockin:kickSyncMember", input),
  voteNextRun: (input) => invokeWith("lockin:voteNextRun", input),
  retryRoomProvisioning: (roomId) => invokeWith("lockin:retryRoomProvisioning", { roomId }),
  switchToActiveRoomRun: (roomId) => invokeWith("lockin:switchToActiveRoomRun", { roomId }),
  updateSyncRules: (input) => invokeWith("lockin:updateSyncRules", input),
  applySoulLinkOverride: (input) => invokeWith("lockin:applySoulLinkOverride", input),
  onSyncRooms: (listener) => subscribeEvent("lockin:syncRooms", listener),
  hasDebugTrace: () => invokeVoid("lockin:hasDebugTrace"),
  exportDebugTrace: () => invokeVoid("lockin:exportDebugTrace"),
};

contextBridge.exposeInMainWorld("lockin", api);
