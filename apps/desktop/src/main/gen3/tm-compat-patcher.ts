import type {
  GameRomPatchAdapter,
  TmCompatPatchOptions,
  TmCompatPatchResult,
} from "../game-contracts.ts";
import { computeTmHmBitmaskBytes, decodeVanillaLearnsetSets } from "../tm-compat-core.ts";
import {
  BPRD_REV0_LAYOUT,
  FIRERED_HM_COUNT,
  FIRERED_MAX_INTERNAL_SPECIES,
  FIRERED_MAX_MOVE,
  FIRERED_MAX_NATIONAL_SPECIES,
  FIRERED_TM_COUNT,
  FireRedProfileError,
  assertFireRedBprdRev0Rom,
  readFireRedRomPointer,
} from "./firered-profile.ts";
import { GEN3_VANILLA_LEARNSETS } from "./vanilla-learnsets.ts";

const TM_HM_ENTRY_BYTES = 8;
const MAX_LEARNSET_ENTRIES = 256;
const UNIVERSAL_TM_SPECIES = new Set<number>(GEN3_VANILLA_LEARNSETS.universalTmSpecies);

interface FireRedSpeciesSlot {
  readonly internalSpecies: number;
  readonly nationalSpecies: number;
}

function readPlayableSpeciesSlots(baseRom: Buffer): readonly FireRedSpeciesSlot[] {
  const natDexOffset = readFireRedRomPointer(
    baseRom,
    BPRD_REV0_LAYOUT.pointerOffsets.nationalDex,
    FIRERED_MAX_INTERNAL_SPECIES * 2,
    "National Pokédex",
  );

  const slots: FireRedSpeciesSlot[] = [];
  const seenNational = new Set<number>();

  for (let internal = 1; internal <= FIRERED_MAX_INTERNAL_SPECIES; internal++) {
    // Legitimate unused internal slots (252..276) map to 0 or >386 (unused Unown forms).
    const national = baseRom.readUInt16LE(natDexOffset + (internal - 1) * 2);
    if (national < 1 || national > FIRERED_MAX_NATIONAL_SPECIES) {
      continue;
    }
    if (seenNational.has(national)) {
      throw new FireRedProfileError({
        message: `Duplicate FireRed National Pokédex mapping for species #${national}.`,
      });
    }
    seenNational.add(national);
    slots.push({ internalSpecies: internal, nationalSpecies: national });
  }

  if (seenNational.size !== FIRERED_MAX_NATIONAL_SPECIES) {
    throw new FireRedProfileError({
      message: `Incomplete FireRed National Pokédex table (expected ${FIRERED_MAX_NATIONAL_SPECIES} unique species, found ${seenNational.size}).`,
    });
  }

  return slots;
}

function readRandomizedLevelUpMoves(rom: Buffer, internalSpecies: number): ReadonlySet<number> {
  const tableOffset = BPRD_REV0_LAYOUT.tableOffsets.levelUpLearnsets;
  const pointerOffset = tableOffset + internalSpecies * 4;
  const dataOffset = readFireRedRomPointer(rom, pointerOffset, 2, "level-up learnset");

  const moves = new Set<number>();
  let pos = dataOffset;
  let count = 0;
  while (pos + 2 <= rom.length && count < MAX_LEARNSET_ENTRIES) {
    const word = rom.readUInt16LE(pos);
    if (word === 0xffff) {
      return moves;
    }
    const moveId = word & 0x01ff;
    if (moveId >= 1 && moveId <= FIRERED_MAX_MOVE) {
      moves.add(moveId);
    }
    pos += 2;
    count++;
  }
  throw new FireRedProfileError({
    message: `Unterminated FireRed level-up learnset for internal species #${internalSpecies}.`,
  });
}

export function patchFireRedAttackBasedTmCompat(params: {
  readonly baseRom: Buffer;
  readonly randomizedRom: Buffer;
  readonly options: TmCompatPatchOptions;
}): TmCompatPatchResult {
  const { baseRom, randomizedRom, options } = params;
  assertFireRedBprdRev0Rom(baseRom, "base ROM");
  assertFireRedBprdRev0Rom(randomizedRom, "randomized ROM");

  const { pointerOffsets, tableOffsets } = BPRD_REV0_LAYOUT;
  const tmHmCount = FIRERED_TM_COUNT + FIRERED_HM_COUNT;
  const tmHmOffset = readFireRedRomPointer(
    randomizedRom,
    pointerOffsets.tmHmMoves,
    tmHmCount * 2,
    "TM/HM moves",
  );
  const randomizedTmMoves: number[] = [];
  for (let i = 0; i < FIRERED_TM_COUNT; i++) {
    const moveId = randomizedRom.readUInt16LE(tmHmOffset + i * 2);
    if (moveId < 1 || moveId > FIRERED_MAX_MOVE) {
      throw new FireRedProfileError({
        message: `Invalid FireRed TM${String(i + 1).padStart(2, "0")} move ID (${moveId}).`,
      });
    }
    randomizedTmMoves.push(moveId);
  }

  const playableSlots = readPlayableSpeciesSlots(baseRom);

  const compatTableSize = (FIRERED_MAX_INTERNAL_SPECIES + 1) * TM_HM_ENTRY_BYTES;
  if (
    tableOffsets.tmHmCompat + compatTableSize > baseRom.length ||
    tableOffsets.tmHmCompat + compatTableSize > randomizedRom.length
  ) {
    throw new FireRedProfileError({
      message: "FireRed TM/HM compatibility table exceeds ROM bounds.",
    });
  }

  if (
    options.includeRandomizedLevelUpSanity &&
    tableOffsets.levelUpLearnsets + (FIRERED_MAX_INTERNAL_SPECIES + 1) * 4 > randomizedRom.length
  ) {
    throw new FireRedProfileError({
      message: "FireRed level-up learnset pointer table exceeds ROM bounds.",
    });
  }

  const vanillaSets = decodeVanillaLearnsetSets(GEN3_VANILLA_LEARNSETS);
  const patchedRom = Buffer.from(randomizedRom);

  let tmBitsSet = 0;

  for (const { internalSpecies, nationalSpecies } of playableSlots) {
    const compatOffset = tableOffsets.tmHmCompat + internalSpecies * TM_HM_ENTRY_BYTES;
    const randomizedLevelUpMoves = options.includeRandomizedLevelUpSanity
      ? readRandomizedLevelUpMoves(randomizedRom, internalSpecies)
      : undefined;

    const result = computeTmHmBitmaskBytes({
      existingBytes: patchedRom.subarray(compatOffset, compatOffset + TM_HM_ENTRY_BYTES),
      vanillaBytes: baseRom.subarray(compatOffset, compatOffset + TM_HM_ENTRY_BYTES),
      tmCount: FIRERED_TM_COUNT,
      hmCount: FIRERED_HM_COUNT,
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
      tmCount: FIRERED_TM_COUNT,
      hmCount: FIRERED_HM_COUNT,
      tmBitsSet,
    },
  };
}

export const FIRERED_ROM_PATCH_ADAPTER: GameRomPatchAdapter = {
  patchAttackBasedTmCompat: patchFireRedAttackBasedTmCompat,
};
