import type {
  BagItemEdit,
  BagPocketId,
  BagPocketState,
  BagSlotItem,
  ItemCatalogEntry,
  QuickItemPreset,
} from "@lockin/domain";
import { resolveGen4ItemSpriteSlug } from "../item-sprites.ts";
import type { SafeRamBytePatch } from "../safe-ram.ts";
import type { PlatinumRomProfile } from "./platinum-profile.ts";

export const PLATINUM_BAG_BYTE_SIZE = 0x770;
export const PLATINUM_RARE_CANDY_ID = 50;
export const PLATINUM_STARTER_RARE_CANDY_QTY = 999;
export const PLATINUM_HM_MIN_ID = 420;
export const PLATINUM_HM_MAX_ID = 427;

export interface PlatinumBagPocketSpec {
  readonly id: BagPocketId;
  readonly label: string;
  readonly offset: number;
  readonly capacity: number;
  readonly maxQuantity: number;
  readonly sortByItemId: boolean;
  readonly physicalPocketId?: BagPocketId;
}

export const PLATINUM_BAG_POCKETS: readonly PlatinumBagPocketSpec[] = [
  {
    id: "medicine",
    label: "Medicine",
    offset: 0x51c,
    capacity: 40,
    maxQuantity: 999,
    sortByItemId: false,
  },
  {
    id: "items",
    label: "Items",
    offset: 0x000,
    capacity: 165,
    maxQuantity: 999,
    sortByItemId: false,
  },
  {
    id: "pokeballs",
    label: "Poké Balls",
    offset: 0x6bc,
    capacity: 15,
    maxQuantity: 999,
    sortByItemId: false,
  },
  {
    id: "battle_items",
    label: "Battle Items",
    offset: 0x6f8,
    capacity: 30,
    maxQuantity: 999,
    sortByItemId: false,
  },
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

const POCKET_SPEC_BY_ID = new Map<BagPocketId, PlatinumBagPocketSpec>(
  PLATINUM_BAG_POCKETS.map((spec) => [spec.id, spec]),
);

function isPlatinumHm(itemId: number): boolean {
  return itemId >= PLATINUM_HM_MIN_ID && itemId <= PLATINUM_HM_MAX_ID;
}

function getPhysicalPocketSpec(pocketId: BagPocketId): PlatinumBagPocketSpec | undefined {
  const spec = POCKET_SPEC_BY_ID.get(pocketId);
  if (!spec) return undefined;
  return spec.physicalPocketId ? POCKET_SPEC_BY_ID.get(spec.physicalPocketId) : spec;
}

function expandRanges(ranges: readonly (readonly [number, number])[]): readonly number[] {
  const ids: number[] = [];
  for (const [start, end] of ranges) {
    for (let id = start; id <= end; id++) {
      ids.push(id);
    }
  }
  return ids;
}

// Matches PKHeX ItemStorage4Pt legal pocket assignments; excludes Key Items, Mail,
// Safari Ball (5), and unreleased Cherish Ball (16) so QoL edits cannot softlock progression.
const EDITABLE_ITEM_IDS_BY_POCKET: Readonly<Record<BagPocketId, readonly number[]>> = {
  medicine: expandRanges([[17, 54]]),
  items: expandRanges([
    [68, 112],
    [135, 136],
    [213, 327],
  ]),
  pokeballs: expandRanges([
    [1, 4],
    [6, 15],
  ]),
  battle_items: expandRanges([[55, 67]]),
  berries: expandRanges([[149, 212]]),
  tms: expandRanges([[328, 419]]),
  hms: expandRanges([[PLATINUM_HM_MIN_ID, PLATINUM_HM_MAX_ID]]),
};

const EDITABLE_POCKET_BY_ITEM_ID = new Map<number, BagPocketId>();
for (const pocket of PLATINUM_BAG_POCKETS) {
  for (const itemId of EDITABLE_ITEM_IDS_BY_POCKET[pocket.id]) {
    EDITABLE_POCKET_BY_ITEM_ID.set(itemId, pocket.id);
  }
}

const QUICK_PRESET_DEFS: readonly {
  readonly id: string;
  readonly itemId: number;
  readonly pocket: BagPocketId;
  readonly quantity: number;
  readonly fallbackLabel: string;
}[] = [
  {
    id: "rare_candy",
    itemId: PLATINUM_RARE_CANDY_ID,
    pocket: "medicine",
    quantity: PLATINUM_STARTER_RARE_CANDY_QTY,
    fallbackLabel: "Rare Candy",
  },
  {
    id: "max_repel",
    itemId: 77,
    pocket: "items",
    quantity: 99,
    fallbackLabel: "Max Repel",
  },
  {
    id: "full_restore",
    itemId: 23,
    pocket: "medicine",
    quantity: 99,
    fallbackLabel: "Full Restore",
  },
  {
    id: "max_potion",
    itemId: 24,
    pocket: "medicine",
    quantity: 99,
    fallbackLabel: "Max Potion",
  },
  {
    id: "full_heal",
    itemId: 27,
    pocket: "medicine",
    quantity: 99,
    fallbackLabel: "Full Heal",
  },
  {
    id: "max_elixir",
    itemId: 41,
    pocket: "medicine",
    quantity: 99,
    fallbackLabel: "Max Elixir",
  },
  {
    id: "ultra_ball",
    itemId: 2,
    pocket: "pokeballs",
    quantity: 99,
    fallbackLabel: "Ultra Ball",
  },
];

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
  return EDITABLE_POCKET_BY_ITEM_ID.get(itemId) ?? null;
}

export function buildPlatinumItemCatalog(
  profile?: PlatinumRomProfile | null,
): readonly ItemCatalogEntry[] {
  const entries: ItemCatalogEntry[] = [];
  for (const spec of PLATINUM_BAG_POCKETS) {
    const pocketEntries: ItemCatalogEntry[] = EDITABLE_ITEM_IDS_BY_POCKET[spec.id].map(
      (itemId) => ({
        itemId,
        name: resolvePlatinumItemName(itemId, profile),
        spriteSlug: resolvePlatinumItemSpriteSlug(itemId, profile),
        pocket: spec.id,
        maxQuantity: spec.maxQuantity,
      }),
    );
    if (spec.id !== "tms" && spec.id !== "hms") {
      pocketEntries.sort((a, b) => a.name.localeCompare(b.name, "de", { sensitivity: "base" }));
    }
    entries.push(...pocketEntries);
  }
  return entries;
}

export function buildPlatinumQuickPresets(
  profile?: PlatinumRomProfile | null,
): readonly QuickItemPreset[] {
  return QUICK_PRESET_DEFS.map((preset) => ({
    id: preset.id,
    label: resolvePlatinumItemName(preset.itemId, profile, preset.fallbackLabel),
    itemId: preset.itemId,
    spriteSlug: resolvePlatinumItemSpriteSlug(preset.itemId, profile),
    pocket: preset.pocket,
    quantity: preset.quantity,
  }));
}

interface RawBagSlot {
  readonly slotIndex: number;
  readonly itemId: number;
  readonly quantity: number;
}

function readRawPocketSlots(
  bagBytes: Uint8Array,
  spec: PlatinumBagPocketSpec,
): readonly RawBagSlot[] {
  if (bagBytes.byteLength < spec.offset + spec.capacity * 4) {
    throw new Error(`Bag buffer too small for pocket ${spec.id}.`);
  }
  const view = new DataView(bagBytes.buffer, bagBytes.byteOffset, bagBytes.byteLength);
  const items: RawBagSlot[] = [];
  for (let i = 0; i < spec.capacity; i++) {
    const base = spec.offset + i * 4;
    const itemId = view.getUint16(base, true);
    const quantity = view.getUint16(base + 2, true);
    if (itemId > 0 && quantity > 0) {
      items.push({ slotIndex: i, itemId, quantity });
    }
  }
  return items;
}

export function decodePlatinumBagPockets(
  bagBytes: Uint8Array,
  profile?: PlatinumRomProfile | null,
): readonly BagPocketState[] {
  if (bagBytes.byteLength < PLATINUM_BAG_BYTE_SIZE) {
    throw new Error(
      `Expected at least ${PLATINUM_BAG_BYTE_SIZE} bag bytes, got ${bagBytes.byteLength}.`,
    );
  }
  return PLATINUM_BAG_POCKETS.map((spec) => {
    const physicalSpec = getPhysicalPocketSpec(spec.id) ?? spec;
    const rawSlots = readRawPocketSlots(bagBytes, physicalSpec).filter((slot) => {
      if (spec.id === "hms") return isPlatinumHm(slot.itemId);
      if (spec.id === "tms") return !isPlatinumHm(slot.itemId);
      return true;
    });
    const items: BagSlotItem[] = rawSlots.map((slot) => ({
      slotIndex: slot.slotIndex,
      itemId: slot.itemId,
      quantity: slot.quantity,
      name: resolvePlatinumItemName(slot.itemId, profile),
      spriteSlug: resolvePlatinumItemSpriteSlug(slot.itemId, profile),
      maxQuantity: spec.maxQuantity,
      editable: EDITABLE_POCKET_BY_ITEM_ID.get(slot.itemId) === spec.id,
    }));
    const displayCapacity = spec.id === "tms" ? 92 : spec.capacity;
    return {
      id: spec.id,
      label: spec.label,
      capacity: displayCapacity,
      items,
    };
  });
}

export function readPlatinumItemQuantity(bagBytes: Uint8Array, itemId: number): number {
  const pocketId = EDITABLE_POCKET_BY_ITEM_ID.get(itemId);
  if (!pocketId) return 0;
  const spec = getPhysicalPocketSpec(pocketId);
  if (!spec || bagBytes.byteLength < spec.offset + spec.capacity * 4) return 0;
  const slots = readRawPocketSlots(bagBytes, spec);
  return slots.find((slot) => slot.itemId === itemId)?.quantity ?? 0;
}

export interface PlatinumBagPatchSlot {
  readonly itemId: number;
  readonly quantity: number;
}

export interface PlatinumBagPocketPatch {
  readonly pocketId: BagPocketId;
  readonly offset: number;
  readonly capacity: number;
  readonly slots: readonly PlatinumBagPatchSlot[];
}

export function computePlatinumBagPocketPatches(
  bagBytes: Uint8Array,
  edits: readonly BagItemEdit[],
): readonly PlatinumBagPocketPatch[] {
  if (bagBytes.byteLength < PLATINUM_BAG_BYTE_SIZE) {
    throw new Error(
      `Expected at least ${PLATINUM_BAG_BYTE_SIZE} bag bytes, got ${bagBytes.byteLength}.`,
    );
  }
  if (edits.length === 0) {
    return [];
  }

  // Group edits by physical RAM pocket (HMs share the TM pocket), last edit per itemId wins.
  const editsByPhysicalPocket = new Map<BagPocketId, Map<number, number>>();
  for (const edit of edits) {
    const pocketId = EDITABLE_POCKET_BY_ITEM_ID.get(edit.itemId);
    if (!pocketId) {
      throw new Error(`Item #${edit.itemId} is not editable in the Platinum QoL bag editor.`);
    }
    const spec = POCKET_SPEC_BY_ID.get(pocketId);
    const physicalSpec = getPhysicalPocketSpec(pocketId);
    if (!spec || !physicalSpec) {
      throw new Error(`Unknown bag pocket for item #${edit.itemId}.`);
    }
    if (!Number.isInteger(edit.quantity) || edit.quantity < 0 || edit.quantity > spec.maxQuantity) {
      throw new Error(
        `Invalid quantity ${edit.quantity} for item #${edit.itemId} (allowed 0..${spec.maxQuantity}).`,
      );
    }
    let pocketMap = editsByPhysicalPocket.get(physicalSpec.id);
    if (!pocketMap) {
      pocketMap = new Map<number, number>();
      editsByPhysicalPocket.set(physicalSpec.id, pocketMap);
    }
    pocketMap.set(edit.itemId, edit.quantity);
  }

  const patches: PlatinumBagPocketPatch[] = [];
  for (const [pocketId, itemEdits] of editsByPhysicalPocket) {
    const spec = POCKET_SPEC_BY_ID.get(pocketId);
    if (!spec) continue;

    // Start from existing non-empty slots so read-only entries remain preserved.
    const existingSlots = readRawPocketSlots(bagBytes, spec);
    const seenIds = new Set<number>();
    for (const slot of existingSlots) {
      if (seenIds.has(slot.itemId)) {
        throw new Error(
          `${spec.label} pocket has duplicate slots for item #${slot.itemId}; refusing to rewrite malformed RAM.`,
        );
      }
      if (slot.quantity > spec.maxQuantity) {
        throw new Error(
          `${spec.label} pocket has an out-of-range quantity (${slot.quantity}) for item #${slot.itemId}; refusing to rewrite malformed RAM.`,
        );
      }
      seenIds.add(slot.itemId);
    }

    const nextSlots: PlatinumBagPatchSlot[] = existingSlots.map((slot) => ({
      itemId: slot.itemId,
      quantity: slot.quantity,
    }));

    for (const [itemId, quantity] of itemEdits) {
      const existingIdx = nextSlots.findIndex((slot) => slot.itemId === itemId);
      if (quantity === 0) {
        if (existingIdx >= 0) {
          nextSlots.splice(existingIdx, 1);
        }
      } else if (existingIdx >= 0) {
        nextSlots[existingIdx] = { itemId, quantity };
      } else {
        if (nextSlots.length >= spec.capacity) {
          throw new Error(
            `${spec.label} pocket is full (${spec.capacity}/${spec.capacity} slots). Remove an item first.`,
          );
        }
        nextSlots.push({ itemId, quantity });
      }
    }

    // Matches pokeplatinum Bag_TryAddItem: Berries and TMs/HMs stay sorted ascending by item ID.
    if (spec.sortByItemId) {
      nextSlots.sort((a, b) => a.itemId - b.itemId);
    }

    patches.push({
      pocketId,
      offset: spec.offset,
      capacity: spec.capacity,
      slots: nextSlots,
    });
  }

  return patches;
}

export function encodePlatinumBagPocketPatches(
  patches: readonly PlatinumBagPocketPatch[],
): readonly SafeRamBytePatch[] {
  return patches.map((patch) => {
    const buf = new Uint8Array(patch.capacity * 4);
    const view = new DataView(buf.buffer);
    for (let i = 0; i < patch.slots.length; i++) {
      const slot = patch.slots[i];
      if (!slot) continue;
      view.setUint16(i * 4, slot.itemId, true);
      view.setUint16(i * 4 + 2, slot.quantity, true);
    }
    return { offset: patch.offset, bytes: buf };
  });
}
