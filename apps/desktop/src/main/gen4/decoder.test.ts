import {
  HGSS_PROFILE_IDS,
  MEMORY_PROFILE_META,
  BadgesUpdatedPayloadSchema,
  type HgssProfileId,
} from "@lockin/domain";
import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import type {
  BizHawkGen4RamSnapshot,
  BizHawkPcBoxesDelta,
  BizHawkRamSnapshot,
} from "../bizhawk.ts";
import { LiveObservationDetector } from "../tracker/detector.ts";
import {
  GEN4_BLOCK_POSITIONS,
  GEN4_PARTY_MON_SIZE,
  GEN4_PARTY_STRUCT_SIZE,
  GEN4_PC_BOX_BYTES,
  GEN4_PC_BOX_COUNT,
  GEN4_PC_BOX_NAME_BYTES,
  GEN4_STORED_MON_SIZE,
  Gen4LiveAssembler,
  decodeGen4PartyBuffer,
  decodeGen4PartyMon,
  decodeGen4PcBox,
  decodeGen4StoredMon,
  decodeGen4String,
  gen4Checksum,
  gen4Crypt,
  isGen4Shiny,
  mapNativeBattleOutcome,
  resolvePlatinumLocationId,
  resolvePlatinumLocationName,
} from "./decoder.ts";
import { isHgssProfileId, type HgssRomProfile } from "./hgss-profile.ts";
import { CPUD_REV0_LAYOUT, CPUE_REV0_LAYOUT, type PlatinumRomProfile } from "./platinum-profile.ts";

// Real Lv. 5 Ledian captured live from German Platinum (CPUD rev 0) BizHawk 2.11.1 Main RAM.
const LIVE_CPUD_LEDIAN_HEX =
  "dc3b46e60000c54a70f16eb0918a583c6b81f29d32761780fa8f55231a5418aa" +
  "4398d6820d8ef6ed19fb553962e2e7a63dddec54e5c73fb0bbcb07e777d4277c" +
  "79b18c5f6ea08c897d2075a7d7e35a890614853b7cc8eaa2c6dc5a45d38db88b" +
  "73be8cac35fd4966999f2f7dba63a0dd1dfb8f7f3df84d2cee87723896685104" +
  "018163f574a130a74c9a87357ef0214325c78e80128df4d51424dce4d8be44d6" +
  "a09eeca300e96d4e6ca7ad785c172dc60966e88f5a4db5e5fb0f00aa21cbbbb6" +
  "7ac97b83685bc3d89e1f3dd6c14b1ece8997396f576280e5aafb0ab0b0c3cd50" +
  "43b040ccd83c6a0175de4e3f";

// Real native empty PC slot captured live from CPUD rev 0 (PID=0, flags=0, sum=0 + encrypted zero body).
const LIVE_CPUD_EMPTY_PC_SLOT_HEX =
  "000000000000000000007ee97152b031428ecce2c5afdb6733fc2cef5efcc5ca" +
  "d6eb3d99bc7aa7cbd65d7891a6278d619216b8cf5d3780307c40fb481332e7fe" +
  "a3df693d9e63291d8dea9662689297a3491c036eaa3189aac5d3eac3d982c6e0" +
  "5c943b4e5f5a2824b3fbe1bf8e7b7f00c44048c8d1bfb6383b9023fb237d34be" +
  "00da6a70c5df84ba";

// Real German "BOX 1" string bytes captured live from CPUD rev 0 PCStorage.
const LIVE_CPUD_BOX0_NAME_HEX =
  "2c0139014201de012201ffff00000000000000000000000000000000000000000000000000000000";

function buildGen4PartyB64(mons: readonly Uint8Array[]): string {
  return Buffer.from(buildPartyBuffer(mons)).toString("base64");
}

function makeTestProfile(): PlatinumRomProfile {
  const speciesNames = Array.from({ length: 496 }, (_, i) => `Spec#${i}`);
  speciesNames[166] = "Ledian";
  speciesNames[291] = "Ninjask";
  speciesNames[292] = "Ninjatom";
  speciesNames[393] = "Plinfa";
  speciesNames[396] = "Staralili";
  const abilities = Array.from({ length: 124 }, (_, i) => `Abil#${i}`);
  abilities[68] = "Hexaplaga";
  const items = Array.from({ length: 468 }, (_, i) => `Item#${i}`);
  items[155] = "Sinelbeere";
  const locations = Array.from({ length: 126 }, (_, i) => `Loc#${i}`);
  locations[1] = "Zweiblattdorf";
  locations[16] = "Route 201";
  locations[115] = "Zerrwelt";
  const specialLocations = Array.from({ length: 13 }, (_, i) => `SpecLoc#${i}`);
  specialLocations[0] = "Betreuerpärchen";
  const eventLocations = Array.from({ length: 77 }, (_, i) => `EvtLoc#${i}`);
  eventLocations[2] = "Entfernter Ort";
  return {
    profileId: "cpud_rev0",
    gameCode: "CPUD",
    revision: 0,
    saveDataPointer: 0x021c0934,
    fieldSystemPointer: 0x021c097c,
    speciesNames,
    abilities,
    items,
    moves: [],
    movePps: [],
    tmHmMoves: [],
    locations,
    specialLocations,
    eventLocations,
    speciesCatchRates: [],
    speciesPrimaryTypes: [],
    speciesBaseStats: [],
    speciesGrowthRates: [],
    speciesAbilities: [],
    speciesGenderRatios: [],
    speciesBaseFriendship: [],
    trainerMaxLevels: [],
  };
}

function makeHgssProfile(id: HgssProfileId): HgssRomProfile {
  return {
    ...makeTestProfile(),
    profileId: id,
    gameCode: MEMORY_PROFILE_META[id].gameCode,
    locations: Array.from({ length: 235 }, (_, i) => "Area " + i),
    items: Array.from({ length: 537 }, (_, i) => "Item " + i),
    speciesWeights: Array.from({ length: 494 }, () => 500),
    mapSections: Array.from({ length: 540 }, () => 177),
    trainerNames: [],
    trainerClasses: [],
    wildSpeciesByMap: [],
    headbuttSpeciesByMap: [],
    contestSpecies: [],
  };
}

function encodeGermanName(codes: readonly number[], byteLen: number): Uint8Array {
  const buf = new Uint8Array(byteLen);
  const view = new DataView(buf.buffer);
  let pos = 0;
  for (const c of codes) {
    if (pos + 2 > byteLen) break;
    view.setUint16(pos, c, true);
    pos += 2;
  }
  if (pos + 2 <= byteLen) {
    view.setUint16(pos, 0xffff, true);
  }
  return buf;
}

function buildSyntheticGen4Mon(opts: {
  pid: number;
  otId?: number;
  speciesId: number;
  nicknameCodes?: readonly number[];
  isNicknamed?: boolean;
  isEgg?: boolean;
  dpMet?: number;
  female?: boolean;
  sportBall?: boolean;
  extMet?: number;
  dpEgg?: number;
  extEgg?: number;
  level?: number;
  hp?: number;
  maxHp?: number;
  status?: number;
  flags?: number;
  heldItemId?: number;
  abilityId?: number;
}): Uint8Array {
  const otId = opts.otId ?? 0x410b37d7;
  const blockA = new Uint8Array(32);
  const blockB = new Uint8Array(32);
  const blockC = new Uint8Array(32);
  const blockD = new Uint8Array(32);

  const vA = new DataView(blockA.buffer);
  const vB = new DataView(blockB.buffer);
  const vD = new DataView(blockD.buffer);

  vA.setUint16(0, opts.speciesId, true);
  vA.setUint16(2, opts.heldItemId ?? 0, true);
  vA.setUint32(4, otId, true);
  vA.setUint32(8, 1000, true);
  blockA[13] = opts.abilityId ?? 68;
  blockA[15] = 5; // German

  vB.setUint16(0, 33, true); // Tackle
  let ivWord = 15 | (15 << 5) | (15 << 10) | (15 << 15) | (15 << 20) | (15 << 25);
  if (opts.isEgg) ivWord |= 0x40000000;
  if (opts.isNicknamed) ivWord |= 0x80000000;
  vB.setUint32(16, ivWord >>> 0, true);
  if (opts.female) blockB[24] = 2;
  vB.setUint16(28, opts.extEgg ?? 0, true);
  vB.setUint16(30, opts.extMet ?? 0, true);

  const nick = encodeGermanName(opts.nicknameCodes ?? [0x013a, 0x014f, 0x014d], 22);
  blockC.set(nick, 0);
  blockC[23] = opts.sportBall ? 7 : 12;
  if (opts.sportBall) blockD[0x1e] = 24;

  const otName = encodeGermanName([0x0136, 0x0158, 0x0157, 0x015d], 16);
  blockD.set(otName, 0);
  vD.setUint16(22, opts.dpEgg ?? 0, true);
  vD.setUint16(24, opts.dpMet ?? 16, true);
  blockD[28] = 5;

  const selector = ((opts.pid >>> 13) & 31) % 24;
  const pos = GEN4_BLOCK_POSITIONS[selector] ?? [0, 1, 2, 3];
  const plain = new Uint8Array(128);
  plain.set(blockA, pos[0] * 32);
  plain.set(blockB, pos[1] * 32);
  plain.set(blockC, pos[2] * 32);
  plain.set(blockD, pos[3] * 32);

  const sum = gen4Checksum(plain);
  const flags = opts.flags ?? 0;
  const body = (flags & 2) !== 0 ? plain : gen4Crypt(plain, sum);

  const tailPlain = new Uint8Array(100);
  const tView = new DataView(tailPlain.buffer);
  tView.setUint32(0, opts.status ?? 0, true);
  tailPlain[4] = opts.level ?? 10;
  tView.setUint16(6, opts.hp ?? 25, true);
  tView.setUint16(8, opts.maxHp ?? 30, true);
  for (let i = 0; i < 5; i++) {
    tView.setUint16(10 + i * 2, 12 + i, true);
  }
  const tail = (flags & 1) !== 0 ? tailPlain : gen4Crypt(tailPlain, opts.pid);

  const out = new Uint8Array(GEN4_PARTY_MON_SIZE);
  const hView = new DataView(out.buffer);
  hView.setUint32(0, opts.pid >>> 0, true);
  hView.setUint16(4, flags, true);
  hView.setUint16(6, sum, true);
  out.set(body, 8);
  out.set(tail, GEN4_STORED_MON_SIZE);
  return out;
}

function buildPartyBuffer(mons: readonly Uint8Array[]): Uint8Array {
  const buf = new Uint8Array(GEN4_PARTY_STRUCT_SIZE);
  const view = new DataView(buf.buffer);
  view.setUint32(0, 6, true);
  view.setUint32(4, mons.length, true);
  mons.forEach((mon, i) => {
    buf.set(mon, 8 + i * GEN4_PARTY_MON_SIZE);
  });
  return buf;
}

describe("Gen IV PK4/EK4 decoder & live assembler", () => {
  const profile = makeTestProfile();

  it("decodes the live captured CPUD rev 0 Ledian fixture and native empty PC slot", () => {
    const rawLedian = Buffer.from(LIVE_CPUD_LEDIAN_HEX, "hex");
    const mon = decodeGen4PartyMon(rawLedian, 0, profile);
    expect(mon).not.toBeNull();
    expect(mon?.speciesId).toBe(166);
    expect(mon?.speciesName).toBe("Ledian");
    expect(mon?.level).toBe(5);
    expect(mon?.hp).toBe(21);
    expect(mon?.maxHp).toBe(21);
    expect(mon?.metLocationId).toBe(16);
    expect(mon?.metLocationName).toBe("Route 201");
    expect(mon?.abilityName).toBe("Hexaplaga");
    expect(mon?.isEgg).toBe(false);
    expect(mon?.isNicknamed).toBe(false);
    expect(mon?.originGameId).toBe(12);

    const rawEmpty = Buffer.from(LIVE_CPUD_EMPTY_PC_SLOT_HEX, "hex");
    expect(decodeGen4StoredMon(rawEmpty, profile)).toBe("empty");
    expect(decodeGen4StoredMon(new Uint8Array(GEN4_STORED_MON_SIZE), profile)).toBe("empty");

    const boxName = decodeGen4String(Buffer.from(LIVE_CPUD_BOX0_NAME_HEX, "hex"));
    expect(boxName).toEqual({ text: "BOX 1", hasUnknown: false });
  });

  it("handles all 32 shuffle selectors, German umlauts/ß, and rejects corrupt/Bad Egg records", () => {
    // "ÄÖÜäöüß♂♀"
    const umlautCodes = [0x0163, 0x0175, 0x017b, 0x0183, 0x0195, 0x019b, 0x017e, 0x01bb, 0x01bc];
    for (let shift = 0; shift < 32; shift++) {
      const pid = ((0x12340001 & ~0x3e000) | (shift << 13)) >>> 0;
      const raw = buildSyntheticGen4Mon({
        pid,
        speciesId: 393,
        nicknameCodes: umlautCodes,
        isNicknamed: true,
        level: 14,
        hp: 20,
        maxHp: 42,
        status: 0x40,
      });
      const decoded = decodeGen4PartyMon(raw, 0, profile);
      expect(decoded).not.toBeNull();
      expect(decoded?.speciesId).toBe(393);
      expect(decoded?.nickname).toBe("ÄÖÜäöüß♂♀");
      expect(decoded?.displayName).toBe("ÄÖÜäöüß♂♀");
      expect(decoded?.isNicknamed).toBe(true);
      expect(decoded?.statusConditions).toEqual(["paralysis"]);

      const corrupted = new Uint8Array(raw);
      corrupted[20] = (corrupted[20] ?? 0) ^ 0x01;
      expect(decodeGen4PartyMon(corrupted, 0, profile)).toBeNull();
    }

    const badEgg = buildSyntheticGen4Mon({ pid: 0x11223344, speciesId: 393, flags: 0x04 });
    expect(decodeGen4PartyMon(badEgg, 0, profile)).toBeNull();
  });

  it("applies Platinum location resolution (dp===3002 ? ext : dp) across banks 0, 2000, and 3000", () => {
    expect(resolvePlatinumLocationId(16, 16)).toBe(16);
    expect(resolvePlatinumLocationId(3002, 115)).toBe(115);
    expect(resolvePlatinumLocationId(0, 115)).toBe(0);
    expect(resolvePlatinumLocationName(115, profile)).toBe("Zerrwelt");
    expect(resolvePlatinumLocationName(2000, profile)).toBe("Betreuerpärchen");
    expect(resolvePlatinumLocationName(3002, profile)).toBe("Entfernter Ort");
  });

  it("allows pre-starter 0-Pokemon party and Ninjask + Shedinja sharing identical PID/OTID", () => {
    const emptyParty = decodeGen4PartyBuffer(buildPartyBuffer([]), profile);
    expect(emptyParty).toEqual([]);

    const sharedPid = 0x55aa1234;
    const sharedOt = 0x12345678;
    const ninjask = buildSyntheticGen4Mon({ pid: sharedPid, otId: sharedOt, speciesId: 291 });
    const shedinja = buildSyntheticGen4Mon({
      pid: sharedPid,
      otId: sharedOt,
      speciesId: 292,
      hp: 1,
      maxHp: 1,
    });
    const party = decodeGen4PartyBuffer(buildPartyBuffer([ninjask, shedinja]), profile);
    expect(party).toHaveLength(2);
    expect(party?.[0]?.identityKey).toBe(party?.[1]?.identityKey);
    expect(party?.[0]?.instanceKey).not.toBe(party?.[1]?.instanceKey);
    expect(isGen4Shiny(0x00010001, 0x00020002)).toBe(true);
    expect(isGen4Shiny(0x12345678, 0x99991111)).toBe(false);
  });

  const gen4Test = it.each(["cpud_rev0", "cpue_rev0", ...HGSS_PROFILE_IDS] as const);

  function makeProfile(id: BizHawkGen4RamSnapshot["profile"]) {
    return isHgssProfileId(id)
      ? makeHgssProfile(id)
      : { ...profile, ...(id === "cpue_rev0" ? CPUE_REV0_LAYOUT : CPUD_REV0_LAYOUT) };
  }

  gen4Test("%s uses the build language for eggs with or without a catalog", (id) => {
    const egg = buildSyntheticGen4Mon({ pid: 0x11223344, speciesId: 393, isEgg: true });
    for (const source of [makeProfile(id), id]) {
      expect(decodeGen4PartyMon(egg, 0, source)?.displayName).toBe(
        id.endsWith("e_rev0") ? "Egg" : "Ei",
      );
    }
  });

  gen4Test("uses the %s battle environment, current target and Safari stock", (id) => {
    const hgss = isHgssProfileId(id);
    const rates = Array.from({ length: 494 }, () => 0);
    rates[35] = 45;
    const assembler = new Gen4LiveAssembler(id, {
      ...makeProfile(id),
      speciesBaseStats: Array.from({ length: 494 }, () => [50, 50, 50, 50, 50, 100] as const),
      speciesCatchRates: rates,
    });
    const mon = Buffer.alloc(0x7c);
    mon.writeUInt16LE(35);
    mon.writeUInt32LE(777, 0x68);
    mon[0x24] = 6;
    mon[0x34] = 20;
    mon[0x4c] = 20;
    mon[0x50] = 100;
    const balls = Buffer.alloc(hgss ? 96 : 60);
    for (const [i, ballId] of [15, 13, 7, 10, 6, 9, 14, 2, 16].entries()) {
      balls.writeUInt16LE(ballId, i * 4);
      balls.writeUInt16LE(10 - i, i * 4 + 2);
    }
    const dex = Buffer.alloc(128);
    dex[4] = 4;
    dex[68] = 4;
    const enemy = buildSyntheticGen4Mon({
      pid: 777,
      speciesId: 35,
      level: 20,
      hp: 20,
      maxHp: 100,
    });
    const ctx = {
      battler: 1,
      monB64: mon.toString("base64"),
      ballsB64: balls.toString("base64"),
      turns: 0,
      dexB64: dex.toString("base64"),
      safariBalls: 18,
      safariModifier: 6,
      time: 1,
      terrain: 7,
    };
    type Battle = NonNullable<BizHawkGen4RamSnapshot["battle"]>;
    let seq = 0;
    const read = (
      context: Partial<NonNullable<Battle["catchContext"]>> = {},
      overrides: Partial<Battle> = {},
      partyB64: string | null = null,
    ) =>
      assembler.applyRamSnapshot({
        type: "ram_snapshot",
        profile: id,
        epoch: 1,
        seq: ++seq,
        frame: seq,
        reason: "edge",
        fieldActive: true,
        saveValid: true,
        runningFieldMap: 0,
        location: null,
        trainer: null,
        hasPokeballs: true,
        e4HealingItemCount: null,
        repelSteps: null,
        partyB64,
        battle: {
          dtoAddr: 0x02200000,
          taskFunc: 0,
          isWildTask: true,
          isSafariTask: false,
          isScriptedTask: false,
          execState: 2,
          procState: 9,
          inLiveLoop: true,
          battleType: 0,
          liveResult: 0,
          dtoResult: 0,
          terrain: 0,
          mapLabel: 16,
          mapHeaderId: 356,
          caughtBattlerIdx: 0,
          battleStatusFlags: 0,
          activeSlots: [0, 0, 6, 6],
          trainerId: null,
          trainerId2: null,
          trainerItemsUsed: null,
          playerBagConsumableCount: null,
          enemyPartyB64: buildGen4PartyB64([enemy]),
          enemy2PartyB64: null,
          playerPartyB64: null,
          partnerPartyB64: null,
          catchContext: { ...ctx, ...context },
          ...overrides,
        },
      })?.battle?.catchOdds;
    const first = read()?.balls;
    expect(first?.map((b) => b.itemId)).toEqual([15, 13, 7, 10, 6, 9, 14, 2]);
    expect(first?.map((b) => Math.round(b.probability * 10000))).toEqual([
      6242, 1678, 6242, 1678, 5028, 5028, 1678, 3369,
    ]);
    const later = read({ turns: 30, time: 3, terrain: 0 })?.balls;
    expect(later?.[0]?.probability).toBe(first?.[3]?.probability);
    expect(later?.[1]?.probability).toBe(first?.[2]?.probability);
    expect(later?.[2]?.probability).toBe(first?.[1]?.probability);
    expect(later?.[3]?.probability).toBe(first?.[0]?.probability);
    expect(read({ terrain: 5, time: null })?.balls[1]?.probability).toBe(first?.[2]?.probability);
    expect(
      read({ terrain: null, time: null, turns: null, dexB64: null })?.balls.map((b) => b.itemId),
    ).toEqual([6, 14, 2]);
    expect(read({ monB64: "AA==" })).toBeUndefined();
    expect(read({}, { battleType: 0x400 })).toBeUndefined();
    const pair = {
      battleType: 0x4a,
      activeSlots: [0, 0, 0, 0],
      enemy2PartyB64: buildGen4PartyB64([enemy]),
    };
    expect(read({}, pair)).toBeUndefined();
    const fainted = buildSyntheticGen4Mon({
      pid: 778,
      speciesId: 166,
      level: 20,
      hp: 0,
      maxHp: 100,
    });
    expect(
      read({ battler: 3 }, { ...pair, enemyPartyB64: buildGen4PartyB64([fainted]) })?.targetSlot,
    ).toBe(1);
    const safari = { battleType: 0x20 };
    expect(read({}, safari)?.balls).toMatchObject([{ itemId: 5, quantity: 18 }]);
    expect(read({ safariModifier: 7 }, safari)?.balls[0]?.probability).toBeGreaterThan(0.3);
    expect(read({ safariModifier: 5 }, safari)?.balls[0]?.probability).toBeLessThan(0.2);
    expect(read({ safariModifier: 13 }, safari)).toBeUndefined();
    expect(read({}, { liveResult: 4 })).toBeUndefined();
    if (hgss) {
      expect(read({ safariModifier: null }, { battleType: 0x1000 })?.balls).toMatchObject([
        { itemId: 499, quantity: 18 },
      ]);
      expect(read({ safariBalls: 21 }, { battleType: 0x1000 })).toBeUndefined();
      const pocket = Buffer.alloc(96);
      for (const [i, item] of [4, 492, 493, 494, 495, 496, 497, 498].entries()) {
        pocket.writeUInt16LE(item, 64 + i * 4);
        pocket.writeUInt16LE(1, 66 + i * 4);
      }
      const player = buildSyntheticGen4Mon({ pid: 778, speciesId: 35, level: 85, female: true });
      const battle = { playerPartyB64: buildGen4PartyB64([player]) };
      const bag = { ballsB64: pocket.toString("base64") };
      const apricorn = read({ ...bag, fishing: true }, battle)?.balls;
      expect(apricorn?.map((b) => b.itemId)).toEqual([4, 492, 493, 494, 495, 496, 497, 498]);
      const odds = apricorn?.map((b) => Math.round(b.probability * 10000));
      expect(odds).toEqual([1678, 6242, 9999, 5028, 927, 9999, 1678, 6242]);
      expect(read({ ...bag, fishing: false }, battle)?.balls[3]?.probability).toBe(
        apricorn?.[0]?.probability,
      );
      expect(read(bag, battle)?.balls.some((b) => b.itemId === 494)).toBe(false);
      // The saved lineup can have a different lead after a battle switch.
      const torn = read(bag, { playerPartyB64: "AA==" }, battle.playerPartyB64);
      expect(torn?.balls.map((b) => b.itemId)).toEqual([4, 492, 495, 497, 498]);
    }
  });

  const platinumTest = it.each([CPUD_REV0_LAYOUT, CPUE_REV0_LAYOUT]);
  platinumTest("$gameCode battle outcomes, PC deltas and epoch resets", (layout) => {
    const english = layout.profileId === "cpue_rev0";
    const town = english ? "Twinleaf Town" : "Zweiblattdorf";
    const species = english ? "STARLY" : "Staralili";
    const assembler = new Gen4LiveAssembler(layout.profileId, {
      ...profile,
      ...layout,
      speciesNames: profile.speciesNames.with(396, species),
      locations: profile.locations.with(1, town),
    });
    const partyBuf = buildPartyBuffer([Buffer.from(LIVE_CPUD_LEDIAN_HEX, "hex")]);
    const enemyBuf = buildPartyBuffer([
      buildSyntheticGen4Mon({ pid: 0x01020304, speciesId: 396, level: 3, hp: 15, maxHp: 15 }),
    ]);

    const wildBattle: NonNullable<BizHawkRamSnapshot["battle"]> = {
      dtoAddr: 0x022c0000,
      taskFunc: 0x02050f85,
      isWildTask: true,
      isSafariTask: false,
      isScriptedTask: false,
      execState: 2,
      procState: 9,
      inLiveLoop: true,
      battleType: 0,
      liveResult: 0x84, // transient try flag + captured code 4
      dtoResult: 0,
      terrain: 2,
      mapLabel: 16,
      mapHeaderId: 411,
      caughtBattlerIdx: 1,
      battleStatusFlags: 0,
      activeSlots: [0, 0, 6, 6],
      trainerId: null,
      trainerId2: null,
      trainerItemsUsed: null,
      playerBagConsumableCount: null,
      playerPartyB64: Buffer.from(partyBuf).toString("base64"),
      enemyPartyB64: Buffer.from(enemyBuf).toString("base64"),
      partnerPartyB64: null,
      enemy2PartyB64: null,
    };

    const wildSnap: BizHawkRamSnapshot = {
      type: "ram_snapshot",
      profile: layout.profileId,
      epoch: 1,
      seq: 1,
      frame: 500,
      reason: "edge",
      saveValid: true,
      fieldActive: true,
      runningFieldMap: 0,
      trainer: { tid: 14295, sid: 16651, badges: 0b00000101, bossProgressMask: 0 },
      location: { mapHeaderId: 411, warpId: 1, x: 10, z: 20, facing: 0 },
      hasPokeballs: true,
      e4HealingItemCount: null,
      repelSteps: 0,
      partyB64: Buffer.from(partyBuf).toString("base64"),
      battle: wildBattle,
    };

    const other = layout.profileId === "cpue_rev0" ? "cpud_rev0" : "cpue_rev0";
    expect(assembler.applyRamSnapshot({ ...wildSnap, profile: other }, 999)).toBeNull();
    const s1 = assembler.applyRamSnapshot(wildSnap, 1000);
    expect(s1?.profile).toBe(layout.profileId);
    expect(s1?.scene).toBe("battle");
    expect(s1?.trainer?.badgeCount).toBe(2);
    expect(s1?.location?.name).toBe(town);
    expect(s1?.battle?.kind).toBe("wild");
    expect(s1?.battle?.outcome).toBe("captured");
    expect(s1?.battle?.enemies[0]?.speciesName).toBe(species);

    // Teardown edge where BattleSystem is freed (liveResult=null, dtoResult=0 momentarily):
    // latched outcome must remain "captured".
    const teardownSnap: BizHawkRamSnapshot = {
      ...wildSnap,
      seq: 2,
      frame: 501,
      battle: {
        ...wildBattle,
        procState: 10,
        inLiveLoop: false,
        liveResult: null,
        dtoResult: 0,
      },
    };
    const s2 = assembler.applyRamSnapshot(teardownSnap, 1016);
    expect(s2?.battle?.outcome).toBe("captured");
    expect(mapNativeBattleOutcome(5)).toBe("fled");

    // Out-of-order older seq in same epoch must not rewind state.
    const staleSnap = assembler.applyRamSnapshot(wildSnap, 1020);
    expect(staleSnap?.seq).toBe(2);

    // PC delta adds 1 boxed mon in box 0
    const box0 = new Uint8Array(GEN4_PC_BOX_BYTES);
    const boxedStarly = buildSyntheticGen4Mon({ pid: 0x01020304, speciesId: 396 }).subarray(
      0,
      GEN4_STORED_MON_SIZE,
    );
    box0.set(boxedStarly, 0);
    expect(decodeGen4PcBox(box0, 0, "BOX 1", profile)).toHaveLength(1);

    const namesBuf = new Uint8Array(GEN4_PC_BOX_COUNT * GEN4_PC_BOX_NAME_BYTES);
    namesBuf.set(Buffer.from(LIVE_CPUD_BOX0_NAME_HEX, "hex"), 0);
    const delta: BizHawkPcBoxesDelta = {
      type: "pc_boxes_delta",
      profile: layout.profileId,
      epoch: 1,
      seq: 3,
      frame: 502,
      full: true,
      currentBox: 0,
      boxNamesB64: Buffer.from(namesBuf).toString("base64"),
      boxes: [{ index: 0, dataB64: Buffer.from(box0).toString("base64") }],
    };
    const r3 = assembler.applyPcBoxesDelta(delta, 1032);
    expect(r3.needsResync).toBe(false);
    expect(r3.state?.boxedCount).toBe(1);
    expect(r3.state?.boxedPokemon[0]?.boxName).toBe("BOX 1");
    expect(r3.state?.boxedPokemon[0]?.speciesName).toBe(species);

    // Epoch bump via PC delta alone must not publish mixed old-epoch RAM state.
    const newEpochDelta = assembler.applyPcBoxesDelta({ ...delta, epoch: 2, seq: 1 }, 1990);
    expect(newEpochDelta.state).toBeNull();

    // Epoch bump RAM snapshot then restores clean overworld with the new epoch's boxes.
    const restoredSnap: BizHawkRamSnapshot = {
      ...wildSnap,
      epoch: 2,
      seq: 2,
      frame: 100,
      reason: "restore",
      battle: null,
    };
    const s4 = assembler.applyRamSnapshot(restoredSnap, 2000);
    expect(s4?.scene).toBe("overworld");
    expect(s4?.boxedCount).toBe(1);
  });

  it("decodes in-place Pokemon_GetValue plaintext slots (flags=0) and suppresses brief torn-frame warnings", () => {
    // Simulate Platinum's Pokemon_GetValue decrypting body & party tail in place without setting flags.
    const decryptedWithFlags = buildSyntheticGen4Mon({
      pid: 0x33445566,
      speciesId: 122,
      level: 3,
      hp: 16,
      maxHp: 16,
      flags: 3,
    });
    const inPlaceFlagsZero = new Uint8Array(decryptedWithFlags);
    inPlaceFlagsZero[4] = 0;
    inPlaceFlagsZero[5] = 0;
    const decoded = decodeGen4PartyMon(inPlaceFlagsZero, 3, profile);
    expect(decoded).not.toBeNull();
    expect(decoded?.speciesId).toBe(122);
    expect(decoded?.level).toBe(3);
    expect(decoded?.hp).toBe(16);

    // Transient mid-XOR torn frames must retain last confirmed party without flickering a warning.
    const assembler = new Gen4LiveAssembler(profile.profileId, profile);
    const validParty = buildPartyBuffer([Buffer.from(LIVE_CPUD_LEDIAN_HEX, "hex")]);
    const tornParty = new Uint8Array(validParty);
    tornParty[30] = (tornParty[30] ?? 0) ^ 0xff;

    const baseSnap: BizHawkRamSnapshot = {
      type: "ram_snapshot",
      profile: "cpud_rev0",
      epoch: 1,
      seq: 1,
      frame: 100,
      reason: "init",
      saveValid: true,
      fieldActive: true,
      runningFieldMap: 1,
      trainer: { tid: 14295, sid: 16651, badges: 0, bossProgressMask: 0 },
      location: { mapHeaderId: 411, warpId: 1, x: 10, z: 20, facing: 0 },
      hasPokeballs: true,
      e4HealingItemCount: null,
      repelSteps: 0,
      partyB64: Buffer.from(validParty).toString("base64"),
      battle: null,
    };
    const ok1 = assembler.applyRamSnapshot(baseSnap, 1000);
    expect(ok1?.party).toHaveLength(1);
    expect(ok1?.warning).toBeNull();

    const tornB64 = Buffer.from(tornParty).toString("base64");
    for (let i = 1; i <= 4; i++) {
      const s = assembler.applyRamSnapshot(
        { ...baseSnap, seq: 1 + i, frame: 100 + i, partyB64: tornB64 },
        1000 + i * 100,
      );
      expect(s?.party).toHaveLength(1);
      expect(s?.warning).toBeNull();
    }

    // Sustained corruption (>= 5 consecutive snapshots and >= 1.5s) surfaces the warning.
    const sustained = assembler.applyRamSnapshot(
      { ...baseSnap, seq: 6, frame: 200, partyB64: tornB64 },
      3000,
    );
    expect(sustained?.warning).not.toBeNull();

    // Next valid frame clears it.
    const recovered = assembler.applyRamSnapshot(
      { ...baseSnap, seq: 7, frame: 201, partyB64: Buffer.from(validParty).toString("base64") },
      3016,
    );
    expect(recovered?.warning).toBeNull();
  });

  it("tracks seenEnemyIndices incrementally during multi-Pokemon trainer battles and resets on exit", () => {
    const assembler = new Gen4LiveAssembler(profile.profileId, profile);
    const partyBuf = buildPartyBuffer([Buffer.from(LIVE_CPUD_LEDIAN_HEX, "hex")]);
    const trainerTeam = buildPartyBuffer([
      buildSyntheticGen4Mon({ pid: 0x10000001, speciesId: 74, level: 12, hp: 30, maxHp: 30 }),
      buildSyntheticGen4Mon({ pid: 0x10000002, speciesId: 95, level: 12, hp: 32, maxHp: 32 }),
      buildSyntheticGen4Mon({ pid: 0x10000003, speciesId: 408, level: 14, hp: 40, maxHp: 40 }),
    ]);

    const baseTrainerBattle: NonNullable<BizHawkRamSnapshot["battle"]> = {
      dtoAddr: 0x022c5000,
      taskFunc: 0x02050f85,
      isWildTask: false,
      isSafariTask: false,
      isScriptedTask: false,
      execState: 2,
      procState: 9,
      inLiveLoop: true,
      battleType: 1, // trainer
      liveResult: 0,
      dtoResult: 0,
      terrain: 2,
      mapLabel: 16,
      mapHeaderId: 411,
      caughtBattlerIdx: 0,
      battleStatusFlags: 0,
      activeSlots: [0, 0, 6, 6],
      trainerId: null,
      trainerId2: null,
      trainerItemsUsed: null,
      playerBagConsumableCount: null,
      playerPartyB64: Buffer.from(partyBuf).toString("base64"),
      enemyPartyB64: Buffer.from(trainerTeam).toString("base64"),
      partnerPartyB64: null,
      enemy2PartyB64: null,
    };

    const baseSnap: BizHawkRamSnapshot = {
      type: "ram_snapshot",
      profile: "cpud_rev0",
      epoch: 1,
      seq: 1,
      frame: 100,
      reason: "edge",
      saveValid: true,
      fieldActive: true,
      runningFieldMap: 0,
      trainer: { tid: 14295, sid: 16651, badges: 0, bossProgressMask: 0 },
      location: { mapHeaderId: 411, warpId: 1, x: 10, z: 20, facing: 0 },
      hasPokeballs: true,
      e4HealingItemCount: null,
      repelSteps: 0,
      partyB64: Buffer.from(partyBuf).toString("base64"),
      battle: baseTrainerBattle,
    };

    // Frame 0: before Lua delivers valid item counts, trainer item counters stay omitted (unknown).
    const s0 = assembler.applyRamSnapshot(
      {
        ...baseSnap,
        seq: 1,
        battle: { ...baseTrainerBattle, trainerItemsUsed: null, playerBagConsumableCount: null },
      },
      900,
    );
    expect(s0?.battle?.trainerItemsUsed).toBeUndefined();
    expect(s0?.battle?.playerItemsUsed).toBeUndefined();

    // Frame 1: trainer sends out slot 0 -> only slot 0 is seen; slots 1 & 2 remain hidden.
    // Both item counters latch at 0 once observed (player starts battle with 5 bag consumables).
    const s1 = assembler.applyRamSnapshot(
      {
        ...baseSnap,
        seq: 2,
        battle: { ...baseTrainerBattle, trainerItemsUsed: 0, playerBagConsumableCount: 5 },
      },
      1000,
    );
    expect(s1?.battle?.enemies).toHaveLength(3);
    expect(s1?.battle?.seenEnemyIndices).toEqual([0]);
    expect(s1?.battle?.trainerItemsUsed).toBe(0);
    expect(s1?.battle?.playerItemsUsed).toBe(0);

    // Transient null reads preserve already-observed zeroes.
    const s1TransientNull = assembler.applyRamSnapshot(
      {
        ...baseSnap,
        seq: 3,
        battle: { ...baseTrainerBattle, trainerItemsUsed: null, playerBagConsumableCount: null },
      },
      1500,
    );
    expect(s1TransientNull?.battle?.trainerItemsUsed).toBe(0);
    expect(s1TransientNull?.battle?.playerItemsUsed).toBe(0);

    // Frame 2: trainer uses 2 potions, player uses 1 potion, and trainer sends out slot 2.
    const s2 = assembler.applyRamSnapshot(
      {
        ...baseSnap,
        seq: 4,
        frame: 200,
        battle: {
          ...baseTrainerBattle,
          activeSlots: [0, 2, 6, 6],
          trainerItemsUsed: 2,
          playerBagConsumableCount: 4,
        },
      },
      2000,
    );
    expect(s2?.battle?.seenEnemyIndices).toEqual([0, 2]);
    expect(s2?.battle?.trainerItemsUsed).toBe(2);
    expect(s2?.battle?.playerItemsUsed).toBe(1);

    // Frame 3: battle ends -> seenEnemyIndices and item counters reset for the next battle.
    assembler.applyRamSnapshot({ ...baseSnap, seq: 5, frame: 300, battle: null }, 3000);
    const s4 = assembler.applyRamSnapshot(
      {
        ...baseSnap,
        seq: 6,
        frame: 400,
        battle: {
          ...baseTrainerBattle,
          dtoAddr: 0x022c6000,
          activeSlots: [0, 0, 6, 6],
          trainerItemsUsed: 0,
          playerBagConsumableCount: 4,
        },
      },
      4000,
    );
    expect(s4?.battle?.seenEnemyIndices).toEqual([0]);
    expect(s4?.battle?.trainerItemsUsed).toBe(0);
    expect(s4?.battle?.playerItemsUsed).toBe(0);
  });

  it("tracks independent RAM/PC sequences, ignores wrong profiles, and clears battle/PC caches across epoch restores", () => {
    const ramOutcomes: string[] = [];
    const pcOutcomes: string[] = [];
    const assembler = new Gen4LiveAssembler(profile.profileId, profile, {
      onRamDecision: (_snap, decision) => ramOutcomes.push(decision.outcome),
      onPcDecision: (_delta, decision) => pcOutcomes.push(decision.outcome),
    });

    const partyBuf = buildPartyBuffer([Buffer.from(LIVE_CPUD_LEDIAN_HEX, "hex")]);
    const box0 = new Uint8Array(GEN4_PC_BOX_BYTES);
    box0.set(Buffer.from(LIVE_CPUD_LEDIAN_HEX, "hex").subarray(0, GEN4_STORED_MON_SIZE), 0);

    const baseSnap: BizHawkRamSnapshot = {
      type: "ram_snapshot",
      profile: "cpud_rev0",
      epoch: 1,
      seq: 10,
      frame: 100,
      reason: "init",
      saveValid: true,
      fieldActive: true,
      runningFieldMap: 1,
      trainer: { tid: 14295, sid: 16651, badges: 0, bossProgressMask: 0 },
      location: { mapHeaderId: 411, warpId: 1, x: 10, z: 20, facing: 0 },
      hasPokeballs: true,
      e4HealingItemCount: null,
      repelSteps: 0,
      partyB64: Buffer.from(partyBuf).toString("base64"),
      battle: null,
    };

    const basePc: BizHawkPcBoxesDelta = {
      type: "pc_boxes_delta",
      profile: "cpud_rev0",
      epoch: 1,
      seq: 9,
      frame: 105,
      full: true,
      currentBox: 0,
      boxNamesB64: null,
      boxes: [{ index: 0, dataB64: Buffer.from(box0).toString("base64") }],
    };

    // RAM seq 10 -> PC seq 9 -> RAM seq 11 all accept independently.
    expect(assembler.applyRamSnapshot(baseSnap, 1000)?.party).toHaveLength(1);
    const pc1 = assembler.applyPcBoxesDelta(basePc, 1010);
    expect(pc1.needsResync).toBe(false);
    expect(pc1.state?.boxedCount).toBe(1);
    expect(assembler.applyRamSnapshot({ ...baseSnap, seq: 11, frame: 110 }, 1020)?.boxedCount).toBe(
      1,
    );

    // Wrong profile does not mutate epoch or state.
    expect(
      assembler.applyPcBoxesDelta({ ...basePc, profile: "bprd_rev0", epoch: 99 }, 1030).state
        ?.epoch,
    ).toBe(1);

    // Duplicate seq and stale epoch are traced and ignored.
    expect(assembler.applyRamSnapshot({ ...baseSnap, seq: 11 }, 1040)?.seq).toBe(11);
    expect(assembler.applyRamSnapshot({ ...baseSnap, epoch: 0, seq: 99 }, 1050)?.epoch).toBe(1);
    expect(assembler.applyPcBoxesDelta({ ...basePc, seq: 9 }, 1060).state?.boxedCount).toBe(1);

    // Restore to epoch 2 (RAM-first) drops prior boxed Pokemon until epoch 2 PC arrives.
    const epoch2Ram = assembler.applyRamSnapshot({ ...baseSnap, epoch: 2, seq: 1 }, 2000);
    expect(epoch2Ram?.epoch).toBe(2);
    expect(epoch2Ram?.boxedCount).toBe(0);

    // Restore to epoch 3 (PC-first) clears prior RAM state until epoch 3 RAM arrives.
    const epoch3Pc = assembler.applyPcBoxesDelta({ ...basePc, epoch: 3, seq: 1, boxes: [] }, 3000);
    expect(epoch3Pc.state).toBeNull();
    const epoch3Ram = assembler.applyRamSnapshot({ ...baseSnap, epoch: 3, seq: 1 }, 3010);
    expect(epoch3Ram?.epoch).toBe(3);
    expect(epoch3Ram?.boxedCount).toBe(0);

    // Late epoch 2 packet is rejected.
    expect(assembler.applyRamSnapshot({ ...baseSnap, epoch: 2, seq: 99 }, 3020)?.epoch).toBe(3);
    expect(ramOutcomes).toEqual([
      "accepted",
      "accepted",
      "stale_seq",
      "stale_epoch",
      "accepted",
      "accepted",
      "stale_epoch",
    ]);
    expect(pcOutcomes).toEqual(["accepted", "stale_seq", "accepted"]);
  });

  function replay(id: BizHawkGen4RamSnapshot["profile"]) {
    const hgss = isHgssProfileId(id);
    const assembler = new Gen4LiveAssembler(id, makeProfile(id));
    const detector = new LiveObservationDetector([]);

    const leadOpts = {
      pid: 0x50505050,
      otId: 0x11112222,
      speciesId: 393,
      dpMet: 1,
      level: 8,
      maxHp: 25,
    };
    const leadAlive = buildSyntheticGen4Mon({ ...leadOpts, hp: 25 });
    const leadFainted = buildSyntheticGen4Mon({ ...leadOpts, hp: 0 });
    const backup = buildSyntheticGen4Mon({
      pid: 0x60606060,
      otId: 0x11112222,
      speciesId: 396,
      dpMet: 16,
      level: 7,
      hp: 20,
      maxHp: 20,
    });
    const enemyOpts = { pid: 0x70707070, otId: 0, speciesId: 166, level: 7, maxHp: 22 };
    const enemyAlive = buildSyntheticGen4Mon({ ...enemyOpts, hp: 22 });
    const enemyFainted = buildSyntheticGen4Mon({ ...enemyOpts, hp: 0 });
    let seq = 0;
    let frame = 80;
    const step = (
      party: readonly Uint8Array[],
      battle: BizHawkGen4RamSnapshot["battle"] = null,
      reason: BizHawkGen4RamSnapshot["reason"] = "edge",
    ) => {
      seq += 1;
      frame += 20;
      const state = assembler.applyRamSnapshot(
        {
          type: "ram_snapshot",
          profile: id,
          epoch: 1,
          seq,
          frame,
          reason,
          saveValid: true,
          fieldActive: true,
          runningFieldMap: battle === null ? 1 : 0,
          trainer: { tid: 0x2222, sid: 0x1111, badges: hgss ? 65535 : 0, bossProgressMask: 0 },
          location: { mapHeaderId: 356, warpId: 0, x: 10, z: 20, facing: 0 },
          hasPokeballs: true,
          e4HealingItemCount: null,
          repelSteps: 0,
          partyB64: buildGen4PartyB64(party),
          battle,
        },
        1000 + seq * 100,
      );
      expect(state).not.toBeNull();
      return { state, events: state ? detector.observe(state) : [] };
    };
    const trainerBattle = (
      overrides: Partial<NonNullable<BizHawkGen4RamSnapshot["battle"]>>,
    ): NonNullable<BizHawkGen4RamSnapshot["battle"]> => ({
      dtoAddr: 0x02200000,
      taskFunc: 0,
      isWildTask: false,
      isSafariTask: false,
      isScriptedTask: true,
      execState: 2,
      procState: 9,
      inLiveLoop: true,
      battleType: 0x01,
      liveResult: 0,
      dtoResult: 0,
      terrain: 0,
      mapLabel: hgss ? 177 : 16,
      mapHeaderId: 356,
      caughtBattlerIdx: 0,
      battleStatusFlags: 0,
      activeSlots: [0, 0, 6, 6],
      trainerId: 25,
      trainerId2: null,
      trainerItemsUsed: 0,
      playerBagConsumableCount: 4,
      playerPartyB64: buildGen4PartyB64([leadAlive, backup]),
      enemyPartyB64: buildGen4PartyB64([enemyAlive]),
      partnerPartyB64: null,
      enemy2PartyB64: null,
      ...overrides,
    });

    return { step, trainerBattle, leadAlive, leadFainted, backup, enemyAlive, enemyFainted };
  }

  it.each(HGSS_PROFILE_IDS)("keeps link and Frontier rental teams out of %s tracking", (id) => {
    const { step, trainerBattle, leadAlive, enemyAlive, enemyFainted } = replay(id);
    const saved = [leadAlive];
    step(saved, null, "init");
    for (const battleType of [5, 0x81, 0x83, 0x8f, 0x2001]) {
      const temporary = (mon: Uint8Array, liveResult: number) =>
        step(
          saved,
          trainerBattle({
            battleType,
            liveResult,
            playerPartyB64: buildGen4PartyB64([mon]),
          }),
        );
      const start = temporary(enemyAlive, 0);
      const lost = temporary(enemyFainted, 2);
      const restored = step(saved);
      expect(lost.state?.battle?.kind).toBe("unsupported");
      for (const { state, events } of [start, lost, restored]) {
        expect(events).toEqual([]);
        expect(state?.party.map((mon) => [mon.speciesId, mon.hp])).toEqual([[393, 25]]);
      }
    }
  });

  it.each([
    ["Headbutt and Rock Smash", 0x02050c19, 0, "wild"],
    ["scripted static", 0x02050739, 0, "static"],
    ["legendary", 0x02050c19, 8, "static"],
  ] as const)(
    "tracks %s under a field script as the correct encounter kind",
    (_, taskFunc, battleStatusFlags, kind) => {
      const { step, trainerBattle, leadAlive, backup } = replay("ipke_rev0");
      const party = [leadAlive, backup];
      step(party, null, "init");
      step(
        party,
        trainerBattle({
          battleType: 0,
          taskFunc,
          isWildTask: taskFunc === 0x02050c19,
          isScriptedTask: true,
          trainerId: null,
          battleStatusFlags,
          liveResult: 5,
        }),
      );
      expect(
        step(party).events.find((e) => e.payload.type === "encounter_resolved")?.payload,
      ).toMatchObject({ encounterKind: kind, outcome: "fled" });
    },
  );

  gen4Test("replays faint, replacement, victory and capture through %s and detector", (id) => {
    const hgss = isHgssProfileId(id);
    const { step, trainerBattle, leadAlive, leadFainted, backup, enemyFainted } = replay(id);
    const wildOpts = { pid: 0x80808080, speciesId: 166, level: 4, hp: 14, maxHp: 14 };
    const wildLedian = buildSyntheticGen4Mon({ ...wildOpts, otId: 0 });
    const caughtLedian = buildSyntheticGen4Mon({
      ...wildOpts,
      otId: 0x11112222,
      dpMet: hgss ? 3002 : 16,
      extMet: hgss ? 177 : 0,
    });

    const init = step([leadAlive, backup], null, "init");
    if (hgss) {
      expect(init.state?.location?.locationId).toBe(177);
      expect(init.state?.trainer?.badgeCount).toBe(16);
      const badges = init.events.find((e) => e.payload.type === "badges_updated")?.payload;
      expect(badges).toMatchObject({ badgesMask: 65535, badgeCount: 16 });
      expect(Schema.is(BadgesUpdatedPayloadSchema)(badges)).toBe(true);
    }

    // Trainer battle: lead faints -> replacement finishes -> victory without wipe.
    const start = step([leadAlive, backup], trainerBattle({}));
    expect(start.state?.battle?.enemies[0]?.speciesId).toBe(166);

    const faint = step(
      [leadAlive, backup],
      trainerBattle({
        activeSlots: [1, 0, 6, 6],
        playerPartyB64: buildGen4PartyB64([leadFainted, backup]),
      }),
    );
    expect(faint.state?.battle?.activeSlots?.[0]).toBe(1);
    expect(faint.events.some((e) => e.payload.type === "pokemon_fainted")).toBe(true);
    expect(faint.events.some((e) => e.payload.type === "party_wipe_detected")).toBe(false);

    const win = step(
      [leadFainted, backup],
      trainerBattle({
        activeSlots: [1, 0, 6, 6],
        liveResult: 1,
        dtoResult: 1,
        playerPartyB64: buildGen4PartyB64([leadFainted, backup]),
        enemyPartyB64: buildGen4PartyB64([enemyFainted]),
      }),
    );
    expect(win.state?.battle?.outcome).toBe("win");
    expect(
      step([leadFainted, backup]).events.some((e) => e.payload.type === "party_wipe_detected"),
    ).toBe(false);

    // Wild capture -> party addition (wild battles omit playerBagConsumableCount).
    const wildBattle = (result: number, caughtBattlerIdx: number) =>
      trainerBattle({
        dtoAddr: 0x02210000,
        taskFunc: 0x02050f85,
        isWildTask: true,
        isScriptedTask: false,
        battleType: 0,
        liveResult: result,
        dtoResult: result,
        caughtBattlerIdx,
        activeSlots: [1, 0, 6, 6],
        trainerId: null,
        trainerItemsUsed: null,
        playerBagConsumableCount: null,
        playerPartyB64: buildGen4PartyB64([leadFainted, backup]),
        enemyPartyB64: buildGen4PartyB64([wildLedian]),
      });
    step([leadFainted, backup], wildBattle(0, 0));
    step([leadFainted, backup], wildBattle(4, hgss ? 0 : 1));
    const cap = step([leadFainted, backup, caughtLedian]);
    const resolved = cap.events.find((e) => e.payload.type === "encounter_resolved");
    const obtained = cap.events.find((e) => e.payload.type === "pokemon_obtained");
    expect(resolved?.payload.type).toBe("encounter_resolved");
    expect(obtained?.payload.type).toBe("pokemon_obtained");
    if (
      resolved?.payload.type === "encounter_resolved" &&
      obtained?.payload.type === "pokemon_obtained"
    ) {
      if (hgss) expect(resolved.payload.areaKey).toBe("hgss:loc:177");
      expect(resolved.payload.outcome).toBe("captured");
      expect(obtained.payload.originKind).toBe("wild_capture");
      expect(obtained.payload.speciesId).toBe(166);
      expect(obtained.payload.linkedEncounterEventId).toBe(resolved.id);
    }
    if (hgss) {
      const party = [leadFainted, backup, caughtLedian];
      const contest = step(party, {
        ...wildBattle(4, 0),
        battleType: 0x1000,
        playerPartyB64: buildGen4PartyB64(party),
      });
      expect(contest.state?.battle?.kind).toBe("contest");
      expect(step(party).events.some((e) => e.payload.type === "encounter_resolved")).toBe(false);
      const kept = buildSyntheticGen4Mon({
        speciesId: 123,
        pid: 9876,
        otId: 0x11112222,
        dpMet: 3002,
        extMet: 207,
        sportBall: true,
      });
      expect(
        step([...party, kept]).events.find((e) => e.payload.type === "pokemon_obtained")?.payload,
      ).toMatchObject({ originKind: "wild_capture", areaKey: "hgss:loc:207" });
    }
  });
});
