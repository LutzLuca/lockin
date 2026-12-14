import { describe, expect, it } from "vitest";
import { readBit } from "../tm-compat-core.ts";
import { PlatinumProfileError } from "./platinum-profile.ts";
import { patchPlatinumAttackBasedTmCompat } from "./tm-compat-patcher.ts";

const PERSONAL_COUNT = 508;
const PERSONAL_SIZE = 44;

function buildNarc(members: readonly Buffer[]): Buffer {
  const btafSize = 12 + members.length * 8;
  const btntSize = 16;
  let bodyLen = 0;
  const offsets: [number, number][] = [];
  for (const m of members) {
    offsets.push([bodyLen, bodyLen + m.length]);
    bodyLen += m.length;
  }
  const gmifSize = 8 + bodyLen;
  const totalSize = 16 + btafSize + btntSize + gmifSize;

  const out = Buffer.alloc(totalSize);
  out.write("NARC", 0, "ascii");
  out.writeUInt16LE(0xfffe, 4);
  out.writeUInt16LE(0x0100, 6);
  out.writeUInt32LE(totalSize, 8);
  out.writeUInt16LE(16, 12);
  out.writeUInt16LE(3, 14);

  let pos = 16;
  out.write("BTAF", pos, "ascii");
  out.writeUInt32LE(btafSize, pos + 4);
  out.writeUInt16LE(members.length, pos + 8);
  for (let i = 0; i < offsets.length; i++) {
    const [start, end] = offsets[i] ?? [0, 0];
    out.writeUInt32LE(start, pos + 12 + i * 8);
    out.writeUInt32LE(end, pos + 16 + i * 8);
  }
  pos += btafSize;

  out.write("BTNT", pos, "ascii");
  out.writeUInt32LE(btntSize, pos + 4);
  pos += btntSize;

  out.write("GMIF", pos, "ascii");
  out.writeUInt32LE(gmifSize, pos + 4);
  let bodyPos = pos + 8;
  for (const m of members) {
    m.copy(out, bodyPos);
    bodyPos += m.length;
  }
  return out;
}

function makeSyntheticPlatinumRom(options?: {
  readonly tmMoves?: readonly number[];
  readonly omitTmPrefix?: boolean;
  readonly personalCount?: number;
  readonly wotblCount?: number;
  readonly personalMutator?: (members: Buffer[]) => void;
  readonly wotblMovesByIndex?: Readonly<Record<number, readonly number[]>>;
  readonly emptyWotblIndex?: number;
}): Buffer {
  // Build ARM9 with DPP_TM_DATA_PREFIX + 92 TMs + 8 HMs.
  const arm9 = Buffer.alloc(512);
  if (!options?.omitTmPrefix) {
    Buffer.from([0xd1, 0x00, 0xd2, 0x00, 0xd3, 0x00, 0xd4, 0x00]).copy(arm9, 32);
    const tmMoves = options?.tmMoves ?? Array.from({ length: 92 }, (_, i) => i + 1);
    for (let i = 0; i < 92; i++) {
      arm9.writeUInt16LE(tmMoves[i] ?? 1, 40 + i * 2);
    }
    const hms = [15, 19, 57, 70, 432, 249, 127, 431];
    for (let i = 0; i < 8; i++) {
      arm9.writeUInt16LE(hms[i] ?? 15, 40 + (92 + i) * 2);
    }
  }

  const personalMembers = Array.from({ length: options?.personalCount ?? PERSONAL_COUNT }, () =>
    Buffer.alloc(PERSONAL_SIZE),
  );
  options?.personalMutator?.(personalMembers);
  const personalNarc = buildNarc(personalMembers);

  const wotblMembers = Array.from({ length: options?.wotblCount ?? PERSONAL_COUNT }, (_, idx) => {
    if (idx === options?.emptyWotblIndex) {
      return Buffer.alloc(0);
    }
    const moves = options?.wotblMovesByIndex?.[idx] ?? [33];
    const buf = Buffer.alloc((moves.length + 1) * 2);
    for (let i = 0; i < moves.length; i++) {
      buf.writeUInt16LE((1 << 9) | (moves[i] ?? 33), i * 2);
    }
    buf.writeUInt16LE(0xffff, moves.length * 2);
    return buf;
  });
  const wotblNarc = buildNarc(wotblMembers);

  // Build NitroFS FNT with 3 directories: root (0xF000) -> poketool (0xF001) -> personal (0xF002) -> [pl_personal.narc (id 0), wotbl.narc (id 1)].
  const fntHeaderSize = 3 * 8;
  const rootEntries = Buffer.from([
    0x80 | 8,
    ...Buffer.from("poketool", "ascii"),
    0x01,
    0xf0,
    0x00,
  ]);
  const poketoolEntries = Buffer.from([
    0x80 | 8,
    ...Buffer.from("personal", "ascii"),
    0x02,
    0xf0,
    0x00,
  ]);
  const personalEntries = Buffer.from([
    16,
    ...Buffer.from("pl_personal.narc", "ascii"),
    10,
    ...Buffer.from("wotbl.narc", "ascii"),
    0x00,
  ]);
  const fnt = Buffer.alloc(
    fntHeaderSize + rootEntries.length + poketoolEntries.length + personalEntries.length,
  );
  // Dir 0 (root)
  fnt.writeUInt32LE(fntHeaderSize, 0);
  fnt.writeUInt16LE(0, 4);
  fnt.writeUInt16LE(3, 6);
  // Dir 1 (poketool)
  fnt.writeUInt32LE(fntHeaderSize + rootEntries.length, 8);
  fnt.writeUInt16LE(0, 12);
  fnt.writeUInt16LE(0xf000, 14);
  // Dir 2 (personal)
  fnt.writeUInt32LE(fntHeaderSize + rootEntries.length + poketoolEntries.length, 16);
  fnt.writeUInt16LE(0, 20);
  fnt.writeUInt16LE(0xf001, 22);

  let fntPos = fntHeaderSize;
  rootEntries.copy(fnt, fntPos);
  fntPos += rootEntries.length;
  poketoolEntries.copy(fnt, fntPos);
  fntPos += poketoolEntries.length;
  personalEntries.copy(fnt, fntPos);

  const armOffset = 0x200;
  const fntOffset = armOffset + arm9.length;
  const fatOffset = fntOffset + fnt.length;
  const fatSize = 2 * 8;
  const personalOffset = fatOffset + fatSize;
  const wotblOffset = personalOffset + personalNarc.length;
  const totalSize = wotblOffset + wotblNarc.length;

  const rom = Buffer.alloc(totalSize);
  rom.write("POKEMON PL", 0x00, "ascii");
  rom.write("CPUD", 0x0c, "ascii");
  rom.write("01", 0x10, "ascii");
  rom[0x1e] = 0;
  rom.writeUInt32LE(armOffset, 0x20);
  rom.writeUInt32LE(0x02000000, 0x28);
  rom.writeUInt32LE(arm9.length, 0x2c);
  rom.writeUInt32LE(fntOffset, 0x40);
  rom.writeUInt32LE(fnt.length, 0x44);
  rom.writeUInt32LE(fatOffset, 0x48);
  rom.writeUInt32LE(fatSize, 0x4c);
  // Sentinel header CRC bytes to verify header is never touched.
  rom.writeUInt16LE(0xabcd, 0x15e);

  arm9.copy(rom, armOffset);
  fnt.copy(rom, fntOffset);
  rom.writeUInt32LE(personalOffset, fatOffset);
  rom.writeUInt32LE(personalOffset + personalNarc.length, fatOffset + 4);
  rom.writeUInt32LE(wotblOffset, fatOffset + 8);
  rom.writeUInt32LE(wotblOffset + wotblNarc.length, fatOffset + 12);
  personalNarc.copy(rom, personalOffset);
  wotblNarc.copy(rom, wotblOffset);
  return rom;
}

function readPersonalCompat(rom: Buffer, index: number): Buffer {
  const fatOffset = rom.readUInt32LE(0x48);
  const personalStart = rom.readUInt32LE(fatOffset);
  const btafPos = personalStart + 16;
  const btafSize = rom.readUInt32LE(btafPos + 4);
  const btntPos = btafPos + btafSize;
  const btntSize = rom.readUInt32LE(btntPos + 4);
  const gmifBody = btntPos + btntSize + 8;
  const memberStart = rom.readUInt32LE(btafPos + 12 + index * 8);
  return rom.subarray(gmifBody + memberStart + 0x1c, gmifBody + memberStart + 0x2c);
}

describe("Platinum (CPUD rev 0) attack-based TM compatibility patcher", () => {
  it("patches pl_personal.narc strictly in-place across species and alt forms 496..507 while fixing HM bits and preserving header/eggs/padding", () => {
    const baseRom = makeSyntheticPlatinumRom({
      personalMutator: (members) => {
        // Give Garchomp (445) vanilla HM01 Cut (bit 92) and HM03 Surf (bit 94) in baseRom.
        const garchomp = members[445];
        if (garchomp) {
          garchomp[0x1c + 11] = 0b0101_0000; // bits 92 & 94
        }
        // Egg (494) sentinel byte that must stay untouched.
        const egg = members[494];
        if (egg) egg[0x1c] = 0x55;
      },
    });

    const randomizedTms = Array.from({ length: 92 }, (_, i) => i + 1);
    randomizedTms[0] = 144; // TM01 = Transform (only Ditto 132 & Mew 151)
    randomizedTms[1] = 434; // TM02 = Draco Meteor (Dragon-types + Giratina Origin + Arceus)
    randomizedTms[2] = 315; // TM03 = Overheat (Rotom-Heat 503, NOT Rotom-Wash 504)
    randomizedTms[3] = 56; // TM04 = Hydro Pump (Rotom-Wash 504, NOT Rotom-Heat 503)
    randomizedTms[4] = 182; // TM05 = Protect (Wormadam-Trash 500 via Burmy)
    randomizedTms[91] = 85; // TM92 = Thunderbolt (shares byte 11 with HM01..HM04)

    const randomizedRom = makeSyntheticPlatinumRom({
      tmMoves: randomizedTms,
      personalMutator: (members) => {
        // Put padding sentinel bits 100..127 on Garchomp and Egg 494 sentinel.
        const garchomp = members[445];
        if (garchomp) {
          garchomp[0x1c + 12] = 0b1010_0000;
          garchomp[0x1c + 15] = 0x7e;
        }
        const egg = members[494];
        if (egg) egg[0x1c] = 0x55;
      },
    });

    const beforeSnapshot = Buffer.from(randomizedRom);
    const fullResult = patchPlatinumAttackBasedTmCompat({
      baseRom,
      randomizedRom,
      options: { fullHMCompat: true, includeRandomizedLevelUpSanity: false },
    });

    // Input buffer untouched; exact ROM length & NDS header/CRC bytes untouched.
    expect(randomizedRom.equals(beforeSnapshot)).toBe(true);
    expect(fullResult.patchedRom.length).toBe(randomizedRom.length);
    expect(fullResult.patchedRom.subarray(0, 0x200).equals(randomizedRom.subarray(0, 0x200))).toBe(
      true,
    );
    expect(fullResult.stats.speciesPatched).toBe(493 + 12); // 1..493 + 496..507
    expect(fullResult.stats.tmCount).toBe(92);

    // Transform TM01: ONLY Ditto (132) & Mew (151), NOT Garchomp (445).
    expect(readBit(readPersonalCompat(fullResult.patchedRom, 132), 0)).toBe(true);
    expect(readBit(readPersonalCompat(fullResult.patchedRom, 151), 0)).toBe(true);
    expect(readBit(readPersonalCompat(fullResult.patchedRom, 445), 0)).toBe(false);

    // Draco Meteor TM02: Garchomp (445), Giratina Origin (501), Arceus (493) = true; Pikachu (25) = false.
    expect(readBit(readPersonalCompat(fullResult.patchedRom, 445), 1)).toBe(true);
    expect(readBit(readPersonalCompat(fullResult.patchedRom, 501), 1)).toBe(true);
    expect(readBit(readPersonalCompat(fullResult.patchedRom, 493), 1)).toBe(true);
    expect(readBit(readPersonalCompat(fullResult.patchedRom, 25), 1)).toBe(false);

    // Rotom forms: Heat (503) gets Overheat (TM03) not Hydro Pump (TM04); Wash (504) vice versa.
    expect(readBit(readPersonalCompat(fullResult.patchedRom, 503), 2)).toBe(true);
    expect(readBit(readPersonalCompat(fullResult.patchedRom, 503), 3)).toBe(false);
    expect(readBit(readPersonalCompat(fullResult.patchedRom, 504), 3)).toBe(true);
    expect(readBit(readPersonalCompat(fullResult.patchedRom, 504), 2)).toBe(false);

    // Wormadam-Trash (500) gets Protect (TM05).
    expect(readBit(readPersonalCompat(fullResult.patchedRom, 500), 4)).toBe(true);

    // Mew (151) learns ALL 92 randomized TMs.
    const mewCompat = readPersonalCompat(fullResult.patchedRom, 151);
    for (let tm = 0; tm < 92; tm++) {
      expect(readBit(mewCompat, tm)).toBe(true);
    }

    // fullHMCompat = true explicitly sets HM bits 92..99 on BOTH base species AND alt forms 496..507.
    for (const id of [132, 445, 501, 503, 504, 507]) {
      const compat = readPersonalCompat(fullResult.patchedRom, id);
      for (let hm = 0; hm < 8; hm++) {
        expect(readBit(compat, 92 + hm)).toBe(true);
      }
    }

    // Padding bits 100..127 on Garchomp and Egg (494) entry preserved verbatim.
    const garchompCompat = readPersonalCompat(fullResult.patchedRom, 445);
    expect((garchompCompat[12] ?? 0) & 0xf0).toBe(0b1010_0000);
    expect(garchompCompat[15]).toBe(0x7e);
    expect(readPersonalCompat(fullResult.patchedRom, 494)[0]).toBe(0x55);

    // fullHMCompat = false restores vanilla HM bits from baseRom.
    const vanillaHmResult = patchPlatinumAttackBasedTmCompat({
      baseRom,
      randomizedRom,
      options: { fullHMCompat: false, includeRandomizedLevelUpSanity: false },
    });
    const garchompVanillaHm = readPersonalCompat(vanillaHmResult.patchedRom, 445);
    expect(readBit(garchompVanillaHm, 92)).toBe(true); // Cut
    expect(readBit(garchompVanillaHm, 93)).toBe(false); // Fly
    expect(readBit(garchompVanillaHm, 94)).toBe(true); // Surf
    expect(readBit(readPersonalCompat(vanillaHmResult.patchedRom, 504), 92)).toBe(false);
  });

  it("unions randomized wotbl.narc level-up moves only when includeRandomizedLevelUpSanity is enabled", () => {
    const baseRom = makeSyntheticPlatinumRom();
    const randomizedTms = Array.from({ length: 92 }, (_, i) => i + 1);
    randomizedTms[0] = 94; // TM01 = Psychic
    const randomizedRom = makeSyntheticPlatinumRom({
      tmMoves: randomizedTms,
      wotblMovesByIndex: {
        129: [94], // Magikarp rolled Psychic in randomized level-up learnset
      },
    });

    const withoutSanity = patchPlatinumAttackBasedTmCompat({
      baseRom,
      randomizedRom,
      options: { fullHMCompat: false, includeRandomizedLevelUpSanity: false },
    });
    const withSanity = patchPlatinumAttackBasedTmCompat({
      baseRom,
      randomizedRom,
      options: { fullHMCompat: false, includeRandomizedLevelUpSanity: true },
    });

    expect(readBit(readPersonalCompat(withoutSanity.patchedRom, 129), 0)).toBe(false);
    expect(readBit(readPersonalCompat(withSanity.patchedRom, 129), 0)).toBe(true);
  });

  it("rejects missing ARM9 TM table and non-CPUD headers", () => {
    const baseRom = makeSyntheticPlatinumRom();
    const missingTmRom = makeSyntheticPlatinumRom({ omitTmPrefix: true });
    expect(() =>
      patchPlatinumAttackBasedTmCompat({
        baseRom,
        randomizedRom: missingTmRom,
        options: { fullHMCompat: false, includeRandomizedLevelUpSanity: false },
      }),
    ).toThrow(PlatinumProfileError);

    const wrongCode = Buffer.from(baseRom);
    wrongCode.write("CPUE", 0x0c, "ascii");
    expect(() =>
      patchPlatinumAttackBasedTmCompat({
        baseRom,
        randomizedRom: wrongCode,
        options: { fullHMCompat: false, includeRandomizedLevelUpSanity: false },
      }),
    ).toThrow(PlatinumProfileError);
  });

  it("rejects truncated personal/wotbl archives, empty wotbl entries, and overlapping NARC members", () => {
    const baseRom = makeSyntheticPlatinumRom();

    // Missing alternate forms (only 496 members instead of 508).
    const truncatedPersonal = makeSyntheticPlatinumRom({ personalCount: 496 });
    expect(() =>
      patchPlatinumAttackBasedTmCompat({
        baseRom,
        randomizedRom: truncatedPersonal,
        options: { fullHMCompat: true, includeRandomizedLevelUpSanity: false },
      }),
    ).toThrow(/Incomplete poketool\/personal\/pl_personal\.narc/);

    // Truncated wotbl.narc when level-up sanity is enabled.
    const truncatedWotbl = makeSyntheticPlatinumRom({ wotblCount: 494 });
    expect(() =>
      patchPlatinumAttackBasedTmCompat({
        baseRom,
        randomizedRom: truncatedWotbl,
        options: { fullHMCompat: false, includeRandomizedLevelUpSanity: true },
      }),
    ).toThrow(/Incomplete poketool\/personal\/wotbl\.narc/);

    // Empty wotbl member for a playable species when level-up sanity is enabled.
    const emptyWotblEntry = makeSyntheticPlatinumRom({ emptyWotblIndex: 504 });
    expect(() =>
      patchPlatinumAttackBasedTmCompat({
        baseRom,
        randomizedRom: emptyWotblEntry,
        options: { fullHMCompat: false, includeRandomizedLevelUpSanity: true },
      }),
    ).toThrow(/Empty or truncated Platinum level-up learnset/);

    // Overlapping BTAF offsets in pl_personal.narc (point index 2 at index 1's extent).
    const overlapping = Buffer.from(baseRom);
    const fatOffset = overlapping.readUInt32LE(0x48);
    const personalStart = overlapping.readUInt32LE(fatOffset);
    const btafPos = personalStart + 16;
    const entry1Start = overlapping.readUInt32LE(btafPos + 12 + 1 * 8);
    const entry1End = overlapping.readUInt32LE(btafPos + 16 + 1 * 8);
    overlapping.writeUInt32LE(entry1Start, btafPos + 12 + 2 * 8);
    overlapping.writeUInt32LE(entry1End, btafPos + 16 + 2 * 8);
    expect(() =>
      patchPlatinumAttackBasedTmCompat({
        baseRom,
        randomizedRom: overlapping,
        options: { fullHMCompat: true, includeRandomizedLevelUpSanity: false },
      }),
    ).toThrow(/Overlapping pl_personal\.narc/);
  });
});
