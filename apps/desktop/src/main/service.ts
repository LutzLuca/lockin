import { createHash, randomUUID } from "node:crypto";
import { copyFile, mkdir, open, rm, stat, writeFile } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import { SqliteClient } from "@effect/sql-sqlite-node";
import {
  DEFAULT_RUN_RULES,
  MAX_PRESET_DECODED_BYTES,
  normalizeRunRules,
  resolveLiveLevelCapView,
  type ApplyBagEditsInput,
  type ApplySoulLinkOverrideInput,
  type AttemptCheckpointRecord,
  type AttemptEventRecord,
  type AttemptRecord,
  type AttemptStatus,
  type AttemptTrackerView,
  type ChallengeWithAttempts,
  type CreateChallengeInput,
  type CreateSyncRoomInput,
  type EditPartyPokemonInput,
  type GameSystem,
  type JoinSyncRoomInput,
  type KickSyncMemberInput,
  type LevelCapOverride,
  type LiveBagState,
  type LiveGameState,
  type LiveLevelCapView,
  type LivePokemonEditorState,
  type LiveSessionStatus,
  type PlayerCorrectionPayload,
  type PromoteSyncRoomInput,
  type RomIdentity,
  type RomLibraryEntry,
  type RoomPresetPayload,
  type RulePresetRecord,
  type RunRules,
  type SaveRulePresetInput,
  type ScanRomFolderResult,
  type SetDebugPokemonIgnoredInput,
  type SoulLinkRoomSnapshot,
  type SpawnPokemonInput,
  type SpawnPokemonResult,
  type SteadyRepelStatus,
  type ToolSettings,
  type ToolStatus,
  type UndoPokemonEditResult,
  type UpdateChallengeRulesInput,
  type UpdateRoomSetupInput,
  type UpdateSyncRulesInput,
  type VoteNextRunInput,
} from "@lockin/domain";
import { Effect, Layer, ManagedRuntime } from "effect";
import { AutoBattleStyleController } from "./battle-style-auto.ts";
import { BizHawkSession, createIdleSessionStatus } from "./bizhawk.ts";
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
  SUPPORTED_LIVE_GAMES_LABEL,
  buildProfileKnownAreas,
  createLiveAssembler,
  detectMemoryProfile,
  getAreaKeyNamespace,
  getGameBagAdapter,
  getGameBossMilestones,
  isTrackableLocationId,
  loadGameRomProfile,
  resolveProfileAreaName,
  type GameBagAdapter,
  type GameRomProfile,
} from "./game-profile.ts";
import { PokemonEditorController } from "./pokemon-editor-controller.ts";
import { detectJavaVersion, runRandomizer } from "./randomizer.ts";
import { inspectRomFile, inspectRomHeader } from "./rom.ts";
import {
  addRomToLibrary,
  matchRomInLibrary,
  refreshRomLibrary,
  scanRomFolderToLibrary,
  type RomLibraryStore,
} from "./rom-library.ts";
import { applySafeRegionEdit, type SafeRamRegionReadResult } from "./safe-ram.ts";
import { SoulLinkManager } from "./sync/manager.ts";
import { LiveObservationDetector, type DetectedEvent } from "./tracker/detector.ts";
import {
  aggregateChallengeHistoryStats,
  summarizeAttemptTracker,
} from "./tracker/history-stats.ts";
import { projectAttemptState, resolveLocalEffectiveRules } from "./tracker/projector.ts";

function liveGameStateFingerprint(state: LiveGameState | null): string {
  if (!state) return "null";
  return JSON.stringify({
    epoch: state.epoch,
    scene: state.scene,
    location: state.location,
    trainer: state.trainer,
    hasPokeballs: state.hasPokeballs,
    currentBox: state.currentBox,
    boxedCount: state.boxedCount,
    warning: state.warning,
    party: state.party,
    battle: state.battle,
    e4HealingItemCount: state.e4HealingItemCount ?? null,
    repelActive: (state.repelSteps ?? 0) > 0,
  });
}

export class LockinService {
  readonly #dataDir: string;
  readonly #runtime: ManagedRuntime.ManagedRuntime<LockinDb, never>;
  readonly #listeners = new Set<(status: LiveSessionStatus) => void>();
  readonly #gameStateListeners = new Set<(state: LiveGameState | null) => void>();
  readonly #trackerListeners = new Set<(view: AttemptTrackerView | null) => void>();
  readonly #eventListeners = new Set<
    (attemptId: string, appended: readonly AttemptEventRecord[]) => void
  >();
  #activeSession: BizHawkSession | null = null;
  #activeAttemptId: string | null = null;
  #activeDetector: LiveObservationDetector | null = null;
  #activeRomProfile: GameRomProfile | null = null;
  #activeEvents: AttemptEventRecord[] = [];
  #sessionReserved = false;
  #lastStatus: LiveSessionStatus = createIdleSessionStatus();
  #lastGameState: LiveGameState | null = null;
  #lastGameStateFingerprint = "null";
  #lastTrackerView: AttemptTrackerView | null = null;
  #debugTrace: DebugTraceRecorder | null = null;
  #eventWriteChain: Promise<void> = Promise.resolve();
  #ramOpChain: Promise<void> = Promise.resolve();
  #ramOpActiveCount = 0;
  #checkpointOpChain: Promise<void> = Promise.resolve();
  #checkpointOpActiveCount = 0;
  #autoCheckpointPolicy: AutoCheckpointPolicy = DEFAULT_AUTO_CHECKPOINT_POLICY;
  readonly #autoCheckpointTracker = new AutoCheckpointTracker();
  #autoCheckpointTimer: NodeJS.Timeout | null = null;
  readonly #starterCandyPersistedAttempts = new Set<string>();
  readonly #starterCandyGrantedInSession = new Set<string>();
  readonly #starterCandyFailedAttempts = new Set<string>();
  readonly #starterCandyInFlight = new Set<string>();
  readonly #autoBattleStyle: AutoBattleStyleController;
  readonly #pokemonEditor: PokemonEditorController;
  readonly #soulLink: SoulLinkManager;
  #activeChallengeId: string | null = null;
  #activeAttemptInitialRules: RunRules = DEFAULT_RUN_RULES;
  #activeLevelCapOverride: LevelCapOverride | null = null;
  #lastOverLevelCapKey = "";
  #battleEntryEpoch: number | null = null;
  #sawNonBattleInEpoch = false;
  #battleEntryKey: string | null = null;
  #battleEntryLevels: ReadonlyMap<string, number> | null = null;

  constructor(dataDir: string) {
    this.#dataDir = dataDir;
    const dbPath = join(dataDir, "lockin.sqlite");
    const dbLayer = LockinDb.layer.pipe(
      Layer.provide(SqliteClient.layer({ filename: dbPath })),
      Layer.orDie,
    );
    this.#runtime = ManagedRuntime.make(dbLayer);
    this.#autoBattleStyle = new AutoBattleStyleController({
      hasPersisted: (attemptId) => this.#runDb((db) => db.hasBattleStyleSetApplied(attemptId)),
      markPersisted: (attemptId, atMs) =>
        this.#runDb((db) => db.markBattleStyleSetApplied(attemptId, atMs)),
      enqueueRamOp: (fn) => this.#serializeRamOp(fn),
    });
    this.#pokemonEditor = new PokemonEditorController({
      enqueueRamOp: (fn) => this.#serializeRamOp(fn),
      getSessionContext: () => {
        const session = this.#activeSession;
        const attemptId = this.#activeAttemptId;
        if (!session || !attemptId) return null;
        return {
          attemptId,
          memoryProfile: session.status.memoryProfile,
          connected: session.status.state === "connected",
          ramClient: session,
          romProfile: this.#activeRomProfile,
          liveState: this.#lastGameState,
          detector: this.#activeDetector,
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
      getActiveLiveContext: () => ({
        attemptId: this.#activeAttemptId,
        liveState: this.#lastStatus.state === "connected" ? this.#lastGameState : null,
        romProfile: this.#activeRomProfile,
        activeBattleId:
          this.#lastStatus.state === "connected"
            ? (this.#activeDetector?.getActiveBattleId() ?? null)
            : null,
        overLevelCapInstanceKeys:
          this.#lastStatus.state === "connected"
            ? (this.#lastTrackerView?.levelCap?.violations.map((v) => v.instanceKey) ?? [])
            : [],
        debugIgnoredInstanceKeys: this.#pokemonEditor.debugIgnoredInstanceKeys,
        resolveAreaName: (areaKey) => resolveProfileAreaName(this.#activeRomProfile, areaKey),
        knownAreas: buildProfileKnownAreas(this.#activeRomProfile),
      }),
      onPartnerStateChanged: () => {
        this.#syncActiveDetectorWithSoulLink();
        if (this.#activeAttemptId) {
          const eff = this.#resolveEffectiveRulesForActiveAttempt(this.#activeAttemptId);
          this.#autoBattleStyle.setDefaultEnabled(eff.rules.battleStyleSet);
          const prevOverCapKey = this.#lastOverLevelCapKey;
          const nextView = this.#recomputeActiveTrackerView();
          const overCapKey =
            nextView?.levelCap?.violations.map((v) => v.instanceKey).join(",") ?? "";
          if (overCapKey !== prevOverCapKey) {
            this.#soulLink.notifyLiveStateUpdated(true);
          }
          if (this.#lastGameState) {
            this.#maybeAutoGrantStarterRareCandies(this.#activeAttemptId, this.#lastGameState);
            this.#maybeAutoApplyDefaultBattleStyle(this.#activeAttemptId, this.#lastGameState);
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
      readPresetFileForSetup: (presetPath) => this.#readPresetFileForSetup(presetPath),
    });
  }

  #syncActiveDetectorWithSoulLink(): void {
    if (!this.#activeAttemptId || !this.#activeDetector) return;
    const ctx = this.#soulLink.getSharedDupesContextForAttempt(this.#activeAttemptId);
    this.#activeDetector.setExternalExcludedFamilies(ctx.externalExcludedFamilies);
    this.#activeDetector.setDisableGrindingSuppression(ctx.boundToSharedDupesRoom);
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
    await this.#soulLink.init();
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
    this.#activeSession = null;
    this.#activeChallengeId = null;
    this.#activeAttemptId = null;
    this.#activeAttemptInitialRules = DEFAULT_RUN_RULES;
    this.#activeDetector = null;
    this.#activeRomProfile = null;
    this.#activeEvents = [];
    this.#starterCandyGrantedInSession.clear();
    this.#starterCandyFailedAttempts.clear();
    this.#autoBattleStyle.onSessionEnded();
    this.#activeLevelCapOverride = null;
    this.#pokemonEditor.onSessionEnded();
    this.#resetBattleEntryTracking();
    this.#sessionReserved = false;
    this.#publishGameState(null);
    this.#publishTrackerView(null);
  }

  #resolveEffectiveRulesForActiveAttempt(attemptId: string): {
    readonly source: "room" | "local";
    readonly rules: RunRules;
  } {
    const roomRules = this.#soulLink.getEffectiveRulesForAttempt(attemptId);
    if (roomRules.boundToRoom && roomRules.rules) {
      return { source: "room", rules: roomRules.rules };
    }
    return {
      source: "local",
      rules: resolveLocalEffectiveRules(this.#activeAttemptInitialRules, this.#activeEvents),
    };
  }

  async dispose(): Promise<void> {
    this.#stopAutoCheckpointTimer();
    this.#soulLink.dispose();
    const session = this.#activeSession;
    if (session) {
      await session.close(false).catch(() => undefined);
      if (this.#activeSession === session) {
        this.#activeSession = null;
      }
    }
    this.#sessionReserved = false;
    await this.#eventWriteChain.catch(() => undefined);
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
    this.#lastOverLevelCapKey =
      next?.levelCap?.violations.map((v) => v.instanceKey).join(",") ?? "";
    if (next && this.#activeDetector && next.attemptId === this.#activeAttemptId) {
      this.#activeDetector.setSuppressedSlots(
        next.areaSlots
          .filter((slot) => slot.status === "caught")
          .map((slot) => ({
            areaKindKey: `${slot.areaKey}:${slot.encounterKind}`,
            primaryPokemonId: slot.primaryPokemonId,
          })),
      );
    }
    for (const listener of this.#trackerListeners) {
      listener(next);
    }
  }

  #computeActiveLevelCapView(): LiveLevelCapView | null {
    const attemptId = this.#activeAttemptId;
    if (!attemptId) return null;
    const profileId =
      this.#activeSession?.status.memoryProfile ?? this.#activeRomProfile?.profileId ?? null;
    const milestones = getGameBossMilestones(profileId, this.#activeRomProfile);
    if (milestones.length === 0) return null;

    const resolved = this.#resolveEffectiveRulesForActiveAttempt(attemptId);
    const rule = resolved.rules.levelCapRule;
    const ruleSource = resolved.source;
    const state = this.#lastGameState;
    const progress = state?.trainer
      ? {
          badges: state.trainer.badges,
          bossProgressMask: state.trainer.bossProgressMask ?? 0,
        }
      : null;

    const battleTrainerIds: number[] = [];
    if (typeof state?.battle?.trainerId === "number") {
      battleTrainerIds.push(state.battle.trainerId);
    }
    if (typeof state?.battle?.trainerId2 === "number") {
      battleTrainerIds.push(state.battle.trainerId2);
    }

    const view = resolveLiveLevelCapView({
      milestones,
      progress,
      override: this.#activeLevelCapOverride,
      rule,
      scope: resolved.rules.levelCapScope,
      ruleSource,
      party: (state?.party ?? []).filter(
        (mon) => !this.#pokemonEditor.debugIgnoredInstanceKeys.has(mon.instanceKey),
      ),
      inBattle: state?.battle !== null && state?.battle !== undefined,
      battleTrainerIds,
      battleEntryLevels: this.#battleEntryLevels,
    });
    if (this.#activeLevelCapOverride?.kind === "milestone" && view.override === null) {
      this.#activeLevelCapOverride = null;
      this.#enqueueClearDefeatedMilestoneOverride(attemptId);
    }
    return view;
  }

  #enqueueClearDefeatedMilestoneOverride(attemptId: string): void {
    const clearPromise = this.#eventWriteChain
      .catch(() => undefined)
      .then(async () => {
        if (this.#activeAttemptId === attemptId && this.#activeLevelCapOverride !== null) {
          return;
        }
        await this.#runDb((db) => db.setAttemptLevelCapOverride(attemptId, null));
      })
      .catch(() => undefined);
    this.#eventWriteChain = clearPromise;
  }

  #recomputeActiveTrackerView(): AttemptTrackerView | null {
    if (!this.#activeAttemptId) {
      this.#publishTrackerView(null);
      return null;
    }
    const levelCap = this.#computeActiveLevelCapView();
    const soulLinkTracker = this.#soulLink.getProjectedTrackerForAttempt(this.#activeAttemptId);
    if (soulLinkTracker) {
      const nextView: AttemptTrackerView = { ...soulLinkTracker, levelCap };
      this.#publishTrackerView(nextView);
      return nextView;
    }
    const profile = this.#activeRomProfile;
    const view: AttemptTrackerView = {
      ...projectAttemptState(this.#activeAttemptId, this.#activeEvents, {
        rules: this.#activeAttemptInitialRules,
        liveState: this.#lastGameState,
        debugIgnoredInstanceKeys: this.#pokemonEditor.debugIgnoredInstanceKeys,
        resolveAreaName: (areaKey) => resolveProfileAreaName(profile, areaKey),
        areaKeyNamespace: getAreaKeyNamespace(profile?.profileId ?? null),
        isTrackableLocationId: (locId) => isTrackableLocationId(locId, profile?.profileId ?? null),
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

  updateSyncRules(input: UpdateSyncRulesInput): Promise<SoulLinkRoomSnapshot> {
    return this.#soulLink.updateRules(input);
  }

  applySoulLinkOverride(input: ApplySoulLinkOverrideInput): Promise<SoulLinkRoomSnapshot> {
    return this.#soulLink.applyLinkOverride(input);
  }

  async getAttemptTrackerView(attemptId: string): Promise<AttemptTrackerView> {
    await this.#eventWriteChain.catch(() => undefined);
    if (this.#activeAttemptId === attemptId) {
      return (
        this.#recomputeActiveTrackerView() ??
        projectAttemptState(attemptId, this.#activeEvents, {
          rules: this.#activeAttemptInitialRules,
          liveState: this.#lastGameState,
          debugIgnoredInstanceKeys: this.#pokemonEditor.debugIgnoredInstanceKeys,
          resolveAreaName: (areaKey) => resolveProfileAreaName(this.#activeRomProfile, areaKey),
          knownAreas: buildProfileKnownAreas(this.#activeRomProfile),
        })
      );
    }
    const attempt = await this.#runDb((db) => db.getAttemptById(attemptId));
    if (!attempt) {
      throw new Error(`Attempt not found: ${attemptId}`);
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
    await this.#eventWriteChain.catch(() => undefined);
    return this.#runDb((db) => db.listAttemptEvents(attemptId));
  }

  async appendPlayerCorrection(
    attemptId: string,
    payload: PlayerCorrectionPayload,
  ): Promise<AttemptEventRecord> {
    const observation = this.#soulLink.getObservationCursorForAttempt(attemptId);
    const resultPromise = this.#eventWriteChain
      .catch(() => undefined)
      .then(async () => {
        const rows = await this.#runDb((db) =>
          db.appendAttemptEvents(attemptId, [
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
          ]),
        );
        const inserted = rows[0];
        if (!inserted) {
          throw new Error("Failed to persist player correction event.");
        }
        if (this.#activeAttemptId === attemptId) {
          this.#activeEvents.push(inserted);
          if (this.#activeDetector) {
            this.#activeDetector.applyPlayerCorrection(payload);
          }
          this.#recomputeActiveTrackerView();
        }
        this.#soulLink.notifyLocalEventsAppended(attemptId);
        for (const listener of this.#eventListeners) {
          listener(attemptId, rows);
        }
        return inserted;
      });
    this.#eventWriteChain = resultPromise.then(
      () => undefined,
      () => undefined,
    );
    return resultPromise;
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
    this.#eventWriteChain = this.#eventWriteChain
      .catch(() => undefined)
      .then(async () => {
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
          if (this.#activeAttemptId === attemptId) {
            this.#activeEvents.push(...rows);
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
    const opPromise = this.#eventWriteChain
      .catch(() => undefined)
      .then(async () => {
        await this.#runDb((db) => db.setAttemptLevelCapOverride(attemptId, override));
        if (this.#activeAttemptId === attemptId) {
          const prevOverCapKey = this.#lastOverLevelCapKey;
          this.#activeLevelCapOverride = override;
          const view = this.#recomputeActiveTrackerView();
          const nextOverCapKey =
            view?.levelCap?.violations.map((v) => v.instanceKey).join(",") ?? "";
          if (nextOverCapKey !== prevOverCapKey) {
            this.#soulLink.notifyLiveStateUpdated(true);
          }
          if (view) return view;
        }
        return null;
      });
    this.#eventWriteChain = opPromise.then(
      () => undefined,
      () => undefined,
    );
    const activeView = await opPromise;
    return activeView ?? this.getAttemptTrackerView(attemptId);
  }

  #resetBattleEntryTracking(): void {
    this.#battleEntryEpoch = null;
    this.#sawNonBattleInEpoch = false;
    this.#battleEntryKey = null;
    this.#battleEntryLevels = null;
  }

  #publishGameState(next: LiveGameState | null, nextFingerprint?: string): void {
    const prevScene = this.#lastGameState?.scene ?? null;
    this.#lastGameState = next;
    this.#lastGameStateFingerprint = nextFingerprint ?? liveGameStateFingerprint(next);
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
          this.#activeDetector?.getActiveBattleId() ?? `${next.epoch}:${next.battle.dtoAddr}`;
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
    if (this.#activeAttemptId) {
      this.#recomputeActiveTrackerView();
    }
    const sceneChanged = prevScene !== (next?.scene ?? null);
    this.#soulLink.notifyLiveStateUpdated(sceneChanged || next === null);
  }

  async getSettings(): Promise<ToolSettings> {
    return this.#runDb((db) => db.getToolSettings);
  }

  async saveSettings(settings: ToolSettings): Promise<ToolSettings> {
    const saved = await this.#runDb((db) =>
      db.saveToolSettings({
        ...settings,
        showStatusEffects: settings.showStatusEffects ?? false,
        showAbilitiesAndItems: settings.showAbilitiesAndItems ?? false,
      }),
    );
    this.#autoCheckpointPolicy = resolveAutoCheckpointPolicy(saved);
    void this.#soulLink.refreshLobbyReadiness();
    return saved;
  }

  async listRulePresets(): Promise<readonly RulePresetRecord[]> {
    return this.#runDb((db) => db.listRulePresets());
  }

  async saveRulePreset(input: SaveRulePresetInput): Promise<RulePresetRecord> {
    const trimmedName = input.name.trim();
    if (!trimmedName) {
      throw new Error("Preset name is required.");
    }
    const now = Date.now();
    const existingList = await this.listRulePresets();
    const existing = input.id ? existingList.find((p) => p.id === input.id) : undefined;
    const record: RulePresetRecord = {
      id: existing?.id ?? input.id ?? randomUUID(),
      name: trimmedName,
      rules: normalizeRunRules(input.rules),
      createdAtMs: existing?.createdAtMs ?? now,
      updatedAtMs: now,
    };
    await this.#runDb((db) => db.saveRulePreset(record));
    return record;
  }

  async deleteRulePreset(id: string): Promise<void> {
    await this.#runDb((db) => db.deleteRulePreset(id));
  }

  async updateChallengeRules(input: UpdateChallengeRulesInput): Promise<void> {
    const normalized = normalizeRunRules(input.rules);
    await this.#runDb((db) => db.updateChallengeRules(input.challengeId, normalized, Date.now()));
    const targetAttemptId =
      input.attemptId !== undefined
        ? input.attemptId
        : this.#activeChallengeId === input.challengeId
          ? this.#activeAttemptId
          : null;
    if (targetAttemptId) {
      await this.appendPlayerCorrection(targetAttemptId, {
        type: "player_correction",
        action: "set_rules",
        rules: normalized,
        applyMode: input.applyMode ?? "retroactive",
      });
      if (this.#activeAttemptId === targetAttemptId) {
        const eff = this.#resolveEffectiveRulesForActiveAttempt(targetAttemptId);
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
      listRecords: () => this.#runDb((db) => db.listRomLibraryRecords()),
      upsertRecord: (row) => this.#runDb((db) => db.upsertRomLibraryRecord(row)),
      updateRecordIfExists: (row) => this.#runDb((db) => db.updateRomLibraryRecordIfExists(row)),
      deleteRecord: (id) => this.#runDb((db) => db.deleteRomLibraryRecord(id)),
    };
  }

  listRomLibrary(): Promise<readonly RomLibraryEntry[]> {
    return refreshRomLibrary(this.#romLibraryStore());
  }

  async addRomToLibrary(filePath: string): Promise<RomLibraryEntry> {
    const entry = await addRomToLibrary(filePath, this.#romLibraryStore());
    void this.#soulLink.refreshLobbyReadiness();
    return entry;
  }

  async scanRomFolderToLibrary(dirPath: string): Promise<ScanRomFolderResult> {
    const result = await scanRomFolderToLibrary(dirPath, this.#romLibraryStore());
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
        throw new Error("Selected .rnqs preset path is not a file.");
      }
      if (info.size === 0) {
        throw new Error("Selected .rnqs preset file is empty.");
      }
      if (info.size > MAX_PRESET_DECODED_BYTES) {
        throw new Error(
          `Randomizer preset file is too large (${info.size} bytes; max ${MAX_PRESET_DECODED_BYTES} bytes).`,
        );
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
        throw new Error("Selected .rnqs preset file is empty.");
      }
      if (totalRead > MAX_PRESET_DECODED_BYTES) {
        throw new Error(
          `Randomizer preset file exceeds maximum size of ${MAX_PRESET_DECODED_BYTES} bytes.`,
        );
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
        throw new Error("Room has no selected game to provision.");
      }
      const romLibrary = await this.listRomLibrary();
      const matchedRom = matchRomInLibrary(romLibrary, {
        gameId: freshRoom.setup.gameId,
        preferredSha256: freshRoom.setup.preferredRomSha256,
      });
      if (!matchedRom) {
        const label = freshRoom.setup.gameLabel ?? freshRoom.setup.gameId;
        throw new Error(
          `No matching supported ROM found in ROM Library for ${label}. Add it in Setup and click Retry.`,
        );
      }

      let syncedPresetPath: string | null = null;
      if (freshRoom.setup.preset) {
        const presetBytes = Buffer.from(freshRoom.setup.preset.bytesBase64, "base64");
        const actualSha = createHash("sha256").update(presetBytes).digest("hex");
        if (actualSha !== freshRoom.setup.preset.sha256.toLowerCase()) {
          throw new Error("Synced randomizer preset checksum mismatch.");
        }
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
          rules: normalizeRunRules(freshRoom.rules),
        },
        { linkSyncRoomId: freshRoom.id, firstAttemptNumber: runNumber },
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
      throw new Error(`Linked challenge not found: ${challengeId}`);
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
        throw new Error(
          `Base ROM at "${challenge.baseRomPath}" is unavailable or modified and no exact SHA-256 match was found in ROM Library. Re-add the original ROM and click Retry.`,
        );
      }
      await this.#runDb((db) =>
        db.updateChallengeBaseRom(challenge.id, relocated.filePath, relocated.sha256, Date.now()),
      );
    }

    const attempt = await this.createAttempt(challengeId, challenge.presetPath !== null, runNumber);
    return { challengeId, attemptId: attempt.id };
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
    const [challenges, allEvents] = await Promise.all([
      this.#runDb((db) => db.listChallengesWithAttempts),
      this.#runDb((db) => db.listAllAttemptEvents()),
    ]);
    const eventsByAttempt = new Map<string, AttemptEventRecord[]>();
    for (const ev of allEvents) {
      const list = eventsByAttempt.get(ev.attemptId);
      if (list) {
        list.push(ev);
      } else {
        eventsByAttempt.set(ev.attemptId, [ev]);
      }
    }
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

  async #prepareAttemptFiles(params: {
    readonly challengeId: string;
    readonly attemptId: string;
    readonly baseRomPath: string;
    readonly system: GameSystem;
    readonly presetPath: string | null;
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
        throw new Error("Cannot randomize attempt: no .rnqs preset configured on this challenge.");
      }
      const settings = await this.getSettings();
      if (!settings.randomizerJarPath) {
        throw new Error("Cannot randomize attempt: PokeRandoZX.jar path is not configured.");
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
          throw new Error("Cannot randomize attempt: PokeRandoZX.jar path is not configured.");
        }
        const result = await this.#runtime.runPromise(
          runRandomizer({
            javaPath: settings.javaPath,
            randomizerJarPath: settings.randomizerJarPath,
            inputRomPath: params.baseRomPath,
            outputRomPath: attemptRomPath,
            presetPath: params.presetPath,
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
    options?: { readonly linkSyncRoomId?: string; readonly firstAttemptNumber?: number },
  ): Promise<{
    readonly challenge: ChallengeWithAttempts;
    readonly attempt: AttemptRecord;
  }> {
    const trimmedName = input.name.trim();
    if (!trimmedName) {
      throw new Error("Challenge name is required.");
    }
    const rom = await this.inspectRom(input.romPath);
    const now = Date.now();
    const challengeId = randomUUID();
    const attemptId = randomUUID();

    const prepared = await this.#prepareAttemptFiles({
      challengeId,
      attemptId,
      baseRomPath: input.romPath,
      system: rom.system,
      presetPath: input.presetPath,
      randomize: input.randomizeFirstAttempt,
    });

    try {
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
            presetPath: input.presetPath,
            rules: normalizeRunRules(input.rules),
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
            initialRules: normalizeRunRules(input.rules),
            createdAtMs: now,
            updatedAtMs: now,
          },
          options?.linkSyncRoomId ? { linkSyncRoomId: options.linkSyncRoomId } : undefined,
        ),
      );
    } catch (err) {
      await rm(prepared.attemptDir, { recursive: true, force: true }).catch(() => undefined);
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
      throw new Error(`Challenge not found: ${challengeId}`);
    }

    const currentBase = await this.inspectRom(challenge.baseRomPath);
    if (currentBase.sha256 !== challenge.baseRomSha256) {
      throw new Error(
        `Base ROM at "${challenge.baseRomPath}" changed since this challenge was created (SHA-256 mismatch).`,
      );
    }

    const attemptId = randomUUID();
    const prepared = await this.#prepareAttemptFiles({
      challengeId,
      attemptId,
      baseRomPath: challenge.baseRomPath,
      system: challenge.system,
      presetPath: challenge.presetPath,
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
    if (this.#activeChallengeId === challengeId) {
      throw new Error("Close the running BizHawk session before deleting this challenge.");
    }
    const linkedRoom = await this.#runDb((db) => db.getSyncRoomByChallengeId(challengeId));
    if (linkedRoom) {
      throw new Error(
        `Leave the linked Soul Link room (${linkedRoom.roomCode}) before deleting this challenge.`,
      );
    }
    await this.#runDb((db) => db.deleteChallenge(challengeId));
    await rm(join(this.#dataDir, "challenges", challengeId), {
      recursive: true,
      force: true,
    }).catch(() => undefined);
  }

  async launchAttempt(attemptId: string, headlessMute = false): Promise<LiveSessionStatus> {
    if (this.#sessionReserved || this.#activeSession) {
      throw new Error("An emulator session is already running. Close it before launching another.");
    }
    this.#sessionReserved = true;

    let session: BizHawkSession | null = null;
    try {
      const settings = await this.getSettings();
      this.#autoCheckpointPolicy = resolveAutoCheckpointPolicy(settings);
      if (!settings.bizhawkPath) {
        throw new Error("BizHawk (EmuHawk.exe) path is not configured in Tool Setup.");
      }
      const attempt = await this.#runDb((db) => db.getAttemptById(attemptId));
      if (!attempt) {
        throw new Error(`Attempt not found: ${attemptId}`);
      }

      const [romHeader, savedSteadyRepel] = await Promise.all([
        this.#runtime.runPromise(inspectRomHeader(attempt.romPath)).catch(() => null),
        this.#runDb((db) => db.getAttemptSteadyRepel(attempt.id)),
      ]);
      const memoryProfile = detectMemoryProfile(romHeader);

      const traceRecorder = new DebugTraceRecorder(memoryProfile);
      traceRecorder.recordLifecycle("session_start", {
        detail: memoryProfile ?? "unsupported_profile",
      });

      const loadedProfile = memoryProfile
        ? await this.#runtime
            .runPromise(loadGameRomProfile(attempt.romPath, memoryProfile))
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
      let detector: LiveObservationDetector | null = null;
      let lastResyncAtMs = 0;
      let resyncRetryTimer: NodeJS.Timeout | null = null;
      const clearResyncTimer = () => {
        if (resyncRetryTimer) {
          clearTimeout(resyncRetryTimer);
          resyncRetryTimer = null;
        }
      };
      const schedulePcResync = () => {
        if (this.#activeSession !== session || !session) return;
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
            if (this.#activeSession === session && session) {
              lastResyncAtMs = Date.now();
              session.requestResync();
            }
          }, 2000 - elapsed);
        }
      };

      this.#publishGameState(null);

      session = new BizHawkSession({
        bizhawkExePath: settings.bizhawkPath,
        dataDir: this.#dataDir,
        challengeId: attempt.challengeId,
        attemptId: attempt.id,
        attemptDir: attempt.attemptDir,
        romPath: attempt.romPath,
        restoreCheckpointPath: attempt.latestCheckpointPath,
        memoryProfile,
        initialSteadyRepelMode: savedSteadyRepel,
        headlessMute,
        onStatusChange: (status) => {
          if (this.#activeSession !== session) return;
          const prevStatusState = this.#lastStatus.state;
          this.#lastStatus = status;
          if (status.state === "idle" || status.state === "error") {
            clearResyncTimer();
            traceRecorder.recordLifecycle("session_closed", { detail: status.state });
            this.#resetActiveSessionState();
          } else if (
            prevStatusState !== status.state &&
            (prevStatusState === "connected" || status.state === "connected")
          ) {
            this.#soulLink.notifyLiveStateUpdated(true);
          }
          for (const listener of this.#listeners) {
            listener(status);
          }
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
              createdAtMs: info.atMs,
            }),
          );
          if (this.#activeSession === session) {
            this.#autoCheckpointTracker.onCheckpointSaved(info.atMs, info.frame);
          }
          if (this.#starterCandyGrantedInSession.has(attempt.id)) {
            await this.#runDb((db) => db.markStarterRareCandiesGranted(attempt.id, info.atMs));
            this.#starterCandyPersistedAttempts.add(attempt.id);
          }
          await this.#autoBattleStyle.onCheckpointSaved(attempt.id, info.atMs);
          if (session) {
            const { enabled, pending } = session.status.steadyRepel;
            const persistedMode = enabled ? "on" : pending ? "pending_clear" : "off";
            await this.#runDb((db) => db.setAttemptSteadyRepel(attempt.id, persistedMode));
          }
          if (info.kind === "auto") {
            await this.#pruneAutoCheckpoints(attempt.id, info.checkpointPath);
          }
        },
        onRamSnapshot: (snapshot) => {
          if (!assembler || this.#activeSession !== session) return;
          if (snapshot.reason === "restore") {
            this.#starterCandyGrantedInSession.delete(attempt.id);
            this.#starterCandyFailedAttempts.delete(attempt.id);
            this.#pokemonEditor.onEpochRestored(snapshot.epoch);
          }
          const decoded = assembler.applyRamSnapshot(snapshot);
          if (decoded) {
            this.#autoCheckpointTracker.observeLiveState(decoded, snapshot.reason === "restore");
            const fp = liveGameStateFingerprint(decoded);
            if (
              snapshot.reason === "heartbeat" &&
              this.#lastGameState !== null &&
              fp === this.#lastGameStateFingerprint
            ) {
              this.#maybeAutoGrantStarterRareCandies(attempt.id, decoded);
              this.#maybeAutoApplyDefaultBattleStyle(attempt.id, decoded);
              return;
            }
            if (detector) {
              this.#enqueueDetectedEvents(attempt.id, detector.observe(decoded), traceRecorder);
            }
            this.#publishGameState(decoded, fp);
            this.#maybeAutoGrantStarterRareCandies(attempt.id, decoded);
            this.#maybeAutoApplyDefaultBattleStyle(attempt.id, decoded);
          }
        },
        onPcBoxesDelta: (delta) => {
          if (!assembler || this.#activeSession !== session) return;
          const result = assembler.applyPcBoxesDelta(delta);
          if (result.needsResync) {
            schedulePcResync();
          } else {
            clearResyncTimer();
          }
          if (result.state) {
            if (detector) {
              this.#enqueueDetectedEvents(
                attempt.id,
                detector.observe(result.state),
                traceRecorder,
              );
            }
            this.#publishGameState(result.state);
          }
        },
        onBridgeEvent: (ev) => {
          if (this.#activeSession !== session) return;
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

      // Serialize history load, detector creation, and active-state installation with event writes
      // so corrections saved concurrently during launch are never missed by the live session.
      const installPromise = this.#eventWriteChain
        .catch(() => undefined)
        .then(async () => {
          const [existingEvents, savedDebugPokemon] = await Promise.all([
            this.#runDb((db) => db.listAttemptEvents(attempt.id)),
            this.#runDb((db) => db.listAttemptDebugPokemon(attempt.id)),
          ]);
          const mutableEvents = [...existingEvents];
          if (assembler !== null) {
            const sharedCtx = this.#soulLink.getSharedDupesContextForAttempt(attempt.id);
            const projectedForAttempt =
              this.#soulLink.getProjectedTrackerForAttempt(attempt.id) ??
              (await this.#soulLink.projectOfflineAttemptTracker(
                attempt.id,
                attempt.challengeId,
                (areaKey) => resolveProfileAreaName(loadedProfile, areaKey),
                buildProfileKnownAreas(loadedProfile),
                (locId) => isTrackableLocationId(locId, loadedProfile?.profileId ?? memoryProfile),
                getAreaKeyNamespace(loadedProfile?.profileId ?? memoryProfile),
              ));
            const initialSuppressedSlots = projectedForAttempt
              ? projectedForAttempt.areaSlots
                  .filter((slot) => slot.status === "caught")
                  .map((slot) => ({
                    areaKindKey: `${slot.areaKey}:${slot.encounterKind}`,
                    primaryPokemonId: slot.primaryPokemonId,
                  }))
              : undefined;
            detector = new LiveObservationDetector(mutableEvents, undefined, {
              externalExcludedFamilies: sharedCtx.externalExcludedFamilies,
              disableGrindingSuppression: sharedCtx.boundToSharedDupesRoom,
              debugIgnoredPokemon: savedDebugPokemon,
              ...(initialSuppressedSlots !== undefined ? { initialSuppressedSlots } : {}),
            });
          }
          const roomRulesAtLaunch = this.#soulLink.getEffectiveRulesForAttempt(attempt.id);
          const launchRules =
            roomRulesAtLaunch.boundToRoom && roomRulesAtLaunch.rules
              ? roomRulesAtLaunch.rules
              : resolveLocalEffectiveRules(attempt.initialRules, existingEvents);
          const [savedLevelCapOverride] = await Promise.all([
            this.#runDb((db) => db.getAttemptLevelCapOverride(attempt.id)),
            this.#autoBattleStyle.prepareAttemptSession({
              attemptId: attempt.id,
              isFreshAttempt: attempt.latestCheckpointPath === null && existingEvents.length === 0,
              defaultEnabled: launchRules.battleStyleSet,
            }),
          ]);
          this.#activeChallengeId = attempt.challengeId;
          this.#activeAttemptInitialRules = attempt.initialRules;
          this.#activeLevelCapOverride = savedLevelCapOverride;
          this.#pokemonEditor.prepareAttemptSession(savedDebugPokemon);
          this.#autoCheckpointTracker.reset(existingEvents);
          this.#resetBattleEntryTracking();
          this.#activeSession = session;
          this.#activeAttemptId = attempt.id;
          this.#activeDetector = detector;
          this.#activeRomProfile = loadedProfile;
          this.#activeEvents = mutableEvents;
          this.#recomputeActiveTrackerView();
          this.#soulLink.notifyLiveStateUpdated(true);
        });
      this.#eventWriteChain = installPromise.then(
        () => undefined,
        () => undefined,
      );
      await installPromise;

      await session.start();
      this.#debugTrace = traceRecorder;
      this.#startAutoCheckpointTimer();
      return session.status;
    } catch (err) {
      if (this.#activeSession === session) {
        this.#resetActiveSessionState();
      } else {
        this.#sessionReserved = false;
      }
      throw err;
    }
  }

  #serializeCheckpointOp<T>(fn: () => Promise<T>): Promise<T> {
    this.#checkpointOpActiveCount += 1;
    const run = this.#checkpointOpChain
      .catch(() => undefined)
      .then(fn)
      .finally(() => {
        this.#checkpointOpActiveCount = Math.max(0, this.#checkpointOpActiveCount - 1);
      });
    this.#checkpointOpChain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  saveCheckpoint(): Promise<string> {
    return this.#serializeCheckpointOp(async () => {
      await this.#ramOpChain.catch(() => undefined);
      if (!this.#activeSession) {
        throw new Error("No active emulator session.");
      }
      return this.#activeSession.saveCheckpoint({
        kind: "manual",
        reason: "manual",
        label: "Manual",
      });
    });
  }

  async listAttemptCheckpoints(attemptId: string): Promise<readonly AttemptCheckpointRecord[]> {
    const rows = await this.#runDb((db) => db.listAttemptCheckpoints(attemptId));
    const stats = await Promise.all(rows.map((cp) => stat(cp.filePath).catch(() => null)));
    const result: AttemptCheckpointRecord[] = [];
    for (let i = 0; i < rows.length; i += 1) {
      const cp = rows[i];
      const info = stats[i];
      if (!cp || !info?.isFile() || info.size === 0) continue;
      result.push({
        id: cp.id,
        attemptId: cp.attemptId,
        kind: cp.kind,
        reason: cp.reason,
        label: cp.label,
        filePath: cp.filePath,
        fileSizeBytes: info.size,
        createdAtMs: cp.createdAtMs,
        isLatest: cp.isLatest,
      });
    }
    return result;
  }

  restoreAttemptCheckpoint(
    attemptId: string,
    checkpointId: string,
  ): Promise<AttemptCheckpointRecord> {
    return this.#serializeCheckpointOp(async () => {
      await this.#ramOpChain.catch(() => undefined);
      const cp = await this.#runDb((db) => db.getAttemptCheckpointById(attemptId, checkpointId));
      if (!cp) {
        throw new Error("Checkpoint not found.");
      }
      const info = await stat(cp.filePath).catch(() => null);
      if (!info?.isFile() || info.size === 0) {
        throw new Error("Checkpoint file is missing from disk.");
      }
      if (this.#activeSession && this.#activeAttemptId === attemptId) {
        if (this.#activeSession.status.state !== "connected") {
          throw new Error(
            "Reconnect or close the active BizHawk session before changing its checkpoint.",
          );
        }
        const loaded = await this.#activeSession.loadCheckpoint(cp.filePath, {
          kind: cp.kind,
          label: cp.label,
          createdAtMs: cp.createdAtMs,
        });
        await this.#runDb((db) =>
          db.setAttemptLatestCheckpoint(attemptId, cp.filePath, cp.createdAtMs),
        );
        this.#autoCheckpointTracker.onCheckpointRestored(loaded.atMs, loaded.frame);
      } else {
        await this.#runDb((db) =>
          db.setAttemptLatestCheckpoint(attemptId, cp.filePath, cp.createdAtMs),
        );
      }
      return {
        id: cp.id,
        attemptId: cp.attemptId,
        kind: cp.kind,
        reason: cp.reason,
        label: cp.label,
        filePath: cp.filePath,
        fileSizeBytes: info.size,
        createdAtMs: cp.createdAtMs,
        isLatest: true,
      };
    });
  }

  deleteAttemptCheckpoint(attemptId: string, checkpointId: string): Promise<void> {
    return this.#serializeCheckpointOp(async () => {
      const cp = await this.#runDb((db) => db.getAttemptCheckpointById(attemptId, checkpointId));
      if (!cp) return;
      // Surface real filesystem errors (e.g. locked file) and keep the DB row tracked until removal succeeds.
      await rm(cp.filePath, { force: true });
      let nextLatest: AttemptCheckpointRecord | null = null;
      if (cp.isLatest) {
        const remaining = await this.listAttemptCheckpoints(attemptId);
        nextLatest = remaining.find((item) => item.id !== checkpointId) ?? null;
      }
      await this.#runDb((db) =>
        db.deleteAttemptCheckpointWithLatest({
          attemptId,
          checkpointId,
          updateLatest: cp.isLatest,
          nextLatestPath: nextLatest?.filePath ?? null,
          nextLatestAtMs: nextLatest?.createdAtMs ?? null,
          updatedAtMs: Date.now(),
        }),
      );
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
    const session = this.#activeSession;
    if (!session || !this.#activeAttemptId) return;
    const decision = this.#autoCheckpointTracker.evaluate({
      nowMs: Date.now(),
      policy: this.#autoCheckpointPolicy,
      session: session.status,
      liveState: this.#lastGameState,
      busy:
        this.#checkpointOpActiveCount > 0 ||
        this.#ramOpActiveCount > 0 ||
        session.isCheckpointBusy(),
    });
    if (!decision) return;
    void this.#serializeCheckpointOp(async () => {
      if (this.#activeSession !== session || !this.#activeAttemptId) return;
      const recheck = this.#autoCheckpointTracker.evaluate({
        nowMs: Date.now(),
        policy: this.#autoCheckpointPolicy,
        session: session.status,
        liveState: this.#lastGameState,
        busy: this.#ramOpActiveCount > 0 || session.isCheckpointBusy(),
      });
      if (!recheck) return;
      try {
        await session.saveCheckpoint({
          kind: "auto",
          reason: recheck.reason,
          label: recheck.label,
        });
      } catch {
        if (this.#activeSession === session) {
          this.#autoCheckpointTracker.onAutoSaveFailed(Date.now());
        }
      }
    });
  }

  #buildLiveBagState(bagAdapter: GameBagAdapter, read: SafeRamRegionReadResult): LiveBagState {
    const profile = this.#activeRomProfile;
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
    this.#ramOpActiveCount += 1;
    const run = this.#ramOpChain
      .catch(() => undefined)
      .then(fn)
      .finally(() => {
        this.#ramOpActiveCount = Math.max(0, this.#ramOpActiveCount - 1);
      });
    this.#ramOpChain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  getLiveBag(): Promise<LiveBagState> {
    return this.#serializeRamOp(async () => {
      const session = this.#activeSession;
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
      const bagAdapter = getGameBagAdapter(session.status.memoryProfile);
      if (!bagAdapter) {
        return {
          supported: false,
          canEdit: false,
          disabledReason: `Bag editing currently supports ${SUPPORTED_LIVE_GAMES_LABEL}.`,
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
    return this.#serializeRamOp(async () => {
      const session = this.#activeSession;
      if (!session || session.status.state !== "connected") {
        throw new Error("BizHawk session is not connected.");
      }
      const bagAdapter = getGameBagAdapter(session.status.memoryProfile);
      if (!bagAdapter) {
        throw new Error(`Bag editing currently supports ${SUPPORTED_LIVE_GAMES_LABEL}.`);
      }
      const res = await applySafeRegionEdit({
        client: session,
        region: "bag",
        computePatches: ({ bytes, auxKey }) =>
          bagAdapter.computeBytePatches(bytes, input.edits, auxKey),
      });
      if (res.changed && this.#activeAttemptId) {
        this.#starterCandyFailedAttempts.delete(this.#activeAttemptId);
      }
      return this.#buildLiveBagState(bagAdapter, res.after);
    });
  }

  setSteadyRepel(enabled: boolean): Promise<SteadyRepelStatus> {
    return this.#serializeRamOp(async () => {
      const session = this.#activeSession;
      if (!session || session.status.state !== "connected") {
        throw new Error("BizHawk session is not connected.");
      }
      if (!session.status.memoryProfile) {
        throw new Error(`Steady Repel currently supports ${SUPPORTED_LIVE_GAMES_LABEL}.`);
      }
      return session.setSteadyRepel(enabled);
    });
  }

  async #ignoreTrackedSpawnIfRecorded(attemptId: string, instanceKey: string): Promise<void> {
    await this.#eventWriteChain.catch(() => undefined);
    const trackedEvent = this.#activeEvents.find(
      (ev) => ev.payload.type === "pokemon_obtained" && ev.payload.instanceKey === instanceKey,
    );
    if (!trackedEvent || trackedEvent.payload.type !== "pokemon_obtained") {
      return;
    }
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
    if (
      state.scene !== "overworld" ||
      !state.trainer ||
      state.battle !== null ||
      this.#activeAttemptId !== attemptId ||
      this.#starterCandyPersistedAttempts.has(attemptId) ||
      this.#starterCandyGrantedInSession.has(attemptId) ||
      this.#starterCandyFailedAttempts.has(attemptId) ||
      this.#starterCandyInFlight.has(attemptId)
    ) {
      return;
    }
    const session = this.#activeSession;
    const bagAdapter = session ? getGameBagAdapter(session.status.memoryProfile) : null;
    if (
      !session ||
      !bagAdapter ||
      session.status.state !== "connected" ||
      session.status.restoreFailed
    ) {
      return;
    }
    if (!this.#resolveEffectiveRulesForActiveAttempt(attemptId).rules.starterRareCandies) {
      return;
    }
    this.#starterCandyInFlight.add(attemptId);
    void this.#serializeRamOp(async () => {
      const stillAuthorized = () =>
        this.#activeSession === session &&
        this.#activeAttemptId === attemptId &&
        session.status.state === "connected" &&
        !session.status.restoreFailed &&
        this.#resolveEffectiveRulesForActiveAttempt(attemptId).rules.starterRareCandies;

      if (!stillAuthorized()) return;
      const alreadyPersisted = await this.#runDb((db) =>
        db.hasStarterRareCandiesGranted(attemptId),
      );
      if (alreadyPersisted) {
        this.#starterCandyPersistedAttempts.add(attemptId);
        return;
      }
      if (!stillAuthorized()) return;
      class NonTransientBagPatchError extends Error {}
      let res: Awaited<ReturnType<typeof applySafeRegionEdit>>;
      try {
        res = await applySafeRegionEdit({
          client: session,
          region: "bag",
          throwIfUneditable: false,
          computePatches: ({ bytes, auxKey }) => {
            if (!stillAuthorized()) return [];
            const existingQty = bagAdapter.readItemQuantity(
              bytes,
              bagAdapter.rareCandyItemId,
              auxKey,
            );
            if (existingQty >= bagAdapter.starterRareCandyQty) return [];
            try {
              return bagAdapter.computeBytePatches(
                bytes,
                [{ itemId: bagAdapter.rareCandyItemId, quantity: bagAdapter.starterRareCandyQty }],
                auxKey,
              );
            } catch (err) {
              // Non-transient pocket error (e.g. pocket full or malformed RAM): stop retrying until bag changes.
              throw new NonTransientBagPatchError(err instanceof Error ? err.message : String(err));
            }
          },
        });
      } catch (err) {
        if (err instanceof NonTransientBagPatchError) {
          this.#starterCandyFailedAttempts.add(attemptId);
          return;
        }
        throw err;
      }
      if (!res.before.canEdit || !res.before.bytes || !res.before.regionHash) {
        // Player may be in a menu, shop, dialogue, or battle; retry next overworld frame.
        return;
      }
      if (!stillAuthorized()) return;
      // Mark granted in-session now; persist to SQLite once a checkpoint is saved so Close Without Saving doesn't burn it.
      this.#starterCandyGrantedInSession.add(attemptId);
    })
      .catch(() => undefined)
      .finally(() => {
        this.#starterCandyInFlight.delete(attemptId);
      });
  }

  #maybeAutoApplyDefaultBattleStyle(attemptId: string, state: LiveGameState): void {
    const session = this.#activeSession;
    if (!session || this.#activeAttemptId !== attemptId) {
      return;
    }
    void this.#autoBattleStyle.maybeApply({
      attemptId,
      state,
      profileId: session.status.memoryProfile,
      isSessionActive: () =>
        this.#activeSession === session &&
        this.#activeAttemptId === attemptId &&
        session.status.state === "connected" &&
        !session.status.restoreFailed,
      ramClient: session,
    });
  }

  async closeSession(saveBeforeClose = false): Promise<void> {
    const session = this.#activeSession;
    if (!session) return;
    this.#stopAutoCheckpointTimer();
    try {
      if (saveBeforeClose) {
        await this.#ramOpChain.catch(() => undefined);
        await this.#checkpointOpChain.catch(() => undefined);
      }
      if (this.#activeSession !== session) return;
      await session.close(saveBeforeClose);
      await this.#eventWriteChain.catch(() => undefined);
      if (this.#activeSession === session) {
        this.#resetActiveSessionState();
      }
    } catch (err) {
      if (this.#activeSession === session) {
        this.#startAutoCheckpointTimer();
      }
      throw err;
    }
  }
}
