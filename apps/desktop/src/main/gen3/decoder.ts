import type {
  BattleKind,
  BattleOutcome,
  DecodedBoxPokemon,
  DecodedPartyPokemon,
  DecodedPokemonSummary,
  LiveBattleState,
  LiveGameScene,
  LiveGameState,
  PokemonGender,
  PokemonStatusCondition,
} from "@lockin/domain";
import type {
  BizHawkBprdRamSnapshot,
  BizHawkPcBoxesDelta,
  BizHawkRamSnapshot,
} from "../bizhawk.ts";
import type { LiveAssemblerTraceObserver, LiveStateAssembler } from "../game-profile.ts";
import type { DecodeContext, DecodeDiagnostic, DecodeDiagnosticSource } from "../gen4/decoder.ts";
import { decodeGen3String } from "./charmap.ts";
import {
  FIRERED_MAPSEC_END,
  FIRERED_MAPSEC_START,
  FIRERED_MAX_INTERNAL_SPECIES,
  FIRERED_MAX_ITEM,
  FIRERED_MAX_MOVE,
  FIRERED_MAX_NATIONAL_SPECIES,
  type FireRedRomProfile,
} from "./firered-profile.ts";

export const GEN3_STORED_MON_SIZE = 80;
export const GEN3_PARTY_MON_SIZE = 100;
export const GEN3_PARTY_BUFFER_SIZE = 6 * GEN3_PARTY_MON_SIZE;
export const GEN3_PC_BOX_SLOTS = 30;
export const GEN3_PC_BOX_COUNT = 14;
export const GEN3_PC_BOX_BYTES = GEN3_PC_BOX_SLOTS * GEN3_STORED_MON_SIZE;
export const GEN3_PC_BOX_NAME_BYTES = 9;
export const GEN3_PC_BOX_NAMES_BYTES = GEN3_PC_BOX_COUNT * GEN3_PC_BOX_NAME_BYTES;

const SHEDINJA_SPECIES_ID = 292;
const VALID_GEN3_LANGUAGES = new Set([1, 2, 3, 4, 5, 7]);

// Logical substructure (G, A, E, M) -> physical 12-byte slot index for selector = (pid >>> 0) % 24.
export const GEN3_SUBSTRUCT_POSITIONS: readonly (readonly [number, number, number, number])[] = [
  [0, 1, 2, 3],
  [0, 1, 3, 2],
  [0, 2, 1, 3],
  [0, 3, 1, 2],
  [0, 2, 3, 1],
  [0, 3, 2, 1],
  [1, 0, 2, 3],
  [1, 0, 3, 2],
  [2, 0, 1, 3],
  [3, 0, 1, 2],
  [2, 0, 3, 1],
  [3, 0, 2, 1],
  [1, 2, 0, 3],
  [1, 3, 0, 2],
  [2, 1, 0, 3],
  [3, 1, 0, 2],
  [2, 3, 0, 1],
  [3, 2, 0, 1],
  [1, 2, 3, 0],
  [1, 3, 2, 0],
  [2, 1, 3, 0],
  [3, 1, 2, 0],
  [2, 3, 1, 0],
  [3, 2, 1, 0],
];

// Verified from BPRD rev 0 sSpeciesToNationalPokedexNum for internal species IDs 277..411.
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

export function mapGen3InternalSpeciesToNational(
  internalSpeciesId: number,
  profile?: FireRedRomProfile | null,
): number {
  if (internalSpeciesId < 1 || internalSpeciesId > FIRERED_MAX_INTERNAL_SPECIES) {
    return 0;
  }
  if (profile && profile.internalToNationalSpecies.length > internalSpeciesId) {
    const mapped = profile.internalToNationalSpecies[internalSpeciesId] ?? 0;
    return mapped >= 1 && mapped <= FIRERED_MAX_NATIONAL_SPECIES ? mapped : 0;
  }
  if (internalSpeciesId <= 251) {
    return internalSpeciesId;
  }
  if (internalSpeciesId >= 277) {
    return HOENN_INTERNAL_TO_NATIONAL[internalSpeciesId - 277] ?? 0;
  }
  return 0;
}

export function mapGen3NationalSpeciesToInternal(
  nationalSpeciesId: number,
  profile?: FireRedRomProfile | null,
): number {
  if (
    !Number.isInteger(nationalSpeciesId) ||
    nationalSpeciesId < 1 ||
    nationalSpeciesId > FIRERED_MAX_NATIONAL_SPECIES
  ) {
    return 0;
  }
  if (profile && profile.internalToNationalSpecies.length > 1) {
    for (let internal = 1; internal < profile.internalToNationalSpecies.length; internal++) {
      if (profile.internalToNationalSpecies[internal] === nationalSpeciesId) {
        return internal;
      }
    }
  }
  if (nationalSpeciesId <= 251) {
    return nationalSpeciesId;
  }
  const idx = HOENN_INTERNAL_TO_NATIONAL.indexOf(nationalSpeciesId);
  return idx >= 0 ? 277 + idx : 0;
}

export function gen3Crypt(data: Uint8Array, pid: number, otId: number): Uint8Array {
  if (data.length !== 48) {
    throw new Error("Gen III encrypted substructure block must be 48 bytes.");
  }
  const out = new Uint8Array(48);
  const inView = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const outView = new DataView(out.buffer, out.byteOffset, out.byteLength);
  const key = (pid ^ otId) >>> 0;
  for (let i = 0; i < 48; i += 4) {
    outView.setUint32(i, (inView.getUint32(i, true) ^ key) >>> 0, true);
  }
  return out;
}

export function gen3Checksum(plain: Uint8Array): number {
  const view = new DataView(plain.buffer, plain.byteOffset, plain.byteLength);
  let sum = 0;
  for (let i = 0; i + 1 < plain.length; i += 2) {
    sum = (sum + view.getUint16(i, true)) & 0xffff;
  }
  return sum;
}

export function isGen3Shiny(pid: number, otId: number): boolean {
  const tid = otId & 0xffff;
  const sid = (otId >>> 16) & 0xffff;
  const pidLo = pid & 0xffff;
  const pidHi = (pid >>> 16) & 0xffff;
  return (tid ^ sid ^ pidLo ^ pidHi) < 8;
}

export function decodeGen3StatusConditions(statusRaw: number): readonly PokemonStatusCondition[] {
  const conditions: PokemonStatusCondition[] = [];
  if ((statusRaw & 0x07) !== 0) conditions.push("sleep");
  if ((statusRaw & 0x08) !== 0) conditions.push("poison");
  if ((statusRaw & 0x10) !== 0) conditions.push("burn");
  if ((statusRaw & 0x20) !== 0) conditions.push("freeze");
  if ((statusRaw & 0x40) !== 0) conditions.push("paralysis");
  if ((statusRaw & 0x80) !== 0) conditions.push("toxic");
  return conditions;
}

export function resolveGen3Gender(
  pid: number,
  speciesId: number,
  profile?: FireRedRomProfile | null,
): PokemonGender {
  const ratio = profile?.speciesGenderRatios[speciesId];
  if (ratio === undefined) return null;
  if (ratio === 0x00) return "male";
  if (ratio === 0xfe) return "female";
  if (ratio === 0xff) return "genderless";
  return (pid & 0xff) < ratio ? "female" : "male";
}

export function resolveFireRedLocationName(
  locationId: number,
  profile?: FireRedRomProfile | null,
): string {
  if (locationId === 0xfd) return "Pokémon-Ei";
  if (locationId === 0xfe) return "Ingame-Tausch";
  if (locationId === 0xff) return "Schicksalhafte Begegnung";
  if (profile && locationId >= FIRERED_MAPSEC_START && locationId <= FIRERED_MAPSEC_END) {
    const name = profile.locations[locationId];
    if (name) return name;
  }
  return `Location #${locationId}`;
}

export function encodeFireRedMapHeaderId(mapGroup: number, mapNum: number): number {
  return ((mapGroup & 0xff) << 8) | (mapNum & 0xff);
}

export function resolveFireRedMapLocation(
  mapGroup: number,
  mapNum: number,
  profile?: FireRedRomProfile | null,
): { readonly mapHeaderId: number; readonly locationId: number | null; readonly name: string } {
  const mapHeaderId = encodeFireRedMapHeaderId(mapGroup, mapNum);
  const locationId = profile?.mapLocations[mapHeaderId];
  if (
    locationId === undefined ||
    locationId < FIRERED_MAPSEC_START ||
    locationId > FIRERED_MAPSEC_END
  ) {
    return { mapHeaderId, locationId: null, name: `Map ${mapGroup}:${mapNum}` };
  }
  return {
    mapHeaderId,
    locationId,
    name: resolveFireRedLocationName(locationId, profile),
  };
}

function reportDiag(ctx: DecodeContext | undefined, reason: DecodeDiagnostic["reason"]): void {
  if (!ctx?.onDiagnostic) return;
  ctx.onDiagnostic({
    source: ctx.source,
    ...(ctx.box !== undefined ? { box: ctx.box } : {}),
    ...(ctx.slot !== undefined ? { slot: ctx.slot } : {}),
    reason,
  });
}

export function decodeGen3StoredMon(
  raw: Uint8Array,
  profile?: FireRedRomProfile | null,
  diagCtx?: DecodeContext,
): DecodedPokemonSummary | "empty" | null {
  if (raw.length !== GEN3_STORED_MON_SIZE) {
    reportDiag(diagCtx, "bad_length");
    return null;
  }
  if (raw.every((b) => b === 0)) return "empty";

  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const pid = view.getUint32(0, true);
  const otId = view.getUint32(4, true);
  const languageId = raw[0x12] ?? 0;
  const flags = raw[0x13] ?? 0;
  const checksum = view.getUint16(0x1c, true);

  // Sanity bits: 0 = isBadEgg, 1 = hasSpecies, 2 = isEgg. Reject bad eggs and unknown upper bits.
  if ((flags & ~0x07) !== 0 || (flags & 0x01) !== 0) {
    reportDiag(diagCtx, "bad_flags");
    return null;
  }
  if ((flags & 0x02) === 0) {
    if (pid === 0 && otId === 0 && checksum === 0) return "empty";
    reportDiag(diagCtx, "bad_flags");
    return null;
  }

  const plain = gen3Crypt(raw.subarray(0x20, GEN3_STORED_MON_SIZE), pid, otId);
  if (gen3Checksum(plain) !== checksum) {
    reportDiag(diagCtx, "bad_checksum");
    return null;
  }

  const selector = (pid >>> 0) % 24;
  const positions = GEN3_SUBSTRUCT_POSITIONS[selector];
  if (!positions) return null;

  const blockG = plain.subarray(positions[0] * 12, positions[0] * 12 + 12);
  const blockA = plain.subarray(positions[1] * 12, positions[1] * 12 + 12);
  const blockM = plain.subarray(positions[3] * 12, positions[3] * 12 + 12);

  const viewG = new DataView(blockG.buffer, blockG.byteOffset, blockG.byteLength);
  const viewA = new DataView(blockA.buffer, blockA.byteOffset, blockA.byteLength);
  const viewM = new DataView(blockM.buffer, blockM.byteOffset, blockM.byteLength);

  const internalSpeciesId = viewG.getUint16(0, true);
  const speciesId = mapGen3InternalSpeciesToNational(internalSpeciesId, profile);
  if (speciesId === 0) {
    reportDiag(diagCtx, "bad_fields");
    return null;
  }

  const heldItemId = viewG.getUint16(2, true);
  const exp = viewG.getUint32(4, true);
  if (heldItemId > FIRERED_MAX_ITEM || !VALID_GEN3_LANGUAGES.has(languageId) || exp > 1_640_000) {
    reportDiag(diagCtx, "bad_fields");
    return null;
  }

  for (let i = 0; i < 4; i++) {
    const moveId = viewA.getUint16(i * 2, true);
    if (moveId > FIRERED_MAX_MOVE) {
      reportDiag(diagCtx, "bad_fields");
      return null;
    }
  }

  const metLocationId = blockM[1] ?? 0;
  const originsInfo = viewM.getUint16(2, true);
  const metLevel = originsInfo & 0x7f;
  const originGameId = (originsInfo >>> 7) & 0x0f;
  if (metLevel > 100) {
    reportDiag(diagCtx, "bad_fields");
    return null;
  }

  const ivWord = viewM.getUint32(4, true);
  const isEgg = (flags & 0x04) !== 0 || (ivWord & 0x40000000) !== 0;
  const abilitySlot = (ivWord & 0x80000000) !== 0 ? 1 : 0;

  const nickDecoded = decodeGen3String(raw.subarray(0x08, 0x12), languageId);
  const otDecoded = decodeGen3String(raw.subarray(0x14, 0x1b), languageId);
  if (nickDecoded.hasUnknown || otDecoded.hasUnknown) {
    reportDiag(diagCtx, "bad_text");
    return null;
  }

  const speciesName = profile?.speciesNames[speciesId] || `Species #${speciesId}`;
  const nickname = nickDecoded.text;
  const isNicknamed =
    !isEgg &&
    nickname.length > 0 &&
    speciesName.length > 0 &&
    nickname.toUpperCase() !== speciesName.toUpperCase();
  const displayName = isEgg ? "Ei" : nickname.length > 0 ? nickname : speciesName;

  const abilityPair = profile?.speciesAbilities[speciesId];
  const abilityId = abilityPair
    ? abilitySlot === 1 && abilityPair[1] > 0
      ? abilityPair[1]
      : abilityPair[0]
    : 0;
  const abilityName = abilityId > 0 ? (profile?.abilities[abilityId] ?? null) : null;

  const pidHex = pid.toString(16).padStart(8, "0");
  const otIdHex = otId.toString(16).padStart(8, "0");
  const identityKey = `${pidHex}:${otIdHex}`;
  const instanceKey = `${identityKey}:${speciesId === SHEDINJA_SPECIES_ID ? "shedinja" : "std"}`;

  const form =
    speciesId === 201
      ? ((((pid >>> 24) & 3) << 6) |
          (((pid >>> 16) & 3) << 4) |
          (((pid >>> 8) & 3) << 2) |
          (pid & 3)) %
        28
      : 0;
  const metLocationName = resolveFireRedLocationName(metLocationId, profile);

  return {
    identityKey,
    instanceKey,
    pid,
    otId,
    speciesId,
    speciesName,
    nickname,
    displayName,
    isNicknamed,
    isEgg,
    isShiny: isGen3Shiny(pid, otId),
    gender: resolveGen3Gender(pid, speciesId, profile),
    form,
    abilityId,
    abilityName,
    heldItemId,
    heldItemName: heldItemId > 0 ? (profile?.items[heldItemId] ?? null) : null,
    metLocationId,
    metLocationName,
    eggLocationId: isEgg ? metLocationId : 0,
    eggLocationName: isEgg ? metLocationName : null,
    metLevel,
    originGameId,
  };
}

export function decodeGen3PartyMon(
  raw: Uint8Array,
  slot: number,
  profile?: FireRedRomProfile | null,
  diagCtx?: DecodeContext,
): DecodedPartyPokemon | null {
  if (raw.length !== GEN3_PARTY_MON_SIZE) {
    reportDiag(diagCtx, "bad_length");
    return null;
  }
  const stored = decodeGen3StoredMon(raw.subarray(0, GEN3_STORED_MON_SIZE), profile, diagCtx);
  if (!stored || stored === "empty") {
    if (stored === "empty") reportDiag(diagCtx, "bad_fields");
    return null;
  }

  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const statusRaw = view.getUint32(0x50, true);
  const level = raw[0x54] ?? 0;
  const hp = view.getUint16(0x56, true);
  const maxHp = view.getUint16(0x58, true);

  // Bits 8..11 of Gen III status1 store the in-battle Toxic turn counter.
  if (
    level < 1 ||
    level > 100 ||
    maxHp < 1 ||
    maxHp > 999 ||
    hp > maxHp ||
    (statusRaw & ~0x0fff) !== 0
  ) {
    reportDiag(diagCtx, "bad_tail");
    return null;
  }

  return {
    ...stored,
    slot,
    level,
    hp,
    maxHp,
    statusRaw: statusRaw & 0xff,
    statusConditions: decodeGen3StatusConditions(statusRaw),
  };
}

export function decodeGen3PartyBuffer(
  buf: Uint8Array,
  count: number,
  profile?: FireRedRomProfile | null,
  options?: {
    readonly diagSource?: DecodeDiagnosticSource;
    readonly onDiagnostic?: ((diag: DecodeDiagnostic) => void) | undefined;
    readonly scanOccupiedSlots?: boolean;
  },
): readonly DecodedPartyPokemon[] | null {
  const source = options?.diagSource ?? "save_party";
  if (buf.length < GEN3_PARTY_BUFFER_SIZE) {
    reportDiag({ source, onDiagnostic: options?.onDiagnostic }, "bad_length");
    return null;
  }

  const party: DecodedPartyPokemon[] = [];
  if (options?.scanOccupiedSlots) {
    // FireRed can leave gEnemyPartyCount stale across battles/trades; scan all 6 slots by actual occupancy.
    for (let i = 0; i < 6; i++) {
      const slice = buf.subarray(i * GEN3_PARTY_MON_SIZE, (i + 1) * GEN3_PARTY_MON_SIZE);
      const boxPart = slice.subarray(0, GEN3_STORED_MON_SIZE);
      if (boxPart.every((b) => b === 0)) continue;
      const boxView = new DataView(boxPart.buffer, boxPart.byteOffset, boxPart.byteLength);
      const flags = boxPart[0x13] ?? 0;
      if (
        (flags & 0x02) === 0 &&
        boxView.getUint32(0, true) === 0 &&
        boxView.getUint32(4, true) === 0 &&
        boxView.getUint16(0x1c, true) === 0
      ) {
        continue;
      }
      const mon = decodeGen3PartyMon(
        slice,
        i,
        profile,
        options.onDiagnostic ? { source, slot: i, onDiagnostic: options.onDiagnostic } : undefined,
      );
      if (!mon) return null;
      party.push(mon);
    }
    return party;
  }

  if (!Number.isInteger(count) || count < 0 || count > 6) {
    reportDiag({ source, onDiagnostic: options?.onDiagnostic }, "bad_header");
    return null;
  }

  for (let i = 0; i < count; i++) {
    const start = i * GEN3_PARTY_MON_SIZE;
    const mon = decodeGen3PartyMon(
      buf.subarray(start, start + GEN3_PARTY_MON_SIZE),
      i,
      profile,
      options?.onDiagnostic ? { source, slot: i, onDiagnostic: options.onDiagnostic } : undefined,
    );
    if (!mon) return null;
    party.push(mon);
  }
  return party;
}

export function decodeGen3PcBox(
  boxBytes: Uint8Array,
  boxIndex: number,
  boxName: string,
  profile?: FireRedRomProfile | null,
  onDiagnostic?: (diag: DecodeDiagnostic) => void,
): readonly DecodedBoxPokemon[] | null {
  if (boxBytes.length !== GEN3_PC_BOX_BYTES) {
    reportDiag({ source: "pc_box", box: boxIndex, onDiagnostic }, "bad_length");
    return null;
  }
  const mons: DecodedBoxPokemon[] = [];
  for (let slot = 0; slot < GEN3_PC_BOX_SLOTS; slot++) {
    const start = slot * GEN3_STORED_MON_SIZE;
    const decoded = decodeGen3StoredMon(
      boxBytes.subarray(start, start + GEN3_STORED_MON_SIZE),
      profile,
      onDiagnostic ? { source: "pc_box", box: boxIndex, slot, onDiagnostic } : undefined,
    );
    if (decoded === "empty") continue;
    if (!decoded) return null;
    mons.push({
      ...decoded,
      box: boxIndex,
      boxName,
      slot,
    });
  }
  return mons;
}

export function decodeGen3BoxNames(raw: Uint8Array): readonly string[] | null {
  if (raw.length !== GEN3_PC_BOX_NAMES_BYTES) return null;
  const names: string[] = [];
  for (let i = 0; i < GEN3_PC_BOX_COUNT; i++) {
    const decoded = decodeGen3String(
      raw.subarray(i * GEN3_PC_BOX_NAME_BYTES, (i + 1) * GEN3_PC_BOX_NAME_BYTES),
    );
    if (decoded.hasUnknown) return null;
    names.push(decoded.text || `BOX ${i + 1}`);
  }
  return names;
}

// FRLG BATTLE_TYPE_* flags from pret/pokefirered include/constants/battle.h.
const BTYPE_DOUBLE = 0x00000001;
const BTYPE_LINK = 0x00000002;
const BTYPE_TRAINER = 0x00000008;
const BTYPE_MULTI = 0x00000040;
const BTYPE_SAFARI = 0x00000080;
const BTYPE_BATTLE_TOWER = 0x00000100;
const BTYPE_OLD_MAN_TUTORIAL = 0x00000200;
const BTYPE_ROAMER = 0x00000400;
const BTYPE_EREADER_TRAINER = 0x00000800;
const BTYPE_LEGENDARY = 0x00002000;
const BTYPE_GHOST = 0x00008000;
const BTYPE_POKE_DUDE = 0x00010000;
const BTYPE_WILD_SCRIPTED = 0x00020000;
const BTYPE_LEGENDARY_FRLG = 0x00040000;
const BTYPE_TRAINER_TOWER = 0x00080000;

export function classifyFireRedBattleKind(battleType: number): BattleKind {
  // Uncatchable Pokémon Tower Ghost / Marowak sets BTYPE_GHOST (and sometimes BTYPE_LEGENDARY).
  if (
    (battleType &
      (BTYPE_LINK |
        BTYPE_BATTLE_TOWER |
        BTYPE_EREADER_TRAINER |
        BTYPE_TRAINER_TOWER |
        BTYPE_GHOST)) !==
    0
  ) {
    return "unsupported";
  }
  if ((battleType & (BTYPE_OLD_MAN_TUTORIAL | BTYPE_POKE_DUDE)) !== 0) {
    return "tutorial";
  }
  if ((battleType & BTYPE_TRAINER) !== 0) {
    return "trainer";
  }
  if ((battleType & BTYPE_ROAMER) !== 0) {
    return "roaming";
  }
  if ((battleType & BTYPE_SAFARI) !== 0) {
    return "safari";
  }
  if ((battleType & (BTYPE_LEGENDARY | BTYPE_WILD_SCRIPTED | BTYPE_LEGENDARY_FRLG)) !== 0) {
    return "static";
  }
  return "wild";
}

export function mapFireRedBattleOutcome(rawCode: number): BattleOutcome {
  // Strip bit 7 (B_OUTCOME_LINK_RAN) before switching on base outcome codes 1..10.
  const code = rawCode & 0x7f;
  switch (code) {
    case 0:
      return "in_progress";
    case 1:
      return "win";
    case 2:
      return "lose";
    case 3:
      return "draw";
    case 4:
    case 5:
    case 8:
    case 9:
      return "fled";
    case 6:
    case 10:
      return "enemy_fled";
    case 7:
      return "captured";
    default:
      return "unknown";
  }
}

function countSetBits8(mask: number): number {
  let n = mask & 0xff;
  let count = 0;
  while (n !== 0) {
    count += n & 1;
    n >>>= 1;
  }
  return count;
}

export class FireRedLiveAssembler implements LiveStateAssembler {
  readonly #profile: FireRedRomProfile | null;
  readonly #traceObserver: LiveAssemblerTraceObserver | null;
  #epoch = -1;
  #lastRamSeq = 0;
  #lastPcSeq = 0;
  #boxNames: readonly string[] = Array.from(
    { length: GEN3_PC_BOX_COUNT },
    (_, i) => `BOX ${i + 1}`,
  );
  #boxes: (readonly DecodedBoxPokemon[] | null)[] = Array.from(
    { length: GEN3_PC_BOX_COUNT },
    () => null,
  );
  #currentBox: number | null = null;
  #lastConfirmedParty: readonly DecodedPartyPokemon[] = [];
  #unsettledPartyCount = 0;
  #unsettledPartySinceMs: number | null = null;
  #lastBattleInstanceId: number | null = null;
  #latchedOutcomeCode = 0;
  #lastActiveEnemyIndices: readonly number[] = [];
  #seenEnemyIndices = new Set<number>();
  #latchedTrainerItemsUsed = 0;
  #battleStartBagConsumableCount: number | null = null;
  #latchedPlayerItemsUsed = 0;
  #lastState: LiveGameState | null = null;

  constructor(
    profile: FireRedRomProfile | null = null,
    traceObserver: LiveAssemblerTraceObserver | null = null,
  ) {
    this.#profile = profile;
    this.#traceObserver = traceObserver;
  }

  get state(): LiveGameState | null {
    return this.#lastState;
  }

  #resetForEpoch(epoch: number): void {
    this.#epoch = epoch;
    this.#lastRamSeq = 0;
    this.#lastPcSeq = 0;
    this.#boxNames = Array.from({ length: GEN3_PC_BOX_COUNT }, (_, i) => `BOX ${i + 1}`);
    this.#boxes = Array.from({ length: GEN3_PC_BOX_COUNT }, () => null);
    this.#currentBox = null;
    this.#lastConfirmedParty = [];
    this.#unsettledPartyCount = 0;
    this.#unsettledPartySinceMs = null;
    this.#lastBattleInstanceId = null;
    this.#latchedOutcomeCode = 0;
    this.#lastActiveEnemyIndices = [];
    this.#seenEnemyIndices.clear();
    this.#latchedTrainerItemsUsed = 0;
    this.#battleStartBagConsumableCount = null;
    this.#latchedPlayerItemsUsed = 0;
    this.#lastState = null;
  }

  #flattenBoxed(): readonly DecodedBoxPokemon[] {
    const all: DecodedBoxPokemon[] = [];
    for (let boxIdx = 0; boxIdx < this.#boxes.length; boxIdx++) {
      const box = this.#boxes[boxIdx];
      if (!box) continue;
      const boxName = this.#boxNames[boxIdx] ?? `BOX ${boxIdx + 1}`;
      for (const mon of box) {
        all.push(mon.boxName === boxName ? mon : { ...mon, boxName });
      }
    }
    return all;
  }

  applyPcBoxesDelta(
    delta: BizHawkPcBoxesDelta,
    nowMs = Date.now(),
  ): { readonly state: LiveGameState | null; readonly needsResync: boolean } {
    if (delta.profile !== "bprd_rev0") {
      return { state: this.#lastState, needsResync: false };
    }
    if (delta.epoch < this.#epoch) {
      this.#traceObserver?.onPcDecision?.(
        delta,
        {
          outcome: "stale_epoch",
          appliedBoxes: [],
          retainedBoxes: [],
          needsResync: false,
          diagnostics: [],
        },
        nowMs,
      );
      return { state: this.#lastState, needsResync: false };
    }
    if (delta.epoch > this.#epoch) {
      this.#resetForEpoch(delta.epoch);
    } else if (delta.seq <= this.#lastPcSeq) {
      this.#traceObserver?.onPcDecision?.(
        delta,
        {
          outcome: "stale_seq",
          appliedBoxes: [],
          retainedBoxes: [],
          needsResync: false,
          diagnostics: [],
        },
        nowMs,
      );
      return { state: this.#lastState, needsResync: false };
    }
    this.#lastPcSeq = delta.seq;

    const diagnostics: DecodeDiagnostic[] | null = this.#traceObserver ? [] : null;
    const onDiagnostic = diagnostics
      ? (diag: DecodeDiagnostic) => {
          diagnostics.push(diag);
        }
      : undefined;

    let nextBoxNames = this.#boxNames;
    if (delta.boxNamesB64) {
      const decodedNames = decodeGen3BoxNames(Buffer.from(delta.boxNamesB64, "base64"));
      if (decodedNames) {
        nextBoxNames = decodedNames;
      } else {
        onDiagnostic?.({ source: "pc_box_names", reason: "bad_text" });
      }
    }

    const stagedBoxes: (readonly DecodedBoxPokemon[] | null)[] = delta.full
      ? Array.from({ length: GEN3_PC_BOX_COUNT }, () => null)
      : [...this.#boxes];
    const appliedBoxes: number[] | null = this.#traceObserver ? [] : null;
    const retainedBoxes: number[] | null = this.#traceObserver ? [] : null;
    let hadInvalidBox = false;
    for (const entry of delta.boxes) {
      if (entry.index < 0 || entry.index >= GEN3_PC_BOX_COUNT) continue;
      const boxName = nextBoxNames[entry.index] ?? `BOX ${entry.index + 1}`;
      const decoded = decodeGen3PcBox(
        Buffer.from(entry.dataB64, "base64"),
        entry.index,
        boxName,
        this.#profile,
        onDiagnostic,
      );
      if (decoded) {
        stagedBoxes[entry.index] = decoded;
        appliedBoxes?.push(entry.index);
      } else {
        stagedBoxes[entry.index] = this.#boxes[entry.index] ?? null;
        retainedBoxes?.push(entry.index);
        hadInvalidBox = true;
      }
    }

    this.#boxNames = nextBoxNames;
    this.#boxes = stagedBoxes;
    this.#currentBox =
      delta.currentBox >= 0 && delta.currentBox < GEN3_PC_BOX_COUNT ? delta.currentBox : null;

    this.#traceObserver?.onPcDecision?.(
      delta,
      {
        outcome: "accepted",
        appliedBoxes: appliedBoxes ?? [],
        retainedBoxes: retainedBoxes ?? [],
        needsResync: hadInvalidBox,
        diagnostics: diagnostics ?? [],
      },
      nowMs,
    );

    if (!this.#lastState) {
      return { state: null, needsResync: hadInvalidBox };
    }

    const boxedPokemon = this.#flattenBoxed();
    this.#lastState = {
      ...this.#lastState,
      seq: Math.max(this.#lastState.seq, delta.seq),
      frame: Math.max(this.#lastState.frame, delta.frame),
      updatedAtMs: nowMs,
      currentBox: this.#currentBox,
      boxedCount: boxedPokemon.length,
      boxedPokemon,
      warning: hadInvalidBox
        ? "A PC box was read mid-update; requesting fresh PC sync."
        : this.#lastState.warning,
    };
    return { state: this.#lastState, needsResync: hadInvalidBox };
  }

  applyRamSnapshot(snap: BizHawkRamSnapshot, nowMs = Date.now()): LiveGameState | null {
    if (snap.profile !== "bprd_rev0") {
      return this.#lastState;
    }
    return this.#applyBprdSnapshot(snap, nowMs);
  }

  #applyBprdSnapshot(snap: BizHawkBprdRamSnapshot, nowMs: number): LiveGameState | null {
    if (snap.epoch < this.#epoch) {
      this.#traceObserver?.onRamDecision?.(
        snap,
        {
          outcome: "stale_epoch",
          scene: this.#lastState?.scene ?? null,
          usedBattleParty: false,
          retainedSavedParty: false,
          effectiveBattleOutcomeCode: null,
          diagnostics: [],
        },
        nowMs,
      );
      return this.#lastState;
    }
    if (snap.epoch > this.#epoch) {
      this.#resetForEpoch(snap.epoch);
    } else if (snap.seq <= this.#lastRamSeq) {
      this.#traceObserver?.onRamDecision?.(
        snap,
        {
          outcome: "stale_seq",
          scene: this.#lastState?.scene ?? null,
          usedBattleParty: false,
          retainedSavedParty: false,
          effectiveBattleOutcomeCode: null,
          diagnostics: [],
        },
        nowMs,
      );
      return this.#lastState;
    }
    this.#lastRamSeq = snap.seq;

    const diagnostics: DecodeDiagnostic[] = [];
    const onDiagnostic = this.#traceObserver
      ? (diag: DecodeDiagnostic) => {
          diagnostics.push(diag);
        }
      : undefined;

    let battleState: LiveBattleState | null = null;
    let isTutorialBattle = false;

    if (snap.saveValid && snap.fieldActive && snap.battle) {
      const b = snap.battle;
      const kind = classifyFireRedBattleKind(b.battleType);
      isTutorialBattle = kind === "tutorial";
      const rawOutcome = b.outcome & 0x7f;

      if (this.#lastBattleInstanceId !== b.battleInstanceId) {
        this.#lastBattleInstanceId = b.battleInstanceId;
        this.#latchedOutcomeCode = 0;
        this.#lastActiveEnemyIndices = [];
        this.#seenEnemyIndices.clear();
        this.#latchedTrainerItemsUsed = 0;
        this.#battleStartBagConsumableCount = null;
        this.#latchedPlayerItemsUsed = 0;
      }

      const effectiveRaw = rawOutcome !== 0 ? rawOutcome : this.#latchedOutcomeCode;
      if (effectiveRaw !== 0) {
        this.#latchedOutcomeCode = effectiveRaw;
      }

      const enemies: DecodedPartyPokemon[] = [];
      if (b.enemyPartyB64) {
        const decodedEnemies = decodeGen3PartyBuffer(
          Buffer.from(b.enemyPartyB64, "base64"),
          b.enemyPartyCount,
          this.#profile,
          {
            diagSource: "battle_enemy",
            onDiagnostic,
            scanOccupiedSlots: true,
          },
        );
        if (decodedEnemies) {
          enemies.push(...decodedEnemies);
        }
      }

      const enemyIndexByPartySlot = new Map<number, number>();
      for (let i = 0; i < enemies.length; i++) {
        const mon = enemies[i];
        if (mon) enemyIndexByPartySlot.set(mon.slot, i);
      }

      const isDouble = (b.battleType & BTYPE_DOUBLE) !== 0;
      const isPartner = (b.battleType & BTYPE_MULTI) !== 0;
      let activeEnemyIndices: number[] = [];
      if (b.activeSlots && b.activeSlots.length >= 2) {
        const e0Slot = b.activeSlots[1] ?? 6;
        const e0Idx = enemyIndexByPartySlot.get(e0Slot);
        if (e0Idx !== undefined) activeEnemyIndices.push(e0Idx);
        if (isDouble && b.activeSlots.length >= 4) {
          const e1Slot = b.activeSlots[3] ?? 6;
          const e1Idx = enemyIndexByPartySlot.get(e1Slot);
          if (e1Idx !== undefined && !activeEnemyIndices.includes(e1Idx)) {
            activeEnemyIndices.push(e1Idx);
          }
        }
        this.#lastActiveEnemyIndices = activeEnemyIndices;
      } else if (this.#lastActiveEnemyIndices.length > 0) {
        activeEnemyIndices = this.#lastActiveEnemyIndices.filter((idx) => idx < enemies.length);
      }

      for (const idx of activeEnemyIndices) {
        if (idx < enemies.length) {
          this.#seenEnemyIndices.add(idx);
        }
      }
      for (let i = 0; i < enemies.length; i++) {
        const mon = enemies[i];
        if (mon && (mon.hp < mon.maxHp || mon.statusRaw !== 0)) {
          this.#seenEnemyIndices.add(i);
        }
      }
      const seenEnemyIndices = [...this.#seenEnemyIndices]
        .filter((idx) => idx < enemies.length)
        .toSorted((a, bIdx) => a - bIdx);

      if (kind === "trainer") {
        if (
          b.trainerItemsUsed !== null &&
          b.trainerItemsUsed !== undefined &&
          b.trainerItemsUsed >= 0
        ) {
          this.#latchedTrainerItemsUsed = Math.max(
            this.#latchedTrainerItemsUsed,
            b.trainerItemsUsed,
          );
        }
        if (
          b.playerBagConsumableCount !== null &&
          b.playerBagConsumableCount !== undefined &&
          b.playerBagConsumableCount >= 0
        ) {
          if (this.#battleStartBagConsumableCount === null) {
            this.#battleStartBagConsumableCount = b.playerBagConsumableCount;
          } else if (b.playerBagConsumableCount < this.#battleStartBagConsumableCount) {
            this.#latchedPlayerItemsUsed = Math.max(
              this.#latchedPlayerItemsUsed,
              this.#battleStartBagConsumableCount - b.playerBagConsumableCount,
            );
          }
        }
      }

      const battleLoc = resolveFireRedMapLocation(b.mapGroup, b.mapNum, this.#profile);
      battleState = {
        dtoAddr: b.battleInstanceId,
        kind,
        isDouble,
        isPartner,
        inLiveLoop: b.inLiveLoop,
        battleType: b.battleType,
        outcome: mapFireRedBattleOutcome(effectiveRaw),
        rawOutcomeCode: effectiveRaw,
        mapHeaderId: battleLoc.mapHeaderId,
        locationId: battleLoc.locationId,
        locationName: battleLoc.name,
        caughtBattlerIdx: b.caughtBattlerIdx,
        activeSlots: b.activeSlots,
        enemies,
        activeEnemyIndices,
        seenEnemyIndices,
        ...(b.trainerId !== undefined ? { trainerId: b.trainerId } : {}),
        ...(kind === "trainer"
          ? {
              trainerItemsUsed: this.#latchedTrainerItemsUsed,
              playerItemsUsed: this.#latchedPlayerItemsUsed,
            }
          : {}),
      };
    } else {
      this.#lastBattleInstanceId = null;
      this.#latchedOutcomeCode = 0;
      this.#lastActiveEnemyIndices = [];
      this.#seenEnemyIndices.clear();
      this.#latchedTrainerItemsUsed = 0;
      this.#battleStartBagConsumableCount = null;
      this.#latchedPlayerItemsUsed = 0;
    }

    let warning: string | null = null;
    let retainedSavedParty = false;
    let party = this.#lastConfirmedParty;
    if (!snap.saveValid || !snap.fieldActive) {
      party = [];
      this.#lastConfirmedParty = [];
      this.#unsettledPartyCount = 0;
      this.#unsettledPartySinceMs = null;
    } else if (isTutorialBattle) {
      // Poké Dude (Teachy TV) temporarily swaps gPlayerParty with simulated Pokémon; preserve real party.
      party = this.#lastConfirmedParty;
    } else if (snap.partyB64) {
      const decodedParty = decodeGen3PartyBuffer(
        Buffer.from(snap.partyB64, "base64"),
        snap.partyCount,
        this.#profile,
        { diagSource: "save_party", onDiagnostic },
      );
      if (decodedParty) {
        party = decodedParty;
        this.#lastConfirmedParty = decodedParty;
        this.#unsettledPartyCount = 0;
        this.#unsettledPartySinceMs = null;
      } else {
        retainedSavedParty = true;
        this.#unsettledPartyCount += 1;
        this.#unsettledPartySinceMs ??= nowMs;
        if (this.#unsettledPartyCount >= 5 && nowMs - this.#unsettledPartySinceMs >= 1500) {
          warning = "Party memory was unsettled; showing last confirmed party.";
        }
      }
    }

    const scene: LiveGameScene = !snap.saveValid
      ? "booting"
      : !snap.fieldActive
        ? "title"
        : battleState
          ? "battle"
          : "overworld";

    const location =
      snap.saveValid && snap.location
        ? (() => {
            const resolved = resolveFireRedMapLocation(
              snap.location.mapGroup,
              snap.location.mapNum,
              this.#profile,
            );
            return {
              mapHeaderId: resolved.mapHeaderId,
              locationId: resolved.locationId,
              name: resolved.name,
              settled: snap.fieldActive && snap.inOverworld,
            };
          })()
        : null;

    const trainer =
      snap.saveValid && snap.trainer
        ? {
            tid: snap.trainer.tid,
            sid: snap.trainer.sid,
            badges: snap.trainer.badges,
            badgeCount: countSetBits8(snap.trainer.badges),
            ...(snap.trainer.bossProgressMask !== undefined
              ? { bossProgressMask: snap.trainer.bossProgressMask }
              : {}),
          }
        : null;

    const boxedPokemon = this.#flattenBoxed();
    const state: LiveGameState = {
      profile: "bprd_rev0",
      epoch: snap.epoch,
      seq: snap.seq,
      frame: snap.frame,
      updatedAtMs: nowMs,
      scene,
      trainer,
      location,
      hasPokeballs: snap.hasPokeballs ?? null,
      party,
      boxedCount: boxedPokemon.length,
      currentBox: this.#currentBox,
      boxedPokemon,
      battle: battleState,
      ...(snap.e4HealingItemCount !== undefined
        ? { e4HealingItemCount: snap.e4HealingItemCount }
        : {}),
      ...(snap.repelSteps !== undefined ? { repelSteps: snap.repelSteps } : {}),
      warning,
    };
    this.#lastState = state;
    this.#traceObserver?.onRamDecision?.(
      snap,
      {
        outcome: "accepted",
        scene,
        usedBattleParty: false,
        retainedSavedParty,
        effectiveBattleOutcomeCode: battleState ? battleState.rawOutcomeCode : null,
        diagnostics,
      },
      nowMs,
    );
    return state;
  }
}
