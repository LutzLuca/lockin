import { writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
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
import { app, BrowserWindow, dialog, ipcMain, protocol, type IpcMainInvokeEvent } from "electron";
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
let disposePromise: Promise<void> | null = null;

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
  // Keep the primary 5173 instance on default userData and isolate extra dev instances automatically.
  const devServerUrl = process.env["ELECTRON_RENDERER_URL"];
  if (devServerUrl && !process.env["LOCKIN_DATA_DIR"]) {
    try {
      const port = Number.parseInt(new URL(devServerUrl).port, 10);
      if (Number.isInteger(port) && port > 5173) {
        return `dev-${port - 5172}`;
      }
    } catch {
      // Ignore malformed dev URL.
    }
  }
  return null;
}

const instanceProfile = resolveInstanceProfile();
if (instanceProfile) {
  const safeProfile = instanceProfile.replaceAll(/[^a-zA-Z0-9_-]/g, "_");
  app.setPath("userData", join(app.getPath("userData"), "profiles", safeProfile));
}

function getService(): LockinService {
  if (!service) {
    throw new ServiceDisposedError("LockinService is not initialized yet.");
  }
  return service;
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
  const frameUrl = event.senderFrame.url;
  const devServerUrl = process.env["ELECTRON_RENDERER_URL"];
  if (devServerUrl) {
    const expectedOrigin = new URL(devServerUrl).origin;
    if (!frameUrl || new URL(frameUrl).origin !== expectedOrigin) {
      throw new IpcAuthorizationError({
        message: "Rejected IPC call from untrusted renderer origin.",
      });
    }
  } else if (!frameUrl.startsWith("file://")) {
    throw new IpcAuthorizationError({
      message: "Rejected IPC call from non-local renderer frame.",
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
