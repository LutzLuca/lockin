import type {
  DecodedPokemonSummary,
  EditPartyPokemonInput,
  EditablePartyMove,
  EditablePartyPokemon,
  PokemonCatalogItem,
  PokemonCatalogMove,
  PokemonCatalogSpecies,
  PokemonEvSpread,
  PokemonIvSpread,
  SpawnPokemonInput,
} from "@lockin/domain";
import {
  DEFAULT_FALLBACK_BASE_STATS,
  calculateMoveMaxPp,
  calculatePokemonStats,
  expForLevel,
  generatePokemonPid,
  getNatureIdFromPid,
  getNatureInfo,
  statSpreadEqual,
  validateEvSpread,
  validateIvSpread,
  type ActiveTrainerIdentity,
  type BaseStatTuple,
} from "../pokemon-math.ts";
import {
  DEFAULT_SPAWN_EVS,
  DEFAULT_SPAWN_IVS,
  adjustHpForMaxHpChange,
  buildHeldItemCatalog,
  buildMoveCatalog,
  buildPcBoxSpawnPatch,
  buildSpeciesCatalog,
  findEmptyPcBoxSlot,
  getProfileMoveBasePp,
  normalizePokemonMoves,
  packPackedIvs,
  reconcilePartyMoves,
  unpackPackedIvs,
} from "../pokemon-codec-helpers.ts";
import type { SafeRamBytePatch } from "../safe-ram.ts";
import {
  GEN4_BLOCK_POSITIONS,
  GEN4_PARTY_MON_SIZE,
  GEN4_PARTY_STRUCT_SIZE,
  GEN4_PC_BOX_BYTES,
  GEN4_PC_BOX_SLOTS,
  GEN4_STORED_MON_SIZE,
  PLATINUM_MAX_ITEM,
  PLATINUM_MAX_MOVE,
  PLATINUM_MAX_SPECIES,
  decodeGen4PartyMon,
  decodeGen4StoredMon,
  decodeGen4String,
  decryptGen4PartyTail,
  gen4Checksum,
  gen4Crypt,
} from "./decoder.ts";
import { resolvePlatinumItemSpriteSlug } from "./items.ts";
import { resolvePlatinumFormPersonalIndex, type PlatinumRomProfile } from "./platinum-profile.ts";
import { gen4Characters } from "./tables.ts";

export const PLATINUM_TRAINER_REGION_SIZE = 28;
const GEN4_LANGUAGE_GERMAN = 5;
const GEN4_ORIGIN_PLATINUM = 12;
const GEN4_POKEBALL_ID = 4;
const GEN4_FARAWAY_MET_LOCATION = 3002;
const GEN4_DEFAULT_MOVE_ID = 33; // Tackle

const PLATINUM_INVALID_ITEM_NAMES = new Set(["-", "???"]);

// Reverse Gen IV charmap prioritizing Western Latin codes (289..489) over Japanese full-width glyphs.
const GEN4_CHAR_TO_CODE = (() => {
  const map = new Map<string, number>();
  for (let code = 289; code <= 490; code++) {
    const ch = gen4Characters[code];
    if (ch !== undefined && !map.has(ch)) {
      map.set(ch, code);
    }
  }
  if (!map.has("'")) map.set("'", 435);
  if (!map.has('"')) map.set('"', 436);
  for (const [codeStr, ch] of Object.entries(gen4Characters)) {
    const code = Number(codeStr);
    if (!map.has(ch)) {
      map.set(ch, code);
    }
  }
  return map;
})();

const GEN4_QUESTION_MARK_CODE = 428;

export function encodeGen4String(text: string, maxChars: number, byteLen: number): Uint8Array {
  const out = new Uint8Array(byteLen);
  const view = new DataView(out.buffer);
  const maxUnits = Math.floor(byteLen / 2);
  let idx = 0;
  for (const ch of text) {
    if (idx >= maxChars || idx >= maxUnits) break;
    const code = GEN4_CHAR_TO_CODE.get(ch) ?? GEN4_QUESTION_MARK_CODE;
    view.setUint16(idx * 2, code, true);
    idx++;
  }
  if (idx < maxUnits) {
    view.setUint16(idx * 2, 0xffff, true);
  }
  return out;
}

export function decodePlatinumTrainerInfo(bytes: Uint8Array): ActiveTrainerIdentity {
  if (bytes.length < PLATINUM_TRAINER_REGION_SIZE) {
    throw new Error(`Expected ${PLATINUM_TRAINER_REGION_SIZE} Platinum trainer bytes.`);
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decodedName = decodeGen4String(bytes.subarray(0, 16));
  const tid = view.getUint16(0x10, true);
  const sid = view.getUint16(0x12, true);
  const otGender: 0 | 1 = (bytes[0x18] ?? 0) === 1 ? 1 : 0;
  return {
    otName: !decodedName.hasUnknown && decodedName.text.length > 0 ? decodedName.text : "LUCIA",
    otGender,
    tid,
    sid,
  };
}

function getSpeciesBaseStats(
  speciesId: number,
  form: number,
  profile: PlatinumRomProfile | null,
): BaseStatTuple {
  const personalIdx = resolvePlatinumFormPersonalIndex(speciesId, form) ?? speciesId;
  const stats = profile?.speciesBaseStats[personalIdx] ?? profile?.speciesBaseStats[speciesId];
  if (stats && stats[0] > 0) return stats;
  return DEFAULT_FALLBACK_BASE_STATS;
}

function getSpeciesGrowthRate(speciesId: number, profile: PlatinumRomProfile | null): number {
  return profile?.speciesGrowthRates[speciesId] ?? 0;
}

function packGen4Ivs(ivs: PokemonIvSpread, isEgg: boolean, isNicknamed: boolean): number {
  return packPackedIvs(ivs, isEgg, isNicknamed);
}

function computeGen4GenderBits(
  pid: number,
  speciesId: number,
  profile: PlatinumRomProfile | null,
): number {
  const ratio = profile?.speciesGenderRatios[speciesId];
  if (ratio === undefined) return 0; // male fallback
  if (ratio === 0x00) return 0; // always male
  if (ratio === 0xfe) return 1; // always female
  if (ratio === 0xff) return 2; // genderless
  return (pid & 0xff) < ratio ? 1 : 0;
}

export function encodeGen4BoxedPokemon(params: {
  readonly input: SpawnPokemonInput;
  readonly trainer: ActiveTrainerIdentity;
  readonly profile: PlatinumRomProfile | null;
  readonly pidSeed?: number;
}): { readonly bytes: Uint8Array; readonly decoded: DecodedPokemonSummary } {
  const { input, trainer, profile } = params;
  if (input.speciesId < 1 || input.speciesId > PLATINUM_MAX_SPECIES) {
    throw new Error(
      `Platinum supports National Dex species 1..${PLATINUM_MAX_SPECIES} (got ${input.speciesId}).`,
    );
  }
  const heldItemId = input.heldItemId ?? 0;
  if (heldItemId < 0 || heldItemId > PLATINUM_MAX_ITEM) {
    throw new Error(`Invalid Platinum held item ID: ${heldItemId}`);
  }

  const ivs = input.ivs ?? DEFAULT_SPAWN_IVS;
  const evs = input.evs ?? DEFAULT_SPAWN_EVS;
  validateIvSpread(ivs);
  validateEvSpread(evs);

  const moves = normalizePokemonMoves({
    moves: input.moves,
    maxMoveId: PLATINUM_MAX_MOVE,
    defaultMoveId: GEN4_DEFAULT_MOVE_ID,
    fallbackDefault: true,
    gameLabel: "Platinum",
  });
  const natureId = input.natureId ?? 0;
  const abilityPair = profile?.speciesAbilities[input.speciesId];
  const requestedSlot: 0 | 1 = input.abilitySlot === 1 && abilityPair && abilityPair[1] > 0 ? 1 : 0;
  const abilityId = abilityPair
    ? requestedSlot === 1 && abilityPair[1] > 0
      ? abilityPair[1]
      : abilityPair[0] || 1
    : 1;

  const pid = generatePokemonPid({
    tid: trainer.tid,
    sid: trainer.sid,
    natureId,
    shiny: input.shiny ?? false,
    abilitySlot: requestedSlot,
    ...(params.pidSeed !== undefined ? { seed: params.pidSeed } : {}),
  });
  const otId = ((trainer.tid & 0xffff) | ((trainer.sid & 0xffff) << 16)) >>> 0;

  const speciesName = profile?.speciesNames[input.speciesId]?.trim() || `Pokemon`;
  const customNickname = input.nickname?.trim() ?? "";
  const isNicknamed =
    customNickname.length > 0 && customNickname.toLowerCase() !== speciesName.toLowerCase();
  const effectiveNickname = customNickname.length > 0 ? customNickname : speciesName;

  const blockA = new Uint8Array(32);
  const viewA = new DataView(blockA.buffer);
  viewA.setUint16(0x00, input.speciesId, true);
  viewA.setUint16(0x02, heldItemId, true);
  viewA.setUint32(0x04, otId, true);
  viewA.setUint32(
    0x08,
    expForLevel(getSpeciesGrowthRate(input.speciesId, profile), input.level),
    true,
  );
  blockA[0x0c] = profile?.speciesBaseFriendship[input.speciesId] ?? 70;
  blockA[0x0d] = abilityId;
  blockA[0x0e] = 0; // markings
  blockA[0x0f] = GEN4_LANGUAGE_GERMAN;
  blockA[0x10] = evs.hp;
  blockA[0x11] = evs.atk;
  blockA[0x12] = evs.def;
  blockA[0x13] = evs.spe;
  blockA[0x14] = evs.spa;
  blockA[0x15] = evs.spd;

  const blockB = new Uint8Array(32);
  const viewB = new DataView(blockB.buffer);
  for (let i = 0; i < 4; i++) {
    const moveId = moves[i] ?? 0;
    viewB.setUint16(i * 2, moveId, true);
    blockB[0x08 + i] = moveId > 0 ? getProfileMoveBasePp(moveId, profile) : 0;
    blockB[0x0c + i] = 0; // ppUps
  }
  viewB.setUint32(0x10, packGen4Ivs(ivs, false, isNicknamed), true);
  const genderBits = computeGen4GenderBits(pid, input.speciesId, profile);
  blockB[0x18] = (genderBits & 3) << 1;

  const blockC = new Uint8Array(32);
  blockC.set(encodeGen4String(effectiveNickname, 10, 22), 0x00);
  blockC[0x17] = GEN4_ORIGIN_PLATINUM;

  const blockD = new Uint8Array(32);
  const viewD = new DataView(blockD.buffer);
  blockD.set(encodeGen4String(trainer.otName || "LUCIA", 7, 16), 0x00);
  blockD[0x13] = 26; // year (2026)
  blockD[0x14] = 1; // month
  blockD[0x15] = 1; // day
  viewD.setUint16(0x16, 0, true); // dpEggLoc
  viewD.setUint16(0x18, GEN4_FARAWAY_MET_LOCATION, true); // dpMetLoc
  blockD[0x1a] = 0; // pokerus
  blockD[0x1b] = GEN4_POKEBALL_ID;
  blockD[0x1c] = (input.level & 0x7f) | ((trainer.otGender & 1) << 7);

  const selector = ((pid >>> 13) & 31) % 24;
  const positions = GEN4_BLOCK_POSITIONS[selector];
  if (!positions) {
    throw new Error("Invalid Gen IV block permutation.");
  }
  const plain = new Uint8Array(128);
  plain.set(blockA, positions[0] * 32);
  plain.set(blockB, positions[1] * 32);
  plain.set(blockC, positions[2] * 32);
  plain.set(blockD, positions[3] * 32);

  const checksum = gen4Checksum(plain);
  const raw = new Uint8Array(GEN4_STORED_MON_SIZE);
  const headerView = new DataView(raw.buffer);
  headerView.setUint32(0x00, pid, true);
  headerView.setUint16(0x04, 0, true);
  headerView.setUint16(0x06, checksum, true);
  raw.set(gen4Crypt(plain, checksum), 0x08);

  const decoded = decodeGen4StoredMon(raw, profile);
  if (decoded === null || decoded === "empty") {
    throw new Error("Generated Platinum Pokemon failed round-trip verification.");
  }
  return { bytes: raw, decoded };
}

const NATIVE_EMPTY_GEN4_BODY = gen4Crypt(new Uint8Array(128), 0);

export function isGen4PcSlotEmpty(slotBytes: Uint8Array): boolean {
  if (slotBytes.length !== GEN4_STORED_MON_SIZE) return false;
  if (slotBytes.every((b) => b === 0)) return true;
  const view = new DataView(slotBytes.buffer, slotBytes.byteOffset, slotBytes.byteLength);
  if (
    view.getUint32(0, true) !== 0 ||
    view.getUint16(4, true) !== 0 ||
    view.getUint16(6, true) !== 0
  ) {
    return false;
  }
  for (let i = 0; i < 128; i++) {
    if (slotBytes[8 + i] !== NATIVE_EMPTY_GEN4_BODY[i]) return false;
  }
  return true;
}

export function findGen4EmptyPcSlot(
  boxBytes: Uint8Array,
  preferredSlot?: number | null,
): number | null {
  return findEmptyPcBoxSlot({
    boxBytes,
    expectedBoxBytes: GEN4_PC_BOX_BYTES,
    slotSize: GEN4_STORED_MON_SIZE,
    slotCount: GEN4_PC_BOX_SLOTS,
    isSlotEmpty: isGen4PcSlotEmpty,
    gameLabel: "Platinum",
    ...(preferredSlot !== undefined ? { preferredSlot } : {}),
  });
}

export function buildGen4PcSpawnPatch(
  boxBytes: Uint8Array,
  slotIndex: number,
  monBytes: Uint8Array,
): readonly SafeRamBytePatch[] {
  return buildPcBoxSpawnPatch({
    boxBytes,
    expectedBoxBytes: GEN4_PC_BOX_BYTES,
    slotSize: GEN4_STORED_MON_SIZE,
    slotCount: GEN4_PC_BOX_SLOTS,
    isSlotEmpty: isGen4PcSlotEmpty,
    gameLabel: "Platinum",
    slotIndex,
    monBytes,
  });
}

function decryptGen4PartySections(raw: Uint8Array): {
  readonly pid: number;
  readonly plainBody: Uint8Array;
  readonly plainTail: Uint8Array;
} | null {
  if (raw.length !== GEN4_PARTY_MON_SIZE) return null;
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const pid = view.getUint32(0, true);
  const flags = view.getUint16(4, true);
  const checksum = view.getUint16(6, true);
  if ((flags & ~3) !== 0) return null;

  const rawBody = raw.subarray(8, GEN4_STORED_MON_SIZE);
  let plainBody: Uint8Array;
  if ((flags & 2) !== 0) {
    plainBody = Uint8Array.from(rawBody);
    if (gen4Checksum(plainBody) !== checksum) return null;
  } else {
    const decrypted = gen4Crypt(rawBody, checksum);
    if (gen4Checksum(decrypted) === checksum) {
      plainBody = decrypted;
    } else if (gen4Checksum(rawBody) === checksum) {
      plainBody = Uint8Array.from(rawBody);
    } else {
      return null;
    }
  }

  const rawTail = raw.subarray(GEN4_STORED_MON_SIZE, GEN4_PARTY_MON_SIZE);
  const tailResult = decryptGen4PartyTail(rawTail, pid, flags);
  if (!tailResult) return null;

  return { pid, plainBody, plainTail: tailResult.plainTail };
}

export function decodeGen4EditablePartyPokemon(
  partyBytes: Uint8Array,
  profile: PlatinumRomProfile | null,
  debugIgnoredKeys: ReadonlySet<string>,
): readonly EditablePartyPokemon[] {
  if (partyBytes.length < GEN4_PARTY_STRUCT_SIZE) return [];
  const headerView = new DataView(partyBytes.buffer, partyBytes.byteOffset, partyBytes.byteLength);
  const capacity = headerView.getUint32(0, true);
  const count = headerView.getUint32(4, true);
  if (capacity !== 6 || count > 6) return [];

  const result: EditablePartyPokemon[] = [];
  for (let slot = 0; slot < count; slot++) {
    const start = 8 + slot * GEN4_PARTY_MON_SIZE;
    const slice = partyBytes.subarray(start, start + GEN4_PARTY_MON_SIZE);
    const decoded = decodeGen4PartyMon(slice, slot, profile);
    if (!decoded) continue;

    const sections = decryptGen4PartySections(slice);
    if (!sections) continue;
    const selector = ((sections.pid >>> 13) & 31) % 24;
    const positions = GEN4_BLOCK_POSITIONS[selector];
    if (!positions) continue;

    const blockA = sections.plainBody.subarray(positions[0] * 32, positions[0] * 32 + 32);
    const blockB = sections.plainBody.subarray(positions[1] * 32, positions[1] * 32 + 32);
    const viewA = new DataView(blockA.buffer, blockA.byteOffset, blockA.byteLength);
    const viewB = new DataView(blockB.buffer, blockB.byteOffset, blockB.byteLength);
    const tailView = new DataView(
      sections.plainTail.buffer,
      sections.plainTail.byteOffset,
      sections.plainTail.byteLength,
    );

    const exp = viewA.getUint32(0x08, true);
    const moves: EditablePartyMove[] = [];
    for (let i = 0; i < 4; i++) {
      const moveId = viewB.getUint16(i * 2, true);
      const pp = blockB[0x08 + i] ?? 0;
      const ppUps = blockB[0x0c + i] ?? 0;
      const basePp = getProfileMoveBasePp(moveId, profile);
      moves.push({
        moveId,
        name: moveId > 0 ? profile?.moves[moveId] || `Move #${moveId}` : "-",
        pp,
        maxPp: moveId > 0 ? calculateMoveMaxPp(basePp, ppUps) : 0,
        ppUps,
      });
    }

    const natureId = getNatureIdFromPid(decoded.pid);
    result.push({
      slot,
      instanceKey: decoded.instanceKey,
      speciesId: decoded.speciesId,
      speciesName: decoded.speciesName,
      displayName: decoded.displayName,
      nickname: decoded.nickname,
      isEgg: decoded.isEgg,
      isShiny: decoded.isShiny,
      natureId,
      natureName: getNatureInfo(natureId).label,
      level: decoded.level,
      exp,
      abilityId: decoded.abilityId,
      abilityName: decoded.abilityName,
      heldItemId: decoded.heldItemId,
      heldItemName: decoded.heldItemName,
      statusRaw: decoded.statusRaw,
      statusConditions: decoded.statusConditions,
      stats: {
        hp: decoded.hp,
        maxHp: decoded.maxHp,
        atk: tailView.getUint16(0x0a, true),
        def: tailView.getUint16(0x0c, true),
        spe: tailView.getUint16(0x0e, true),
        spa: tailView.getUint16(0x10, true),
        spd: tailView.getUint16(0x12, true),
      },
      ivs: unpackPackedIvs(viewB.getUint32(0x10, true)),
      evs: {
        hp: blockA[0x10] ?? 0,
        atk: blockA[0x11] ?? 0,
        def: blockA[0x12] ?? 0,
        spe: blockA[0x13] ?? 0,
        spa: blockA[0x14] ?? 0,
        spd: blockA[0x15] ?? 0,
      },
      moves,
      isDebugIgnored: debugIgnoredKeys.has(decoded.instanceKey),
    });
  }
  return result;
}

export function patchGen4PartySlot(params: {
  readonly partyBytes: Uint8Array;
  readonly edit: EditPartyPokemonInput;
  readonly profile: PlatinumRomProfile | null;
}): { readonly patches: readonly SafeRamBytePatch[]; readonly summary: string } {
  const { partyBytes, edit, profile } = params;
  if (partyBytes.length < GEN4_PARTY_STRUCT_SIZE) {
    throw new Error("Invalid Platinum party RAM buffer.");
  }
  const headerView = new DataView(partyBytes.buffer, partyBytes.byteOffset, partyBytes.byteLength);
  const capacity = headerView.getUint32(0, true);
  const count = headerView.getUint32(4, true);
  if (capacity !== 6 || count < 1 || count > 6) {
    throw new Error("Party is empty or unreadable.");
  }
  if (edit.slot < 0 || edit.slot >= count) {
    throw new Error(`Party slot ${edit.slot + 1} is empty.`);
  }

  const offset = 8 + edit.slot * GEN4_PARTY_MON_SIZE;
  const original = partyBytes.subarray(offset, offset + GEN4_PARTY_MON_SIZE);
  const decoded = decodeGen4PartyMon(original, edit.slot, profile);
  if (!decoded) {
    throw new Error(`Party slot ${edit.slot + 1} could not be decoded safely.`);
  }
  if (edit.expectedInstanceKey !== undefined && decoded.instanceKey !== edit.expectedInstanceKey) {
    throw new Error(
      `Party slot ${edit.slot + 1} changed in-game before edit applied. Refresh and retry.`,
    );
  }
  if (decoded.isEgg) {
    throw new Error("Cannot edit an Egg slot.");
  }

  const sections = decryptGen4PartySections(original);
  if (!sections) {
    throw new Error(`Party slot ${edit.slot + 1} could not be decrypted safely.`);
  }

  const { pid, plainBody, plainTail } = sections;
  const selector = ((pid >>> 13) & 31) % 24;
  const positions = GEN4_BLOCK_POSITIONS[selector];
  if (!positions) {
    throw new Error("Invalid Gen IV block permutation.");
  }

  const blockA = plainBody.subarray(positions[0] * 32, positions[0] * 32 + 32);
  const blockB = plainBody.subarray(positions[1] * 32, positions[1] * 32 + 32);
  const viewA = new DataView(blockA.buffer, blockA.byteOffset, blockA.byteLength);
  const viewB = new DataView(blockB.buffer, blockB.byteOffset, blockB.byteLength);
  const tailView = new DataView(plainTail.buffer, plainTail.byteOffset, plainTail.byteLength);

  const speciesId = viewA.getUint16(0x00, true);
  const form = (blockB[0x18] ?? 0) >>> 3;
  const actions: string[] = [];

  const curHeldItemId = viewA.getUint16(0x02, true);
  if (edit.heldItemId !== undefined) {
    if (edit.heldItemId < 0 || edit.heldItemId > PLATINUM_MAX_ITEM) {
      throw new Error(`Invalid Platinum item ID: ${edit.heldItemId}`);
    }
    if (edit.heldItemId !== curHeldItemId) {
      viewA.setUint16(0x02, edit.heldItemId, true);
      actions.push("held item");
    }
  }

  const curIvWord = viewB.getUint32(0x10, true);
  const isNicknamed = (curIvWord & 0x80000000) !== 0;
  let ivs = unpackPackedIvs(curIvWord);
  let evs: PokemonEvSpread = {
    hp: blockA[0x10] ?? 0,
    atk: blockA[0x11] ?? 0,
    def: blockA[0x12] ?? 0,
    spe: blockA[0x13] ?? 0,
    spa: blockA[0x14] ?? 0,
    spd: blockA[0x15] ?? 0,
  };
  let statsDirty = false;

  if (edit.ivs) {
    validateIvSpread(edit.ivs);
    if (!statSpreadEqual(edit.ivs, ivs)) {
      ivs = edit.ivs;
      viewB.setUint32(0x10, packGen4Ivs(ivs, false, isNicknamed), true);
      statsDirty = true;
      actions.push("IVs");
    }
  }

  if (edit.evs) {
    validateEvSpread(edit.evs);
    if (!statSpreadEqual(edit.evs, evs)) {
      evs = edit.evs;
      blockA[0x10] = evs.hp;
      blockA[0x11] = evs.atk;
      blockA[0x12] = evs.def;
      blockA[0x13] = evs.spe;
      blockA[0x14] = evs.spa;
      blockA[0x15] = evs.spd;
      statsDirty = true;
      actions.push("EVs");
    }
  }

  let level = decoded.level;
  if (edit.level !== undefined && edit.level !== decoded.level) {
    level = edit.level;
    const growthRate = getSpeciesGrowthRate(speciesId, profile);
    viewA.setUint32(0x08, expForLevel(growthRate, level), true);
    plainTail[0x04] = level;
    statsDirty = true;
    actions.push(`Lv.${level}`);
  }

  const moveUpdate = reconcilePartyMoves({
    prevMoves: [
      viewB.getUint16(0, true),
      viewB.getUint16(2, true),
      viewB.getUint16(4, true),
      viewB.getUint16(6, true),
    ],
    prevPps: [blockB[8] ?? 0, blockB[9] ?? 0, blockB[10] ?? 0, blockB[11] ?? 0],
    prevUps: [blockB[12] ?? 0, blockB[13] ?? 0, blockB[14] ?? 0, blockB[15] ?? 0],
    editMoves: edit.moves,
    maxMoveId: PLATINUM_MAX_MOVE,
    defaultMoveId: GEN4_DEFAULT_MOVE_ID,
    gameLabel: "Platinum",
    heal: edit.heal === true,
    restoreMovePp: edit.restoreMovePp === true,
    getBasePp: (moveId) => getProfileMoveBasePp(moveId, profile),
  });
  for (let i = 0; i < 4; i += 1) {
    viewB.setUint16(i * 2, moveUpdate.moves[i] ?? 0, true);
    blockB[0x08 + i] = moveUpdate.pps[i] ?? 0;
    blockB[0x0c + i] = moveUpdate.ppUps[i] ?? 0;
  }
  if (moveUpdate.action) {
    actions.push(moveUpdate.action);
  }

  let newMaxHp = decoded.maxHp;
  if (statsDirty) {
    const recalculated = calculatePokemonStats({
      speciesId,
      baseStats: getSpeciesBaseStats(speciesId, form, profile),
      ivs,
      evs,
      level,
      natureId: getNatureIdFromPid(pid),
    });
    newMaxHp = recalculated.maxHp;
    tailView.setUint16(0x08, recalculated.maxHp, true);
    tailView.setUint16(0x0a, recalculated.atk, true);
    tailView.setUint16(0x0c, recalculated.def, true);
    tailView.setUint16(0x0e, recalculated.spe, true);
    tailView.setUint16(0x10, recalculated.spa, true);
    tailView.setUint16(0x12, recalculated.spd, true);
  }

  if (edit.heal) {
    tailView.setUint32(0x00, 0, true); // clear status
    tailView.setUint16(0x06, newMaxHp, true);
    actions.push("healed");
  } else if (statsDirty) {
    tailView.setUint16(0x06, adjustHpForMaxHpChange(decoded.hp, decoded.maxHp, newMaxHp), true);
  }

  const checksum = gen4Checksum(plainBody);
  const next = new Uint8Array(GEN4_PARTY_MON_SIZE);
  const nextView = new DataView(next.buffer);
  nextView.setUint32(0x00, pid, true);
  nextView.setUint16(0x04, 0, true); // encrypted body & tail
  nextView.setUint16(0x06, checksum, true);
  next.set(gen4Crypt(plainBody, checksum), 0x08);
  next.set(gen4Crypt(plainTail, pid), GEN4_STORED_MON_SIZE);

  const verified = decodeGen4PartyMon(next, edit.slot, profile);
  if (!verified) {
    throw new Error("Edited Platinum party Pokemon failed round-trip verification.");
  }

  const changed = next.some((b, idx) => b !== original[idx]);
  if (!changed) {
    return { patches: [], summary: `No changes to ${decoded.displayName}.` };
  }

  const label = actions.length > 0 ? actions.join(", ") : "updated";
  return {
    patches: [{ offset, bytes: next }],
    summary: `Edited ${decoded.displayName} (Slot ${edit.slot + 1}: ${label})`,
  };
}

export function buildPlatinumSpeciesCatalog(
  profile: PlatinumRomProfile | null,
): readonly PokemonCatalogSpecies[] {
  return buildSpeciesCatalog(PLATINUM_MAX_SPECIES, profile);
}

export function buildPlatinumMoveCatalog(
  profile: PlatinumRomProfile | null,
): readonly PokemonCatalogMove[] {
  return buildMoveCatalog(PLATINUM_MAX_MOVE, profile);
}

export function buildPlatinumHeldItemCatalog(
  profile: PlatinumRomProfile | null,
): readonly PokemonCatalogItem[] {
  return buildHeldItemCatalog(PLATINUM_MAX_ITEM, profile, PLATINUM_INVALID_ITEM_NAMES, (itemId) =>
    resolvePlatinumItemSpriteSlug(itemId, profile),
  );
}
