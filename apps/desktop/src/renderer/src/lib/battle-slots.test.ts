import type { LiveBattleState } from "@lockin/domain";
import { describe, expect, it } from "vitest";
import { normalizeLocalActiveSlots } from "./battle-slots.ts";

const singleBattle: LiveBattleState = {
  dtoAddr: 1,
  kind: "trainer",
  isDouble: false,
  isPartner: false,
  inLiveLoop: true,
  battleType: 0,
  outcome: "in_progress",
  rawOutcomeCode: 0,
  mapHeaderId: 1,
  locationId: null,
  locationName: "Route 202",
  caughtBattlerIdx: -1,
  activeSlots: [2, 0, 6, 6],
  enemies: [],
  activeEnemyIndices: [],
  seenEnemyIndices: [],
  trainerId: null,
};

describe("normalizeLocalActiveSlots", () => {
  it("returns only the local lead in a single battle", () => {
    expect(normalizeLocalActiveSlots(singleBattle, 3)).toEqual([2]);
    expect(normalizeLocalActiveSlots({ ...singleBattle, activeSlots: [2, 0, 1, 0] }, 3)).toEqual([
      2,
    ]);
  });

  it("preserves left and right player order in a raw double battle", () => {
    const battle = { ...singleBattle, isDouble: true, activeSlots: [3, 0, 1, 2] };
    expect(normalizeLocalActiveSlots(battle, 4)).toEqual([3, 1]);
  });

  it("excludes the partner in a multi battle even when their slot is valid locally", () => {
    const battle = {
      ...singleBattle,
      isDouble: true,
      isPartner: true,
      activeSlots: [3, 0, 1, 2],
    };
    expect(normalizeLocalActiveSlots(battle, 4)).toEqual([3]);
    expect(normalizeLocalActiveSlots(battle, 3)).toEqual([]);
  });

  it("deduplicates slots and keeps the valid side when the other is unavailable", () => {
    const doubles = { ...singleBattle, isDouble: true };
    expect(normalizeLocalActiveSlots({ ...doubles, activeSlots: [1, 0, 1, 2] }, 3)).toEqual([1]);
    expect(normalizeLocalActiveSlots({ ...doubles, activeSlots: [6, 0, 1, 2] }, 3)).toEqual([1]);
    expect(normalizeLocalActiveSlots({ ...doubles, activeSlots: [0, 1, 3, 2] }, 3)).toEqual([0]);
    expect(normalizeLocalActiveSlots({ ...doubles, activeSlots: [0, 1] }, 3)).toEqual([0]);
  });

  it.each([-1, 0.5, 3, Number.POSITIVE_INFINITY, Number.NaN])(
    "ignores invalid slot %s without substituting an enemy slot",
    (slot) => {
      const battle = { ...singleBattle, isDouble: true, activeSlots: [slot, 0, slot, 1] };
      expect(normalizeLocalActiveSlots(battle, 3)).toEqual([]);
    },
  );

  it("returns no slots when battle telemetry or the party is unavailable", () => {
    expect(normalizeLocalActiveSlots(null, 3)).toEqual([]);
    expect(normalizeLocalActiveSlots({ ...singleBattle, activeSlots: null }, 3)).toEqual([]);
    expect(normalizeLocalActiveSlots({ ...singleBattle, activeSlots: [] }, 3)).toEqual([]);
    expect(normalizeLocalActiveSlots(singleBattle, 0)).toEqual([]);
    expect(normalizeLocalActiveSlots(singleBattle, Number.NaN)).toEqual([]);
  });
});
