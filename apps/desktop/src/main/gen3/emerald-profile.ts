import { readFile } from "node:fs/promises";
import { Data, Effect } from "effect";
import type { GameRomProfile } from "../game-contracts.ts";
import { decodeGen3RomText, GEN3_TERMINATOR } from "./charmap.ts";
import {
  GEN3_GF_HEADER_POINTERS,
  GEN3_MAX_ABILITY,
  GEN3_MAX_INTERNAL_SPECIES,
  GEN3_MAX_MOVE,
  assertGen3GbaRom,
  parseGen3CoreCatalogs,
  readGen3MapLocations,
  readGen3RomPointer,
  readGen3TrainerMaxLevels,
  type Gen3RomProfile,
} from "./rom-profile.ts";

export class EmeraldProfileError extends Data.TaggedError("EmeraldProfileError")<{
  readonly message: string;
  readonly cause?: unknown;
}> {}

export const EMERALD_MAX_INTERNAL_SPECIES = GEN3_MAX_INTERNAL_SPECIES;
export const EMERALD_MAX_ITEM = 376;
export const EMERALD_MAX_MOVE = GEN3_MAX_MOVE;
export const EMERALD_MAX_ABILITY = GEN3_MAX_ABILITY;

const EMERALD_HOENN_MAPSEC_END = 0x56;
const EMERALD_EXTRA_MAPSEC_START = 0xc5;
export const EMERALD_EXTRA_MAPSEC_END = 0xd4;

const REGION_MAP_ENTRY_SIZE = 8;
const REGION_MAP_NAME_PTR_OFFSET = 4;
const EMERALD_TRAINER_COUNT = 855;

// Verified from pret/pokeemerald data/maps/map_groups.json (34 groups).
export const EMERALD_MAP_GROUP_COUNTS: readonly number[] = [
  57, 5, 5, 6, 7, 8, 9, 7, 7, 14, 8, 17, 10, 23, 13, 15, 15, 2, 2, 2, 3, 1, 1, 1, 108, 61, 89, 2, 1,
  13, 1, 1, 3, 1,
];

export const BPED_REV0_LAYOUT = {
  profileId: "bped_rev0",
  gameCode: "BPED",
  revision: 0,
  gameFreakVersion: 3,
  gameFreakLanguage: 5,
  defaultTrainerName: "BRIX",
  pointerOffsets: GEN3_GF_HEADER_POINTERS,
  tableOffsets: {
    nationalDex: 0x332642,
    mapGroups: 0x4982a8,
    regionMapEntries: 0x5b24b4,
    trainers: 0x3249a0,
    tmMoves: 0x62705c,
    tmHmMoves: 0x627508,
    tmHmCompat: 0x333258,
    levelUpLearnsets: 0x33dd3c,
  },
} as const;

export const BPEE_REV0_LAYOUT = {
  profileId: "bpee_rev0",
  gameCode: "BPEE",
  revision: 0,
  gameFreakVersion: 3,
  gameFreakLanguage: 2,
  defaultTrainerName: "BRENDAN",
  pointerOffsets: GEN3_GF_HEADER_POINTERS,
  tableOffsets: {
    nationalDex: 0x31dc82,
    mapGroups: 0x486578,
    regionMapEntries: 0x5a147c,
    trainers: 0x310030,
    tmMoves: 0x615b94,
    tmHmMoves: 0x616040,
    tmHmCompat: 0x31e898,
    levelUpLearnsets: 0x32937c,
  },
} as const;

export type EmeraldLayout = typeof BPED_REV0_LAYOUT | typeof BPEE_REV0_LAYOUT;

export function isEmeraldProfileId(
  id: GameRomProfile["profileId"] | undefined,
): id is EmeraldLayout["profileId"] {
  return id === BPED_REV0_LAYOUT.profileId || id === BPEE_REV0_LAYOUT.profileId;
}

export function isEmeraldProfile(
  profile: GameRomProfile | null | undefined,
): profile is EmeraldRomProfile {
  return isEmeraldProfileId(profile?.profileId);
}

export interface EmeraldRomProfile extends Gen3RomProfile {
  readonly profileId: EmeraldLayout["profileId"];
  readonly gameCode: EmeraldLayout["gameCode"];
  readonly revision: 0;
}

export function isEmeraldTrackableMapsec(section: number): boolean {
  return (
    (section >= 0 && section <= EMERALD_HOENN_MAPSEC_END) ||
    (section >= EMERALD_EXTRA_MAPSEC_START && section <= EMERALD_EXTRA_MAPSEC_END)
  );
}

const makeEmeraldError = (message: string): Error => new EmeraldProfileError({ message });

export function assertEmeraldRom(rom: Buffer, layout: EmeraldLayout, label = "ROM"): void {
  assertGen3GbaRom(
    rom,
    {
      familyLabel: "Emerald",
      gameCode: layout.gameCode,
      revision: layout.revision,
      gameFreakVersion: layout.gameFreakVersion,
      gameFreakLanguage: layout.gameFreakLanguage,
    },
    label,
    makeEmeraldError,
  );
}

export function deriveEmeraldRomProfile(rom: Buffer, layout: EmeraldLayout): EmeraldRomProfile {
  assertEmeraldRom(rom, layout);

  const { tableOffsets } = layout;
  const catalogs = parseGen3CoreCatalogs({
    rom,
    familyLabel: "Emerald",
    maxItem: EMERALD_MAX_ITEM,
    nationalDexTableOffset: tableOffsets.nationalDex,
    tmHmMovesTableOffset: tableOffsets.tmHmMoves,
    makeError: makeEmeraldError,
  });

  const locations = Array.from({ length: EMERALD_EXTRA_MAPSEC_END + 1 }, () => "");
  for (let section = 0; section <= EMERALD_EXTRA_MAPSEC_END; section++) {
    if (!isEmeraldTrackableMapsec(section)) continue;
    const entryOffset = tableOffsets.regionMapEntries + section * REGION_MAP_ENTRY_SIZE;
    const nameOffset = readGen3RomPointer(
      rom,
      entryOffset + REGION_MAP_NAME_PTR_OFFSET,
      1,
      "map name",
      "Emerald",
      makeEmeraldError,
    );
    const end = rom.indexOf(GEN3_TERMINATOR, nameOffset);
    if (end === -1) {
      throw new EmeraldProfileError({ message: "Unterminated Emerald map name." });
    }
    locations[section] = decodeGen3RomText(rom.subarray(nameOffset, end));
  }

  const mapLocations = readGen3MapLocations({
    rom,
    mapGroupsTableOffset: tableOffsets.mapGroups,
    mapGroupCounts: EMERALD_MAP_GROUP_COUNTS,
    isValidSection: isEmeraldTrackableMapsec,
    familyLabel: "Emerald",
    makeError: makeEmeraldError,
  });

  const trainerMaxLevels = readGen3TrainerMaxLevels(
    rom,
    tableOffsets.trainers,
    EMERALD_TRAINER_COUNT,
  );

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

export function loadEmeraldRomProfile(
  romPath: string,
  layout: EmeraldLayout,
): Effect.Effect<EmeraldRomProfile, EmeraldProfileError> {
  return Effect.tryPromise({
    try: async () => deriveEmeraldRomProfile(await readFile(romPath), layout),
    catch: (cause) =>
      cause instanceof EmeraldProfileError
        ? cause
        : new EmeraldProfileError({
            message: cause instanceof Error ? cause.message : String(cause),
            cause,
          }),
  });
}
