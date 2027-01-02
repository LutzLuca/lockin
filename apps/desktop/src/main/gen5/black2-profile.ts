import { readFile } from "node:fs/promises";
import { Effect } from "effect";
import type { GameRomProfile } from "../game-contracts.ts";
import { parseNitroFiles, parseNarcMembers, decodeNdsBlz } from "../nds.ts";

export const IRED_REV0_LAYOUT = {
  profileId: "ired_rev0",
  gameCode: "IRED",
  revision: 0,
  languageId: 5,
  defaultTrainerName: "TONY",
} as const;
export const IREO_REV0_LAYOUT = {
  profileId: "ireo_rev0",
  gameCode: "IREO",
  revision: 0,
  languageId: 2,
  defaultTrainerName: "NATE",
} as const;
export type Black2Layout = typeof IRED_REV0_LAYOUT | typeof IREO_REV0_LAYOUT;

export interface Black2RomProfile extends GameRomProfile {
  readonly profileId: Black2Layout["profileId"];
  readonly gameCode: Black2Layout["gameCode"];
  readonly speciesCatchRates: readonly number[];
  readonly moveTypes?: readonly number[];
  readonly zoneLocations: readonly number[];
}

export function isBlack2Profile(
  profile: GameRomProfile | null | undefined,
): profile is Black2RomProfile {
  return (
    profile?.profileId === IRED_REV0_LAYOUT.profileId ||
    profile?.profileId === IREO_REV0_LAYOUT.profileId
  );
}

export function decodeGen5String(bytes: Uint8Array): string {
  const text = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("utf16le");
  return (
    text
      .split("\0", 1)[0]
      ?.split("\uFFFF", 1)[0]
      ?.replaceAll("\u246D", "♂")
      .replaceAll("\u246E", "♀")
      .trimEnd() ?? ""
  );
}

export function decodeGen5MessageBank(data: Buffer): string[] {
  const count = data.readUInt16LE(2);
  const start = data.readUInt32LE(12);
  const end = start + data.readUInt32LE(start);
  if (start < 16 || end > data.length || start + 4 + count * 8 > end)
    throw new Error("Invalid Gen V message section");
  return Array.from({ length: count }, (_, i) => {
    const entry = start + 4 + i * 8;
    const offset = start + data.readUInt32LE(entry);
    const size = data.readUInt16LE(entry + 4) * 2;
    if (size < 2 || offset < start + 4 + count * 8 || offset + size > end)
      throw new Error("Invalid Gen V text entry");
    // The encrypted terminator gives the final key. Walk backwards, rotating three bits per word.
    let key = data.readUInt16LE(offset + size - 2) ^ 0xffff;
    const plain = Buffer.alloc(size);
    for (let pos = size - 2; pos >= 0; pos -= 2) {
      plain.writeUInt16LE(data.readUInt16LE(offset + pos) ^ key, pos);
      key = (key >>> 3) | ((key & 7) << 13);
    }
    if (plain.readUInt16LE(0) !== 0xf100) return decodeGen5String(plain);
    let bits = 0,
      available = 0,
      text = "";
    for (let pos = 2; pos < size; pos += 2) {
      bits |= plain.readUInt16LE(pos) << available;
      available += 16;
      while (available >= 9) {
        const code = bits & 511;
        if (code === 511) return text;
        text += String.fromCharCode(code);
        available -= 9;
        bits >>>= 9;
      }
    }
    return text;
  });
}

export function trainerMaxLevel(metadata: Buffer, party: Buffer): number {
  const flags = metadata.readUInt8(0);
  const count = metadata.readUInt8(3);
  const stride = 8 + (flags & 1 ? 8 : 0) + (flags & 2 ? 2 : 0);
  if (count > 6 || party.length < count * stride) return 0;
  let max = 0;
  for (let i = 0; i < count; i++) {
    const level = party.readUInt16LE(i * stride + 2);
    if (level < 1 || level > 100) return 0;
    max = Math.max(max, level);
  }
  return max;
}

export function black2MachineMoves(arm: Buffer): readonly number[] {
  // B2W2 stores 92 TMs, six HMs, then TMs 93-95 after the two preceding item IDs.
  const data = decodeNdsBlz(arm) ?? arm;
  const prefix = Buffer.from([0x87, 3, 0x88, 3]);
  const index = data.indexOf(prefix);
  if (index < 0 || index !== data.lastIndexOf(prefix) || index + 206 > data.length) return [];
  const moves = Array.from({ length: 101 }, (_, i) => data.readUInt16LE(index + 4 + i * 2));
  return moves.every((id) => id > 0 && id <= 559) ? moves : [];
}

export function createBlack2FormResolver(forms: readonly (readonly [number, number])[]) {
  return (speciesId: number, form: number) => {
    const entry = forms[speciesId];
    if (form <= 0 || !entry || !entry[0]) return speciesId;
    return form < entry[1] ? entry[0] + form - 1 : null;
  };
}

export function readBlack2Arm9(rom: Buffer, layout: Black2Layout): Buffer {
  if (
    rom.length < 0x200 ||
    rom.toString("latin1", 12, 16) !== layout.gameCode ||
    rom[30] !== layout.revision
  )
    throw new Error(`Expected Black 2 ${layout.gameCode} rev ${layout.revision}`);
  const offset = rom.readUInt32LE(32);
  const size = rom.readUInt32LE(44);
  if (offset + size > rom.length) throw new Error("Invalid Black 2 ARM9 extent");
  return rom.subarray(offset, offset + size);
}

function deriveBlack2RomProfile(rom: Buffer, layout: Black2Layout): Black2RomProfile {
  const arm = readBlack2Arm9(rom, layout);
  const files = parseNitroFiles(rom);
  const archive = (path: string) => {
    const data = files.get(path);
    if (!data) throw new Error(`Missing Black 2 archive ${path}`);
    return parseNarcMembers(data);
  };
  const messages = archive("a/0/0/2");
  const bank = (id: number) => {
    const data = messages[id];
    if (!data) throw new Error(`Missing Black 2 text bank ${id}`);
    return decodeGen5MessageBank(data);
  };
  const zones = archive("a/0/1/2")[0];
  const moveRecords = archive("a/0/2/1");
  const personal = archive("a/0/1/6");
  const trainers = archive("a/0/9/1");
  const parties = archive("a/0/9/2");
  const speciesNames = bank(90);
  if (!zones || zones.length !== 615 * 48 || personal.length < 650 || speciesNames.length < 650)
    throw new Error("Invalid Black 2 zone or species data");
  return {
    profileId: layout.profileId,
    gameCode: layout.gameCode,
    revision: layout.revision,
    speciesNames,
    abilities: bank(374),
    items: bank(64),
    moves: bank(403),
    locations: bank(109).map((name) =>
      name.includes("\uF000") || /^\uFF0D+$/u.test(name) ? "" : name,
    ),
    zoneLocations: Array.from(
      { length: zones.length / 48 },
      (_, i) => zones.readUInt16LE(i * 48 + 26) & 1023,
    ),
    movePps: moveRecords.map((m) => m.readUInt8(5)),
    moveTypes: moveRecords.map((m) => m.readUInt8(0)),
    tmHmMoves: black2MachineMoves(arm),
    // Lockin uses Gen IV type numbers, including the unused slot before Fire.
    speciesPrimaryTypes: personal.map((p) => {
      const type = p.readUInt8(6);
      return type >= 9 ? type + 1 : type;
    }),
    resolveFormPersonalIndex: createBlack2FormResolver(
      personal.map((p) => [p.readUInt16LE(28), p.readUInt8(32)]),
    ),
    speciesBaseStats: personal.map((p) => [
      p.readUInt8(0),
      p.readUInt8(1),
      p.readUInt8(2),
      p.readUInt8(4),
      p.readUInt8(5),
      p.readUInt8(3),
    ]),
    speciesCatchRates: personal.map((p) => p.readUInt8(8)),
    speciesGrowthRates: personal.map((p) => p.readUInt8(21)),
    speciesAbilities: personal.map((p) => [p.readUInt8(24), p.readUInt8(25)]),
    speciesGenderRatios: personal.map((p) => p.readUInt8(18)),
    speciesBaseFriendship: personal.map((p) => p.readUInt8(20)),
    trainerMaxLevels: trainers.map((metadata, i) => {
      const party = parties[i];
      return party && metadata.length >= 4 ? trainerMaxLevel(metadata, party) : 0;
    }),
  };
}

export function loadBlack2RomProfile(path: string, layout: Black2Layout) {
  return Effect.tryPromise(async () => deriveBlack2RomProfile(await readFile(path), layout));
}
