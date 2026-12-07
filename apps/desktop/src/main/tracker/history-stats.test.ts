import {
  DEFAULT_RUN_RULES,
  DEFAULT_ROOM_SETUP,
  type AttemptEventRecord,
  type AttemptRecord,
  type LiveGameState,
  type MemberRunBinding,
  type RoomLogEntry,
  type RoomMemberInfo,
  type RoomSummary,
} from "@lockin/domain";
import { describe, expect, it } from "vitest";
import { LiveObservationDetector } from "./detector.ts";
import {
  aggregateChallengeHistoryStats,
  computeSoulLinkRoomStats,
  computeSoulLinkRunSummary,
  summarizeAttemptTracker,
} from "./history-stats.ts";
import { projectAttemptState } from "./projector.ts";
import { projectSoulLinkState } from "./soul-link-projector.ts";

function makeLiveState(overrides: Partial<LiveGameState> = {}): LiveGameState {
  return {
    profile: "cpud_rev0",
    epoch: 1,
    seq: 1,
    frame: 100,
    updatedAtMs: 1_000,
    scene: "overworld",
    trainer: { tid: 12345, sid: 1, badges: 0, badgeCount: 0, bossProgressMask: 0 },
    location: { mapHeaderId: 3, locationId: 10, name: "Route 201", settled: true },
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

function makeRoomSummary(activeRunNumber: number): RoomSummary {
  return {
    roomCode: "TEST-1234",
    name: "Test Link",
    hostMemberId: "m-alice",
    phase: "active",
    setup: DEFAULT_ROOM_SETUP,
    rules: DEFAULT_RUN_RULES,
    activeRunNumber,
    nextRunVotes: [],
    createdAtMs: 1_000,
    updatedAtMs: 1_000,
  };
}

function makeAttemptEventEntry(params: {
  readonly serverSeq: number;
  readonly runNumber: number;
  readonly memberId: string;
  readonly attemptId: string;
  readonly clientSeq: number;
  readonly eventId: string;
  readonly payload: AttemptEventRecord["payload"];
}): RoomLogEntry {
  return {
    serverSeq: params.serverSeq,
    entryId: `log-${params.serverSeq}`,
    receivedAtMs: 1_000 + params.serverSeq * 10,
    payload: {
      kind: "attempt_event",
      eventId: params.eventId,
      runNumber: params.runNumber,
      memberId: params.memberId,
      attemptId: params.attemptId,
      clientSeq: params.clientSeq,
      source: params.payload.type === "player_correction" ? "player" : "auto",
      epoch: 1,
      frame: params.serverSeq * 10,
      createdAtMs: 1_000 + params.serverSeq * 10,
      observedServerSeq: Math.max(0, params.serverSeq - 1),
      payload: params.payload,
    },
  };
}

function makeStarterObtained(pokemonId: string, speciesId: number, speciesName: string) {
  return {
    type: "pokemon_obtained" as const,
    pokemonId,
    identityKey: `${pokemonId}:0001`,
    instanceKey: `${pokemonId}:0001:${speciesId}`,
    speciesId,
    speciesName,
    nickname: speciesName,
    displayName: speciesName,
    isShiny: false,
    isEgg: false,
    metLocationId: 10,
    metLocationName: "Lake Verity",
    eggLocationId: 0,
    eggLocationName: null,
    originKind: "starter" as const,
    areaKey: "loc:10",
    areaName: "Lake Verity",
    sourcePokemonId: null,
    sourceSpeciesId: null,
    linkedEncounterEventId: null,
  };
}

function makeFainted(pokemonId: string, speciesId: number, speciesName: string) {
  return {
    type: "pokemon_fainted" as const,
    pokemonId,
    speciesId,
    speciesName,
    displayName: speciesName,
    level: 14,
    areaKey: "loc:20",
    areaName: "Oreburgh Gym",
    inBattle: true,
    battleKind: "trainer" as const,
    opponentSpeciesId: 408,
    opponentSpeciesName: "Cranidos",
  };
}

describe("Attempt History & Death Attribution Stats", () => {
  it("emits badges_updated only on positive badge changes and projects max badgesReached", () => {
    let seq = 0;
    const detector = new LiveObservationDetector([], () => `evt-${++seq}`);

    const first = detector.observe(
      makeLiveState({
        trainer: { tid: 1, sid: 1, badges: 0, badgeCount: 0, bossProgressMask: 0 },
      }),
    );
    expect(first.some((e) => e.payload.type === "badges_updated")).toBe(false);

    const badge1 = detector.observe(
      makeLiveState({
        frame: 200,
        trainer: { tid: 1, sid: 1, badges: 0x01, badgeCount: 1, bossProgressMask: 0 },
      }),
    );
    const badgeEvent1 = badge1.find((e) => e.payload.type === "badges_updated");
    expect(badgeEvent1?.payload).toEqual({
      type: "badges_updated",
      badgeCount: 1,
      badgesMask: 0x01,
      areaKey: "loc:10",
      areaName: "Route 201",
    });

    // Repeated frame with same badge count must not emit another event.
    const sameBadge = detector.observe(
      makeLiveState({
        frame: 260,
        trainer: { tid: 1, sid: 1, badges: 0x01, badgeCount: 1, bossProgressMask: 0 },
      }),
    );
    expect(sameBadge.some((e) => e.payload.type === "badges_updated")).toBe(false);

    const badge3 = detector.observe(
      makeLiveState({
        frame: 400,
        trainer: { tid: 1, sid: 1, badges: 0x07, badgeCount: 3, bossProgressMask: 0 },
      }),
    );
    const badgeEvent3 = badge3.find((e) => e.payload.type === "badges_updated");
    expect(badgeEvent3?.payload.type === "badges_updated" && badgeEvent3.payload.badgeCount).toBe(
      3,
    );

    const historyRecords: AttemptEventRecord[] = [...first, ...badge1, ...badge3].map((ev, i) => ({
      id: ev.id,
      attemptId: "att-1",
      seq: i + 1,
      source: "auto",
      epoch: ev.epoch,
      frame: ev.frame,
      observedServerSeq: 0,
      observedRoomKey: null,
      createdAtMs: ev.createdAtMs,
      payload: ev.payload,
    }));

    const projected = projectAttemptState("att-1", historyRecords, { rules: DEFAULT_RUN_RULES });
    expect(projected.badgesReached).toBe(3);

    const summary = summarizeAttemptTracker(projected);
    expect(summary.badgesReached).toBe(3);
  });

  it("attributes direct deaths vs partner-caused link losses accurately in a 3-player Soul Link and clears them on revive", () => {
    const members: readonly RoomMemberInfo[] = [
      { memberId: "m-alice", displayName: "Alice", joinedAtMs: 100, leftAtMs: null },
      { memberId: "m-bob", displayName: "Bob", joinedAtMs: 200, leftAtMs: null },
      { memberId: "m-charlie", displayName: "Charlie", joinedAtMs: 300, leftAtMs: null },
    ];
    const bindings: readonly MemberRunBinding[] = [
      { runNumber: 1, memberId: "m-alice", attemptId: "att-a1", updatedAtMs: 100 },
      { runNumber: 1, memberId: "m-bob", attemptId: "att-b1", updatedAtMs: 100 },
      { runNumber: 1, memberId: "m-charlie", attemptId: "att-c1", updatedAtMs: 100 },
    ];

    const startChallenge = (serverSeq: number, memberId: string, attemptId: string) =>
      makeAttemptEventEntry({
        serverSeq,
        runNumber: 1,
        memberId,
        attemptId,
        clientSeq: 1,
        eventId: `start-${memberId}`,
        payload: {
          type: "challenge_started",
          trigger: "pokeballs_obtained",
          areaKey: "loc:10",
          areaName: "Route 201",
        },
      });

    const baseLog: RoomLogEntry[] = [
      startChallenge(1, "m-alice", "att-a1"),
      startChallenge(2, "m-bob", "att-b1"),
      startChallenge(3, "m-charlie", "att-c1"),
      makeAttemptEventEntry({
        serverSeq: 4,
        runNumber: 1,
        memberId: "m-alice",
        attemptId: "att-a1",
        clientSeq: 2,
        eventId: "mon-a1",
        payload: makeStarterObtained("p-a1", 390, "Chimchar"),
      }),
      makeAttemptEventEntry({
        serverSeq: 5,
        runNumber: 1,
        memberId: "m-bob",
        attemptId: "att-b1",
        clientSeq: 2,
        eventId: "mon-b1",
        payload: makeStarterObtained("p-b1", 393, "Piplup"),
      }),
      makeAttemptEventEntry({
        serverSeq: 6,
        runNumber: 1,
        memberId: "m-charlie",
        attemptId: "att-c1",
        clientSeq: 2,
        eventId: "mon-c1",
        payload: makeStarterObtained("p-c1", 387, "Turtwig"),
      }),
      // Alice's Chimchar faints -> Bob's Piplup & Charlie's Turtwig both become linked_dead.
      makeAttemptEventEntry({
        serverSeq: 7,
        runNumber: 1,
        memberId: "m-alice",
        attemptId: "att-a1",
        clientSeq: 3,
        eventId: "faint-a1",
        payload: makeFainted("p-a1", 390, "Chimchar"),
      }),
    ];

    const projected = projectSoulLinkState({
      room: makeRoomSummary(1),
      runNumber: 1,
      localMemberId: "m-alice",
      members,
      bindings,
      logEntries: baseLog,
    });

    const runSummary = computeSoulLinkRunSummary({
      runNumber: 1,
      isActive: true,
      outcome: "active",
      projected,
    });

    expect(runSummary.totalDirectDeaths).toBe(1);
    expect(runSummary.totalLinkedLosses).toBe(2);
    expect(runSummary.totalKilledMons).toBe(3);
    expect(runSummary.memberAttribution).toEqual([
      {
        memberId: "m-alice",
        displayName: "Alice",
        directDeaths: 1,
        partnerLossesCaused: 2,
        linkedLossesSuffered: 0,
      },
      {
        memberId: "m-bob",
        displayName: "Bob",
        directDeaths: 0,
        partnerLossesCaused: 0,
        linkedLossesSuffered: 1,
      },
      {
        memberId: "m-charlie",
        displayName: "Charlie",
        directDeaths: 0,
        partnerLossesCaused: 0,
        linkedLossesSuffered: 1,
      },
    ]);

    // Reviving Alice's Chimchar must clear both Alice's direct death and Bob/Charlie's linked losses.
    const revivedProjected = projectSoulLinkState({
      room: makeRoomSummary(1),
      runNumber: 1,
      localMemberId: "m-alice",
      members,
      bindings,
      logEntries: [
        ...baseLog,
        makeAttemptEventEntry({
          serverSeq: 8,
          runNumber: 1,
          memberId: "m-alice",
          attemptId: "att-a1",
          clientSeq: 4,
          eventId: "revive-a1",
          payload: {
            type: "player_correction",
            action: "revive_pokemon",
            pokemonId: "p-a1",
            reason: "Undo misdetected faint",
          },
        }),
      ],
    });

    const revivedSummary = computeSoulLinkRunSummary({
      runNumber: 1,
      isActive: true,
      outcome: "active",
      projected: revivedProjected,
    });
    expect(revivedSummary.totalDirectDeaths).toBe(0);
    expect(revivedSummary.totalLinkedLosses).toBe(0);
    expect(revivedSummary.totalKilledMons).toBe(0);

    // Leaving after deaths must NOT erase either direct deaths or partner-caused linked losses.
    const aliceLeftMembers: readonly RoomMemberInfo[] = [
      { memberId: "m-alice", displayName: "Alice", joinedAtMs: 100, leftAtMs: 5_000 },
      { memberId: "m-bob", displayName: "Bob", joinedAtMs: 200, leftAtMs: null },
      { memberId: "m-charlie", displayName: "Charlie", joinedAtMs: 300, leftAtMs: null },
    ];
    const aliceLeftProjected = projectSoulLinkState({
      room: makeRoomSummary(1),
      runNumber: 1,
      localMemberId: "m-bob",
      members: aliceLeftMembers,
      bindings,
      logEntries: [
        ...baseLog,
        {
          serverSeq: 9,
          entryId: "log-left-alice",
          receivedAtMs: 5_000,
          payload: { kind: "member_left", memberId: "m-alice" },
        },
      ],
    });
    const aliceLeftSummary = computeSoulLinkRunSummary({
      runNumber: 1,
      isActive: true,
      outcome: "active",
      projected: aliceLeftProjected,
    });
    expect(aliceLeftSummary.totalDirectDeaths).toBe(1);
    expect(aliceLeftSummary.totalLinkedLosses).toBe(2);
    expect(aliceLeftSummary.totalKilledMons).toBe(3);

    const bobLeftMembers: readonly RoomMemberInfo[] = [
      { memberId: "m-alice", displayName: "Alice", joinedAtMs: 100, leftAtMs: null },
      { memberId: "m-bob", displayName: "Bob", joinedAtMs: 200, leftAtMs: 5_000 },
      { memberId: "m-charlie", displayName: "Charlie", joinedAtMs: 300, leftAtMs: null },
    ];
    const bobLeftProjected = projectSoulLinkState({
      room: makeRoomSummary(1),
      runNumber: 1,
      localMemberId: "m-alice",
      members: bobLeftMembers,
      bindings,
      logEntries: [
        ...baseLog,
        {
          serverSeq: 9,
          entryId: "log-left-bob",
          receivedAtMs: 5_000,
          payload: { kind: "member_left", memberId: "m-bob" },
        },
      ],
    });
    const bobLeftSummary = computeSoulLinkRunSummary({
      runNumber: 1,
      isActive: true,
      outcome: "active",
      projected: bobLeftProjected,
    });
    expect(bobLeftSummary.totalDirectDeaths).toBe(1);
    expect(bobLeftSummary.totalLinkedLosses).toBe(2);
    expect(bobLeftSummary.totalKilledMons).toBe(3);
  });

  it("ignores stale telemetry badges from a prior run when computing a new run summary", () => {
    const members: readonly RoomMemberInfo[] = [
      { memberId: "m-alice", displayName: "Alice", joinedAtMs: 100, leftAtMs: null },
    ];
    const bindings: readonly MemberRunBinding[] = [
      { runNumber: 2, memberId: "m-alice", attemptId: "att-a2", updatedAtMs: 2_000 },
    ];
    const projectedRun2 = projectSoulLinkState({
      room: makeRoomSummary(2),
      runNumber: 2,
      localMemberId: "m-alice",
      members,
      bindings,
      logEntries: [],
      localTelemetry: {
        runNumber: 1,
        attemptId: "att-a1",
        scene: "overworld",
        areaKey: "loc:10",
        areaName: "Route 201",
        badgeCount: 6,
        battle: null,
        party: [],
        overLevelCapInstanceKeys: [],
        updatedAtMs: 1_500,
      },
    });
    const summaryRun2 = computeSoulLinkRunSummary({
      runNumber: 2,
      isActive: true,
      outcome: "active",
      projected: projectedRun2,
    });
    expect(summaryRun2.badgesReached).toBeNull();
  });

  it("aggregates currentRun separately from allRunsTotal across multiple runs and challenge attempts", () => {
    const members: readonly RoomMemberInfo[] = [
      { memberId: "m-alice", displayName: "Alice", joinedAtMs: 100, leftAtMs: null },
      { memberId: "m-bob", displayName: "Bob", joinedAtMs: 200, leftAtMs: null },
    ];

    const run1 = {
      runNumber: 1,
      isActive: false,
      outcome: "failed" as const,
      badgesReached: 5,
      totalDirectDeaths: 3,
      totalLinkedLosses: 3,
      totalKilledMons: 6,
      wipeCount: 1,
      memberAttribution: [
        {
          memberId: "m-alice",
          displayName: "Alice",
          directDeaths: 1,
          partnerLossesCaused: 1,
          linkedLossesSuffered: 2,
        },
        {
          memberId: "m-bob",
          displayName: "Bob",
          directDeaths: 2,
          partnerLossesCaused: 2,
          linkedLossesSuffered: 1,
        },
      ],
    };

    const run2 = {
      runNumber: 2,
      isActive: true,
      outcome: "active" as const,
      badgesReached: 2,
      totalDirectDeaths: 1,
      totalLinkedLosses: 1,
      totalKilledMons: 2,
      wipeCount: 0,
      memberAttribution: [
        {
          memberId: "m-alice",
          displayName: "Alice",
          directDeaths: 1,
          partnerLossesCaused: 1,
          linkedLossesSuffered: 0,
        },
        {
          memberId: "m-bob",
          displayName: "Bob",
          directDeaths: 0,
          partnerLossesCaused: 0,
          linkedLossesSuffered: 1,
        },
      ],
    };

    const roomStats = computeSoulLinkRoomStats({
      members,
      currentRun: run2,
      archivedRuns: [run1],
    });

    expect(roomStats.currentRun.runNumber).toBe(2);
    expect(roomStats.currentRun.totalKilledMons).toBe(2);
    expect(roomStats.allRunsTotal).toEqual({
      runCount: 2,
      bestBadgesReached: 5,
      totalDirectDeaths: 4,
      totalLinkedLosses: 4,
      totalKilledMons: 8,
      memberAttribution: [
        {
          memberId: "m-alice",
          displayName: "Alice",
          directDeaths: 2,
          partnerLossesCaused: 2,
          linkedLossesSuffered: 2,
        },
        {
          memberId: "m-bob",
          displayName: "Bob",
          directDeaths: 2,
          partnerLossesCaused: 2,
          linkedLossesSuffered: 2,
        },
      ],
    });
    expect(roomStats.runs.map((r) => r.runNumber)).toEqual([2, 1]);

    const attempts: readonly AttemptRecord[] = [
      {
        id: "att-2",
        challengeId: "ch-1",
        attemptNumber: 2,
        status: "active",
        attemptDir: "dir2",
        romPath: "rom2",
        romSha256: "sha",
        randomized: false,
        randomizerSeed: null,
        latestCheckpointPath: null,
        latestCheckpointAtMs: null,
        latestCheckpointEventSeq: 0,
        initialRules: DEFAULT_RUN_RULES,
        summary: {
          badgesReached: 2,
          caughtCount: 5,
          aliveCount: 4,
          directDeaths: 1,
          linkedLosses: 0,
          wipeCount: 0,
        },
        createdAtMs: 2_000,
        updatedAtMs: 2_000,
      },
      {
        id: "att-1",
        challengeId: "ch-1",
        attemptNumber: 1,
        status: "failed",
        attemptDir: "dir1",
        romPath: "rom1",
        romSha256: "sha",
        randomized: false,
        randomizerSeed: null,
        latestCheckpointPath: null,
        latestCheckpointAtMs: null,
        latestCheckpointEventSeq: 0,
        initialRules: DEFAULT_RUN_RULES,
        summary: {
          badgesReached: 5,
          caughtCount: 10,
          aliveCount: 7,
          directDeaths: 1,
          linkedLosses: 2,
          wipeCount: 1,
        },
        createdAtMs: 1_000,
        updatedAtMs: 1_000,
      },
    ];

    expect(aggregateChallengeHistoryStats(attempts)).toEqual({
      totalAttempts: 2,
      completedAttempts: 0,
      failedAttempts: 1,
      bestBadgesReached: 5,
      totalDirectDeaths: 2,
      totalLinkedLosses: 2,
      totalWipes: 1,
    });
  });
});
