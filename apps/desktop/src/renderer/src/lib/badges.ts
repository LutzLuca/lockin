import type { GameId, LiveLevelCapView } from "@lockin/domain";

interface GymBadge {
  readonly badgeId: number;
  readonly bit: number;
  readonly badgeName: string;
  readonly leaderName: string;
  readonly aceLevel: number;
}

interface LeagueTrainer {
  readonly id: string;
  readonly trainerSlug: string;
  readonly name: string;
  readonly roleLabel: string;
  readonly isChampion: boolean;
  readonly bit: number;
  readonly aceLevel: number;
}

const KANTO_BADGES: readonly GymBadge[] = [
  { badgeId: 1, bit: 0, badgeName: "Boulder", leaderName: "Brock", aceLevel: 14 },
  { badgeId: 2, bit: 1, badgeName: "Cascade", leaderName: "Misty", aceLevel: 21 },
  { badgeId: 3, bit: 2, badgeName: "Thunder", leaderName: "Lt. Surge", aceLevel: 24 },
  { badgeId: 4, bit: 3, badgeName: "Rainbow", leaderName: "Erika", aceLevel: 29 },
  { badgeId: 5, bit: 4, badgeName: "Soul", leaderName: "Koga", aceLevel: 43 },
  { badgeId: 6, bit: 5, badgeName: "Marsh", leaderName: "Sabrina", aceLevel: 43 },
  { badgeId: 7, bit: 6, badgeName: "Volcano", leaderName: "Blaine", aceLevel: 47 },
  { badgeId: 8, bit: 7, badgeName: "Earth", leaderName: "Giovanni", aceLevel: 50 },
];

// Boss flag bits match lua/profiles/bprd_rev0.lua (7..11) and cpud_rev0.lua (14..18).
const KANTO_LEAGUE: readonly LeagueTrainer[] = [
  {
    id: "fr_lorelei",
    trainerSlug: "lorelei-gen3",
    name: "Lorelei",
    roleLabel: "Elite Four #1",
    isChampion: false,
    bit: 7,
    aceLevel: 54,
  },
  {
    id: "fr_bruno",
    trainerSlug: "bruno-gen3",
    name: "Bruno",
    roleLabel: "Elite Four #2",
    isChampion: false,
    bit: 8,
    aceLevel: 56,
  },
  {
    id: "fr_agatha",
    trainerSlug: "agatha-gen3",
    name: "Agatha",
    roleLabel: "Elite Four #3",
    isChampion: false,
    bit: 9,
    aceLevel: 58,
  },
  {
    id: "fr_lance",
    trainerSlug: "lance-gen3",
    name: "Lance",
    roleLabel: "Elite Four #4",
    isChampion: false,
    bit: 10,
    aceLevel: 60,
  },
  {
    id: "fr_champion",
    trainerSlug: "blue-gen3champion",
    name: "Blue",
    roleLabel: "Champion",
    isChampion: true,
    bit: 11,
    aceLevel: 63,
  },
];

const PLATINUM_LEAGUE: readonly LeagueTrainer[] = [
  {
    id: "pt_aaron",
    trainerSlug: "aaron",
    name: "Aaron",
    roleLabel: "Elite Four #1",
    isChampion: false,
    bit: 14,
    aceLevel: 53,
  },
  {
    id: "pt_bertha",
    trainerSlug: "bertha",
    name: "Bertha",
    roleLabel: "Elite Four #2",
    isChampion: false,
    bit: 15,
    aceLevel: 55,
  },
  {
    id: "pt_flint",
    trainerSlug: "flint",
    name: "Flint",
    roleLabel: "Elite Four #3",
    isChampion: false,
    bit: 16,
    aceLevel: 57,
  },
  {
    id: "pt_lucian",
    trainerSlug: "lucian",
    name: "Lucian",
    roleLabel: "Elite Four #4",
    isChampion: false,
    bit: 17,
    aceLevel: 59,
  },
  {
    id: "pt_cynthia",
    trainerSlug: "cynthia-gen4",
    name: "Cynthia",
    roleLabel: "Champion",
    isChampion: true,
    bit: 18,
    aceLevel: 62,
  },
];

const LEAGUE_TRAINERS_BY_GAME: Partial<Record<GameId, readonly LeagueTrainer[]>> = {
  firered: KANTO_LEAGUE,
  leafgreen: KANTO_LEAGUE,
  platinum: PLATINUM_LEAGUE,
};

const GYM_BADGES_BY_GAME: Partial<Record<GameId, readonly GymBadge[]>> = {
  firered: KANTO_BADGES,
  leafgreen: KANTO_BADGES,
  platinum: [
    { badgeId: 25, bit: 0, badgeName: "Coal", leaderName: "Roark", aceLevel: 14 },
    { badgeId: 26, bit: 1, badgeName: "Forest", leaderName: "Gardenia", aceLevel: 22 },
    { badgeId: 29, bit: 4, badgeName: "Relic", leaderName: "Fantina", aceLevel: 26 },
    { badgeId: 27, bit: 2, badgeName: "Cobble", leaderName: "Maylene", aceLevel: 32 },
    { badgeId: 28, bit: 3, badgeName: "Fen", leaderName: "Crasher Wake", aceLevel: 37 },
    { badgeId: 30, bit: 5, badgeName: "Mine", leaderName: "Byron", aceLevel: 41 },
    { badgeId: 31, bit: 6, badgeName: "Icicle", leaderName: "Candice", aceLevel: 44 },
    { badgeId: 32, bit: 7, badgeName: "Beacon", leaderName: "Volkner", aceLevel: 50 },
  ],
};

interface BadgeProgress extends GymBadge {
  readonly status: "earned" | "next" | "locked";
}

interface LeagueTrainerProgress extends LeagueTrainer {
  readonly status: "earned" | "next" | "locked";
}

interface BadgeProgressView {
  readonly stage: "gyms" | "league";
  readonly badges: readonly BadgeProgress[];
  readonly league: readonly LeagueTrainerProgress[];
  readonly aceCap: number | null;
  readonly restCap: number | null;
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
  const next = definitions.find(({ bit }) => (mask & (1 << bit)) === 0);
  const badges: BadgeProgress[] = [];
  for (const badge of definitions) {
    const earned = (mask & (1 << badge.bit)) !== 0;
    badges.push({
      ...badge,
      status: earned ? "earned" : badge === next ? "next" : "locked",
    });
  }

  const allBadgesEarned = badges.length > 0 && next === undefined;
  const leagueDefinitions =
    allBadgesEarned && gameId ? (LEAGUE_TRAINERS_BY_GAME[gameId] ?? []) : [];
  const stage: "gyms" | "league" = leagueDefinitions.length > 0 ? "league" : "gyms";
  const bossMask = bossProgressMask ?? 0;
  const nextLeague = leagueDefinitions.find(({ bit }) => ((bossMask >>> bit) & 1) === 0);
  const league: LeagueTrainerProgress[] = [];
  for (const trainer of leagueDefinitions) {
    const defeated = ((bossMask >>> trainer.bit) & 1) !== 0;
    league.push({
      ...trainer,
      status: defeated ? "earned" : trainer === nextLeague ? "next" : "locked",
    });
  }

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
