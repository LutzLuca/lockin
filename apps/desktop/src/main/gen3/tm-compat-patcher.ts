import type {
  GameRomPatchAdapter,
  TmCompatPatchOptions,
  TmCompatPatchResult,
} from "../game-contracts.ts";
import { parseGbaHeader } from "../rom.ts";
import { computeTmHmBitmaskBytes, decodeVanillaLearnsetSets } from "../tm-compat-core.ts";
import {
  BPRD_REV0_LAYOUT,
  FIRERED_HM_COUNT,
  FIRERED_MAX_INTERNAL_SPECIES,
  FIRERED_MAX_MOVE,
  FIRERED_MAX_NATIONAL_SPECIES,
  FIRERED_TM_COUNT,
  FireRedProfileError,
} from "./firered-profile.ts";
import { GEN3_VANILLA_LEARNSETS } from "./vanilla-learnsets.ts";

const ROM_BASE_ADDRESS = 0x08000000;
const TM_HM_ENTRY_BYTES = 8;
const MAX_LEARNSET_ENTRIES = 256;
const UNIVERSAL_TM_SPECIES = new Set<number>(GEN3_VANILLA_LEARNSETS.universalTmSpecies);

function assertBprdRev0Rom(rom: Buffer, label: string): void {
  const layout = BPRD_REV0_LAYOUT;
  const header = parseGbaHeader(rom);
  if (header?.gameCode !== layout.gameCode || header.revision !== layout.revision) {
    throw new FireRedProfileError({
      message: `Expected German FireRed (BPRD rev 0) GBA header for ${label}.`,
    });
  }
  if (
    rom.length < 0x108 ||
    rom.readUInt32LE(0x100) !== layout.gameFreakVersion ||
    rom.readUInt32LE(0x104) !== layout.gameFreakLanguage
  ) {
    throw new FireRedProfileError({
      message: `Invalid German FireRed Game Freak header for ${label}.`,
    });
  }
}

function readGbaPointer(
  rom: Buffer,
  pointerOffset: number,
  minSize: number,
  label: string,
): number {
  if (pointerOffset + 4 > rom.length) {
    throw new FireRedProfileError({ message: `Missing FireRed ${label} pointer.` });
  }
  const offset = rom.readUInt32LE(pointerOffset) - ROM_BASE_ADDRESS;
  if (offset < 0 || offset + minSize > rom.length) {
    throw new FireRedProfileError({ message: `Invalid FireRed ${label} pointer or bounds.` });
  }
  return offset;
}

function readRandomizedLevelUpMoves(rom: Buffer, internalSpecies: number): ReadonlySet<number> {
  const tableOffset = BPRD_REV0_LAYOUT.tableOffsets.levelUpLearnsets;
  const pointerOffset = tableOffset + internalSpecies * 4;
  const dataOffset = readGbaPointer(rom, pointerOffset, 2, "level-up learnset");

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
  assertBprdRev0Rom(baseRom, "base ROM");
  assertBprdRev0Rom(randomizedRom, "randomized ROM");

  const { pointerOffsets, tableOffsets } = BPRD_REV0_LAYOUT;
  const tmHmCount = FIRERED_TM_COUNT + FIRERED_HM_COUNT;
  const tmHmOffset = readGbaPointer(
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

  const natDexOffset = readGbaPointer(
    baseRom,
    pointerOffsets.nationalDex,
    FIRERED_MAX_INTERNAL_SPECIES * 2,
    "National Pokédex",
  );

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

  let speciesPatched = 0;
  let tmBitsSet = 0;

  for (let internal = 1; internal <= FIRERED_MAX_INTERNAL_SPECIES; internal++) {
    const national = baseRom.readUInt16LE(natDexOffset + (internal - 1) * 2);
    if (national < 1 || national > FIRERED_MAX_NATIONAL_SPECIES) {
      continue;
    }

    const compatOffset = tableOffsets.tmHmCompat + internal * TM_HM_ENTRY_BYTES;
    const randomizedLevelUpMoves = options.includeRandomizedLevelUpSanity
      ? readRandomizedLevelUpMoves(randomizedRom, internal)
      : undefined;

    const result = computeTmHmBitmaskBytes({
      existingBytes: patchedRom.subarray(compatOffset, compatOffset + TM_HM_ENTRY_BYTES),
      vanillaBytes: baseRom.subarray(compatOffset, compatOffset + TM_HM_ENTRY_BYTES),
      tmCount: FIRERED_TM_COUNT,
      hmCount: FIRERED_HM_COUNT,
      randomizedTmMoves,
      vanillaMoves: vanillaSets.get(national),
      randomizedLevelUpMoves,
      isUniversalTmLearner: UNIVERSAL_TM_SPECIES.has(national),
      fullHMCompat: options.fullHMCompat,
    });

    patchedRom.set(result.bytes, compatOffset);
    speciesPatched++;
    tmBitsSet += result.tmBitsSet;
  }

  return {
    patchedRom,
    stats: {
      speciesPatched,
      tmCount: FIRERED_TM_COUNT,
      hmCount: FIRERED_HM_COUNT,
      tmBitsSet,
    },
  };
}

export const FIRERED_ROM_PATCH_ADAPTER: GameRomPatchAdapter = {
  patchAttackBasedTmCompat: patchFireRedAttackBasedTmCompat,
};
