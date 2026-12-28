import { createHash, randomUUID } from "node:crypto";
import { appendFile, copyFile, mkdir, open, readFile, rm, stat, writeFile } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import { SqliteClient } from "@effect/sql-sqlite-node";
import {
  DEFAULT_RUN_RULES,
  MAX_PRESET_DECODED_BYTES,
  applyRandomizerPostOptions,
  decodeRandomizerPostOptions,
  decodeRnqsBytes,
  encodeRnqsBytes,
  extractRandomizerPostOptions,
  resolveAttemptTimeline,
  resolveAttemptTimelineAtSeq,
  resolveEffectiveAttemptEvents,
  resolveLiveLevelCapView,
  validateRandomizerSettings,
  type ApplyBagEditsInput,
  type ApplySoulLinkOverrideInput,
  type AttemptCheckpointRecord,
  type AttemptEventRecord,
  type AttemptRecord,
  type AttemptRewindNotice,
  type AttemptStatus,
  type AttemptTrackerView,
  type ChallengeWithAttempts,
  type CheckpointKind,
  type CreateChallengeInput,
  type CreateSyncRoomInput,
  type DebugPokemonRecord,
  type EditPartyPokemonInput,
  type GameSystem,
  type ImportedRnqsPreset,
  type JoinSyncRoomInput,
  type KickSyncMemberInput,
  type LevelCapOverride,
  type LiveBagState,
  type LiveGameState,
  type LiveLevelCapView,
  type LivePokemonEditorState,
  type LiveSessionStatus,
  type MemoryProfileId,
  type OverlayMode,
  type PlayerCorrectionPayload,
  type PromoteSyncRoomInput,
  type RandomizerPostOptions,
  type RandomizerPresetRecord,
  type RandomizerSettings,
  type RomIdentity,
  type RomLibraryEntry,
  type RoomPresetPayload,
  type RulePresetRecord,
  type RunRules,
  type SaveRandomizerPresetInput,
  type SaveRulePresetInput,
  type ScanRomFolderResult,
  type SetDebugPokemonIgnoredInput,
  type SoulLinkRoomSnapshot,
  type SpawnPokemonInput,
  type SpawnPokemonResult,
  type SteadyRepelStatus,
  type TimelineRewindReason,
  type ToolSettings,
  type ToolStatus,
  type UndoPokemonEditResult,
  type UpdateChallengeRulesInput,
  type UpdateRoomSetupInput,
  type UpdateSyncRulesInput,
  type VoteNextRunInput,
} from "@lockin/domain";
import { Effect, Layer, ManagedRuntime } from "effect";
import {
  AutoBattleStyleController,
  NonTransientRamEffectError,
  OneShotOverworldRamEffect,
} from "./battle-style-auto.ts";
import {
  BizHawkSession,
  createIdleSessionStatus,
  type BizHawkLaunchOptions,
  type BizHawkPcBoxesDelta,
  type BizHawkRamSnapshot,
  type CheckpointSaveOptions,
} from "./bizhawk.ts";
import {
  AutoCheckpointTracker,
  DEFAULT_AUTO_CHECKPOINT_POLICY,
  resolveAutoCheckpointPolicy,
  selectAutoCheckpointsToPrune,
  type AutoCheckpointPolicy,
} from "./checkpoints.ts";
import { LockinDb, type LockinDbService, type SyncRoomRecord } from "./db.ts";
import { DebugTraceRecorder, type DebugTraceExport } from "./debug-trace.ts";
import {
  buildProfileKnownAreas,
  createLiveAssembler,
  detectMemoryProfile,
  formatSupportedGamesForCapability,
  getAreaKeyNamespace,
  getGameBagAdapter,
  getGameBossMilestones,
  getGameRepelAdapter,
  getGameRomPatchAdapter,
  getSessionCapabilities,
  isTrackableLocationId,
  loadGameRomProfile,
  resolveProfileAreaName,
  type GameBagAdapter,
  type GameRomProfile,
} from "./game-profile.ts";
import {
  CapabilityUnsupportedError,
  CheckpointError,
  EntityNotFoundError,
  InvalidOperationError,
  RomLibraryError,
  ServiceDisposedError,
  SessionAlreadyRunningError,
  SessionNotConnectedError,
  formatUnknownError,
} from "./errors.ts";
import { prepareLiveUpdate } from "./live/publication.ts";
import { SerialWorkQueue } from "./live/serial-queue.ts";
import {
  OFF_OVERLAY_COMMAND,
  buildOverlayModel,
  serializeOverlayCommand,
  type OverlaySpriteNeed,
} from "./overlay.ts";
import type { SpriteCache } from "./sprite-cache.ts";
import { PokemonEditorController } from "./pokemon-editor-controller.ts";
import { detectJavaVersion, runRandomizer, type RandomizerPostProcessHook } from "./randomizer.ts";
import { inspectRomFile, inspectRomHeader } from "./rom.ts";
import {
  addRomToLibraryEffect,
  matchRomInLibrary,
  refreshRomLibraryEffect,
  scanRomFolderToLibraryEffect,
  type RomLibraryStore,
} from "./rom-library.ts";
import {
  applySafeRegionEditEffect,
  type SafeRamRegionClient,
  type SafeRamRegionReadResult,
} from "./safe-ram.ts";
import { SoulLinkManager, type RoomRunStateChangeEvent } from "./sync/manager.ts";
import { LiveObservationDetector, type DetectedEvent } from "./tracker/detector.ts";
import {
  aggregateChallengeHistoryStats,
  summarizeAttemptTracker,
} from "./tracker/history-stats.ts";
import {
  currentTrackerArea,
  projectAttemptState,
  resolveLocalEffectiveRules,
} from "./tracker/projector.ts";

function groupEventsByAttempt(
  allEvents: readonly AttemptEventRecord[],
): Map<string, AttemptEventRecord[]> {
  const byAttempt = new Map<string, AttemptEventRecord[]>();
  for (const ev of allEvents) {
    const list = byAttempt.get(ev.attemptId);
    if (list) list.push(ev);
    else byAttempt.set(ev.attemptId, [ev]);
  }
  return byAttempt;
}

export interface BizHawkSessionLike extends SafeRamRegionClient {
  readonly status: LiveSessionStatus;
  start(): Promise<void>;
  close(saveBeforeClose?: boolean): Promise<void>;
  saveCheckpoint(options?: CheckpointSaveOptions): Promise<string>;
  loadCheckpoint(
    checkpointPath: string,
    metadata?: {
      readonly kind?: CheckpointKind | null;
      readonly label?: string | null;
      readonly createdAtMs?: number | null;
      readonly onLoadedSync?: () => void;
    },
  ): Promise<{ readonly frame: number; readonly atMs: number }>;
  setSteadyRepel(enabled: boolean): Promise<SteadyRepelStatus>;
  isCheckpointBusy(): boolean;
  requestResync(): void;
  setOverlayCommand?(command: string): void;
}

export interface LockinServiceOptions {
  readonly createBizHawkSession?: (options: BizHawkLaunchOptions) => BizHawkSessionLike;
  readonly spriteCache?: SpriteCache;
}

interface PendingRoomRunSwitch {
  readonly id: number;
  readonly roomId: string;
  readonly challengeId: string;
  readonly sourceSession: BizHawkSessionLike | null;
  readonly sourceAttemptId: string;
  readonly mode: "auto" | "manual";
  targetRunNumber: number;
  targetAttemptId: string | null;
  sourceClosed: boolean;
}

type BufferedPostRestoreMessage =
  | { readonly kind: "ram"; readonly snapshot: BizHawkRamSnapshot }
  | { readonly kind: "pc"; readonly delta: BizHawkPcBoxesDelta };

type LiveTimelineState =
  | { readonly kind: "synced" }
  | { readonly kind: "buffering"; readonly messages: BufferedPostRestoreMessage[] }
  | { readonly kind: "desynced" };

interface ActiveSessionContext {
  readonly session: BizHawkSessionLike;
  readonly challengeId: string;
  readonly attemptId: string;
  readonly initialRules: RunRules;
  detector: LiveObservationDetector | null;
  readonly romProfile: GameRomProfile | null;
  events: AttemptEventRecord[];
  effectiveEvents: AttemptEventRecord[];
  effectiveTipSeq: number;
  timeline: LiveTimelineState;
  readonly onRamSnapshot: (snapshot: BizHawkRamSnapshot) => void;
  readonly onPcBoxesDelta: (delta: BizHawkPcBoxesDelta) => void;
  levelCapOverride: LevelCapOverride | null;
  lastOverLevelCapKey: string;
}

export class LockinService {
  readonly #dataDir: string;
  readonly #createBizHawkSession: (options: BizHawkLaunchOptions) => BizHawkSessionLike;
  readonly #spriteCache: SpriteCache | null;
  readonly #warmingOverlaySprites = new Set<string>();
  #overlaySyncTimer: NodeJS.Timeout | null = null;
  #lastOverlayStatusKey = "";
  readonly #runtime: ManagedRuntime.ManagedRuntime<LockinDb, never>;
  readonly #listeners = new Set<(status: LiveSessionStatus) => void>();
  readonly #gameStateListeners = new Set<(state: LiveGameState | null) => void>();
  readonly #trackerListeners = new Set<(view: AttemptTrackerView | null) => void>();
  readonly #eventListeners = new Set<
    (attemptId: string, appended: readonly AttemptEventRecord[]) => void
  >();
  #active: ActiveSessionContext | null = null;
  #sessionReserved = false;
  #launchingAttemptId: string | null = null;
  #lastStatus: LiveSessionStatus = createIdleSessionStatus();
  #lastRewind: AttemptRewindNotice | null = null;
  #lastGameState: LiveGameState | null = null;
  #lastGameStateFingerprint: string | null = null;
  #lastTrackerView: AttemptTrackerView | null = null;
  #debugTrace: DebugTraceRecorder | null = null;
  // Two independent ordered lanes: session/RAM ops may drain eventOps during restore without deadlock.
  readonly #eventOps = new SerialWorkQueue();
  readonly #sessionOps = new SerialWorkQueue();
  readonly #roomRunSwitchOps = new SerialWorkQueue();
  #pendingRoomRunSwitch: PendingRoomRunSwitch | null = null;
  #nextRoomRunSwitchId = 0;
  #closingSwitchId: number | null = null;
  #closeInFlight: Promise<void> | null = null;
  #disposed = false;
  readonly #pendingCheckpointSaves = new Set<Promise<void>>();
  #autoCheckpointPolicy: AutoCheckpointPolicy = DEFAULT_AUTO_CHECKPOINT_POLICY;
  #overlayMode: OverlayMode = "auto";
  #hideUnseenTrainerPokemon = true;
  readonly #autoCheckpointTracker = new AutoCheckpointTracker();
  #autoCheckpointTimer: NodeJS.Timeout | null = null;
  readonly #starterRareCandies: OneShotOverworldRamEffect;
  readonly #autoBattleStyle: AutoBattleStyleController;
  readonly #pokemonEditor: PokemonEditorController;
  readonly #soulLink: SoulLinkManager;
  #battleEntryEpoch: number | null = null;
  #sawNonBattleInEpoch = false;
  #battleEntryKey: string | null = null;
  #battleEntryLevels: ReadonlyMap<string, number> | null = null;

  constructor(dataDir: string, options?: LockinServiceOptions) {
    this.#dataDir = dataDir;
    this.#createBizHawkSession =
      options?.createBizHawkSession ?? ((launchOpts) => new BizHawkSession(launchOpts));
    this.#spriteCache = options?.spriteCache ?? null;
    const dbPath = join(dataDir, "lockin.sqlite");
    const dbLayer = LockinDb.layer.pipe(
      Layer.provide(SqliteClient.layer({ filename: dbPath })),
      Layer.orDie,
    );
    this.#runtime = ManagedRuntime.make(dbLayer);
    this.#starterRareCandies = new OneShotOverworldRamEffect({
      hasPersisted: (attemptId) => this.#runDb((db) => db.hasStarterRareCandiesGranted(attemptId)),
      markPersisted: (attemptId, atMs) =>
        this.#runDb((db) => db.markStarterRareCandiesGranted(attemptId, atMs)),
      enqueueRamOp: (fn) => this.#serializeRamOp(fn),
    });
    this.#autoBattleStyle = new AutoBattleStyleController({
      hasPersisted: (attemptId) => this.#runDb((db) => db.hasBattleStyleSetApplied(attemptId)),
      markPersisted: (attemptId, atMs) =>
        this.#runDb((db) => db.markBattleStyleSetApplied(attemptId, atMs)),
      enqueueRamOp: (fn) => this.#serializeRamOp(fn),
    });
    this.#pokemonEditor = new PokemonEditorController({
      enqueueRamOp: (fn) => this.#serializeRamOp(fn),
      getSessionContext: () => {
        const active = this.#active;
        if (!active) return null;
        return {
          attemptId: active.attemptId,
          memoryProfile: active.session.status.capabilities.pokemonEditor
            ? active.session.status.memoryProfile
            : null,
          connected: active.session.status.state === "connected",
          ramClient: active.session,
          romProfile: active.romProfile,
          liveState: this.#lastGameState,
          detector: active.detector,
        };
      },
      upsertDebugPokemon: (attemptId, record) =>
        this.#runDb((db) => db.upsertAttemptDebugPokemon(attemptId, record)),
      deleteDebugPokemon: (attemptId, instanceKey) =>
        this.#runDb((db) => db.deleteAttemptDebugPokemon(attemptId, instanceKey)),
      ignoreTrackedSpawnIfRecorded: (attemptId, instanceKey) =>
        this.#ignoreTrackedSpawnIfRecorded(attemptId, instanceKey),
      onDetectedEvents: (attemptId, events) => {
        this.#enqueueDetectedEvents(attemptId, events, this.#debugTrace);
      },
      onDebugIgnoreChanged: () => {
        this.#recomputeActiveTrackerView();
        this.#soulLink.notifyLiveStateUpdated(true);
      },
    });
    this.#soulLink = new SoulLinkManager({
      runDb: (fn) => this.#runDb(fn),
      getActiveLiveContext: () => {
        const active = this.#active;
        const connected = this.#lastStatus.state === "connected";
        return {
          attemptId: active?.attemptId ?? null,
          liveState: connected ? this.#lastGameState : null,
          memoryProfile: this.#lastStatus.memoryProfile,
          romProfile: active?.romProfile ?? null,
          activeBattleId: connected ? (active?.detector?.getActiveBattleId() ?? null) : null,
          overLevelCapInstanceKeys: connected
            ? (this.#lastTrackerView?.levelCap?.violations.map((v) => v.instanceKey) ?? [])
            : [],
          debugIgnoredInstanceKeys: this.#pokemonEditor.debugIgnoredInstanceKeys,
          resolveAreaName: (areaKey) => resolveProfileAreaName(active?.romProfile ?? null, areaKey),
          knownAreas: buildProfileKnownAreas(active?.romProfile ?? null),
        };
      },
      onPartnerStateChanged: () => {
        this.#syncActiveDetectorWithSoulLink();
        const active = this.#active;
        if (active) {
          const eff = this.#resolveEffectiveRulesForActiveAttempt(active);
          this.#autoBattleStyle.setDefaultEnabled(eff.rules.battleStyleSet);
          const prevOverCapKey = active.lastOverLevelCapKey;
          const nextView = this.#recomputeActiveTrackerView();
          const overCapKey =
            nextView?.levelCap?.violations.map((v) => v.instanceKey).join(",") ?? "";
          if (overCapKey !== prevOverCapKey) {
            this.#soulLink.notifyLiveStateUpdated(true);
          }
          if (this.#lastGameState) {
            this.#maybeAutoGrantStarterRareCandies(active.attemptId, this.#lastGameState);
            this.#maybeAutoApplyDefaultBattleStyle(active.attemptId, this.#lastGameState);
          }
        }
      },
      getLocalLobbyEnvironment: async () => {
        const [romLibrary, toolStatus] = await Promise.all([
          this.listRomLibrary(),
          this.checkToolStatus(),
        ]);
        return { romLibrary, toolStatus };
      },
      provisionRoomRun: ({ room, runNumber }) => this.#provisionRoomRun(room, runNumber),
      onRoomRunStateChanged: (event) => this.#handleRoomRunStateChanged(event),
      readPresetFileForSetup: (presetPath) => this.#readPresetFileForSetup(presetPath),
    });
    this.#soulLink.subscribe(() => {
      this.#scheduleOverlaySync(0);
    });
  }

  #syncActiveDetectorWithSoulLink(): void {
    const active = this.#active;
    if (!active?.detector) return;
    const ctx = this.#soulLink.getSharedDupesContextForAttempt(active.attemptId);
    active.detector.setExternalExcludedFamilies(ctx.externalExcludedFamilies);
    active.detector.setDisableGrindingSuppression(ctx.boundToSharedDupesRoom);
  }

  #runDb<A, E>(fn: (db: LockinDbService) => Effect.Effect<A, E>): Promise<A> {
    return this.#runtime.runPromise(
      Effect.gen(function* () {
        const db = yield* LockinDb;
        return yield* fn(db);
      }),
    );
  }

  async init(): Promise<void> {
    await mkdir(this.#dataDir, { recursive: true });
    await this.#runDb((db) => db.initSchema);
    const settings = await this.getSettings();
    this.#autoCheckpointPolicy = resolveAutoCheckpointPolicy(settings);
    this.#overlayMode = settings.overlayMode;
    this.#hideUnseenTrainerPokemon = settings.hideUnseenTrainerPokemon;
    await this.#reconcileAllAttemptsOnStartup();
    await this.#soulLink.init();
  }

  #emitSessionStatus(status: LiveSessionStatus): void {
    this.#lastStatus = {
      ...status,
      lastRewind: this.#lastRewind,
    };
    for (const listener of this.#listeners) {
      listener(this.#lastStatus);
    }
    const overlayStatusKey = [
      this.#lastStatus.state,
      this.#lastStatus.attemptId ?? "",
      this.#lastStatus.restoreFailed ? "1" : "0",
      this.#lastStatus.memoryProfile ?? "",
      this.#lastStatus.steadyRepel.enabled ? "1" : "0",
      this.#lastStatus.steadyRepel.pending ? "1" : "0",
    ].join("|");
    if (overlayStatusKey !== this.#lastOverlayStatusKey) {
      this.#lastOverlayStatusKey = overlayStatusKey;
      this.#syncOverlay();
    }
  }

  #findActiveBoundRoom(active: ActiveSessionContext): SoulLinkRoomSnapshot | null {
    for (const room of this.#soulLink.getSnapshots()) {
      if (room.challengeId !== active.challengeId) continue;
      const localMember = room.projected.members.find((m) => m.isLocal);
      if (localMember?.boundAttemptId === active.attemptId) {
        return room;
      }
    }
    return null;
  }

  #clearOverlaySyncTimer(): void {
    if (this.#overlaySyncTimer) {
      clearTimeout(this.#overlaySyncTimer);
      this.#overlaySyncTimer = null;
    }
  }

  #scheduleOverlaySync(delayMs: number): void {
    if (this.#disposed || !this.#active) return;
    if (this.#overlaySyncTimer) return;
    this.#overlaySyncTimer = setTimeout(() => {
      this.#overlaySyncTimer = null;
      if (!this.#disposed) {
        this.#syncOverlay();
      }
    }, delayMs);
  }

  #syncOverlay(): void {
    this.#clearOverlaySyncTimer();
    const active = this.#active;
    if (!active?.session.setOverlayCommand) return;
    if (this.#overlayMode === "off") {
      active.session.setOverlayCommand(OFF_OVERLAY_COMMAND);
      return;
    }
    const room = this.#findActiveBoundRoom(active);
    const cache = this.#spriteCache;
    const model = buildOverlayModel({
      mode: this.#overlayMode,
      session: this.#lastStatus,
      liveState: this.#lastGameState,
      tracker: this.#lastTrackerView,
      room,
      hideUnseenTrainerPokemon: this.#hideUnseenTrainerPokemon,
      timelineState: active.timeline.kind,
      resolveSpritePath: cache
        ? (speciesId, shiny) =>
            cache.getKnownPokemonSpriteRelativePath({ variant: "gen5", shiny, speciesId })
        : undefined,
    });
    active.session.setOverlayCommand(serializeOverlayCommand(model));
    if (cache && model.missingSprites.length > 0) {
      this.#warmOverlaySprites(cache, model.missingSprites);
    }
  }

  #warmOverlaySprites(cache: SpriteCache, needs: readonly OverlaySpriteNeed[]): void {
    const fresh: { readonly key: string; readonly need: OverlaySpriteNeed }[] = [];
    for (const need of needs) {
      const key = `${need.speciesId}:${need.shiny ? 1 : 0}`;
      if (this.#warmingOverlaySprites.has(key)) continue;
      this.#warmingOverlaySprites.add(key);
      fresh.push({ key, need });
    }
    if (fresh.length === 0) return;

    const concurrency = Math.min(4, fresh.length);
    let cursor = 0;
    let warmedAny = false;
    const runNext = async (): Promise<void> => {
      if (this.#disposed || cursor >= fresh.length) return;
      const entry = fresh[cursor++];
      if (!entry) return;
      try {
        const relPath = await cache.ensurePokemonSpriteRelativePath({
          variant: "gen5",
          shiny: entry.need.shiny,
          speciesId: entry.need.speciesId,
        });
        if (relPath) warmedAny = true;
      } catch {
        // Ignore individual sprite warming failures; cooldown handles backoff.
      } finally {
        this.#warmingOverlaySprites.delete(entry.key);
      }
      await runNext();
    };

    void Promise.all(Array.from({ length: concurrency }, () => runNext())).then(() => {
      if (warmedAny && !this.#disposed && this.#active) {
        this.#scheduleOverlaySync(40);
      }
    });
  }

  #recordRewindNotice(notice: AttemptRewindNotice): void {
    this.#lastRewind = notice;
    this.#emitSessionStatus(this.#lastStatus);
  }

  #setActiveEvents(
    active: ActiveSessionContext,
    allEvents: readonly AttemptEventRecord[],
    precomputedEffective?: readonly AttemptEventRecord[],
  ): void {
    active.events = [...allEvents];
    const effective = precomputedEffective
      ? [...precomputedEffective]
      : [...resolveEffectiveAttemptEvents(allEvents)];
    active.effectiveEvents = effective;
    active.effectiveTipSeq = effective.at(-1)?.seq ?? 0;
  }

  #appendActiveEvents(active: ActiveSessionContext, rows: readonly AttemptEventRecord[]): void {
    if (rows.length === 0) return;
    active.events.push(...rows);
    if (rows.some((row) => row.payload.type === "timeline_rewound")) {
      const resolved = resolveAttemptTimeline(active.events);
      active.effectiveEvents = [...resolved.effectiveEvents];
      active.effectiveTipSeq = resolved.activeTipSeq;
    } else {
      active.effectiveEvents.push(...rows);
      active.effectiveTipSeq = rows.at(-1)?.seq ?? active.effectiveTipSeq;
    }
  }

  #emitRewoundEvent(
    attemptId: string,
    rewoundEvent: AttemptEventRecord,
    reason: TimelineRewindReason,
    targetSeq: number,
    discardedEventCount: number,
    checkpointLabel: string | null,
    emitNotice: boolean,
  ): void {
    this.#soulLink.notifyLocalEventsAppended(attemptId);
    for (const listener of this.#eventListeners) {
      listener(attemptId, [rewoundEvent]);
    }
    if (emitNotice) {
      this.#recordRewindNotice({
        id: rewoundEvent.id,
        attemptId,
        reason,
        targetSeq,
        discardedEventCount,
        checkpointLabel,
        atMs: rewoundEvent.createdAtMs,
      });
    }
  }

  #registerPendingCheckpointSave(finalizePromise: Promise<void>): void {
    const tracked = finalizePromise.then(
      () => undefined,
      () => undefined,
    );
    this.#pendingCheckpointSaves.add(tracked);
    void tracked.finally(() => {
      this.#pendingCheckpointSaves.delete(tracked);
    });
  }

  async #drainPendingCheckpointSaves(): Promise<void> {
    if (this.#pendingCheckpointSaves.size === 0) return;
    await Promise.allSettled(this.#pendingCheckpointSaves);
    if (this.#pendingCheckpointSaves.size > 0) {
      await this.#drainPendingCheckpointSaves();
    }
  }

  async #clearUncheckpointedSaveRam(attemptDir: string): Promise<void> {
    await rm(join(attemptDir, "saves"), { recursive: true, force: true }).catch(() => undefined);
  }

  async #resolveValidCheckpointForAttempt(attempt: AttemptRecord): Promise<{
    readonly checkpointPath: string | null;
    readonly checkpointAtMs: number | null;
    readonly checkpointId: string | null;
    readonly checkpointLabel: string | null;
    readonly eventSeq: number;
    readonly needsLatestRepair: boolean;
  }> {
    if (attempt.latestCheckpointPath) {
      const currentInfo = await stat(attempt.latestCheckpointPath).catch(() => null);
      const checkpoints = await this.#runDb((db) => db.listAttemptCheckpoints(attempt.id));
      if (currentInfo?.isFile() && currentInfo.size > 0) {
        const matched = checkpoints.find((cp) => cp.filePath === attempt.latestCheckpointPath);
        return {
          checkpointPath: attempt.latestCheckpointPath,
          checkpointAtMs: attempt.latestCheckpointAtMs,
          checkpointId: matched?.id ?? null,
          checkpointLabel: matched?.label ?? null,
          eventSeq: attempt.latestCheckpointEventSeq,
          needsLatestRepair: false,
        };
      }
      const stats = await Promise.all(checkpoints.map((cp) => stat(cp.filePath).catch(() => null)));
      for (let i = 0; i < checkpoints.length; i += 1) {
        const cp = checkpoints[i];
        const info = stats[i];
        if (cp && info?.isFile() && info.size > 0) {
          return {
            checkpointPath: cp.filePath,
            checkpointAtMs: cp.createdAtMs,
            checkpointId: cp.id,
            checkpointLabel: cp.label,
            eventSeq: cp.eventSeq,
            needsLatestRepair: true,
          };
        }
      }
      return {
        checkpointPath: null,
        checkpointAtMs: null,
        checkpointId: null,
        checkpointLabel: null,
        eventSeq: 0,
        needsLatestRepair: true,
      };
    }
    return {
      checkpointPath: null,
      checkpointAtMs: null,
      checkpointId: null,
      checkpointLabel: null,
      eventSeq: attempt.latestCheckpointEventSeq,
      needsLatestRepair: false,
    };
  }

  #resolveRulesForWipeCheck(attemptId: string, initialRules: RunRules): RunRules {
    const roomRules = this.#soulLink.getEffectiveRulesForAttempt(attemptId);
    if (roomRules.boundToRoom && roomRules.rules) {
      return roomRules.rules;
    }
    return initialRules;
  }

  #wouldTargetSeqRewindPastEnforcedWipe(
    attemptId: string,
    initialRules: RunRules,
    allEvents: readonly AttemptEventRecord[],
    targetEventSeq: number,
  ): boolean {
    const rules = this.#resolveRulesForWipeCheck(attemptId, initialRules);
    const currentEffective = resolveEffectiveAttemptEvents(allEvents);
    const currentEnforcedWipeIds = new Set(
      projectAttemptState(attemptId, currentEffective, { rules })
        .wipes.filter((w) => w.enforced)
        .map((w) => w.eventId),
    );
    if (currentEnforcedWipeIds.size === 0) return false;
    const targetEvents = resolveAttemptTimelineAtSeq(allEvents, targetEventSeq).effectiveEvents;
    const targetEnforcedWipeIds = new Set(
      projectAttemptState(attemptId, targetEvents, { rules })
        .wipes.filter((w) => w.enforced)
        .map((w) => w.eventId),
    );
    for (const wipeId of currentEnforcedWipeIds) {
      if (!targetEnforcedWipeIds.has(wipeId)) {
        return true;
      }
    }
    return false;
  }

  async #reconcileAllAttemptsOnStartup(): Promise<void> {
    const [challenges, allEvents] = await Promise.all([
      this.#runDb((db) => db.listChallengesWithAttempts),
      this.#runDb((db) => db.listAllAttemptEvents),
    ]);
    const eventsByAttempt = groupEventsByAttempt(allEvents);
    const attemptsToCheck = challenges.flatMap((ch) => ch.attempts);
    await attemptsToCheck.reduce(
      (chain, att) =>
        chain.then(async () => {
          const events = eventsByAttempt.get(att.id) ?? [];
          const validCheckpoint = await this.#resolveValidCheckpointForAttempt(att);
          const currentTip = resolveAttemptTimeline(events).activeTipSeq;
          const targetTip = resolveAttemptTimelineAtSeq(
            events,
            validCheckpoint.eventSeq,
          ).activeTipSeq;
          if (!validCheckpoint.needsLatestRepair && currentTip === targetTip) {
            return;
          }
          await this.#reconcileAttemptInDb({
            attemptId: att.id,
            reason: "launch_reconcile",
            targetEventSeq: validCheckpoint.eventSeq,
            checkpointId: validCheckpoint.checkpointId,
            checkpointLabel: validCheckpoint.checkpointLabel,
            ...(validCheckpoint.needsLatestRepair
              ? {
                  updateLatestCheckpoint: {
                    checkpointPath: validCheckpoint.checkpointPath,
                    checkpointAtMs: validCheckpoint.checkpointAtMs,
                  },
                }
              : {}),
            emitRewindNotice: false,
          });
          if (validCheckpoint.checkpointPath === null) {
            await this.#clearUncheckpointedSaveRam(att.attemptDir);
          }
        }),
      Promise.resolve(),
    );
  }

  async #reconcileAttemptInDb(params: {
    readonly attemptId: string;
    readonly reason: TimelineRewindReason;
    readonly targetEventSeq?: number;
    readonly resolveTargetFromCheckpointId?: string;
    readonly checkpointId?: string | null;
    readonly checkpointLabel?: string | null;
    readonly updateLatestCheckpoint?: {
      readonly checkpointPath: string | null;
      readonly checkpointAtMs: number | null;
    };
    readonly emitRewindNotice?: boolean;
  }): Promise<{
    readonly rewoundEvent: AttemptEventRecord | null;
    readonly effectiveEvents: readonly AttemptEventRecord[];
    readonly allEvents: readonly AttemptEventRecord[];
    readonly targetSeq: number;
    readonly discardedEventCount: number;
  } | null> {
    const attempt = await this.#runDb((db) => db.getAttemptById(params.attemptId));
    if (!attempt) return null;

    let targetEventSeq = params.targetEventSeq;
    let checkpointId = params.checkpointId;
    let checkpointLabel = params.checkpointLabel;
    let updateLatestCheckpoint = params.updateLatestCheckpoint;
    let resolvedCheckpointPath: string | null = attempt.latestCheckpointPath;

    if (params.resolveTargetFromCheckpointId) {
      targetEventSeq = targetEventSeq ?? 0;
      checkpointId = checkpointId ?? params.resolveTargetFromCheckpointId;
      checkpointLabel = checkpointLabel ?? null;
      resolvedCheckpointPath =
        updateLatestCheckpoint?.checkpointPath ?? attempt.latestCheckpointPath;
    } else if (
      targetEventSeq === undefined ||
      checkpointId === undefined ||
      checkpointLabel === undefined
    ) {
      const valid = await this.#resolveValidCheckpointForAttempt(attempt);
      targetEventSeq = targetEventSeq ?? valid.eventSeq;
      checkpointId = checkpointId ?? valid.checkpointId;
      checkpointLabel = checkpointLabel ?? valid.checkpointLabel;
      resolvedCheckpointPath = valid.checkpointPath;
      if (valid.needsLatestRepair && !updateLatestCheckpoint) {
        updateLatestCheckpoint = {
          checkpointPath: valid.checkpointPath,
          checkpointAtMs: valid.checkpointAtMs,
        };
      }
    } else if (updateLatestCheckpoint) {
      resolvedCheckpointPath = updateLatestCheckpoint.checkpointPath;
    }

    const observation = this.#soulLink.getObservationCursorForAttempt(params.attemptId);
    const nowMs = Date.now();
    const result = await this.#runDb((db) =>
      db.rewindAttemptToCheckpoint({
        attemptId: params.attemptId,
        reason: params.reason,
        checkpointId,
        checkpointLabel,
        targetEventSeq,
        ...(params.resolveTargetFromCheckpointId
          ? { resolveTargetFromCheckpointId: params.resolveTargetFromCheckpointId }
          : {}),
        ...(updateLatestCheckpoint ? { updateLatestCheckpoint } : {}),
        observedServerSeq: observation.observedServerSeq,
        observedRoomKey: observation.observedRoomKey,
        eventId: randomUUID(),
        createdAtMs: nowMs,
      }),
    );

    if (result.rewoundEvent && resolvedCheckpointPath === null) {
      await this.#clearUncheckpointedSaveRam(attempt.attemptDir);
    }

    if (result.rewoundEvent) {
      this.#emitRewoundEvent(
        params.attemptId,
        result.rewoundEvent,
        params.reason,
        result.targetSeq,
        result.discardedEventCount,
        checkpointLabel,
        params.emitRewindNotice !== false,
      );
    }

    return result;
  }

  #enqueueUnsavedExitReconcile(attemptId: string): void {
    void this.#eventOps
      .enqueue(async () => {
        await this.#drainPendingCheckpointSaves();
        if (this.#active?.attemptId === attemptId) return;
        await this.#reconcileAttemptInDb({ attemptId, reason: "unsaved_exit" });
      })
      .catch(() => undefined);
  }

  async #buildDetectorForAttempt(params: {
    readonly attemptId: string;
    readonly challengeId: string;
    readonly memoryProfile: MemoryProfileId | null;
    readonly romProfile: GameRomProfile | null;
    readonly effectiveEvents: readonly AttemptEventRecord[];
    readonly savedDebugPokemon: readonly DebugPokemonRecord[];
  }): Promise<LiveObservationDetector> {
    const sharedCtx = this.#soulLink.getSharedDupesContextForAttempt(params.attemptId);
    const profileId = params.romProfile?.profileId ?? params.memoryProfile;
    const projectedForAttempt =
      this.#soulLink.getProjectedTrackerForAttempt(params.attemptId) ??
      (await this.#soulLink.projectOfflineAttemptTracker(
        params.attemptId,
        params.challengeId,
        (areaKey) => resolveProfileAreaName(params.romProfile, areaKey),
        buildProfileKnownAreas(params.romProfile),
        (locId) => isTrackableLocationId(locId, profileId),
        getAreaKeyNamespace(profileId),
      ));
    const initialSuppressedSlots = projectedForAttempt
      ? projectedForAttempt.areaSlots
          .filter((slot) => slot.status === "caught")
          .map((slot) => ({
            areaKindKey: `${slot.areaKey}:${slot.encounterKind}`,
            primaryPokemonId: slot.primaryPokemonId,
          }))
      : undefined;
    return new LiveObservationDetector(params.effectiveEvents, undefined, {
      externalExcludedFamilies: sharedCtx.externalExcludedFamilies,
      disableGrindingSuppression: sharedCtx.boundToSharedDupesRoom,
      debugIgnoredPokemon: params.savedDebugPokemon,
      ...(initialSuppressedSlots !== undefined ? { initialSuppressedSlots } : {}),
    });
  }

  #startAutoCheckpointTimer(): void {
    this.#stopAutoCheckpointTimer();
    this.#autoCheckpointTimer = setInterval(() => {
      this.#maybeRunAutoCheckpoint();
    }, 5_000);
  }

  #stopAutoCheckpointTimer(): void {
    if (this.#autoCheckpointTimer) {
      clearInterval(this.#autoCheckpointTimer);
      this.#autoCheckpointTimer = null;
    }
  }

  #resetActiveSessionState(): void {
    this.#stopAutoCheckpointTimer();
    this.#autoCheckpointTracker.reset();
    this.#active = null;
    this.#starterRareCandies.onSessionEnded();
    this.#autoBattleStyle.onSessionEnded();
    this.#pokemonEditor.onSessionEnded();
    this.#resetBattleEntryTracking();
    this.#sessionReserved = false;
    this.#publishGameState(null);
    this.#publishTrackerView(null);
  }

  #cleanupFailedLaunch(session: BizHawkSessionLike | null): void {
    if (session !== null && this.#active?.session === session) {
      this.#resetActiveSessionState();
    } else {
      this.#sessionReserved = false;
    }
  }

  #resolveEffectiveRulesForActiveAttempt(active: ActiveSessionContext): {
    readonly source: "room" | "local";
    readonly rules: RunRules;
  } {
    const roomRules = this.#soulLink.getEffectiveRulesForAttempt(active.attemptId);
    if (roomRules.boundToRoom && roomRules.rules) {
      return { source: "room", rules: roomRules.rules };
    }
    return {
      source: "local",
      rules: resolveLocalEffectiveRules(active.initialRules, active.effectiveEvents),
    };
  }

  async dispose(): Promise<void> {
    this.#disposed = true;
    this.#clearOverlaySyncTimer();
    this.#pendingRoomRunSwitch = null;
    this.#stopAutoCheckpointTimer();
    await this.#roomRunSwitchOps.drain();
    const active = this.#active;
    if (active) {
      await active.session.close(false).catch(() => undefined);
      if (this.#active?.session === active.session) {
        this.#resetActiveSessionState();
        this.#enqueueUnsavedExitReconcile(active.attemptId);
      }
    }
    this.#sessionReserved = false;
    this.#launchingAttemptId = null;
    await this.#sessionOps.drain();
    await this.#drainPendingCheckpointSaves();
    await this.#eventOps.drain();
    await this.#drainPendingCheckpointSaves();
    this.#soulLink.dispose();
    await this.#runtime.dispose();
  }

  subscribeSession(listener: (status: LiveSessionStatus) => void): () => void {
    this.#listeners.add(listener);
    listener(this.#lastStatus);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  getSessionStatus(): LiveSessionStatus {
    return this.#lastStatus;
  }

  subscribeGameState(listener: (state: LiveGameState | null) => void): () => void {
    this.#gameStateListeners.add(listener);
    listener(this.#lastGameState);
    return () => {
      this.#gameStateListeners.delete(listener);
    };
  }

  getLiveGameState(): LiveGameState | null {
    return this.#lastGameState;
  }

  subscribeTrackerView(listener: (view: AttemptTrackerView | null) => void): () => void {
    this.#trackerListeners.add(listener);
    listener(this.#lastTrackerView);
    return () => {
      this.#trackerListeners.delete(listener);
    };
  }

  getActiveTrackerView(): AttemptTrackerView | null {
    return this.#lastTrackerView;
  }

  #publishTrackerView(next: AttemptTrackerView | null): void {
    this.#lastTrackerView = next;
    const active = this.#active;
    if (active) {
      active.lastOverLevelCapKey =
        next?.levelCap?.violations.map((v) => v.instanceKey).join(",") ?? "";
      if (next && active.detector && next.attemptId === active.attemptId) {
        active.detector.setSuppressedSlots(
          next.areaSlots
            .filter((slot) => slot.status === "caught")
            .map((slot) => ({
              areaKindKey: `${slot.areaKey}:${slot.encounterKind}`,
              primaryPokemonId: slot.primaryPokemonId,
            })),
        );
      }
    }
    for (const listener of this.#trackerListeners) {
      listener(next);
    }
    this.#syncOverlay();
  }

  #computeActiveLevelCapView(): LiveLevelCapView | null {
    const active = this.#active;
    if (!active) return null;
    const profileId = active.session.status.memoryProfile ?? active.romProfile?.profileId ?? null;
    const milestones = getGameBossMilestones(profileId, active.romProfile);
    if (milestones.length === 0) return null;

    const resolved = this.#resolveEffectiveRulesForActiveAttempt(active);
    const state = this.#lastGameState;

    const battleTrainerIds: number[] = [];
    if (typeof state?.battle?.trainerId === "number") battleTrainerIds.push(state.battle.trainerId);
    if (typeof state?.battle?.trainerId2 === "number") {
      battleTrainerIds.push(state.battle.trainerId2);
    }

    const view = resolveLiveLevelCapView({
      milestones,
      progress: state?.trainer ?? null,
      override: active.levelCapOverride,
      rule: resolved.rules.levelCapRule,
      scope: resolved.rules.levelCapScope,
      ruleSource: resolved.source,
      party: (state?.party ?? []).filter(
        (mon) => !this.#pokemonEditor.debugIgnoredInstanceKeys.has(mon.instanceKey),
      ),
      inBattle: state?.battle !== null && state?.battle !== undefined,
      battleTrainerIds,
      battleEntryLevels: this.#battleEntryLevels,
    });
    if (active.levelCapOverride?.kind === "milestone" && view.override === null) {
      active.levelCapOverride = null;
      this.#enqueueClearDefeatedMilestoneOverride(active.attemptId);
    }
    return view;
  }

  #enqueueClearDefeatedMilestoneOverride(attemptId: string): void {
    void this.#eventOps
      .enqueue(async () => {
        if (this.#active?.attemptId === attemptId && this.#active.levelCapOverride !== null) return;
        await this.#runDb((db) => db.setAttemptLevelCapOverride(attemptId, null));
      })
      .catch(() => undefined);
  }

  #recomputeActiveTrackerView(): AttemptTrackerView | null {
    const active = this.#active;
    if (!active) {
      this.#publishTrackerView(null);
      return null;
    }
    const levelCap = this.#computeActiveLevelCapView();
    const soulLinkTracker = this.#soulLink.getProjectedTrackerForAttempt(active.attemptId);
    if (soulLinkTracker) {
      // The room projection can still describe the previous route on the first frame of a warp.
      const nextView: AttemptTrackerView = {
        ...soulLinkTracker,
        ...currentTrackerArea(this.#lastGameState),
        levelCap,
      };
      this.#publishTrackerView(nextView);
      return nextView;
    }
    const profile = active.romProfile;
    const profileId = profile?.profileId ?? this.#lastStatus.memoryProfile;
    const view: AttemptTrackerView = {
      ...projectAttemptState(active.attemptId, active.effectiveEvents, {
        rules: active.initialRules,
        liveState: this.#lastGameState,
        debugIgnoredInstanceKeys: this.#pokemonEditor.debugIgnoredInstanceKeys,
        resolveAreaName: (areaKey) => resolveProfileAreaName(profile, areaKey),
        areaKeyNamespace: getAreaKeyNamespace(profileId),
        isTrackableLocationId: (locId) => isTrackableLocationId(locId, profileId),
        knownAreas: buildProfileKnownAreas(profile),
      }),
      levelCap,
    };
    this.#publishTrackerView(view);
    return view;
  }

  subscribeSyncRooms(listener: (rooms: readonly SoulLinkRoomSnapshot[]) => void): () => void {
    return this.#soulLink.subscribe(listener);
  }

  listSyncRooms(): readonly SoulLinkRoomSnapshot[] {
    return this.#soulLink.getSnapshots();
  }

  createSyncRoom(input: CreateSyncRoomInput): Promise<SoulLinkRoomSnapshot> {
    return this.#soulLink.createRoom(input);
  }

  joinSyncRoom(input: JoinSyncRoomInput): Promise<SoulLinkRoomSnapshot> {
    return this.#soulLink.joinRoom(input);
  }

  leaveSyncRoom(roomId: string, forceLocal = false): Promise<void> {
    return this.#soulLink.leaveRoom(roomId, forceLocal);
  }

  updateRoomSetup(input: UpdateRoomSetupInput): Promise<SoulLinkRoomSnapshot> {
    return this.#soulLink.updateRoomSetup(input);
  }

  promoteSyncRoom(input: PromoteSyncRoomInput): Promise<SoulLinkRoomSnapshot> {
    return this.#soulLink.promoteRoom(input);
  }

  kickSyncMember(input: KickSyncMemberInput): Promise<SoulLinkRoomSnapshot> {
    return this.#soulLink.kickMember(input);
  }

  voteNextRun(input: VoteNextRunInput): Promise<SoulLinkRoomSnapshot> {
    return this.#soulLink.voteNextRun(input);
  }

  retryRoomProvisioning(roomId: string): Promise<SoulLinkRoomSnapshot> {
    return this.#soulLink.retryProvisioning(roomId);
  }

  switchToActiveRoomRun(roomId: string): Promise<LiveSessionStatus> {
    if (this.#isDisposed()) return Promise.reject(new ServiceDisposedError());
    return this.#roomRunSwitchOps.enqueue(() => this.#runManualSwitchToActiveRoomRun(roomId));
  }

  updateSyncRules(input: UpdateSyncRulesInput): Promise<SoulLinkRoomSnapshot> {
    return this.#soulLink.updateRules(input);
  }

  applySoulLinkOverride(input: ApplySoulLinkOverrideInput): Promise<SoulLinkRoomSnapshot> {
    return this.#soulLink.applyLinkOverride(input);
  }

  async getAttemptTrackerView(attemptId: string): Promise<AttemptTrackerView> {
    await this.#eventOps.drain();
    const active = this.#active;
    if (active?.attemptId === attemptId) {
      return (
        this.#recomputeActiveTrackerView() ??
        projectAttemptState(attemptId, active.effectiveEvents, {
          rules: active.initialRules,
          liveState: this.#lastGameState,
          debugIgnoredInstanceKeys: this.#pokemonEditor.debugIgnoredInstanceKeys,
          resolveAreaName: (areaKey) => resolveProfileAreaName(active.romProfile, areaKey),
          knownAreas: buildProfileKnownAreas(active.romProfile),
        })
      );
    }
    const attempt = await this.#runDb((db) => db.getAttemptById(attemptId));
    if (!attempt) {
      throw new EntityNotFoundError({
        entity: "attempt",
        id: attemptId,
        message: `Attempt not found: ${attemptId}`,
      });
    }
    const [events, profile] = await Promise.all([
      this.#runDb((db) => db.listAttemptEvents(attemptId)),
      this.#runtime.runPromise(loadGameRomProfile(attempt.romPath)).catch(() => null),
    ]);
    const resolveAreaName = (areaKey: string) => resolveProfileAreaName(profile, areaKey);
    const areaKeyNamespace = getAreaKeyNamespace(profile?.profileId ?? null);
    const checkTrackableLocationId = (locId: number) =>
      isTrackableLocationId(locId, profile?.profileId ?? null);
    const knownAreas = buildProfileKnownAreas(profile);
    const roomTracker = await this.#soulLink.projectOfflineAttemptTracker(
      attemptId,
      attempt.challengeId,
      resolveAreaName,
      knownAreas,
      checkTrackableLocationId,
      areaKeyNamespace,
    );
    if (roomTracker) {
      return roomTracker;
    }
    return projectAttemptState(attemptId, events, {
      rules: attempt.initialRules,
      liveState: null,
      resolveAreaName,
      areaKeyNamespace,
      isTrackableLocationId: checkTrackableLocationId,
      knownAreas,
    });
  }

  hasDebugTrace(): boolean {
    return this.#debugTrace !== null;
  }

  exportDebugTrace(): DebugTraceExport | null {
    return this.#debugTrace ? this.#debugTrace.exportTrace() : null;
  }

  subscribeAttemptEvents(
    listener: (attemptId: string, appended: readonly AttemptEventRecord[]) => void,
  ): () => void {
    this.#eventListeners.add(listener);
    return () => {
      this.#eventListeners.delete(listener);
    };
  }

  async listAttemptEvents(attemptId: string): Promise<readonly AttemptEventRecord[]> {
    await this.#eventOps.drain();
    return this.#runDb((db) => db.listAttemptEvents(attemptId));
  }

  appendPlayerCorrection(
    attemptId: string,
    payload: PlayerCorrectionPayload,
  ): Promise<AttemptEventRecord> {
    // Capture session membership synchronously when the correction is submitted so a subsequent
    // Alt+F4 before the queued write runs never reclassifies an in-session correction as offline.
    const isLiveAtSubmission =
      this.#active?.attemptId === attemptId || this.#launchingAttemptId === attemptId;
    const observation = this.#soulLink.getObservationCursorForAttempt(attemptId);
    return this.#eventOps.enqueue(async () => {
      const rows = await this.#runDb((db) =>
        db.appendAttemptEvents(
          attemptId,
          [
            {
              id: randomUUID(),
              source: "player",
              epoch: null,
              frame: null,
              observedServerSeq: observation.observedServerSeq,
              observedRoomKey: observation.observedRoomKey,
              createdAtMs: Date.now(),
              payload,
            },
          ],
          { syncCheckpointAnchor: !isLiveAtSubmission },
        ),
      );
      const inserted = rows[0];
      if (!inserted) {
        throw new InvalidOperationError({
          message: "Failed to persist player correction event.",
        });
      }
      const active = this.#active;
      if (active?.attemptId === attemptId) {
        this.#appendActiveEvents(active, [inserted]);
        active.detector?.applyPlayerCorrection(payload);
        this.#recomputeActiveTrackerView();
      }
      this.#soulLink.notifyLocalEventsAppended(attemptId);
      for (const listener of this.#eventListeners) {
        listener(attemptId, rows);
      }
      return inserted;
    });
  }

  async applyPlayerCorrectionAndProject(
    attemptId: string,
    payload: PlayerCorrectionPayload,
  ): Promise<AttemptTrackerView> {
    await this.appendPlayerCorrection(attemptId, payload);
    return this.getAttemptTrackerView(attemptId);
  }

  #enqueueDetectedEvents(
    attemptId: string,
    events: readonly DetectedEvent[],
    traceRecorder: DebugTraceRecorder | null,
  ): void {
    if (events.length === 0) return;
    const observation = this.#soulLink.getObservationCursorForAttempt(attemptId);
    void this.#eventOps
      .enqueue(async () => {
        const rows = await this.#runDb((db) =>
          db.appendAttemptEvents(
            attemptId,
            events.map((ev) => ({
              id: ev.id,
              source: "auto" as const,
              epoch: ev.epoch,
              frame: ev.frame,
              observedServerSeq: observation.observedServerSeq,
              observedRoomKey: observation.observedRoomKey,
              createdAtMs: ev.createdAtMs,
              payload: ev.payload,
            })),
          ),
        );
        if (rows.length > 0) {
          const active = this.#active;
          if (active?.attemptId === attemptId) {
            this.#appendActiveEvents(active, rows);
            this.#recomputeActiveTrackerView();
            this.#autoCheckpointTracker.observeAppendedEvents(
              rows,
              this.#autoCheckpointPolicy,
              Date.now(),
            );
          }
          this.#soulLink.notifyLocalEventsAppended(attemptId);
          for (const listener of this.#eventListeners) {
            listener(attemptId, rows);
          }
        }
      })
      .catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        traceRecorder?.recordLifecycle("lua_error", { detail: "db_event_append_failed" });
        this.#lastStatus = {
          ...this.#lastStatus,
          errorMessage: `Failed to save tracking event: ${msg}`,
        };
        for (const listener of this.#listeners) {
          listener(this.#lastStatus);
        }
      });
  }

  async setAttemptLevelCapOverride(
    attemptId: string,
    override: LevelCapOverride | null,
  ): Promise<AttemptTrackerView> {
    const activeView = await this.#eventOps.enqueue(async () => {
      await this.#runDb((db) => db.setAttemptLevelCapOverride(attemptId, override));
      const active = this.#active;
      if (active?.attemptId === attemptId) {
        const prevOverCapKey = active.lastOverLevelCapKey;
        active.levelCapOverride = override;
        const view = this.#recomputeActiveTrackerView();
        const nextOverCapKey = view?.levelCap?.violations.map((v) => v.instanceKey).join(",") ?? "";
        if (nextOverCapKey !== prevOverCapKey) {
          this.#soulLink.notifyLiveStateUpdated(true);
        }
        if (view) return view;
      }
      return null;
    });
    return activeView ?? this.getAttemptTrackerView(attemptId);
  }

  #resetBattleEntryTracking(): void {
    this.#battleEntryEpoch = null;
    this.#sawNonBattleInEpoch = false;
    this.#battleEntryKey = null;
    this.#battleEntryLevels = null;
  }

  #publishGameState(update: ReturnType<typeof prepareLiveUpdate> | null): void {
    const next = update?.state ?? null;
    const prevScene = this.#lastGameState?.scene ?? null;
    this.#lastGameState = next;
    this.#lastGameStateFingerprint = update?.fingerprint ?? null;
    if (!next) {
      this.#resetBattleEntryTracking();
    } else {
      if (next.epoch !== this.#battleEntryEpoch) {
        this.#battleEntryEpoch = next.epoch;
        this.#sawNonBattleInEpoch = false;
        this.#battleEntryKey = null;
        this.#battleEntryLevels = null;
      }
      if (!next.battle) {
        if (next.scene === "overworld") {
          this.#sawNonBattleInEpoch = true;
        }
        this.#battleEntryKey = null;
        this.#battleEntryLevels = null;
      } else {
        const battleId =
          this.#active?.detector?.getActiveBattleId() ?? `${next.epoch}:${next.battle.dtoAddr}`;
        const battleKey = `${next.epoch}:${battleId}:${next.battle.trainerId ?? ""}:${next.battle.trainerId2 ?? ""}`;
        if (battleKey !== this.#battleEntryKey) {
          this.#battleEntryKey = battleKey;
          // Only grant entry-level grace when pre-battle overworld was observed immediately prior in this epoch.
          this.#battleEntryLevels = this.#sawNonBattleInEpoch
            ? new Map(next.party.map((mon) => [mon.instanceKey, mon.level]))
            : null;
          this.#sawNonBattleInEpoch = false;
        }
      }
    }
    for (const listener of this.#gameStateListeners) {
      listener(next);
    }
    if (this.#active) {
      this.#recomputeActiveTrackerView();
    } else {
      this.#syncOverlay();
    }
    const sceneChanged = prevScene !== (next?.scene ?? null);
    this.#soulLink.notifyLiveStateUpdated(sceneChanged || next === null);
  }

  async getSettings(): Promise<ToolSettings> {
    return this.#runDb((db) => db.getToolSettings);
  }

  async saveSettings(settings: ToolSettings): Promise<ToolSettings> {
    const saved = await this.#runDb((db) => db.saveToolSettings(settings));
    this.#autoCheckpointPolicy = resolveAutoCheckpointPolicy(saved);
    this.#overlayMode = saved.overlayMode;
    this.#hideUnseenTrainerPokemon = saved.hideUnseenTrainerPokemon;
    this.#syncOverlay();
    void this.#soulLink.refreshLobbyReadiness();
    return saved;
  }

  async listRulePresets(): Promise<readonly RulePresetRecord[]> {
    return this.#runDb((db) => db.listRulePresets);
  }

  async saveRulePreset(input: SaveRulePresetInput): Promise<RulePresetRecord> {
    const trimmedName = input.name.trim();
    if (!trimmedName) {
      throw new InvalidOperationError({ message: "Preset name is required." });
    }
    const now = Date.now();
    const existingList = await this.listRulePresets();
    const existing = input.id ? existingList.find((p) => p.id === input.id) : undefined;
    const record: RulePresetRecord = {
      id: existing?.id ?? input.id ?? randomUUID(),
      name: trimmedName,
      rules: input.rules,
      createdAtMs: existing?.createdAtMs ?? now,
      updatedAtMs: now,
    };
    await this.#runDb((db) => db.saveRulePreset(record));
    return record;
  }

  async deleteRulePreset(id: string): Promise<void> {
    await this.#runDb((db) => db.deleteRulePreset(id));
  }

  async listRandomizerPresets(): Promise<readonly RandomizerPresetRecord[]> {
    return this.#runDb((db) => db.listRandomizerPresets);
  }

  async saveRandomizerPreset(input: SaveRandomizerPresetInput): Promise<RandomizerPresetRecord> {
    const trimmedName = input.name.trim();
    if (!trimmedName) {
      throw new InvalidOperationError({ message: "Profile name is required." });
    }
    const validationErrors = validateRandomizerSettings(input.settings, null);
    if (validationErrors.length > 0) {
      throw new InvalidOperationError({
        message: validationErrors[0] ?? "Invalid randomizer settings.",
      });
    }
    const now = Date.now();
    const existingList = await this.listRandomizerPresets();
    const existing = input.id ? existingList.find((p) => p.id === input.id) : undefined;
    const record: RandomizerPresetRecord = {
      id: existing?.id ?? input.id ?? randomUUID(),
      name: trimmedName,
      settings: input.settings,
      createdAtMs: existing?.createdAtMs ?? now,
      updatedAtMs: now,
    };
    await this.#runDb((db) => db.saveRandomizerPreset(record));
    return record;
  }

  async deleteRandomizerPreset(id: string): Promise<void> {
    await this.#runDb((db) => db.deleteRandomizerPreset(id));
  }

  async importRnqsPreset(filePath: string): Promise<ImportedRnqsPreset> {
    const payload = await this.#readPresetFileForSetup(filePath);
    const bytes = new Uint8Array(Buffer.from(payload.bytesBase64, "base64"));
    const decoded = decodeRnqsBytes(bytes);
    return {
      fileName: payload.fileName,
      settings: decoded.settings,
      sourceVersion: decoded.version,
    };
  }

  async updateChallengeRules(input: UpdateChallengeRulesInput): Promise<void> {
    await this.#runDb((db) => db.updateChallengeRules(input.challengeId, input.rules, Date.now()));
    const active = this.#active;
    const targetAttemptId =
      input.attemptId !== undefined
        ? input.attemptId
        : active?.challengeId === input.challengeId
          ? active.attemptId
          : null;
    if (targetAttemptId) {
      await this.appendPlayerCorrection(targetAttemptId, {
        type: "player_correction",
        action: "set_rules",
        rules: input.rules,
        applyMode: input.applyMode,
      });
      if (this.#active?.attemptId === targetAttemptId) {
        const eff = this.#resolveEffectiveRulesForActiveAttempt(this.#active);
        this.#autoBattleStyle.setDefaultEnabled(eff.rules.battleStyleSet);
        if (this.#lastGameState) {
          this.#maybeAutoGrantStarterRareCandies(targetAttemptId, this.#lastGameState);
          this.#maybeAutoApplyDefaultBattleStyle(targetAttemptId, this.#lastGameState);
        }
      }
    }
  }

  #romLibraryStore(): RomLibraryStore {
    return {
      listRecords: () => this.#runDb((db) => db.listRomLibraryRecords),
      upsertRecord: (row) => this.#runDb((db) => db.upsertRomLibraryRecord(row)),
      updateRecordIfExists: (row) => this.#runDb((db) => db.updateRomLibraryRecordIfExists(row)),
      deleteRecord: (id) => this.#runDb((db) => db.deleteRomLibraryRecord(id)),
    };
  }

  listRomLibrary(): Promise<readonly RomLibraryEntry[]> {
    return Effect.runPromise(refreshRomLibraryEffect(this.#romLibraryStore()));
  }

  async addRomToLibrary(filePath: string): Promise<RomLibraryEntry> {
    const entry = await Effect.runPromise(addRomToLibraryEffect(filePath, this.#romLibraryStore()));
    void this.#soulLink.refreshLobbyReadiness();
    return entry;
  }

  async scanRomFolderToLibrary(dirPath: string): Promise<ScanRomFolderResult> {
    const result = await Effect.runPromise(
      scanRomFolderToLibraryEffect(dirPath, this.#romLibraryStore()),
    );
    void this.#soulLink.refreshLobbyReadiness();
    return result;
  }

  async removeRomFromLibrary(id: string): Promise<void> {
    await this.#runDb((db) => db.deleteRomLibraryRecord(id));
    void this.#soulLink.refreshLobbyReadiness();
  }

  async #readPresetFileForSetup(presetPath: string): Promise<RoomPresetPayload> {
    const fh = await open(presetPath, "r");
    try {
      const info = await fh.stat();
      if (!info.isFile()) {
        throw new InvalidOperationError({ message: "Selected .rnqs preset path is not a file." });
      }
      if (info.size === 0) {
        throw new InvalidOperationError({ message: "Selected .rnqs preset file is empty." });
      }
      if (info.size > MAX_PRESET_DECODED_BYTES) {
        throw new InvalidOperationError({
          message: `Randomizer preset file is too large (${info.size} bytes; max ${MAX_PRESET_DECODED_BYTES} bytes).`,
        });
      }
      const maxBuf = Buffer.alloc(MAX_PRESET_DECODED_BYTES + 1);
      const readAll = async (offset: number): Promise<number> => {
        if (offset >= maxBuf.length) return offset;
        const { bytesRead } = await fh.read(maxBuf, offset, maxBuf.length - offset, offset);
        if (bytesRead === 0) return offset;
        return readAll(offset + bytesRead);
      };
      const totalRead = await readAll(0);
      if (totalRead === 0) {
        throw new InvalidOperationError({ message: "Selected .rnqs preset file is empty." });
      }
      if (totalRead > MAX_PRESET_DECODED_BYTES) {
        throw new InvalidOperationError({
          message: `Randomizer preset file exceeds maximum size of ${MAX_PRESET_DECODED_BYTES} bytes.`,
        });
      }
      const bytes = maxBuf.subarray(0, totalRead);
      const sha256 = createHash("sha256").update(bytes).digest("hex");
      return {
        fileName: basename(presetPath),
        sha256,
        bytesBase64: bytes.toString("base64"),
      };
    } finally {
      await fh.close();
    }
  }

  async #provisionRoomRun(
    room: SyncRoomRecord,
    runNumber: number,
  ): Promise<{ readonly challengeId: string; readonly attemptId: string }> {
    const freshRoom = (await this.#runDb((db) => db.getSyncRoomById(room.id))) ?? room;
    const challengeId = freshRoom.challengeId;

    if (!challengeId) {
      if (!freshRoom.setup.gameId) {
        throw new InvalidOperationError({ message: "Room has no selected game to provision." });
      }
      const romLibrary = await this.listRomLibrary();
      const matchedRom = matchRomInLibrary(romLibrary, {
        gameId: freshRoom.setup.gameId,
        preferredSha256: freshRoom.setup.preferredRomSha256,
      });
      if (!matchedRom) {
        const label = freshRoom.setup.gameLabel ?? freshRoom.setup.gameId;
        throw new RomLibraryError({
          code: "not_found",
          message: `No matching supported ROM found in ROM Library for ${label}. Add it in Setup and click Retry.`,
        });
      }

      let syncedPresetPath: string | null = null;
      let syncedPostOptions: RandomizerPostOptions | null = null;
      if (freshRoom.setup.preset) {
        const presetBytes = Buffer.from(freshRoom.setup.preset.bytesBase64, "base64");
        const actualSha = createHash("sha256").update(presetBytes).digest("hex");
        if (actualSha !== freshRoom.setup.preset.sha256.toLowerCase()) {
          throw new InvalidOperationError({
            message: "Synced randomizer preset checksum mismatch.",
          });
        }
        syncedPostOptions = this.#decodePostOptionsOrFail(freshRoom.setup.preset.postOptions);
        const presetDir = join(this.#dataDir, "sync-presets");
        await mkdir(presetDir, { recursive: true });
        syncedPresetPath = join(presetDir, `${freshRoom.id}.rnqs`);
        await writeFile(syncedPresetPath, presetBytes);
      }

      const created = await this.createChallenge(
        {
          name: freshRoom.roomName,
          mode: "soul_link",
          romPath: matchedRom.filePath,
          presetPath: syncedPresetPath,
          randomizeFirstAttempt: syncedPresetPath !== null,
          rules: freshRoom.rules,
        },
        {
          linkSyncRoomId: freshRoom.id,
          firstAttemptNumber: runNumber,
          postOptions: syncedPostOptions,
        },
      );
      return { challengeId: created.challenge.id, attemptId: created.attempt.id };
    }

    const existingAttempt = await this.#runDb((db) =>
      db.getAttemptByChallengeAndNumber(challengeId, runNumber),
    );
    if (existingAttempt) {
      return { challengeId, attemptId: existingAttempt.id };
    }

    const challenge = await this.#runDb((db) => db.getChallengeById(challengeId));
    if (!challenge) {
      throw new EntityNotFoundError({
        entity: "challenge",
        id: challengeId,
        message: `Linked challenge not found: ${challengeId}`,
      });
    }

    // If the original base ROM was moved or deleted, recover an exact SHA-256 match from ROM Library.
    const currentBaseOk = await this.inspectRom(challenge.baseRomPath)
      .then((info) => info.sha256 === challenge.baseRomSha256)
      .catch(() => false);
    if (!currentBaseOk) {
      const romLibrary = await this.listRomLibrary();
      const relocated = romLibrary.find(
        (entry) =>
          entry.available &&
          entry.memoryProfile !== null &&
          entry.sha256 === challenge.baseRomSha256,
      );
      if (!relocated) {
        throw new RomLibraryError({
          code: "not_found",
          message: `Base ROM at "${challenge.baseRomPath}" is unavailable or modified and no exact SHA-256 match was found in ROM Library. Re-add the original ROM and click Retry.`,
        });
      }
      await this.#runDb((db) =>
        db.updateChallengeBaseRom(challenge.id, relocated.filePath, relocated.sha256, Date.now()),
      );
    }

    const attempt = await this.createAttempt(challengeId, challenge.presetPath !== null, runNumber);
    return { challengeId, attemptId: attempt.id };
  }

  #isDisposed(): boolean {
    return this.#disposed;
  }

  #hasSessionBusy(): boolean {
    return this.#active !== null || this.#sessionReserved;
  }

  #isPendingRoomRunSwitchActive(id: number): boolean {
    return this.#pendingRoomRunSwitch?.id === id;
  }

  #isLiveTimelineDesynced(): boolean {
    return this.#active?.timeline.kind === "desynced";
  }

  #isSessionSaveReady(session: BizHawkSessionLike): boolean {
    return (
      session.status.state === "connected" &&
      !session.status.restoreFailed &&
      !this.#isLiveTimelineDesynced()
    );
  }

  #resolveLocalBindingForRun(
    bindings: readonly {
      readonly runNumber: number;
      readonly memberId: string;
      readonly attemptId: string;
    }[],
    localMemberId: string,
    runNumber: number,
  ): string | null {
    return (
      bindings.find((b) => b.runNumber === runNumber && b.memberId === localMemberId)?.attemptId ??
      null
    );
  }

  #handleRoomRunStateChanged(event: RoomRunStateChangeEvent): void {
    if (this.#isDisposed()) return;

    if (event.kind === "run_advanced") {
      const existing = this.#pendingRoomRunSwitch;
      if (existing && existing.roomId === event.roomId) {
        if (event.runNumber >= existing.targetRunNumber) {
          existing.targetRunNumber = event.runNumber;
          existing.targetAttemptId = event.boundAttemptId;
        }
        this.#schedulePendingRoomRunSwitch();
        return;
      }

      const active = this.#active;
      if (
        active &&
        active.challengeId === event.challengeId &&
        active.attemptId !== event.boundAttemptId
      ) {
        this.#pendingRoomRunSwitch = {
          id: ++this.#nextRoomRunSwitchId,
          roomId: event.roomId,
          challengeId: event.challengeId,
          sourceSession: active.session,
          sourceAttemptId: active.attemptId,
          mode: "auto",
          targetRunNumber: event.runNumber,
          targetAttemptId: event.boundAttemptId,
          sourceClosed: false,
        };
        this.#schedulePendingRoomRunSwitch();
      }
      return;
    }

    const existing = this.#pendingRoomRunSwitch;
    if (
      existing &&
      existing.roomId === event.roomId &&
      event.runNumber >= existing.targetRunNumber
    ) {
      existing.targetRunNumber = event.runNumber;
      existing.targetAttemptId = event.boundAttemptId;
      this.#schedulePendingRoomRunSwitch();
    }
  }

  #schedulePendingRoomRunSwitch(): void {
    if (this.#isDisposed() || !this.#pendingRoomRunSwitch) return;
    void this.#roomRunSwitchOps
      .enqueue(() => this.#executePendingRoomRunSwitch(false))
      .catch(() => undefined);
  }

  async #runManualSwitchToActiveRoomRun(roomId: string): Promise<LiveSessionStatus> {
    if (this.#isDisposed()) {
      throw new ServiceDisposedError();
    }
    const roomRow = await this.#runDb((db) => db.getSyncRoomById(roomId));
    if (!roomRow || roomRow.phase !== "active" || !roomRow.challengeId) {
      throw new InvalidOperationError({ message: "Soul Link room is not active." });
    }
    const bindings = await this.#runDb((db) => db.listSyncRoomBindings(roomId));
    const targetAttemptId = this.#resolveLocalBindingForRun(
      bindings,
      roomRow.localMemberId,
      roomRow.activeRunNumber,
    );
    if (!targetAttemptId) {
      throw new InvalidOperationError({
        message: `Run #${roomRow.activeRunNumber} is still provisioning. Wait until sync completes before switching.`,
      });
    }

    const active = this.#active;
    if (active?.attemptId === targetAttemptId) {
      return this.getSessionStatus();
    }
    if (!active || active.challengeId !== roomRow.challengeId) {
      if (this.#hasSessionBusy()) {
        throw new SessionAlreadyRunningError(
          "An emulator session for another challenge is running. Close it before switching.",
        );
      }
      return this.launchAttempt(targetAttemptId);
    }
    if (!this.#isSessionSaveReady(active.session)) {
      throw new SessionNotConnectedError(
        "Cannot save and switch while BizHawk is disconnected or out of sync. Reconnect or close without saving first.",
      );
    }

    this.#pendingRoomRunSwitch = {
      id: ++this.#nextRoomRunSwitchId,
      roomId: roomRow.id,
      challengeId: roomRow.challengeId,
      sourceSession: active.session,
      sourceAttemptId: active.attemptId,
      mode: "manual",
      targetRunNumber: roomRow.activeRunNumber,
      targetAttemptId,
      sourceClosed: false,
    };

    await this.#executePendingRoomRunSwitch(true);
    return this.getSessionStatus();
  }

  async #executePendingRoomRunSwitch(rethrowOnError: boolean): Promise<void> {
    const pending = this.#pendingRoomRunSwitch;
    if (!pending || this.#isDisposed()) return;

    const refreshTargetFromDb = async (): Promise<{
      readonly active: boolean;
      readonly runNumber: number;
      readonly boundAttemptId: string | null;
    }> => {
      const [roomRow, bindings] = await Promise.all([
        this.#runDb((db) => db.getSyncRoomById(pending.roomId)),
        this.#runDb((db) => db.listSyncRoomBindings(pending.roomId)),
      ]);
      if (!roomRow || roomRow.phase !== "active" || roomRow.challengeId !== pending.challengeId) {
        return { active: false, runNumber: pending.targetRunNumber, boundAttemptId: null };
      }
      const boundAttemptId = this.#resolveLocalBindingForRun(
        bindings,
        roomRow.localMemberId,
        roomRow.activeRunNumber,
      );
      if (roomRow.activeRunNumber >= pending.targetRunNumber) {
        pending.targetRunNumber = roomRow.activeRunNumber;
        pending.targetAttemptId = boundAttemptId;
      }
      return {
        active: true,
        runNumber: pending.targetRunNumber,
        boundAttemptId: pending.targetAttemptId,
      };
    };

    try {
      const initialTarget = await refreshTargetFromDb();
      if (this.#isDisposed() || !this.#isPendingRoomRunSwitchActive(pending.id)) return;
      if (!initialTarget.active) {
        this.#pendingRoomRunSwitch = null;
        return;
      }

      if (!pending.sourceClosed) {
        const active = this.#active;
        if (
          !active ||
          active.session !== pending.sourceSession ||
          active.attemptId !== pending.sourceAttemptId
        ) {
          this.#pendingRoomRunSwitch = null;
          return;
        }
        const session = active.session;

        if (pending.mode === "auto") {
          const currentAttempt = await this.#runDb((db) =>
            db.getAttemptById(pending.sourceAttemptId),
          );
          if (this.#isDisposed() || !this.#isPendingRoomRunSwitchActive(pending.id)) return;
          if (!currentAttempt || currentAttempt.attemptNumber >= pending.targetRunNumber) {
            this.#pendingRoomRunSwitch = null;
            return;
          }
        }

        // Wait until the replacement run's binding is ready before closing the current emulator.
        if (!pending.targetAttemptId) {
          return;
        }

        if (pending.targetAttemptId === pending.sourceAttemptId) {
          this.#pendingRoomRunSwitch = null;
          return;
        }

        if (!this.#isSessionSaveReady(session)) {
          if (pending.mode === "manual") {
            this.#pendingRoomRunSwitch = null;
            throw new SessionNotConnectedError(
              "Cannot save and switch while BizHawk is disconnected or out of sync.",
            );
          }
          // Defer auto-switch until BizHawk connects or checkpoint restore recovers.
          return;
        }

        this.#closingSwitchId = pending.id;
        try {
          await this.#closeSessionInternal(true);
        } finally {
          if (this.#closingSwitchId === pending.id) {
            this.#closingSwitchId = null;
          }
        }

        if (this.#isDisposed() || !this.#isPendingRoomRunSwitchActive(pending.id)) {
          return;
        }
        pending.sourceClosed = true;
      }

      const finalTarget = await refreshTargetFromDb();
      if (this.#isDisposed() || !this.#isPendingRoomRunSwitchActive(pending.id)) return;
      if (!finalTarget.active) {
        this.#pendingRoomRunSwitch = null;
        return;
      }
      if (!finalTarget.boundAttemptId) {
        // Room advanced again while closing and the newest run is still provisioning; wait for binding_ready.
        return;
      }
      if (this.#hasSessionBusy()) {
        this.#pendingRoomRunSwitch = null;
        return;
      }

      const attemptToLaunch = finalTarget.boundAttemptId;
      this.#pendingRoomRunSwitch = null;
      await this.launchAttempt(attemptToLaunch);
    } catch (err) {
      if (this.#isPendingRoomRunSwitchActive(pending.id)) {
        this.#pendingRoomRunSwitch = null;
      }
      if (this.#isDisposed()) return;
      if (rethrowOnError) {
        throw err;
      }
      const msg = err instanceof Error ? err.message : String(err);
      this.#emitSessionStatus({
        ...this.#lastStatus,
        errorMessage: `Could not switch to Run #${pending.targetRunNumber}: ${msg}`,
      });
    }
  }

  async checkToolStatus(): Promise<ToolStatus> {
    const settings = await this.getSettings();
    const bizhawkOk = settings.bizhawkPath
      ? Boolean((await stat(settings.bizhawkPath).catch(() => null))?.isFile())
      : false;
    const randomizerOk = settings.randomizerJarPath
      ? Boolean((await stat(settings.randomizerJarPath).catch(() => null))?.isFile())
      : false;
    const javaVersion = await this.#runtime.runPromise(detectJavaVersion(settings.javaPath));
    return {
      bizhawkOk,
      randomizerOk,
      javaOk: javaVersion !== null,
      javaVersion,
    };
  }

  async inspectRom(filePath: string): Promise<RomIdentity> {
    return this.#runtime.runPromise(inspectRomFile(filePath));
  }

  async listChallenges(): Promise<readonly ChallengeWithAttempts[]> {
    await this.#eventOps.drain();
    const [challenges, allEvents] = await Promise.all([
      this.#runDb((db) => db.listChallengesWithAttempts),
      this.#runDb((db) => db.listAllAttemptEvents),
    ]);
    const eventsByAttempt = groupEventsByAttempt(allEvents);
    const roomByChallengeId = new Map<string, SoulLinkRoomSnapshot>();
    for (const room of this.#soulLink.getSnapshots()) {
      if (room.challengeId) {
        roomByChallengeId.set(room.challengeId, room);
      }
    }

    const enrichedChallenges: ChallengeWithAttempts[] = [];
    for (const challenge of challenges) {
      const linkedRoom = roomByChallengeId.get(challenge.id);
      const runByNumber = new Map(
        (linkedRoom?.stats?.runs ?? []).map((run) => [run.runNumber, run]),
      );
      const enrichedAttempts: AttemptRecord[] = [];
      for (const att of challenge.attempts) {
        const events = eventsByAttempt.get(att.id) ?? [];
        const view =
          this.#lastTrackerView?.attemptId === att.id
            ? this.#lastTrackerView
            : projectAttemptState(att.id, events, { rules: att.initialRules });
        const baseSummary = summarizeAttemptTracker(view);
        const roomRun = runByNumber.get(att.attemptNumber);
        const localRoomAttr = roomRun?.memberAttribution.find(
          (m) => m.memberId === linkedRoom?.localMemberId,
        );
        const linkedLosses =
          localRoomAttr !== undefined
            ? localRoomAttr.linkedLossesSuffered
            : baseSummary.linkedLosses;
        const summary =
          linkedLosses !== baseSummary.linkedLosses
            ? {
                ...baseSummary,
                linkedLosses,
                aliveCount: Math.max(
                  0,
                  baseSummary.aliveCount - Math.max(0, linkedLosses - baseSummary.linkedLosses),
                ),
              }
            : baseSummary;
        enrichedAttempts.push({ ...att, summary });
      }
      enrichedChallenges.push({
        ...challenge,
        attempts: enrichedAttempts,
        historyStats: aggregateChallengeHistoryStats(enrichedAttempts),
      });
    }
    return enrichedChallenges;
  }

  #decodeRnqsBytesOrFail(rawBytes: Uint8Array): RandomizerSettings {
    return Effect.runSync(
      Effect.try({
        try: () => decodeRnqsBytes(rawBytes).settings,
        catch: (err) =>
          new InvalidOperationError({
            message:
              err instanceof Error ? err.message : "Invalid or unsupported .rnqs preset file.",
            cause: err,
          }),
      }),
    );
  }

  #decodePostOptionsOrFail(
    raw: Readonly<Record<string, unknown>> | null | undefined,
  ): RandomizerPostOptions | null {
    return Effect.runSync(
      Effect.try({
        try: () => decodeRandomizerPostOptions(raw),
        catch: (err) =>
          new InvalidOperationError({
            message:
              err instanceof Error ? err.message : "Unsupported Lockin randomizer post-option.",
            cause: err,
          }),
      }),
    );
  }

  async #buildTmCompatPostProcessor(params: {
    readonly baseRomPath: string;
    readonly expectedBaseRomSha256: string;
    readonly baseSettings: RandomizerSettings;
    readonly postOptions: RandomizerPostOptions;
  }): Promise<RandomizerPostProcessHook> {
    const baseHeader = await this.#runtime.runPromise(inspectRomHeader(params.baseRomPath));
    const profileId = detectMemoryProfile(baseHeader);
    const patchAdapter = getGameRomPatchAdapter(profileId);
    const effectiveSettings = applyRandomizerPostOptions(params.baseSettings, params.postOptions);
    const validationErrors = validateRandomizerSettings(effectiveSettings, baseHeader.gameId, {
      supportsAttackBasedTmCompat: patchAdapter !== null,
    });
    if (validationErrors.length > 0) {
      throw new InvalidOperationError({
        message: validationErrors[0] ?? "Attack-based TM compatibility is invalid for this preset.",
      });
    }
    if (!patchAdapter) {
      throw new InvalidOperationError({
        message: `Attack-based TM compatibility is not supported for this ROM build (${baseHeader.gameCode} rev ${baseHeader.revision}).`,
      });
    }

    const fullHMCompat = params.baseSettings.fullHMCompat;
    const includeRandomizedLevelUpSanity = params.baseSettings.tmLevelUpMoveSanity;
    const expectedSha = params.expectedBaseRomSha256.toLowerCase();

    return async ({ stagedRomPath, stagedLogPath }) => {
      const [baseRom, randomizedRom] = await Promise.all([
        readFile(params.baseRomPath),
        readFile(stagedRomPath),
      ]);
      const actualBaseSha = createHash("sha256").update(baseRom).digest("hex");
      if (actualBaseSha !== expectedSha) {
        throw new InvalidOperationError({
          message: `Base ROM at "${params.baseRomPath}" changed during randomization (SHA-256 mismatch).`,
        });
      }
      const { patchedRom, stats } = patchAdapter.patchAttackBasedTmCompat({
        baseRom,
        randomizedRom,
        options: {
          fullHMCompat,
          includeRandomizedLevelUpSanity,
        },
      });
      await writeFile(stagedRomPath, patchedRom);
      if (stagedLogPath !== null) {
        const summary = [
          "",
          "--Lockin Post-Patch: Attack-Based TM Compatibility--",
          `Patched ${stats.speciesPatched} species/forms across ${stats.tmCount} TMs (${stats.tmBitsSet} TM bits set; fullHMCompat=${fullHMCompat}, levelUpMoveSanity=${includeRandomizedLevelUpSanity}).`,
          "",
        ].join("\n");
        await appendFile(stagedLogPath, summary, "utf8");
      }
    };
  }

  async #prepareAttemptFiles(params: {
    readonly challengeId: string;
    readonly attemptId: string;
    readonly baseRomPath: string;
    readonly expectedBaseRomSha256: string;
    readonly system: GameSystem;
    readonly presetPath: string | null;
    readonly postOptions: RandomizerPostOptions | null;
    readonly randomize: boolean;
  }): Promise<{
    readonly attemptDir: string;
    readonly romPath: string;
    readonly romSha256: string;
    readonly randomized: boolean;
    readonly randomizerSeed: string | null;
  }> {
    if (params.randomize) {
      if (!params.presetPath) {
        throw new InvalidOperationError({
          message: "Cannot randomize attempt: no .rnqs preset configured on this challenge.",
        });
      }
      const settings = await this.getSettings();
      if (!settings.randomizerJarPath) {
        throw new InvalidOperationError({
          message: "Cannot randomize attempt: PokeRandoZX.jar path is not configured.",
        });
      }
    }

    const attemptDir = join(
      this.#dataDir,
      "challenges",
      params.challengeId,
      `attempt-${params.attemptId}`,
    );
    const ext = extname(params.baseRomPath).toLowerCase() || `.${params.system}`;
    const attemptRomPath = join(attemptDir, `game${ext}`);

    try {
      await mkdir(join(attemptDir, "saves"), { recursive: true });
      await mkdir(join(attemptDir, "checkpoints"), { recursive: true });

      let seed: string | null = null;
      let didRandomize = false;

      if (params.randomize && params.presetPath) {
        const settings = await this.getSettings();
        if (!settings.randomizerJarPath) {
          throw new InvalidOperationError({
            message: "Cannot randomize attempt: PokeRandoZX.jar path is not configured.",
          });
        }
        const presetPayload = await this.#readPresetFileForSetup(params.presetPath);
        const decodedSettings = this.#decodeRnqsBytesOrFail(
          new Uint8Array(Buffer.from(presetPayload.bytesBase64, "base64")),
        );
        const saveLog = !decodedSettings.raceMode;

        const postProcessRom = params.postOptions?.tmCompatByVanillaLearnset
          ? await this.#buildTmCompatPostProcessor({
              baseRomPath: params.baseRomPath,
              expectedBaseRomSha256: params.expectedBaseRomSha256,
              baseSettings: decodedSettings,
              postOptions: params.postOptions,
            })
          : undefined;

        const result = await this.#runtime.runPromise(
          runRandomizer({
            javaPath: settings.javaPath,
            randomizerJarPath: settings.randomizerJarPath,
            inputRomPath: params.baseRomPath,
            outputRomPath: attemptRomPath,
            presetPath: params.presetPath,
            saveLog,
            ...(postProcessRom ? { postProcessRom } : {}),
          }),
        );
        seed = result.seed;
        didRandomize = true;
      } else {
        await copyFile(params.baseRomPath, attemptRomPath);
      }

      const outputIdentity = await this.inspectRom(attemptRomPath);
      return {
        attemptDir,
        romPath: attemptRomPath,
        romSha256: outputIdentity.sha256,
        randomized: didRandomize,
        randomizerSeed: seed,
      };
    } catch (err) {
      await rm(attemptDir, { recursive: true, force: true }).catch(() => undefined);
      throw err;
    }
  }

  async createChallenge(
    input: CreateChallengeInput,
    options?: {
      readonly linkSyncRoomId?: string;
      readonly firstAttemptNumber?: number;
      readonly postOptions?: RandomizerPostOptions | null;
    },
  ): Promise<{
    readonly challenge: ChallengeWithAttempts;
    readonly attempt: AttemptRecord;
  }> {
    const trimmedName = input.name.trim();
    if (!trimmedName) {
      throw new InvalidOperationError({ message: "Challenge name is required." });
    }
    if (
      input.presetPath !== null &&
      input.randomizerSettings !== undefined &&
      input.randomizerSettings !== null
    ) {
      throw new InvalidOperationError({
        message: "Provide either a .rnqs preset file or structured randomizer settings, not both.",
      });
    }
    if (input.randomizeFirstAttempt && (input.randomizerSettings || input.presetPath !== null)) {
      const settings = await this.getSettings();
      if (!settings.randomizerJarPath) {
        throw new InvalidOperationError({
          message: "Cannot randomize attempt: PokeRandoZX.jar path is not configured.",
        });
      }
    }
    const rom = await this.inspectRom(input.romPath);
    const supportsAttackBasedTmCompat = getGameRomPatchAdapter(detectMemoryProfile(rom)) !== null;
    const postOptions: RandomizerPostOptions | null = input.randomizerSettings
      ? extractRandomizerPostOptions(input.randomizerSettings)
      : (options?.postOptions ?? null);

    if (input.randomizerSettings) {
      const validationErrors = validateRandomizerSettings(input.randomizerSettings, rom.gameId, {
        supportsAttackBasedTmCompat,
      });
      if (validationErrors.length > 0) {
        throw new InvalidOperationError({
          message: validationErrors[0] ?? "Randomizer settings are invalid for this ROM.",
        });
      }
    }

    let managedPresetBytes: Uint8Array | null = null;
    if (input.randomizerSettings) {
      managedPresetBytes = encodeRnqsBytes(input.randomizerSettings);
    } else if (input.presetPath !== null) {
      const payload = await this.#readPresetFileForSetup(input.presetPath);
      const rawBytes = new Uint8Array(Buffer.from(payload.bytesBase64, "base64"));
      const decodedSettings = this.#decodeRnqsBytesOrFail(rawBytes);
      const effectiveSettings = applyRandomizerPostOptions(decodedSettings, postOptions);
      const validationErrors = validateRandomizerSettings(effectiveSettings, rom.gameId, {
        supportsAttackBasedTmCompat,
      });
      if (validationErrors.length > 0) {
        throw new InvalidOperationError({
          message: validationErrors[0] ?? "Randomizer preset is invalid for this ROM.",
        });
      }
      managedPresetBytes = rawBytes;
    }

    const now = Date.now();
    const challengeId = randomUUID();
    const attemptId = randomUUID();
    const challengeDir = join(this.#dataDir, "challenges", challengeId);

    try {
      let resolvedPresetPath: string | null = null;
      if (managedPresetBytes) {
        await mkdir(challengeDir, { recursive: true });
        resolvedPresetPath = join(challengeDir, "preset.rnqs");
        await writeFile(resolvedPresetPath, managedPresetBytes);
      }

      const prepared = await this.#prepareAttemptFiles({
        challengeId,
        attemptId,
        baseRomPath: input.romPath,
        expectedBaseRomSha256: rom.sha256,
        system: rom.system,
        presetPath: resolvedPresetPath,
        postOptions,
        randomize: input.randomizeFirstAttempt,
      });

      return await this.#runDb((db) =>
        db.createChallengeWithFirstAttempt(
          {
            id: challengeId,
            name: trimmedName,
            mode: input.mode,
            gameId: rom.gameId,
            gameCode: rom.gameCode,
            system: rom.system,
            language: rom.language,
            baseRomPath: input.romPath,
            baseRomSha256: rom.sha256,
            presetPath: resolvedPresetPath,
            tmCompatByMove: postOptions?.tmCompatByVanillaLearnset ?? false,
            rules: input.rules,
            createdAtMs: now,
            updatedAtMs: now,
          },
          {
            id: attemptId,
            challengeId,
            ...(options?.firstAttemptNumber !== undefined
              ? { attemptNumber: options.firstAttemptNumber }
              : {}),
            status: "active",
            attemptDir: prepared.attemptDir,
            romPath: prepared.romPath,
            romSha256: prepared.romSha256,
            randomized: prepared.randomized,
            randomizerSeed: prepared.randomizerSeed,
            initialRules: input.rules,
            createdAtMs: now,
            updatedAtMs: now,
          },
          options?.linkSyncRoomId ? { linkSyncRoomId: options.linkSyncRoomId } : undefined,
        ),
      );
    } catch (err) {
      await rm(challengeDir, { recursive: true, force: true }).catch(() => undefined);
      throw err;
    }
  }

  async createAttempt(
    challengeId: string,
    randomize: boolean,
    explicitAttemptNumber?: number,
  ): Promise<AttemptRecord> {
    const challenge = await this.#runDb((db) => db.getChallengeById(challengeId));
    if (!challenge) {
      throw new EntityNotFoundError({
        entity: "challenge",
        id: challengeId,
        message: `Challenge not found: ${challengeId}`,
      });
    }

    const currentBase = await this.inspectRom(challenge.baseRomPath);
    if (currentBase.sha256 !== challenge.baseRomSha256) {
      throw new InvalidOperationError({
        message: `Base ROM at "${challenge.baseRomPath}" changed since this challenge was created (SHA-256 mismatch).`,
      });
    }

    const attemptId = randomUUID();
    const prepared = await this.#prepareAttemptFiles({
      challengeId,
      attemptId,
      baseRomPath: challenge.baseRomPath,
      expectedBaseRomSha256: challenge.baseRomSha256,
      system: challenge.system,
      presetPath: challenge.presetPath,
      postOptions: challenge.tmCompatByMove ? { tmCompatByVanillaLearnset: true } : null,
      randomize,
    });

    const now = Date.now();
    try {
      return await this.#runDb((db) =>
        db.allocateAndInsertAttempt({
          id: attemptId,
          challengeId,
          ...(explicitAttemptNumber !== undefined ? { attemptNumber: explicitAttemptNumber } : {}),
          status: "active",
          attemptDir: prepared.attemptDir,
          romPath: prepared.romPath,
          romSha256: prepared.romSha256,
          randomized: prepared.randomized,
          randomizerSeed: prepared.randomizerSeed,
          createdAtMs: now,
          updatedAtMs: now,
        }),
      );
    } catch (err) {
      await rm(prepared.attemptDir, { recursive: true, force: true }).catch(() => undefined);
      throw err;
    }
  }

  async setAttemptStatus(attemptId: string, status: AttemptStatus): Promise<void> {
    const attempt = await this.#runDb((db) => db.getAttemptById(attemptId));
    await this.#runDb((db) => db.updateAttemptStatus(attemptId, status, Date.now()));
    if (attempt) {
      this.#soulLink.notifyAttemptStatusChanged(attempt.challengeId);
    }
  }

  async deleteChallenge(challengeId: string): Promise<void> {
    if (this.#active?.challengeId === challengeId) {
      throw new InvalidOperationError({
        message: "Close the running BizHawk session before deleting this challenge.",
      });
    }
    const linkedRoom = await this.#runDb((db) => db.getSyncRoomByChallengeId(challengeId));
    if (linkedRoom) {
      throw new InvalidOperationError({
        message: `Leave the linked Soul Link room (${linkedRoom.roomCode}) before deleting this challenge.`,
      });
    }
    await this.#runDb((db) => db.deleteChallenge(challengeId));
    await rm(join(this.#dataDir, "challenges", challengeId), {
      recursive: true,
      force: true,
    }).catch(() => undefined);
  }

  async launchAttempt(attemptId: string, headlessMute = false): Promise<LiveSessionStatus> {
    if (this.#isDisposed()) {
      throw new ServiceDisposedError();
    }
    if (this.#hasSessionBusy()) {
      throw new SessionAlreadyRunningError();
    }
    this.#sessionReserved = true;
    this.#launchingAttemptId = attemptId;

    let session: BizHawkSessionLike | null = null;
    try {
      await this.#sessionOps.drain();
      await this.#drainPendingCheckpointSaves();
      await this.#eventOps.drain();
      if (this.#isDisposed()) {
        throw new ServiceDisposedError();
      }
      const settings = await this.getSettings();
      this.#autoCheckpointPolicy = resolveAutoCheckpointPolicy(settings);
      if (!settings.bizhawkPath) {
        throw new InvalidOperationError({
          message: "BizHawk (EmuHawk.exe) path is not configured in Tool Setup.",
        });
      }
      const bizhawkExePath = settings.bizhawkPath;
      const initialAttempt = await this.#runDb((db) => db.getAttemptById(attemptId));
      if (!initialAttempt) {
        throw new EntityNotFoundError({
          entity: "attempt",
          id: attemptId,
          message: `Attempt not found: ${attemptId}`,
        });
      }

      const [romHeader, savedSteadyRepel] = await Promise.all([
        this.#runtime.runPromise(inspectRomHeader(initialAttempt.romPath)).catch(() => null),
        this.#runDb((db) => db.getAttemptSteadyRepel(initialAttempt.id)),
      ]);
      const memoryProfile = detectMemoryProfile(romHeader);
      const capabilities = getSessionCapabilities(memoryProfile);

      const traceRecorder = new DebugTraceRecorder(memoryProfile);
      traceRecorder.recordLifecycle("session_start", {
        detail: memoryProfile ?? "unsupported_profile",
      });

      const loadedProfile = memoryProfile
        ? await this.#runtime
            .runPromise(loadGameRomProfile(initialAttempt.romPath, memoryProfile))
            .catch(() => null)
        : null;
      const assembler = memoryProfile
        ? createLiveAssembler(memoryProfile, loadedProfile, {
            onRamDecision: (snapshot, decision, atMs) => {
              traceRecorder.recordRamSnapshot(snapshot, decision, atMs);
            },
            onPcDecision: (delta, decision, atMs) => {
              traceRecorder.recordPcBoxesDelta(delta, decision, atMs);
            },
          })
        : null;
      let lastResyncAtMs = 0;
      let resyncRetryTimer: NodeJS.Timeout | null = null;
      const clearResyncTimer = () => {
        if (resyncRetryTimer) {
          clearTimeout(resyncRetryTimer);
          resyncRetryTimer = null;
        }
      };
      const schedulePcResync = () => {
        if (!session || this.#active?.session !== session) return;
        const now = Date.now();
        const elapsed = now - lastResyncAtMs;
        if (elapsed >= 2000) {
          clearResyncTimer();
          lastResyncAtMs = now;
          session.requestResync();
          return;
        }
        if (!resyncRetryTimer) {
          resyncRetryTimer = setTimeout(() => {
            resyncRetryTimer = null;
            if (session && this.#active?.session === session) {
              lastResyncAtMs = Date.now();
              session.requestResync();
            }
          }, 2000 - elapsed);
        }
      };

      const processRamSnapshot = (snapshot: BizHawkRamSnapshot): void => {
        const active = this.#active;
        if (!assembler || active?.session !== session || active.timeline.kind === "desynced") {
          return;
        }
        const prevState = assembler.state;
        const decoded = assembler.applyRamSnapshot(snapshot);
        if (!decoded || decoded === prevState) return;
        if (snapshot.reason === "restore") {
          this.#starterRareCandies.onEpochRestored(attemptId);
          this.#autoBattleStyle.onEpochRestored(attemptId);
          this.#pokemonEditor.onEpochRestored(snapshot.epoch);
        }
        this.#autoCheckpointTracker.observeLiveState(decoded, snapshot.reason === "restore");
        const update = prepareLiveUpdate(decoded, active.session.status.capabilities);
        if (
          snapshot.reason === "heartbeat" &&
          update.fingerprint === this.#lastGameStateFingerprint
        ) {
          this.#maybeAutoGrantStarterRareCandies(attemptId, decoded);
          this.#maybeAutoApplyDefaultBattleStyle(attemptId, decoded);
          return;
        }
        if (active.detector) {
          this.#enqueueDetectedEvents(attemptId, active.detector.observe(decoded), traceRecorder);
        }
        this.#publishGameState(update);
        this.#maybeAutoGrantStarterRareCandies(attemptId, decoded);
        this.#maybeAutoApplyDefaultBattleStyle(attemptId, decoded);
      };

      const processPcBoxesDelta = (delta: BizHawkPcBoxesDelta): void => {
        const active = this.#active;
        if (!assembler || active?.session !== session || active.timeline.kind === "desynced") {
          return;
        }
        const result = assembler.applyPcBoxesDelta(delta);
        if (result.ignored) return;
        if (result.needsResync) schedulePcResync();
        else clearResyncTimer();
        if (result.state) {
          if (active.detector) {
            this.#enqueueDetectedEvents(
              attemptId,
              active.detector.observe(result.state),
              traceRecorder,
            );
          }
          this.#publishGameState(
            prepareLiveUpdate(result.state, active.session.status.capabilities),
          );
        }
      };

      this.#publishGameState(null);

      // Re-drain any checkpoint/save/event work before selecting the exact checkpoint record
      // used for BOTH BizHawk launch and tracker reconciliation.
      await this.#sessionOps.drain();
      await this.#drainPendingCheckpointSaves();

      const activeSession = await this.#eventOps.enqueue(async () => {
        const attempt = await this.#runDb((db) => db.getAttemptById(attemptId));
        if (!attempt) {
          throw new EntityNotFoundError({
            entity: "attempt",
            id: attemptId,
            message: `Attempt not found: ${attemptId}`,
          });
        }
        const validCheckpoint = await this.#resolveValidCheckpointForAttempt(attempt);
        if (validCheckpoint.checkpointPath === null) {
          await this.#clearUncheckpointedSaveRam(attempt.attemptDir);
        }

        const [reconciled, savedDebugPokemon] = await Promise.all([
          this.#reconcileAttemptInDb({
            attemptId: attempt.id,
            reason: "launch_reconcile",
            targetEventSeq: validCheckpoint.eventSeq,
            checkpointId: validCheckpoint.checkpointId,
            checkpointLabel: validCheckpoint.checkpointLabel,
            ...(validCheckpoint.needsLatestRepair
              ? {
                  updateLatestCheckpoint: {
                    checkpointPath: validCheckpoint.checkpointPath,
                    checkpointAtMs: validCheckpoint.checkpointAtMs,
                  },
                }
              : {}),
          }),
          this.#runDb((db) => db.listAttemptDebugPokemon(attempt.id)),
        ]);
        const allEvents = reconciled
          ? [...reconciled.allEvents]
          : [...(await this.#runDb((db) => db.listAttemptEvents(attempt.id)))];
        const effectiveEvents = reconciled
          ? reconciled.effectiveEvents
          : resolveEffectiveAttemptEvents(allEvents);
        if (reconciled?.rewoundEvent) {
          await this.#soulLink.recomputeAllSnapshots();
        }

        if (this.#isDisposed()) {
          throw new ServiceDisposedError();
        }
        const createdSession = this.#createBizHawkSession({
          bizhawkExePath,
          dataDir: this.#dataDir,
          challengeId: attempt.challengeId,
          attemptId: attempt.id,
          attemptDir: attempt.attemptDir,
          romPath: attempt.romPath,
          restoreCheckpointPath: validCheckpoint.checkpointPath,
          memoryProfile,
          capabilities,
          initialSteadyRepelMode: savedSteadyRepel,
          headlessMute,
          onStatusChange: (status) => {
            const active = this.#active;
            if (active?.session !== createdSession) return;
            const prevStatusState = this.#lastStatus.state;
            if (status.state === "idle" || status.state === "error") {
              clearResyncTimer();
              traceRecorder.recordLifecycle("session_closed", { detail: status.state });
              const pending = this.#pendingRoomRunSwitch;
              if (
                pending &&
                !pending.sourceClosed &&
                pending.sourceSession === createdSession &&
                this.#closingSwitchId !== pending.id
              ) {
                this.#pendingRoomRunSwitch = null;
              }
              this.#resetActiveSessionState();
              this.#enqueueUnsavedExitReconcile(active.attemptId);
            } else if (
              prevStatusState !== status.state &&
              (prevStatusState === "connected" || status.state === "connected")
            ) {
              this.#soulLink.notifyLiveStateUpdated(true);
            }
            this.#emitSessionStatus(status);
            if (!status.capabilities.catchOdds && this.#lastGameState?.battle?.catchOdds)
              this.#publishGameState(prepareLiveUpdate(this.#lastGameState, status.capabilities));
            if (
              status.state === "connected" &&
              !status.restoreFailed &&
              this.#pendingRoomRunSwitch &&
              !this.#pendingRoomRunSwitch.sourceClosed &&
              this.#pendingRoomRunSwitch.sourceSession === createdSession
            ) {
              this.#schedulePendingRoomRunSwitch();
            }
          },
          captureCheckpointEventSeq: () =>
            this.#eventOps.enqueue(async () => {
              if (this.#active?.attemptId === attempt.id) {
                return this.#active.effectiveTipSeq;
              }
              const rows = await this.#runDb((db) => db.listAttemptEvents(attempt.id));
              return resolveAttemptTimeline(rows).activeTipSeq;
            }),
          onCheckpointSaveQueued: (finalizePromise) => {
            this.#registerPendingCheckpointSave(finalizePromise);
          },
          onCheckpointSaved: async (info) => {
            await this.#runDb((db) =>
              db.recordAttemptCheckpoint({
                id: randomUUID(),
                attemptId: attempt.id,
                kind: info.kind,
                reason: info.reason,
                label: info.label,
                filePath: info.checkpointPath,
                fileSizeBytes: info.sizeBytes,
                eventSeq: info.eventSeq,
                createdAtMs: info.atMs,
              }),
            );
            if (this.#active?.session === createdSession) {
              this.#autoCheckpointTracker.onCheckpointSaved(info.atMs, info.frame);
            }
            await this.#starterRareCandies.onCheckpointSaved(attempt.id, info.atMs);
            await this.#autoBattleStyle.onCheckpointSaved(attempt.id, info.atMs);
            const { enabled, pending } = createdSession.status.steadyRepel;
            const persistedMode = enabled ? "on" : pending ? "pending_clear" : "off";
            await this.#runDb((db) => db.setAttemptSteadyRepel(attempt.id, persistedMode));
            if (info.kind === "auto") {
              await this.#pruneAutoCheckpoints(attempt.id, info.checkpointPath);
            }
          },
          onRamSnapshot: (snapshot) => {
            const active = this.#active;
            if (active?.session !== createdSession) return;
            if (active.timeline.kind === "desynced") return;
            if (active.timeline.kind === "buffering") {
              active.timeline.messages.push({ kind: "ram", snapshot });
              return;
            }
            processRamSnapshot(snapshot);
          },
          onPcBoxesDelta: (delta) => {
            const active = this.#active;
            if (active?.session !== createdSession) return;
            if (active.timeline.kind === "desynced") return;
            if (active.timeline.kind === "buffering") {
              active.timeline.messages.push({ kind: "pc", delta });
              return;
            }
            processPcBoxesDelta(delta);
          },
          onBridgeEvent: (ev) => {
            if (this.#active?.session !== createdSession) return;
            if (ev.kind === "lifecycle") {
              traceRecorder.recordLifecycle(ev.event, {
                ...(ev.frame !== undefined ? { frame: ev.frame } : {}),
                ...(ev.detail !== undefined ? { detail: ev.detail } : {}),
              });
            } else {
              traceRecorder.recordParserDrop(ev.reason, ev.overflow, ev.droppedFrames);
            }
          },
        });
        session = createdSession;

        const detector =
          assembler !== null
            ? await this.#buildDetectorForAttempt({
                attemptId: attempt.id,
                challengeId: attempt.challengeId,
                memoryProfile,
                romProfile: loadedProfile,
                effectiveEvents,
                savedDebugPokemon,
              })
            : null;
        const roomRulesAtLaunch = this.#soulLink.getEffectiveRulesForAttempt(attempt.id);
        const launchRules =
          roomRulesAtLaunch.boundToRoom && roomRulesAtLaunch.rules
            ? roomRulesAtLaunch.rules
            : resolveLocalEffectiveRules(attempt.initialRules, effectiveEvents);
        const [savedLevelCapOverride] = await Promise.all([
          this.#runDb((db) => db.getAttemptLevelCapOverride(attempt.id)),
          this.#autoBattleStyle.prepareAttemptSession({
            attemptId: attempt.id,
            defaultEnabled: launchRules.battleStyleSet,
          }),
        ]);
        const nextActive: ActiveSessionContext = {
          session: createdSession,
          challengeId: attempt.challengeId,
          attemptId: attempt.id,
          initialRules: attempt.initialRules,
          detector,
          romProfile: loadedProfile,
          events: [...allEvents],
          effectiveEvents: [...effectiveEvents],
          effectiveTipSeq: effectiveEvents.at(-1)?.seq ?? 0,
          timeline: { kind: "synced" },
          onRamSnapshot: processRamSnapshot,
          onPcBoxesDelta: processPcBoxesDelta,
          levelCapOverride: savedLevelCapOverride,
          lastOverLevelCapKey: "",
        };
        this.#pokemonEditor.prepareAttemptSession(savedDebugPokemon);
        this.#autoCheckpointTracker.reset(effectiveEvents);
        this.#resetBattleEntryTracking();
        this.#active = nextActive;
        this.#recomputeActiveTrackerView();
        this.#soulLink.notifyLiveStateUpdated(true);
        return createdSession;
      });
      session = activeSession;
      if (this.#isDisposed()) {
        throw new ServiceDisposedError();
      }
      await activeSession.start();
      if (this.#isDisposed()) {
        await activeSession.close(false).catch(() => undefined);
        throw new ServiceDisposedError();
      }
      this.#debugTrace = traceRecorder;
      this.#startAutoCheckpointTimer();
      return activeSession.status;
    } catch (err) {
      this.#cleanupFailedLaunch(session);
      throw err;
    } finally {
      this.#launchingAttemptId = null;
    }
  }

  #serializeCheckpointOp<T>(fn: () => Promise<T>): Promise<T> {
    if (this.#isDisposed()) {
      return Promise.reject(new ServiceDisposedError());
    }
    return this.#sessionOps.enqueue(fn);
  }

  saveCheckpoint(): Promise<string> {
    return this.#serializeCheckpointOp(async () => {
      const active = this.#active;
      if (!active) {
        throw new SessionNotConnectedError("No active emulator session.");
      }
      if (active.timeline.kind === "desynced") {
        throw new CheckpointError({
          code: "restore_failed",
          message:
            "Tracker is out of sync after a failed checkpoint restore. Retry restoring a checkpoint or close BizHawk without saving.",
        });
      }
      return active.session.saveCheckpoint({
        kind: "manual",
        reason: "manual",
        label: "Manual",
      });
    });
  }

  async listAttemptCheckpoints(attemptId: string): Promise<readonly AttemptCheckpointRecord[]> {
    await this.#drainPendingCheckpointSaves();
    await this.#eventOps.drain();
    const [rows, attempt, events] = await Promise.all([
      this.#runDb((db) => db.listAttemptCheckpoints(attemptId)),
      this.#runDb((db) => db.getAttemptById(attemptId)),
      this.#runDb((db) => db.listAttemptEvents(attemptId)),
    ]);
    const rules = attempt?.initialRules ?? DEFAULT_RUN_RULES;
    const stats = await Promise.all(rows.map((cp) => stat(cp.filePath).catch(() => null)));
    const validRows: { readonly cp: AttemptCheckpointRecord; readonly size: number }[] = [];
    for (let i = 0; i < rows.length; i += 1) {
      const cp = rows[i];
      const info = stats[i];
      if (!cp || !info?.isFile() || info.size === 0) continue;
      validRows.push({ cp, size: info.size });
    }
    const isOffline = this.#active?.attemptId !== attemptId;
    const result: AttemptCheckpointRecord[] = [];
    for (const { cp, size } of validRows) {
      const rewindsPastWipe = this.#wouldTargetSeqRewindPastEnforcedWipe(
        attemptId,
        rules,
        events,
        cp.eventSeq,
      );
      let deleteRewindsPastWipe = false;
      if (cp.isLatest && isOffline) {
        const fallback = validRows.find((entry) => entry.cp.id !== cp.id)?.cp ?? null;
        deleteRewindsPastWipe = this.#wouldTargetSeqRewindPastEnforcedWipe(
          attemptId,
          rules,
          events,
          fallback?.eventSeq ?? 0,
        );
      }
      result.push({ ...cp, fileSizeBytes: size, rewindsPastWipe, deleteRewindsPastWipe });
    }
    return result;
  }

  restoreAttemptCheckpoint(
    attemptId: string,
    checkpointId: string,
    options?: { readonly confirmWipeRollback?: boolean },
  ): Promise<AttemptCheckpointRecord> {
    return this.#serializeCheckpointOp(async () => {
      if (this.#launchingAttemptId === attemptId) {
        throw new CheckpointError({
          code: "busy",
          message: "Cannot restore a checkpoint while this attempt is launching.",
        });
      }
      await this.#drainPendingCheckpointSaves();
      await this.#eventOps.drain();

      const [cp, attempt, currentEvents] = await Promise.all([
        this.#runDb((db) => db.getAttemptCheckpointById(attemptId, checkpointId)),
        this.#runDb((db) => db.getAttemptById(attemptId)),
        this.#runDb((db) => db.listAttemptEvents(attemptId)),
      ]);
      if (!cp || !attempt) {
        throw new EntityNotFoundError({
          entity: "checkpoint",
          id: checkpointId,
          message: "Checkpoint not found.",
        });
      }
      if (
        !options?.confirmWipeRollback &&
        this.#wouldTargetSeqRewindPastEnforcedWipe(
          attemptId,
          attempt.initialRules,
          currentEvents,
          cp.eventSeq,
        )
      ) {
        throw new CheckpointError({
          code: "wipe_confirmation_required",
          message:
            "Restoring this checkpoint rolls back past an enforced party wipe. Confirm rollback to continue.",
        });
      }
      const info = await stat(cp.filePath).catch(() => null);
      if (!info?.isFile() || info.size === 0) {
        throw new CheckpointError({
          code: "missing_file",
          message: "Checkpoint file is missing from disk.",
        });
      }

      let resolvedEventSeq = cp.eventSeq;
      const active = this.#active;
      if (active?.attemptId === attemptId) {
        const session = active.session;
        if (session.status.state !== "connected") {
          throw new SessionNotConnectedError(
            "Reconnect or close the active BizHawk session before changing its checkpoint.",
          );
        }
        let loadConfirmedOrUncertain = false;
        let rewindCommitted = false;
        try {
          const loaded = await session.loadCheckpoint(cp.filePath, {
            kind: cp.kind,
            label: cp.label,
            createdAtMs: cp.createdAtMs,
            onLoadedSync: () => {
              if (this.#active?.session === session) {
                loadConfirmedOrUncertain = true;
                this.#active.timeline = { kind: "buffering", messages: [] };
                this.#syncOverlay();
              }
            },
          });
          loadConfirmedOrUncertain = true;

          await this.#eventOps.enqueue(async () => {
            const reconciled = await this.#reconcileAttemptInDb({
              attemptId,
              reason: "checkpoint_restore",
              resolveTargetFromCheckpointId: cp.id,
              checkpointId: cp.id,
              checkpointLabel: cp.label,
              updateLatestCheckpoint: {
                checkpointPath: cp.filePath,
                checkpointAtMs: cp.createdAtMs,
              },
            });
            if (reconciled) {
              resolvedEventSeq = reconciled.targetSeq;
            }
            const cur = this.#active;
            if (cur?.session === session && cur.attemptId === attemptId) {
              const effectiveEvents = reconciled
                ? reconciled.effectiveEvents
                : resolveEffectiveAttemptEvents(cur.events);
              if (reconciled) {
                this.#setActiveEvents(cur, reconciled.allEvents, reconciled.effectiveEvents);
              }
              this.#publishGameState(null);
              await this.#soulLink.recomputeAllSnapshots();
              if (cur.detector !== null) {
                const savedDebugPokemon = await this.#runDb((db) =>
                  db.listAttemptDebugPokemon(attemptId),
                );
                if (this.#active === cur) {
                  cur.detector = await this.#buildDetectorForAttempt({
                    attemptId,
                    challengeId: cur.challengeId,
                    memoryProfile: session.status.memoryProfile,
                    romProfile: cur.romProfile,
                    effectiveEvents,
                    savedDebugPokemon,
                  });
                }
              }
              this.#autoCheckpointTracker.reset(effectiveEvents);
              this.#autoCheckpointTracker.onCheckpointRestored(loaded.atMs, loaded.frame);
              this.#starterRareCandies.onEpochRestored(attemptId);
              this.#recomputeActiveTrackerView();
              if (this.#lastStatus.restoreFailed) {
                this.#emitSessionStatus({
                  ...this.#lastStatus,
                  restoreFailed: false,
                  errorMessage: null,
                });
              }
              if (
                this.#pendingRoomRunSwitch &&
                !this.#pendingRoomRunSwitch.sourceClosed &&
                this.#pendingRoomRunSwitch.sourceSession === session
              ) {
                this.#schedulePendingRoomRunSwitch();
              }
            }
          });
          rewindCommitted = true;
        } catch (err) {
          if (
            this.#active?.session === session &&
            (loadConfirmedOrUncertain || session.status.restoreFailed)
          ) {
            this.#active.timeline = { kind: "desynced" };
            const detail = err instanceof Error ? err.message : String(err);
            this.#emitSessionStatus({
              ...this.#lastStatus,
              restoreFailed: true,
              errorMessage: `Checkpoint restore failed to synchronize tracker (${detail}). Retry restoring a checkpoint or close BizHawk without saving.`,
            });
          }
          throw err;
        } finally {
          const cur = this.#active;
          if (cur?.session === session) {
            if (rewindCommitted) {
              const buffered = cur.timeline.kind === "buffering" ? cur.timeline.messages : [];
              cur.timeline = { kind: "synced" };
              this.#syncOverlay();
              for (const msg of buffered) {
                if (this.#active !== cur) break;
                if (msg.kind === "ram") cur.onRamSnapshot(msg.snapshot);
                else cur.onPcBoxesDelta(msg.delta);
              }
            } else if (cur.timeline.kind === "buffering") {
              cur.timeline = { kind: "synced" };
              this.#syncOverlay();
            }
          }
        }
      } else {
        await this.#eventOps.enqueue(async () => {
          const reconciled = await this.#reconcileAttemptInDb({
            attemptId,
            reason: "checkpoint_restore",
            resolveTargetFromCheckpointId: cp.id,
            checkpointId: cp.id,
            checkpointLabel: cp.label,
            updateLatestCheckpoint: {
              checkpointPath: cp.filePath,
              checkpointAtMs: cp.createdAtMs,
            },
          });
          if (reconciled) {
            resolvedEventSeq = reconciled.targetSeq;
          }
        });
      }
      return {
        ...cp,
        fileSizeBytes: info.size,
        eventSeq: resolvedEventSeq,
        isLatest: true,
        rewindsPastWipe: false,
        deleteRewindsPastWipe: false,
      };
    });
  }

  deleteAttemptCheckpoint(
    attemptId: string,
    checkpointId: string,
    options?: { readonly confirmWipeRollback?: boolean },
  ): Promise<void> {
    return this.#serializeCheckpointOp(async () => {
      if (this.#launchingAttemptId === attemptId) {
        throw new CheckpointError({
          code: "busy",
          message: "Cannot delete a checkpoint while this attempt is launching.",
        });
      }
      await this.#drainPendingCheckpointSaves();
      await this.#eventOps.drain();
      const [cp, attempt, currentEvents] = await Promise.all([
        this.#runDb((db) => db.getAttemptCheckpointById(attemptId, checkpointId)),
        this.#runDb((db) => db.getAttemptById(attemptId)),
        this.#runDb((db) => db.listAttemptEvents(attemptId)),
      ]);
      if (!cp || !attempt) return;

      let nextLatest: AttemptCheckpointRecord | null = null;
      if (cp.isLatest) {
        const remaining = await this.listAttemptCheckpoints(attemptId);
        nextLatest = remaining.find((item) => item.id !== checkpointId) ?? null;
      }
      const isOfflineBeforeDelete = this.#active?.attemptId !== attemptId;
      if (
        cp.isLatest &&
        isOfflineBeforeDelete &&
        !options?.confirmWipeRollback &&
        this.#wouldTargetSeqRewindPastEnforcedWipe(
          attemptId,
          attempt.initialRules,
          currentEvents,
          nextLatest?.eventSeq ?? 0,
        )
      ) {
        throw new CheckpointError({
          code: "wipe_confirmation_required",
          message:
            "Deleting the active checkpoint rolls back past an enforced party wipe. Confirm rollback to continue.",
        });
      }

      // Surface real filesystem errors (e.g. locked file) and keep the DB row tracked until removal succeeds.
      await rm(cp.filePath, { force: true });
      await this.#eventOps.enqueue(async () => {
        const isOffline = this.#active?.attemptId !== attemptId;
        const observation = this.#soulLink.getObservationCursorForAttempt(attemptId);
        const rewound = await this.#runDb((db) =>
          db.deleteAttemptCheckpointWithLatest({
            attemptId,
            checkpointId,
            updateLatest: cp.isLatest,
            nextLatestId: nextLatest?.id ?? null,
            nextLatestLabel: nextLatest?.label ?? null,
            nextLatestPath: nextLatest?.filePath ?? null,
            nextLatestAtMs: nextLatest?.createdAtMs ?? null,
            nextLatestEventSeq: nextLatest?.eventSeq ?? 0,
            updatedAtMs: Date.now(),
            ...(cp.isLatest && isOffline
              ? {
                  rewindOffline: {
                    eventId: randomUUID(),
                    observedServerSeq: observation.observedServerSeq,
                    observedRoomKey: observation.observedRoomKey,
                  },
                }
              : {}),
          }),
        );
        if (cp.isLatest && isOffline && nextLatest === null) {
          await this.#clearUncheckpointedSaveRam(attempt.attemptDir);
        }
        if (rewound?.rewoundEvent) {
          this.#emitRewoundEvent(
            attemptId,
            rewound.rewoundEvent,
            "checkpoint_restore",
            rewound.targetSeq,
            rewound.discardedEventCount,
            nextLatest?.label ?? null,
            true,
          );
        }
      });
    });
  }

  async #pruneAutoCheckpoints(attemptId: string, activePath: string): Promise<void> {
    const [attempt, checkpoints] = await Promise.all([
      this.#runDb((db) => db.getAttemptById(attemptId)),
      this.#runDb((db) => db.listAttemptCheckpoints(attemptId)),
    ]);
    const protectedPaths = new Set<string>([activePath]);
    if (attempt?.latestCheckpointPath) {
      protectedPaths.add(attempt.latestCheckpointPath);
    }
    const toPrune = selectAutoCheckpointsToPrune(
      checkpoints,
      this.#autoCheckpointPolicy.maxCount,
      protectedPaths,
    );
    if (toPrune.length === 0) return;
    const results = await Promise.all(
      toPrune.map((cp) =>
        rm(cp.filePath, { force: true }).then(
          () => cp.id,
          () => null,
        ),
      ),
    );
    const deletedIds = results.filter((id): id is string => id !== null);
    if (deletedIds.length === 0) return;
    await this.#runDb((db) => db.deleteAttemptCheckpoints(attemptId, deletedIds));
  }

  #maybeRunAutoCheckpoint(): void {
    const active = this.#active;
    if (!active || active.timeline.kind === "desynced") return;
    const session = active.session;
    const decision = this.#autoCheckpointTracker.evaluate({
      nowMs: Date.now(),
      policy: this.#autoCheckpointPolicy,
      session: session.status,
      liveState: this.#lastGameState,
      busy: this.#sessionOps.isBusy || session.isCheckpointBusy(),
    });
    if (!decision) return;
    void this.#serializeCheckpointOp(async () => {
      if (this.#active !== active || active.timeline.kind === "desynced") return;
      const recheck = this.#autoCheckpointTracker.evaluate({
        nowMs: Date.now(),
        policy: this.#autoCheckpointPolicy,
        session: session.status,
        liveState: this.#lastGameState,
        busy: session.isCheckpointBusy(),
      });
      if (!recheck) return;
      try {
        await session.saveCheckpoint({
          kind: "auto",
          reason: recheck.reason,
          label: recheck.label,
        });
      } catch {
        if (this.#active === active) {
          this.#autoCheckpointTracker.onAutoSaveFailed(Date.now());
        }
      }
    });
  }

  #buildLiveBagState(bagAdapter: GameBagAdapter, read: SafeRamRegionReadResult): LiveBagState {
    const profile = this.#active?.romProfile ?? null;
    const pockets = read.bytes ? bagAdapter.decodePockets(read.bytes, profile, read.auxKey) : [];
    return {
      supported: true,
      canEdit: read.canEdit,
      disabledReason: read.reason,
      pockets,
      catalog: bagAdapter.buildCatalog(profile),
      quickPresets: bagAdapter.buildQuickPresets(profile),
    };
  }

  #serializeRamOp<T>(fn: () => Promise<T>): Promise<T> {
    if (this.#isDisposed()) {
      return Promise.reject(new ServiceDisposedError());
    }
    return this.#sessionOps.enqueue(fn);
  }

  getLiveBag(): Promise<LiveBagState> {
    return this.#serializeRamOp(async () => {
      const session = this.#active?.session;
      if (!session || session.status.state !== "connected") {
        return {
          supported: false,
          canEdit: false,
          disabledReason: "Connect to a live BizHawk session to inspect or edit the Bag.",
          pockets: [],
          catalog: [],
          quickPresets: [],
        };
      }
      const bagAdapter = session.status.capabilities.bagEditor
        ? getGameBagAdapter(session.status.memoryProfile)
        : null;
      if (!bagAdapter) {
        return {
          supported: false,
          canEdit: false,
          disabledReason: `Bag editing currently supports ${formatSupportedGamesForCapability("bagEditor")}.`,
          pockets: [],
          catalog: [],
          quickPresets: [],
        };
      }
      const read = await session.readRegion("bag");
      return this.#buildLiveBagState(bagAdapter, read);
    });
  }

  applyBagEdits(input: ApplyBagEditsInput): Promise<LiveBagState> {
    return this.#serializeRamOp(() =>
      Effect.runPromise(
        Effect.gen({ self: this }, function* () {
          const active = this.#active;
          if (!active || active.session.status.state !== "connected") {
            return yield* new SessionNotConnectedError();
          }
          const bagAdapter = active.session.status.capabilities.bagEditor
            ? getGameBagAdapter(active.session.status.memoryProfile)
            : null;
          if (!bagAdapter) {
            return yield* new CapabilityUnsupportedError({
              capability: "bagEditor",
              message: `Bag editing currently supports ${formatSupportedGamesForCapability("bagEditor")}.`,
            });
          }
          const res = yield* applySafeRegionEditEffect({
            client: active.session,
            region: "bag",
            computePatches: ({ bytes, auxKey }) =>
              bagAdapter.computeBytePatches(bytes, input.edits, auxKey),
          });
          if (res.changed) {
            this.#starterRareCandies.clearFailed(active.attemptId);
          }
          return this.#buildLiveBagState(bagAdapter, res.after);
        }),
      ),
    );
  }

  setSteadyRepel(enabled: boolean): Promise<SteadyRepelStatus> {
    return this.#serializeRamOp(async () => {
      const session = this.#active?.session;
      if (!session || session.status.state !== "connected") {
        throw new SessionNotConnectedError();
      }
      if (
        !session.status.capabilities.steadyRepel ||
        !getGameRepelAdapter(session.status.memoryProfile)
      ) {
        throw new CapabilityUnsupportedError({
          capability: "steadyRepel",
          message: `Steady Repel currently supports ${formatSupportedGamesForCapability("steadyRepel")}.`,
        });
      }
      return session.setSteadyRepel(enabled);
    });
  }

  async #ignoreTrackedSpawnIfRecorded(attemptId: string, instanceKey: string): Promise<void> {
    await this.#eventOps.drain();
    const trackedEvent = this.#active?.effectiveEvents.find(
      (ev) => ev.payload.type === "pokemon_obtained" && ev.payload.instanceKey === instanceKey,
    );
    if (!trackedEvent || trackedEvent.payload.type !== "pokemon_obtained") return;
    const trackedPokemonId = trackedEvent.payload.pokemonId;
    const alreadyIgnored =
      this.#lastTrackerView?.pokemon.find((p) => p.pokemonId === trackedPokemonId)?.status ===
      "ignored";
    if (!alreadyIgnored) {
      await this.appendPlayerCorrection(attemptId, {
        type: "player_correction",
        action: "classify_pokemon",
        pokemonId: trackedPokemonId,
        slotKind: "gift",
        areaKey: null,
        areaName: null,
        ignore: true,
      });
    }
  }

  getLivePokemonEditor(): Promise<LivePokemonEditorState> {
    return this.#pokemonEditor.getLivePokemonEditor();
  }

  spawnPokemon(input: SpawnPokemonInput): Promise<SpawnPokemonResult> {
    return this.#pokemonEditor.spawnPokemon(input);
  }

  editPartyPokemon(input: EditPartyPokemonInput): Promise<LivePokemonEditorState> {
    return this.#pokemonEditor.editPartyPokemon(input);
  }

  undoLastPokemonEdit(): Promise<UndoPokemonEditResult> {
    return this.#pokemonEditor.undoLastPokemonEdit();
  }

  setDebugPokemonIgnored(input: SetDebugPokemonIgnoredInput): Promise<LivePokemonEditorState> {
    return this.#pokemonEditor.setDebugPokemonIgnored(input);
  }

  #maybeAutoGrantStarterRareCandies(attemptId: string, state: LiveGameState): void {
    const active = this.#active;
    if (active?.attemptId !== attemptId) return;
    const session = active.session;
    const bagAdapter = session.status.capabilities.bagEditor
      ? getGameBagAdapter(session.status.memoryProfile)
      : null;
    if (!bagAdapter) return;

    void this.#starterRareCandies.maybeApply({
      attemptId,
      state,
      region: "bag",
      ramClient: session,
      isAuthorized: () =>
        this.#active === active &&
        session.status.state === "connected" &&
        !session.status.restoreFailed &&
        this.#resolveEffectiveRulesForActiveAttempt(active).rules.starterRareCandies,
      computePatches: ({ bytes, auxKey }) => {
        if (
          bagAdapter.readItemQuantity(bytes, bagAdapter.rareCandyItemId, auxKey) >=
          bagAdapter.starterRareCandyQty
        ) {
          return [];
        }
        try {
          return bagAdapter.computeBytePatches(
            bytes,
            [{ itemId: bagAdapter.rareCandyItemId, quantity: bagAdapter.starterRareCandyQty }],
            auxKey,
          );
        } catch (err) {
          throw new NonTransientRamEffectError({ message: formatUnknownError(err) });
        }
      },
    });
  }

  #maybeAutoApplyDefaultBattleStyle(attemptId: string, state: LiveGameState): void {
    const active = this.#active;
    if (active?.attemptId !== attemptId || !active.session.status.capabilities.autoBattleStyle) {
      return;
    }
    const session = active.session;
    void this.#autoBattleStyle.maybeApply({
      attemptId,
      state,
      profileId: session.status.memoryProfile,
      isSessionActive: () =>
        this.#active === active &&
        session.status.state === "connected" &&
        !session.status.restoreFailed,
      ramClient: session,
    });
  }

  async closeSession(saveBeforeClose = false): Promise<void> {
    // Any explicit close cancels pending automatic or manual Soul Link run switches.
    this.#pendingRoomRunSwitch = null;
    await this.#closeSessionInternal(saveBeforeClose);
  }

  async #closeSessionInternal(saveBeforeClose = false): Promise<void> {
    if (this.#closeInFlight) {
      await this.#closeInFlight.catch(() => undefined);
    }
    const active = this.#active;
    if (!active) return;
    if (saveBeforeClose && active.timeline.kind === "desynced") {
      throw new CheckpointError({
        code: "restore_failed",
        message:
          "Tracker is out of sync after a failed checkpoint restore. Retry restoring a checkpoint or close BizHawk without saving.",
      });
    }
    this.#stopAutoCheckpointTimer();
    const run = (async () => {
      try {
        if (saveBeforeClose) {
          await this.#sessionOps.drain();
          if (active.timeline.kind === "desynced") {
            throw new CheckpointError({
              code: "restore_failed",
              message:
                "Tracker is out of sync after a failed checkpoint restore. Retry restoring a checkpoint or close BizHawk without saving.",
            });
          }
        }
        if (this.#active !== active) return;
        await active.session.close(saveBeforeClose);
        if (this.#active === active) {
          this.#resetActiveSessionState();
          this.#enqueueUnsavedExitReconcile(active.attemptId);
        }
        await this.#drainPendingCheckpointSaves();
        await this.#eventOps.drain();
      } catch (err) {
        if (this.#active === active) {
          this.#startAutoCheckpointTimer();
        }
        throw err;
      }
    })();
    this.#closeInFlight = run;
    try {
      await run;
    } finally {
      if (this.#closeInFlight === run) {
        this.#closeInFlight = null;
      }
    }
  }
}
