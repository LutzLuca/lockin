import { describe, expect, it } from "vitest";
import { serializeRegionWriteCommand } from "../safe-ram.ts";
import type { FrlgRomProfile } from "./frlg-profile.ts";
import {
  EMERALD_BAG_BYTE_SIZE,
  FRLG_BAG_BYTE_SIZE,
  FRLG_BERRY_POUCH_ITEM_ID,
  FRLG_KEY_ITEMS_OFFSET,
  FRLG_RARE_CANDY_ID,
  FRLG_TM_CASE_ITEM_ID,
  buildEmeraldItemCatalog,
  buildEmeraldQuickPresets,
  buildFrlgItemCatalog,
  buildFrlgQuickPresets,
  computeEmeraldBagPocketPatches,
  computeFrlgBagPocketPatches,
  decodeEmeraldBagPockets,
  decodeFrlgBagPockets,
  encodeEmeraldBagPocketPatches,
  encodeFrlgBagPocketPatches,
  readEmeraldItemQuantity,
  readFrlgItemQuantity,
} from "./items.ts";

function makeEncryptedBag(
  bagKey: number,
  entries: readonly {
    readonly offset: number;
    readonly itemId: number;
    readonly quantity: number;
  }[],
  options?: { readonly includeContainers?: boolean },
): Buffer {
  const keyLo = bagKey & 0xffff;
  const buf = Buffer.alloc(FRLG_BAG_BYTE_SIZE, 0);
  // Match real FRLG RAM: every empty slot quantity is 0 ^ keyLo.
  for (let off = 0; off < FRLG_BAG_BYTE_SIZE; off += 4) {
    buf.writeUInt16LE(0, off);
    buf.writeUInt16LE(keyLo, off + 2);
  }
  if (options?.includeContainers !== false) {
    buf.writeUInt16LE(FRLG_TM_CASE_ITEM_ID, FRLG_KEY_ITEMS_OFFSET);
    buf.writeUInt16LE((1 ^ keyLo) & 0xffff, FRLG_KEY_ITEMS_OFFSET + 2);
    buf.writeUInt16LE(FRLG_BERRY_POUCH_ITEM_ID, FRLG_KEY_ITEMS_OFFSET + 4);
    buf.writeUInt16LE((1 ^ keyLo) & 0xffff, FRLG_KEY_ITEMS_OFFSET + 6);
  }
  for (const entry of entries) {
    buf.writeUInt16LE(entry.itemId, entry.offset);
    buf.writeUInt16LE((entry.quantity ^ keyLo) & 0xffff, entry.offset + 2);
  }
  return buf;
}

function makeStubProfile(): FrlgRomProfile {
  const items = Array.from({ length: 375 }, (_, i) => (i === 0 ? "" : `Item ${i}`));
  items[2] = "HYPERBALL";
  items[19] = "TOP-GENESUNG";
  items[20] = "TOP-TRANK";
  items[23] = "HYPERHEILER";
  items[37] = "TOP-ELIXIER";
  items[68] = "SONDERBONBON";
  items[84] = "TOP-SCHUTZ";
  items[289] = "TM01";
  items[339] = "VM01";

  const moves = Array.from({ length: 355 }, (_, i) => (i === 0 ? "-" : `Move ${i}`));
  moves[15] = "ZERSCHNEIDER";
  moves[89] = "ERDBEBEN";
  const tmHmMoves = Array.from({ length: 58 }, (_, i) => (i === 0 ? 89 : i === 50 ? 15 : 1));

  return {
    profileId: "bprd_rev0",
    gameCode: "BPRD",
    revision: 0,
    speciesNames: [],
    internalToNationalSpecies: [],
    speciesPrimaryTypes: [],
    speciesAbilities: [],
    speciesGenderRatios: [],
    speciesBaseStats: [],
    speciesGrowthRates: [],
    speciesBaseFriendship: [],
    abilities: [],
    items,
    moves,
    movePps: [],
    tmHmMoves,
    locations: [],
    mapLocations: {},
    trainerMaxLevels: [],
  };
}

describe("FRLG Gen III bag codec & catalog", () => {
  it("decrypts XOR-masked bag slots, ignores empty keyLo slots, and splits HMs into their own pocket", () => {
    const bagKey = 0x45c1;
    const profile = makeStubProfile();
    const bag = makeEncryptedBag(bagKey, [
      { offset: 0x000, itemId: 68, quantity: 12 }, // Items: Sonderbonbon
      { offset: 0x004, itemId: 121, quantity: 1 }, // Items: Mail (read-only)
      { offset: 0x120, itemId: 2, quantity: 15 }, // Poké Balls: Hyperball
      { offset: 0x154, itemId: 339, quantity: 1 }, // TM Case: VM01 (editable in HMs pocket)
      { offset: 0x158, itemId: 289, quantity: 3 }, // TM Case: TM01 (editable in TMs pocket)
    ]);

    const pockets = decodeFrlgBagPockets(bag, profile, bagKey);
    const itemsPocket = pockets.find((p) => p.id === "items");
    const tmPocket = pockets.find((p) => p.id === "tms");
    const hmPocket = pockets.find((p) => p.id === "hms");

    expect(itemsPocket?.items).toEqual([
      {
        slotIndex: 0,
        itemId: 68,
        quantity: 12,
        name: "SONDERBONBON",
        spriteSlug: "rare-candy",
        maxQuantity: 999,
        editable: true,
      },
      {
        slotIndex: 1,
        itemId: 121,
        quantity: 1,
        name: "Item 121",
        spriteSlug: "orange-mail",
        maxQuantity: 999,
        editable: false,
      },
    ]);
    expect(tmPocket?.capacity).toBe(50);
    expect(tmPocket?.items).toEqual([
      {
        slotIndex: 1,
        itemId: 289,
        quantity: 3,
        name: "TM01: ERDBEBEN",
        spriteSlug: "tm-ground",
        maxQuantity: 999,
        editable: true,
      },
    ]);
    expect(hmPocket?.capacity).toBe(7);
    expect(hmPocket?.items).toEqual([
      {
        slotIndex: 0,
        itemId: 339,
        quantity: 1,
        name: "VM01: ZERSCHNEIDER",
        spriteSlug: "hm-normal",
        maxQuantity: 1,
        editable: true,
      },
    ]);
    expect(readFrlgItemQuantity(bag, FRLG_RARE_CANDY_ID, bagKey)).toBe(12);
    expect(readFrlgItemQuantity(bag, 339, bagKey)).toBe(1);
    expect(readFrlgItemQuantity(bag, 19, bagKey)).toBe(0);
  });

  it("computes compacted pocket patches merging TM and HM edits while preserving read-only items", () => {
    const bagKey = 0xbeef;
    const bag = makeEncryptedBag(bagKey, [
      { offset: 0x000, itemId: 13, quantity: 3 }, // Potion
      { offset: 0x004, itemId: 19, quantity: 2 }, // Full Restore
      { offset: 0x008, itemId: 121, quantity: 1 }, // Mail (read-only)
      { offset: 0x154, itemId: 339, quantity: 1 }, // HM01
    ]);

    const patches = computeFrlgBagPocketPatches(
      bag,
      [
        { itemId: 19, quantity: 0 }, // Remove Full Restore
        { itemId: 68, quantity: 999 }, // Add Rare Candy
        { itemId: 289, quantity: 5 }, // Add TM01
        { itemId: 340, quantity: 1 }, // Add HM02 into same physical TM/HM RAM pocket
      ],
      bagKey,
    );

    expect(patches).toHaveLength(2);
    expect(patches.find((p) => p.pocketId === "items")?.slots).toEqual([
      { itemId: 13, quantity: 3 },
      { itemId: 121, quantity: 1 },
      { itemId: 68, quantity: 999 },
    ]);
    expect(patches.find((p) => p.pocketId === "tms")?.slots).toEqual([
      { itemId: 339, quantity: 1 },
      { itemId: 289, quantity: 5 },
      { itemId: 340, quantity: 1 },
    ]);

    const bytePatches = encodeFrlgBagPocketPatches(patches, bagKey);
    expect(bytePatches).toHaveLength(2);
    // Apply encoded encrypted byte patches onto a copy of the bag buffer and verify round-trip decoding.
    const patchedBag = Buffer.from(bag);
    for (const bp of bytePatches) {
      patchedBag.set(bp.bytes, bp.offset);
    }
    expect(readFrlgItemQuantity(patchedBag, 13, bagKey)).toBe(3);
    expect(readFrlgItemQuantity(patchedBag, 19, bagKey)).toBe(0);
    expect(readFrlgItemQuantity(patchedBag, 68, bagKey)).toBe(999);
    expect(readFrlgItemQuantity(patchedBag, 289, bagKey)).toBe(5);
    expect(readFrlgItemQuantity(patchedBag, 340, bagKey)).toBe(1);
    const cmd = serializeRegionWriteCommand("req_2", {
      region: "bag",
      expectedEpoch: 4,
      expectedHash: "hash_45c1",
      patches: bytePatches,
    });
    expect(cmd.startsWith("WRITE_REGION:req_2|bag|4|hash_45c1|0:")).toBe(true);
    expect(cmd).toContain("|340:");

    // HMs enforce quantity 0..1; unused HM08 Dive (346) stays non-editable.
    expect(() => computeFrlgBagPocketPatches(bag, [{ itemId: 339, quantity: 2 }], bagKey)).toThrow(
      /Invalid quantity/i,
    );
    expect(() => computeFrlgBagPocketPatches(bag, [{ itemId: 346, quantity: 1 }], bagKey)).toThrow(
      /not editable/i,
    );
    expect(() => computeFrlgBagPocketPatches(bag, [{ itemId: 5, quantity: 1 }], bagKey)).toThrow(
      /not editable/i,
    );
    expect(() => computeFrlgBagPocketPatches(bag, [{ itemId: 121, quantity: 1 }], bagKey)).toThrow(
      /not editable/i,
    );
    expect(() => computeFrlgBagPocketPatches(bag, [{ itemId: 175, quantity: 1 }], bagKey)).toThrow(
      /not editable/i,
    );
    expect(() => computeFrlgBagPocketPatches(bag, [{ itemId: 260, quantity: 1 }], bagKey)).toThrow(
      /not editable/i,
    );
    expect(() =>
      computeFrlgBagPocketPatches(bag, [{ itemId: 289, quantity: 1000 }], bagKey),
    ).toThrow(/Invalid quantity/i);

    // Existing TM stack above 99 (valid up to 999 in FRLG) does not block TM Case edits.
    const bigTmBag = makeEncryptedBag(bagKey, [{ offset: 0x154, itemId: 289, quantity: 250 }]);
    expect(
      computeFrlgBagPocketPatches(bigTmBag, [{ itemId: 290, quantity: 5 }], bagKey)[0]?.slots,
    ).toEqual([
      { itemId: 289, quantity: 250 },
      { itemId: 290, quantity: 5 },
    ]);

    // Missing TM Case or Berry Pouch blocks edits and reports lockedReason on those pockets.
    const earlyBag = makeEncryptedBag(bagKey, [], { includeContainers: false });
    const earlyPockets = decodeFrlgBagPockets(earlyBag, makeStubProfile(), bagKey);
    expect(earlyPockets.find((p) => p.id === "tms")?.lockedReason).toMatch(/TM Case/i);
    expect(earlyPockets.find((p) => p.id === "hms")?.lockedReason).toMatch(/TM Case/i);
    expect(earlyPockets.find((p) => p.id === "berries")?.lockedReason).toMatch(/Berry Pouch/i);
    expect(earlyPockets.find((p) => p.id === "items")?.lockedReason).toBeUndefined();
    expect(() =>
      computeFrlgBagPocketPatches(earlyBag, [{ itemId: 289, quantity: 1 }], bagKey),
    ).toThrow(/TM Case/i);
    expect(() =>
      computeFrlgBagPocketPatches(earlyBag, [{ itemId: 339, quantity: 1 }], bagKey),
    ).toThrow(/TM Case/i);
    expect(() =>
      computeFrlgBagPocketPatches(earlyBag, [{ itemId: 133, quantity: 5 }], bagKey),
    ).toThrow(/Berry Pouch/i);

    // Replacing an item in a full 42/42 Items pocket succeeds regardless of edit order.
    const fullItemsSlots = Array.from({ length: 42 }, (_, idx) => ({
      offset: idx * 4,
      itemId: 13 + idx,
      quantity: 1,
    }));
    const fullBag = makeEncryptedBag(bagKey, fullItemsSlots);
    const swapPatches = computeFrlgBagPocketPatches(
      fullBag,
      [
        { itemId: 68, quantity: 5 }, // Add new item first
        { itemId: 13, quantity: 0 }, // Remove existing item second
      ],
      bagKey,
    );
    expect(swapPatches[0]?.slots).toHaveLength(42);
    expect(swapPatches[0]?.slots.some((s) => s.itemId === 68 && s.quantity === 5)).toBe(true);
    expect(swapPatches[0]?.slots.some((s) => s.itemId === 13)).toBe(false);
  });

  it("builds localized quick presets, exposes FRLG HMs in their own pocket, and excludes Key Items and placeholders", () => {
    const profile = makeStubProfile();
    const presets = buildFrlgQuickPresets(profile);
    expect(presets[0]).toMatchObject({
      id: "rare_candy",
      label: "SONDERBONBON",
      itemId: 68,
      pocket: "items",
      quantity: 999,
    });

    const catalog = buildFrlgItemCatalog(profile);
    expect(catalog.some((c) => c.itemId === 68 && c.pocket === "items")).toBe(true);
    expect(catalog.some((c) => c.itemId === 289 && c.name === "TM01: ERDBEBEN")).toBe(true);
    expect(
      catalog.some(
        (c) =>
          c.itemId === 339 &&
          c.pocket === "hms" &&
          c.maxQuantity === 1 &&
          c.name === "VM01: ZERSCHNEIDER",
      ),
    ).toBe(true);
    expect(catalog.some((c) => c.itemId === 346)).toBe(false);
    expect(catalog.some((c) => c.itemId === 5)).toBe(false);
    expect(catalog.some((c) => c.itemId === 52)).toBe(false);
    expect(catalog.some((c) => c.itemId === 121)).toBe(false);
    expect(catalog.some((c) => c.itemId === 175)).toBe(false);
    expect(catalog.some((c) => c.itemId === 260)).toBe(false);
  });

  it("supports Emerald Bag pockets, HM08 Dive, no container locks, and multi-stack Items/Balls", () => {
    const bagKey = 0x19a5;
    const bag = Buffer.alloc(EMERALD_BAG_BYTE_SIZE, 0);
    // Two Potion stacks (13: 99 + 12) and two Poké Ball stacks (4: 99 + 15) plus HM08 Dive (346).
    const writeSlot = (offset: number, itemId: number, qty: number) => {
      bag.writeUInt16LE(itemId, offset);
      bag.writeUInt16LE((qty ^ bagKey) & 0xffff, offset + 2);
    };
    writeSlot(0x000, 13, 99);
    writeSlot(0x004, 13, 12);
    writeSlot(0x008, 68, 40);
    writeSlot(0x0f0, 4, 99);
    writeSlot(0x0f4, 4, 15);
    writeSlot(0x130, 346, 1);

    const pockets = decodeEmeraldBagPockets(bag, null, bagKey);
    expect(pockets.every((p) => p.lockedReason === undefined)).toBe(true);
    expect(pockets.find((p) => p.id === "hms")?.items.map((i) => i.itemId)).toEqual([346]);
    expect(readEmeraldItemQuantity(bag, 13, bagKey)).toBe(111);
    expect(readEmeraldItemQuantity(bag, 4, bagKey)).toBe(114);

    // Editing Rare Candy (68) preserves unrelated multi-stack Potions (13); editing Potions collapses stacks.
    const patches = computeEmeraldBagPocketPatches(
      bag,
      [
        { itemId: 68, quantity: 99 },
        { itemId: 346, quantity: 1 },
      ],
      bagKey,
    );
    const itemsPatch = patches.find((p) => p.pocketId === "items");
    expect(itemsPatch?.slots).toEqual([
      { itemId: 13, quantity: 99 },
      { itemId: 13, quantity: 12 },
      { itemId: 68, quantity: 99 },
    ]);
    expect(encodeEmeraldBagPocketPatches(patches, bagKey)).toHaveLength(2);

    const collapsed = computeEmeraldBagPocketPatches(bag, [{ itemId: 13, quantity: 50 }], bagKey);
    expect(collapsed[0]?.slots).toEqual([
      { itemId: 13, quantity: 50 },
      { itemId: 68, quantity: 40 },
    ]);

    expect(() =>
      computeEmeraldBagPocketPatches(bag, [{ itemId: 68, quantity: 100 }], bagKey),
    ).toThrow(/0\.\.99/);

    expect(buildEmeraldQuickPresets(null)[0]?.quantity).toBe(99);
    expect(buildEmeraldItemCatalog(null).some((c) => c.itemId === 346 && c.pocket === "hms")).toBe(
      true,
    );
  });
});
