import { randomUUID } from "node:crypto";
import { copyFile, mkdir, rm, stat } from "node:fs/promises";
import { extname, join } from "node:path";
import { SqliteClient } from "@effect/sql-sqlite-node";
import type {
  AttemptEventRecord,
  AttemptRecord,
  AttemptStatus,
  ChallengeWithAttempts,
  CreateChallengeInput,
  GameSystem,
  LiveGameState,
  LiveSessionStatus,
  PlayerCorrectionPayload,
  RomIdentity,
  ToolSettings,
  ToolStatus,
} from "@lockin/domain";
import { Effect, Layer, ManagedRuntime } from "effect";
import { BizHawkSession, createIdleSessionStatus, type BizHawkMemoryProfile } from "./bizhawk.ts";
import { LockinDb, type LockinDbService } from "./db.ts";
import { DebugTraceRecorder, type DebugTraceExport } from "./debug-trace.ts";
import { PlatinumLiveAssembler } from "./gen4/decoder.ts";
import { loadPlatinumRomProfile } from "./gen4/platinum-profile.ts";
import { detectJavaVersion, runRandomizer } from "./randomizer.ts";
import { inspectRomFile, inspectRomHeader } from "./rom.ts";
import { LiveObservationDetector, type DetectedEvent } from "./tracker/detector.ts";

export class LockinService {
  readonly #dataDir: string;
  readonly #runtime: ManagedRuntime.ManagedRuntime<LockinDb, never>;
  readonly #listeners = new Set<(status: LiveSessionStatus) => void>();
  readonly #gameStateListeners = new Set<(state: LiveGameState | null) => void>();
  readonly #eventListeners = new Set<
    (attemptId: string, appended: readonly AttemptEventRecord[]) => void
  >();
  #activeSession: BizHawkSession | null = null;
  #activeAttemptId: string | null = null;
  #activeDetector: LiveObservationDetector | null = null;
  #sessionReserved = false;
  #lastStatus: LiveSessionStatus = createIdleSessionStatus();
  #lastGameState: LiveGameState | null = null;
  #debugTrace: DebugTraceRecorder | null = null;
  #eventWriteChain: Promise<void> = Promise.resolve();

  constructor(dataDir: string) {
    this.#dataDir = dataDir;
    const dbPath = join(dataDir, "lockin.sqlite");
    const dbLayer = LockinDb.layer.pipe(
      Layer.provide(SqliteClient.layer({ filename: dbPath })),
      Layer.orDie,
    );
    this.#runtime = ManagedRuntime.make(dbLayer);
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
  }

  async dispose(): Promise<void> {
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
              createdAtMs: Date.now(),
              payload,
            },
          ]),
        );
        const inserted = rows[0];
        if (!inserted) {
          throw new Error("Failed to persist player correction event.");
        }
        if (this.#activeAttemptId === attemptId && this.#activeDetector) {
          this.#activeDetector.applyPlayerCorrection(payload);
        }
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

  #enqueueDetectedEvents(
    attemptId: string,
    events: readonly DetectedEvent[],
    traceRecorder: DebugTraceRecorder,
  ): void {
    if (events.length === 0) return;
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
              createdAtMs: ev.createdAtMs,
              payload: ev.payload,
            })),
          ),
        );
        if (rows.length > 0) {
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

  #publishGameState(next: LiveGameState | null): void {
    this.#lastGameState = next;
    for (const listener of this.#gameStateListeners) {
      listener(next);
    }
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
      if (memoryProfile === "cpud_rev0") {
        const [profile, existingEvents] = await Promise.all([
          this.#runtime.runPromise(loadPlatinumRomProfile(attempt.romPath)).catch(() => null),
          this.listAttemptEvents(attempt.id),
        ]);
        detector = new LiveObservationDetector(existingEvents);
        assembler = new PlatinumLiveAssembler(profile, {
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
            this.#sessionReserved = false;
            this.#publishGameState(null);
          }
          for (const listener of this.#listeners) {
            listener(status);
          }
        },
        onCheckpointSaved: (checkpointPath, atMs) =>
          this.#runDb((db) => db.updateAttemptCheckpoint(attempt.id, checkpointPath, atMs)),
        onRamSnapshot: (snapshot) => {
          if (!assembler || this.#activeSession !== session) return;
          const decoded = assembler.applyRamSnapshot(snapshot);
          if (decoded) {
            if (detector) {
              this.#enqueueDetectedEvents(attempt.id, detector.observe(decoded), traceRecorder);
            }
            this.#publishGameState(decoded);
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

      this.#activeSession = session;
      this.#activeAttemptId = attempt.id;
      this.#activeDetector = detector;
      await session.start();
      this.#debugTrace = traceRecorder;
      return session.status;
    } catch (err) {
      if (this.#activeSession === session) {
        this.#activeSession = null;
        this.#activeAttemptId = null;
        this.#activeDetector = null;
      }
      this.#sessionReserved = false;
      throw err;
    }
  }

  async saveCheckpoint(): Promise<string> {
    if (!this.#activeSession) {
      throw new Error("No active emulator session.");
    }
    return this.#activeSession.saveCheckpoint();
  }

  async closeSession(saveBeforeClose = false): Promise<void> {
    const session = this.#activeSession;
    if (!session) return;
    await session.close(saveBeforeClose);
    await this.#eventWriteChain.catch(() => undefined);
    if (this.#activeSession === session) {
      this.#activeSession = null;
      this.#activeAttemptId = null;
      this.#activeDetector = null;
      this.#sessionReserved = false;
      this.#publishGameState(null);
    }
  }
}
