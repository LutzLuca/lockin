import type { GamePokemonAdapter, GameRomProfile } from "../game-contracts.ts";
import { buildDsPcSpawnPatch, encodeDsBoxedPokemon, findDsEmptyPcSlot } from "../nds-box-editor.ts";
import { createDsPartyEditor } from "../nds-party-editor.ts";
import { cryptDsPokemon, dsPokemonChecksum } from "../nds-pokemon.ts";
import { buildMoveCatalog, buildSpeciesCatalog } from "../pokemon-codec-helpers.ts";
import type { ActiveTrainerIdentity } from "../pokemon-math.ts";
import { decodeGen5String, type Black2Layout } from "./black2-profile.ts";
import { buildBlack2HeldItemCatalog } from "./items.ts";
import {
  BOX_COUNT,
  MAX_ITEM,
  MAX_MOVE,
  MAX_SPECIES,
  PARTY_BYTES,
  PARTY_SIZE,
  STORED_SIZE,
  decodeGen5PartyMon,
  decodePk5,
} from "./pokemon.ts";

function decodeTrainerInfo(bytes: Uint8Array): ActiveTrainerIdentity {
  if (bytes.length !== 32) throw new Error("Invalid Black 2 trainer data.");
  const data = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const otName = decodeGen5String(data.subarray(0, 16));
  const otGender = data.readUInt8(29);
  if (!otName || (otGender !== 0 && otGender !== 1))
    throw new Error("Trainer identity is unavailable.");
  return { otName, otGender, tid: data.readUInt16LE(16), sid: data.readUInt16LE(18) };
}

function encodeString(text: string, maxChars: number, byteLen: number) {
  const value = text.replaceAll("♂", "\u246D").replaceAll("♀", "\u246E");
  if (value.length > maxChars || /[^\u0020-\ud7ff\ue000-\uefff\uf001-\ufffd]/u.test(value)) {
    throw new Error("Invalid Black 2 name. Use in-game characters within the name limit.");
  }
  const out = Buffer.alloc(byteLen);
  out.write(value + "\uffff", "utf16le");
  return out;
}

export function black2PokemonAdapter(layout: Black2Layout): GamePokemonAdapter {
  const partyEditor = createDsPartyEditor<GameRomProfile>({
    label: "Black 2",
    slotSize: PARTY_SIZE,
    partySize: PARTY_BYTES,
    maxItemId: MAX_ITEM,
    maxMoveId: MAX_MOVE,
    decodeMon: (raw, slot, profile) => decodeGen5PartyMon(raw, slot, profile ?? layout.profileId),
    sections(raw) {
      const header = Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength);
      // The game owns a temporarily decrypted slot. Never re-encrypt it underneath the engine.
      if (header.length !== PARTY_SIZE || header.readUInt16LE(4) !== 0) return null;
      const pid = header.readUInt32LE(0);
      const checksum = header.readUInt16LE(6);
      const plainBody = cryptDsPokemon(raw.subarray(8, STORED_SIZE), checksum);
      if (dsPokemonChecksum(plainBody) !== checksum) return null;
      return { pid, plainBody, plainTail: cryptDsPokemon(raw.subarray(STORED_SIZE), pid) };
    },
    natureId: (_, blockB) => blockB[0x19] ?? 0,
    baseStats(speciesId, form, profile) {
      const index = form ? profile?.resolveFormPersonalIndex?.(speciesId, form) : speciesId;
      const stats = index === undefined || index === null ? null : profile?.speciesBaseStats[index];
      if (!stats || stats[0] === 0) throw new Error("Missing Black 2 base stats for this form.");
      return stats;
    },
  });

  return {
    boxCount: BOX_COUNT,
    availableBoxCount: (count) => (count === 8 || count === 16 || count === BOX_COUNT ? count : 0),
    slotsPerBox: 30,
    maxSpeciesId: MAX_SPECIES,
    maxMoveId: MAX_MOVE,
    maxItemId: MAX_ITEM,
    defaultTrainerName: layout.defaultTrainerName,
    decodeTrainerInfo,
    encodeBoxedSpawn(params) {
      if (
        params.profile?.profileId !== layout.profileId ||
        !params.profile.speciesBaseStats[params.input.speciesId]
      ) {
        throw new Error("Missing Black 2 ROM data for this species.");
      }
      return encodeDsBoxedPokemon(
        {
          label: "Black 2",
          maxSpeciesId: MAX_SPECIES,
          maxMoveId: MAX_MOVE,
          maxItemId: MAX_ITEM,
          defaultTrainerName: layout.defaultTrainerName,
          originGameId: 23,
          languageId: layout.languageId,
          metLocation: 30008, // Faraway place, outside the encounter namespace.
          kind: "pk5",
          encodeString,
          decode: (raw, profile) => decodePk5(Buffer.from(raw), profile),
        },
        params,
      );
    },
    findEmptyPcSlot: findDsEmptyPcSlot,
    buildPcSpawnPatch: buildDsPcSpawnPatch,
    decodeEditableParty: (bytes, _, profile, ignored) =>
      partyEditor.decodeEditableParty(bytes, profile, ignored),
    patchPartySlot: partyEditor.patchPartySlot,
    buildSpeciesCatalog: (profile) => buildSpeciesCatalog(MAX_SPECIES, profile),
    buildMoveCatalog: (profile) => buildMoveCatalog(MAX_MOVE, profile),
    buildHeldItemCatalog: buildBlack2HeldItemCatalog,
  };
}
