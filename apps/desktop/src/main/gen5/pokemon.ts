import type {
  DecodedPokemonSummary,
  DecodedPartyPokemon,
  DecodedBoxPokemon,
  PokemonStatusCondition,
} from "@lockin/domain";
import {
  DS_BLOCK_POSITIONS,
  cryptDsPokemon,
  dsPokemonChecksum,
  isDsShiny,
} from "../nds-pokemon.ts";
import type { GameRomProfile } from "../game-contracts.ts";
import { decodeGen5String, type Black2RomProfile } from "./black2-profile.ts";

export const STORED_SIZE = 136;
export const PARTY_SIZE = 220;
export const PARTY_BYTES = 0x534;
export const MAX_SPECIES = 649;
export const MAX_MOVE = 559;
export const MAX_ITEM = 638;
// PK5 stores a single major condition ID. Sleep turns and toxic counters belong to battle state.
const STATUS: readonly (PokemonStatusCondition | null)[] = [
  null,
  "paralysis",
  "sleep",
  "freeze",
  "burn",
  "poison",
];
export const BOX_COUNT = 24;

type Gen5DecodeProfile = GameRomProfile | Black2RomProfile["profileId"] | null;

export function decodePk5(
  raw: Buffer,
  build: Gen5DecodeProfile,
): DecodedPokemonSummary | "empty" | null {
  if (raw.length !== STORED_SIZE) return null;
  if (raw.every((byte) => byte === 0)) return "empty";
  const pid = raw.readUInt32LE(0);
  const flags = raw.readUInt16LE(4);
  const checksum = raw.readUInt16LE(6);
  if (flags & ~3) return null;
  const body = raw.subarray(8);
  const plain = flags & 2 ? body : Buffer.from(cryptDsPokemon(body, checksum));
  if (dsPokemonChecksum(plain) !== checksum) return null;
  const positions = DS_BLOCK_POSITIONS[((pid >>> 13) & 31) % 24];
  if (!positions) return null;
  const block = (i: number) => plain.subarray(i * 32, i * 32 + 32);
  const a = block(positions[0]),
    b = block(positions[1]),
    c = block(positions[2]),
    d = block(positions[3]);
  const speciesId = a.readUInt16LE(0);
  if (!speciesId) return plain.every((byte) => byte === 0) ? "empty" : null;
  const heldItemId = a.readUInt16LE(2),
    otId = a.readUInt32LE(4),
    abilityId = a.readUInt8(13);
  const metLevel = d.readUInt8(28) & 127;
  if (
    speciesId > MAX_SPECIES ||
    heldItemId > MAX_ITEM ||
    abilityId > 164 ||
    a.readUInt32LE(8) > 1640000 ||
    b.readUInt8(25) > 24 ||
    metLevel > 100
  )
    return null;
  for (let i = 0; i < 4; i++)
    if (b.readUInt16LE(i * 2) > MAX_MOVE || b.readUInt8(12 + i) > 3) return null;
  const ivs = b.readUInt32LE(16);
  const isEgg = (ivs & 0x40000000) !== 0;
  const formByte = b.readUInt8(24);
  const gender = (formByte >>> 1) & 3;
  const metLocationId = d.readUInt16LE(24),
    eggLocationId = d.readUInt16LE(22);
  const profile = typeof build === "string" ? null : build;
  const profileId = typeof build === "string" ? build : build?.profileId;
  const location = (id: number) => profile?.locations[id] || `Location #${id}`;
  const identityKey = [pid, otId].map((v) => v.toString(16).padStart(8, "0")).join(":");
  const nickname = decodeGen5String(c.subarray(0, 22));
  const eggName = profileId === "ireo_rev0" ? "Egg" : "Ei";
  const speciesName = profile?.speciesNames[speciesId] || `Species #${speciesId}`;
  return {
    identityKey,
    instanceKey: `${identityKey}:${speciesId === 292 ? "shedinja" : "std"}`,
    pid,
    otId,
    speciesId,
    speciesName,
    nickname,
    displayName: isEgg ? eggName : nickname || speciesName,
    isEgg,
    isNicknamed: !!(ivs & 0x80000000),
    isShiny: isDsShiny(pid, otId),
    gender: gender === 0 ? "male" : gender === 1 ? "female" : gender === 2 ? "genderless" : null,
    form: formByte >>> 3,
    abilityId,
    abilityName: profile?.abilities[abilityId] ?? null,
    heldItemId,
    heldItemName: heldItemId ? (profile?.items[heldItemId] ?? null) : null,
    metLocationId,
    metLocationName: location(metLocationId),
    eggLocationId,
    eggLocationName: eggLocationId ? location(eggLocationId) : null,
    metLevel,
    originGameId: c.readUInt8(23),
  };
}

export function decodeGen5PartyMon(
  bytes: Uint8Array,
  slot: number,
  profile: Gen5DecodeProfile,
): DecodedPartyPokemon | null {
  if (bytes.length !== PARTY_SIZE) return null;
  const raw = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const mon = decodePk5(raw.subarray(0, STORED_SIZE), profile);
  if (mon === null || mon === "empty") return null;
  const tail = raw.subarray(STORED_SIZE);
  const stats = raw.readUInt16LE(4) & 1 ? tail : Buffer.from(cryptDsPokemon(tail, mon.pid));
  const statusRaw = stats.readUInt32LE(0),
    level = stats.readUInt8(4),
    hp = stats.readUInt16LE(6),
    maxHp = stats.readUInt16LE(8);
  if (level < 1 || level > 100 || maxHp < 1 || maxHp > 999 || hp > maxHp) return null;
  const condition = STATUS[statusRaw];
  return {
    ...mon,
    slot,
    level,
    hp,
    maxHp,
    statusRaw,
    statusConditions: condition ? [condition] : [],
  };
}

export function decodeGen5Party(
  bytes: Buffer,
  profile: Gen5DecodeProfile,
  battle = false,
): DecodedPartyPokemon[] | null {
  if (bytes.length !== PARTY_BYTES) return null;
  const capacity = bytes.readUInt32LE(0),
    count = bytes.readUInt32LE(4);
  if (capacity < 1 || capacity > 6 || (!battle && capacity !== 6) || count > capacity) return null;
  const party: DecodedPartyPokemon[] = [];
  for (let slot = 0; slot < count; slot++) {
    const start = 8 + slot * PARTY_SIZE;
    const raw = bytes.subarray(start, start + PARTY_SIZE);
    const mon = decodeGen5PartyMon(raw, slot, profile);
    if (!mon) return null;
    party.push(mon);
  }
  return party;
}

export function decodeGen5Box(
  bytes: Uint8Array,
  box: number,
  boxName: string,
  profile: Gen5DecodeProfile,
): DecodedBoxPokemon[] | null {
  if (bytes.length !== 30 * STORED_SIZE || !Number.isInteger(box) || box < 0 || box >= BOX_COUNT)
    return null;
  const data = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const result: DecodedBoxPokemon[] = [];
  for (let slot = 0; slot < 30; slot++) {
    const mon = decodePk5(data.subarray(slot * STORED_SIZE, (slot + 1) * STORED_SIZE), profile);
    if (mon === null) return null;
    if (mon !== "empty") result.push({ ...mon, box, boxName, slot });
  }
  return result;
}
