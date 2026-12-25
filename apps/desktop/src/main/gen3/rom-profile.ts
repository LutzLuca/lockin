import { Data } from "effect";
import type { GameRomProfile } from "../game-contracts.ts";
import { parseGbaHeader } from "../rom.ts";
import { decodeGen3RomText } from "./charmap.ts";

class Gen3ProfileError extends Data.TaggedError("Gen3ProfileError")<{
  readonly message: string;
  readonly cause?: unknown;
}> {}

export const GEN3_MAX_INTERNAL_SPECIES = 411;
export const GEN3_MAX_NATIONAL_SPECIES = 386;
export const GEN3_MAX_MOVE = 354;
export const GEN3_MAX_ABILITY = 77;
export const GEN3_TM_COUNT = 50;
export const GEN3_HM_COUNT = 8;
export const GEN3_TM_HM_COUNT = GEN3_TM_COUNT + GEN3_HM_COUNT;

export const GEN3_ROM_BASE_ADDRESS = 0x08000000;
const SPECIES_NAME_LENGTH = 11;
const SPECIES_INFO_SIZE = 28;
const BATTLE_MOVE_SIZE = 12;
const MOVE_NAME_LENGTH = 13;
const ABILITY_NAME_LENGTH = 13;
const ITEM_SIZE = 44;
const ITEM_NAME_LENGTH = 14;
const MAP_SECTION_OFFSET = 0x14;
const TRAINER_STRUCT_SIZE = 40;

export const GEN3_GF_HEADER_POINTERS = {
  speciesNames: 0x144,
  moveNames: 0x148,
  speciesInfo: 0x1bc,
  abilityNames: 0x1c0,
  items: 0x1c8,
  battleMoves: 0x1cc,
} as const;

export interface Gen3RomProfile extends GameRomProfile {
  readonly gameCode: string;
  readonly revision: number;
  readonly speciesCatchRates: readonly number[];
  readonly internalToNationalSpecies: readonly number[];
  readonly mapLocations: Readonly<Record<number, number>>;
}

export interface Gen3RomIdentitySpec {
  readonly familyLabel: string;
  readonly gameCode: string;
  readonly revision: number;
  readonly gameFreakVersion: number;
  readonly gameFreakLanguage: number;
}

export function readGen3RomPointer(
  rom: Buffer,
  pointerOffset: number,
  size: number,
  label: string,
  familyLabel: string,
  makeError: (message: string) => Error = (message) => new Gen3ProfileError({ message }),
): number {
  if (pointerOffset + 4 > rom.length) {
    throw makeError(`Missing ${familyLabel} ${label} pointer.`);
  }
  const offset = rom.readUInt32LE(pointerOffset) - GEN3_ROM_BASE_ADDRESS;
  if (offset < 0 || offset + size > rom.length) {
    throw makeError(`Invalid ${familyLabel} ${label} pointer or table bounds.`);
  }
  return offset;
}

export function assertGen3GbaRom(
  rom: Buffer,
  spec: Gen3RomIdentitySpec,
  label = "ROM",
  makeError: (message: string) => Error = (message) => new Gen3ProfileError({ message }),
): void {
  const header = parseGbaHeader(rom);
  if (header?.gameCode !== spec.gameCode || header.revision !== spec.revision) {
    throw makeError(
      `Expected ${spec.familyLabel} (${spec.gameCode} rev ${spec.revision}) GBA header for ${label}.`,
    );
  }
  if (
    rom.length < 0x108 ||
    rom.readUInt32LE(0x100) !== spec.gameFreakVersion ||
    rom.readUInt32LE(0x104) !== spec.gameFreakLanguage
  ) {
    throw makeError(`Invalid ${spec.familyLabel} Game Freak header for ${label}.`);
  }
}

function readNames(table: Buffer, stride: number, nameLength = stride): string[] {
  return Array.from({ length: table.length / stride }, (_, index) => {
    const start = index * stride;
    return decodeGen3RomText(table.subarray(start, start + nameLength));
  });
}

function readGen3RomSlice(
  rom: Buffer,
  offset: number,
  size: number,
  label: string,
  familyLabel: string,
  makeError: (message: string) => Error,
): Buffer {
  if (offset < 0 || offset + size > rom.length) {
    throw makeError(`Invalid ${familyLabel} ${label} table bounds.`);
  }
  return rom.subarray(offset, offset + size);
}

export function parseGen3CoreCatalogs(params: {
  readonly rom: Buffer;
  readonly familyLabel: string;
  readonly maxItem: number;
  readonly nationalDexTableOffset: number;
  readonly tmHmMovesTableOffset: number;
  readonly makeError: (message: string) => Error;
}) {
  const { rom, familyLabel, maxItem, nationalDexTableOffset, tmHmMovesTableOffset, makeError } =
    params;
  const readPtrTable = (pointer: number, size: number, label: string): Buffer => {
    const start = readGen3RomPointer(rom, pointer, size, label, familyLabel, makeError);
    return rom.subarray(start, start + size);
  };

  const speciesNamesTable = readPtrTable(
    GEN3_GF_HEADER_POINTERS.speciesNames,
    (GEN3_MAX_INTERNAL_SPECIES + 1) * SPECIES_NAME_LENGTH,
    "species names",
  );
  const speciesInfo = readPtrTable(
    GEN3_GF_HEADER_POINTERS.speciesInfo,
    (GEN3_MAX_INTERNAL_SPECIES + 1) * SPECIES_INFO_SIZE,
    "species info",
  );
  const nationalDex = readGen3RomSlice(
    rom,
    nationalDexTableOffset,
    GEN3_MAX_INTERNAL_SPECIES * 2,
    "National Pokédex",
    familyLabel,
    makeError,
  );

  const nationalCount = GEN3_MAX_NATIONAL_SPECIES + 1;
  const internalToNationalSpecies = Array.from({ length: GEN3_MAX_INTERNAL_SPECIES + 1 }, () => 0);
  const speciesNames = Array.from({ length: nationalCount }, () => "");
  const speciesCatchRates = Array.from({ length: nationalCount }, () => 0);
  const speciesPrimaryTypes = Array.from({ length: nationalCount }, () => -1);
  const speciesAbilities = Array.from({ length: nationalCount }, (): readonly [number, number] => [
    0, 0,
  ]);
  const speciesGenderRatios = Array.from({ length: nationalCount }, () => 0xff);
  const speciesBaseStats = Array.from(
    { length: nationalCount },
    (): readonly [number, number, number, number, number, number] => [0, 0, 0, 0, 0, 0],
  );
  const speciesGrowthRates = Array.from({ length: nationalCount }, () => 0);
  const speciesBaseFriendship = Array.from({ length: nationalCount }, () => 70);

  for (let internal = 1; internal <= GEN3_MAX_INTERNAL_SPECIES; internal++) {
    // The Dex table omits species 0 and assigns the unused Unown slots numbers above 386.
    const national = nationalDex.readUInt16LE((internal - 1) * 2);
    if (national === 0 || national > GEN3_MAX_NATIONAL_SPECIES) continue;
    internalToNationalSpecies[internal] = national;
    const nameStart = internal * SPECIES_NAME_LENGTH;
    speciesNames[national] = decodeGen3RomText(
      speciesNamesTable.subarray(nameStart, nameStart + SPECIES_NAME_LENGTH),
    );
    const infoStart = internal * SPECIES_INFO_SIZE;
    speciesBaseStats[national] = [
      speciesInfo.readUInt8(infoStart + 0x00),
      speciesInfo.readUInt8(infoStart + 0x01),
      speciesInfo.readUInt8(infoStart + 0x02),
      speciesInfo.readUInt8(infoStart + 0x04),
      speciesInfo.readUInt8(infoStart + 0x05),
      speciesInfo.readUInt8(infoStart + 0x03),
    ];
    speciesCatchRates[national] = speciesInfo.readUInt8(infoStart + 0x08);
    speciesPrimaryTypes[national] = speciesInfo.readUInt8(infoStart + 0x06);
    speciesGenderRatios[national] = speciesInfo.readUInt8(infoStart + 0x10);
    speciesBaseFriendship[national] = speciesInfo.readUInt8(infoStart + 0x12);
    speciesGrowthRates[national] = speciesInfo.readUInt8(infoStart + 0x13);
    speciesAbilities[national] = [
      speciesInfo.readUInt8(infoStart + 0x16),
      speciesInfo.readUInt8(infoStart + 0x17),
    ];
  }

  const moves = readNames(
    readPtrTable(
      GEN3_GF_HEADER_POINTERS.moveNames,
      (GEN3_MAX_MOVE + 1) * MOVE_NAME_LENGTH,
      "move names",
    ),
    MOVE_NAME_LENGTH,
  );
  const movePps = Array.from({ length: GEN3_MAX_MOVE + 1 }, () => 0);
  if (GEN3_GF_HEADER_POINTERS.battleMoves + 4 <= rom.length) {
    const battleMovesOffset =
      rom.readUInt32LE(GEN3_GF_HEADER_POINTERS.battleMoves) - GEN3_ROM_BASE_ADDRESS;
    const battleMovesSize = (GEN3_MAX_MOVE + 1) * BATTLE_MOVE_SIZE;
    if (battleMovesOffset >= 0 && battleMovesOffset + battleMovesSize <= rom.length) {
      for (let moveId = 1; moveId <= GEN3_MAX_MOVE; moveId++) {
        movePps[moveId] = rom.readUInt8(battleMovesOffset + moveId * BATTLE_MOVE_SIZE + 0x04);
      }
    }
  }
  const abilities = readNames(
    readPtrTable(
      GEN3_GF_HEADER_POINTERS.abilityNames,
      (GEN3_MAX_ABILITY + 1) * ABILITY_NAME_LENGTH,
      "ability names",
    ),
    ABILITY_NAME_LENGTH,
  );
  const items = readNames(
    readPtrTable(GEN3_GF_HEADER_POINTERS.items, (maxItem + 1) * ITEM_SIZE, "items"),
    ITEM_SIZE,
    ITEM_NAME_LENGTH,
  );
  const tmHm = readGen3RomSlice(
    rom,
    tmHmMovesTableOffset,
    GEN3_TM_HM_COUNT * 2,
    "TM/HM moves",
    familyLabel,
    makeError,
  );
  const tmHmMoves = Array.from({ length: GEN3_TM_HM_COUNT }, (_, index) =>
    tmHm.readUInt16LE(index * 2),
  );

  return {
    internalToNationalSpecies,
    speciesNames,
    speciesPrimaryTypes,
    speciesCatchRates,
    speciesAbilities,
    speciesGenderRatios,
    speciesBaseStats,
    speciesGrowthRates,
    speciesBaseFriendship,
    abilities,
    items,
    moves,
    movePps,
    tmHmMoves,
  };
}

export function readGen3MapLocations(params: {
  readonly rom: Buffer;
  readonly mapGroupsTableOffset: number;
  readonly mapGroupCounts: readonly number[];
  readonly isValidSection: (section: number) => boolean;
  readonly familyLabel: string;
  readonly makeError: (message: string) => Error;
}): Record<number, number> {
  const { rom, mapGroupsTableOffset, mapGroupCounts, isValidSection, familyLabel, makeError } =
    params;
  if (mapGroupsTableOffset < 0 || mapGroupsTableOffset + mapGroupCounts.length * 4 > rom.length) {
    throw makeError(`Invalid ${familyLabel} map groups table bounds.`);
  }
  const mapLocations: Record<number, number> = {};
  for (const [group, count] of mapGroupCounts.entries()) {
    const groupMaps = readGen3RomPointer(
      rom,
      mapGroupsTableOffset + group * 4,
      count * 4,
      "map group",
      familyLabel,
      makeError,
    );
    for (let map = 0; map < count; map++) {
      const mapHeader = readGen3RomPointer(
        rom,
        groupMaps + map * 4,
        MAP_SECTION_OFFSET + 1,
        "map header",
        familyLabel,
        makeError,
      );
      const section = rom.readUInt8(mapHeader + MAP_SECTION_OFFSET);
      if (isValidSection(section)) {
        mapLocations[(group << 8) | map] = section;
      }
    }
  }
  return mapLocations;
}

export function readGen3TrainerMaxLevels(
  rom: Buffer,
  trainersBase: number,
  trainerCount: number,
): readonly number[] {
  const trainerMaxLevels: number[] = [];
  if (trainersBase < 0 || trainersBase + trainerCount * TRAINER_STRUCT_SIZE > rom.length) {
    return trainerMaxLevels;
  }
  for (let id = 0; id < trainerCount; id++) {
    const entry = trainersBase + id * TRAINER_STRUCT_SIZE;
    const partyFlags = rom.readUInt8(entry);
    const partySize = rom.readUInt8(entry + 32);
    const partyOffset = rom.readUInt32LE(entry + 36) - GEN3_ROM_BASE_ADDRESS;
    const stride = (partyFlags & 1) !== 0 ? 16 : 8;
    let maxLevel = 0;
    if (
      partySize >= 1 &&
      partySize <= 6 &&
      partyOffset >= 0 &&
      partyOffset + partySize * stride <= rom.length
    ) {
      for (let i = 0; i < partySize; i++) {
        const level = rom.readUInt16LE(partyOffset + i * stride + 2);
        if (level <= 100 && level > maxLevel) maxLevel = level;
      }
    }
    trainerMaxLevels.push(maxLevel);
  }
  return trainerMaxLevels;
}
