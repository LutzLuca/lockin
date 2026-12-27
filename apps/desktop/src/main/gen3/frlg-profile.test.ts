import { describe, expect, it } from "vitest";
import {
  decodeGen3RomText,
  decodeGen3String,
  encodeGen3String,
  GEN3_TERMINATOR,
} from "./charmap.ts";
import {
  BPRD_REV0_LAYOUT,
  BPRE_REV0_LAYOUT,
  BPGD_REV0_LAYOUT,
  deriveFrlgRomProfile,
  FrlgProfileError,
} from "./frlg-profile.ts";

const SPECIES_NAMES = 0x0200;
const SPECIES_INFO = 0x1400;
const MOVE_NAMES = 0x4200;
const ABILITY_NAMES = 0x5500;
const NATIONAL_DEX = 0x6000;
const ITEMS = 0x10000;
const BATTLE_MOVES = 0x13800;
const TM_HM_MOVES = 0x15000;
const MAP_GROUPS = 0x20000;
const SHARED_MAPS = 0x200b0;
const FIRST_GROUP_MAPS = 0x20300;
const LAST_GROUP_MAPS = 0x20320;
const FIRST_MAP_HEADER = 0x20400;
const NO_SECTION_HEADER = 0x20420;
const LAST_MAP_HEADER = 0x20440;
const FIRST_MAP_NAME = 0x20500;
const LAST_MAP_NAME = 0x20520;
const MAP_NAME_POINTERS = 0x3f1504;

function writeGbaHeader(rom: Buffer, gameCode = "BPRD", revision = 0): void {
  rom.write(gameCode, 0xac, "ascii");
  rom[0xbc] = revision;
  const checksum = rom.subarray(0xa0, 0xbd).reduce((sum, byte) => sum + byte, 0x19);
  rom[0xbd] = -checksum & 0xff;
}

function makeRom(): Buffer {
  const rom = Buffer.alloc(MAP_NAME_POINTERS + 109 * 4);
  const pointer = (at: number, to: number): void => {
    rom.writeUInt32LE(0x08000000 + to, at);
  };
  writeGbaHeader(rom);
  rom.writeUInt32LE(4, 0x100);
  rom.writeUInt32LE(5, 0x104);
  pointer(0x144, SPECIES_NAMES);
  pointer(0x148, MOVE_NAMES);
  pointer(0x1bc, SPECIES_INFO);
  pointer(0x1c0, ABILITY_NAMES);
  pointer(0x1c8, ITEMS);
  pointer(0x1cc, BATTLE_MOVES);
  pointer(0x0431b0, NATIONAL_DEX);
  pointer(0x125adc, TM_HM_MOVES);
  pointer(0x05526c, MAP_GROUPS);

  for (let section = 0; section < 109; section++) {
    pointer(MAP_NAME_POINTERS + section * 4, FIRST_MAP_NAME);
  }
  pointer(MAP_NAME_POINTERS + 108 * 4, LAST_MAP_NAME);
  rom.set(encodeGen3String("ALABASTIA", 16), FIRST_MAP_NAME);
  rom.set(encodeGen3String("HÖHLE", 16), LAST_MAP_NAME);

  for (let group = 0; group < 43; group++) {
    pointer(MAP_GROUPS + group * 4, SHARED_MAPS);
  }
  for (let map = 0; map < 123; map++) {
    pointer(SHARED_MAPS + map * 4, FIRST_MAP_HEADER);
  }
  pointer(MAP_GROUPS, FIRST_GROUP_MAPS);
  for (let map = 0; map < 5; map++) {
    pointer(FIRST_GROUP_MAPS + map * 4, FIRST_MAP_HEADER);
  }
  pointer(FIRST_GROUP_MAPS + 4 * 4, NO_SECTION_HEADER);
  pointer(MAP_GROUPS + 42 * 4, LAST_GROUP_MAPS);
  pointer(LAST_GROUP_MAPS, LAST_MAP_HEADER);
  rom[FIRST_MAP_HEADER + 0x14] = 0x58;
  rom[NO_SECTION_HEADER + 0x14] = 0xc5;
  rom[LAST_MAP_HEADER + 0x14] = 0xc4;
  return rom;
}

describe("Gen III charmap", () => {
  it("encodes German characters and pads the remaining bytes with terminators", () => {
    const text = "ÄÖÜäöü ßé♂♀";
    const bytes = Uint8Array.of(
      0xf1,
      0xf2,
      0xf3,
      0xf4,
      0xf5,
      0xf6,
      0x00,
      0x15,
      0x1b,
      0xb5,
      0xb6,
      0xff,
      0xff,
    );
    expect(encodeGen3String(text, bytes.length)).toEqual(bytes);
    expect(decodeGen3String(bytes)).toEqual({ text, hasUnknown: false });
    expect(encodeGen3String("BOX 1", 4)).toEqual(Uint8Array.of(0xbc, 0xc9, 0xd2, GEN3_TERMINATOR));
    expect(encodeGen3String("BOX 1", 0)).toEqual(new Uint8Array(0));
  });

  it("decodes composite glyphs, flags unknown bytes and stops at the terminator", () => {
    const blockBox = Uint8Array.of(
      0x55,
      0x56,
      0x57,
      0x58,
      0x59,
      0xbc,
      0xc9,
      0xd2,
      0xfe,
      0xff,
      0x18,
    );
    expect(decodeGen3String(blockBox)).toEqual({ text: "POKéBLOCKBOX", hasUnknown: false });
    expect(decodeGen3String(Uint8Array.of(0x00, 0x53, 0x54, 0xfe, 0x18, 0x00, 0xff))).toEqual({
      text: " PKMN ?",
      hasUnknown: true,
    });
  });

  it("handles ROM line breaks and safely skips control commands and placeholders", () => {
    const text = Uint8Array.of(
      0x00,
      0xbb,
      0xfc,
      0x04,
      0xbb,
      0xff,
      0xbb,
      0xfe,
      0xbc,
      0xfd,
      0x01,
      0xfa,
      0xbd,
      0xfb,
      0xbe,
      0xfc,
      0x07,
      0xff,
      0xbf,
    );
    expect(decodeGen3RomText(text)).toBe("A B C D");
    expect(decodeGen3RomText(Uint8Array.of(0xbb, 0xfc, 0x04, 0x01))).toBe("A");
    expect(decodeGen3RomText(Uint8Array.of(0xbb, 0xfd))).toBe("A");
  });
});

describe("deriveFrlgRomProfile", () => {
  it("reads English FireRed from its own pointer slots and rejects a German Game Freak header", () => {
    const rom = Buffer.concat([makeRom(), Buffer.alloc(0x800)]);
    writeGbaHeader(rom, "BPRE");
    expect(() => deriveFrlgRomProfile(rom, BPRE_REV0_LAYOUT)).toThrow(/Game Freak header/);
    rom.writeUInt32LE(2, 0x104);
    rom.writeUInt32LE(0x08000000 + NATIONAL_DEX, 0x4323c);
    rom.writeUInt16LE(252, NATIONAL_DEX + 276 * 2);
    rom.set(encodeGen3String("TREECKO", 11), SPECIES_NAMES + 277 * 11);
    rom.writeUInt32LE(0x08000000 + TM_HM_MOVES, 0x125a8c);
    rom.writeUInt16LE(264, TM_HM_MOVES);
    rom.writeUInt32LE(0x08000000 + MAP_GROUPS, 0x5524c);
    rom.copyWithin(0x3f1cac, MAP_NAME_POINTERS, MAP_NAME_POINTERS + 109 * 4);
    rom.set(encodeGen3String("PALLET TOWN", 16), FIRST_MAP_NAME);
    const profile = deriveFrlgRomProfile(rom, BPRE_REV0_LAYOUT);
    expect(profile.profileId).toBe("bpre_rev0");
    expect(profile.speciesNames[252]).toBe("TREECKO");
    expect(profile.locations[0x58]).toBe("PALLET TOWN");
    expect(profile.tmHmMoves[0]).toBe(264);
  });

  it("uses LeafGreen's TM and map tables and rejects mixed build headers", () => {
    const rom = makeRom();
    writeGbaHeader(rom, "BPGD");
    expect(() => deriveFrlgRomProfile(rom, BPGD_REV0_LAYOUT)).toThrow(/Game Freak header/);
    rom.writeUInt32LE(5, 0x100);
    rom.writeUInt32LE(0x08000000 + TM_HM_MOVES, 0x125ab4);
    rom.writeUInt16LE(264, TM_HM_MOVES);
    rom.copyWithin(0x3f1340, MAP_NAME_POINTERS, MAP_NAME_POINTERS + 109 * 4);
    const profile = deriveFrlgRomProfile(rom, BPGD_REV0_LAYOUT);
    expect(profile.profileId).toBe("bpgd_rev0");
    expect(profile.locations[0x58]).toBe("ALABASTIA");
    expect(profile.tmHmMoves[0]).toBe(264);
    expect(() => deriveFrlgRomProfile(rom, BPRD_REV0_LAYOUT)).toThrow(/BPRD/);
  });

  it("indexes species names and species info by National Dex number", () => {
    const rom = makeRom();
    for (const [internal, national, name] of [
      [277, 252, "GECKARBOR"],
      [410, 386, "DEOXYS"],
      [411, 358, "PALIMPALIM"],
    ] as const) {
      rom.writeUInt16LE(national, NATIONAL_DEX + (internal - 1) * 2);
      rom.set(encodeGen3String(name, 11), SPECIES_NAMES + internal * 11);
    }
    for (let internal = 252; internal <= 276; internal++) {
      rom.writeUInt16LE(internal + 135, NATIONAL_DEX + (internal - 1) * 2);
    }
    const info = SPECIES_INFO + 277 * 28;
    rom[info + 0x00] = 40; // HP
    rom[info + 0x01] = 45; // Atk
    rom[info + 0x02] = 35; // Def
    rom[info + 0x03] = 70; // Spe
    rom[info + 0x04] = 65; // SpA
    rom[info + 0x05] = 55; // SpD
    rom[info + 0x06] = 14;
    rom[info + 0x08] = 123;
    rom[info + 0x07] = 10;
    rom[info + 0x10] = 31;
    rom[info + 0x12] = 70;
    rom[info + 0x13] = 3; // Medium Slow
    rom[info + 0x16] = 65;
    rom[info + 0x17] = 77;
    rom[BATTLE_MOVES + 354 * 12 + 0x04] = 5;

    const profile = deriveFrlgRomProfile(rom, BPRD_REV0_LAYOUT);
    expect(profile).toMatchObject({ profileId: "bprd_rev0", gameCode: "BPRD", revision: 0 });
    expect(profile.internalToNationalSpecies).toHaveLength(412);
    expect(profile.internalToNationalSpecies.slice(252, 277)).toEqual(
      Array.from({ length: 25 }, () => 0),
    );
    expect(profile.internalToNationalSpecies[277]).toBe(252);
    expect(profile.internalToNationalSpecies.slice(410)).toEqual([386, 358]);
    expect(profile.speciesNames).toHaveLength(387);
    expect(profile.speciesNames[0]).toBe("");
    expect(profile.speciesNames[252]).toBe("GECKARBOR");
    expect(profile.speciesNames[358]).toBe("PALIMPALIM");
    expect(profile.speciesNames[386]).toBe("DEOXYS");
    expect(profile.speciesPrimaryTypes[0]).toBe(-1);
    expect(profile.speciesPrimaryTypes[252]).toBe(14);
    expect(profile.speciesCatchRates[252]).toBe(123);
    expect(profile.speciesAbilities[252]).toEqual([65, 77]);
    expect(profile.speciesGenderRatios[0]).toBe(0xff);
    expect(profile.speciesGenderRatios[252]).toBe(31);
    expect(profile.speciesBaseStats[252]).toEqual([40, 45, 35, 65, 55, 70]);
    expect(profile.speciesGrowthRates[252]).toBe(3);
    expect(profile.speciesBaseFriendship[252]).toBe(70);
    expect(profile.movePps[354]).toBe(5);
  });

  it("extracts localized names and randomized TM and HM moves from the ROM tables", () => {
    const rom = makeRom();
    const tmHmMoves = Array.from({ length: 58 }, (_, index) => 354 - index * 2);
    for (const [index, move] of tmHmMoves.entries()) {
      rom.writeUInt16LE(move, TM_HM_MOVES + index * 2);
    }
    rom.set(encodeGen3String("PSYCHOSCHUB", 13), MOVE_NAMES + 354 * 13);
    rom.set(encodeGen3String("KLIMASCHUTZ", 13), ABILITY_NAMES + 77 * 13);
    rom.set(Uint8Array.of(0x55, 0x56, 0x57, 0x58, 0x59, 0xbc, 0xc9, 0xd2, 0xff), ITEMS + 273 * 44);
    rom.set(encodeGen3String("MÜNZKORB", 14), ITEMS + 374 * 44);

    const profile = deriveFrlgRomProfile(rom, BPRD_REV0_LAYOUT);
    expect(profile.tmHmMoves).toEqual(tmHmMoves);
    expect(profile.moves).toHaveLength(355);
    expect(profile.moves[354]).toBe("PSYCHOSCHUB");
    expect(profile.abilities).toHaveLength(78);
    expect(profile.abilities[77]).toBe("KLIMASCHUTZ");
    expect(profile.items).toHaveLength(375);
    expect(profile.items[273]).toBe("POKéBLOCKBOX");
    expect(profile.items[374]).toBe("MÜNZKORB");
  });

  it("maps every group and in-range map section and skips maps without a section", () => {
    const profile = deriveFrlgRomProfile(makeRom(), BPRD_REV0_LAYOUT);
    expect(profile.locations).toHaveLength(0xc5);
    expect(profile.locations[0x57]).toBe("");
    expect(profile.locations[0x58]).toBe("ALABASTIA");
    expect(profile.locations[0xc4]).toBe("HÖHLE");
    expect(Object.keys(profile.mapLocations)).toHaveLength(424);
    expect(profile.mapLocations[0]).toBe(0x58);
    expect(profile.mapLocations[4]).toBeUndefined();
    expect(profile.mapLocations[0x017a]).toBe(0x58);
    expect(profile.mapLocations[0x2a00]).toBe(0xc4);
  });

  it("rejects corrupt GBA headers, different revisions and different game codes", () => {
    const rom = makeRom();
    rom[0xbd] = 0;
    expect(() => deriveFrlgRomProfile(rom, BPRD_REV0_LAYOUT)).toThrow(FrlgProfileError);
    writeGbaHeader(rom, "BPRD", 1);
    expect(() => deriveFrlgRomProfile(rom, BPRD_REV0_LAYOUT)).toThrow(/BPRD rev 0/);
    writeGbaHeader(rom, "BPRE");
    expect(() => deriveFrlgRomProfile(rom, BPRD_REV0_LAYOUT)).toThrow(/BPRD rev 0/);
  });

  it("rejects invalid Game Freak headers and pointers outside the ROM", () => {
    const rom = makeRom();
    expect(() => deriveFrlgRomProfile(rom.subarray(0, 0x104), BPRD_REV0_LAYOUT)).toThrow(
      /Game Freak header/,
    );
    rom.writeUInt32LE(2, 0x104);
    expect(() => deriveFrlgRomProfile(rom, BPRD_REV0_LAYOUT)).toThrow(/Game Freak header/);
    rom.writeUInt32LE(5, 0x104);
    rom.writeUInt32LE(0x07ffffff, 0x1bc);
    expect(() => deriveFrlgRomProfile(rom, BPRD_REV0_LAYOUT)).toThrow(/species info pointer/);
    rom.writeUInt32LE(0x08000000 + SPECIES_INFO, 0x1bc);
    rom.writeUInt32LE(0x08000000 + rom.length - 1, LAST_GROUP_MAPS);
    expect(() => deriveFrlgRomProfile(rom, BPRD_REV0_LAYOUT)).toThrow(/map header pointer/);
  });
});
