import { describe, expect, it } from "vitest";
import { readBit } from "../tm-compat-core.ts";
import {
  BPED_REV0_LAYOUT,
  BPEE_REV0_LAYOUT,
  type EmeraldLayout,
  EmeraldProfileError,
} from "./emerald-profile.ts";
import {
  BPGD_REV0_LAYOUT,
  BPRD_REV0_LAYOUT,
  BPRE_REV0_LAYOUT,
  FRLG_MAX_INTERNAL_SPECIES,
  FRLG_MAX_NATIONAL_SPECIES,
  FrlgProfileError,
} from "./frlg-profile.ts";
import {
  patchEmeraldAttackBasedTmCompat,
  patchFrlgAttackBasedTmCompat,
} from "./tm-compat-patcher.ts";

const NATIONAL_DEX_TABLE = 0x10000;
const TM_HM_MOVES_TABLE = 0x12000;
const LEVEL_UP_DATA_BASE = 0x280000;

// Real BPRD rev 0 Hoenn internal->national order (internal 277..411 -> 135 Hoenn species 252..386).
const HOENN_INTERNAL_TO_NATIONAL: readonly number[] = [
  252, 253, 254, 255, 256, 257, 258, 259, 260, 261, 262, 263, 264, 265, 266, 267, 268, 269, 270,
  271, 272, 273, 274, 275, 290, 291, 292, 276, 277, 285, 286, 327, 278, 279, 283, 284, 320, 321,
  300, 301, 352, 343, 344, 299, 324, 302, 339, 340, 370, 341, 342, 349, 350, 318, 319, 328, 329,
  330, 296, 297, 309, 310, 322, 323, 363, 364, 365, 331, 332, 361, 362, 337, 338, 298, 325, 326,
  311, 312, 303, 307, 308, 333, 334, 360, 355, 356, 315, 287, 288, 289, 316, 317, 357, 293, 294,
  295, 366, 367, 368, 359, 353, 354, 336, 335, 369, 304, 305, 306, 351, 313, 314, 345, 346, 347,
  348, 280, 281, 282, 371, 372, 373, 374, 375, 376, 377, 378, 379, 382, 383, 384, 380, 381, 385,
  386, 358,
];

function writeGbaHeader(rom: Buffer, gameCode = "BPRD", revision = 0): void {
  rom.write(gameCode === "BPGD" ? "POKEMON LEAF" : "POKEMON FIRE", 0xa0, "ascii");
  rom.write(gameCode, 0xac, "ascii");
  rom.write("01", 0xb0, "ascii");
  rom[0xbc] = revision;
  const checksum = rom.subarray(0xa0, 0xbd).reduce((sum, byte) => sum + byte, 0x19);
  rom[0xbd] = -checksum & 0xff;
}

describe.each([BPRE_REV0_LAYOUT, BPRD_REV0_LAYOUT, BPGD_REV0_LAYOUT])(
  "$gameCode attack-based TM compatibility patcher",
  (layout) => {
    function makeSyntheticFrlgRom(options?: {
      readonly tmMoves?: readonly number[];
      readonly levelUpMovesByInternal?: Readonly<Record<number, readonly number[]>>;
      readonly omitHoennMappings?: boolean;
    }): Buffer {
      const rom = Buffer.alloc(LEVEL_UP_DATA_BASE + (FRLG_MAX_INTERNAL_SPECIES + 1) * 16);
      const writePtr = (at: number, to: number): void => {
        rom.writeUInt32LE(0x08000000 + to, at);
      };

      writeGbaHeader(rom, layout.gameCode);
      rom.writeUInt32LE(layout.gameFreakVersion, 0x100);
      rom.writeUInt32LE(layout.gameFreakLanguage, 0x104);
      writePtr(layout.pointerOffsets.nationalDex, NATIONAL_DEX_TABLE);
      writePtr(layout.pointerOffsets.tmHmMoves, TM_HM_MOVES_TABLE);

      // Kanto/Johto internal 1..251 -> national 1..251, unused Unown gap 252..276 -> 387..411,
      // Hoenn internal 277..411 -> national 252..386.
      for (let internal = 1; internal <= 251; internal++) {
        rom.writeUInt16LE(internal, NATIONAL_DEX_TABLE + (internal - 1) * 2);
      }
      for (let internal = 252; internal <= 276; internal++) {
        rom.writeUInt16LE(387 + (internal - 252), NATIONAL_DEX_TABLE + (internal - 1) * 2);
      }
      if (!options?.omitHoennMappings) {
        for (let i = 0; i < HOENN_INTERNAL_TO_NATIONAL.length; i++) {
          const internal = 277 + i;
          rom.writeUInt16LE(
            HOENN_INTERNAL_TO_NATIONAL[i] ?? 0,
            NATIONAL_DEX_TABLE + (internal - 1) * 2,
          );
        }
      }

      const defaultTmMoves = Array.from({ length: 50 }, (_, i) => i + 1);
      const tms = options?.tmMoves ?? defaultTmMoves;
      for (let i = 0; i < 50; i++) {
        rom.writeUInt16LE(tms[i] ?? 1, TM_HM_MOVES_TABLE + i * 2);
      }
      const hms = [15, 19, 57, 70, 148, 249, 127, 291];
      for (let i = 0; i < 8; i++) {
        rom.writeUInt16LE(hms[i] ?? 15, TM_HM_MOVES_TABLE + (50 + i) * 2);
      }

      for (let internal = 0; internal <= FRLG_MAX_INTERNAL_SPECIES; internal++) {
        const dataOffset = LEVEL_UP_DATA_BASE + internal * 16;
        writePtr(layout.tableOffsets.levelUpLearnsets + internal * 4, dataOffset);
        const moves = options?.levelUpMovesByInternal?.[internal] ?? [33];
        let pos = dataOffset;
        for (const moveId of moves) {
          rom.writeUInt16LE((1 << 9) | moveId, pos);
          pos += 2;
        }
        rom.writeUInt16LE(0xffff, pos);
      }

      return rom;
    }

    function compatOf(rom: Buffer, internal: number): Buffer {
      return rom.subarray(
        layout.tableOffsets.tmHmCompat + internal * 8,
        layout.tableOffsets.tmHmCompat + internal * 8 + 8,
      );
    }

    it("patches all 386 playable species in-place from Gen 3 learnsets, handles fullHMCompat, Hoenn IDs, Mew, and preserves header/padding", () => {
      const baseRom = makeSyntheticFrlgRom();
      const charizardCompat = layout.tableOffsets.tmHmCompat + 6 * 8;
      baseRom[charizardCompat + 6] = 0b0000_1100; // bits 50 & 51 (Cut & Fly)
      const gapCompat = layout.tableOffsets.tmHmCompat + 260 * 8;
      baseRom[gapCompat] = 0xab;

      const randomizedTms = Array.from({ length: 50 }, (_, i) => i + 1);
      randomizedTms[0] = 144; // TM01 = Transform (only Ditto & Mew)
      randomizedTms[1] = 349; // TM02 = Dragon Dance (Charizard via Charmander egg move)
      randomizedTms[2] = 147; // TM03 = Spore (Breloom via Shroomish)
      randomizedTms[3] = 344; // TM04 = Volt Tackle (Raichu via Pichu)
      randomizedTms[49] = 85; // TM50 = Thunderbolt (shared byte with HM01)

      const randomizedRom = makeSyntheticFrlgRom({ tmMoves: randomizedTms });
      randomizedRom[charizardCompat + 7] = 0b1010_0000; // bits 61 & 63 padding
      randomizedRom[gapCompat] = 0xab;
      const beforeRandomizedSnapshot = Buffer.from(randomizedRom);

      const fullResult = patchFrlgAttackBasedTmCompat(layout, {
        baseRom,
        randomizedRom,
        options: { fullHMCompat: true, includeRandomizedLevelUpSanity: false },
      });

      expect(randomizedRom.equals(beforeRandomizedSnapshot)).toBe(true);
      expect(fullResult.patchedRom.length).toBe(randomizedRom.length);
      expect(fullResult.patchedRom[0xbd]).toBe(randomizedRom[0xbd]);
      expect(fullResult.stats.tmCount).toBe(50);
      expect(fullResult.stats.hmCount).toBe(8);
      expect(fullResult.stats.speciesPatched).toBe(FRLG_MAX_NATIONAL_SPECIES);

      // Transform TM01: ONLY Ditto (132) and Mew (151), NOT Charizard (6) or Pikachu (25).
      expect(readBit(compatOf(fullResult.patchedRom, 132), 0)).toBe(true);
      expect(readBit(compatOf(fullResult.patchedRom, 151), 0)).toBe(true);
      expect(readBit(compatOf(fullResult.patchedRom, 6), 0)).toBe(false);
      expect(readBit(compatOf(fullResult.patchedRom, 25), 0)).toBe(false);

      // Charizard: Dragon Dance TM02 = true, Thunderbolt TM50 = false, all 8 HMs = true, padding preserved.
      expect(readBit(compatOf(fullResult.patchedRom, 6), 1)).toBe(true);
      expect(readBit(compatOf(fullResult.patchedRom, 6), 49)).toBe(false);
      for (let hm = 0; hm < 8; hm++) {
        expect(readBit(compatOf(fullResult.patchedRom, 6), 50 + hm)).toBe(true);
        expect(readBit(compatOf(fullResult.patchedRom, 132), 50 + hm)).toBe(true);
      }
      expect((compatOf(fullResult.patchedRom, 6)[7] ?? 0) & 0xfc).toBe(0b1010_0000);

      // Raichu (26): Volt Tackle TM04 = true, Thunderbolt TM50 = true.
      expect(readBit(compatOf(fullResult.patchedRom, 26), 3)).toBe(true);
      expect(readBit(compatOf(fullResult.patchedRom, 26), 49)).toBe(true);

      // Hoenn internal species 307 (Breloom, index 30 in HOENN_INTERNAL_TO_NATIONAL): Spore TM03 = true.
      expect(readBit(compatOf(fullResult.patchedRom, 307), 2)).toBe(true);

      // Mew (151): learns ALL 50 randomized TMs.
      for (let tm = 0; tm < 50; tm++) {
        expect(readBit(compatOf(fullResult.patchedRom, 151), tm)).toBe(true);
      }

      // Unused gap slot 260 remains untouched.
      expect(fullResult.patchedRom[gapCompat]).toBe(0xab);

      const vanillaHmResult = patchFrlgAttackBasedTmCompat(layout, {
        baseRom,
        randomizedRom,
        options: { fullHMCompat: false, includeRandomizedLevelUpSanity: false },
      });
      expect(readBit(compatOf(vanillaHmResult.patchedRom, 6), 50)).toBe(true);
      expect(readBit(compatOf(vanillaHmResult.patchedRom, 6), 51)).toBe(true);
      expect(readBit(compatOf(vanillaHmResult.patchedRom, 6), 52)).toBe(false);
      expect(readBit(compatOf(vanillaHmResult.patchedRom, 132), 50)).toBe(false);
    });

    it("unions randomized level-up moves only when includeRandomizedLevelUpSanity is enabled", () => {
      const baseRom = makeSyntheticFrlgRom();
      const randomizedTms = Array.from({ length: 50 }, (_, i) => i + 1);
      randomizedTms[0] = 94; // TM01 = Psychic
      const randomizedRom = makeSyntheticFrlgRom({
        tmMoves: randomizedTms,
        levelUpMovesByInternal: {
          129: [94],
        },
      });

      const withoutSanity = patchFrlgAttackBasedTmCompat(layout, {
        baseRom,
        randomizedRom,
        options: { fullHMCompat: false, includeRandomizedLevelUpSanity: false },
      });
      const withSanity = patchFrlgAttackBasedTmCompat(layout, {
        baseRom,
        randomizedRom,
        options: { fullHMCompat: false, includeRandomizedLevelUpSanity: true },
      });

      expect(readBit(compatOf(withoutSanity.patchedRom, 129), 0)).toBe(false);
      expect(readBit(compatOf(withSanity.patchedRom, 129), 0)).toBe(true);
    });

    it("rejects incomplete, duplicate, or invalid National Dex mappings, mismatched headers, and malformed TM IDs", () => {
      const baseRom = makeSyntheticFrlgRom();
      const incompleteDexRom = makeSyntheticFrlgRom({ omitHoennMappings: true });
      expect(() =>
        patchFrlgAttackBasedTmCompat(layout, {
          baseRom: incompleteDexRom,
          randomizedRom: baseRom,
          options: { fullHMCompat: false, includeRandomizedLevelUpSanity: false },
        }),
      ).toThrow(/Incomplete FRLG National Pokédex/);

      const duplicateDexRom = Buffer.from(baseRom);
      duplicateDexRom.writeUInt16LE(1, NATIONAL_DEX_TABLE + 2); // slot 2 duplicates species #1
      expect(() =>
        patchFrlgAttackBasedTmCompat(layout, {
          baseRom: duplicateDexRom,
          randomizedRom: baseRom,
          options: { fullHMCompat: false, includeRandomizedLevelUpSanity: false },
        }),
      ).toThrow(/Duplicate FRLG National Pokédex/);

      const zeroedDexRom = Buffer.from(baseRom);
      zeroedDexRom.fill(0, NATIONAL_DEX_TABLE, NATIONAL_DEX_TABLE + FRLG_MAX_INTERNAL_SPECIES * 2);
      expect(() =>
        patchFrlgAttackBasedTmCompat(layout, {
          baseRom: zeroedDexRom,
          randomizedRom: baseRom,
          options: { fullHMCompat: false, includeRandomizedLevelUpSanity: false },
        }),
      ).toThrow(/Incomplete FRLG National Pokédex/);

      const wrongCode = Buffer.from(baseRom);
      writeGbaHeader(wrongCode, layout.gameCode === "BPRD" ? "BPGD" : "BPRD");
      expect(() =>
        patchFrlgAttackBasedTmCompat(layout, {
          baseRom,
          randomizedRom: wrongCode,
          options: { fullHMCompat: false, includeRandomizedLevelUpSanity: false },
        }),
      ).toThrow(FrlgProfileError);

      const badTmRom = makeSyntheticFrlgRom({
        tmMoves: [999, ...Array.from({ length: 49 }, (_, i) => i + 1)],
      });
      expect(() =>
        patchFrlgAttackBasedTmCompat(layout, {
          baseRom,
          randomizedRom: badTmRom,
          options: { fullHMCompat: false, includeRandomizedLevelUpSanity: false },
        }),
      ).toThrow(FrlgProfileError);
    });
  },
);

function makeSyntheticEmeraldRom(
  layout: EmeraldLayout,
  options?: {
    readonly tmMoves?: readonly number[];
    readonly levelUpMovesByInternal?: Readonly<Record<number, readonly number[]>>;
  },
): Buffer {
  const learnsetDataBase = 0x630000;
  const rom = Buffer.alloc(learnsetDataBase + (FRLG_MAX_INTERNAL_SPECIES + 1) * 16);
  rom.write("POKEMON EMER", 0xa0, "ascii");
  rom.write(layout.gameCode, 0xac, "ascii");
  rom.write("01", 0xb0, "ascii");
  rom[0xbc] = 0;
  const checksum = rom.subarray(0xa0, 0xbd).reduce((sum, byte) => sum + byte, 0x19);
  rom[0xbd] = -checksum & 0xff;
  rom.writeUInt32LE(layout.gameFreakVersion, 0x100);
  rom.writeUInt32LE(layout.gameFreakLanguage, 0x104);

  const natDex = layout.tableOffsets.nationalDex;
  for (let internal = 1; internal <= 251; internal++) {
    rom.writeUInt16LE(internal, natDex + (internal - 1) * 2);
  }
  for (let internal = 252; internal <= 276; internal++) {
    rom.writeUInt16LE(387 + (internal - 252), natDex + (internal - 1) * 2);
  }
  for (let i = 0; i < HOENN_INTERNAL_TO_NATIONAL.length; i++) {
    rom.writeUInt16LE(HOENN_INTERNAL_TO_NATIONAL[i] ?? 0, natDex + (277 + i - 1) * 2);
  }

  const tms = options?.tmMoves ?? Array.from({ length: 50 }, (_, i) => i + 1);
  for (let i = 0; i < 50; i++) {
    rom.writeUInt16LE(tms[i] ?? 1, layout.tableOffsets.tmHmMoves + i * 2);
  }
  for (let i = 0; i < 8; i++) {
    rom.writeUInt16LE(15 + i, layout.tableOffsets.tmHmMoves + (50 + i) * 2);
  }

  for (let internal = 1; internal <= FRLG_MAX_INTERNAL_SPECIES; internal++) {
    const dataOffset = learnsetDataBase + internal * 16;
    rom.writeUInt32LE(0x08000000 + dataOffset, layout.tableOffsets.levelUpLearnsets + internal * 4);
    const moves = options?.levelUpMovesByInternal?.[internal] ?? [];
    for (let idx = 0; idx < moves.length; idx++) {
      rom.writeUInt16LE(((idx + 1) << 9) | ((moves[idx] ?? 0) & 0x01ff), dataOffset + idx * 2);
    }
    rom.writeUInt16LE(0xffff, dataOffset + moves.length * 2);
  }

  return rom;
}

describe("Emerald attack-based TM compatibility patcher", () => {
  it.each([BPED_REV0_LAYOUT, BPEE_REV0_LAYOUT])(
    "$gameCode patches all 386 species and preserves HM08 Dive under fullHMCompat",
    (layout) => {
      const baseRom = makeSyntheticEmeraldRom(layout);
      // TM01 = Flamethrower (53), TM02 = Thunderbolt (85), TM03 = Surf (57)
      const randomizedRom = makeSyntheticEmeraldRom(layout, {
        tmMoves: [53, 85, 57, ...Array.from({ length: 47 }, (_, i) => i + 1)],
        levelUpMovesByInternal: { 129: [53] }, // Magikarp knows Flamethrower by randomized level-up
      });

      const result = patchEmeraldAttackBasedTmCompat(layout, {
        baseRom,
        randomizedRom,
        options: { fullHMCompat: true, includeRandomizedLevelUpSanity: true },
      });

      expect(result.stats.speciesPatched).toBe(FRLG_MAX_NATIONAL_SPECIES);
      const compatOf = (internal: number) =>
        result.patchedRom.subarray(
          layout.tableOffsets.tmHmCompat + internal * 8,
          layout.tableOffsets.tmHmCompat + internal * 8 + 8,
        );

      // Torchic (internal 280 -> national 255) learns Flamethrower, not Surf.
      expect(readBit(compatOf(280), 0)).toBe(true);
      expect(readBit(compatOf(280), 2)).toBe(false);
      // Magikarp (129) gets TM01 from randomized level-up sanity and HM08 (bit 57) from fullHMCompat.
      expect(readBit(compatOf(129), 0)).toBe(true);
      expect(readBit(compatOf(129), 57)).toBe(true);

      const wrongRom = Buffer.from(baseRom);
      wrongRom.write("BPRD", 0xac, "ascii");
      expect(() =>
        patchEmeraldAttackBasedTmCompat(layout, {
          baseRom,
          randomizedRom: wrongRom,
          options: { fullHMCompat: false, includeRandomizedLevelUpSanity: false },
        }),
      ).toThrow(EmeraldProfileError);
    },
  );
});
