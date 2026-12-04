import type { GameId, LiveLevelCapView } from "@lockin/domain";

interface GymBadge {
  readonly badgeId: number;
  readonly bit: number;
  readonly badgeName: string;
  readonly leaderName: string;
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

interface BadgeProgressView {
  readonly badges: readonly BadgeProgress[];
  readonly aceCap: number | null;
  readonly restCap: number | null;
}

export function projectBadgeProgress({
  gameId,
  badgeMask,
  levelCap,
}: {
  readonly gameId: GameId | null;
  readonly badgeMask: number | null;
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

  if (!levelCap || levelCap.capLevel === null || levelCap.rule.kind === "none") {
    return { badges, aceCap: null, restCap: null };
  }
  const { capLevel, rule } = levelCap;
  if (rule.kind === "flat") {
    const cap = Math.max(1, capLevel + rule.offset);
    return { badges, aceCap: cap, restCap: cap };
  }
  const aceCap = Math.max(1, capLevel + rule.aceOffset);
  const restCap = Math.max(1, Math.min(aceCap, capLevel + rule.restOffset));
  return { badges, aceCap, restCap };
}
