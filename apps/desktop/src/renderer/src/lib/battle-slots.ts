import type { LiveBattleState } from "@lockin/domain";

export function normalizeLocalActiveSlots(
  battle: LiveBattleState | null,
  partyLength: number,
): readonly number[] {
  if (!battle?.activeSlots || !Number.isInteger(partyLength) || partyLength <= 0) return [];

  // Both bridges report battler order: player, opponent, player or partner, second opponent.
  const [leftSlot, , rightSlot] = battle.activeSlots;
  const candidates = battle.isDouble && !battle.isPartner ? [leftSlot, rightSlot] : [leftSlot];
  return candidates.filter(
    (slot, index): slot is number =>
      slot !== undefined &&
      Number.isInteger(slot) &&
      slot >= 0 &&
      slot < partyLength &&
      candidates.indexOf(slot) === index,
  );
}
