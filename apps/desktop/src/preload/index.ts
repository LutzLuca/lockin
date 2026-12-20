import { contextBridge, ipcRenderer } from "electron";
import type { LockinDesktopApi } from "./api.ts";
import type {
  IpcEventContract,
  IpcEventName,
  IpcInvokeContract,
  IpcPayloadName,
  IpcVoidName,
} from "./ipc-contract.ts";

const invokeVoid =
  <K extends IpcVoidName>(name: K) =>
  (): Promise<IpcInvokeContract[K]["output"]> =>
    ipcRenderer.invoke(`lockin:${name}`);

const invokeWith =
  <K extends IpcPayloadName>(name: K) =>
  (input: IpcInvokeContract[K]["input"]): Promise<IpcInvokeContract[K]["output"]> =>
    ipcRenderer.invoke(`lockin:${name}`, input);

const subscribeEvent =
  <K extends IpcEventName>(name: K) =>
  (listener: (payload: IpcEventContract[K]) => void): (() => void) => {
    const channel = `lockin:${name}`;
    const handler = (_event: Electron.IpcRendererEvent, payload: IpcEventContract[K]) => {
      listener(payload);
    };
    ipcRenderer.on(channel, handler);
    return () => {
      ipcRenderer.removeListener(channel, handler);
    };
  };

const api: LockinDesktopApi = {
  platform: process.platform,
  getAppInfo: invokeVoid("getAppInfo"),
  checkForUpdates: invokeVoid("checkForUpdates"),
  openReleaseUrl: invokeWith("openReleaseUrl"),
  pickFile: invokeWith("pickFile"),
  getSettings: invokeVoid("getSettings"),
  saveSettings: invokeWith("saveSettings"),
  checkToolStatus: invokeVoid("checkToolStatus"),
  inspectRom: invokeWith("inspectRom"),
  listRomLibrary: invokeVoid("listRomLibrary"),
  addRomToLibrary: invokeWith("addRomToLibrary"),
  scanRomFolderToLibrary: invokeWith("scanRomFolderToLibrary"),
  removeRomFromLibrary: invokeWith("removeRomFromLibrary"),
  listChallenges: invokeVoid("listChallenges"),
  createChallenge: invokeWith("createChallenge"),
  deleteChallenge: invokeWith("deleteChallenge"),
  updateChallengeRules: invokeWith("updateChallengeRules"),
  listRulePresets: invokeVoid("listRulePresets"),
  saveRulePreset: invokeWith("saveRulePreset"),
  deleteRulePreset: invokeWith("deleteRulePreset"),
  listRandomizerPresets: invokeVoid("listRandomizerPresets"),
  saveRandomizerPreset: invokeWith("saveRandomizerPreset"),
  deleteRandomizerPreset: invokeWith("deleteRandomizerPreset"),
  importRnqsPreset: invokeWith("importRnqsPreset"),
  createAttempt: invokeWith("createAttempt"),
  setAttemptStatus: invokeWith("setAttemptStatus"),
  launchAttempt: invokeWith("launchAttempt"),
  saveCheckpoint: invokeVoid("saveCheckpoint"),
  listAttemptCheckpoints: invokeWith("listAttemptCheckpoints"),
  restoreAttemptCheckpoint: invokeWith("restoreAttemptCheckpoint"),
  deleteAttemptCheckpoint: invokeWith("deleteAttemptCheckpoint"),
  closeSession: invokeWith("closeSession"),
  getSessionStatus: invokeVoid("getSessionStatus"),
  onSessionStatus: subscribeEvent("sessionStatus"),
  getLiveGameState: invokeVoid("getLiveGameState"),
  onLiveGameState: subscribeEvent("liveGameState"),
  getLiveBag: invokeVoid("getLiveBag"),
  applyBagEdits: invokeWith("applyBagEdits"),
  setSteadyRepel: invokeWith("setSteadyRepel"),
  getLivePokemonEditor: invokeVoid("getLivePokemonEditor"),
  spawnPokemon: invokeWith("spawnPokemon"),
  editPartyPokemon: invokeWith("editPartyPokemon"),
  undoLastPokemonEdit: invokeVoid("undoLastPokemonEdit"),
  setDebugPokemonIgnored: invokeWith("setDebugPokemonIgnored"),
  getActiveTrackerView: invokeVoid("getActiveTrackerView"),
  onTrackerView: subscribeEvent("trackerView"),
  getAttemptTrackerView: invokeWith("getAttemptTrackerView"),
  applyPlayerCorrection: invokeWith("applyPlayerCorrection"),
  setAttemptLevelCapOverride: invokeWith("setAttemptLevelCapOverride"),
  listSyncRooms: invokeVoid("listSyncRooms"),
  createSyncRoom: invokeWith("createSyncRoom"),
  joinSyncRoom: invokeWith("joinSyncRoom"),
  leaveSyncRoom: invokeWith("leaveSyncRoom"),
  updateRoomSetup: invokeWith("updateRoomSetup"),
  promoteSyncRoom: invokeWith("promoteSyncRoom"),
  kickSyncMember: invokeWith("kickSyncMember"),
  voteNextRun: invokeWith("voteNextRun"),
  retryRoomProvisioning: invokeWith("retryRoomProvisioning"),
  switchToActiveRoomRun: invokeWith("switchToActiveRoomRun"),
  updateSyncRules: invokeWith("updateSyncRules"),
  applySoulLinkOverride: invokeWith("applySoulLinkOverride"),
  onSyncRooms: subscribeEvent("syncRooms"),
  hasDebugTrace: invokeVoid("hasDebugTrace"),
  exportDebugTrace: invokeVoid("exportDebugTrace"),
};

contextBridge.exposeInMainWorld("lockin", api);
