import { describe, expect, it } from "vitest";
import { serializeRegionWriteCommand } from "../safe-ram.ts";
import {
  PLATINUM_BAG_BYTE_SIZE,
  PLATINUM_RARE_CANDY_ID,
  buildPlatinumItemCatalog,
  buildPlatinumQuickPresets,
  computePlatinumBagPocketPatches,
  decodePlatinumBagPockets,
  encodePlatinumBagPocketPatches,
  readPlatinumItemQuantity,
} from "./items.ts";
import { extractPlatinumTmHmMoves, type PlatinumRomProfile } from "./platinum-profile.ts";

function makeBagWithEntries(
  entries: readonly {
    readonly offset: number;
    readonly itemId: number;
    readonly quantity: number;
  }[],
): Buffer {
  const buf = Buffer.alloc(PLATINUM_BAG_BYTE_SIZE, 0);
  for (const entry of entries) {
    buf.writeUInt16LE(entry.itemId, entry.offset);
    buf.writeUInt16LE(entry.quantity, entry.offset + 2);
  }
  return buf;
}

function makeStubProfile(): PlatinumRomProfile {
  const items = Array.from({ length: 468 }, (_, i) => (i === 0 ? "" : `Item ${i}`));
  items[2] = "Hyperball";
  items[23] = "Top-Genesung";
  items[24] = "Top-Trank";
  items[27] = "Hyperheiler";
  items[41] = "Top-Elixier";
  items[50] = "Sonderbonbon";
  items[77] = "Top-Schutz";
  items[328] = "TM01";
  items[420] = "VM01";
  const moves = Array.from({ length: 468 }, (_, i) => (i === 0 ? "-" : `Move ${i}`));
  moves[15] = "Zerschneider";
  moves[89] = "Erdbeben";
  const tmHmMoves = Array.from({ length: 100 }, (_, i) => (i === 0 ? 89 : i === 92 ? 15 : 1));
  return {
    profileId: "cpud_rev0",
    gameCode: "CPUD",
    revision: 0,
    saveDataPointer: 0x021c0934,
    fieldSystemPointer: 0x021c097c,
    speciesNames: [],
    abilities: [],
    items,
    moves,
    movePps: [],
    tmHmMoves,
    locations: [],
    specialLocations: [],
    eventLocations: [],
    speciesCatchRates: [],
    speciesPrimaryTypes: [],
    speciesBaseStats: [],
    speciesGrowthRates: [],
    speciesAbilities: [],
    speciesGenderRatios: [],
    speciesBaseFriendship: [],
    trainerMaxLevels: [],
  };
}

describe("Platinum Gen IV bag codec & catalog", () => {
  it("decodes pockets, localizes names from ROM profile, and splits HMs into their own pocket", () => {
    const profile = makeStubProfile();
    const bag = makeBagWithEntries([
      { offset: 0x51c, itemId: 50, quantity: 12 }, // Medicine slot 0: Sonderbonbon
      { offset: 0x000, itemId: 77, quantity: 5 }, // Items slot 0: Top-Schutz
      { offset: 0x35c, itemId: 328, quantity: 1 }, // TMs slot 0: TM01
      { offset: 0x35c + 4, itemId: 420, quantity: 1 }, // TMs slot 1: HM01 (decoded into HMs pocket)
    ]);

    const pockets = decodePlatinumBagPockets(bag, profile);
    const medicine = pockets.find((p) => p.id === "medicine");
    const tms = pockets.find((p) => p.id === "tms");
    const hms = pockets.find((p) => p.id === "hms");

    expect(medicine?.items).toEqual([
      {
        slotIndex: 0,
        itemId: 50,
        quantity: 12,
        name: "Sonderbonbon",
        spriteSlug: "rare-candy",
        maxQuantity: 999,
        editable: true,
      },
    ]);
    expect(tms?.capacity).toBe(92);
    expect(tms?.items).toEqual([
      {
        slotIndex: 0,
        itemId: 328,
        quantity: 1,
        name: "TM01: Erdbeben",
        spriteSlug: "tm-ground",
        maxQuantity: 99,
        editable: true,
      },
    ]);
    expect(hms?.capacity).toBe(8);
    expect(hms?.items).toEqual([
      {
        slotIndex: 1,
        itemId: 420,
        quantity: 1,
        name: "VM01: Zerschneider",
        spriteSlug: "hm-normal",
        maxQuantity: 1,
        editable: true,
      },
    ]);
    expect(readPlatinumItemQuantity(bag, PLATINUM_RARE_CANDY_ID)).toBe(12);
    expect(readPlatinumItemQuantity(bag, 420)).toBe(1);
    expect(readPlatinumItemQuantity(bag, 23)).toBe(0);
  });

  it("updates existing items, merges TM and HM edits, compacts removals, and sorts TMs/HMs ascending", () => {
    const bag = makeBagWithEntries([
      { offset: 0x51c, itemId: 17, quantity: 3 }, // Potion
      { offset: 0x51c + 4, itemId: 23, quantity: 2 }, // Full Restore
      { offset: 0x51c + 8, itemId: 27, quantity: 1 }, // Full Heal
      { offset: 0x35c, itemId: 350, quantity: 1 }, // TM23
      { offset: 0x35c + 4, itemId: 420, quantity: 1 }, // HM01
    ]);

    const patches = computePlatinumBagPocketPatches(bag, [
      { itemId: 23, quantity: 0 }, // Remove Full Restore -> compacts hole
      { itemId: 50, quantity: 900 }, // Add Rare Candy
      { itemId: 328, quantity: 5 }, // Add TM01 -> sorted before TM23 & HMs
      { itemId: 422, quantity: 1 }, // Add HM03 -> merged into same physical TM/HM pocket
    ]);

    expect(patches).toHaveLength(2);
    const medPatch = patches.find((p) => p.pocketId === "medicine");
    const tmPatch = patches.find((p) => p.pocketId === "tms");

    expect(medPatch?.slots).toEqual([
      { itemId: 17, quantity: 3 },
      { itemId: 27, quantity: 1 },
      { itemId: 50, quantity: 900 },
    ]);
    expect(tmPatch?.slots).toEqual([
      { itemId: 328, quantity: 5 },
      { itemId: 350, quantity: 1 },
      { itemId: 420, quantity: 1 },
      { itemId: 422, quantity: 1 },
    ]);

    const bytePatches = encodePlatinumBagPocketPatches(patches);
    expect(bytePatches).toHaveLength(2);
    const patchedBag = Buffer.from(bag);
    for (const bp of bytePatches) {
      patchedBag.set(bp.bytes, bp.offset);
    }
    expect(readPlatinumItemQuantity(patchedBag, 17)).toBe(3);
    expect(readPlatinumItemQuantity(patchedBag, 23)).toBe(0);
    expect(readPlatinumItemQuantity(patchedBag, 50)).toBe(900);
    expect(readPlatinumItemQuantity(patchedBag, 328)).toBe(5);
    expect(readPlatinumItemQuantity(patchedBag, 422)).toBe(1);
    const cmd = serializeRegionWriteCommand("req_1", {
      region: "bag",
      expectedEpoch: 3,
      expectedHash: "deadbeef",
      patches: bytePatches,
    });
    expect(cmd.startsWith("WRITE_REGION:req_1|bag|3|deadbeef|1308:")).toBe(true);
    expect(cmd).toContain("|860:");
  });

  it("rejects malformed duplicate slots or out-of-range quantities in existing RAM pockets", () => {
    const dupBag = makeBagWithEntries([
      { offset: 0x51c, itemId: 50, quantity: 2 },
      { offset: 0x51c + 4, itemId: 50, quantity: 7 },
    ]);
    expect(() => computePlatinumBagPocketPatches(dupBag, [{ itemId: 50, quantity: 0 }])).toThrow(
      /duplicate slots/i,
    );

    const badTmBag = makeBagWithEntries([{ offset: 0x35c, itemId: 328, quantity: 999 }]);
    expect(() => computePlatinumBagPocketPatches(badTmBag, [{ itemId: 329, quantity: 1 }])).toThrow(
      /out-of-range quantity/i,
    );
  });

  it("rejects Key Items, Safari/Cherish Balls, and out-of-range HM/TM quantities", () => {
    const bag = Buffer.alloc(PLATINUM_BAG_BYTE_SIZE, 0);
    expect(() => computePlatinumBagPocketPatches(bag, [{ itemId: 420, quantity: 2 }])).toThrow(
      /Invalid quantity/i,
    );
    expect(() => computePlatinumBagPocketPatches(bag, [{ itemId: 428, quantity: 1 }])).toThrow(
      /not editable/i,
    );
    expect(() => computePlatinumBagPocketPatches(bag, [{ itemId: 5, quantity: 10 }])).toThrow(
      /not editable/i,
    );
    expect(() => computePlatinumBagPocketPatches(bag, [{ itemId: 328, quantity: 100 }])).toThrow(
      /Invalid quantity/i,
    );
  });

  it("builds localized quick presets, exposes HMs in their own pocket, and excludes non-editable items from catalog", () => {
    const profile = makeStubProfile();
    const presets = buildPlatinumQuickPresets(profile);
    expect(presets[0]).toMatchObject({
      id: "rare_candy",
      label: "Sonderbonbon",
      itemId: 50,
      quantity: 999,
    });

    const catalog = buildPlatinumItemCatalog(profile);
    expect(catalog.some((c) => c.itemId === 50 && c.pocket === "medicine")).toBe(true);
    expect(catalog.some((c) => c.itemId === 328 && c.name === "TM01: Erdbeben")).toBe(true);
    expect(
      catalog.some(
        (c) =>
          c.itemId === 420 &&
          c.pocket === "hms" &&
          c.maxQuantity === 1 &&
          c.name === "VM01: Zerschneider",
      ),
    ).toBe(true);
    expect(catalog.some((c) => c.itemId === 428)).toBe(false);
    expect(catalog.some((c) => c.itemId === 5)).toBe(false);
  });

  it("extracts randomized TM/HM move IDs from Platinum ARM9 using the berry prefix and HM tail", () => {
    const fakeArm = Buffer.alloc(512, 0);
    // Prefix: D1 00 D2 00 D3 00 D4 00 at offset 64
    Buffer.from([0xd1, 0x00, 0xd2, 0x00, 0xd3, 0x00, 0xd4, 0x00]).copy(fakeArm, 64);
    const tableStart = 72;
    for (let i = 0; i < 92; i++) {
      fakeArm.writeUInt16LE(i === 0 ? 89 : i + 1, tableStart + i * 2);
    }
    const hms = [15, 19, 57, 70, 432, 249, 127, 431];
    for (let i = 0; i < hms.length; i++) {
      fakeArm.writeUInt16LE(hms[i] ?? 15, tableStart + (92 + i) * 2);
    }

    const extracted = extractPlatinumTmHmMoves(fakeArm);
    expect(extracted).toHaveLength(100);
    expect(extracted[0]).toBe(89);
    expect(extracted[92]).toBe(15);
    expect(extracted[99]).toBe(431);
  });
});
