export const GEN4_TYPE_NAMES: readonly string[] = [
  "Normal",
  "Fighting",
  "Flying",
  "Poison",
  "Ground",
  "Rock",
  "Bug",
  "Ghost",
  "Steel",
  "???",
  "Fire",
  "Water",
  "Grass",
  "Electric",
  "Psychic",
  "Ice",
  "Dragon",
  "Dark",
] as const;

export function getGen4TypeName(typeId: number | null | undefined): string | null {
  if (typeId === null || typeId === undefined || !Number.isInteger(typeId)) return null;
  return GEN4_TYPE_NAMES[typeId] ?? null;
}

// Platinum pl_personal.narc alternate form indices (after base species 0..495).
const PLATINUM_ALT_FORM_PERSONAL_INDEX: Readonly<Record<string, number>> = {
  "386:1": 496, // Deoxys Attack
  "386:2": 497, // Deoxys Defense
  "386:3": 498, // Deoxys Speed
  "413:1": 499, // Wormadam Sandy
  "413:2": 500, // Wormadam Trash
  "487:1": 501, // Giratina Origin
  "492:1": 502, // Shaymin Sky
  "479:1": 503, // Rotom Heat
  "479:2": 504, // Rotom Wash
  "479:3": 505, // Rotom Frost
  "479:4": 506, // Rotom Fan
  "479:5": 507, // Rotom Mow
};

export function resolvePrimaryType(
  speciesId: number,
  form: number,
  speciesPrimaryTypes?: readonly number[] | null,
): { readonly typeId: number | null; readonly typeName: string | null } {
  if (!speciesPrimaryTypes || speciesId <= 0) {
    return { typeId: null, typeName: null };
  }
  let personalIndex = speciesId;
  if (form > 0) {
    const altIndex = PLATINUM_ALT_FORM_PERSONAL_INDEX[`${speciesId}:${form}`];
    if (altIndex !== undefined) {
      personalIndex = altIndex;
    } else if (
      speciesId === 386 ||
      speciesId === 413 ||
      speciesId === 479 ||
      speciesId === 487 ||
      speciesId === 492
    ) {
      return { typeId: null, typeName: null };
    }
  }
  if (personalIndex >= speciesPrimaryTypes.length) {
    return { typeId: null, typeName: null };
  }
  const typeId = speciesPrimaryTypes[personalIndex];
  if (typeId === undefined || typeId < 0 || typeId >= GEN4_TYPE_NAMES.length) {
    return { typeId: null, typeName: null };
  }
  return { typeId, typeName: GEN4_TYPE_NAMES[typeId] ?? null };
}

export const resolveGen4PrimaryType = resolvePrimaryType;
