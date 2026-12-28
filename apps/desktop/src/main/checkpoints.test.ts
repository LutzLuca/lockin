import {
  DEFAULT_SYNC_SERVER_URL,
  EMPTY_SESSION_CAPABILITIES,
  type AttemptCheckpointRecord,
  type AttemptEventRecord,
  type LiveGameState,
  type LiveSessionStatus,
  type ToolSettings,
} from "@lockin/domain";
import { describe, expect, it } from "vitest";
import {
  AUTO_CHECKPOINT_BADGE_COOLDOWN_MS,
  AUTO_CHECKPOINT_CATCH_COOLDOWN_MS,
  AUTO_CHECKPOINT_FAILURE_BACKOFF_MS,
  AUTO_CHECKPOINT_MILESTONE_SETTLE_MS,
  AUTO_CHECKPOINT_STARTUP_GRACE_MS,
  AutoCheckpointTracker,
  DEFAULT_AUTO_CHECKPOINT_POLICY,
  resolveAutoCheckpointPolicy,
  selectAutoCheckpointsToPrune,
} from "./checkpoints.ts";

function makeSession(overrides: Partial<LiveSessionStatus> = {}): LiveSessionStatus {
  return {
    state: "connected",
    challengeId: "ch-1",
    attemptId: "att-1",
    backend: "bizhawk",
    memoryProfile: "bprd_rev0",
    capabilities: {
      ...EMPTY_SESSION_CAPABILITIES,
      bagEditor: true,
      pokemonEditor: true,
      steadyRepel: true,
      autoBattleStyle: true,
      catchOdds: true,
    },
    frameCount: 5_000,
    emulatorGameName: "FireRed",
    connectedAtMs: 1_000_000,
    lastHeartbeatMs: 1_300_000,
    lastCheckpointPath: null,
    lastCheckpointAtMs: null,
    lastCheckpointKind: null,
    lastCheckpointLabel: null,
    lastRewind: null,
    restoreFailed: false,
    errorMessage: null,
    steadyRepel: { enabled: false, pending: false, reason: null },
    ...overrides,
  };
}

function makeLiveState(overrides: Partial<LiveGameState> = {}): LiveGameState {
  return {
    profile: "bprd_rev0",
    epoch: 1,
    seq: 1,
    frame: 5_000,
    updatedAtMs: 1_300_000,
    scene: "overworld",
    trainer: {
      tid: 12345,
      sid: 54321,
      badges: 1,
      badgeCount: 1,
      bossProgressMask: 0,
    },
    location: {
      mapHeaderId: 1,
      locationId: 1,
      name: "Route 1",
      settled: true,
    },
    hasPokeballs: true,
    party: [],
    boxedCount: 0,
    currentBox: 0,
    boxedPokemon: [],
    battle: null,
    e4HealingItemCount: null,
    repelSteps: 0,
    warning: null,
    ...overrides,
  };
}

function makeCheckpoint(
  id: string,
  kind: "manual" | "auto",
  createdAtMs: number,
): AttemptCheckpointRecord {
  return {
    id,
    attemptId: "att-1",
    kind,
    reason: kind === "auto" ? "periodic" : "manual",
    label: kind === "auto" ? "Periodic" : "Manual",
    filePath: `C:/checkpoints/${id}.state`,
    fileSizeBytes: 400_000,
    eventSeq: 0,
    createdAtMs,
    isLatest: false,
  };
}

function makeSettings(overrides: Partial<ToolSettings> = {}): ToolSettings {
  return {
    bizhawkPath: null,
    randomizerJarPath: null,
    javaPath: "java",
    syncServerUrl: DEFAULT_SYNC_SERVER_URL,
    hideUnseenTrainerPokemon: true,
    showStatusEffects: false,
    showAbilitiesAndItems: false,
    spriteStyle: "gen5-animated",
    overlayMode: "auto",
    autoCheckpointEnabled: DEFAULT_AUTO_CHECKPOINT_POLICY.enabled,
    autoCheckpointIntervalMinutes: DEFAULT_AUTO_CHECKPOINT_POLICY.intervalMinutes,
    autoCheckpointOnMilestones: DEFAULT_AUTO_CHECKPOINT_POLICY.onMilestones,
    autoCheckpointMaxCount: DEFAULT_AUTO_CHECKPOINT_POLICY.maxCount,
    ...overrides,
  };
}

describe("resolveAutoCheckpointPolicy", () => {
  it("maps settings and clamps out-of-range values", () => {
    expect(resolveAutoCheckpointPolicy(makeSettings())).toEqual(DEFAULT_AUTO_CHECKPOINT_POLICY);
    expect(
      resolveAutoCheckpointPolicy(
        makeSettings({
          autoCheckpointEnabled: false,
          autoCheckpointIntervalMinutes: 999,
          autoCheckpointOnMilestones: false,
          autoCheckpointMaxCount: 0,
        }),
      ),
    ).toEqual({
      enabled: false,
      intervalMinutes: 60,
      onMilestones: false,
      maxCount: 1,
    });
  });
});

describe("selectAutoCheckpointsToPrune", () => {
  it("keeps the newest N auto-checkpoints, ignores manual checkpoints, and never prunes protected paths", () => {
    const list: AttemptCheckpointRecord[] = [
      makeCheckpoint("manual-1", "manual", 100),
      makeCheckpoint("manual-2", "manual", 200),
      makeCheckpoint("manual-3", "manual", 300),
      makeCheckpoint("manual-4", "manual", 400),
      makeCheckpoint("auto-1", "auto", 110),
      makeCheckpoint("auto-2", "auto", 210),
      makeCheckpoint("auto-3", "auto", 310),
      makeCheckpoint("auto-4", "auto", 410),
      makeCheckpoint("auto-5", "auto", 510),
    ];

    // Keep last 3 auto-checkpoints -> prunes auto-1 and auto-2, keeps all 4 manual checkpoints.
    const pruned = selectAutoCheckpointsToPrune(list, 3, new Set(["C:/checkpoints/auto-5.state"]));
    expect(pruned.map((cp) => cp.id)).toEqual(["auto-2", "auto-1"]);

    // If auto-1 is currently protected (e.g. user restored it as active), never prune it.
    const prunedWithProtected = selectAutoCheckpointsToPrune(
      list,
      3,
      new Set(["C:/checkpoints/auto-1.state"]),
    );
    expect(prunedWithProtected.some((cp) => cp.id === "auto-1")).toBe(false);
    expect(prunedWithProtected.map((cp) => cp.id)).toEqual(["auto-2"]);
  });
});

describe("AutoCheckpointTracker", () => {
  it("respects startup grace, paused heartbeats, non-overworld scenes, and periodic intervals", () => {
    const tracker = new AutoCheckpointTracker();
    tracker.reset();
    const policy = { ...DEFAULT_AUTO_CHECKPOINT_POLICY, intervalMinutes: 5 };
    const connectedAtMs = 1_000_000;

    // During startup grace -> skip.
    expect(
      tracker.evaluate({
        nowMs: connectedAtMs + AUTO_CHECKPOINT_STARTUP_GRACE_MS - 1,
        policy: { ...policy, intervalMinutes: 1 },
        session: makeSession({ connectedAtMs, lastHeartbeatMs: connectedAtMs + 5_000 }),
        liveState: makeLiveState(),
        busy: false,
      }),
    ).toBeNull();

    // After 5 minutes, paused (stale heartbeat) -> skip.
    const fiveMinLater = connectedAtMs + 5 * 60_000;
    expect(
      tracker.evaluate({
        nowMs: fiveMinLater,
        policy,
        session: makeSession({ connectedAtMs, lastHeartbeatMs: fiveMinLater - 10_000 }),
        liveState: makeLiveState(),
        busy: false,
      }),
    ).toBeNull();

    // Active heartbeat, but mid-battle -> defer until overworld.
    expect(
      tracker.evaluate({
        nowMs: fiveMinLater,
        policy,
        session: makeSession({ connectedAtMs, lastHeartbeatMs: fiveMinLater }),
        liveState: makeLiveState({ scene: "battle" }),
        busy: false,
      }),
    ).toBeNull();

    expect(
      tracker.evaluate({
        nowMs: fiveMinLater,
        policy,
        session: makeSession({ connectedAtMs, lastHeartbeatMs: fiveMinLater }),
        liveState: makeLiveState({ partyUnsettled: true, warning: null }),
        busy: false,
      }),
    ).toBeNull();

    // Back in overworld -> triggers periodic auto-checkpoint.
    expect(
      tracker.evaluate({
        nowMs: fiveMinLater,
        policy,
        session: makeSession({ connectedAtMs, lastHeartbeatMs: fiveMinLater, frameCount: 9_000 }),
        liveState: makeLiveState({ scene: "overworld" }),
        busy: false,
      }),
    ).toEqual({ reason: "periodic", label: "Periodic" });

    // Recording a save (manual or auto) resets the periodic timer and requires frame progress.
    tracker.onCheckpointSaved(fiveMinLater, 9_000);
    expect(
      tracker.evaluate({
        nowMs: fiveMinLater + 5 * 60_000,
        policy,
        session: makeSession({
          connectedAtMs,
          lastHeartbeatMs: fiveMinLater + 5 * 60_000,
          frameCount: 9_000,
        }),
        liveState: makeLiveState(),
        busy: false,
      }),
    ).toBeNull();
  });

  it("queues and prioritizes badge over catch milestones, enforces cooldowns and failure backoff", () => {
    const tracker = new AutoCheckpointTracker();
    tracker.reset([
      {
        id: "ev-0",
        attemptId: "att-1",
        seq: 1,
        source: "auto",
        epoch: 1,
        frame: 100,
        observedServerSeq: 0,
        observedRoomKey: null,
        createdAtMs: 900_000,
        payload: {
          type: "badges_updated",
          badgeCount: 1,
          badgesMask: 1,
          areaKey: null,
          areaName: null,
        },
      },
    ]);
    const policy = { ...DEFAULT_AUTO_CHECKPOINT_POLICY, intervalMinutes: 0, onMilestones: true };
    const connectedAtMs = 1_000_000;
    const t0 = connectedAtMs + 30_000;

    const catchEvent: AttemptEventRecord = {
      id: "ev-1",
      attemptId: "att-1",
      seq: 2,
      source: "auto",
      epoch: 1,
      frame: 6_000,
      observedServerSeq: 0,
      observedRoomKey: null,
      createdAtMs: t0,
      payload: {
        type: "pokemon_obtained",
        pokemonId: "pk-1",
        identityKey: "pk-1",
        instanceKey: "pk-1:std",
        speciesId: 16,
        speciesName: "Taubsi",
        nickname: "Taubsi",
        displayName: "Taubsi",
        isShiny: false,
        isEgg: false,
        metLocationId: 1,
        metLocationName: "Route 1",
        eggLocationId: 0,
        eggLocationName: null,
        originKind: "wild_capture",
        areaKey: "frlg:1",
        areaName: "Route 1",
        sourcePokemonId: null,
        sourceSpeciesId: null,
        linkedEncounterEventId: null,
      },
    };
    const badgeEvent: AttemptEventRecord = {
      id: "ev-2",
      attemptId: "att-1",
      seq: 3,
      source: "auto",
      epoch: 1,
      frame: 6_050,
      observedServerSeq: 0,
      observedRoomKey: null,
      createdAtMs: t0 + 100,
      payload: {
        type: "badges_updated",
        badgeCount: 2,
        badgesMask: 3,
        areaKey: null,
        areaName: null,
      },
    };

    tracker.observeAppendedEvents([catchEvent, badgeEvent], policy, t0);

    // Before settle delay -> null.
    expect(
      tracker.evaluate({
        nowMs: t0 + AUTO_CHECKPOINT_MILESTONE_SETTLE_MS - 10,
        policy,
        session: makeSession({ connectedAtMs, lastHeartbeatMs: t0 + 1_000, frameCount: 6_100 }),
        liveState: makeLiveState(),
        busy: false,
      }),
    ).toBeNull();

    // After settle delay -> badge takes precedence over catch.
    const tSettle = t0 + AUTO_CHECKPOINT_MILESTONE_SETTLE_MS + 100;
    expect(
      tracker.evaluate({
        nowMs: tSettle,
        policy,
        session: makeSession({ connectedAtMs, lastHeartbeatMs: tSettle, frameCount: 6_200 }),
        liveState: makeLiveState(),
        busy: false,
      }),
    ).toEqual({ reason: "badge", label: "Badge 2" });

    // Failure backs off for AUTO_CHECKPOINT_FAILURE_BACKOFF_MS.
    tracker.onAutoSaveFailed(tSettle);
    expect(
      tracker.evaluate({
        nowMs: tSettle + AUTO_CHECKPOINT_FAILURE_BACKOFF_MS - 1_000,
        policy,
        session: makeSession({
          connectedAtMs,
          lastHeartbeatMs: tSettle + AUTO_CHECKPOINT_FAILURE_BACKOFF_MS - 1_000,
          frameCount: 6_400,
        }),
        liveState: makeLiveState(),
        busy: false,
      }),
    ).toBeNull();

    const tRetry = tSettle + AUTO_CHECKPOINT_FAILURE_BACKOFF_MS + 100;
    expect(
      tracker.evaluate({
        nowMs: tRetry,
        policy,
        session: makeSession({ connectedAtMs, lastHeartbeatMs: tRetry, frameCount: 6_500 }),
        liveState: makeLiveState(),
        busy: false,
      }),
    ).toEqual({ reason: "badge", label: "Badge 2" });

    tracker.onCheckpointSaved(tRetry, 6_500);

    // Next catch respects AUTO_CHECKPOINT_CATCH_COOLDOWN_MS, while badge only waits AUTO_CHECKPOINT_BADGE_COOLDOWN_MS.
    const tNext = tRetry + AUTO_CHECKPOINT_BADGE_COOLDOWN_MS;
    tracker.observeAppendedEvents([catchEvent], policy, tNext);
    expect(
      tracker.evaluate({
        nowMs: tNext + AUTO_CHECKPOINT_MILESTONE_SETTLE_MS + 500,
        policy,
        session: makeSession({
          connectedAtMs,
          lastHeartbeatMs: tNext + AUTO_CHECKPOINT_MILESTONE_SETTLE_MS + 500,
          frameCount: 7_000,
        }),
        liveState: makeLiveState(),
        busy: false,
      }),
    ).toBeNull();

    const tAfterCatchCooldown = tRetry + AUTO_CHECKPOINT_CATCH_COOLDOWN_MS + 100;
    expect(
      tracker.evaluate({
        nowMs: tAfterCatchCooldown,
        policy,
        session: makeSession({
          connectedAtMs,
          lastHeartbeatMs: tAfterCatchCooldown,
          frameCount: 7_500,
        }),
        liveState: makeLiveState(),
        busy: false,
      }),
    ).toEqual({ reason: "catch", label: "Caught Taubsi" });

    // Restoring an older checkpoint with fewer badges allows re-earning Badge 2 to trigger again.
    tracker.onCheckpointRestored(tAfterCatchCooldown, 7_500);
    tracker.observeLiveState(
      makeLiveState({
        epoch: 2,
        trainer: {
          tid: 12345,
          sid: 54321,
          badges: 1,
          badgeCount: 1,
          bossProgressMask: 0,
        },
      }),
      true,
    );
    const tReBadge = tAfterCatchCooldown + AUTO_CHECKPOINT_BADGE_COOLDOWN_MS + 100;
    tracker.observeAppendedEvents([{ ...badgeEvent, epoch: 2 }], policy, tReBadge);
    expect(
      tracker.evaluate({
        nowMs: tReBadge + AUTO_CHECKPOINT_MILESTONE_SETTLE_MS + 100,
        policy,
        session: makeSession({
          connectedAtMs,
          lastHeartbeatMs: tReBadge + AUTO_CHECKPOINT_MILESTONE_SETTLE_MS + 100,
          frameCount: 8_000,
        }),
        liveState: makeLiveState({ epoch: 2 }),
        busy: false,
      }),
    ).toEqual({ reason: "badge", label: "Badge 2" });

    // A native savestate restore clears queued milestones from the previous epoch and ignores late old-epoch events.
    const tRestore = tReBadge + 5_000;
    tracker.observeLiveState(
      makeLiveState({
        epoch: 3,
        trainer: {
          tid: 12345,
          sid: 54321,
          badges: 0,
          badgeCount: 0,
          bossProgressMask: 0,
        },
      }),
      true,
    );
    expect(
      tracker.evaluate({
        nowMs: tRestore + AUTO_CHECKPOINT_MILESTONE_SETTLE_MS + 100,
        policy,
        session: makeSession({
          connectedAtMs,
          lastHeartbeatMs: tRestore + AUTO_CHECKPOINT_MILESTONE_SETTLE_MS + 100,
          frameCount: 8_100,
        }),
        liveState: makeLiveState({ epoch: 3 }),
        busy: false,
      }),
    ).toBeNull();

    // Late DB append from epoch 2 must not queue a milestone in epoch 3.
    tracker.observeAppendedEvents([{ ...badgeEvent, epoch: 2 }], policy, tRestore + 200);
    expect(
      tracker.evaluate({
        nowMs: tRestore + AUTO_CHECKPOINT_MILESTONE_SETTLE_MS + 500,
        policy,
        session: makeSession({
          connectedAtMs,
          lastHeartbeatMs: tRestore + AUTO_CHECKPOINT_MILESTONE_SETTLE_MS + 500,
          frameCount: 8_200,
        }),
        liveState: makeLiveState({ epoch: 3 }),
        busy: false,
      }),
    ).toBeNull();
  });

  it("ignores rewound badges_updated events when resetting AutoCheckpointTracker", () => {
    const tracker = new AutoCheckpointTracker();
    tracker.reset([
      {
        id: "ev-1",
        attemptId: "att-1",
        seq: 1,
        source: "auto",
        epoch: 1,
        frame: 100,
        observedServerSeq: 0,
        observedRoomKey: null,
        createdAtMs: 900_000,
        payload: {
          type: "badges_updated",
          badgeCount: 1,
          badgesMask: 1,
          areaKey: null,
          areaName: null,
        },
      },
      {
        id: "ev-2",
        attemptId: "att-1",
        seq: 2,
        source: "auto",
        epoch: 1,
        frame: 200,
        observedServerSeq: 0,
        observedRoomKey: null,
        createdAtMs: 901_000,
        payload: {
          type: "badges_updated",
          badgeCount: 2,
          badgesMask: 3,
          areaKey: null,
          areaName: null,
        },
      },
      {
        id: "ev-3",
        attemptId: "att-1",
        seq: 3,
        source: "auto",
        epoch: null,
        frame: null,
        observedServerSeq: 0,
        observedRoomKey: null,
        createdAtMs: 902_000,
        payload: {
          type: "timeline_rewound",
          targetSeq: 1,
          reason: "unsaved_exit",
          checkpointId: "cp-1",
          checkpointLabel: "Badge 1",
        },
      },
    ]);

    const policy = { ...DEFAULT_AUTO_CHECKPOINT_POLICY, intervalMinutes: 0, onMilestones: true };
    const connectedAtMs = 1_000_000;
    const t0 = connectedAtMs + 20_000;
    tracker.observeAppendedEvents(
      [
        {
          id: "ev-4",
          attemptId: "att-1",
          seq: 4,
          source: "auto",
          epoch: 2,
          frame: 500,
          observedServerSeq: 0,
          observedRoomKey: null,
          createdAtMs: t0,
          payload: {
            type: "badges_updated",
            badgeCount: 2,
            badgesMask: 3,
            areaKey: null,
            areaName: null,
          },
        },
      ],
      policy,
      t0,
    );
    expect(
      tracker.evaluate({
        nowMs: t0 + AUTO_CHECKPOINT_MILESTONE_SETTLE_MS + 100,
        policy,
        session: makeSession({ connectedAtMs, lastHeartbeatMs: t0 + 2_100, frameCount: 600 }),
        liveState: makeLiveState({ epoch: 2 }),
        busy: false,
      }),
    ).toEqual({ reason: "badge", label: "Badge 2" });
  });
});
