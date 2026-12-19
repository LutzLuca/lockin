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
  expForLevelGen3,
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
import { decodeGen3String, encodeGen3String } from "./charmap.ts";
import { resolveGen3BagItemSpriteSlug } from "./items.ts";
import {
  GEN3_PARTY_BUFFER_SIZE,
  GEN3_PARTY_MON_SIZE,
  GEN3_PC_BOX_BYTES,
  GEN3_PC_BOX_SLOTS,
  GEN3_STORED_MON_SIZE,
  GEN3_SUBSTRUCT_POSITIONS,
  decodeGen3PartyMon,
  decodeGen3StoredMon,
  gen3Checksum,
  gen3Crypt,
  mapGen3InternalSpeciesToNational,
  mapGen3NationalSpeciesToInternal,
} from "./decoder.ts";
import { EMERALD_MAX_ITEM } from "./emerald-profile.ts";
import { FRLG_MAX_ITEM } from "./frlg-profile.ts";
import { GEN3_MAX_MOVE, GEN3_MAX_NATIONAL_SPECIES, type Gen3RomProfile } from "./rom-profile.ts";

export const FRLG_TRAINER_REGION_SIZE = 14;
const GEN3_LANGUAGE_GERMAN = 5;

const GEN3_POKEBALL_ID = 4;
const GEN3_FATEFUL_MET_LOCATION = 0xff;
const GEN3_DEFAULT_MOVE_ID = 33; // Tackle
const GEN3_MEW_SPECIES_ID = 151;
const GEN3_DEOXYS_SPECIES_ID = 386;

const FRLG_INVALID_ITEM_NAMES = new Set(["????????"]);

export function decodeGen3TrainerInfo(
  bytes: Uint8Array,
  defaultTrainerName = "ROT",
): ActiveTrainerIdentity {
  if (bytes.length < FRLG_TRAINER_REGION_SIZE) {
    throw new Error(`Expected ${FRLG_TRAINER_REGION_SIZE} Gen III trainer bytes.`);
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decodedName = decodeGen3String(bytes.subarray(0, 8), GEN3_LANGUAGE_GERMAN);
  const otGender: 0 | 1 = (bytes[8] ?? 0) === 1 ? 1 : 0;
  const tid = view.getUint16(0x0a, true);
  const sid = view.getUint16(0x0c, true);
  return {
    otName:
      !decodedName.hasUnknown && decodedName.text.length > 0
        ? decodedName.text
        : defaultTrainerName,
    otGender,
    tid,
    sid,
  };
}

export const decodeFrlgTrainerInfo = (bytes: Uint8Array): ActiveTrainerIdentity =>
  decodeGen3TrainerInfo(bytes, "ROT");

function getSpeciesBaseStats(speciesId: number, profile: Gen3RomProfile | null): BaseStatTuple {
  const stats = profile?.speciesBaseStats[speciesId];
  if (stats && stats[0] > 0) return stats;
  return DEFAULT_FALLBACK_BASE_STATS;
}

function getSpeciesGrowthRate(speciesId: number, profile: Gen3RomProfile | null): number {
  return profile?.speciesGrowthRates[speciesId] ?? 0;
}

function packGen3Ivs(ivs: PokemonIvSpread, isEgg: boolean, abilityBit: 0 | 1): number {
  return packPackedIvs(ivs, isEgg, abilityBit === 1);
}

export function encodeGen3BoxedPokemon(params: {
  readonly input: SpawnPokemonInput;
  readonly trainer: ActiveTrainerIdentity;
  readonly profile: Gen3RomProfile | null;
  readonly originGame: 3 | 4 | 5;
  readonly maxItemId?: number;
  readonly defaultTrainerName?: string;
  readonly pidSeed?: number;
}): { readonly bytes: Uint8Array; readonly decoded: DecodedPokemonSummary } {
  const { input, trainer, profile } = params;
  const maxItemId =
    params.maxItemId ?? (params.originGame === 3 ? EMERALD_MAX_ITEM : FRLG_MAX_ITEM);
  const defaultTrainerName =
    params.defaultTrainerName ?? (params.originGame === 3 ? "BRIX" : "ROT");
  if (input.speciesId < 1 || input.speciesId > GEN3_MAX_NATIONAL_SPECIES) {
    throw new Error(
      `Gen III supports National Dex species 1..${GEN3_MAX_NATIONAL_SPECIES} (got ${input.speciesId}).`,
    );
  }
  const internalSpeciesId = mapGen3NationalSpeciesToInternal(input.speciesId, profile);
  if (internalSpeciesId === 0) {
    throw new Error(`Could not map Gen III species #${input.speciesId}.`);
  }
  const heldItemId = input.heldItemId ?? 0;
  if (heldItemId < 0 || heldItemId > maxItemId) {
    throw new Error(`Invalid Gen III held item ID: ${heldItemId}`);
  }

  const ivs = input.ivs ?? DEFAULT_SPAWN_IVS;
  const evs = input.evs ?? DEFAULT_SPAWN_EVS;
  validateIvSpread(ivs);
  validateEvSpread(evs);

  const moves = normalizePokemonMoves({
    moves: input.moves,
    maxMoveId: GEN3_MAX_MOVE,
    defaultMoveId: GEN3_DEFAULT_MOVE_ID,
    fallbackDefault: true,
    gameLabel: "Gen III",
  });
  const natureId = input.natureId ?? 0;
  const abilityPair = profile?.speciesAbilities[input.speciesId];
  const abilitySlot: 0 | 1 =
    input.abilitySlot === 1 && (!abilityPair || abilityPair[1] > 0) ? 1 : 0;

  const pid = generatePokemonPid({
    tid: trainer.tid,
    sid: trainer.sid,
    natureId,
    shiny: input.shiny ?? false,
    ...(params.pidSeed !== undefined ? { seed: params.pidSeed } : {}),
  });
  const otId = ((trainer.tid & 0xffff) | ((trainer.sid & 0xffff) << 16)) >>> 0;

  const speciesName = profile?.speciesNames[input.speciesId]?.trim() || `POKEMON`;
  const customNickname = input.nickname?.trim() ?? "";
  const effectiveNickname = customNickname.length > 0 ? customNickname : speciesName;

  const raw = new Uint8Array(GEN3_STORED_MON_SIZE);
  const headerView = new DataView(raw.buffer);
  headerView.setUint32(0x00, pid, true);
  headerView.setUint32(0x04, otId, true);
  raw.set(encodeGen3String(effectiveNickname, 10, false), 0x08);
  raw[0x12] = GEN3_LANGUAGE_GERMAN;
  raw[0x13] = 0x02; // hasSpecies
  raw.set(encodeGen3String(trainer.otName || defaultTrainerName, 7, false), 0x14);
  raw[0x1b] = 0;

  const blockG = new Uint8Array(12);
  const viewG = new DataView(blockG.buffer);
  viewG.setUint16(0x00, internalSpeciesId, true);
  viewG.setUint16(0x02, heldItemId, true);
  viewG.setUint32(
    0x04,
    expForLevelGen3(getSpeciesGrowthRate(input.speciesId, profile), input.level),
    true,
  );
  blockG[0x08] = 0; // ppBonuses
  blockG[0x09] = profile?.speciesBaseFriendship[input.speciesId] ?? 70;

  const blockA = new Uint8Array(12);
  const viewA = new DataView(blockA.buffer);
  for (let i = 0; i < 4; i++) {
    const moveId = moves[i] ?? 0;
    viewA.setUint16(i * 2, moveId, true);
    blockA[8 + i] = moveId > 0 ? getProfileMoveBasePp(moveId, profile) : 0;
  }

  const blockE = new Uint8Array(12);
  blockE[0x00] = evs.hp;
  blockE[0x01] = evs.atk;
  blockE[0x02] = evs.def;
  blockE[0x03] = evs.spe;
  blockE[0x04] = evs.spa;
  blockE[0x05] = evs.spd;

  const blockM = new Uint8Array(12);
  const viewM = new DataView(blockM.buffer);
  blockM[0x00] = 0; // pokerus
  blockM[0x01] = GEN3_FATEFUL_MET_LOCATION;
  const originsInfo =
    (input.level & 0x7f) |
    (params.originGame << 7) |
    (GEN3_POKEBALL_ID << 11) |
    ((trainer.otGender & 1) << 15);
  viewM.setUint16(0x02, originsInfo, true);
  viewM.setUint32(0x04, packGen3Ivs(ivs, false, abilitySlot), true);
  // Set fateful obedience bit for Mew and Deoxys so they obey in FRLG.
  const obedience =
    input.speciesId === GEN3_MEW_SPECIES_ID || input.speciesId === GEN3_DEOXYS_SPECIES_ID
      ? 0x80000000
      : 0;
  viewM.setUint32(0x08, obedience >>> 0, true);

  const positions = GEN3_SUBSTRUCT_POSITIONS[(pid >>> 0) % 24];
  if (!positions) {
    throw new Error("Invalid Gen III substructure permutation.");
  }
  const plain = new Uint8Array(48);
  plain.set(blockG, positions[0] * 12);
  plain.set(blockA, positions[1] * 12);
  plain.set(blockE, positions[2] * 12);
  plain.set(blockM, positions[3] * 12);

  headerView.setUint16(0x1c, gen3Checksum(plain), true);
  headerView.setUint16(0x1e, 0, true);
  raw.set(gen3Crypt(plain, pid, otId), 0x20);

  const decoded = decodeGen3StoredMon(raw, profile);
  if (decoded === null || decoded === "empty") {
    throw new Error("Generated FRLG Pokemon failed round-trip verification.");
  }
  return { bytes: raw, decoded };
}

export function isGen3PcSlotEmpty(slotBytes: Uint8Array): boolean {
  if (slotBytes.length !== GEN3_STORED_MON_SIZE) return false;
  if (slotBytes.every((b) => b === 0)) return true;
  const view = new DataView(slotBytes.buffer, slotBytes.byteOffset, slotBytes.byteLength);
  const flags = slotBytes[0x13] ?? 0;
  return (
    (flags & 0x02) === 0 &&
    view.getUint32(0x00, true) === 0 &&
    view.getUint32(0x04, true) === 0 &&
    view.getUint16(0x1c, true) === 0
  );
}

export function findGen3EmptyPcSlot(
  boxBytes: Uint8Array,
  preferredSlot?: number | null,
): number | null {
  return findEmptyPcBoxSlot({
    boxBytes,
    expectedBoxBytes: GEN3_PC_BOX_BYTES,
    slotSize: GEN3_STORED_MON_SIZE,
    slotCount: GEN3_PC_BOX_SLOTS,
    isSlotEmpty: isGen3PcSlotEmpty,
    gameLabel: "FRLG",
    ...(preferredSlot !== undefined ? { preferredSlot } : {}),
  });
}

export function buildGen3PcSpawnPatch(
  boxBytes: Uint8Array,
  slotIndex: number,
  monBytes: Uint8Array,
): readonly SafeRamBytePatch[] {
  return buildPcBoxSpawnPatch({
    boxBytes,
    expectedBoxBytes: GEN3_PC_BOX_BYTES,
    slotSize: GEN3_STORED_MON_SIZE,
    slotCount: GEN3_PC_BOX_SLOTS,
    isSlotEmpty: isGen3PcSlotEmpty,
    gameLabel: "FRLG",
    slotIndex,
    monBytes,
  });
}

export function decodeGen3EditablePartyPokemon(
  partyBytes: Uint8Array,
  partyCount: number,
  profile: Gen3RomProfile | null,
  debugIgnoredKeys: ReadonlySet<string>,
): readonly EditablePartyPokemon[] {
  if (partyBytes.length < GEN3_PARTY_BUFFER_SIZE) return [];
  const count = Math.max(0, Math.min(6, Math.trunc(partyCount)));
  const result: EditablePartyPokemon[] = [];

  for (let slot = 0; slot < count; slot++) {
    const start = slot * GEN3_PARTY_MON_SIZE;
    const slice = partyBytes.subarray(start, start + GEN3_PARTY_MON_SIZE);
    const decoded = decodeGen3PartyMon(slice, slot, profile);
    if (!decoded) continue;

    const view = new DataView(slice.buffer, slice.byteOffset, slice.byteLength);
    const plain = gen3Crypt(slice.subarray(0x20, GEN3_STORED_MON_SIZE), decoded.pid, decoded.otId);
    const positions = GEN3_SUBSTRUCT_POSITIONS[(decoded.pid >>> 0) % 24];
    if (!positions) continue;

    const blockG = plain.subarray(positions[0] * 12, positions[0] * 12 + 12);
    const blockA = plain.subarray(positions[1] * 12, positions[1] * 12 + 12);
    const blockE = plain.subarray(positions[2] * 12, positions[2] * 12 + 12);
    const blockM = plain.subarray(positions[3] * 12, positions[3] * 12 + 12);
    const viewG = new DataView(blockG.buffer, blockG.byteOffset, blockG.byteLength);
    const viewA = new DataView(blockA.buffer, blockA.byteOffset, blockA.byteLength);
    const viewM = new DataView(blockM.buffer, blockM.byteOffset, blockM.byteLength);

    const exp = viewG.getUint32(0x04, true);
    const ppBonuses = blockG[0x08] ?? 0;
    const moves: EditablePartyMove[] = [];
    for (let i = 0; i < 4; i++) {
      const moveId = viewA.getUint16(i * 2, true);
      const pp = blockA[8 + i] ?? 0;
      const ppUps = (ppBonuses >>> (i * 2)) & 3;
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
        atk: view.getUint16(0x5a, true),
        def: view.getUint16(0x5c, true),
        spe: view.getUint16(0x5e, true),
        spa: view.getUint16(0x60, true),
        spd: view.getUint16(0x62, true),
      },
      ivs: unpackPackedIvs(viewM.getUint32(0x04, true)),
      evs: {
        hp: blockE[0x00] ?? 0,
        atk: blockE[0x01] ?? 0,
        def: blockE[0x02] ?? 0,
        spe: blockE[0x03] ?? 0,
        spa: blockE[0x04] ?? 0,
        spd: blockE[0x05] ?? 0,
      },
      moves,
      isDebugIgnored: debugIgnoredKeys.has(decoded.instanceKey),
    });
  }

  return result;
}

export function patchGen3PartySlot(params: {
  readonly partyBytes: Uint8Array;
  readonly partyCount: number;
  readonly edit: EditPartyPokemonInput;
  readonly profile: Gen3RomProfile | null;
  readonly maxItemId?: number;
}): { readonly patches: readonly SafeRamBytePatch[]; readonly summary: string } {
  const { partyBytes, partyCount, edit, profile } = params;
  const maxItemId =
    params.maxItemId ?? (profile?.profileId === "bped_rev0" ? EMERALD_MAX_ITEM : FRLG_MAX_ITEM);
  if (partyBytes.length < GEN3_PARTY_BUFFER_SIZE) {
    throw new Error("Invalid FRLG party RAM buffer.");
  }
  if (!Number.isInteger(partyCount) || partyCount < 1 || partyCount > 6) {
    throw new Error("Party is empty or unreadable.");
  }
  if (edit.slot < 0 || edit.slot >= partyCount) {
    throw new Error(`Party slot ${edit.slot + 1} is empty.`);
  }

  const offset = edit.slot * GEN3_PARTY_MON_SIZE;
  const original = partyBytes.subarray(offset, offset + GEN3_PARTY_MON_SIZE);
  const decoded = decodeGen3PartyMon(original, edit.slot, profile);
  if (!decoded) {
    throw new Error(`Party slot ${edit.slot + 1} could not be decoded safely.`);
  }
  if (decoded.instanceKey !== edit.expectedInstanceKey) {
    throw new Error(
      `Party slot ${edit.slot + 1} changed in-game before edit applied. Refresh and retry.`,
    );
  }
  if (decoded.isEgg) {
    throw new Error("Cannot edit an Egg slot.");
  }

  const next = Uint8Array.from(original);
  const view = new DataView(next.buffer);
  const plain = gen3Crypt(next.subarray(0x20, GEN3_STORED_MON_SIZE), decoded.pid, decoded.otId);
  const positions = GEN3_SUBSTRUCT_POSITIONS[(decoded.pid >>> 0) % 24];
  if (!positions) {
    throw new Error("Invalid Gen III substructure permutation.");
  }

  const blockG = plain.subarray(positions[0] * 12, positions[0] * 12 + 12);
  const blockA = plain.subarray(positions[1] * 12, positions[1] * 12 + 12);
  const blockE = plain.subarray(positions[2] * 12, positions[2] * 12 + 12);
  const blockM = plain.subarray(positions[3] * 12, positions[3] * 12 + 12);
  const viewG = new DataView(blockG.buffer, blockG.byteOffset, blockG.byteLength);
  const viewA = new DataView(blockA.buffer, blockA.byteOffset, blockA.byteLength);
  const viewM = new DataView(blockM.buffer, blockM.byteOffset, blockM.byteLength);

  const internalSpeciesId = viewG.getUint16(0x00, true);
  const speciesId = mapGen3InternalSpeciesToNational(internalSpeciesId, profile);
  const actions: string[] = [];

  const curHeldItemId = viewG.getUint16(0x02, true);
  if (edit.heldItemId !== undefined) {
    if (edit.heldItemId < 0 || edit.heldItemId > maxItemId) {
      throw new Error(`Invalid Gen III item ID: ${edit.heldItemId}`);
    }
    if (edit.heldItemId !== curHeldItemId) {
      viewG.setUint16(0x02, edit.heldItemId, true);
      actions.push("held item");
    }
  }

  const curIvWord = viewM.getUint32(0x04, true);
  const abilityBit: 0 | 1 = (curIvWord & 0x80000000) !== 0 ? 1 : 0;
  let ivs = unpackPackedIvs(curIvWord);
  let evs: PokemonEvSpread = {
    hp: blockE[0x00] ?? 0,
    atk: blockE[0x01] ?? 0,
    def: blockE[0x02] ?? 0,
    spe: blockE[0x03] ?? 0,
    spa: blockE[0x04] ?? 0,
    spd: blockE[0x05] ?? 0,
  };
  let statsDirty = false;

  if (edit.ivs) {
    validateIvSpread(edit.ivs);
    if (!statSpreadEqual(edit.ivs, ivs)) {
      ivs = edit.ivs;
      viewM.setUint32(0x04, packGen3Ivs(ivs, false, abilityBit), true);
      statsDirty = true;
      actions.push("IVs");
    }
  }

  if (edit.evs) {
    validateEvSpread(edit.evs);
    if (!statSpreadEqual(edit.evs, evs)) {
      evs = edit.evs;
      blockE[0x00] = evs.hp;
      blockE[0x01] = evs.atk;
      blockE[0x02] = evs.def;
      blockE[0x03] = evs.spe;
      blockE[0x04] = evs.spa;
      blockE[0x05] = evs.spd;
      statsDirty = true;
      actions.push("EVs");
    }
  }

  let level = decoded.level;
  if (edit.level !== undefined && edit.level !== decoded.level) {
    level = edit.level;
    const growthRate = getSpeciesGrowthRate(speciesId, profile);
    viewG.setUint32(0x04, expForLevelGen3(growthRate, level), true);
    next[0x54] = level;
    statsDirty = true;
    actions.push(`Lv.${level}`);
  }

  const ppBonuses = blockG[0x08] ?? 0;
  const moveUpdate = reconcilePartyMoves({
    prevMoves: [
      viewA.getUint16(0, true),
      viewA.getUint16(2, true),
      viewA.getUint16(4, true),
      viewA.getUint16(6, true),
    ],
    prevPps: [blockA[8] ?? 0, blockA[9] ?? 0, blockA[10] ?? 0, blockA[11] ?? 0],
    prevUps: [ppBonuses & 3, (ppBonuses >>> 2) & 3, (ppBonuses >>> 4) & 3, (ppBonuses >>> 6) & 3],
    editMoves: edit.moves,
    maxMoveId: GEN3_MAX_MOVE,
    defaultMoveId: GEN3_DEFAULT_MOVE_ID,
    gameLabel: "Gen III",
    heal: edit.heal === true,
    restoreMovePp: edit.restoreMovePp === true,
    getBasePp: (moveId) => getProfileMoveBasePp(moveId, profile),
  });
  let nextPpBonuses = 0;
  for (let i = 0; i < 4; i += 1) {
    viewA.setUint16(i * 2, moveUpdate.moves[i] ?? 0, true);
    blockA[8 + i] = moveUpdate.pps[i] ?? 0;
    nextPpBonuses |= ((moveUpdate.ppUps[i] ?? 0) & 3) << (i * 2);
  }
  blockG[0x08] = nextPpBonuses;
  if (moveUpdate.action) {
    actions.push(moveUpdate.action);
  }

  let newMaxHp = decoded.maxHp;
  if (statsDirty) {
    const recalculated = calculatePokemonStats({
      speciesId,
      baseStats: getSpeciesBaseStats(speciesId, profile),
      ivs,
      evs,
      level,
      natureId: getNatureIdFromPid(decoded.pid),
    });
    newMaxHp = recalculated.maxHp;
    view.setUint16(0x58, recalculated.maxHp, true);
    view.setUint16(0x5a, recalculated.atk, true);
    view.setUint16(0x5c, recalculated.def, true);
    view.setUint16(0x5e, recalculated.spe, true);
    view.setUint16(0x60, recalculated.spa, true);
    view.setUint16(0x62, recalculated.spd, true);
  }

  if (edit.heal) {
    view.setUint32(0x50, 0, true); // clear status
    view.setUint16(0x56, newMaxHp, true);
    actions.push("healed");
  } else if (statsDirty) {
    view.setUint16(0x56, adjustHpForMaxHpChange(decoded.hp, decoded.maxHp, newMaxHp), true);
  }

  view.setUint16(0x1c, gen3Checksum(plain), true);
  next.set(gen3Crypt(plain, decoded.pid, decoded.otId), 0x20);

  const verified = decodeGen3PartyMon(next, edit.slot, profile);
  if (!verified) {
    throw new Error("Edited FRLG party Pokemon failed round-trip verification.");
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

export function buildFrlgSpeciesCatalog(
  profile: Gen3RomProfile | null,
): readonly PokemonCatalogSpecies[] {
  return buildSpeciesCatalog(GEN3_MAX_NATIONAL_SPECIES, profile);
}

export function buildFrlgMoveCatalog(
  profile: Gen3RomProfile | null,
): readonly PokemonCatalogMove[] {
  return buildMoveCatalog(GEN3_MAX_MOVE, profile);
}

export function buildGen3HeldItemCatalog(
  profile: Gen3RomProfile | null,
  maxItemId: number,
): readonly PokemonCatalogItem[] {
  return buildHeldItemCatalog(maxItemId, profile, FRLG_INVALID_ITEM_NAMES, (itemId) =>
    resolveGen3BagItemSpriteSlug(itemId, profile),
  );
}

export function buildFrlgHeldItemCatalog(
  profile: Gen3RomProfile | null,
): readonly PokemonCatalogItem[] {
  return buildGen3HeldItemCatalog(profile, FRLG_MAX_ITEM);
}

export function buildEmeraldHeldItemCatalog(
  profile: Gen3RomProfile | null,
): readonly PokemonCatalogItem[] {
  return buildGen3HeldItemCatalog(profile, EMERALD_MAX_ITEM);
}
