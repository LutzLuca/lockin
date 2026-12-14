import { Option, Record as Records, Schema } from "effect";
import {
  DEFAULT_GEN_RESTRICTIONS,
  DEFAULT_RANDOMIZER_SETTINGS,
  MISC_TWEAK_BITS,
  RandomizerSettingsSchema,
  applyRandomizerPostOptions,
  decodeRandomizerPostOptions,
  type ExpCurve,
  type GenRestrictions,
  type MoveCompatMod,
  type RandomizerPostOptions,
  type RandomizerSettingKey,
  type RandomizerSettings,
} from "./randomizer.ts";

export const RNQS_ENCODE_VERSION = 321;
export const RNQS_MAX_SUPPORTED_VERSION = 322;
export const RNQS_MIN_SUPPORTED_VERSION = 311;
export const RNQS_SETTINGS_DATA_LENGTH = 51;

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function computeCrc32(bytes: Uint8Array, length: number): number {
  let crc = 0xffffffff;
  for (let i = 0; i < length; i++) {
    crc = (CRC32_TABLE[(crc ^ (bytes[i] ?? 0)) & 0xff] ?? 0) ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export const encodeBase64Bytes = Schema.encodeSync(Schema.Uint8ArrayFromBase64);
const decodeBase64 = Schema.decodeUnknownOption(Schema.Uint8ArrayFromBase64);

export function decodeBase64Bytes(input: string): Uint8Array {
  if (!input || input.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(input)) {
    throw new Error("Invalid base64 payload or padding in .rnqs settings.");
  }
  const bytes = decodeBase64(input);
  if (Option.isNone(bytes) || encodeBase64Bytes(bytes.value) !== input) {
    throw new Error("Non-canonical base64 padding bits in .rnqs settings.");
  }
  return bytes.value;
}

function makeByteSelected(...bools: readonly boolean[]): number {
  let result = 0;
  for (let i = 0; i < bools.length; i++) {
    if (bools[i]) {
      result |= 1 << i;
    }
  }
  return result;
}

function writeInt32BE(buf: Uint8Array, offset: number, value: number): void {
  const v = value >>> 0;
  buf[offset] = (v >>> 24) & 0xff;
  buf[offset + 1] = (v >>> 16) & 0xff;
  buf[offset + 2] = (v >>> 8) & 0xff;
  buf[offset + 3] = v & 0xff;
}

function readInt32BE(buf: Uint8Array, offset: number): number {
  return (
    (((buf[offset] ?? 0) << 24) |
      ((buf[offset + 1] ?? 0) << 16) |
      ((buf[offset + 2] ?? 0) << 8) |
      (buf[offset + 3] ?? 0)) >>>
    0
  );
}

function writeUint16LE(buf: Uint8Array, offset: number, value: number): void {
  buf[offset] = value & 0xff;
  buf[offset + 1] = (value >>> 8) & 0xff;
}

function readUint16LE(buf: Uint8Array, offset: number): number {
  return (buf[offset] ?? 0) | ((buf[offset + 1] ?? 0) << 8);
}

const EXP_CURVES: readonly ExpCurve[] = [
  "medium_fast",
  "erratic",
  "fluctuating",
  "medium_slow",
  "fast",
  "slow",
];

function expCurveFromByte(value: number): ExpCurve {
  const curve = EXP_CURVES[value];
  if (!curve) throw new Error("Invalid EXP curve byte in .rnqs settings: " + value);
  return curve;
}

function genRestrictionsToInt(g: GenRestrictions): number {
  return makeByteSelected(
    g.allowGen1,
    g.allowGen2,
    g.allowGen3,
    g.allowGen4,
    g.allowGen5,
    g.allowGen6,
    g.allowGen7,
    g.allowEvolutionaryRelatives,
  );
}

function genRestrictionsFromInt(mask: number, limitPokemon: boolean): GenRestrictions {
  if (mask === 0 && !limitPokemon) {
    return { ...DEFAULT_GEN_RESTRICTIONS };
  }
  return {
    allowGen1: (mask & 1) !== 0,
    allowGen2: (mask & 2) !== 0,
    allowGen3: (mask & 4) !== 0,
    allowGen4: (mask & 8) !== 0,
    allowGen5: (mask & 16) !== 0,
    allowGen6: (mask & 32) !== 0,
    allowGen7: (mask & 64) !== 0,
    allowEvolutionaryRelatives: (mask & 128) !== 0,
  };
}

function clampInt(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.trunc(value)));
}

const decodeValidatedRandomizerSettings = Schema.decodeUnknownSync(RandomizerSettingsSchema);

// PokeRandoZX numbers bits from the least significant bit of each byte.
// Each mode sets exactly one flag, sometimes across different bytes.
type Bit = readonly [byte: number, bit: number];

const FLAGS = {
  changeImpossibleEvolutions: [0, 0],
  updateMoves: [0, 1],
  updateMovesLegacy: [0, 2],
  randomizeTrainerNames: [0, 3],
  randomizeTrainerClassNames: [0, 4],
  makeEvolutionsEasier: [0, 5],
  removeTimeBasedEvolutions: [0, 6],
  baseStatsFollowEvolutions: [1, 0],
  standardizeExpCurves: [1, 4],
  updateBaseStats: [1, 5],
  baseStatsFollowMegaEvolutions: [1, 6],
  assignEvoStatsRandomly: [1, 7],
  raceMode: [2, 3],
  limitPokemon: [2, 5],
  typesFollowMegaEvolutions: [2, 6],
  dualTypeOnly: [2, 7],
  allowWonderGuard: [3, 2],
  abilitiesFollowEvolutions: [3, 3],
  banTrappingAbilities: [3, 4],
  banNegativeAbilities: [3, 5],
  banBadAbilities: [3, 6],
  abilitiesFollowMegaEvolutions: [3, 7],
  randomizeStartersHeldItems: [4, 4],
  banBadRandomStarterHeldItems: [4, 5],
  allowStarterAltFormes: [4, 6],
  startWithGuaranteedMoves: [11, 4],
  reorderDamagingMoves: [11, 5],
  movesetsForceGoodDamaging: [12, 7],
  trainersForceFullyEvolved: [14, 7],
  useTimeBasedEncounters: [15, 7],
  useMinimumCatchRate: [16, 0],
  blockWildLegendaries: [16, 1],
  randomizeWildPokemonHeldItems: [16, 3],
  banBadRandomWildPokemonHeldItems: [16, 4],
  balanceShakingGrass: [16, 7],
  limitMainGameLegendaries: [17, 4],
  limit600: [17, 5],
  allowStaticAltFormes: [17, 6],
  swapStaticMegaEvos: [17, 7],
  tmLevelUpMoveSanity: [18, 5],
  keepFieldMoveTMs: [18, 6],
  fullHMCompat: [19, 0],
  tmsFollowEvolutions: [19, 1],
  tutorFollowEvolutions: [19, 2],
  tmsForceGoodDamaging: [20, 7],
  tutorLevelUpMoveSanity: [21, 5],
  keepFieldMoveTutors: [21, 6],
  tutorsForceGoodDamaging: [22, 7],
  randomizeInGameTradesItems: [23, 2],
  randomizeInGameTradesIVs: [23, 3],
  randomizeInGameTradesNicknames: [23, 4],
  randomizeInGameTradesOTs: [23, 5],
  banBadRandomFieldItems: [24, 3],
  randomizeMovePowers: [25, 0],
  randomizeMoveAccuracies: [25, 1],
  randomizeMovePPs: [25, 2],
  randomizeMoveTypes: [25, 3],
  randomizeMoveCategory: [25, 4],
  correctStaticMusic: [25, 5],
  evosSimilarStrength: [26, 2],
  evosSameTyping: [26, 3],
  evosMaxThreeStages: [26, 4],
  evosForceChange: [26, 5],
  evosAllowAltFormes: [26, 6],
  trainersUsePokemonOfSimilarStrength: [27, 0],
  rivalCarriesStarterThroughout: [27, 1],
  trainersMatchTypingDistribution: [27, 2],
  trainersBlockLegendaries: [27, 3],
  trainersBlockEarlyWonderGuard: [27, 4],
  swapTrainerMegaEvos: [27, 5],
  shinyChance: [27, 6],
  betterTrainerMovesets: [27, 7],
  trainersLevelModified: [36, 7],
  banBadRandomShopItems: [37, 3],
  banRegularShopItems: [37, 4],
  banOPShopItems: [37, 5],
  balanceShopPrices: [37, 6],
  guaranteeEvolutionItems: [37, 7],
  wildLevelsModified: [38, 7],
  blockBrokenMovesetMoves: [39, 3],
  blockBrokenTMMoves: [39, 4],
  blockBrokenTutorMoves: [39, 5],
  allowTrainerAlternateFormes: [39, 6],
  allowWildAltFormes: [39, 7],
  doubleBattleMode: [40, 0],
  weighDuplicateAbilitiesTogether: [40, 7],
  evolutionMovesForAll: [41, 6],
  guaranteeXItems: [41, 7],
  randomizeTotemHeldItems: [42, 6],
  allowTotemAltFormes: [42, 7],
  totemLevelsModified: [43, 7],
  staticLevelModified: [47, 7],
  randomizeHeldItemsForBossTrainerPokemon: [48, 0],
  randomizeHeldItemsForImportantTrainerPokemon: [48, 1],
  randomizeHeldItemsForRegularTrainerPokemon: [48, 2],
  consumableItemsOnlyForTrainerPokemon: [48, 3],
  sensibleItemsOnlyForTrainerPokemon: [48, 4],
  highestLevelOnlyGetsItemsForTrainerPokemon: [48, 5],
  ensureTwoAbilities: [48, 6],
  banBadRandomPickupItems: [49, 2],
  banIrregularAltFormes: [49, 3],
} satisfies Record<RandomizerSettingKey<boolean>, Bit>;

type ZxModeValue<K extends Exclude<RandomizerSettingKey<string>, "selectedExpCurve">> =
  K extends "tmsHmsCompatibilityMod" ? MoveCompatMod : RandomizerSettings[K];

const MODES = {
  baseStatisticsMod: { unchanged: [1, 3], shuffle: [1, 2], random: [1, 1] },
  expCurveMod: { legendaries: [39, 0], strong_legendaries: [39, 1], all: [39, 2] },
  typesMod: { unchanged: [2, 2], random_follow_evolutions: [2, 0], completely_random: [2, 1] },
  abilitiesMod: { unchanged: [3, 0], randomize: [3, 1] },
  evolutionsMod: { unchanged: [26, 0], random: [26, 1], random_every_level: [26, 7] },
  startersMod: {
    unchanged: [4, 2],
    custom: [4, 0],
    completely_random: [4, 1],
    random_with_two_evolutions: [4, 3],
  },
  staticPokemonMod: {
    unchanged: [17, 0],
    random_matching: [17, 1],
    completely_random: [17, 2],
    similar_strength: [17, 3],
  },
  inGameTradesMod: {
    unchanged: [23, 6],
    randomize_given: [23, 1],
    randomize_given_and_requested: [23, 0],
  },
  movesetsMod: {
    unchanged: [11, 2],
    random_prefer_same_type: [11, 1],
    completely_random: [11, 0],
    metronome_only: [11, 3],
  },
  trainersMod: {
    unchanged: [13, 0],
    random: [13, 1],
    distributed: [13, 2],
    main_playthrough: [13, 3],
    type_themed: [13, 4],
    type_themed_elite4_gyms: [13, 5],
  },
  wildPokemonMod: {
    unchanged: [15, 6],
    random: [15, 5],
    area_mapping: [15, 1],
    global_mapping: [15, 4],
  },
  totemPokemonMod: { unchanged: [42, 0], random: [42, 1], similar_strength: [42, 2] },
  allyPokemonMod: { unchanged: [42, 3], random: [42, 4], similar_strength: [42, 5] },
  auraMod: { unchanged: [41, 3], random: [41, 4], same_strength: [41, 5] },
  tmsMod: { unchanged: [18, 4], random: [18, 3] },
  tmsHmsCompatibilityMod: {
    unchanged: [18, 2],
    random_prefer_type: [18, 1],
    completely_random: [18, 0],
    full: [18, 7],
  },
  moveTutorMovesMod: { unchanged: [21, 4], random: [21, 3] },
  moveTutorsCompatibilityMod: {
    unchanged: [21, 2],
    random_prefer_type: [21, 1],
    completely_random: [21, 0],
    full: [21, 7],
  },
  fieldItemsMod: { unchanged: [24, 2], shuffle: [24, 1], random: [24, 0], random_even: [24, 4] },
  shopItemsMod: { unchanged: [37, 2], shuffle: [37, 1], random: [37, 0] },
  pickupItemsMod: { unchanged: [49, 1], random: [49, 0] },
  wildPokemonRestrictionMod: {
    none: [15, 2],
    similar_strength: [16, 2],
    catch_em_all: [15, 0],
    type_theme_areas: [15, 3],
  },
} satisfies {
  [K in Exclude<RandomizerSettingKey<string>, "selectedExpCurve">]: Record<ZxModeValue<K>, Bit>;
};

function toZxRandomizerSettings(settings: RandomizerSettings): RandomizerSettings {
  if (settings.tmsHmsCompatibilityMod !== "vanilla_by_move") {
    return settings;
  }
  return {
    ...settings,
    tmsHmsCompatibilityMod: "unchanged",
    tmsFollowEvolutions: false,
  };
}

export function encodeRnqsString(
  settings: RandomizerSettings,
  options?: { readonly romName?: string; readonly customNamesChecksum?: number },
): string {
  const zx = toZxRandomizerSettings(settings);
  const romNameStr = options?.romName ?? "";
  const romNameBytes = new Uint8Array(Math.min(255, romNameStr.length));
  for (let i = 0; i < romNameBytes.length; i++) {
    const code = romNameStr.charCodeAt(i);
    romNameBytes[i] = code <= 0x7f ? code : 0x3f;
  }

  const payloadLen = RNQS_SETTINGS_DATA_LENGTH + 1 + romNameBytes.length;
  const out = new Uint8Array(payloadLen + 8);

  writeUint16LE(out, 5, clampInt(zx.customStarters[0], 0, 2000));
  writeUint16LE(out, 7, clampInt(zx.customStarters[1], 0, 2000));
  writeUint16LE(out, 9, clampInt(zx.customStarters[2], 0, 2000));
  out[11] = (clampInt(zx.guaranteedMoveCount, 2, 4) - 2) << 6;
  out[12] = clampInt(zx.movesetsGoodDamagingPercent, 0, 100);
  out[14] = clampInt(zx.trainersForceFullyEvolvedLevel, 1, 100);
  out[20] = clampInt(zx.tmsGoodDamagingPercent, 0, 100);
  out[22] = clampInt(zx.tutorsGoodDamagingPercent, 0, 100);
  writeInt32BE(out, 28, zx.limitPokemon ? genRestrictionsToInt(zx.genRestrictions) : 0);
  writeInt32BE(out, 32, zx.miscTweaksMask);
  out[36] = clampInt(zx.trainersLevelModifier, -50, 50) + 50;
  out[38] = clampInt(zx.wildLevelModifier, -50, 50) + 50;
  out[40] =
    (clampInt(zx.additionalBossTrainerPokemon, 0, 5) << 1) |
    (clampInt(zx.additionalImportantTrainerPokemon, 0, 5) << 4);
  out[41] = clampInt(zx.additionalRegularTrainerPokemon, 0, 5);
  out[43] = clampInt(zx.totemLevelModifier, -50, 50) + 50;
  out[44] = clampInt(zx.updateBaseStatsToGeneration, 0, 9);
  out[45] = clampInt(zx.updateMovesToGeneration, 0, 9);
  out[46] = EXP_CURVES.indexOf(zx.selectedExpCurve);
  out[47] = clampInt(zx.staticLevelModifier, -50, 50) + 50;
  out[50] =
    clampInt(zx.eliteFourUniquePokemonNumber, 0, 2) |
    ((clampInt(zx.minimumCatchRateLevel, 1, 5) - 1) << 3);

  const setBit = ([offset, bit]: Bit) => {
    out[offset] = (out[offset] ?? 0) | (1 << bit);
  };
  for (const key of Records.keys(FLAGS)) {
    if (zx[key]) setBit(FLAGS[key]);
  }
  for (const key of Records.keys(MODES)) {
    for (const [mode, position] of Object.entries(MODES[key])) {
      if (zx[key] === mode) setBit(position);
    }
  }

  out[RNQS_SETTINGS_DATA_LENGTH] = romNameBytes.length;
  out.set(romNameBytes, RNQS_SETTINGS_DATA_LENGTH + 1);

  const crc = computeCrc32(out, payloadLen);
  writeInt32BE(out, payloadLen, crc);
  writeInt32BE(out, payloadLen + 4, options?.customNamesChecksum ?? 0);

  return encodeBase64Bytes(out);
}

export function encodeRnqsBytes(
  settings: RandomizerSettings,
  options?: {
    readonly version?: 321 | 322;
    readonly romName?: string;
    readonly customNamesChecksum?: number;
  },
): Uint8Array {
  const version = options?.version ?? RNQS_ENCODE_VERSION;
  const b64 = encodeRnqsString(settings, options);
  const out = new Uint8Array(8 + b64.length);
  writeInt32BE(out, 0, version);
  writeInt32BE(out, 4, b64.length);
  for (let i = 0; i < b64.length; i++) {
    out[8 + i] = b64.charCodeAt(i);
  }
  return out;
}

function getSettingsDataLengthForVersion(version: number): number {
  if (version < 314) return 46;
  if (version < 315) return 48;
  if (version < 317) return 49;
  if (version < 319) return 50;
  return RNQS_SETTINGS_DATA_LENGTH;
}

function validateRawSettingsBlockStructure(data: Uint8Array, settingsDataLength: number): void {
  if (data.length < settingsDataLength + 9) {
    throw new Error("Invalid .rnqs payload: data block is too short.");
  }
  const payloadLen = data.length - 8;
  const expectedCrc = readInt32BE(data, payloadLen);
  const actualCrc = computeCrc32(data, payloadLen);
  if (expectedCrc !== actualCrc) {
    throw new Error("Invalid .rnqs payload: CRC-32 checksum mismatch.");
  }
  const romNameLen = data[settingsDataLength] ?? 0;
  if (settingsDataLength + 1 + romNameLen !== payloadLen) {
    throw new Error("Invalid .rnqs payload: unexpected ROM name length.");
  }
  for (let i = 0; i < romNameLen; i++) {
    const ch = data[settingsDataLength + 1 + i] ?? 0;
    if (ch > 0x7f) {
      throw new Error("Invalid .rnqs payload: non-ASCII character in ROM name.");
    }
  }
}

function upgradeLegacySettingsBlock(oldVersion: number, raw: Uint8Array): Uint8Array {
  const buf = new Uint8Array(Math.max(256, raw.length + 16));
  buf.set(raw, 0);
  let len = raw.length;

  const insertByte = (position: number, value: number) => {
    for (let j = len; j > position; j--) {
      buf[j] = buf[j - 1] ?? 0;
    }
    buf[position] = value & 0xff;
    len++;
  };

  if (oldVersion < 314) {
    insertByte(46, 0);
    insertByte(47, 50);
  }

  if (oldVersion < 315) {
    const oldTweaks = readInt32BE(buf, 32);
    writeInt32BE(buf, 32, oldTweaks & ~MISC_TWEAK_BITS.forceChallengeMode);
    insertByte(48, 0);
  }

  if (oldVersion < 317) {
    insertByte(49, 0);
    const genMask = readInt32BE(buf, 28) & 127;
    writeInt32BE(buf, 28, genMask);
  }

  if (oldVersion < 319) {
    for (const offset of [5, 7, 9]) {
      writeUint16LE(buf, offset, (readUint16LE(buf, offset) + 1) & 0xffff);
    }
    insertByte(50, 0);
  }

  if (oldVersion < 321) {
    const oldMinCatchRate = (((buf[16] ?? 0) & 0x60) >>> 5) + 1;
    buf[16] = (buf[16] ?? 0) & ~0x60;
    buf[50] = (buf[50] ?? 0) | ((oldMinCatchRate - 1) << 3);
  }

  const crc = computeCrc32(buf, len - 8);
  writeInt32BE(buf, len - 8, crc);
  return buf.slice(0, len);
}

export function decodeRnqsString(settingsString: string): RandomizerSettings {
  const data = decodeBase64Bytes(settingsString);
  return decodeSettingsDataBlock(data);
}

function decodeSettingsDataBlock(data: Uint8Array): RandomizerSettings {
  validateRawSettingsBlockStructure(data, RNQS_SETTINGS_DATA_LENGTH);

  const b = (idx: number) => data[idx] ?? 0;

  const customStarter = (offset: number): number => {
    const raw = readUint16LE(data, offset);
    if (raw === 0xffff) return 0;
    if (raw > 2000) {
      throw new Error(`Out-of-range custom starter index in .rnqs settings: ${raw}`);
    }
    return raw;
  };

  const genMask = readInt32BE(data, 28);
  const rawTweaks = readInt32BE(data, 32);
  if ((rawTweaks & 0x80000000) !== 0) {
    throw new Error("Invalid .rnqs payload: negative misc tweaks bitmask.");
  }
  const miscTweaksMask = rawTweaks;

  const isSet = ([offset, bit]: Bit) => (b(offset) & (1 << bit)) !== 0;
  const flags = Records.map(FLAGS, isSet);
  const modes = Records.map(MODES, (options, key) => {
    const matches = Object.entries(options).filter(([, position]) => isSet(position));
    if (matches.length > 1) {
      throw new Error('Conflicting enum bits in .rnqs field "' + key + '".');
    }
    return matches[0]?.[0] ?? DEFAULT_RANDOMIZER_SETTINGS[key];
  });

  return decodeValidatedRandomizerSettings({
    ...flags,
    ...modes,
    genRestrictions: genRestrictionsFromInt(genMask, flags.limitPokemon),
    updateBaseStatsToGeneration: b(44),
    selectedExpCurve: expCurveFromByte(b(46)),
    customStarters: [customStarter(5), customStarter(7), customStarter(9)],
    staticLevelModifier: (b(47) & 0x7f) - 50,
    updateMovesToGeneration: b(45),
    guaranteedMoveCount: ((b(11) & 0xc0) >>> 6) + 2,
    movesetsGoodDamagingPercent: b(12) & 0x7f,
    trainersForceFullyEvolvedLevel: b(14) & 0x7f,
    trainersLevelModifier: (b(36) & 0x7f) - 50,
    eliteFourUniquePokemonNumber: b(50) & 0x07,
    additionalBossTrainerPokemon: (b(40) & 0x0e) >>> 1,
    additionalImportantTrainerPokemon: (b(40) & 0x70) >>> 4,
    additionalRegularTrainerPokemon: b(41) & 0x07,
    minimumCatchRateLevel: ((b(50) & 0x38) >>> 3) + 1,
    wildLevelModifier: (b(38) & 0x7f) - 50,
    totemLevelModifier: (b(43) & 0x7f) - 50,
    tmsGoodDamagingPercent: b(20) & 0x7f,
    tutorsGoodDamagingPercent: b(22) & 0x7f,
    miscTweaksMask,
  });
}

export function decodeRnqsBytes(bytes: Uint8Array): {
  readonly version: number;
  readonly settings: RandomizerSettings;
} {
  if (bytes.length < 16) {
    throw new Error("Invalid .rnqs file: file is too small.");
  }
  const version = readInt32BE(bytes, 0);
  if (version < RNQS_MIN_SUPPORTED_VERSION) {
    throw new Error(
      `Unsupported .rnqs version (${version}). Only Universal Pokemon Randomizer ZX v4.0+ files are supported.`,
    );
  }
  if (version > RNQS_MAX_SUPPORTED_VERSION) {
    throw new Error(
      `Unsupported .rnqs version (${version}). This file was created by a newer version of PokeRandoZX.`,
    );
  }
  const strLength = readInt32BE(bytes, 4);
  if (strLength <= 0 || 8 + strLength !== bytes.length) {
    throw new Error("Invalid .rnqs file: declared settings length does not match file size.");
  }
  let settingsString = "";
  for (let i = 0; i < strLength; i++) {
    const ch = bytes[8 + i] ?? 0;
    if (ch > 0x7f) {
      throw new Error("Invalid .rnqs file: non-ASCII character in encoded settings string.");
    }
    settingsString += String.fromCharCode(ch);
  }

  let data = decodeBase64Bytes(settingsString);
  const originalDataLength = getSettingsDataLengthForVersion(version);
  validateRawSettingsBlockStructure(data, originalDataLength);
  if (version < RNQS_ENCODE_VERSION) {
    data = upgradeLegacySettingsBlock(version, data);
  }
  return {
    version,
    settings: decodeSettingsDataBlock(data),
  };
}

export function decodeRnqsFromBase64(bytesBase64: string): {
  readonly version: number;
  readonly settings: RandomizerSettings;
} {
  return decodeRnqsBytes(decodeBase64Bytes(bytesBase64));
}

export function decodeEffectivePresetSettings(preset: {
  readonly bytesBase64: string;
  readonly postOptions?: Readonly<Record<string, unknown>> | null;
}): {
  readonly version: number;
  readonly settings: RandomizerSettings;
  readonly postOptions: RandomizerPostOptions | null;
} {
  const decoded = decodeRnqsFromBase64(preset.bytesBase64);
  const postOptions = decodeRandomizerPostOptions(preset.postOptions);
  return {
    version: decoded.version,
    settings: applyRandomizerPostOptions(decoded.settings, postOptions),
    postOptions,
  };
}
