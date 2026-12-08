import type { AttemptTrackerView, SoulLinkRoomSnapshot, WipeEventView } from "@lockin/domain";

export interface SoulLinkNextRunVoteView {
  readonly runNumber: number;
  readonly activeMemberCount: number;
  readonly votedCount: number;
  readonly votedMemberNames: readonly string[];
  readonly votedMemberLabels: readonly string[];
  readonly localVoted: boolean;
  readonly isOffline: boolean;
  readonly localProvisioning: boolean;
}

export interface SoulLinkMemberWipe {
  readonly memberId: string;
  readonly displayName: string;
  readonly isLocal: boolean;
  readonly firstWipeAtMs: number;
  readonly latestWipeAtMs: number;
  readonly latestAreaName: string | null;
  readonly wipeCount: number;
}

export interface SoulLinkRunWipeView {
  readonly runNumber: number;
  readonly wipedMembers: readonly SoulLinkMemberWipe[];
  readonly headline: string;
  readonly detail: string | null;
  readonly vote: SoulLinkNextRunVoteView;
}

export interface SoulLinkRunMismatchView {
  readonly playingRunNumber: number | null;
  readonly roomRunNumber: number;
  readonly targetAttemptId: string | null;
  readonly isProvisioning: boolean;
}

export type SoulLinkWipeRoomInput = Pick<
  SoulLinkRoomSnapshot,
  | "phase"
  | "activeRunNumber"
  | "localMemberId"
  | "nextRunVotes"
  | "connectionState"
  | "localProvisioning"
> & {
  readonly projected: Pick<SoulLinkRoomSnapshot["projected"], "runNumber" | "members">;
};

export function projectSoulLinkNextRunVote(room: SoulLinkWipeRoomInput): SoulLinkNextRunVoteView {
  const activeMembers = room.projected.members.filter((m) => m.leftAtMs === null);
  const voteSet = new Set(room.nextRunVotes);
  const votedActiveMembers = activeMembers.filter((m) => voteSet.has(m.memberId));
  return {
    runNumber: room.activeRunNumber,
    activeMemberCount: activeMembers.length,
    votedCount: votedActiveMembers.length,
    votedMemberNames: votedActiveMembers.map((m) => m.displayName),
    votedMemberLabels: votedActiveMembers.map((m) => (m.isLocal ? "You" : m.displayName)),
    localVoted: voteSet.has(room.localMemberId),
    isOffline: room.connectionState !== "connected",
    localProvisioning: room.localProvisioning,
  };
}

function formatWipedHeadline(wipedMembers: readonly SoulLinkMemberWipe[]): string {
  const first = wipedMembers[0];
  if (!first) return "";
  if (wipedMembers.length === 1) {
    return first.isLocal ? "Your party wiped" : `${first.displayName}'s party wiped`;
  }
  const labels = wipedMembers.map((m, idx) =>
    m.isLocal ? (idx === 0 ? "You" : "you") : m.displayName,
  );
  if (labels.length === 2) {
    return `${labels[0]} and ${labels[1]} wiped`;
  }
  const last = labels.at(-1);
  return `${labels.slice(0, -1).join(", ")}, and ${last} wiped`;
}

function resolveMemberWipes(
  member: SoulLinkWipeRoomInput["projected"]["members"][number],
  localTracker: Pick<AttemptTrackerView, "attemptId" | "wipes"> | null | undefined,
): readonly WipeEventView[] {
  if (member.isLocal && localTracker && member.boundAttemptId === localTracker.attemptId) {
    return localTracker.wipes;
  }
  return member.tracker?.wipes ?? [];
}

export function projectSoulLinkRunWipe(
  room: SoulLinkWipeRoomInput | null | undefined,
  localTracker?: Pick<AttemptTrackerView, "attemptId" | "wipes"> | null,
): SoulLinkRunWipeView | null {
  if (!room || room.phase !== "active" || room.projected.runNumber !== room.activeRunNumber) {
    return null;
  }

  const wipedEntries: { readonly index: number; readonly wipe: SoulLinkMemberWipe }[] = [];

  for (const [index, member] of room.projected.members.entries()) {
    const enforcedWipes = resolveMemberWipes(member, localTracker).filter((w) => w.enforced);
    if (enforcedWipes.length === 0) continue;

    const first = enforcedWipes[0];
    const latest = enforcedWipes.at(-1);
    if (!first || !latest) continue;

    wipedEntries.push({
      index,
      wipe: {
        memberId: member.memberId,
        displayName: member.displayName,
        isLocal: member.isLocal,
        firstWipeAtMs: first.atMs,
        latestWipeAtMs: latest.atMs,
        latestAreaName: latest.areaName,
        wipeCount: enforcedWipes.length,
      },
    });
  }

  if (wipedEntries.length === 0) {
    return null;
  }

  wipedEntries.sort((a, b) => a.wipe.firstWipeAtMs - b.wipe.firstWipeAtMs || a.index - b.index);
  const wipedMembers = wipedEntries.map((e) => e.wipe);
  const vote = projectSoulLinkNextRunVote(room);
  const headline = formatWipedHeadline(wipedMembers);

  const detailParts: string[] = [];
  if (wipedMembers.length === 1 && wipedMembers[0]?.latestAreaName) {
    detailParts.push(wipedMembers[0].latestAreaName);
  }
  if (vote.votedCount > 0 && vote.votedMemberLabels.length > 0) {
    detailParts.push(`Voted: ${vote.votedMemberLabels.join(", ")}`);
  }

  return {
    runNumber: room.activeRunNumber,
    wipedMembers,
    headline,
    detail: detailParts.length > 0 ? detailParts.join(" · ") : null,
    vote,
  };
}

export function projectSoulLinkRunMismatch(params: {
  readonly room: SoulLinkWipeRoomInput | null | undefined;
  readonly playingAttemptId: string | null | undefined;
  readonly playingRunNumber: number | null | undefined;
}): SoulLinkRunMismatchView | null {
  const { room, playingAttemptId, playingRunNumber } = params;
  if (!room || room.phase !== "active" || !playingAttemptId) {
    return null;
  }
  const localMember = room.projected.members.find((m) => m.isLocal);
  const boundAttemptId = localMember?.boundAttemptId ?? null;
  if (!room.localProvisioning && boundAttemptId === playingAttemptId) {
    return null;
  }
  return {
    playingRunNumber: playingRunNumber ?? null,
    roomRunNumber: room.activeRunNumber,
    targetAttemptId: room.localProvisioning ? null : boundAttemptId,
    isProvisioning: room.localProvisioning,
  };
}
