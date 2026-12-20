import type { LiveGameState, MemoryProfileId } from "@lockin/domain";
import type { BizHawkPcBoxesDelta, BizHawkRamSnapshot } from "../bridge-contracts.ts";
import type { LiveAssemblerTraceObserver } from "../game-contracts.ts";
import type { DecodeDiagnostic } from "./diagnostics.ts";
import { PcBoxCache, mergePcBoxesIntoLiveState } from "./pc-box-cache.ts";
import { SnapshotStreamGuard } from "./stream-guard.ts";

export interface LiveAssemblerShellOptions {
  readonly profileId: MemoryProfileId;
  readonly pcBoxOptions: ConstructorParameters<typeof PcBoxCache>[0];
  readonly traceObserver: LiveAssemblerTraceObserver | null;
  readonly onEpochReset: () => void;
}

/**
 * Shared stream ordering, epoch-reset, PC-box delta, and trace-decision plumbing for live
 * per-game RAM assemblers. Hot per-frame RAM decoding stays game-specific and synchronous.
 */
export class LiveAssemblerShell {
  readonly #profileId: MemoryProfileId;
  readonly #traceObserver: LiveAssemblerTraceObserver | null;
  readonly #onEpochReset: () => void;
  readonly #streamGuard = new SnapshotStreamGuard();
  readonly pcBoxes: PcBoxCache;
  state: LiveGameState | null = null;

  constructor(options: LiveAssemblerShellOptions) {
    this.#profileId = options.profileId;
    this.#traceObserver = options.traceObserver;
    this.#onEpochReset = options.onEpochReset;
    this.pcBoxes = new PcBoxCache(options.pcBoxOptions);
  }

  get hasTraceObserver(): boolean {
    return this.#traceObserver !== null;
  }

  applyPcBoxesDelta(
    delta: BizHawkPcBoxesDelta,
    nowMs = Date.now(),
  ): {
    readonly state: LiveGameState | null;
    readonly needsResync: boolean;
    readonly ignored?: boolean;
  } {
    if (delta.profile !== this.#profileId) {
      return { state: this.state, needsResync: false, ignored: true };
    }
    const streamDecision = this.#streamGuard.accept("pc", delta.epoch, delta.seq);
    if (streamDecision.outcome !== "accepted") {
      this.#traceObserver?.onPcDecision?.(
        delta,
        {
          outcome: streamDecision.outcome,
          appliedBoxes: [],
          retainedBoxes: [],
          needsResync: false,
          diagnostics: [],
        },
        nowMs,
      );
      return { state: this.state, needsResync: false, ignored: true };
    }
    if (streamDecision.epochChanged) {
      this.pcBoxes.reset();
      this.state = null;
      this.#onEpochReset();
    }

    const diagnostics: DecodeDiagnostic[] | null = this.#traceObserver ? [] : null;
    const pcResult = this.pcBoxes.applyDelta(delta, {
      collectBoxIndices: this.#traceObserver !== null,
      onDiagnostic: diagnostics ? (diag) => diagnostics.push(diag) : undefined,
    });

    this.#traceObserver?.onPcDecision?.(
      delta,
      {
        outcome: "accepted",
        appliedBoxes: pcResult.appliedBoxes,
        retainedBoxes: pcResult.retainedBoxes,
        needsResync: pcResult.needsResync,
        diagnostics: diagnostics ?? [],
      },
      nowMs,
    );

    if (!this.state) {
      return { state: null, needsResync: pcResult.needsResync };
    }

    this.state = mergePcBoxesIntoLiveState(this.state, delta, this.pcBoxes, pcResult, nowMs);
    return { state: this.state, needsResync: pcResult.needsResync };
  }

  acceptRamSnapshot(
    snap: BizHawkRamSnapshot,
    nowMs: number,
  ): { readonly accepted: true } | { readonly accepted: false } {
    const streamDecision = this.#streamGuard.accept("ram", snap.epoch, snap.seq);
    if (streamDecision.outcome !== "accepted") {
      this.#traceObserver?.onRamDecision?.(
        snap,
        {
          outcome: streamDecision.outcome,
          scene: this.state?.scene ?? null,
          usedBattleParty: false,
          retainedSavedParty: false,
          effectiveBattleOutcomeCode: null,
          diagnostics: [],
        },
        nowMs,
      );
      return { accepted: false };
    }
    if (streamDecision.epochChanged) {
      this.pcBoxes.reset();
      this.state = null;
      this.#onEpochReset();
    }
    return { accepted: true };
  }

  commitRamState(
    snap: BizHawkRamSnapshot,
    state: LiveGameState,
    nowMs: number,
    meta: {
      readonly usedBattleParty: boolean;
      readonly retainedSavedParty: boolean;
      readonly diagnostics: readonly DecodeDiagnostic[];
    },
  ): LiveGameState {
    this.state = state;
    this.#traceObserver?.onRamDecision?.(
      snap,
      {
        outcome: "accepted",
        scene: state.scene,
        usedBattleParty: meta.usedBattleParty,
        retainedSavedParty: meta.retainedSavedParty,
        effectiveBattleOutcomeCode: state.battle ? state.battle.rawOutcomeCode : null,
        diagnostics: meta.diagnostics,
      },
      nowMs,
    );
    return state;
  }
}
