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
  BizHawkEmeraldRamSnapshot,
  BizHawkFrlgRamSnapshot,
  BizHawkPcBoxesDelta,
  BizHawkRamSnapshot,
} from "../bridge-contracts.ts";
import type {
  LiveAssemblerTraceObserver,
  LiveStateAssembler,
  RomBossMilestoneSpec,
} from "../game-contracts.ts";
import {
  reportDecodeDiagnostic,
  type DecodeContext,
  type DecodeDiagnostic,
  type DecodeDiagnosticSource,
} from "../live/diagnostics.ts";
import { PcBoxCache, mergePcBoxesIntoLiveState } from "../live/pc-box-cache.ts";
import { BattleItemCounter } from "../live/battle-items.ts";
import { assembleLiveTrainer } from "../live/trainer.ts";
import { SnapshotStreamGuard } from "../live/stream-guard.ts";
import { decodeGen3String } from "./charmap.ts";
import {
  EMERALD_MAX_ITEM,
  isEmeraldTrackableMapsec,
  type EmeraldRomProfile,
} from "./emerald-profile.ts";
import {
  FRLG_MAPSEC_END,
  FRLG_MAPSEC_START,
  FRLG_MAX_ITEM,
  type FrlgRomProfile,
} from "./frlg-profile.ts";
import { EMERALD_BOSS_MILESTONES, FRLG_BOSS_MILESTONES } from "./progression.ts";
import {
  GEN3_MAX_INTERNAL_SPECIES,
  GEN3_MAX_MOVE,
  GEN3_MAX_NATIONAL_SPECIES,
  type Gen3RomProfile,
} from "./rom-profile.ts";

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
  profile?: Gen3RomProfile | null,
): number {
  if (internalSpeciesId < 1 || internalSpeciesId > GEN3_MAX_INTERNAL_SPECIES) {
    return 0;
  }
  if (profile && profile.internalToNationalSpecies.length > internalSpeciesId) {
    const mapped = profile.internalToNationalSpecies[internalSpeciesId] ?? 0;
    return mapped >= 1 && mapped <= GEN3_MAX_NATIONAL_SPECIES ? mapped : 0;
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
  profile?: Gen3RomProfile | null,
): number {
  if (
    !Number.isInteger(nationalSpeciesId) ||
    nationalSpeciesId < 1 ||
    nationalSpeciesId > GEN3_MAX_NATIONAL_SPECIES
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
  profile?: Gen3RomProfile | null,
): PokemonGender {
  const ratio = profile?.speciesGenderRatios[speciesId];
  if (ratio === undefined) return null;
  if (ratio === 0x00) return "male";
  if (ratio === 0xfe) return "female";
  if (ratio === 0xff) return "genderless";
  return (pid & 0xff) < ratio ? "female" : "male";
}

function resolveGen3SpecialLocationName(locationId: number): string | null {
  if (locationId === 0xfd) return "Pokémon-Ei";
  if (locationId === 0xfe) return "Ingame-Tausch";
  if (locationId === 0xff) return "Schicksalhafte Begegnung";
  return null;
}

export function resolveFrlgLocationName(
  locationId: number,
  profile?: Gen3RomProfile | null,
): string {
  const special = resolveGen3SpecialLocationName(locationId);
  if (special) return special;
  if (profile && locationId >= FRLG_MAPSEC_START && locationId <= FRLG_MAPSEC_END) {
    const name = profile.locations[locationId];
    if (name) return name;
  }
  return `Location #${locationId}`;
}

export function resolveEmeraldLocationName(
  locationId: number,
  profile?: Gen3RomProfile | null,
): string {
  const special = resolveGen3SpecialLocationName(locationId);
  if (special) return special;
  if (profile && isEmeraldTrackableMapsec(locationId)) {
    const name = profile.locations[locationId];
    if (name) return name;
  }
  return `Location #${locationId}`;
}

export function encodeFrlgMapHeaderId(mapGroup: number, mapNum: number): number {
  return ((mapGroup & 0xff) << 8) | (mapNum & 0xff);
}

export function resolveFrlgMapLocation(
  mapGroup: number,
  mapNum: number,
  profile?: Gen3RomProfile | null,
): { readonly mapHeaderId: number; readonly locationId: number | null; readonly name: string } {
  const mapHeaderId = encodeFrlgMapHeaderId(mapGroup, mapNum);
  const locationId = profile?.mapLocations[mapHeaderId];
  if (locationId === undefined || locationId < FRLG_MAPSEC_START || locationId > FRLG_MAPSEC_END) {
    return { mapHeaderId, locationId: null, name: `Map ${mapGroup}:${mapNum}` };
  }
  return {
    mapHeaderId,
    locationId,
    name: resolveFrlgLocationName(locationId, profile),
  };
}

export function resolveEmeraldMapLocation(
  mapGroup: number,
  mapNum: number,
  profile?: Gen3RomProfile | null,
): { readonly mapHeaderId: number; readonly locationId: number | null; readonly name: string } {
  const mapHeaderId = encodeFrlgMapHeaderId(mapGroup, mapNum);
  const locationId = profile?.mapLocations[mapHeaderId];
  if (locationId === undefined || !isEmeraldTrackableMapsec(locationId)) {
    return { mapHeaderId, locationId: null, name: `Map ${mapGroup}:${mapNum}` };
  }
  return {
    mapHeaderId,
    locationId,
    name: resolveEmeraldLocationName(locationId, profile),
  };
}

function reportDiag(ctx: DecodeContext | undefined, reason: DecodeDiagnostic["reason"]): void {
  reportDecodeDiagnostic(ctx, reason);
}

export function decodeGen3StoredMon(
  raw: Uint8Array,
  profile?: Gen3RomProfile | null,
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
  const maxItemId = profile?.profileId === "bped_rev0" ? EMERALD_MAX_ITEM : FRLG_MAX_ITEM;
  if (heldItemId > maxItemId || !VALID_GEN3_LANGUAGES.has(languageId) || exp > 1_640_000) {
    reportDiag(diagCtx, "bad_fields");
    return null;
  }

  for (let i = 0; i < 4; i++) {
    const moveId = viewA.getUint16(i * 2, true);
    if (moveId > GEN3_MAX_MOVE) {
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
  const metLocationName =
    profile?.profileId === "bped_rev0"
      ? resolveEmeraldLocationName(metLocationId, profile)
      : resolveFrlgLocationName(metLocationId, profile);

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
  profile?: Gen3RomProfile | null,
  diagCtx?: DecodeContext,
): DecodedPartyPokemon | null {
  if (raw.length !== GEN3_PARTY_MON_SIZE) {
    reportDiag(diagCtx, "bad_length");
    return null;
  }
  const stored = decodeGen3StoredMon(raw.subarray(0, GEN3_STORED_MON_SIZE), profile, diagCtx);
  if (stored === null || stored === "empty") {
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
  profile?: Gen3RomProfile | null,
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
    // FRLG can leave gEnemyPartyCount stale across battles/trades; scan all 6 slots by actual occupancy.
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
  profile?: Gen3RomProfile | null,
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

export function classifyFrlgBattleKind(battleType: number): BattleKind {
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

// Emerald BATTLE_TYPE_* flags from pret/pokeemerald include/constants/battle.h.
const EM_BTYPE_KYOGRE_GROUDON = 0x00001000;
const EM_BTYPE_REGI = 0x00004000;
const EM_BTYPE_DOME = 0x00010000;
const EM_BTYPE_PALACE = 0x00020000;
const EM_BTYPE_ARENA = 0x00040000;
const EM_BTYPE_FACTORY = 0x00080000;
const EM_BTYPE_PIKE = 0x00100000;
const EM_BTYPE_PYRAMID = 0x00200000;
const EM_BTYPE_INGAME_PARTNER = 0x00400000;
const EM_BTYPE_TOWER_LINK_MULTI = 0x00800000;
const EM_BTYPE_RECORDED = 0x01000000;
const EM_BTYPE_RECORDED_LINK = 0x02000000;
const EM_BTYPE_TRAINER_HILL = 0x04000000;
const EM_BTYPE_SECRET_BASE = 0x08000000;
const EM_BTYPE_GROUDON = 0x10000000;
const EM_BTYPE_KYOGRE = 0x20000000;
const EM_BTYPE_RAYQUAZA = 0x40000000;

export function classifyEmeraldBattleKind(battleType: number): BattleKind {
  if (
    (battleType &
      (BTYPE_LINK |
        BTYPE_BATTLE_TOWER |
        BTYPE_EREADER_TRAINER |
        EM_BTYPE_DOME |
        EM_BTYPE_PALACE |
        EM_BTYPE_ARENA |
        EM_BTYPE_FACTORY |
        EM_BTYPE_PIKE |
        EM_BTYPE_PYRAMID |
        EM_BTYPE_TOWER_LINK_MULTI |
        EM_BTYPE_RECORDED |
        EM_BTYPE_RECORDED_LINK |
        EM_BTYPE_TRAINER_HILL |
        EM_BTYPE_SECRET_BASE)) !==
    0
  ) {
    return "unsupported";
  }
  if ((battleType & BTYPE_OLD_MAN_TUTORIAL) !== 0) {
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
  if (
    (battleType &
      (EM_BTYPE_KYOGRE_GROUDON |
        BTYPE_LEGENDARY |
        EM_BTYPE_REGI |
        EM_BTYPE_GROUDON |
        EM_BTYPE_KYOGRE |
        EM_BTYPE_RAYQUAZA)) !==
    0
  ) {
    return "static";
  }
  return "wild";
}

export function mapFrlgBattleOutcome(rawCode: number): BattleOutcome {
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

type Gen3RamSnapshot = BizHawkFrlgRamSnapshot | BizHawkEmeraldRamSnapshot;

interface Gen3LiveFamilyConfig {
  readonly classifyBattleKind: (battleType: number) => BattleKind;
  readonly isPartnerBattle: (battleType: number) => boolean;
  readonly hasIngamePartnerPartySlots: (battleType: number) => boolean;
  readonly resolveMapLocation: (
    mapGroup: number,
    mapNum: number,
    profile?: Gen3RomProfile | null,
  ) => { readonly mapHeaderId: number; readonly locationId: number | null; readonly name: string };
  readonly milestones: readonly RomBossMilestoneSpec[];
}

const FRLG_LIVE_FAMILY: Gen3LiveFamilyConfig = {
  classifyBattleKind: classifyFrlgBattleKind,
  isPartnerBattle: (battleType) => (battleType & BTYPE_MULTI) !== 0,
  hasIngamePartnerPartySlots: () => false,
  resolveMapLocation: resolveFrlgMapLocation,
  milestones: FRLG_BOSS_MILESTONES,
};

const EMERALD_LIVE_FAMILY: Gen3LiveFamilyConfig = {
  classifyBattleKind: classifyEmeraldBattleKind,
  isPartnerBattle: (battleType) => (battleType & (BTYPE_MULTI | EM_BTYPE_INGAME_PARTNER)) !== 0,
  hasIngamePartnerPartySlots: (battleType) => (battleType & EM_BTYPE_INGAME_PARTNER) !== 0,
  resolveMapLocation: resolveEmeraldMapLocation,
  milestones: EMERALD_BOSS_MILESTONES,
};

function isGen3RamSnapshot(snap: BizHawkRamSnapshot): snap is Gen3RamSnapshot {
  return (
    snap.profile === "bprd_rev0" || snap.profile === "bpgd_rev0" || snap.profile === "bped_rev0"
  );
}

class Gen3LiveAssembler implements LiveStateAssembler {
  readonly #profileId: Gen3RamSnapshot["profile"];
  readonly #profile: Gen3RomProfile | null;
  readonly #traceObserver: LiveAssemblerTraceObserver | null;
  readonly #family: Gen3LiveFamilyConfig;
  readonly #streamGuard = new SnapshotStreamGuard();
  readonly #pcBoxes: PcBoxCache;
  #lastConfirmedParty: readonly DecodedPartyPokemon[] = [];
  #unsettledPartyCount = 0;
  #unsettledPartySinceMs: number | null = null;
  #lastBattleInstanceId: number | null = null;
  #latchedOutcomeCode = 0;
  #lastActiveEnemyIndices: readonly number[] = [];
  #seenEnemyIndices = new Set<number>();
  readonly #items = new BattleItemCounter();
  #lastState: LiveGameState | null = null;

  constructor(
    profileId: Gen3RamSnapshot["profile"],
    profile: Gen3RomProfile | null,
    traceObserver: LiveAssemblerTraceObserver | null,
    family: Gen3LiveFamilyConfig,
  ) {
    this.#profileId = profileId;
    this.#profile = profile;
    this.#traceObserver = traceObserver;
    this.#family = family;
    this.#pcBoxes = new PcBoxCache({
      boxCount: GEN3_PC_BOX_COUNT,
      decodeBoxNames: (bytes, onDiagnostic) => {
        const names = decodeGen3BoxNames(bytes);
        if (!names) {
          onDiagnostic?.({ source: "pc_box_names", reason: "bad_text" });
        }
        return names;
      },
      decodeBox: (bytes, boxIndex, boxName, onDiagnostic) =>
        decodeGen3PcBox(bytes, boxIndex, boxName, this.#profile, onDiagnostic),
    });
  }

  get state(): LiveGameState | null {
    return this.#lastState;
  }

  #resetForEpoch(): void {
    this.#pcBoxes.reset();
    this.#lastConfirmedParty = [];
    this.#unsettledPartyCount = 0;
    this.#unsettledPartySinceMs = null;
    this.#lastBattleInstanceId = null;
    this.#latchedOutcomeCode = 0;
    this.#lastActiveEnemyIndices = [];
    this.#seenEnemyIndices.clear();
    this.#items.reset();
    this.#lastState = null;
  }

  applyPcBoxesDelta(
    delta: BizHawkPcBoxesDelta,
    nowMs = Date.now(),
  ): {
    readonly state: LiveGameState | null;
    readonly needsResync: boolean;
    readonly ignored?: boolean;
  } {
    if (delta.profile !== this.#profileId) {
      return { state: this.#lastState, needsResync: false, ignored: true };
    }
    const streamDecision = this.#streamGuard.accept("pc", delta.epoch, delta.seq);
    if (streamDecision.outcome !== "accepted") {
      this.#traceObserver?.onPcDecision?.(
        delta,
        {
          outcome: streamDecision.outcome,
          appliedBoxes: [],
          retainedBoxes: [],
          needsResync: false,
          diagnostics: [],
        },
        nowMs,
      );
      return { state: this.#lastState, needsResync: false, ignored: true };
    }
    if (streamDecision.epochChanged) {
      this.#resetForEpoch();
    }

    const diagnostics: DecodeDiagnostic[] | null = this.#traceObserver ? [] : null;
    const onDiagnostic = diagnostics
      ? (diag: DecodeDiagnostic) => {
          diagnostics.push(diag);
        }
      : undefined;

    const pcResult = this.#pcBoxes.applyDelta(delta, {
      collectBoxIndices: this.#traceObserver !== null,
      onDiagnostic,
    });

    this.#traceObserver?.onPcDecision?.(
      delta,
      {
        outcome: "accepted",
        appliedBoxes: pcResult.appliedBoxes,
        retainedBoxes: pcResult.retainedBoxes,
        needsResync: pcResult.needsResync,
        diagnostics: diagnostics ?? [],
      },
      nowMs,
    );

    if (!this.#lastState) {
      return { state: null, needsResync: pcResult.needsResync };
    }

    this.#lastState = mergePcBoxesIntoLiveState(
      this.#lastState,
      delta,
      this.#pcBoxes,
      pcResult,
      nowMs,
    );
    return { state: this.#lastState, needsResync: pcResult.needsResync };
  }

  applyRamSnapshot(snap: BizHawkRamSnapshot, nowMs = Date.now()): LiveGameState | null {
    if (!isGen3RamSnapshot(snap) || snap.profile !== this.#profileId) {
      return this.#lastState;
    }
    const streamDecision = this.#streamGuard.accept("ram", snap.epoch, snap.seq);
    if (streamDecision.outcome !== "accepted") {
      this.#traceObserver?.onRamDecision?.(
        snap,
        {
          outcome: streamDecision.outcome,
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
    if (streamDecision.epochChanged) {
      this.#resetForEpoch();
    }

    const diagnostics: DecodeDiagnostic[] = [];
    const onDiagnostic = this.#traceObserver
      ? (diag: DecodeDiagnostic) => {
          diagnostics.push(diag);
        }
      : undefined;

    let battleState: LiveBattleState | null = null;
    let isTutorialBattle = false;
    let isIngamePartnerBattle = false;

    if (snap.saveValid && snap.fieldActive && snap.battle) {
      const b = snap.battle;
      const kind = this.#family.classifyBattleKind(b.battleType);
      isTutorialBattle = kind === "tutorial";
      isIngamePartnerBattle = this.#family.hasIngamePartnerPartySlots(b.battleType);
      const rawOutcome = b.outcome & 0x7f;

      if (this.#lastBattleInstanceId !== b.battleInstanceId) {
        this.#lastBattleInstanceId = b.battleInstanceId;
        this.#latchedOutcomeCode = 0;
        this.#lastActiveEnemyIndices = [];
        this.#seenEnemyIndices.clear();
        this.#items.reset();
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
      const isPartner = this.#family.isPartnerBattle(b.battleType);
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

      const battleLoc = this.#family.resolveMapLocation(b.mapGroup, b.mapNum, this.#profile);
      const trainerId2 = "trainerId2" in b ? b.trainerId2 : undefined;
      battleState = {
        dtoAddr: b.battleInstanceId,
        kind,
        isDouble,
        isPartner,
        inLiveLoop: b.inLiveLoop,
        battleType: b.battleType,
        outcome: mapFrlgBattleOutcome(effectiveRaw),
        rawOutcomeCode: effectiveRaw,
        mapHeaderId: battleLoc.mapHeaderId,
        locationId: battleLoc.locationId,
        locationName: battleLoc.name,
        caughtBattlerIdx: b.caughtBattlerIdx,
        activeSlots: b.activeSlots,
        enemies,
        activeEnemyIndices,
        seenEnemyIndices,
        trainerId: b.trainerId,
        ...(trainerId2 !== undefined ? { trainerId2 } : {}),
        ...this.#items.observe(kind, b),
      };
    } else {
      this.#lastBattleInstanceId = null;
      this.#latchedOutcomeCode = 0;
      this.#lastActiveEnemyIndices = [];
      this.#seenEnemyIndices.clear();
      this.#items.reset();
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
      // Poké Dude (Teachy TV) and Wally tutorial temporarily swap gPlayerParty; preserve real party.
      party = this.#lastConfirmedParty;
    } else if (snap.partyB64) {
      const decodedParty = decodeGen3PartyBuffer(
        Buffer.from(snap.partyB64, "base64"),
        snap.partyCount,
        this.#profile,
        { diagSource: "save_party", onDiagnostic },
      );
      if (decodedParty) {
        // In Emerald NPC partner multi-battles (e.g. Steven at Mossdeep), slots 3..5 belong to the partner.
        const playerParty = isIngamePartnerBattle
          ? decodedParty.filter((mon) => mon.slot < 3)
          : decodedParty;
        party = playerParty;
        this.#lastConfirmedParty = playerParty;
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
            const resolved = this.#family.resolveMapLocation(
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

    const boxedPokemon = this.#pcBoxes.flatten();
    const state: LiveGameState = {
      profile: snap.profile,
      epoch: snap.epoch,
      seq: snap.seq,
      frame: snap.frame,
      updatedAtMs: nowMs,
      scene,
      trainer: assembleLiveTrainer(snap, scene, this.#lastState, this.#family.milestones),
      location,
      hasPokeballs: snap.hasPokeballs,
      party,
      boxedCount: boxedPokemon.length,
      currentBox: this.#pcBoxes.currentBox,
      boxedPokemon,
      battle: battleState,
      e4HealingItemCount: snap.e4HealingItemCount,
      repelSteps: snap.repelSteps,
      warning,
      partyUnsettled: warning !== null,
      pcUnsettled: this.#pcBoxes.hasUnsettledState,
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

export class FrlgLiveAssembler extends Gen3LiveAssembler {
  constructor(
    profileId: FrlgRomProfile["profileId"],
    profile: FrlgRomProfile | null = null,
    traceObserver: LiveAssemblerTraceObserver | null = null,
  ) {
    super(profileId, profile, traceObserver, FRLG_LIVE_FAMILY);
  }
}

export class EmeraldLiveAssembler extends Gen3LiveAssembler {
  constructor(
    profileId: EmeraldRomProfile["profileId"] = "bped_rev0",
    profile: EmeraldRomProfile | null = null,
    traceObserver: LiveAssemblerTraceObserver | null = null,
  ) {
    super(profileId, profile, traceObserver, EMERALD_LIVE_FAMILY);
  }
}
