import type { DecodedPokemonSummary, SpawnPokemonInput } from "@lockin/domain";
import type { GameRomProfile } from "./game-contracts.ts";
import { DS_BLOCK_POSITIONS, cryptDsPokemon, dsPokemonChecksum } from "./nds-pokemon.ts";
import {
  expForLevel,
  generatePokemonPid,
  validateEvSpread,
  validateIvSpread,
  type ActiveTrainerIdentity,
} from "./pokemon-math.ts";
import {
  DEFAULT_SPAWN_EVS,
  DEFAULT_SPAWN_IVS,
  buildPcBoxSpawnPatch,
  findEmptyPcBoxSlot,
  getProfileMoveBasePp,
  normalizePokemonMoves,
  packPackedIvs,
} from "./pokemon-codec-helpers.ts";
import type { SafeRamBytePatch } from "./safe-ram.ts";

interface DsBoxFormat<P> {
  readonly label: string;
  readonly maxSpeciesId: number;
  readonly maxItemId: number;
  readonly maxMoveId: number;
  readonly originGameId: number;
  readonly languageId: number;
  readonly metLocation: number;
  readonly defaultTrainerName: string;
  readonly kind: "pk4" | "pk5";
  encodeString(text: string, maxChars: number, byteLen: number): Uint8Array;
  decode(raw: Uint8Array, profile: P | null): DecodedPokemonSummary | "empty" | null;
}

function computeGenderBits(pid: number, speciesId: number, profile: GameRomProfile | null): number {
  const ratio = profile?.speciesGenderRatios[speciesId];
  if (ratio === undefined) return 0; // male fallback
  if (ratio === 0x00) return 0; // always male
  if (ratio === 0xfe) return 1; // always female
  if (ratio === 0xff) return 2; // genderless
  return (pid & 0xff) < ratio ? 1 : 0;
}

export function encodeDsBoxedPokemon<P extends GameRomProfile>(
  format: DsBoxFormat<P>,
  params: {
    readonly input: SpawnPokemonInput;
    readonly trainer: ActiveTrainerIdentity;
    readonly profile: P | null;
    readonly pidSeed?: number;
  },
): { readonly bytes: Uint8Array; readonly decoded: DecodedPokemonSummary } {
  const { input, trainer, profile } = params;
  if (
    !Number.isInteger(input.speciesId) ||
    input.speciesId < 1 ||
    input.speciesId > format.maxSpeciesId
  ) {
    throw new Error(
      `${format.label} supports National Dex species 1..${format.maxSpeciesId} (got ${input.speciesId}).`,
    );
  }
  const heldItemId = input.heldItemId ?? 0;
  if (!Number.isInteger(heldItemId) || heldItemId < 0 || heldItemId > format.maxItemId) {
    throw new Error(`Invalid ${format.label} held item ID: ${heldItemId}`);
  }

  const ivs = input.ivs ?? DEFAULT_SPAWN_IVS;
  const evs = input.evs ?? DEFAULT_SPAWN_EVS;
  validateIvSpread(ivs);
  validateEvSpread(evs);

  const moves = normalizePokemonMoves({
    moves: input.moves,
    maxMoveId: format.maxMoveId,
    defaultMoveId: 33,
    fallbackDefault: true,
    gameLabel: format.label,
  });
  const natureId = input.natureId ?? 0;
  const abilityPair = profile?.speciesAbilities[input.speciesId];
  const requestedSlot: 0 | 1 = input.abilitySlot === 1 && abilityPair && abilityPair[1] > 0 ? 1 : 0;
  const abilityId = abilityPair ? abilityPair[requestedSlot] || 1 : 1;

  const generated = generatePokemonPid({
    tid: trainer.tid,
    sid: trainer.sid,
    natureId,
    shiny: input.shiny ?? false,
    abilitySlot: requestedSlot,
    ...(params.pidSeed !== undefined ? { seed: params.pidSeed } : {}),
  });
  // PK5 selects the ability with bit 16. Swapping halves preserves the shiny XOR.
  const pid = format.kind === "pk5" ? ((generated << 16) | (generated >>> 16)) >>> 0 : generated;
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
    expForLevel(profile?.speciesGrowthRates[input.speciesId] ?? 0, input.level),
    true,
  );
  blockA[0x0c] = profile?.speciesBaseFriendship[input.speciesId] ?? 70;
  blockA[0x0d] = abilityId;
  blockA[0x0e] = 0; // markings
  blockA[0x0f] = format.languageId;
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
  viewB.setUint32(0x10, packPackedIvs(ivs, false, isNicknamed), true);
  const genderBits = computeGenderBits(pid, input.speciesId, profile);
  blockB[0x18] = (genderBits & 3) << 1;

  if (format.kind === "pk5") blockB[0x19] = natureId;
  const blockC = new Uint8Array(32);
  blockC.set(format.encodeString(effectiveNickname, 10, 22), 0x00);
  blockC[0x17] = format.originGameId;

  const blockD = new Uint8Array(32);
  const viewD = new DataView(blockD.buffer);
  blockD.set(format.encodeString(trainer.otName || format.defaultTrainerName, 7, 16), 0x00);
  blockD[0x13] = 26; // year (2026)
  blockD[0x14] = 1; // month
  blockD[0x15] = 1; // day
  viewD.setUint16(0x16, 0, true);
  viewD.setUint16(0x18, format.metLocation, true);
  blockD[0x1a] = 0; // pokerus
  blockD[0x1b] = 4; // Poké Ball
  if (format.kind === "pk4" && (format.originGameId === 7 || format.originGameId === 8))
    blockD[0x1e] = 4;
  blockD[0x1c] = (input.level & 0x7f) | ((trainer.otGender & 1) << 7);

  const selector = ((pid >>> 13) & 31) % 24;
  const positions = DS_BLOCK_POSITIONS[selector];
  if (!positions) {
    throw new Error("Invalid DS block permutation.");
  }
  const plain = new Uint8Array(128);
  plain.set(blockA, positions[0] * 32);
  plain.set(blockB, positions[1] * 32);
  plain.set(blockC, positions[2] * 32);
  plain.set(blockD, positions[3] * 32);

  const checksum = dsPokemonChecksum(plain);
  const raw = new Uint8Array(136);
  const headerView = new DataView(raw.buffer);
  headerView.setUint32(0x00, pid, true);
  headerView.setUint16(0x04, 0, true);
  headerView.setUint16(0x06, checksum, true);
  raw.set(cryptDsPokemon(plain, checksum), 0x08);

  const decoded = format.decode(raw, profile);
  if (decoded === null || decoded === "empty") {
    throw new Error(`Generated ${format.label} Pokemon failed round-trip verification.`);
  }
  return { bytes: raw, decoded };
}

const NATIVE_EMPTY_DS_BODY = cryptDsPokemon(new Uint8Array(128), 0);

export function isDsPcSlotEmpty(slotBytes: Uint8Array): boolean {
  if (slotBytes.length !== 136) return false;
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
    if (slotBytes[8 + i] !== NATIVE_EMPTY_DS_BODY[i]) return false;
  }
  return true;
}

export function findDsEmptyPcSlot(
  boxBytes: Uint8Array,
  preferredSlot?: number | null,
): number | null {
  return findEmptyPcBoxSlot({
    boxBytes,
    expectedBoxBytes: 30 * 136,
    slotSize: 136,
    slotCount: 30,
    isSlotEmpty: isDsPcSlotEmpty,
    gameLabel: "DS",
    ...(preferredSlot !== undefined ? { preferredSlot } : {}),
  });
}

export function buildDsPcSpawnPatch(
  boxBytes: Uint8Array,
  slotIndex: number,
  monBytes: Uint8Array,
): readonly SafeRamBytePatch[] {
  return buildPcBoxSpawnPatch({
    boxBytes,
    expectedBoxBytes: 30 * 136,
    slotSize: 136,
    slotCount: 30,
    isSlotEmpty: isDsPcSlotEmpty,
    gameLabel: "DS",
    slotIndex,
    monBytes,
  });
}
