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
import type { PcTraceDecision, RamTraceDecision } from "../debug-trace.ts";
import type {
  BizHawkCpudRamSnapshot,
  BizHawkPcBoxesDelta,
  BizHawkRamSnapshot,
} from "../bizhawk.ts";
import type { PlatinumRomProfile } from "./platinum-profile.ts";
import { gen4Characters, platinumMapLabels } from "./tables.ts";

export const GEN4_STORED_MON_SIZE = 136;
export const GEN4_PARTY_MON_SIZE = 236;
export const GEN4_PARTY_STRUCT_SIZE = 0x590;
export const GEN4_PC_BOX_SLOTS = 30;
export const GEN4_PC_BOX_COUNT = 18;
export const GEN4_PC_BOX_BYTES = GEN4_PC_BOX_SLOTS * GEN4_STORED_MON_SIZE;
export const GEN4_PC_BOX_NAME_BYTES = 40;
export const PLATINUM_MAX_SPECIES = 493;
export const PLATINUM_MAX_ITEM = 467;
export const PLATINUM_MAX_MOVE = 467;
export const PLATINUM_MAX_ABILITY = 123;
const SHEDINJA_SPECIES_ID = 292;
const PLATINUM_EXTENDED_LOCATION_SENTINEL = 3002;

// Logical block (A, B, C, D) -> physical block index for selector = ((pid >>> 13) & 31) % 24.
export const GEN4_BLOCK_POSITIONS: readonly (readonly [number, number, number, number])[] = [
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

const VALID_GEN4_LANGUAGES = new Set([1, 2, 3, 4, 5, 7]);

export function gen4Crypt(data: Uint8Array, seed: number): Uint8Array {
  if (data.length % 2 !== 0) {
    throw new Error("Gen IV encrypted data must contain whole 16-bit words.");
  }
  const out = new Uint8Array(data.length);
  const inView = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const outView = new DataView(out.buffer, out.byteOffset, out.byteLength);
  let state = seed >>> 0;
  for (let i = 0; i < data.length; i += 2) {
    state = (Math.imul(state, 0x41c64e6d) + 0x6073) >>> 0;
    outView.setUint16(i, inView.getUint16(i, true) ^ (state >>> 16), true);
  }
  return out;
}

export function gen4Checksum(plain: Uint8Array): number {
  const view = new DataView(plain.buffer, plain.byteOffset, plain.byteLength);
  let sum = 0;
  for (let i = 0; i + 1 < plain.length; i += 2) {
    sum = (sum + view.getUint16(i, true)) & 0xffff;
  }
  return sum;
}

export function decodeGen4String(bytes: Uint8Array): {
  readonly text: string;
  readonly hasUnknown: boolean;
} {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let text = "";
  let hasUnknown = false;
  for (let i = 0; i + 1 < bytes.length; i += 2) {
    const code = view.getUint16(i, true);
    if (code === 0xffff || code === 0x0000) break;
    const ch = gen4Characters[code];
    if (ch === undefined) {
      hasUnknown = true;
      text += "?";
    } else {
      text += ch;
    }
  }
  return { text: text.trimEnd(), hasUnknown };
}

/** Platinum writes 3002 to the DP location field whenever the real location requires the extended field. */
export function resolvePlatinumLocationId(dpLocation: number, extendedLocation: number): number {
  return dpLocation === PLATINUM_EXTENDED_LOCATION_SENTINEL && extendedLocation !== 0
    ? extendedLocation
    : dpLocation;
}

export function resolvePlatinumLocationName(
  locationId: number,
  profile?: PlatinumRomProfile | null,
): string {
  if (profile) {
    if (locationId >= 0 && locationId < profile.locations.length) {
      const name = profile.locations[locationId];
      if (name) return name;
    }
    if (locationId >= 2000 && locationId - 2000 < profile.specialLocations.length) {
      const name = profile.specialLocations[locationId - 2000];
      if (name) return name;
    }
    if (locationId >= 3000 && locationId - 3000 < profile.eventLocations.length) {
      const name = profile.eventLocations[locationId - 3000];
      if (name) return name;
    }
  }
  return `Location #${locationId}`;
}

export function resolveMapHeaderLocation(
  mapHeaderId: number,
  profile?: PlatinumRomProfile | null,
): { readonly locationId: number | null; readonly name: string } {
  const locationId = platinumMapLabels[mapHeaderId];
  if (locationId === undefined) {
    return { locationId: null, name: `Map #${mapHeaderId}` };
  }
  return {
    locationId,
    name: resolvePlatinumLocationName(locationId, profile),
  };
}

export function isGen4Shiny(pid: number, otId: number): boolean {
  const tid = otId & 0xffff;
  const sid = (otId >>> 16) & 0xffff;
  const pidLo = pid & 0xffff;
  const pidHi = (pid >>> 16) & 0xffff;
  return (tid ^ sid ^ pidLo ^ pidHi) < 8;
}

export function decodeGen4StatusConditions(statusRaw: number): readonly PokemonStatusCondition[] {
  const conditions: PokemonStatusCondition[] = [];
  if ((statusRaw & 0x07) !== 0) conditions.push("sleep");
  if ((statusRaw & 0x08) !== 0) conditions.push("poison");
  if ((statusRaw & 0x10) !== 0) conditions.push("burn");
  if ((statusRaw & 0x20) !== 0) conditions.push("freeze");
  if ((statusRaw & 0x40) !== 0) conditions.push("paralysis");
  if ((statusRaw & 0x80) !== 0) conditions.push("toxic");
  return conditions;
}

export type DecodeDiagnosticSource =
  | "save_party"
  | "battle_player"
  | "battle_enemy"
  | "pc_box"
  | "pc_box_names";

export type DecodeDiagnosticReason =
  | "bad_length"
  | "bad_header"
  | "bad_flags"
  | "bad_checksum"
  | "bad_fields"
  | "bad_text"
  | "bad_tail"
  | "in_place_plaintext_fallback";

export interface DecodeDiagnostic {
  readonly source: DecodeDiagnosticSource;
  readonly box?: number;
  readonly slot?: number;
  readonly reason: DecodeDiagnosticReason;
}

export interface DecodeContext {
  readonly source: DecodeDiagnosticSource;
  readonly box?: number;
  readonly slot?: number;
  readonly onDiagnostic?: ((diag: DecodeDiagnostic) => void) | undefined;
}

function reportDiag(ctx: DecodeContext | undefined, reason: DecodeDiagnosticReason): void {
  if (!ctx?.onDiagnostic) return;
  ctx.onDiagnostic({
    source: ctx.source,
    ...(ctx.box !== undefined ? { box: ctx.box } : {}),
    ...(ctx.slot !== undefined ? { slot: ctx.slot } : {}),
    reason,
  });
}

export function decodeGen4StoredMon(
  raw: Uint8Array,
  profile?: PlatinumRomProfile | null,
  diagCtx?: DecodeContext,
): DecodedPokemonSummary | "empty" | null {
  if (raw.length !== GEN4_STORED_MON_SIZE) {
    reportDiag(diagCtx, "bad_length");
    return null;
  }
  if (raw.every((b) => b === 0)) return "empty";

  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const pid = view.getUint32(0, true);
  const flags = view.getUint16(4, true);
  const checksum = view.getUint16(6, true);

  // Reject Bad Egg (0x04) and any reserved/corrupt flag bits outside RAM decrypt flags (0x01, 0x02).
  if ((flags & ~3) !== 0) {
    reportDiag(diagCtx, "bad_flags");
    return null;
  }

  const encryptedBody = raw.subarray(8, GEN4_STORED_MON_SIZE);
  let plain: Uint8Array;
  if ((flags & 2) !== 0) {
    plain = encryptedBody;
    if (gen4Checksum(plain) !== checksum) {
      reportDiag(diagCtx, "bad_checksum");
      return null;
    }
  } else {
    const decrypted = gen4Crypt(encryptedBody, checksum);
    if (gen4Checksum(decrypted) === checksum) {
      plain = decrypted;
    } else if (gen4Checksum(encryptedBody) === checksum) {
      // Platinum's Pokemon_GetValue decrypts blocks in place without setting flags bit 1.
      plain = encryptedBody;
      reportDiag(diagCtx, "in_place_plaintext_fallback");
    } else {
      reportDiag(diagCtx, "bad_checksum");
      return null;
    }
  }

  const selector = ((pid >>> 13) & 31) % 24;
  const positions = GEN4_BLOCK_POSITIONS[selector];
  if (!positions) return null;

  const blockA = plain.subarray(positions[0] * 32, positions[0] * 32 + 32);
  const blockB = plain.subarray(positions[1] * 32, positions[1] * 32 + 32);
  const blockC = plain.subarray(positions[2] * 32, positions[2] * 32 + 32);
  const blockD = plain.subarray(positions[3] * 32, positions[3] * 32 + 32);

  const viewA = new DataView(blockA.buffer, blockA.byteOffset, blockA.byteLength);
  const viewB = new DataView(blockB.buffer, blockB.byteOffset, blockB.byteLength);
  const viewD = new DataView(blockD.buffer, blockD.byteOffset, blockD.byteLength);

  const speciesId = viewA.getUint16(0, true);
  if (speciesId === 0) {
    // Native Platinum initializes empty PC slots with PID=0, sum=0, and encrypted zero body.
    if (plain.every((v) => v === 0)) return "empty";
    reportDiag(diagCtx, "bad_fields");
    return null;
  }

  const heldItemId = viewA.getUint16(2, true);
  const otId = viewA.getUint32(4, true);
  const exp = viewA.getUint32(8, true);
  const abilityId = blockA[13] ?? 0;
  const languageId = blockA[15] ?? 0;

  if (
    speciesId > PLATINUM_MAX_SPECIES ||
    heldItemId > PLATINUM_MAX_ITEM ||
    abilityId > PLATINUM_MAX_ABILITY ||
    !VALID_GEN4_LANGUAGES.has(languageId) ||
    exp > 1_640_000
  ) {
    reportDiag(diagCtx, "bad_fields");
    return null;
  }

  for (let i = 0; i < 4; i++) {
    const moveId = viewB.getUint16(i * 2, true);
    const ppUps = blockB[12 + i] ?? 0;
    if (moveId > PLATINUM_MAX_MOVE || ppUps > 3) {
      reportDiag(diagCtx, "bad_fields");
      return null;
    }
  }

  const metLevelByte = blockD[28] ?? 0;
  const metLevel = metLevelByte & 0x7f;
  if (metLevel > 100) {
    reportDiag(diagCtx, "bad_fields");
    return null;
  }

  const ivWord = viewB.getUint32(16, true);
  const isEgg = (ivWord & 0x40000000) !== 0;
  const isNicknamed = (ivWord & 0x80000000) !== 0;

  const formByte = blockB[24] ?? 0;
  const genderBits = (formByte >>> 1) & 3;
  const gender: PokemonGender =
    genderBits === 0
      ? "male"
      : genderBits === 1
        ? "female"
        : genderBits === 2
          ? "genderless"
          : null;
  const form = formByte >>> 3;

  const extEggLoc = viewB.getUint16(28, true);
  const extMetLoc = viewB.getUint16(30, true);
  const dpEggLoc = viewD.getUint16(22, true);
  const dpMetLoc = viewD.getUint16(24, true);
  const eggLocationId = resolvePlatinumLocationId(dpEggLoc, extEggLoc);
  const metLocationId = resolvePlatinumLocationId(dpMetLoc, extMetLoc);

  const nickDecoded = decodeGen4String(blockC.subarray(0, 22));
  const otDecoded = decodeGen4String(blockD.subarray(0, 16));
  if (nickDecoded.hasUnknown || otDecoded.hasUnknown) {
    reportDiag(diagCtx, "bad_text");
    return null;
  }

  const originGameId = blockC[23] ?? 0;
  const speciesName = profile?.speciesNames[speciesId] || `Species #${speciesId}`;
  const nickname = nickDecoded.text;
  const displayName = isEgg
    ? "Ei"
    : isNicknamed && nickname.length > 0
      ? nickname
      : nickname.length > 0
        ? nickname
        : speciesName;

  const pidHex = pid.toString(16).padStart(8, "0");
  const otIdHex = otId.toString(16).padStart(8, "0");
  const identityKey = `${pidHex}:${otIdHex}`;
  const instanceKey = `${identityKey}:${speciesId === SHEDINJA_SPECIES_ID ? "shedinja" : "std"}`;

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
    isShiny: isGen4Shiny(pid, otId),
    gender,
    form,
    abilityId,
    abilityName: profile?.abilities[abilityId] ?? null,
    heldItemId,
    heldItemName: heldItemId > 0 ? (profile?.items[heldItemId] ?? null) : null,
    metLocationId,
    metLocationName: resolvePlatinumLocationName(metLocationId, profile),
    eggLocationId,
    eggLocationName: eggLocationId > 0 ? resolvePlatinumLocationName(eggLocationId, profile) : null,
    metLevel,
    originGameId,
  };
}

function parseGen4PartyTail(
  tail: Uint8Array,
  requireNonZeroStats: boolean,
): {
  readonly statusRaw: number;
  readonly level: number;
  readonly hp: number;
  readonly maxHp: number;
} | null {
  const tailView = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
  const statusRaw = tailView.getUint32(0, true);
  const level = tail[4] ?? 0;
  const hp = tailView.getUint16(6, true);
  const maxHp = tailView.getUint16(8, true);

  if (
    level < 1 ||
    level > 100 ||
    maxHp < 1 ||
    maxHp > 999 ||
    hp > maxHp ||
    (statusRaw & ~0xff) !== 0
  ) {
    return null;
  }

  if (requireNonZeroStats) {
    for (let i = 0; i < 5; i++) {
      const stat = tailView.getUint16(10 + i * 2, true);
      if (stat < 1 || stat > 999) return null;
    }
  }

  return { statusRaw, level, hp, maxHp };
}

export interface DecryptedGen4PartyTail {
  readonly plainTail: Uint8Array;
  readonly statusRaw: number;
  readonly level: number;
  readonly hp: number;
  readonly maxHp: number;
  readonly usedPlaintextFallback: boolean;
}

export function decryptGen4PartyTail(
  rawTail: Uint8Array,
  pid: number,
  flags: number,
): DecryptedGen4PartyTail | null {
  if (rawTail.length !== GEN4_PARTY_MON_SIZE - GEN4_STORED_MON_SIZE) {
    return null;
  }
  if ((flags & 1) !== 0) {
    const plainTail = Uint8Array.from(rawTail);
    const parsed = parseGen4PartyTail(plainTail, false);
    if (!parsed) return null;
    return { plainTail, ...parsed, usedPlaintextFallback: false };
  }
  const decryptedTail = gen4Crypt(rawTail, pid);
  const parsedDecrypted = parseGen4PartyTail(decryptedTail, false);
  if (parsedDecrypted) {
    return { plainTail: decryptedTail, ...parsedDecrypted, usedPlaintextFallback: false };
  }
  // Platinum's Pokemon_GetValue decrypts the party tail in place without setting flags bit 0.
  const plainTail = Uint8Array.from(rawTail);
  const parsedPlain = parseGen4PartyTail(plainTail, true);
  if (parsedPlain) {
    return { plainTail, ...parsedPlain, usedPlaintextFallback: true };
  }
  return null;
}

export function decodeGen4PartyMon(
  raw: Uint8Array,
  slot: number,
  profile?: PlatinumRomProfile | null,
  diagCtx?: DecodeContext,
): DecodedPartyPokemon | null {
  if (raw.length !== GEN4_PARTY_MON_SIZE) {
    reportDiag(diagCtx, "bad_length");
    return null;
  }
  const stored = decodeGen4StoredMon(raw.subarray(0, GEN4_STORED_MON_SIZE), profile, diagCtx);
  if (!stored || stored === "empty") {
    if (stored === "empty") reportDiag(diagCtx, "bad_fields");
    return null;
  }

  const headerView = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const flags = headerView.getUint16(4, true);
  const rawTail = raw.subarray(GEN4_STORED_MON_SIZE, GEN4_PARTY_MON_SIZE);
  const parsed = decryptGen4PartyTail(rawTail, stored.pid, flags);
  if (!parsed) {
    reportDiag(diagCtx, "bad_tail");
    return null;
  }
  if (parsed.usedPlaintextFallback) {
    reportDiag(diagCtx, "in_place_plaintext_fallback");
  }

  return {
    ...stored,
    slot,
    level: parsed.level,
    hp: parsed.hp,
    maxHp: parsed.maxHp,
    statusRaw: parsed.statusRaw,
    statusConditions: decodeGen4StatusConditions(parsed.statusRaw),
  };
}

export function decodeGen4PartyBuffer(
  buf: Uint8Array,
  profile?: PlatinumRomProfile | null,
  options?: {
    readonly allowReducedCapacity?: boolean;
    readonly diagSource?: DecodeDiagnosticSource;
    readonly onDiagnostic?: ((diag: DecodeDiagnostic) => void) | undefined;
  },
): readonly DecodedPartyPokemon[] | null {
  const source = options?.diagSource ?? "save_party";
  if (buf.length < GEN4_PARTY_STRUCT_SIZE) {
    reportDiag({ source, onDiagnostic: options?.onDiagnostic }, "bad_length");
    return null;
  }
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const capacity = view.getUint32(0, true);
  const count = view.getUint32(4, true);
  const validCapacity = options?.allowReducedCapacity
    ? capacity >= 1 && capacity <= 6
    : capacity === 6;
  if (!validCapacity || count > capacity) {
    reportDiag({ source, onDiagnostic: options?.onDiagnostic }, "bad_header");
    return null;
  }

  const party: DecodedPartyPokemon[] = [];
  for (let i = 0; i < count; i++) {
    const start = 8 + i * GEN4_PARTY_MON_SIZE;
    const mon = decodeGen4PartyMon(
      buf.subarray(start, start + GEN4_PARTY_MON_SIZE),
      i,
      profile,
      options?.onDiagnostic ? { source, slot: i, onDiagnostic: options.onDiagnostic } : undefined,
    );
    if (!mon) return null;
    party.push(mon);
  }
  return party;
}

export function decodeGen4PcBox(
  boxBytes: Uint8Array,
  boxIndex: number,
  boxName: string,
  profile?: PlatinumRomProfile | null,
  onDiagnostic?: (diag: DecodeDiagnostic) => void,
): readonly DecodedBoxPokemon[] | null {
  if (boxBytes.length !== GEN4_PC_BOX_BYTES) {
    reportDiag({ source: "pc_box", box: boxIndex, onDiagnostic }, "bad_length");
    return null;
  }
  const mons: DecodedBoxPokemon[] = [];
  for (let slot = 0; slot < GEN4_PC_BOX_SLOTS; slot++) {
    const start = slot * GEN4_STORED_MON_SIZE;
    const decoded = decodeGen4StoredMon(
      boxBytes.subarray(start, start + GEN4_STORED_MON_SIZE),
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

export function decodeGen4BoxNames(raw: Uint8Array): readonly string[] | null {
  if (raw.length !== GEN4_PC_BOX_COUNT * GEN4_PC_BOX_NAME_BYTES) return null;
  const names: string[] = [];
  for (let i = 0; i < GEN4_PC_BOX_COUNT; i++) {
    const decoded = decodeGen4String(
      raw.subarray(i * GEN4_PC_BOX_NAME_BYTES, (i + 1) * GEN4_PC_BOX_NAME_BYTES),
    );
    if (decoded.hasUnknown) return null;
    names.push(decoded.text || `BOX ${i + 1}`);
  }
  return names;
}

export function classifyBattleKind(
  battle: NonNullable<BizHawkCpudRamSnapshot["battle"]>,
): BattleKind {
  const t = battle.battleType;
  if ((t & (0x004 | 0x080 | 0x200)) !== 0) return "unsupported";
  if ((t & 0x400) !== 0) return "tutorial";
  if ((t & 0x001) !== 0) return "trainer";
  if ((t & 0x100) !== 0) return "roaming";
  if ((t & 0x020) !== 0) return "safari";
  if (battle.isScriptedTask || (battle.battleStatusFlags & (8 | 64)) !== 0) return "static";
  if (battle.isWildTask || t === 0 || (t & 0x04a) === 0x04a) return "wild";
  return "unknown";
}

export function mapNativeBattleOutcome(rawCode: number): BattleOutcome {
  const code = rawCode & 0x3f;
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
      return "captured";
    case 5:
      return "fled";
    case 6:
      return "enemy_fled";
    default:
      return "unknown";
  }
}

export function countSetBits8(mask: number): number {
  let n = mask & 0xff;
  let count = 0;
  while (n !== 0) {
    count += n & 1;
    n >>>= 1;
  }
  return count;
}

export interface PlatinumAssemblerTraceObserver {
  readonly onRamDecision?: (
    snapshot: BizHawkRamSnapshot,
    decision: RamTraceDecision,
    atMs: number,
  ) => void;
  readonly onPcDecision?: (
    delta: BizHawkPcBoxesDelta,
    decision: PcTraceDecision,
    atMs: number,
  ) => void;
}

export class PlatinumLiveAssembler {
  readonly #profile: PlatinumRomProfile | null;
  readonly #traceObserver: PlatinumAssemblerTraceObserver | null;
  #epoch = -1;
  #lastRamSeq = 0;
  #lastPcSeq = 0;
  #boxNames: readonly string[] = Array.from(
    { length: GEN4_PC_BOX_COUNT },
    (_, i) => `BOX ${i + 1}`,
  );
  #boxes: (readonly DecodedBoxPokemon[] | null)[] = Array.from(
    { length: GEN4_PC_BOX_COUNT },
    () => null,
  );
  #currentBox: number | null = null;
  #lastConfirmedParty: readonly DecodedPartyPokemon[] = [];
  #unsettledPartyCount = 0;
  #unsettledPartySinceMs: number | null = null;
  #lastBattleDtoAddr: number | null = null;
  #latchedOutcomeCode = 0;
  #lastActiveEnemyIndices: readonly number[] = [];
  #seenEnemyIndices = new Set<number>();
  #latchedTrainerItemsUsed = 0;
  #battleStartBagConsumableCount: number | null = null;
  #latchedPlayerItemsUsed = 0;
  #lastState: LiveGameState | null = null;

  constructor(
    profile: PlatinumRomProfile | null = null,
    traceObserver: PlatinumAssemblerTraceObserver | null = null,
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
    this.#boxNames = Array.from({ length: GEN4_PC_BOX_COUNT }, (_, i) => `BOX ${i + 1}`);
    this.#boxes = Array.from({ length: GEN4_PC_BOX_COUNT }, () => null);
    this.#currentBox = null;
    this.#lastConfirmedParty = [];
    this.#unsettledPartyCount = 0;
    this.#unsettledPartySinceMs = null;
    this.#lastBattleDtoAddr = null;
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
    if (delta.profile !== "cpud_rev0") {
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
      const decodedNames = decodeGen4BoxNames(Buffer.from(delta.boxNamesB64, "base64"));
      if (decodedNames) {
        nextBoxNames = decodedNames;
      } else {
        onDiagnostic?.({ source: "pc_box_names", reason: "bad_text" });
      }
    }

    const stagedBoxes: (readonly DecodedBoxPokemon[] | null)[] = delta.full
      ? Array.from({ length: GEN4_PC_BOX_COUNT }, () => null)
      : [...this.#boxes];
    const appliedBoxes: number[] | null = this.#traceObserver ? [] : null;
    const retainedBoxes: number[] | null = this.#traceObserver ? [] : null;
    let hadInvalidBox = false;
    for (const entry of delta.boxes) {
      if (entry.index < 0 || entry.index >= GEN4_PC_BOX_COUNT) continue;
      const boxName = nextBoxNames[entry.index] ?? `BOX ${entry.index + 1}`;
      const decoded = decodeGen4PcBox(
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
      delta.currentBox >= 0 && delta.currentBox < GEN4_PC_BOX_COUNT ? delta.currentBox : null;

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
    if (snap.profile !== "cpud_rev0") {
      return this.#lastState;
    }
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

    let warning: string | null = null;
    let retainedSavedParty = false;
    let usedBattleParty = false;
    let party = this.#lastConfirmedParty;
    if (snap.saveValid && snap.partyB64) {
      const decodedParty = decodeGen4PartyBuffer(
        Buffer.from(snap.partyB64, "base64"),
        this.#profile,
        { diagSource: "save_party", onDiagnostic },
      );
      if (decodedParty) {
        party = decodedParty;
        this.#lastConfirmedParty = decodedParty;
        this.#unsettledPartyCount = 0;
        this.#unsettledPartySinceMs = null;
      } else {
        // Overworld Pokemon_GetValue briefly XORs party slots in place; suppress brief 1-frame tears.
        retainedSavedParty = true;
        this.#unsettledPartyCount += 1;
        this.#unsettledPartySinceMs ??= nowMs;
        if (this.#unsettledPartyCount >= 5 && nowMs - this.#unsettledPartySinceMs >= 1500) {
          warning = "Party memory was unsettled; showing last confirmed party.";
        }
      }
    } else if (!snap.saveValid) {
      party = [];
      this.#unsettledPartyCount = 0;
      this.#unsettledPartySinceMs = null;
    }

    let battleState: LiveBattleState | null = null;
    if (snap.fieldActive && snap.battle) {
      const b = snap.battle;
      const rawDto = b.dtoResult & 0x3f;
      const rawLive = b.liveResult !== null ? b.liveResult & 0x3f : 0;
      const isNewConsecutiveBattle =
        this.#lastBattleDtoAddr === b.dtoAddr &&
        this.#latchedOutcomeCode !== 0 &&
        rawDto === 0 &&
        rawLive === 0 &&
        b.inLiveLoop;
      if (this.#lastBattleDtoAddr !== b.dtoAddr || isNewConsecutiveBattle) {
        this.#lastBattleDtoAddr = b.dtoAddr;
        this.#latchedOutcomeCode = 0;
        this.#lastActiveEnemyIndices = [];
        this.#seenEnemyIndices.clear();
        this.#latchedTrainerItemsUsed = 0;
        this.#battleStartBagConsumableCount = null;
        this.#latchedPlayerItemsUsed = 0;
      }

      const kind = classifyBattleKind(b);
      const effectiveRaw =
        rawDto !== 0 ? rawDto : rawLive !== 0 ? rawLive : this.#latchedOutcomeCode;
      if (effectiveRaw !== 0) {
        this.#latchedOutcomeCode = effectiveRaw;
      }

      if (kind !== "tutorial" && b.playerPartyB64) {
        const liveParty = decodeGen4PartyBuffer(
          Buffer.from(b.playerPartyB64, "base64"),
          this.#profile,
          { allowReducedCapacity: true, diagSource: "battle_player", onDiagnostic },
        );
        if (liveParty && liveParty.length > 0) {
          party = liveParty;
          usedBattleParty = true;
        }
      }

      const enemies: DecodedPartyPokemon[] = [];
      let enemy1Count = 0;
      if (b.enemyPartyB64) {
        const enemy1 = decodeGen4PartyBuffer(
          Buffer.from(b.enemyPartyB64, "base64"),
          this.#profile,
          { allowReducedCapacity: true, diagSource: "battle_enemy", onDiagnostic },
        );
        if (enemy1) {
          enemy1Count = enemy1.length;
          enemies.push(...enemy1);
        }
      }
      if (b.enemy2PartyB64) {
        const enemy2 = decodeGen4PartyBuffer(
          Buffer.from(b.enemy2PartyB64, "base64"),
          this.#profile,
          { allowReducedCapacity: true, diagSource: "battle_enemy", onDiagnostic },
        );
        if (enemy2) {
          for (const mon of enemy2) {
            enemies.push({ ...mon, slot: enemy1Count + mon.slot });
          }
        }
      }

      const isDouble = (b.battleType & 0x002) !== 0;
      const isPartner = (b.battleType & (0x040 | 0x010)) !== 0;
      const isSplitEnemyParties = (b.battleType & (0x008 | 0x010)) !== 0;
      let activeEnemyIndices: number[] = [];
      if (b.activeSlots && b.activeSlots.length >= 4) {
        const b1 = b.activeSlots[1] ?? 6;
        if (b1 < enemy1Count) activeEnemyIndices.push(b1);
        if (isDouble) {
          const b3 = b.activeSlots[3] ?? 6;
          if (b3 < 6) {
            if (isSplitEnemyParties) {
              const idx = enemy1Count + b3;
              if (
                b.enemy2PartyB64 !== null &&
                idx < enemies.length &&
                !activeEnemyIndices.includes(idx)
              ) {
                activeEnemyIndices.push(idx);
              }
            } else if (b3 < enemy1Count && !activeEnemyIndices.includes(b3)) {
              activeEnemyIndices.push(b3);
            }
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
      for (const mon of enemies) {
        if (mon.hp < mon.maxHp || mon.statusRaw !== 0) {
          this.#seenEnemyIndices.add(mon.slot);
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

      const battleLoc = resolveMapHeaderLocation(b.mapHeaderId, this.#profile);
      battleState = {
        dtoAddr: b.dtoAddr,
        kind,
        isDouble,
        isPartner,
        inLiveLoop: b.inLiveLoop,
        battleType: b.battleType,
        outcome: mapNativeBattleOutcome(effectiveRaw),
        rawOutcomeCode: effectiveRaw,
        mapHeaderId: b.mapHeaderId,
        locationId: battleLoc.locationId,
        locationName: battleLoc.name,
        caughtBattlerIdx: b.caughtBattlerIdx,
        activeSlots: b.activeSlots,
        enemies,
        activeEnemyIndices,
        seenEnemyIndices,
        ...(b.trainerId !== undefined ? { trainerId: b.trainerId } : {}),
        ...(b.trainerId2 !== undefined ? { trainerId2: b.trainerId2 } : {}),
        ...(kind === "trainer"
          ? {
              trainerItemsUsed: this.#latchedTrainerItemsUsed,
              playerItemsUsed: this.#latchedPlayerItemsUsed,
            }
          : {}),
      };
    } else {
      this.#lastBattleDtoAddr = null;
      this.#latchedOutcomeCode = 0;
      this.#lastActiveEnemyIndices = [];
      this.#seenEnemyIndices.clear();
      this.#latchedTrainerItemsUsed = 0;
      this.#battleStartBagConsumableCount = null;
      this.#latchedPlayerItemsUsed = 0;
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
            const resolved = resolveMapHeaderLocation(snap.location.mapHeaderId, this.#profile);
            return {
              mapHeaderId: snap.location.mapHeaderId,
              locationId: resolved.locationId,
              name: resolved.name,
              settled: snap.fieldActive && snap.runningFieldMap === 1,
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
      profile: "cpud_rev0",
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
        usedBattleParty,
        retainedSavedParty,
        effectiveBattleOutcomeCode: battleState ? battleState.rawOutcomeCode : null,
        diagnostics,
      },
      nowMs,
    );
    return state;
  }
}
