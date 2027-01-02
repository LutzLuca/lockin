import { readFile } from "node:fs/promises";
import { Data, Effect } from "effect";
import type { GameRomProfile } from "../game-contracts.ts";
import type { FormPersonalIndexResolver } from "../pokemon-types.ts";
import { parseNitroFiles, parseNarcMembers, decodeNdsBlz } from "../nds.ts";
import { gen4Characters } from "./tables.ts";

// Platinum pl_personal.narc alternate form indices (after base species 0..495).
export const PLATINUM_ALT_FORM_PERSONAL_INDEX: Readonly<Record<string, number>> = {
  "386:1": 496, // Deoxys Attack
  "386:2": 497, // Deoxys Defense
  "386:3": 498, // Deoxys Speed
  "413:1": 499, // Wormadam Sandy
  "413:2": 500, // Wormadam Trash
  "487:1": 501, // Giratina Origin
  "492:1": 502, // Shaymin Sky
  "479:1": 503, // Rotom Heat
  "479:2": 504, // Rotom Wash
  "479:3": 505, // Rotom Frost
  "479:4": 506, // Rotom Fan
  "479:5": 507, // Rotom Mow
};

export const PLATINUM_ALT_FORM_PERSONAL_INDICES: readonly number[] = Object.values(
  PLATINUM_ALT_FORM_PERSONAL_INDEX,
).toSorted((a, b) => a - b);

const PLATINUM_ALT_FORM_SPECIES = new Set([386, 413, 479, 487, 492]);

export function resolvePlatinumFormPersonalIndex(speciesId: number, form: number): number | null {
  if (form <= 0) return speciesId;
  const altIndex = PLATINUM_ALT_FORM_PERSONAL_INDEX[`${speciesId}:${form}`];
  if (altIndex !== undefined) return altIndex;
  return PLATINUM_ALT_FORM_SPECIES.has(speciesId) ? null : speciesId;
}

export class PlatinumProfileError extends Data.TaggedError("PlatinumProfileError")<{
  readonly message: string;
  readonly cause?: unknown;
}> {}

export const CPUD_REV0_LAYOUT = {
  profileId: "cpud_rev0",
  gameCode: "CPUD",
  languageId: 5,
  defaultTrainerName: "LUCIA",
  saveDataPointer: 0x021c0934,
  fieldSystemPointer: 0x021c097c,
} as const;

export const CPUE_REV0_LAYOUT = {
  profileId: "cpue_rev0",
  gameCode: "CPUE",
  languageId: 2,
  defaultTrainerName: "DAWN",
  saveDataPointer: 0x021c0794,
  fieldSystemPointer: 0x021c07dc,
} as const;

export type PlatinumLayout = typeof CPUD_REV0_LAYOUT | typeof CPUE_REV0_LAYOUT;

export function isPlatinumProfile(profile: GameRomProfile | null): profile is PlatinumRomProfile {
  return (
    profile?.profileId === CPUD_REV0_LAYOUT.profileId ||
    profile?.profileId === CPUE_REV0_LAYOUT.profileId
  );
}

export interface PlatinumRomProfile {
  readonly profileId: PlatinumLayout["profileId"];
  readonly gameCode: PlatinumLayout["gameCode"];
  readonly revision: 0;
  readonly saveDataPointer: number;
  readonly fieldSystemPointer: number;
  readonly speciesNames: readonly string[];
  readonly abilities: readonly string[];
  readonly items: readonly string[];
  readonly moves: readonly string[];
  readonly movePps: readonly number[];
  readonly tmHmMoves: readonly number[];
  readonly locations: readonly string[];
  readonly specialLocations: readonly string[];
  readonly eventLocations: readonly string[];
  readonly resolveFormPersonalIndex?: FormPersonalIndexResolver;
  readonly speciesCatchRates: readonly number[];
  readonly speciesPrimaryTypes: readonly number[];
  readonly speciesBaseStats: readonly (readonly [number, number, number, number, number, number])[];
  readonly speciesGrowthRates: readonly number[];
  readonly speciesAbilities: readonly (readonly [number, number])[];
  readonly speciesGenderRatios: readonly number[];
  readonly speciesBaseFriendship: readonly number[];
  readonly trainerMaxLevels: readonly number[];
}

function decodeGen4RomMessageText(bytes: Uint8Array): string {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // Trainer names can pack nine-bit characters into fifteen-bit words.
  if (bytes.length >= 2 && view.getUint16(0, true) === 0xf100) {
    let text = "",
      bits = 0,
      count = 0;
    for (let pos = 2; pos + 1 < bytes.length; pos += 2) {
      bits |= (view.getUint16(pos, true) & 0x7fff) << count;
      count += 15;
      while (count >= 9) {
        const code = bits & 511;
        if (code === 511) return text.trim();
        if (code > 1) text += gen4Characters[code] ?? "?";
        count -= 9;
        bits >>>= 9;
      }
    }
    throw new Error("Unterminated compressed Gen IV text.");
  }
  let out = "";
  for (let i = 0; i + 1 < bytes.length; i += 2) {
    const code = view.getUint16(i, true);
    if (code === 0xffff || code === 0x0000) break;
    // Skip Gen IV ROM message control tokens (newline/scroll/var markers).
    if (code === 0xe000 || code === 0x25bc || code === 0x25bd) {
      out += " ";
      continue;
    }
    if (code === 0xfffe) {
      // Gen IV format tag: [0xFFFE][type u16][argCount u16][arg0..argN-1 u16].
      const argCount = i + 5 < bytes.length ? view.getUint16(i + 4, true) : 0;
      i += (2 + argCount) * 2;
      continue;
    }
    out += gen4Characters[code] ?? "?";
  }
  return out.trim();
}

export function decodeGen4MessageBank(data: Buffer): readonly string[] {
  if (data.length < 4) {
    throw new Error("Invalid Gen IV message bank.");
  }
  const count = data.readUInt16LE(0);
  const key = data.readUInt16LE(2);
  if (4 + count * 8 > data.length) {
    throw new Error("Invalid Gen IV message table.");
  }
  return Array.from({ length: count }, (_, i) => {
    const k = (765 * (i + 1) * key) & 0xffff;
    const mask = (k | (k << 16)) >>> 0;
    const offset = (data.readUInt32LE(4 + i * 8) ^ mask) >>> 0;
    const charLen = (data.readUInt32LE(8 + i * 8) ^ mask) >>> 0;
    if (offset + charLen * 2 > data.length) {
      throw new Error("Invalid Gen IV message string extent.");
    }
    const plain = Buffer.alloc(charLen * 2);
    let seed = ((i + 1) * 596947) & 0xffff;
    for (let j = 0; j < charLen; j++) {
      plain.writeUInt16LE(data.readUInt16LE(offset + j * 2) ^ seed, j * 2);
      seed = (seed + 18749) & 0xffff;
    }
    return decodeGen4RomMessageText(plain);
  });
}

function uniqueRamPtrs(list: readonly number[]): number[] {
  return [...new Set(list)].filter((p) => p >= 0x02000000 && p < 0x02400000);
}

const DPP_TM_DATA_PREFIX = Buffer.from([0xd1, 0x00, 0xd2, 0x00, 0xd3, 0x00, 0xd4, 0x00]);
const PLATINUM_HM_MOVES = [15, 19, 57, 70, 432, 249, 127, 431] as const;
export const PLATINUM_TM_COUNT = 92;
export const PLATINUM_HM_COUNT = PLATINUM_HM_MOVES.length;
const PLATINUM_TMHM_COUNT = PLATINUM_TM_COUNT + PLATINUM_HM_COUNT;

export function assertPlatinumRom(rom: Buffer, layout: PlatinumLayout, label = "ROM"): void {
  if (rom.length < 0x200 || rom.toString("latin1", 12, 16) !== layout.gameCode || rom[0x1e] !== 0) {
    throw new PlatinumProfileError({
      message: `Expected Pokemon Platinum (${layout.gameCode} rev 0) NDS header for ${label}.`,
    });
  }
}

export function readPlatinumArm9Binary(rom: Buffer): {
  readonly arm: Buffer;
  readonly armBase: number;
} {
  const armOffset = rom.readUInt32LE(0x20);
  const armBase = rom.readUInt32LE(0x28);
  const armSize = rom.readUInt32LE(0x2c);
  if (armOffset + armSize > rom.length) {
    throw new PlatinumProfileError({
      message: "Invalid ARM9 binary extent in Platinum ROM.",
    });
  }
  return {
    arm: rom.subarray(armOffset, armOffset + armSize),
    armBase,
  };
}

export function scanGen4TmHmTable(
  arm: Buffer,
  prefix: Buffer,
  hmMoves: readonly number[],
): readonly number[] | null {
  let searchFrom = 0;
  while (searchFrom < arm.length) {
    const prefixIdx = arm.indexOf(prefix, searchFrom);
    if (prefixIdx === -1) return null;
    const tableStart = prefixIdx + prefix.length;
    if (tableStart + PLATINUM_TMHM_COUNT * 2 > arm.length) return null;

    let hmMatches = true;
    for (let i = 0; i < hmMoves.length; i++) {
      const moveId = arm.readUInt16LE(tableStart + (92 + i) * 2);
      if (moveId !== hmMoves[i]) {
        hmMatches = false;
        break;
      }
    }
    if (hmMatches) {
      const moves: number[] = [];
      let allValid = true;
      for (let i = 0; i < PLATINUM_TMHM_COUNT; i++) {
        const moveId = arm.readUInt16LE(tableStart + i * 2);
        if (moveId < 1 || moveId > 467) {
          allValid = false;
          break;
        }
        moves.push(moveId);
      }
      if (allValid) return moves;
    }
    searchFrom = prefixIdx + 2;
  }
  return null;
}

export function extractPlatinumTmHmMoves(arm: Buffer): readonly number[] {
  const direct = scanGen4TmHmTable(arm, DPP_TM_DATA_PREFIX, PLATINUM_HM_MOVES);
  if (direct) return direct;
  const decompressed = decodeNdsBlz(arm);
  if (decompressed) {
    const decoded = scanGen4TmHmTable(decompressed, DPP_TM_DATA_PREFIX, PLATINUM_HM_MOVES);
    if (decoded) return decoded;
  }
  return [];
}

export function derivePlatinumRomProfile(rom: Buffer, layout: PlatinumLayout): PlatinumRomProfile {
  assertPlatinumRom(rom, layout);

  const files = parseNitroFiles(rom);
  const msgNarc = files.get("msgdata/pl_msg.narc");
  if (!msgNarc) {
    throw new Error("Missing msgdata/pl_msg.narc in Platinum ROM.");
  }
  const banks = parseNarcMembers(msgNarc);
  const readBank = (id: number): readonly string[] => {
    const raw = banks[id];
    if (!raw) {
      throw new Error(`Missing Platinum text bank #${id}.`);
    }
    return decodeGen4MessageBank(raw);
  };

  // Extract SaveData_Ptr and FieldSystem_GetPoketch literal pool addresses from ARM9 binary.
  const { arm, armBase } = readPlatinumArm9Binary(rom);
  const word = (i: number) => arm.readUInt16LE(i);
  const literal = (i: number) => {
    const target = ((armBase + i + 4) & ~3) + (word(i) & 0xff) * 4 - armBase;
    return target >= 0 && target + 4 <= arm.length ? arm.readUInt32LE(target) : 0;
  };

  const savePointers: number[] = [];
  const fieldPointers: number[] = [];
  for (let i = 0; i + 28 < arm.length; i += 2) {
    if (
      i >= 20 &&
      word(i) === 0xb508 &&
      (word(i + 2) & 0xff00) === 0x4800 &&
      word(i + 4) === 0x6800 &&
      word(i + 6) === 0x2800 &&
      word(i + 8) === 0xd101 &&
      (word(i + 14) & 0xff00) === 0x4800 &&
      word(i + 16) === 0x6800 &&
      word(i + 18) === 0xbd08 &&
      literal(i + 2) === literal(i + 14) &&
      arm.readUInt32LE(i - 20) === 0x202cc &&
      arm.readUInt32LE(i - 16) === literal(i + 2)
    ) {
      savePointers.push(literal(i + 2));
    }
    if (
      (word(i) & 0xff00) === 0x4800 &&
      word(i + 2) === 0x6800 &&
      word(i + 4) === 0x6840 &&
      word(i + 6) === 0x2800 &&
      word(i + 8) === 0xd101 &&
      word(i + 10) === 0x2000 &&
      word(i + 12) === 0x4770 &&
      word(i + 14) === 0x6940 &&
      word(i + 16) === 0x4770
    ) {
      fieldPointers.push(literal(i));
    }
  }

  const savePtrs = uniqueRamPtrs(savePointers);
  const fieldPtrs = uniqueRamPtrs(fieldPointers);
  if (
    savePtrs.length !== 1 ||
    fieldPtrs.length !== 1 ||
    armBase !== 0x02000000 ||
    savePtrs[0] !== layout.saveDataPointer ||
    fieldPtrs[0] !== layout.fieldSystemPointer
  ) {
    throw new Error(
      `Could not uniquely verify ${layout.gameCode} ARM9 SaveData/FieldSystem pointers.`,
    );
  }

  const speciesNames = readBank(412);
  const abilities = readBank(610);
  const items = readBank(392);
  const moves = banks[647] ? decodeGen4MessageBank(banks[647]) : [];
  const tmHmMoves = extractPlatinumTmHmMoves(arm);
  const locations = readBank(433);
  const eventLocations = readBank(434);
  const specialLocations = readBank(435);

  if (speciesNames.length < 494 || items.length < 468 || locations.length < 120) {
    throw new Error("Incomplete Platinum text banks in ROM.");
  }

  return {
    profileId: layout.profileId,
    gameCode: layout.gameCode,
    revision: 0,
    saveDataPointer: layout.saveDataPointer,
    fieldSystemPointer: layout.fieldSystemPointer,
    speciesNames,
    abilities,
    items,
    moves,
    tmHmMoves,
    locations,
    specialLocations,
    eventLocations,
    resolveFormPersonalIndex: resolvePlatinumFormPersonalIndex,
    ...readGen4Tables(
      files.get("poketool/personal/pl_personal.narc"),
      files.get("poketool/waza/pl_waza_tbl.narc") ?? files.get("poketool/waza/waza_tbl.narc"),
      files.get("poketool/trainer/trdata.narc"),
      files.get("poketool/trainer/trpoke.narc"),
    ),
  };
}

export function readGen4Tables(
  personalNarc: Buffer | undefined,
  wazaNarc: Buffer | undefined,
  trdataNarc: Buffer | undefined,
  trpokeNarc: Buffer | undefined,
) {
  let speciesCatchRates: number[] = [];
  let speciesPrimaryTypes: number[] = [];
  let speciesBaseStats: (readonly [number, number, number, number, number, number])[] = [];
  let speciesGrowthRates: number[] = [];
  let speciesAbilities: (readonly [number, number])[] = [];
  let speciesGenderRatios: number[] = [];
  let speciesBaseFriendship: number[] = [];

  if (personalNarc) {
    try {
      const personalMembers = parseNarcMembers(personalNarc);
      speciesPrimaryTypes = personalMembers.map((entry) =>
        entry.length > 6 ? (entry[6] ?? -1) : -1,
      );
      speciesCatchRates = personalMembers.map((entry) => entry[8] ?? 0);
      speciesBaseStats = personalMembers.map((entry) =>
        entry.length >= 6
          ? [
              entry[0] ?? 0,
              entry[1] ?? 0,
              entry[2] ?? 0,
              entry[4] ?? 0,
              entry[5] ?? 0,
              entry[3] ?? 0,
            ]
          : [0, 0, 0, 0, 0, 0],
      );
      speciesGenderRatios = personalMembers.map((entry) =>
        entry.length > 0x10 ? (entry[0x10] ?? 0xff) : 0xff,
      );
      speciesBaseFriendship = personalMembers.map((entry) =>
        entry.length > 0x12 ? (entry[0x12] ?? 70) : 70,
      );
      speciesGrowthRates = personalMembers.map((entry) =>
        entry.length > 0x13 ? (entry[0x13] ?? 0) : 0,
      );
      speciesAbilities = personalMembers.map((entry) =>
        entry.length > 0x17 ? [entry[0x16] ?? 0, entry[0x17] ?? 0] : [0, 0],
      );
    } catch {
      speciesCatchRates = [];
      speciesPrimaryTypes = [];
      speciesBaseStats = [];
      speciesGrowthRates = [];
      speciesAbilities = [];
      speciesGenderRatios = [];
      speciesBaseFriendship = [];
    }
  }

  let movePps: number[] = [];

  if (wazaNarc) {
    try {
      const wazaMembers = parseNarcMembers(wazaNarc);
      movePps = wazaMembers.map((entry) => (entry.length > 6 ? (entry[6] ?? 0) : 0));
    } catch {
      movePps = [];
    }
  }

  let trainerMaxLevels: number[] = [];

  if (trdataNarc && trpokeNarc) {
    try {
      const trdataMembers = parseNarcMembers(trdataNarc);
      const trpokeMembers = parseNarcMembers(trpokeNarc);
      const count = Math.min(trdataMembers.length, trpokeMembers.length);
      trainerMaxLevels = Array.from({ length: count }, (_, id) => {
        const hdr = trdataMembers[id];
        const poke = trpokeMembers[id];
        if (!hdr || !poke || hdr.length < 4) return 0;
        const dataType = hdr[0] ?? 0;
        const partyCount = hdr[3] ?? 0;
        const stride = dataType === 0 ? 8 : dataType === 2 ? 10 : dataType === 1 ? 16 : 18;
        let maxLevel = 0;
        for (let i = 0; i < partyCount && i * stride + 4 <= poke.length; i++) {
          const level = poke.readUInt16LE(i * stride + 2);
          if (level <= 100 && level > maxLevel) maxLevel = level;
        }
        return maxLevel;
      });
    } catch {
      trainerMaxLevels = [];
    }
  }

  return {
    movePps,
    speciesPrimaryTypes,
    speciesCatchRates,
    speciesBaseStats,
    speciesGrowthRates,
    speciesAbilities,
    speciesGenderRatios,
    speciesBaseFriendship,
    trainerMaxLevels,
  };
}

export function loadPlatinumRomProfile(
  romPath: string,
  layout: PlatinumLayout,
): Effect.Effect<PlatinumRomProfile, PlatinumProfileError> {
  return Effect.tryPromise({
    try: async () => {
      const rom = await readFile(romPath);
      return derivePlatinumRomProfile(rom, layout);
    },
    catch: (cause) =>
      new PlatinumProfileError({
        message: cause instanceof Error ? cause.message : String(cause),
        cause,
      }),
  });
}
