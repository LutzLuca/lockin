import { describe, expect, it } from "vitest";
import { ALLOWED_ITEM_SPRITES } from "../item-sprites.ts";
import { serializeRegionWriteCommand } from "../safe-ram.ts";
import type { Black2RomProfile } from "./black2-profile.ts";
import {
  BLACK2_BAG_ADAPTER,
  BLACK2_BAG_BYTE_SIZE,
  BLACK2_FREE_SPACE_BYTE_SIZE,
  BLACK2_FREE_SPACE_OFFSET,
  BLACK2_KEY_ITEMS_CAPACITY,
  BLACK2_KEY_ITEMS_OFFSET,
  BLACK2_MAX_ITEM_ID,
  BLACK2_RARE_CANDY_ID,
  BLACK2_STARTER_RARE_CANDY_QTY,
  buildBlack2HeldItemCatalog,
  buildBlack2ItemCatalog,
  buildBlack2QuickPresets,
  computeBlack2BagPocketPatches,
  decodeBlack2BagPockets,
  encodeBlack2BagPocketPatches,
  getBlack2TmHmMoveIndex,
  readBlack2ItemQuantity,
  resolveBlack2ItemName,
  resolveBlack2ItemSpriteSlug,
} from "./items.ts";

function makeBagWithEntries(
  entries: readonly {
    readonly offset: number;
    readonly itemId: number;
    readonly quantity: number;
  }[],
): Buffer {
  const buf = Buffer.alloc(BLACK2_BAG_BYTE_SIZE, 0);
  for (const entry of entries) {
    buf.writeUInt16LE(entry.itemId, entry.offset);
    buf.writeUInt16LE(entry.quantity, entry.offset + 2);
  }
  return buf;
}

function makeStubProfile(overrides: Partial<Black2RomProfile> = {}): Black2RomProfile {
  const items = Array.from({ length: BLACK2_MAX_ITEM_ID + 1 }, (_, i) => {
    if (i === 0) return "";
    if (i >= 113 && i <= 115) return "???";
    if (i >= 120 && i <= 133) return "???";
    if (i === 426 || i === 427 || i === 622) return "???";
    return `Item ${i}`;
  });
  items[2] = "Hyperball";
  items[4] = "Pokéball";
  items[5] = "Safariball";
  items[23] = "Top-Genesung";
  items[24] = "Top-Trank";
  items[27] = "Hyperheiler";
  items[41] = "Top-Elixier";
  items[50] = "Sonderbonbon";
  items[57] = "X-Angriff";
  items[77] = "Top-Schutz";
  items[116] = "Aquamodul";
  items[137] = "Grußbrief";
  items[158] = "Tsitrubeere";
  items[234] = "Überreste";
  items[328] = "TM01";
  items[419] = "TM92";
  items[420] = "VM01";
  items[425] = "VM06";
  items[538] = "Evolith";
  items[576] = "Traumball";
  items[577] = "Pokéwedel";
  items[591] = "Stratos-Eis";
  items[592] = "Angriffplus2";
  items[618] = "TM93";
  items[619] = "TM94";
  items[620] = "TM95";
  items[627] = "Medaillenbox";

  const moves = Array.from({ length: 560 }, (_, i) => (i === 0 ? "-" : `Move ${i}`));
  moves[15] = "Zerschneider";
  moves[89] = "Erdbeben";
  moves[291] = "Taucher";
  moves[468] = "Klauenwetzer";
  moves[528] = "Stromstoß";
  moves[555] = "Standpauke";

  const moveTypes = Array.from({ length: 560 }, () => 0);
  moveTypes[15] = 0; // Normal
  moveTypes[89] = 4; // Ground
  moveTypes[291] = 10; // Water
  moveTypes[468] = 16; // Dark
  moveTypes[528] = 12; // Electric
  moveTypes[555] = 16; // Dark

  const tmHmMoves = Array.from({ length: 101 }, () => 1);
  tmHmMoves[0] = 89; // Randomized TM01 -> Erdbeben
  tmHmMoves[92] = 15; // HM01 -> Zerschneider
  tmHmMoves[97] = 291; // HM06 -> Taucher
  tmHmMoves[98] = 528; // TM93 -> Stromstoß
  tmHmMoves[100] = 555; // TM95 -> Standpauke

  return {
    profileId: "ired_rev0",
    gameCode: "IRED",
    revision: 0,
    zoneLocations: [],
    speciesNames: [],
    abilities: [],
    items,
    moves,
    movePps: [],
    moveTypes,
    tmHmMoves,
    locations: [],
    speciesPrimaryTypes: [],
    speciesBaseStats: [],
    speciesGrowthRates: [],
    speciesCatchRates: [],
    speciesAbilities: [],
    speciesGenderRatios: [],
    speciesBaseFriendship: [],
    trainerMaxLevels: [],
    ...overrides,
  };
}

function setFreeSpaceBit(buf: Buffer, itemId: number): void {
  const wordOffset = BLACK2_FREE_SPACE_OFFSET + (itemId >>> 5) * 4;
  const current = buf.readUInt32LE(wordOffset);
  buf.writeUInt32LE((current | (1 << (itemId & 31))) >>> 0, wordOffset);
}

describe("Black 2 Gen V bag codec & catalog", () => {
  it("decodes all logical pockets, splits shared physical pockets, and resolves randomized TM/HM names and types", () => {
    const profile = makeStubProfile();
    const bag = makeBagWithEntries([
      { offset: 0x000, itemId: 77, quantity: 5 }, // Items: Top-Schutz
      { offset: 0x004, itemId: 2, quantity: 10 }, // Poké Balls: Hyperball
      { offset: 0x008, itemId: 57, quantity: 3 }, // Battle Items: X-Angriff
      { offset: 0x00c, itemId: 137, quantity: 1 }, // Mail (read-only in Items)
      { offset: 0x010, itemId: 5, quantity: 2 }, // Safari Ball (read-only in Poké Balls)
      { offset: 0x014, itemId: 592, quantity: 1 }, // Wonder Launcher (read-only in Battle Items)
      { offset: 0x624, itemId: 328, quantity: 1 }, // TM01 (randomized -> Erdbeben)
      { offset: 0x628, itemId: 618, quantity: 1 }, // TM93 (Gen V move -> Stromstoß)
      { offset: 0x62c, itemId: 420, quantity: 1 }, // HM01 -> Zerschneider
      { offset: 0x630, itemId: 425, quantity: 1 }, // HM06 -> Taucher
      { offset: 0x7d8, itemId: 50, quantity: 12 }, // Medicine: Sonderbonbon
      { offset: 0x7dc, itemId: 591, quantity: 4 }, // Medicine: Stratos-Eis
      { offset: 0x898, itemId: 158, quantity: 8 }, // Berries: Tsitrubeere
    ]);

    const pockets = BLACK2_BAG_ADAPTER.decodePockets(bag, profile);
    const medicine = pockets.find((p) => p.id === "medicine");
    const items = pockets.find((p) => p.id === "items");
    const pokeballs = pockets.find((p) => p.id === "pokeballs");
    const battleItems = pockets.find((p) => p.id === "battle_items");
    const berries = pockets.find((p) => p.id === "berries");
    const tms = pockets.find((p) => p.id === "tms");
    const hms = pockets.find((p) => p.id === "hms");

    expect(medicine?.capacity).toBe(48);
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
      {
        slotIndex: 1,
        itemId: 591,
        quantity: 4,
        name: "Stratos-Eis",
        spriteSlug: "casteliacone",
        maxQuantity: 999,
        editable: true,
      },
    ]);

    expect(items?.capacity).toBe(310);
    expect(items?.items).toEqual([
      {
        slotIndex: 0,
        itemId: 77,
        quantity: 5,
        name: "Top-Schutz",
        spriteSlug: "max-repel",
        maxQuantity: 999,
        editable: true,
      },
      {
        slotIndex: 3,
        itemId: 137,
        quantity: 1,
        name: "Grußbrief",
        spriteSlug: "grass-mail",
        maxQuantity: 999,
        editable: false,
      },
    ]);

    expect(pokeballs?.items).toEqual([
      {
        slotIndex: 1,
        itemId: 2,
        quantity: 10,
        name: "Hyperball",
        spriteSlug: "ultra-ball",
        maxQuantity: 999,
        editable: true,
      },
      {
        slotIndex: 4,
        itemId: 5,
        quantity: 2,
        name: "Safariball",
        spriteSlug: "safari-ball",
        maxQuantity: 999,
        editable: false,
      },
    ]);

    expect(battleItems?.items).toEqual([
      {
        slotIndex: 2,
        itemId: 57,
        quantity: 3,
        name: "X-Angriff",
        spriteSlug: "x-attack",
        maxQuantity: 999,
        editable: true,
      },
      {
        slotIndex: 5,
        itemId: 592,
        quantity: 1,
        name: "Angriffplus2",
        spriteSlug: null,
        maxQuantity: 999,
        editable: false,
      },
    ]);

    expect(berries?.capacity).toBe(64);
    expect(berries?.items).toHaveLength(1);
    expect(berries?.items[0]).toMatchObject({
      itemId: 158,
      quantity: 8,
      name: "Tsitrubeere",
      spriteSlug: "sitrus-berry",
      editable: true,
    });

    expect(tms?.capacity).toBe(95);
    expect(tms?.items).toEqual([
      {
        slotIndex: 0,
        itemId: 328,
        quantity: 1,
        name: "TM01: Erdbeben",
        spriteSlug: "tm-ground",
        maxQuantity: 1,
        editable: true,
      },
      {
        slotIndex: 1,
        itemId: 618,
        quantity: 1,
        name: "TM93: Stromstoß",
        spriteSlug: "tm-electric",
        maxQuantity: 1,
        editable: true,
      },
    ]);

    expect(hms?.capacity).toBe(6);
    expect(hms?.items).toEqual([
      {
        slotIndex: 2,
        itemId: 420,
        quantity: 1,
        name: "VM01: Zerschneider",
        spriteSlug: "hm-normal",
        maxQuantity: 1,
        editable: true,
      },
      {
        slotIndex: 3,
        itemId: 425,
        quantity: 1,
        name: "VM06: Taucher",
        spriteSlug: "hm-water",
        maxQuantity: 1,
        editable: true,
      },
    ]);

    expect(BLACK2_BAG_ADAPTER.readItemQuantity(bag, BLACK2_RARE_CANDY_ID)).toBe(12);
    expect(BLACK2_BAG_ADAPTER.readItemQuantity(bag, 2)).toBe(10);
    expect(BLACK2_BAG_ADAPTER.readItemQuantity(bag, 57)).toBe(3);
    expect(BLACK2_BAG_ADAPTER.readItemQuantity(bag, 618)).toBe(1);
    expect(BLACK2_BAG_ADAPTER.readItemQuantity(bag, 425)).toBe(1);
    expect(BLACK2_BAG_ADAPTER.readItemQuantity(bag, 23)).toBe(0);
    expect(getBlack2TmHmMoveIndex(328)).toBe(0);
    expect(getBlack2TmHmMoveIndex(419)).toBe(91);
    expect(getBlack2TmHmMoveIndex(420)).toBe(92);
    expect(getBlack2TmHmMoveIndex(425)).toBe(97);
    expect(getBlack2TmHmMoveIndex(426)).toBeNull();
    expect(getBlack2TmHmMoveIndex(427)).toBeNull();
    expect(getBlack2TmHmMoveIndex(618)).toBe(98);
    expect(getBlack2TmHmMoveIndex(620)).toBe(100);
  });

  it("merges Items/Balls/Battle edits, sorts TMs before HMs including TM93..95, and preserves Key Items and Free Space", () => {
    const bag = makeBagWithEntries([
      { offset: 0x000, itemId: 137, quantity: 1 }, // Read-only Mail in Items
      { offset: 0x004, itemId: 77, quantity: 5 }, // Max Repel
      { offset: 0x008, itemId: 2, quantity: 4 }, // Ultra Ball
      { offset: 0x00c, itemId: 57, quantity: 2 }, // X Attack
      { offset: BLACK2_KEY_ITEMS_OFFSET, itemId: 627, quantity: 1 }, // Key Item: Medal Box
      { offset: 0x624, itemId: 420, quantity: 1 }, // HM01
      { offset: 0x628, itemId: 350, quantity: 1 }, // TM23
      { offset: 0x7d8, itemId: 17, quantity: 3 }, // Potion
      { offset: 0x7dc, itemId: 23, quantity: 2 }, // Full Restore
      { offset: 0x7e0, itemId: 50, quantity: 5 }, // Rare Candy
    ]);
    setFreeSpaceBit(bag, 2);
    setFreeSpaceBit(bag, 50);
    setFreeSpaceBit(bag, 618);
    setFreeSpaceBit(bag, 627);
    const originalKeyItems = Buffer.from(
      bag.subarray(
        BLACK2_KEY_ITEMS_OFFSET,
        BLACK2_KEY_ITEMS_OFFSET + BLACK2_KEY_ITEMS_CAPACITY * 4,
      ),
    );
    const originalFreeSpace = Buffer.from(
      bag.subarray(
        BLACK2_FREE_SPACE_OFFSET,
        BLACK2_FREE_SPACE_OFFSET + BLACK2_FREE_SPACE_BYTE_SIZE,
      ),
    );

    const patches = computeBlack2BagPocketPatches(bag, [
      { itemId: 77, quantity: 0 }, // Remove Max Repel
      { itemId: 2, quantity: 99 }, // Update Ultra Ball
      { itemId: 577, quantity: 15 }, // Add Poké Toy (Battle Items -> physical Items)
      { itemId: 538, quantity: 1 }, // Add Eviolite (Items)
      { itemId: 620, quantity: 1 }, // Add TM95
      { itemId: 328, quantity: 1 }, // Add TM01
      { itemId: 618, quantity: 1 }, // Add TM93
      { itemId: 425, quantity: 1 }, // Add HM06
      { itemId: 23, quantity: 0 }, // Remove Full Restore
      { itemId: 50, quantity: 999 }, // Top up Rare Candy
    ]);

    expect(patches).toHaveLength(3);
    const itemsPatch = patches.find((p) => p.pocketId === "items");
    const tmPatch = patches.find((p) => p.pocketId === "tms");
    const medPatch = patches.find((p) => p.pocketId === "medicine");

    expect(itemsPatch).toMatchObject({ offset: 0x000, capacity: 310 });
    expect(itemsPatch?.slots).toEqual([
      { itemId: 137, quantity: 1 },
      { itemId: 2, quantity: 99 },
      { itemId: 57, quantity: 2 },
      { itemId: 577, quantity: 15 },
      { itemId: 538, quantity: 1 },
    ]);

    // TM01..TM92, then TM93..TM95, then HM01..HM06 (matching PML_ItemGetTMBitMask).
    expect(tmPatch).toMatchObject({ offset: 0x624, capacity: 109 });
    expect(tmPatch?.slots).toEqual([
      { itemId: 328, quantity: 1 },
      { itemId: 350, quantity: 1 },
      { itemId: 618, quantity: 1 },
      { itemId: 620, quantity: 1 },
      { itemId: 420, quantity: 1 },
      { itemId: 425, quantity: 1 },
    ]);

    expect(medPatch).toMatchObject({ offset: 0x7d8, capacity: 48 });
    expect(medPatch?.slots).toEqual([
      { itemId: 17, quantity: 3 },
      { itemId: 50, quantity: 999 },
    ]);

    const bytePatches = encodeBlack2BagPocketPatches(patches);
    expect(bytePatches.map((p) => [p.offset, p.bytes.byteLength])).toEqual([
      [0x000, 310 * 4],
      [0x624, 109 * 4],
      [0x7d8, 48 * 4],
    ]);

    // Assert no patch touches Key Items (0x4D8..0x623) or Free Space (0x998..0x9EB).
    for (const bp of bytePatches) {
      const end = bp.offset + bp.bytes.byteLength;
      expect(
        end <= BLACK2_KEY_ITEMS_OFFSET ||
          bp.offset >= BLACK2_KEY_ITEMS_OFFSET + BLACK2_KEY_ITEMS_CAPACITY * 4,
      ).toBe(true);
      expect(end <= BLACK2_FREE_SPACE_OFFSET).toBe(true);
    }

    const patchedBag = Buffer.from(bag);
    for (const bp of bytePatches) {
      patchedBag.set(bp.bytes, bp.offset);
    }

    expect(readBlack2ItemQuantity(patchedBag, 77)).toBe(0);
    expect(readBlack2ItemQuantity(patchedBag, 2)).toBe(99);
    expect(readBlack2ItemQuantity(patchedBag, 577)).toBe(15);
    expect(readBlack2ItemQuantity(patchedBag, 538)).toBe(1);
    expect(readBlack2ItemQuantity(patchedBag, 618)).toBe(1);
    expect(readBlack2ItemQuantity(patchedBag, 425)).toBe(1);
    expect(readBlack2ItemQuantity(patchedBag, 23)).toBe(0);
    expect(readBlack2ItemQuantity(patchedBag, 50)).toBe(999);
    expect(
      patchedBag.subarray(
        BLACK2_KEY_ITEMS_OFFSET,
        BLACK2_KEY_ITEMS_OFFSET + BLACK2_KEY_ITEMS_CAPACITY * 4,
      ),
    ).toEqual(originalKeyItems);
    expect(
      patchedBag.subarray(
        BLACK2_FREE_SPACE_OFFSET,
        BLACK2_FREE_SPACE_OFFSET + BLACK2_FREE_SPACE_BYTE_SIZE,
      ),
    ).toEqual(originalFreeSpace);

    const cmd = serializeRegionWriteCommand("req_b2", {
      region: "bag",
      expectedEpoch: 2,
      expectedHash: "cafebabe",
      patches: bytePatches,
    });
    expect(cmd.startsWith("WRITE_REGION:req_b2|bag|2|cafebabe|0:")).toBe(true);
    expect(cmd).toContain("|1572:");
    expect(cmd).toContain("|2008:");
  });

  it("supports automatic starter Rare Candy grant via GameBagAdapter", () => {
    expect(BLACK2_BAG_ADAPTER.rareCandyItemId).toBe(50);
    expect(BLACK2_BAG_ADAPTER.starterRareCandyQty).toBe(999);

    const bag = Buffer.alloc(BLACK2_BAG_BYTE_SIZE, 0);
    setFreeSpaceBit(bag, BLACK2_RARE_CANDY_ID);
    const freeSpaceBefore = Buffer.from(
      bag.subarray(
        BLACK2_FREE_SPACE_OFFSET,
        BLACK2_FREE_SPACE_OFFSET + BLACK2_FREE_SPACE_BYTE_SIZE,
      ),
    );

    expect(BLACK2_BAG_ADAPTER.readItemQuantity(bag, BLACK2_BAG_ADAPTER.rareCandyItemId)).toBe(0);
    const bytePatches = BLACK2_BAG_ADAPTER.computeBytePatches(bag, [
      {
        itemId: BLACK2_BAG_ADAPTER.rareCandyItemId,
        quantity: BLACK2_BAG_ADAPTER.starterRareCandyQty,
      },
    ]);
    expect(bytePatches).toHaveLength(1);
    expect(bytePatches[0]?.offset).toBe(0x7d8);
    expect(bytePatches[0]?.bytes.byteLength).toBe(48 * 4);

    const patched = Buffer.from(bag);
    for (const bp of bytePatches) {
      patched.set(bp.bytes, bp.offset);
    }
    expect(BLACK2_BAG_ADAPTER.readItemQuantity(patched, BLACK2_BAG_ADAPTER.rareCandyItemId)).toBe(
      BLACK2_STARTER_RARE_CANDY_QTY,
    );
    expect(
      patched.subarray(
        BLACK2_FREE_SPACE_OFFSET,
        BLACK2_FREE_SPACE_OFFSET + BLACK2_FREE_SPACE_BYTE_SIZE,
      ),
    ).toEqual(freeSpaceBefore);
  });

  it("isolates a pre-existing over-limit stack to its own pocket", () => {
    const bag = makeBagWithEntries([{ offset: 0x7d8, itemId: 50, quantity: 65524 }]);
    expect(() => BLACK2_BAG_ADAPTER.computeBytePatches(bag, [{ itemId: 17, quantity: 1 }])).toThrow(
      /out-of-range quantity/,
    );
    const patches = BLACK2_BAG_ADAPTER.computeBytePatches(bag, [{ itemId: 4, quantity: 25 }]);
    for (const patch of patches) bag.set(patch.bytes, patch.offset);
    expect(BLACK2_BAG_ADAPTER.readItemQuantity(bag, 50)).toBe(65524);
    expect(BLACK2_BAG_ADAPTER.readItemQuantity(bag, 4)).toBe(25);
  });

  it("rejects Key Items, dummy items, Mail, unobtainable balls, Wonder Launcher items, bad quantities, and malformed RAM", () => {
    const bag = Buffer.alloc(BLACK2_BAG_BYTE_SIZE, 0);
    expect(() => decodeBlack2BagPockets(Buffer.alloc(BLACK2_BAG_BYTE_SIZE - 1, 0))).toThrow(
      /Expected at least 2540 bag bytes/i,
    );

    // Non-editable items
    for (const invalidId of [
      5, 16, 113, 125, 137, 426, 427, 428, 485, 492, 505, 576, 592, 622, 627, 638, 639,
    ]) {
      expect(() =>
        computeBlack2BagPocketPatches(bag, [{ itemId: invalidId, quantity: 1 }]),
      ).toThrow(/not editable/i);
    }

    // Gen V TMs and HMs are reusable with max quantity 1
    expect(() => computeBlack2BagPocketPatches(bag, [{ itemId: 328, quantity: 2 }])).toThrow(
      /Invalid quantity/i,
    );
    expect(() => computeBlack2BagPocketPatches(bag, [{ itemId: 618, quantity: 2 }])).toThrow(
      /Invalid quantity/i,
    );
    expect(() => computeBlack2BagPocketPatches(bag, [{ itemId: 420, quantity: 2 }])).toThrow(
      /Invalid quantity/i,
    );
    expect(() => computeBlack2BagPocketPatches(bag, [{ itemId: 50, quantity: 1000 }])).toThrow(
      /Invalid quantity/i,
    );

    // Malformed existing RAM: duplicate slots, bad TM quantity, bad item ID
    const dupBag = makeBagWithEntries([
      { offset: 0x7d8, itemId: 50, quantity: 2 },
      { offset: 0x7dc, itemId: 50, quantity: 5 },
    ]);
    expect(() => computeBlack2BagPocketPatches(dupBag, [{ itemId: 50, quantity: 10 }])).toThrow(
      /duplicate slots/i,
    );

    const badTmQtyBag = makeBagWithEntries([{ offset: 0x624, itemId: 328, quantity: 2 }]);
    expect(() =>
      computeBlack2BagPocketPatches(badTmQtyBag, [{ itemId: 329, quantity: 1 }]),
    ).toThrow(/out-of-range quantity/i);

    const badItemIdBag = makeBagWithEntries([{ offset: 0x000, itemId: 999, quantity: 1 }]);
    expect(() =>
      computeBlack2BagPocketPatches(badItemIdBag, [{ itemId: 77, quantity: 5 }]),
    ).toThrow(/out-of-range item ID/i);
  });

  it("builds localized quick presets, complete catalog with allowlisted sprites, and clean held item catalog", () => {
    const profile = makeStubProfile();
    const presets = BLACK2_BAG_ADAPTER.buildQuickPresets(profile);
    expect(presets).toHaveLength(7);
    expect(presets[0]).toMatchObject({
      id: "rare_candy",
      label: "Sonderbonbon",
      itemId: 50,
      pocket: "medicine",
      quantity: 999,
      spriteSlug: "rare-candy",
    });
    expect(presets.find((p) => p.id === "ultra_ball")).toMatchObject({
      label: "Hyperball",
      itemId: 2,
      pocket: "pokeballs",
      quantity: 99,
      spriteSlug: "ultra-ball",
    });

    const catalog = buildBlack2ItemCatalog(profile);
    const byPocket = (pocket: string) => catalog.filter((entry) => entry.pocket === pocket);
    expect(byPocket("medicine")).toHaveLength(47);
    expect(byPocket("items")).toHaveLength(212);
    expect(byPocket("pokeballs")).toHaveLength(14);
    expect(byPocket("battle_items")).toHaveLength(11);
    expect(byPocket("berries")).toHaveLength(64);
    expect(byPocket("tms")).toHaveLength(95);
    expect(byPocket("hms")).toHaveLength(6);

    // TMs stay ordered TM01..TM92 then TM93..TM95, all maxQuantity 1.
    const tms = byPocket("tms");
    expect(tms[0]).toMatchObject({ itemId: 328, name: "TM01: Erdbeben", maxQuantity: 1 });
    expect(tms[91]).toMatchObject({ itemId: 419, maxQuantity: 1 });
    expect(tms[92]).toMatchObject({
      itemId: 618,
      name: "TM93: Stromstoß",
      spriteSlug: "tm-electric",
      maxQuantity: 1,
    });
    expect(tms[94]).toMatchObject({
      itemId: 620,
      name: "TM95: Standpauke",
      spriteSlug: "tm-dark",
      maxQuantity: 1,
    });

    for (const entry of catalog) {
      if (entry.spriteSlug !== null && entry.spriteSlug !== undefined) {
        expect(
          ALLOWED_ITEM_SPRITES.has(entry.spriteSlug),
          `unexpected slug ${entry.spriteSlug}`,
        ).toBe(true);
      }
    }

    expect(buildBlack2QuickPresets(null)[0]).toMatchObject({
      id: "rare_candy",
      label: "Rare Candy",
      itemId: 50,
      pocket: "medicine",
      quantity: 999,
      spriteSlug: "rare-candy",
    });

    // Fallback names & sprites without ROM profile
    expect(resolveBlack2ItemName(328, null)).toBe("TM01");
    expect(resolveBlack2ItemName(618, null)).toBe("TM93");
    expect(resolveBlack2ItemName(420, null)).toBe("HM01");
    expect(resolveBlack2ItemSpriteSlug(426, profile)).toBeNull();
    expect(resolveBlack2ItemSpriteSlug(618, null)).toBe("tm-normal");

    // Held item catalog excludes TMs, HMs, Key Items, Mail, dummy items, and unobtainables.
    expect(buildBlack2HeldItemCatalog(null)).toEqual([]);
    const held = buildBlack2HeldItemCatalog(profile);
    expect(held.some((entry) => entry.itemId === 234 && entry.name === "Überreste")).toBe(true);
    expect(held.some((entry) => entry.itemId === 538 && entry.name === "Evolith")).toBe(true);
    expect(held.some((entry) => entry.itemId === 116 && entry.name === "Aquamodul")).toBe(true);
    expect(held.some((entry) => entry.itemId === 50 && entry.name === "Sonderbonbon")).toBe(true);
    expect(held.some((entry) => entry.itemId === 328)).toBe(false);
    expect(held.some((entry) => entry.itemId === 618)).toBe(false);
    expect(held.some((entry) => entry.itemId === 420)).toBe(false);
    expect(held.some((entry) => entry.itemId === 627)).toBe(false);
    expect(held.some((entry) => entry.itemId === 113)).toBe(false);
    expect(held.some((entry) => entry.itemId === 137)).toBe(false);
    expect(held.some((entry) => entry.itemId === 5)).toBe(false);
    expect(held.some((entry) => entry.itemId === 576)).toBe(false);
    expect(held.some((entry) => entry.itemId === 592)).toBe(false);
  });
});
