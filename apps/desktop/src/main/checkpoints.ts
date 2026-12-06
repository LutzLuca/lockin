import type {
  AttemptCheckpointRecord,
  AttemptEventRecord,
  CheckpointReason,
  LiveGameState,
  LiveSessionStatus,
  ToolSettings,
} from "@lockin/domain";

export interface AutoCheckpointPolicy {
  readonly enabled: boolean;
  readonly intervalMinutes: number;
  readonly onMilestones: boolean;
  readonly maxCount: number;
}

export const DEFAULT_AUTO_CHECKPOINT_POLICY: AutoCheckpointPolicy = {
  enabled: true,
  intervalMinutes: 5,
  onMilestones: true,
  maxCount: 5,
};

export const AUTO_CHECKPOINT_STARTUP_GRACE_MS = 10_000;
export const AUTO_CHECKPOINT_HEARTBEAT_FRESH_MS = 3_000;
export const AUTO_CHECKPOINT_MILESTONE_SETTLE_MS = 2_000;
export const AUTO_CHECKPOINT_CATCH_COOLDOWN_MS = 15_000;
export const AUTO_CHECKPOINT_BADGE_COOLDOWN_MS = 5_000;
export const AUTO_CHECKPOINT_FAILURE_BACKOFF_MS = 30_000;

export function resolveAutoCheckpointPolicy(
  settings: Partial<ToolSettings> | null | undefined,
): AutoCheckpointPolicy {
  const rawInterval = settings?.autoCheckpointIntervalMinutes;
  const intervalMinutes =
    typeof rawInterval === "number" && Number.isInteger(rawInterval)
      ? Math.max(0, Math.min(60, rawInterval))
      : DEFAULT_AUTO_CHECKPOINT_POLICY.intervalMinutes;
  const rawMaxCount = settings?.autoCheckpointMaxCount;
  const maxCount =
    typeof rawMaxCount === "number" && Number.isInteger(rawMaxCount)
      ? Math.max(1, Math.min(20, rawMaxCount))
      : DEFAULT_AUTO_CHECKPOINT_POLICY.maxCount;
  return {
    enabled: settings?.autoCheckpointEnabled ?? DEFAULT_AUTO_CHECKPOINT_POLICY.enabled,
    intervalMinutes,
    onMilestones:
      settings?.autoCheckpointOnMilestones ?? DEFAULT_AUTO_CHECKPOINT_POLICY.onMilestones,
    maxCount,
  };
}

export interface PendingAutoMilestone {
  readonly reason: Extract<CheckpointReason, "badge" | "catch">;
  readonly label: string;
  readonly priority: number;
  readonly queuedAtMs: number;
}

export interface AutoCheckpointDecision {
  readonly reason: Extract<CheckpointReason, "periodic" | "badge" | "catch">;
  readonly label: string;
}

export function selectAutoCheckpointsToPrune(
  checkpoints: readonly AttemptCheckpointRecord[],
  maxAutoCount: number,
  protectedPaths: ReadonlySet<string>,
): readonly AttemptCheckpointRecord[] {
  const limit = Math.max(1, Math.floor(maxAutoCount));
  const autos = checkpoints
    .filter((cp) => cp.kind === "auto")
    .toSorted((a, b) => b.createdAtMs - a.createdAtMs || b.id.localeCompare(a.id));
  const toPrune: AttemptCheckpointRecord[] = [];
  let kept = 0;
  for (const cp of autos) {
    if (protectedPaths.has(cp.filePath)) {
      kept += 1;
      continue;
    }
    if (kept < limit) {
      kept += 1;
    } else {
      toPrune.push(cp);
    }
  }
  return toPrune;
}

export class AutoCheckpointTracker {
  #lastSavedAtMs: number | null = null;
  #lastSavedFrame: number | null = null;
  #lastFailedAtMs: number | null = null;
  #lastSeenBadgeCount = 0;
  #currentEpoch: number | null = null;
  #pendingMilestone: PendingAutoMilestone | null = null;

  reset(initialEvents: readonly AttemptEventRecord[] = []): void {
    this.#lastSavedAtMs = null;
    this.#lastSavedFrame = null;
    this.#lastFailedAtMs = null;
    this.#currentEpoch = null;
    this.#pendingMilestone = null;
    let maxBadges = 0;
    for (const ev of initialEvents) {
      if (ev.payload.type === "badges_updated" && ev.payload.badgeCount > maxBadges) {
        maxBadges = ev.payload.badgeCount;
      }
    }
    this.#lastSeenBadgeCount = maxBadges;
  }

  hasPendingMilestone(): boolean {
    return this.#pendingMilestone !== null;
  }

  onCheckpointSaved(atMs: number, frame: number): void {
    this.#lastSavedAtMs = atMs;
    this.#lastSavedFrame = frame;
    this.#lastFailedAtMs = null;
    this.#pendingMilestone = null;
  }

  onCheckpointRestored(atMs: number, frame: number, badgeCount?: number | null): void {
    this.#lastSavedAtMs = atMs;
    this.#lastSavedFrame = frame;
    this.#lastFailedAtMs = null;
    this.#pendingMilestone = null;
    if (typeof badgeCount === "number" && badgeCount >= 0 && badgeCount <= 8) {
      this.#lastSeenBadgeCount = badgeCount;
    }
  }

  onAutoSaveFailed(atMs: number): void {
    this.#lastFailedAtMs = atMs;
  }

  observeLiveState(state: LiveGameState, isRestore: boolean): void {
    const epochChanged = this.#currentEpoch !== null && state.epoch !== this.#currentEpoch;
    this.#currentEpoch = state.epoch;
    if (isRestore || epochChanged) {
      this.#pendingMilestone = null;
      if (state.trainer && state.warning === null) {
        const count = state.trainer.badgeCount;
        if (count >= 0 && count <= 8) {
          this.#lastSeenBadgeCount = count;
        }
      }
    }
  }

  observeAppendedEvents(
    events: readonly AttemptEventRecord[],
    policy: AutoCheckpointPolicy,
    nowMs: number,
  ): void {
    for (const ev of events) {
      if (ev.source !== "auto") continue;
      if (this.#currentEpoch !== null && ev.epoch !== null && ev.epoch !== this.#currentEpoch) {
        continue;
      }
      if (ev.payload.type === "badges_updated") {
        const nextCount = ev.payload.badgeCount;
        const increased = nextCount > this.#lastSeenBadgeCount;
        this.#lastSeenBadgeCount = nextCount;
        if (policy.enabled && policy.onMilestones && increased) {
          this.#queueMilestone({
            reason: "badge",
            label: `Badge ${nextCount}`,
            priority: 2,
            queuedAtMs: nowMs,
          });
        }
      } else if (ev.payload.type === "pokemon_obtained") {
        if (policy.enabled && policy.onMilestones) {
          const species = ev.payload.speciesName || ev.payload.displayName;
          this.#queueMilestone({
            reason: "catch",
            label: species ? `Caught ${species}` : "Caught Pokémon",
            priority: 1,
            queuedAtMs: nowMs,
          });
        }
      }
    }
  }

  #queueMilestone(next: PendingAutoMilestone): void {
    if (!this.#pendingMilestone || next.priority >= this.#pendingMilestone.priority) {
      this.#pendingMilestone = next;
    }
  }

  evaluate(params: {
    readonly nowMs: number;
    readonly policy: AutoCheckpointPolicy;
    readonly session: LiveSessionStatus;
    readonly liveState: LiveGameState | null;
    readonly busy: boolean;
  }): AutoCheckpointDecision | null {
    const { nowMs, policy, session, liveState, busy } = params;
    if (!policy.enabled || busy) return null;
    if (session.state !== "connected" || session.restoreFailed) return null;
    if (session.connectedAtMs === null || session.lastHeartbeatMs === null) return null;

    if (nowMs - session.connectedAtMs < AUTO_CHECKPOINT_STARTUP_GRACE_MS) {
      return null;
    }
    // Skip when BizHawk is paused or unresponsive so auto-save never triggers pause timeouts.
    if (nowMs - session.lastHeartbeatMs > AUTO_CHECKPOINT_HEARTBEAT_FRESH_MS) {
      return null;
    }
    if (
      this.#lastFailedAtMs !== null &&
      nowMs - this.#lastFailedAtMs < AUTO_CHECKPOINT_FAILURE_BACKOFF_MS
    ) {
      return null;
    }
    if (this.#lastSavedFrame !== null && session.frameCount === this.#lastSavedFrame) {
      return null;
    }

    if (session.memoryProfile !== null) {
      if (!liveState || liveState.warning !== null || liveState.scene !== "overworld") {
        return null;
      }
    }

    const baselineAtMs = this.#lastSavedAtMs ?? session.connectedAtMs;

    if (policy.onMilestones && this.#pendingMilestone) {
      const pending = this.#pendingMilestone;
      if (nowMs - pending.queuedAtMs < AUTO_CHECKPOINT_MILESTONE_SETTLE_MS) {
        return null;
      }
      const cooldownMs =
        pending.reason === "badge"
          ? AUTO_CHECKPOINT_BADGE_COOLDOWN_MS
          : AUTO_CHECKPOINT_CATCH_COOLDOWN_MS;
      if (this.#lastSavedAtMs !== null && nowMs - this.#lastSavedAtMs < cooldownMs) {
        return null;
      }
      return {
        reason: pending.reason,
        label: pending.label,
      };
    }

    if (policy.intervalMinutes > 0) {
      const intervalMs = policy.intervalMinutes * 60_000;
      if (nowMs - baselineAtMs >= intervalMs) {
        return {
          reason: "periodic",
          label: "Periodic",
        };
      }
    }

    return null;
  }
}
