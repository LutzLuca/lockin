import type { DecodedPartyPokemon } from "@lockin/domain";

export function hpPercent(hp: number, maxHp: number): number {
  if (maxHp <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((hp / maxHp) * 100)));
}

export function hpBarTone(hp: number, maxHp: number): string {
  if (hp <= 0) return "bg-danger";
  const ratio = maxHp > 0 ? hp / maxHp : 0;
  if (ratio <= 0.2) return "bg-danger";
  if (ratio <= 0.5) return "bg-warn";
  return "bg-ok";
}

export function genderGlyph(gender: DecodedPartyPokemon["gender"]): string {
  if (gender === "male") return "♂";
  if (gender === "female") return "♀";
  return "";
}
