import {
  GYM_BADGES_BY_GAME,
  type AttemptRecord,
  type ChallengeWithAttempts,
  type GameId,
  type LiveSessionStatus,
  type SoulLinkRoomSnapshot,
} from "@lockin/domain";

export type AttemptRoomRelation = "none" | "active_bound" | "awaiting_binding" | "archived";

export type ChallengeStatusTone = "ok" | "info" | "warn" | "danger" | "muted";

export interface ChallengeStatusCue {
  readonly label: string;
  readonly tone: ChallengeStatusTone;
}

export type AttemptActionKind = "return" | "launching" | "continue" | "play";

export type ReturnTarget = "live" | "room" | "tracker";

export interface ChallengeAttemptRowModel {
  readonly attempt: AttemptRecord;
  readonly isRunning: boolean;
  readonly isCurrent: boolean;
  readonly roomRelation: AttemptRoomRelation;
  readonly badgeProgressLabel: string | null;
  readonly hasBackups: boolean;
  readonly actionKind: AttemptActionKind;
  readonly actionLabel: string;
  readonly actionDisabled: boolean;
  readonly actionTitle: string | null;
  readonly returnTarget: ReturnTarget | null;
}

export type ChallengePrimaryAction =
  | {
      readonly kind: "return";
      readonly attemptId: string;
      readonly target: ReturnTarget;
      readonly label: string;
      readonly emphasis: "primary";
      readonly disabled: false;
      readonly title: string | null;
    }
  | {
      readonly kind: "launching";
      readonly attemptId: string;
      readonly label: string;
      readonly emphasis: "secondary";
      readonly disabled: true;
      readonly title: string;
    }
  | {
      readonly kind: "room";
      readonly room: SoulLinkRoomSnapshot;
      readonly label: string;
      readonly emphasis: "secondary";
      readonly disabled: false;
      readonly title: string | null;
    }
  | {
      readonly kind: "continue" | "play";
      readonly attemptId: string;
      readonly label: string;
      readonly emphasis: "primary" | "secondary";
      readonly disabled: boolean;
      readonly title: string | null;
    }
  | {
      readonly kind: "new_run";
      readonly challengeId: string;
      readonly randomize: boolean;
      readonly label: string;
      readonly emphasis: "primary" | "secondary";
      readonly disabled: false;
      readonly title: string | null;
    };

export interface ChallengeRowModel {
  readonly challenge: ChallengeWithAttempts;
  readonly room: SoulLinkRoomSnapshot | null;
  readonly isRunning: boolean;
  readonly modeLabel: string;
  readonly currentAttempt: ChallengeAttemptRowModel | null;
  readonly attempts: readonly ChallengeAttemptRowModel[];
  readonly runLabel: string | null;
  readonly badgeProgressLabel: string | null;
  readonly statusCue: ChallengeStatusCue | null;
  readonly primaryAction: ChallengePrimaryAction;
  readonly canOpenRoom: boolean;
  readonly canCreateAttempt: boolean;
  readonly canEditRules: boolean;
  readonly canDeleteChallenge: boolean;
}

export interface OpenLobbyRowModel {
  readonly room: SoulLinkRoomSnapshot;
  readonly statusText: string;
}

export function getTotalBadgesForGame(gameId: GameId): number {
  return GYM_BADGES_BY_GAME[gameId]?.length ?? 8;
}

export function formatBadgeProgress(
  badgesReached: number | null,
  totalBadges: number,
): string | null {
  if (badgesReached === null) return null;
  return `${badgesReached}/${totalBadges} badges`;
}

export function buildAttemptInspectLabel(challengeName: string, attemptNumber: number): string {
  return `${challengeName} (Run ${attemptNumber})`;
}

export function buildCheckpointRefreshKey(attempt: AttemptRecord): string {
  return `${attempt.latestCheckpointPath ?? ""}:${attempt.latestCheckpointAtMs ?? ""}:${attempt.latestCheckpointEventSeq}:${attempt.status}:${attempt.summary?.wipeCount ?? 0}`;
}

export function projectOpenLobbyRow(room: SoulLinkRoomSnapshot): OpenLobbyRowModel {
  const activeCount = room.projected.members.filter((member) => member.leftAtMs === null).length;
  const statusText =
    room.phase === "closed"
      ? "Closed"
      : room.phase === "lobby"
        ? `${activeCount} player${activeCount === 1 ? "" : "s"}`
        : `Provisioning Run ${room.activeRunNumber}`;
  return { room, statusText };
}

function resolveAttemptBadgesReached(
  attempt: AttemptRecord,
  room: SoulLinkRoomSnapshot | null,
  isActiveRoomRun: boolean,
): number | null {
  if (attempt.summary && attempt.summary.badgesReached !== null) {
    return attempt.summary.badgesReached;
  }
  if (!room) return null;
  const roomRun = room.stats?.runs.find((run) => run.runNumber === attempt.attemptNumber);
  if (roomRun && roomRun.badgesReached !== null) {
    return roomRun.badgesReached;
  }
  if (!isActiveRoomRun) return null;
  const localMember = room.projected.members.find((member) => member.isLocal);
  if (!localMember) return null;
  if (localMember.tracker && localMember.tracker.badgesReached !== null) {
    return localMember.tracker.badgesReached;
  }
  return localMember.telemetry?.badgeCount ?? null;
}

function resolveReturnTarget(input: {
  readonly hasReturnHandler: boolean;
  readonly room: SoulLinkRoomSnapshot | null;
  readonly sessionState: LiveSessionStatus["state"] | null;
}): ReturnTarget | null {
  if (input.hasReturnHandler) return "live";
  if (input.room) return "room";
  if (input.sessionState !== null && input.sessionState !== "launching") return "tracker";
  return null;
}

function selectCurrentAttempt(input: {
  readonly sortedAttempts: readonly AttemptRecord[];
  readonly runningAttemptId: string | null;
  readonly activeRoom: SoulLinkRoomSnapshot | null;
  readonly activeRoomBoundAttemptId: string | null;
}): AttemptRecord | null {
  const { sortedAttempts, runningAttemptId, activeRoom, activeRoomBoundAttemptId } = input;
  if (sortedAttempts.length === 0) return null;

  if (runningAttemptId !== null) {
    const running = sortedAttempts.find((att) => att.id === runningAttemptId);
    if (running) return running;
  }

  if (activeRoom) {
    if (activeRoomBoundAttemptId !== null) {
      const bound = sortedAttempts.find((att) => att.id === activeRoomBoundAttemptId);
      if (bound) return bound;
    } else {
      const awaiting = sortedAttempts.find(
        (att) => att.attemptNumber === activeRoom.activeRunNumber,
      );
      if (awaiting) return awaiting;
    }
  }

  const latestActive = sortedAttempts.find((att) => att.status === "active");
  return latestActive ?? sortedAttempts[0] ?? null;
}

function resolveChallengeStatusCue(input: {
  readonly isRunning: boolean;
  readonly room: SoulLinkRoomSnapshot | null;
  readonly currentAttempt: ChallengeAttemptRowModel | null;
}): ChallengeStatusCue | null {
  const { isRunning, room, currentAttempt } = input;
  if (isRunning) {
    return { label: "Live", tone: "ok" };
  }
  if (room) {
    if (room.localProvisioningError !== null) {
      return { label: "Setup needed", tone: "warn" };
    }
    if (room.localProvisioning) {
      return { label: "Provisioning", tone: "info" };
    }
    if (room.phase === "lobby") {
      return { label: "In lobby", tone: "info" };
    }
    if (room.phase === "closed") {
      return { label: "Room closed", tone: "muted" };
    }
    if (currentAttempt === null || currentAttempt.roomRelation === "archived") {
      return { label: `Room on Run ${room.activeRunNumber}`, tone: "info" };
    }
  }
  if (currentAttempt?.attempt.status === "completed") {
    return { label: "Completed", tone: "ok" };
  }
  if (currentAttempt?.attempt.status === "failed") {
    return { label: "Failed", tone: "danger" };
  }
  return null;
}

function resolvePrimaryAction(input: {
  readonly challenge: ChallengeWithAttempts;
  readonly room: SoulLinkRoomSnapshot | null;
  readonly currentAttempt: ChallengeAttemptRowModel | null;
}): ChallengePrimaryAction {
  const { challenge, room, currentAttempt } = input;

  if (currentAttempt?.isRunning) {
    if (currentAttempt.returnTarget !== null) {
      return {
        kind: "return",
        attemptId: currentAttempt.attempt.id,
        target: currentAttempt.returnTarget,
        label: "Return",
        emphasis: "primary",
        disabled: false,
        title: null,
      };
    }
    return {
      kind: "launching",
      attemptId: currentAttempt.attempt.id,
      label: "Launching",
      emphasis: "secondary",
      disabled: true,
      title: "BizHawk is starting this run.",
    };
  }

  if (room) {
    const roomNeedsAttention =
      room.phase === "lobby" ||
      room.localProvisioning ||
      room.localProvisioningError !== null ||
      (room.phase === "active" &&
        (currentAttempt === null || currentAttempt.roomRelation !== "active_bound"));

    if (roomNeedsAttention || currentAttempt === null) {
      return {
        kind: "room",
        room,
        label: "Open Room",
        emphasis: "secondary",
        disabled: false,
        title: room.localProvisioningError ?? null,
      };
    }
  }

  if (currentAttempt === null || (!room && currentAttempt.attempt.status !== "active")) {
    return {
      kind: "new_run",
      challengeId: challenge.id,
      randomize: Boolean(challenge.presetPath),
      label: "New Run",
      emphasis: "primary",
      disabled: false,
      title: null,
    };
  }

  const isContinue = Boolean(currentAttempt.attempt.latestCheckpointPath);
  const emphasis = currentAttempt.attempt.status === "active" ? "primary" : "secondary";
  return {
    kind: isContinue ? "continue" : "play",
    attemptId: currentAttempt.attempt.id,
    label: isContinue ? "Continue" : "Play",
    emphasis,
    disabled: currentAttempt.actionDisabled,
    title: currentAttempt.actionTitle,
  };
}

const runsPerPage = 5;
export function projectRunHistory(
  attempts: readonly ChallengeAttemptRowModel[],
  requestedPage: number,
) {
  const pages = Math.max(1, Math.ceil(attempts.length / runsPerPage));
  const page = Math.min(Math.max(0, requestedPage), pages - 1);
  const start = page * runsPerPage;
  return { runs: attempts.slice(start, start + runsPerPage), page, pages };
}

export function projectChallengeRow(input: {
  readonly challenge: ChallengeWithAttempts;
  readonly room: SoulLinkRoomSnapshot | undefined;
  readonly session: LiveSessionStatus | null;
  readonly activeRunning: boolean;
  readonly canLaunchBizhawk: boolean;
  readonly hasReturnHandler?: boolean;
}): ChallengeRowModel {
  const { challenge, session, activeRunning, canLaunchBizhawk, hasReturnHandler = false } = input;
  const room = input.room ?? null;
  const totalBadges = getTotalBadgesForGame(challenge.gameId);
  const sortedAttempts = challenge.attempts.toSorted(
    (left, right) => right.attemptNumber - left.attemptNumber,
  );

  const isChallengeRunning = activeRunning && session?.challengeId === challenge.id;
  const runningAttemptId = isChallengeRunning ? (session.attemptId ?? null) : null;

  const activeRoom = room?.phase === "active" ? room : null;
  const activeRoomBoundAttemptId =
    activeRoom?.projected.members.find((member) => member.isLocal)?.boundAttemptId ?? null;

  const selectedCurrent = selectCurrentAttempt({
    sortedAttempts,
    runningAttemptId,
    activeRoom,
    activeRoomBoundAttemptId,
  });

  const attempts: ChallengeAttemptRowModel[] = sortedAttempts.map((attempt) => {
    const isRunning = activeRunning && session?.attemptId === attempt.id;
    const isActiveRoomRun = Boolean(
      activeRoom && activeRoomBoundAttemptId !== null && attempt.id === activeRoomBoundAttemptId,
    );
    const isAwaitingBinding = Boolean(
      activeRoom &&
      activeRoomBoundAttemptId === null &&
      attempt.attemptNumber === activeRoom.activeRunNumber,
    );
    const isArchivedRoomRun = Boolean(activeRoom && !isActiveRoomRun && !isAwaitingBinding);
    const roomRelation: AttemptRoomRelation = isActiveRoomRun
      ? "active_bound"
      : isAwaitingBinding
        ? "awaiting_binding"
        : isArchivedRoomRun
          ? "archived"
          : "none";

    const badgesReached = resolveAttemptBadgesReached(attempt, room, isActiveRoomRun);
    const badgeProgressLabel = formatBadgeProgress(badgesReached, totalBadges);
    const hasBackups = Boolean(attempt.latestCheckpointPath);

    let actionKind: AttemptActionKind;
    let actionLabel: string;
    let actionDisabled: boolean;
    let actionTitle: string | null = null;
    let returnTarget: ReturnTarget | null = null;

    if (isRunning) {
      returnTarget = resolveReturnTarget({
        hasReturnHandler,
        room,
        sessionState: session.state,
      });
      if (returnTarget !== null) {
        actionKind = "return";
        actionLabel = "Return";
        actionDisabled = false;
      } else {
        actionKind = "launching";
        actionLabel = "Launching";
        actionDisabled = true;
        actionTitle = "BizHawk is starting this run.";
      }
    } else {
      const isContinue = Boolean(attempt.latestCheckpointPath);
      actionKind = isContinue ? "continue" : "play";
      actionLabel = isContinue ? "Continue" : "Play";
      actionDisabled = activeRunning || !canLaunchBizhawk || isAwaitingBinding;

      if (isAwaitingBinding) {
        actionTitle = "Waiting for this run to finish binding with the Soul Link room.";
      } else if (!canLaunchBizhawk) {
        actionTitle = "Configure BizHawk in Settings before launching a run.";
      } else if (activeRunning) {
        actionTitle = "Close the current run before launching another.";
      } else if (isArchivedRoomRun && activeRoom) {
        actionTitle = `This is a past run. The room is on Run ${activeRoom.activeRunNumber}.`;
      }
    }

    return {
      attempt,
      isRunning,
      isCurrent: selectedCurrent?.id === attempt.id,
      roomRelation,
      badgeProgressLabel,
      hasBackups,
      actionKind,
      actionLabel,
      actionDisabled,
      actionTitle,
      returnTarget,
    };
  });

  const currentAttempt = attempts.find((item) => item.isCurrent) ?? null;
  const primaryAction = resolvePrimaryAction({ challenge, room, currentAttempt });
  const statusCue = resolveChallengeStatusCue({
    isRunning: isChallengeRunning,
    room,
    currentAttempt,
  });

  const canDeleteChallenge = !room && !isChallengeRunning;

  return {
    challenge,
    room,
    isRunning: isChallengeRunning,
    modeLabel: challenge.mode === "soul_link" ? "Soul Link" : "Solo",
    currentAttempt,
    attempts,
    runLabel: currentAttempt ? `Run ${currentAttempt.attempt.attemptNumber}` : null,
    badgeProgressLabel: currentAttempt?.badgeProgressLabel ?? null,
    statusCue,
    primaryAction,
    canOpenRoom: Boolean(room),
    canCreateAttempt: !room,
    canEditRules: !room || challenge.mode === "solo",
    canDeleteChallenge,
  };
}
