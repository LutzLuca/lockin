import type { LiveGameScene, MemoryProfileId } from "@lockin/domain";
import type { BizHawkPcBoxesDelta, BizHawkRamSnapshot } from "./bizhawk.ts";
import type { DecodeDiagnostic } from "./gen4/decoder.ts";

export const MAX_DEBUG_TRACE_ENTRIES = 200;
export const MAX_DEBUG_TRACE_BYTES = 2 * 1024 * 1024;

export type BridgeLifecycleEventKind =
  | "session_start"
  | "bridge_hello"
  | "checkpoint_loaded"
  | "checkpoint_restore_failed"
  | "checkpoint_saved"
  | "checkpoint_failed"
  | "bridge_disconnected"
  | "session_closed"
  | "resync_sent"
  | "lua_error";

export interface RamTraceDecision {
  readonly outcome: "accepted" | "stale_epoch" | "stale_seq";
  readonly scene: LiveGameScene | null;
  readonly usedBattleParty: boolean;
  readonly retainedSavedParty: boolean;
  readonly effectiveBattleOutcomeCode: number | null;
  readonly diagnostics: readonly DecodeDiagnostic[];
}

export interface PcTraceDecision {
  readonly outcome: "accepted" | "stale_epoch" | "stale_seq";
  readonly appliedBoxes: readonly number[];
  readonly retainedBoxes: readonly number[];
  readonly needsResync: boolean;
  readonly diagnostics: readonly DecodeDiagnostic[];
}

export type DebugTraceEntry =
  | {
      readonly kind: "lifecycle";
      readonly ordinal: number;
      readonly receivedAtMs: number;
      readonly event: BridgeLifecycleEventKind;
      readonly frame?: number;
      readonly detail?: string;
    }
  | {
      readonly kind: "parser_drop";
      readonly ordinal: number;
      readonly receivedAtMs: number;
      readonly overflow: boolean;
      readonly droppedFrames: number;
      readonly reason: string;
    }
  | {
      readonly kind: "ram_snapshot";
      readonly ordinal: number;
      readonly receivedAtMs: number;
      readonly snapshot: BizHawkRamSnapshot;
      readonly decision: RamTraceDecision;
    }
  | {
      readonly kind: "pc_boxes_delta";
      readonly ordinal: number;
      readonly receivedAtMs: number;
      readonly delta: BizHawkPcBoxesDelta;
      readonly decision: PcTraceDecision;
    };

export interface DebugTraceCounters {
  readonly ramSnapshotsReceived: number;
  readonly ramHeartbeatsSkipped: number;
  readonly pcDeltasReceived: number;
  readonly decodeRejections: number;
  readonly inPlacePlaintextFallbacks: number;
  readonly parserDrops: number;
  readonly resyncsSent: number;
  readonly evictions: number;
}

export interface DebugTraceExport {
  readonly version: 1;
  readonly exportedAtMs: number;
  readonly startedAtMs: number;
  readonly profile: MemoryProfileId | null;
  readonly privacyNote: string;
  readonly counters: DebugTraceCounters;
  readonly truncated: boolean;
  readonly pcDeltaChainIncomplete: boolean;
  readonly latestPcBaseline: {
    readonly ordinal: number;
    readonly receivedAtMs: number;
    readonly delta: BizHawkPcBoxesDelta;
  } | null;
  readonly entries: readonly DebugTraceEntry[];
}

interface StoredTraceEntry {
  readonly entry: DebugTraceEntry;
  readonly estimatedBytes: number;
}

function estimateRamBytes(snap: BizHawkRamSnapshot): number {
  let bytes = 512 + (snap.partyB64?.length ?? 0);
  if (snap.battle) {
    bytes += (snap.battle.activeSlots?.length ?? 0) * 4 + (snap.battle.enemyPartyB64?.length ?? 0);
    if (snap.profile === "cpud_rev0") {
      bytes +=
        (snap.battle.playerPartyB64?.length ?? 0) +
        (snap.battle.partnerPartyB64?.length ?? 0) +
        (snap.battle.enemy2PartyB64?.length ?? 0);
    }
  }
  return bytes;
}

function estimatePcBytes(delta: BizHawkPcBoxesDelta): number {
  let bytes = 256 + (delta.boxNamesB64?.length ?? 0);
  for (const box of delta.boxes) {
    bytes += 32 + box.dataB64.length;
  }
  return bytes;
}

export class DebugTraceRecorder {
  readonly #startedAtMs: number;
  readonly #profile: MemoryProfileId | null;
  readonly #maxEntries: number;
  readonly #maxBytes: number;
  readonly #entries: StoredTraceEntry[] = [];
  #entriesBytes = 0;
  #ordinal = 0;
  #currentEpoch = -1;
  #hadPendingPartyRejection = false;
  #latestPcBaseline: {
    readonly ordinal: number;
    readonly receivedAtMs: number;
    readonly delta: BizHawkPcBoxesDelta;
    readonly estimatedBytes: number;
  } | null = null;
  #latestPcBaselineInRing = false;
  #pcDeltaChainIncomplete = false;

  #ramSnapshotsReceived = 0;
  #ramHeartbeatsSkipped = 0;
  #pcDeltasReceived = 0;
  #decodeRejections = 0;
  #inPlacePlaintextFallbacks = 0;
  #parserDrops = 0;
  #resyncsSent = 0;
  #evictions = 0;

  constructor(
    profile: MemoryProfileId | null,
    options?: {
      readonly startedAtMs?: number;
      readonly maxEntries?: number;
      readonly maxBytes?: number;
    },
  ) {
    this.#profile = profile;
    this.#startedAtMs = options?.startedAtMs ?? Date.now();
    this.#maxEntries = Math.max(1, options?.maxEntries ?? MAX_DEBUG_TRACE_ENTRIES);
    this.#maxBytes = Math.max(1024, options?.maxBytes ?? MAX_DEBUG_TRACE_BYTES);
  }

  #countDiagnostics(diagnostics: readonly DecodeDiagnostic[]): void {
    for (const diag of diagnostics) {
      if (diag.reason === "in_place_plaintext_fallback") {
        this.#inPlacePlaintextFallbacks += 1;
      } else {
        this.#decodeRejections += 1;
      }
    }
  }

  #pinnedBaselineExtraBytes(): number {
    return this.#latestPcBaseline && !this.#latestPcBaselineInRing
      ? this.#latestPcBaseline.estimatedBytes
      : 0;
  }

  #pinnedBaselineExtraCount(): number {
    return this.#latestPcBaseline && !this.#latestPcBaselineInRing ? 1 : 0;
  }

  #enforceBudgets(): void {
    while (
      this.#entries.length > 0 &&
      (this.#entries.length + this.#pinnedBaselineExtraCount() > this.#maxEntries ||
        this.#entriesBytes + this.#pinnedBaselineExtraBytes() > this.#maxBytes)
    ) {
      // If only one entry remains and a pinned baseline pushes us over budget, drop the pinned baseline first.
      if (this.#entries.length === 1 && this.#latestPcBaseline && !this.#latestPcBaselineInRing) {
        this.#latestPcBaseline = null;
        this.#pcDeltaChainIncomplete = true;
        this.#evictions += 1;
        continue;
      }
      if (this.#entries.length === 1) {
        break;
      }
      const evicted = this.#entries.shift();
      if (!evicted) break;
      this.#entriesBytes -= evicted.estimatedBytes;
      this.#evictions += 1;
      if (this.#latestPcBaseline && evicted.entry.ordinal === this.#latestPcBaseline.ordinal) {
        this.#latestPcBaselineInRing = false;
      } else if (
        evicted.entry.kind === "pc_boxes_delta" &&
        evicted.entry.decision.outcome === "accepted" &&
        !evicted.entry.delta.full &&
        this.#latestPcBaseline &&
        evicted.entry.delta.epoch === this.#latestPcBaseline.delta.epoch &&
        evicted.entry.ordinal > this.#latestPcBaseline.ordinal
      ) {
        this.#pcDeltaChainIncomplete = true;
      }
    }
  }

  #append(entry: DebugTraceEntry, estimatedBytes: number): void {
    this.#entries.push({ entry, estimatedBytes });
    this.#entriesBytes += estimatedBytes;
    this.#enforceBudgets();
  }

  #advanceEpoch(epoch: number): void {
    this.#currentEpoch = epoch;
    this.#hadPendingPartyRejection = false;
    this.#latestPcBaseline = null;
    this.#latestPcBaselineInRing = false;
    this.#pcDeltaChainIncomplete = false;
  }

  recordLifecycle(
    event: BridgeLifecycleEventKind,
    options?: { readonly frame?: number; readonly detail?: string; readonly atMs?: number },
  ): void {
    if (event === "resync_sent") {
      this.#resyncsSent += 1;
    }
    const ordinal = ++this.#ordinal;
    const entry: DebugTraceEntry = {
      kind: "lifecycle",
      ordinal,
      receivedAtMs: options?.atMs ?? Date.now(),
      event,
      ...(options?.frame !== undefined ? { frame: options.frame } : {}),
      ...(options?.detail !== undefined ? { detail: options.detail } : {}),
    };
    this.#append(entry, 160 + (options?.detail?.length ?? 0));
  }

  recordParserDrop(reason: string, overflow: boolean, droppedFrames = 1, atMs = Date.now()): void {
    this.#parserDrops += Math.max(1, droppedFrames);
    const ordinal = ++this.#ordinal;
    this.#append(
      {
        kind: "parser_drop",
        ordinal,
        receivedAtMs: atMs,
        overflow,
        droppedFrames: Math.max(1, droppedFrames),
        reason,
      },
      192 + reason.length,
    );
  }

  recordRamSnapshot(
    snapshot: BizHawkRamSnapshot,
    decision: RamTraceDecision,
    atMs = Date.now(),
  ): void {
    this.#ramSnapshotsReceived += 1;
    this.#countDiagnostics(decision.diagnostics);

    const epochAdvanced = decision.outcome === "accepted" && snapshot.epoch > this.#currentEpoch;
    if (epochAdvanced) {
      this.#advanceEpoch(snapshot.epoch);
    }

    const hasRejection = decision.diagnostics.some(
      (d) => d.reason !== "in_place_plaintext_fallback",
    );
    const isRoutineHeartbeat =
      snapshot.reason === "heartbeat" &&
      !epochAdvanced &&
      decision.outcome === "accepted" &&
      !decision.retainedSavedParty &&
      decision.diagnostics.length === 0 &&
      !this.#hadPendingPartyRejection;

    if (isRoutineHeartbeat) {
      this.#ramHeartbeatsSkipped += 1;
      return;
    }

    if (decision.retainedSavedParty || hasRejection) {
      this.#hadPendingPartyRejection = true;
    } else if (decision.outcome === "accepted") {
      // Keep this first clean recovery frame, then resume skipping routine heartbeats.
      this.#hadPendingPartyRejection = false;
    }

    const ordinal = ++this.#ordinal;
    this.#append(
      {
        kind: "ram_snapshot",
        ordinal,
        receivedAtMs: atMs,
        snapshot,
        decision,
      },
      estimateRamBytes(snapshot),
    );
  }

  recordPcBoxesDelta(
    delta: BizHawkPcBoxesDelta,
    decision: PcTraceDecision,
    atMs = Date.now(),
  ): void {
    this.#pcDeltasReceived += 1;
    this.#countDiagnostics(decision.diagnostics);

    if (decision.outcome === "accepted" && delta.epoch > this.#currentEpoch) {
      this.#advanceEpoch(delta.epoch);
    }

    const ordinal = ++this.#ordinal;
    const estBytes = estimatePcBytes(delta);
    if (decision.outcome === "accepted") {
      if (delta.full) {
        const baselineSelfContained =
          !decision.needsResync &&
          decision.retainedBoxes.length === 0 &&
          !decision.diagnostics.some((d) => d.source === "pc_box_names");
        this.#latestPcBaseline = {
          ordinal,
          receivedAtMs: atMs,
          delta,
          estimatedBytes: estBytes,
        };
        this.#latestPcBaselineInRing = true;
        this.#pcDeltaChainIncomplete = !baselineSelfContained;
      } else if (!this.#latestPcBaseline || this.#latestPcBaseline.delta.epoch !== delta.epoch) {
        this.#pcDeltaChainIncomplete = true;
      }
    }

    this.#append(
      {
        kind: "pc_boxes_delta",
        ordinal,
        receivedAtMs: atMs,
        delta,
        decision,
      },
      estBytes,
    );
  }

  exportTrace(nowMs = Date.now()): DebugTraceExport {
    const entries = this.#entries.map((item) => item.entry);
    return {
      version: 1,
      exportedAtMs: nowMs,
      startedAtMs: this.#startedAtMs,
      profile: this.#profile,
      privacyNote:
        "Host file paths are omitted. Raw base64 RAM payloads contain in-game trainer/Pokemon names and IDs.",
      counters: {
        ramSnapshotsReceived: this.#ramSnapshotsReceived,
        ramHeartbeatsSkipped: this.#ramHeartbeatsSkipped,
        pcDeltasReceived: this.#pcDeltasReceived,
        decodeRejections: this.#decodeRejections,
        inPlacePlaintextFallbacks: this.#inPlacePlaintextFallbacks,
        parserDrops: this.#parserDrops,
        resyncsSent: this.#resyncsSent,
        evictions: this.#evictions,
      },
      truncated: this.#evictions > 0,
      pcDeltaChainIncomplete: this.#pcDeltaChainIncomplete,
      latestPcBaseline:
        this.#latestPcBaseline && !this.#latestPcBaselineInRing
          ? {
              ordinal: this.#latestPcBaseline.ordinal,
              receivedAtMs: this.#latestPcBaseline.receivedAtMs,
              delta: this.#latestPcBaseline.delta,
            }
          : null,
      entries,
    };
  }
}
