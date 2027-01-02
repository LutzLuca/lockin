import {
  GYM_BADGES_BY_GAME,
  LEAGUE_SPECS_BY_GAME,
  type GameId,
  type GameLeagueSpec,
  type GymBadgeDefinition,
  type LeagueTrainerDefinition,
  type LiveLevelCapView,
} from "@lockin/domain";

interface BadgeProgress extends GymBadgeDefinition {
  readonly status: "earned" | "next" | "locked";
}

interface LeagueTrainerProgress extends LeagueTrainerDefinition {
  readonly status: "earned" | "next" | "locked";
}

interface BadgeProgressView {
  readonly stage: "gyms" | "league";
  readonly badges: readonly BadgeProgress[];
  readonly league: readonly LeagueTrainerProgress[];
  readonly aceCap: number | null;
  readonly restCap: number | null;
}

export function projectLeagueProgress(
  leagueSpec: GameLeagueSpec,
  bossProgressMask: number | null | undefined,
): readonly LeagueTrainerProgress[] {
  const bossMask = bossProgressMask ?? 0;
  const leagueDefinitions = leagueSpec.trainers;
  const nextLeague = leagueDefinitions.find(({ bit }) => ((bossMask >>> bit) & 1) === 0);
  const allowAnyOrderE4 = leagueSpec.order === "any_order";
  const league: LeagueTrainerProgress[] = [];
  for (const trainer of leagueDefinitions) {
    const defeated = ((bossMask >>> trainer.bit) & 1) !== 0;
    league.push({
      ...trainer,
      status: defeated
        ? "earned"
        : trainer === nextLeague || (allowAnyOrderE4 && !trainer.isChampion)
          ? "next"
          : "locked",
    });
  }
  return league;
}

export function projectBadgeProgress({
  gameId,
  badgeMask,
  bossProgressMask = null,
  levelCap,
}: {
  readonly gameId: GameId | null;
  readonly badgeMask: number | null;
  readonly bossProgressMask?: number | null | undefined;
  readonly levelCap: Pick<LiveLevelCapView, "capLevel" | "rule"> | null;
}): BadgeProgressView {
  const definitions = (gameId && GYM_BADGES_BY_GAME[gameId]) || [];
  const mask = badgeMask ?? 0;
  const spec = gameId ? LEAGUE_SPECS_BY_GAME[gameId] : undefined;
  const required = spec?.requiredBadges ?? definitions.length;
  const remaining = definitions.slice(0, required).find(({ bit }) => (mask & (1 << bit)) === 0);
  const league = spec && !remaining ? projectLeagueProgress(spec, bossProgressMask) : [];
  const inLeague =
    league.length > 0 &&
    (required === definitions.length || league.some((t) => t.status !== "earned"));
  const next =
    remaining ??
    (inLeague
      ? undefined
      : definitions.slice(required).find(({ bit }) => (mask & (1 << bit)) === 0));
  const badges: BadgeProgress[] = [];
  for (const badge of definitions) {
    const earned = (mask & (1 << badge.bit)) !== 0;
    badges.push({
      ...badge,
      status: earned ? "earned" : badge === next ? "next" : "locked",
    });
  }

  const stage = inLeague ? "league" : "gyms";

  if (!levelCap || levelCap.capLevel === null || levelCap.rule.kind === "none") {
    return { stage, badges, league, aceCap: null, restCap: null };
  }
  const { capLevel, rule } = levelCap;
  if (rule.kind === "flat") {
    const cap = Math.max(1, capLevel + rule.offset);
    return { stage, badges, league, aceCap: cap, restCap: cap };
  }
  const aceCap = Math.max(1, capLevel + rule.aceOffset);
  const restCap = Math.max(1, Math.min(aceCap, capLevel + rule.restOffset));
  return { stage, badges, league, aceCap, restCap };
}
