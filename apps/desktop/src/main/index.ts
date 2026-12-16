import { writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ApplyBagEditsInputSchema,
  ApplyPlayerCorrectionInputSchema,
  ApplySoulLinkOverrideInputSchema,
  CreateAttemptInputSchema,
  CreateChallengeInputSchema,
  CreateSyncRoomInputSchema,
  DeleteChallengeInputSchema,
  DeleteCheckpointInputSchema,
  DeleteRandomizerPresetInputSchema,
  DeleteRulePresetInputSchema,
  EditPartyPokemonInputSchema,
  FilePickerKindSchema,
  ImportRnqsPresetInputSchema,
  JoinSyncRoomInputSchema,
  KickSyncMemberInputSchema,
  LeaveSyncRoomInputSchema,
  NonEmptyStringSchema,
  PromoteSyncRoomInputSchema,
  RestoreCheckpointInputSchema,
  RetryRoomProvisioningInputSchema,
  SaveRandomizerPresetInputSchema,
  SaveRulePresetInputSchema,
  SetAttemptLevelCapOverrideInputSchema,
  SetAttemptStatusInputSchema,
  SetDebugPokemonIgnoredInputSchema,
  SetSteadyRepelInputSchema,
  SpawnPokemonInputSchema,
  SwitchToActiveRoomRunInputSchema,
  ToolSettingsSchema,
  UpdateChallengeRulesInputSchema,
  UpdateRoomSetupInputSchema,
  UpdateSyncRulesInputSchema,
  VoteNextRunInputSchema,
  type FilePickerKind,
} from "@lockin/domain";
import { Schema } from "effect";
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  protocol,
  shell,
  type IpcMainInvokeEvent,
} from "electron";
import type {
  IpcEventChannel,
  IpcEventContract,
  IpcInvokeContract,
  IpcPayloadChannel,
  IpcVoidChannel,
} from "../preload/ipc-contract.ts";
import {
  EntityNotFoundError,
  InvalidOperationError,
  IpcAuthorizationError,
  ServiceDisposedError,
} from "./errors.ts";
import { LockinService } from "./service.ts";
import { LOCKIN_SPRITE_SCHEME, SpriteCache } from "./sprite-cache.ts";
import { checkForGitHubUpdate, validateReleaseUrl } from "./updates.ts";

protocol.registerSchemesAsPrivileged([
  {
    scheme: LOCKIN_SPRITE_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
    },
  },
]);

let mainWindow: BrowserWindow | null = null;
let service: LockinService | null = null;
let isQuitting = false;
let allowWindowClose = false;
let isHandlingWindowClose = false;
let disposePromise: Promise<void> | null = null;

const devServerUrl = app.isPackaged ? undefined : process.env["ELECTRON_RENDERER_URL"];
const rendererIndexPath = resolve(import.meta.dirname, "../renderer/index.html");

function resolveInstanceProfile(): string | null {
  const envProfile = process.env["LOCKIN_PROFILE"]?.trim();
  if (envProfile) return envProfile;

  for (let i = 0; i < process.argv.length; i++) {
    const arg = process.argv[i];
    if (arg === "--profile") {
      const next = process.argv[i + 1]?.trim();
      if (next) return next;
    } else if (arg?.startsWith("--profile=")) {
      const value = arg.slice("--profile=".length).trim();
      if (value) return value;
    }
  }

  // When running multiple `pnpm dev` sessions side-by-side, Vite auto-increments past port 5173.
  // Only the primary instance uses the local dev profile.
  if (devServerUrl && !process.env["LOCKIN_DATA_DIR"]) {
    try {
      const port = Number.parseInt(new URL(devServerUrl).port, 10);
      if (Number.isInteger(port) && port > 5173) {
        return `dev-${port - 5172}`;
      }
      return import.meta.env.MAIN_VITE_LOCKIN_PROFILE?.trim() || null;
    } catch {
      // Ignore malformed dev URL.
    }
  }
  return null;
}

if (app.isPackaged) {
  app.setName("Lockin");
}

const instanceProfile = resolveInstanceProfile();
if (instanceProfile) {
  const safeProfile = instanceProfile.replaceAll(/[^a-zA-Z0-9_-]/g, "_");
  app.setPath("userData", join(app.getPath("userData"), "profiles", safeProfile));
}

// Single-instance lock is scoped per userData directory so explicit --profile instances still run side-by-side.
const hasSingleInstanceLock = process.env["LOCKIN_DATA_DIR"]
  ? true
  : app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (mainWindow.isMinimized()) {
      mainWindow.restore();
    }
    mainWindow.focus();
  });
}

function getService(): LockinService {
  if (!service) {
    throw new ServiceDisposedError("LockinService is not initialized yet.");
  }
  return service;
}

function isTrustedRendererUrl(rawUrl: string): boolean {
  if (!rawUrl) return false;
  try {
    const parsed = new URL(rawUrl);
    if (devServerUrl) {
      return parsed.origin === new URL(devServerUrl).origin;
    }
    if (parsed.protocol !== "file:") return false;
    return resolve(fileURLToPath(parsed)).toLowerCase() === rendererIndexPath.toLowerCase();
  } catch {
    return false;
  }
}

function assertTrustedSender(event: IpcMainInvokeEvent): void {
  if (
    !mainWindow ||
    mainWindow.isDestroyed() ||
    event.sender !== mainWindow.webContents ||
    event.senderFrame !== mainWindow.webContents.mainFrame
  ) {
    throw new IpcAuthorizationError({ message: "Rejected IPC call from untrusted sender." });
  }
  if (!isTrustedRendererUrl(event.senderFrame.url)) {
    throw new IpcAuthorizationError({
      message: "Rejected IPC call from untrusted renderer frame.",
    });
  }
}

const decodeFilePickerKind = Schema.decodeUnknownSync(FilePickerKindSchema);
const decodeToolSettings = Schema.decodeUnknownSync(ToolSettingsSchema);
const decodeNonEmptyString = Schema.decodeUnknownSync(NonEmptyStringSchema);
const decodeBoolean = Schema.decodeUnknownSync(Schema.Boolean);
const decodeCreateChallenge = Schema.decodeUnknownSync(CreateChallengeInputSchema);
const decodeDeleteChallenge = Schema.decodeUnknownSync(DeleteChallengeInputSchema);
const decodeUpdateChallengeRules = Schema.decodeUnknownSync(UpdateChallengeRulesInputSchema);
const decodeSaveRulePreset = Schema.decodeUnknownSync(SaveRulePresetInputSchema);
const decodeDeleteRulePreset = Schema.decodeUnknownSync(DeleteRulePresetInputSchema);
const decodeSaveRandomizerPreset = Schema.decodeUnknownSync(SaveRandomizerPresetInputSchema);
const decodeDeleteRandomizerPreset = Schema.decodeUnknownSync(DeleteRandomizerPresetInputSchema);
const decodeImportRnqsPreset = Schema.decodeUnknownSync(ImportRnqsPresetInputSchema);
const decodeCreateAttempt = Schema.decodeUnknownSync(CreateAttemptInputSchema);
const decodeSetAttemptStatus = Schema.decodeUnknownSync(SetAttemptStatusInputSchema);
const decodeSetAttemptLevelCapOverride = Schema.decodeUnknownSync(
  SetAttemptLevelCapOverrideInputSchema,
);
const decodeApplyPlayerCorrection = Schema.decodeUnknownSync(ApplyPlayerCorrectionInputSchema);
const decodeApplyBagEdits = Schema.decodeUnknownSync(ApplyBagEditsInputSchema);
const decodeSetSteadyRepel = Schema.decodeUnknownSync(SetSteadyRepelInputSchema);
const decodeSpawnPokemon = Schema.decodeUnknownSync(SpawnPokemonInputSchema);
const decodeEditPartyPokemon = Schema.decodeUnknownSync(EditPartyPokemonInputSchema);
const decodeSetDebugPokemonIgnored = Schema.decodeUnknownSync(SetDebugPokemonIgnoredInputSchema);
const decodeCreateSyncRoom = Schema.decodeUnknownSync(CreateSyncRoomInputSchema);
const decodeJoinSyncRoom = Schema.decodeUnknownSync(JoinSyncRoomInputSchema);
const decodeLeaveSyncRoom = Schema.decodeUnknownSync(LeaveSyncRoomInputSchema);
const decodeUpdateRoomSetup = Schema.decodeUnknownSync(UpdateRoomSetupInputSchema);
const decodePromoteSyncRoom = Schema.decodeUnknownSync(PromoteSyncRoomInputSchema);
const decodeKickSyncMember = Schema.decodeUnknownSync(KickSyncMemberInputSchema);
const decodeVoteNextRun = Schema.decodeUnknownSync(VoteNextRunInputSchema);
const decodeRetryRoomProvisioning = Schema.decodeUnknownSync(RetryRoomProvisioningInputSchema);
const decodeSwitchToActiveRoomRun = Schema.decodeUnknownSync(SwitchToActiveRoomRunInputSchema);
const decodeUpdateSyncRules = Schema.decodeUnknownSync(UpdateSyncRulesInputSchema);
const decodeApplySoulLinkOverride = Schema.decodeUnknownSync(ApplySoulLinkOverrideInputSchema);
const decodeRestoreCheckpoint = Schema.decodeUnknownSync(RestoreCheckpointInputSchema);
const decodeDeleteCheckpoint = Schema.decodeUnknownSync(DeleteCheckpointInputSchema);

function handleIpcVoid<K extends IpcVoidChannel>(
  channel: K,
  handler: () => Promise<IpcInvokeContract[K]["output"]> | IpcInvokeContract[K]["output"],
): void {
  ipcMain.handle(channel, (event) => {
    assertTrustedSender(event);
    return handler();
  });
}

function handleIpc<K extends IpcPayloadChannel>(
  channel: K,
  decode: (raw: unknown) => IpcInvokeContract[K]["input"],
  handler: (
    input: IpcInvokeContract[K]["input"],
  ) => Promise<IpcInvokeContract[K]["output"]> | IpcInvokeContract[K]["output"],
): void {
  ipcMain.handle(channel, (event, rawInput: unknown) => {
    assertTrustedSender(event);
    return handler(decode(rawInput));
  });
}

function sendIpcEvent<K extends IpcEventChannel>(channel: K, payload: IpcEventContract[K]): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

const approvedPresetPaths = new Set<string>();

function registerIpcHandlers(): void {
  handleIpcVoid("lockin:getAppInfo", () => ({
    version: app.getVersion(),
    isPackaged: app.isPackaged,
  }));

  handleIpcVoid("lockin:checkForUpdates", () => checkForGitHubUpdate(app.getVersion()));

  handleIpc("lockin:openReleaseUrl", decodeNonEmptyString, async (rawUrl) => {
    const verified = validateReleaseUrl(rawUrl);
    if (!verified) {
      throw new IpcAuthorizationError({
        message: "Only official Lockin GitHub release URLs can be opened.",
      });
    }
    await shell.openExternal(verified);
  });

  handleIpc("lockin:pickFile", decodeFilePickerKind, async (kind) => {
    if (kind === "rom_folder") {
      const result = mainWindow
        ? await dialog.showOpenDialog(mainWindow, {
            properties: ["openDirectory"],
          })
        : await dialog.showOpenDialog({
            properties: ["openDirectory"],
          });
      if (result.canceled) return null;
      return result.filePaths[0] ?? null;
    }
    const filterMap: Record<
      Exclude<FilePickerKind, "rom_folder">,
      { name: string; extensions: string[] }[]
    > = {
      bizhawk: [{ name: "BizHawk Executable", extensions: ["exe"] }],
      randomizer: [{ name: "Randomizer JAR", extensions: ["jar"] }],
      java: [{ name: "Java Executable", extensions: ["exe"] }],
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
    const picked = result.filePaths[0] ?? null;
    if (picked && kind === "preset") {
      approvedPresetPaths.add(resolve(picked));
    }
    return picked;
  });

  handleIpcVoid("lockin:getSettings", () => getService().getSettings());
  handleIpc("lockin:saveSettings", decodeToolSettings, (settings) =>
    getService().saveSettings(settings),
  );
  handleIpcVoid("lockin:checkToolStatus", () => getService().checkToolStatus());
  handleIpc("lockin:inspectRom", decodeNonEmptyString, (filePath) =>
    getService().inspectRom(filePath),
  );
  handleIpcVoid("lockin:listRomLibrary", () => getService().listRomLibrary());
  handleIpc("lockin:addRomToLibrary", decodeNonEmptyString, (filePath) =>
    getService().addRomToLibrary(filePath),
  );
  handleIpc("lockin:scanRomFolderToLibrary", decodeNonEmptyString, (dirPath) =>
    getService().scanRomFolderToLibrary(dirPath),
  );
  handleIpc("lockin:removeRomFromLibrary", decodeNonEmptyString, (id) =>
    getService().removeRomFromLibrary(id),
  );
  handleIpcVoid("lockin:listChallenges", () => getService().listChallenges());
  handleIpc("lockin:createChallenge", decodeCreateChallenge, (input) => {
    if (
      input.presetPath !== null &&
      input.randomizerSettings !== undefined &&
      input.randomizerSettings !== null
    ) {
      throw new InvalidOperationError({
        message: "Provide either a .rnqs preset file or structured randomizer settings, not both.",
      });
    }
    if (input.presetPath !== null && !approvedPresetPaths.has(resolve(input.presetPath))) {
      throw new IpcAuthorizationError({
        message: "Preset file must be selected via the native file picker.",
      });
    }
    return getService().createChallenge(input);
  });
  handleIpc("lockin:deleteChallenge", decodeDeleteChallenge, ({ challengeId }) =>
    getService().deleteChallenge(challengeId),
  );
  handleIpc("lockin:updateChallengeRules", decodeUpdateChallengeRules, (input) =>
    getService().updateChallengeRules(input),
  );
  handleIpcVoid("lockin:listRulePresets", () => getService().listRulePresets());
  handleIpc("lockin:saveRulePreset", decodeSaveRulePreset, (input) =>
    getService().saveRulePreset(input),
  );
  handleIpc("lockin:deleteRulePreset", decodeDeleteRulePreset, ({ id }) =>
    getService().deleteRulePreset(id),
  );
  handleIpcVoid("lockin:listRandomizerPresets", () => getService().listRandomizerPresets());
  handleIpc("lockin:saveRandomizerPreset", decodeSaveRandomizerPreset, (input) =>
    getService().saveRandomizerPreset(input),
  );
  handleIpc("lockin:deleteRandomizerPreset", decodeDeleteRandomizerPreset, ({ id }) =>
    getService().deleteRandomizerPreset(id),
  );
  handleIpc("lockin:importRnqsPreset", decodeImportRnqsPreset, ({ filePath }) => {
    if (!approvedPresetPaths.has(resolve(filePath))) {
      throw new IpcAuthorizationError({
        message: "Preset file must be selected via the native file picker.",
      });
    }
    return getService().importRnqsPreset(filePath);
  });
  handleIpc("lockin:createAttempt", decodeCreateAttempt, ({ challengeId, randomize }) =>
    getService().createAttempt(challengeId, randomize),
  );
  handleIpc("lockin:setAttemptStatus", decodeSetAttemptStatus, ({ attemptId, status }) =>
    getService().setAttemptStatus(attemptId, status),
  );
  handleIpc("lockin:launchAttempt", decodeNonEmptyString, (attemptId) =>
    getService().launchAttempt(attemptId),
  );
  handleIpcVoid("lockin:saveCheckpoint", () => getService().saveCheckpoint());
  handleIpc("lockin:listAttemptCheckpoints", decodeNonEmptyString, (attemptId) =>
    getService().listAttemptCheckpoints(attemptId),
  );
  handleIpc(
    "lockin:restoreAttemptCheckpoint",
    decodeRestoreCheckpoint,
    ({ attemptId, checkpointId, confirmWipeRollback }) =>
      getService().restoreAttemptCheckpoint(
        attemptId,
        checkpointId,
        confirmWipeRollback !== undefined ? { confirmWipeRollback } : undefined,
      ),
  );
  handleIpc(
    "lockin:deleteAttemptCheckpoint",
    decodeDeleteCheckpoint,
    ({ attemptId, checkpointId, confirmWipeRollback }) =>
      getService().deleteAttemptCheckpoint(
        attemptId,
        checkpointId,
        confirmWipeRollback !== undefined ? { confirmWipeRollback } : undefined,
      ),
  );
  handleIpc("lockin:closeSession", decodeBoolean, (saveBeforeClose) =>
    getService().closeSession(saveBeforeClose),
  );
  handleIpcVoid("lockin:getSessionStatus", () => getService().getSessionStatus());
  handleIpcVoid("lockin:getLiveGameState", () => getService().getLiveGameState());
  handleIpcVoid("lockin:getLiveBag", () => getService().getLiveBag());
  handleIpc("lockin:applyBagEdits", decodeApplyBagEdits, (input) =>
    getService().applyBagEdits(input),
  );
  handleIpc("lockin:setSteadyRepel", decodeSetSteadyRepel, ({ enabled }) =>
    getService().setSteadyRepel(enabled),
  );
  handleIpcVoid("lockin:getLivePokemonEditor", () => getService().getLivePokemonEditor());
  handleIpc("lockin:spawnPokemon", decodeSpawnPokemon, (input) => getService().spawnPokemon(input));
  handleIpc("lockin:editPartyPokemon", decodeEditPartyPokemon, (input) =>
    getService().editPartyPokemon(input),
  );
  handleIpcVoid("lockin:undoLastPokemonEdit", () => getService().undoLastPokemonEdit());
  handleIpc("lockin:setDebugPokemonIgnored", decodeSetDebugPokemonIgnored, (input) =>
    getService().setDebugPokemonIgnored(input),
  );
  handleIpcVoid("lockin:getActiveTrackerView", () => getService().getActiveTrackerView());
  handleIpc("lockin:getAttemptTrackerView", decodeNonEmptyString, (attemptId) =>
    getService().getAttemptTrackerView(attemptId),
  );
  handleIpc("lockin:applyPlayerCorrection", decodeApplyPlayerCorrection, ({ attemptId, payload }) =>
    getService().applyPlayerCorrectionAndProject(attemptId, payload),
  );
  handleIpc(
    "lockin:setAttemptLevelCapOverride",
    decodeSetAttemptLevelCapOverride,
    ({ attemptId, override }) => getService().setAttemptLevelCapOverride(attemptId, override),
  );
  handleIpcVoid("lockin:listSyncRooms", () => getService().listSyncRooms());
  handleIpc("lockin:createSyncRoom", decodeCreateSyncRoom, (input) =>
    getService().createSyncRoom(input),
  );
  handleIpc("lockin:joinSyncRoom", decodeJoinSyncRoom, (input) => getService().joinSyncRoom(input));
  handleIpc("lockin:leaveSyncRoom", decodeLeaveSyncRoom, ({ roomId, forceLocal }) =>
    getService().leaveSyncRoom(roomId, forceLocal ?? false),
  );
  handleIpc("lockin:updateRoomSetup", decodeUpdateRoomSetup, (input) => {
    if (input.presetPath !== undefined && input.randomizerSettings !== undefined) {
      throw new InvalidOperationError({
        message: "Provide either a .rnqs preset file or structured randomizer settings, not both.",
      });
    }
    if (
      typeof input.presetPath === "string" &&
      !approvedPresetPaths.has(resolve(input.presetPath))
    ) {
      throw new IpcAuthorizationError({
        message: "Preset file must be selected via the native file picker.",
      });
    }
    return getService().updateRoomSetup(input);
  });
  handleIpc("lockin:promoteSyncRoom", decodePromoteSyncRoom, (input) =>
    getService().promoteSyncRoom(input),
  );
  handleIpc("lockin:kickSyncMember", decodeKickSyncMember, (input) =>
    getService().kickSyncMember(input),
  );
  handleIpc("lockin:voteNextRun", decodeVoteNextRun, (input) => getService().voteNextRun(input));
  handleIpc("lockin:retryRoomProvisioning", decodeRetryRoomProvisioning, ({ roomId }) =>
    getService().retryRoomProvisioning(roomId),
  );
  handleIpc("lockin:switchToActiveRoomRun", decodeSwitchToActiveRoomRun, ({ roomId }) =>
    getService().switchToActiveRoomRun(roomId),
  );
  handleIpc("lockin:updateSyncRules", decodeUpdateSyncRules, (input) =>
    getService().updateSyncRules(input),
  );
  handleIpc("lockin:applySoulLinkOverride", decodeApplySoulLinkOverride, (input) =>
    getService().applySoulLinkOverride(input),
  );
  handleIpcVoid("lockin:hasDebugTrace", () => getService().hasDebugTrace());
  handleIpcVoid("lockin:exportDebugTrace", async () => {
    const trace = getService().exportDebugTrace();
    if (!trace) {
      throw new EntityNotFoundError({
        entity: "trace",
        message: "No session trace available yet. Launch a session first.",
      });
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

async function ensureSessionSafelyClosed(window: BrowserWindow | null): Promise<boolean> {
  const activeService = service;
  if (!activeService || activeService.getSessionStatus().state === "idle") {
    return true;
  }

  try {
    await activeService.closeSession(true);
    return true;
  } catch (err: unknown) {
    const detail = err instanceof Error ? err.message : String(err);
    const boxOptions = {
      type: "warning" as const,
      title: "Could Not Save Checkpoint",
      message: "Lockin could not save your active emulator session before closing.",
      detail,
      buttons: ["Keep Playing", "Retry Save & Close", "Discard Progress & Quit"],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    };
    const response =
      window && !window.isDestroyed()
        ? await dialog.showMessageBox(window, boxOptions)
        : await dialog.showMessageBox(boxOptions);
    if (response.response === 1) {
      return ensureSessionSafelyClosed(window);
    }
    if (response.response === 2) {
      await activeService.closeSession(false).catch(() => undefined);
      return true;
    }
    return false;
  }
}

async function handleGuardedWindowClose(window: BrowserWindow): Promise<void> {
  const canClose = await ensureSessionSafelyClosed(window);
  if (canClose) {
    allowWindowClose = true;
    if (!window.isDestroyed()) {
      window.close();
    }
  }
}

function createMainWindow(): BrowserWindow {
  const window = new BrowserWindow({
    title: instanceProfile ? `Lockin (${instanceProfile})` : "Lockin",
    width: 1180,
    height: 780,
    minWidth: 760,
    minHeight: 480,
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(import.meta.dirname, "../preload/index.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  window.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const parsed = new URL(url);
      if (parsed.protocol === "https:") {
        void shell.openExternal(parsed.toString());
      }
    } catch {
      // Ignore malformed external URL.
    }
    return { action: "deny" };
  });

  window.webContents.on("will-navigate", (event, targetUrl) => {
    if (!isTrustedRendererUrl(targetUrl)) {
      event.preventDefault();
    }
  });

  window.on("close", (event) => {
    if (allowWindowClose || isQuitting || !service) {
      return;
    }
    if (service.getSessionStatus().state === "idle") {
      return;
    }
    event.preventDefault();
    if (isHandlingWindowClose) {
      return;
    }
    isHandlingWindowClose = true;
    void handleGuardedWindowClose(window).finally(() => {
      isHandlingWindowClose = false;
    });
  });

  window.once("ready-to-show", () => {
    window.show();
  });

  window.on("closed", () => {
    if (mainWindow === window) {
      mainWindow = null;
    }
  });

  if (devServerUrl) {
    void window.loadURL(devServerUrl);
  } else {
    void window.loadFile(rendererIndexPath);
  }

  return window;
}

if (hasSingleInstanceLock) {
  void app
    .whenReady()
    .then(async () => {
      const dataDir = process.env["LOCKIN_DATA_DIR"] ?? join(app.getPath("userData"), "data");
      const spriteCache = new SpriteCache(join(dataDir, "sprite-cache"));
      protocol.handle(LOCKIN_SPRITE_SCHEME, (request) => spriteCache.handleRequest(request));
      service = new LockinService(dataDir);
      await service.init();

      service.subscribeSession((status) => {
        sendIpcEvent("lockin:sessionStatus", status);
      });

      service.subscribeGameState((liveState) => {
        sendIpcEvent("lockin:liveGameState", liveState);
      });

      service.subscribeTrackerView((trackerView) => {
        sendIpcEvent("lockin:trackerView", trackerView);
      });

      service.subscribeSyncRooms((rooms) => {
        sendIpcEvent("lockin:syncRooms", rooms);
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
}

app.on("before-quit", (event) => {
  if (isQuitting || !service) {
    return;
  }
  event.preventDefault();
  if (disposePromise || isHandlingWindowClose) {
    return;
  }
  const activeService = service;
  isHandlingWindowClose = true;
  void ensureSessionSafelyClosed(mainWindow)
    .then((canQuit) => {
      if (!canQuit) {
        return;
      }
      allowWindowClose = true;
      disposePromise = activeService
        .dispose()
        .catch(() => undefined)
        .finally(() => {
          isQuitting = true;
          app.quit();
        });
    })
    .finally(() => {
      isHandlingWindowClose = false;
    });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});
