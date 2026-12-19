import { spawn, type ChildProcess } from "node:child_process";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { createServer, type Server, type Socket } from "node:net";
import { dirname, join } from "node:path";
import {
  EMPTY_SESSION_CAPABILITIES,
  type CheckpointKind,
  type CheckpointReason,
  type LiveSessionStatus,
  type MemoryProfileId,
  type SessionCapabilities,
  type SteadyRepelStatus,
} from "@lockin/domain";
import { Duration, Effect, Option, Schema } from "effect";
import {
  applyPathOverrides,
  buildGen3BridgeProfile,
  clonePathEntries,
  decodeRecordOption,
  readCheckpointSyncSettings,
  withPathEntries,
} from "./bizhawk-config.ts";
import {
  BizHawkFrameParser,
  type BizHawkBridgeMessage,
  type BizHawkEmeraldRamSnapshot,
  type BizHawkMemoryProfile,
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
import gen3Lua from "./lua/profiles/gen3.lua?raw";
import emeraldProfileLua from "./lua/profiles/emerald.lua?raw";
import frlgProfileLua from "./lua/profiles/frlg.lua?raw";
import bpedLayout from "./lua/layouts/bped_rev0.lua?raw";
import bprdLayout from "./lua/layouts/bprd_rev0.lua?raw";
import bpgdLayout from "./lua/layouts/bpgd_rev0.lua?raw";
import iredRev0ProfileLua from "./lua/profiles/ired_rev0.lua?raw";
import cpudRev0ProfileLua from "./lua/profiles/cpud_rev0.lua?raw";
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
  BridgeEmeraldRamSnapshot,
  BridgeFrlgRamSnapshot,
  BridgeCpudRamSnapshot,
  BridgePcBoxesDelta,
  BridgeRamSnapshot,
  type BizHawkEmeraldRamSnapshot,
  type BizHawkFrlgRamSnapshot,
  type BizHawkCpudRamSnapshot,
  type BizHawkMemoryProfile,
  type BizHawkPcBoxesDelta,
  type BizHawkRamSnapshot,
  type FrameParseResult,
} from "./bridge-contracts.ts";

export { BizHawkError } from "./errors.ts";
export { readCheckpointSyncSettings, type CheckpointCoreSyncSettings } from "./bizhawk-config.ts";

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

export type BizHawkBridgeDiagnosticEvent =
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
  layout: string,
): BizHawkBridgeProfileEntry<BizHawkFrlgRamSnapshot | BizHawkEmeraldRamSnapshot> {
  return {
    ...buildGen3BridgeProfile(
      id,
      layout,
      id === "bped_rev0" ? emeraldProfileLua : frlgProfileLua,
      gen3Lua,
    ),
    estimateBattleBytes: ({ battle }) =>
      battle ? (battle.activeSlots?.length ?? 0) * 4 + (battle.enemyPartyB64?.length ?? 0) : 0,
  };
}

export const BIZHAWK_BRIDGE_PROFILES = {
  ired_rev0: {
    luaSource: iredRev0ProfileLua,
    errorPrefix: "IRED RAM probe error",
    errorCode: "ired_ram_probe_error",
    estimateBattleBytes: ({ battle }) =>
      battle
        ? ((battle.activeSlots?.length ?? 0) + battle.hp.length) * 4 +
          battle.enemyPartyB64.length +
          battle.playerPartyB64.length
        : 0,
  },
  cpud_rev0: {
    luaSource: cpudRev0ProfileLua,
    errorPrefix: "CPUD RAM probe error",
    errorCode: "cpud_ram_probe_error",
    estimateBattleBytes: (snap) =>
      snap.battle
        ? (snap.battle.activeSlots?.length ?? 0) * 4 +
          (snap.battle.enemyPartyB64?.length ?? 0) +
          (snap.battle.playerPartyB64?.length ?? 0) +
          (snap.battle.partnerPartyB64?.length ?? 0) +
          (snap.battle.enemy2PartyB64?.length ?? 0)
        : 0,
  },
  bprd_rev0: gen3Bridge("bprd_rev0", bprdLayout),
  bpgd_rev0: gen3Bridge("bpgd_rev0", bpgdLayout),
  bped_rev0: gen3Bridge("bped_rev0", bpedLayout),
} satisfies {
  readonly [Id in MemoryProfileId]: BizHawkBridgeProfileEntry<
    BizHawkRamSnapshot & { readonly profile: Id }
  >;
};

export function estimateRamSnapshotBytes(snap: BizHawkRamSnapshot): number {
  const base = 512 + (snap.partyB64?.length ?? 0);
  switch (snap.profile) {
    case "ired_rev0":
      return base + BIZHAWK_BRIDGE_PROFILES.ired_rev0.estimateBattleBytes(snap);
    case "cpud_rev0":
      return base + BIZHAWK_BRIDGE_PROFILES.cpud_rev0.estimateBattleBytes(snap);
    case "bprd_rev0":
    case "bpgd_rev0":
    case "bped_rev0":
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

const JsonObjectSchema = Schema.Record(Schema.String, Schema.Unknown);
const JsonObjectFromString = Schema.fromJsonString(JsonObjectSchema);
const decodeJsonObject = Schema.decodeUnknownEffect(JsonObjectFromString);

interface OverriddenPathBackup {
  readonly system: string;
  readonly type: string;
  readonly originalPath: string | null;
}

interface CheckpointSyncBackup {
  readonly coreKey: string;
  readonly hadCoreSyncSettings: boolean;
  readonly hadOriginalEntry: boolean;
  readonly originalEntry: unknown;
  readonly appliedEntry: Record<string, unknown>;
}

export interface BizHawkPrefSnapshot {
  readonly attemptConfigPath: string;
  readonly prefsPath: string;
  readonly overriddenPaths: readonly OverriddenPathBackup[];
  readonly mutedForSession: boolean;
  readonly hadSoundEnabled: boolean;
  readonly originalSoundEnabled: unknown;
  readonly hadRunLuaDuringTurbo: boolean;
  readonly originalRunLuaDuringTurbo: unknown;
  readonly hadSingleInstanceMode: boolean;
  readonly originalSingleInstanceMode: unknown;
  readonly hadRecentRoms: boolean;
  readonly originalRecentRoms: unknown;
  readonly hadRecentLua: boolean;
  readonly originalRecentLua: unknown;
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
        : decodeJsonObject(maybeRaw.value).pipe(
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
      const checkpointSync = yield* Effect.promise(() =>
        readCheckpointSyncSettings(restoreCheckpointPath),
      );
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

    return {
      attemptConfigPath,
      prefsPath,
      overriddenPaths,
      mutedForSession: headlessMute,
      hadSoundEnabled: "SoundEnabled" in basePrefs,
      originalSoundEnabled: basePrefs["SoundEnabled"],
      hadRunLuaDuringTurbo: "RunLuaDuringTurbo" in basePrefs,
      originalRunLuaDuringTurbo: basePrefs["RunLuaDuringTurbo"],
      hadSingleInstanceMode: "SingleInstanceMode" in basePrefs,
      originalSingleInstanceMode: basePrefs["SingleInstanceMode"],
      hadRecentRoms: "RecentRoms" in basePrefs,
      originalRecentRoms: basePrefs["RecentRoms"],
      hadRecentLua: "RecentLua" in basePrefs,
      originalRecentLua: basePrefs["RecentLua"],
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
      return yield* Effect.fail(
        new BizHawkError({
          message: `Attempt BizHawk config missing on exit: ${snapshot.attemptConfigPath}`,
        }),
      );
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

    if (snapshot.mutedForSession) {
      if (snapshot.hadSoundEnabled) {
        sanitized["SoundEnabled"] = snapshot.originalSoundEnabled;
      } else {
        delete sanitized["SoundEnabled"];
      }
    }

    if (snapshot.hadRunLuaDuringTurbo) {
      sanitized["RunLuaDuringTurbo"] = snapshot.originalRunLuaDuringTurbo;
    } else {
      delete sanitized["RunLuaDuringTurbo"];
    }

    if (snapshot.hadSingleInstanceMode) {
      sanitized["SingleInstanceMode"] = snapshot.originalSingleInstanceMode;
    } else {
      delete sanitized["SingleInstanceMode"];
    }

    if (snapshot.hadRecentRoms) {
      sanitized["RecentRoms"] = snapshot.originalRecentRoms;
    } else {
      delete sanitized["RecentRoms"];
    }

    if (snapshot.hadRecentLua) {
      sanitized["RecentLua"] = snapshot.originalRecentLua;
    } else {
      delete sanitized["RecentLua"];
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
): string {
  const restoreLiteral = restoreCheckpointPath
    ? JSON.stringify(restoreCheckpointPath.replaceAll("\\", "/"))
    : "nil";
  const profileLiteral = memoryProfile ? JSON.stringify(memoryProfile) : "nil";
  const profileFileLiteral = profileFile ? JSON.stringify(profileFile) : "nil";
  return `return { restorePath = ${restoreLiteral}, profile = ${profileLiteral}, profileFile = ${profileFileLiteral}, epochFile = "bridge-epoch.txt" }\n`;
}

export type PersistedSteadyRepelMode = "off" | "on" | "pending_clear";

export interface CheckpointSaveOptions {
  readonly kind?: CheckpointKind;
  readonly reason?: CheckpointReason;
  readonly label?: string | null;
}

export interface CheckpointSavedInfo {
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
  #regionReqSeq = 0;
  #steadyRepelReqSeq = 0;
  #checkpointSeq = 0;
  readonly #pendingRegionReqs = new Map<
    string,
    {
      readonly region: SafeRamRegionName;
      readonly kind: "read" | "write";
      readonly resolve: (result: SafeRamRegionReadResult) => void;
      readonly reject: (err: SafeRamError) => void;
    }
  >();
  readonly #pendingSteadyRepelReqs = new Map<
    string,
    {
      readonly resolve: (status: SteadyRepelStatus) => void;
      readonly reject: (err: BizHawkError) => void;
    }
  >();
  #pendingCheckpoint: {
    readonly reqId: string;
    readonly path: string;
    readonly kind: CheckpointKind;
    readonly reason: CheckpointReason;
    readonly label: string | null;
    readonly resolve: (finalizePromise: Promise<string>) => void;
    readonly reject: (err: CheckpointError | BizHawkError) => void;
  } | null = null;
  #pendingLoad: {
    readonly reqId: string;
    readonly path: string;
    readonly kind: CheckpointKind | null;
    readonly label: string | null;
    readonly createdAtMs: number | null;
    readonly onLoadedSync?: () => void;
    readonly resolve: (result: { readonly frame: number; readonly atMs: number }) => void;
    readonly reject: (err: CheckpointError | BizHawkError) => void;
  } | null = null;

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
    return this.#pendingCheckpoint !== null || this.#pendingLoad !== null;
  }

  requestResync(): void {
    this.#sendCommand("RESYNC");
  }

  #sendRegionRequest(
    region: SafeRamRegionName,
    kind: "read" | "write",
    buildCommand: (reqId: string) => string,
  ): Promise<SafeRamRegionReadResult> {
    const socket = this.#socket;
    if (!socket || socket.destroyed || this.#status.state !== "connected") {
      return Promise.reject(
        new SafeRamError("pre_write_rejected", "BizHawk bridge is not connected."),
      );
    }
    const reqId = `reg_${++this.#regionReqSeq}`;
    const label = formatSafeRamRegionLabel(region);
    return Effect.runPromise(
      awaitTimedBridgeReply<SafeRamRegionReadResult, SafeRamError>({
        timeoutMs: 6_000,
        register: (resolve, reject) => {
          this.#pendingRegionReqs.set(reqId, { region, kind, resolve, reject });
          return () => {
            this.#pendingRegionReqs.delete(reqId);
          };
        },
        send: () => {
          this.#sendCommand(buildCommand(reqId));
        },
        onSendError: (err) =>
          new SafeRamError("pre_write_rejected", formatUnknownError(err), { cause: err }),
        onTimeout: () =>
          new SafeRamError(
            kind === "write" ? "uncertain_write" : "pre_write_rejected",
            kind === "write"
              ? `${label} write timed out (emulator may be paused); outcome unknown, unpause and refresh before retrying.`
              : `${label} read timed out waiting for BizHawk (make sure emulation is not paused).`,
          ),
      }),
    );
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
    const socket = this.#socket;
    if (!socket || socket.destroyed || this.#status.state !== "connected") {
      return Promise.reject(new SessionNotConnectedError("BizHawk bridge is not connected."));
    }
    this.#steadyRepelSyncMode = enabled ? "on" : "pending_clear";
    const reqId = `repel_${++this.#steadyRepelReqSeq}`;
    return Effect.runPromise(
      awaitTimedBridgeReply<SteadyRepelStatus, BizHawkError>({
        timeoutMs: 6_000,
        register: (resolve, reject) => {
          this.#pendingSteadyRepelReqs.set(reqId, { resolve, reject });
          return () => {
            this.#pendingSteadyRepelReqs.delete(reqId);
          };
        },
        send: () => {
          this.#sendCommand(serializeSetSteadyRepelCommand(reqId, enabled));
        },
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
      }),
    );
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
    const profileLuaPath = join(this.#options.attemptDir, "bridge-profile.lua");
    const activeProfileId = this.#options.memoryProfile ?? null;
    const profileLua = activeProfileId ? BIZHAWK_BRIDGE_PROFILES[activeProfileId].luaSource : null;
    const profileFileName = profileLua ? "bridge-profile.lua" : null;
    // BizHawk can restart Lua without restarting the emulator when a movie begins.
    await writeFile(join(this.#options.attemptDir, "bridge-epoch.txt"), "", "utf8");
    await writeFile(
      configLuaPath,
      buildBridgeConfigLua(this.#options.restoreCheckpointPath, activeProfileId, profileFileName),
      "utf8",
    );
    await writeFile(bridgeLuaPath, bridgeCoreLua, "utf8");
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
    if (this.#pendingCheckpoint || this.#pendingLoad) {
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

    const seq = ++this.#checkpointSeq;
    const reqId = `save_${seq}`;
    const targetPath = join(checkpointsDir, `${prefix}-${Date.now()}-${seq}.state`).replaceAll(
      "\\",
      "/",
    );
    // Use a 9s Lua deadline strictly under the 10s Node timeout so paused queued commands expire safely.
    const deadlineSec = Math.floor(Date.now() / 1000) + 9;

    const finalizePromise = await Effect.runPromise(
      awaitTimedBridgeReply<Promise<string>, CheckpointError | BizHawkError>({
        timeoutMs: 10_000,
        register: (resolve, reject) => {
          this.#pendingCheckpoint = {
            reqId,
            path: targetPath,
            kind,
            reason,
            label,
            resolve,
            reject,
          };
          return () => {
            if (this.#pendingCheckpoint?.reqId === reqId) {
              this.#pendingCheckpoint = null;
            }
          };
        },
        send: () => {
          this.#sendCommand(`SAVE:${reqId}|${deadlineSec}|${targetPath}`);
        },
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
      }),
    );
    return finalizePromise;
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

    const reqId = `load_${++this.#checkpointSeq}`;
    const normalizedPath = checkpointPath.replaceAll("\\", "/");
    const deadlineSec = Math.floor(Date.now() / 1000) + 9;

    return Effect.runPromise(
      awaitTimedBridgeReply<
        { readonly frame: number; readonly atMs: number },
        CheckpointError | BizHawkError
      >({
        timeoutMs: 10_000,
        register: (resolve, reject) => {
          this.#pendingLoad = {
            reqId,
            path: normalizedPath,
            kind: metadata?.kind ?? null,
            label: metadata?.label ?? null,
            createdAtMs: metadata?.createdAtMs ?? null,
            ...(metadata?.onLoadedSync ? { onLoadedSync: metadata.onLoadedSync } : {}),
            resolve,
            reject,
          };
          return () => {
            if (this.#pendingLoad?.reqId === reqId) {
              this.#pendingLoad = null;
            }
          };
        },
        send: () => {
          this.#sendCommand(`LOAD:${reqId}|${deadlineSec}|${normalizedPath}`);
        },
        onSendError: (err) =>
          new CheckpointError({
            code: "restore_failed",
            message: formatUnknownError(err),
            cause: err,
          }),
        onTimeout: () => {
          const timeoutMessage =
            "Checkpoint load timed out waiting for BizHawk (make sure emulation is not paused).";
          this.#emit({
            restoreFailed: true,
            errorMessage: timeoutMessage,
          });
          return new CheckpointError({
            code: "restore_failed",
            message: timeoutMessage,
          });
        },
      }),
    );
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
        this.#socket = socket;
        this.#frameParser.reset();
        socket.on("data", (chunk: Buffer) => {
          this.#handleIncomingData(chunk);
        });
        const handleDrop = () => {
          if (this.#socket !== socket) return;
          this.#socket = null;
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
          const syncReqId = `repel_sync_${++this.#steadyRepelReqSeq}`;
          this.#sendCommand(
            serializeSetSteadyRepelCommand(syncReqId, this.#steadyRepelSyncMode === "on"),
          );
        }
        return;
      }
      case "heartbeat": {
        this.#emitConnectedLiveness(msg.frame, now);
        return;
      }
      case "checkpoint_saved": {
        const pending = this.#pendingCheckpoint;
        if (!pending || pending.path !== msg.path || pending.reqId !== msg.reqId) {
          return;
        }
        this.#pendingCheckpoint = null;
        const eventSeqPromise = this.#options.captureCheckpointEventSeq
          ? this.#options.captureCheckpointEventSeq()
          : Promise.resolve(0);
        const finalizePromise = this.#finalizeCheckpointSave(
          pending,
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
        this.#options.onBridgeEvent?.({
          kind: "lifecycle",
          event: "checkpoint_failed",
        });
        const pending = this.#pendingCheckpoint;
        const matches =
          pending !== null && pending.path === msg.path && pending.reqId === msg.reqId;
        if (!matches) {
          // Late reply for an already timed-out save request.
          return;
        }
        const isAuto = pending.kind === "auto";
        this.#pendingCheckpoint = null;
        pending.reject(
          new CheckpointError({
            code: "save_failed",
            message: `BizHawk failed to save checkpoint: ${msg.message}`,
          }),
        );
        if (!isAuto) {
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
          const pendingLoad = this.#pendingLoad;
          if (pendingLoad && pendingLoad.reqId === msg.reqId) {
            this.#pendingLoad = null;
            this.#emit({
              frameCount: msg.frame,
              lastHeartbeatMs: now,
              lastCheckpointPath: msg.path,
              lastCheckpointAtMs: pendingLoad.createdAtMs ?? now,
              lastCheckpointKind: pendingLoad.kind,
              lastCheckpointLabel: pendingLoad.label,
              restoreFailed: false,
              errorMessage: this.#profileLoadError,
            });
            pendingLoad.onLoadedSync?.();
            pendingLoad.resolve({ frame: msg.frame, atMs: now });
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
        this.#options.onBridgeEvent?.({
          kind: "lifecycle",
          event: "checkpoint_restore_failed",
        });
        if (msg.reqId !== null) {
          const pendingLoad = this.#pendingLoad;
          if (pendingLoad && pendingLoad.reqId === msg.reqId) {
            this.#pendingLoad = null;
            pendingLoad.reject(
              new CheckpointError({
                code: "restore_failed",
                message: `BizHawk failed to load checkpoint: ${msg.message}`,
              }),
            );
          }
          // Never treat an on-demand load failure (active or late) as a startup restore failure.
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
        const pending = this.#pendingRegionReqs.get(msg.reqId);
        if (!pending) return;
        this.#pendingRegionReqs.delete(msg.reqId);
        if (msg.region !== pending.region) {
          pending.reject(
            new SafeRamError(
              pending.kind === "write" ? "uncertain_write" : "pre_write_rejected",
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
        const pending = this.#pendingRegionReqs.get(msg.reqId);
        if (!pending) return;
        this.#pendingRegionReqs.delete(msg.reqId);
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
          const pending = this.#pendingSteadyRepelReqs.get(msg.reqId);
          if (pending) {
            this.#pendingSteadyRepelReqs.delete(msg.reqId);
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
          return yield* Effect.fail(
            new CheckpointError({
              code: "missing_file",
              message: "Saved checkpoint file is missing or empty.",
            }),
          );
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
    for (const [reqId, pendingRegion] of this.#pendingRegionReqs) {
      this.#pendingRegionReqs.delete(reqId);
      pendingRegion.reject(
        new SafeRamError(
          pendingRegion.kind === "write" ? "uncertain_write" : "pre_write_rejected",
          error.message,
          { cause: error },
        ),
      );
    }
    for (const [reqId, pendingRepel] of this.#pendingSteadyRepelReqs) {
      this.#pendingSteadyRepelReqs.delete(reqId);
      pendingRepel.reject(error);
    }
    if (this.#pendingLoad) {
      const pendingLoad = this.#pendingLoad;
      this.#pendingLoad = null;
      // Once LOAD was sent, a disconnect or process error leaves the emulator's loaded timeline uncertain.
      this.#emit({
        restoreFailed: true,
        errorMessage: `Checkpoint restore outcome is uncertain (${error.message}). Retry restoring a checkpoint or close BizHawk without saving.`,
      });
      pendingLoad.reject(
        new CheckpointError({
          code: "restore_failed",
          message: `Checkpoint restore outcome is uncertain: ${error.message}`,
          cause: error,
        }),
      );
    }
    if (!this.#pendingCheckpoint) return;
    const pending = this.#pendingCheckpoint;
    this.#pendingCheckpoint = null;
    pending.reject(error);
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
