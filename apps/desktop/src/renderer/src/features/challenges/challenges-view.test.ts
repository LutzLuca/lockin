import {
  DEFAULT_RUN_RULES,
  DEFAULT_SYNC_SERVER_URL,
  type AttemptRecord,
  type ChallengeWithAttempts,
  type SoulLinkRoomSnapshot,
  type ToolSettings,
} from "@lockin/domain";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type * as DialogModule from "../../components/ui/dialog.tsx";
import { RunHistoryRow } from "./challenge-row.tsx";
import { projectChallengeRow } from "./challenges-view-model.ts";
import { ChallengesView } from "./challenges-view.tsx";

vi.mock("../../components/ui/dialog.tsx", async (importOriginal) => ({
  ...(await importOriginal<typeof DialogModule>()),
  DialogContent: ({ children }: { children: ReactNode }) => children,
}));

const BASE_SETTINGS: ToolSettings = {
  bizhawkPath: "C:\\BizHawk\\EmuHawk.exe",
  randomizerJarPath: null,
  javaPath: "java",
  syncServerUrl: DEFAULT_SYNC_SERVER_URL,
  hideUnseenTrainerPokemon: true,
  showStatusEffects: false,
  showAbilitiesAndItems: false,
  spriteStyle: "gen5-static",
  overlayMode: "auto",
  autoCheckpointEnabled: true,
  autoCheckpointIntervalMinutes: 5,
  autoCheckpointOnMilestones: true,
  autoCheckpointMaxCount: 5,
};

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
    name: overrides.name ?? "FireRed Hardcore",
    mode: overrides.mode ?? "solo",
    gameId: overrides.gameId ?? "firered",
    gameCode: "BPRE",
    system: "gba",
    language: "en",
    baseRomPath: "C:\\ROMs\\firered.gba",
    baseRomSha256: "abc",
    presetPath: null,
    tmCompatByMove: false,
    rules: DEFAULT_RUN_RULES,
    createdAtMs: 1_000,
    updatedAtMs: 2_000,
    attempts: overrides.attempts ?? [
      makeAttempt({
        id: "att-2",
        attemptNumber: 2,
        status: "active",
        latestCheckpointPath: "C:\\Lockin\\att-2\\latest.State",
        latestCheckpointAtMs: 2_000,
        summary: {
          badgesReached: 3,
          caughtCount: 8,
          aliveCount: 7,
          directDeaths: 1,
          linkedLosses: 0,
          wipeCount: 0,
        },
      }),
      makeAttempt({
        id: "att-1",
        attemptNumber: 1,
        status: "failed",
      }),
    ],
    historyStats: {
      totalAttempts: 2,
      completedAttempts: 0,
      failedAttempts: 1,
      bestBadgesReached: 3,
      totalDirectDeaths: 5,
      totalLinkedLosses: 0,
      totalWipes: 1,
    },
    ...overrides,
  };
}

function makeLobbyRoom(): SoulLinkRoomSnapshot {
  return {
    roomId: "room-lobby",
    challengeId: null,
    serverUrl: DEFAULT_SYNC_SERVER_URL,
    roomCode: "LINK-7391",
    roomName: "Weekend Platinum Link",
    hostMemberId: "m-1",
    localMemberId: "m-1",
    localDisplayName: "Luca",
    phase: "lobby",
    setup: {
      setupRevision: 1,
      gameId: "platinum",
      gameLabel: "Pokemon Platinum",
      preferredRomSha256: "abc",
      preset: null,
    },
    activeRunNumber: 0,
    nextRunVotes: [],
    localMatchedRomPath: null,
    localProvisioning: false,
    localProvisioningError: null,
    connectionState: "connected",
    lastError: null,
    projected: {
      roomCode: "LINK-7391",
      roomName: "Weekend Platinum Link",
      runNumber: 0,
      rules: DEFAULT_RUN_RULES,
      appliedServerSeq: 1,
      localMemberId: "m-1",
      members: [
        {
          memberId: "m-1",
          displayName: "Luca",
          isLocal: true,
          joinedAtMs: 1_000,
          leftAtMs: null,
          boundAttemptId: null,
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
  };
}

const NOOP_VIEW_CALLBACKS = {
  onAddRomToLibrary: async () => null,
  onPickPreset: async () => null,
  onSaveRulePreset: async () => null,
  onDeleteRulePreset: async () => false,
  onSaveRandomizerPreset: async () => null,
  onDeleteRandomizerPreset: async () => false,
  onImportRnqsPreset: async () => null,
  onCreateChallenge: async () => false,
  onEditChallengeRules: () => undefined,
  onCreateAttempt: async () => false,
  onDeleteChallenge: async () => false,
  onSetAttemptStatus: async () => false,
  onInspectAttempt: async () => undefined,
  onLaunchAttempt: async () => false,
  onCreateSyncRoom: async () => false,
  onJoinSyncRoom: async () => false,
  onOpenRoom: () => undefined,
  onListAttemptCheckpoints: async () => [],
  onRestoreAttemptCheckpoint: async () => false,
  onRestoreAndLaunchCheckpoint: async () => false,
  onDeleteAttemptCheckpoint: async () => false,
};

describe("ChallengesView", () => {
  it("shows a single primary action and keeps run history out of the challenge list", () => {
    const markup = renderToStaticMarkup(
      createElement(ChallengesView, {
        challenges: [makeChallenge()],
        unlinkedRooms: [makeLobbyRoom()],
        syncRoomByChallengeId: new Map(),
        romLibrary: [],
        rulePresets: [],
        randomizerPresets: [],
        session: null,
        activeRunning: false,
        canLaunchBizhawk: true,
        settings: BASE_SETTINGS,
        busy: false,
        ...NOOP_VIEW_CALLBACKS,
      }),
    );

    expect(markup).toContain("FireRed Hardcore");
    expect(markup).toContain("Actions for FireRed Hardcore");
    expect(markup).toContain("Manage");
    expect(markup).toContain('aria-expanded="false"');
    expect(markup).toContain("Show recent runs");
    expect(markup).toContain("Solo");
    expect(markup).toContain("Run 2");
    expect(markup).toContain("3/8 badges");
    expect(markup).toContain("Continue");
    expect(markup).toContain("Weekend Platinum Link");
    expect(markup).toContain("1 player");
    expect(markup).toContain("Open Lobby");
    expect(markup).not.toContain("·");
    expect(markup).not.toContain("Run 1");
    expect(markup).not.toContain("Edit Rules");
    expect(markup).not.toContain("Backups");
  });

  it("offers New Run directly at the top when the latest solo run failed", () => {
    const markup = renderToStaticMarkup(
      createElement(ChallengesView, {
        challenges: [
          makeChallenge({
            name: "Plat Testruns",
            attempts: [
              makeAttempt({
                id: "att-1",
                attemptNumber: 1,
                status: "failed",
                latestCheckpointPath: "C:\\Lockin\\att-1\\latest.State",
                latestCheckpointAtMs: 2_000,
              }),
            ],
          }),
        ],
        unlinkedRooms: [],
        syncRoomByChallengeId: new Map(),
        romLibrary: [],
        rulePresets: [],
        randomizerPresets: [],
        session: null,
        activeRunning: false,
        canLaunchBizhawk: true,
        settings: BASE_SETTINGS,
        busy: false,
        ...NOOP_VIEW_CALLBACKS,
      }),
    );

    expect(markup).toContain("Plat Testruns");
    expect(markup).toContain("Failed");
    expect(markup).toContain("New Run");
    expect(markup).not.toContain("Continue");
  });

  it("keeps run actions in a menu and the last save in the history row", () => {
    const challenge = makeChallenge();
    const row = projectChallengeRow({
      challenge,
      room: undefined,
      session: null,
      activeRunning: false,
      canLaunchBizhawk: true,
    });

    const markup = row.attempts
      .map((item) =>
        renderToStaticMarkup(
          createElement(RunHistoryRow, {
            item,
            busy: false,
            menu: "Menu content",
            onPlay: () => undefined,
          }),
        ),
      )
      .join("");
    expect(markup).toContain("Saved");
    expect(markup).toContain("Actions for Run 2");
    expect(markup).toContain("Actions for Run 1");
    expect(markup).toContain("failed");
    expect(markup).not.toContain("Continue");
    expect(markup).not.toContain("Menu content");
    expect(markup).toContain('aria-haspopup="menu"');
    expect(markup).not.toMatch(/synced|caught|killed|wipe|Best|<select|·/i);
  });

  it("renders a sparse empty state when there are no challenges or lobbies", () => {
    const markup = renderToStaticMarkup(
      createElement(ChallengesView, {
        challenges: [],
        unlinkedRooms: [],
        syncRoomByChallengeId: new Map(),
        romLibrary: [],
        rulePresets: [],
        randomizerPresets: [],
        session: null,
        activeRunning: false,
        canLaunchBizhawk: true,
        settings: BASE_SETTINGS,
        busy: false,
        ...NOOP_VIEW_CALLBACKS,
      }),
    );

    expect(markup).toContain("No challenges yet");
    expect(markup).toContain("New Solo");
    expect(markup).toContain("Create Soul Link");
    expect(markup).toContain("Join Code");
    expect(markup).not.toContain("Open lobbies");
  });
});
