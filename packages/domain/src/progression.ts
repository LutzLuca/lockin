import type { GameId } from "./core.ts";

export interface GymBadgeDefinition {
  readonly badgeId: number;
  readonly bit: number;
  readonly badgeName: string;
  readonly leaderName: string;
  readonly aceLevel: number;
}

export interface LeagueTrainerDefinition {
  readonly id: string;
  readonly trainerSlug: string;
  readonly name: string;
  readonly roleLabel: string;
  readonly isChampion: boolean;
  readonly bit: number;
  readonly aceLevel: number;
}

export interface GameLeagueSpec {
  readonly requiredBadges?: number;
  readonly order: "sequential" | "any_order";
  readonly trainers: readonly LeagueTrainerDefinition[];
}

const KANTO_BADGES: readonly GymBadgeDefinition[] = [
  { badgeId: 1, bit: 0, badgeName: "Boulder", leaderName: "Brock", aceLevel: 14 },
  { badgeId: 2, bit: 1, badgeName: "Cascade", leaderName: "Misty", aceLevel: 21 },
  { badgeId: 3, bit: 2, badgeName: "Thunder", leaderName: "Lt. Surge", aceLevel: 24 },
  { badgeId: 4, bit: 3, badgeName: "Rainbow", leaderName: "Erika", aceLevel: 29 },
  { badgeId: 5, bit: 4, badgeName: "Soul", leaderName: "Koga", aceLevel: 43 },
  { badgeId: 6, bit: 5, badgeName: "Marsh", leaderName: "Sabrina", aceLevel: 43 },
  { badgeId: 7, bit: 6, badgeName: "Volcano", leaderName: "Blaine", aceLevel: 47 },
  { badgeId: 8, bit: 7, badgeName: "Earth", leaderName: "Giovanni", aceLevel: 50 },
];

const HOENN_BADGES: readonly GymBadgeDefinition[] = [
  { badgeId: 17, bit: 0, badgeName: "Stone", leaderName: "Roxanne", aceLevel: 15 },
  { badgeId: 18, bit: 1, badgeName: "Knuckle", leaderName: "Brawly", aceLevel: 19 },
  { badgeId: 19, bit: 2, badgeName: "Dynamo", leaderName: "Wattson", aceLevel: 24 },
  { badgeId: 20, bit: 3, badgeName: "Heat", leaderName: "Flannery", aceLevel: 29 },
  { badgeId: 21, bit: 4, badgeName: "Balance", leaderName: "Norman", aceLevel: 31 },
  { badgeId: 22, bit: 5, badgeName: "Feather", leaderName: "Winona", aceLevel: 33 },
  { badgeId: 23, bit: 6, badgeName: "Mind", leaderName: "Tate & Liza", aceLevel: 42 },
  { badgeId: 24, bit: 7, badgeName: "Rain", leaderName: "Juan", aceLevel: 46 },
];

// Boss flags use bits 7..11 in FRLG, 9..13 in Emerald, 14..18 in Platinum and 0..4 in HGSS.
const KANTO_LEAGUE: GameLeagueSpec = {
  order: "sequential",
  trainers: [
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
  ],
};

const PLATINUM_LEAGUE: GameLeagueSpec = {
  order: "sequential",
  trainers: [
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
  ],
};

const HOENN_LEAGUE: GameLeagueSpec = {
  order: "sequential",
  trainers: [
    {
      id: "em_sidney",
      trainerSlug: "sidney-gen3",
      name: "Sidney",
      roleLabel: "Elite Four #1",
      isChampion: false,
      bit: 9,
      aceLevel: 49,
    },
    {
      id: "em_phoebe",
      trainerSlug: "phoebe-gen3",
      name: "Phoebe",
      roleLabel: "Elite Four #2",
      isChampion: false,
      bit: 10,
      aceLevel: 51,
    },
    {
      id: "em_glacia",
      trainerSlug: "glacia-gen3",
      name: "Glacia",
      roleLabel: "Elite Four #3",
      isChampion: false,
      bit: 11,
      aceLevel: 53,
    },
    {
      id: "em_drake",
      trainerSlug: "drake-gen3",
      name: "Drake",
      roleLabel: "Elite Four #4",
      isChampion: false,
      bit: 12,
      aceLevel: 55,
    },
    {
      id: "em_wallace",
      trainerSlug: "wallace-gen3",
      name: "Wallace",
      roleLabel: "Champion",
      isChampion: true,
      bit: 13,
      aceLevel: 58,
    },
  ],
};

export const HGSS_BADGES = [
  { badgeId: 9, bit: 0, badgeName: "Zephyr", leaderName: "Falkner", aceLevel: 13, trainerId: 20 },
  { badgeId: 10, bit: 1, badgeName: "Hive", leaderName: "Bugsy", aceLevel: 17, trainerId: 21 },
  { badgeId: 11, bit: 2, badgeName: "Plain", leaderName: "Whitney", aceLevel: 19, trainerId: 30 },
  { badgeId: 12, bit: 3, badgeName: "Fog", leaderName: "Morty", aceLevel: 25, trainerId: 31 },
  { badgeId: 13, bit: 4, badgeName: "Storm", leaderName: "Chuck", aceLevel: 31, trainerId: 34 },
  { badgeId: 15, bit: 6, badgeName: "Glacier", leaderName: "Pryce", aceLevel: 34, trainerId: 32 },
  { badgeId: 14, bit: 5, badgeName: "Mineral", leaderName: "Jasmine", aceLevel: 35, trainerId: 33 },
  { badgeId: 16, bit: 7, badgeName: "Rising", leaderName: "Clair", aceLevel: 41, trainerId: 35 },
  { badgeId: 5, bit: 12, badgeName: "Soul", leaderName: "Janine", aceLevel: 50, trainerId: 257 },
  {
    badgeId: 3,
    bit: 10,
    badgeName: "Thunder",
    leaderName: "Lt. Surge",
    aceLevel: 53,
    trainerId: 255,
  },
  { badgeId: 1, bit: 8, badgeName: "Boulder", leaderName: "Brock", aceLevel: 54, trainerId: 253 },
  { badgeId: 2, bit: 9, badgeName: "Cascade", leaderName: "Misty", aceLevel: 54, trainerId: 254 },
  { badgeId: 6, bit: 13, badgeName: "Marsh", leaderName: "Sabrina", aceLevel: 55, trainerId: 258 },
  { badgeId: 4, bit: 11, badgeName: "Rainbow", leaderName: "Erika", aceLevel: 56, trainerId: 256 },
  { badgeId: 7, bit: 14, badgeName: "Volcano", leaderName: "Blaine", aceLevel: 59, trainerId: 259 },
  { badgeId: 8, bit: 15, badgeName: "Earth", leaderName: "Blue", aceLevel: 60, trainerId: 261 },
];
export const HGSS_LEAGUE = {
  order: "sequential",
  requiredBadges: 8,
  trainers: [
    {
      id: "hgss_will",
      trainerSlug: "will",
      name: "Will",
      roleLabel: "Elite Four #1",
      isChampion: false,
      bit: 0,
      aceLevel: 42,
      trainerId: 245,
    },
    {
      id: "hgss_koga",
      trainerSlug: "koga",
      name: "Koga",
      roleLabel: "Elite Four #2",
      isChampion: false,
      bit: 1,
      aceLevel: 44,
      trainerId: 247,
    },
    {
      id: "hgss_bruno",
      trainerSlug: "bruno",
      name: "Bruno",
      roleLabel: "Elite Four #3",
      isChampion: false,
      bit: 2,
      aceLevel: 46,
      trainerId: 418,
    },
    {
      id: "hgss_karen",
      trainerSlug: "karen",
      name: "Karen",
      roleLabel: "Elite Four #4",
      isChampion: false,
      bit: 3,
      aceLevel: 47,
      trainerId: 246,
    },
    {
      id: "hgss_lance",
      trainerSlug: "lance",
      name: "Lance",
      roleLabel: "Champion",
      isChampion: true,
      bit: 4,
      aceLevel: 50,
      trainerId: 244,
    },
  ],
} as const;
export const GYM_BADGES_BY_GAME: Partial<Record<GameId, readonly GymBadgeDefinition[]>> = {
  heartgold: HGSS_BADGES,
  soulsilver: HGSS_BADGES,
  firered: KANTO_BADGES,
  leafgreen: KANTO_BADGES,
  emerald: HOENN_BADGES,
  black2: [
    { badgeId: 34, bit: 0, badgeName: "Basic", leaderName: "Cheren", aceLevel: 13 },
    { badgeId: 35, bit: 1, badgeName: "Toxic", leaderName: "Roxie", aceLevel: 18 },
    { badgeId: 36, bit: 2, badgeName: "Insect", leaderName: "Burgh", aceLevel: 24 },
    { badgeId: 37, bit: 3, badgeName: "Bolt", leaderName: "Elesa", aceLevel: 30 },
    { badgeId: 38, bit: 4, badgeName: "Quake", leaderName: "Clay", aceLevel: 33 },
    { badgeId: 39, bit: 5, badgeName: "Jet", leaderName: "Skyla", aceLevel: 39 },
    { badgeId: 41, bit: 6, badgeName: "Legend", leaderName: "Drayden", aceLevel: 48 },
    { badgeId: 42, bit: 7, badgeName: "Wave", leaderName: "Marlon", aceLevel: 51 },
  ],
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

export const LEAGUE_SPECS_BY_GAME: Partial<Record<GameId, GameLeagueSpec>> = {
  heartgold: HGSS_LEAGUE,
  soulsilver: HGSS_LEAGUE,
  firered: KANTO_LEAGUE,
  leafgreen: KANTO_LEAGUE,
  emerald: HOENN_LEAGUE,
  platinum: PLATINUM_LEAGUE,
  black2: {
    order: "any_order",
    trainers: ["Shauntal", "Grimsley", "Marshal", "Caitlin", "Iris"].map((name, bit) => {
      const isChampion = bit === 4;
      return {
        id: "b2_" + name.toLowerCase(),
        trainerSlug: name.toLowerCase(),
        name,
        bit,
        isChampion,
        roleLabel: isChampion ? "Champion" : "Elite Four",
        aceLevel: isChampion ? 59 : 58,
      };
    }),
  },
};

export const ALL_LEAGUE_TRAINER_SPRITE_SLUGS: readonly string[] = [
  ...new Set(
    Object.values(LEAGUE_SPECS_BY_GAME).flatMap((spec) =>
      spec.trainers.map((trainer) => trainer.trainerSlug),
    ),
  ),
];
