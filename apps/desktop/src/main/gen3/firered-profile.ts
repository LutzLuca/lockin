import { readFile } from "node:fs/promises";
import { Data, Effect } from "effect";
import { parseGbaHeader } from "../rom.ts";
import { decodeGen3RomText, GEN3_TERMINATOR } from "./charmap.ts";

export class FireRedProfileError extends Data.TaggedError("FireRedProfileError")<{
  readonly message: string;
  readonly cause?: unknown;
}> {}

export const FIRERED_MAX_INTERNAL_SPECIES = 411;
export const FIRERED_MAX_NATIONAL_SPECIES = 386;
export const FIRERED_MAX_ITEM = 374;
export const FIRERED_MAX_MOVE = 354;
export const FIRERED_MAX_ABILITY = 77;
export const FIRERED_MAPSEC_START = 0x58;
export const FIRERED_MAPSEC_END = 0xc4;
export const FIRERED_MAPSEC_NONE = 0xc5;

const ROM_BASE_ADDRESS = 0x08000000;
const SPECIES_NAME_LENGTH = 11;
const SPECIES_INFO_SIZE = 28;
const BATTLE_MOVE_SIZE = 12;
const MOVE_NAME_LENGTH = 13;
const ABILITY_NAME_LENGTH = 13;
const ITEM_SIZE = 44;
const ITEM_NAME_LENGTH = 14;
export const FIRERED_TM_COUNT = 50;
export const FIRERED_HM_COUNT = 8;
const TM_HM_COUNT = FIRERED_TM_COUNT + FIRERED_HM_COUNT;
const MAP_SECTION_OFFSET = 0x14;
const TRAINER_COUNT = 743;
const TRAINER_STRUCT_SIZE = 40;

export const BPRD_REV0_LAYOUT = {
  profileId: "bprd_rev0",
  gameCode: "BPRD",
  revision: 0,
  gameFreakVersion: 4,
  gameFreakLanguage: 5,
  // ROM offsets storing 32-bit GBA pointers (0x08xxxxxx) to the underlying tables.
  pointerOffsets: {
    speciesNames: 0x144,
    moveNames: 0x148,
    speciesInfo: 0x1bc,
    abilityNames: 0x1c0,
    items: 0x1c8,
    battleMoves: 0x1cc,
    nationalDex: 0x0431b0,
    tmHmMoves: 0x125adc,
    mapGroups: 0x05526c,
    trainers: 0x0fb84,
  },
  // Direct ROM table offsets (not indirected through a ROM pointer).
  tableOffsets: {
    tmHmCompat: 0x252aec,
    levelUpLearnsets: 0x25d6d8,
    mapNamePointers: 0x3f1504,
  },
} as const;

const MAP_GROUP_COUNTS = [
  5, 123, 60, 66, 4, 6, 8, 10, 6, 8, 20, 10, 8, 2, 10, 4, 2, 2, 2, 1, 1, 2, 2, 3, 2, 3, 2, 1, 1, 1,
  1, 7, 5, 5, 8, 8, 5, 5, 1, 1, 1, 2, 1,
];

export interface FireRedRomProfile {
  readonly profileId: "bprd_rev0";
  readonly gameCode: "BPRD";
  readonly revision: 0;
  readonly speciesNames: readonly string[];
  readonly internalToNationalSpecies: readonly number[];
  readonly speciesPrimaryTypes: readonly number[];
  readonly speciesAbilities: readonly (readonly [number, number])[];
  readonly speciesGenderRatios: readonly number[];
  readonly speciesBaseStats: readonly (readonly [number, number, number, number, number, number])[];
  readonly speciesGrowthRates: readonly number[];
  readonly speciesBaseFriendship: readonly number[];
  readonly abilities: readonly string[];
  readonly items: readonly string[];
  readonly moves: readonly string[];
  readonly movePps: readonly number[];
  readonly tmHmMoves: readonly number[];
  readonly locations: readonly string[];
  readonly mapLocations: Readonly<Record<number, number>>;
  readonly trainerMaxLevels: readonly number[];
}

export function readFireRedRomPointer(
  rom: Buffer,
  pointerOffset: number,
  size: number,
  label: string,
): number {
  if (pointerOffset + 4 > rom.length) {
    throw new FireRedProfileError({ message: `Missing FireRed ${label} pointer.` });
  }
  const offset = rom.readUInt32LE(pointerOffset) - ROM_BASE_ADDRESS;
  if (offset < 0 || offset + size > rom.length) {
    throw new FireRedProfileError({ message: `Invalid FireRed ${label} pointer or table bounds.` });
  }
  return offset;
}

export function assertFireRedBprdRev0Rom(rom: Buffer, label = "ROM"): void {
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

function readNames(table: Buffer, stride: number, nameLength = stride): string[] {
  return Array.from({ length: table.length / stride }, (_, index) => {
    const start = index * stride;
    return decodeGen3RomText(table.subarray(start, start + nameLength));
  });
}

export function deriveFireRedRomProfile(rom: Buffer): FireRedRomProfile {
  const layout = BPRD_REV0_LAYOUT;
  assertFireRedBprdRev0Rom(rom);

  const { pointerOffsets, tableOffsets } = layout;
  const readTable = (pointer: number, size: number, label: string): Buffer => {
    const start = readFireRedRomPointer(rom, pointer, size, label);
    return rom.subarray(start, start + size);
  };
  const speciesNamesTable = readTable(
    pointerOffsets.speciesNames,
    (FIRERED_MAX_INTERNAL_SPECIES + 1) * SPECIES_NAME_LENGTH,
    "species names",
  );
  const speciesInfo = readTable(
    pointerOffsets.speciesInfo,
    (FIRERED_MAX_INTERNAL_SPECIES + 1) * SPECIES_INFO_SIZE,
    "species info",
  );
  const nationalDex = readTable(
    pointerOffsets.nationalDex,
    FIRERED_MAX_INTERNAL_SPECIES * 2,
    "National Pokédex",
  );

  const nationalCount = FIRERED_MAX_NATIONAL_SPECIES + 1;
  const internalToNationalSpecies = Array.from(
    { length: FIRERED_MAX_INTERNAL_SPECIES + 1 },
    () => 0,
  );
  const speciesNames = Array.from({ length: nationalCount }, () => "");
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

  for (let internal = 1; internal <= FIRERED_MAX_INTERNAL_SPECIES; internal++) {
    // The Dex table omits species 0 and assigns the unused Unown slots numbers above 386.
    const national = nationalDex.readUInt16LE((internal - 1) * 2);
    if (national === 0 || national > FIRERED_MAX_NATIONAL_SPECIES) continue;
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
    readTable(pointerOffsets.moveNames, (FIRERED_MAX_MOVE + 1) * MOVE_NAME_LENGTH, "move names"),
    MOVE_NAME_LENGTH,
  );
  const movePps = Array.from({ length: FIRERED_MAX_MOVE + 1 }, () => 0);
  if (pointerOffsets.battleMoves + 4 <= rom.length) {
    const battleMovesOffset = rom.readUInt32LE(pointerOffsets.battleMoves) - ROM_BASE_ADDRESS;
    const battleMovesSize = (FIRERED_MAX_MOVE + 1) * BATTLE_MOVE_SIZE;
    if (battleMovesOffset >= 0 && battleMovesOffset + battleMovesSize <= rom.length) {
      for (let moveId = 1; moveId <= FIRERED_MAX_MOVE; moveId++) {
        movePps[moveId] = rom.readUInt8(battleMovesOffset + moveId * BATTLE_MOVE_SIZE + 0x04);
      }
    }
  }
  const abilities = readNames(
    readTable(
      pointerOffsets.abilityNames,
      (FIRERED_MAX_ABILITY + 1) * ABILITY_NAME_LENGTH,
      "ability names",
    ),
    ABILITY_NAME_LENGTH,
  );
  const items = readNames(
    readTable(pointerOffsets.items, (FIRERED_MAX_ITEM + 1) * ITEM_SIZE, "items"),
    ITEM_SIZE,
    ITEM_NAME_LENGTH,
  );
  const tmHm = readTable(pointerOffsets.tmHmMoves, TM_HM_COUNT * 2, "TM/HM moves");
  const tmHmMoves = Array.from({ length: TM_HM_COUNT }, (_, index) => tmHm.readUInt16LE(index * 2));

  const mapNamePointers = tableOffsets.mapNamePointers;
  const locations = Array.from({ length: FIRERED_MAPSEC_END + 1 }, () => "");
  for (let section = FIRERED_MAPSEC_START; section <= FIRERED_MAPSEC_END; section++) {
    const offset = readFireRedRomPointer(
      rom,
      mapNamePointers + (section - FIRERED_MAPSEC_START) * 4,
      1,
      "map name",
    );
    const end = rom.indexOf(GEN3_TERMINATOR, offset);
    if (end === -1) {
      throw new FireRedProfileError({ message: "Unterminated FireRed map name." });
    }
    locations[section] = decodeGen3RomText(rom.subarray(offset, end));
  }

  const mapLocations: Record<number, number> = {};
  const mapGroups = readFireRedRomPointer(
    rom,
    pointerOffsets.mapGroups,
    MAP_GROUP_COUNTS.length * 4,
    "map groups",
  );
  for (const [group, count] of MAP_GROUP_COUNTS.entries()) {
    const groupMaps = readFireRedRomPointer(rom, mapGroups + group * 4, count * 4, "map group");
    for (let map = 0; map < count; map++) {
      const mapHeader = readFireRedRomPointer(
        rom,
        groupMaps + map * 4,
        MAP_SECTION_OFFSET + 1,
        "map header",
      );
      const section = rom.readUInt8(mapHeader + MAP_SECTION_OFFSET);
      if (section >= FIRERED_MAPSEC_START && section <= FIRERED_MAPSEC_END) {
        mapLocations[(group << 8) | map] = section;
      }
    }
  }

  const trainerMaxLevels: number[] = [];
  if (pointerOffsets.trainers + 4 <= rom.length) {
    const trainersBase = rom.readUInt32LE(pointerOffsets.trainers) - ROM_BASE_ADDRESS;
    if (trainersBase >= 0 && trainersBase + TRAINER_COUNT * TRAINER_STRUCT_SIZE <= rom.length) {
      for (let id = 0; id < TRAINER_COUNT; id++) {
        const entry = trainersBase + id * TRAINER_STRUCT_SIZE;
        const partyFlags = rom.readUInt8(entry);
        const partySize = rom.readUInt8(entry + 32);
        const partyOffset = rom.readUInt32LE(entry + 36) - ROM_BASE_ADDRESS;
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
    }
  }

  return {
    profileId: layout.profileId,
    gameCode: layout.gameCode,
    revision: layout.revision,
    speciesNames,
    internalToNationalSpecies,
    speciesPrimaryTypes,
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
    locations,
    mapLocations,
    trainerMaxLevels,
  };
}

export function loadFireRedRomProfile(
  romPath: string,
): Effect.Effect<FireRedRomProfile, FireRedProfileError> {
  return Effect.tryPromise({
    try: async () => deriveFireRedRomProfile(await readFile(romPath)),
    catch: (cause) =>
      cause instanceof FireRedProfileError
        ? cause
        : new FireRedProfileError({
            message: cause instanceof Error ? cause.message : String(cause),
            cause,
          }),
  });
}
