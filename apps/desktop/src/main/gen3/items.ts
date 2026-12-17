import type {
  BagItemEdit,
  BagPocketId,
  BagPocketState,
  ItemCatalogEntry,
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
import type { BagPocketPatch } from "../game-contracts.ts";
import { resolveGen3ItemSpriteSlug } from "../item-sprites.ts";
import type { SafeRamBytePatch } from "../safe-ram.ts";
import type { FrlgRomProfile } from "./frlg-profile.ts";

// SaveBlock1 bag region runs from bagPocket_Items (+0x310) through end of bagPocket_Berries (+0x5F8).
export const FRLG_BAG_BASE_OFFSET = 0x310;
export const FRLG_BAG_BYTE_SIZE = 0x2e8;
export const FRLG_RARE_CANDY_ID = 68;
export const FRLG_STARTER_RARE_CANDY_QTY = 999;
export const FRLG_KEY_ITEMS_OFFSET = 0x0a8; // SB1 + 0x3B8
export const FRLG_KEY_ITEMS_CAPACITY = 30;
export const FRLG_TM_CASE_ITEM_ID = 364;
export const FRLG_BERRY_POUCH_ITEM_ID = 365;
export const FRLG_HM_MIN_ID = 339;
export const FRLG_HM_MAX_ID = 345;

export type FrlgBagPocketSpec = BagPocketSpec;

export const FRLG_BAG_POCKETS: readonly FrlgBagPocketSpec[] = [
  { id: "items", label: "Items", offset: 0x000, capacity: 42, maxQuantity: 999 },
  { id: "pokeballs", label: "Poké Balls", offset: 0x120, capacity: 13, maxQuantity: 999 },
  { id: "berries", label: "Berries", offset: 0x23c, capacity: 43, maxQuantity: 999 },
  {
    id: "tms",
    label: "TMs",
    offset: 0x154,
    capacity: 58,
    displayCapacity: 50,
    maxQuantity: 999,
  },
  {
    id: "hms",
    label: "HMs",
    offset: 0x154, // Shares SB1 + 0x464 (bagPocket_TMHM) with TMs
    capacity: 7,
    maxQuantity: 1,
    physicalPocketId: "tms",
  },
];

// Excludes Key Items, Mail (121..132), unused HM08 Dive (346), Safari Ball (5), Enigma Berry (175),
// and unused placeholder slots ("????????") verified against BPRD rev 0 gItems.
const EDITABLE_ITEM_IDS_BY_POCKET: Readonly<Partial<Record<BagPocketId, readonly number[]>>> = {
  items: expandItemIdRanges([
    [13, 51],
    [63, 71],
    [73, 81],
    [83, 86],
    [93, 98],
    [103, 104],
    [106, 111],
    [179, 225],
    [254, 258],
  ]),
  pokeballs: expandItemIdRanges([
    [1, 4],
    [6, 12],
  ]),
  berries: expandItemIdRanges([[133, 174]]),
  tms: expandItemIdRanges([[289, 338]]),
  hms: expandItemIdRanges([[FRLG_HM_MIN_ID, FRLG_HM_MAX_ID]]),
};

const { specById, editablePocketByItemId, getPhysicalSpec } = buildBagPocketMaps(
  FRLG_BAG_POCKETS,
  EDITABLE_ITEM_IDS_BY_POCKET,
);

const QUICK_PRESET_DEFS: readonly BagQuickPresetDef[] = [
  {
    id: "rare_candy",
    itemId: FRLG_RARE_CANDY_ID,
    pocket: "items",
    quantity: FRLG_STARTER_RARE_CANDY_QTY,
    fallbackLabel: "Rare Candy",
  },
  { id: "max_repel", itemId: 84, pocket: "items", quantity: 99, fallbackLabel: "Max Repel" },
  { id: "full_restore", itemId: 19, pocket: "items", quantity: 99, fallbackLabel: "Full Restore" },
  { id: "max_potion", itemId: 20, pocket: "items", quantity: 99, fallbackLabel: "Max Potion" },
  { id: "full_heal", itemId: 23, pocket: "items", quantity: 99, fallbackLabel: "Full Heal" },
  { id: "max_elixir", itemId: 37, pocket: "items", quantity: 99, fallbackLabel: "Max Elixir" },
  { id: "ultra_ball", itemId: 2, pocket: "pokeballs", quantity: 99, fallbackLabel: "Ultra Ball" },
];

function isFrlgEditableHm(itemId: number): boolean {
  return itemId >= FRLG_HM_MIN_ID && itemId <= FRLG_HM_MAX_ID;
}

export function resolveFrlgItemName(
  itemId: number,
  profile?: FrlgRomProfile | null,
  fallback?: string,
): string {
  const fromRom = profile?.items[itemId]?.trim();
  const baseName =
    fromRom && fromRom.length > 0 && !/^\?+$/.test(fromRom)
      ? fromRom
      : (fallback ?? `Item #${itemId}`);
  if (itemId >= 289 && itemId <= 346 && profile && profile.tmHmMoves.length >= 58) {
    const moveId = profile.tmHmMoves[itemId - 289];
    const moveName = moveId !== undefined ? profile.moves[moveId]?.trim() : undefined;
    if (moveName && moveName.length > 0 && moveName !== "-") {
      return `${baseName}: ${moveName}`;
    }
  }
  return baseName;
}

export function resolveFrlgItemSpriteSlug(
  itemId: number,
  profile?: FrlgRomProfile | null,
): string | null {
  const tmMoveId =
    itemId >= 289 && itemId <= 346 && profile && profile.tmHmMoves.length >= 58
      ? profile.tmHmMoves[itemId - 289]
      : undefined;
  return resolveGen3ItemSpriteSlug(itemId, tmMoveId);
}

export function getFrlgItemPocket(itemId: number): BagPocketId | null {
  return editablePocketByItemId.get(itemId) ?? null;
}

export function buildFrlgItemCatalog(profile?: FrlgRomProfile | null): readonly ItemCatalogEntry[] {
  return buildBagItemCatalog({
    pockets: FRLG_BAG_POCKETS,
    editableIdsByPocket: EDITABLE_ITEM_IDS_BY_POCKET,
    resolveName: (itemId) => resolveFrlgItemName(itemId, profile),
    resolveSpriteSlug: (itemId) => resolveFrlgItemSpriteSlug(itemId, profile),
  });
}

export function buildFrlgQuickPresets(profile?: FrlgRomProfile | null): readonly QuickItemPreset[] {
  return buildBagQuickPresets({
    defs: QUICK_PRESET_DEFS,
    resolveName: (itemId, fallback) => resolveFrlgItemName(itemId, profile, fallback),
    resolveSpriteSlug: (itemId) => resolveFrlgItemSpriteSlug(itemId, profile),
  });
}

function hasFrlgKeyItem(bagBytes: Uint8Array, targetItemId: number, bagKey: number): boolean {
  if (bagBytes.byteLength < FRLG_KEY_ITEMS_OFFSET + FRLG_KEY_ITEMS_CAPACITY * 4) {
    return false;
  }
  const keyLo = bagKey & 0xffff;
  const view = new DataView(bagBytes.buffer, bagBytes.byteOffset, bagBytes.byteLength);
  for (let i = 0; i < FRLG_KEY_ITEMS_CAPACITY; i += 1) {
    const base = FRLG_KEY_ITEMS_OFFSET + i * 4;
    if (view.getUint16(base, true) === targetItemId) {
      if (((view.getUint16(base + 2, true) ^ keyLo) & 0xffff) > 0) return true;
    }
  }
  return false;
}

function getMissingContainerReason(
  pocketId: BagPocketId,
  bagBytes: Uint8Array,
  bagKey: number,
): string | null {
  if (
    (pocketId === "tms" || pocketId === "hms") &&
    !hasFrlgKeyItem(bagBytes, FRLG_TM_CASE_ITEM_ID, bagKey)
  ) {
    return "Obtain the TM Case in-game before editing TMs & HMs.";
  }
  if (pocketId === "berries" && !hasFrlgKeyItem(bagBytes, FRLG_BERRY_POUCH_ITEM_ID, bagKey)) {
    return "Obtain the Berry Pouch in-game before editing Berries.";
  }
  return null;
}

export function decodeFrlgBagPockets(
  bagBytes: Uint8Array,
  profile?: FrlgRomProfile | null,
  bagKey = 0,
): readonly BagPocketState[] {
  return decodeBagPockets({
    bagBytes,
    expectedByteSize: FRLG_BAG_BYTE_SIZE,
    pockets: FRLG_BAG_POCKETS,
    getPhysicalSpec,
    editablePocketByItemId,
    isHmItem: isFrlgEditableHm,
    resolveName: (itemId) => resolveFrlgItemName(itemId, profile),
    resolveSpriteSlug: (itemId) => resolveFrlgItemSpriteSlug(itemId, profile),
    xorKey: bagKey,
    getLockedReason: (pocketId) => getMissingContainerReason(pocketId, bagBytes, bagKey),
  });
}

export function readFrlgItemQuantity(bagBytes: Uint8Array, itemId: number, bagKey = 0): number {
  return readBagItemQuantity({
    bagBytes,
    itemId,
    editablePocketByItemId,
    getPhysicalSpec,
    xorKey: bagKey,
  });
}

export function computeFrlgBagPocketPatches(
  bagBytes: Uint8Array,
  edits: readonly BagItemEdit[],
  bagKey = 0,
): readonly BagPocketPatch[] {
  return computeBagPocketPatches({
    gameLabel: "FRLG",
    bagBytes,
    expectedByteSize: FRLG_BAG_BYTE_SIZE,
    edits,
    specById,
    getPhysicalSpec,
    editablePocketByItemId,
    xorKey: bagKey,
    getLockedReason: (pocketId) => getMissingContainerReason(pocketId, bagBytes, bagKey),
  });
}

export function encodeFrlgBagPocketPatches(
  patches: readonly BagPocketPatch[],
  bagKey: number,
): readonly SafeRamBytePatch[] {
  return encodeBagPocketPatches(patches, bagKey);
}
