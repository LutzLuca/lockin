import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { PROFILE_REGISTRY, type GameProfileEntry, type GameRomProfile } from "./game-profile.ts";
import { isEmeraldProfile } from "./gen3/emerald-profile.ts";
import { isBlack2Profile } from "./gen5/black2-profile.ts";

const emerald = process.env["LOCKIN_TEST_BPEE_ROM"] ?? "";
const black2 = process.env["LOCKIN_TEST_IREO_ROM"] ?? "";

function checkAceLevels(entry: GameProfileEntry, profile: GameRomProfile) {
  for (const spec of entry.milestones) {
    const levels = spec.trainerIds.map((id) => profile.trainerMaxLevels[id] ?? 0);
    expect(Math.max(...levels), spec.id).toBe(spec.aceLevel);
  }
}

describe("English retail rev 0 ROM extraction", () => {
  it.skipIf(!emerald)("loads BPEE catalogs, maps and trainer parties", async () => {
    const entry = PROFILE_REGISTRY.bpee_rev0;
    const profile = await Effect.runPromise(entry.load(emerald));
    if (!isEmeraldProfile(profile)) throw new Error("Expected Emerald");
    expect(profile.profileId).toBe("bpee_rev0");
    expect(profile.internalToNationalSpecies[277]).toBe(252);
    expect(profile.speciesNames[252]).toBe("TREECKO");
    expect(profile.abilities[65]).toBe("OVERGROW");
    expect(profile.moves[291]).toBe("DIVE");
    expect(profile.items[376]).toBe("OLD SEA MAP");
    expect(profile.locations[0]).toBe("LITTLEROOT TOWN");
    expect(profile.locations[199]).toBe("MIRAGE TOWER");
    expect(Object.keys(profile.mapLocations)).toHaveLength(482);
    expect(profile.mapLocations[16]).toBe(16);
    expect(profile.trainerMaxLevels).toHaveLength(855);
    checkAceLevels(entry, profile);
    expect(profile.tmHmMoves).toHaveLength(58);
    expect(profile.tmHmMoves.slice(50)).toEqual([15, 19, 57, 70, 148, 249, 127, 291]);
    expect(entry.bag?.buildCatalog(profile)).toContainEqual(
      expect.objectContaining({ itemId: 68, name: "RARE CANDY" }),
    );
  });

  it.skipIf(!black2)("loads IREO NitroFS catalogs, zones, parties and ARM9 machines", async () => {
    const entry = PROFILE_REGISTRY.ireo_rev0;
    const profile = await Effect.runPromise(entry.load(black2));
    if (!isBlack2Profile(profile)) throw new Error("Expected Black 2");
    expect(profile.profileId).toBe("ireo_rev0");
    expect(profile.speciesNames[495]).toBe("Snivy");
    expect(profile.speciesNames[649]).toBe("Genesect");
    expect(profile.abilities[65]).toBe("Overgrow");
    expect(profile.moves[559]).toBe("Fusion Bolt");
    expect(profile.items[50]).toBe("Rare Candy");
    expect(profile.zoneLocations).toHaveLength(615);
    expect(profile.zoneLocations[427]).toBe(117);
    expect(profile.locations[117]).toBe("Aspertia City");
    expect(profile.trainerMaxLevels).toHaveLength(814);
    checkAceLevels(entry, profile);
    expect(profile.tmHmMoves).toHaveLength(101);
    expect(profile.tmHmMoves[0]).toBe(468);
    expect(profile.tmHmMoves.slice(92)).toEqual([15, 19, 57, 70, 127, 291, 528, 249, 555]);
    expect(entry.bag?.buildCatalog(profile)).toContainEqual(
      expect.objectContaining({ itemId: 618, name: "TM93: Wild Charge" }),
    );
  });
});
