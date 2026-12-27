import type { SpawnPokemonInput } from "@lockin/domain";
import {
  DEFAULT_FALLBACK_BASE_STATS,
  getNatureIdFromPid,
  type ActiveTrainerIdentity,
  type BaseStatTuple,
} from "../pokemon-math.ts";
import {
  buildHeldItemCatalog,
  buildMoveCatalog,
  buildSpeciesCatalog,
} from "../pokemon-codec-helpers.ts";
import type { GamePokemonAdapter, GameRomProfile } from "../game-contracts.ts";
import { buildDsPcSpawnPatch, encodeDsBoxedPokemon, findDsEmptyPcSlot } from "../nds-box-editor.ts";
import { createDsPartyEditor } from "../nds-party-editor.ts";
import {
  GEN4_PARTY_MON_SIZE,
  GEN4_PARTY_STRUCT_SIZE,
  GEN4_PC_BOX_COUNT,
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
import {
  GEN4_LAYOUTS,
  isHgssProfile,
  isHgssProfileId,
  type Gen4RomProfile,
} from "./hgss-profile.ts";
import { resolvePlatinumItemSpriteSlug } from "./items.ts";
import {
  CPUD_REV0_LAYOUT,
  isPlatinumProfile,
  resolvePlatinumFormPersonalIndex,
} from "./platinum-profile.ts";
import { gen4Characters } from "./tables.ts";

export const PLATINUM_TRAINER_REGION_SIZE = 28;
const GEN4_ORIGIN_PLATINUM = 12;
const GEN4_FARAWAY_MET_LOCATION = 3002;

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

export function decodePlatinumTrainerInfo(
  bytes: Uint8Array,
  defaultTrainerName: string = CPUD_REV0_LAYOUT.defaultTrainerName,
): ActiveTrainerIdentity {
  if (bytes.length < PLATINUM_TRAINER_REGION_SIZE) {
    throw new Error(`Expected ${PLATINUM_TRAINER_REGION_SIZE} Gen IV trainer bytes.`);
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decodedName = decodeGen4String(bytes.subarray(0, 16));
  const tid = view.getUint16(0x10, true);
  const sid = view.getUint16(0x12, true);
  const otGender: 0 | 1 = (bytes[0x18] ?? 0) === 1 ? 1 : 0;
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

function getSpeciesBaseStats(
  speciesId: number,
  form: number,
  profile: Gen4RomProfile | null,
): BaseStatTuple {
  const personalIdx = resolvePlatinumFormPersonalIndex(speciesId, form) ?? speciesId;
  const stats = profile?.speciesBaseStats[personalIdx] ?? profile?.speciesBaseStats[speciesId];
  if (stats && stats[0] > 0) return stats;
  return DEFAULT_FALLBACK_BASE_STATS;
}

export {
  buildDsPcSpawnPatch as buildGen4PcSpawnPatch,
  findDsEmptyPcSlot as findGen4EmptyPcSlot,
  isDsPcSlotEmpty as isGen4PcSlotEmpty,
} from "../nds-box-editor.ts";

export function encodeGen4BoxedPokemon(params: {
  readonly input: SpawnPokemonInput;
  readonly trainer: ActiveTrainerIdentity;
  readonly profile: Gen4RomProfile | null;
  readonly pidSeed?: number;
  readonly build?: Gen4RomProfile["profileId"];
}) {
  const id = params.build ?? params.profile?.profileId ?? CPUD_REV0_LAYOUT.profileId;
  const layout = GEN4_LAYOUTS[id];
  const hgss = isHgssProfileId(id);
  return encodeDsBoxedPokemon<Gen4RomProfile>(
    {
      label: hgss ? "HeartGold/SoulSilver" : "Platinum",
      maxSpeciesId: PLATINUM_MAX_SPECIES,
      maxMoveId: PLATINUM_MAX_MOVE,
      maxItemId: hgss ? 536 : PLATINUM_MAX_ITEM,
      originGameId: "originGameId" in layout ? layout.originGameId : GEN4_ORIGIN_PLATINUM,
      languageId: layout.languageId,
      metLocation: GEN4_FARAWAY_MET_LOCATION,
      defaultTrainerName: layout.defaultTrainerName,
      kind: "pk4",
      encodeString: encodeGen4String,
      decode: decodeGen4StoredMon,
    },
    params,
  );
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

export function createGen4PartyEditor(id: Gen4RomProfile["profileId"]) {
  return createDsPartyEditor<Gen4RomProfile>({
    label: "Gen IV",
    slotSize: GEN4_PARTY_MON_SIZE,
    partySize: GEN4_PARTY_STRUCT_SIZE,
    maxItemId: isHgssProfileId(id) ? 536 : PLATINUM_MAX_ITEM,
    maxMoveId: PLATINUM_MAX_MOVE,
    decodeMon: (raw, slot, profile) => decodeGen4PartyMon(raw, slot, profile ?? id),
    sections: decryptGen4PartySections,
    natureId: getNatureIdFromPid,
    baseStats: getSpeciesBaseStats,
  });
}
export function gen4PokemonAdapter(id: Gen4RomProfile["profileId"]): GamePokemonAdapter {
  const maxItemId = isHgssProfileId(id) ? 536 : PLATINUM_MAX_ITEM;
  const editor = createGen4PartyEditor(id);
  const { defaultTrainerName } = GEN4_LAYOUTS[id];
  const narrow = (profile: GameRomProfile | null) =>
    (isHgssProfile(profile) || isPlatinumProfile(profile)) && profile.profileId === id
      ? profile
      : null;
  return {
    boxCount: GEN4_PC_BOX_COUNT,
    slotsPerBox: GEN4_PC_BOX_SLOTS,
    maxSpeciesId: PLATINUM_MAX_SPECIES,
    maxMoveId: PLATINUM_MAX_MOVE,
    maxItemId,
    defaultTrainerName,
    decodeTrainerInfo: (bytes) => decodePlatinumTrainerInfo(bytes, defaultTrainerName),
    encodeBoxedSpawn: ({ input, trainer, profile }) =>
      encodeGen4BoxedPokemon({
        input,
        trainer,
        build: id,
        profile: narrow(profile),
      }),
    findEmptyPcSlot: findDsEmptyPcSlot,
    buildPcSpawnPatch: buildDsPcSpawnPatch,
    decodeEditableParty: (partyBytes, _auxCount, profile, debugIgnoredKeys) =>
      editor.decodeEditableParty(partyBytes, narrow(profile), debugIgnoredKeys),
    patchPartySlot: ({ partyBytes, edit, profile }) =>
      editor.patchPartySlot({ partyBytes, edit, profile: narrow(profile) }),
    buildSpeciesCatalog: (profile) => buildSpeciesCatalog(PLATINUM_MAX_SPECIES, narrow(profile)),
    buildMoveCatalog: (profile) => buildMoveCatalog(PLATINUM_MAX_MOVE, narrow(profile)),
    buildHeldItemCatalog: (profile) => {
      const plat = narrow(profile);
      return buildHeldItemCatalog(maxItemId, plat, PLATINUM_INVALID_ITEM_NAMES, (itemId) =>
        resolvePlatinumItemSpriteSlug(itemId, plat),
      );
    },
  };
}
