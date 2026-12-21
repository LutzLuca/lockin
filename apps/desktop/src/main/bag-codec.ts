import type {
  BagItemEdit,
  BagPocketId,
  BagPocketState,
  BagSlotItem,
  ItemCatalogEntry,
  QuickItemPreset,
} from "@lockin/domain";
import { InvalidOperationError } from "./errors.ts";
import type {
  BagPatchSlot,
  BagPocketPatch,
  GameBagAdapter,
  GameRomProfile,
} from "./game-contracts.ts";
import type { SafeRamBytePatch } from "./safe-ram.ts";

export interface BagPocketSpec {
  readonly id: BagPocketId;
  readonly label: string;
  readonly offset: number;
  readonly capacity: number;
  readonly maxQuantity: number;
  readonly displayCapacity?: number;
  readonly allowMultipleStacks?: boolean;
  readonly sortByItemId?: boolean;
  readonly sortSlots?: (a: BagPatchSlot, b: BagPatchSlot) => number;
  readonly physicalPocketId?: BagPocketId;
}

export interface BagQuickPresetDef {
  readonly id: string;
  readonly itemId: number;
  readonly pocket: BagPocketId;
  readonly quantity: number;
  readonly fallbackLabel: string;
}

interface RawBagSlot {
  readonly slotIndex: number;
  readonly itemId: number;
  readonly quantity: number;
}

export function expandItemIdRanges(
  ranges: readonly (readonly [number, number])[],
): readonly number[] {
  const ids: number[] = [];
  for (const [start, end] of ranges) {
    for (let id = start; id <= end; id += 1) {
      ids.push(id);
    }
  }
  return ids;
}

function buildBagPocketMaps<TSpec extends BagPocketSpec>(
  pockets: readonly TSpec[],
  editableIdsByPocket: Readonly<Partial<Record<BagPocketId, readonly number[]>>>,
): {
  readonly specById: ReadonlyMap<BagPocketId, TSpec>;
  readonly editablePocketByItemId: ReadonlyMap<number, BagPocketId>;
  readonly getPhysicalSpec: (pocketId: BagPocketId) => TSpec | undefined;
} {
  const specById = new Map<BagPocketId, TSpec>(pockets.map((spec) => [spec.id, spec]));
  const editablePocketByItemId = new Map<number, BagPocketId>();
  for (const pocket of pockets) {
    for (const itemId of editableIdsByPocket[pocket.id] ?? []) {
      editablePocketByItemId.set(itemId, pocket.id);
    }
  }
  const getPhysicalSpec = (pocketId: BagPocketId): TSpec | undefined => {
    const spec = specById.get(pocketId);
    if (!spec) return undefined;
    return spec.physicalPocketId ? specById.get(spec.physicalPocketId) : spec;
  };
  return { specById, editablePocketByItemId, getPhysicalSpec };
}

function buildBagItemCatalog(params: {
  readonly pockets: readonly BagPocketSpec[];
  readonly editableIdsByPocket: Readonly<Partial<Record<BagPocketId, readonly number[]>>>;
  readonly resolveName: (itemId: number) => string;
  readonly resolveSpriteSlug: (itemId: number) => string | null;
}): readonly ItemCatalogEntry[] {
  const entries: ItemCatalogEntry[] = [];
  for (const spec of params.pockets) {
    const ids = params.editableIdsByPocket[spec.id] ?? [];
    const pocketEntries: ItemCatalogEntry[] = ids.map((itemId) => ({
      itemId,
      name: params.resolveName(itemId),
      spriteSlug: params.resolveSpriteSlug(itemId),
      pocket: spec.id,
      maxQuantity: spec.maxQuantity,
    }));
    if (spec.id !== "tms" && spec.id !== "hms") {
      pocketEntries.sort((a, b) => a.name.localeCompare(b.name, "de", { sensitivity: "base" }));
    }
    entries.push(...pocketEntries);
  }
  return entries;
}

function buildBagQuickPresets(params: {
  readonly defs: readonly BagQuickPresetDef[];
  readonly resolveName: (itemId: number, fallback: string) => string;
  readonly resolveSpriteSlug: (itemId: number) => string | null;
}): readonly QuickItemPreset[] {
  return params.defs.map((preset) => ({
    id: preset.id,
    label: params.resolveName(preset.itemId, preset.fallbackLabel),
    itemId: preset.itemId,
    spriteSlug: params.resolveSpriteSlug(preset.itemId),
    pocket: preset.pocket,
    quantity: preset.quantity,
  }));
}

function readRawBagPocketSlots(
  bagBytes: Uint8Array,
  spec: BagPocketSpec,
  xorKey = 0,
): readonly RawBagSlot[] {
  if (bagBytes.byteLength < spec.offset + spec.capacity * 4) {
    throw new InvalidOperationError({ message: `Bag buffer too small for pocket ${spec.id}.` });
  }
  const keyLo = xorKey & 0xffff;
  const view = new DataView(bagBytes.buffer, bagBytes.byteOffset, bagBytes.byteLength);
  const items: RawBagSlot[] = [];
  for (let i = 0; i < spec.capacity; i += 1) {
    const base = spec.offset + i * 4;
    const itemId = view.getUint16(base, true);
    if (itemId > 0) {
      const quantity = (view.getUint16(base + 2, true) ^ keyLo) & 0xffff;
      if (quantity > 0) {
        items.push({ slotIndex: i, itemId, quantity });
      }
    }
  }
  return items;
}

function decodeBagPockets(params: {
  readonly bagBytes: Uint8Array;
  readonly expectedByteSize: number;
  readonly pockets: readonly BagPocketSpec[];
  readonly getPhysicalSpec: (pocketId: BagPocketId) => BagPocketSpec | undefined;
  readonly editablePocketByItemId: ReadonlyMap<number, BagPocketId>;
  readonly isHmItem?: (itemId: number) => boolean;
  readonly classifySlotPocket?: (itemId: number, physicalPocketId: BagPocketId) => BagPocketId;
  readonly resolveName: (itemId: number) => string;
  readonly resolveSpriteSlug: (itemId: number) => string | null;
  readonly xorKey?: number;
  readonly getLockedReason?: (pocketId: BagPocketId) => string | null;
}): readonly BagPocketState[] {
  if (params.bagBytes.byteLength < params.expectedByteSize) {
    throw new InvalidOperationError({
      message: `Expected at least ${params.expectedByteSize} bag bytes, got ${params.bagBytes.byteLength}.`,
    });
  }
  const xorKey = params.xorKey ?? 0;
  return params.pockets.map((spec) => {
    const physicalSpec = params.getPhysicalSpec(spec.id) ?? spec;
    const rawSlots = readRawBagPocketSlots(params.bagBytes, physicalSpec, xorKey).filter((slot) => {
      if (params.classifySlotPocket) {
        return params.classifySlotPocket(slot.itemId, physicalSpec.id) === spec.id;
      }
      if (spec.id === "hms") return params.isHmItem?.(slot.itemId) ?? false;
      if (spec.id === "tms") return !(params.isHmItem?.(slot.itemId) ?? false);
      return true;
    });
    const lockedReason = params.getLockedReason?.(spec.id) ?? null;
    const items: BagSlotItem[] = rawSlots.map((slot) => ({
      slotIndex: slot.slotIndex,
      itemId: slot.itemId,
      quantity: slot.quantity,
      name: params.resolveName(slot.itemId),
      spriteSlug: params.resolveSpriteSlug(slot.itemId),
      maxQuantity: spec.maxQuantity,
      editable: lockedReason === null && params.editablePocketByItemId.get(slot.itemId) === spec.id,
    }));
    const capacity = spec.displayCapacity ?? spec.capacity;
    return lockedReason
      ? { id: spec.id, label: spec.label, capacity, items, lockedReason }
      : { id: spec.id, label: spec.label, capacity, items };
  });
}

function readBagItemQuantity(params: {
  readonly bagBytes: Uint8Array;
  readonly itemId: number;
  readonly editablePocketByItemId: ReadonlyMap<number, BagPocketId>;
  readonly getPhysicalSpec: (pocketId: BagPocketId) => BagPocketSpec | undefined;
  readonly xorKey?: number;
}): number {
  const pocketId = params.editablePocketByItemId.get(params.itemId);
  if (!pocketId) return 0;
  const spec = params.getPhysicalSpec(pocketId);
  if (!spec || params.bagBytes.byteLength < spec.offset + spec.capacity * 4) return 0;
  const slots = readRawBagPocketSlots(params.bagBytes, spec, params.xorKey ?? 0);
  let total = 0;
  for (const slot of slots) {
    if (slot.itemId === params.itemId) {
      total += slot.quantity;
    }
  }
  return total;
}

function computeBagPocketPatches(params: {
  readonly gameLabel: string;
  readonly bagBytes: Uint8Array;
  readonly expectedByteSize: number;
  readonly edits: readonly BagItemEdit[];
  readonly specById: ReadonlyMap<BagPocketId, BagPocketSpec>;
  readonly getPhysicalSpec: (pocketId: BagPocketId) => BagPocketSpec | undefined;
  readonly editablePocketByItemId: ReadonlyMap<number, BagPocketId>;
  readonly maxItemId?: number;
  readonly xorKey?: number;
  readonly getLockedReason?: (pocketId: BagPocketId) => string | null;
}): readonly BagPocketPatch[] {
  if (params.bagBytes.byteLength < params.expectedByteSize) {
    throw new InvalidOperationError({
      message: `Expected at least ${params.expectedByteSize} bag bytes, got ${params.bagBytes.byteLength}.`,
    });
  }
  if (params.edits.length === 0) {
    return [];
  }

  // Group edits by physical RAM pocket (HMs share the TM pocket), last edit per itemId wins.
  const editsByPhysicalPocket = new Map<BagPocketId, Map<number, number>>();
  for (const edit of params.edits) {
    const pocketId = params.editablePocketByItemId.get(edit.itemId);
    if (!pocketId) {
      throw new InvalidOperationError({
        message: `Item #${edit.itemId} is not editable in the ${params.gameLabel} QoL bag editor.`,
      });
    }
    const spec = params.specById.get(pocketId);
    const physicalSpec = params.getPhysicalSpec(pocketId);
    if (!spec || !physicalSpec) {
      throw new InvalidOperationError({
        message: `Unknown bag pocket for item #${edit.itemId}.`,
      });
    }
    if (!Number.isInteger(edit.quantity) || edit.quantity < 0 || edit.quantity > spec.maxQuantity) {
      throw new InvalidOperationError({
        message: `Invalid quantity ${edit.quantity} for item #${edit.itemId} (allowed 0..${spec.maxQuantity}).`,
      });
    }
    let pocketMap = editsByPhysicalPocket.get(physicalSpec.id);
    if (!pocketMap) {
      pocketMap = new Map<number, number>();
      editsByPhysicalPocket.set(physicalSpec.id, pocketMap);
    }
    pocketMap.set(edit.itemId, edit.quantity);
  }

  const xorKey = params.xorKey ?? 0;
  const patches: BagPocketPatch[] = [];
  for (const [pocketId, itemEdits] of editsByPhysicalPocket) {
    const spec = params.specById.get(pocketId);
    if (!spec) continue;
    const lockedReason = params.getLockedReason?.(pocketId) ?? null;
    if (lockedReason) {
      throw new InvalidOperationError({ message: lockedReason });
    }

    const existingSlots = readRawBagPocketSlots(params.bagBytes, spec, xorKey);
    const seenIds = new Set<number>();
    for (const slot of existingSlots) {
      if (params.maxItemId !== undefined && slot.itemId > params.maxItemId) {
        throw new InvalidOperationError({
          message: `${spec.label} pocket has an out-of-range item ID (#${slot.itemId}); refusing to rewrite malformed RAM.`,
        });
      }
      if (!spec.allowMultipleStacks && seenIds.has(slot.itemId)) {
        throw new InvalidOperationError({
          message: `${spec.label} pocket has duplicate slots for item #${slot.itemId}; refusing to rewrite malformed RAM.`,
        });
      }
      if (slot.quantity > spec.maxQuantity) {
        throw new InvalidOperationError({
          message: `${spec.label} pocket has an out-of-range quantity (${slot.quantity}) for item #${slot.itemId}; refusing to rewrite malformed RAM.`,
        });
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
        for (let i = nextSlots.length - 1; i >= 0; i -= 1) {
          if (nextSlots[i]?.itemId === itemId) {
            nextSlots.splice(i, 1);
          }
        }
      } else if (existingIdx >= 0) {
        nextSlots[existingIdx] = { itemId, quantity };
        for (let i = nextSlots.length - 1; i > existingIdx; i -= 1) {
          if (nextSlots[i]?.itemId === itemId) {
            nextSlots.splice(i, 1);
          }
        }
      } else {
        if (nextSlots.length >= spec.capacity) {
          throw new InvalidOperationError({
            message: `${spec.label} pocket is full (${spec.capacity}/${spec.capacity} slots). Remove an item first.`,
          });
        }
        nextSlots.push({ itemId, quantity });
      }
    }

    if (spec.sortSlots) {
      nextSlots.sort(spec.sortSlots);
    } else if (spec.sortByItemId === true) {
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

function encodeBagPocketPatches(
  patches: readonly BagPocketPatch[],
  xorKey = 0,
): readonly SafeRamBytePatch[] {
  const keyLo = xorKey & 0xffff;
  return patches.map((patch) => {
    const buf = new Uint8Array(patch.capacity * 4);
    const view = new DataView(buf.buffer);
    for (let i = 0; i < patch.capacity; i += 1) {
      const slot = patch.slots[i];
      const itemId = slot?.itemId ?? 0;
      const qty = slot?.quantity ?? 0;
      view.setUint16(i * 4, itemId, true);
      view.setUint16(i * 4 + 2, (qty ^ keyLo) & 0xffff, true);
    }
    return { offset: patch.offset, bytes: buf };
  });
}

function requireBagXorKey(bagKey: number | null | undefined, label: string): number {
  if (typeof bagKey !== "number" || !Number.isInteger(bagKey) || bagKey < 0 || bagKey > 0xffff) {
    throw new Error(`Missing or invalid ${label} Bag encryption key from BizHawk.`);
  }
  return bagKey;
}

export interface BagCodecSpec<P extends GameRomProfile> {
  readonly gameLabel: string;
  readonly expectedByteSize: number;
  readonly rareCandyItemId: number;
  readonly starterRareCandyQty: number;
  readonly pockets: readonly BagPocketSpec[];
  readonly editableIdsByPocket: Readonly<Partial<Record<BagPocketId, readonly number[]>>>;
  readonly quickPresetDefs: readonly BagQuickPresetDef[];
  readonly maxItemId?: number;
  readonly usesXorKey?: boolean;
  readonly narrowProfile?: (profile: GameRomProfile | null) => P | null;
  readonly isHmItem?: (itemId: number) => boolean;
  readonly classifySlotPocket?: (itemId: number, physicalPocketId: BagPocketId) => BagPocketId;
  readonly getLockedReason?: (
    pocketId: BagPocketId,
    bagBytes: Uint8Array,
    xorKey: number,
  ) => string | null;
  readonly resolveName: (itemId: number, profile?: P | null, fallback?: string) => string;
  readonly resolveSpriteSlug: (itemId: number, profile?: P | null) => string | null;
}

export function createBagCodec<P extends GameRomProfile>(spec: BagCodecSpec<P>) {
  const { specById, editablePocketByItemId, getPhysicalSpec } = buildBagPocketMaps(
    spec.pockets,
    spec.editableIdsByPocket,
  );
  const narrow = spec.narrowProfile ?? (() => null);

  const buildCatalog = (profile?: P | null): readonly ItemCatalogEntry[] =>
    buildBagItemCatalog({
      pockets: spec.pockets,
      editableIdsByPocket: spec.editableIdsByPocket,
      resolveName: (itemId) => spec.resolveName(itemId, profile),
      resolveSpriteSlug: (itemId) => spec.resolveSpriteSlug(itemId, profile),
    });

  const buildQuickPresets = (profile?: P | null): readonly QuickItemPreset[] =>
    buildBagQuickPresets({
      defs: spec.quickPresetDefs,
      resolveName: (itemId, fallback) => spec.resolveName(itemId, profile, fallback),
      resolveSpriteSlug: (itemId) => spec.resolveSpriteSlug(itemId, profile),
    });

  const decodePockets = (
    bagBytes: Uint8Array,
    profile?: P | null,
    xorKey = 0,
  ): readonly BagPocketState[] =>
    decodeBagPockets({
      bagBytes,
      expectedByteSize: spec.expectedByteSize,
      pockets: spec.pockets,
      getPhysicalSpec,
      editablePocketByItemId,
      ...(spec.isHmItem ? { isHmItem: spec.isHmItem } : {}),
      ...(spec.classifySlotPocket ? { classifySlotPocket: spec.classifySlotPocket } : {}),
      resolveName: (itemId) => spec.resolveName(itemId, profile),
      resolveSpriteSlug: (itemId) => spec.resolveSpriteSlug(itemId, profile),
      xorKey,
      ...(spec.getLockedReason
        ? (() => {
            const getLocked = spec.getLockedReason;
            return {
              getLockedReason: (pocketId: BagPocketId) => getLocked(pocketId, bagBytes, xorKey),
            };
          })()
        : {}),
    });

  const readItemQuantity = (bagBytes: Uint8Array, itemId: number, xorKey = 0): number =>
    readBagItemQuantity({
      bagBytes,
      itemId,
      editablePocketByItemId,
      getPhysicalSpec,
      xorKey,
    });

  const computePocketPatches = (
    bagBytes: Uint8Array,
    edits: readonly BagItemEdit[],
    xorKey = 0,
  ): readonly BagPocketPatch[] =>
    computeBagPocketPatches({
      gameLabel: spec.gameLabel,
      bagBytes,
      expectedByteSize: spec.expectedByteSize,
      edits,
      specById,
      getPhysicalSpec,
      editablePocketByItemId,
      ...(spec.maxItemId !== undefined ? { maxItemId: spec.maxItemId } : {}),
      xorKey,
      ...(spec.getLockedReason
        ? (() => {
            const getLocked = spec.getLockedReason;
            return {
              getLockedReason: (pocketId: BagPocketId) => getLocked(pocketId, bagBytes, xorKey),
            };
          })()
        : {}),
    });

  const resolveKey = (bagKey: number | null | undefined): number =>
    spec.usesXorKey ? requireBagXorKey(bagKey, spec.gameLabel) : 0;

  const adapter: GameBagAdapter = {
    rareCandyItemId: spec.rareCandyItemId,
    starterRareCandyQty: spec.starterRareCandyQty,
    decodePockets: (bagBytes, profile, bagKey) =>
      decodePockets(bagBytes, narrow(profile), resolveKey(bagKey)),
    buildCatalog: (profile) => buildCatalog(narrow(profile)),
    buildQuickPresets: (profile) => buildQuickPresets(narrow(profile)),
    readItemQuantity: (bagBytes, itemId, bagKey) =>
      readItemQuantity(bagBytes, itemId, resolveKey(bagKey)),
    computeBytePatches: (bagBytes, edits, bagKey) => {
      const key = resolveKey(bagKey);
      return encodeBagPocketPatches(computePocketPatches(bagBytes, edits, key), key);
    },
  };

  return {
    editablePocketByItemId,
    buildCatalog,
    buildQuickPresets,
    decodePockets,
    readItemQuantity,
    computePocketPatches,
    encodePocketPatches: encodeBagPocketPatches,
    adapter,
  };
}
