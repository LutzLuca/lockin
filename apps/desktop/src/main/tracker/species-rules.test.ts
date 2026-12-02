import { describe, expect, it } from "vitest";
import {
  getEvolutionBranchInfo,
  getPartySpeciesConflictKey,
  isLegendaryOrMythical,
  isSpeciesExcludedByDupes,
  type DupesExclusionState,
} from "./species-rules.ts";

describe("species-rules", () => {
  it("classifies Gen 1–5 legendaries and mythicals without flagging pseudo-legendaries", () => {
    expect(isLegendaryOrMythical(144)).toBe(true); // Articuno
    expect(isLegendaryOrMythical(150)).toBe(true); // Mewtwo
    expect(isLegendaryOrMythical(151)).toBe(true); // Mew
    expect(isLegendaryOrMythical(384)).toBe(true); // Rayquaza
    expect(isLegendaryOrMythical(487)).toBe(true); // Giratina
    expect(isLegendaryOrMythical(493)).toBe(true); // Arceus
    expect(isLegendaryOrMythical(643)).toBe(true); // Reshiram
    expect(isLegendaryOrMythical(649)).toBe(true); // Genesect

    expect(isLegendaryOrMythical(149)).toBe(false); // Dragonite
    expect(isLegendaryOrMythical(248)).toBe(false); // Tyranitar
    expect(isLegendaryOrMythical(445)).toBe(false); // Garchomp
    expect(isLegendaryOrMythical(479)).toBe(false); // Rotom
    expect(isLegendaryOrMythical(25)).toBe(false); // Pikachu
  });

  it("handles BW2 Tyrogue/Hitmonlee/Hitmonchan branch-aware dupes correctly", () => {
    // Player A has unevolved Tyrogue (236): Tyrogue is blocked, Hitmonlee/Hitmonchan still open.
    const withUnevolvedTyrogue: DupesExclusionState = {
      excludedFamilyRoots: new Set([106]),
      lockedBranchKeys: new Set(),
      occupiedSharedBaseRoots: new Set([106]),
    };
    expect(isSpeciesExcludedByDupes(236, "branch", withUnevolvedTyrogue)).toBe(true);
    expect(isSpeciesExcludedByDupes(106, "branch", withUnevolvedTyrogue)).toBe(false);
    expect(isSpeciesExcludedByDupes(107, "branch", withUnevolvedTyrogue)).toBe(false);

    // Player A evolves Tyrogue -> Hitmonlee (106): Hitmonlee blocked, Tyrogue & Hitmonchan unlocked!
    const withHitmonlee: DupesExclusionState = {
      excludedFamilyRoots: new Set([106]),
      lockedBranchKeys: new Set([106]),
      occupiedSharedBaseRoots: new Set(),
    };
    expect(isSpeciesExcludedByDupes(106, "branch", withHitmonlee)).toBe(true);
    expect(isSpeciesExcludedByDupes(236, "branch", withHitmonlee)).toBe(false);
    expect(isSpeciesExcludedByDupes(107, "branch", withHitmonlee)).toBe(false);
    expect(isSpeciesExcludedByDupes(237, "branch", withHitmonlee)).toBe(false);

    // Under classic family mode, Hitmonlee still blocks Tyrogue and Hitmonchan.
    expect(isSpeciesExcludedByDupes(236, "family", withHitmonlee)).toBe(true);
    expect(isSpeciesExcludedByDupes(107, "family", withHitmonlee)).toBe(true);

    // When all 3 Tyrogue branches are taken, Tyrogue itself is blocked again.
    const allHitmonsTaken: DupesExclusionState = {
      excludedFamilyRoots: new Set([106]),
      lockedBranchKeys: new Set([106, 107, 237]),
      occupiedSharedBaseRoots: new Set(),
    };
    expect(isSpeciesExcludedByDupes(236, "branch", allHitmonsTaken)).toBe(true);
  });

  it("separates Wurmple's Silcoon/Beautifly and Cascoon/Dustox branches", () => {
    expect(getEvolutionBranchInfo(265).isSharedBase).toBe(true);
    expect(getEvolutionBranchInfo(266).branchKey).toBe(267);
    expect(getEvolutionBranchInfo(267).branchKey).toBe(267);
    expect(getEvolutionBranchInfo(268).branchKey).toBe(269);
    expect(getEvolutionBranchInfo(269).branchKey).toBe(269);
  });

  it("computes party species conflict keys cleanly for family vs branch mode", () => {
    expect(getPartySpeciesConflictKey(106, "family")).toBe(106);
    expect(getPartySpeciesConflictKey(107, "family")).toBe(106);
    expect(getPartySpeciesConflictKey(106, "branch")).toBe(106);
    expect(getPartySpeciesConflictKey(107, "branch")).toBe(107);
    expect(getPartySpeciesConflictKey(236, "branch")).toBe(-106);
    expect(getPartySpeciesConflictKey(25, "off")).toBeNull();
  });
});
