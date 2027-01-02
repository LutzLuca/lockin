import type { BagPocketId } from "@lockin/domain";
import {
  createBagCodec,
  expandItemIdRanges,
  type BagPocketSpec,
  type BagQuickPresetDef,
} from "../bag-codec.ts";
import { resolveGen4ItemSpriteSlug } from "../item-sprites.ts";
import { isPlatinumProfile, type PlatinumRomProfile } from "./platinum-profile.ts";
import { isHgssProfile, type Gen4RomProfile } from "./hgss-profile.ts";

export const PLATINUM_BAG_BYTE_SIZE = 0x770;
export const PLATINUM_RARE_CANDY_ID = 50;
const PLATINUM_STARTER_RARE_CANDY_QTY = 999;
const PLATINUM_HM_MIN_ID = 420;
const PLATINUM_HM_MAX_ID = 427;

const PLATINUM_BAG_POCKETS: readonly BagPocketSpec[] = [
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

function resolvePlatinumItemName(
  itemId: number,
  profile?: Gen4RomProfile | null,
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
  profile?: Gen4RomProfile | null,
): string | null {
  const tmMoveId =
    itemId >= 328 && itemId <= 427 && profile && profile.tmHmMoves.length >= 100
      ? profile.tmHmMoves[itemId - 328]
      : undefined;
  return resolveGen4ItemSpriteSlug(itemId, tmMoveId);
}

const platinumBag = createBagCodec<PlatinumRomProfile>({
  gameLabel: "Platinum",
  expectedByteSize: PLATINUM_BAG_BYTE_SIZE,
  rareCandyItemId: PLATINUM_RARE_CANDY_ID,
  starterRareCandyQty: PLATINUM_STARTER_RARE_CANDY_QTY,
  pockets: PLATINUM_BAG_POCKETS,
  editableIdsByPocket: EDITABLE_ITEM_IDS_BY_POCKET,
  quickPresetDefs: QUICK_PRESET_DEFS,
  narrowProfile: (p) => (isPlatinumProfile(p) ? p : null),
  isHmItem: (id) => id >= PLATINUM_HM_MIN_ID && id <= PLATINUM_HM_MAX_ID,
  resolveName: resolvePlatinumItemName,
  resolveSpriteSlug: resolvePlatinumItemSpriteSlug,
});

export const buildPlatinumItemCatalog = platinumBag.buildCatalog;
export const buildPlatinumQuickPresets = platinumBag.buildQuickPresets;
export const decodePlatinumBagPockets = platinumBag.decodePockets;
export const readPlatinumItemQuantity = platinumBag.readItemQuantity;
export const computePlatinumBagPocketPatches = platinumBag.computePocketPatches;
export const encodePlatinumBagPocketPatches = platinumBag.encodePocketPatches;
export const PLATINUM_BAG_ADAPTER = platinumBag.adapter;

const hgssChanges = {
  tms: { capacity: 101 },
  medicine: { offset: 0x520 },
  berries: { offset: 0x5c0 },
  pokeballs: { offset: 0x6c0, capacity: 24 },
  battle_items: { offset: 0x720 },
  items: {},
  hms: {},
};
const hgssPockets = PLATINUM_BAG_POCKETS.map((pocket) =>
  Object.assign({}, pocket, hgssChanges[pocket.id]),
);
// Apricorn fruit lives in a separate save page. Sport and Park Balls are event-only.
export const HGSS_BAG = createBagCodec({
  gameLabel: "HeartGold/SoulSilver",
  expectedByteSize: 0x79c,
  rareCandyItemId: 50,
  starterRareCandyQty: 999,
  pockets: hgssPockets,
  editableIdsByPocket: {
    ...EDITABLE_ITEM_IDS_BY_POCKET,
    pokeballs: [...EDITABLE_ITEM_IDS_BY_POCKET.pokeballs, ...expandItemIdRanges([[492, 498]])],
  },
  quickPresetDefs: QUICK_PRESET_DEFS,
  narrowProfile: (p) => (isHgssProfile(p) ? p : null),
  isHmItem: (id) => id >= 420 && id <= 427,
  resolveName: resolvePlatinumItemName,
  resolveSpriteSlug: resolvePlatinumItemSpriteSlug,
});
