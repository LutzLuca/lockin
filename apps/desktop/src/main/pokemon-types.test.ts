import { describe, expect, it } from "vitest";
import { resolvePlatinumFormPersonalIndex } from "./gen4/platinum-profile.ts";
import { getPokemonTypeName, resolvePrimaryType } from "./pokemon-types.ts";

function resolveGen5LikeFormPersonalIndex(speciesId: number, form: number): number | null {
  if (speciesId === 646) {
    if (form === 1) return 680;
    if (form === 2) return 681;
    return null;
  }
  return speciesId;
}

describe("pokemon-types", () => {
  it("resolves base species primary types and handles missing or invalid inputs", () => {
    const types = Array.from({ length: 510 }, () => 0);
    types[25] = 13; // Electric
    types[393] = 11; // Water

    expect(resolvePrimaryType(25, 0, types)).toEqual({ typeId: 13, typeName: "Electric" });
    expect(resolvePrimaryType(393, 0, types)).toEqual({ typeId: 11, typeName: "Water" });
    expect(resolvePrimaryType(0, 0, types)).toEqual({ typeId: null, typeName: null });
    expect(resolvePrimaryType(25, 0, null)).toEqual({ typeId: null, typeName: null });
    expect(resolvePrimaryType(999, 0, types)).toEqual({ typeId: null, typeName: null });
    expect(getPokemonTypeName(9)).toBe("???");
    expect(getPokemonTypeName(99)).toBeNull();
    expect(getPokemonTypeName(null)).toBeNull();
  });

  it("resolves Platinum alternate forms via Platinum's owned personal-index resolver", () => {
    const types = Array.from({ length: 508 }, () => 0);
    types[413] = 6; // Wormadam Plant (Bug)
    types[499] = 4; // Wormadam Sandy (Ground)
    types[503] = 10; // Rotom Heat (Fire)
    types[507] = 12; // Rotom Mow (Grass)

    expect(resolvePrimaryType(413, 0, types, resolvePlatinumFormPersonalIndex)).toEqual({
      typeId: 6,
      typeName: "Bug",
    });
    expect(resolvePrimaryType(413, 1, types, resolvePlatinumFormPersonalIndex)).toEqual({
      typeId: 4,
      typeName: "Ground",
    });
    expect(resolvePrimaryType(479, 1, types, resolvePlatinumFormPersonalIndex)).toEqual({
      typeId: 10,
      typeName: "Fire",
    });
    expect(resolvePrimaryType(479, 5, types, resolvePlatinumFormPersonalIndex)).toEqual({
      typeId: 12,
      typeName: "Grass",
    });
    // Out-of-range alternate form for a known Platinum multi-form species returns unknown.
    expect(resolvePrimaryType(479, 6, types, resolvePlatinumFormPersonalIndex)).toEqual({
      typeId: null,
      typeName: null,
    });
  });

  it("supports profile-provided form resolvers for arbitrary personal table layouts", () => {
    const types = Array.from({ length: 700 }, () => 0);
    types[646] = 16; // Kyurem (Dragon)
    types[680] = 10; // Alternate form 1
    types[681] = 15; // Alternate form 2

    expect(resolvePrimaryType(646, 0, types, resolveGen5LikeFormPersonalIndex)).toEqual({
      typeId: 16,
      typeName: "Dragon",
    });
    expect(resolvePrimaryType(646, 1, types, resolveGen5LikeFormPersonalIndex)).toEqual({
      typeId: 10,
      typeName: "Fire",
    });
    expect(resolvePrimaryType(646, 2, types, resolveGen5LikeFormPersonalIndex)).toEqual({
      typeId: 15,
      typeName: "Ice",
    });
    expect(resolvePrimaryType(646, 3, types, resolveGen5LikeFormPersonalIndex)).toEqual({
      typeId: null,
      typeName: null,
    });
  });
});
