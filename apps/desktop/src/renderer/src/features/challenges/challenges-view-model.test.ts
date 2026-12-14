import {
  DEFAULT_RUN_RULES,
  DEFAULT_SYNC_SERVER_URL,
  EMPTY_SESSION_CAPABILITIES,
  type AttemptRecord,
  type ChallengeWithAttempts,
  type LiveSessionStatus,
  type SoulLinkRoomSnapshot,
} from "@lockin/domain";
import { describe, expect, it } from "vitest";
import {
  buildAttemptInspectLabel,
  buildCheckpointRefreshKey,
  projectChallengeRow,
  projectRunHistory,
  projectOpenLobbyRow,
} from "./challenges-view-model.ts";

function makeAttempt(overrides: Partial<AttemptRecord> = {}): AttemptRecord {
  const attemptNumber = overrides.attemptNumber ?? 1;
  return {
    id: overrides.id ?? `att-${attemptNumber}`,
    challengeId: overrides.challengeId ?? "ch-1",
    attemptNumber,
    status: overrides.status ?? "active",
    attemptDir: `C:\\Lockin\\att-${attemptNumber}`,
    romPath: `C:\\Lockin\\att-${attemptNumber}\\rom.nds`,
    romSha256: "abc",
    randomized: false,
    randomizerSeed: null,
    latestCheckpointPath: null,
    latestCheckpointAtMs: null,
    latestCheckpointEventSeq: 0,
    initialRules: DEFAULT_RUN_RULES,
    createdAtMs: 1_000 * attemptNumber,
    updatedAtMs: 1_000 * attemptNumber,
    ...overrides,
  };
}

function makeChallenge(overrides: Partial<ChallengeWithAttempts> = {}): ChallengeWithAttempts {
  return {
    id: overrides.id ?? "ch-1",
    name: overrides.name ?? "Platinum Solo",
    mode: overrides.mode ?? "solo",
    gameId: overrides.gameId ?? "platinum",
    gameCode: "CPUE",
    system: "nds",
    language: "en",
    baseRomPath: "C:\\ROMs\\platinum.nds",
    baseRomSha256: "abc",
    presetPath: null,
    tmCompatByMove: false,
    rules: DEFAULT_RUN_RULES,
    createdAtMs: 1_000,
    updatedAtMs: 2_000,
    attempts: overrides.attempts ?? [makeAttempt()],
    ...overrides,
  };
}

function makeSession(overrides: Partial<LiveSessionStatus> = {}): LiveSessionStatus {
  return {
    state: "connected",
    challengeId: "ch-1",
    attemptId: "att-1",
    backend: "bizhawk",
    memoryProfile: "cpud_rev0",
    capabilities: EMPTY_SESSION_CAPABILITIES,
    frameCount: 100,
    emulatorGameName: "Pokemon Platinum",
    connectedAtMs: 1_000,
    lastHeartbeatMs: 2_000,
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

function makeRoom(
  overrides: Partial<SoulLinkRoomSnapshot> = {},
  localBoundAttemptId: string | null = "att-2",
): SoulLinkRoomSnapshot {
  const phase = overrides.phase ?? "active";
  const activeRunNumber = overrides.activeRunNumber ?? 2;
  return {
    roomId: "room-1",
    challengeId: "ch-sl",
    serverUrl: DEFAULT_SYNC_SERVER_URL,
    roomCode: "PLTM-1234",
    roomName: "Platinum Duo",
    hostMemberId: "m-local",
    localMemberId: "m-local",
    localDisplayName: "Luca",
    phase,
    setup: {
      setupRevision: 1,
      gameId: "platinum",
      gameLabel: "Pokemon Platinum",
      preferredRomSha256: "abc",
      preset: null,
    },
    activeRunNumber,
    nextRunVotes: [],
    localMatchedRomPath: "C:\\ROMs\\platinum.nds",
    localProvisioning: false,
    localProvisioningError: null,
    connectionState: "connected",
    lastError: null,
    projected: {
      roomCode: "PLTM-1234",
      roomName: "Platinum Duo",
      runNumber: activeRunNumber,
      rules: DEFAULT_RUN_RULES,
      appliedServerSeq: 10,
      localMemberId: "m-local",
      members: [
        {
          memberId: "m-local",
          displayName: "Luca",
          isLocal: true,
          joinedAtMs: 1_000,
          leftAtMs: null,
          boundAttemptId: localBoundAttemptId,
          connected: true,
          telemetry: null,
          lobbyState: null,
          tracker: null,
          pokemonEffectiveStatus: {},
          linkedDeathDetails: {},
        },
        {
          memberId: "m-partner",
          displayName: "Rando",
          isLocal: false,
          joinedAtMs: 1_500,
          leftAtMs: null,
          boundAttemptId: "att-partner-2",
          connected: true,
          telemetry: null,
          lobbyState: null,
          tracker: null,
          pokemonEffectiveStatus: {},
          linkedDeathDetails: {},
        },
      ],
      groups: [],
      sharedExcludedFamilyRootIds: [],
      sharedExcludedFamilyOwners: {},
      activeDeathEventIds: [],
      warnings: [],
      primaryTypeCoveragePartial: false,
      partyLinkCoveragePartial: false,
    },
    ...overrides,
  };
}

describe("projectChallengeRow", () => {
  it("selects the highest-numbered active attempt even if attempts are unsorted", () => {
    const challenge = makeChallenge({
      attempts: [
        makeAttempt({ id: "att-1", attemptNumber: 1, status: "failed" }),
        makeAttempt({
          id: "att-3",
          attemptNumber: 3,
          status: "failed",
          summary: {
            badgesReached: 5,
            caughtCount: 8,
            aliveCount: 0,
            directDeaths: 6,
            linkedLosses: 0,
            wipeCount: 1,
          },
        }),
        makeAttempt({
          id: "att-2",
          attemptNumber: 2,
          status: "active",
          latestCheckpointPath: "C:\\Lockin\\att-2\\latest.State",
          summary: {
            badgesReached: 3,
            caughtCount: 7,
            aliveCount: 6,
            directDeaths: 1,
            linkedLosses: 0,
            wipeCount: 0,
          },
        }),
      ],
    });

    const row = projectChallengeRow({
      challenge,
      room: undefined,
      session: null,
      activeRunning: false,
      canLaunchBizhawk: true,
    });

    expect(row.attempts.map((item) => item.attempt.attemptNumber)).toEqual([3, 2, 1]);
    expect(row.currentAttempt?.attempt.id).toBe("att-2");
    expect(row.runLabel).toBe("Run 2");
    expect(row.badgeProgressLabel).toBe("3/8 badges");
    expect(row.primaryAction).toEqual({
      kind: "continue",
      attemptId: "att-2",
      label: "Continue",
      emphasis: "primary",
      disabled: false,
      title: null,
    });
  });

  it("omits badge progress when unknown instead of defaulting to zero", () => {
    const challenge = makeChallenge({
      attempts: [makeAttempt({ id: "att-1", attemptNumber: 1, latestCheckpointPath: null })],
    });

    const row = projectChallengeRow({
      challenge,
      room: undefined,
      session: null,
      activeRunning: false,
      canLaunchBizhawk: true,
    });

    expect(row.badgeProgressLabel).toBeNull();
    expect(row.primaryAction).toMatchObject({
      kind: "play",
      label: "Play",
      emphasis: "primary",
      disabled: false,
    });
  });

  it("prioritizes the currently running attempt and returns cleanly", () => {
    const challenge = makeChallenge({
      id: "ch-sl",
      mode: "soul_link",
      attempts: [
        makeAttempt({ id: "att-3", attemptNumber: 3, status: "active" }),
        makeAttempt({ id: "att-2", attemptNumber: 2, status: "failed" }),
      ],
    });
    const room = makeRoom({ challengeId: "ch-sl", activeRunNumber: 3 }, "att-3");

    const row = projectChallengeRow({
      challenge,
      room,
      session: makeSession({ challengeId: "ch-sl", attemptId: "att-2", state: "connected" }),
      activeRunning: true,
      canLaunchBizhawk: true,
    });

    expect(row.isRunning).toBe(true);
    expect(row.currentAttempt?.attempt.id).toBe("att-2");
    expect(row.currentAttempt?.roomRelation).toBe("archived");
    expect(row.statusCue).toEqual({ label: "Live", tone: "ok" });
    expect(row.primaryAction).toEqual({
      kind: "return",
      attemptId: "att-2",
      target: "room",
      label: "Return",
      emphasis: "primary",
      disabled: false,
      title: null,
    });
    expect(row.canDeleteChallenge).toBe(false);
  });

  it("shows Launching when a solo run is starting without an explicit return handler", () => {
    const challenge = makeChallenge({
      id: "ch-1",
      attempts: [makeAttempt({ id: "att-1", attemptNumber: 1 })],
    });

    const launchingRow = projectChallengeRow({
      challenge,
      room: undefined,
      session: makeSession({ challengeId: "ch-1", attemptId: "att-1", state: "launching" }),
      activeRunning: true,
      canLaunchBizhawk: true,
    });
    expect(launchingRow.primaryAction).toMatchObject({
      kind: "launching",
      label: "Launching",
      disabled: true,
    });

    const connectedRow = projectChallengeRow({
      challenge,
      room: undefined,
      session: makeSession({ challengeId: "ch-1", attemptId: "att-1", state: "connected" }),
      activeRunning: true,
      canLaunchBizhawk: true,
    });
    expect(connectedRow.primaryAction).toMatchObject({
      kind: "return",
      target: "tracker",
      label: "Return",
      disabled: false,
    });

    const withReturnHandler = projectChallengeRow({
      challenge,
      room: undefined,
      session: makeSession({ challengeId: "ch-1", attemptId: "att-1", state: "launching" }),
      activeRunning: true,
      canLaunchBizhawk: true,
      hasReturnHandler: true,
    });
    expect(withReturnHandler.primaryAction).toMatchObject({
      kind: "return",
      target: "live",
      label: "Return",
      disabled: false,
    });
  });

  it("switches Soul Link primary action to Open Room while awaiting binding or provisioning", () => {
    const challenge = makeChallenge({
      id: "ch-sl",
      mode: "soul_link",
      attempts: [
        makeAttempt({ id: "att-2", attemptNumber: 2, status: "active" }),
        makeAttempt({ id: "att-1", attemptNumber: 1, status: "failed" }),
      ],
    });
    const awaitingRoom = makeRoom({ challengeId: "ch-sl", activeRunNumber: 2 }, null);

    const row = projectChallengeRow({
      challenge,
      room: awaitingRoom,
      session: null,
      activeRunning: false,
      canLaunchBizhawk: true,
    });

    expect(row.currentAttempt?.attempt.id).toBe("att-2");
    expect(row.currentAttempt?.roomRelation).toBe("awaiting_binding");
    expect(row.currentAttempt?.actionDisabled).toBe(true);
    expect(row.statusCue).toBeNull();
    expect(row.primaryAction).toMatchObject({
      kind: "room",
      label: "Open Room",
      disabled: false,
    });
    expect(row.canCreateAttempt).toBe(false);
    expect(row.canEditRules).toBe(false);
    expect(row.canDeleteChallenge).toBe(false);
  });

  it("resolves badge progress from room stats when attempt summary is unavailable", () => {
    const challenge = makeChallenge({
      id: "ch-sl",
      mode: "soul_link",
      attempts: [
        makeAttempt({
          id: "att-3",
          attemptNumber: 3,
          latestCheckpointPath: "C:\\Lockin\\att-3\\latest.State",
        }),
      ],
    });
    const room = makeRoom(
      {
        challengeId: "ch-sl",
        activeRunNumber: 3,
        stats: {
          currentRun: {
            runNumber: 3,
            isActive: true,
            outcome: "active",
            badgesReached: 4,
            totalDirectDeaths: 1,
            totalLinkedLosses: 1,
            totalKilledMons: 2,
            wipeCount: 0,
            memberAttribution: [],
          },
          allRunsTotal: {
            runCount: 3,
            bestBadgesReached: 5,
            totalDirectDeaths: 3,
            totalLinkedLosses: 3,
            totalKilledMons: 6,
            memberAttribution: [],
          },
          runs: [
            {
              runNumber: 3,
              isActive: true,
              outcome: "active",
              badgesReached: 4,
              totalDirectDeaths: 1,
              totalLinkedLosses: 1,
              totalKilledMons: 2,
              wipeCount: 0,
              memberAttribution: [],
            },
          ],
        },
      },
      "att-3",
    );

    const row = projectChallengeRow({
      challenge,
      room,
      session: null,
      activeRunning: false,
      canLaunchBizhawk: true,
    });

    expect(row.badgeProgressLabel).toBe("4/8 badges");
    expect(row.primaryAction).toMatchObject({
      kind: "continue",
      attemptId: "att-3",
      label: "Continue",
      emphasis: "primary",
      disabled: false,
    });
  });

  it("blocks launching when BizHawk is unavailable or another run is active", () => {
    const challenge = makeChallenge({
      id: "ch-2",
      attempts: [makeAttempt({ id: "att-9", attemptNumber: 1 })],
    });

    const noBizhawk = projectChallengeRow({
      challenge,
      room: undefined,
      session: null,
      activeRunning: false,
      canLaunchBizhawk: false,
    });
    expect(noBizhawk.primaryAction).toMatchObject({
      kind: "play",
      disabled: true,
      title: "Configure BizHawk in Settings before launching a run.",
    });

    const otherRunning = projectChallengeRow({
      challenge,
      room: undefined,
      session: makeSession({ challengeId: "ch-1", attemptId: "att-1" }),
      activeRunning: true,
      canLaunchBizhawk: true,
    });
    expect(otherRunning.primaryAction).toMatchObject({
      kind: "play",
      disabled: true,
      title: "Close the current run before launching another.",
    });
    expect(otherRunning.canDeleteChallenge).toBe(true);
  });

  it("offers New Run when a solo challenge has no attempts", () => {
    const challenge = makeChallenge({
      presetPath: "C:\\Presets\\rando.rnqs",
      attempts: [],
    });

    const row = projectChallengeRow({
      challenge,
      room: undefined,
      session: null,
      activeRunning: false,
      canLaunchBizhawk: true,
    });

    expect(row.currentAttempt).toBeNull();
    expect(row.runLabel).toBeNull();
    expect(row.primaryAction).toEqual({
      kind: "new_run",
      challengeId: "ch-1",
      randomize: true,
      label: "New Run",
      emphasis: "primary",
      disabled: false,
      title: null,
    });
  });

  it("offers New Run directly at the top when the latest solo run failed or completed", () => {
    const failedChallenge = makeChallenge({
      attempts: [
        makeAttempt({
          id: "att-1",
          attemptNumber: 1,
          status: "failed",
          latestCheckpointPath: "C:\\Lockin\\att-1\\latest.State",
        }),
      ],
    });

    const failedRow = projectChallengeRow({
      challenge: failedChallenge,
      room: undefined,
      session: null,
      activeRunning: false,
      canLaunchBizhawk: true,
    });

    expect(failedRow.statusCue).toEqual({ label: "Failed", tone: "danger" });
    expect(failedRow.primaryAction).toEqual({
      kind: "new_run",
      challengeId: "ch-1",
      randomize: false,
      label: "New Run",
      emphasis: "primary",
      disabled: false,
      title: null,
    });
    expect(failedRow.attempts[0]?.actionKind).toBe("continue");

    const completedRow = projectChallengeRow({
      challenge: makeChallenge({
        presetPath: "C:\\Presets\\rando.rnqs",
        attempts: [makeAttempt({ id: "att-1", attemptNumber: 1, status: "completed" })],
      }),
      room: undefined,
      session: null,
      activeRunning: false,
      canLaunchBizhawk: true,
    });

    expect(completedRow.statusCue).toEqual({ label: "Completed", tone: "ok" });
    expect(completedRow.primaryAction).toMatchObject({
      kind: "new_run",
      randomize: true,
      label: "New Run",
      emphasis: "primary",
    });
  });
});

describe("projectOpenLobbyRow", () => {
  it("formats open lobby status cleanly for lobby, closed, and provisioning states", () => {
    expect(projectOpenLobbyRow(makeRoom({ phase: "lobby" }, null)).statusText).toBe("2 players");
    expect(projectOpenLobbyRow(makeRoom({ phase: "closed" }, null)).statusText).toBe("Closed");
    expect(
      projectOpenLobbyRow(makeRoom({ phase: "active", activeRunNumber: 1 }, null)).statusText,
    ).toBe("Provisioning Run 1");
  });
});

describe("label helpers", () => {
  it("builds inspection labels without dot separators or typographic dashes", () => {
    expect(buildAttemptInspectLabel("Platinum Duo", 3)).toBe("Platinum Duo (Run 3)");
  });

  it("builds stable checkpoint refresh keys", () => {
    const attempt = makeAttempt({
      latestCheckpointPath: "C:\\cp.State",
      latestCheckpointAtMs: 5_000,
      latestCheckpointEventSeq: 14,
      status: "active",
      summary: {
        badgesReached: 2,
        caughtCount: 5,
        aliveCount: 4,
        directDeaths: 1,
        linkedLosses: 0,
        wipeCount: 1,
      },
    });
    expect(buildCheckpointRefreshKey(attempt)).toBe("C:\\cp.State:5000:14:active:1");
  });
});

describe("Run history", () => {
  it("shows the latest five runs first and keeps older saves accessible", () => {
    const challenge = makeChallenge({
      attempts: Array.from({ length: 12 }, (_, i) => makeAttempt({ attemptNumber: i + 1 })),
    });
    const { attempts } = projectChallengeRow({
      challenge,
      room: undefined,
      session: null,
      activeRunning: false,
      canLaunchBizhawk: true,
    });
    const numbers = (page: number) =>
      projectRunHistory(attempts, page).runs.map((run) => run.attempt.attemptNumber);
    expect(numbers(0)).toEqual([12, 11, 10, 9, 8]);
    expect(numbers(1)).toEqual([7, 6, 5, 4, 3]);
    expect(numbers(2)).toEqual([2, 1]);
    expect(projectRunHistory(attempts, 3).page).toBe(2);
    expect(projectRunHistory([], 0).runs).toEqual([]);
  });
});
