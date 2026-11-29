import type { LiveGameState, MemoryProfileId } from "@lockin/domain";
import type { BizHawkOptionsReadResult } from "./bizhawk.ts";
import { getGameOptionsAdapter } from "./game-profile.ts";

export interface AutoBattleStyleDeps {
  readonly hasPersisted: (attemptId: string) => Promise<boolean>;
  readonly markPersisted: (attemptId: string, atMs: number) => Promise<void>;
  readonly enqueueRamOp: <T>(fn: () => Promise<T>) => Promise<T>;
}

export interface AutoBattleStyleApplyParams {
  readonly attemptId: string;
  readonly state: LiveGameState;
  readonly profileId: MemoryProfileId | null;
  readonly isSessionActive: () => boolean;
  readonly readOptions: () => Promise<BizHawkOptionsReadResult>;
  readonly writeOptionsCommand: (
    buildCommand: (reqId: string) => string,
  ) => Promise<BizHawkOptionsReadResult>;
}

export class AutoBattleStyleController {
  readonly #deps: AutoBattleStyleDeps;
  readonly #eligibleAttempts = new Set<string>();
  readonly #appliedInSession = new Set<string>();
  readonly #persistedAttempts = new Set<string>();
  readonly #inFlight = new Set<string>();
  #defaultEnabled = true;

  constructor(deps: AutoBattleStyleDeps) {
    this.#deps = deps;
  }

  setDefaultEnabled(enabled: boolean): void {
    this.#defaultEnabled = enabled;
  }

  async prepareAttemptSession(params: {
    readonly attemptId: string;
    readonly isFreshAttempt: boolean;
    readonly defaultEnabled: boolean;
  }): Promise<void> {
    this.#defaultEnabled = params.defaultEnabled;
    this.#eligibleAttempts.clear();
    this.#appliedInSession.clear();
    if (!params.defaultEnabled || !params.isFreshAttempt) {
      return;
    }
    if (this.#persistedAttempts.has(params.attemptId)) {
      return;
    }
    const alreadyPersisted = await this.#deps.hasPersisted(params.attemptId);
    if (alreadyPersisted) {
      this.#persistedAttempts.add(params.attemptId);
      return;
    }
    this.#eligibleAttempts.add(params.attemptId);
  }

  maybeApply(params: AutoBattleStyleApplyParams): Promise<void> {
    const { attemptId, state, profileId } = params;
    if (
      state.scene !== "overworld" ||
      !state.trainer ||
      state.battle !== null ||
      !this.#defaultEnabled ||
      !this.#eligibleAttempts.has(attemptId) ||
      this.#persistedAttempts.has(attemptId) ||
      this.#appliedInSession.has(attemptId) ||
      this.#inFlight.has(attemptId)
    ) {
      return Promise.resolve();
    }
    const optionsAdapter = getGameOptionsAdapter(profileId);
    if (!optionsAdapter || !params.isSessionActive()) {
      return Promise.resolve();
    }

    this.#inFlight.add(attemptId);
    return this.#deps
      .enqueueRamOp(async () => {
        const stillAuthorized = () =>
          params.isSessionActive() &&
          this.#defaultEnabled &&
          this.#eligibleAttempts.has(attemptId) &&
          !this.#persistedAttempts.has(attemptId) &&
          !this.#appliedInSession.has(attemptId);

        if (!stillAuthorized()) return;
        const alreadyPersisted = await this.#deps.hasPersisted(attemptId);
        if (alreadyPersisted) {
          this.#persistedAttempts.add(attemptId);
          this.#eligibleAttempts.delete(attemptId);
          return;
        }
        if (!stillAuthorized()) return;

        const current = await params.readOptions();
        if (!current.canEdit || !current.optionsBytes || !current.optionsHash) {
          // Player may still be in an intro dialogue, menu, or fade; retry on next overworld frame.
          return;
        }
        if (!stillAuthorized()) return;

        const patch = optionsAdapter.patchBattleStyle(current.optionsBytes, "set");
        if (patch.changed) {
          const expectedEpoch = current.epoch;
          const expectedOptionsHash = current.optionsHash;
          await params.writeOptionsCommand((reqId) =>
            optionsAdapter.serializeWriteCommand(
              reqId,
              expectedEpoch,
              expectedOptionsHash,
              patch.rawU16,
            ),
          );
        }
        // Mark applied in-session; persisted to SQLite on checkpoint save so Close Without Saving stays clean.
        this.#appliedInSession.add(attemptId);
      })
      .catch(() => undefined)
      .finally(() => {
        this.#inFlight.delete(attemptId);
      });
  }

  async onCheckpointSaved(attemptId: string, atMs: number): Promise<void> {
    if (!this.#appliedInSession.has(attemptId)) {
      return;
    }
    await this.#deps.markPersisted(attemptId, atMs);
    this.#persistedAttempts.add(attemptId);
    this.#eligibleAttempts.delete(attemptId);
  }

  onSessionEnded(): void {
    this.#eligibleAttempts.clear();
    this.#appliedInSession.clear();
  }
}
