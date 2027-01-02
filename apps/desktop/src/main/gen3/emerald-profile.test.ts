import { describe, expect, it } from "vitest";
import { encodeGen3String } from "./charmap.ts";
import {
  BPED_REV0_LAYOUT,
  BPEE_REV0_LAYOUT,
  type EmeraldLayout,
  EMERALD_EXTRA_MAPSEC_END,
  EMERALD_MAP_GROUP_COUNTS,
  EMERALD_MAX_ABILITY,
  EMERALD_MAX_INTERNAL_SPECIES,
  EMERALD_MAX_ITEM,
  EMERALD_MAX_MOVE,
  EmeraldProfileError,
  deriveEmeraldRomProfile,
  isEmeraldTrackableMapsec,
} from "./emerald-profile.ts";
import { GEN3_ROM_BASE_ADDRESS, GEN3_TM_HM_COUNT } from "./rom-profile.ts";

function buildSyntheticEmeraldRom(layout: EmeraldLayout = BPED_REV0_LAYOUT): Buffer {
  // Needs room past layout.tableOffsets.tmHmMoves (0x627508) plus synthetic tables.
  const rom = Buffer.alloc(0x640000, 0);
  rom.write("POKEMON EMER", 0xa0, "ascii");
  rom.write(layout.gameCode, 0xac, "ascii");
  rom.write("01", 0xb0, "ascii");
  rom[0xb2] = 0x96;
  rom[0xbc] = 0;

  let checksum = 0;
  for (let i = 0xa0; i <= 0xbc; i++) {
    checksum = (checksum - (rom[i] ?? 0)) & 0xff;
  }
  rom[0xbd] = (checksum - 0x19) & 0xff;

  rom.writeUInt32LE(layout.gameFreakVersion, 0x100);
  rom.writeUInt32LE(layout.gameFreakLanguage, 0x104);

  const speciesNamesOff = 0x1000;
  const moveNamesOff = 0x3000;
  const speciesInfoOff = 0x6000;
  const abilityNamesOff = 0xa000;
  const itemsOff = 0xc000;
  const battleMovesOff = 0x12000;
  const mapGroupPtrsOff = 0x16000;
  const mapHeadersOff = 0x1c000;
  const mapNamesOff = 0x20000;
  const trainerPartyOff = 0x28000;

  rom.writeUInt32LE(GEN3_ROM_BASE_ADDRESS + speciesNamesOff, 0x144);
  rom.writeUInt32LE(GEN3_ROM_BASE_ADDRESS + moveNamesOff, 0x148);
  rom.writeUInt32LE(GEN3_ROM_BASE_ADDRESS + speciesInfoOff, 0x1bc);
  rom.writeUInt32LE(GEN3_ROM_BASE_ADDRESS + abilityNamesOff, 0x1c0);
  rom.writeUInt32LE(GEN3_ROM_BASE_ADDRESS + itemsOff, 0x1c8);
  rom.writeUInt32LE(GEN3_ROM_BASE_ADDRESS + battleMovesOff, 0x1cc);

  // National Dex: internal 1..251 -> 1..251, internal 277 -> Treecko (252)
  const natDexOff = layout.tableOffsets.nationalDex;
  for (let internal = 1; internal <= 251; internal++) {
    rom.writeUInt16LE(internal, natDexOff + (internal - 1) * 2);
  }
  rom.writeUInt16LE(252, natDexOff + (277 - 1) * 2);

  // Treecko (internal 277 -> national 252)
  rom.set(
    encodeGen3String(layout.gameCode === "BPEE" ? "TREECKO" : "GECKARBOR", 11, false),
    speciesNamesOff + 277 * 11,
  );
  const treeckoInfo = speciesInfoOff + 277 * 28;
  rom[treeckoInfo + 0x00] = 40; // HP
  rom[treeckoInfo + 0x01] = 45; // Atk
  rom[treeckoInfo + 0x02] = 35; // Def
  rom[treeckoInfo + 0x03] = 70; // Speed (reordered to index 5)
  rom[treeckoInfo + 0x04] = 65; // SpA
  rom[treeckoInfo + 0x05] = 55; // SpD
  rom[treeckoInfo + 0x06] = 12; // Grass
  rom[treeckoInfo + 0x10] = 31; // 12.5% female
  rom[treeckoInfo + 0x12] = 70;
  rom[treeckoInfo + 0x13] = 3; // Medium Slow
  rom[treeckoInfo + 0x16] = 65; // Overgrow
  rom[treeckoInfo + 0x17] = 0;

  // Move 1 (Pfund) and Move 291 (Taucher, HM08)
  rom.set(encodeGen3String("PFUND", 13, false), moveNamesOff + 1 * 13);
  rom[battleMovesOff + 1 * 12 + 4] = 35;
  rom.set(encodeGen3String("TAUCHER", 13, false), moveNamesOff + 291 * 13);
  rom[battleMovesOff + 291 * 12 + 4] = 10;

  // Ability 65 (Notdünger)
  rom.set(encodeGen3String("NOTDÜNGER", 13, false), abilityNamesOff + 65 * 13);

  // Items 68 (Sonderbonbon) and 376 (Alte Karte — Emerald max item ID)
  rom.set(encodeGen3String("SONDERBONBON", 14, false), itemsOff + 68 * 44);
  rom.set(encodeGen3String("ALTE KARTE", 14, false), itemsOff + EMERALD_MAX_ITEM * 44);

  // 58 TM/HM moves (HM08 at index 57 -> Dive 291)
  const tmHmOff = layout.tableOffsets.tmHmMoves;
  for (let i = 0; i < GEN3_TM_HM_COUNT; i++) {
    rom.writeUInt16LE(i === 57 ? 291 : 1, tmHmOff + i * 2);
  }

  // Region map entries (8-byte struct with name pointer at +4)
  const regEntriesOff = layout.tableOffsets.regionMapEntries;
  let nextNameOff = mapNamesOff;
  const writeRegionName = (section: number, name: string) => {
    const encoded = encodeGen3String(name, name.length + 1, false);
    rom.set(encoded, nextNameOff);
    rom.writeUInt32LE(GEN3_ROM_BASE_ADDRESS + nextNameOff, regEntriesOff + section * 8 + 4);
    nextNameOff += encoded.length + 1;
  };
  for (let section = 0; section <= EMERALD_EXTRA_MAPSEC_END; section++) {
    if (!isEmeraldTrackableMapsec(section)) continue;
    if (section === 0) {
      writeRegionName(section, layout.gameCode === "BPEE" ? "LITTLEROOT TOWN" : "WURZELHEIM");
    } else if (section === 16) {
      writeRegionName(section, "ROUTE 101");
    } else if (section === 199) {
      writeRegionName(section, "WUNDERTURM");
    } else {
      writeRegionName(section, `ORT ${section}`);
    }
  }

  // Map groups (34 groups): default all maps to section 0 (Littleroot Town), map 0:16 to Route 101 (16), map 24:1 to Mirage Tower (199)
  const mapGroupsOff = layout.tableOffsets.mapGroups;
  const defaultHeaderOff = mapHeadersOff;
  rom[defaultHeaderOff + 0x14] = 0;
  const route101HeaderOff = mapHeadersOff + 0x20;
  rom[route101HeaderOff + 0x14] = 16;
  const mirageHeaderOff = mapHeadersOff + 0x40;
  rom[mirageHeaderOff + 0x14] = 199;
  const dynamicHeaderOff = mapHeadersOff + 0x60;
  rom[dynamicHeaderOff + 0x14] = 0x57; // MAPSEC_DYNAMIC excluded

  let ptrCursor = mapGroupPtrsOff;
  for (const [group, count] of EMERALD_MAP_GROUP_COUNTS.entries()) {
    rom.writeUInt32LE(GEN3_ROM_BASE_ADDRESS + ptrCursor, mapGroupsOff + group * 4);
    for (let map = 0; map < count; map++) {
      let headerOff = defaultHeaderOff;
      if (group === 0 && map === 16) headerOff = route101HeaderOff;
      else if (group === 24 && map === 1) headerOff = mirageHeaderOff;
      else if (group === 24 && map === 2) headerOff = dynamicHeaderOff;
      rom.writeUInt32LE(GEN3_ROM_BASE_ADDRESS + headerOff, ptrCursor + map * 4);
    }
    ptrCursor += count * 4;
  }

  // Trainers: Roxanne (265) ace Lv 15, Wallace (335) ace Lv 58
  const trainersOff = layout.tableOffsets.trainers;
  const writeTrainer = (id: number, levels: readonly number[], partyOff: number) => {
    const entry = trainersOff + id * 40;
    rom[entry] = 0; // default stride 8
    rom[entry + 32] = levels.length;
    rom.writeUInt32LE(GEN3_ROM_BASE_ADDRESS + partyOff, entry + 36);
    for (let i = 0; i < levels.length; i++) {
      rom.writeUInt16LE(levels[i] ?? 1, partyOff + i * 8 + 2);
    }
  };
  writeTrainer(265, [12, 12, 15], trainerPartyOff);
  writeTrainer(335, [57, 55, 56, 56, 55, 58], trainerPartyOff + 0x40);

  return rom;
}

describe("deriveEmeraldRomProfile", () => {
  it("uses the English tables and requires matching cartridge and Game Freak language", () => {
    const rom = buildSyntheticEmeraldRom(BPEE_REV0_LAYOUT);
    const profile = deriveEmeraldRomProfile(rom, BPEE_REV0_LAYOUT);
    expect(profile).toMatchObject({ profileId: "bpee_rev0", gameCode: "BPEE", revision: 0 });
    expect(profile.speciesNames[252]).toBe("TREECKO");
    expect(profile.locations[0]).toBe("LITTLEROOT TOWN");
    expect(profile.mapLocations[16]).toBe(16);
    expect(profile.trainerMaxLevels[335]).toBe(58);
    expect(profile.tmHmMoves[57]).toBe(291);
    expect(() => deriveEmeraldRomProfile(rom, BPED_REV0_LAYOUT)).toThrow(/BPED rev 0/);
    rom.writeUInt32LE(5, 0x104);
    expect(() => deriveEmeraldRomProfile(rom, BPEE_REV0_LAYOUT)).toThrow(/Game Freak header/);
  });

  it("parses German Emerald (BPED rev 0) catalogs, Littleroot loc 0, extra Hoenn mapsecs, and trainer levels", () => {
    const profile = deriveEmeraldRomProfile(buildSyntheticEmeraldRom(), BPED_REV0_LAYOUT);

    expect(profile.profileId).toBe("bped_rev0");
    expect(profile.gameCode).toBe("BPED");
    expect(profile.internalToNationalSpecies[277]).toBe(252);
    expect(profile.speciesNames[252]).toBe("GECKARBOR");
    expect(profile.speciesBaseStats[252]).toEqual([40, 45, 35, 65, 55, 70]);
    expect(profile.speciesAbilities[252]).toEqual([65, 0]);
    expect(profile.abilities[65]).toBe("NOTDÜNGER");
    expect(profile.abilities).toHaveLength(EMERALD_MAX_ABILITY + 1);
    expect(profile.moves).toHaveLength(EMERALD_MAX_MOVE + 1);
    expect(profile.moves[291]).toBe("TAUCHER");
    expect(profile.movePps[291]).toBe(10);
    expect(profile.items).toHaveLength(EMERALD_MAX_ITEM + 1);
    expect(profile.items[68]).toBe("SONDERBONBON");
    expect(profile.items[376]).toBe("ALTE KARTE");
    expect(profile.tmHmMoves[57]).toBe(291);
    expect(profile.locations[0]).toBe("WURZELHEIM");
    expect(profile.locations[16]).toBe("ROUTE 101");
    expect(profile.locations[199]).toBe("WUNDERTURM");
    expect(profile.locations[0x57]).toBe("");
    expect(profile.mapLocations[(0 << 8) | 0]).toBe(0);
    expect(profile.mapLocations[(0 << 8) | 16]).toBe(16);
    expect(profile.mapLocations[(24 << 8) | 1]).toBe(199);
    expect(profile.mapLocations[(24 << 8) | 2]).toBeUndefined();
    expect(profile.trainerMaxLevels[265]).toBe(15);
    expect(profile.trainerMaxLevels[335]).toBe(58);
    expect(profile.internalToNationalSpecies).toHaveLength(EMERALD_MAX_INTERNAL_SPECIES + 1);
  });

  it("rejects mismatched GBA headers, wrong GF version/language, and truncated ROMs", () => {
    const wrongCode = buildSyntheticEmeraldRom();
    wrongCode.write("BPEE", 0xac, "ascii");
    expect(() => deriveEmeraldRomProfile(wrongCode, BPED_REV0_LAYOUT)).toThrow(EmeraldProfileError);
    expect(() => deriveEmeraldRomProfile(wrongCode, BPED_REV0_LAYOUT)).toThrow(/BPED rev 0/);

    const wrongGf = buildSyntheticEmeraldRom();
    wrongGf.writeUInt32LE(4, 0x100);
    expect(() => deriveEmeraldRomProfile(wrongGf, BPED_REV0_LAYOUT)).toThrow(/Game Freak header/);

    expect(() =>
      deriveEmeraldRomProfile(buildSyntheticEmeraldRom().subarray(0, 0x104), BPED_REV0_LAYOUT),
    ).toThrow(EmeraldProfileError);
  });
});
