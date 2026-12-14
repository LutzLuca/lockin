export interface VanillaLearnsetTable {
  readonly generation: number;
  readonly maxSpeciesId: number;
  readonly maxMoveId: number;
  readonly universalTmSpecies: readonly number[];
  readonly learnsetsByIndex: Readonly<Record<number, string>>;
}

const decodedTableCache = new WeakMap<
  VanillaLearnsetTable,
  ReadonlyMap<number, ReadonlySet<number>>
>();

export function decodeVanillaLearnsetSets(
  table: VanillaLearnsetTable,
): ReadonlyMap<number, ReadonlySet<number>> {
  const cached = decodedTableCache.get(table);
  if (cached) return cached;

  const result = new Map<number, ReadonlySet<number>>();
  for (const [rawIndex, csv] of Object.entries(table.learnsetsByIndex)) {
    const index = Number(rawIndex);
    if (!Number.isInteger(index) || index < 0) continue;
    const moves = new Set<number>();
    if (csv.length > 0) {
      for (const token of csv.split(",")) {
        const moveId = Number(token);
        if (Number.isInteger(moveId) && moveId >= 1 && moveId <= table.maxMoveId) {
          moves.add(moveId);
        }
      }
    }
    result.set(index, moves);
  }

  decodedTableCache.set(table, result);
  return result;
}

export function propagatePreEvolutionLearnsets(
  baseLearnsets: ReadonlyMap<number, ReadonlySet<number>>,
  preEvolutionBySpecies: ReadonlyMap<number, number>,
): Map<number, Set<number>> {
  const resolved = new Map<number, Set<number>>();

  const resolveSpecies = (speciesId: number, visiting: Set<number>): Set<number> => {
    const existing = resolved.get(speciesId);
    if (existing) return existing;

    const moves = new Set<number>(baseLearnsets.get(speciesId));
    const preEvo = preEvolutionBySpecies.get(speciesId);
    if (preEvo !== undefined && preEvo !== speciesId && !visiting.has(preEvo)) {
      visiting.add(speciesId);
      const inherited = resolveSpecies(preEvo, visiting);
      visiting.delete(speciesId);
      for (const moveId of inherited) {
        moves.add(moveId);
      }
    }
    resolved.set(speciesId, moves);
    return moves;
  };

  for (const speciesId of baseLearnsets.keys()) {
    resolveSpecies(speciesId, new Set<number>());
  }
  for (const speciesId of preEvolutionBySpecies.keys()) {
    resolveSpecies(speciesId, new Set<number>());
  }
  return resolved;
}

export function readBit(bytes: Uint8Array, bitIndex: number): boolean {
  const byteIndex = bitIndex >>> 3;
  const mask = 1 << (bitIndex & 7);
  return ((bytes[byteIndex] ?? 0) & mask) !== 0;
}

export function writeBit(bytes: Uint8Array, bitIndex: number, value: boolean): void {
  const byteIndex = bitIndex >>> 3;
  const mask = 1 << (bitIndex & 7);
  const current = bytes[byteIndex] ?? 0;
  bytes[byteIndex] = value ? current | mask : current & ~mask;
}

export interface ComputeTmHmBitmaskParams {
  readonly existingBytes: Uint8Array;
  readonly vanillaBytes: Uint8Array;
  readonly tmCount: number;
  readonly hmCount: number;
  readonly randomizedTmMoves: readonly number[];
  readonly vanillaMoves: ReadonlySet<number> | undefined;
  readonly randomizedLevelUpMoves?: ReadonlySet<number> | undefined;
  readonly isUniversalTmLearner: boolean;
  readonly fullHMCompat: boolean;
}

export interface ComputeTmHmBitmaskResult {
  readonly bytes: Uint8Array;
  readonly tmBitsSet: number;
}

export function computeTmHmBitmaskBytes(
  params: ComputeTmHmBitmaskParams,
): ComputeTmHmBitmaskResult {
  const requiredBytes = Math.ceil((params.tmCount + params.hmCount) / 8);
  if (params.existingBytes.length < requiredBytes || params.vanillaBytes.length < requiredBytes) {
    throw new Error(
      `TM/HM bitmask buffer too small (expected at least ${requiredBytes} bytes, got ${params.existingBytes.length}/${params.vanillaBytes.length}).`,
    );
  }
  if (params.randomizedTmMoves.length < params.tmCount) {
    throw new Error(
      `Randomized TM move table too short (expected ${params.tmCount}, got ${params.randomizedTmMoves.length}).`,
    );
  }

  // Copy existing bytes first so trailing padding/unused bits stay untouched.
  const out = new Uint8Array(params.existingBytes);
  let tmBitsSet = 0;

  for (let slot = 0; slot < params.tmCount; slot++) {
    const moveId = params.randomizedTmMoves[slot] ?? 0;
    const canLearn =
      params.isUniversalTmLearner ||
      (moveId > 0 &&
        ((params.vanillaMoves?.has(moveId) ?? false) ||
          (params.randomizedLevelUpMoves?.has(moveId) ?? false)));
    writeBit(out, slot, canLearn);
    if (canLearn) {
      tmBitsSet++;
    }
  }

  for (let hm = 0; hm < params.hmCount; hm++) {
    const bitIndex = params.tmCount + hm;
    const canLearnHm = params.fullHMCompat || readBit(params.vanillaBytes, bitIndex);
    writeBit(out, bitIndex, canLearnHm);
  }

  return { bytes: out, tmBitsSet };
}
