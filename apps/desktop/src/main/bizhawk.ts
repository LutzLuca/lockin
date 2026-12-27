import { spawn, type ChildProcess } from "node:child_process";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { createServer, type Server, type Socket } from "node:net";
import { dirname, join } from "node:path";
import {
  EMPTY_SESSION_CAPABILITIES,
  MEMORY_PROFILE_META,
  type CheckpointKind,
  type CheckpointReason,
  type LiveSessionStatus,
  type MemoryProfileId,
  type SessionCapabilities,
  type SteadyRepelStatus,
} from "@lockin/domain";
import { Duration, Effect, Option } from "effect";
import {
  applyPathOverrides,
  buildBridgeProfile,
  buildGen4BridgeProfile,
  clonePathEntries,
  decodeJsonObjectEffect,
  decodeRecordOption,
  readCheckpointSyncSettings,
  withPathEntries,
} from "./bizhawk-config.ts";
import {
  BizHawkFrameParser,
  type BizHawkBridgeMessage,
  type BizHawkBlack2RamSnapshot,
  type BizHawkEmeraldRamSnapshot,
  type BizHawkMemoryProfile,
  type BizHawkGen4RamSnapshot,
  type BizHawkPcBoxesDelta,
  type BizHawkFrlgRamSnapshot,
  type BizHawkRamSnapshot,
} from "./bridge-contracts.ts";
import {
  BizHawkError,
  CapabilityUnsupportedError,
  CheckpointError,
  SessionNotConnectedError,
  formatUnknownError,
} from "./errors.ts";
import bridgeCoreLua from "./lua/core.lua?raw";
import bridgeOverlayLua from "./lua/overlay.lua?raw";
import gen3Lua from "./lua/profiles/gen3.lua?raw";
import emeraldProfileLua from "./lua/profiles/emerald.lua?raw";
import frlgProfileLua from "./lua/profiles/frlg.lua?raw";
import bpedLayout from "./lua/layouts/bped_rev0.lua?raw";
import bprdLayout from "./lua/layouts/bprd_rev0.lua?raw";
import bpgdLayout from "./lua/layouts/bpgd_rev0.lua?raw";
import bpeeLayout from "./lua/layouts/bpee_rev0.lua?raw";
import iredLayout from "./lua/layouts/ired_rev0.lua?raw";
import ireoLayout from "./lua/layouts/ireo_rev0.lua?raw";
import black2ProfileLua from "./lua/profiles/black2.lua?raw";
import gen4Lua from "./lua/profiles/gen4.lua?raw";
import hgssLua from "./lua/profiles/hgss.lua?raw";
import cpudLayout from "./lua/layouts/cpud_rev0.lua?raw";
import cpueLayout from "./lua/layouts/cpue_rev0.lua?raw";
import frlgDeLayout from "./lua/layouts/frlg_de.lua?raw";
import bpreLayout from "./lua/layouts/bpre_rev0.lua?raw";
import {
  SafeRamError,
  formatSafeRamRegionLabel,
  serializeRegionReadCommand,
  serializeRegionWriteCommand,
  serializeSetSteadyRepelCommand,
  type SafeRamRegionClient,
  type SafeRamRegionName,
  type SafeRamRegionReadResult,
  type SafeRamWriteParams,
} from "./safe-ram.ts";
import { closeMainWindowGracefully, hideOwnedWindowByTitle } from "./win32-window.ts";

export {
  BizHawkBridgeMessage,
  BizHawkFrameParser,
  type BizHawkEmeraldRamSnapshot,
  type BizHawkFrlgRamSnapshot,
  type BizHawkGen4RamSnapshot,
  type BizHawkPcBoxesDelta,
  type BizHawkRamSnapshot,
} from "./bridge-contracts.ts";

export { BizHawkError } from "./errors.ts";
export { readCheckpointSyncSettings } from "./bizhawk-config.ts";

function awaitTimedBridgeReply<A, E>(options: {
  readonly timeoutMs: number;
  readonly register: (resolve: (value: A) => void, reject: (error: E) => void) => () => void;
  readonly send: () => void;
  readonly onSendError: (err: unknown) => E;
  readonly onTimeout: () => E;
}): Effect.Effect<A, E> {
  return Effect.callback<A, E>((resume) => {
    let settled = false;
    const unregister = options.register(
      (value) => {
        if (settled) return;
        settled = true;
        resume(Effect.succeed(value));
      },
      (error) => {
        if (settled) return;
        settled = true;
        resume(Effect.fail(error));
      },
    );
    try {
      options.send();
    } catch (err) {
      unregister();
      settled = true;
      resume(Effect.fail(options.onSendError(err)));
    }
    return Effect.sync(() => {
      settled = true;
      unregister();
    });
  }).pipe(
    Effect.timeoutOrElse({
      duration: Duration.millis(options.timeoutMs),
      orElse: () => Effect.fail(options.onTimeout()),
    }),
  );
}

type BizHawkBridgeDiagnosticEvent =
  | {
      readonly kind: "lifecycle";
      readonly event:
        | "bridge_hello"
        | "checkpoint_loaded"
        | "checkpoint_restore_failed"
        | "checkpoint_saved"
        | "checkpoint_failed"
        | "bridge_disconnected"
        | "resync_sent"
        | "lua_error";
      readonly frame?: number;
      readonly detail?: string;
    }
  | {
      readonly kind: "parser_drop";
      readonly overflow: boolean;
      readonly droppedFrames: number;
      readonly reason: string;
    };

const KNOWN_SYSTEM_IDS = new Set(["NDS", "GBA", "GB", "GBC", "3DS"]);

function sanitizeSystemId(system: string): string {
  return KNOWN_SYSTEM_IDS.has(system) ? system : "unknown";
}

export interface BizHawkBridgeProfileEntry<TSnap extends BizHawkRamSnapshot = BizHawkRamSnapshot> {
  readonly luaSource: string;
  readonly errorPrefix: string;
  readonly errorCode: string;
  readonly estimateBattleBytes: (snapshot: TSnap) => number;
}

function gen3Bridge(
  id: BizHawkFrlgRamSnapshot["profile"] | BizHawkEmeraldRamSnapshot["profile"],
  ...layouts: readonly string[]
): BizHawkBridgeProfileEntry<BizHawkFrlgRamSnapshot | BizHawkEmeraldRamSnapshot> {
  return {
    ...buildBridgeProfile(
      id,
      ...layouts,
      MEMORY_PROFILE_META[id].gameId === "emerald" ? emeraldProfileLua : frlgProfileLua,
      gen3Lua,
    ),
    estimateBattleBytes: ({ battle }) =>
      battle ? (battle.activeSlots?.length ?? 0) * 4 + (battle.enemyPartyB64?.length ?? 0) : 0,
  };
}

function gen4Bridge(
  id: BizHawkGen4RamSnapshot["profile"],
  layout: string,
): BizHawkBridgeProfileEntry<BizHawkGen4RamSnapshot> {
  return {
    ...buildGen4BridgeProfile(id, layout, gen4Lua),
    estimateBattleBytes: (snap) =>
      snap.battle
        ? (snap.battle.activeSlots?.length ?? 0) * 4 +
          (snap.battle.enemyPartyB64?.length ?? 0) +
          (snap.battle.playerPartyB64?.length ?? 0) +
          (snap.battle.partnerPartyB64?.length ?? 0) +
          (snap.battle.enemy2PartyB64?.length ?? 0)
        : 0,
  };
}

function black2Bridge(
  id: BizHawkBlack2RamSnapshot["profile"],
  layout: string,
): BizHawkBridgeProfileEntry<BizHawkBlack2RamSnapshot> {
  return {
    ...buildBridgeProfile(id, layout, black2ProfileLua),
    estimateBattleBytes: ({ battle }) =>
      battle
        ? ((battle.activeSlots?.length ?? 0) + battle.hp.length) * 4 +
          battle.enemyPartyB64.length +
          battle.playerPartyB64.length
        : 0,
  };
}

export const BIZHAWK_BRIDGE_PROFILES = {
  ired_rev0: black2Bridge("ired_rev0", iredLayout),
  ireo_rev0: black2Bridge("ireo_rev0", ireoLayout),
  cpud_rev0: gen4Bridge("cpud_rev0", cpudLayout),
  cpue_rev0: gen4Bridge("cpue_rev0", cpueLayout),
  ipke_rev0: gen4Bridge("ipke_rev0", hgssLua),
  ipkd_rev0: gen4Bridge("ipkd_rev0", hgssLua),
  ipge_rev0: gen4Bridge("ipge_rev0", hgssLua),
  ipgd_rev0: gen4Bridge("ipgd_rev0", hgssLua),
  bpre_rev0: gen3Bridge("bpre_rev0", bpreLayout),
  bprd_rev0: gen3Bridge("bprd_rev0", frlgDeLayout, bprdLayout),
  bpgd_rev0: gen3Bridge("bpgd_rev0", frlgDeLayout, bpgdLayout),
  bped_rev0: gen3Bridge("bped_rev0", bpedLayout),
  bpee_rev0: gen3Bridge("bpee_rev0", bpeeLayout),
} satisfies {
  readonly [Id in MemoryProfileId]: BizHawkBridgeProfileEntry<
    BizHawkRamSnapshot & { readonly profile: Id }
  >;
};

export function estimateRamSnapshotBytes(snap: BizHawkRamSnapshot): number {
  const context = snap.battle?.catchContext;
  const base =
    512 +
    (snap.partyB64?.length ?? 0) +
    (context?.monB64.length ?? 0) +
    (context?.ballsB64?.length ?? 0) +
    (context?.dexB64?.length ?? 0);
  switch (snap.profile) {
    case "ired_rev0":
    case "ireo_rev0":
      return base + BIZHAWK_BRIDGE_PROFILES[snap.profile].estimateBattleBytes(snap);
    case "ipke_rev0":
    case "ipkd_rev0":
    case "ipge_rev0":
    case "ipgd_rev0":
    case "cpud_rev0":
    case "cpue_rev0":
      return base + BIZHAWK_BRIDGE_PROFILES[snap.profile].estimateBattleBytes(snap);
    case "bpre_rev0":
    case "bprd_rev0":
    case "bpgd_rev0":
    case "bped_rev0":
    case "bpee_rev0":
      return base + BIZHAWK_BRIDGE_PROFILES[snap.profile].estimateBattleBytes(snap);
    default: {
      const exhaustive: never = snap;
      return exhaustive;
    }
  }
}

export function classifyLuaErrorCode(message: string): string {
  for (const entry of Object.values(BIZHAWK_BRIDGE_PROFILES)) {
    if (message.startsWith(entry.errorPrefix)) {
      return entry.errorCode;
    }
  }
  return "bridge_error";
}

interface OverriddenPathBackup {
  readonly system: string;
  readonly type: string;
  readonly originalPath: string | null;
}

interface PreservedKeyBackup {
  readonly key: string;
  readonly existed: boolean;
  readonly value: unknown;
}

interface CheckpointSyncBackup {
  readonly coreKey: string;
  readonly hadCoreSyncSettings: boolean;
  readonly hadOriginalEntry: boolean;
  readonly originalEntry: unknown;
  readonly appliedEntry: Record<string, unknown>;
}

interface BizHawkPrefSnapshot {
  readonly attemptConfigPath: string;
  readonly prefsPath: string;
  readonly overriddenPaths: readonly OverriddenPathBackup[];
  readonly preservedKeys: readonly PreservedKeyBackup[];
  readonly checkpointSyncBackup: CheckpointSyncBackup | null;
}

function isEnoent(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";
}

function readJsonObjectFile(
  filePath: string,
): Effect.Effect<Option.Option<Record<string, unknown>>, BizHawkError> {
  return Effect.tryPromise({
    try: async () => {
      try {
        return Option.some(await readFile(filePath, "utf8"));
      } catch (err) {
        if (isEnoent(err)) return Option.none<string>();
        throw err;
      }
    },
    catch: (cause) =>
      new BizHawkError({ message: `Failed to read BizHawk config: ${filePath}`, cause }),
  }).pipe(
    Effect.flatMap((maybeRaw) =>
      Option.isNone(maybeRaw)
        ? Effect.succeed(Option.none<Record<string, unknown>>())
        : decodeJsonObjectEffect(maybeRaw.value).pipe(
            Effect.map((obj) => Option.some<Record<string, unknown>>({ ...obj })),
            Effect.mapError(
              (cause) =>
                new BizHawkError({
                  message: `BizHawk config is corrupted or invalid JSON: ${filePath}`,
                  cause,
                }),
            ),
          ),
    ),
  );
}

function writeJsonAtomic(
  filePath: string,
  data: Record<string, unknown>,
): Effect.Effect<void, BizHawkError> {
  return Effect.tryPromise({
    try: async () => {
      await mkdir(dirname(filePath), { recursive: true });
      const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
      await writeFile(tmpPath, `${JSON.stringify(data, null, 2)}\n`, "utf8");
      await rename(tmpPath, filePath);
    },
    catch: (cause) =>
      new BizHawkError({ message: `Failed to write BizHawk config: ${filePath}`, cause }),
  });
}

function jsonValuesEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((item, idx) => jsonValuesEqual(item, b[idx]));
  }
  if (typeof a === "object" && typeof b === "object") {
    const recA = decodeRecordOption(a);
    const recB = decodeRecordOption(b);
    if (Option.isNone(recA) || Option.isNone(recB)) return false;
    const keysA = Object.keys(recA.value);
    const keysB = Object.keys(recB.value);
    if (keysA.length !== keysB.length) return false;
    return keysA.every(
      (key) => key in recB.value && jsonValuesEqual(recA.value[key], recB.value[key]),
    );
  }
  return false;
}

export function prepareAttemptBizHawkConfig(
  bizhawkExePath: string,
  dataDir: string,
  attemptDir: string,
  headlessMute = false,
  restoreCheckpointPath: string | null = null,
): Effect.Effect<BizHawkPrefSnapshot, BizHawkError> {
  return Effect.gen(function* () {
    const savesDir = join(attemptDir, "saves");
    const checkpointsDir = join(attemptDir, "checkpoints");
    yield* Effect.tryPromise({
      try: async () => {
        await mkdir(savesDir, { recursive: true });
        await mkdir(checkpointsDir, { recursive: true });
      },
      catch: (cause) =>
        new BizHawkError({ message: "Failed to create attempt save directories.", cause }),
    });

    const bizhawkDir = dirname(bizhawkExePath);
    const prefsPath = join(dataDir, "bizhawk-preferences.ini");
    const stockConfigPath = join(bizhawkDir, "config.ini");

    const maybePrefs = yield* readJsonObjectFile(prefsPath);
    let basePrefs: Record<string, unknown>;
    if (Option.isSome(maybePrefs)) {
      basePrefs = maybePrefs.value;
    } else {
      const maybeStock = yield* readJsonObjectFile(stockConfigPath);
      basePrefs = Option.isSome(maybeStock) ? maybeStock.value : {};
      yield* writeJsonAtomic(prefsPath, basePrefs);
    }

    const overrides = [
      { system: "Global_NULL", type: "Base", path: bizhawkDir },
      { system: "GBA", type: "Save RAM", path: savesDir },
      { system: "GBA", type: "Savestates", path: checkpointsDir },
      { system: "NDS", type: "Save RAM", path: savesDir },
      { system: "NDS", type: "Savestates", path: checkpointsDir },
    ] as const;

    const { config: attemptConfig, backups: overriddenPaths } = applyPathOverrides(
      basePrefs,
      overrides,
    );

    // Align the restored core's SyncSettings to the attempt checkpoint so changing settings in
    // another attempt cannot trigger BizHawk sync-settings or Waterbox MemoryBlock mismatches.
    let checkpointSyncBackup: CheckpointSyncBackup | null = null;
    if (restoreCheckpointPath) {
      const checkpointSync = yield* Effect.tryPromise({
        try: () => readCheckpointSyncSettings(restoreCheckpointPath),
        catch: () => null,
      }).pipe(Effect.orElseSucceed(() => null));
      if (checkpointSync) {
        const hadCoreSyncSettings = "CoreSyncSettings" in basePrefs;
        const existingSyncOpt = decodeRecordOption(basePrefs["CoreSyncSettings"]);
        const baseSyncMap = Option.isSome(existingSyncOpt) ? existingSyncOpt.value : {};
        const hadOriginalEntry = checkpointSync.coreKey in baseSyncMap;
        const originalEntry = baseSyncMap[checkpointSync.coreKey];
        attemptConfig["CoreSyncSettings"] = {
          ...baseSyncMap,
          [checkpointSync.coreKey]: checkpointSync.syncSettings,
        };
        checkpointSyncBackup = {
          coreKey: checkpointSync.coreKey,
          hadCoreSyncSettings,
          hadOriginalEntry,
          originalEntry,
          appliedEntry: checkpointSync.syncSettings,
        };
      }
    }

    attemptConfig["RunLuaDuringTurbo"] = true;
    attemptConfig["SingleInstanceMode"] = false;
    if (headlessMute) {
      attemptConfig["SoundEnabled"] = false;
    }

    const attemptConfigPath = join(attemptDir, "bizhawk-config.ini");
    yield* writeJsonAtomic(attemptConfigPath, attemptConfig);

    const keysToPreserve = [
      "RunLuaDuringTurbo",
      "SingleInstanceMode",
      "RecentRoms",
      "RecentLua",
      ...(headlessMute ? ["SoundEnabled"] : []),
    ];
    return {
      attemptConfigPath,
      prefsPath,
      overriddenPaths,
      preservedKeys: keysToPreserve.map((key) => ({
        key,
        existed: key in basePrefs,
        value: basePrefs[key],
      })),
      checkpointSyncBackup,
    };
  });
}

export function syncBackBizHawkPreferences(
  snapshot: BizHawkPrefSnapshot,
): Effect.Effect<void, BizHawkError> {
  return Effect.gen(function* () {
    const maybeUpdated = yield* readJsonObjectFile(snapshot.attemptConfigPath);
    if (Option.isNone(maybeUpdated)) {
      return yield* new BizHawkError({
        message: `Attempt BizHawk config missing on exit: ${snapshot.attemptConfigPath}`,
      });
    }

    const updated = maybeUpdated.value;
    const paths = clonePathEntries(updated);
    for (const backup of snapshot.overriddenPaths) {
      const idx = paths.findIndex((p) => p.System === backup.system && p.Type === backup.type);
      if (backup.originalPath === null) {
        if (idx >= 0) paths.splice(idx, 1);
      } else if (idx >= 0 && paths[idx]) {
        paths[idx].Path = backup.originalPath;
      } else {
        paths.push({ System: backup.system, Type: backup.type, Path: backup.originalPath });
      }
    }

    const sanitized = withPathEntries(updated, paths);
    for (const entry of snapshot.preservedKeys) {
      if (entry.existed) sanitized[entry.key] = entry.value;
      else delete sanitized[entry.key];
    }

    if (snapshot.checkpointSyncBackup) {
      const backup = snapshot.checkpointSyncBackup;
      const updatedSyncOpt = decodeRecordOption(sanitized["CoreSyncSettings"]);
      if (Option.isSome(updatedSyncOpt)) {
        const currentEntry = updatedSyncOpt.value[backup.coreKey];
        if (jsonValuesEqual(currentEntry, backup.appliedEntry)) {
          const nextSync = { ...updatedSyncOpt.value };
          if (backup.hadOriginalEntry) {
            nextSync[backup.coreKey] = backup.originalEntry;
          } else {
            delete nextSync[backup.coreKey];
          }
          if (!backup.hadCoreSyncSettings && Object.keys(nextSync).length === 0) {
            delete sanitized["CoreSyncSettings"];
          } else {
            sanitized["CoreSyncSettings"] = nextSync;
          }
        }
      }
    }

    return yield* writeJsonAtomic(snapshot.prefsPath, sanitized);
  });
}

function buildBridgeConfigLua(
  restoreCheckpointPath: string | null,
  memoryProfile: BizHawkMemoryProfile | null,
  profileFile: string | null,
  overlayFile: string | null,
  spriteDir: string | null,
): string {
  const restoreLiteral = restoreCheckpointPath
    ? JSON.stringify(restoreCheckpointPath.replaceAll("\\", "/"))
    : "nil";
  const profileLiteral = memoryProfile ? JSON.stringify(memoryProfile) : "nil";
  const profileFileLiteral = profileFile ? JSON.stringify(profileFile) : "nil";
  const overlayFileLiteral = overlayFile ? JSON.stringify(overlayFile) : "nil";
  const spriteDirLiteral = spriteDir ? JSON.stringify(spriteDir.replaceAll("\\", "/")) : "nil";
  return `return { restorePath = ${restoreLiteral}, profile = ${profileLiteral}, profileFile = ${profileFileLiteral}, overlayFile = ${overlayFileLiteral}, spriteDir = ${spriteDirLiteral}, epochFile = "bridge-epoch.txt" }\n`;
}

export type PersistedSteadyRepelMode = "off" | "on" | "pending_clear";

export interface CheckpointSaveOptions {
  readonly kind?: CheckpointKind;
  readonly reason?: CheckpointReason;
  readonly label?: string | null;
}

interface CheckpointSavedInfo {
  readonly checkpointPath: string;
  readonly sizeBytes: number;
  readonly atMs: number;
  readonly frame: number;
  readonly kind: CheckpointKind;
  readonly reason: CheckpointReason;
  readonly label: string | null;
  readonly eventSeq: number;
}

export interface BizHawkLaunchOptions {
  readonly bizhawkExePath: string;
  readonly dataDir: string;
  readonly challengeId: string;
  readonly attemptId: string;
  readonly attemptDir: string;
  readonly romPath: string;
  readonly restoreCheckpointPath: string | null;
  readonly memoryProfile?: BizHawkMemoryProfile | null;
  readonly capabilities?: SessionCapabilities;
  readonly initialSteadyRepelMode?: PersistedSteadyRepelMode;
  readonly headlessMute?: boolean;
  readonly onStatusChange: (status: LiveSessionStatus) => void;
  readonly captureCheckpointEventSeq?: () => Promise<number>;
  readonly onCheckpointSaveQueued?: (finalizePromise: Promise<void>) => void;
  readonly onCheckpointSaved: (info: CheckpointSavedInfo) => Promise<void>;
  readonly onRamSnapshot?: (snapshot: BizHawkRamSnapshot) => void;
  readonly onPcBoxesDelta?: (delta: BizHawkPcBoxesDelta) => void;
  readonly onBridgeEvent?: (event: BizHawkBridgeDiagnosticEvent) => void;
}

export function createIdleSessionStatus(): LiveSessionStatus {
  return {
    state: "idle",
    challengeId: null,
    attemptId: null,
    backend: null,
    memoryProfile: null,
    capabilities: EMPTY_SESSION_CAPABILITIES,
    frameCount: 0,
    emulatorGameName: null,
    connectedAtMs: null,
    lastHeartbeatMs: null,
    lastCheckpointPath: null,
    lastCheckpointAtMs: null,
    lastCheckpointKind: null,
    lastCheckpointLabel: null,
    lastRewind: null,
    restoreFailed: false,
    errorMessage: null,
    steadyRepel: {
      enabled: false,
      pending: false,
      reason: null,
    },
  };
}

type PendingReply =
  | {
      readonly kind: "region";
      readonly region: SafeRamRegionName;
      readonly op: "read" | "write";
      readonly resolve: (result: SafeRamRegionReadResult) => void;
      readonly reject: (err: SafeRamError) => void;
    }
  | {
      readonly kind: "steady_repel";
      readonly resolve: (status: SteadyRepelStatus) => void;
      readonly reject: (err: BizHawkError) => void;
    }
  | {
      readonly kind: "checkpoint_save";
      readonly path: string;
      readonly cpKind: CheckpointKind;
      readonly reason: CheckpointReason;
      readonly label: string | null;
      readonly resolve: (finalize: Promise<string>) => void;
      readonly reject: (err: CheckpointError | BizHawkError) => void;
    }
  | {
      readonly kind: "checkpoint_load";
      readonly path: string;
      readonly cpKind: CheckpointKind | null;
      readonly label: string | null;
      readonly createdAtMs: number | null;
      readonly onLoadedSync?: () => void;
      readonly resolve: (result: { readonly frame: number; readonly atMs: number }) => void;
      readonly reject: (err: CheckpointError | BizHawkError) => void;
    };

// BizHawk consumes one frame per socket read. Never queue a backlog ahead of timed commands.
export class OverlayOutbox {
  latest: string | null = null;
  #sent: string | null = null;
  #ready = false;

  reset(): void {
    this.#sent = null;
    this.#ready = false;
  }

  ready(): void {
    this.#ready = true;
  }

  take(): string | null {
    if (!this.#ready || this.latest === null || this.latest === this.#sent) return null;
    this.#ready = false;
    this.#sent = this.latest;
    return this.latest;
  }
}

export class BizHawkSession implements SafeRamRegionClient {
  readonly #options: BizHawkLaunchOptions;
  #server: Server | null = null;
  #socket: Socket | null = null;
  #child: ChildProcess | null = null;
  #prefSnapshot: BizHawkPrefSnapshot | null = null;
  #frameParser = new BizHawkFrameParser();
  #luaConsoleHidden = false;
  #hideConsoleTimer: NodeJS.Timeout | null = null;
  #prefsSyncPromise: Promise<string | null> | null = null;
  #exitedPromise: Promise<void> = Promise.resolve();
  #resolveExited: (() => void) | null = null;
  #isClosing = false;
  #checkpointLoaded = false;
  #profileLoadError: string | null = null;
  #lastLivenessEmitMs = 0;
  #status: LiveSessionStatus;
  #steadyRepelSyncMode: PersistedSteadyRepelMode;
  readonly #overlay = new OverlayOutbox();
  #reqSeq = 0;
  readonly #pendingReplies = new Map<string, PendingReply>();

  constructor(options: BizHawkLaunchOptions) {
    this.#options = options;
    const capabilities = options.capabilities ?? EMPTY_SESSION_CAPABILITIES;
    const initialMode: PersistedSteadyRepelMode = capabilities.steadyRepel
      ? (options.initialSteadyRepelMode ?? "off")
      : "off";
    this.#steadyRepelSyncMode = initialMode;
    this.#status = {
      ...createIdleSessionStatus(),
      state: "launching",
      challengeId: options.challengeId,
      attemptId: options.attemptId,
      backend: "bizhawk",
      memoryProfile: options.memoryProfile ?? null,
      capabilities,
      lastCheckpointPath: options.restoreCheckpointPath,
      steadyRepel: {
        enabled: initialMode === "on",
        pending: initialMode !== "off",
        reason: null,
      },
    };
  }

  get status(): LiveSessionStatus {
    return this.#status;
  }

  isCheckpointBusy(): boolean {
    for (const pending of this.#pendingReplies.values()) {
      if (pending.kind === "checkpoint_save" || pending.kind === "checkpoint_load") return true;
    }
    return false;
  }

  requestResync(): void {
    this.#sendCommand("RESYNC");
  }

  #flushOverlay(): void {
    if (this.#isClosing || this.#pendingReplies.size > 0 || !this.#socket?.writable) return;
    const command = this.#overlay.take();
    if (command !== null) this.#sendCommand(command);
  }

  setOverlayCommand(command: string): void {
    this.#overlay.latest = command;
    this.#flushOverlay();
  }

  #sendTimedReply<A, E>(options: {
    readonly reqId: string;
    readonly timeoutMs: number;
    readonly createPending: (
      resolve: (value: A) => void,
      reject: (error: E) => void,
    ) => PendingReply;
    readonly command: string;
    readonly onSendError: (err: unknown) => E;
    readonly onTimeout: () => E;
  }): Promise<A> {
    return Effect.runPromise(
      awaitTimedBridgeReply<A, E>({
        timeoutMs: options.timeoutMs,
        register: (resolve, reject) => {
          this.#pendingReplies.set(options.reqId, options.createPending(resolve, reject));
          return () => {
            this.#pendingReplies.delete(options.reqId);
          };
        },
        send: () => {
          this.#sendCommand(options.command);
        },
        onSendError: options.onSendError,
        onTimeout: options.onTimeout,
      }),
    );
  }

  #sendRegionRequest(
    region: SafeRamRegionName,
    op: "read" | "write",
    buildCommand: (reqId: string) => string,
  ): Promise<SafeRamRegionReadResult> {
    if (!this.#socket || this.#socket.destroyed || this.#status.state !== "connected") {
      return Promise.reject(
        new SafeRamError("pre_write_rejected", "BizHawk bridge is not connected."),
      );
    }
    const reqId = `reg_${++this.#reqSeq}`;
    const label = formatSafeRamRegionLabel(region);
    let command: string;
    try {
      command = buildCommand(reqId);
    } catch (err) {
      return Promise.reject(
        err instanceof SafeRamError
          ? err
          : new SafeRamError("pre_write_rejected", formatUnknownError(err), { cause: err }),
      );
    }
    return this.#sendTimedReply<SafeRamRegionReadResult, SafeRamError>({
      reqId,
      timeoutMs: 6_000,
      createPending: (resolve, reject) => ({ kind: "region", region, op, resolve, reject }),
      command,
      onSendError: (err) =>
        new SafeRamError("pre_write_rejected", formatUnknownError(err), { cause: err }),
      onTimeout: () =>
        new SafeRamError(
          op === "write" ? "uncertain_write" : "pre_write_rejected",
          op === "write"
            ? `${label} write timed out (emulator may be paused); outcome unknown, unpause and refresh before retrying.`
            : `${label} read timed out waiting for BizHawk (make sure emulation is not paused).`,
        ),
    });
  }

  readRegion(region: SafeRamRegionName): Promise<SafeRamRegionReadResult> {
    return this.#sendRegionRequest(region, "read", (reqId) =>
      serializeRegionReadCommand(reqId, region),
    );
  }

  writeRegion(params: SafeRamWriteParams): Promise<SafeRamRegionReadResult> {
    return this.#sendRegionRequest(params.region, "write", (reqId) =>
      serializeRegionWriteCommand(reqId, params),
    );
  }

  setSteadyRepel(enabled: boolean): Promise<SteadyRepelStatus> {
    if (!this.#status.capabilities.steadyRepel) {
      return Promise.reject(
        new CapabilityUnsupportedError({
          capability: "steadyRepel",
          message: "Steady Repel is unavailable for this ROM.",
        }),
      );
    }
    if (!this.#socket || this.#socket.destroyed || this.#status.state !== "connected") {
      return Promise.reject(new SessionNotConnectedError("BizHawk bridge is not connected."));
    }
    this.#steadyRepelSyncMode = enabled ? "on" : "pending_clear";
    const reqId = `repel_${++this.#reqSeq}`;
    return this.#sendTimedReply<SteadyRepelStatus, BizHawkError>({
      reqId,
      timeoutMs: 6_000,
      createPending: (resolve, reject) => ({ kind: "steady_repel", resolve, reject }),
      command: serializeSetSteadyRepelCommand(reqId, enabled),
      onSendError: (err) =>
        new BizHawkError({
          code: "bridge_error",
          message: formatUnknownError(err),
          cause: err,
        }),
      onTimeout: () =>
        new BizHawkError({
          code: "timeout",
          message:
            "Timed out waiting for BizHawk to update Steady Repel (make sure emulation is not paused).",
        }),
    });
  }

  #emit(patch: Partial<LiveSessionStatus>): void {
    this.#status = { ...this.#status, ...patch };
    this.#lastLivenessEmitMs = Date.now();
    this.#options.onStatusChange(this.#status);
  }

  #emitConnectedLiveness(frame: number, now: number): void {
    const wasConnected = this.#status.state === "connected";
    const patch: Partial<LiveSessionStatus> = {
      state: "connected",
      frameCount: frame,
      connectedAtMs: this.#status.connectedAtMs ?? now,
      lastHeartbeatMs: now,
    };
    this.#status = { ...this.#status, ...patch };
    if (!wasConnected) this.#overlay.ready();
    if (!wasConnected || now - this.#lastLivenessEmitMs >= 1000) {
      this.#lastLivenessEmitMs = now;
      this.#options.onStatusChange(this.#status);
    }
  }

  async start(): Promise<void> {
    const exeInfo = await stat(this.#options.bizhawkExePath).catch(() => null);
    if (!exeInfo?.isFile()) {
      throw new BizHawkError({
        code: "exe_not_found",
        message: `BizHawk executable not found at: ${this.#options.bizhawkExePath}`,
      });
    }

    const prefSnapshot = await Effect.runPromise(
      prepareAttemptBizHawkConfig(
        this.#options.bizhawkExePath,
        this.#options.dataDir,
        this.#options.attemptDir,
        this.#options.headlessMute ?? false,
        this.#options.restoreCheckpointPath,
      ),
    );
    this.#prefSnapshot = prefSnapshot;

    const configLuaPath = join(this.#options.attemptDir, "bridge-config.lua");
    const bridgeLuaPath = join(this.#options.attemptDir, "lockin-bridge.lua");
    const overlayLuaPath = join(this.#options.attemptDir, "bridge-overlay.lua");
    const profileLuaPath = join(this.#options.attemptDir, "bridge-profile.lua");
    const activeProfileId = this.#options.memoryProfile ?? null;
    const profileLua = activeProfileId ? BIZHAWK_BRIDGE_PROFILES[activeProfileId].luaSource : null;
    const profileFileName = profileLua ? "bridge-profile.lua" : null;
    const overlayFileName = "bridge-overlay.lua";
    // BizHawk can restart Lua without restarting the emulator when a movie begins.
    await writeFile(join(this.#options.attemptDir, "bridge-epoch.txt"), "", "utf8");
    await writeFile(
      configLuaPath,
      buildBridgeConfigLua(
        this.#options.restoreCheckpointPath,
        activeProfileId,
        profileFileName,
        overlayFileName,
        join(this.#options.dataDir, "sprite-cache"),
      ),
      "utf8",
    );
    await writeFile(bridgeLuaPath, bridgeCoreLua, "utf8");
    await writeFile(overlayLuaPath, bridgeOverlayLua, "utf8");
    if (profileLua) {
      await writeFile(profileLuaPath, profileLua, "utf8");
    } else {
      await rm(profileLuaPath, { force: true });
    }

    const port = await this.#startTcpServer();
    this.#emit({ state: "launching" });

    this.#exitedPromise = new Promise<void>((resolvePromise) => {
      this.#resolveExited = resolvePromise;
    });

    const args = [
      `--config=${prefSnapshot.attemptConfigPath}`,
      "--socket_ip=127.0.0.1",
      `--socket_port=${port}`,
      `--lua=${bridgeLuaPath}`,
      this.#options.romPath,
    ];

    const child = spawn(this.#options.bizhawkExePath, args, {
      cwd: dirname(this.#options.bizhawkExePath),
      stdio: "ignore",
    });
    this.#child = child;

    child.once("error", (error) => {
      this.#child = null;
      this.#rejectPending(
        new BizHawkError({
          code: "process_error",
          message: `BizHawk process error: ${error.message}`,
          cause: error,
        }),
      );
      this.#cleanupNetworkAndTimers();
      this.#markExited();
      this.#emit({
        ...createIdleSessionStatus(),
        state: "error",
        errorMessage: `BizHawk failed to launch: ${error.message}`,
      });
    });

    child.once("exit", (code, signal) => {
      const wasClosing = this.#isClosing;
      const prevRestoreFailed = this.#status.restoreFailed;
      const prevErrorMessage = this.#status.errorMessage;
      this.#child = null;
      this.#rejectPending(
        new BizHawkError({
          code: "exited",
          message: "BizHawk exited before checkpoint completed.",
        }),
      );
      this.#cleanupNetworkAndTimers();
      this.#markExited();

      const crashed = !wasClosing && ((code !== null && code !== 0) || signal !== null);
      const exitDetail =
        code !== null
          ? `0x${(code >>> 0).toString(16).toUpperCase()}`
          : (signal ?? "unknown signal");
      const crashMessage = crashed
        ? prevRestoreFailed && prevErrorMessage
          ? `BizHawk crashed (${exitDetail}) after checkpoint restore failed. ${prevErrorMessage}`
          : this.#options.restoreCheckpointPath && !this.#checkpointLoaded
            ? `BizHawk crashed (${exitDetail}) while restoring the saved checkpoint. Its core sync settings may not match the state snapshot.`
            : `BizHawk exited unexpectedly (${exitDetail}).`
        : null;

      void this.#persistUserPreferences()
        .then((syncErr) => {
          if (crashMessage) {
            this.#emit({
              ...createIdleSessionStatus(),
              state: "error",
              errorMessage: crashMessage,
            });
          } else if (syncErr) {
            this.#emit({
              ...createIdleSessionStatus(),
              errorMessage: `BizHawk closed, but saving preferences failed: ${syncErr}`,
            });
          } else {
            this.#emit(createIdleSessionStatus());
          }
        })
        .catch(() => {
          this.#emit(
            crashMessage
              ? { ...createIdleSessionStatus(), state: "error", errorMessage: crashMessage }
              : createIdleSessionStatus(),
          );
        });
    });
  }

  #assertReadyForCheckpoint(requireRestoreOk: boolean, disconnectedMessage: string): void {
    if (!this.#socket || this.#socket.destroyed || this.#status.state !== "connected") {
      throw new SessionNotConnectedError(disconnectedMessage);
    }
    if (requireRestoreOk && this.#status.restoreFailed) {
      throw new CheckpointError({
        code: "restore_failed",
        message:
          "Checkpoint restore failed on startup. Refusing to overwrite progress; close without saving first.",
      });
    }
    if (this.isCheckpointBusy()) {
      throw new CheckpointError({
        code: "busy",
        message: "A checkpoint operation is already in progress.",
      });
    }
  }

  async saveCheckpoint(options?: CheckpointSaveOptions): Promise<string> {
    this.#assertReadyForCheckpoint(true, "BizHawk bridge is not connected.");

    const kind: CheckpointKind = options?.kind ?? "manual";
    const reason: CheckpointReason = options?.reason ?? (kind === "auto" ? "periodic" : "manual");
    const label = options?.label ?? (kind === "auto" ? "Periodic" : "Manual");
    const prefix = kind === "auto" ? "auto" : "cp";
    const checkpointsDir = join(this.#options.attemptDir, "checkpoints");
    await mkdir(checkpointsDir, { recursive: true });

    this.#assertReadyForCheckpoint(true, "BizHawk disconnected before save command was sent.");

    const seq = ++this.#reqSeq;
    const reqId = `save_${seq}`;
    const targetPath = join(checkpointsDir, `${prefix}-${Date.now()}-${seq}.state`).replaceAll(
      "\\",
      "/",
    );
    // Use a 9s Lua deadline strictly under the 10s Node timeout so paused queued commands expire safely.
    const deadlineSec = Math.floor(Date.now() / 1000) + 9;

    const pendingSave = await this.#sendTimedReply<
      { readonly finalize: Promise<string> },
      CheckpointError | BizHawkError
    >({
      reqId,
      timeoutMs: 10_000,
      createPending: (resolve, reject) => ({
        kind: "checkpoint_save",
        path: targetPath,
        cpKind: kind,
        reason,
        label,
        resolve: (finalize) => resolve({ finalize }),
        reject,
      }),
      command: `SAVE:${reqId}|${deadlineSec}|${targetPath}`,
      onSendError: (err) =>
        new CheckpointError({
          code: "save_failed",
          message: formatUnknownError(err),
          cause: err,
        }),
      onTimeout: () =>
        new CheckpointError({
          code: "save_failed",
          message:
            "Checkpoint save timed out waiting for BizHawk (make sure emulation is not paused).",
        }),
    });
    return pendingSave.finalize;
  }

  async loadCheckpoint(
    checkpointPath: string,
    metadata?: {
      readonly kind?: CheckpointKind | null;
      readonly label?: string | null;
      readonly createdAtMs?: number | null;
      readonly onLoadedSync?: () => void;
    },
  ): Promise<{ readonly frame: number; readonly atMs: number }> {
    this.#assertReadyForCheckpoint(false, "BizHawk bridge is not connected.");
    const info = await stat(checkpointPath).catch(() => null);
    if (!info?.isFile() || info.size === 0) {
      throw new CheckpointError({
        code: "missing_file",
        message: "Checkpoint file is missing or empty.",
      });
    }
    this.#assertReadyForCheckpoint(false, "BizHawk disconnected before load command was sent.");

    const reqId = `load_${++this.#reqSeq}`;
    const normalizedPath = checkpointPath.replaceAll("\\", "/");
    const deadlineSec = Math.floor(Date.now() / 1000) + 9;

    return this.#sendTimedReply<
      { readonly frame: number; readonly atMs: number },
      CheckpointError | BizHawkError
    >({
      reqId,
      timeoutMs: 10_000,
      createPending: (resolve, reject) => ({
        kind: "checkpoint_load",
        path: normalizedPath,
        cpKind: metadata?.kind ?? null,
        label: metadata?.label ?? null,
        createdAtMs: metadata?.createdAtMs ?? null,
        ...(metadata?.onLoadedSync ? { onLoadedSync: metadata.onLoadedSync } : {}),
        resolve,
        reject,
      }),
      command: `LOAD:${reqId}|${deadlineSec}|${normalizedPath}`,
      onSendError: (err) =>
        new CheckpointError({
          code: "restore_failed",
          message: formatUnknownError(err),
          cause: err,
        }),
      onTimeout: () => {
        const timeoutMessage =
          "Checkpoint load timed out waiting for BizHawk (make sure emulation is not paused).";
        this.#emit({ restoreFailed: true, errorMessage: timeoutMessage });
        return new CheckpointError({ code: "restore_failed", message: timeoutMessage });
      },
    });
  }

  async close(saveBeforeClose = false): Promise<void> {
    if (saveBeforeClose) {
      await this.saveCheckpoint({ kind: "manual", reason: "close", label: "Save & Close" });
    }

    const child = this.#child;
    if (!child) {
      this.#cleanupNetworkAndTimers();
      await this.#persistUserPreferences();
      this.#emit(createIdleSessionStatus());
      return;
    }

    this.#isClosing = true;

    // WM_CLOSE triggers BizHawk's FormClosing -> SaveConfig() path; Lua client.exit() is fallback.
    // Only flush Save RAM when saving before close so Close Without Saving does not persist uncheckpointed saves.
    if (saveBeforeClose && this.#socket && !this.#socket.destroyed) {
      this.#sendCommand("FLUSH");
    }

    const pid = child.pid;
    const sentWmClose =
      pid !== undefined && pid > 0
        ? await Effect.runPromise(closeMainWindowGracefully(pid))
        : false;
    const closeCmd = saveBeforeClose ? "CLOSE" : "CLOSE_NO_SAVE";

    if (!sentWmClose && this.#socket && !this.#socket.destroyed) {
      this.#sendCommand(closeCmd);
    }

    const fallbackLuaTimer = setTimeout(() => {
      if (this.#child && this.#socket && !this.#socket.destroyed) {
        this.#sendCommand(closeCmd);
      }
    }, 2500);

    const killTimer = setTimeout(() => {
      if (this.#child) {
        this.#child.kill();
      }
    }, 6000);

    await this.#exitedPromise;
    clearTimeout(fallbackLuaTimer);
    clearTimeout(killTimer);
    this.#cleanupNetworkAndTimers();
    const syncErr = await this.#persistUserPreferences();
    if (syncErr) {
      throw new BizHawkError({
        code: "preferences_sync_failed",
        message: `BizHawk closed, but saving preferences failed: ${syncErr}`,
      });
    }
  }

  #markExited(): void {
    if (this.#resolveExited) {
      const resolve = this.#resolveExited;
      this.#resolveExited = null;
      resolve();
    }
  }

  #persistUserPreferences(): Promise<string | null> {
    if (this.#prefsSyncPromise) {
      return this.#prefsSyncPromise;
    }
    if (!this.#prefSnapshot) return Promise.resolve(null);
    const snapshot = this.#prefSnapshot;
    this.#prefsSyncPromise = Effect.runPromise(
      syncBackBizHawkPreferences(snapshot).pipe(
        Effect.as<string | null>(null),
        Effect.catch((err) => Effect.succeed<string | null>(err.message)),
      ),
    );
    return this.#prefsSyncPromise;
  }

  #hideLuaConsole(): void {
    const pid = this.#child?.pid;
    if (pid === undefined || pid <= 0 || this.#luaConsoleHidden) return;
    this.#luaConsoleHidden = true;
    void Effect.runPromise(hideOwnedWindowByTitle(pid, "Lua Console")).then((hidden) => {
      if (!hidden && this.#child?.pid === pid) {
        this.#hideConsoleTimer = setTimeout(() => {
          this.#hideConsoleTimer = null;
          if (this.#child?.pid === pid) {
            void Effect.runPromise(hideOwnedWindowByTitle(pid, "Lua Console"));
          }
        }, 400);
      }
    });
  }

  #sendCommand(command: string): void {
    const socket = this.#socket;
    if (!socket || socket.destroyed) return;
    const byteLength = Buffer.byteLength(command, "utf8");
    socket.write(`${byteLength} ${command}`);
    if (command === "RESYNC") {
      this.#options.onBridgeEvent?.({ kind: "lifecycle", event: "resync_sent" });
    }
  }

  #startTcpServer(): Promise<number> {
    return new Promise((resolvePromise, rejectPromise) => {
      const server = createServer((socket) => {
        if (this.#socket && !this.#socket.destroyed) {
          this.#socket.destroy();
        }
        this.#overlay.reset();
        this.#socket = socket;
        this.#frameParser.reset();
        socket.on("data", (chunk: Buffer) => {
          if (this.#socket === socket) this.#handleIncomingData(chunk);
        });
        const handleDrop = () => {
          if (this.#socket !== socket) return;
          this.#socket = null;
          this.#overlay.reset();
          this.#rejectPending(
            new BizHawkError({
              code: "bridge_error",
              message: "BizHawk bridge socket disconnected.",
            }),
          );
          if (this.#child && !this.#isClosing) {
            this.#options.onBridgeEvent?.({ kind: "lifecycle", event: "bridge_disconnected" });
            this.#emit({
              state: "disconnected",
              errorMessage: "Lost Lua bridge connection to BizHawk.",
            });
          }
        };
        socket.on("error", handleDrop);
        socket.on("close", handleDrop);
      });

      this.#server = server;
      server.once("error", rejectPromise);
      server.listen(0, "127.0.0.1", () => {
        const address = server.address();
        if (address === null || typeof address === "string") {
          rejectPromise(new Error("Failed to bind localhost TCP bridge port."));
          return;
        }
        resolvePromise(address.port);
      });
    });
  }

  #handleIncomingData(chunk: Buffer): void {
    const { messages, overflow, protocolError, droppedFrames } = this.#frameParser.push(chunk);
    for (const msg of messages) {
      this.#handleMessage(msg);
    }
    this.#flushOverlay();
    if (overflow) {
      const reason = protocolError ?? "Bridge received an oversized frame; resync requested.";
      this.#options.onBridgeEvent?.({
        kind: "parser_drop",
        overflow: true,
        droppedFrames: Math.max(1, droppedFrames),
        reason,
      });
      this.#sendCommand("RESYNC");
      this.#emit({ errorMessage: reason });
    } else if (protocolError) {
      this.#options.onBridgeEvent?.({
        kind: "parser_drop",
        overflow: false,
        droppedFrames: Math.max(1, droppedFrames),
        reason: protocolError,
      });
      this.#sendCommand("RESYNC");
      this.#emit({ errorMessage: protocolError });
    } else if (droppedFrames > 0) {
      this.#options.onBridgeEvent?.({
        kind: "parser_drop",
        overflow: false,
        droppedFrames,
        reason: "Dropped malformed frame from BizHawk bridge.",
      });
    }
  }

  #handleMessage(msg: BizHawkBridgeMessage): void {
    const now = Date.now();
    switch (msg.type) {
      case "hello": {
        this.#hideLuaConsole();
        this.#options.onBridgeEvent?.({
          kind: "lifecycle",
          event: "bridge_hello",
          frame: msg.frame,
          detail: sanitizeSystemId(msg.system),
        });
        this.#overlay.reset();
        this.#emit({
          state: "connected",
          frameCount: msg.frame,
          emulatorGameName: msg.game,
          connectedAtMs: this.#status.connectedAtMs ?? now,
          lastHeartbeatMs: now,
          errorMessage: this.#status.restoreFailed
            ? this.#status.errorMessage
            : this.#profileLoadError,
        });
        if (this.#steadyRepelSyncMode !== "off" && this.#status.capabilities.steadyRepel) {
          const syncReqId = `repel_sync_${++this.#reqSeq}`;
          this.#sendCommand(
            serializeSetSteadyRepelCommand(syncReqId, this.#steadyRepelSyncMode === "on"),
          );
        }
        this.#overlay.ready();
        return;
      }
      case "overlay_ready": {
        this.#overlay.ready();
        return;
      }
      case "heartbeat": {
        this.#emitConnectedLiveness(msg.frame, now);
        return;
      }
      case "checkpoint_saved": {
        const pending = this.#pendingReplies.get(msg.reqId);
        if (!pending || pending.kind !== "checkpoint_save" || pending.path !== msg.path) return;
        this.#pendingReplies.delete(msg.reqId);
        const eventSeqPromise = this.#options.captureCheckpointEventSeq
          ? this.#options.captureCheckpointEventSeq()
          : Promise.resolve(0);
        const finalizePromise = this.#finalizeCheckpointSave(
          { kind: pending.cpKind, reason: pending.reason, label: pending.label },
          msg.path,
          msg.frame,
          now,
          eventSeqPromise,
        );
        this.#options.onCheckpointSaveQueued?.(
          finalizePromise.then(
            () => undefined,
            () => undefined,
          ),
        );
        pending.resolve(finalizePromise);
        return;
      }
      case "checkpoint_failed": {
        this.#options.onBridgeEvent?.({ kind: "lifecycle", event: "checkpoint_failed" });
        const pending = this.#pendingReplies.get(msg.reqId);
        if (!pending || pending.kind !== "checkpoint_save" || pending.path !== msg.path) return;
        this.#pendingReplies.delete(msg.reqId);
        pending.reject(
          new CheckpointError({
            code: "save_failed",
            message: `BizHawk failed to save checkpoint: ${msg.message}`,
          }),
        );
        if (pending.cpKind !== "auto") {
          this.#emit({ errorMessage: `Checkpoint save failed: ${msg.message}` });
        }
        return;
      }
      case "checkpoint_loaded": {
        this.#checkpointLoaded = true;
        this.#options.onBridgeEvent?.({
          kind: "lifecycle",
          event: "checkpoint_loaded",
          frame: msg.frame,
        });
        if (msg.reqId !== null) {
          const pending = this.#pendingReplies.get(msg.reqId);
          if (pending?.kind === "checkpoint_load") {
            this.#pendingReplies.delete(msg.reqId);
            this.#emit({
              frameCount: msg.frame,
              lastHeartbeatMs: now,
              lastCheckpointPath: msg.path,
              lastCheckpointAtMs: pending.createdAtMs ?? now,
              lastCheckpointKind: pending.cpKind,
              lastCheckpointLabel: pending.label,
              restoreFailed: false,
              errorMessage: this.#profileLoadError,
            });
            // Must run synchronously before subsequent frames in the same TCP chunk are processed.
            pending.onLoadedSync?.();
            pending.resolve({ frame: msg.frame, atMs: now });
          }
          return;
        }
        this.#emit({
          frameCount: msg.frame,
          lastHeartbeatMs: now,
          restoreFailed: false,
          errorMessage: this.#profileLoadError,
        });
        return;
      }
      case "checkpoint_restore_failed": {
        this.#options.onBridgeEvent?.({ kind: "lifecycle", event: "checkpoint_restore_failed" });
        if (msg.reqId !== null) {
          const pending = this.#pendingReplies.get(msg.reqId);
          if (pending?.kind === "checkpoint_load") {
            this.#pendingReplies.delete(msg.reqId);
            pending.reject(
              new CheckpointError({
                code: "restore_failed",
                message: `BizHawk failed to load checkpoint: ${msg.message}`,
              }),
            );
          }
          return;
        }
        this.#emit({
          restoreFailed: true,
          errorMessage: `Failed to restore saved checkpoint (${msg.message}). Saving is paused to avoid overwriting progress.`,
        });
        return;
      }
      case "ram_snapshot": {
        this.#emitConnectedLiveness(msg.frame, now);
        this.#options.onRamSnapshot?.(msg);
        return;
      }
      case "pc_boxes_delta": {
        this.#emitConnectedLiveness(msg.frame, now);
        this.#options.onPcBoxesDelta?.(msg);
        return;
      }
      case "region_data": {
        const pending = this.#pendingReplies.get(msg.reqId);
        if (pending?.kind !== "region") return;
        this.#pendingReplies.delete(msg.reqId);
        if (msg.region !== pending.region) {
          pending.reject(
            new SafeRamError(
              pending.op === "write" ? "uncertain_write" : "pre_write_rejected",
              `Mismatched region response: expected ${pending.region}, got ${msg.region}.`,
            ),
          );
          return;
        }
        pending.resolve({
          region: msg.region,
          epoch: msg.epoch,
          regionHash: msg.regionHash,
          auxKey: msg.auxKey,
          canEdit: msg.canEdit,
          reason: msg.reason,
          bytes: msg.dataB64 ? Buffer.from(msg.dataB64, "base64") : null,
        });
        return;
      }
      case "region_error": {
        const pending = this.#pendingReplies.get(msg.reqId);
        if (pending?.kind !== "region") return;
        this.#pendingReplies.delete(msg.reqId);
        if (msg.region !== pending.region) {
          pending.reject(
            new SafeRamError(
              pending.op === "write" ? "uncertain_write" : "pre_write_rejected",
              `Mismatched region error response: expected ${pending.region}, got ${msg.region}.`,
            ),
          );
          return;
        }
        pending.reject(new SafeRamError(msg.code, msg.message));
        return;
      }
      case "steady_repel_state": {
        const nextSteadyRepel: SteadyRepelStatus = {
          enabled: msg.enabled,
          pending: msg.pending,
          reason: msg.reason,
        };
        this.#steadyRepelSyncMode = msg.enabled ? "on" : msg.pending ? "pending_clear" : "off";
        const prev = this.#status.steadyRepel;
        if (
          prev.enabled !== nextSteadyRepel.enabled ||
          prev.pending !== nextSteadyRepel.pending ||
          prev.reason !== nextSteadyRepel.reason
        ) {
          this.#emit({ steadyRepel: nextSteadyRepel });
        }
        if (msg.reqId !== null) {
          const pending = this.#pendingReplies.get(msg.reqId);
          if (pending?.kind === "steady_repel") {
            this.#pendingReplies.delete(msg.reqId);
            pending.resolve(nextSteadyRepel);
          }
        }
        return;
      }
      case "flushed":
      case "closing": {
        this.#emit({
          frameCount: msg.frame,
          lastHeartbeatMs: now,
        });
        return;
      }
      case "error": {
        const isProfileLoadFailure =
          msg.message.startsWith("Failed loading bridge profile") ||
          msg.message.startsWith("Failed initializing bridge profile");
        if (isProfileLoadFailure) {
          this.#profileLoadError = msg.message;
          this.#steadyRepelSyncMode = "off";
        }
        this.#options.onBridgeEvent?.({
          kind: "lifecycle",
          event: "lua_error",
          detail: classifyLuaErrorCode(msg.message),
        });
        this.#rejectPending(new BizHawkError({ code: "bridge_error", message: msg.message }));
        this.#emit({
          errorMessage: msg.message,
          ...(isProfileLoadFailure
            ? {
                capabilities: EMPTY_SESSION_CAPABILITIES,
                steadyRepel: { enabled: false, pending: false, reason: null },
              }
            : {}),
        });
        return;
      }
    }
  }

  async #finalizeCheckpointSave(
    pending: {
      readonly kind: CheckpointKind;
      readonly reason: CheckpointReason;
      readonly label: string | null;
    },
    savedPath: string,
    frame: number,
    atMs: number,
    eventSeqPromise: Promise<number>,
  ): Promise<string> {
    return Effect.runPromise(
      Effect.gen({ self: this }, function* () {
        const [info, eventSeq] = yield* Effect.tryPromise({
          try: () => Promise.all([stat(savedPath), eventSeqPromise]),
          catch: (cause) =>
            new CheckpointError({
              code: "save_failed",
              message: formatUnknownError(cause),
              cause,
            }),
        });
        if (!info.isFile() || info.size === 0) {
          return yield* new CheckpointError({
            code: "missing_file",
            message: "Saved checkpoint file is missing or empty.",
          });
        }
        yield* Effect.tryPromise({
          try: () =>
            this.#options.onCheckpointSaved({
              checkpointPath: savedPath,
              sizeBytes: info.size,
              atMs,
              frame,
              kind: pending.kind,
              reason: pending.reason,
              label: pending.label,
              eventSeq,
            }),
          catch: (cause) =>
            new CheckpointError({
              code: "save_failed",
              message: formatUnknownError(cause),
              cause,
            }),
        });
        this.#options.onBridgeEvent?.({
          kind: "lifecycle",
          event: "checkpoint_saved",
          frame,
          detail: `${pending.kind}:${pending.reason}`,
        });
        this.#emit({
          frameCount: frame,
          lastHeartbeatMs: atMs,
          lastCheckpointPath: savedPath,
          lastCheckpointAtMs: atMs,
          lastCheckpointKind: pending.kind,
          lastCheckpointLabel: pending.label,
          errorMessage: null,
        });
        return savedPath;
      }).pipe(
        Effect.tapError((error) =>
          Effect.sync(() => {
            if (pending.kind !== "auto") {
              this.#emit({ errorMessage: `Failed to commit checkpoint: ${error.message}` });
            }
          }),
        ),
      ),
    );
  }

  #rejectPending(error: BizHawkError): void {
    const entries = [...this.#pendingReplies.values()];
    this.#pendingReplies.clear();
    for (const entry of entries) {
      switch (entry.kind) {
        case "region":
          entry.reject(
            new SafeRamError(
              entry.op === "write" ? "uncertain_write" : "pre_write_rejected",
              error.message,
              { cause: error },
            ),
          );
          break;
        case "steady_repel":
        case "checkpoint_save":
          entry.reject(error);
          break;
        case "checkpoint_load":
          // Once LOAD was sent, a disconnect or process error leaves the emulator's loaded timeline uncertain.
          this.#emit({
            restoreFailed: true,
            errorMessage: `Checkpoint restore outcome is uncertain (${error.message}). Retry restoring a checkpoint or close BizHawk without saving.`,
          });
          entry.reject(
            new CheckpointError({
              code: "restore_failed",
              message: `Checkpoint restore outcome is uncertain: ${error.message}`,
              cause: error,
            }),
          );
          break;
        default: {
          const exhaustive: never = entry;
          return exhaustive;
        }
      }
    }
  }

  #cleanupNetworkAndTimers(): void {
    if (this.#hideConsoleTimer) {
      clearTimeout(this.#hideConsoleTimer);
      this.#hideConsoleTimer = null;
    }
    if (this.#socket) {
      this.#socket.destroy();
      this.#socket = null;
    }
    if (this.#server) {
      this.#server.close();
      this.#server = null;
    }
  }
}
