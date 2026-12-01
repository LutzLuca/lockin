import type {
  BagItemEdit,
  BagPocketId,
  BagPocketState,
  BagSlotItem,
  ItemCatalogEntry,
  QuickItemPreset,
} from "@lockin/domain";
import type { BagPatchSlot, BagPocketPatch } from "../game-profile.ts";
import type { SafeRamBytePatch } from "../safe-ram.ts";
import type { FireRedRomProfile } from "./firered-profile.ts";

// SaveBlock1 bag region runs from bagPocket_Items (+0x310) through end of bagPocket_Berries (+0x5F8).
export const FIRERED_BAG_BASE_OFFSET = 0x310;
export const FIRERED_BAG_BYTE_SIZE = 0x2e8;
export const FIRERED_RARE_CANDY_ID = 68;
export const FIRERED_STARTER_RARE_CANDY_QTY = 999;
export const FIRERED_KEY_ITEMS_OFFSET = 0x0a8; // SB1 + 0x3B8
export const FIRERED_KEY_ITEMS_CAPACITY = 30;
export const FIRERED_TM_CASE_ITEM_ID = 364;
export const FIRERED_BERRY_POUCH_ITEM_ID = 365;

export interface FireRedBagPocketSpec {
  readonly id: BagPocketId;
  readonly label: string;
  readonly offset: number;
  readonly capacity: number;
  readonly maxQuantity: number;
}

export const FIRERED_BAG_POCKETS: readonly FireRedBagPocketSpec[] = [
  {
    id: "items",
    label: "Items",
    offset: 0x000, // SB1 + 0x310
    capacity: 42,
    maxQuantity: 999,
  },
  {
    id: "pokeballs",
    label: "Poké Balls",
    offset: 0x120, // SB1 + 0x430
    capacity: 13,
    maxQuantity: 999,
  },
  {
    id: "berries",
    label: "Berries",
    offset: 0x23c, // SB1 + 0x54C
    capacity: 43,
    maxQuantity: 999,
  },
  {
    id: "tms",
    label: "TMs",
    offset: 0x154, // SB1 + 0x464
    capacity: 58,
    maxQuantity: 999,
  },
];

const POCKET_SPEC_BY_ID = new Map<BagPocketId, FireRedBagPocketSpec>(
  FIRERED_BAG_POCKETS.map((spec) => [spec.id, spec]),
);

function expandRanges(ranges: readonly (readonly [number, number])[]): readonly number[] {
  const ids: number[] = [];
  for (const [start, end] of ranges) {
    for (let id = start; id <= end; id++) {
      ids.push(id);
    }
  }
  return ids;
}

// Excludes Key Items, Mail (121..132), HMs (339..346), Safari Ball (5), Enigma Berry (175),
// and unused placeholder slots ("????????") verified against BPRD rev 0 gItems.
const EDITABLE_ITEM_IDS_BY_POCKET: Readonly<Partial<Record<BagPocketId, readonly number[]>>> = {
  items: expandRanges([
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
  pokeballs: expandRanges([
    [1, 4],
    [6, 12],
  ]),
  berries: expandRanges([[133, 174]]),
  tms: expandRanges([[289, 338]]),
};

const EDITABLE_POCKET_BY_ITEM_ID = new Map<number, BagPocketId>();
for (const pocket of FIRERED_BAG_POCKETS) {
  for (const itemId of EDITABLE_ITEM_IDS_BY_POCKET[pocket.id] ?? []) {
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
    itemId: FIRERED_RARE_CANDY_ID,
    pocket: "items",
    quantity: FIRERED_STARTER_RARE_CANDY_QTY,
    fallbackLabel: "Rare Candy",
  },
  {
    id: "max_repel",
    itemId: 84,
    pocket: "items",
    quantity: 99,
    fallbackLabel: "Max Repel",
  },
  {
    id: "full_restore",
    itemId: 19,
    pocket: "items",
    quantity: 99,
    fallbackLabel: "Full Restore",
  },
  {
    id: "max_potion",
    itemId: 20,
    pocket: "items",
    quantity: 99,
    fallbackLabel: "Max Potion",
  },
  {
    id: "full_heal",
    itemId: 23,
    pocket: "items",
    quantity: 99,
    fallbackLabel: "Full Heal",
  },
  {
    id: "max_elixir",
    itemId: 37,
    pocket: "items",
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

export function resolveFireRedItemName(
  itemId: number,
  profile?: FireRedRomProfile | null,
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
      return `${baseName} — ${moveName}`;
    }
  }
  return baseName;
}

export function getFireRedItemPocket(itemId: number): BagPocketId | null {
  return EDITABLE_POCKET_BY_ITEM_ID.get(itemId) ?? null;
}

export function buildFireRedItemCatalog(
  profile?: FireRedRomProfile | null,
): readonly ItemCatalogEntry[] {
  const entries: ItemCatalogEntry[] = [];
  for (const spec of FIRERED_BAG_POCKETS) {
    const ids = EDITABLE_ITEM_IDS_BY_POCKET[spec.id] ?? [];
    const pocketEntries: ItemCatalogEntry[] = ids.map((itemId) => ({
      itemId,
      name: resolveFireRedItemName(itemId, profile),
      pocket: spec.id,
      maxQuantity: spec.maxQuantity,
    }));
    if (spec.id !== "tms") {
      pocketEntries.sort((a, b) => a.name.localeCompare(b.name, "de", { sensitivity: "base" }));
    }
    entries.push(...pocketEntries);
  }
  return entries;
}

export function buildFireRedQuickPresets(
  profile?: FireRedRomProfile | null,
): readonly QuickItemPreset[] {
  return QUICK_PRESET_DEFS.map((preset) => ({
    id: preset.id,
    label: resolveFireRedItemName(preset.itemId, profile, preset.fallbackLabel),
    itemId: preset.itemId,
    pocket: preset.pocket,
    quantity: preset.quantity,
  }));
}

interface RawBagSlot {
  readonly slotIndex: number;
  readonly itemId: number;
  readonly quantity: number;
}

function readRawFireRedPocketSlots(
  bagBytes: Uint8Array,
  spec: FireRedBagPocketSpec,
  bagKey: number,
): readonly RawBagSlot[] {
  if (bagBytes.byteLength < spec.offset + spec.capacity * 4) {
    throw new Error(`Bag buffer too small for pocket ${spec.id}.`);
  }
  const keyLo = bagKey & 0xffff;
  const view = new DataView(bagBytes.buffer, bagBytes.byteOffset, bagBytes.byteLength);
  const items: RawBagSlot[] = [];
  for (let i = 0; i < spec.capacity; i++) {
    const base = spec.offset + i * 4;
    const itemId = view.getUint16(base, true);
    const rawQty = view.getUint16(base + 2, true);
    if (itemId > 0) {
      const quantity = (rawQty ^ keyLo) & 0xffff;
      if (quantity > 0) {
        items.push({ slotIndex: i, itemId, quantity });
      }
    }
  }
  return items;
}

function hasFireRedKeyItem(bagBytes: Uint8Array, targetItemId: number, bagKey: number): boolean {
  if (bagBytes.byteLength < FIRERED_KEY_ITEMS_OFFSET + FIRERED_KEY_ITEMS_CAPACITY * 4) {
    return false;
  }
  const keyLo = bagKey & 0xffff;
  const view = new DataView(bagBytes.buffer, bagBytes.byteOffset, bagBytes.byteLength);
  for (let i = 0; i < FIRERED_KEY_ITEMS_CAPACITY; i++) {
    const base = FIRERED_KEY_ITEMS_OFFSET + i * 4;
    const itemId = view.getUint16(base, true);
    if (itemId === targetItemId) {
      const qty = (view.getUint16(base + 2, true) ^ keyLo) & 0xffff;
      if (qty > 0) return true;
    }
  }
  return false;
}

function getMissingContainerReason(
  pocketId: BagPocketId,
  bagBytes: Uint8Array,
  bagKey: number,
): string | null {
  if (pocketId === "tms" && !hasFireRedKeyItem(bagBytes, FIRERED_TM_CASE_ITEM_ID, bagKey)) {
    return "Obtain the TM Case in-game before editing TMs.";
  }
  if (pocketId === "berries" && !hasFireRedKeyItem(bagBytes, FIRERED_BERRY_POUCH_ITEM_ID, bagKey)) {
    return "Obtain the Berry Pouch in-game before editing Berries.";
  }
  return null;
}

export function decodeFireRedBagPockets(
  bagBytes: Uint8Array,
  profile?: FireRedRomProfile | null,
  bagKey = 0,
): readonly BagPocketState[] {
  if (bagBytes.byteLength < FIRERED_BAG_BYTE_SIZE) {
    throw new Error(
      `Expected at least ${FIRERED_BAG_BYTE_SIZE} bag bytes, got ${bagBytes.byteLength}.`,
    );
  }
  return FIRERED_BAG_POCKETS.map((spec) => {
    const rawSlots = readRawFireRedPocketSlots(bagBytes, spec, bagKey);
    const lockedReason = getMissingContainerReason(spec.id, bagBytes, bagKey);
    const items: BagSlotItem[] = rawSlots.map((slot) => ({
      slotIndex: slot.slotIndex,
      itemId: slot.itemId,
      quantity: slot.quantity,
      name: resolveFireRedItemName(slot.itemId, profile),
      maxQuantity: spec.maxQuantity,
      editable: lockedReason === null && EDITABLE_POCKET_BY_ITEM_ID.get(slot.itemId) === spec.id,
    }));
    if (lockedReason) {
      return {
        id: spec.id,
        label: spec.label,
        capacity: spec.capacity,
        items,
        lockedReason,
      };
    }
    return {
      id: spec.id,
      label: spec.label,
      capacity: spec.capacity,
      items,
    };
  });
}

export function readFireRedItemQuantity(bagBytes: Uint8Array, itemId: number, bagKey = 0): number {
  const pocketId = EDITABLE_POCKET_BY_ITEM_ID.get(itemId);
  if (!pocketId) return 0;
  const spec = POCKET_SPEC_BY_ID.get(pocketId);
  if (!spec || bagBytes.byteLength < spec.offset + spec.capacity * 4) return 0;
  const slots = readRawFireRedPocketSlots(bagBytes, spec, bagKey);
  return slots.find((slot) => slot.itemId === itemId)?.quantity ?? 0;
}

export function computeFireRedBagPocketPatches(
  bagBytes: Uint8Array,
  edits: readonly BagItemEdit[],
  bagKey = 0,
): readonly BagPocketPatch[] {
  if (bagBytes.byteLength < FIRERED_BAG_BYTE_SIZE) {
    throw new Error(
      `Expected at least ${FIRERED_BAG_BYTE_SIZE} bag bytes, got ${bagBytes.byteLength}.`,
    );
  }
  if (edits.length === 0) {
    return [];
  }

  const editsByPocket = new Map<BagPocketId, Map<number, number>>();
  for (const edit of edits) {
    const pocketId = EDITABLE_POCKET_BY_ITEM_ID.get(edit.itemId);
    if (!pocketId) {
      throw new Error(`Item #${edit.itemId} is not editable in the FireRed QoL bag editor.`);
    }
    const spec = POCKET_SPEC_BY_ID.get(pocketId);
    if (!spec) {
      throw new Error(`Unknown bag pocket for item #${edit.itemId}.`);
    }
    if (!Number.isInteger(edit.quantity) || edit.quantity < 0 || edit.quantity > spec.maxQuantity) {
      throw new Error(
        `Invalid quantity ${edit.quantity} for item #${edit.itemId} (allowed 0..${spec.maxQuantity}).`,
      );
    }
    let pocketMap = editsByPocket.get(pocketId);
    if (!pocketMap) {
      pocketMap = new Map<number, number>();
      editsByPocket.set(pocketId, pocketMap);
    }
    pocketMap.set(edit.itemId, edit.quantity);
  }

  const patches: BagPocketPatch[] = [];
  for (const [pocketId, itemEdits] of editsByPocket) {
    const spec = POCKET_SPEC_BY_ID.get(pocketId);
    if (!spec) continue;
    const missingContainer = getMissingContainerReason(pocketId, bagBytes, bagKey);
    if (missingContainer) {
      throw new Error(missingContainer);
    }

    // Preserves read-only slots (e.g. HMs in TM Case, Mail in Items, Enigma Berry in Berries).
    const existingSlots = readRawFireRedPocketSlots(bagBytes, spec, bagKey);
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

    const nextSlots: BagPatchSlot[] = existingSlots.map((slot) => ({
      itemId: slot.itemId,
      quantity: slot.quantity,
    }));

    // Apply removals first so replacing an item in a full pocket works regardless of batch order.
    const orderedEdits = [...itemEdits.entries()].toSorted(
      ([, qtyA], [, qtyB]) => (qtyA === 0 ? 0 : 1) - (qtyB === 0 ? 0 : 1),
    );
    for (const [itemId, quantity] of orderedEdits) {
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

    patches.push({
      pocketId,
      offset: spec.offset,
      capacity: spec.capacity,
      slots: nextSlots,
    });
  }

  return patches;
}

export function encodeFireRedBagPocketPatches(
  patches: readonly BagPocketPatch[],
  bagKey: number,
): readonly SafeRamBytePatch[] {
  const keyLo = bagKey & 0xffff;
  return patches.map((patch) => {
    const buf = new Uint8Array(patch.capacity * 4);
    const view = new DataView(buf.buffer);
    for (let i = 0; i < patch.capacity; i++) {
      const slot = patch.slots[i];
      const itemId = slot?.itemId ?? 0;
      const qty = slot?.quantity ?? 0;
      view.setUint16(i * 4, itemId, true);
      view.setUint16(i * 4 + 2, (qty ^ keyLo) & 0xffff, true);
    }
    return { offset: patch.offset, bytes: buf };
  });
}
