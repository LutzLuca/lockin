import { randomUUID } from "node:crypto";
import { copyFile, mkdir, rm, stat } from "node:fs/promises";
import { extname, join } from "node:path";
import { SqliteClient } from "@effect/sql-sqlite-node";
import {
  LEVEL_CAP_RULE_ADJUSTED_HARDCORE,
  resolveLiveLevelCapView,
  type ApplyBagEditsInput,
  type ApplySoulLinkOverrideInput,
  type AttemptEventRecord,
  type AttemptRecord,
  type AttemptStatus,
  type AttemptTrackerView,
  type BindSyncAttemptInput,
  type ChallengeWithAttempts,
  type CreateChallengeInput,
  type CreateSyncRoomInput,
  type DebugPokemonRecord,
  type EditPartyPokemonInput,
  type GameSystem,
  type JoinSyncRoomInput,
  type LevelCapOverride,
  type LevelCapRule,
  type LiveBagState,
  type LiveGameState,
  type LiveLevelCapView,
  type LivePokemonEditorState,
  type LiveSessionStatus,
  type PcBoxOccupancySummary,
  type PlayerCorrectionPayload,
  type RomIdentity,
  type SetDebugPokemonIgnoredInput,
  type SoulLinkRoomSnapshot,
  type SpawnPokemonInput,
  type SpawnPokemonResult,
  type StartSyncRunInput,
  type ToolSettings,
  type ToolStatus,
  type UndoPokemonEditResult,
  type UpdateSyncRulesInput,
} from "@lockin/domain";
import { Effect, Layer, ManagedRuntime } from "effect";
import { AutoBattleStyleController } from "./battle-style-auto.ts";
import { BizHawkSession, createIdleSessionStatus } from "./bizhawk.ts";
import { LockinDb, type LockinDbService } from "./db.ts";
import { DebugTraceRecorder, type DebugTraceExport } from "./debug-trace.ts";
import {
  SUPPORTED_LIVE_GAMES_LABEL,
  buildProfileKnownAreas,
  createLiveAssembler,
  detectMemoryProfile,
  getAreaKeyNamespace,
  getGameBagAdapter,
  getGameBossMilestones,
  getGamePokemonAdapter,
  isTrackableLocationId,
  loadGameRomProfile,
  resolveProfileAreaName,
  type GameBagAdapter,
  type GamePokemonAdapter,
  type GameRomProfile,
} from "./game-profile.ts";
import { detectJavaVersion, runRandomizer } from "./randomizer.ts";
import { inspectRomFile, inspectRomHeader } from "./rom.ts";
import {
  applySafeRegionEdit,
  pcBoxRegionName,
  undoSafeRegionEdit,
  type SafeRamBytePatch,
  type SafeRamRegionName,
  type SafeRamRegionReadResult,
} from "./safe-ram.ts";
import { SoulLinkManager } from "./sync/manager.ts";
import { LiveObservationDetector, type DetectedEvent } from "./tracker/detector.ts";
import { projectAttemptState } from "./tracker/projector.ts";

const MAX_POKEMON_UNDO_ENTRIES = 20;

interface PokemonUndoEntry {
  readonly id: string;
  readonly region: SafeRamRegionName;
  readonly expectedEpoch: number;
  readonly expectedHash: string;
  readonly undoPatches: readonly SafeRamBytePatch[];
  readonly summary: string;
  readonly createdAtMs: number;
  readonly spawnedInstanceKey?: string;
  readonly spawnedDebugRecord?: DebugPokemonRecord;
}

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
  readonly #starterCandyPersistedAttempts = new Set<string>();
  readonly #starterCandyGrantedInSession = new Set<string>();
  readonly #starterCandyFailedAttempts = new Set<string>();
  readonly #starterCandyInFlight = new Set<string>();
  readonly #autoBattleStyle: AutoBattleStyleController;
  readonly #soulLink: SoulLinkManager;
  #localLevelCapRule: LevelCapRule = LEVEL_CAP_RULE_ADJUSTED_HARDCORE;
  #settingsSeq = 0;
  #activeLevelCapOverride: LevelCapOverride | null = null;
  #battleEntryEpoch: number | null = null;
  #sawNonBattleInEpoch = false;
  #battleEntryKey: string | null = null;
  #battleEntryLevels: ReadonlyMap<string, number> | null = null;
  #activeDebugPokemon: DebugPokemonRecord[] = [];
  #provisionalDebugIgnored: DebugPokemonRecord[] = [];
  readonly #activeDebugIgnoredKeys = new Set<string>();
  #pokemonUndoStack: PokemonUndoEntry[] = [];

  #rebuildDebugIgnoredKeys(): void {
    this.#activeDebugIgnoredKeys.clear();
    for (const rec of this.#activeDebugPokemon) {
      this.#activeDebugIgnoredKeys.add(rec.instanceKey);
      this.#activeDebugIgnoredKeys.add(`${rec.identityKey}:shedinja`);
    }
    for (const rec of this.#provisionalDebugIgnored) {
      this.#activeDebugIgnoredKeys.add(rec.instanceKey);
      this.#activeDebugIgnoredKeys.add(`${rec.identityKey}:shedinja`);
    }
  }

  #remainingDebugIdentityKeys(): ReadonlySet<string> {
    const ids = new Set<string>();
    for (const rec of this.#activeDebugPokemon) ids.add(rec.identityKey);
    for (const rec of this.#provisionalDebugIgnored) ids.add(rec.identityKey);
    return ids;
  }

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
        debugIgnoredInstanceKeys: this.#activeDebugIgnoredKeys,
        resolveAreaName: (areaKey) => resolveProfileAreaName(this.#activeRomProfile, areaKey),
        knownAreas: buildProfileKnownAreas(this.#activeRomProfile),
      }),
      onPartnerStateChanged: () => {
        this.#syncActiveDetectorWithSoulLink();
        if (this.#activeAttemptId) {
          this.#recomputeActiveTrackerView();
          if (this.#lastGameState) {
            this.#maybeAutoGrantStarterRareCandies(this.#activeAttemptId, this.#lastGameState);
          }
        }
      },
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
    this.#localLevelCapRule = settings.levelCapRule ?? LEVEL_CAP_RULE_ADJUSTED_HARDCORE;
    await this.#soulLink.init();
  }

  async dispose(): Promise<void> {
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

    const roomRule = this.#soulLink.getLevelCapRuleForAttempt(attemptId);
    const rule = roomRule.boundToRoom ? roomRule.rule : this.#localLevelCapRule;
    const ruleSource = roomRule.boundToRoom ? "room" : "local";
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
      ruleSource,
      party: (state?.party ?? []).filter(
        (mon) => !this.#activeDebugIgnoredKeys.has(mon.instanceKey),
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
    const sharedCtx = this.#soulLink.getSharedDupesContextForAttempt(this.#activeAttemptId);
    const view: AttemptTrackerView = {
      ...projectAttemptState(this.#activeAttemptId, this.#activeEvents, {
        liveState: this.#lastGameState,
        resolveAreaName: (areaKey) => resolveProfileAreaName(profile, areaKey),
        areaKeyNamespace: getAreaKeyNamespace(profile?.profileId ?? null),
        isTrackableLocationId: (locId) => isTrackableLocationId(locId, profile?.profileId ?? null),
        knownAreas: buildProfileKnownAreas(profile),
        liveExternalExcludedFamilies: sharedCtx.boundToSharedDupesRoom
          ? sharedCtx.externalExcludedFamilies
          : null,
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

  bindSyncAttempt(input: BindSyncAttemptInput): Promise<SoulLinkRoomSnapshot> {
    return this.#soulLink.bindAttempt(input);
  }

  startSyncRun(input: StartSyncRunInput): Promise<SoulLinkRoomSnapshot> {
    return this.#soulLink.startRun(input);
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
          liveState: this.#lastGameState,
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
          this.#activeLevelCapOverride = override;
          const view = this.#recomputeActiveTrackerView();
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
    this.#settingsSeq += 1;
    const saved = await this.#runDb((db) => db.saveToolSettings(settings));
    this.#autoBattleStyle.setDefaultEnabled(saved.defaultBattleStyleSet !== false);
    this.#localLevelCapRule = saved.levelCapRule ?? LEVEL_CAP_RULE_ADJUSTED_HARDCORE;
    if (this.#activeAttemptId) {
      this.#recomputeActiveTrackerView();
    }
    return saved;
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
    return this.#runDb((db) => db.listChallengesWithAttempts);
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

  async createChallenge(input: CreateChallengeInput): Promise<{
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
            createdAtMs: now,
            updatedAtMs: now,
          },
          {
            id: attemptId,
            challengeId,
            status: "active",
            attemptDir: prepared.attemptDir,
            romPath: prepared.romPath,
            romSha256: prepared.romSha256,
            randomized: prepared.randomized,
            randomizerSeed: prepared.randomizerSeed,
            createdAtMs: now,
            updatedAtMs: now,
          },
        ),
      );
    } catch (err) {
      await rm(prepared.attemptDir, { recursive: true, force: true }).catch(() => undefined);
      throw err;
    }
  }

  async createAttempt(challengeId: string, randomize: boolean): Promise<AttemptRecord> {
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
    await this.#runDb((db) => db.updateAttemptStatus(attemptId, status, Date.now()));
  }

  async launchAttempt(attemptId: string, headlessMute = false): Promise<LiveSessionStatus> {
    if (this.#sessionReserved || this.#activeSession) {
      throw new Error("An emulator session is already running. Close it before launching another.");
    }
    this.#sessionReserved = true;

    let session: BizHawkSession | null = null;
    try {
      const launchSettingsSeq = this.#settingsSeq;
      const settings = await this.getSettings();
      if (!settings.bizhawkPath) {
        throw new Error("BizHawk (EmuHawk.exe) path is not configured in Tool Setup.");
      }
      const attempt = await this.#runDb((db) => db.getAttemptById(attemptId));
      if (!attempt) {
        throw new Error(`Attempt not found: ${attemptId}`);
      }

      const romHeader = await this.#runtime
        .runPromise(inspectRomHeader(attempt.romPath))
        .catch(() => null);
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
        headlessMute,
        onStatusChange: (status) => {
          if (this.#activeSession !== session) return;
          const prevStatusState = this.#lastStatus.state;
          this.#lastStatus = status;
          if (status.state === "idle" || status.state === "error") {
            clearResyncTimer();
            traceRecorder.recordLifecycle("session_closed", { detail: status.state });
            this.#activeSession = null;
            this.#activeAttemptId = null;
            this.#activeDetector = null;
            this.#activeRomProfile = null;
            this.#activeEvents = [];
            this.#starterCandyGrantedInSession.clear();
            this.#starterCandyFailedAttempts.clear();
            this.#autoBattleStyle.onSessionEnded();
            this.#activeLevelCapOverride = null;
            this.#activeDebugPokemon = [];
            this.#provisionalDebugIgnored = [];
            this.#activeDebugIgnoredKeys.clear();
            this.#pokemonUndoStack = [];
            this.#resetBattleEntryTracking();
            this.#sessionReserved = false;
            this.#publishGameState(null);
            this.#publishTrackerView(null);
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
        onCheckpointSaved: async (checkpointPath, atMs) => {
          await this.#runDb((db) => db.updateAttemptCheckpoint(attempt.id, checkpointPath, atMs));
          if (this.#starterCandyGrantedInSession.has(attempt.id)) {
            await this.#runDb((db) => db.markStarterRareCandiesGranted(attempt.id, atMs));
            this.#starterCandyPersistedAttempts.add(attempt.id);
          }
          await this.#autoBattleStyle.onCheckpointSaved(attempt.id, atMs);
        },
        onRamSnapshot: (snapshot) => {
          if (!assembler || this.#activeSession !== session) return;
          if (snapshot.reason === "restore") {
            this.#starterCandyGrantedInSession.delete(attempt.id);
            this.#starterCandyFailedAttempts.delete(attempt.id);
            this.#pokemonUndoStack = this.#pokemonUndoStack.filter(
              (entry) => entry.expectedEpoch === snapshot.epoch,
            );
          }
          const decoded = assembler.applyRamSnapshot(snapshot);
          if (decoded) {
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
          const [savedLevelCapOverride] = await Promise.all([
            this.#runDb((db) => db.getAttemptLevelCapOverride(attempt.id)),
            this.#autoBattleStyle.prepareAttemptSession({
              attemptId: attempt.id,
              isFreshAttempt: attempt.latestCheckpointPath === null && mutableEvents.length === 0,
              defaultEnabled: settings.defaultBattleStyleSet !== false,
            }),
          ]);
          if (this.#settingsSeq === launchSettingsSeq) {
            this.#localLevelCapRule = settings.levelCapRule ?? LEVEL_CAP_RULE_ADJUSTED_HARDCORE;
          }
          this.#activeLevelCapOverride = savedLevelCapOverride;
          this.#activeDebugPokemon = [...savedDebugPokemon];
          this.#provisionalDebugIgnored = [];
          this.#rebuildDebugIgnoredKeys();
          this.#pokemonUndoStack = [];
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
      return session.status;
    } catch (err) {
      if (this.#activeSession === session) {
        this.#activeSession = null;
        this.#activeAttemptId = null;
        this.#activeDetector = null;
        this.#activeRomProfile = null;
        this.#activeEvents = [];
        this.#autoBattleStyle.onSessionEnded();
        this.#activeLevelCapOverride = null;
        this.#activeDebugPokemon = [];
        this.#provisionalDebugIgnored = [];
        this.#activeDebugIgnoredKeys.clear();
        this.#pokemonUndoStack = [];
        this.#resetBattleEntryTracking();
        this.#publishTrackerView(null);
      }
      this.#sessionReserved = false;
      throw err;
    }
  }

  async saveCheckpoint(): Promise<string> {
    await this.#ramOpChain.catch(() => undefined);
    if (!this.#activeSession) {
      throw new Error("No active emulator session.");
    }
    return this.#activeSession.saveCheckpoint();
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
    const run = this.#ramOpChain.catch(() => undefined).then(fn);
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

  #buildBoxOccupancySummaries(adapter: GamePokemonAdapter): readonly PcBoxOccupancySummary[] {
    const occupiedByBox = Array.from({ length: adapter.boxCount }, () => new Set<number>());
    const boxNames = Array.from({ length: adapter.boxCount }, (_, i) => `BOX ${i + 1}`);
    const boxed = this.#lastGameState?.boxedPokemon ?? [];
    for (const mon of boxed) {
      if (mon.box >= 0 && mon.box < adapter.boxCount) {
        occupiedByBox[mon.box]?.add(mon.slot);
        if (mon.boxName) {
          boxNames[mon.box] = mon.boxName;
        }
      }
    }
    return occupiedByBox.map((occupiedSet, boxIndex) => {
      const occupiedSlots = [...occupiedSet].toSorted((a, b) => a - b);
      let firstEmptySlot: number | null = null;
      for (let slot = 0; slot < adapter.slotsPerBox; slot++) {
        if (!occupiedSet.has(slot)) {
          firstEmptySlot = slot;
          break;
        }
      }
      return {
        boxIndex,
        name: boxNames[boxIndex] ?? `BOX ${boxIndex + 1}`,
        occupiedSlots,
        firstEmptySlot,
      };
    });
  }

  #pruneUndoStackForEpoch(epoch: number): void {
    this.#pokemonUndoStack = this.#pokemonUndoStack.filter(
      (entry) => entry.expectedEpoch === epoch,
    );
  }

  #pushPokemonUndo(entry: PokemonUndoEntry): void {
    this.#pokemonUndoStack.push(entry);
    if (this.#pokemonUndoStack.length > MAX_POKEMON_UNDO_ENTRIES) {
      this.#pokemonUndoStack.splice(0, this.#pokemonUndoStack.length - MAX_POKEMON_UNDO_ENTRIES);
    }
  }

  #buildLivePokemonEditorState(
    adapter: GamePokemonAdapter,
    partyRead: SafeRamRegionReadResult,
  ): LivePokemonEditorState {
    this.#pruneUndoStackForEpoch(partyRead.epoch);
    const profile = this.#activeRomProfile;
    const party = partyRead.bytes
      ? adapter.decodeEditableParty(
          partyRead.bytes,
          partyRead.auxKey,
          profile,
          this.#activeDebugIgnoredKeys,
        )
      : [];
    const topUndo = this.#pokemonUndoStack.at(-1) ?? null;
    return {
      supported: true,
      canEdit: partyRead.canEdit,
      disabledReason: partyRead.reason,
      boxCount: adapter.boxCount,
      slotsPerBox: adapter.slotsPerBox,
      party,
      boxes: this.#buildBoxOccupancySummaries(adapter),
      speciesCatalog: adapter.buildSpeciesCatalog(profile),
      moveCatalog: adapter.buildMoveCatalog(profile),
      itemCatalog: adapter.buildHeldItemCatalog(profile),
      pendingUndo: topUndo
        ? { id: topUndo.id, summary: topUndo.summary, createdAtMs: topUndo.createdAtMs }
        : null,
      undoDepth: this.#pokemonUndoStack.length,
      debugPokemon: [...this.#activeDebugPokemon],
    };
  }

  getLivePokemonEditor(): Promise<LivePokemonEditorState> {
    return this.#serializeRamOp(async () => {
      const session = this.#activeSession;
      if (!session || session.status.state !== "connected") {
        return {
          supported: false,
          canEdit: false,
          disabledReason: "Connect to a live BizHawk session to spawn or edit Pokemon.",
          boxCount: 0,
          slotsPerBox: 30,
          party: [],
          boxes: [],
          speciesCatalog: [],
          moveCatalog: [],
          itemCatalog: [],
          pendingUndo: null,
          undoDepth: 0,
          debugPokemon: [],
        };
      }
      const adapter = getGamePokemonAdapter(session.status.memoryProfile);
      if (!adapter) {
        return {
          supported: false,
          canEdit: false,
          disabledReason: `Pokemon editing currently supports ${SUPPORTED_LIVE_GAMES_LABEL}.`,
          boxCount: 0,
          slotsPerBox: 30,
          party: [],
          boxes: [],
          speciesCatalog: [],
          moveCatalog: [],
          itemCatalog: [],
          pendingUndo: null,
          undoDepth: 0,
          debugPokemon: [],
        };
      }
      const partyRead = await session.readRegion("party");
      return this.#buildLivePokemonEditorState(adapter, partyRead);
    });
  }

  spawnPokemon(input: SpawnPokemonInput): Promise<SpawnPokemonResult> {
    return this.#serializeRamOp(async () => {
      const session = this.#activeSession;
      const attemptId = this.#activeAttemptId;
      if (!session || session.status.state !== "connected" || !attemptId) {
        throw new Error("BizHawk session is not connected.");
      }
      const adapter = getGamePokemonAdapter(session.status.memoryProfile);
      if (!adapter) {
        throw new Error(`Pokemon spawning currently supports ${SUPPORTED_LIVE_GAMES_LABEL}.`);
      }
      if (
        input.boxIndex !== undefined &&
        input.boxIndex !== null &&
        input.boxIndex >= adapter.boxCount
      ) {
        throw new Error(
          `Box ${input.boxIndex + 1} does not exist in this game (max ${adapter.boxCount}).`,
        );
      }

      const trainerRead = await session.readRegion("trainer");
      const fallbackTrainer = {
        otName: adapter.defaultTrainerName,
        otGender: 0 as const,
        tid: this.#lastGameState?.trainer?.tid ?? 0,
        sid: this.#lastGameState?.trainer?.sid ?? 0,
      };
      const trainer = trainerRead.bytes
        ? adapter.decodeTrainerInfo(trainerRead.bytes)
        : fallbackTrainer;

      const { bytes: monBytes, decoded } = adapter.encodeBoxedSpawn({
        input,
        trainer,
        profile: this.#activeRomProfile,
      });

      const ignoreInTracker = input.ignoreInTracker !== false;
      const debugRecord: DebugPokemonRecord = {
        instanceKey: decoded.instanceKey,
        identityKey: decoded.identityKey,
        speciesId: decoded.speciesId,
        speciesName: decoded.speciesName,
        displayName: decoded.displayName,
        createdAtMs: Date.now(),
      };

      const candidateBoxes: number[] = [];
      if (input.boxIndex !== undefined && input.boxIndex !== null) {
        candidateBoxes.push(input.boxIndex);
      } else {
        const summaries = this.#buildBoxOccupancySummaries(adapter);
        const startBox =
          this.#lastGameState?.currentBox !== null &&
          this.#lastGameState?.currentBox !== undefined &&
          this.#lastGameState.currentBox >= 0 &&
          this.#lastGameState.currentBox < adapter.boxCount
            ? this.#lastGameState.currentBox
            : 0;
        const likelyOpen: number[] = [];
        const likelyFull: number[] = [];
        for (let i = 0; i < adapter.boxCount; i++) {
          const idx = (startBox + i) % adapter.boxCount;
          if (summaries[idx]?.firstEmptySlot !== null) {
            likelyOpen.push(idx);
          } else {
            likelyFull.push(idx);
          }
        }
        candidateBoxes.push(...likelyOpen, ...likelyFull);
      }

      // Pre-register debug ignore before the RAM write so the immediate postWrite PC delta never emits tracker events.
      const wasAlreadyIgnored = this.#activeDebugIgnoredKeys.has(debugRecord.instanceKey);
      if (ignoreInTracker && !wasAlreadyIgnored) {
        this.#provisionalDebugIgnored = [
          debugRecord,
          ...this.#provisionalDebugIgnored.filter((r) => r.instanceKey !== debugRecord.instanceKey),
        ];
        this.#rebuildDebugIgnoredKeys();
        this.#activeDetector?.addDebugIgnoredPokemon(debugRecord);
      }

      let writeConfirmed = false;
      try {
        const explicitTarget = input.boxIndex !== undefined && input.boxIndex !== null;

        const attemptSpawnInBox = async (
          candidatePos: number,
        ): Promise<{
          readonly boxIdx: number;
          readonly slotIdx: number;
          readonly applied: Awaited<ReturnType<typeof applySafeRegionEdit>>;
        } | null> => {
          const boxIdx = candidateBoxes[candidatePos];
          if (boxIdx === undefined) return null;
          const slotRef: { value: number | null } = { value: null };
          const res = await applySafeRegionEdit({
            client: session,
            region: pcBoxRegionName(boxIdx),
            computePatches: ({ bytes }) => {
              slotRef.value = adapter.findEmptyPcSlot(
                bytes,
                explicitTarget ? input.slotIndex : null,
              );
              if (slotRef.value === null) {
                if (explicitTarget) {
                  throw new Error(
                    input.slotIndex !== undefined && input.slotIndex !== null
                      ? `PC Box ${boxIdx + 1} Slot ${input.slotIndex + 1} is already occupied.`
                      : `PC Box ${boxIdx + 1} is full.`,
                  );
                }
                return [];
              }
              return adapter.buildPcSpawnPatch(bytes, slotRef.value, monBytes);
            },
          });
          if (res.changed && slotRef.value !== null) {
            return { boxIdx, slotIdx: slotRef.value, applied: res };
          }
          return attemptSpawnInBox(candidatePos + 1);
        };

        const spawnOutcome = await attemptSpawnInBox(0);
        const afterHash = spawnOutcome?.applied.after.regionHash ?? null;
        if (!spawnOutcome || !afterHash) {
          throw new Error("All PC boxes are full. Free a PC box slot before spawning.");
        }
        writeConfirmed = true;
        const { boxIdx: chosenBox, slotIdx: chosenSlot, applied } = spawnOutcome;

        // Record Undo and active in-memory debug ignore immediately after confirmed RAM write so
        // any downstream persistence error cannot strip Undo or tracker suppression.
        const summary = `Spawned ${decoded.displayName} (Lv.${input.level}) into Box ${chosenBox + 1} Slot ${chosenSlot + 1}`;
        this.#pushPokemonUndo({
          id: randomUUID(),
          region: pcBoxRegionName(chosenBox),
          expectedEpoch: applied.after.epoch,
          expectedHash: afterHash,
          undoPatches: applied.undoPatches,
          summary,
          createdAtMs: Date.now(),
          spawnedInstanceKey: decoded.instanceKey,
          ...(ignoreInTracker ? { spawnedDebugRecord: debugRecord } : {}),
        });

        if (ignoreInTracker) {
          this.#provisionalDebugIgnored = this.#provisionalDebugIgnored.filter(
            (r) => r.instanceKey !== debugRecord.instanceKey,
          );
          this.#activeDebugPokemon = [
            debugRecord,
            ...this.#activeDebugPokemon.filter((r) => r.instanceKey !== debugRecord.instanceKey),
          ];
          this.#rebuildDebugIgnoredKeys();
          await this.#runDb((db) => db.upsertAttemptDebugPokemon(attemptId, debugRecord));
        }

        const partyRead = await session.readRegion("party");
        return {
          state: this.#buildLivePokemonEditorState(adapter, partyRead),
          spawned: {
            boxIndex: chosenBox,
            slotIndex: chosenSlot,
            displayName: decoded.displayName,
            instanceKey: decoded.instanceKey,
          },
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        // Only roll back provisional ignore on a definite pre-write rejection; keep it if a timed-out
        // write may still execute once BizHawk resumes or if the RAM write already succeeded.
        if (ignoreInTracker && !wasAlreadyIgnored && !writeConfirmed && !/timed out/i.test(msg)) {
          this.#provisionalDebugIgnored = this.#provisionalDebugIgnored.filter(
            (r) => r.instanceKey !== debugRecord.instanceKey,
          );
          this.#rebuildDebugIgnoredKeys();
          this.#activeDetector?.removeDebugIgnoredPokemon(
            debugRecord.instanceKey,
            this.#remainingDebugIdentityKeys(),
          );
        }
        throw err;
      }
    });
  }

  editPartyPokemon(input: EditPartyPokemonInput): Promise<LivePokemonEditorState> {
    return this.#serializeRamOp(async () => {
      const session = this.#activeSession;
      if (!session || session.status.state !== "connected") {
        throw new Error("BizHawk session is not connected.");
      }
      const adapter = getGamePokemonAdapter(session.status.memoryProfile);
      if (!adapter) {
        throw new Error(`Pokemon editing currently supports ${SUPPORTED_LIVE_GAMES_LABEL}.`);
      }

      let summary = `Edited Party Slot ${input.slot + 1}`;
      const res = await applySafeRegionEdit({
        client: session,
        region: "party",
        computePatches: ({ bytes, auxKey }) => {
          const patched = adapter.patchPartySlot({
            partyBytes: bytes,
            auxCount: auxKey,
            edit: input,
            profile: this.#activeRomProfile,
          });
          summary = patched.summary;
          return patched.patches;
        },
      });

      if (res.changed && res.after.regionHash) {
        this.#pushPokemonUndo({
          id: randomUUID(),
          region: "party",
          expectedEpoch: res.after.epoch,
          expectedHash: res.after.regionHash,
          undoPatches: res.undoPatches,
          summary,
          createdAtMs: Date.now(),
        });
      }

      return this.#buildLivePokemonEditorState(adapter, res.after);
    });
  }

  undoLastPokemonEdit(): Promise<UndoPokemonEditResult> {
    return this.#serializeRamOp(async () => {
      const session = this.#activeSession;
      const attemptId = this.#activeAttemptId;
      if (!session || session.status.state !== "connected") {
        throw new Error("BizHawk session is not connected.");
      }
      const adapter = getGamePokemonAdapter(session.status.memoryProfile);
      if (!adapter) {
        throw new Error(`Pokemon editing currently supports ${SUPPORTED_LIVE_GAMES_LABEL}.`);
      }
      const top = this.#pokemonUndoStack.at(-1);
      if (!top) {
        throw new Error("No recent Pokemon edit is available to undo.");
      }

      if (top.region === "party") {
        // Clear cached party HP baseline before restoring pre-edit bytes so Undo Heal cannot fabricate a faint/wipe.
        this.#activeDetector?.clearPartyHpBaseline();
      }

      let afterRead: SafeRamRegionReadResult;
      try {
        afterRead = await undoSafeRegionEdit({
          client: session,
          region: top.region,
          expectedEpoch: top.expectedEpoch,
          expectedHash: top.expectedHash,
          undoPatches: top.undoPatches,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes("Savestate changed") || msg.includes("Game memory changed")) {
          // Drop stale CAS entry so the user is not blocked behind an edit whose memory moved on.
          this.#pokemonUndoStack.pop();
          throw new Error(`Undo blocked to protect your current game state (${msg}).`, {
            cause: err,
          });
        }
        throw err;
      }

      this.#pokemonUndoStack.pop();
      if (top.spawnedDebugRecord && attemptId) {
        const key = top.spawnedDebugRecord.instanceKey;
        await this.#runDb((db) => db.deleteAttemptDebugPokemon(attemptId, key));
        this.#activeDebugPokemon = this.#activeDebugPokemon.filter((r) => r.instanceKey !== key);
        this.#provisionalDebugIgnored = this.#provisionalDebugIgnored.filter(
          (r) => r.instanceKey !== key,
        );
        this.#rebuildDebugIgnoredKeys();
        this.#activeDetector?.removeDebugIgnoredPokemon(key, this.#remainingDebugIdentityKeys());
      }

      if (top.spawnedInstanceKey && attemptId) {
        // If this spawn was tracked (either spawned tracked or un-ignored before Undo),
        // mark its acquisition ignored so undoing removes any phantom entry and Dupes exclusion.
        await this.#eventWriteChain.catch(() => undefined);
        const trackedEvent = this.#activeEvents.find(
          (ev) =>
            ev.payload.type === "pokemon_obtained" &&
            ev.payload.instanceKey === top.spawnedInstanceKey,
        );
        if (trackedEvent && trackedEvent.payload.type === "pokemon_obtained") {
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
      }

      const partyRead = top.region === "party" ? afterRead : await session.readRegion("party");
      return {
        state: this.#buildLivePokemonEditorState(adapter, partyRead),
        undoneSummary: top.summary,
      };
    });
  }

  setDebugPokemonIgnored(input: SetDebugPokemonIgnoredInput): Promise<LivePokemonEditorState> {
    return this.#serializeRamOp(async () => {
      const session = this.#activeSession;
      const attemptId = this.#activeAttemptId;
      if (!session || session.status.state !== "connected" || !attemptId) {
        throw new Error("BizHawk session is not connected.");
      }
      const adapter = getGamePokemonAdapter(session.status.memoryProfile);
      if (!adapter) {
        throw new Error(`Pokemon editing currently supports ${SUPPORTED_LIVE_GAMES_LABEL}.`);
      }

      if (!input.ignored) {
        await this.#runDb((db) => db.deleteAttemptDebugPokemon(attemptId, input.instanceKey));
        this.#activeDebugPokemon = this.#activeDebugPokemon.filter(
          (r) => r.instanceKey !== input.instanceKey,
        );
        this.#provisionalDebugIgnored = this.#provisionalDebugIgnored.filter(
          (r) => r.instanceKey !== input.instanceKey,
        );
        this.#rebuildDebugIgnoredKeys();
        this.#activeDetector?.removeDebugIgnoredPokemon(
          input.instanceKey,
          this.#remainingDebugIdentityKeys(),
        );

        if (this.#activeDetector && this.#lastGameState) {
          this.#enqueueDetectedEvents(
            attemptId,
            this.#activeDetector.observe(this.#lastGameState),
            this.#debugTrace,
          );
        }
      } else {
        const liveMon =
          this.#lastGameState?.party.find((m) => m.instanceKey === input.instanceKey) ??
          this.#lastGameState?.boxedPokemon.find((m) => m.instanceKey === input.instanceKey);
        if (!liveMon) {
          throw new Error("Pokemon not found in live party or PC boxes.");
        }
        const rec: DebugPokemonRecord = {
          instanceKey: liveMon.instanceKey,
          identityKey: liveMon.identityKey,
          speciesId: liveMon.speciesId,
          speciesName: liveMon.speciesName,
          displayName: liveMon.displayName,
          createdAtMs: Date.now(),
        };
        await this.#runDb((db) => db.upsertAttemptDebugPokemon(attemptId, rec));
        this.#activeDebugPokemon = [
          rec,
          ...this.#activeDebugPokemon.filter((r) => r.instanceKey !== rec.instanceKey),
        ];
        this.#rebuildDebugIgnoredKeys();
        this.#activeDetector?.addDebugIgnoredPokemon(rec);
      }

      this.#recomputeActiveTrackerView();
      this.#soulLink.notifyLiveStateUpdated(true);
      const partyRead = await session.readRegion("party");
      return this.#buildLivePokemonEditorState(adapter, partyRead);
    });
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
    if (!this.#soulLink.hasStarterRareCandiesRuleForAttempt(attemptId)) {
      return;
    }
    this.#starterCandyInFlight.add(attemptId);
    void this.#serializeRamOp(async () => {
      const stillAuthorized = () =>
        this.#activeSession === session &&
        this.#activeAttemptId === attemptId &&
        session.status.state === "connected" &&
        !session.status.restoreFailed &&
        this.#soulLink.hasStarterRareCandiesRuleForAttempt(attemptId);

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
    if (saveBeforeClose) {
      await this.#ramOpChain.catch(() => undefined);
    }
    const session = this.#activeSession;
    if (!session) return;
    await session.close(saveBeforeClose);
    await this.#eventWriteChain.catch(() => undefined);
    if (this.#activeSession === session) {
      this.#activeSession = null;
      this.#activeAttemptId = null;
      this.#activeDetector = null;
      this.#activeRomProfile = null;
      this.#activeEvents = [];
      this.#starterCandyGrantedInSession.clear();
      this.#starterCandyFailedAttempts.clear();
      this.#autoBattleStyle.onSessionEnded();
      this.#activeLevelCapOverride = null;
      this.#activeDebugPokemon = [];
      this.#provisionalDebugIgnored = [];
      this.#activeDebugIgnoredKeys.clear();
      this.#pokemonUndoStack = [];
      this.#resetBattleEntryTracking();
      this.#sessionReserved = false;
      this.#publishGameState(null);
      this.#publishTrackerView(null);
    }
  }
}
