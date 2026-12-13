export const POKEMON_TYPE_NAMES: readonly string[] = [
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

export type FormPersonalIndexResolver = (speciesId: number, form: number) => number | null;

export function getPokemonTypeName(typeId: number | null | undefined): string | null {
  if (typeId === null || typeId === undefined || !Number.isInteger(typeId)) return null;
  return POKEMON_TYPE_NAMES[typeId] ?? null;
}

export function resolvePrimaryType(
  speciesId: number,
  form: number,
  speciesPrimaryTypes?: readonly number[] | null,
  resolveFormPersonalIndex?: FormPersonalIndexResolver | null,
): { readonly typeId: number | null; readonly typeName: string | null } {
  if (!speciesPrimaryTypes || speciesId <= 0) {
    return { typeId: null, typeName: null };
  }
  let personalIndex = speciesId;
  if (form > 0 && resolveFormPersonalIndex) {
    const resolved = resolveFormPersonalIndex(speciesId, form);
    if (resolved === null) {
      return { typeId: null, typeName: null };
    }
    personalIndex = resolved;
  }
  if (personalIndex < 0 || personalIndex >= speciesPrimaryTypes.length) {
    return { typeId: null, typeName: null };
  }
  const typeId = speciesPrimaryTypes[personalIndex];
  if (typeId === undefined || typeId < 0 || typeId >= POKEMON_TYPE_NAMES.length) {
    return { typeId: null, typeName: null };
  }
  return { typeId, typeName: POKEMON_TYPE_NAMES[typeId] ?? null };
}
