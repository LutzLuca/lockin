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
import type { BagPatchSlot, BagPocketPatch } from "../game-contracts.ts";
import { resolveGen4ItemSpriteSlug } from "../item-sprites.ts";
import type { SafeRamBytePatch } from "../safe-ram.ts";
import type { PlatinumRomProfile } from "./platinum-profile.ts";

export const PLATINUM_BAG_BYTE_SIZE = 0x770;
export const PLATINUM_RARE_CANDY_ID = 50;
export const PLATINUM_STARTER_RARE_CANDY_QTY = 999;
export const PLATINUM_HM_MIN_ID = 420;
export const PLATINUM_HM_MAX_ID = 427;

export type PlatinumBagPocketSpec = BagPocketSpec;
export type PlatinumBagPatchSlot = BagPatchSlot;
export type PlatinumBagPocketPatch = BagPocketPatch;

export const PLATINUM_BAG_POCKETS: readonly PlatinumBagPocketSpec[] = [
  { id: "medicine", label: "Medicine", offset: 0x51c, capacity: 40, maxQuantity: 999 },
  { id: "items", label: "Items", offset: 0x000, capacity: 165, maxQuantity: 999 },
  { id: "pokeballs", label: "Poké Balls", offset: 0x6bc, capacity: 15, maxQuantity: 999 },
  { id: "battle_items", label: "Battle Items", offset: 0x6f8, capacity: 30, maxQuantity: 999 },
  {
    id: "berries",
    label: "Berries",
    offset: 0x5bc,
    capacity: 64,
    maxQuantity: 999,
    sortByItemId: true,
  },
  {
    id: "tms",
    label: "TMs",
    offset: 0x35c,
    capacity: 100,
    displayCapacity: 92,
    maxQuantity: 99,
    sortByItemId: true,
  },
  {
    id: "hms",
    label: "HMs",
    offset: 0x35c, // Shares the TM/HM RAM pocket with TMs
    capacity: 8,
    maxQuantity: 1,
    sortByItemId: true,
    physicalPocketId: "tms",
  },
];

// Matches PKHeX ItemStorage4Pt legal pocket assignments; excludes Key Items, Mail,
// Safari Ball (5), and unreleased Cherish Ball (16) so QoL edits cannot softlock progression.
const EDITABLE_ITEM_IDS_BY_POCKET: Readonly<Record<BagPocketId, readonly number[]>> = {
  medicine: expandItemIdRanges([[17, 54]]),
  items: expandItemIdRanges([
    [68, 112],
    [135, 136],
    [213, 327],
  ]),
  pokeballs: expandItemIdRanges([
    [1, 4],
    [6, 15],
  ]),
  battle_items: expandItemIdRanges([[55, 67]]),
  berries: expandItemIdRanges([[149, 212]]),
  tms: expandItemIdRanges([[328, 419]]),
  hms: expandItemIdRanges([[PLATINUM_HM_MIN_ID, PLATINUM_HM_MAX_ID]]),
};

const { specById, editablePocketByItemId, getPhysicalSpec } = buildBagPocketMaps(
  PLATINUM_BAG_POCKETS,
  EDITABLE_ITEM_IDS_BY_POCKET,
);

const QUICK_PRESET_DEFS: readonly BagQuickPresetDef[] = [
  {
    id: "rare_candy",
    itemId: PLATINUM_RARE_CANDY_ID,
    pocket: "medicine",
    quantity: PLATINUM_STARTER_RARE_CANDY_QTY,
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

function isPlatinumHm(itemId: number): boolean {
  return itemId >= PLATINUM_HM_MIN_ID && itemId <= PLATINUM_HM_MAX_ID;
}

export function resolvePlatinumItemName(
  itemId: number,
  profile?: PlatinumRomProfile | null,
  fallback?: string,
): string {
  const fromRom = profile?.items[itemId]?.trim();
  const baseName =
    fromRom && fromRom.length > 0 && fromRom !== "???" ? fromRom : (fallback ?? `Item #${itemId}`);
  if (itemId >= 328 && itemId <= 427 && profile && profile.tmHmMoves.length >= 100) {
    const moveId = profile.tmHmMoves[itemId - 328];
    const moveName = moveId !== undefined ? profile.moves[moveId]?.trim() : undefined;
    if (moveName && moveName.length > 0 && moveName !== "-") {
      return `${baseName}: ${moveName}`;
    }
  }
  return baseName;
}

export function resolvePlatinumItemSpriteSlug(
  itemId: number,
  profile?: PlatinumRomProfile | null,
): string | null {
  const tmMoveId =
    itemId >= 328 && itemId <= 427 && profile && profile.tmHmMoves.length >= 100
      ? profile.tmHmMoves[itemId - 328]
      : undefined;
  return resolveGen4ItemSpriteSlug(itemId, tmMoveId);
}

export function getPlatinumItemPocket(itemId: number): BagPocketId | null {
  return editablePocketByItemId.get(itemId) ?? null;
}

export function buildPlatinumItemCatalog(
  profile?: PlatinumRomProfile | null,
): readonly ItemCatalogEntry[] {
  return buildBagItemCatalog({
    pockets: PLATINUM_BAG_POCKETS,
    editableIdsByPocket: EDITABLE_ITEM_IDS_BY_POCKET,
    resolveName: (itemId) => resolvePlatinumItemName(itemId, profile),
    resolveSpriteSlug: (itemId) => resolvePlatinumItemSpriteSlug(itemId, profile),
  });
}

export function buildPlatinumQuickPresets(
  profile?: PlatinumRomProfile | null,
): readonly QuickItemPreset[] {
  return buildBagQuickPresets({
    defs: QUICK_PRESET_DEFS,
    resolveName: (itemId, fallback) => resolvePlatinumItemName(itemId, profile, fallback),
    resolveSpriteSlug: (itemId) => resolvePlatinumItemSpriteSlug(itemId, profile),
  });
}

export function decodePlatinumBagPockets(
  bagBytes: Uint8Array,
  profile?: PlatinumRomProfile | null,
): readonly BagPocketState[] {
  return decodeBagPockets({
    bagBytes,
    expectedByteSize: PLATINUM_BAG_BYTE_SIZE,
    pockets: PLATINUM_BAG_POCKETS,
    getPhysicalSpec,
    editablePocketByItemId,
    isHmItem: isPlatinumHm,
    resolveName: (itemId) => resolvePlatinumItemName(itemId, profile),
    resolveSpriteSlug: (itemId) => resolvePlatinumItemSpriteSlug(itemId, profile),
  });
}

export function readPlatinumItemQuantity(bagBytes: Uint8Array, itemId: number): number {
  return readBagItemQuantity({
    bagBytes,
    itemId,
    editablePocketByItemId,
    getPhysicalSpec,
  });
}

export function computePlatinumBagPocketPatches(
  bagBytes: Uint8Array,
  edits: readonly BagItemEdit[],
): readonly PlatinumBagPocketPatch[] {
  return computeBagPocketPatches({
    gameLabel: "Platinum",
    bagBytes,
    expectedByteSize: PLATINUM_BAG_BYTE_SIZE,
    edits,
    specById,
    getPhysicalSpec,
    editablePocketByItemId,
  });
}

export function encodePlatinumBagPocketPatches(
  patches: readonly PlatinumBagPocketPatch[],
): readonly SafeRamBytePatch[] {
  return encodeBagPocketPatches(patches);
}
