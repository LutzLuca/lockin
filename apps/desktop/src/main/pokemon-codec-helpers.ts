import type {
  PokemonCatalogItem,
  PokemonCatalogMove,
  PokemonCatalogSpecies,
  PokemonEvSpread,
  PokemonIvSpread,
} from "@lockin/domain";
import { PokemonEditError } from "./errors.ts";
import { DEFAULT_FALLBACK_MOVE_PP, calculateMoveMaxPp } from "./pokemon-math.ts";
import type { SafeRamBytePatch } from "./safe-ram.ts";

export const DEFAULT_SPAWN_IVS: PokemonIvSpread = {
  hp: 15,
  atk: 15,
  def: 15,
  spa: 15,
  spd: 15,
  spe: 15,
};

export const DEFAULT_SPAWN_EVS: PokemonEvSpread = {
  hp: 0,
  atk: 0,
  def: 0,
  spa: 0,
  spd: 0,
  spe: 0,
};

export interface PokemonCatalogProfileLike {
  readonly speciesNames: readonly string[];
  readonly speciesAbilities: readonly (readonly [number, number])[];
  readonly abilities: readonly string[];
  readonly moves: readonly string[];
  readonly movePps: readonly number[];
  readonly items: readonly string[];
}

export function getProfileMoveBasePp(
  moveId: number,
  profile: { readonly movePps: readonly number[] } | null,
): number {
  if (moveId <= 0) return 0;
  const romPp = profile?.movePps[moveId];
  return romPp !== undefined && romPp > 0 ? romPp : DEFAULT_FALLBACK_MOVE_PP;
}

export function unpackPackedIvs(ivWord: number): PokemonIvSpread {
  return {
    hp: ivWord & 0x1f,
    atk: (ivWord >>> 5) & 0x1f,
    def: (ivWord >>> 10) & 0x1f,
    spe: (ivWord >>> 15) & 0x1f,
    spa: (ivWord >>> 20) & 0x1f,
    spd: (ivWord >>> 25) & 0x1f,
  };
}

// Bit 30 is isEgg across Gen III-V; bit 31 is abilityBit in Gen III and isNicknamed in Gen IV-V.
export function packPackedIvs(ivs: PokemonIvSpread, isEgg: boolean, bit31: boolean): number {
  return (
    ((ivs.hp & 0x1f) |
      ((ivs.atk & 0x1f) << 5) |
      ((ivs.def & 0x1f) << 10) |
      ((ivs.spe & 0x1f) << 15) |
      ((ivs.spa & 0x1f) << 20) |
      ((ivs.spd & 0x1f) << 25) |
      (isEgg ? 0x40000000 : 0) |
      (bit31 ? 0x80000000 : 0)) >>>
    0
  );
}

export function normalizePokemonMoves(params: {
  readonly moves: readonly number[] | undefined;
  readonly maxMoveId: number;
  readonly defaultMoveId: number;
  readonly fallbackDefault: boolean;
  readonly gameLabel: string;
}): readonly [number, number, number, number] {
  const list: number[] = [];
  if (params.moves) {
    for (const moveId of params.moves) {
      if (!Number.isInteger(moveId) || moveId < 0 || moveId > params.maxMoveId) {
        throw new PokemonEditError({
          code: "invalid_input",
          message: `Invalid ${params.gameLabel} move ID: ${moveId}`,
        });
      }
      if (moveId > 0 && !list.includes(moveId)) {
        list.push(moveId);
      }
      if (list.length === 4) break;
    }
  }
  if (list.length === 0) {
    if (!params.fallbackDefault) {
      throw new PokemonEditError({
        code: "invalid_input",
        message: "A Pokemon must have at least one valid move.",
      });
    }
    list.push(params.defaultMoveId);
  }
  return [list[0] ?? 0, list[1] ?? 0, list[2] ?? 0, list[3] ?? 0];
}

export function reconcilePartyMoves(params: {
  readonly prevMoves: readonly [number, number, number, number];
  readonly prevPps: readonly [number, number, number, number];
  readonly prevUps: readonly [number, number, number, number];
  readonly editMoves: readonly number[] | undefined;
  readonly maxMoveId: number;
  readonly defaultMoveId: number;
  readonly gameLabel: string;
  readonly heal: boolean;
  readonly restoreMovePp: boolean;
  readonly getBasePp: (moveId: number) => number;
}): {
  readonly moves: readonly [number, number, number, number];
  readonly pps: readonly [number, number, number, number];
  readonly ppUps: readonly [number, number, number, number];
  readonly action: "moves" | "PP" | null;
} {
  const normalizedMoves = params.editMoves
    ? normalizePokemonMoves({
        moves: params.editMoves,
        maxMoveId: params.maxMoveId,
        defaultMoveId: params.defaultMoveId,
        fallbackDefault: false,
        gameLabel: params.gameLabel,
      })
    : null;
  const movesChanged =
    normalizedMoves !== null && normalizedMoves.some((moveId, i) => moveId !== params.prevMoves[i]);

  if (normalizedMoves && movesChanged) {
    const nextPps: [number, number, number, number] = [0, 0, 0, 0];
    const nextUps: [number, number, number, number] = [0, 0, 0, 0];
    for (let i = 0; i < 4; i += 1) {
      const moveId = normalizedMoves[i] ?? 0;
      if (moveId === 0) continue;
      const prevIdx = params.prevMoves.indexOf(moveId);
      const ppUps = prevIdx >= 0 ? (params.prevUps[prevIdx] ?? 0) : 0;
      const maxPp = calculateMoveMaxPp(params.getBasePp(moveId), ppUps);
      nextUps[i] = ppUps;
      nextPps[i] =
        prevIdx >= 0 && !params.heal && !params.restoreMovePp
          ? Math.min(maxPp, params.prevPps[prevIdx] ?? maxPp)
          : maxPp;
    }
    return { moves: normalizedMoves, pps: nextPps, ppUps: nextUps, action: "moves" };
  }

  if (params.heal || params.restoreMovePp) {
    const nextPps: [number, number, number, number] = [
      params.prevPps[0],
      params.prevPps[1],
      params.prevPps[2],
      params.prevPps[3],
    ];
    let ppChanged = false;
    for (let i = 0; i < 4; i += 1) {
      const moveId = params.prevMoves[i] ?? 0;
      if (moveId === 0) {
        nextPps[i] = 0;
        continue;
      }
      const maxPp = calculateMoveMaxPp(params.getBasePp(moveId), params.prevUps[i] ?? 0);
      if (nextPps[i] !== maxPp) {
        nextPps[i] = maxPp;
        ppChanged = true;
      }
    }
    return {
      moves: params.prevMoves,
      pps: nextPps,
      ppUps: params.prevUps,
      action: params.restoreMovePp && !params.heal && ppChanged ? "PP" : null,
    };
  }

  return {
    moves: params.prevMoves,
    pps: params.prevPps,
    ppUps: params.prevUps,
    action: null,
  };
}

export function adjustHpForMaxHpChange(
  currentHp: number,
  prevMaxHp: number,
  nextMaxHp: number,
): number {
  if (currentHp === 0) return 0;
  return Math.min(nextMaxHp, Math.max(1, currentHp + Math.max(0, nextMaxHp - prevMaxHp)));
}

export function findEmptyPcBoxSlot(params: {
  readonly boxBytes: Uint8Array;
  readonly expectedBoxBytes: number;
  readonly slotSize: number;
  readonly slotCount: number;
  readonly isSlotEmpty: (slotBytes: Uint8Array) => boolean;
  readonly gameLabel: string;
  readonly preferredSlot?: number | null;
}): number | null {
  if (params.boxBytes.length !== params.expectedBoxBytes) {
    throw new PokemonEditError({
      code: "invalid_input",
      message: `Expected ${params.expectedBoxBytes} ${params.gameLabel} PC box bytes.`,
    });
  }
  if (params.preferredSlot !== undefined && params.preferredSlot !== null) {
    if (
      !Number.isInteger(params.preferredSlot) ||
      params.preferredSlot < 0 ||
      params.preferredSlot >= params.slotCount
    ) {
      throw new PokemonEditError({
        code: "out_of_range",
        message: `Invalid PC slot index: ${params.preferredSlot}`,
      });
    }
    const start = params.preferredSlot * params.slotSize;
    return params.isSlotEmpty(params.boxBytes.subarray(start, start + params.slotSize))
      ? params.preferredSlot
      : null;
  }
  for (let slot = 0; slot < params.slotCount; slot += 1) {
    const start = slot * params.slotSize;
    if (params.isSlotEmpty(params.boxBytes.subarray(start, start + params.slotSize))) {
      return slot;
    }
  }
  return null;
}

export function buildPcBoxSpawnPatch(params: {
  readonly boxBytes: Uint8Array;
  readonly expectedBoxBytes: number;
  readonly slotSize: number;
  readonly slotCount: number;
  readonly isSlotEmpty: (slotBytes: Uint8Array) => boolean;
  readonly gameLabel: string;
  readonly slotIndex: number;
  readonly monBytes: Uint8Array;
}): readonly SafeRamBytePatch[] {
  if (params.boxBytes.length !== params.expectedBoxBytes) {
    throw new PokemonEditError({
      code: "invalid_input",
      message: `Expected ${params.expectedBoxBytes} ${params.gameLabel} PC box bytes.`,
    });
  }
  if (
    !Number.isInteger(params.slotIndex) ||
    params.slotIndex < 0 ||
    params.slotIndex >= params.slotCount
  ) {
    throw new PokemonEditError({
      code: "out_of_range",
      message: `Invalid PC box slot: ${params.slotIndex}`,
    });
  }
  if (params.monBytes.length !== params.slotSize) {
    throw new PokemonEditError({
      code: "invalid_input",
      message: `Expected ${params.slotSize}-byte ${params.gameLabel} boxed Pokemon.`,
    });
  }
  const offset = params.slotIndex * params.slotSize;
  if (!params.isSlotEmpty(params.boxBytes.subarray(offset, offset + params.slotSize))) {
    throw new PokemonEditError({
      code: "invalid_input",
      message: `PC Box slot ${params.slotIndex + 1} is already occupied.`,
    });
  }
  return [{ offset, bytes: Uint8Array.from(params.monBytes) }];
}

export function buildSpeciesCatalog(
  maxSpecies: number,
  profile: PokemonCatalogProfileLike | null,
): readonly PokemonCatalogSpecies[] {
  const entries: PokemonCatalogSpecies[] = [];
  for (let speciesId = 1; speciesId <= maxSpecies; speciesId += 1) {
    const name = profile?.speciesNames[speciesId]?.trim() || `Species #${speciesId}`;
    const pair = profile?.speciesAbilities[speciesId];
    const ab0 = pair && pair[0] > 0 ? (profile.abilities[pair[0]] ?? null) : null;
    const ab1 =
      pair && pair[1] > 0 && pair[1] !== pair[0] ? (profile.abilities[pair[1]] ?? null) : null;
    entries.push({ speciesId, name, abilities: [ab0, ab1] });
  }
  return entries;
}

export function buildMoveCatalog(
  maxMove: number,
  profile: PokemonCatalogProfileLike | null,
): readonly PokemonCatalogMove[] {
  const entries: PokemonCatalogMove[] = [];
  for (let moveId = 1; moveId <= maxMove; moveId += 1) {
    const name = profile?.moves[moveId]?.trim() || `Move #${moveId}`;
    entries.push({
      moveId,
      name,
      basePp: getProfileMoveBasePp(moveId, profile),
    });
  }
  return entries;
}

export function buildHeldItemCatalog(
  maxItem: number,
  profile: PokemonCatalogProfileLike | null,
  invalidNames: ReadonlySet<string>,
  resolveSpriteSlug: (itemId: number) => string | null,
): readonly PokemonCatalogItem[] {
  const entries: PokemonCatalogItem[] = [];
  for (let itemId = 1; itemId <= maxItem; itemId += 1) {
    const name = profile?.items[itemId]?.trim();
    if (!name || invalidNames.has(name)) continue;
    entries.push({ itemId, name, spriteSlug: resolveSpriteSlug(itemId) });
  }
  return entries;
}
