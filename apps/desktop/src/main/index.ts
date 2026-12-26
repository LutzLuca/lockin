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
  DeleteCheckpointInputSchema,
  EditPartyPokemonInputSchema,
  FilePickerKindSchema,
  JoinSyncRoomInputSchema,
  KickSyncMemberInputSchema,
  LeaveSyncRoomInputSchema,
  NonEmptyStringSchema,
  PromoteSyncRoomInputSchema,
  RestoreCheckpointInputSchema,
  SaveRandomizerPresetInputSchema,
  SaveRulePresetInputSchema,
  SetAttemptLevelCapOverrideInputSchema,
  SetAttemptStatusInputSchema,
  SetDebugPokemonIgnoredInputSchema,
  SpawnPokemonInputSchema,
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
  IpcEventContract,
  IpcEventName,
  IpcInvokeContract,
  IpcInvokeName,
  IpcPayloadName,
  IpcVoidName,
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

type ClosePhase = "open" | "guarding" | "closing_window" | "disposing" | "quitting";

let mainWindow: BrowserWindow | null = null;
let service: LockinService | null = null;
let closePhase: ClosePhase = "open";

const devServerUrl = app.isPackaged ? undefined : process.env["ELECTRON_RENDERER_URL"];
const rendererIndexPath = resolve(import.meta.dirname, "../renderer/index.html");
const approvedPresetPaths = new Set<string>();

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
  if (devServerUrl && !process.env["LOCKIN_DATA_DIR"]) {
    try {
      const port = Number.parseInt(new URL(devServerUrl).port, 10);
      if (Number.isInteger(port) && port > 5173) return `dev-${port - 5172}`;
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
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });
}

function getService(): LockinService {
  if (!service) {
    throw new ServiceDisposedError("LockinService is not initialized yet.");
  }
  return service;
}

function activeMainWindow(): BrowserWindow | null {
  return mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
}

function isTrustedRendererUrl(rawUrl: string): boolean {
  if (!rawUrl) return false;
  try {
    const parsed = new URL(rawUrl);
    if (devServerUrl) return parsed.origin === new URL(devServerUrl).origin;
    if (parsed.protocol !== "file:") return false;
    return resolve(fileURLToPath(parsed)).toLowerCase() === rendererIndexPath.toLowerCase();
  } catch {
    return false;
  }
}

function assertTrustedSender(event: IpcMainInvokeEvent): void {
  const win = activeMainWindow();
  if (!win || event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame) {
    throw new IpcAuthorizationError({ message: "Rejected IPC call from untrusted sender." });
  }
  if (!isTrustedRendererUrl(event.senderFrame.url)) {
    throw new IpcAuthorizationError({
      message: "Rejected IPC call from untrusted renderer frame.",
    });
  }
}

function assertApprovedPreset(presetPath: string): void {
  if (!approvedPresetPaths.has(resolve(presetPath))) {
    throw new IpcAuthorizationError({
      message: "Preset file must be selected via the native file picker.",
    });
  }
}

function sendIpcEvent<K extends IpcEventName>(name: K, payload: IpcEventContract[K]): void {
  activeMainWindow()?.webContents.send(`lockin:${name}`, payload);
}

const FILE_PICKER_FILTERS: Record<
  Exclude<FilePickerKind, "rom_folder">,
  { name: string; extensions: string[] }[]
> = {
  bizhawk: [{ name: "BizHawk Executable", extensions: ["exe"] }],
  randomizer: [{ name: "Randomizer JAR", extensions: ["jar"] }],
  java: [{ name: "Java Executable", extensions: ["exe"] }],
  rom: [{ name: "Pokemon ROMs (GBA / NDS)", extensions: ["gba", "nds"] }],
  preset: [{ name: "Randomizer Presets", extensions: ["rnqs"] }],
};

async function pickFile(kind: FilePickerKind): Promise<string | null> {
  const win = activeMainWindow();
  const options: Electron.OpenDialogOptions =
    kind === "rom_folder"
      ? { properties: ["openDirectory"] }
      : { properties: ["openFile"], filters: FILE_PICKER_FILTERS[kind] };
  const result = win
    ? await dialog.showOpenDialog(win, options)
    : await dialog.showOpenDialog(options);
  if (result.canceled) return null;
  const picked = result.filePaths[0] ?? null;
  if (picked && kind === "preset") {
    approvedPresetPaths.add(resolve(picked));
  }
  return picked;
}

async function exportDebugTrace(): Promise<string | null> {
  const trace = getService().exportDebugTrace();
  if (!trace) {
    throw new EntityNotFoundError({
      entity: "trace",
      message: "No session trace available yet. Launch a session first.",
    });
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const options: Electron.SaveDialogOptions = {
    title: "Export Lockin Debug Trace",
    defaultPath: `lockin-debug-trace-${stamp}.json`,
    filters: [{ name: "JSON Trace", extensions: ["json"] }],
  };
  const win = activeMainWindow();
  const result = win
    ? await dialog.showSaveDialog(win, options)
    : await dialog.showSaveDialog(options);
  if (result.canceled || !result.filePath) return null;
  await writeFile(result.filePath, `${JSON.stringify(trace, null, 2)}\n`, "utf8");
  return result.filePath;
}

interface IpcRoute<K extends IpcInvokeName> {
  readonly handle: (
    rawInput: unknown,
  ) => Promise<IpcInvokeContract[K]["output"]> | IpcInvokeContract[K]["output"];
  readonly _input?: (input: IpcInvokeContract[K]["input"]) => void;
}

function voidRoute<K extends IpcVoidName>(
  run: () => Promise<IpcInvokeContract[K]["output"]> | IpcInvokeContract[K]["output"],
): IpcRoute<K> {
  return { handle: () => run() };
}

function payloadRoute<K extends IpcPayloadName>(
  decode: (raw: unknown) => IpcInvokeContract[K]["input"],
  run: (
    input: IpcInvokeContract[K]["input"],
  ) => Promise<IpcInvokeContract[K]["output"]> | IpcInvokeContract[K]["output"],
): IpcRoute<K> {
  return { handle: (raw) => run(decode(raw)) };
}

const decodeNonEmptyString = Schema.decodeUnknownSync(NonEmptyStringSchema);
const decodeBoolean = Schema.decodeUnknownSync(Schema.Boolean);

const IPC_ROUTES: { readonly [K in IpcInvokeName]: IpcRoute<K> } = {
  getAppInfo: voidRoute(() => ({ version: app.getVersion(), isPackaged: app.isPackaged })),
  checkForUpdates: voidRoute(() => checkForGitHubUpdate(app.getVersion())),
  openReleaseUrl: payloadRoute(decodeNonEmptyString, async (rawUrl) => {
    const verified = validateReleaseUrl(rawUrl);
    if (!verified) {
      throw new IpcAuthorizationError({
        message: "Only official Lockin GitHub release URLs can be opened.",
      });
    }
    await shell.openExternal(verified);
  }),
  pickFile: payloadRoute(Schema.decodeUnknownSync(FilePickerKindSchema), pickFile),
  getSettings: voidRoute(() => getService().getSettings()),
  saveSettings: payloadRoute(Schema.decodeUnknownSync(ToolSettingsSchema), (s) =>
    getService().saveSettings(s),
  ),
  checkToolStatus: voidRoute(() => getService().checkToolStatus()),
  inspectRom: payloadRoute(decodeNonEmptyString, (p) => getService().inspectRom(p)),
  listRomLibrary: voidRoute(() => getService().listRomLibrary()),
  addRomToLibrary: payloadRoute(decodeNonEmptyString, (p) => getService().addRomToLibrary(p)),
  scanRomFolderToLibrary: payloadRoute(decodeNonEmptyString, (p) =>
    getService().scanRomFolderToLibrary(p),
  ),
  removeRomFromLibrary: payloadRoute(decodeNonEmptyString, (id) =>
    getService().removeRomFromLibrary(id),
  ),
  listChallenges: voidRoute(() => getService().listChallenges()),
  createChallenge: payloadRoute(Schema.decodeUnknownSync(CreateChallengeInputSchema), (input) => {
    if (
      input.presetPath !== null &&
      input.randomizerSettings !== undefined &&
      input.randomizerSettings !== null
    ) {
      throw new InvalidOperationError({
        message: "Provide either a .rnqs preset file or structured randomizer settings, not both.",
      });
    }
    if (input.presetPath !== null) assertApprovedPreset(input.presetPath);
    return getService().createChallenge(input);
  }),
  deleteChallenge: payloadRoute(decodeNonEmptyString, (id) => getService().deleteChallenge(id)),
  updateChallengeRules: payloadRoute(
    Schema.decodeUnknownSync(UpdateChallengeRulesInputSchema),
    (input) => getService().updateChallengeRules(input),
  ),
  listRulePresets: voidRoute(() => getService().listRulePresets()),
  saveRulePreset: payloadRoute(Schema.decodeUnknownSync(SaveRulePresetInputSchema), (input) =>
    getService().saveRulePreset(input),
  ),
  deleteRulePreset: payloadRoute(decodeNonEmptyString, (id) => getService().deleteRulePreset(id)),
  listRandomizerPresets: voidRoute(() => getService().listRandomizerPresets()),
  saveRandomizerPreset: payloadRoute(
    Schema.decodeUnknownSync(SaveRandomizerPresetInputSchema),
    (input) => getService().saveRandomizerPreset(input),
  ),
  deleteRandomizerPreset: payloadRoute(decodeNonEmptyString, (id) =>
    getService().deleteRandomizerPreset(id),
  ),
  importRnqsPreset: payloadRoute(decodeNonEmptyString, (filePath) => {
    assertApprovedPreset(filePath);
    return getService().importRnqsPreset(filePath);
  }),
  createAttempt: payloadRoute(
    Schema.decodeUnknownSync(CreateAttemptInputSchema),
    ({ challengeId, randomize }) => getService().createAttempt(challengeId, randomize),
  ),
  setAttemptStatus: payloadRoute(
    Schema.decodeUnknownSync(SetAttemptStatusInputSchema),
    ({ attemptId, status }) => getService().setAttemptStatus(attemptId, status),
  ),
  launchAttempt: payloadRoute(decodeNonEmptyString, (id) => getService().launchAttempt(id)),
  saveCheckpoint: voidRoute(() => getService().saveCheckpoint()),
  listAttemptCheckpoints: payloadRoute(decodeNonEmptyString, (id) =>
    getService().listAttemptCheckpoints(id),
  ),
  restoreAttemptCheckpoint: payloadRoute(
    Schema.decodeUnknownSync(RestoreCheckpointInputSchema),
    ({ attemptId, checkpointId, confirmWipeRollback }) =>
      getService().restoreAttemptCheckpoint(
        attemptId,
        checkpointId,
        confirmWipeRollback !== undefined ? { confirmWipeRollback } : undefined,
      ),
  ),
  deleteAttemptCheckpoint: payloadRoute(
    Schema.decodeUnknownSync(DeleteCheckpointInputSchema),
    ({ attemptId, checkpointId, confirmWipeRollback }) =>
      getService().deleteAttemptCheckpoint(
        attemptId,
        checkpointId,
        confirmWipeRollback !== undefined ? { confirmWipeRollback } : undefined,
      ),
  ),
  closeSession: payloadRoute(decodeBoolean, (save) => getService().closeSession(save)),
  getSessionStatus: voidRoute(() => getService().getSessionStatus()),
  getLiveGameState: voidRoute(() => getService().getLiveGameState()),
  getLiveBag: voidRoute(() => getService().getLiveBag()),
  applyBagEdits: payloadRoute(Schema.decodeUnknownSync(ApplyBagEditsInputSchema), (input) =>
    getService().applyBagEdits(input),
  ),
  setSteadyRepel: payloadRoute(decodeBoolean, (enabled) => getService().setSteadyRepel(enabled)),
  getLivePokemonEditor: voidRoute(() => getService().getLivePokemonEditor()),
  spawnPokemon: payloadRoute(Schema.decodeUnknownSync(SpawnPokemonInputSchema), (input) =>
    getService().spawnPokemon(input),
  ),
  editPartyPokemon: payloadRoute(Schema.decodeUnknownSync(EditPartyPokemonInputSchema), (input) =>
    getService().editPartyPokemon(input),
  ),
  undoLastPokemonEdit: voidRoute(() => getService().undoLastPokemonEdit()),
  setDebugPokemonIgnored: payloadRoute(
    Schema.decodeUnknownSync(SetDebugPokemonIgnoredInputSchema),
    (input) => getService().setDebugPokemonIgnored(input),
  ),
  getActiveTrackerView: voidRoute(() => getService().getActiveTrackerView()),
  getAttemptTrackerView: payloadRoute(decodeNonEmptyString, (id) =>
    getService().getAttemptTrackerView(id),
  ),
  applyPlayerCorrection: payloadRoute(
    Schema.decodeUnknownSync(ApplyPlayerCorrectionInputSchema),
    ({ attemptId, payload }) => getService().applyPlayerCorrectionAndProject(attemptId, payload),
  ),
  setAttemptLevelCapOverride: payloadRoute(
    Schema.decodeUnknownSync(SetAttemptLevelCapOverrideInputSchema),
    ({ attemptId, override }) => getService().setAttemptLevelCapOverride(attemptId, override),
  ),
  listSyncRooms: voidRoute(() => getService().listSyncRooms()),
  createSyncRoom: payloadRoute(Schema.decodeUnknownSync(CreateSyncRoomInputSchema), (input) =>
    getService().createSyncRoom(input),
  ),
  joinSyncRoom: payloadRoute(Schema.decodeUnknownSync(JoinSyncRoomInputSchema), (input) =>
    getService().joinSyncRoom(input),
  ),
  leaveSyncRoom: payloadRoute(
    Schema.decodeUnknownSync(LeaveSyncRoomInputSchema),
    ({ roomId, forceLocal }) => getService().leaveSyncRoom(roomId, forceLocal ?? false),
  ),
  updateRoomSetup: payloadRoute(Schema.decodeUnknownSync(UpdateRoomSetupInputSchema), (input) => {
    if (input.presetPath !== undefined && input.randomizerSettings !== undefined) {
      throw new InvalidOperationError({
        message: "Provide either a .rnqs preset file or structured randomizer settings, not both.",
      });
    }
    if (typeof input.presetPath === "string") assertApprovedPreset(input.presetPath);
    return getService().updateRoomSetup(input);
  }),
  promoteSyncRoom: payloadRoute(Schema.decodeUnknownSync(PromoteSyncRoomInputSchema), (input) =>
    getService().promoteSyncRoom(input),
  ),
  kickSyncMember: payloadRoute(Schema.decodeUnknownSync(KickSyncMemberInputSchema), (input) =>
    getService().kickSyncMember(input),
  ),
  voteNextRun: payloadRoute(Schema.decodeUnknownSync(VoteNextRunInputSchema), (input) =>
    getService().voteNextRun(input),
  ),
  retryRoomProvisioning: payloadRoute(decodeNonEmptyString, (roomId) =>
    getService().retryRoomProvisioning(roomId),
  ),
  switchToActiveRoomRun: payloadRoute(decodeNonEmptyString, (roomId) =>
    getService().switchToActiveRoomRun(roomId),
  ),
  updateSyncRules: payloadRoute(Schema.decodeUnknownSync(UpdateSyncRulesInputSchema), (input) =>
    getService().updateSyncRules(input),
  ),
  applySoulLinkOverride: payloadRoute(
    Schema.decodeUnknownSync(ApplySoulLinkOverrideInputSchema),
    (input) => getService().applySoulLinkOverride(input),
  ),
  hasDebugTrace: voidRoute(() => getService().hasDebugTrace()),
  exportDebugTrace: voidRoute(exportDebugTrace),
};

function registerIpcHandlers(): void {
  for (const [name, route] of Object.entries(IPC_ROUTES)) {
    ipcMain.handle(`lockin:${name}`, (event, rawInput: unknown) => {
      assertTrustedSender(event);
      return route.handle(rawInput);
    });
  }
}

async function ensureSessionSafelyClosed(window: BrowserWindow | null): Promise<boolean> {
  const activeService = service;
  if (!activeService || activeService.getSessionStatus().state === "idle") return true;

  try {
    await activeService.closeSession(true);
    return true;
  } catch (err: unknown) {
    const boxOptions = {
      type: "warning" as const,
      title: "Could Not Save Checkpoint",
      message: "Lockin could not save your active emulator session before closing.",
      detail: err instanceof Error ? err.message : String(err),
      buttons: ["Keep Playing", "Retry Save & Close", "Discard Progress & Quit"],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    };
    const targetWin = window && !window.isDestroyed() ? window : null;
    const response = targetWin
      ? await dialog.showMessageBox(targetWin, boxOptions)
      : await dialog.showMessageBox(boxOptions);
    if (response.response === 1) return ensureSessionSafelyClosed(window);
    if (response.response === 2) {
      await activeService.closeSession(false).catch(() => undefined);
      return true;
    }
    return false;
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
      if (parsed.protocol === "https:") void shell.openExternal(parsed.toString());
    } catch {
      // Ignore malformed external URL.
    }
    return { action: "deny" };
  });

  window.webContents.on("will-navigate", (event, targetUrl) => {
    if (!isTrustedRendererUrl(targetUrl)) event.preventDefault();
  });

  window.on("close", (event) => {
    if (closePhase !== "open" && closePhase !== "guarding") return;
    if (!service || service.getSessionStatus().state === "idle") return;
    event.preventDefault();
    if (closePhase === "guarding") return;
    closePhase = "guarding";
    void ensureSessionSafelyClosed(window).then((canClose) => {
      if (canClose) {
        closePhase = "closing_window";
        if (!window.isDestroyed()) window.close();
      } else {
        closePhase = "open";
      }
    });
  });

  window.once("ready-to-show", () => window.show());
  window.on("closed", () => {
    if (mainWindow === window) mainWindow = null;
  });

  if (devServerUrl) void window.loadURL(devServerUrl);
  else void window.loadFile(rendererIndexPath);

  return window;
}

if (hasSingleInstanceLock) {
  void app
    .whenReady()
    .then(async () => {
      const dataDir = process.env["LOCKIN_DATA_DIR"] ?? join(app.getPath("userData"), "data");
      const spriteCache = new SpriteCache(join(dataDir, "sprite-cache"));
      protocol.handle(LOCKIN_SPRITE_SCHEME, (request) => spriteCache.handleRequest(request));
      service = new LockinService(dataDir, { spriteCache });
      await service.init();

      service.subscribeSession((status) => sendIpcEvent("sessionStatus", status));
      service.subscribeGameState((liveState) => sendIpcEvent("liveGameState", liveState));
      service.subscribeTrackerView((trackerView) => sendIpcEvent("trackerView", trackerView));
      service.subscribeSyncRooms((rooms) => sendIpcEvent("syncRooms", rooms));

      registerIpcHandlers();
      mainWindow = createMainWindow();

      app.on("activate", () => {
        if (BrowserWindow.getAllWindows().length === 0) {
          mainWindow = createMainWindow();
        }
      });
    })
    .catch((err: unknown) => {
      dialog.showErrorBox(
        "Lockin Failed to Start",
        err instanceof Error ? err.message : String(err),
      );
      app.exit(1);
    });
}

app.on("before-quit", (event) => {
  if (closePhase === "quitting" || !service) return;
  event.preventDefault();
  if (closePhase === "guarding" || closePhase === "disposing") return;
  const activeService = service;
  closePhase = "guarding";
  void ensureSessionSafelyClosed(mainWindow).then((canQuit) => {
    if (!canQuit) {
      closePhase = "open";
      return;
    }
    closePhase = "disposing";
    void activeService
      .dispose()
      .catch(() => undefined)
      .finally(() => {
        closePhase = "quitting";
        app.quit();
      });
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
