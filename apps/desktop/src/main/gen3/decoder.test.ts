import { describe, expect, it } from "vitest";
import type {
  BizHawkEmeraldRamSnapshot,
  BizHawkFrlgRamSnapshot,
  BizHawkPcBoxesDelta,
} from "../bizhawk.ts";
import { LiveObservationDetector } from "../tracker/detector.ts";
import { encodeGen3String } from "./charmap.ts";
import {
  EmeraldLiveAssembler,
  FrlgLiveAssembler,
  GEN3_PARTY_BUFFER_SIZE,
  GEN3_PARTY_MON_SIZE,
  GEN3_PC_BOX_BYTES,
  GEN3_PC_BOX_COUNT,
  GEN3_PC_BOX_NAME_BYTES,
  GEN3_STORED_MON_SIZE,
  GEN3_SUBSTRUCT_POSITIONS,
  classifyEmeraldBattleKind,
  classifyFrlgBattleKind,
  decodeGen3PartyMon,
  decodeGen3StoredMon,
  gen3Checksum,
  gen3Crypt,
  mapFrlgBattleOutcome,
  mapGen3InternalSpeciesToNational,
} from "./decoder.ts";
import type { EmeraldRomProfile } from "./emerald-profile.ts";
import type { FrlgRomProfile } from "./frlg-profile.ts";

function makeTestProfile(): FrlgRomProfile {
  const speciesNames = Array.from({ length: 387 }, (_, i) => (i === 0 ? "" : `Species ${i}`));
  speciesNames[4] = "GLUMANDA";
  speciesNames[25] = "PIKACHU";
  speciesNames[252] = "GECKARBOR";
  speciesNames[292] = "NINJATOM";
  speciesNames[358] = "PALIMPALIM";
  speciesNames[386] = "DEOXYS";

  const internalToNationalSpecies = Array.from({ length: 412 }, (_, i) => {
    if (i >= 1 && i <= 251) return i;
    if (i === 277) return 252;
    if (i === 303) return 292;
    if (i === 410) return 386;
    if (i === 411) return 358;
    return 0;
  });

  const speciesPrimaryTypes = Array.from({ length: 387 }, () => 0);
  speciesPrimaryTypes[4] = 10; // Fire
  speciesPrimaryTypes[25] = 13; // Electric

  const speciesAbilities: [number, number][] = Array.from({ length: 387 }, () => [1, 0]);
  speciesAbilities[4] = [66, 0]; // Großbrand
  speciesAbilities[25] = [9, 0]; // Statik
  speciesAbilities[252] = [65, 34]; // Notdünger / Chlorophyll (randomized 2nd ability)

  const speciesGenderRatios = Array.from({ length: 387 }, () => 127);
  speciesGenderRatios[4] = 31; // 12.5% female
  speciesGenderRatios[386] = 255; // genderless

  const abilities = Array.from({ length: 78 }, (_, i) => (i === 0 ? "" : `Ability ${i}`));
  abilities[9] = "STATIK";
  abilities[34] = "CHLOROPHYLL";
  abilities[65] = "NOTDÜNGER";
  abilities[66] = "GROSSBRAND";

  const items = Array.from({ length: 375 }, (_, i) => (i === 0 ? "" : `Item ${i}`));
  items[200] = "ÜBERRESTE";

  const locations = Array.from({ length: 0xc5 }, () => "");
  locations[0x58] = "ALABASTIA";
  locations[0x65] = "ROUTE 1";
  locations[0x66] = "ROUTE 2";

  return {
    profileId: "bprd_rev0",
    gameCode: "BPRD",
    revision: 0,
    speciesNames,
    internalToNationalSpecies,
    speciesCatchRates: [],
    speciesPrimaryTypes,
    speciesAbilities,
    speciesGenderRatios,
    speciesBaseStats: [],
    speciesGrowthRates: [],
    speciesBaseFriendship: [],
    abilities,
    items,
    moves: ["-", "PFUND", "KRATZER"],
    movePps: [],
    tmHmMoves: Array.from({ length: 58 }, () => 1),
    locations,
    mapLocations: {
      [(3 << 8) | 0]: 0x58, // Pallet Town
      [(3 << 8) | 19]: 0x65, // Route 1
    },
    trainerMaxLevels: [],
  };
}

function buildGen3PartyB64(mons: readonly Uint8Array[]): string {
  const buf = new Uint8Array(GEN3_PARTY_BUFFER_SIZE);
  for (const [idx, mon] of mons.entries()) {
    buf.set(mon, idx * GEN3_PARTY_MON_SIZE);
  }
  return Buffer.from(buf).toString("base64");
}

function buildSyntheticGen3Mon(opts: {
  readonly pid: number;
  readonly otId: number;
  readonly internalSpeciesId: number;
  readonly nickname: string;
  readonly rawNicknameBytes?: Uint8Array;
  readonly languageId?: number;
  readonly otName?: string;
  readonly heldItemId?: number;
  readonly metLocationId?: number;
  readonly metLevel?: number;
  readonly originGameId?: number;
  readonly isEgg?: boolean;
  readonly altAbility?: boolean;
  readonly level?: number;
  readonly hp?: number;
  readonly maxHp?: number;
  readonly statusRaw?: number;
  readonly corruptChecksum?: boolean;
}): Uint8Array {
  const raw = new Uint8Array(GEN3_PARTY_MON_SIZE);
  const view = new DataView(raw.buffer);
  view.setUint32(0x00, opts.pid >>> 0, true);
  view.setUint32(0x04, opts.otId >>> 0, true);
  raw.set(opts.rawNicknameBytes ?? encodeGen3String(opts.nickname, 10), 0x08);
  raw[0x12] = opts.languageId ?? 5; // German default
  raw[0x13] = 0x02 | (opts.isEgg ? 0x04 : 0); // hasSpecies | isEgg
  raw.set(encodeGen3String(opts.otName ?? "ROT", 7), 0x14);

  const blockG = new Uint8Array(12);
  const viewG = new DataView(blockG.buffer);
  viewG.setUint16(0, opts.internalSpeciesId, true);
  viewG.setUint16(2, opts.heldItemId ?? 0, true);
  viewG.setUint32(4, 1000, true);

  const blockA = new Uint8Array(12);
  const viewA = new DataView(blockA.buffer);
  viewA.setUint16(0, 1, true); // Pound

  const blockE = new Uint8Array(12);

  const blockM = new Uint8Array(12);
  const viewM = new DataView(blockM.buffer);
  blockM[1] = opts.metLocationId ?? 0x65;
  const originsInfo = ((opts.originGameId ?? 4) << 7) | ((opts.metLevel ?? 5) & 0x7f);
  viewM.setUint16(2, originsInfo, true);
  const ivWord =
    ((opts.isEgg ? 1 : 0) << 30) | ((opts.altAbility ? 1 : 0) << 31) | (15 | (15 << 5));
  viewM.setUint32(4, ivWord >>> 0, true);

  const selector = (opts.pid >>> 0) % 24;
  const pos = GEN3_SUBSTRUCT_POSITIONS[selector] ?? [0, 1, 2, 3];
  const plain = new Uint8Array(48);
  plain.set(blockG, pos[0] * 12);
  plain.set(blockA, pos[1] * 12);
  plain.set(blockE, pos[2] * 12);
  plain.set(blockM, pos[3] * 12);

  const sum = gen3Checksum(plain);
  view.setUint16(0x1c, opts.corruptChecksum ? (sum ^ 0x1234) & 0xffff : sum, true);
  raw.set(gen3Crypt(plain, opts.pid, opts.otId), 0x20);

  // Plaintext party tail
  view.setUint32(0x50, opts.statusRaw ?? 0, true);
  raw[0x54] = opts.level ?? 5;
  view.setUint16(0x56, opts.hp ?? 20, true);
  view.setUint16(0x58, opts.maxHp ?? 20, true);
  view.setUint16(0x5a, 12, true);
  view.setUint16(0x5c, 11, true);
  view.setUint16(0x5e, 13, true);
  view.setUint16(0x60, 10, true);
  view.setUint16(0x62, 10, true);

  return raw;
}

describe("Gen III PK3 decoder & FRLG live assembler", () => {
  it("decodes all 24 substructure orders, maps Hoenn internal species to National Dex, and validates checksums", () => {
    const profile = makeTestProfile();
    for (let mod = 0; mod < 24; mod++) {
      const pid = 0x10000000 + mod;
      const monBytes = buildSyntheticGen3Mon({
        pid,
        otId: 0x08455b4b,
        internalSpeciesId: 277, // Treecko -> National 252
        nickname: "GECKARBOR",
        heldItemId: 200,
        metLocationId: 0x58,
        altAbility: true,
        level: 16,
        hp: 40,
        maxHp: 45,
        statusRaw: 0x0380, // Toxic + battle toxic counter bits 8..11
      });
      const decoded = decodeGen3PartyMon(monBytes, 0, profile);
      expect(decoded).not.toBeNull();
      expect(decoded?.speciesId).toBe(252);
      expect(decoded?.speciesName).toBe("GECKARBOR");
      expect(decoded?.isNicknamed).toBe(false);
      expect(decoded?.abilityId).toBe(34);
      expect(decoded?.abilityName).toBe("CHLOROPHYLL");
      expect(decoded?.heldItemName).toBe("ÜBERRESTE");
      expect(decoded?.metLocationName).toBe("ALABASTIA");
      expect(decoded?.statusConditions).toEqual(["toxic"]);
    }

    // Chimecho (411 -> 358), Deoxys (410 -> 386), unused gap (252..276 -> 0)
    expect(mapGen3InternalSpeciesToNational(411)).toBe(358);
    expect(mapGen3InternalSpeciesToNational(410)).toBe(386);
    expect(mapGen3InternalSpeciesToNational(260)).toBe(0);

    // Corrupt checksum is rejected
    const bad = buildSyntheticGen3Mon({
      pid: 42,
      otId: 12345,
      internalSpeciesId: 4,
      nickname: "GLUMANDA",
      corruptChecksum: true,
    });
    expect(decodeGen3StoredMon(bad.subarray(0, GEN3_STORED_MON_SIZE), profile)).toBeNull();
  });

  it("detects shiny, gender, nicknames, eggs, and Shedinja split instance keys", () => {
    const profile = makeTestProfile();
    // TID=1, SID=0, PID=0x00000002 -> 1 ^ 0 ^ 2 ^ 0 = 3 (< 8 shiny), pid & 0xFF = 2 < 31 -> female
    const shinyCharmander = buildSyntheticGen3Mon({
      pid: 2,
      otId: 1,
      internalSpeciesId: 4,
      nickname: "FLAMME",
      metLocationId: 0xfe,
    });
    const decoded = decodeGen3PartyMon(shinyCharmander, 0, profile);
    expect(decoded?.isShiny).toBe(true);
    expect(decoded?.gender).toBe("female");
    expect(decoded?.isNicknamed).toBe(true);
    expect(decoded?.displayName).toBe("FLAMME");
    expect(decoded?.metLocationName).toBe("Ingame-Tausch");
    expect(decodeGen3PartyMon(shinyCharmander, 0, "bpre_rev0")?.metLocationName).toBe(
      "In-game trade",
    );

    const shedinja = buildSyntheticGen3Mon({
      pid: 0xdeadbeef,
      otId: 0x11223344,
      internalSpeciesId: 303, // Shedinja -> National 292
      nickname: "NINJATOM",
    });
    const decodedShed = decodeGen3StoredMon(shedinja.subarray(0, GEN3_STORED_MON_SIZE), profile);
    expect(decodedShed !== null && decodedShed !== "empty").toBe(true);
    if (decodedShed !== null && decodedShed !== "empty") {
      expect(decodedShed.speciesId).toBe(292);
      expect(decodedShed.instanceKey.endsWith(":shedinja")).toBe(true);
    }
  });

  it("classifies FRLG battle types and maps Gen III outcomes accurately", () => {
    expect(classifyFrlgBattleKind(0x0000)).toBe("wild");
    expect(classifyFrlgBattleKind(0x0008)).toBe("trainer");
    expect(classifyFrlgBattleKind(0x0018)).toBe("trainer"); // Oak's lab first battle
    expect(classifyFrlgBattleKind(0x0080)).toBe("safari");
    expect(classifyFrlgBattleKind(0x0200)).toBe("tutorial"); // Old Man
    expect(classifyFrlgBattleKind(0x10000)).toBe("tutorial"); // Poké Dude
    expect(classifyFrlgBattleKind(0x0400)).toBe("roaming");
    expect(classifyFrlgBattleKind(0x20000)).toBe("static"); // Scripted wild (Snorlax)
    expect(classifyFrlgBattleKind(0x42000)).toBe("static"); // FRLG legendary
    expect(classifyFrlgBattleKind(0x8000)).toBe("unsupported"); // Unmasked Ghost
    expect(classifyFrlgBattleKind(0xa000)).toBe("unsupported"); // Unveiled Marowak (uncatchable)

    expect(mapFrlgBattleOutcome(0)).toBe("in_progress");
    expect(mapFrlgBattleOutcome(1)).toBe("win");
    expect(mapFrlgBattleOutcome(2)).toBe("lose");
    expect(mapFrlgBattleOutcome(4)).toBe("fled");
    expect(mapFrlgBattleOutcome(6)).toBe("enemy_fled");
    expect(mapFrlgBattleOutcome(7)).toBe("captured");
    expect(mapFrlgBattleOutcome(0x87)).toBe("captured"); // strips link bit 0x80
    expect(mapFrlgBattleOutcome(8)).toBe("fled"); // out of Safari Balls
    expect(mapFrlgBattleOutcome(10)).toBe("enemy_fled"); // mon teleported
  });

  it.each([
    { profile: "bprd_rev0" },
    { profile: "bpre_rev0" },
    { profile: "bpgd_rev0" },
    { profile: "bped_rev0" },
    { profile: "bpee_rev0" },
  ] as const)(
    "reads $profile battle stats, encrypted ball stacks, National Dex flags and Safari factors",
    (version) => {
      const { profile } = version;
      const rates = Array.from({ length: 387 }, () => 0);
      rates[252] = 45;
      const rom = {
        ...makeTestProfile(),
        speciesCatchRates: rates,
      };
      const emerald = profile === "bped_rev0" || profile === "bpee_rev0";
      const assembler = emerald
        ? new EmeraldLiveAssembler(profile, {
            ...rom,
            profileId: profile,
            gameCode: profile === "bpee_rev0" ? "BPEE" : "BPED",
          })
        : new FrlgLiveAssembler(profile, { ...rom, profileId: profile });
      const enemy = buildSyntheticGen3Mon({
        pid: 777,
        otId: 0,
        internalSpeciesId: 277,
        nickname: "GECKARBOR",
        level: 20,
        hp: 20,
        maxHp: 100,
      });
      const mon = Buffer.alloc(0x50);
      mon.writeUInt16LE(277);
      mon[0x22] = 11;
      mon[0x28] = 20;
      mon[0x2a] = 20;
      mon[0x2c] = 100;
      const balls = Buffer.alloc(emerald ? 64 : 52);
      const keyLo = 0x4567;
      for (const [i, id] of [6, 4, 9, 7, 8, 10, 1, 5, 13].entries()) {
        balls.writeUInt16LE(id, i * 4);
        balls.writeUInt16LE((i + 1) ^ keyLo, i * 4 + 2);
      }
      const dex = Buffer.alloc(196);
      for (let i = 0; i < 4; i++) dex[49 * i + 31] = 8;
      let seq = 0;
      const read = (battleType = 0, turns = 10, safariModifier = 2) => {
        const snap = {
          type: "ram_snapshot",
          epoch: 1,
          seq: ++seq,
          frame: seq,
          reason: "edge",
          fieldActive: true,
          saveValid: true,
          inOverworld: false,
          location: null,
          trainer: null,
          hasPokeballs: true,
          e4HealingItemCount: null,
          repelSteps: null,
          partyCount: 0,
          partyB64: null,
          battle: {
            battleInstanceId: 1,
            inLiveLoop: true,
            battleType,
            outcome: 0,
            mapGroup: 3,
            mapNum: 19,
            battlersCount: 2,
            activeSlots: [0, 0, 6, 6],
            caughtBattlerIdx: 0,
            trainerId: null,
            trainerId2: null,
            trainerItemsUsed: null,
            playerBagConsumableCount: null,
            enemyPartyCount: 1,
            enemyPartyB64: buildGen3PartyB64([enemy]),
            catchContext: {
              battler: 1,
              monB64: mon.toString("base64"),
              ballsB64: balls.toString("base64"),
              keyLo,
              mapType: emerald ? 5 : null,
              turns,
              dexB64: dex.toString("base64"),
              safariBalls: 24,
              safariModifier,
            },
          },
        } as const;
        return assembler.applyRamSnapshot({ ...snap, ...version })?.battle?.catchOdds?.balls;
      };
      mon.writeUInt32LE(778, 0x48);
      expect(read()).toBeUndefined();
      mon.writeUInt32LE(777, 0x48);
      const result = read();
      expect(result?.map((b) => [b.itemId, b.quantity])).toEqual([
        [6, 1],
        [4, 2],
        [9, 3],
        [7, 4],
        [8, 5],
        [10, 6],
        [1, 7],
      ]);
      expect(result?.map((b) => Math.round(b.probability * 10000))).toEqual([
        5028,
        1678,
        5028,
        emerald ? 6242 : 1678,
        3369,
        3369,
        10000,
      ]);
      dex[31] = 0;
      expect(read()?.[2]?.probability).toBe(result?.[1]?.probability);
      expect(read(0, 30)?.[5]?.probability).toBeCloseTo(0.62424, 5);
      expect(read(0, 247)?.[5]?.probability).toBeLessThan(0.1);
      expect(read(emerald ? 0x200 : 0x8000)).toBeUndefined();
      expect(read(8)).toBeUndefined();
      mon[0x28] = 100;
      const safari = read(0x80);
      expect(safari).toMatchObject([{ itemId: 5, quantity: 24 }]);
      expect(safari?.[0]?.probability).toBeCloseTo(0.04904, 5);
      expect(read(0x80, 0, 3)?.[0]?.probability).toBeCloseTo(0.0809, 5);
    },
  );

  it.each(["bprd_rev0", "bpre_rev0", "bpgd_rev0"] as const)(
    "%s assembles overworld, PC box deltas, trainer item diffs, and preserves real party during Poké Dude tutorials",
    (id) => {
      const profile: FrlgRomProfile = {
        ...makeTestProfile(),
        profileId: id,
        gameCode: id === "bpgd_rev0" ? "BPGD" : id === "bpre_rev0" ? "BPRE" : "BPRD",
      };
      const assembler = new FrlgLiveAssembler(profile.profileId, profile);

      const realParty = new Uint8Array(GEN3_PARTY_BUFFER_SIZE);
      realParty.set(
        buildSyntheticGen3Mon({
          pid: 0x11111111,
          otId: 0x00010002,
          internalSpeciesId: 4,
          nickname: "GLUMANDA",
          level: 10,
          hp: 30,
          maxHp: 30,
        }),
        0,
      );

      const owSnap: BizHawkFrlgRamSnapshot = {
        type: "ram_snapshot",
        profile: id,
        epoch: 1,
        seq: 1,
        frame: 120,
        reason: "init",
        saveValid: true,
        fieldActive: true,
        inOverworld: true,
        trainer: { tid: 2, sid: 1, badges: 0b00000101, bossProgressMask: 0 },
        location: { mapGroup: 3, mapNum: 19, x: 10, y: 12 },
        hasPokeballs: true,
        e4HealingItemCount: null,
        repelSteps: 0,
        partyCount: 1,
        partyB64: Buffer.from(realParty).toString("base64"),
        battle: null,
      };

      const other = id === "bpgd_rev0" ? "bprd_rev0" : "bpgd_rev0";
      expect(assembler.applyRamSnapshot({ ...owSnap, profile: other })).toBeNull();
      const state1 = assembler.applyRamSnapshot(owSnap, 1000);
      expect(state1?.profile).toBe(id);
      expect(state1?.scene).toBe("overworld");
      expect(state1?.trainer?.badgeCount).toBe(2);
      expect(state1?.location?.locationId).toBe(0x65);
      expect(state1?.location?.name).toBe("ROUTE 1");
      expect(state1?.party).toHaveLength(1);
      expect(state1?.party[0]?.speciesId).toBe(4);

      // Apply PC box delta with 1 boxed Pikachu in Box 0
      const box0 = new Uint8Array(GEN3_PC_BOX_BYTES);
      box0.set(
        buildSyntheticGen3Mon({
          pid: 0x22222222,
          otId: 0x00010002,
          internalSpeciesId: 25,
          nickname: "PIKACHU",
        }).subarray(0, GEN3_STORED_MON_SIZE),
        0,
      );
      const boxNames = new Uint8Array(GEN3_PC_BOX_COUNT * GEN3_PC_BOX_NAME_BYTES);
      boxNames.set(encodeGen3String("TEAM", GEN3_PC_BOX_NAME_BYTES), 0);

      const pcDelta: BizHawkPcBoxesDelta = {
        type: "pc_boxes_delta",
        profile: id,
        epoch: 1,
        seq: 2,
        frame: 125,
        full: true,
        currentBox: 0,
        boxNamesB64: Buffer.from(boxNames).toString("base64"),
        boxes: [{ index: 0, dataB64: Buffer.from(box0).toString("base64") }],
      };
      expect(assembler.applyPcBoxesDelta({ ...pcDelta, profile: other }).ignored).toBe(true);
      const pcRes = assembler.applyPcBoxesDelta(pcDelta, 1100);
      expect(pcRes.needsResync).toBe(false);
      expect(pcRes.state?.boxedCount).toBe(1);
      expect(pcRes.state?.boxedPokemon[0]?.speciesId).toBe(25);
      expect(pcRes.state?.boxedPokemon[0]?.boxName).toBe("TEAM");

      // Poké Dude tutorial swaps gPlayerParty with a fake mon -> assembler must preserve real party!
      const fakeParty = new Uint8Array(GEN3_PARTY_BUFFER_SIZE);
      fakeParty.set(
        buildSyntheticGen3Mon({
          pid: 0x99999999,
          otId: 0x00000001,
          internalSpeciesId: 25,
          nickname: "TUTORIAL",
          level: 5,
        }),
        0,
      );
      const tutorialSnap: BizHawkFrlgRamSnapshot = {
        ...owSnap,
        seq: 3,
        frame: 200,
        inOverworld: false,
        partyCount: 1,
        partyB64: Buffer.from(fakeParty).toString("base64"),
        battle: {
          battleInstanceId: 1,
          inLiveLoop: true,
          battleType: 0x10000, // BTYPE_POKE_DUDE
          outcome: 0,
          mapGroup: 3,
          mapNum: 19,
          battlersCount: 2,
          activeSlots: [0, 0, 6, 6],
          caughtBattlerIdx: 0,
          trainerId: null,
          trainerItemsUsed: null,
          playerBagConsumableCount: null,
          enemyPartyCount: 1,
          enemyPartyB64: Buffer.from(fakeParty).toString("base64"),
        },
      };
      const tutState = assembler.applyRamSnapshot(tutorialSnap, 1200);
      expect(tutState?.scene).toBe("battle");
      expect(tutState?.battle?.kind).toBe("tutorial");
      expect(tutState?.party[0]?.speciesId).toBe(4);
      expect(tutState?.party[0]?.pid).toBe(0x11111111);

      // Pre-battle / post-battle Teachy TV frames suppress partyB64 & hasPokeballs while preserving real party.
      const teachyTransition = assembler.applyRamSnapshot(
        {
          ...owSnap,
          seq: 4,
          frame: 210,
          inOverworld: false,
          hasPokeballs: null,
          partyCount: 0,
          partyB64: null,
          battle: null,
        },
        1250,
      );
      expect(teachyTransition?.party).toHaveLength(1);
      expect(teachyTransition?.party[0]?.pid).toBe(0x11111111);
      expect(teachyTransition?.hasPokeballs).toBeNull();

      // Wild battle with stale gEnemyPartyCount=6 still decodes the single occupied enemy in slot 0.
      const singleEnemyBuf = new Uint8Array(GEN3_PARTY_BUFFER_SIZE);
      singleEnemyBuf.set(
        buildSyntheticGen3Mon({
          pid: 0x77777777,
          otId: 0,
          internalSpeciesId: 25,
          nickname: "PIKACHU",
          level: 4,
        }),
        0,
      );
      const wildStaleCount = assembler.applyRamSnapshot(
        {
          ...owSnap,
          seq: 5,
          frame: 260,
          inOverworld: false,
          battle: {
            battleInstanceId: 2,
            inLiveLoop: true,
            battleType: 0,
            outcome: 0,
            mapGroup: 3,
            mapNum: 19,
            battlersCount: 2,
            activeSlots: [0, 0, 6, 6],
            caughtBattlerIdx: 0,
            trainerId: null,
            trainerItemsUsed: null,
            playerBagConsumableCount: null,
            enemyPartyCount: 6,
            enemyPartyB64: Buffer.from(singleEnemyBuf).toString("base64"),
          },
        },
        1300,
      );
      expect(wildStaleCount?.battle?.enemies).toHaveLength(1);
      expect(wildStaleCount?.battle?.enemies[0]?.speciesId).toBe(25);
      expect(wildStaleCount?.battle?.activeEnemyIndices).toEqual([0]);
    },
  );

  it("localizes Gen III eggs that store the Japanese タマゴ nickname with languageId=1", () => {
    const profile = makeTestProfile();
    const eggBytes = buildSyntheticGen3Mon({
      pid: 0x12345678,
      otId: 0x00010002,
      internalSpeciesId: 4,
      nickname: "",
      rawNicknameBytes: Uint8Array.of(0x60, 0x6f, 0x8b, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff),
      languageId: 1,
      isEgg: true,
      metLocationId: 0xfd,
      level: 5,
    });
    const decoded = decodeGen3PartyMon(eggBytes, 0, profile);
    expect(decoded).not.toBeNull();
    expect(decoded?.isEgg).toBe(true);
    expect(decoded?.nickname).toBe("タマゴ");
    expect(decoded?.displayName).toBe("Ei");
    expect(decoded?.metLocationName).toBe("Pokémon-Ei");
    expect(decoded?.eggLocationId).toBe(0xfd);
    expect(decoded?.eggLocationName).toBe("Pokémon-Ei");
    for (const [profileId, gameCode] of [
      ["bpre_rev0", "BPRE"],
      ["bpee_rev0", "BPEE"],
    ] as const) {
      for (const source of [{ ...profile, profileId, gameCode }, profileId]) {
        expect(decodeGen3PartyMon(eggBytes, 0, source)).toMatchObject({
          nickname: "タマゴ",
          displayName: "Egg",
          metLocationName: "Pokémon Egg",
          eggLocationName: "Pokémon Egg",
        });
      }
    }
  });

  it("preserves bred egg collection location in eggLocationId and decodes Unown form from PID", () => {
    const profile = makeTestProfile();
    const bredEgg = buildSyntheticGen3Mon({
      pid: 0x22223333,
      otId: 0x00010002,
      internalSpeciesId: 4,
      nickname: "",
      rawNicknameBytes: Uint8Array.of(0x60, 0x6f, 0x8b, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff),
      languageId: 1,
      isEgg: true,
      metLocationId: 0x58,
      level: 5,
    });
    const decodedEgg = decodeGen3PartyMon(bredEgg, 0, profile);
    expect(decodedEgg?.eggLocationId).toBe(0x58);
    expect(decodedEgg?.eggLocationName).toBe("ALABASTIA");

    const unownB = buildSyntheticGen3Mon({
      pid: 1,
      otId: 0x00010002,
      internalSpeciesId: 201,
      nickname: "ICOGNITO",
      level: 25,
    });
    expect(decodeGen3PartyMon(unownB, 0, profile)?.form).toBe(1);
  });

  it("enforces independent RAM/PC sequence ordering, ignores wrong profiles, and resets caches on epoch restore", () => {
    const profile = makeTestProfile();
    const ramOutcomes: string[] = [];
    const pcOutcomes: string[] = [];
    const assembler = new FrlgLiveAssembler(profile.profileId, profile, {
      onRamDecision: (_snap, decision) => ramOutcomes.push(decision.outcome),
      onPcDecision: (_delta, decision) => pcOutcomes.push(decision.outcome),
    });

    const partyBuf = new Uint8Array(GEN3_PARTY_BUFFER_SIZE);
    partyBuf.set(
      buildSyntheticGen3Mon({
        pid: 0x10203040,
        otId: 0x00010002,
        internalSpeciesId: 4,
        nickname: "GLUMANDA",
        level: 5,
      }),
      0,
    );

    const box0 = new Uint8Array(GEN3_PC_BOX_BYTES);
    box0.set(
      buildSyntheticGen3Mon({
        pid: 0x55667788,
        otId: 0x00010002,
        internalSpeciesId: 25,
        nickname: "PIKACHU",
      }).subarray(0, GEN3_STORED_MON_SIZE),
      0,
    );

    const baseSnap: BizHawkFrlgRamSnapshot = {
      type: "ram_snapshot",
      profile: "bprd_rev0",
      epoch: 1,
      seq: 10,
      frame: 100,
      reason: "init",
      saveValid: true,
      fieldActive: true,
      inOverworld: true,
      trainer: { tid: 2, sid: 1, badges: 0, bossProgressMask: 0 },
      location: { mapGroup: 3, mapNum: 0, x: 5, y: 5 },
      hasPokeballs: true,
      e4HealingItemCount: null,
      repelSteps: 0,
      partyCount: 1,
      partyB64: Buffer.from(partyBuf).toString("base64"),
      battle: null,
    };

    const basePc: BizHawkPcBoxesDelta = {
      type: "pc_boxes_delta",
      profile: "bprd_rev0",
      epoch: 1,
      seq: 9,
      frame: 105,
      full: true,
      currentBox: 0,
      boxNamesB64: null,
      boxes: [{ index: 0, dataB64: Buffer.from(box0).toString("base64") }],
    };

    // RAM seq 10, then PC seq 9, then RAM seq 11 all accept independently.
    expect(assembler.applyRamSnapshot(baseSnap, 1000)?.party).toHaveLength(1);
    const pc1 = assembler.applyPcBoxesDelta(basePc, 1010);
    expect(pc1.needsResync).toBe(false);
    expect(pc1.state?.boxedCount).toBe(1);
    expect(assembler.applyRamSnapshot({ ...baseSnap, seq: 11, frame: 110 }, 1020)?.boxedCount).toBe(
      1,
    );

    // Duplicate/older seq and older epoch are rejected without mutating state.
    expect(assembler.applyRamSnapshot({ ...baseSnap, seq: 11 }, 1030)?.seq).toBe(11);
    expect(assembler.applyRamSnapshot({ ...baseSnap, epoch: 0, seq: 99 }, 1040)?.epoch).toBe(1);
    expect(assembler.applyPcBoxesDelta({ ...basePc, seq: 9 }, 1050)).toMatchObject({
      needsResync: false,
      ignored: true,
    });

    // Wrong profile is ignored without advancing epoch/seq.
    const wrongProfilePc: BizHawkPcBoxesDelta = { ...basePc, profile: "cpud_rev0", epoch: 99 };
    expect(assembler.applyPcBoxesDelta(wrongProfilePc, 1060)).toMatchObject({
      needsResync: false,
      ignored: true,
    });
    expect(assembler.state?.epoch).toBe(1);

    // Restore to epoch 2 with PC arriving first clears prior PC and RAM caches cleanly.
    const epoch2Pc = assembler.applyPcBoxesDelta({ ...basePc, epoch: 2, seq: 1, boxes: [] }, 2000);
    expect(epoch2Pc.state).toBeNull();
    const epoch2Ram = assembler.applyRamSnapshot({ ...baseSnap, epoch: 2, seq: 1 }, 2010);
    expect(epoch2Ram?.epoch).toBe(2);
    expect(epoch2Ram?.boxedCount).toBe(0);

    // Late packet from epoch 1 is ignored after restore.
    expect(assembler.applyRamSnapshot({ ...baseSnap, epoch: 1, seq: 50 }, 2020)?.epoch).toBe(2);
    expect(ramOutcomes).toEqual([
      "accepted",
      "accepted",
      "stale_seq",
      "stale_epoch",
      "accepted",
      "stale_epoch",
    ]);
    expect(pcOutcomes).toEqual(["accepted", "stale_seq", "accepted"]);
  });

  it("omits unobserved trainer battle item counters and retains measured zeroes across transient nulls", () => {
    const profile = makeTestProfile();
    const assembler = new FrlgLiveAssembler(profile.profileId, profile);
    const partyBuf = new Uint8Array(GEN3_PARTY_BUFFER_SIZE);
    partyBuf.set(
      buildSyntheticGen3Mon({
        pid: 0x11111111,
        otId: 0x00010002,
        internalSpeciesId: 4,
        nickname: "GLUMANDA",
        level: 10,
      }),
      0,
    );
    const enemyBuf = new Uint8Array(GEN3_PARTY_BUFFER_SIZE);
    enemyBuf.set(
      buildSyntheticGen3Mon({
        pid: 0x22222222,
        otId: 0,
        internalSpeciesId: 25,
        nickname: "PIKACHU",
        level: 9,
      }),
      0,
    );

    const baseBattle: NonNullable<BizHawkFrlgRamSnapshot["battle"]> = {
      battleInstanceId: 42,
      inLiveLoop: true,
      battleType: 0x08, // BTYPE_TRAINER
      outcome: 0,
      mapGroup: 3,
      mapNum: 19,
      battlersCount: 2,
      activeSlots: [0, 0, 6, 6],
      caughtBattlerIdx: 0,
      trainerId: 100,
      trainerItemsUsed: null,
      playerBagConsumableCount: null,
      enemyPartyCount: 1,
      enemyPartyB64: Buffer.from(enemyBuf).toString("base64"),
    };
    const baseSnap: BizHawkFrlgRamSnapshot = {
      type: "ram_snapshot",
      profile: "bprd_rev0",
      epoch: 1,
      seq: 1,
      frame: 100,
      reason: "edge",
      saveValid: true,
      fieldActive: true,
      inOverworld: false,
      trainer: { tid: 2, sid: 1, badges: 0, bossProgressMask: 0 },
      location: { mapGroup: 3, mapNum: 19, x: 5, y: 5 },
      hasPokeballs: true,
      e4HealingItemCount: null,
      repelSteps: 0,
      partyCount: 1,
      partyB64: Buffer.from(partyBuf).toString("base64"),
      battle: baseBattle,
    };

    const s0 = assembler.applyRamSnapshot(baseSnap, 1000);
    expect(s0?.battle?.trainerItemsUsed).toBeUndefined();
    expect(s0?.battle?.playerItemsUsed).toBeUndefined();

    const s1 = assembler.applyRamSnapshot(
      {
        ...baseSnap,
        seq: 2,
        battle: { ...baseBattle, trainerItemsUsed: 0, playerBagConsumableCount: 4 },
      },
      1100,
    );
    expect(s1?.battle?.trainerItemsUsed).toBe(0);
    expect(s1?.battle?.playerItemsUsed).toBe(0);

    const s2 = assembler.applyRamSnapshot(
      {
        ...baseSnap,
        seq: 3,
        battle: { ...baseBattle, trainerItemsUsed: null, playerBagConsumableCount: null },
      },
      1200,
    );
    expect(s2?.battle?.trainerItemsUsed).toBe(0);
    expect(s2?.battle?.playerItemsUsed).toBe(0);
  });

  it("replays faint -> replacement -> victory and capture -> party addition through FrlgLiveAssembler and detector", () => {
    const profile = makeTestProfile();
    const assembler = new FrlgLiveAssembler(profile.profileId, profile);
    const detector = new LiveObservationDetector([]);
    const leadOpts = {
      pid: 0x10101010,
      otId: 0x00010002,
      internalSpeciesId: 4,
      nickname: "GLUMANDA",
      metLocationId: 0x58,
      level: 8,
      maxHp: 24,
    };
    const leadAlive = buildSyntheticGen3Mon({ ...leadOpts, hp: 24 });
    const leadFainted = buildSyntheticGen3Mon({ ...leadOpts, hp: 0 });
    const backup = buildSyntheticGen3Mon({
      pid: 0x20202020,
      otId: 0x00010002,
      internalSpeciesId: 25,
      nickname: "PIKACHU",
      metLocationId: 0x65,
      level: 7,
      hp: 20,
      maxHp: 20,
    });
    // Treecko's Gen III internal species ID is 277 (maps to National Dex 252).
    const enemyOpts = {
      pid: 0x30303030,
      otId: 0,
      internalSpeciesId: 277,
      nickname: "GECKARBOR",
      level: 7,
      maxHp: 22,
    };
    const enemyAlive = buildSyntheticGen3Mon({ ...enemyOpts, hp: 22 });
    const enemyFainted = buildSyntheticGen3Mon({ ...enemyOpts, hp: 0 });
    const wildOpts = {
      pid: 0x40404040,
      internalSpeciesId: 277,
      nickname: "GECKARBOR",
      level: 4,
      hp: 15,
      maxHp: 15,
    };
    const wildTreecko = buildSyntheticGen3Mon({ ...wildOpts, otId: 0 });
    const caughtTreecko = buildSyntheticGen3Mon({
      ...wildOpts,
      otId: 0x00010002,
      metLocationId: 0x65,
      metLevel: 4,
    });

    let seq = 0;
    let frame = 80;
    const step = (
      party: readonly Uint8Array[],
      battle: BizHawkFrlgRamSnapshot["battle"] = null,
      reason: BizHawkFrlgRamSnapshot["reason"] = "edge",
    ) => {
      seq += 1;
      frame += 20;
      const state = assembler.applyRamSnapshot(
        {
          type: "ram_snapshot",
          profile: "bprd_rev0",
          epoch: 1,
          seq,
          frame,
          reason,
          saveValid: true,
          fieldActive: true,
          inOverworld: battle === null,
          trainer: { tid: 2, sid: 1, badges: 0, bossProgressMask: 0 },
          location: { mapGroup: 3, mapNum: 19, x: 5, y: 5 },
          hasPokeballs: true,
          e4HealingItemCount: null,
          repelSteps: 0,
          partyCount: party.length,
          partyB64: buildGen3PartyB64(party),
          battle,
        },
        1000 + seq * 100,
      );
      expect(state).not.toBeNull();
      return { state, events: state ? detector.observe(state) : [] };
    };
    const trainerBattle = (
      overrides: Partial<NonNullable<BizHawkFrlgRamSnapshot["battle"]>>,
    ): NonNullable<BizHawkFrlgRamSnapshot["battle"]> => ({
      battleInstanceId: 1,
      inLiveLoop: true,
      battleType: 0x08,
      outcome: 0,
      mapGroup: 3,
      mapNum: 19,
      battlersCount: 2,
      activeSlots: [0, 0, 6, 6],
      caughtBattlerIdx: 0,
      trainerId: 100,
      trainerItemsUsed: 0,
      playerBagConsumableCount: 3,
      enemyPartyCount: 1,
      enemyPartyB64: buildGen3PartyB64([enemyAlive]),
      ...overrides,
    });

    step([leadAlive, backup], null, "init");

    // Trainer battle: enemy decodes, lead faints, backup replaces, player wins without wipe.
    const start = step([leadAlive, backup], trainerBattle({}));
    expect(start.state?.battle?.enemies[0]?.speciesId).toBe(252);

    const faint = step([leadFainted, backup], trainerBattle({ activeSlots: [1, 0, 6, 6] }));
    expect(faint.state?.battle?.activeSlots?.[0]).toBe(1);
    expect(faint.events.some((e) => e.payload.type === "pokemon_fainted")).toBe(true);
    expect(faint.events.some((e) => e.payload.type === "party_wipe_detected")).toBe(false);

    const win = step(
      [leadFainted, backup],
      trainerBattle({
        activeSlots: [1, 0, 6, 6],
        outcome: 1,
        enemyPartyB64: buildGen3PartyB64([enemyFainted]),
      }),
    );
    expect(win.state?.battle?.outcome).toBe("win");
    expect(
      step([leadFainted, backup]).events.some((e) => e.payload.type === "party_wipe_detected"),
    ).toBe(false);

    // Wild capture -> party addition on Route 1.
    const wildBattle = (outcome: number, caughtBattlerIdx: number) =>
      trainerBattle({
        battleInstanceId: 2,
        battleType: 0,
        outcome,
        activeSlots: [1, 0, 6, 6],
        caughtBattlerIdx,
        trainerId: null,
        trainerItemsUsed: null,
        playerBagConsumableCount: null,
        enemyPartyB64: buildGen3PartyB64([wildTreecko]),
      });
    step([leadFainted, backup], wildBattle(0, 0));
    step([leadFainted, backup], wildBattle(7, 1));
    const cap = step([leadFainted, backup, caughtTreecko]);
    const resolved = cap.events.find((e) => e.payload.type === "encounter_resolved");
    const obtained = cap.events.find((e) => e.payload.type === "pokemon_obtained");
    expect(resolved?.payload.type).toBe("encounter_resolved");
    expect(obtained?.payload.type).toBe("pokemon_obtained");
    if (
      resolved?.payload.type === "encounter_resolved" &&
      obtained?.payload.type === "pokemon_obtained"
    ) {
      expect(resolved.payload.outcome).toBe("captured");
      expect(obtained.payload.originKind).toBe("wild_capture");
      expect(obtained.payload.speciesId).toBe(252);
      expect(obtained.payload.linkedEncounterEventId).toBe(resolved.id);
    }
  });

  it("classifies Emerald battle flags, resolves Littleroot loc 0, guards Wally tutorial, and filters NPC partner slots", () => {
    expect(classifyEmeraldBattleKind(0x0000)).toBe("wild");
    expect(classifyEmeraldBattleKind(0x0008)).toBe("trainer");
    expect(classifyEmeraldBattleKind(0x0080)).toBe("safari");
    expect(classifyEmeraldBattleKind(0x0200)).toBe("tutorial"); // Wally tutorial
    expect(classifyEmeraldBattleKind(0x0400)).toBe("roaming");
    expect(classifyEmeraldBattleKind(0x4000)).toBe("static"); // Regi
    expect(classifyEmeraldBattleKind(0x40000000)).toBe("static"); // Rayquaza
    expect(classifyEmeraldBattleKind(0x00200000)).toBe("unsupported"); // Battle Pyramid
    expect(classifyEmeraldBattleKind(0x01000000)).toBe("unsupported"); // Recorded battle
    expect(classifyEmeraldBattleKind(0x04000000)).toBe("unsupported"); // Trainer Hill
    expect(classifyEmeraldBattleKind(0x00408049)).toBe("trainer"); // Mossdeep 2v2 with Steven

    const base = makeTestProfile();
    const emLocations = Array.from({ length: 213 }, () => "");
    emLocations[0] = "WURZELHEIM";
    emLocations[13] = "MOOSBACH CITY";
    const emProfile: EmeraldRomProfile = {
      ...base,
      profileId: "bped_rev0",
      gameCode: "BPED",
      items: [...base.items, "MAGMAEMBLEM", "ALTE KARTE"],
      locations: emLocations,
      mapLocations: { [(0 << 8) | 0]: 0, [(0 << 8) | 13]: 13 },
    };

    const asm = new EmeraldLiveAssembler("bped_rev0", emProfile);
    const playerMon = buildSyntheticGen3Mon({
      pid: 0x10101010,
      otId: 0x00010002,
      internalSpeciesId: 277, // Treecko (252)
      nickname: "GECKARBOR",
      heldItemId: 376, // Emerald-only max item ID
      metLocationId: 0, // Littleroot Town
      level: 5,
      hp: 20,
      maxHp: 20,
    });
    const stevenMon = buildSyntheticGen3Mon({
      pid: 0x20202020,
      otId: 0x00090009,
      internalSpeciesId: 25,
      nickname: "METANG",
      level: 42,
      hp: 0,
      maxHp: 110,
    });

    const owParty = new Uint8Array(GEN3_PARTY_BUFFER_SIZE);
    owParty.set(playerMon, 0);
    const owSnap: BizHawkEmeraldRamSnapshot = {
      type: "ram_snapshot",
      profile: "bped_rev0",
      epoch: 1,
      seq: 1,
      frame: 60,
      reason: "init",
      saveValid: true,
      fieldActive: true,
      inOverworld: true,
      trainer: { tid: 2, sid: 1, badges: 0, bossProgressMask: 0 },
      location: { mapGroup: 0, mapNum: 0, x: 5, y: 5 },
      hasPokeballs: true,
      e4HealingItemCount: null,
      repelSteps: 0,
      partyCount: 1,
      partyB64: Buffer.from(owParty).toString("base64"),
      battle: null,
    };

    const english = new EmeraldLiveAssembler("bpee_rev0", {
      ...emProfile,
      profileId: "bpee_rev0",
      gameCode: "BPEE",
      locations: ["LITTLEROOT TOWN"],
    });
    expect(english.applyRamSnapshot(owSnap)).toBeNull();
    const enState = english.applyRamSnapshot({ ...owSnap, profile: "bpee_rev0" });
    expect(enState?.location).toMatchObject({ locationId: 0, name: "LITTLEROOT TOWN" });
    expect(enState?.party[0]).toMatchObject({
      heldItemId: 376,
      metLocationName: "LITTLEROOT TOWN",
    });
    const egg = buildSyntheticGen3Mon({
      pid: 0x12345678,
      otId: 0x00010002,
      internalSpeciesId: 4,
      nickname: "",
      isEgg: true,
      metLocationId: 0xfd,
    });
    const uncatalogued = new EmeraldLiveAssembler("bpee_rev0", null).applyRamSnapshot({
      ...owSnap,
      profile: "bpee_rev0",
      partyCount: 2,
      partyB64: buildGen3PartyB64([playerMon, egg]),
    });
    expect(uncatalogued?.party).toMatchObject([
      { speciesId: 252, heldItemId: 376 },
      { displayName: "Egg", metLocationName: "Pokémon Egg" },
    ]);
    const owState = asm.applyRamSnapshot(owSnap, 1000);
    expect(owState?.location).toMatchObject({ locationId: 0, name: "WURZELHEIM", settled: true });
    expect(owState?.party[0]).toMatchObject({
      speciesId: 252,
      heldItemId: 376,
      metLocationId: 0,
      metLocationName: "WURZELHEIM",
    });

    // The borrowed lead spans the walk to Route 102 and the dialogue after the catch.
    const escort: BizHawkEmeraldRamSnapshot = {
      ...owSnap,
      seq: 2,
      frame: 308595,
      inOverworld: false,
      hasPokeballs: null,
      partyCount: 0,
      partyB64: null,
    };
    expect(asm.applyRamSnapshot(escort, 1250)?.party).toEqual(owState?.party);
    const wallySnap: BizHawkEmeraldRamSnapshot = {
      ...escort,
      seq: 3,
      frame: 310059,
      battle: {
        battleInstanceId: 1,
        inLiveLoop: true,
        battleType: 0x0200,
        outcome: 0,
        mapGroup: 0,
        mapNum: 0,
        battlersCount: 2,
        activeSlots: [0, 0, 6, 6],
        caughtBattlerIdx: 0,
        trainerId: null,
        trainerId2: null,
        trainerItemsUsed: null,
        playerBagConsumableCount: null,
        enemyPartyCount: 0,
        enemyPartyB64: null,
      },
    };
    const wallyState = asm.applyRamSnapshot(wallySnap, 1500);
    expect(wallyState?.battle?.kind).toBe("tutorial");
    expect(wallyState?.party).toHaveLength(1);
    expect(wallyState?.party[0]?.speciesId).toBe(252);
    const afterCatch = asm.applyRamSnapshot({ ...escort, seq: 4, frame: 320054 }, 1750);
    expect(afterCatch?.battle).toBeNull();
    expect(afterCatch?.party).toEqual(owState?.party);
    expect(afterCatch?.hasPokeballs).toBeNull();

    // Mossdeep Space Center double battle with Steven: slots 3..5 belong to partner and are excluded.
    const partnerParty = new Uint8Array(GEN3_PARTY_BUFFER_SIZE);
    partnerParty.set(playerMon, 0);
    partnerParty.set(stevenMon, 3 * GEN3_PARTY_MON_SIZE);
    const partnerSnap: BizHawkEmeraldRamSnapshot = {
      ...owSnap,
      seq: 5,
      frame: 330000,
      inOverworld: false,
      location: { mapGroup: 0, mapNum: 13, x: 10, y: 10 },
      partyCount: 4,
      partyB64: Buffer.from(partnerParty).toString("base64"),
      battle: {
        battleInstanceId: 2,
        inLiveLoop: true,
        battleType: 0x00408049, // DOUBLE | TRAINER | MULTI | TWO_OPPONENTS | INGAME_PARTNER
        outcome: 0,
        mapGroup: 0,
        mapNum: 13,
        battlersCount: 4,
        activeSlots: [0, 0, 3, 3],
        caughtBattlerIdx: 0,
        trainerId: 734,
        trainerId2: 514,
        trainerItemsUsed: 0,
        playerBagConsumableCount: 5,
        enemyPartyCount: 0,
        enemyPartyB64: null,
      },
    };
    const partnerState = asm.applyRamSnapshot(partnerSnap, 2000);
    expect(partnerState?.battle).toMatchObject({
      kind: "trainer",
      isDouble: true,
      isPartner: true,
      trainerId: 734,
      trainerId2: 514,
    });
    expect(partnerState?.party).toHaveLength(1);
    expect(partnerState?.party[0]?.speciesId).toBe(252);
  });
});
