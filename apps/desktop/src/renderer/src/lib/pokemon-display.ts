import type { DecodedPartyPokemon } from "@lockin/domain";

const PRESERVED_UPPERCASE_WORDS = /^(TM|HM|VM|KP|AP|EP|LP|SP|X)$/i;

export function formatGameName(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return raw;
  // Only normalize ALL-CAPS strings from Gen 3/4 ROM tables; leave mixed-case labels untouched.
  const lettersOnly = trimmed.replace(/[^a-zA-ZäöüÄÖÜß]/g, "");
  if (lettersOnly.length < 2 || lettersOnly !== lettersOnly.toUpperCase()) {
    return trimmed;
  }
  return trimmed.replace(/[A-Za-zÄÖÜäöüß]+(?:'[A-Za-zÄÖÜäöüß]+)?/g, (word) => {
    if (PRESERVED_UPPERCASE_WORDS.test(word)) {
      return word.toUpperCase();
    }
    const first = word.charAt(0).toUpperCase();
    const rest = word.slice(1).toLowerCase();
    return `${first}${rest}`;
  });
}

export function formatPokemonDisplayName(displayName: string, speciesName?: string | null): string {
  const trimmed = displayName.trim();
  if (!trimmed) return displayName;
  if (speciesName) {
    const trimmedSpecies = speciesName.trim();
    if (trimmedSpecies.length > 0 && trimmed.toLowerCase() !== trimmedSpecies.toLowerCase()) {
      return trimmed;
    }
  }
  return formatGameName(trimmed);
}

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
