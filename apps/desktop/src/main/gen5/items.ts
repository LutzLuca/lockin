import type {
  BagItemEdit,
  BagPocketId,
  BagPocketState,
  ItemCatalogEntry,
  PokemonCatalogItem,
  QuickItemPreset,
} from "@lockin/domain";
import {
  buildBagItemCatalog,
  buildBagPocketMaps,
  buildBagQuickPresets,
  computeBagPocketPatches,
  decodeBagPockets,
  encodeBagPocketPatches,
  expandItemIdRanges,
  readBagItemQuantity,
  type BagPocketSpec,
  type BagQuickPresetDef,
} from "../bag-codec.ts";
import type {
  BagPatchSlot,
  BagPocketPatch,
  GameBagAdapter,
  GameRomProfile,
} from "../game-contracts.ts";
import { resolveGen5ItemSpriteSlug } from "../item-sprites.ts";
import type { SafeRamBytePatch } from "../safe-ram.ts";
import { isBlack2Profile } from "./black2-profile.ts";
import { MAX_ITEM } from "./pokemon.ts";

// BagSave (block 25, 0x9EC bytes): items (+0x000 x310), keyItems (+0x4D8 x83, read-only),
// tmsHms (+0x624 x109), medicine (+0x7D8 x48), berries (+0x898 x64), freeSpace (+0x998, u32[21]).
export const BLACK2_BAG_BYTE_SIZE = 0x9ec;
export const BLACK2_KEY_ITEMS_OFFSET = 0x4d8;
export const BLACK2_KEY_ITEMS_CAPACITY = 83;
export const BLACK2_FREE_SPACE_OFFSET = 0x998;
export const BLACK2_FREE_SPACE_BYTE_SIZE = 0x54;
export const BLACK2_RARE_CANDY_ID = 50;
export const BLACK2_STARTER_RARE_CANDY_QTY = 999;
export const BLACK2_MAX_ITEM_ID = MAX_ITEM;
const BLACK2_TM_LOW_MIN_ID = 328;
const BLACK2_TM_LOW_MAX_ID = 419;
const BLACK2_HM_MIN_ID = 420;
const BLACK2_HM_MAX_ID = 425;
const BLACK2_TM_HIGH_MIN_ID = 618;
const BLACK2_TM_HIGH_MAX_ID = 620;

const BLACK2_INVALID_ITEM_NAMES = new Set(["-", "???"]);

function getBlack2TmHmSortRank(itemId: number): number {
  // Matches PML_ItemGetTMBitMask / ItemMenu_SortByNumber: TM01..TM92, TM93..TM95, HM01..HM06.
  if (itemId >= BLACK2_TM_LOW_MIN_ID && itemId <= BLACK2_TM_LOW_MAX_ID) {
    return itemId - BLACK2_TM_LOW_MIN_ID;
  }
  if (itemId >= BLACK2_TM_HIGH_MIN_ID && itemId <= BLACK2_TM_HIGH_MAX_ID) {
    return itemId - BLACK2_TM_HIGH_MIN_ID + 92;
  }
  if (itemId >= BLACK2_HM_MIN_ID && itemId <= BLACK2_HM_MAX_ID) {
    return itemId - BLACK2_HM_MIN_ID + 95;
  }
  return 1000 + itemId;
}

function compareBlack2TmHmSlots(a: BagPatchSlot, b: BagPatchSlot): number {
  return getBlack2TmHmSortRank(a.itemId) - getBlack2TmHmSortRank(b.itemId);
}

export const BLACK2_BAG_POCKETS: readonly BagPocketSpec[] = [
  { id: "medicine", label: "Medicine", offset: 0x7d8, capacity: 48, maxQuantity: 999 },
  { id: "items", label: "Items", offset: 0x000, capacity: 310, maxQuantity: 999 },
  {
    id: "pokeballs",
    label: "Poké Balls",
    offset: 0x000, // Shares BagSave.items with Items and Battle Items
    capacity: 310,
    maxQuantity: 999,
    physicalPocketId: "items",
  },
  {
    id: "battle_items",
    label: "Battle Items",
    offset: 0x000, // Shares BagSave.items with Items and Poké Balls
    capacity: 310,
    maxQuantity: 999,
    physicalPocketId: "items",
  },
  { id: "berries", label: "Berries", offset: 0x898, capacity: 64, maxQuantity: 999 },
  {
    id: "tms",
    label: "TMs",
    offset: 0x624,
    capacity: 109,
    displayCapacity: 95,
    maxQuantity: 1,
    sortSlots: compareBlack2TmHmSlots,
  },
  {
    id: "hms",
    label: "HMs",
    offset: 0x624, // Shares BagSave.tmsHms with TMs
    capacity: 6,
    maxQuantity: 1,
    sortSlots: compareBlack2TmHmSlots,
    physicalPocketId: "tms",
  },
];

// BagSave uses a fixed physical pocket per item, including in randomized runs.
// Keep Key Items, Mail, event-only balls and legacy or placeholder items read-only.
const EDITABLE_ITEM_IDS_BY_POCKET: Readonly<Record<BagPocketId, readonly number[]>> = {
  medicine: expandItemIdRanges([
    [17, 54],
    [134, 134],
    [504, 504],
    [565, 570],
    [591, 591],
  ]),
  items: expandItemIdRanges([
    [65, 112],
    [116, 119],
    [135, 136],
    [213, 327],
    [537, 564],
    [571, 573],
    [575, 575],
    [580, 590],
  ]),
  pokeballs: expandItemIdRanges([
    [1, 4],
    [6, 15],
  ]),
  battle_items: expandItemIdRanges([
    [55, 64],
    [577, 577],
  ]),
  berries: expandItemIdRanges([[149, 212]]),
  tms: expandItemIdRanges([
    [BLACK2_TM_LOW_MIN_ID, BLACK2_TM_LOW_MAX_ID],
    [BLACK2_TM_HIGH_MIN_ID, BLACK2_TM_HIGH_MAX_ID],
  ]),
  hms: expandItemIdRanges([[BLACK2_HM_MIN_ID, BLACK2_HM_MAX_ID]]),
};

const BALL_ITEM_IDS = new Set<number>(
  expandItemIdRanges([
    [1, 16],
    [492, 500],
    [576, 576],
  ]),
);

const BATTLE_ITEM_IDS = new Set<number>(
  expandItemIdRanges([
    [55, 64],
    [577, 577],
    [592, 615],
  ]),
);

const { specById, editablePocketByItemId, getPhysicalSpec } = buildBagPocketMaps(
  BLACK2_BAG_POCKETS,
  EDITABLE_ITEM_IDS_BY_POCKET,
);

function classifySlotPocket(itemId: number, physicalPocketId: BagPocketId): BagPocketId {
  if (physicalPocketId === "tms") return isBlack2Hm(itemId) ? "hms" : "tms";
  if (physicalPocketId === "items") {
    if (BALL_ITEM_IDS.has(itemId)) return "pokeballs";
    if (BATTLE_ITEM_IDS.has(itemId)) return "battle_items";
  }
  return physicalPocketId;
}

const QUICK_PRESET_DEFS: readonly BagQuickPresetDef[] = [
  {
    id: "rare_candy",
    itemId: BLACK2_RARE_CANDY_ID,
    pocket: "medicine",
    quantity: BLACK2_STARTER_RARE_CANDY_QTY,
    fallbackLabel: "Rare Candy",
  },
  { id: "max_repel", itemId: 77, pocket: "items", quantity: 99, fallbackLabel: "Max Repel" },
  {
    id: "full_restore",
    itemId: 23,
    pocket: "medicine",
    quantity: 99,
    fallbackLabel: "Full Restore",
  },
  { id: "max_potion", itemId: 24, pocket: "medicine", quantity: 99, fallbackLabel: "Max Potion" },
  { id: "full_heal", itemId: 27, pocket: "medicine", quantity: 99, fallbackLabel: "Full Heal" },
  { id: "max_elixir", itemId: 41, pocket: "medicine", quantity: 99, fallbackLabel: "Max Elixir" },
  { id: "ultra_ball", itemId: 2, pocket: "pokeballs", quantity: 99, fallbackLabel: "Ultra Ball" },
];

function isBlack2Hm(itemId: number): boolean {
  return itemId >= BLACK2_HM_MIN_ID && itemId <= BLACK2_HM_MAX_ID;
}

export function getBlack2TmHmMoveIndex(itemId: number): number | null {
  // ARM9 table stores TM01..TM92 [0..91], HM01..HM06 [92..97], TM93..TM95 [98..100].
  if (itemId >= BLACK2_TM_LOW_MIN_ID && itemId <= BLACK2_HM_MAX_ID) {
    return itemId - BLACK2_TM_LOW_MIN_ID;
  }
  if (itemId >= BLACK2_TM_HIGH_MIN_ID && itemId <= BLACK2_TM_HIGH_MAX_ID) {
    return itemId - BLACK2_TM_HIGH_MIN_ID + 98;
  }
  return null;
}

function resolveFallbackItemName(itemId: number, fallback?: string): string {
  if (fallback) return fallback;
  if (itemId >= BLACK2_TM_LOW_MIN_ID && itemId <= BLACK2_TM_LOW_MAX_ID) {
    return `TM${String(itemId - BLACK2_TM_LOW_MIN_ID + 1).padStart(2, "0")}`;
  }
  if (itemId >= BLACK2_TM_HIGH_MIN_ID && itemId <= BLACK2_TM_HIGH_MAX_ID) {
    return `TM${itemId - BLACK2_TM_HIGH_MIN_ID + 93}`;
  }
  if (isBlack2Hm(itemId)) {
    return `HM${String(itemId - BLACK2_HM_MIN_ID + 1).padStart(2, "0")}`;
  }
  return `Item #${itemId}`;
}

export function resolveBlack2ItemName(
  itemId: number,
  profile?: GameRomProfile | null,
  fallback?: string,
): string {
  const fromRom = profile?.items[itemId]?.trim();
  const baseName =
    fromRom && fromRom.length > 0 && !BLACK2_INVALID_ITEM_NAMES.has(fromRom)
      ? fromRom
      : resolveFallbackItemName(itemId, fallback);
  const tmIdx = getBlack2TmHmMoveIndex(itemId);
  if (tmIdx !== null && profile && profile.tmHmMoves.length >= 101) {
    const moveId = profile.tmHmMoves[tmIdx];
    const moveName = moveId !== undefined ? profile.moves[moveId]?.trim() : undefined;
    if (moveName && moveName.length > 0 && !BLACK2_INVALID_ITEM_NAMES.has(moveName)) {
      return `${baseName}: ${moveName}`;
    }
  }
  return baseName;
}

export function resolveBlack2ItemSpriteSlug(
  itemId: number,
  profile?: GameRomProfile | null,
): string | null {
  const index = getBlack2TmHmMoveIndex(itemId);
  const move = index === null ? undefined : profile?.tmHmMoves[index];
  const type =
    move !== undefined && isBlack2Profile(profile) ? profile.moveTypes?.[move] : undefined;
  return resolveGen5ItemSpriteSlug(itemId, move, type);
}

export function buildBlack2ItemCatalog(
  profile?: GameRomProfile | null,
): readonly ItemCatalogEntry[] {
  return buildBagItemCatalog({
    pockets: BLACK2_BAG_POCKETS,
    editableIdsByPocket: EDITABLE_ITEM_IDS_BY_POCKET,
    resolveName: (itemId) => resolveBlack2ItemName(itemId, profile),
    resolveSpriteSlug: (itemId) => resolveBlack2ItemSpriteSlug(itemId, profile),
  });
}

export function buildBlack2QuickPresets(
  profile?: GameRomProfile | null,
): readonly QuickItemPreset[] {
  return buildBagQuickPresets({
    defs: QUICK_PRESET_DEFS,
    resolveName: (itemId, fallback) => resolveBlack2ItemName(itemId, profile, fallback),
    resolveSpriteSlug: (itemId) => resolveBlack2ItemSpriteSlug(itemId, profile),
  });
}

export function buildBlack2HeldItemCatalog(
  profile: GameRomProfile | null,
): readonly PokemonCatalogItem[] {
  if (!profile) return [];
  const entries: PokemonCatalogItem[] = [];
  for (let itemId = 1; itemId <= BLACK2_MAX_ITEM_ID; itemId += 1) {
    const pocket = editablePocketByItemId.get(itemId);
    if (!pocket || pocket === "tms" || pocket === "hms") continue;
    const name = profile.items[itemId]?.trim();
    if (!name || BLACK2_INVALID_ITEM_NAMES.has(name)) continue;
    entries.push({
      itemId,
      name,
      spriteSlug: resolveBlack2ItemSpriteSlug(itemId, profile),
    });
  }
  return entries;
}

export function decodeBlack2BagPockets(
  bagBytes: Uint8Array,
  profile?: GameRomProfile | null,
): readonly BagPocketState[] {
  return decodeBagPockets({
    bagBytes,
    expectedByteSize: BLACK2_BAG_BYTE_SIZE,
    pockets: BLACK2_BAG_POCKETS,
    getPhysicalSpec,
    editablePocketByItemId,
    classifySlotPocket,
    resolveName: (itemId) => resolveBlack2ItemName(itemId, profile),
    resolveSpriteSlug: (itemId) => resolveBlack2ItemSpriteSlug(itemId, profile),
  });
}

export function readBlack2ItemQuantity(bagBytes: Uint8Array, itemId: number): number {
  return readBagItemQuantity({
    bagBytes,
    itemId,
    editablePocketByItemId,
    getPhysicalSpec,
  });
}

export function computeBlack2BagPocketPatches(
  bagBytes: Uint8Array,
  edits: readonly BagItemEdit[],
): readonly BagPocketPatch[] {
  return computeBagPocketPatches({
    gameLabel: "Black 2",
    bagBytes,
    expectedByteSize: BLACK2_BAG_BYTE_SIZE,
    edits,
    specById,
    getPhysicalSpec,
    editablePocketByItemId,
    maxItemId: BLACK2_MAX_ITEM_ID,
  });
}

export function encodeBlack2BagPocketPatches(
  patches: readonly BagPocketPatch[],
): readonly SafeRamBytePatch[] {
  return encodeBagPocketPatches(patches);
}

export const BLACK2_BAG_ADAPTER: GameBagAdapter = {
  rareCandyItemId: BLACK2_RARE_CANDY_ID,
  starterRareCandyQty: BLACK2_STARTER_RARE_CANDY_QTY,
  decodePockets: decodeBlack2BagPockets,
  buildCatalog: buildBlack2ItemCatalog,
  buildQuickPresets: buildBlack2QuickPresets,
  readItemQuantity: readBlack2ItemQuantity,
  computeBytePatches: (bytes, edits) =>
    encodeBlack2BagPocketPatches(computeBlack2BagPocketPatches(bytes, edits)),
};
