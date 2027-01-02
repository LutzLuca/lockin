import { EMPTY_SESSION_CAPABILITIES, resolveLiveLevelCapView } from "@lockin/domain";
import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import {
  BizHawkBridgeMessage,
  type BizHawkBlack2RamSnapshot,
  type BizHawkPcBoxesDelta,
} from "../bridge-contracts.ts";
import { prepareLiveUpdate } from "../live/publication.ts";
import { dsPokemonChecksum, cryptDsPokemon } from "../nds-pokemon.ts";
import { resolvePrimaryType } from "../pokemon-types.ts";
import { LiveObservationDetector } from "../tracker/detector.ts";
import { getSpeciesFamilyRoot } from "../tracker/families.ts";
import {
  IRED_REV0_LAYOUT,
  IREO_REV0_LAYOUT,
  createBlack2FormResolver,
  black2MachineMoves,
  decodeGen5MessageBank,
  trainerMaxLevel,
  type Black2RomProfile,
} from "./black2-profile.ts";
import { Black2LiveAssembler } from "./decoder.ts";
import { decodePk5, decodeGen5Party, decodeGen5Box } from "./pokemon.ts";
import { BLACK2_BOSS_MILESTONES } from "./progression.ts";

const profile: Black2RomProfile = {
  profileId: "ired_rev0",
  revision: 0,
  gameCode: "IRED",
  locations: ["", "Eventura City", "Route 19"],
  zoneLocations: [1, 2],
  speciesNames: [],
  items: [],
  abilities: [],
  moves: [],
  movePps: [],
  tmHmMoves: [],
  speciesPrimaryTypes: [],
  speciesAbilities: [],
  speciesGenderRatios: [],
  speciesBaseStats: [],
  speciesGrowthRates: [],
  speciesCatchRates: [],
  speciesBaseFriendship: [],
  trainerMaxLevels: [],
};

function pokemon(species = 495, flags = 0, status = 0) {
  const pk = Buffer.alloc(220);
  const pid = 0x2000 + species;
  pk.writeUInt32LE(pid);
  pk.writeUInt16LE(flags, 4);
  // Selector one physically stores A, B, D, C.
  const body = Buffer.alloc(128);
  body.writeUInt16LE(species);
  body.writeUInt32LE(0x12345678, 4);
  body[13] = 65;
  body[15] = 5;
  body.writeUInt16LE(559, 32);
  body[57] = 24;
  body.writeUInt16LE(1, 88);
  body[92] = 5;
  body.write("Grün\uFFFF", 96, "utf16le");
  const checksum = dsPokemonChecksum(body);
  pk.writeUInt16LE(checksum, 6);
  pk.set(flags & 2 ? body : cryptDsPokemon(body, checksum), 8);
  const tail = Buffer.alloc(84);
  tail.writeUInt32LE(status);
  tail[4] = 5;
  tail[6] = 12;
  tail[8] = 21;
  pk.set(flags & 1 ? tail : cryptDsPokemon(tail, pid), 136);
  return pk;
}

function party(...species: number[]) {
  const data = Buffer.alloc(0x534);
  data.writeUInt32LE(6);
  data.writeUInt32LE(species.length, 4);
  species.forEach((id, i) => data.set(pokemon(id), 8 + 220 * i));
  return data.toString("base64");
}

function snapshot(
  seq: number,
  changes: Partial<BizHawkBlack2RamSnapshot> = {},
): BizHawkBlack2RamSnapshot {
  return {
    profile: "ired_rev0",
    type: "ram_snapshot",
    epoch: 0,
    seq,
    frame: seq,
    reason: "edge",
    saveValid: true,
    fieldActive: true,
    trainer: { tid: 1, sid: 2, badges: 0, bossProgressMask: 0 },
    overlay: 36,
    callback: 0x217f615,
    event: null,
    e4HealingItemCount: null,
    repelSteps: null,
    zone: 0,
    hasPokeballs: false,
    partyB64: party(495),
    battle: null,
    ...changes,
  };
}
function pc(): BizHawkPcBoxesDelta {
  const box = Buffer.alloc(4080);
  return {
    profile: "ired_rev0",
    type: "pc_boxes_delta",
    currentBox: 0,
    full: true,
    seq: 1,
    epoch: 0,
    frame: 1,
    boxNamesB64: null,
    boxes: Array.from({ length: 24 }, (_, index) => ({ index, dataB64: box.toString("base64") })),
  };
}
const wild = {
  setup: 0x02260000,
  battleType: 0,
  style: 0,
  flags: 0,
  zone: 1,
  result: null,
  caughtSlot: 6,
  trainerId: null,
  trainerItemsUsed: null,
  playerBagConsumableCount: null,
  playerPartyB64: party(495),
  enemyPartyB64: party(504),
  activeSlots: [0, 0],
  hp: [10, 9],
};

function captureFixture(build: Black2RomProfile = profile) {
  const speciesCatchRates = Array.from({ length: 651 }, () => 0);
  speciesCatchRates[504] = 45;
  speciesCatchRates[650] = 255;
  const asm = new Black2LiveAssembler(build.profileId, {
    ...build,
    speciesCatchRates,
    resolveFormPersonalIndex: (_, form) => (form === 0 ? 504 : 650),
    items: Array.from({ length: 577 }, (_, id) => "Ball " + id),
  });
  const mon = Buffer.alloc(0x34);
  mon.writeUInt16LE(504, 12);
  mon[14] = 21;
  mon[16] = 9;
  mon[24] = 5;
  mon[25] = 12;
  const dex = Buffer.alloc(82);
  const ids = [4, 3, 2, 6, 7, 8, 9, 10, 13, 15, 1, 576, 17];
  const stacks = Buffer.alloc(ids.length * 4);
  for (const [i, id] of ids.entries()) {
    stacks.writeUInt16LE(id, i * 4);
    stacks.writeUInt16LE(i + 1, i * 4 + 2);
  }
  let seq = 0;
  type Battle = NonNullable<BizHawkBlack2RamSnapshot["battle"]>;
  function read(
    ctx: Partial<NonNullable<Battle["catchContext"]>> = {},
    changes: Partial<Battle> = {},
  ) {
    const battle = {
      ...wild,
      catchContext: {
        battler: 1,
        pid: 0x2000 + 504,
        form: 0,
        types: 0,
        turns: 0,
        power: 100,
        background: 1,
        terrain: 0,
        season: 0,
        hour: 12,
        safariBalls: null,
        safariModifier: null,
        monB64: mon.toString("base64"),
        ballsB64: stacks.toString("base64"),
        dexB64: dex.toString("base64"),
        ...ctx,
      },
      ...changes,
    };
    const frame = snapshot(++seq, {
      profile: build.profileId,
      overlay: 167,
      callback: build.profileId === "ireo_rev0" ? 0x02199c09 : 0x02199b49,
      fieldActive: false,
      battle,
      hasPokeballs: true,
    });
    const msg = Schema.decodeSync(BizHawkBridgeMessage)(frame);
    if (msg.type !== "ram_snapshot") throw new Error("Expected a RAM snapshot");
    return asm.applyRamSnapshot(msg)?.battle?.catchOdds?.balls;
  }
  return { mon, dex, read, asm };
}

describe("Black 2 catch odds", () => {
  it("decodes English battle frames and rejects German snapshots and PC deltas", () => {
    const { asm, read } = captureFixture({
      ...profile,
      profileId: "ireo_rev0",
      gameCode: "IREO",
      locations: ["", "Aspertia City", "Route 19"],
    });
    expect(asm.applyRamSnapshot(snapshot(1))).toBeNull();
    expect(asm.applyPcBoxesDelta(pc()).ignored).toBe(true);
    expect(read()?.[0]?.probability).toBeCloseTo(0.2116, 4);
    expect(asm.state).toMatchObject({ profile: "ireo_rev0", battle: { locationName: "Route 19" } });
    expect(asm.applyPcBoxesDelta({ ...pc(), seq: 2, profile: "ireo_rev0" }).needsResync).toBe(
      false,
    );
    expect(asm.state?.currentBox).toBe(0);
  });

  it("uses the current form, status, types, field, turn and capture power in Bag order", () => {
    const { mon, dex, read } = captureFixture();
    const balls = read();
    expect(balls?.map((b) => b.itemId)).toEqual([4, 3, 2, 6, 7, 8, 9, 10, 13, 15, 1, 576]);
    expect(balls?.[1]).toMatchObject({ name: "Ball 3", quantity: 2 });
    expect(balls?.map((b) => Math.round(b.probability * 10000))).toEqual([
      2116, 2867, 3557, 2116, 2116, 5527, 2116, 2116, 2116, 7074, 10000, 2116,
    ]);
    dex[62] = 128;
    expect(read()?.[6]?.probability).toBeCloseTo(0.4822780194, 9);
    expect(read({ types: 10 << 8 })?.[3]?.probability).toBeCloseTo(0.4822780194, 9);
    expect(read({ terrain: 6 })?.[4]?.probability).toBeCloseTo(0.5412570271, 9);
    expect(read({}, { flags: 1 })?.[4]?.probability).toBeCloseTo(0.5412570271, 9);
    expect(read({ turns: 1 })?.[7]?.probability).toBeCloseTo(0.2575206991, 9);
    expect(read({ turns: 10 })?.[7]?.probability).toBeCloseTo(0.598269142, 9);
    expect(read({ turns: 1 })?.[9]?.probability).toBe(balls?.[0]?.probability);
    expect(read({ power: 130 })?.[0]?.probability).toBeCloseTo(0.2575206991, 9);
    expect(read({ form: 1 })?.[2]?.probability).toBe(1);
    mon[0x24] = 1;
    expect(read()?.[0]?.probability).toBeCloseTo(0.4205631526, 9);
    mon[0x24] = 0;
    mon[0x30] = 1;
    expect(read()?.[0]?.probability).toBeCloseTo(0.2866641015, 9);
  });

  it("uses the seasonal clock only on eligible Dusk Ball backgrounds", () => {
    const { read } = captureFixture();
    for (const [season, hour, background, boost] of [
      [0, 20, 1, true],
      [1, 20, 1, false],
      [2, 5, 10, true],
      [3, 7, 1, false],
      [0, 12, 4, true],
      [0, 0, 9, false],
    ] as const) {
      expect(read({ season, hour, background })?.[8]?.probability).toBeCloseTo(
        boost ? 0.5412570271 : 0.211555014,
        9,
      );
    }
  });

  it("weights one vs three shakes by the national caught count, including dark grass", () => {
    const { dex, read } = captureFixture();
    for (const [count, normal, grass] of [
      [30, 0.211555014, 0.0857627737],
      [31, 0.2145573632, 0.127245665],
      [151, 0.219060887, 0.166339464],
      [301, 0.2235644108, 0.18799321],
      [451, 0.22656676, 0.2089685194],
      [601, 0.2310702838, 0.2310702838],
    ] as const) {
      dex.fill(255, 0, count >> 3);
      dex[count >> 3] = (1 << (count & 7)) - 1;
      expect(read()?.[0]?.probability).toBeCloseTo(normal, 9);
      expect(read({}, { flags: 32 })?.[0]?.probability).toBeCloseTo(grass, 9);
    }
  });

  it("withholds odds during blocked throws, invalid snapshots and multi-target battles", () => {
    const { read } = captureFixture();
    expect(read({}, { flags: 0x10000 })).toBeUndefined();
    expect(read({}, { flags: 64 })).toBeUndefined();
    expect(read({ pid: 42 })).toBeUndefined();
    expect(read({ dexB64: null })).toBeUndefined();
    const pair = {
      style: 1,
      enemyPartyB64: party(504, 505),
      activeSlots: [0, 0, 1, 1],
      hp: [10, 9, 10, 9],
    };
    expect(read({}, pair)).toBeUndefined();
    expect(read({}, { ...pair, hp: [10, 9, 10, 0] })).toBeDefined();
    expect(read({}, { caughtSlot: 0 })).toBeUndefined();
  });

  it.each([
    { fainted: 1, battler: 1, activeSlots: [0, 0, 1, 6], hp: [10, 9, 10, -1] },
    { fainted: 0, battler: 3, activeSlots: [0, 6, 6, 1], hp: [10, -1, -1, 9] },
  ] as const)(
    "shows odds after the server clears wild slot $fainted before a zero-HP frame",
    ({ fainted, battler, activeSlots, hp }) => {
      const { mon, read, asm } = captureFixture();
      const survivor = 1 - fainted;
      mon[25] = 12 + survivor;
      const pair = { style: 1, enemyPartyB64: fainted === 1 ? party(504, 505) : party(505, 504) };
      read({ battler }, { ...pair, activeSlots: [0, 0, 1, 1], hp: [10, 9, 10, 9] });
      const cleared = { ...pair, activeSlots, hp };
      // A missing position alone can also mean an incomplete read.
      expect(read({ battler }, cleared)).toBeUndefined();
      expect(read({ battler }, { ...cleared, faintedWildSlot: fainted })).toBeDefined();
      expect(asm.state?.battle?.catchOdds?.targetSlot).toBe(survivor);
      expect(asm.state?.battle?.enemies[fainted]?.hp).toBe(0);
      expect(asm.state?.party[0]?.hp).toBe(10);
    },
  );

  it("ignores changes to hidden odds when comparing heartbeats after capability revocation", () => {
    const { read, asm } = captureFixture();
    const enabled = { ...EMPTY_SESSION_CAPABILITIES, catchOdds: true };
    read({ turns: 0 });
    const first = asm.state;
    read({ turns: 1 });
    const next = asm.state;
    if (!first || !next) throw new Error("Expected both battle states");
    const revoked = prepareLiveUpdate(first, EMPTY_SESSION_CAPABILITIES);
    expect(revoked.state.battle).not.toHaveProperty("catchOdds");
    expect(prepareLiveUpdate(next, EMPTY_SESSION_CAPABILITIES).fingerprint).toBe(
      revoked.fingerprint,
    );
    expect(prepareLiveUpdate(next, enabled).fingerprint).not.toBe(
      prepareLiveUpdate(first, enabled).fingerprint,
    );
  });
});

describe.each([IRED_REV0_LAYOUT, IREO_REV0_LAYOUT])("$gameCode live updates", (layout) => {
  const build = { ...profile, ...layout };
  function frame(seq: number, changes: Partial<BizHawkBlack2RamSnapshot> = {}) {
    return snapshot(seq, {
      callback: layout.gameCode === "IREO" ? 0x0217f6d5 : 0x0217f615,
      ...changes,
      profile: layout.profileId,
    });
  }

  it("keeps the encounter area settled in the Bag only while the confirmed zone matches", () => {
    const asm = new Black2LiveAssembler(build.profileId, build);
    const menu = { fieldActive: false, zone: 1, overlay: 165 };
    const route = asm.applyRamSnapshot(frame(1, { zone: 1 }))?.location;
    expect(asm.applyRamSnapshot(frame(2, { ...menu, overlay: 36 }))?.location).toEqual(route);
    expect(asm.applyRamSnapshot(frame(3, menu))?.location).toMatchObject({
      name: "Route 19",
      settled: true,
    });
    expect(asm.applyRamSnapshot(frame(4, { ...menu, zone: 0 }))?.location?.settled).toBe(false);
    expect(asm.applyRamSnapshot(frame(5, menu))?.location?.settled).toBe(false);
    expect(asm.applyRamSnapshot(frame(6, { zone: 1 }))?.location).toEqual(route);
  });

  it("keeps menu telemetry through a one-frame Rare Candy tear but warns on repeated invalid reads", () => {
    const asm = new Black2LiveAssembler(build.profileId, build);
    const menu = { fieldActive: false, overlay: 165 };
    const invalid = { ...menu, partyB64: "AA==" };
    asm.applyRamSnapshot(frame(1));
    const torn = asm.applyRamSnapshot(frame(2, invalid));
    expect(torn).toMatchObject({ partyUnsettled: true, warning: null, party: [{ level: 5 }] });
    const leveled = Buffer.from(party(495), "base64");
    leveled.set(pokemon(495, 1), 8);
    leveled[8 + 136 + 4] = 6;
    expect(
      asm.applyRamSnapshot(frame(3, { ...menu, partyB64: leveled.toString("base64") })),
    ).toMatchObject({ partyUnsettled: false, warning: null, party: [{ level: 6 }] });
    expect(asm.applyRamSnapshot(frame(4, invalid))?.warning).toBeNull();
    expect(asm.applyRamSnapshot(frame(5, invalid))?.warning).not.toBeNull();
    expect(asm.applyRamSnapshot(frame(6, { ...invalid, epoch: 1 }))?.warning).not.toBeNull();
  });

  it("records a switched-in party member's KO before the replacement and only once", () => {
    const asm = new Black2LiveAssembler(build.profileId, build);
    const detector = new LiveObservationDetector([]);
    const team = party(495, 509, 519);
    const observe = (seq: number, slot: number, hp: number) => {
      const state = asm.applyRamSnapshot(
        frame(seq, {
          partyB64: team,
          fieldActive: false,
          overlay: 167,
          callback: layout.gameCode === "IREO" ? 0x02199c09 : 0x02199b49,
          hasPokeballs: true,
          battle: {
            ...wild,
            battleType: 1,
            playerPartyB64: team,
            activeSlots: [slot, 0],
            hp: [hp, 4],
          },
        }),
      );
      if (!state) throw new Error("Missing trainer battle");
      return detector.observe(state).map((e) => e.payload.type);
    };
    observe(1, 0, 9);
    observe(2, 1, 10);
    expect(observe(3, 1, 0)).toEqual(["pokemon_fainted"]);
    expect(asm.state?.scene).toBe("battle");
    expect(observe(4, 2, 11)).not.toContain("pokemon_fainted");
    expect(asm.state?.party.map((m) => m.hp)).toEqual([9, 0, 11]);
  });
});

describe("German Black 2", () => {
  it("keeps the run visible through starter selection, menus and warps only after entering the field", () => {
    const asm = new Black2LiveAssembler(profile.profileId, profile);
    const menu = { fieldActive: false, overlay: null, zone: null, partyB64: party() };
    expect(asm.applyRamSnapshot(snapshot(1, menu))?.scene).toBe("title");
    asm.applyRamSnapshot(snapshot(2, { partyB64: party() }));
    expect(asm.applyRamSnapshot(snapshot(3, menu))).toMatchObject({
      scene: "overworld",
      party: [],
      location: { name: "Eventura City", settled: false },
    });
    expect(
      asm.applyRamSnapshot(snapshot(4, { ...menu, partyB64: party(495), zone: 1 })),
    ).toMatchObject({
      scene: "overworld",
      party: [{ speciesId: 495 }],
      location: { name: "Eventura City", settled: false },
    });
    expect(asm.applyRamSnapshot(snapshot(5, { zone: 1 }))?.location).toMatchObject({
      name: "Route 19",
      settled: true,
    });
    expect(asm.applyRamSnapshot(snapshot(6, { ...menu, epoch: 1 }))?.scene).toBe("title");
    asm.applyRamSnapshot(snapshot(7, { epoch: 1 }));
    expect(
      asm.applyRamSnapshot(
        snapshot(8, { ...menu, epoch: 1, saveValid: false, trainer: null, partyB64: null }),
      )?.scene,
    ).toBe("booting");
    expect(asm.applyRamSnapshot(snapshot(9, { ...menu, epoch: 1 }))?.scene).toBe("title");
  });

  it("reads actual trainer levels and retains vanilla evolution families and form types", () => {
    const entry = Buffer.from([3, 0, 0, 2]);
    const bytes = Buffer.alloc(36);
    bytes[2] = 9;
    bytes[20] = 18;
    expect(trainerMaxLevel(entry, bytes)).toBe(18);
    expect(trainerMaxLevel(entry, bytes.subarray(0, 35))).toBe(0);
    expect(getSpeciesFamilyRoot(497)).toBe(495);
    expect(getSpeciesFamilyRoot(649)).toBe(649);
    const types = Array<number>(710).fill(0),
      forms: [number, number][] = [];
    forms[555] = [701, 2];
    types[701] = 10;
    const resolve = createBlack2FormResolver(forms);
    expect(resolvePrimaryType(555, 1, types, resolve).typeName).toBe("Fire");
    expect(resolve(555, 2)).toBeNull();
  });

  it("checks machine table bounds and a unique signature", () => {
    const table = Buffer.alloc(206);
    table.set([135, 3, 136, 3]);
    for (let i = 0; i < 101; i++) table.writeUInt16LE(i + 1, 4 + i * 2);
    expect(black2MachineMoves(table)).toHaveLength(101);
    expect(black2MachineMoves(Buffer.concat([table, table]))).toEqual([]);
    expect(black2MachineMoves(table.subarray(0, 205))).toEqual([]);
  });

  it("decrypts German message bank entries and rejects malformed offsets", () => {
    const data = Buffer.alloc(36);
    data[0] = 1;
    data[2] = 1;
    data[12] = 16;
    data[16] = 20;
    data[20] = 12;
    data[24] = 4;
    let key = 0x1234;
    for (const [i, code] of [69, 105, 33, 65535].entries()) {
      data.writeUInt16LE(code ^ key, 28 + i * 2);
      key = ((key << 3) | (key >>> 13)) & 65535;
    }
    expect(decodeGen5MessageBank(data)).toEqual(["Ei!"]);
    data[20] = 25;
    expect(() => decodeGen5MessageBank(data)).toThrow();
  });

  it.each([
    [0, []],
    [1, ["paralysis"]],
    [2, ["sleep"]],
    [3, ["freeze"]],
    [4, ["burn"]],
    [5, ["poison"]],
  ] as const)("decodes PK5 party status %i", (status, conditions) => {
    const bytes = Buffer.from(party(495), "base64");
    bytes.set(pokemon(495, 0, status), 8);
    expect(decodeGen5Party(bytes, profile)?.[0]).toMatchObject({
      statusRaw: status,
      statusConditions: conditions,
    });
  });

  it.each([0, 1, 2, 3])("validates encrypted and in-place PK5 data with flags %i", (flags) => {
    const bytes = Buffer.from(party(649), "base64");
    bytes.set(pokemon(649, flags), 8);
    expect(decodeGen5Party(bytes, profile)?.[0]).toMatchObject({
      speciesId: 649,
      nickname: "Grün",
      level: 5,
      hp: 12,
      maxHp: 21,
      metLocationName: "Eventura City",
    });
    bytes[30] = 42;
    expect(decodeGen5Party(bytes, profile)).toBeNull();
  });

  it("labels an egg in the active cartridge language", () => {
    const pk = pokemon(495, 2).subarray(0, 136);
    pk.writeUInt32LE(0x40000000, 8 + 32 + 16);
    pk.writeUInt16LE(dsPokemonChecksum(pk.subarray(8)), 6);
    expect(decodePk5(pk, profile)).toMatchObject({ isEgg: true, displayName: "Ei" });
    expect(decodePk5(pk, { ...profile, profileId: "ireo_rev0", gameCode: "IREO" })).toMatchObject({
      isEgg: true,
      displayName: "Egg",
    });
    const bytes = Buffer.from(party(495), "base64");
    bytes.set(pk, 8);
    const asm = new Black2LiveAssembler("ireo_rev0", null);
    const state = asm.applyRamSnapshot(
      snapshot(1, {
        profile: "ireo_rev0",
        callback: 0x0217f6d5,
        partyB64: bytes.toString("base64"),
      }),
    );
    expect(state?.party[0]).toMatchObject({ isEgg: true, displayName: "Egg" });
  });

  it("rejects Bad Eggs, invalid species and party counts and accepts native empty slots", () => {
    expect(decodePk5(pokemon(495, 4).subarray(0, 136), null)).toBeNull();
    expect(decodePk5(pokemon(650).subarray(0, 136), null)).toBeNull();
    const empty = Buffer.alloc(136);
    empty.set(cryptDsPokemon(Buffer.alloc(128), 0), 8);
    expect(decodePk5(empty, null)).toBe("empty");
    const bad = Buffer.from(party(), "base64");
    bad[4] = 7;
    expect(decodeGen5Party(bad, profile)).toBeNull();
    expect(decodeGen5Box(Buffer.alloc(4080), 24, "", profile)).toBeNull();
  });

  it("retains a torn box and party, rejects stale snapshots, and clears both on restore", () => {
    const asm = new Black2LiveAssembler(profile.profileId, profile);
    const box = Buffer.alloc(4080);
    box.set(pokemon(649).subarray(0, 136), 29 * 136);
    const delta = pc();
    asm.applyPcBoxesDelta(delta);
    asm.applyPcBoxesDelta({
      ...delta,
      full: false,
      seq: 2,
      boxes: [{ index: 23, dataB64: box.toString("base64") }],
    });
    expect(asm.applyRamSnapshot(snapshot(3))?.boxedPokemon[0]).toMatchObject({
      box: 23,
      slot: 29,
      speciesId: 649,
    });
    expect(
      asm.applyPcBoxesDelta({
        ...delta,
        full: false,
        seq: 4,
        boxes: [{ index: 23, dataB64: "AA==" }],
      }).needsResync,
    ).toBe(true);
    expect(asm.state).toMatchObject({ boxedCount: 1, pcUnsettled: true });
    expect(asm.applyRamSnapshot(snapshot(5, { partyB64: "AA==" }))?.party).toHaveLength(1);
    expect(asm.state?.partyUnsettled).toBe(true);
    expect(asm.applyRamSnapshot(snapshot(2, { partyB64: party() }))?.party).toHaveLength(1);
    expect(
      asm.applyRamSnapshot(snapshot(1, { epoch: 1, reason: "restore", partyB64: party() })),
    ).toMatchObject({ boxedCount: 0, party: [], currentBox: null });
    expect(asm.applyPcBoxesDelta(delta)).toMatchObject({ ignored: true });
    asm.applyRamSnapshot(snapshot(6));
    expect(asm.state).toMatchObject({ epoch: 1, party: [], currentBox: null });
  });

  it("ignores duplicate and foreign PC deltas while waiting for a fresh box", () => {
    const asm = new Black2LiveAssembler(profile.profileId, profile);
    const delta = pc();
    asm.applyPcBoxesDelta(delta);
    asm.applyRamSnapshot(snapshot(2));
    const torn = { ...delta, full: false, seq: 3, boxes: [{ index: 0, dataB64: "AA==" }] };
    expect(asm.applyPcBoxesDelta(torn).needsResync).toBe(true);
    const unsettled = asm.state;
    expect(asm.applyPcBoxesDelta(torn)).toMatchObject({ ignored: true });
    expect(asm.applyPcBoxesDelta({ ...delta, profile: "cpud_rev0", epoch: 1 })).toMatchObject({
      ignored: true,
    });
    expect(asm.state).toBe(unsettled);
    expect(asm.applyPcBoxesDelta({ ...delta, seq: 4 }).state?.pcUnsettled).toBe(false);
  });

  it("does not revive a fainted player or repeat the faint on a torn battle party", () => {
    const asm = new Black2LiveAssembler(profile.profileId, profile);
    const detector = new LiveObservationDetector([]);
    const observe = (seq: number, playerPartyB64: string) => {
      const state = asm.applyRamSnapshot(
        snapshot(seq, {
          fieldActive: false,
          overlay: 167,
          battle: { ...wild, playerPartyB64, hp: [seq === 1 ? 10 : 0, 9] },
        }),
      );
      if (!state) throw new Error("Missing battle state");
      return detector.observe(state).map((event) => event.payload.type);
    };
    observe(1, wild.playerPartyB64);
    expect(observe(2, wild.playerPartyB64)).toContain("pokemon_fainted");
    observe(3, "AA==");
    expect(asm.state?.party[0]?.hp).toBe(0);
    expect(observe(4, wild.playerPartyB64)).not.toContain("pokemon_fainted");
  });

  it("uses Cheren's cap during Hugh's dialogue without changing the saved flags", () => {
    const asm = new Black2LiveAssembler(profile.profileId, profile);
    const battle = { ...wild, battleType: 1, trainerId: 168, result: 1 };
    asm.applyRamSnapshot(snapshot(1, { fieldActive: false, overlay: 166, battle }));
    asm.applyRamSnapshot(snapshot(2, { fieldActive: false, overlay: null }));
    const dialogue = asm.applyRamSnapshot(snapshot(3));
    const mon = dialogue?.party[0];
    if (!dialogue?.trainer || !mon) throw new Error("Missing trainer or party");
    expect(dialogue.trainer.bossProgressMask).toBe(0);
    const cap = resolveLiveLevelCapView({
      milestones: BLACK2_BOSS_MILESTONES,
      progress: dialogue.trainer,
      override: null,
      rule: { kind: "ace_plus_rest", aceCount: 1, aceOffset: 0, restOffset: -2 },
      ruleSource: "local",
      party: [{ ...mon, level: 10 }],
      inBattle: false,
    });
    expect(cap).toMatchObject({ milestoneId: "b2_cheren", capLevel: 13, violations: [] });
    expect(asm.applyRamSnapshot(snapshot(4))?.trainer?.pendingMilestoneId).toBe("b2_rival_ranch");
    const trainer = { tid: 1, sid: 2, badges: 0, bossProgressMask: 1 << 6 };
    expect(
      asm.applyRamSnapshot(snapshot(5, { trainer }))?.trainer?.pendingMilestoneId,
    ).toBeUndefined();
    asm.applyRamSnapshot(snapshot(6, { trainer, battle: { ...battle, trainerId: 156 } }));
    expect(asm.applyRamSnapshot(snapshot(7, { trainer }))?.trainer).toMatchObject({
      pendingMilestoneId: "b2_cheren",
      badges: 0,
      badgeCount: 0,
    });
    expect(
      asm.applyRamSnapshot(snapshot(8, { epoch: 1 }))?.trainer?.pendingMilestoneId,
    ).toBeUndefined();
  });

  it.each([0, null])(
    "requires a confirmed rival win before advancing the cap (result %s)",
    (result) => {
      const asm = new Black2LiveAssembler(profile.profileId, profile);
      const battle = { ...wild, battleType: 1, trainerId: 168, result };
      asm.applyRamSnapshot(snapshot(1, { fieldActive: false, battle }));
      expect(asm.applyRamSnapshot(snapshot(2))?.trainer?.pendingMilestoneId).toBeUndefined();
    },
  );

  it("tracks trainer and player item use through battle return and resets on restore", () => {
    const asm = new Black2LiveAssembler(profile.profileId, profile);
    const trainer = { ...wild, battleType: 1, trainerId: 156 };
    const observe = (
      seq: number,
      trainerItemsUsed: number | null,
      playerBagConsumableCount: number | null,
      epoch = 0,
    ) =>
      asm.applyRamSnapshot(
        snapshot(seq, {
          epoch,
          fieldActive: false,
          overlay: 167,
          battle: { ...trainer, trainerItemsUsed, playerBagConsumableCount },
        }),
      )?.battle;
    expect(observe(1, null, null)).not.toHaveProperty("playerItemsUsed");
    expect(observe(2, 0, 9)).toMatchObject({ trainerItemsUsed: 0, playerItemsUsed: 0 });
    expect(observe(3, 1, null)).toMatchObject({ trainerItemsUsed: 1, playerItemsUsed: 0 });
    expect(observe(4, 1, 8)).toMatchObject({ trainerItemsUsed: 1, playerItemsUsed: 1 });
    expect(
      asm.applyRamSnapshot(
        snapshot(5, {
          fieldActive: false,
          overlay: 166,
          battle: { ...trainer, result: 1 },
        }),
      )?.battle,
    ).toMatchObject({ trainerItemsUsed: 1, playerItemsUsed: 1 });
    expect(observe(1, 0, 6, 1)).toMatchObject({ trainerItemsUsed: 0, playerItemsUsed: 0 });
    expect(asm.applyRamSnapshot(snapshot(2, { epoch: 1, repelSteps: 250 }))?.repelSteps).toBe(250);
    expect(observe(3, null, null, 1)).not.toHaveProperty("trainerItemsUsed");
    expect(
      asm.applyRamSnapshot(snapshot(4, { epoch: 1, battle: wild }))?.battle,
    ).not.toHaveProperty("playerItemsUsed");
  });

  it("keeps last confirmed HP through a faint, return and field reload", () => {
    const asm = new Black2LiveAssembler(profile.profileId, profile);
    const observe = (seq: number, battle: BizHawkBlack2RamSnapshot["battle"], overlay = 167) =>
      asm.applyRamSnapshot(snapshot(seq, { fieldActive: false, overlay, battle }));
    observe(1, wild);
    observe(2, { ...wild, hp: [8, 0] });
    observe(3, { ...wild, activeSlots: [0, 6], hp: [8, -1] });
    expect(asm.state?.battle?.enemies[0]?.hp).toBe(0);
    observe(4, null);
    expect(asm.state?.party[0]?.hp).toBe(8);
    observe(5, { ...wild, activeSlots: null, hp: [], result: 1 }, 166);
    expect(asm.state?.battle).toMatchObject({ outcome: "win", enemies: [{ hp: 0 }] });
    asm.applyRamSnapshot(snapshot(6));
    expect(asm.state?.battle).toBeNull();
    expect(asm.state?.party[0]?.hp).toBe(12);
  });

  it.each([1, 2])(
    "keeps the fainted foe visible until replacement or exit with %i trainer Pokémon",
    (count) => {
      const asm = new Black2LiveAssembler(profile.profileId, profile);
      const trainer = {
        ...wild,
        battleType: 1,
        trainerId: 171,
        enemyPartyB64: count === 1 ? party(504) : party(504, 506),
      };
      let seq = 0;
      const observe = (slot: number, hp: number) =>
        asm.applyRamSnapshot(
          snapshot(++seq, {
            fieldActive: false,
            overlay: 167,
            battle: { ...trainer, activeSlots: [0, slot], hp: [10, hp] },
          }),
        )?.battle;

      for (let slot = 0; slot < count; slot++) {
        const sentOut = observe(slot, 12);
        expect(sentOut?.activeEnemyIndices).toEqual([slot]);
        expect(sentOut?.enemies[slot]?.hp).toBe(12);
        if (slot === 1) expect(sentOut?.enemies[0]?.hp).toBe(0);
        observe(slot, 0);
        const gap = observe(6, -1);
        expect(gap?.activeEnemyIndices).toEqual([slot]);
        expect(gap?.seenEnemyIndices).toEqual(slot === 0 ? [0] : [0, 1]);
        expect(gap?.enemies[slot]?.hp).toBe(0);
      }
      const last = count - 1;
      expect(observe(6, -1)?.activeEnemyIndices).toEqual([last]);
      const victory = asm.applyRamSnapshot(
        snapshot(++seq, {
          fieldActive: false,
          overlay: 166,
          battle: { ...trainer, activeSlots: null, hp: [], result: 1 },
        }),
      )?.battle;
      expect(victory?.activeEnemyIndices).toEqual([last]);
      expect(victory?.enemies[last]?.hp).toBe(0);
      expect(asm.applyRamSnapshot(snapshot(++seq))?.battle).toBeNull();
    },
  );

  it("retains a fainted second foe when the bridge omits trailing empty positions", () => {
    const asm = new Black2LiveAssembler(profile.profileId, profile);
    const trainer = { ...wild, battleType: 1, style: 1, enemyPartyB64: party(504, 506, 509) };
    const observe = (seq: number, activeSlots: number[], hp: number[]) =>
      asm.applyRamSnapshot(snapshot(seq, { battle: { ...trainer, activeSlots, hp } }))?.battle;
    observe(1, [0, 0, 6, 1], [10, 9, -1, 0]);
    expect(observe(2, [0, 0], [10, 8])).toMatchObject({
      activeEnemyIndices: [0, 1],
      seenEnemyIndices: [0, 1],
      enemies: [{ hp: 8 }, { hp: 0 }, { hp: 12 }],
    });
    expect(observe(3, [0, 0, 6, 2], [10, 8, -1, 12])?.activeEnemyIndices).toEqual([0, 2]);
  });

  it("links a delayed capture if the return overlay was missed and ignores the tutorial", () => {
    const asm = new Black2LiveAssembler(profile.profileId, profile);
    asm.applyPcBoxesDelta(pc());
    const detector = new LiveObservationDetector([]);
    const observe = (seq: number, changes: Partial<BizHawkBlack2RamSnapshot> = {}) => {
      const state = asm.applyRamSnapshot(snapshot(seq, { hasPokeballs: true, ...changes }));
      if (!state) throw new Error("Missing state");
      return detector.observe(state).map((e) => e.payload);
    };
    observe(2);
    observe(3, { battle: { ...wild, battleType: 4, caughtSlot: 0 } });
    expect(observe(4)).toEqual([]);
    observe(5, { battle: wild });
    observe(6, { battle: { ...wild, caughtSlot: 0 } });
    expect(observe(7)).toMatchObject([{ type: "encounter_resolved", outcome: "captured" }]);
    expect(observe(8, { partyB64: party(495, 504) })).toMatchObject([
      { type: "pokemon_obtained", originKind: "wild_capture" },
    ]);
  });

  it("projects a starter, live HP and a capture across battle return without double counting", () => {
    const asm = new Black2LiveAssembler(profile.profileId, profile);
    const detector = new LiveObservationDetector([]);
    const observe = (snap: BizHawkBlack2RamSnapshot) => {
      const msg = Schema.decodeSync(BizHawkBridgeMessage)(snap);
      if (msg.type !== "ram_snapshot") throw new Error("not RAM");
      const state = asm.applyRamSnapshot(msg);
      if (!state) throw new Error("missing snapshot");
      return detector.observe(state).map((e) => e.payload);
    };
    asm.applyPcBoxesDelta(pc());
    expect(observe(snapshot(2))).toMatchObject([
      { type: "pokemon_obtained", originKind: "starter" },
    ]);
    expect(observe(snapshot(3, { hasPokeballs: true }))).toMatchObject([
      { type: "challenge_started" },
    ]);
    observe(snapshot(4, { battle: wild, fieldActive: false, overlay: 167 }));
    expect(asm.state?.party[0]?.hp).toBe(10);
    expect(asm.state?.battle?.enemies[0]?.hp).toBe(9);
    expect(
      observe(
        snapshot(5, {
          fieldActive: false,
          overlay: 166,
          battle: { ...wild, result: 5, caughtSlot: 0 },
          partyB64: party(495, 504),
        }),
      ),
    ).toMatchObject([{ type: "pokemon_obtained", originKind: "wild_capture" }]);
    const end = snapshot(6, { partyB64: party(495, 504), zone: 1 });
    expect(observe(end)).toMatchObject([
      { type: "encounter_resolved", outcome: "captured", areaKey: "b2w2:loc:2" },
    ]);
    expect(observe(end)).toEqual([]);
  });
});
