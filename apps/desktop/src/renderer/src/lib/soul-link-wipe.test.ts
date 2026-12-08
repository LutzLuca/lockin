import {
  DEFAULT_RUN_RULES,
  type AttemptTrackerView,
  type SoulLinkMemberProjection,
  type WipeEventView,
} from "@lockin/domain";
import { describe, expect, it } from "vitest";
import {
  projectSoulLinkNextRunVote,
  projectSoulLinkRunMismatch,
  projectSoulLinkRunWipe,
  type SoulLinkWipeRoomInput,
} from "./soul-link-wipe.ts";

function makeWipe(overrides: Partial<WipeEventView> = {}): WipeEventView {
  return {
    eventId: "ev-wipe-1",
    atMs: 1_000,
    areaKey: "frlg:viridian_city",
    areaName: "Vertania City",
    inBattle: true,
    battleKind: "trainer",
    faintedPokemonIds: ["mon-1"],
    enforced: true,
    ...overrides,
  };
}

function makeTracker(attemptId: string, wipes: readonly WipeEventView[]): AttemptTrackerView {
  return {
    attemptId,
    eventCount: wipes.length,
    lastEventSeq: wipes.length,
    challengeStarted: true,
    challengeStartTrigger: "pokeballs_obtained",
    challengeStartedAtSeq: 1,
    pokemon: [],
    areaSlots: [],
    availableAreas: [],
    excludedFamilyRootIds: [],
    lockedBranchKeys: [],
    occupiedSharedBaseRoots: [],
    wipes,
    warnings: [],
    liveEncounterHint: null,
    currentAreaKey: null,
    currentAreaName: null,
    activeRules: DEFAULT_RUN_RULES,
    e4ItemsUsed: 0,
    e4GauntletActive: false,
    fossilsClaimed: 0,
    badgesReached: 0,
  };
}

function makeMember(
  overrides: Partial<SoulLinkMemberProjection> &
    Pick<SoulLinkMemberProjection, "memberId" | "displayName">,
): SoulLinkMemberProjection {
  return {
    isLocal: false,
    joinedAtMs: 100,
    leftAtMs: null,
    boundAttemptId: `att-${overrides.memberId}`,
    connected: true,
    telemetry: null,
    lobbyState: null,
    tracker: null,
    pokemonEffectiveStatus: {},
    linkedDeathDetails: {},
    ...overrides,
  };
}

function makeRoom(overrides: Partial<SoulLinkWipeRoomInput> = {}): SoulLinkWipeRoomInput {
  return {
    phase: "active",
    activeRunNumber: 1,
    localMemberId: "m1",
    nextRunVotes: [],
    connectionState: "connected",
    localProvisioning: false,
    projected: {
      runNumber: 1,
      members: [
        makeMember({ memberId: "m1", displayName: "Player-1", isLocal: true }),
        makeMember({ memberId: "m2", displayName: "Player-2" }),
      ],
    },
    ...overrides,
  };
}

describe("projectSoulLinkNextRunVote", () => {
  it("counts only active members and ignores votes from departed members", () => {
    const room = makeRoom({
      nextRunVotes: ["m2", "m3"],
      projected: {
        runNumber: 1,
        members: [
          makeMember({ memberId: "m1", displayName: "Player-1", isLocal: true }),
          makeMember({ memberId: "m2", displayName: "Player-2" }),
          makeMember({ memberId: "m3", displayName: "Player-3", leftAtMs: 5_000 }),
        ],
      },
    });

    const vote = projectSoulLinkNextRunVote(room);
    expect(vote).toEqual({
      runNumber: 1,
      activeMemberCount: 2,
      votedCount: 1,
      votedMemberNames: ["Player-2"],
      votedMemberLabels: ["Player-2"],
      localVoted: false,
      isOffline: false,
      localProvisioning: false,
    });
  });

  it("labels local vote as You and marks offline/provisioning states", () => {
    const room = makeRoom({
      activeRunNumber: 3,
      nextRunVotes: ["m1"],
      connectionState: "connecting",
      localProvisioning: true,
      projected: {
        runNumber: 3,
        members: [
          makeMember({ memberId: "m1", displayName: "Player-1", isLocal: true }),
          makeMember({ memberId: "m2", displayName: "Player-2" }),
        ],
      },
    });

    const vote = projectSoulLinkNextRunVote(room);
    expect(vote.localVoted).toBe(true);
    expect(vote.votedCount).toBe(1);
    expect(vote.votedMemberNames).toEqual(["Player-1"]);
    expect(vote.votedMemberLabels).toEqual(["You"]);
    expect(vote.isOffline).toBe(true);
    expect(vote.localProvisioning).toBe(true);
  });
});

describe("projectSoulLinkRunWipe", () => {
  it("returns null when no room member has an enforced wipe", () => {
    const room = makeRoom({
      projected: {
        runNumber: 1,
        members: [
          makeMember({
            memberId: "m1",
            displayName: "Player-1",
            isLocal: true,
            tracker: makeTracker("att-m1", [makeWipe({ enforced: false })]),
          }),
          makeMember({
            memberId: "m2",
            displayName: "Player-2",
            tracker: makeTracker("att-m2", []),
          }),
        ],
      },
    });

    expect(projectSoulLinkRunWipe(room)).toBeNull();
  });

  it("returns null for lobby rooms or mismatched projected run numbers", () => {
    const wipeTracker = makeTracker("att-m2", [makeWipe()]);
    const lobbyRoom = makeRoom({
      phase: "lobby",
      projected: {
        runNumber: 1,
        members: [
          makeMember({ memberId: "m1", displayName: "Player-1", isLocal: true }),
          makeMember({ memberId: "m2", displayName: "Player-2", tracker: wipeTracker }),
        ],
      },
    });
    expect(projectSoulLinkRunWipe(lobbyRoom)).toBeNull();

    const staleRoom = makeRoom({
      activeRunNumber: 2,
      projected: {
        runNumber: 1,
        members: [
          makeMember({ memberId: "m1", displayName: "Player-1", isLocal: true }),
          makeMember({ memberId: "m2", displayName: "Player-2", tracker: wipeTracker }),
        ],
      },
    });
    expect(projectSoulLinkRunWipe(staleRoom)).toBeNull();
  });

  it("shows teammate wipe with location and shared vote count", () => {
    const room = makeRoom({
      nextRunVotes: ["m2"],
      projected: {
        runNumber: 1,
        members: [
          makeMember({ memberId: "m1", displayName: "Player-1", isLocal: true }),
          makeMember({
            memberId: "m2",
            displayName: "Player-2",
            tracker: makeTracker("att-m2", [makeWipe({ areaName: "Vertania City" })]),
          }),
        ],
      },
    });

    const result = projectSoulLinkRunWipe(room);
    expect(result).not.toBeNull();
    expect(result?.headline).toBe("Player-2's party wiped");
    expect(result?.detail).toBe("Vertania City · Voted: Player-2");
    expect(result?.vote.votedCount).toBe(1);
    expect(result?.vote.activeMemberCount).toBe(2);
    expect(result?.vote.localVoted).toBe(false);
  });

  it("shows local wipe immediately from bound local tracker and ignores unbound old run tracker", () => {
    const room = makeRoom({
      projected: {
        runNumber: 1,
        members: [
          makeMember({
            memberId: "m1",
            displayName: "Player-1",
            isLocal: true,
            boundAttemptId: "att-run-1",
            tracker: makeTracker("att-run-1", []),
          }),
          makeMember({ memberId: "m2", displayName: "Player-2" }),
        ],
      },
    });

    const boundLocalTracker = makeTracker("att-run-1", [
      makeWipe({ areaName: "Route 1", enforced: true }),
    ]);
    const localResult = projectSoulLinkRunWipe(room, boundLocalTracker);
    expect(localResult?.headline).toBe("Your party wiped");
    expect(localResult?.detail).toBe("Route 1");

    const run2Room = makeRoom({
      activeRunNumber: 2,
      projected: {
        runNumber: 2,
        members: [
          makeMember({
            memberId: "m1",
            displayName: "Player-1",
            isLocal: true,
            boundAttemptId: "att-run-2",
            tracker: makeTracker("att-run-2", []),
          }),
          makeMember({ memberId: "m2", displayName: "Player-2" }),
        ],
      },
    });
    expect(projectSoulLinkRunWipe(run2Room, boundLocalTracker)).toBeNull();
  });

  it("orders multiple wiped members chronologically and formats naturally", () => {
    const room = makeRoom({
      projected: {
        runNumber: 1,
        members: [
          makeMember({
            memberId: "m1",
            displayName: "Player-1",
            isLocal: true,
            tracker: makeTracker("att-m1", [makeWipe({ atMs: 2_000 })]),
          }),
          makeMember({
            memberId: "m2",
            displayName: "Player-2",
            tracker: makeTracker("att-m2", [makeWipe({ atMs: 1_000 })]),
          }),
        ],
      },
    });

    const twoWiped = projectSoulLinkRunWipe(room);
    expect(twoWiped?.headline).toBe("Player-2 and you wiped");
    expect(twoWiped?.wipedMembers.map((m) => m.memberId)).toEqual(["m2", "m1"]);

    const threeRoom = makeRoom({
      projected: {
        runNumber: 1,
        members: [
          makeMember({
            memberId: "m1",
            displayName: "Player-1",
            isLocal: true,
            tracker: makeTracker("att-m1", [makeWipe({ atMs: 500 })]),
          }),
          makeMember({
            memberId: "m2",
            displayName: "Player-2",
            tracker: makeTracker("att-m2", [makeWipe({ atMs: 1_000 })]),
          }),
          makeMember({
            memberId: "m3",
            displayName: "Player-3",
            tracker: makeTracker("att-m3", [makeWipe({ atMs: 1_500 })]),
          }),
        ],
      },
    });

    const threeWiped = projectSoulLinkRunWipe(threeRoom);
    expect(threeWiped?.headline).toBe("You, Player-2, and Player-3 wiped");
  });
});

describe("projectSoulLinkRunMismatch", () => {
  it("returns null when playing attempt matches the room active run binding", () => {
    const room = makeRoom({
      activeRunNumber: 4,
      projected: {
        runNumber: 4,
        members: [
          makeMember({
            memberId: "m1",
            displayName: "Player-1",
            isLocal: true,
            boundAttemptId: "att-run-4",
          }),
          makeMember({ memberId: "m2", displayName: "Player-2", boundAttemptId: "att-p2-4" }),
        ],
      },
    });

    expect(
      projectSoulLinkRunMismatch({
        room,
        playingAttemptId: "att-run-4",
        playingRunNumber: 4,
      }),
    ).toBeNull();
  });

  it("reports a mismatch with switch target when playing an older attempt or missing run metadata", () => {
    const room = makeRoom({
      activeRunNumber: 4,
      projected: {
        runNumber: 4,
        members: [
          makeMember({
            memberId: "m1",
            displayName: "Player-1",
            isLocal: true,
            boundAttemptId: "att-run-4",
          }),
          makeMember({ memberId: "m2", displayName: "Player-2", boundAttemptId: "att-p2-4" }),
        ],
      },
    });

    expect(
      projectSoulLinkRunMismatch({
        room,
        playingAttemptId: "att-run-2",
        playingRunNumber: 2,
      }),
    ).toEqual({
      playingRunNumber: 2,
      roomRunNumber: 4,
      targetAttemptId: "att-run-4",
      isProvisioning: false,
    });

    expect(
      projectSoulLinkRunMismatch({
        room,
        playingAttemptId: "att-run-2",
        playingRunNumber: null,
      }),
    ).toEqual({
      playingRunNumber: null,
      roomRunNumber: 4,
      targetAttemptId: "att-run-4",
      isProvisioning: false,
    });
  });

  it("keeps mismatch visible with null target while provisioning and returns null in lobby", () => {
    const provisioningRoom = makeRoom({
      activeRunNumber: 4,
      localProvisioning: true,
      projected: {
        runNumber: 4,
        members: [
          makeMember({
            memberId: "m1",
            displayName: "Player-1",
            isLocal: true,
            boundAttemptId: null,
          }),
        ],
      },
    });
    expect(
      projectSoulLinkRunMismatch({
        room: provisioningRoom,
        playingAttemptId: "att-run-3",
        playingRunNumber: 3,
      }),
    ).toEqual({
      playingRunNumber: 3,
      roomRunNumber: 4,
      targetAttemptId: null,
      isProvisioning: true,
    });

    const lobbyRoom = makeRoom({ phase: "lobby" });
    expect(
      projectSoulLinkRunMismatch({
        room: lobbyRoom,
        playingAttemptId: "att-run-1",
        playingRunNumber: 1,
      }),
    ).toBeNull();
  });
});
