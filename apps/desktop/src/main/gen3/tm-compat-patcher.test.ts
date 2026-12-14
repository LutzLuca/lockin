import { describe, expect, it } from "vitest";
import { readBit } from "../tm-compat-core.ts";
import {
  BPRD_REV0_LAYOUT,
  FIRERED_MAX_INTERNAL_SPECIES,
  FireRedProfileError,
} from "./firered-profile.ts";
import { patchFireRedAttackBasedTmCompat } from "./tm-compat-patcher.ts";

const NATIONAL_DEX_TABLE = 0x10000;
const TM_HM_MOVES_TABLE = 0x12000;
const LEVEL_UP_DATA_BASE = 0x280000;

function writeGbaHeader(rom: Buffer, gameCode = "BPRD", revision = 0): void {
  rom.write("POKEMON FIRE", 0xa0, "ascii");
  rom.write(gameCode, 0xac, "ascii");
  rom.write("01", 0xb0, "ascii");
  rom[0xbc] = revision;
  const checksum = rom.subarray(0xa0, 0xbd).reduce((sum, byte) => sum + byte, 0x19);
  rom[0xbd] = -checksum & 0xff;
}

function makeSyntheticFireRedRom(options?: {
  readonly tmMoves?: readonly number[];
  readonly levelUpMovesByInternal?: Readonly<Record<number, readonly number[]>>;
}): Buffer {
  const rom = Buffer.alloc(LEVEL_UP_DATA_BASE + (FIRERED_MAX_INTERNAL_SPECIES + 1) * 16);
  const writePtr = (at: number, to: number): void => {
    rom.writeUInt32LE(0x08000000 + to, at);
  };

  writeGbaHeader(rom);
  rom.writeUInt32LE(4, 0x100);
  rom.writeUInt32LE(5, 0x104);
  writePtr(BPRD_REV0_LAYOUT.pointerOffsets.nationalDex, NATIONAL_DEX_TABLE);
  writePtr(BPRD_REV0_LAYOUT.pointerOffsets.tmHmMoves, TM_HM_MOVES_TABLE);

  // Kanto/Johto internal 1..251 -> national 1..251, gap 252..276 -> 0,
  // and sample Hoenn mappings at 277.. (286=Breloom at internal 306, 292=Shedinja at internal 303).
  for (let internal = 1; internal <= 251; internal++) {
    rom.writeUInt16LE(internal, NATIONAL_DEX_TABLE + (internal - 1) * 2);
  }
  rom.writeUInt16LE(286, NATIONAL_DEX_TABLE + (306 - 1) * 2); // Breloom
  rom.writeUInt16LE(292, NATIONAL_DEX_TABLE + (303 - 1) * 2); // Shedinja

  // Default 50 TMs + 8 HMs.
  const defaultTmMoves = Array.from({ length: 50 }, (_, i) => i + 1);
  const tms = options?.tmMoves ?? defaultTmMoves;
  for (let i = 0; i < 50; i++) {
    rom.writeUInt16LE(tms[i] ?? 1, TM_HM_MOVES_TABLE + i * 2);
  }
  const hms = [15, 19, 57, 70, 148, 249, 127, 291];
  for (let i = 0; i < 8; i++) {
    rom.writeUInt16LE(hms[i] ?? 15, TM_HM_MOVES_TABLE + (50 + i) * 2);
  }

  // Write level-up learnset pointer table + arrays for every internal species.
  for (let internal = 0; internal <= FIRERED_MAX_INTERNAL_SPECIES; internal++) {
    const dataOffset = LEVEL_UP_DATA_BASE + internal * 16;
    writePtr(BPRD_REV0_LAYOUT.tableOffsets.levelUpLearnsets + internal * 4, dataOffset);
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
    BPRD_REV0_LAYOUT.tableOffsets.tmHmCompat + internal * 8,
    BPRD_REV0_LAYOUT.tableOffsets.tmHmCompat + internal * 8 + 8,
  );
}

describe("FireRed (BPRD rev 0) attack-based TM compatibility patcher", () => {
  it("patches TM bits in-place from Gen 3 learnsets, handles fullHMCompat, Hoenn IDs, Mew, and preserves header/padding", () => {
    const baseRom = makeSyntheticFireRedRom();
    // Give Charizard (internal 6) vanilla HM01 Cut (bit 50) & HM02 Fly (bit 51) in baseRom.
    const charizardCompat = BPRD_REV0_LAYOUT.tableOffsets.tmHmCompat + 6 * 8;
    baseRom[charizardCompat + 6] = 0b0000_1100; // bits 50 & 51
    // Put sentinel bytes in unused gap slot 260 and padding bits 58..63 of Charizard.
    const gapCompat = BPRD_REV0_LAYOUT.tableOffsets.tmHmCompat + 260 * 8;
    baseRom[gapCompat] = 0xab;

    const randomizedTms = Array.from({ length: 50 }, (_, i) => i + 1);
    randomizedTms[0] = 144; // TM01 = Transform (only Ditto & Mew)
    randomizedTms[1] = 349; // TM02 = Dragon Dance (Charizard via Charmander egg move)
    randomizedTms[2] = 147; // TM03 = Spore (Breloom via Shroomish)
    randomizedTms[3] = 344; // TM04 = Volt Tackle (Raichu via Pichu)
    randomizedTms[49] = 85; // TM50 = Thunderbolt (shared byte with HM01)

    const randomizedRom = makeSyntheticFireRedRom({ tmMoves: randomizedTms });
    // Simulate PokeRandoZX leaving noisy TM bits + padding bits on Charizard and gap slot.
    randomizedRom[charizardCompat + 7] = 0b1010_0000; // bits 61 & 63 padding
    randomizedRom[gapCompat] = 0xab;
    const beforeRandomizedSnapshot = Buffer.from(randomizedRom);

    // 1) fullHMCompat = true
    const fullResult = patchFireRedAttackBasedTmCompat({
      baseRom,
      randomizedRom,
      options: { fullHMCompat: true, includeRandomizedLevelUpSanity: false },
    });

    // Does not mutate input buffer; keeps exact length and GBA header checksum intact.
    expect(randomizedRom.equals(beforeRandomizedSnapshot)).toBe(true);
    expect(fullResult.patchedRom.length).toBe(randomizedRom.length);
    expect(fullResult.patchedRom[0xbd]).toBe(randomizedRom[0xbd]);
    expect(fullResult.stats.tmCount).toBe(50);
    expect(fullResult.stats.hmCount).toBe(8);
    expect(fullResult.stats.speciesPatched).toBe(253); // 251 Kanto/Johto + 2 Hoenn mapped in fixture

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
      expect(readBit(compatOf(fullResult.patchedRom, 132), 50 + hm)).toBe(true); // Ditto fullHMCompat
    }
    expect((compatOf(fullResult.patchedRom, 6)[7] ?? 0) & 0xfc).toBe(0b1010_0000);

    // Raichu (26): Volt Tackle TM04 = true, Thunderbolt TM50 = true.
    expect(readBit(compatOf(fullResult.patchedRom, 26), 3)).toBe(true);
    expect(readBit(compatOf(fullResult.patchedRom, 26), 49)).toBe(true);

    // Hoenn internal species 306 (Breloom): Spore TM03 = true.
    expect(readBit(compatOf(fullResult.patchedRom, 306), 2)).toBe(true);

    // Mew (151): learns ALL 50 randomized TMs.
    for (let tm = 0; tm < 50; tm++) {
      expect(readBit(compatOf(fullResult.patchedRom, 151), tm)).toBe(true);
    }

    // Unused gap slot 260 remains untouched.
    expect(fullResult.patchedRom[gapCompat]).toBe(0xab);

    // 2) fullHMCompat = false restores vanilla HM bits from baseRom.
    const vanillaHmResult = patchFireRedAttackBasedTmCompat({
      baseRom,
      randomizedRom,
      options: { fullHMCompat: false, includeRandomizedLevelUpSanity: false },
    });
    expect(readBit(compatOf(vanillaHmResult.patchedRom, 6), 50)).toBe(true); // Cut
    expect(readBit(compatOf(vanillaHmResult.patchedRom, 6), 51)).toBe(true); // Fly
    expect(readBit(compatOf(vanillaHmResult.patchedRom, 6), 52)).toBe(false); // Surf
    expect(readBit(compatOf(vanillaHmResult.patchedRom, 132), 50)).toBe(false); // Ditto Cut
  });

  it("unions randomized level-up moves only when includeRandomizedLevelUpSanity is enabled", () => {
    const baseRom = makeSyntheticFireRedRom();
    const randomizedTms = Array.from({ length: 50 }, (_, i) => i + 1);
    randomizedTms[0] = 94; // TM01 = Psychic
    const randomizedRom = makeSyntheticFireRedRom({
      tmMoves: randomizedTms,
      levelUpMovesByInternal: {
        129: [94], // Magikarp rolled Psychic in randomized level-up learnset
      },
    });

    const withoutSanity = patchFireRedAttackBasedTmCompat({
      baseRom,
      randomizedRom,
      options: { fullHMCompat: false, includeRandomizedLevelUpSanity: false },
    });
    const withSanity = patchFireRedAttackBasedTmCompat({
      baseRom,
      randomizedRom,
      options: { fullHMCompat: false, includeRandomizedLevelUpSanity: true },
    });

    const magikarpOffset = BPRD_REV0_LAYOUT.tableOffsets.tmHmCompat + 129 * 8;
    expect(readBit(withoutSanity.patchedRom.subarray(magikarpOffset, magikarpOffset + 8), 0)).toBe(
      false,
    );
    expect(readBit(withSanity.patchedRom.subarray(magikarpOffset, magikarpOffset + 8), 0)).toBe(
      true,
    );
  });

  it("rejects non-BPRD headers and malformed TM move IDs", () => {
    const baseRom = makeSyntheticFireRedRom();
    const wrongCode = Buffer.from(baseRom);
    writeGbaHeader(wrongCode, "BPRE", 0);
    expect(() =>
      patchFireRedAttackBasedTmCompat({
        baseRom,
        randomizedRom: wrongCode,
        options: { fullHMCompat: false, includeRandomizedLevelUpSanity: false },
      }),
    ).toThrow(FireRedProfileError);

    const badTmRom = makeSyntheticFireRedRom({
      tmMoves: [999, ...Array.from({ length: 49 }, (_, i) => i + 1)],
    });
    expect(() =>
      patchFireRedAttackBasedTmCompat({
        baseRom,
        randomizedRom: badTmRom,
        options: { fullHMCompat: false, includeRandomizedLevelUpSanity: false },
      }),
    ).toThrow(FireRedProfileError);
  });
});
