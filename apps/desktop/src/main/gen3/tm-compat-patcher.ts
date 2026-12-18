import type { TmCompatPatchOptions, TmCompatPatchResult } from "../game-contracts.ts";
import { computeTmHmBitmaskBytes, decodeVanillaLearnsetSets } from "../tm-compat-core.ts";
import {
  type FrlgLayout,
  FRLG_HM_COUNT,
  FRLG_MAX_INTERNAL_SPECIES,
  FRLG_MAX_MOVE,
  FRLG_MAX_NATIONAL_SPECIES,
  FRLG_TM_COUNT,
  FrlgProfileError,
  assertFrlgRom,
  readFrlgRomPointer,
} from "./frlg-profile.ts";
import { GEN3_VANILLA_LEARNSETS } from "./vanilla-learnsets.ts";

const TM_HM_ENTRY_BYTES = 8;
const MAX_LEARNSET_ENTRIES = 256;
const UNIVERSAL_TM_SPECIES = new Set<number>(GEN3_VANILLA_LEARNSETS.universalTmSpecies);

interface FrlgSpeciesSlot {
  readonly internalSpecies: number;
  readonly nationalSpecies: number;
}

function readPlayableSpeciesSlots(baseRom: Buffer, layout: FrlgLayout): readonly FrlgSpeciesSlot[] {
  const natDexOffset = readFrlgRomPointer(
    baseRom,
    layout.pointerOffsets.nationalDex,
    FRLG_MAX_INTERNAL_SPECIES * 2,
    "National Pokédex",
  );

  const slots: FrlgSpeciesSlot[] = [];
  const seenNational = new Set<number>();

  for (let internal = 1; internal <= FRLG_MAX_INTERNAL_SPECIES; internal++) {
    // Legitimate unused internal slots (252..276) map to 0 or >386 (unused Unown forms).
    const national = baseRom.readUInt16LE(natDexOffset + (internal - 1) * 2);
    if (national < 1 || national > FRLG_MAX_NATIONAL_SPECIES) {
      continue;
    }
    if (seenNational.has(national)) {
      throw new FrlgProfileError({
        message: `Duplicate FRLG National Pokédex mapping for species #${national}.`,
      });
    }
    seenNational.add(national);
    slots.push({ internalSpecies: internal, nationalSpecies: national });
  }

  if (seenNational.size !== FRLG_MAX_NATIONAL_SPECIES) {
    throw new FrlgProfileError({
      message: `Incomplete FRLG National Pokédex table (expected ${FRLG_MAX_NATIONAL_SPECIES} unique species, found ${seenNational.size}).`,
    });
  }

  return slots;
}

function readRandomizedLevelUpMoves(
  rom: Buffer,
  internalSpecies: number,
  tableOffset: number,
): ReadonlySet<number> {
  const pointerOffset = tableOffset + internalSpecies * 4;
  const dataOffset = readFrlgRomPointer(rom, pointerOffset, 2, "level-up learnset");

  const moves = new Set<number>();
  let pos = dataOffset;
  let count = 0;
  while (pos + 2 <= rom.length && count < MAX_LEARNSET_ENTRIES) {
    const word = rom.readUInt16LE(pos);
    if (word === 0xffff) {
      return moves;
    }
    const moveId = word & 0x01ff;
    if (moveId >= 1 && moveId <= FRLG_MAX_MOVE) {
      moves.add(moveId);
    }
    pos += 2;
    count++;
  }
  throw new FrlgProfileError({
    message: `Unterminated FRLG level-up learnset for internal species #${internalSpecies}.`,
  });
}

export function patchFrlgAttackBasedTmCompat(
  layout: FrlgLayout,
  params: {
    readonly baseRom: Buffer;
    readonly randomizedRom: Buffer;
    readonly options: TmCompatPatchOptions;
  },
): TmCompatPatchResult {
  const { baseRom, randomizedRom, options } = params;
  assertFrlgRom(baseRom, layout, "base ROM");
  assertFrlgRom(randomizedRom, layout, "randomized ROM");

  const { pointerOffsets, tableOffsets } = layout;
  const tmHmCount = FRLG_TM_COUNT + FRLG_HM_COUNT;
  const tmHmOffset = readFrlgRomPointer(
    randomizedRom,
    pointerOffsets.tmHmMoves,
    tmHmCount * 2,
    "TM/HM moves",
  );
  const randomizedTmMoves: number[] = [];
  for (let i = 0; i < FRLG_TM_COUNT; i++) {
    const moveId = randomizedRom.readUInt16LE(tmHmOffset + i * 2);
    if (moveId < 1 || moveId > FRLG_MAX_MOVE) {
      throw new FrlgProfileError({
        message: `Invalid FRLG TM${String(i + 1).padStart(2, "0")} move ID (${moveId}).`,
      });
    }
    randomizedTmMoves.push(moveId);
  }

  const playableSlots = readPlayableSpeciesSlots(baseRom, layout);

  const compatTableSize = (FRLG_MAX_INTERNAL_SPECIES + 1) * TM_HM_ENTRY_BYTES;
  if (
    tableOffsets.tmHmCompat + compatTableSize > baseRom.length ||
    tableOffsets.tmHmCompat + compatTableSize > randomizedRom.length
  ) {
    throw new FrlgProfileError({
      message: "FRLG TM/HM compatibility table exceeds ROM bounds.",
    });
  }

  if (
    options.includeRandomizedLevelUpSanity &&
    tableOffsets.levelUpLearnsets + (FRLG_MAX_INTERNAL_SPECIES + 1) * 4 > randomizedRom.length
  ) {
    throw new FrlgProfileError({
      message: "FRLG level-up learnset pointer table exceeds ROM bounds.",
    });
  }

  const vanillaSets = decodeVanillaLearnsetSets(GEN3_VANILLA_LEARNSETS);
  const patchedRom = Buffer.from(randomizedRom);

  let tmBitsSet = 0;

  for (const { internalSpecies, nationalSpecies } of playableSlots) {
    const compatOffset = tableOffsets.tmHmCompat + internalSpecies * TM_HM_ENTRY_BYTES;
    const randomizedLevelUpMoves = options.includeRandomizedLevelUpSanity
      ? readRandomizedLevelUpMoves(randomizedRom, internalSpecies, tableOffsets.levelUpLearnsets)
      : undefined;

    const result = computeTmHmBitmaskBytes({
      existingBytes: patchedRom.subarray(compatOffset, compatOffset + TM_HM_ENTRY_BYTES),
      vanillaBytes: baseRom.subarray(compatOffset, compatOffset + TM_HM_ENTRY_BYTES),
      tmCount: FRLG_TM_COUNT,
      hmCount: FRLG_HM_COUNT,
      randomizedTmMoves,
      vanillaMoves: vanillaSets.get(nationalSpecies),
      randomizedLevelUpMoves,
      isUniversalTmLearner: UNIVERSAL_TM_SPECIES.has(nationalSpecies),
      fullHMCompat: options.fullHMCompat,
    });

    patchedRom.set(result.bytes, compatOffset);
    tmBitsSet += result.tmBitsSet;
  }

  return {
    patchedRom,
    stats: {
      speciesPatched: playableSlots.length,
      tmCount: FRLG_TM_COUNT,
      hmCount: FRLG_HM_COUNT,
      tmBitsSet,
    },
  };
}
