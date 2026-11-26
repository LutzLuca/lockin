import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  CreateAttemptInputSchema,
  CreateChallengeInputSchema,
  FilePickerKindSchema,
  SetAttemptStatusInputSchema,
  ToolSettingsSchema,
  type FilePickerKind,
} from "@lockin/domain";
import { Schema } from "effect";
import { app, BrowserWindow, dialog, ipcMain, type IpcMainInvokeEvent } from "electron";
import { LockinService } from "./service.ts";

let mainWindow: BrowserWindow | null = null;
let service: LockinService | null = null;
let isQuitting = false;
let disposePromise: Promise<void> | null = null;

function getService(): LockinService {
  if (!service) {
    throw new Error("LockinService is not initialized yet.");
  }
  return service;
}

function assertTrustedSender(event: IpcMainInvokeEvent): void {
  if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) {
    throw new Error("Rejected IPC call from untrusted sender.");
  }
}

const decodeFilePickerKind = Schema.decodeUnknownSync(FilePickerKindSchema);
const decodeToolSettings = Schema.decodeUnknownSync(ToolSettingsSchema);
const decodeNonEmptyString = Schema.decodeUnknownSync(Schema.String);
const decodeBoolean = Schema.decodeUnknownSync(Schema.Boolean);
const decodeCreateChallenge = Schema.decodeUnknownSync(CreateChallengeInputSchema);
const decodeCreateAttempt = Schema.decodeUnknownSync(CreateAttemptInputSchema);
const decodeSetAttemptStatus = Schema.decodeUnknownSync(SetAttemptStatusInputSchema);

function handleIpc<R>(
  channel: string,
  handler: (event: IpcMainInvokeEvent, ...args: unknown[]) => Promise<R> | R,
): void {
  ipcMain.handle(channel, (event, ...args: unknown[]) => {
    assertTrustedSender(event);
    return handler(event, ...args);
  });
}

function registerIpcHandlers(): void {
  handleIpc("lockin:pickFile", async (_event, rawKind: unknown) => {
    const kind = decodeFilePickerKind(rawKind);
    const filterMap: Record<FilePickerKind, { name: string; extensions: string[] }[]> = {
      bizhawk: [{ name: "BizHawk Executable", extensions: ["exe"] }],
      randomizer: [{ name: "Randomizer JAR", extensions: ["jar"] }],
      rom: [{ name: "Pokemon ROMs (GBA / NDS)", extensions: ["gba", "nds"] }],
      preset: [{ name: "Randomizer Presets", extensions: ["rnqs"] }],
    };
    const result = mainWindow
      ? await dialog.showOpenDialog(mainWindow, {
          properties: ["openFile"],
          filters: filterMap[kind],
        })
      : await dialog.showOpenDialog({
          properties: ["openFile"],
          filters: filterMap[kind],
        });
    if (result.canceled) return null;
    return result.filePaths[0] ?? null;
  });

  handleIpc("lockin:getSettings", () => getService().getSettings());
  handleIpc("lockin:saveSettings", (_event, rawSettings: unknown) =>
    getService().saveSettings(decodeToolSettings(rawSettings)),
  );
  handleIpc("lockin:checkToolStatus", () => getService().checkToolStatus());
  handleIpc("lockin:inspectRom", (_event, rawFilePath: unknown) =>
    getService().inspectRom(decodeNonEmptyString(rawFilePath)),
  );
  handleIpc("lockin:listChallenges", () => getService().listChallenges());
  handleIpc("lockin:createChallenge", (_event, rawInput: unknown) =>
    getService().createChallenge(decodeCreateChallenge(rawInput)),
  );
  handleIpc("lockin:createAttempt", (_event, rawInput: unknown) => {
    const { challengeId, randomize } = decodeCreateAttempt(rawInput);
    return getService().createAttempt(challengeId, randomize);
  });
  handleIpc("lockin:setAttemptStatus", (_event, rawInput: unknown) => {
    const { attemptId, status } = decodeSetAttemptStatus(rawInput);
    return getService().setAttemptStatus(attemptId, status);
  });
  handleIpc("lockin:launchAttempt", (_event, rawAttemptId: unknown) =>
    getService().launchAttempt(decodeNonEmptyString(rawAttemptId)),
  );
  handleIpc("lockin:saveCheckpoint", () => getService().saveCheckpoint());
  handleIpc("lockin:closeSession", (_event, rawSaveBeforeClose: unknown) =>
    getService().closeSession(decodeBoolean(rawSaveBeforeClose)),
  );
  handleIpc("lockin:getSessionStatus", () => getService().getSessionStatus());
  handleIpc("lockin:getLiveGameState", () => getService().getLiveGameState());
  handleIpc("lockin:hasDebugTrace", () => getService().hasDebugTrace());
  handleIpc("lockin:exportDebugTrace", async () => {
    const trace = getService().exportDebugTrace();
    if (!trace) {
      throw new Error("No session trace available yet. Launch a session first.");
    }
    const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
    const defaultPath = `lockin-debug-trace-${stamp}.json`;
    const result = mainWindow
      ? await dialog.showSaveDialog(mainWindow, {
          title: "Export Lockin Debug Trace",
          defaultPath,
          filters: [{ name: "JSON Trace", extensions: ["json"] }],
        })
      : await dialog.showSaveDialog({
          title: "Export Lockin Debug Trace",
          defaultPath,
          filters: [{ name: "JSON Trace", extensions: ["json"] }],
        });
    if (result.canceled || !result.filePath) {
      return null;
    }
    await writeFile(result.filePath, `${JSON.stringify(trace, null, 2)}\n`, "utf8");
    return result.filePath;
  });
}

function createMainWindow(): BrowserWindow {
  const window = new BrowserWindow({
    width: 1180,
    height: 780,
    minWidth: 900,
    minHeight: 620,
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(import.meta.dirname, "../preload/index.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  window.once("ready-to-show", () => {
    window.show();
  });

  window.on("closed", () => {
    if (mainWindow === window) {
      mainWindow = null;
    }
  });

  const devServerUrl = process.env["ELECTRON_RENDERER_URL"];
  if (devServerUrl) {
    void window.loadURL(devServerUrl);
  } else {
    void window.loadFile(join(import.meta.dirname, "../renderer/index.html"));
  }

  return window;
}

void app
  .whenReady()
  .then(async () => {
    const dataDir = process.env["LOCKIN_DATA_DIR"] ?? join(app.getPath("userData"), "data");
    service = new LockinService(dataDir);
    await service.init();

    service.subscribeSession((status) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send("lockin:sessionStatus", status);
      }
    });

    service.subscribeGameState((liveState) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send("lockin:liveGameState", liveState);
      }
    });

    registerIpcHandlers();
    mainWindow = createMainWindow();

    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        mainWindow = createMainWindow();
      }
    });
  })
  .catch((err: unknown) => {
    const message = err instanceof Error ? err.message : String(err);
    dialog.showErrorBox("Lockin Failed to Start", message);
    app.exit(1);
  });

app.on("before-quit", (event) => {
  if (isQuitting || !service) {
    return;
  }
  event.preventDefault();
  if (!disposePromise) {
    const activeService = service;
    disposePromise = activeService
      .dispose()
      .catch(() => undefined)
      .finally(() => {
        isQuitting = true;
        app.quit();
      });
  }
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});
