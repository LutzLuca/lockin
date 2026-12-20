import type { BagPocketId } from "@lockin/domain";
import {
  createBagCodec,
  expandItemIdRanges,
  type BagPocketSpec,
  type BagQuickPresetDef,
} from "../bag-codec.ts";
import type { GameRomProfile } from "../game-contracts.ts";
import { resolveGen3ItemSpriteSlug } from "../item-sprites.ts";
import { BPED_REV0_LAYOUT, type EmeraldRomProfile } from "./emerald-profile.ts";
import { BPGD_REV0_LAYOUT, BPRD_REV0_LAYOUT, type FrlgRomProfile } from "./frlg-profile.ts";
import type { Gen3RomProfile } from "./rom-profile.ts";

// SaveBlock1 bag region runs from bagPocket_Items (+0x310) through end of bagPocket_Berries (+0x5F8).
export const FRLG_BAG_BYTE_SIZE = 0x2e8;
export const FRLG_RARE_CANDY_ID = 68;
const FRLG_STARTER_RARE_CANDY_QTY = 999;
export const FRLG_KEY_ITEMS_OFFSET = 0x0a8; // SB1 + 0x3B8
const FRLG_KEY_ITEMS_CAPACITY = 30;
export const FRLG_TM_CASE_ITEM_ID = 364;
export const FRLG_BERRY_POUCH_ITEM_ID = 365;
const FRLG_HM_MIN_ID = 339;
const FRLG_HM_MAX_ID = 345;

// Emerald SaveBlock1 bag region runs from bagPocket_Items (+0x560) through end of bagPocket_Berries (+0x848).
export const EMERALD_BAG_BYTE_SIZE = 0x2e8;
const EMERALD_RARE_CANDY_ID = 68;
const EMERALD_STARTER_RARE_CANDY_QTY = 99;
const EMERALD_HM_MIN_ID = 339;
const EMERALD_HM_MAX_ID = 346;

const FRLG_BAG_POCKETS: readonly BagPocketSpec[] = [
  { id: "items", label: "Items", offset: 0x000, capacity: 42, maxQuantity: 999 },
  { id: "pokeballs", label: "Poké Balls", offset: 0x120, capacity: 13, maxQuantity: 999 },
  { id: "berries", label: "Berries", offset: 0x23c, capacity: 43, maxQuantity: 999 },
  { id: "tms", label: "TMs", offset: 0x154, capacity: 58, displayCapacity: 50, maxQuantity: 999 },
  {
    id: "hms",
    label: "HMs",
    offset: 0x154, // Shares SB1 + 0x464 (bagPocket_TMHM) with TMs
    capacity: 7,
    maxQuantity: 1,
    physicalPocketId: "tms",
  },
];

const EMERALD_BAG_POCKETS: readonly BagPocketSpec[] = [
  {
    id: "items",
    label: "Items",
    offset: 0x000,
    capacity: 30,
    maxQuantity: 99,
    allowMultipleStacks: true,
  },
  {
    id: "pokeballs",
    label: "Poké Balls",
    offset: 0x0f0,
    capacity: 16,
    maxQuantity: 99,
    allowMultipleStacks: true,
  },
  { id: "berries", label: "Berries", offset: 0x230, capacity: 46, maxQuantity: 999 },
  { id: "tms", label: "TMs", offset: 0x130, capacity: 64, displayCapacity: 50, maxQuantity: 99 },
  {
    id: "hms",
    label: "HMs",
    offset: 0x130, // Shares SB1 + 0x690 (bagPocket_TMHM) with TMs
    capacity: 8,
    maxQuantity: 1,
    physicalPocketId: "tms",
  },
];

// Excludes Key Items, Mail (121..132), Safari Ball (5), Enigma Berry (175), and unused placeholder slots.
const SHARED_GEN3_EDITABLE_ITEMS = {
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
} as const;

function buildGen3QuickPresetDefs(rareCandyQty: number): readonly BagQuickPresetDef[] {
  return [
    {
      id: "rare_candy",
      itemId: FRLG_RARE_CANDY_ID,
      pocket: "items",
      quantity: rareCandyQty,
      fallbackLabel: "Rare Candy",
    },
    { id: "max_repel", itemId: 84, pocket: "items", quantity: 99, fallbackLabel: "Max Repel" },
    {
      id: "full_restore",
      itemId: 19,
      pocket: "items",
      quantity: 99,
      fallbackLabel: "Full Restore",
    },
    { id: "max_potion", itemId: 20, pocket: "items", quantity: 99, fallbackLabel: "Max Potion" },
    { id: "full_heal", itemId: 23, pocket: "items", quantity: 99, fallbackLabel: "Full Heal" },
    { id: "max_elixir", itemId: 37, pocket: "items", quantity: 99, fallbackLabel: "Max Elixir" },
    { id: "ultra_ball", itemId: 2, pocket: "pokeballs", quantity: 99, fallbackLabel: "Ultra Ball" },
  ];
}

function resolveGen3ItemName(
  itemId: number,
  profile?: Gen3RomProfile | null,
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

export function resolveGen3BagItemSpriteSlug(
  itemId: number,
  profile?: Gen3RomProfile | null,
): string | null {
  const tmMoveId =
    itemId >= 289 && itemId <= 346 && profile && profile.tmHmMoves.length >= 58
      ? profile.tmHmMoves[itemId - 289]
      : undefined;
  return resolveGen3ItemSpriteSlug(itemId, tmMoveId);
}

function hasFrlgKeyItem(bagBytes: Uint8Array, targetItemId: number, bagKey: number): boolean {
  if (bagBytes.byteLength < FRLG_KEY_ITEMS_OFFSET + FRLG_KEY_ITEMS_CAPACITY * 4) return false;
  const keyLo = bagKey & 0xffff;
  const view = new DataView(bagBytes.buffer, bagBytes.byteOffset, bagBytes.byteLength);
  for (let i = 0; i < FRLG_KEY_ITEMS_CAPACITY; i += 1) {
    const base = FRLG_KEY_ITEMS_OFFSET + i * 4;
    if (
      view.getUint16(base, true) === targetItemId &&
      ((view.getUint16(base + 2, true) ^ keyLo) & 0xffff) > 0
    ) {
      return true;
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

function isFrlgProfile(profile: GameRomProfile | null): profile is FrlgRomProfile {
  return (
    profile?.profileId === BPRD_REV0_LAYOUT.profileId ||
    profile?.profileId === BPGD_REV0_LAYOUT.profileId
  );
}

function isEmeraldProfile(profile: GameRomProfile | null): profile is EmeraldRomProfile {
  return profile?.profileId === BPED_REV0_LAYOUT.profileId;
}

const frlgBag = createBagCodec<Gen3RomProfile>({
  gameLabel: "FRLG",
  expectedByteSize: FRLG_BAG_BYTE_SIZE,
  rareCandyItemId: FRLG_RARE_CANDY_ID,
  starterRareCandyQty: FRLG_STARTER_RARE_CANDY_QTY,
  pockets: FRLG_BAG_POCKETS,
  editableIdsByPocket: {
    ...SHARED_GEN3_EDITABLE_ITEMS,
    hms: expandItemIdRanges([[FRLG_HM_MIN_ID, FRLG_HM_MAX_ID]]),
  },
  quickPresetDefs: buildGen3QuickPresetDefs(FRLG_STARTER_RARE_CANDY_QTY),
  usesXorKey: true,
  narrowProfile: (p) => (isFrlgProfile(p) ? p : null),
  isHmItem: (id) => id >= FRLG_HM_MIN_ID && id <= FRLG_HM_MAX_ID,
  getLockedReason: getMissingContainerReason,
  resolveName: resolveGen3ItemName,
  resolveSpriteSlug: resolveGen3BagItemSpriteSlug,
});

const emeraldBag = createBagCodec<Gen3RomProfile>({
  gameLabel: "Emerald",
  expectedByteSize: EMERALD_BAG_BYTE_SIZE,
  rareCandyItemId: EMERALD_RARE_CANDY_ID,
  starterRareCandyQty: EMERALD_STARTER_RARE_CANDY_QTY,
  pockets: EMERALD_BAG_POCKETS,
  editableIdsByPocket: {
    ...SHARED_GEN3_EDITABLE_ITEMS,
    hms: expandItemIdRanges([[EMERALD_HM_MIN_ID, EMERALD_HM_MAX_ID]]),
  },
  quickPresetDefs: buildGen3QuickPresetDefs(EMERALD_STARTER_RARE_CANDY_QTY),
  usesXorKey: true,
  narrowProfile: (p) => (isEmeraldProfile(p) ? p : null),
  isHmItem: (id) => id >= EMERALD_HM_MIN_ID && id <= EMERALD_HM_MAX_ID,
  resolveName: resolveGen3ItemName,
  resolveSpriteSlug: resolveGen3BagItemSpriteSlug,
});

export const buildFrlgItemCatalog = frlgBag.buildCatalog;
export const buildFrlgQuickPresets = frlgBag.buildQuickPresets;
export const decodeFrlgBagPockets = frlgBag.decodePockets;
export const readFrlgItemQuantity = frlgBag.readItemQuantity;
export const computeFrlgBagPocketPatches = frlgBag.computePocketPatches;
export const encodeFrlgBagPocketPatches = frlgBag.encodePocketPatches;
export const FRLG_BAG_ADAPTER = frlgBag.adapter;

export const buildEmeraldItemCatalog = emeraldBag.buildCatalog;
export const buildEmeraldQuickPresets = emeraldBag.buildQuickPresets;
export const decodeEmeraldBagPockets = emeraldBag.decodePockets;
export const readEmeraldItemQuantity = emeraldBag.readItemQuantity;
export const computeEmeraldBagPocketPatches = emeraldBag.computePocketPatches;
export const EMERALD_BAG_ADAPTER = emeraldBag.adapter;
