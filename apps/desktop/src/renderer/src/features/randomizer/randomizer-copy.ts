import {
  MISC_TWEAK_BITS,
  getGameGeneration,
  type ExpCurve,
  type RandomizerCategoryId,
} from "@lockin/domain";

export interface RandomizerCategoryMeta {
  readonly id: RandomizerCategoryId;
  readonly label: string;
  readonly shortLabel: string;
  readonly description: string;
  readonly searchKeywords: readonly string[];
}

export const RANDOMIZER_CATEGORIES: readonly RandomizerCategoryMeta[] = [
  {
    id: "general",
    label: "General & Pool",
    shortLabel: "General",
    description: "Control which generations of Pokemon can appear and global safety options.",
    searchKeywords: ["limit", "generation", "gen", "pool", "race", "alt formes", "irregular"],
  },
  {
    id: "traits",
    label: "Pokemon Traits",
    shortLabel: "Traits",
    description: "Modify base stats, leveling speed curves, types, and abilities.",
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
    label: "Evolutions",
    shortLabel: "Evolutions",
    description:
      "Fix trade and time-locked evolutions for solo play, or randomize what Pokemon evolve into.",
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
    id: "starters_statics",
    label: "Starters, Statics & Trades",
    shortLabel: "Starters & Statics",
    description: "Customize starter choices, gift and overworld encounters, and NPC trades.",
    searchKeywords: [
      "starter",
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
    id: "wild",
    label: "Wild Pokemon",
    shortLabel: "Wild",
    description:
      "Configure route encounters, strength matching, catch rate boosts, and wild levels.",
    searchKeywords: [
      "wild",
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
    label: "Trainers",
    shortLabel: "Trainers",
    description:
      "Randomize enemy teams, scale trainer levels, add extra party slots, or enable Double Battles.",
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
      "shiny",
      "names",
    ],
  },
  {
    id: "moves_tms",
    label: "Moves, TMs & Tutors",
    shortLabel: "Moves & TMs",
    description:
      "Update or randomize move stats, level-up learnsets, TM/HM moves, and Move Tutors.",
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
      "dragon rage",
      "sonicboom",
      "broken",
    ],
  },
  {
    id: "items_tweaks",
    label: "Items & ROM Tweaks",
    shortLabel: "Items & Tweaks",
    description:
      "Randomize ground items, shops, and Pickup tables, plus apply quality-of-life ROM patches.",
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
];

export interface ExpCurveOption {
  readonly value: ExpCurve;
  readonly label: string;
  readonly detail: string;
}

export const EXP_CURVE_OPTIONS: readonly ExpCurveOption[] = [
  {
    value: "medium_fast",
    label: "Medium Fast (1,000,000 EXP to Lv 100)",
    detail: "Standard curve used by many balanced Pokemon (e.g. Pikachu, Gengar).",
  },
  {
    value: "medium_slow",
    label: "Medium Slow (1,059,860 EXP to Lv 100)",
    detail: "Used by all starter Pokemon. Levels slightly faster early on.",
  },
  {
    value: "fast",
    label: "Fast (800,000 EXP to Lv 100)",
    detail: "Quickest overall leveling curve (e.g. Clefable, Togekiss).",
  },
  {
    value: "slow",
    label: "Slow (1,250,000 EXP to Lv 100)",
    detail: "Slowest steady curve, normally used by Legendaries and pseudo-legendaries.",
  },
  {
    value: "erratic",
    label: "Erratic (600,000 EXP to Lv 100)",
    detail: "Slow early on, then very fast at higher levels.",
  },
  {
    value: "fluctuating",
    label: "Fluctuating (1,640,000 EXP to Lv 100)",
    detail: "Fast at low levels, then very slow past mid-game.",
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
      "Full-HP, no-status Poke Ball floor: ~10% (Gen 3-4) or ~18% (Gen 5) for normal Pokemon; ~5% (Gen 3-4) or ~10% (Gen 5) for Legendaries.",
  },
  {
    level: 2,
    name: "Buffed",
    summary:
      "Full-HP, no-status Poke Ball floor: ~17% (Gen 3-4) or ~26% (Gen 5) for normal Pokemon; ~9% (Gen 3-4) or ~16% (Gen 5) for Legendaries.",
  },
  {
    level: 3,
    name: "Super",
    summary:
      "Full-HP, no-status Poke Ball floor: ~27% (Gen 3-4) or ~37% (Gen 5) for normal Pokemon; ~14% (Gen 3-4) or ~22% (Gen 5) for Legendaries.",
  },
  {
    level: 4,
    name: "Ultra",
    summary:
      "Full-HP, no-status Poke Ball floor: ~34% (Gen 3-4) or ~44% (Gen 5) for all Pokemon, including Legendaries.",
  },
  {
    level: 5,
    name: "Guaranteed",
    summary: "Every catchable Pokemon is guaranteed to stay in any Poke Ball on the first throw.",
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
    label: "Instant Text Speed",
    description:
      "Prints dialogue boxes at maximum speed with minimal delay, overriding the in-game Options speed setting.",
    gameTag: "Gen 3-5",
    supportedGens: [3, 4, 5],
  },
  {
    key: "lowerCasePokemonNames",
    bit: MISC_TWEAK_BITS.lowerCasePokemonNames,
    label: "Proper-Case Pokemon Names",
    description:
      "Changes ALL-CAPS species names into normal capitalization (for example, VENUSAUR becomes Venusaur).",
    gameTag: "Gen 3-4",
    supportedGens: [3, 4],
  },
  {
    key: "nationalDexAtStart",
    bit: MISC_TWEAK_BITS.nationalDexAtStart,
    label: "Unlock National Dex Early",
    description:
      "Grants the National Pokedex right away alongside the regional Pokedex (in Platinum/DP, talk to Prof. Rowan once after receiving the Pokedex).",
    gameTag: "Gen 3-5",
    supportedGens: [3, 4, 5],
    note: "Essential for FireRed/LeafGreen: without this, Kanto Pokemon like Golbat or Onix cannot evolve into later-gen forms.",
  },
  {
    key: "runWithoutRunningShoes",
    bit: MISC_TWEAK_BITS.runWithoutRunningShoes,
    label: "Run Before Getting Running Shoes",
    description: "Lets you hold B to sprint from the very first step of the game.",
    gameTag: "Gen 3-5",
    supportedGens: [3, 4, 5],
  },
  {
    key: "runningShoesIndoors",
    bit: MISC_TWEAK_BITS.runningShoesIndoors,
    label: "Allow Running Indoors",
    description: "Lets you use the Running Shoes inside buildings, Pokemon Centers, and caves.",
    gameTag: "Gen 3",
    supportedGens: [3],
  },
  {
    key: "fasterHpAndExpBars",
    bit: MISC_TWEAK_BITS.fasterHpAndExpBars,
    label: "Faster Battle HP & EXP Bars",
    description:
      "Doubles the speed of HP drain and EXP gain animations in Gen 4 battles so they feel as snappy as Gen 3.",
    gameTag: "Gen 4",
    supportedGens: [4],
  },
  {
    key: "fastDistortionWorld",
    bit: MISC_TWEAK_BITS.fastDistortionWorld,
    label: "Fast Distortion World",
    description:
      "Skips the lengthy Distortion World platform puzzle in Platinum and warps you straight to the Cyrus fight.",
    gameTag: "Platinum",
    supportedGens: [4],
    supportedGames: ["platinum"],
  },
  {
    key: "updateRotomFormeTyping",
    bit: MISC_TWEAK_BITS.updateRotomFormeTyping,
    label: "Modern Rotom Appliance Types",
    description:
      "Updates Rotom's appliance forms to their Gen 5+ dual types (e.g. Wash Rotom becomes Electric/Water instead of Electric/Ghost).",
    gameTag: "Platinum / HGSS",
    supportedGens: [4],
    supportedGames: ["platinum", "heartgold", "soulsilver"],
  },
  {
    key: "updateTypeEffectiveness",
    bit: MISC_TWEAK_BITS.updateTypeEffectiveness,
    label: "Modern Type Chart (Steel Nerf)",
    description:
      "Updates type matchups to Gen 6+ rules without adding Fairy: Ghost and Dark deal neutral damage to Steel instead of being resisted.",
    gameTag: "Gen 3-5",
    supportedGens: [3, 4, 5],
  },
  {
    key: "randomizeCatchingTutorial",
    bit: MISC_TWEAK_BITS.randomizeCatchingTutorial,
    label: "Randomize Catching Tutorial",
    description: "Swaps the Pokemon shown during the early-game catching demonstration.",
    gameTag: "Gen 3-4",
    supportedGens: [3, 4],
  },
  {
    key: "randomizePcPotion",
    bit: MISC_TWEAK_BITS.randomizePcPotion,
    label: "Randomize Starting PC Potion",
    description:
      "Replaces the free Potion stored in your bedroom PC at the start of the game with another useful item.",
    gameTag: "Gen 3",
    supportedGens: [3],
  },
  {
    key: "balanceStaticLevels",
    bit: MISC_TWEAK_BITS.balanceStaticLevels,
    label: "Raise Revived Fossil Levels",
    description:
      "Sets revived fossil Pokemon to a more usable mid-game level (Level 30 in FireRed/LeafGreen, balanced levels in Black/White).",
    gameTag: "FRLG / BW",
    supportedGens: [3, 5],
    supportedGames: ["firered", "leafgreen", "black", "white"],
  },
  {
    key: "banLuckyEgg",
    bit: MISC_TWEAK_BITS.banLuckyEgg,
    label: "Ban Lucky Egg From Random Items",
    description:
      "Prevents Lucky Egg from appearing in randomized ground, shop, or held-item pools (does not remove fixed story Lucky Eggs).",
    gameTag: "Gen 3-5",
    supportedGens: [3, 4, 5],
  },
  {
    key: "noFreeLuckyEgg",
    bit: MISC_TWEAK_BITS.noFreeLuckyEgg,
    label: "Remove Free Story Lucky Egg",
    description:
      "Stops Prof. Juniper from handing you a free Lucky Egg in Chargestone Cave (BW) or Celestial Tower (BW2).",
    gameTag: "Gen 5",
    supportedGens: [5],
  },
  {
    key: "banBigManiacItems",
    bit: MISC_TWEAK_BITS.banBigManiacItems,
    label: "Ban High-Value Sellable Treasures",
    description:
      "Excludes items worth over 10,000 Pokedollars (Relics, Comet Shards, Big Nuggets, rare berries) from randomized item pools.",
    gameTag: "Gen 5",
    supportedGens: [5],
  },
  {
    key: "forceChallengeMode",
    bit: MISC_TWEAK_BITS.forceChallengeMode,
    label: "Force Challenge Mode Always On",
    description:
      "Permanently locks Black 2 / White 2 into Challenge Mode from the start, bypassing the Key System.",
    gameTag: "BW2",
    supportedGens: [5],
    supportedGames: ["black2", "white2"],
  },
  {
    key: "disableLowHpMusic",
    bit: MISC_TWEAK_BITS.disableLowHpMusic,
    label: "Disable Low-HP Warning Music",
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
