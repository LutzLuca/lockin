import { readFile } from "node:fs/promises";
import { Data, Effect } from "effect";
import type { GameRomProfile } from "../game-contracts.ts";
import { decodeGen3RomText, GEN3_TERMINATOR } from "./charmap.ts";
import {
  GEN3_GF_HEADER_POINTERS,
  GEN3_MAX_INTERNAL_SPECIES,
  GEN3_MAX_NATIONAL_SPECIES,
  GEN3_ROM_BASE_ADDRESS,
  GEN3_TM_HM_COUNT,
  assertGen3GbaRom,
  parseGen3CoreCatalogs,
  readGen3MapLocations,
  readGen3RomPointer,
  readGen3TrainerMaxLevels,
  type Gen3RomProfile,
} from "./rom-profile.ts";

export class FrlgProfileError extends Data.TaggedError("FrlgProfileError")<{
  readonly message: string;
  readonly cause?: unknown;
}> {}

export const FRLG_MAX_INTERNAL_SPECIES = GEN3_MAX_INTERNAL_SPECIES;
export const FRLG_MAX_NATIONAL_SPECIES = GEN3_MAX_NATIONAL_SPECIES;
export const FRLG_MAX_ITEM = 374;
export const FRLG_MAPSEC_START = 0x58;
export const FRLG_MAPSEC_END = 0xc4;

const TRAINER_COUNT = 743;

const GERMAN_FRLG_POINTERS = {
  ...GEN3_GF_HEADER_POINTERS,
  nationalDex: 0x0431b0,
  mapGroups: 0x05526c,
  trainers: 0x0fb84,
} as const;

export const BPRD_REV0_LAYOUT = {
  profileId: "bprd_rev0",
  gameCode: "BPRD",
  revision: 0,
  gameFreakVersion: 4,
  gameFreakLanguage: 5,
  defaultTrainerName: "ROT",
  pointerOffsets: { ...GERMAN_FRLG_POINTERS, tmHmMoves: 0x125adc },
  tableOffsets: { tmHmCompat: 0x252aec, levelUpLearnsets: 0x25d6d8, mapNamePointers: 0x3f1504 },
} as const;

export const BPRE_REV0_LAYOUT = {
  profileId: "bpre_rev0",
  gameCode: "BPRE",
  revision: 0,
  gameFreakVersion: 4,
  gameFreakLanguage: 2,
  defaultTrainerName: "RED",
  pointerOffsets: {
    ...GEN3_GF_HEADER_POINTERS,
    nationalDex: 0x04323c,
    mapGroups: 0x05524c,
    trainers: 0x0fc00,
    tmHmMoves: 0x125a8c,
  },
  tableOffsets: { tmHmCompat: 0x252bc8, levelUpLearnsets: 0x25d7b4, mapNamePointers: 0x3f1cac },
} as const;

export const BPGD_REV0_LAYOUT = {
  profileId: "bpgd_rev0",
  gameCode: "BPGD",
  revision: 0,
  gameFreakVersion: 5,
  gameFreakLanguage: 5,
  defaultTrainerName: "GRÜN",
  pointerOffsets: { ...GERMAN_FRLG_POINTERS, tmHmMoves: 0x125ab4 },
  tableOffsets: { tmHmCompat: 0x252ac8, levelUpLearnsets: 0x25d6b8, mapNamePointers: 0x3f1340 },
} as const;

export type FrlgLayout =
  | typeof BPRD_REV0_LAYOUT
  | typeof BPRE_REV0_LAYOUT
  | typeof BPGD_REV0_LAYOUT;

const MAP_GROUP_COUNTS = [
  5, 123, 60, 66, 4, 6, 8, 10, 6, 8, 20, 10, 8, 2, 10, 4, 2, 2, 2, 1, 1, 2, 2, 3, 2, 3, 2, 1, 1, 1,
  1, 7, 5, 5, 8, 8, 5, 5, 1, 1, 1, 2, 1,
];

export interface FrlgRomProfile extends Gen3RomProfile {
  readonly profileId: FrlgLayout["profileId"];
  readonly gameCode: FrlgLayout["gameCode"];
  readonly revision: 0;
}

export function isFrlgProfile(profile: GameRomProfile | null): profile is FrlgRomProfile {
  return (
    profile?.profileId === BPRD_REV0_LAYOUT.profileId ||
    profile?.profileId === BPRE_REV0_LAYOUT.profileId ||
    profile?.profileId === BPGD_REV0_LAYOUT.profileId
  );
}

const makeFrlgError = (message: string): Error => new FrlgProfileError({ message });

export function readFrlgRomPointer(
  rom: Buffer,
  pointerOffset: number,
  size: number,
  label: string,
): number {
  return readGen3RomPointer(rom, pointerOffset, size, label, "FRLG", makeFrlgError);
}

export function assertFrlgRom(rom: Buffer, layout: FrlgLayout, label = "ROM"): void {
  assertGen3GbaRom(
    rom,
    {
      familyLabel: "FRLG",
      gameCode: layout.gameCode,
      revision: layout.revision,
      gameFreakVersion: layout.gameFreakVersion,
      gameFreakLanguage: layout.gameFreakLanguage,
    },
    label,
    makeFrlgError,
  );
}

export function deriveFrlgRomProfile(rom: Buffer, layout: FrlgLayout): FrlgRomProfile {
  assertFrlgRom(rom, layout);

  const { pointerOffsets, tableOffsets } = layout;
  const nationalDexOffset = readFrlgRomPointer(
    rom,
    pointerOffsets.nationalDex,
    FRLG_MAX_INTERNAL_SPECIES * 2,
    "National Pokédex",
  );
  const tmHmMovesOffset = readFrlgRomPointer(
    rom,
    pointerOffsets.tmHmMoves,
    GEN3_TM_HM_COUNT * 2,
    "TM/HM moves",
  );

  const catalogs = parseGen3CoreCatalogs({
    rom,
    familyLabel: "FRLG",
    maxItem: FRLG_MAX_ITEM,
    nationalDexTableOffset: nationalDexOffset,
    tmHmMovesTableOffset: tmHmMovesOffset,
    makeError: makeFrlgError,
  });

  const mapNamePointers = tableOffsets.mapNamePointers;
  const locations = Array.from({ length: FRLG_MAPSEC_END + 1 }, () => "");
  for (let section = FRLG_MAPSEC_START; section <= FRLG_MAPSEC_END; section++) {
    const offset = readFrlgRomPointer(
      rom,
      mapNamePointers + (section - FRLG_MAPSEC_START) * 4,
      1,
      "map name",
    );
    const end = rom.indexOf(GEN3_TERMINATOR, offset);
    if (end === -1) {
      throw new FrlgProfileError({ message: "Unterminated FRLG map name." });
    }
    locations[section] = decodeGen3RomText(rom.subarray(offset, end));
  }

  const mapGroupsOffset = readFrlgRomPointer(
    rom,
    pointerOffsets.mapGroups,
    MAP_GROUP_COUNTS.length * 4,
    "map groups",
  );
  const mapLocations = readGen3MapLocations({
    rom,
    mapGroupsTableOffset: mapGroupsOffset,
    mapGroupCounts: MAP_GROUP_COUNTS,
    isValidSection: (section) => section >= FRLG_MAPSEC_START && section <= FRLG_MAPSEC_END,
    familyLabel: "FRLG",
    makeError: makeFrlgError,
  });

  const trainersBase =
    pointerOffsets.trainers + 4 <= rom.length
      ? rom.readUInt32LE(pointerOffsets.trainers) - GEN3_ROM_BASE_ADDRESS
      : -1;
  const trainerMaxLevels = readGen3TrainerMaxLevels(rom, trainersBase, TRAINER_COUNT);

  return {
    profileId: layout.profileId,
    gameCode: layout.gameCode,
    revision: layout.revision,
    ...catalogs,
    locations,
    mapLocations,
    trainerMaxLevels,
  };
}

export function loadFrlgRomProfile(
  romPath: string,
  layout: FrlgLayout,
): Effect.Effect<FrlgRomProfile, FrlgProfileError> {
  return Effect.tryPromise({
    try: async () => deriveFrlgRomProfile(await readFile(romPath), layout),
    catch: (cause) =>
      cause instanceof FrlgProfileError
        ? cause
        : new FrlgProfileError({
            message: cause instanceof Error ? cause.message : String(cause),
            cause,
          }),
  });
}
