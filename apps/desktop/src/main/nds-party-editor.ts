import type {
  DecodedPartyPokemon,
  EditPartyPokemonInput,
  EditablePartyMove,
  EditablePartyPokemon,
  PokemonEvSpread,
} from "@lockin/domain";
import type { GameRomProfile } from "./game-contracts.ts";
import { DS_BLOCK_POSITIONS, cryptDsPokemon, dsPokemonChecksum } from "./nds-pokemon.ts";
import {
  calculateMoveMaxPp,
  calculatePokemonStats,
  expForLevel,
  getNatureInfo,
  statSpreadEqual,
  validateEvSpread,
  validateIvSpread,
  type BaseStatTuple,
} from "./pokemon-math.ts";
import {
  adjustHpForMaxHpChange,
  getProfileMoveBasePp,
  packPackedIvs,
  reconcilePartyMoves,
  unpackPackedIvs,
} from "./pokemon-codec-helpers.ts";
import type { SafeRamBytePatch } from "./safe-ram.ts";

interface DsPartyLayout<P> {
  readonly label: string;
  readonly slotSize: number;
  readonly partySize: number;
  readonly maxItemId: number;
  readonly maxMoveId: number;
  decodeMon(raw: Uint8Array, slot: number, profile: P | null): DecodedPartyPokemon | null;
  sections(raw: Uint8Array): {
    readonly pid: number;
    readonly plainBody: Uint8Array;
    readonly plainTail: Uint8Array;
  } | null;
  natureId(pid: number, blockB: Uint8Array): number;
  baseStats(speciesId: number, form: number, profile: P | null): BaseStatTuple;
}

// PK4 and PK5 share the editable block fields and the first 20 bytes of party stats.
export function createDsPartyEditor<P extends GameRomProfile>(layout: DsPartyLayout<P>) {
  function decodeEditableParty(
    partyBytes: Uint8Array,
    profile: P | null,
    debugIgnoredKeys: ReadonlySet<string>,
  ): readonly EditablePartyPokemon[] {
    if (partyBytes.length < layout.partySize) return [];
    const headerView = new DataView(
      partyBytes.buffer,
      partyBytes.byteOffset,
      partyBytes.byteLength,
    );
    const capacity = headerView.getUint32(0, true);
    const count = headerView.getUint32(4, true);
    if (capacity !== 6 || count > 6) return [];

    const result: EditablePartyPokemon[] = [];
    for (let slot = 0; slot < count; slot++) {
      const start = 8 + slot * layout.slotSize;
      const slice = partyBytes.subarray(start, start + layout.slotSize);
      const decoded = layout.decodeMon(slice, slot, profile);
      if (!decoded) continue;

      const sections = layout.sections(slice);
      if (!sections) continue;
      const selector = ((sections.pid >>> 13) & 31) % 24;
      const positions = DS_BLOCK_POSITIONS[selector];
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

      const natureId = layout.natureId(decoded.pid, blockB);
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

  function patchPartySlot(params: {
    readonly partyBytes: Uint8Array;
    readonly edit: EditPartyPokemonInput;
    readonly profile: P | null;
  }): { readonly patches: readonly SafeRamBytePatch[]; readonly summary: string } {
    const { partyBytes, edit, profile } = params;
    if (partyBytes.length < layout.partySize) {
      throw new Error(`Invalid ${layout.label} party RAM buffer.`);
    }
    const headerView = new DataView(
      partyBytes.buffer,
      partyBytes.byteOffset,
      partyBytes.byteLength,
    );
    const capacity = headerView.getUint32(0, true);
    const count = headerView.getUint32(4, true);
    if (capacity !== 6 || count < 1 || count > 6) {
      throw new Error("Party is empty or unreadable.");
    }
    if (!Number.isInteger(edit.slot) || edit.slot < 0 || edit.slot >= count) {
      throw new Error(`Party slot ${edit.slot + 1} is empty.`);
    }

    const offset = 8 + edit.slot * layout.slotSize;
    const original = partyBytes.subarray(offset, offset + layout.slotSize);
    const decoded = layout.decodeMon(original, edit.slot, profile);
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

    const sections = layout.sections(original);
    if (!sections) {
      throw new Error(`Party slot ${edit.slot + 1} could not be decrypted safely.`);
    }

    const { pid, plainBody, plainTail } = sections;
    const selector = ((pid >>> 13) & 31) % 24;
    const positions = DS_BLOCK_POSITIONS[selector];
    if (!positions) {
      throw new Error("Invalid DS block permutation.");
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
      if (
        !Number.isInteger(edit.heldItemId) ||
        edit.heldItemId < 0 ||
        edit.heldItemId > layout.maxItemId
      ) {
        throw new Error(`Invalid ${layout.label} item ID: ${edit.heldItemId}`);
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
        viewB.setUint32(0x10, packPackedIvs(ivs, false, isNicknamed), true);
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
      const growthRate = profile?.speciesGrowthRates[speciesId] ?? 0;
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
      maxMoveId: layout.maxMoveId,
      defaultMoveId: 33,
      gameLabel: layout.label,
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
        baseStats: layout.baseStats(speciesId, form, profile),
        ivs,
        evs,
        level,
        natureId: layout.natureId(pid, blockB),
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

    const checksum = dsPokemonChecksum(plainBody);
    const next = new Uint8Array(layout.slotSize);
    const nextView = new DataView(next.buffer);
    nextView.setUint32(0x00, pid, true);
    nextView.setUint16(0x04, 0, true); // encrypted body & tail
    nextView.setUint16(0x06, checksum, true);
    next.set(cryptDsPokemon(plainBody, checksum), 0x08);
    next.set(cryptDsPokemon(plainTail, pid), 136);

    const verified = layout.decodeMon(next, edit.slot, profile);
    if (!verified) {
      throw new Error(`Edited ${layout.label} party Pokemon failed round-trip verification.`);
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

  return { decodeEditableParty, patchPartySlot };
}
