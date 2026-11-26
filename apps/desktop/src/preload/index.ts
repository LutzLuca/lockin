import type {
  AttemptStatus,
  AttemptTrackerView,
  CreateChallengeInput,
  FilePickerKind,
  LiveGameState,
  LiveSessionStatus,
  PlayerCorrectionPayload,
  ToolSettings,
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
  listChallenges: () => ipcRenderer.invoke("lockin:listChallenges"),
  createChallenge: (input: CreateChallengeInput) =>
    ipcRenderer.invoke("lockin:createChallenge", input),
  createAttempt: (challengeId: string, randomize: boolean) =>
    ipcRenderer.invoke("lockin:createAttempt", { challengeId, randomize }),
  setAttemptStatus: (attemptId: string, status: AttemptStatus) =>
    ipcRenderer.invoke("lockin:setAttemptStatus", { attemptId, status }),
  launchAttempt: (attemptId: string) => ipcRenderer.invoke("lockin:launchAttempt", attemptId),
  saveCheckpoint: () => ipcRenderer.invoke("lockin:saveCheckpoint"),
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
  hasDebugTrace: () => ipcRenderer.invoke("lockin:hasDebugTrace"),
  exportDebugTrace: () => ipcRenderer.invoke("lockin:exportDebugTrace"),
};

contextBridge.exposeInMainWorld("lockin", api);
