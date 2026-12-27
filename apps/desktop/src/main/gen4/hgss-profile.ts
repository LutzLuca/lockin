import { readFile } from "node:fs/promises";
import type { HgssProfileId, MemoryProfileId } from "@lockin/domain";
import { Data, Effect } from "effect";
import type { GameRomProfile } from "../game-contracts.ts";
import { decodeNdsBlz, parseNarcMembers, parseNitroFiles } from "../nds.ts";
import {
  CPUD_REV0_LAYOUT,
  CPUE_REV0_LAYOUT,
  decodeGen4MessageBank,
  readGen4Tables,
  resolvePlatinumFormPersonalIndex,
  scanGen4TmHmTable,
  type PlatinumRomProfile,
} from "./platinum-profile.ts";

const english = {
  defaultTrainerName: "ETHAN",
  languageId: 2,
  saveDataPointer: 0x021d2228,
  fieldSystemPointer: 0x021d4158,
  mapTable: 0xf6be0,
  battleTemplate: 0x020fa484,
  fieldMain: 0x021e5be5,
};
const german = {
  defaultTrainerName: "ETHAN",
  languageId: 5,
  saveDataPointer: 0x021d2208,
  fieldSystemPointer: 0x021d4138,
  mapTable: 0xf6b94,
  battleTemplate: 0x020fa438,
  fieldMain: 0x021e5bc5,
};
export const HGSS_LAYOUTS = {
  ipke_rev0: { ...english, gameCode: "IPKE", originGameId: 7, wild: "a/0/3/7" },
  ipge_rev0: { ...english, gameCode: "IPGE", originGameId: 8, wild: "a/1/3/6" },
  ipkd_rev0: { ...german, gameCode: "IPKD", originGameId: 7, wild: "a/0/3/7" },
  ipgd_rev0: { ...german, gameCode: "IPGD", originGameId: 8, wild: "a/1/3/6" },
} as const;

export interface HgssRomProfile extends GameRomProfile {
  readonly profileId: HgssProfileId;
  readonly saveDataPointer: number;
  readonly fieldSystemPointer: number;
  readonly mapSections: readonly number[];
  readonly wildSpeciesByMap: readonly (readonly number[])[];
  readonly headbuttSpeciesByMap: readonly (readonly number[])[];
  readonly contestSpecies: readonly number[];
  readonly speciesWeights: readonly number[];
  readonly speciesCatchRates: readonly number[];
  readonly specialLocations: readonly string[];
  readonly eventLocations: readonly string[];
  readonly trainerNames: readonly string[];
  readonly trainerClasses: readonly string[];
}
export type Gen4RomProfile = PlatinumRomProfile | HgssRomProfile;
export const GEN4_LAYOUTS = {
  cpud_rev0: CPUD_REV0_LAYOUT,
  cpue_rev0: CPUE_REV0_LAYOUT,
  ...HGSS_LAYOUTS,
} as const;
export function isHgssProfileId(id: MemoryProfileId): id is HgssProfileId {
  return Object.hasOwn(HGSS_LAYOUTS, id);
}
export function isHgssProfile(profile: GameRomProfile | null): profile is HgssRomProfile {
  return profile !== null && isHgssProfileId(profile.profileId);
}
class HgssProfileError extends Data.TaggedError("HgssProfileError")<{
  readonly message: string;
  readonly cause?: unknown;
}> {}

export function readHgssArm9(rom: Buffer, id: HgssProfileId) {
  const layout = HGSS_LAYOUTS[id];
  if (
    rom.length < 0x200 ||
    rom.toString("latin1", 12, 16) !== layout.gameCode ||
    rom[30] !== 0 ||
    rom.readUInt32LE(0x28) !== 0x02000000
  )
    throw new Error("Expected " + layout.gameCode + " rev 0.");
  const start = rom.readUInt32LE(0x20);
  const end = start + rom.readUInt32LE(0x2c);
  if (start < 0x200 || end > rom.length) throw new Error("Invalid HGSS ARM9 extent.");
  const raw = rom.subarray(start, end);
  const arm = decodeNdsBlz(raw) ?? raw;
  if (
    arm.length < layout.battleTemplate - 0x02000000 + 16 ||
    [0x0203e3a9, 0x0203e3ad, 0x0203e3c1, 12].some(
      (word, i) => arm.readUInt32LE(layout.battleTemplate - 0x02000000 + i * 4) !== word,
    ) ||
    arm.readUInt32LE(0x2729c) !== layout.saveDataPointer ||
    arm.readUInt32LE(0x3dea0) !== layout.fieldSystemPointer ||
    arm.readUInt32LE(0x3e3d0) !== layout.battleTemplate ||
    arm.readUInt32LE(0x3b2a8) !== 0x02000000 + layout.mapTable
  )
    throw new Error("Unrecognized HGSS ARM9 layout.");
  return arm;
}
export function extractHgssMachines(arm: Buffer) {
  // The item routine loads this table through the literal at 0x02078020.
  const start = arm.readUInt32LE(0x78020) - 0x02000000;
  if (start < 4 || start + 200 > arm.length) throw new Error("Invalid HGSS machine table pointer.");
  const moves = scanGen4TmHmTable(
    arm.subarray(start - 4, start + 200),
    Buffer.from([30, 0, 50, 0]),
    [15, 19, 57, 70, 250, 249, 127, 431],
  );
  if (!moves) throw new Error("Invalid HGSS TM/HM table.");
  return moves;
}

function speciesList(data: Buffer, positions: readonly number[]) {
  const species = new Set<number>();
  for (const offset of positions) {
    const id = data.readUInt16LE(offset);
    if (id > 493) throw new Error("Invalid HGSS encounter species.");
    if (id > 0) species.add(id);
  }
  return [...species];
}
function offsets(start: number, count: number, stride: number) {
  return Array.from({ length: count }, (_, i) => start + i * stride);
}
// Three grass time periods, radio, surf, rock smash, rods and swarms.
const wildOffsets = [...offsets(20, 40, 2), ...offsets(102, 22, 4), ...offsets(188, 4, 2)];
export function deriveHgssRomProfile(rom: Buffer, id: HgssProfileId): HgssRomProfile {
  const layout = HGSS_LAYOUTS[id];
  const arm = readHgssArm9(rom, id);
  const files = parseNitroFiles(rom);
  function file(path: string) {
    const data = files.get(path);
    if (!data) throw new Error("Missing HGSS file " + path);
    return data;
  }
  const banks = parseNarcMembers(file("a/0/2/7"));
  function bank(index: number, min: number) {
    const data = banks[index];
    if (!data) throw new Error("Missing HGSS text bank " + index);
    const texts = decodeGen4MessageBank(data);
    if (texts.length < min) throw new Error("Incomplete HGSS text bank " + index);
    return texts;
  }
  const locations = bank(279, 235);
  const wild = parseNarcMembers(file(layout.wild)).map((data) => {
    if (data.length !== 196) throw new Error("Invalid HGSS encounter bank.");
    return speciesList(data, wildOffsets);
  });
  const headbuttSpeciesByMap = parseNarcMembers(file("a/2/5/2")).map((data) => {
    if (data.length === 4) return [];
    if (data.length < 76) throw new Error("Invalid HGSS Headbutt bank.");
    return speciesList(data, offsets(4, 18, 4));
  });
  const contest = file("data/mushi/mushi_encount.bin");
  const mapCount = file("fielddata/maptable/mapname.bin").length / 16;
  if (mapCount !== 540 || headbuttSpeciesByMap.length !== mapCount || contest.length !== 320)
    throw new Error("Invalid HGSS map or contest table.");
  const mapSections: number[] = [];
  const wildSpeciesByMap = Array.from({ length: mapCount }, (_, i) => {
    const offset = layout.mapTable + i * 24;
    const section = arm.readUInt8(offset + 18);
    const encounter = arm.readUInt8(offset);
    if (section >= locations.length || (encounter !== 255 && !wild[encounter]))
      throw new Error("Invalid HGSS map header " + i);
    mapSections.push(section);
    return wild[encounter] ?? [];
  });
  const weights = parseNarcMembers(file("a/0/7/4"))[1];
  const tables = readGen4Tables(file("a/0/0/2"), file("a/0/1/1"), file("a/0/5/5"), file("a/0/5/6"));
  if (
    weights?.length !== 494 * 4 ||
    tables.speciesBaseStats.length < 508 ||
    tables.movePps.length < 468 ||
    tables.trainerMaxLevels.length < 738
  )
    throw new Error("Incomplete HGSS data tables.");
  return {
    profileId: id,
    gameCode: layout.gameCode,
    revision: 0,
    saveDataPointer: layout.saveDataPointer,
    fieldSystemPointer: layout.fieldSystemPointer,
    ...tables,
    locations,
    mapSections,
    wildSpeciesByMap,
    headbuttSpeciesByMap,
    contestSpecies: speciesList(contest, offsets(0, 40, 8)),
    speciesWeights: Array.from({ length: 494 }, (_, i) => weights.readUInt32LE(i * 4)),
    speciesNames: bank(237, 494),
    abilities: bank(720, 124),
    items: bank(222, 537),
    moves: bank(750, 468),
    trainerNames: bank(729, 738),
    trainerClasses: bank(730, 1),
    eventLocations: bank(280, 1),
    specialLocations: bank(281, 1),
    resolveFormPersonalIndex: resolvePlatinumFormPersonalIndex,
    tmHmMoves: extractHgssMachines(arm),
  };
}

export function loadHgssRomProfile(path: string, id: HgssProfileId) {
  return Effect.tryPromise({
    try: async () => deriveHgssRomProfile(await readFile(path), id),
    catch: (cause) =>
      new HgssProfileError({
        message: cause instanceof Error ? cause.message : String(cause),
        cause,
      }),
  });
}
