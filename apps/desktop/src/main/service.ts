import { randomUUID } from "node:crypto";
import { copyFile, mkdir, rm, stat } from "node:fs/promises";
import { extname, join } from "node:path";
import { SqliteClient } from "@effect/sql-sqlite-node";
import type {
  ApplyBagEditsInput,
  ApplySoulLinkOverrideInput,
  AreaChoice,
  AttemptEventRecord,
  AttemptRecord,
  AttemptStatus,
  AttemptTrackerView,
  BindSyncAttemptInput,
  ChallengeWithAttempts,
  CreateChallengeInput,
  CreateSyncRoomInput,
  GameSystem,
  JoinSyncRoomInput,
  LiveBagState,
  LiveGameState,
  LiveSessionStatus,
  PlayerCorrectionPayload,
  RomIdentity,
  SoulLinkRoomSnapshot,
  StartSyncRunInput,
  ToolSettings,
  ToolStatus,
  UpdateSyncRulesInput,
} from "@lockin/domain";
import { Effect, Layer, ManagedRuntime } from "effect";
import { BizHawkSession, createIdleSessionStatus, type BizHawkMemoryProfile } from "./bizhawk.ts";
import { LockinDb, type LockinDbService } from "./db.ts";
import { DebugTraceRecorder, type DebugTraceExport } from "./debug-trace.ts";
import { PlatinumLiveAssembler } from "./gen4/decoder.ts";
import {
  PLATINUM_RARE_CANDY_ID,
  PLATINUM_STARTER_RARE_CANDY_QTY,
  buildPlatinumItemCatalog,
  buildPlatinumQuickPresets,
  computePlatinumBagPocketPatches,
  decodePlatinumBagPockets,
  readPlatinumItemQuantity,
  serializeBagWriteCommand,
} from "./gen4/items.ts";
import { loadPlatinumRomProfile, type PlatinumRomProfile } from "./gen4/platinum-profile.ts";
import { detectJavaVersion, runRandomizer } from "./randomizer.ts";
import { inspectRomFile, inspectRomHeader } from "./rom.ts";
import { SoulLinkManager } from "./sync/manager.ts";
import { LiveObservationDetector, type DetectedEvent } from "./tracker/detector.ts";
import { projectAttemptState } from "./tracker/projector.ts";

function resolveProfileAreaName(
  profile: PlatinumRomProfile | null,
  areaKey: string,
): string | null {
  if (!profile || !areaKey.startsWith("loc:")) return null;
  const locId = Number.parseInt(areaKey.slice(4), 10);
  if (!Number.isInteger(locId) || locId < 0) return null;
  const label = profile.locations[locId];
  return label && label.length > 0 ? label : null;
}

function buildProfileKnownAreas(profile: PlatinumRomProfile | null): readonly AreaChoice[] {
  if (!profile) return [];
  const areas: AreaChoice[] = [];
  for (let locId = 1; locId < profile.locations.length; locId++) {
    const label = profile.locations[locId]?.trim();
    if (!label || label === "-") continue;
    areas.push({ areaKey: `loc:${locId}`, areaName: label });
  }
  return areas;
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
  #activeRomProfile: PlatinumRomProfile | null = null;
  #activeEvents: AttemptEventRecord[] = [];
  #sessionReserved = false;
  #lastStatus: LiveSessionStatus = createIdleSessionStatus();
  #lastGameState: LiveGameState | null = null;
  #lastGameStateFingerprint = "null";
  #lastTrackerView: AttemptTrackerView | null = null;
  #debugTrace: DebugTraceRecorder | null = null;
  #eventWriteChain: Promise<void> = Promise.resolve();
  #bagOpChain: Promise<void> = Promise.resolve();
  readonly #starterCandyPersistedAttempts = new Set<string>();
  readonly #starterCandyGrantedInSession = new Set<string>();
  readonly #starterCandyFailedAttempts = new Set<string>();
  readonly #starterCandyInFlight = new Set<string>();
  readonly #soulLink: SoulLinkManager;

  constructor(dataDir: string) {
    this.#dataDir = dataDir;
    const dbPath = join(dataDir, "lockin.sqlite");
    const dbLayer = LockinDb.layer.pipe(
      Layer.provide(SqliteClient.layer({ filename: dbPath })),
      Layer.orDie,
    );
    this.#runtime = ManagedRuntime.make(dbLayer);
    this.#soulLink = new SoulLinkManager({
      runDb: (fn) => this.#runDb(fn),
      getActiveLiveContext: () => ({
        attemptId: this.#activeAttemptId,
        liveState: this.#lastGameState,
        romProfile: this.#activeRomProfile,
        activeBattleId: this.#activeDetector?.getActiveBattleId() ?? null,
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

  #recomputeActiveTrackerView(): AttemptTrackerView | null {
    if (!this.#activeAttemptId) {
      this.#publishTrackerView(null);
      return null;
    }
    const soulLinkTracker = this.#soulLink.getProjectedTrackerForAttempt(this.#activeAttemptId);
    if (soulLinkTracker) {
      this.#publishTrackerView(soulLinkTracker);
      return soulLinkTracker;
    }
    const profile = this.#activeRomProfile;
    const sharedCtx = this.#soulLink.getSharedDupesContextForAttempt(this.#activeAttemptId);
    const view = projectAttemptState(this.#activeAttemptId, this.#activeEvents, {
      liveState: this.#lastGameState,
      resolveAreaName: (areaKey) => resolveProfileAreaName(profile, areaKey),
      knownAreas: buildProfileKnownAreas(profile),
      liveExternalExcludedFamilies: sharedCtx.boundToSharedDupesRoom
        ? sharedCtx.externalExcludedFamilies
        : null,
    });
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
      this.#runtime.runPromise(loadPlatinumRomProfile(attempt.romPath)).catch(() => null),
    ]);
    const resolveAreaName = (areaKey: string) => resolveProfileAreaName(profile, areaKey);
    const knownAreas = buildProfileKnownAreas(profile);
    const roomTracker = await this.#soulLink.projectOfflineAttemptTracker(
      attemptId,
      attempt.challengeId,
      resolveAreaName,
      knownAreas,
    );
    if (roomTracker) {
      return roomTracker;
    }
    return projectAttemptState(attemptId, events, {
      liveState: null,
      resolveAreaName,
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
    traceRecorder: DebugTraceRecorder,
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
        traceRecorder.recordLifecycle("lua_error", { detail: "db_event_append_failed" });
        this.#lastStatus = {
          ...this.#lastStatus,
          errorMessage: `Failed to save tracking event: ${msg}`,
        };
        for (const listener of this.#listeners) {
          listener(this.#lastStatus);
        }
      });
  }

  #publishGameState(next: LiveGameState | null, nextFingerprint?: string): void {
    const prevScene = this.#lastGameState?.scene ?? null;
    this.#lastGameState = next;
    this.#lastGameStateFingerprint = nextFingerprint ?? liveGameStateFingerprint(next);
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
    return this.#runDb((db) => db.saveToolSettings(settings));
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
      const memoryProfile: BizHawkMemoryProfile | null =
        romHeader &&
        romHeader.system === "nds" &&
        romHeader.gameCode === "CPUD" &&
        romHeader.revision === 0
          ? "cpud_rev0"
          : null;

      const traceRecorder = new DebugTraceRecorder(memoryProfile);
      traceRecorder.recordLifecycle("session_start", {
        detail: memoryProfile ?? "unsupported_profile",
      });

      let assembler: PlatinumLiveAssembler | null = null;
      let detector: LiveObservationDetector | null = null;
      let loadedProfile: PlatinumRomProfile | null = null;
      if (memoryProfile === "cpud_rev0") {
        loadedProfile = await this.#runtime
          .runPromise(loadPlatinumRomProfile(attempt.romPath))
          .catch(() => null);
        assembler = new PlatinumLiveAssembler(loadedProfile, {
          onRamDecision: (snapshot, decision, atMs) => {
            traceRecorder.recordRamSnapshot(snapshot, decision, atMs);
          },
          onPcDecision: (delta, decision, atMs) => {
            traceRecorder.recordPcBoxesDelta(delta, decision, atMs);
          },
        });
      }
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
            this.#sessionReserved = false;
            this.#publishGameState(null);
            this.#publishTrackerView(null);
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
        },
        onRamSnapshot: (snapshot) => {
          if (!assembler || this.#activeSession !== session) return;
          if (snapshot.reason === "restore") {
            this.#starterCandyGrantedInSession.delete(attempt.id);
            this.#starterCandyFailedAttempts.delete(attempt.id);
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
              return;
            }
            if (detector) {
              this.#enqueueDetectedEvents(attempt.id, detector.observe(decoded), traceRecorder);
            }
            this.#publishGameState(decoded, fp);
            this.#maybeAutoGrantStarterRareCandies(attempt.id, decoded);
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
          const existingEvents = [...(await this.#runDb((db) => db.listAttemptEvents(attempt.id)))];
          if (memoryProfile === "cpud_rev0") {
            const sharedCtx = this.#soulLink.getSharedDupesContextForAttempt(attempt.id);
            const projectedForAttempt =
              this.#soulLink.getProjectedTrackerForAttempt(attempt.id) ??
              (await this.#soulLink.projectOfflineAttemptTracker(
                attempt.id,
                attempt.challengeId,
                (areaKey) => resolveProfileAreaName(loadedProfile, areaKey),
                buildProfileKnownAreas(loadedProfile),
              ));
            const initialSuppressedSlots = projectedForAttempt
              ? projectedForAttempt.areaSlots
                  .filter((slot) => slot.status === "caught")
                  .map((slot) => ({
                    areaKindKey: `${slot.areaKey}:${slot.encounterKind}`,
                    primaryPokemonId: slot.primaryPokemonId,
                  }))
              : undefined;
            detector = new LiveObservationDetector(existingEvents, undefined, {
              externalExcludedFamilies: sharedCtx.externalExcludedFamilies,
              disableGrindingSuppression: sharedCtx.boundToSharedDupesRoom,
              ...(initialSuppressedSlots !== undefined ? { initialSuppressedSlots } : {}),
            });
          }
          this.#activeSession = session;
          this.#activeAttemptId = attempt.id;
          this.#activeDetector = detector;
          this.#activeRomProfile = loadedProfile;
          this.#activeEvents = existingEvents;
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
        this.#publishTrackerView(null);
      }
      this.#sessionReserved = false;
      throw err;
    }
  }

  async saveCheckpoint(): Promise<string> {
    await this.#bagOpChain.catch(() => undefined);
    if (!this.#activeSession) {
      throw new Error("No active emulator session.");
    }
    return this.#activeSession.saveCheckpoint();
  }

  #buildLiveBagState(read: {
    readonly canEdit: boolean;
    readonly reason: string | null;
    readonly bagBytes: Buffer | null;
  }): LiveBagState {
    const profile = this.#activeRomProfile;
    const pockets = read.bagBytes ? decodePlatinumBagPockets(read.bagBytes, profile) : [];
    return {
      supported: true,
      canEdit: read.canEdit,
      disabledReason: read.reason,
      pockets,
      catalog: buildPlatinumItemCatalog(profile),
      quickPresets: buildPlatinumQuickPresets(profile),
    };
  }

  #serializeBagOp<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.#bagOpChain.catch(() => undefined).then(fn);
    this.#bagOpChain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  getLiveBag(): Promise<LiveBagState> {
    return this.#serializeBagOp(async () => {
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
      if (session.status.memoryProfile !== "cpud_rev0") {
        return {
          supported: false,
          canEdit: false,
          disabledReason: "Bag editing currently supports German Platinum (CPUD rev 0).",
          pockets: [],
          catalog: [],
          quickPresets: [],
        };
      }
      const read = await session.readBag();
      return this.#buildLiveBagState(read);
    });
  }

  applyBagEdits(input: ApplyBagEditsInput): Promise<LiveBagState> {
    return this.#serializeBagOp(async () => {
      const session = this.#activeSession;
      if (!session || session.status.state !== "connected") {
        throw new Error("BizHawk session is not connected.");
      }
      if (session.status.memoryProfile !== "cpud_rev0") {
        throw new Error("Bag editing currently supports German Platinum (CPUD rev 0).");
      }
      const current = await session.readBag();
      if (!current.canEdit || !current.bagBytes || !current.bagHash) {
        throw new Error(current.reason ?? "Cannot edit the Bag right now.");
      }
      const patches = computePlatinumBagPocketPatches(current.bagBytes, input.edits);
      if (patches.length === 0) {
        return this.#buildLiveBagState(current);
      }
      const expectedEpoch = current.epoch;
      const expectedBagHash = current.bagHash;
      const updated = await session.writeBagCommand((reqId) =>
        serializeBagWriteCommand(reqId, expectedEpoch, expectedBagHash, patches),
      );
      if (this.#activeAttemptId) {
        this.#starterCandyFailedAttempts.delete(this.#activeAttemptId);
      }
      return this.#buildLiveBagState(updated);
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
    if (
      !session ||
      session.status.state !== "connected" ||
      session.status.restoreFailed ||
      session.status.memoryProfile !== "cpud_rev0"
    ) {
      return;
    }
    if (!this.#soulLink.hasStarterRareCandiesRuleForAttempt(attemptId)) {
      return;
    }
    this.#starterCandyInFlight.add(attemptId);
    void this.#serializeBagOp(async () => {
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
      const current = await session.readBag();
      if (!current.canEdit || !current.bagBytes || !current.bagHash) {
        // Player may be in a menu, shop, dialogue, or battle; retry next overworld frame.
        return;
      }
      if (!stillAuthorized()) return;
      const existingQty = readPlatinumItemQuantity(current.bagBytes, PLATINUM_RARE_CANDY_ID);
      if (existingQty < PLATINUM_STARTER_RARE_CANDY_QTY) {
        let patches: ReturnType<typeof computePlatinumBagPocketPatches>;
        try {
          patches = computePlatinumBagPocketPatches(current.bagBytes, [
            { itemId: PLATINUM_RARE_CANDY_ID, quantity: PLATINUM_STARTER_RARE_CANDY_QTY },
          ]);
        } catch {
          // Non-transient pocket error (e.g. Medicine full or malformed RAM): stop retrying until bag changes.
          this.#starterCandyFailedAttempts.add(attemptId);
          return;
        }
        const expectedEpoch = current.epoch;
        const expectedBagHash = current.bagHash;
        await session.writeBagCommand((reqId) =>
          serializeBagWriteCommand(reqId, expectedEpoch, expectedBagHash, patches),
        );
      }
      // Mark granted in-session now; persist to SQLite once a checkpoint is saved so Close Without Saving doesn't burn it.
      this.#starterCandyGrantedInSession.add(attemptId);
    })
      .catch(() => undefined)
      .finally(() => {
        this.#starterCandyInFlight.delete(attemptId);
      });
  }

  async closeSession(saveBeforeClose = false): Promise<void> {
    if (saveBeforeClose) {
      await this.#bagOpChain.catch(() => undefined);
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
      this.#sessionReserved = false;
      this.#publishGameState(null);
      this.#publishTrackerView(null);
    }
  }
}
