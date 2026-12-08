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
    throw new Error("LockinService is not initialized yet.");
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
    throw new Error("Rejected IPC call from untrusted sender.");
  }
  const frameUrl = event.senderFrame.url;
  const devServerUrl = process.env["ELECTRON_RENDERER_URL"];
  if (devServerUrl) {
    const expectedOrigin = new URL(devServerUrl).origin;
    if (!frameUrl || new URL(frameUrl).origin !== expectedOrigin) {
      throw new Error("Rejected IPC call from untrusted renderer origin.");
    }
  } else if (!frameUrl.startsWith("file://")) {
    throw new Error("Rejected IPC call from non-local renderer frame.");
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

function handleIpc<R>(
  channel: string,
  handler: (event: IpcMainInvokeEvent, ...args: unknown[]) => Promise<R> | R,
): void {
  ipcMain.handle(channel, (event, ...args: unknown[]) => {
    assertTrustedSender(event);
    return handler(event, ...args);
  });
}

const approvedPresetPaths = new Set<string>();

function registerIpcHandlers(): void {
  handleIpc("lockin:pickFile", async (_event, rawKind: unknown) => {
    const kind = decodeFilePickerKind(rawKind);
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

  handleIpc("lockin:getSettings", () => getService().getSettings());
  handleIpc("lockin:saveSettings", (_event, rawSettings: unknown) =>
    getService().saveSettings(decodeToolSettings(rawSettings)),
  );
  handleIpc("lockin:checkToolStatus", () => getService().checkToolStatus());
  handleIpc("lockin:inspectRom", (_event, rawFilePath: unknown) =>
    getService().inspectRom(decodeNonEmptyString(rawFilePath)),
  );
  handleIpc("lockin:listRomLibrary", () => getService().listRomLibrary());
  handleIpc("lockin:addRomToLibrary", (_event, rawFilePath: unknown) =>
    getService().addRomToLibrary(decodeNonEmptyString(rawFilePath)),
  );
  handleIpc("lockin:scanRomFolderToLibrary", (_event, rawDirPath: unknown) =>
    getService().scanRomFolderToLibrary(decodeNonEmptyString(rawDirPath)),
  );
  handleIpc("lockin:removeRomFromLibrary", (_event, rawId: unknown) =>
    getService().removeRomFromLibrary(decodeNonEmptyString(rawId)),
  );
  handleIpc("lockin:listChallenges", () => getService().listChallenges());
  handleIpc("lockin:createChallenge", (_event, rawInput: unknown) => {
    const input = decodeCreateChallenge(rawInput);
    if (
      input.presetPath !== null &&
      input.randomizerSettings !== undefined &&
      input.randomizerSettings !== null
    ) {
      throw new Error(
        "Provide either a .rnqs preset file or structured randomizer settings, not both.",
      );
    }
    if (input.presetPath !== null && !approvedPresetPaths.has(resolve(input.presetPath))) {
      throw new Error("Preset file must be selected via the native file picker.");
    }
    return getService().createChallenge(input);
  });
  handleIpc("lockin:deleteChallenge", (_event, rawInput: unknown) =>
    getService().deleteChallenge(decodeDeleteChallenge(rawInput).challengeId),
  );
  handleIpc("lockin:updateChallengeRules", (_event, rawInput: unknown) =>
    getService().updateChallengeRules(decodeUpdateChallengeRules(rawInput)),
  );
  handleIpc("lockin:listRulePresets", () => getService().listRulePresets());
  handleIpc("lockin:saveRulePreset", (_event, rawInput: unknown) =>
    getService().saveRulePreset(decodeSaveRulePreset(rawInput)),
  );
  handleIpc("lockin:deleteRulePreset", (_event, rawInput: unknown) =>
    getService().deleteRulePreset(decodeDeleteRulePreset(rawInput).id),
  );
  handleIpc("lockin:listRandomizerPresets", () => getService().listRandomizerPresets());
  handleIpc("lockin:saveRandomizerPreset", (_event, rawInput: unknown) =>
    getService().saveRandomizerPreset(decodeSaveRandomizerPreset(rawInput)),
  );
  handleIpc("lockin:deleteRandomizerPreset", (_event, rawInput: unknown) =>
    getService().deleteRandomizerPreset(decodeDeleteRandomizerPreset(rawInput).id),
  );
  handleIpc("lockin:importRnqsPreset", (_event, rawInput: unknown) => {
    const { filePath } = decodeImportRnqsPreset(rawInput);
    if (!approvedPresetPaths.has(resolve(filePath))) {
      throw new Error("Preset file must be selected via the native file picker.");
    }
    return getService().importRnqsPreset(filePath);
  });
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
  handleIpc("lockin:listAttemptCheckpoints", (_event, rawAttemptId: unknown) =>
    getService().listAttemptCheckpoints(decodeNonEmptyString(rawAttemptId)),
  );
  handleIpc("lockin:restoreAttemptCheckpoint", (_event, rawInput: unknown) => {
    const { attemptId, checkpointId, confirmWipeRollback } = decodeRestoreCheckpoint(rawInput);
    return getService().restoreAttemptCheckpoint(
      attemptId,
      checkpointId,
      confirmWipeRollback !== undefined ? { confirmWipeRollback } : undefined,
    );
  });
  handleIpc("lockin:deleteAttemptCheckpoint", (_event, rawInput: unknown) => {
    const { attemptId, checkpointId, confirmWipeRollback } = decodeDeleteCheckpoint(rawInput);
    return getService().deleteAttemptCheckpoint(
      attemptId,
      checkpointId,
      confirmWipeRollback !== undefined ? { confirmWipeRollback } : undefined,
    );
  });
  handleIpc("lockin:closeSession", (_event, rawSaveBeforeClose: unknown) =>
    getService().closeSession(decodeBoolean(rawSaveBeforeClose)),
  );
  handleIpc("lockin:getSessionStatus", () => getService().getSessionStatus());
  handleIpc("lockin:getLiveGameState", () => getService().getLiveGameState());
  handleIpc("lockin:getLiveBag", () => getService().getLiveBag());
  handleIpc("lockin:applyBagEdits", (_event, rawInput: unknown) =>
    getService().applyBagEdits(decodeApplyBagEdits(rawInput)),
  );
  handleIpc("lockin:setSteadyRepel", (_event, rawInput: unknown) =>
    getService().setSteadyRepel(decodeSetSteadyRepel(rawInput).enabled),
  );
  handleIpc("lockin:getLivePokemonEditor", () => getService().getLivePokemonEditor());
  handleIpc("lockin:spawnPokemon", (_event, rawInput: unknown) =>
    getService().spawnPokemon(decodeSpawnPokemon(rawInput)),
  );
  handleIpc("lockin:editPartyPokemon", (_event, rawInput: unknown) =>
    getService().editPartyPokemon(decodeEditPartyPokemon(rawInput)),
  );
  handleIpc("lockin:undoLastPokemonEdit", () => getService().undoLastPokemonEdit());
  handleIpc("lockin:setDebugPokemonIgnored", (_event, rawInput: unknown) =>
    getService().setDebugPokemonIgnored(decodeSetDebugPokemonIgnored(rawInput)),
  );
  handleIpc("lockin:getActiveTrackerView", () => getService().getActiveTrackerView());
  handleIpc("lockin:getAttemptTrackerView", (_event, rawAttemptId: unknown) =>
    getService().getAttemptTrackerView(decodeNonEmptyString(rawAttemptId)),
  );
  handleIpc("lockin:applyPlayerCorrection", (_event, rawInput: unknown) => {
    const { attemptId, payload } = decodeApplyPlayerCorrection(rawInput);
    return getService().applyPlayerCorrectionAndProject(attemptId, payload);
  });
  handleIpc("lockin:setAttemptLevelCapOverride", (_event, rawInput: unknown) => {
    const { attemptId, override } = decodeSetAttemptLevelCapOverride(rawInput);
    return getService().setAttemptLevelCapOverride(attemptId, override);
  });
  handleIpc("lockin:listSyncRooms", () => getService().listSyncRooms());
  handleIpc("lockin:createSyncRoom", (_event, rawInput: unknown) =>
    getService().createSyncRoom(decodeCreateSyncRoom(rawInput)),
  );
  handleIpc("lockin:joinSyncRoom", (_event, rawInput: unknown) =>
    getService().joinSyncRoom(decodeJoinSyncRoom(rawInput)),
  );
  handleIpc("lockin:leaveSyncRoom", (_event, rawInput: unknown) => {
    const input = decodeLeaveSyncRoom(rawInput);
    return getService().leaveSyncRoom(input.roomId, input.forceLocal ?? false);
  });
  handleIpc("lockin:updateRoomSetup", (_event, rawInput: unknown) => {
    const input = decodeUpdateRoomSetup(rawInput);
    if (input.presetPath !== undefined && input.randomizerSettings !== undefined) {
      throw new Error(
        "Provide either a .rnqs preset file or structured randomizer settings, not both.",
      );
    }
    if (
      typeof input.presetPath === "string" &&
      !approvedPresetPaths.has(resolve(input.presetPath))
    ) {
      throw new Error("Preset file must be selected via the native file picker.");
    }
    return getService().updateRoomSetup(input);
  });
  handleIpc("lockin:promoteSyncRoom", (_event, rawInput: unknown) =>
    getService().promoteSyncRoom(decodePromoteSyncRoom(rawInput)),
  );
  handleIpc("lockin:kickSyncMember", (_event, rawInput: unknown) =>
    getService().kickSyncMember(decodeKickSyncMember(rawInput)),
  );
  handleIpc("lockin:voteNextRun", (_event, rawInput: unknown) =>
    getService().voteNextRun(decodeVoteNextRun(rawInput)),
  );
  handleIpc("lockin:retryRoomProvisioning", (_event, rawInput: unknown) =>
    getService().retryRoomProvisioning(decodeRetryRoomProvisioning(rawInput).roomId),
  );
  handleIpc("lockin:switchToActiveRoomRun", (_event, rawInput: unknown) =>
    getService().switchToActiveRoomRun(decodeSwitchToActiveRoomRun(rawInput).roomId),
  );
  handleIpc("lockin:updateSyncRules", (_event, rawInput: unknown) =>
    getService().updateSyncRules(decodeUpdateSyncRules(rawInput)),
  );
  handleIpc("lockin:applySoulLinkOverride", (_event, rawInput: unknown) =>
    getService().applySoulLinkOverride(decodeApplySoulLinkOverride(rawInput)),
  );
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
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send("lockin:sessionStatus", status);
      }
    });

    service.subscribeGameState((liveState) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send("lockin:liveGameState", liveState);
      }
    });

    service.subscribeTrackerView((trackerView) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send("lockin:trackerView", trackerView);
      }
    });

    service.subscribeSyncRooms((rooms) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send("lockin:syncRooms", rooms);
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
