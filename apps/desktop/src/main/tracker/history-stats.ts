import type {
  AttemptRecord,
  AttemptStatus,
  AttemptSummaryStats,
  AttemptTrackerView,
  ChallengeHistoryStats,
  MemberDeathAttribution,
  RoomMemberInfo,
  SoulLinkPokemonEffectiveStatus,
  SoulLinkProjectedState,
  SoulLinkRoomStats,
  SoulLinkRunSummary,
} from "@lockin/domain";

export function summarizeAttemptTracker(
  view: AttemptTrackerView,
  linkedStatusByPokemonId?: Readonly<Record<string, SoulLinkPokemonEffectiveStatus>>,
): AttemptSummaryStats {
  const effectiveMap = linkedStatusByPokemonId ?? view.linkedStatusByPokemonId;
  let caughtCount = 0;
  let aliveCount = 0;
  let directDeaths = 0;
  let linkedLosses = 0;

  for (const mon of view.pokemon) {
    if (mon.status === "ignored") continue;
    caughtCount += 1;
    if (mon.status === "dead") {
      directDeaths += 1;
      continue;
    }
    const effective = effectiveMap?.[mon.pokemonId];
    if (effective === "linked_dead" || effective === "linked_dead_grace") {
      linkedLosses += 1;
    } else if (effective !== "link_broken") {
      aliveCount += 1;
    }
  }

  const wipeCount = view.wipes.filter((w) => w.enforced).length;
  return {
    badgesReached: view.badgesReached ?? null,
    caughtCount,
    aliveCount,
    directDeaths,
    linkedLosses,
    wipeCount,
  };
}

function maxNullable(a: number | null, b: number | null): number | null {
  if (a === null) return b;
  if (b === null) return a;
  return Math.max(a, b);
}

interface MutableAttribution {
  readonly memberId: string;
  displayName: string;
  directDeaths: number;
  partnerLossesCaused: number;
  linkedLossesSuffered: number;
}

function ensureAttribution(
  map: Map<string, MutableAttribution>,
  memberId: string,
  displayName: string,
): MutableAttribution {
  const existing = map.get(memberId);
  if (existing) {
    if (displayName.length > 0 && existing.displayName === existing.memberId) {
      existing.displayName = displayName;
    }
    return existing;
  }
  const created: MutableAttribution = {
    memberId,
    displayName,
    directDeaths: 0,
    partnerLossesCaused: 0,
    linkedLossesSuffered: 0,
  };
  map.set(memberId, created);
  return created;
}

function toAttributionList(map: ReadonlyMap<string, MutableAttribution>): MemberDeathAttribution[] {
  const list: MemberDeathAttribution[] = [];
  for (const m of map.values()) {
    list.push({
      memberId: m.memberId,
      displayName: m.displayName,
      directDeaths: m.directDeaths,
      partnerLossesCaused: m.partnerLossesCaused,
      linkedLossesSuffered: m.linkedLossesSuffered,
    });
  }
  return list;
}

export function aggregateChallengeHistoryStats(
  attempts: readonly AttemptRecord[],
): ChallengeHistoryStats {
  let completedAttempts = 0;
  let failedAttempts = 0;
  let bestBadgesReached: number | null = null;
  let totalDirectDeaths = 0;
  let totalLinkedLosses = 0;
  let totalWipes = 0;

  for (const att of attempts) {
    if (att.status === "completed") completedAttempts += 1;
    if (att.status === "failed") failedAttempts += 1;
    const summary = att.summary;
    if (!summary) continue;
    bestBadgesReached = maxNullable(bestBadgesReached, summary.badgesReached);
    totalDirectDeaths += summary.directDeaths;
    totalLinkedLosses += summary.linkedLosses;
    totalWipes += summary.wipeCount;
  }

  return {
    totalAttempts: attempts.length,
    completedAttempts,
    failedAttempts,
    bestBadgesReached,
    totalDirectDeaths,
    totalLinkedLosses,
    totalWipes,
  };
}

export function computeSoulLinkRunSummary(params: {
  readonly runNumber: number;
  readonly isActive: boolean;
  readonly outcome: AttemptStatus;
  readonly projected: SoulLinkProjectedState;
}): SoulLinkRunSummary {
  const { runNumber, isActive, outcome, projected } = params;
  const byMember = new Map<string, MutableAttribution>();

  for (const member of projected.members) {
    if (member.leftAtMs === null || member.boundAttemptId !== null || member.tracker !== null) {
      ensureAttribution(byMember, member.memberId, member.displayName);
    }
  }

  let badgesReached: number | null = null;
  let wipeCount = 0;

  for (const member of projected.members) {
    const tracker = member.tracker;
    const telemetry = member.telemetry;
    const liveBadges =
      telemetry !== null &&
      telemetry.runNumber === runNumber &&
      (member.boundAttemptId === null || telemetry.attemptId === member.boundAttemptId)
        ? telemetry.badgeCount
        : null;
    badgesReached = maxNullable(
      badgesReached,
      maxNullable(tracker?.badgesReached ?? null, liveBadges),
    );

    if (!tracker) continue;
    wipeCount += tracker.wipes.filter((w) => w.enforced).length;

    for (const mon of tracker.pokemon) {
      if (mon.status === "ignored") continue;
      if (mon.status === "dead") {
        ensureAttribution(byMember, member.memberId, member.displayName).directDeaths += 1;
        continue;
      }
      const effective = member.pokemonEffectiveStatus[mon.pokemonId];
      if (effective === "linked_dead" || effective === "linked_dead_grace") {
        ensureAttribution(byMember, member.memberId, member.displayName).linkedLossesSuffered += 1;
        const detail = member.linkedDeathDetails[mon.pokemonId];
        if (detail && detail.sourceMemberId !== member.memberId) {
          ensureAttribution(
            byMember,
            detail.sourceMemberId,
            detail.sourceMemberName,
          ).partnerLossesCaused += 1;
        }
      }
    }
  }

  const memberAttribution = toAttributionList(byMember);
  let totalDirectDeaths = 0;
  let totalLinkedLosses = 0;
  for (const m of memberAttribution) {
    totalDirectDeaths += m.directDeaths;
    totalLinkedLosses += m.linkedLossesSuffered;
  }

  return {
    runNumber,
    isActive,
    outcome,
    badgesReached,
    totalDirectDeaths,
    totalLinkedLosses,
    totalKilledMons: totalDirectDeaths + totalLinkedLosses,
    wipeCount,
    memberAttribution,
  };
}

export function computeSoulLinkRoomStats(params: {
  readonly members: readonly RoomMemberInfo[];
  readonly currentRun: SoulLinkRunSummary;
  readonly archivedRuns: readonly SoulLinkRunSummary[];
}): SoulLinkRoomStats {
  const runs = [params.currentRun, ...params.archivedRuns].toSorted(
    (a, b) => b.runNumber - a.runNumber,
  );

  const memberOrder = params.members.toSorted((a, b) => a.joinedAtMs - b.joinedAtMs);
  const totalsByMember = new Map<string, MutableAttribution>();
  for (const m of memberOrder) {
    if (m.leftAtMs === null) {
      ensureAttribution(totalsByMember, m.memberId, m.displayName);
    }
  }

  let bestBadgesReached: number | null = null;
  let totalDirectDeaths = 0;
  let totalLinkedLosses = 0;

  for (const run of runs) {
    bestBadgesReached = maxNullable(bestBadgesReached, run.badgesReached);
    totalDirectDeaths += run.totalDirectDeaths;
    totalLinkedLosses += run.totalLinkedLosses;
    for (const m of run.memberAttribution) {
      const agg = ensureAttribution(totalsByMember, m.memberId, m.displayName);
      agg.directDeaths += m.directDeaths;
      agg.partnerLossesCaused += m.partnerLossesCaused;
      agg.linkedLossesSuffered += m.linkedLossesSuffered;
    }
  }

  return {
    currentRun: params.currentRun,
    allRunsTotal: {
      runCount: runs.length,
      bestBadgesReached,
      totalDirectDeaths,
      totalLinkedLosses,
      totalKilledMons: totalDirectDeaths + totalLinkedLosses,
      memberAttribution: toAttributionList(totalsByMember),
    },
    runs,
  };
}
