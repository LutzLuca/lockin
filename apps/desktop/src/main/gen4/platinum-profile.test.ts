import { describe, expect, it } from "vitest";
import { buildMiniNdsRom, buildNarc } from "../nds-test-fixtures.ts";
import {
  CPUD_REV0_LAYOUT,
  CPUE_REV0_LAYOUT,
  derivePlatinumRomProfile,
} from "./platinum-profile.ts";

function messageBank(count: number) {
  const end = 4 + count * 8;
  const bank = Buffer.alloc(end + 2);
  bank.writeUInt16LE(count);
  // Zero table key, one encrypted "A" at index 1, all other strings empty.
  bank.writeUInt32LE(end, 12);
  bank.writeUInt32LE(1, 16);
  bank.writeUInt16LE(0x12b ^ ((2 * 596947) & 0xffff), end);
  return bank;
}

function makePlatinumRom() {
  const banks = Array.from({ length: 648 }, () => Buffer.alloc(4));
  banks[412] = messageBank(496);
  banks[392] = messageBank(468);
  banks[433] = messageBank(126);
  const rom = buildMiniNdsRom([{ name: "msgdata/pl_msg.narc", data: buildNarc(banks) }]);
  rom.write("CPUE", 12);
  rom.writeUInt32LE(0x80, 0x20);
  rom.writeUInt32LE(0x02000000, 0x28);
  rom.writeUInt32LE(0x80, 0x2c);
  const arm = rom.subarray(0x80, 0x100);
  // SaveData_Ptr and FieldSystem_GetPoketch signatures with PC-relative literals.
  arm.writeUInt32LE(0x202cc, 0);
  arm.writeUInt32LE(0x021c0794, 4);
  arm.set(Buffer.from("08b504480068002801d1000000000148006808bd", "hex"), 20);
  arm.writeUInt32LE(0x021c0794, 40);
  arm.set(Buffer.from("044800684068002801d10020704740697047", "hex"), 64);
  arm.writeUInt32LE(0x021c07dc, 84);
  return rom;
}

describe("Platinum ROM layouts", () => {
  it("uses the CPUE text banks and validates the build against both ARM9 roots", () => {
    const rom = makePlatinumRom();
    const profile = derivePlatinumRomProfile(rom, CPUE_REV0_LAYOUT);
    expect(profile.profileId).toBe("cpue_rev0");
    expect(profile.speciesNames[1]).toBe("A");
    expect(profile.items[1]).toBe("A");
    expect(profile.locations[1]).toBe("A");
    expect(() => derivePlatinumRomProfile(rom, CPUD_REV0_LAYOUT)).toThrow(/CPUD rev 0/);
    rom[0x1e] = 1;
    expect(() => derivePlatinumRomProfile(rom, CPUE_REV0_LAYOUT)).toThrow(/CPUE rev 0/);
    rom[0x1e] = 0;
    rom.writeUInt32LE(0x021c097c, 0x80 + 84);
    expect(() => derivePlatinumRomProfile(rom, CPUE_REV0_LAYOUT)).toThrow(/CPUE ARM9/);
    rom.write("CPUD", 12);
    expect(() => derivePlatinumRomProfile(rom, CPUD_REV0_LAYOUT)).toThrow(/CPUD ARM9/);
  });
});
