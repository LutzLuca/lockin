import type { LiveGameState, MemoryProfileId } from "@lockin/domain";
import { Data } from "effect";
import { getGameOptionsAdapter } from "./game-profile.ts";
import {
  applySafeRegionEdit,
  isSafeRamError,
  type SafeRamBytePatch,
  type SafeRamRegionClient,
  type SafeRamRegionName,
} from "./safe-ram.ts";

export class NonTransientRamEffectError extends Data.TaggedError("NonTransientRamEffectError")<{
  readonly message: string;
}> {}

export interface OneShotRamEffectDeps {
  readonly hasPersisted: (attemptId: string) => Promise<boolean>;
  readonly markPersisted: (attemptId: string, atMs: number) => Promise<void>;
  readonly enqueueRamOp: <T>(fn: () => Promise<T>) => Promise<T>;
}

/**
 * Coordinates a once-per-attempt overworld safe-RAM mutation that is marked applied
 * in-session and committed to SQLite only on checkpoint save so Close Without Saving stays clean.
 */
export class OneShotOverworldRamEffect {
  readonly #deps: OneShotRamEffectDeps;
  readonly #appliedInSession = new Set<string>();
  readonly #persisted = new Set<string>();
  readonly #failed = new Set<string>();
  readonly #inFlight = new Set<string>();

  constructor(deps: OneShotRamEffectDeps) {
    this.#deps = deps;
  }

  async checkAlreadyPersisted(attemptId: string): Promise<boolean> {
    if (this.#persisted.has(attemptId)) return true;
    const persisted = await this.#deps.hasPersisted(attemptId);
    if (persisted) this.#persisted.add(attemptId);
    return persisted;
  }

  maybeApply(params: {
    readonly attemptId: string;
    readonly state: LiveGameState;
    readonly region: SafeRamRegionName;
    readonly isAuthorized: () => boolean;
    readonly ramClient: SafeRamRegionClient;
    readonly computePatches: (read: {
      readonly bytes: Buffer;
      readonly auxKey: number | null;
    }) => readonly SafeRamBytePatch[];
  }): Promise<void> {
    const { attemptId, state } = params;
    if (
      state.scene !== "overworld" ||
      !state.trainer ||
      state.battle !== null ||
      this.#persisted.has(attemptId) ||
      this.#appliedInSession.has(attemptId) ||
      this.#failed.has(attemptId) ||
      this.#inFlight.has(attemptId) ||
      !params.isAuthorized()
    ) {
      return Promise.resolve();
    }

    this.#inFlight.add(attemptId);
    const stillAuthorized = () =>
      params.isAuthorized() &&
      !this.#persisted.has(attemptId) &&
      !this.#appliedInSession.has(attemptId);

    return this.#deps
      .enqueueRamOp(async () => {
        if (!stillAuthorized()) return;
        if (await this.#deps.hasPersisted(attemptId)) {
          this.#persisted.add(attemptId);
          return;
        }
        if (!stillAuthorized()) return;

        try {
          const res = await applySafeRegionEdit({
            client: params.ramClient,
            region: params.region,
            throwIfUneditable: false,
            computePatches: (read) => (stillAuthorized() ? params.computePatches(read) : []),
          });
          if (!res.before.canEdit || !res.before.bytes || !res.before.regionHash) {
            // Player may still be in an intro dialogue, menu, or fade; retry on next overworld frame.
            return;
          }
          if (!stillAuthorized()) return;
          this.#appliedInSession.add(attemptId);
        } catch (err) {
          if (isSafeRamError(err) && err.cause instanceof NonTransientRamEffectError) {
            this.#failed.add(attemptId);
          }
        }
      })
      .catch(() => undefined)
      .finally(() => {
        this.#inFlight.delete(attemptId);
      });
  }

  async onCheckpointSaved(attemptId: string, atMs: number): Promise<void> {
    if (!this.#appliedInSession.has(attemptId)) return;
    await this.#deps.markPersisted(attemptId, atMs);
    this.#persisted.add(attemptId);
  }

  onEpochRestored(attemptId: string): void {
    this.#appliedInSession.delete(attemptId);
    this.#failed.delete(attemptId);
  }

  clearFailed(attemptId: string): void {
    this.#failed.delete(attemptId);
  }

  onSessionEnded(): void {
    this.#appliedInSession.clear();
    this.#failed.clear();
  }
}

export interface AutoBattleStyleApplyParams {
  readonly attemptId: string;
  readonly state: LiveGameState;
  readonly profileId: MemoryProfileId | null;
  readonly isSessionActive: () => boolean;
  readonly ramClient: SafeRamRegionClient;
}

export class AutoBattleStyleController {
  readonly #effect: OneShotOverworldRamEffect;
  readonly #eligibleAttempts = new Set<string>();
  #defaultEnabled = true;

  constructor(deps: OneShotRamEffectDeps) {
    this.#effect = new OneShotOverworldRamEffect(deps);
  }

  setDefaultEnabled(enabled: boolean): void {
    this.#defaultEnabled = enabled;
  }

  async prepareAttemptSession(params: {
    readonly attemptId: string;
    readonly defaultEnabled: boolean;
  }): Promise<void> {
    this.#defaultEnabled = params.defaultEnabled;
    this.#eligibleAttempts.clear();
    this.#effect.onSessionEnded();
    if (!(await this.#effect.checkAlreadyPersisted(params.attemptId))) {
      this.#eligibleAttempts.add(params.attemptId);
    }
  }

  maybeApply(params: AutoBattleStyleApplyParams): Promise<void> {
    const optionsAdapter = getGameOptionsAdapter(params.profileId);
    if (!optionsAdapter) return Promise.resolve();
    return this.#effect.maybeApply({
      attemptId: params.attemptId,
      state: params.state,
      region: "options",
      ramClient: params.ramClient,
      isAuthorized: () =>
        params.isSessionActive() &&
        this.#defaultEnabled &&
        this.#eligibleAttempts.has(params.attemptId),
      computePatches: ({ bytes }) => optionsAdapter.computeBattleStylePatches(bytes, "set"),
    });
  }

  async onCheckpointSaved(attemptId: string, atMs: number): Promise<void> {
    await this.#effect.onCheckpointSaved(attemptId, atMs);
    this.#eligibleAttempts.delete(attemptId);
  }

  onEpochRestored(attemptId: string): void {
    this.#effect.onEpochRestored(attemptId);
  }

  onSessionEnded(): void {
    this.#eligibleAttempts.clear();
    this.#effect.onSessionEnded();
  }
}
