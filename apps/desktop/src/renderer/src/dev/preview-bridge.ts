import {
  DEFAULT_RANDOMIZER_SETTINGS,
  DEFAULT_RUN_RULES,
  DEFAULT_SYNC_SERVER_URL,
  LEVEL_CAP_RULE_ADJUSTED_HARDCORE,
  MISC_TWEAK_BITS,
  encodeBase64Bytes,
  encodeRnqsBytes,
  type ApplyBagEditsInput,
  type AttemptCheckpointRecord,
  type AttemptRecord,
  type AttemptTrackerView,
  type ChallengeWithAttempts,
  type DecodedBoxPokemon,
  type DecodedPartyPokemon,
  type EditablePartyPokemon,
  type LevelCapOverride,
  type LiveBagState,
  type LiveGameState,
  type LivePokemonEditorState,
  type LiveSessionStatus,
  type RandomizerPresetRecord,
  type RomLibraryEntry,
  type RulePresetRecord,
  type SoulLinkRoomSnapshot,
  type ToolSettings,
  type ToolStatus,
  type TrackedPokemonView,
} from "@lockin/domain";
import type { LockinDesktopApi } from "../../../preload/api.ts";

export type PreviewScenario =
  | "live-battle"
  | "live-overworld"
  | "live-double-battle"
  | "live-warnings"
  | "lobby"
  | "challenges"
  | "randomizer"
  | "empty";

const NOW = 1_743_000_000_000;
const PLATINUM_SHA = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
const FIRERED_SHA = "2c26b46b68ffc68ff99b453c1d30413413422d706483bfa0f98a5e886266e7ae";

const SAMPLE_PLATINUM_RANDOMIZER_SETTINGS = {
  ...DEFAULT_RANDOMIZER_SETTINGS,
  startersMod: "random_with_two_evolutions" as const,
  wildPokemonMod: "area_mapping" as const,
  wildPokemonRestrictionMod: "similar_strength" as const,
  useMinimumCatchRate: true,
  minimumCatchRateLevel: 3,
  trainersMod: "type_themed_elite4_gyms" as const,
  trainersUsePokemonOfSimilarStrength: true,
  trainersForceFullyEvolved: true,
  trainersForceFullyEvolvedLevel: 36,
  trainersLevelModified: true,
  trainersLevelModifier: 15,
  betterTrainerMovesets: true,
  changeImpossibleEvolutions: true,
  makeEvolutionsEasier: true,
  tmsMod: "random" as const,
  tmsForceGoodDamaging: true,
  tmsGoodDamagingPercent: 50,
  fieldItemsMod: "random_even" as const,
  banBadRandomFieldItems: true,
  miscTweaksMask:
    MISC_TWEAK_BITS.fastestText |
    MISC_TWEAK_BITS.lowerCasePokemonNames |
    MISC_TWEAK_BITS.runWithoutRunningShoes |
    MISC_TWEAK_BITS.fasterHpAndExpBars |
    MISC_TWEAK_BITS.fastDistortionWorld,
};

const SAMPLE_FIRERED_RANDOMIZER_SETTINGS = {
  ...DEFAULT_RANDOMIZER_SETTINGS,
  startersMod: "completely_random" as const,
  abilitiesMod: "randomize" as const,
  banTrappingAbilities: true,
  banNegativeAbilities: true,
  typesMod: "random_follow_evolutions" as const,
  wildPokemonMod: "random" as const,
  wildPokemonRestrictionMod: "catch_em_all" as const,
  trainersMod: "random" as const,
  rivalCarriesStarterThroughout: true,
  movesetsMod: "random_prefer_same_type" as const,
  startWithGuaranteedMoves: true,
  guaranteedMoveCount: 4,
  reorderDamagingMoves: true,
  changeImpossibleEvolutions: true,
  miscTweaksMask:
    MISC_TWEAK_BITS.fastestText |
    MISC_TWEAK_BITS.nationalDexAtStart |
    MISC_TWEAK_BITS.runningShoesIndoors |
    MISC_TWEAK_BITS.lowerCasePokemonNames,
};

const SAMPLE_EXTERNAL_RNQS_SETTINGS = {
  ...DEFAULT_RANDOMIZER_SETTINGS,
  startersMod: "random_with_two_evolutions" as const,
  wildPokemonMod: "random" as const,
  wildPokemonRestrictionMod: "similar_strength" as const,
  trainersMod: "random" as const,
  trainersUsePokemonOfSimilarStrength: true,
  changeImpossibleEvolutions: true,
  miscTweaksMask: MISC_TWEAK_BITS.fastestText | MISC_TWEAK_BITS.lowerCasePokemonNames,
};

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function sha256Hex(data: Uint8Array): string {
  const paddedLen = Math.ceil((data.length + 9) / 64) * 64;
  const buf = new Uint8Array(paddedLen);
  buf.set(data);
  buf[data.length] = 0x80;
  const view = new DataView(buf.buffer);
  const bitLen = data.length * 8;
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x1_0000_0000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;
  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const w15 = w[i - 15] ?? 0;
      const w2 = w[i - 2] ?? 0;
      const s0 = ((w15 >>> 7) | (w15 << 25)) ^ ((w15 >>> 18) | (w15 << 14)) ^ (w15 >>> 3);
      const s1 = ((w2 >>> 17) | (w2 << 15)) ^ ((w2 >>> 19) | (w2 << 13)) ^ (w2 >>> 10);
      w[i] = ((w[i - 16] ?? 0) + s0 + (w[i - 7] ?? 0) + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i += 1) {
      const s1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + s1 + ch + (SHA256_K[i] ?? 0) + (w[i] ?? 0)) >>> 0;
      const s0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (s0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7].map((n) => n.toString(16).padStart(8, "0")).join("");
}

function parseScenario(): PreviewScenario {
  const raw = new URLSearchParams(window.location.search).get("scenario");
  if (
    raw === "lobby" ||
    raw === "challenges" ||
    raw === "randomizer" ||
    raw === "empty" ||
    raw === "live-battle" ||
    raw === "live-overworld" ||
    raw === "live-double-battle" ||
    raw === "live-warnings"
  ) {
    return raw;
  }
  return "live-battle";
}

function makePartyMon(input: {
  readonly slot: number;
  readonly pid: number;
  readonly speciesId: number;
  readonly speciesName: string;
  readonly nickname: string;
  readonly level: number;
  readonly hp: number;
  readonly maxHp: number;
  readonly metLocationId: number;
  readonly metLocationName: string;
  readonly abilityId: number;
  readonly abilityName: string;
  readonly heldItemId?: number;
  readonly heldItemName?: string | null;
  readonly isShiny?: boolean;
  readonly statusConditions?: readonly (
    | "sleep"
    | "poison"
    | "burn"
    | "freeze"
    | "paralysis"
    | "toxic"
  )[];
}): DecodedPartyPokemon {
  const otId = 41892;
  const identityKey = `${input.pid}:${otId}`;
  return {
    identityKey,
    instanceKey: `${identityKey}:${input.speciesId}`,
    pid: input.pid,
    otId,
    speciesId: input.speciesId,
    speciesName: input.speciesName,
    nickname: input.nickname,
    displayName: input.nickname || input.speciesName,
    isNicknamed: input.nickname.length > 0 && input.nickname !== input.speciesName,
    isEgg: false,
    isShiny: input.isShiny ?? false,
    gender: input.slot % 2 === 0 ? "male" : "female",
    form: 0,
    abilityId: input.abilityId,
    abilityName: input.abilityName,
    heldItemId: input.heldItemId ?? 0,
    heldItemName: input.heldItemName ?? null,
    metLocationId: input.metLocationId,
    metLocationName: input.metLocationName,
    eggLocationId: 0,
    eggLocationName: null,
    metLevel: Math.max(5, input.level - 10),
    originGameId: 12,
    slot: input.slot,
    level: input.level,
    hp: input.hp,
    maxHp: input.maxHp,
    statusRaw: (input.statusConditions?.length ?? 0) > 0 ? 0x40 : 0,
    statusConditions: input.statusConditions ?? [],
  };
}

function buildSampleRomLibrary(): RomLibraryEntry[] {
  return [
    {
      id: "rom-plat-1",
      filePath: "C:\\ROMs\\Pokemon - Platinum Version (USA).nds",
      fileSize: 134_217_728,
      mtimeMs: NOW - 86_400_000,
      sha256: PLATINUM_SHA,
      system: "nds",
      gameId: "platinum",
      headerTitle: "POKEMON PL",
      gameCode: "CPUE",
      makerCode: "01",
      revision: 0,
      language: "en",
      memoryProfile: "cpud_rev0",
      available: true,
      createdAtMs: NOW - 86_400_000,
      updatedAtMs: NOW - 86_400_000,
    },
    {
      id: "rom-fr-1",
      filePath: "C:\\ROMs\\Pokemon - FireRed Version (USA).gba",
      fileSize: 16_777_216,
      mtimeMs: NOW - 172_800_000,
      sha256: FIRERED_SHA,
      system: "gba",
      gameId: "firered",
      headerTitle: "POKEMON FIRE",
      gameCode: "BPRE",
      makerCode: "01",
      revision: 0,
      language: "en",
      memoryProfile: "bprd_rev0",
      available: true,
      createdAtMs: NOW - 172_800_000,
      updatedAtMs: NOW - 172_800_000,
    },
  ];
}

function buildLiveParty(): readonly DecodedPartyPokemon[] {
  return [
    makePartyMon({
      slot: 0,
      pid: 100001,
      speciesId: 391,
      speciesName: "Monferno",
      nickname: "Sunburst",
      level: 22,
      hp: 47,
      maxHp: 64,
      metLocationId: 47,
      metLocationName: "Route 201",
      abilityId: 66,
      abilityName: "Blaze",
      heldItemId: 249,
      heldItemName: "Charcoal",
    }),
    makePartyMon({
      slot: 1,
      pid: 100002,
      speciesId: 397,
      speciesName: "Staravia",
      nickname: "Zephyr",
      level: 20,
      hp: 58,
      maxHp: 58,
      metLocationId: 48,
      metLocationName: "Route 202",
      abilityId: 22,
      abilityName: "Intimidate",
      isShiny: true,
    }),
    makePartyMon({
      slot: 2,
      pid: 100003,
      speciesId: 404,
      speciesName: "Luxio",
      nickname: "Volt",
      level: 20,
      hp: 31,
      maxHp: 61,
      metLocationId: 49,
      metLocationName: "Route 203",
      abilityId: 22,
      abilityName: "Intimidate",
      statusConditions: ["paralysis"],
    }),
    makePartyMon({
      slot: 3,
      pid: 100004,
      speciesId: 418,
      speciesName: "Buizel",
      nickname: "Riptide",
      level: 19,
      hp: 54,
      maxHp: 54,
      metLocationId: 51,
      metLocationName: "Route 205",
      abilityId: 33,
      abilityName: "Swift Swim",
      heldItemId: 155,
      heldItemName: "Oran Berry",
    }),
    makePartyMon({
      slot: 4,
      pid: 100005,
      speciesId: 315,
      speciesName: "Roselia",
      nickname: "Briar",
      level: 20,
      hp: 52,
      maxHp: 52,
      metLocationId: 60,
      metLocationName: "Eterna Forest",
      abilityId: 30,
      abilityName: "Natural Cure",
    }),
    makePartyMon({
      slot: 5,
      pid: 100006,
      speciesId: 436,
      speciesName: "Bronzor",
      nickname: "Aegis",
      level: 19,
      hp: 56,
      maxHp: 56,
      metLocationId: 65,
      metLocationName: "Wayward Cave",
      abilityId: 26,
      abilityName: "Levitate",
    }),
  ];
}

function buildBoxedPokemon(): readonly DecodedBoxPokemon[] {
  return [
    {
      identityKey: "100007:41892",
      instanceKey: "100007:41892:74",
      pid: 100007,
      otId: 41892,
      speciesId: 74,
      speciesName: "Geodude",
      nickname: "Pebble",
      displayName: "Pebble",
      isNicknamed: true,
      isEgg: false,
      isShiny: false,
      gender: "male",
      form: 0,
      abilityId: 69,
      abilityName: "Rock Head",
      heldItemId: 0,
      heldItemName: null,
      metLocationId: 56,
      metLocationName: "Oreburgh Gate",
      eggLocationId: 0,
      eggLocationName: null,
      metLevel: 7,
      originGameId: 12,
      box: 0,
      boxName: "BOX 1",
      slot: 0,
    },
    {
      identityKey: "100008:41892",
      instanceKey: "100008:41892:400",
      pid: 100008,
      otId: 41892,
      speciesId: 400,
      speciesName: "Bibarel",
      nickname: "Timber",
      displayName: "Timber",
      isNicknamed: true,
      isEgg: false,
      isShiny: false,
      gender: "female",
      form: 0,
      abilityId: 109,
      abilityName: "Unaware",
      heldItemId: 0,
      heldItemName: null,
      metLocationId: 50,
      metLocationName: "Route 204",
      eggLocationId: 0,
      eggLocationName: null,
      metLevel: 6,
      originGameId: 12,
      box: 1,
      boxName: "GRAVEYARD",
      slot: 0,
    },
  ];
}

function buildLiveGameState(
  party: readonly DecodedPartyPokemon[],
  scenario: PreviewScenario = "live-battle",
): LiveGameState {
  if (scenario === "live-overworld") {
    return {
      profile: "cpud_rev0",
      epoch: 4,
      seq: 1310,
      frame: 486_420,
      updatedAtMs: NOW,
      scene: "overworld",
      trainer: {
        tid: 41892,
        sid: 10294,
        badges: 0b00000001,
        badgeCount: 1,
        bossProgressMask: 0b11,
      },
      location: {
        mapHeaderId: 358,
        locationId: 20,
        name: "Route 205",
        settled: true,
      },
      hasPokeballs: true,
      party,
      boxedCount: 2,
      currentBox: 0,
      boxedPokemon: buildBoxedPokemon(),
      battle: null,
      e4HealingItemCount: null,
      repelSteps: 0,
      warning: null,
    };
  }

  if (scenario === "live-double-battle") {
    const doubleEnemies: readonly DecodedPartyPokemon[] = [
      makePartyMon({
        slot: 0,
        pid: 910001,
        speciesId: 432,
        speciesName: "Purugly",
        nickname: "Purugly",
        level: 21,
        hp: 44,
        maxHp: 68,
        metLocationId: 53,
        metLocationName: "Route 207",
        abilityId: 47,
        abilityName: "Thick Fat",
        heldItemId: 155,
        heldItemName: "Oran Berry",
      }),
      makePartyMon({
        slot: 1,
        pid: 910002,
        speciesId: 435,
        speciesName: "Skuntank",
        nickname: "Skuntank",
        level: 22,
        hp: 61,
        maxHp: 74,
        metLocationId: 53,
        metLocationName: "Route 207",
        abilityId: 106,
        abilityName: "Aftermath",
        statusConditions: ["burn"],
      }),
      makePartyMon({
        slot: 2,
        pid: 910003,
        speciesId: 42,
        speciesName: "Golbat",
        nickname: "Golbat",
        level: 20,
        hp: 0,
        maxHp: 60,
        metLocationId: 53,
        metLocationName: "Route 207",
        abilityId: 39,
        abilityName: "Inner Focus",
      }),
      makePartyMon({
        slot: 3,
        pid: 910004,
        speciesId: 436,
        speciesName: "Bronzor",
        nickname: "Bronzor",
        level: 21,
        hp: 58,
        maxHp: 58,
        metLocationId: 53,
        metLocationName: "Route 207",
        abilityId: 26,
        abilityName: "Levitate",
      }),
    ];

    return {
      profile: "cpud_rev0",
      epoch: 4,
      seq: 1322,
      frame: 489_105,
      updatedAtMs: NOW,
      scene: "battle",
      trainer: {
        tid: 41892,
        sid: 10294,
        badges: 0b00000011,
        badgeCount: 2,
        bossProgressMask: 0b111,
      },
      location: {
        mapHeaderId: 360,
        locationId: 22,
        name: "Route 207",
        settled: true,
      },
      hasPokeballs: true,
      party,
      boxedCount: 2,
      currentBox: 0,
      boxedPokemon: buildBoxedPokemon(),
      battle: {
        dtoAddr: 0x0226_1200,
        kind: "trainer",
        isDouble: true,
        isPartner: false,
        inLiveLoop: true,
        battleType: 0x05,
        outcome: "in_progress",
        rawOutcomeCode: 0,
        mapHeaderId: 360,
        locationId: 22,
        locationName: "Route 207",
        caughtBattlerIdx: -1,
        activeSlots: [0, 0, 1, 1],
        enemies: doubleEnemies,
        activeEnemyIndices: [0, 1],
        seenEnemyIndices: [0, 1, 2],
        trainerId: 404,
        trainerId2: 405,
        trainerItemsUsed: 1,
        playerItemsUsed: 0,
      },
      e4HealingItemCount: null,
      repelSteps: 0,
      warning: null,
    };
  }

  if (scenario === "live-warnings") {
    const wildEnemy: readonly DecodedPartyPokemon[] = [
      makePartyMon({
        slot: 0,
        pid: 920001,
        speciesId: 396,
        speciesName: "Starly",
        nickname: "Starly",
        level: 17,
        hp: 42,
        maxHp: 46,
        metLocationId: 52,
        metLocationName: "Route 206",
        abilityId: 51,
        abilityName: "Keen Eye",
      }),
    ];

    return {
      profile: "cpud_rev0",
      epoch: 5,
      seq: 1355,
      frame: 492_800,
      updatedAtMs: NOW,
      scene: "battle",
      trainer: {
        tid: 41892,
        sid: 10294,
        badges: 0b00000001,
        badgeCount: 1,
        bossProgressMask: 0b11,
      },
      location: {
        mapHeaderId: 359,
        locationId: 21,
        name: "Route 206",
        settled: true,
      },
      hasPokeballs: true,
      party,
      boxedCount: 2,
      currentBox: 0,
      boxedPokemon: buildBoxedPokemon(),
      battle: {
        dtoAddr: 0x0226_1200,
        kind: "wild",
        isDouble: false,
        isPartner: false,
        inLiveLoop: true,
        battleType: 0x00,
        outcome: "in_progress",
        rawOutcomeCode: 0,
        mapHeaderId: 359,
        locationId: 21,
        locationName: "Route 206",
        caughtBattlerIdx: -1,
        activeSlots: [0, 0, 6, 6],
        enemies: wildEnemy,
        activeEnemyIndices: [0],
        seenEnemyIndices: [0],
        trainerId: null,
        trainerId2: null,
        trainerItemsUsed: 0,
        playerItemsUsed: 0,
      },
      e4HealingItemCount: null,
      repelSteps: 0,
      warning: "Single-frame RAM tear skipped while fast-forwarding (recovered automatically).",
    };
  }

  const enemies: readonly DecodedPartyPokemon[] = [
    makePartyMon({
      slot: 0,
      pid: 900001,
      speciesId: 387,
      speciesName: "Turtwig",
      nickname: "Turtwig",
      level: 20,
      hp: 0,
      maxHp: 56,
      metLocationId: 10,
      metLocationName: "Eterna City",
      abilityId: 65,
      abilityName: "Overgrow",
    }),
    makePartyMon({
      slot: 1,
      pid: 900002,
      speciesId: 421,
      speciesName: "Cherrim",
      nickname: "Cherrim",
      level: 20,
      hp: 34,
      maxHp: 62,
      metLocationId: 10,
      metLocationName: "Eterna City",
      abilityId: 122,
      abilityName: "Flower Gift",
    }),
    makePartyMon({
      slot: 2,
      pid: 900003,
      speciesId: 407,
      speciesName: "Roserade",
      nickname: "Roserade",
      level: 22,
      hp: 65,
      maxHp: 65,
      metLocationId: 10,
      metLocationName: "Eterna City",
      abilityId: 30,
      abilityName: "Natural Cure",
      heldItemId: 158,
      heldItemName: "Sitrus Berry",
    }),
  ];

  return {
    profile: "cpud_rev0",
    epoch: 4,
    seq: 1284,
    frame: 482_190,
    updatedAtMs: NOW,
    scene: "battle",
    trainer: {
      tid: 41892,
      sid: 10294,
      badges: 0b00000001,
      badgeCount: 1,
      bossProgressMask: 0b11,
    },
    location: {
      mapHeaderId: 134,
      locationId: 9,
      name: "Eterna City Gym",
      settled: true,
    },
    hasPokeballs: true,
    party,
    boxedCount: 2,
    currentBox: 0,
    boxedPokemon: buildBoxedPokemon(),
    battle: {
      dtoAddr: 0x0226_1200,
      kind: "trainer",
      isDouble: false,
      isPartner: false,
      inLiveLoop: true,
      battleType: 0x04,
      outcome: "in_progress",
      rawOutcomeCode: 0,
      mapHeaderId: 134,
      locationId: 9,
      locationName: "Eterna City Gym",
      caughtBattlerIdx: -1,
      activeSlots: [0, 1, 6, 6],
      enemies,
      activeEnemyIndices: [1],
      seenEnemyIndices: [0, 1],
      trainerId: 317,
      trainerId2: null,
      trainerItemsUsed: 0,
      playerItemsUsed: 0,
    },
    e4HealingItemCount: null,
    repelSteps: 0,
    warning: null,
  };
}

function buildTrackedPokemon(party: readonly DecodedPartyPokemon[]): readonly TrackedPokemonView[] {
  const familyRoots: Record<number, number> = {
    391: 390,
    397: 396,
    404: 403,
    418: 418,
    315: 406,
    436: 436,
  };
  const areaKeys = ["loc:16", "loc:17", "loc:18", "loc:20", "loc:48", "loc:65"] as const;

  const partyViews: TrackedPokemonView[] = party.map((mon, idx) => {
    const areaKey = areaKeys[idx] ?? `loc:${mon.metLocationId}`;
    const slotKind = idx === 0 ? "starter" : "wild";
    return {
      pokemonId: `mon-${idx + 1}`,
      identityKey: mon.identityKey,
      instanceKey: mon.instanceKey,
      obtainedSpeciesId: familyRoots[mon.speciesId] ?? mon.speciesId,
      obtainedSpeciesName: mon.speciesName,
      currentSpeciesId: mon.speciesId,
      currentSpeciesName: mon.speciesName,
      familyRootId: familyRoots[mon.speciesId] ?? mon.speciesId,
      speciesHistory: [{ speciesId: mon.speciesId, speciesName: mon.speciesName }],
      nickname: mon.nickname,
      displayName: mon.displayName,
      isShiny: mon.isShiny,
      isEgg: false,
      originKind: idx === 0 ? "starter" : "wild_capture",
      areaKey,
      areaName: mon.metLocationName,
      metLocationId: mon.metLocationId,
      metLocationName: mon.metLocationName,
      eggLocationId: 0,
      eggLocationName: null,
      sourcePokemonId: null,
      sourceSpeciesId: null,
      status: "alive",
      unresolved: false,
      assignedSlot: {
        slotKey: `${areaKey}:${slotKind}:0`,
        areaKey,
        areaName: mon.metLocationName,
        slotKind,
        isAlternative: false,
      },
      death: null,
      preChallengeFaints: 0,
      overridden: false,
      location: "party",
      partySlot: mon.slot,
      box: null,
      boxName: null,
      level: mon.level,
      hp: mon.hp,
      maxHp: mon.maxHp,
      warnings: [],
      obtainedAtMs: NOW - (6 - idx) * 900_000,
    };
  });

  const boxedDead: TrackedPokemonView = {
    pokemonId: "mon-7",
    identityKey: "100008:41892",
    instanceKey: "100008:41892:400",
    obtainedSpeciesId: 399,
    obtainedSpeciesName: "Bidoof",
    currentSpeciesId: 400,
    currentSpeciesName: "Bibarel",
    familyRootId: 399,
    speciesHistory: [
      { speciesId: 399, speciesName: "Bidoof" },
      { speciesId: 400, speciesName: "Bibarel" },
    ],
    nickname: "Timber",
    displayName: "Timber",
    isShiny: false,
    isEgg: false,
    originKind: "wild_capture",
    areaKey: "loc:19",
    areaName: "Route 204",
    metLocationId: 19,
    metLocationName: "Route 204",
    eggLocationId: 0,
    eggLocationName: null,
    sourcePokemonId: null,
    sourceSpeciesId: null,
    status: "dead",
    unresolved: false,
    assignedSlot: {
      slotKey: "loc:19:wild:0",
      areaKey: "loc:19",
      areaName: "Route 204",
      slotKind: "wild",
      isAlternative: false,
    },
    death: {
      eventId: "evt-death-1",
      atMs: NOW - 1_200_000,
      level: 16,
      areaKey: "loc:47",
      areaName: "Valley Windworks",
      inBattle: true,
      battleKind: "trainer",
      opponentSpeciesId: 432,
      opponentSpeciesName: "Purugly",
      manual: false,
      reason: null,
    },
    preChallengeFaints: 0,
    overridden: false,
    location: "boxed",
    partySlot: null,
    box: 1,
    boxName: "GRAVEYARD",
    level: 16,
    hp: 0,
    maxHp: 54,
    warnings: [],
    obtainedAtMs: NOW - 4_200_000,
  };

  return [...partyViews, boxedDead];
}

function buildTrackerView(
  attemptId: string,
  party: readonly DecodedPartyPokemon[],
  levelCapOverride: LevelCapOverride | null = null,
  scenario: PreviewScenario = "live-battle",
): AttemptTrackerView {
  const pokemon = buildTrackedPokemon(party);
  const customCap = levelCapOverride?.kind === "custom" ? levelCapOverride.capLevel : null;
  const capLevel = customCap ?? 22;
  const isWarnings = scenario === "live-warnings";
  const isOverworld = scenario === "live-overworld";
  const isDouble = scenario === "live-double-battle";

  const lead = party[0];
  const currentAreaKey = isOverworld
    ? "loc:20"
    : isDouble
      ? "loc:22"
      : isWarnings
        ? "loc:21"
        : "loc:9";
  const currentAreaName = isOverworld
    ? "Route 205"
    : isDouble
      ? "Route 207"
      : isWarnings
        ? "Route 206"
        : "Eterna City Gym";

  return {
    attemptId,
    eventCount: 28,
    lastEventSeq: 28,
    challengeStarted: true,
    challengeStartTrigger: "pokeballs_obtained",
    challengeStartedAtSeq: 2,
    pokemon: isWarnings
      ? pokemon.map((mon, idx) =>
          idx === 5
            ? {
                ...mon,
                unresolved: true,
                assignedSlot: null,
                warnings: ["Needs encounter classification"],
              }
            : mon,
        )
      : pokemon,
    areaSlots: [
      {
        slotKey: "loc:16:wild:0",
        areaKey: "loc:16",
        areaName: "Route 201",
        encounterKind: "wild",
        status: "caught",
        primaryPokemonId: "mon-1",
        alternativePokemonIds: [],
        extraPokemonIds: [],
        failedEncounter: null,
        rerolls: [],
        overridden: false,
        overrideReason: null,
        firstSeenAtMs: NOW - 5_400_000,
        updatedAtMs: NOW - 5_400_000,
      },
      {
        slotKey: "loc:17:wild:0",
        areaKey: "loc:17",
        areaName: "Route 202",
        encounterKind: "wild",
        status: "caught",
        primaryPokemonId: "mon-2",
        alternativePokemonIds: [],
        extraPokemonIds: [],
        failedEncounter: null,
        rerolls: [],
        overridden: false,
        overrideReason: null,
        firstSeenAtMs: NOW - 4_800_000,
        updatedAtMs: NOW - 4_800_000,
      },
      {
        slotKey: "loc:18:wild:0",
        areaKey: "loc:18",
        areaName: "Route 203",
        encounterKind: "wild",
        status: "caught",
        primaryPokemonId: "mon-3",
        alternativePokemonIds: [],
        extraPokemonIds: [],
        failedEncounter: null,
        rerolls: [],
        overridden: false,
        overrideReason: null,
        firstSeenAtMs: NOW - 4_200_000,
        updatedAtMs: NOW - 4_200_000,
      },
      {
        slotKey: "loc:20:wild:0",
        areaKey: "loc:20",
        areaName: "Route 205",
        encounterKind: "wild",
        status: isOverworld ? "open" : "caught",
        primaryPokemonId: isOverworld ? null : "mon-4",
        alternativePokemonIds: [],
        extraPokemonIds: [],
        failedEncounter: null,
        rerolls: [],
        overridden: false,
        overrideReason: null,
        firstSeenAtMs: NOW - 3_600_000,
        updatedAtMs: NOW - 3_600_000,
      },
      {
        slotKey: "loc:21:wild:0",
        areaKey: "loc:21",
        areaName: "Route 206",
        encounterKind: "wild",
        status: isWarnings ? "open" : "failed",
        primaryPokemonId: null,
        alternativePokemonIds: [],
        extraPokemonIds: [],
        failedEncounter: isWarnings
          ? null
          : {
              eventId: "evt-fail-1",
              speciesId: 443,
              speciesName: "Gible",
              familyRootId: 443,
              level: 17,
              isShiny: false,
              outcome: "win",
              atMs: NOW - 600_000,
            },
        rerolls: [],
        overridden: false,
        overrideReason: null,
        firstSeenAtMs: NOW - 600_000,
        updatedAtMs: NOW - 600_000,
      },
    ],
    availableAreas: [
      { areaKey: "loc:16", areaName: "Route 201" },
      { areaKey: "loc:17", areaName: "Route 202" },
      { areaKey: "loc:18", areaName: "Route 203" },
      { areaKey: "loc:19", areaName: "Route 204" },
      { areaKey: "loc:20", areaName: "Route 205" },
      { areaKey: "loc:21", areaName: "Route 206" },
      { areaKey: "loc:48", areaName: "Eterna Forest" },
      { areaKey: "loc:65", areaName: "Wayward Cave" },
    ],
    excludedFamilyRootIds: [390, 396, 403, 418, 406, 436, 399, 443],
    lockedBranchKeys: [],
    occupiedSharedBaseRoots: [],
    wipes: [],
    warnings: isWarnings
      ? [
          {
            code: "dead_in_party",
            message: "Volt is marked dead via Soul Link but is still in your active party.",
            pokemonId: "mon-3",
          },
          {
            code: "unclassified_pokemon",
            message: "Aegis (Bronzor) has no assigned encounter slot yet.",
            pokemonId: "mon-6",
          },
        ]
      : [],
    liveEncounterHint: isWarnings
      ? {
          areaKey: "loc:21",
          areaName: "Route 206",
          encounterKind: "wild",
          slotStatus: "open",
          challengeStarted: true,
          attemptsUsed: 2,
          maxAttempts: 3,
          exemptFromDupes: false,
          linkBrokenReason: null,
          enemies: [
            {
              slot: 0,
              speciesId: 396,
              speciesName: "Starly",
              level: 17,
              isShiny: false,
              familyRootId: 396,
              isDuplicateFamily: true,
            },
          ],
        }
      : null,
    currentAreaKey,
    currentAreaName,
    activeRules: DEFAULT_RUN_RULES,
    e4ItemsUsed: 0,
    e4GauntletActive: false,
    fossilsClaimed: 0,
    badgesReached: isDouble ? 2 : 1,
    linkedStatusByPokemonId: {
      "mon-1": "alive",
      "mon-2": "alive",
      "mon-3": isWarnings ? "linked_dead" : "alive",
      "mon-4": "alive",
      "mon-5": "alive",
      "mon-6": "alive",
      "mon-7": "dead",
    },
    levelCap: {
      rule: LEVEL_CAP_RULE_ADJUSTED_HARDCORE,
      ruleLabel: "Adjusted Hardcore",
      ruleSummary: "1 Ace at cap, rest at cap −2",
      ruleSource: "room",
      active: true,
      source: levelCapOverride ? "override" : "auto",
      override: levelCapOverride,
      milestoneId: "pt-gym-2-gardenia",
      milestoneLabel: "Gym 2 · Gardenia",
      milestoneKind: "gym",
      capLevel,
      rawMilestoneAceLevel: 22,
      clampedFromPriorBoss: false,
      inBattleGraceActive: !isOverworld && !isWarnings,
      allMilestonesCleared: false,
      violations:
        isWarnings && lead
          ? [
              {
                instanceKey: lead.instanceKey,
                displayName: lead.displayName,
                level: lead.level,
                maxAllowedLevel: capLevel,
                reason: `${lead.displayName} is Lv ${lead.level}, above the Lv ${capLevel} cap for Gym 2 · Gardenia.`,
              },
            ]
          : [],
      milestones: [
        { id: "pt-gym-1-roark", label: "Gym 1 · Roark", kind: "gym", aceLevel: 14, defeated: true },
        {
          id: "pt-boss-mars-1",
          label: "Mars · Valley Windworks",
          kind: "boss",
          aceLevel: 17,
          defeated: true,
        },
        {
          id: "pt-gym-2-gardenia",
          label: "Gym 2 · Gardenia",
          kind: "gym",
          aceLevel: 22,
          defeated: false,
        },
        {
          id: "pt-boss-jupiter-1",
          label: "Jupiter · Galactic Eterna",
          kind: "boss",
          aceLevel: 23,
          defeated: false,
        },
        {
          id: "pt-gym-3-fantina",
          label: "Gym 3 · Fantina",
          kind: "gym",
          aceLevel: 26,
          defeated: false,
        },
      ],
    },
  };
}

function buildActiveRoomSnapshot(
  party: readonly DecodedPartyPokemon[],
  tracker: AttemptTrackerView,
  scenario: PreviewScenario = "live-battle",
): SoulLinkRoomSnapshot {
  const isWarnings = scenario === "live-warnings";
  const isOverworld = scenario === "live-overworld";
  const buizel = party[3];
  const lead = party[0];

  return {
    roomId: "room-plat-active",
    challengeId: "ch-plat-sl",
    serverUrl: DEFAULT_SYNC_SERVER_URL,
    roomCode: "PLTM-4829",
    roomName: "Platinum Chaos Link",
    hostMemberId: "member-luca",
    localMemberId: "member-luca",
    localDisplayName: "Luca",
    phase: "active",
    setup: {
      setupRevision: 3,
      gameId: "platinum",
      gameLabel: "Pokemon Platinum (EN)",
      preferredRomSha256: PLATINUM_SHA,
      preset: {
        fileName: "platinum_hardcore_v3.rnqs",
        sha256: "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08",
        bytesBase64: "TE9DS0lO",
      },
    },
    activeRunNumber: 3,
    nextRunVotes: isWarnings ? ["member-rando"] : [],
    localMatchedRomPath: "C:\\ROMs\\Pokemon - Platinum Version (USA).nds",
    localProvisioning: false,
    localProvisioningError: null,
    connectionState: "connected",
    lastError: null,
    projected: {
      roomCode: "PLTM-4829",
      roomName: "Platinum Chaos Link",
      runNumber: 3,
      rules: DEFAULT_RUN_RULES,
      appliedServerSeq: 84,
      localMemberId: "member-luca",
      members: [
        {
          memberId: "member-luca",
          displayName: "Luca",
          isLocal: true,
          joinedAtMs: NOW - 7_200_000,
          leftAtMs: null,
          boundAttemptId: "att-plat-3",
          connected: true,
          telemetry: {
            runNumber: 3,
            attemptId: "att-plat-3",
            scene: isOverworld ? "overworld" : "battle",
            areaKey: tracker.currentAreaKey,
            areaName: tracker.currentAreaName,
            badgeCount: scenario === "live-double-battle" ? 2 : 1,
            battle: isOverworld
              ? null
              : {
                  battleId: "b-317",
                  kind: isWarnings ? "wild" : "trainer",
                  outcome: "in_progress",
                  areaKey: tracker.currentAreaKey,
                  areaName: tracker.currentAreaName ?? "Eterna City Gym",
                  enemies: isWarnings
                    ? [{ speciesId: 396, speciesName: "Starly", level: 17, isShiny: false }]
                    : [{ speciesId: 421, speciesName: "Cherrim", level: 20, isShiny: false }],
                },
            party: party.map((m) => ({
              slot: m.slot,
              instanceKey: m.instanceKey,
              speciesId: m.speciesId,
              speciesName: m.speciesName,
              displayName: m.displayName,
              level: m.level,
              hp: m.hp,
              maxHp: m.maxHp,
              isShiny: m.isShiny,
              isEgg: false,
              primaryTypeId: m.speciesId === 418 ? 11 : null,
              primaryTypeName: m.speciesId === 418 ? "Water" : null,
              statusConditions: m.statusConditions,
            })),
            overLevelCapInstanceKeys: isWarnings && lead ? [lead.instanceKey] : [],
            updatedAtMs: NOW,
          },
          lobbyState: {
            availableGames: [
              { gameId: "platinum", gameLabel: "Pokemon Platinum (EN)", sha256: PLATINUM_SHA },
              { gameId: "firered", gameLabel: "Pokemon FireRed (EN)", sha256: FIRERED_SHA },
            ],
            readySetupRevision: 3,
            readiness: "ready",
            matchedRomLabel: "Pokemon Platinum (EN)",
            missingToolsReason: null,
          },
          tracker,
          pokemonEffectiveStatus: {
            "mon-1": "alive",
            "mon-2": "alive",
            "mon-3": isWarnings ? "linked_dead" : "alive",
            "mon-4": "alive",
            "mon-5": "alive",
            "mon-6": "alive",
            "mon-7": "dead",
          },
          linkedDeathDetails: isWarnings
            ? {
                "mon-3": {
                  deathEventId: "evt-rando-death-3",
                  allDeathEventIds: ["evt-rando-death-3"],
                  sourceMemberId: "member-rando",
                  sourceMemberName: "Rando",
                  sourcePokemonName: "Phantom",
                  groupId: "loc:18:wild:0",
                  inBattleGrace: false,
                },
              }
            : {},
          ...(isWarnings && buizel
            ? {
                partyMismatchByInstanceKey: {
                  [buizel.instanceKey]: "Linked partner Lyra (Kirlia) is currently boxed by Rando.",
                },
              }
            : {}),
        },
        {
          memberId: "member-rando",
          displayName: "Rando",
          isLocal: false,
          joinedAtMs: NOW - 7_100_000,
          leftAtMs: null,
          boundAttemptId: "att-rando-3",
          connected: true,
          telemetry: {
            runNumber: 3,
            attemptId: "att-rando-3",
            scene: "overworld",
            areaKey: "loc:48",
            areaName: "Eterna Forest",
            badgeCount: 1,
            battle: null,
            party: [
              {
                slot: 0,
                instanceKey: "r-1:394",
                speciesId: 394,
                speciesName: "Prinplup",
                displayName: "Skipper",
                level: 21,
                hp: 63,
                maxHp: 63,
                isShiny: false,
                isEgg: false,
                primaryTypeId: 11,
                primaryTypeName: "Water",
                statusConditions: [],
              },
              {
                slot: 1,
                instanceKey: "r-2:42",
                speciesId: 42,
                speciesName: "Golbat",
                displayName: "Sonar",
                level: 20,
                hp: 60,
                maxHp: 60,
                isShiny: false,
                isEgg: false,
                primaryTypeId: 4,
                primaryTypeName: "Poison",
                statusConditions: [],
              },
              {
                slot: 2,
                instanceKey: "r-3:93",
                speciesId: 93,
                speciesName: "Haunter",
                displayName: "Phantom",
                level: 20,
                hp: 49,
                maxHp: 52,
                isShiny: false,
                isEgg: false,
                primaryTypeId: 8,
                primaryTypeName: "Ghost",
                statusConditions: [],
              },
              {
                slot: 3,
                instanceKey: "r-4:281",
                speciesId: 281,
                speciesName: "Kirlia",
                displayName: "Lyra",
                level: 19,
                hp: 46,
                maxHp: 46,
                isShiny: false,
                isEgg: false,
                primaryTypeId: 14,
                primaryTypeName: "Psychic",
                statusConditions: [],
              },
              {
                slot: 4,
                instanceKey: "r-5:214",
                speciesId: 214,
                speciesName: "Heracross",
                displayName: "Beetle",
                level: 20,
                hp: 64,
                maxHp: 64,
                isShiny: false,
                isEgg: false,
                primaryTypeId: 7,
                primaryTypeName: "Bug",
                statusConditions: [],
              },
              {
                slot: 5,
                instanceKey: "r-6:208",
                speciesId: 208,
                speciesName: "Steelix",
                displayName: "Ironclad",
                level: 19,
                hp: 58,
                maxHp: 62,
                isShiny: false,
                isEgg: false,
                primaryTypeId: 9,
                primaryTypeName: "Steel",
                statusConditions: [],
              },
            ],
            overLevelCapInstanceKeys: [],
            updatedAtMs: NOW - 4000,
          },
          lobbyState: {
            availableGames: [
              { gameId: "platinum", gameLabel: "Pokemon Platinum (EN)", sha256: PLATINUM_SHA },
            ],
            readySetupRevision: 3,
            readiness: "ready",
            matchedRomLabel: "Pokemon Platinum (EN)",
            missingToolsReason: null,
          },
          tracker: null,
          pokemonEffectiveStatus: {
            "rmon-1": "alive",
            "rmon-2": "alive",
            "rmon-3": "alive",
            "rmon-4": "alive",
            "rmon-5": "alive",
            "rmon-6": "alive",
            "rmon-7": "linked_dead",
          },
          linkedDeathDetails: {},
        },
      ],
      groups: [
        {
          groupId: "loc:16:starter:0",
          label: "Route 201 (Starter)",
          slotKey: "loc:16:starter:0",
          areaKey: "loc:16",
          status: "linked",
          partyStatus: "matched",
          statusOverride: null,
          overridden: false,
          overrideReason: null,
          brokenByMemberName: null,
          brokenReason: null,
          members: [
            {
              memberId: "member-luca",
              displayName: "Luca",
              attemptId: "att-plat-3",
              pokemonId: "mon-1",
              displayNameMon: "Sunburst",
              speciesName: "Monferno",
              speciesId: 391,
              isShiny: false,
              status: "alive",
              inParty: true,
              failedSpeciesName: null,
              failedOutcome: null,
              isManualOverride: false,
              linkedDeathSourceMemberName: null,
              linkedDeathSourceMonName: null,
              linkedDeathEventId: null,
            },
            {
              memberId: "member-rando",
              displayName: "Rando",
              attemptId: "att-rando-3",
              pokemonId: "rmon-1",
              displayNameMon: "Skipper",
              speciesName: "Prinplup",
              speciesId: 394,
              isShiny: false,
              status: "alive",
              inParty: true,
              failedSpeciesName: null,
              failedOutcome: null,
              isManualOverride: false,
              linkedDeathSourceMemberName: null,
              linkedDeathSourceMonName: null,
              linkedDeathEventId: null,
            },
          ],
        },
        {
          groupId: "loc:17:wild:0",
          label: "Route 202",
          slotKey: "loc:17:wild:0",
          areaKey: "loc:17",
          status: "linked",
          partyStatus: "matched",
          statusOverride: null,
          overridden: false,
          overrideReason: null,
          brokenByMemberName: null,
          brokenReason: null,
          members: [
            {
              memberId: "member-luca",
              displayName: "Luca",
              attemptId: "att-plat-3",
              pokemonId: "mon-2",
              displayNameMon: "Zephyr",
              speciesName: "Staravia",
              speciesId: 397,
              isShiny: true,
              status: "alive",
              inParty: true,
              failedSpeciesName: null,
              failedOutcome: null,
              isManualOverride: false,
              linkedDeathSourceMemberName: null,
              linkedDeathSourceMonName: null,
              linkedDeathEventId: null,
            },
            {
              memberId: "member-rando",
              displayName: "Rando",
              attemptId: "att-rando-3",
              pokemonId: "rmon-2",
              displayNameMon: "Sonar",
              speciesName: "Golbat",
              speciesId: 42,
              isShiny: false,
              status: "alive",
              inParty: true,
              failedSpeciesName: null,
              failedOutcome: null,
              isManualOverride: false,
              linkedDeathSourceMemberName: null,
              linkedDeathSourceMonName: null,
              linkedDeathEventId: null,
            },
          ],
        },
        {
          groupId: "loc:19:wild:0",
          label: "Route 204",
          slotKey: "loc:19:wild:0",
          areaKey: "loc:19",
          status: "linked_dead",
          partyStatus: "none",
          statusOverride: null,
          overridden: false,
          overrideReason: null,
          brokenByMemberName: "Luca",
          brokenReason: "Timber fainted at Valley Windworks",
          members: [
            {
              memberId: "member-luca",
              displayName: "Luca",
              attemptId: "att-plat-3",
              pokemonId: "mon-7",
              displayNameMon: "Timber",
              speciesName: "Bibarel",
              speciesId: 400,
              isShiny: false,
              status: "dead",
              inParty: false,
              failedSpeciesName: null,
              failedOutcome: null,
              isManualOverride: false,
              linkedDeathSourceMemberName: null,
              linkedDeathSourceMonName: null,
              linkedDeathEventId: null,
            },
            {
              memberId: "member-rando",
              displayName: "Rando",
              attemptId: "att-rando-3",
              pokemonId: "rmon-7",
              displayNameMon: "Sprout",
              speciesName: "Budew",
              speciesId: 406,
              isShiny: false,
              status: "linked_dead",
              inParty: false,
              failedSpeciesName: null,
              failedOutcome: null,
              isManualOverride: false,
              linkedDeathSourceMemberName: "Luca",
              linkedDeathSourceMonName: "Timber",
              linkedDeathEventId: "evt-death-1",
            },
          ],
        },
      ],
      sharedExcludedFamilyRootIds: [390, 393, 396, 41, 403, 92, 418, 280, 406, 214, 436, 95, 399],
      sharedExcludedFamilyOwners: { 390: ["Luca"], 393: ["Rando"] },
      activeDeathEventIds: isWarnings ? ["evt-rando-death-3"] : [],
      warnings: isWarnings
        ? [
            {
              code: "linked_dead_in_party",
              message: "Volt (Luxio) is linked-dead because Rando lost Phantom (Haunter).",
              pokemonId: "mon-3",
              groupId: "loc:18:wild:0",
            },
            {
              code: "party_link_mismatch",
              message:
                "Riptide (Buizel) is in Luca's party while linked partner Lyra (Kirlia) is boxed.",
              pokemonId: "mon-4",
              groupId: "loc:20:wild:0",
            },
            {
              code: "primary_type_conflict",
              message: "Primary type Water is shared between Luca (Riptide) and Rando (Skipper).",
              primaryTypeName: "Water",
            },
          ]
        : [],
      primaryTypeCoveragePartial: false,
      partyLinkCoveragePartial: false,
    },
    stats: {
      currentRun: {
        runNumber: 3,
        isActive: true,
        outcome: "active",
        badgesReached: 4,
        totalDirectDeaths: isWarnings ? 2 : 1,
        totalLinkedLosses: isWarnings ? 2 : 1,
        totalKilledMons: isWarnings ? 4 : 2,
        wipeCount: 0,
        memberAttribution: [
          {
            memberId: "member-luca",
            displayName: "Luca",
            directDeaths: 1,
            partnerLossesCaused: 1,
            linkedLossesSuffered: isWarnings ? 1 : 0,
          },
          {
            memberId: "member-rando",
            displayName: "Rando",
            directDeaths: isWarnings ? 1 : 0,
            partnerLossesCaused: isWarnings ? 1 : 0,
            linkedLossesSuffered: 1,
          },
        ],
      },
      allRunsTotal: {
        runCount: 3,
        bestBadgesReached: 5,
        totalDirectDeaths: isWarnings ? 8 : 7,
        totalLinkedLosses: isWarnings ? 8 : 7,
        totalKilledMons: isWarnings ? 16 : 14,
        memberAttribution: [
          {
            memberId: "member-luca",
            displayName: "Luca",
            directDeaths: 3,
            partnerLossesCaused: 3,
            linkedLossesSuffered: isWarnings ? 5 : 4,
          },
          {
            memberId: "member-rando",
            displayName: "Rando",
            directDeaths: isWarnings ? 5 : 4,
            partnerLossesCaused: isWarnings ? 5 : 4,
            linkedLossesSuffered: 3,
          },
        ],
      },
      runs: [
        {
          runNumber: 3,
          isActive: true,
          outcome: "active",
          badgesReached: 4,
          totalDirectDeaths: isWarnings ? 2 : 1,
          totalLinkedLosses: isWarnings ? 2 : 1,
          totalKilledMons: isWarnings ? 4 : 2,
          wipeCount: 0,
          memberAttribution: [
            {
              memberId: "member-luca",
              displayName: "Luca",
              directDeaths: 1,
              partnerLossesCaused: 1,
              linkedLossesSuffered: isWarnings ? 1 : 0,
            },
            {
              memberId: "member-rando",
              displayName: "Rando",
              directDeaths: isWarnings ? 1 : 0,
              partnerLossesCaused: isWarnings ? 1 : 0,
              linkedLossesSuffered: 1,
            },
          ],
        },
        {
          runNumber: 2,
          isActive: false,
          outcome: "failed",
          badgesReached: 5,
          totalDirectDeaths: 4,
          totalLinkedLosses: 4,
          totalKilledMons: 8,
          wipeCount: 1,
          memberAttribution: [
            {
              memberId: "member-luca",
              displayName: "Luca",
              directDeaths: 1,
              partnerLossesCaused: 1,
              linkedLossesSuffered: 3,
            },
            {
              memberId: "member-rando",
              displayName: "Rando",
              directDeaths: 3,
              partnerLossesCaused: 3,
              linkedLossesSuffered: 1,
            },
          ],
        },
        {
          runNumber: 1,
          isActive: false,
          outcome: "failed",
          badgesReached: 2,
          totalDirectDeaths: 2,
          totalLinkedLosses: 2,
          totalKilledMons: 4,
          wipeCount: 1,
          memberAttribution: [
            {
              memberId: "member-luca",
              displayName: "Luca",
              directDeaths: 1,
              partnerLossesCaused: 1,
              linkedLossesSuffered: 1,
            },
            {
              memberId: "member-rando",
              displayName: "Rando",
              directDeaths: 1,
              partnerLossesCaused: 1,
              linkedLossesSuffered: 1,
            },
          ],
        },
      ],
    },
  };
}

function buildLobbyRoomSnapshot(): SoulLinkRoomSnapshot {
  const samplePresetBytes = encodeRnqsBytes(SAMPLE_PLATINUM_RANDOMIZER_SETTINGS);
  return {
    roomId: "room-lobby-1",
    challengeId: null,
    serverUrl: DEFAULT_SYNC_SERVER_URL,
    roomCode: "LINK-7391",
    roomName: "Weekend Platinum Link",
    hostMemberId: "member-luca",
    localMemberId: "member-luca",
    localDisplayName: "Luca",
    phase: "lobby",
    setup: {
      setupRevision: 2,
      gameId: "platinum",
      gameLabel: "Pokemon Platinum (EN)",
      preferredRomSha256: PLATINUM_SHA,
      preset: {
        fileName: "Platinum-Balanced-Hardcore.rnqs",
        sha256: sha256Hex(samplePresetBytes),
        bytesBase64: encodeBase64Bytes(samplePresetBytes),
      },
    },
    activeRunNumber: 0,
    nextRunVotes: [],
    localMatchedRomPath: "C:\\ROMs\\Pokemon - Platinum Version (USA).nds",
    localProvisioning: false,
    localProvisioningError: null,
    connectionState: "connected",
    lastError: null,
    projected: {
      roomCode: "LINK-7391",
      roomName: "Weekend Platinum Link",
      runNumber: 0,
      rules: DEFAULT_RUN_RULES,
      appliedServerSeq: 4,
      localMemberId: "member-luca",
      members: [
        {
          memberId: "member-luca",
          displayName: "Luca",
          isLocal: true,
          joinedAtMs: NOW - 120_000,
          leftAtMs: null,
          boundAttemptId: null,
          connected: true,
          telemetry: null,
          lobbyState: {
            availableGames: [
              { gameId: "platinum", gameLabel: "Pokemon Platinum (EN)", sha256: PLATINUM_SHA },
              { gameId: "firered", gameLabel: "Pokemon FireRed (EN)", sha256: FIRERED_SHA },
            ],
            readySetupRevision: 2,
            readiness: "ready",
            matchedRomLabel: "Pokemon Platinum (EN)",
            missingToolsReason: null,
          },
          tracker: null,
          pokemonEffectiveStatus: {},
          linkedDeathDetails: {},
        },
        {
          memberId: "member-rando",
          displayName: "Rando",
          isLocal: false,
          joinedAtMs: NOW - 90_000,
          leftAtMs: null,
          boundAttemptId: null,
          connected: true,
          telemetry: null,
          lobbyState: {
            availableGames: [
              { gameId: "platinum", gameLabel: "Pokemon Platinum (EN)", sha256: PLATINUM_SHA },
              { gameId: "firered", gameLabel: "Pokemon FireRed (EN)", sha256: FIRERED_SHA },
            ],
            readySetupRevision: 2,
            readiness: "ready",
            matchedRomLabel: "Pokemon Platinum (EN)",
            missingToolsReason: null,
          },
          tracker: null,
          pokemonEffectiveStatus: {},
          linkedDeathDetails: {},
        },
      ],
      groups: [],
      sharedExcludedFamilyRootIds: [],
      sharedExcludedFamilyOwners: {},
      activeDeathEventIds: [],
      warnings: [],
      primaryTypeCoveragePartial: false,
      partyLinkCoveragePartial: false,
    },
  };
}

function buildSampleChallenges(): ChallengeWithAttempts[] {
  return [
    {
      id: "ch-plat-sl",
      name: "Platinum Chaos Link",
      mode: "soul_link",
      gameId: "platinum",
      gameCode: "CPUE",
      system: "nds",
      language: "en",
      baseRomPath: "C:\\ROMs\\Pokemon - Platinum Version (USA).nds",
      baseRomSha256: PLATINUM_SHA,
      presetPath: "C:\\Presets\\platinum_hardcore_v3.rnqs",
      rules: DEFAULT_RUN_RULES,
      createdAtMs: NOW - 86_400_000 * 3,
      updatedAtMs: NOW - 60_000,
      attempts: [
        {
          id: "att-plat-3",
          challengeId: "ch-plat-sl",
          attemptNumber: 3,
          status: "active",
          attemptDir: "C:\\Lockin\\attempts\\att-plat-3",
          romPath: "C:\\Lockin\\attempts\\att-plat-3\\rom.nds",
          romSha256: PLATINUM_SHA,
          randomized: true,
          randomizerSeed: "918273645",
          latestCheckpointPath: "C:\\Lockin\\attempts\\att-plat-3\\latest.State",
          latestCheckpointAtMs: NOW - 180_000,
          latestCheckpointEventSeq: 28,
          initialRules: DEFAULT_RUN_RULES,
          createdAtMs: NOW - 7_200_000,
          updatedAtMs: NOW - 60_000,
        },
        {
          id: "att-plat-2",
          challengeId: "ch-plat-sl",
          attemptNumber: 2,
          status: "failed",
          attemptDir: "C:\\Lockin\\attempts\\att-plat-2",
          romPath: "C:\\Lockin\\attempts\\att-plat-2\\rom.nds",
          romSha256: PLATINUM_SHA,
          randomized: true,
          randomizerSeed: "546372819",
          latestCheckpointPath: null,
          latestCheckpointAtMs: null,
          latestCheckpointEventSeq: 0,
          initialRules: DEFAULT_RUN_RULES,
          createdAtMs: NOW - 86_400_000 * 2,
          updatedAtMs: NOW - 86_400_000,
        },
      ],
    },
    {
      id: "ch-fr-solo",
      name: "FireRed Hardcore Solo",
      mode: "solo",
      gameId: "firered",
      gameCode: "BPRE",
      system: "gba",
      language: "en",
      baseRomPath: "C:\\ROMs\\Pokemon - FireRed Version (USA).gba",
      baseRomSha256: FIRERED_SHA,
      presetPath: null,
      rules: DEFAULT_RUN_RULES,
      createdAtMs: NOW - 86_400_000 * 7,
      updatedAtMs: NOW - 86_400_000 * 2,
      attempts: [
        {
          id: "att-fr-1",
          challengeId: "ch-fr-solo",
          attemptNumber: 1,
          status: "active",
          attemptDir: "C:\\Lockin\\attempts\\att-fr-1",
          romPath: "C:\\Lockin\\attempts\\att-fr-1\\rom.gba",
          romSha256: FIRERED_SHA,
          randomized: false,
          randomizerSeed: null,
          latestCheckpointPath: "C:\\Lockin\\attempts\\att-fr-1\\latest.State",
          latestCheckpointAtMs: NOW - 86_400_000 * 2,
          latestCheckpointEventSeq: 12,
          initialRules: DEFAULT_RUN_RULES,
          createdAtMs: NOW - 86_400_000 * 7,
          updatedAtMs: NOW - 86_400_000 * 2,
        },
      ],
    },
  ];
}

function buildLiveBagState(): LiveBagState {
  return {
    supported: true,
    canEdit: true,
    disabledReason: null,
    pockets: [
      {
        id: "medicine",
        label: "Medicine",
        capacity: 40,
        items: [
          {
            slotIndex: 0,
            itemId: 50,
            quantity: 999,
            name: "Rare Candy",
            maxQuantity: 999,
            editable: true,
          },
          {
            slotIndex: 1,
            itemId: 26,
            quantity: 12,
            name: "Super Potion",
            maxQuantity: 999,
            editable: true,
          },
          {
            slotIndex: 2,
            itemId: 18,
            quantity: 5,
            name: "Antidote",
            maxQuantity: 999,
            editable: true,
          },
        ],
      },
      {
        id: "pokeballs",
        label: "Poké Balls",
        capacity: 15,
        items: [
          {
            slotIndex: 0,
            itemId: 4,
            quantity: 24,
            name: "Poké Ball",
            maxQuantity: 999,
            editable: true,
          },
          {
            slotIndex: 1,
            itemId: 3,
            quantity: 10,
            name: "Great Ball",
            maxQuantity: 999,
            editable: true,
          },
        ],
      },
      {
        id: "hms",
        label: "HMs",
        capacity: 8,
        items: [
          {
            slotIndex: 0,
            itemId: 420,
            quantity: 1,
            name: "HM01 - Cut",
            maxQuantity: 1,
            editable: true,
          },
        ],
      },
    ],
    catalog: [
      { itemId: 50, name: "Rare Candy", pocket: "medicine", maxQuantity: 999 },
      { itemId: 26, name: "Super Potion", pocket: "medicine", maxQuantity: 999 },
      { itemId: 4, name: "Poké Ball", pocket: "pokeballs", maxQuantity: 999 },
      { itemId: 3, name: "Great Ball", pocket: "pokeballs", maxQuantity: 999 },
      { itemId: 420, name: "HM01 - Cut", pocket: "hms", maxQuantity: 1 },
      { itemId: 421, name: "HM02 - Fly", pocket: "hms", maxQuantity: 1 },
      { itemId: 422, name: "HM03 - Surf", pocket: "hms", maxQuantity: 1 },
      { itemId: 423, name: "HM04 - Strength", pocket: "hms", maxQuantity: 1 },
    ],
    quickPresets: [
      { id: "candies", label: "999× Rare Candy", itemId: 50, pocket: "medicine", quantity: 999 },
      { id: "pokeballs", label: "50× Poké Ball", itemId: 4, pocket: "pokeballs", quantity: 50 },
    ],
  };
}

function buildPokemonEditorState(party: readonly DecodedPartyPokemon[]): LivePokemonEditorState {
  const editableParty: EditablePartyPokemon[] = party.map((m) => ({
    slot: m.slot,
    instanceKey: m.instanceKey,
    speciesId: m.speciesId,
    speciesName: m.speciesName,
    displayName: m.displayName,
    nickname: m.nickname,
    isEgg: m.isEgg,
    isShiny: m.isShiny,
    natureId: 3,
    natureName: "Adamant",
    level: m.level,
    exp: m.level * m.level * m.level,
    abilityId: m.abilityId,
    abilityName: m.abilityName,
    heldItemId: m.heldItemId,
    heldItemName: m.heldItemName,
    statusRaw: m.statusRaw,
    statusConditions: m.statusConditions,
    stats: {
      hp: m.hp,
      maxHp: m.maxHp,
      atk: 38 + m.slot * 4,
      def: 32 + m.slot * 3,
      spa: 35 + m.slot * 2,
      spd: 30 + m.slot * 3,
      spe: 40 + m.slot * 2,
    },
    ivs: { hp: 24, atk: 29, def: 18, spa: 14, spd: 21, spe: 31 },
    evs: { hp: 12, atk: 44, def: 8, spa: 4, spd: 8, spe: 36 },
    moves: [
      { moveId: 33, name: "Tackle", pp: 30, maxPp: 35, ppUps: 0 },
      { moveId: 52, name: "Ember", pp: 22, maxPp: 25, ppUps: 0 },
    ],
    isDebugIgnored: false,
  }));

  return {
    supported: true,
    canEdit: true,
    disabledReason: null,
    boxCount: 18,
    slotsPerBox: 30,
    party: editableParty,
    boxes: [
      { boxIndex: 0, name: "BOX 1", occupiedSlots: [0], firstEmptySlot: 1 },
      { boxIndex: 1, name: "GRAVEYARD", occupiedSlots: [0], firstEmptySlot: 1 },
    ],
    speciesCatalog: [
      { speciesId: 390, name: "Chimchar", abilities: ["Blaze", null] },
      { speciesId: 391, name: "Monferno", abilities: ["Blaze", null] },
      { speciesId: 443, name: "Gible", abilities: ["Sand Veil", null] },
    ],
    moveCatalog: [
      { moveId: 33, name: "Tackle", basePp: 35 },
      { moveId: 52, name: "Ember", basePp: 25 },
      { moveId: 183, name: "Mach Punch", basePp: 30 },
    ],
    itemCatalog: [
      { itemId: 0, name: "None" },
      { itemId: 155, name: "Oran Berry" },
      { itemId: 249, name: "Charcoal" },
    ],
    pendingUndo: null,
    undoDepth: 0,
    debugPokemon: [],
  };
}

function createPreviewApi(scenario: PreviewScenario): LockinDesktopApi {
  const isLive =
    scenario === "live-battle" ||
    scenario === "live-overworld" ||
    scenario === "live-double-battle" ||
    scenario === "live-warnings";
  const isEmpty = scenario === "empty";

  let settings: ToolSettings = {
    bizhawkPath: isEmpty ? null : "C:\\Tools\\BizHawk\\EmuHawk.exe",
    randomizerJarPath: isEmpty ? null : "C:\\Tools\\UPR\\PokeRandoZX.jar",
    javaPath: "java",
    syncServerUrl: DEFAULT_SYNC_SERVER_URL,
    hideUnseenTrainerPokemon: true,
    showStatusEffects: false,
    showAbilitiesAndItems: false,
    spriteStyle: "gen5-animated",
    autoCheckpointEnabled: true,
    autoCheckpointIntervalMinutes: 5,
    autoCheckpointOnMilestones: true,
    autoCheckpointMaxCount: 5,
  };

  let mockCheckpoints: AttemptCheckpointRecord[] = isEmpty
    ? []
    : [
        {
          id: "cp-auto-3",
          attemptId: "att-plat-3",
          kind: "auto",
          reason: "badge",
          label: "Badge 2",
          filePath: "C:\\Lockin\\attempts\\att-plat-3\\checkpoints\\auto-3.state",
          fileSizeBytes: 6_410_240,
          eventSeq: 28,
          createdAtMs: NOW - 180_000,
          isLatest: true,
        },
        {
          id: "cp-auto-2",
          attemptId: "att-plat-3",
          kind: "auto",
          reason: "periodic",
          label: "Periodic",
          filePath: "C:\\Lockin\\attempts\\att-plat-3\\checkpoints\\auto-2.state",
          fileSizeBytes: 6_398_112,
          eventSeq: 21,
          createdAtMs: NOW - 480_000,
          isLatest: false,
        },
        {
          id: "cp-manual-1",
          attemptId: "att-plat-3",
          kind: "manual",
          reason: "manual",
          label: "Manual",
          filePath: "C:\\Lockin\\attempts\\att-plat-3\\checkpoints\\cp-1.state",
          fileSizeBytes: 6_380_000,
          eventSeq: 14,
          createdAtMs: NOW - 1_200_000,
          isLatest: false,
        },
      ];

  const toolStatus: ToolStatus = isEmpty
    ? { bizhawkOk: false, randomizerOk: false, javaOk: true, javaVersion: "openjdk 21.0.4" }
    : { bizhawkOk: true, randomizerOk: true, javaOk: true, javaVersion: "openjdk 21.0.4" };

  let romLibrary: RomLibraryEntry[] = isEmpty ? [] : buildSampleRomLibrary();
  let challenges: ChallengeWithAttempts[] =
    isEmpty || scenario === "lobby" ? [] : buildSampleChallenges();
  let rulePresets: RulePresetRecord[] = isEmpty
    ? []
    : [
        {
          id: "preset-hc-1",
          name: "Adjusted Hardcore Soul Link",
          rules: DEFAULT_RUN_RULES,
          createdAtMs: NOW - 86_400_000,
          updatedAtMs: NOW - 86_400_000,
        },
      ];

  const baseParty = buildLiveParty();
  const party: readonly DecodedPartyPokemon[] =
    scenario === "live-warnings"
      ? baseParty.map((m, idx) => (idx === 0 ? { ...m, level: 24, hp: 18, maxHp: 68 } : m))
      : baseParty;
  let liveGameState: LiveGameState | null = isLive ? buildLiveGameState(party, scenario) : null;
  let activeTracker: AttemptTrackerView | null = isLive
    ? buildTrackerView("att-plat-3", party, null, scenario)
    : null;
  let sessionStatus: LiveSessionStatus = isLive
    ? {
        state: "connected",
        challengeId: "ch-plat-sl",
        attemptId: "att-plat-3",
        backend: "bizhawk",
        memoryProfile: "cpud_rev0",
        frameCount: 482_190,
        emulatorGameName: "Pokemon - Platinum Version (USA)",
        connectedAtMs: NOW - 3_600_000,
        lastHeartbeatMs: NOW,
        lastCheckpointPath: "C:\\Lockin\\attempts\\att-plat-3\\checkpoints\\auto-3.state",
        lastCheckpointAtMs: NOW - 180_000,
        lastCheckpointKind: "auto",
        lastCheckpointLabel: "Badge 2",
        lastRewind: null,
        restoreFailed: false,
        errorMessage: null,
        steadyRepel: { enabled: false, pending: false, reason: null },
      }
    : {
        state: "idle",
        challengeId: null,
        attemptId: null,
        backend: null,
        memoryProfile: null,
        frameCount: 0,
        emulatorGameName: null,
        connectedAtMs: null,
        lastHeartbeatMs: null,
        lastCheckpointPath: null,
        lastCheckpointAtMs: null,
        lastCheckpointKind: null,
        lastCheckpointLabel: null,
        lastRewind: null,
        restoreFailed: false,
        errorMessage: null,
        steadyRepel: { enabled: false, pending: false, reason: null },
      };

  let syncRooms: SoulLinkRoomSnapshot[] =
    isLive && activeTracker
      ? [buildActiveRoomSnapshot(party, activeTracker, scenario)]
      : scenario === "lobby"
        ? [buildLobbyRoomSnapshot()]
        : scenario === "challenges" || scenario === "randomizer"
          ? [
              buildActiveRoomSnapshot(party, buildTrackerView("att-plat-3", party)),
              buildLobbyRoomSnapshot(),
            ]
          : [];

  let randomizerPresets: RandomizerPresetRecord[] = isEmpty
    ? []
    : [
        {
          id: "rando-preset-plat",
          name: "Platinum Balanced Hardcore",
          settings: SAMPLE_PLATINUM_RANDOMIZER_SETTINGS,
          createdAtMs: NOW - 86_400_000,
          updatedAtMs: NOW - 86_400_000,
        },
        {
          id: "rando-preset-fr",
          name: "FireRed Full Chaos",
          settings: SAMPLE_FIRERED_RANDOMIZER_SETTINGS,
          createdAtMs: NOW - 172_800_000,
          updatedAtMs: NOW - 172_800_000,
        },
      ];

  let bagState = buildLiveBagState();
  const editorState = buildPokemonEditorState(party);

  const sessionListeners = new Set<(status: LiveSessionStatus) => void>();
  const liveListeners = new Set<(state: LiveGameState | null) => void>();
  const trackerListeners = new Set<(view: AttemptTrackerView | null) => void>();
  const roomListeners = new Set<(rooms: readonly SoulLinkRoomSnapshot[]) => void>();

  const emitSession = () => {
    for (const fn of sessionListeners) fn(sessionStatus);
  };
  const emitLive = () => {
    for (const fn of liveListeners) fn(liveGameState);
  };
  const emitTracker = () => {
    for (const fn of trackerListeners) fn(activeTracker);
  };
  const emitRooms = () => {
    for (const fn of roomListeners) fn(syncRooms);
  };

  return {
    platform: "browser-preview",
    pickFile: async (kind) => (kind === "preset" ? "C:\\Presets\\platinum-duo.rnqs" : null),
    getSettings: async () => settings,
    saveSettings: async (next) => {
      settings = { ...next };
      return settings;
    },
    checkToolStatus: async () => toolStatus,
    inspectRom: async () => ({
      system: "nds",
      gameId: "platinum",
      headerTitle: "POKEMON PL",
      gameCode: "CPUE",
      makerCode: "01",
      revision: 0,
      language: "en",
      sha256: PLATINUM_SHA,
      sizeBytes: 134_217_728,
    }),
    listRomLibrary: async () => romLibrary,
    addRomToLibrary: async (filePath) => {
      const template = buildSampleRomLibrary()[0];
      if (!template) {
        throw new Error("Sample ROM template unavailable");
      }
      const entry: RomLibraryEntry = {
        ...template,
        id: `rom-${Date.now()}`,
        filePath,
      };
      romLibrary = [entry, ...romLibrary];
      return entry;
    },
    scanRomFolderToLibrary: async () => ({
      added: 0,
      updated: romLibrary.length,
      skippedUnsupported: 0,
      entries: romLibrary,
    }),
    removeRomFromLibrary: async (id) => {
      romLibrary = romLibrary.filter((r) => r.id !== id);
    },
    listChallenges: async () => challenges,
    createChallenge: async (input) => {
      const id = `ch-${Date.now()}`;
      const attempt: AttemptRecord = {
        id: `att-${Date.now()}`,
        challengeId: id,
        attemptNumber: 1,
        status: "active",
        attemptDir: `C:\\Lockin\\attempts\\${id}`,
        romPath: input.romPath,
        romSha256: PLATINUM_SHA,
        randomized: input.randomizeFirstAttempt,
        randomizerSeed: input.randomizeFirstAttempt ? "123456789" : null,
        latestCheckpointPath: null,
        latestCheckpointAtMs: null,
        latestCheckpointEventSeq: 0,
        initialRules: input.rules,
        createdAtMs: Date.now(),
        updatedAtMs: Date.now(),
      };
      const challenge: ChallengeWithAttempts = {
        id,
        name: input.name,
        mode: input.mode,
        gameId: "platinum",
        gameCode: "CPUE",
        system: "nds",
        language: "en",
        baseRomPath: input.romPath,
        baseRomSha256: PLATINUM_SHA,
        presetPath:
          input.presetPath ??
          (input.randomizerSettings ? `C:\\Lockin\\challenges\\${id}\\preset.rnqs` : null),
        rules: input.rules,
        createdAtMs: Date.now(),
        updatedAtMs: Date.now(),
        attempts: [attempt],
      };
      challenges = [challenge, ...challenges];
      return { challenge, attempt };
    },
    deleteChallenge: async (challengeId) => {
      challenges = challenges.filter((c) => c.id !== challengeId);
    },
    updateChallengeRules: async (input) => {
      challenges = challenges.map((c) =>
        c.id === input.challengeId ? { ...c, rules: input.rules } : c,
      );
    },
    listRulePresets: async () => rulePresets,
    saveRulePreset: async (input) => {
      const record: RulePresetRecord = {
        id: input.id ?? `preset-${Date.now()}`,
        name: input.name,
        rules: input.rules,
        createdAtMs: Date.now(),
        updatedAtMs: Date.now(),
      };
      rulePresets = [record, ...rulePresets.filter((p) => p.id !== record.id)];
      return record;
    },
    deleteRulePreset: async (id) => {
      rulePresets = rulePresets.filter((p) => p.id !== id);
    },
    listRandomizerPresets: async () => randomizerPresets,
    saveRandomizerPreset: async (input) => {
      const now = Date.now();
      const existing = input.id ? randomizerPresets.find((p) => p.id === input.id) : undefined;
      const record: RandomizerPresetRecord = {
        id: existing?.id ?? input.id ?? `rando-preset-${now}`,
        name: input.name,
        settings: input.settings,
        createdAtMs: existing?.createdAtMs ?? now,
        updatedAtMs: now,
      };
      randomizerPresets = [record, ...randomizerPresets.filter((p) => p.id !== record.id)];
      return record;
    },
    deleteRandomizerPreset: async (id) => {
      randomizerPresets = randomizerPresets.filter((p) => p.id !== id);
    },
    importRnqsPreset: async (filePath) => ({
      fileName: filePath.split(/[\\/]/).pop() ?? "imported.rnqs",
      settings: SAMPLE_EXTERNAL_RNQS_SETTINGS,
      sourceVersion: 321,
    }),
    createAttempt: async (challengeId, randomize) => {
      const target = challenges.find((c) => c.id === challengeId);
      const nextNum = (target?.attempts[0]?.attemptNumber ?? 0) + 1;
      const attempt: AttemptRecord = {
        id: `att-${Date.now()}`,
        challengeId,
        attemptNumber: nextNum,
        status: "active",
        attemptDir: `C:\\Lockin\\attempts\\att-${nextNum}`,
        romPath: target?.baseRomPath ?? "C:\\ROMs\\platinum.nds",
        romSha256: PLATINUM_SHA,
        randomized: randomize,
        randomizerSeed: randomize ? "987654321" : null,
        latestCheckpointPath: null,
        latestCheckpointAtMs: null,
        latestCheckpointEventSeq: 0,
        initialRules: target?.rules ?? DEFAULT_RUN_RULES,
        createdAtMs: Date.now(),
        updatedAtMs: Date.now(),
      };
      challenges = challenges.map((c) =>
        c.id === challengeId ? { ...c, attempts: [attempt, ...c.attempts] } : c,
      );
      return attempt;
    },
    setAttemptStatus: async (attemptId, status) => {
      challenges = challenges.map((c) => ({
        ...c,
        attempts: c.attempts.map((a) => (a.id === attemptId ? { ...a, status } : a)),
      }));
    },
    launchAttempt: async (attemptId) => {
      const challenge = challenges.find((c) => c.attempts.some((a) => a.id === attemptId));
      sessionStatus = {
        state: "connected",
        challengeId: challenge?.id ?? "ch-plat-sl",
        attemptId,
        backend: "bizhawk",
        memoryProfile: "cpud_rev0",
        frameCount: 482_190,
        emulatorGameName: "Pokemon - Platinum Version (USA)",
        connectedAtMs: Date.now(),
        lastHeartbeatMs: Date.now(),
        lastCheckpointPath: null,
        lastCheckpointAtMs: null,
        lastCheckpointKind: null,
        lastCheckpointLabel: null,
        lastRewind: null,
        restoreFailed: false,
        errorMessage: null,
        steadyRepel: { enabled: false, pending: false, reason: null },
      };
      liveGameState = buildLiveGameState(party);
      activeTracker = buildTrackerView(attemptId, party);
      emitSession();
      emitLive();
      emitTracker();
      return sessionStatus;
    },
    saveCheckpoint: async () => {
      const now = Date.now();
      const path = `C:\\Lockin\\attempts\\checkpoint-${now}.state`;
      const attemptId = sessionStatus.attemptId ?? "att-plat-3";
      mockCheckpoints = [
        {
          id: `cp-manual-${now}`,
          attemptId,
          kind: "manual",
          reason: "manual",
          label: "Manual",
          filePath: path,
          fileSizeBytes: 6_420_000,
          eventSeq: activeTracker?.lastEventSeq ?? 0,
          createdAtMs: now,
          isLatest: true,
        },
        ...mockCheckpoints.map((cp) =>
          cp.attemptId === attemptId
            ? {
                id: cp.id,
                attemptId: cp.attemptId,
                kind: cp.kind,
                reason: cp.reason,
                label: cp.label,
                filePath: cp.filePath,
                fileSizeBytes: cp.fileSizeBytes,
                eventSeq: cp.eventSeq,
                createdAtMs: cp.createdAtMs,
                isLatest: false,
              }
            : cp,
        ),
      ];
      sessionStatus = {
        ...sessionStatus,
        lastCheckpointPath: path,
        lastCheckpointAtMs: now,
        lastCheckpointKind: "manual",
        lastCheckpointLabel: "Manual",
      };
      emitSession();
      return path;
    },
    listAttemptCheckpoints: async (attemptId) =>
      mockCheckpoints.filter((cp) => cp.attemptId === attemptId),
    restoreAttemptCheckpoint: async (attemptId, checkpointId, _confirmWipeRollback) => {
      const target = mockCheckpoints.find(
        (cp) => cp.attemptId === attemptId && cp.id === checkpointId,
      );
      if (!target) {
        throw new Error("Checkpoint not found.");
      }
      mockCheckpoints = mockCheckpoints.map((cp) =>
        cp.attemptId === attemptId
          ? {
              id: cp.id,
              attemptId: cp.attemptId,
              kind: cp.kind,
              reason: cp.reason,
              label: cp.label,
              filePath: cp.filePath,
              fileSizeBytes: cp.fileSizeBytes,
              eventSeq: cp.eventSeq,
              createdAtMs: cp.createdAtMs,
              isLatest: cp.id === checkpointId,
            }
          : cp,
      );
      if (sessionStatus.attemptId === attemptId) {
        sessionStatus = {
          ...sessionStatus,
          lastCheckpointPath: target.filePath,
          lastCheckpointAtMs: target.createdAtMs,
          lastCheckpointKind: target.kind,
          lastCheckpointLabel: target.label,
        };
        emitSession();
      }
      return {
        id: target.id,
        attemptId: target.attemptId,
        kind: target.kind,
        reason: target.reason,
        label: target.label,
        filePath: target.filePath,
        fileSizeBytes: target.fileSizeBytes,
        eventSeq: target.eventSeq,
        createdAtMs: target.createdAtMs,
        isLatest: true,
      };
    },
    deleteAttemptCheckpoint: async (attemptId, checkpointId, _confirmWipeRollback) => {
      mockCheckpoints = mockCheckpoints.filter(
        (cp) => !(cp.attemptId === attemptId && cp.id === checkpointId),
      );
    },
    closeSession: async () => {
      sessionStatus = {
        ...sessionStatus,
        state: "idle",
        challengeId: null,
        attemptId: null,
        steadyRepel: { enabled: false, pending: false, reason: null },
      };
      liveGameState = null;
      activeTracker = null;
      emitSession();
      emitLive();
      emitTracker();
    },
    getSessionStatus: async () => sessionStatus,
    onSessionStatus: (listener) => {
      sessionListeners.add(listener);
      return () => sessionListeners.delete(listener);
    },
    getLiveGameState: async () => liveGameState,
    onLiveGameState: (listener) => {
      liveListeners.add(listener);
      return () => liveListeners.delete(listener);
    },
    getLiveBag: async () => bagState,
    applyBagEdits: async (input: ApplyBagEditsInput) => {
      bagState = {
        ...bagState,
        pockets: bagState.pockets.map((pocket) => ({
          ...pocket,
          items: pocket.items.map((item) => {
            const edit = input.edits.find((e) => e.itemId === item.itemId);
            return edit ? { ...item, quantity: edit.quantity } : item;
          }),
        })),
      };
      return bagState;
    },
    setSteadyRepel: async (enabled: boolean) => {
      const inOverworld = liveGameState?.scene === "overworld";
      const next = {
        enabled,
        pending: !inOverworld,
        reason: inOverworld ? null : "Finish the current battle before updating Repel.",
      };
      sessionStatus = { ...sessionStatus, steadyRepel: next };
      if (liveGameState && inOverworld) {
        liveGameState = { ...liveGameState, repelSteps: enabled ? 250 : 0 };
        emitLive();
      }
      emitSession();
      return next;
    },
    getLivePokemonEditor: async () => editorState,
    spawnPokemon: async () => ({
      state: editorState,
      spawned: {
        boxIndex: 0,
        slotIndex: 1,
        displayName: "Gible",
        instanceKey: `preview-spawn:${Date.now()}`,
      },
    }),
    editPartyPokemon: async () => editorState,
    undoLastPokemonEdit: async () => ({ state: editorState, undoneSummary: "Restored party slot" }),
    setDebugPokemonIgnored: async () => editorState,
    getActiveTrackerView: async () => activeTracker,
    onTrackerView: (listener) => {
      trackerListeners.add(listener);
      return () => trackerListeners.delete(listener);
    },
    getAttemptTrackerView: async (attemptId) => buildTrackerView(attemptId, party),
    applyPlayerCorrection: async (attemptId) => activeTracker ?? buildTrackerView(attemptId, party),
    setAttemptLevelCapOverride: async (attemptId, override) => {
      activeTracker = buildTrackerView(attemptId, party, override, scenario);
      emitTracker();
      return activeTracker;
    },
    listSyncRooms: async () => syncRooms,
    createSyncRoom: async (input) => {
      const room: SoulLinkRoomSnapshot = {
        ...buildLobbyRoomSnapshot(),
        roomId: `room-${Date.now()}`,
        roomName: input.roomName,
        localDisplayName: input.displayName,
      };
      syncRooms = [room, ...syncRooms];
      emitRooms();
      return room;
    },
    joinSyncRoom: async (input) => {
      const room: SoulLinkRoomSnapshot = {
        ...buildLobbyRoomSnapshot(),
        roomId: `room-${Date.now()}`,
        roomCode: input.roomCode.toUpperCase(),
        localDisplayName: input.displayName,
      };
      syncRooms = [room, ...syncRooms];
      emitRooms();
      return room;
    },
    leaveSyncRoom: async (roomId) => {
      syncRooms = syncRooms.filter((r) => r.roomId !== roomId);
      emitRooms();
    },
    updateRoomSetup: async (input) => {
      if (
        input.presetPath !== undefined &&
        input.presetPath !== null &&
        input.randomizerSettings !== undefined &&
        input.randomizerSettings !== null
      ) {
        throw new Error("Cannot provide both presetPath and randomizerSettings.");
      }
      const existingRoom = syncRooms.find((room) => room.roomId === input.roomId);
      if (!existingRoom) throw new Error("Room not found");
      if (existingRoom.setup.setupRevision !== input.expectedSetupRevision) {
        throw new Error(
          `Lobby setup changed (expected rev ${input.expectedSetupRevision}, current rev ${existingRoom.setup.setupRevision}).`,
        );
      }

      let updated: SoulLinkRoomSnapshot | undefined;
      syncRooms = syncRooms.map((room) => {
        if (room.roomId !== input.roomId) return room;
        let nextPreset = room.setup.preset;
        if (input.randomizerSettings === null || input.presetPath === null) {
          nextPreset = null;
        } else if (input.randomizerSettings !== undefined) {
          const bytes = encodeRnqsBytes(input.randomizerSettings);
          const rawName = (input.randomizerPresetName ?? "lockin-randomizer").trim();
          const safeStem = rawName.replace(/\.rnqs$/i, "").replaceAll(/[^a-zA-Z0-9._-]+/g, "-");
          nextPreset = {
            fileName: `${safeStem || "lockin-randomizer"}.rnqs`,
            sha256: sha256Hex(bytes),
            bytesBase64: encodeBase64Bytes(bytes),
          };
        } else if (input.presetPath !== undefined) {
          const bytes = encodeRnqsBytes(SAMPLE_EXTERNAL_RNQS_SETTINGS);
          const fileName = input.presetPath.split(/[\\/]/).pop() ?? "preset.rnqs";
          nextPreset = {
            fileName,
            sha256: sha256Hex(bytes),
            bytesBase64: encodeBase64Bytes(bytes),
          };
        }
        const nextRevision = room.setup.setupRevision + 1;
        updated = {
          ...room,
          setup: {
            ...room.setup,
            setupRevision: nextRevision,
            gameId: input.gameId !== undefined ? input.gameId : room.setup.gameId,
            gameLabel: input.gameLabel !== undefined ? input.gameLabel : room.setup.gameLabel,
            preferredRomSha256:
              input.preferredRomSha256 !== undefined
                ? input.preferredRomSha256
                : room.setup.preferredRomSha256,
            preset: nextPreset,
          },
          projected: {
            ...room.projected,
            rules: input.rules ?? room.projected.rules,
            members: room.projected.members.map((m) =>
              m.lobbyState
                ? {
                    ...m,
                    lobbyState: {
                      ...m.lobbyState,
                      readySetupRevision: nextRevision,
                    },
                  }
                : m,
            ),
          },
        };
        return updated;
      });
      emitRooms();
      if (!updated) throw new Error("Room not found");
      return updated;
    },
    promoteSyncRoom: async (input) => {
      let promoted: SoulLinkRoomSnapshot | undefined;
      syncRooms = syncRooms.map((room) => {
        if (room.roomId !== input.roomId) return room;
        promoted = {
          ...room,
          phase: "active",
          activeRunNumber: 1,
          projected: { ...room.projected, runNumber: 1 },
        };
        return promoted;
      });
      emitRooms();
      if (!promoted) throw new Error("Room not found");
      return promoted;
    },
    kickSyncMember: async (input) => {
      let updated: SoulLinkRoomSnapshot | undefined;
      syncRooms = syncRooms.map((room) => {
        if (room.roomId !== input.roomId) return room;
        updated = {
          ...room,
          projected: {
            ...room.projected,
            members: room.projected.members.filter((m) => m.memberId !== input.targetMemberId),
          },
        };
        return updated;
      });
      emitRooms();
      if (!updated) throw new Error("Room not found");
      return updated;
    },
    voteNextRun: async (input) => {
      let updated: SoulLinkRoomSnapshot | undefined;
      syncRooms = syncRooms.map((room) => {
        if (room.roomId !== input.roomId) return room;
        const nextVotes = input.ready
          ? Array.from(new Set([...room.nextRunVotes, room.localMemberId]))
          : room.nextRunVotes.filter((id) => id !== room.localMemberId);
        updated = { ...room, nextRunVotes: nextVotes };
        return updated;
      });
      emitRooms();
      if (!updated) throw new Error("Room not found");
      return updated;
    },
    retryRoomProvisioning: async (roomId) => {
      const found = syncRooms.find((r) => r.roomId === roomId);
      if (!found) throw new Error("Room not found");
      return found;
    },
    switchToActiveRoomRun: async (roomId) => {
      const found = syncRooms.find((r) => r.roomId === roomId);
      const targetAttemptId = found?.projected.members.find((m) => m.isLocal)?.boundAttemptId;
      if (!found || !targetAttemptId) {
        throw new Error("Active Soul Link run is not ready to launch.");
      }
      sessionStatus = {
        ...sessionStatus,
        state: "connected",
        challengeId: found.challengeId ?? sessionStatus.challengeId,
        attemptId: targetAttemptId,
      };
      activeTracker = buildTrackerView(targetAttemptId, party);
      emitSession();
      emitTracker();
      return sessionStatus;
    },
    updateSyncRules: async (input) => {
      let updated: SoulLinkRoomSnapshot | undefined;
      syncRooms = syncRooms.map((room) => {
        if (room.roomId !== input.roomId) return room;
        updated = {
          ...room,
          projected: { ...room.projected, rules: input.rules },
        };
        return updated;
      });
      emitRooms();
      if (!updated) throw new Error("Room not found");
      return updated;
    },
    applySoulLinkOverride: async (input) => {
      const found = syncRooms.find((r) => r.roomId === input.roomId);
      if (!found) throw new Error("Room not found");
      return found;
    },
    onSyncRooms: (listener) => {
      roomListeners.add(listener);
      return () => roomListeners.delete(listener);
    },
    hasDebugTrace: async () => isLive,
    exportDebugTrace: async () => null,
  };
}

export function installPreviewBridgeIfNeeded(): void {
  if (typeof window === "undefined" || window.lockin) {
    return;
  }
  const scenario = parseScenario();
  const api = createPreviewApi(scenario);
  Object.defineProperty(window, "lockin", {
    value: api,
    configurable: true,
  });
}
