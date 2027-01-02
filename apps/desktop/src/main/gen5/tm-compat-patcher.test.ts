import { describe, expect, it } from "vitest";
import { buildNarc } from "../nds-test-fixtures.ts";
import { parseNitroFiles, parseNarcMembers } from "../nds.ts";
import { readBit } from "../tm-compat-core.ts";
import { IRED_REV0_LAYOUT, IREO_REV0_LAYOUT } from "./black2-profile.ts";
import { patchBlack2AttackBasedTmCompat, black2LevelUpMoves } from "./tm-compat-patcher.ts";

function fixture() {
  const personal = buildNarc(Array.from({ length: 710 }, () => Buffer.alloc(76)));
  const learnset = Buffer.from([33, 0, 1, 0, 255, 255, 255, 255]);
  const levels = buildNarc(Array.from({ length: 709 }, () => learnset));
  // NitroFS paths a/0/1/6 and a/0/1/8.
  const fnt = Buffer.alloc(52);
  for (const [i, name] of ["a", "0", "1"].entries()) {
    fnt.writeUInt32LE(32 + i * 5, i * 8);
    fnt.set([0x81, name.charCodeAt(0), i + 1, 0xf0, 0], 32 + i * 5);
  }
  fnt.writeUInt32LE(47, 24);
  fnt.set([1, 54, 1, 56, 0], 47);
  const rom = Buffer.concat([Buffer.alloc(0x400), fnt, Buffer.alloc(16), personal, levels]);
  rom.write("IRED", 12);
  rom.writeUInt32LE(0x200, 32);
  rom.writeUInt32LE(0x200, 44);
  rom.writeUInt32LE(0x400, 64);
  rom.writeUInt32LE(fnt.length, 68);
  const fat = 0x400 + fnt.length;
  rom.writeUInt32LE(fat, 72);
  rom.writeUInt32LE(16, 76);
  rom.writeUInt32LE(fat + 16, fat);
  rom.writeUInt32LE(fat + 16 + personal.length, fat + 4);
  rom.writeUInt32LE(fat + 16 + personal.length, fat + 8);
  rom.writeUInt32LE(rom.length, fat + 12);
  rom.set([135, 3, 136, 3], 0x200);
  for (let i = 0; i < 101; i++) rom.writeUInt16LE(i === 98 ? 150 : 33, 0x204 + i * 2);
  return rom;
}

function record(rom: Buffer, index: number) {
  const archive = parseNitroFiles(rom).get("a/0/1/6");
  if (!archive) throw new Error("Missing fixture archive");
  const member = parseNarcMembers(archive)[index];
  if (!member) throw new Error("Missing fixture record");
  return member;
}

describe("Black 2 TM compatibility", () => {
  it.each([IRED_REV0_LAYOUT, IREO_REV0_LAYOUT])(
    "$gameCode maps TM93 after the six HMs and preserves reserved slots and padding",
    (layout) => {
      const baseRom = fixture();
      baseRom.write(layout.gameCode, 12);
      const randomizedRom = Buffer.from(baseRom);
      record(baseRom, 129)[52] = 1;
      record(randomizedRom, 129)[52] = 0xe0;
      const before = Buffer.from(randomizedRom);
      const patch = (full: boolean) =>
        patchBlack2AttackBasedTmCompat(layout, {
          baseRom,
          randomizedRom,
          options: { fullHMCompat: full, includeRandomizedLevelUpSanity: full },
        });
      const { patchedRom, stats } = patch(false);
      expect(stats).toMatchObject({ speciesPatched: 673, tmCount: 95, hmCount: 6 });
      const ditto = record(patchedRom, 132).subarray(40);
      expect(readBit(ditto, 92)).toBe(false);
      expect(readBit(record(patchedRom, 151).subarray(40), 92)).toBe(true);
      expect(readBit(record(patchedRom, 129).subarray(40), 92)).toBe(true);
      expect(record(patchedRom, 129)[52]).toBe(0xe1);
      const full = patch(true).patchedRom;
      expect(readBit(record(full, 132).subarray(40), 0)).toBe(true);
      expect(record(full, 708)[52]).toBe(31);
      expect(record(full, 129)[52]).toBe(255);
      for (const i of [0, 650, 684, 709])
        expect(record(full, i).equals(record(before, i))).toBe(true);
      expect(randomizedRom.equals(before)).toBe(true);
    },
  );

  it("rejects a different build or revision before patching", () => {
    const baseRom = fixture();
    const randomizedRom = Buffer.from(baseRom);
    const patch = () =>
      patchBlack2AttackBasedTmCompat(IREO_REV0_LAYOUT, {
        baseRom,
        randomizedRom,
        options: { fullHMCompat: false, includeRandomizedLevelUpSanity: false },
      });
    expect(patch).toThrow(/IREO/);
    baseRom.write("IREO", 12);
    expect(patch).toThrow(/IREO/);
    randomizedRom.write("IREO", 12);
    randomizedRom[30] = 1;
    expect(patch).toThrow(/rev 0/);
  });

  it("rejects malformed or unterminated level-up data", () => {
    expect(() => black2LevelUpMoves(Buffer.from([33, 0, 1, 0]))).toThrow();
    expect(() => black2LevelUpMoves(Buffer.from([0, 3, 1, 0, 255, 255, 255, 255]))).toThrow();
  });
});
