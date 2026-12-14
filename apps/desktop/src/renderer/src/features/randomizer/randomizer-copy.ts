import {
  MISC_TWEAK_BITS,
  getGameGeneration,
  type ExpCurve,
  type RandomizerCategoryId,
} from "@lockin/domain";

import {
  Backpack,
  Dna,
  Shield,
  SlidersHorizontal,
  Sparkles,
  Swords,
  Trees,
  Wand2,
} from "lucide-react";
import type { SettingsCategory } from "../../components/settings/settings-categories.tsx";

export const RANDOMIZER_CATEGORIES: readonly SettingsCategory<RandomizerCategoryId>[] = [
  {
    id: "wild",
    icon: Trees,
    label: "Wild Pokémon",
    searchKeywords: [
      "wild",
      "encounter",
      "route",
      "area",
      "global",
      "1-to-1",
      "similar strength",
      "catch em all",
      "catch rate",
      "guaranteed catch",
      "legendary",
      "held item",
      "time",
      "shaking grass",
    ],
  },
  {
    id: "trainers",
    icon: Swords,
    label: "Trainers",
    searchKeywords: [
      "trainer",
      "gym",
      "elite four",
      "rival",
      "boss",
      "level",
      "double battle",
      "fully evolved",
      "wonder guard",
      "held item",
      "moveset",
      "names",
    ],
  },
  {
    id: "starters_statics",
    icon: Shield,
    label: "Starters & statics",
    searchKeywords: [
      "starter",
      "overworld",
      "custom",
      "static",
      "gift",
      "legendary",
      "fossil",
      "trade",
      "npc",
      "music",
      "600",
    ],
  },
  {
    id: "traits",
    icon: Dna,
    label: "Pokémon traits",
    searchKeywords: [
      "stats",
      "bst",
      "shuffle",
      "exp",
      "curve",
      "types",
      "dual",
      "abilities",
      "wonder guard",
      "trapping",
      "truant",
      "slow start",
    ],
  },
  {
    id: "evolutions",
    icon: Sparkles,
    label: "Evolutions",
    searchKeywords: [
      "evolution",
      "trade",
      "impossible",
      "easier",
      "friendship",
      "time",
      "day",
      "night",
      "level",
    ],
  },
  {
    id: "moves_tms",
    icon: Wand2,
    label: "Moves & TMs",
    searchKeywords: [
      "move",
      "power",
      "accuracy",
      "pp",
      "category",
      "physical",
      "special",
      "moveset",
      "metronome",
      "tm",
      "hm",
      "tutor",
      "sanity",
      "field move",
      "attack-based",
      "learnset",
      "vanilla",
      "post-patch",
      "dragon rage",
      "sonicboom",
      "broken",
    ],
  },
  {
    id: "items_tweaks",
    icon: Backpack,
    label: "Items & tweaks",
    searchKeywords: [
      "item",
      "field",
      "shop",
      "mart",
      "price",
      "pickup",
      "tweak",
      "text",
      "running shoes",
      "national dex",
      "hp bar",
      "distortion",
      "rotom",
      "lucky egg",
      "lowercase",
      "music",
    ],
  },
  {
    id: "general",
    icon: SlidersHorizontal,
    label: "General",
    searchKeywords: ["limit", "generation", "gen", "pool", "race", "alt formes", "irregular"],
  },
];

export interface ExpCurveOption {
  readonly value: ExpCurve;
  readonly label: string;
  readonly detail: string;
}

export const EXP_CURVE_OPTIONS: readonly ExpCurveOption[] = [
  {
    value: "medium_fast",
    label: "Medium Fast",
    detail:
      "1,000,000 EXP to level 100. Standard curve used by many balanced Pokémon (e.g. Pikachu, Gengar).",
  },
  {
    value: "medium_slow",
    label: "Medium Slow",
    detail:
      "1,059,860 EXP to level 100. Used by all starter Pokémon. Levels slightly faster early on.",
  },
  {
    value: "fast",
    label: "Fast",
    detail: "800,000 EXP to level 100. Used by Clefable and Togekiss.",
  },
  {
    value: "slow",
    label: "Slow",
    detail:
      "1,250,000 EXP to level 100. Slowest steady curve, normally used by Legendaries and pseudo-legendaries.",
  },
  {
    value: "erratic",
    label: "Erratic",
    detail: "600,000 EXP to level 100. Slow early on, then very fast at higher levels.",
  },
  {
    value: "fluctuating",
    label: "Fluctuating",
    detail: "1,640,000 EXP to level 100. Fast at low levels, then very slow past mid-game.",
  },
];

export const MIN_CATCH_RATE_TIERS: readonly {
  readonly level: number;
  readonly name: string;
  readonly summary: string;
}[] = [
  {
    level: 1,
    name: "Normal",
    summary:
      "At full HP with no status, a Poké Ball has at least about a 10% chance (5% for Legendaries). In Gen 5, that rises to 18% and 10%.",
  },
  {
    level: 2,
    name: "Buffed",
    summary:
      "At full HP with no status, a Poké Ball has at least about a 17% chance (9% for Legendaries). In Gen 5, that rises to 26% and 16%.",
  },
  {
    level: 3,
    name: "Super",
    summary:
      "At full HP with no status, a Poké Ball has at least about a 27% chance (14% for Legendaries). In Gen 5, that rises to 37% and 22%.",
  },
  {
    level: 4,
    name: "Ultra",
    summary:
      "At full HP with no status, a Poké Ball has at least about a 34% chance, or 44% in Gen 5. This includes Legendaries.",
  },
  {
    level: 5,
    name: "Guaranteed",
    summary: "Every catchable Pokémon is guaranteed to stay in any Poké Ball on the first throw.",
  },
];

export interface MiscTweakMeta {
  readonly key: keyof typeof MISC_TWEAK_BITS;
  readonly bit: number;
  readonly label: string;
  readonly description: string;
  readonly gameTag: string;
  readonly supportedGens: readonly (3 | 4 | 5)[];
  readonly supportedGames?: readonly string[];
  readonly note?: string;
}

export const MISC_TWEAK_LIST: readonly MiscTweakMeta[] = [
  {
    key: "fastestText",
    bit: MISC_TWEAK_BITS.fastestText,
    label: "Instant text",
    description:
      "Prints dialogue boxes at maximum speed with minimal delay, overriding the in-game Options speed setting.",
    gameTag: "Gen 3-5",
    supportedGens: [3, 4, 5],
  },
  {
    key: "lowerCasePokemonNames",
    bit: MISC_TWEAK_BITS.lowerCasePokemonNames,
    label: "Use mixed-case Pokémon names",
    description:
      "Changes ALL-CAPS species names into normal capitalization (for example, VENUSAUR becomes Venusaur).",
    gameTag: "Gen 3-4",
    supportedGens: [3, 4],
  },
  {
    key: "nationalDexAtStart",
    bit: MISC_TWEAK_BITS.nationalDexAtStart,
    label: "Unlock the National Dex early",
    description:
      "Grants the National Pokédex right away alongside the regional Pokédex (in Platinum/DP, talk to Prof. Rowan once after receiving the Pokédex).",
    gameTag: "Gen 3-5",
    supportedGens: [3, 4, 5],
    note: "In FireRed and LeafGreen, this lets Pokémon like Golbat evolve into later generations before the postgame.",
  },
  {
    key: "runWithoutRunningShoes",
    bit: MISC_TWEAK_BITS.runWithoutRunningShoes,
    label: "Run from the start",
    description: "Lets you hold B to sprint from the very first step of the game.",
    gameTag: "Gen 3-5",
    supportedGens: [3, 4, 5],
  },
  {
    key: "runningShoesIndoors",
    bit: MISC_TWEAK_BITS.runningShoesIndoors,
    label: "Run indoors",
    description: "Lets you use the Running Shoes inside buildings, Pokémon Centers, and caves.",
    gameTag: "Gen 3",
    supportedGens: [3],
  },
  {
    key: "fasterHpAndExpBars",
    bit: MISC_TWEAK_BITS.fasterHpAndExpBars,
    label: "Speed up HP and EXP bars",
    description: "HP and EXP bars move twice as fast during battles.",
    gameTag: "Gen 4",
    supportedGens: [4],
  },
  {
    key: "fastDistortionWorld",
    bit: MISC_TWEAK_BITS.fastDistortionWorld,
    label: "Skip the Distortion World puzzle",
    description:
      "Skips the lengthy Distortion World platform puzzle in Platinum and warps you straight to the Cyrus fight.",
    gameTag: "Platinum",
    supportedGens: [4],
    supportedGames: ["platinum"],
  },
  {
    key: "updateRotomFormeTyping",
    bit: MISC_TWEAK_BITS.updateRotomFormeTyping,
    label: "Update Rotom’s appliance types",
    description:
      "Updates Rotom's appliance forms to their Gen 5+ dual types (e.g. Wash Rotom becomes Electric/Water instead of Electric/Ghost).",
    gameTag: "Platinum / HGSS",
    supportedGens: [4],
    supportedGames: ["platinum", "heartgold", "soulsilver"],
  },
  {
    key: "updateTypeEffectiveness",
    bit: MISC_TWEAK_BITS.updateTypeEffectiveness,
    label: "Update Steel resistances",
    description:
      "Ghost and Dark attacks deal neutral damage to Steel. This leaves Fairy out of the type chart.",
    gameTag: "Gen 3-5",
    supportedGens: [3, 4, 5],
  },
  {
    key: "randomizeCatchingTutorial",
    bit: MISC_TWEAK_BITS.randomizeCatchingTutorial,
    label: "Randomize the catching tutorial",
    description: "Swaps the Pokémon shown during the early-game catching demonstration.",
    gameTag: "Gen 3-4",
    supportedGens: [3, 4],
  },
  {
    key: "randomizePcPotion",
    bit: MISC_TWEAK_BITS.randomizePcPotion,
    label: "Replace the starting PC Potion",
    description:
      "Replaces the free Potion stored in your bedroom PC at the start of the game with another useful item.",
    gameTag: "Gen 3",
    supportedGens: [3],
  },
  {
    key: "balanceStaticLevels",
    bit: MISC_TWEAK_BITS.balanceStaticLevels,
    label: "Raise revived fossil levels",
    description:
      "Sets revived fossil Pokémon to a more usable mid-game level (Level 30 in FireRed/LeafGreen, balanced levels in Black/White).",
    gameTag: "FRLG / BW",
    supportedGens: [3, 5],
    supportedGames: ["firered", "leafgreen", "black", "white"],
  },
  {
    key: "banLuckyEgg",
    bit: MISC_TWEAK_BITS.banLuckyEgg,
    label: "Exclude Lucky Eggs from random items",
    description:
      "Prevents Lucky Egg from appearing in randomized ground, shop, or held-item pools (does not remove fixed story Lucky Eggs).",
    gameTag: "Gen 3-5",
    supportedGens: [3, 4, 5],
  },
  {
    key: "noFreeLuckyEgg",
    bit: MISC_TWEAK_BITS.noFreeLuckyEgg,
    label: "Remove the free Lucky Egg",
    description:
      "Stops Prof. Juniper from handing you a free Lucky Egg in Chargestone Cave (BW) or Celestial Tower (BW2).",
    gameTag: "Gen 5",
    supportedGens: [5],
  },
  {
    key: "banBigManiacItems",
    bit: MISC_TWEAK_BITS.banBigManiacItems,
    label: "Exclude high-value treasures",
    description:
      "Excludes items worth over 10,000 Pokédollars (Relics, Comet Shards, Big Nuggets, rare berries) from randomized item pools.",
    gameTag: "Gen 5",
    supportedGens: [5],
  },
  {
    key: "forceChallengeMode",
    bit: MISC_TWEAK_BITS.forceChallengeMode,
    label: "Always use Challenge Mode",
    description:
      "Permanently locks Black 2 / White 2 into Challenge Mode from the start, bypassing the Key System.",
    gameTag: "BW2",
    supportedGens: [5],
    supportedGames: ["black2", "white2"],
  },
  {
    key: "disableLowHpMusic",
    bit: MISC_TWEAK_BITS.disableLowHpMusic,
    label: "Disable low-HP music",
    description:
      "Keeps the normal battle soundtrack playing instead of switching to the urgent red-HP beep track in Gen 5.",
    gameTag: "Gen 5",
    supportedGens: [5],
  },
];

export function isMiscTweakAvailableForGame(
  tweak: MiscTweakMeta,
  gameId: string | null | undefined,
): boolean {
  if (!gameId || gameId === "unknown") return true;
  if (tweak.supportedGames) {
    return tweak.supportedGames.includes(gameId);
  }
  const gen = getGameGeneration(gameId);
  if (gen === null) return true;
  return tweak.supportedGens.includes(gen);
}
