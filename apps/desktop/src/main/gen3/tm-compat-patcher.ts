import type { TmCompatPatchOptions, TmCompatPatchResult } from "../game-contracts.ts";
import { computeTmHmBitmaskBytes, decodeVanillaLearnsetSets } from "../tm-compat-core.ts";
import { type EmeraldLayout, EmeraldProfileError, assertEmeraldRom } from "./emerald-profile.ts";
import {
  type FrlgLayout,
  FrlgProfileError,
  assertFrlgRom,
  readFrlgRomPointer,
} from "./frlg-profile.ts";
import {
  GEN3_HM_COUNT,
  GEN3_MAX_INTERNAL_SPECIES,
  GEN3_MAX_MOVE,
  GEN3_MAX_NATIONAL_SPECIES,
  GEN3_TM_COUNT,
  GEN3_TM_HM_COUNT,
  readGen3RomPointer,
} from "./rom-profile.ts";
import { GEN3_VANILLA_LEARNSETS } from "./vanilla-learnsets.ts";

const TM_HM_ENTRY_BYTES = 8;
const MAX_LEARNSET_ENTRIES = 256;
const UNIVERSAL_TM_SPECIES = new Set<number>(GEN3_VANILLA_LEARNSETS.universalTmSpecies);

interface Gen3SpeciesSlot {
  readonly internalSpecies: number;
  readonly nationalSpecies: number;
}

interface Gen3TmCompatTarget {
  readonly familyLabel: string;
  readonly assertRom: (rom: Buffer, label: string) => void;
  readonly resolveNationalDexOffset: (rom: Buffer) => number;
  readonly resolveTmHmMovesOffset: (rom: Buffer) => number;
  readonly tmHmCompatOffset: number;
  readonly levelUpLearnsetsOffset: number;
  readonly makeError: (message: string) => Error;
}

function readPlayableSpeciesSlots(
  baseRom: Buffer,
  target: Gen3TmCompatTarget,
): readonly Gen3SpeciesSlot[] {
  const natDexOffset = target.resolveNationalDexOffset(baseRom);
  if (natDexOffset < 0 || natDexOffset + GEN3_MAX_INTERNAL_SPECIES * 2 > baseRom.length) {
    throw target.makeError(`Invalid ${target.familyLabel} National Pokédex table bounds.`);
  }

  const slots: Gen3SpeciesSlot[] = [];
  const seenNational = new Set<number>();

  for (let internal = 1; internal <= GEN3_MAX_INTERNAL_SPECIES; internal++) {
    // Legitimate unused internal slots (252..276) map to 0 or >386 (unused Unown forms).
    const national = baseRom.readUInt16LE(natDexOffset + (internal - 1) * 2);
    if (national < 1 || national > GEN3_MAX_NATIONAL_SPECIES) {
      continue;
    }
    if (seenNational.has(national)) {
      throw target.makeError(
        `Duplicate ${target.familyLabel} National Pokédex mapping for species #${national}.`,
      );
    }
    seenNational.add(national);
    slots.push({ internalSpecies: internal, nationalSpecies: national });
  }

  if (seenNational.size !== GEN3_MAX_NATIONAL_SPECIES) {
    throw target.makeError(
      `Incomplete ${target.familyLabel} National Pokédex table (expected ${GEN3_MAX_NATIONAL_SPECIES} unique species, found ${seenNational.size}).`,
    );
  }

  return slots;
}

function readRandomizedLevelUpMoves(
  rom: Buffer,
  internalSpecies: number,
  tableOffset: number,
  target: Gen3TmCompatTarget,
): ReadonlySet<number> {
  const pointerOffset = tableOffset + internalSpecies * 4;
  const dataOffset = readGen3RomPointer(
    rom,
    pointerOffset,
    2,
    "level-up learnset",
    target.familyLabel,
    target.makeError,
  );

  const moves = new Set<number>();
  let pos = dataOffset;
  let count = 0;
  while (pos + 2 <= rom.length && count < MAX_LEARNSET_ENTRIES) {
    const word = rom.readUInt16LE(pos);
    if (word === 0xffff) {
      return moves;
    }
    const moveId = word & 0x01ff;
    if (moveId >= 1 && moveId <= GEN3_MAX_MOVE) {
      moves.add(moveId);
    }
    pos += 2;
    count++;
  }
  throw target.makeError(
    `Unterminated ${target.familyLabel} level-up learnset for internal species #${internalSpecies}.`,
  );
}

function patchGen3AttackBasedTmCompat(
  target: Gen3TmCompatTarget,
  params: {
    readonly baseRom: Buffer;
    readonly randomizedRom: Buffer;
    readonly options: TmCompatPatchOptions;
  },
): TmCompatPatchResult {
  const { baseRom, randomizedRom, options } = params;
  target.assertRom(baseRom, "base ROM");
  target.assertRom(randomizedRom, "randomized ROM");

  const tmHmOffset = target.resolveTmHmMovesOffset(randomizedRom);
  if (tmHmOffset < 0 || tmHmOffset + GEN3_TM_HM_COUNT * 2 > randomizedRom.length) {
    throw target.makeError(`Invalid ${target.familyLabel} TM/HM moves table bounds.`);
  }
  const randomizedTmMoves: number[] = [];
  for (let i = 0; i < GEN3_TM_COUNT; i++) {
    const moveId = randomizedRom.readUInt16LE(tmHmOffset + i * 2);
    if (moveId < 1 || moveId > GEN3_MAX_MOVE) {
      throw target.makeError(
        `Invalid ${target.familyLabel} TM${String(i + 1).padStart(2, "0")} move ID (${moveId}).`,
      );
    }
    randomizedTmMoves.push(moveId);
  }

  const playableSlots = readPlayableSpeciesSlots(baseRom, target);

  const compatTableSize = (GEN3_MAX_INTERNAL_SPECIES + 1) * TM_HM_ENTRY_BYTES;
  if (
    target.tmHmCompatOffset + compatTableSize > baseRom.length ||
    target.tmHmCompatOffset + compatTableSize > randomizedRom.length
  ) {
    throw target.makeError(`${target.familyLabel} TM/HM compatibility table exceeds ROM bounds.`);
  }

  if (
    options.includeRandomizedLevelUpSanity &&
    target.levelUpLearnsetsOffset + (GEN3_MAX_INTERNAL_SPECIES + 1) * 4 > randomizedRom.length
  ) {
    throw target.makeError(
      `${target.familyLabel} level-up learnset pointer table exceeds ROM bounds.`,
    );
  }

  const vanillaSets = decodeVanillaLearnsetSets(GEN3_VANILLA_LEARNSETS);
  const patchedRom = Buffer.from(randomizedRom);

  let tmBitsSet = 0;

  for (const { internalSpecies, nationalSpecies } of playableSlots) {
    const compatOffset = target.tmHmCompatOffset + internalSpecies * TM_HM_ENTRY_BYTES;
    const randomizedLevelUpMoves = options.includeRandomizedLevelUpSanity
      ? readRandomizedLevelUpMoves(
          randomizedRom,
          internalSpecies,
          target.levelUpLearnsetsOffset,
          target,
        )
      : undefined;

    const result = computeTmHmBitmaskBytes({
      existingBytes: patchedRom.subarray(compatOffset, compatOffset + TM_HM_ENTRY_BYTES),
      vanillaBytes: baseRom.subarray(compatOffset, compatOffset + TM_HM_ENTRY_BYTES),
      tmCount: GEN3_TM_COUNT,
      hmCount: GEN3_HM_COUNT,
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
      tmCount: GEN3_TM_COUNT,
      hmCount: GEN3_HM_COUNT,
      tmBitsSet,
    },
  };
}

export function patchFrlgAttackBasedTmCompat(
  layout: FrlgLayout,
  params: {
    readonly baseRom: Buffer;
    readonly randomizedRom: Buffer;
    readonly options: TmCompatPatchOptions;
  },
): TmCompatPatchResult {
  return patchGen3AttackBasedTmCompat(
    {
      familyLabel: "FRLG",
      assertRom: (rom, label) => assertFrlgRom(rom, layout, label),
      resolveNationalDexOffset: (rom) =>
        readFrlgRomPointer(
          rom,
          layout.pointerOffsets.nationalDex,
          GEN3_MAX_INTERNAL_SPECIES * 2,
          "National Pokédex",
        ),
      resolveTmHmMovesOffset: (rom) =>
        readFrlgRomPointer(
          rom,
          layout.pointerOffsets.tmHmMoves,
          GEN3_TM_HM_COUNT * 2,
          "TM/HM moves",
        ),
      tmHmCompatOffset: layout.tableOffsets.tmHmCompat,
      levelUpLearnsetsOffset: layout.tableOffsets.levelUpLearnsets,
      makeError: (message) => new FrlgProfileError({ message }),
    },
    params,
  );
}

export function patchEmeraldAttackBasedTmCompat(
  layout: EmeraldLayout,
  params: {
    readonly baseRom: Buffer;
    readonly randomizedRom: Buffer;
    readonly options: TmCompatPatchOptions;
  },
): TmCompatPatchResult {
  return patchGen3AttackBasedTmCompat(
    {
      familyLabel: "Emerald",
      assertRom: (rom, label) => assertEmeraldRom(rom, layout, label),
      resolveNationalDexOffset: () => layout.tableOffsets.nationalDex,
      resolveTmHmMovesOffset: () => layout.tableOffsets.tmHmMoves,
      tmHmCompatOffset: layout.tableOffsets.tmHmCompat,
      levelUpLearnsetsOffset: layout.tableOffsets.levelUpLearnsets,
      makeError: (message) => new EmeraldProfileError({ message }),
    },
    params,
  );
}
