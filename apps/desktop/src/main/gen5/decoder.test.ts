import { resolveLiveLevelCapView } from "@lockin/domain";
import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import {
  BizHawkBridgeMessage,
  type BizHawkIredRamSnapshot,
  type BizHawkPcBoxesDelta,
} from "../bridge-contracts.ts";
import { dsPokemonChecksum, cryptDsPokemon } from "../nds-pokemon.ts";
import { resolvePrimaryType } from "../pokemon-types.ts";
import { LiveObservationDetector } from "../tracker/detector.ts";
import { getSpeciesFamilyRoot } from "../tracker/families.ts";
import {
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
  changes: Partial<BizHawkIredRamSnapshot> = {},
): BizHawkIredRamSnapshot {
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

describe("German Black 2", () => {
  it("keeps the run visible through starter selection, menus and warps only after entering the field", () => {
    const asm = new Black2LiveAssembler(profile);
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
    const asm = new Black2LiveAssembler(profile);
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
    const asm = new Black2LiveAssembler(profile);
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
    const asm = new Black2LiveAssembler(profile);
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
    const asm = new Black2LiveAssembler(profile);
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
      const asm = new Black2LiveAssembler(profile);
      const battle = { ...wild, battleType: 1, trainerId: 168, result };
      asm.applyRamSnapshot(snapshot(1, { fieldActive: false, battle }));
      expect(asm.applyRamSnapshot(snapshot(2))?.trainer?.pendingMilestoneId).toBeUndefined();
    },
  );

  it("tracks trainer and player item use through battle return and resets on restore", () => {
    const asm = new Black2LiveAssembler(profile);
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
    const asm = new Black2LiveAssembler(profile);
    const observe = (seq: number, battle: BizHawkIredRamSnapshot["battle"], overlay = 167) =>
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
      const asm = new Black2LiveAssembler(profile);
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
    const asm = new Black2LiveAssembler(profile);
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
    const asm = new Black2LiveAssembler(profile);
    asm.applyPcBoxesDelta(pc());
    const detector = new LiveObservationDetector([]);
    const observe = (seq: number, changes: Partial<BizHawkIredRamSnapshot> = {}) => {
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
    const asm = new Black2LiveAssembler(profile);
    const detector = new LiveObservationDetector([]);
    const observe = (snap: BizHawkIredRamSnapshot) => {
      const msg = Schema.decodeUnknownSync(BizHawkBridgeMessage)(snap);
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
