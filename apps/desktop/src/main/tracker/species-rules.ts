import type { DupesMode } from "@lockin/domain";
import { getSpeciesFamilyRoot } from "../gen4/families.ts";

// Complete Gen 1–5 Legendary & Mythical National Dex IDs (1..649).
const LEGENDARY_OR_MYTHICAL_IDS = new Set<number>([
  // Gen 1
  144, 145, 146, 150, 151,
  // Gen 2
  243, 244, 245, 249, 250, 251,
  // Gen 3
  377, 378, 379, 380, 381, 382, 383, 384, 385, 386,
  // Gen 4
  480, 481, 482, 483, 484, 485, 486, 487, 488, 489, 490, 491, 492, 493,
  // Gen 5
  494, 638, 639, 640, 641, 642, 643, 644, 645, 646, 647, 648, 649,
]);

export function isLegendaryOrMythical(speciesId: number): boolean {
  return LEGENDARY_OR_MYTHICAL_IDS.has(speciesId);
}

interface BranchedFamilySpec {
  readonly familyRootId: number;
  readonly sharedBases: readonly number[];
  /** Maps every species on a committed terminal branch to that branch's canonical key. */
  readonly branchBySpecies: Readonly<Record<number, number>>;
  readonly allBranchKeys: readonly number[];
}

const BRANCHED_FAMILIES: readonly BranchedFamilySpec[] = [
  // Oddish -> Gloom -> Vileplume / Bellossom
  {
    familyRootId: 43,
    sharedBases: [43, 44],
    branchBySpecies: { 45: 45, 182: 182 },
    allBranchKeys: [45, 182],
  },
  // Poliwag -> Poliwhirl -> Poliwrath / Politoed
  {
    familyRootId: 60,
    sharedBases: [60, 61],
    branchBySpecies: { 62: 62, 186: 186 },
    allBranchKeys: [62, 186],
  },
  // Slowpoke -> Slowbro / Slowking
  {
    familyRootId: 79,
    sharedBases: [79],
    branchBySpecies: { 80: 80, 199: 199 },
    allBranchKeys: [80, 199],
  },
  // Tyrogue -> Hitmonlee / Hitmonchan / Hitmontop (gen4FamilyRoots maps all to 106)
  {
    familyRootId: 106,
    sharedBases: [236],
    branchBySpecies: { 106: 106, 107: 107, 237: 237 },
    allBranchKeys: [106, 107, 237],
  },
  // Eevee -> Vaporeon / Jolteon / Flareon / Espeon / Umbreon / Leafeon / Glaceon
  {
    familyRootId: 133,
    sharedBases: [133],
    branchBySpecies: {
      134: 134,
      135: 135,
      136: 136,
      196: 196,
      197: 197,
      470: 470,
      471: 471,
    },
    allBranchKeys: [134, 135, 136, 196, 197, 470, 471],
  },
  // Wurmple -> Silcoon->Beautifly / Cascoon->Dustox
  {
    familyRootId: 265,
    sharedBases: [265],
    branchBySpecies: { 266: 267, 267: 267, 268: 269, 269: 269 },
    allBranchKeys: [267, 269],
  },
  // Ralts -> Kirlia -> Gardevoir / Gallade
  {
    familyRootId: 280,
    sharedBases: [280, 281],
    branchBySpecies: { 282: 282, 475: 475 },
    allBranchKeys: [282, 475],
  },
  // Nincada -> Ninjask / Shedinja
  {
    familyRootId: 290,
    sharedBases: [290],
    branchBySpecies: { 291: 291, 292: 292 },
    allBranchKeys: [291, 292],
  },
  // Snorunt -> Glalie / Froslass
  {
    familyRootId: 361,
    sharedBases: [361],
    branchBySpecies: { 362: 362, 478: 478 },
    allBranchKeys: [362, 478],
  },
  // Clamperl -> Huntail / Gorebyss
  {
    familyRootId: 366,
    sharedBases: [366],
    branchBySpecies: { 367: 367, 368: 368 },
    allBranchKeys: [367, 368],
  },
  // Burmy -> Wormadam / Mothim
  {
    familyRootId: 412,
    sharedBases: [412],
    branchBySpecies: { 413: 413, 414: 414 },
    allBranchKeys: [413, 414],
  },
];

const BRANCHED_BY_ROOT = new Map<number, BranchedFamilySpec>(
  BRANCHED_FAMILIES.map((spec) => [spec.familyRootId, spec]),
);

const SHARED_BASE_SET = new Set<number>(BRANCHED_FAMILIES.flatMap((spec) => spec.sharedBases));

export interface EvolutionBranchInfo {
  readonly familyRootId: number;
  readonly isBranched: boolean;
  readonly isSharedBase: boolean;
  /** Committed branch key (linear family root, or terminal branch ID); null for unevolved shared bases. */
  readonly branchKey: number | null;
  readonly allBranchKeys: readonly number[];
}

export function getEvolutionBranchInfo(speciesId: number): EvolutionBranchInfo {
  const familyRootId = getSpeciesFamilyRoot(speciesId);
  const spec = BRANCHED_BY_ROOT.get(familyRootId);
  if (!spec) {
    return {
      familyRootId,
      isBranched: false,
      isSharedBase: false,
      branchKey: familyRootId,
      allBranchKeys: [familyRootId],
    };
  }
  if (SHARED_BASE_SET.has(speciesId)) {
    return {
      familyRootId,
      isBranched: true,
      isSharedBase: true,
      branchKey: null,
      allBranchKeys: spec.allBranchKeys,
    };
  }
  const branchKey = spec.branchBySpecies[speciesId] ?? speciesId;
  return {
    familyRootId,
    isBranched: true,
    isSharedBase: false,
    branchKey,
    allBranchKeys: spec.allBranchKeys,
  };
}

export interface DupesExclusionState {
  readonly excludedFamilyRoots: ReadonlySet<number>;
  readonly lockedBranchKeys: ReadonlySet<number>;
  readonly occupiedSharedBaseRoots: ReadonlySet<number>;
}

export function mergeDupesExclusionStates(
  a: DupesExclusionState,
  b: DupesExclusionState | null | undefined,
): DupesExclusionState {
  if (!b) return a;
  const excludedFamilyRoots = new Set(a.excludedFamilyRoots);
  for (const id of b.excludedFamilyRoots) excludedFamilyRoots.add(id);
  const lockedBranchKeys = new Set(a.lockedBranchKeys);
  for (const id of b.lockedBranchKeys) lockedBranchKeys.add(id);
  const occupiedSharedBaseRoots = new Set(a.occupiedSharedBaseRoots);
  for (const id of b.occupiedSharedBaseRoots) occupiedSharedBaseRoots.add(id);
  return { excludedFamilyRoots, lockedBranchKeys, occupiedSharedBaseRoots };
}

export function isSpeciesExcludedByDupes(
  speciesId: number,
  dupesMode: DupesMode,
  state: DupesExclusionState,
): boolean {
  if (dupesMode === "off" || speciesId <= 0) return false;
  const info = getEvolutionBranchInfo(speciesId);
  if (dupesMode === "family") {
    return state.excludedFamilyRoots.has(info.familyRootId);
  }
  if (!info.isBranched) {
    return info.branchKey !== null && state.lockedBranchKeys.has(info.branchKey);
  }
  if (info.isSharedBase) {
    if (state.occupiedSharedBaseRoots.has(info.familyRootId)) {
      return true;
    }
    return info.allBranchKeys.every((k) => state.lockedBranchKeys.has(k));
  }
  return info.branchKey !== null && state.lockedBranchKeys.has(info.branchKey);
}

export function getPartySpeciesConflictKey(speciesId: number, dupesMode: DupesMode): number | null {
  if (dupesMode === "off" || speciesId <= 0) return null;
  const info = getEvolutionBranchInfo(speciesId);
  if (dupesMode === "family") {
    return info.familyRootId;
  }
  if (info.isSharedBase) {
    return -info.familyRootId;
  }
  return info.branchKey;
}
