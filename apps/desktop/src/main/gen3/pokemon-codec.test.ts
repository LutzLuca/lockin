import { describe, expect, it } from "vitest";
import { buildUndoPatches } from "../safe-ram.ts";
import { encodeGen3String } from "./charmap.ts";
import {
  GEN3_PARTY_BUFFER_SIZE,
  GEN3_PARTY_MON_SIZE,
  GEN3_PC_BOX_BYTES,
  GEN3_STORED_MON_SIZE,
  GEN3_SUBSTRUCT_POSITIONS,
  decodeGen3PartyMon,
  decodeGen3StoredMon,
  gen3Checksum,
  gen3Crypt,
} from "./decoder.ts";
import { BPRD_REV0_LAYOUT, type FrlgRomProfile } from "./frlg-profile.ts";
import {
  FRLG_TRAINER_REGION_SIZE,
  buildGen3PcSpawnPatch,
  decodeGen3TrainerInfo,
  decodeGen3EditablePartyPokemon,
  encodeGen3BoxedPokemon,
  findGen3EmptyPcSlot,
  patchGen3PartySlot,
} from "./pokemon-codec.ts";

function makeProfile(): FrlgRomProfile {
  const speciesNames = Array.from({ length: 387 }, (_, i) => (i === 0 ? "" : `Species#${i}`));
  speciesNames[6] = "GLURAK";
  speciesNames[150] = "MEWTU";
  speciesNames[252] = "GECKARBOR";
  speciesNames[292] = "NINJATOM";

  const internalToNationalSpecies = Array.from({ length: 412 }, (_, i) => {
    if (i >= 1 && i <= 251) return i;
    if (i === 277) return 252;
    if (i === 303) return 292;
    return 0;
  });

  const speciesPrimaryTypes = Array.from({ length: 387 }, () => 0);
  const speciesAbilities: [number, number][] = Array.from({ length: 387 }, () => [1, 0]);
  speciesAbilities[6] = [66, 0];
  speciesAbilities[252] = [65, 34];

  const speciesGenderRatios = Array.from({ length: 387 }, () => 127);
  speciesGenderRatios[150] = 0xff; // genderless

  const speciesBaseStats: [number, number, number, number, number, number][] = Array.from(
    { length: 387 },
    () => [70, 70, 70, 70, 70, 70],
  );
  // Charizard: 78 / 84 / 78 / 109 / 85 / 100
  speciesBaseStats[6] = [78, 84, 78, 109, 85, 100];
  // Mewtwo: 106 / 110 / 90 / 154 / 90 / 130
  speciesBaseStats[150] = [106, 110, 90, 154, 90, 130];
  // Shedinja
  speciesBaseStats[292] = [1, 90, 45, 30, 30, 40];

  const speciesGrowthRates = Array.from({ length: 387 }, () => 0);
  speciesGrowthRates[6] = 3; // Medium Slow
  speciesGrowthRates[150] = 5; // Slow

  const abilities = Array.from({ length: 78 }, (_, i) => (i === 0 ? "" : `Abil#${i}`));
  abilities[34] = "CHLOROPHYLL";
  abilities[65] = "NOTDÜNGER";
  abilities[66] = "GROSSBRAND";

  const items = Array.from({ length: 375 }, (_, i) => (i === 0 ? "" : `Item#${i}`));
  items[200] = "ÜBERRESTE";

  const moves = Array.from({ length: 355 }, (_, i) => (i === 0 ? "" : `Move#${i}`));
  moves[33] = "TACKLE";
  moves[53] = "FLAMMENWURF";
  moves[85] = "DONNERBLITZ";
  moves[89] = "ERDBEBEN";
  moves[94] = "PSYCHOKINESE";

  const movePps = Array.from({ length: 355 }, () => 15);
  movePps[33] = 35;
  movePps[53] = 15;
  movePps[85] = 15;
  movePps[89] = 10;
  movePps[94] = 10;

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
    speciesBaseStats,
    speciesGrowthRates,
    speciesBaseFriendship: Array.from({ length: 387 }, () => 70),
    abilities,
    items,
    moves,
    movePps,
    tmHmMoves: Array.from({ length: 58 }, () => 1),
    locations: Array.from({ length: 0xc5 }, () => ""),
    mapLocations: {},
    trainerMaxLevels: [],
  };
}

function boxMonToPartyMon(
  boxBytes: Uint8Array,
  level: number,
  hp: number,
  maxHp: number,
  status = 0,
): Uint8Array {
  const party = new Uint8Array(GEN3_PARTY_MON_SIZE);
  party.set(boxBytes, 0);
  const view = new DataView(party.buffer);
  view.setUint32(0x50, status, true);
  party[0x54] = level;
  party[0x55] = 0xff;
  view.setUint16(0x56, hp, true);
  view.setUint16(0x58, maxHp, true);
  view.setUint16(0x5a, 50, true);
  view.setUint16(0x5c, 50, true);
  view.setUint16(0x5e, 50, true);
  view.setUint16(0x60, 50, true);
  view.setUint16(0x62, 50, true);
  return party;
}

describe("gen3 pokemon-codec (.pk3 spawner & party editor)", () => {
  it("decodes FRLG SaveBlock2 trainer identity", () => {
    const raw = new Uint8Array(FRLG_TRAINER_REGION_SIZE);
    raw.set(encodeGen3String("LÜTZ", 8), 0);
    raw[8] = 1; // female
    const view = new DataView(raw.buffer);
    view.setUint16(0x0a, 42424, true);
    view.setUint16(0x0c, 13579, true);

    expect(decodeGen3TrainerInfo(raw, BPRD_REV0_LAYOUT)).toEqual({
      otName: "LÜTZ",
      otGender: 1,
      tid: 42424,
      sid: 13579,
    });
  });

  it("encodes valid encrypted .pk3 boxed Pokemon (including Hoenn internal IDs, German text, and shiny)", () => {
    const profile = makeProfile();
    const { bytes, decoded } = encodeGen3BoxedPokemon({
      layout: BPRD_REV0_LAYOUT,
      input: {
        speciesId: 252, // Treecko -> internal 277
        level: 50,
        nickname: "ÄÖÜß",
        shiny: true,
        natureId: 13, // Jolly
        abilitySlot: 1,
        heldItemId: 200,
        moves: [89, 85, 94, 53],
        ivs: { hp: 31, atk: 31, def: 31, spa: 31, spd: 31, spe: 31 },
        evs: { hp: 6, atk: 252, def: 0, spa: 0, spd: 0, spe: 252 },
      },
      trainer: { otName: "ASH", otGender: 0, tid: 11111, sid: 22222 },
      profile,
      pidSeed: 0x1234,
    });

    expect(bytes.length).toBe(GEN3_STORED_MON_SIZE);
    expect(decoded.speciesId).toBe(252);
    expect(decoded.speciesName).toBe("GECKARBOR");
    expect(decoded.nickname).toBe("ÄÖÜß");
    expect(decoded.isShiny).toBe(true);
    expect(decoded.abilityId).toBe(34);
    expect(decoded.heldItemId).toBe(200);
    expect(decoded.metLocationId).toBe(0xff);
    expect(decoded.metLevel).toBe(50);
    expect(decoded.originGameId).toBe(4);
    expect((decoded.pid >>> 0) % 25).toBe(13);

    // Independent decrypt check
    const redecoded = decodeGen3StoredMon(bytes, profile);
    expect(redecoded).toEqual(decoded);
  });

  it("finds first empty PC slot, refuses occupied overwrite, and round-trips undo patches", () => {
    const profile = makeProfile();
    const box = new Uint8Array(GEN3_PC_BOX_BYTES);
    const { bytes: mon1 } = encodeGen3BoxedPokemon({
      layout: BPRD_REV0_LAYOUT,
      input: { speciesId: 6, level: 36 },
      trainer: { otName: "ROT", otGender: 0, tid: 1, sid: 2 },
      profile,
      pidSeed: 1,
    });
    const { bytes: mon2 } = encodeGen3BoxedPokemon({
      layout: BPRD_REV0_LAYOUT,
      input: { speciesId: 150, level: 70 },
      trainer: { otName: "ROT", otGender: 0, tid: 1, sid: 2 },
      profile,
      pidSeed: 2,
    });

    expect(findGen3EmptyPcSlot(box)).toBe(0);
    const patch0 = buildGen3PcSpawnPatch(box, 0, mon1);
    const undo0 = buildUndoPatches(box, patch0);
    const firstPatch = patch0[0];
    const firstUndo = undo0[0];
    if (!firstPatch || !firstUndo) throw new Error("Expected patch");
    box.set(firstPatch.bytes, firstPatch.offset);

    expect(findGen3EmptyPcSlot(box)).toBe(1);
    expect(findGen3EmptyPcSlot(box, 0)).toBeNull();
    expect(() => buildGen3PcSpawnPatch(box, 0, mon2)).toThrow(/occupied/);

    // Apply undo restores original empty bytes
    box.set(firstUndo.bytes, firstUndo.offset);
    expect(findGen3EmptyPcSlot(box)).toBe(0);
  });

  it("edits party Pokemon safely (heal, level + stat recalc, moves/PP, IVs, held item) without mutating PID", () => {
    const profile = makeProfile();
    const { bytes: boxed, decoded: origSummary } = encodeGen3BoxedPokemon({
      layout: BPRD_REV0_LAYOUT,
      input: {
        speciesId: 6, // Charizard
        level: 36,
        natureId: 15, // Modest (+SpA / -Atk)
        moves: [33],
        ivs: { hp: 10, atk: 10, def: 10, spa: 10, spd: 10, spe: 10 },
        evs: { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 },
      },
      trainer: { otName: "ROT", otGender: 0, tid: 555, sid: 777 },
      profile,
      pidSeed: 42,
    });

    const partyBuf = new Uint8Array(GEN3_PARTY_BUFFER_SIZE);
    partyBuf.set(boxMonToPartyMon(boxed, 36, 12, 100, 0x10), 0); // Burned, 12/100 HP

    // Edit: set Lv.100, max IVs, 252 SpA / 252 Spe / 6 HP, custom moves, held item, and heal
    const res = patchGen3PartySlot({
      partyBytes: partyBuf,
      partyCount: 1,
      edit: {
        slot: 0,
        expectedInstanceKey: origSummary.instanceKey,
        level: 100,
        heal: true,
        moves: [53, 89, 85],
        heldItemId: 200,
        ivs: { hp: 31, atk: 31, def: 31, spa: 31, spd: 31, spe: 31 },
        evs: { hp: 6, atk: 0, def: 0, spa: 252, spd: 0, spe: 252 },
      },
      profile,
    });

    expect(res.patches).toHaveLength(1);
    expect(res.patches[0]?.offset).toBe(0);
    expect(res.patches[0]?.bytes.length).toBe(GEN3_PARTY_MON_SIZE);

    const undo = buildUndoPatches(partyBuf, res.patches);
    const partyPatch = res.patches[0];
    const partyUndo = undo[0];
    if (!partyPatch || !partyUndo) throw new Error("Expected party patch");
    const updatedBuf = Uint8Array.from(partyBuf);
    updatedBuf.set(partyPatch.bytes, 0);

    const editable = decodeGen3EditablePartyPokemon(updatedBuf, 1, profile, new Set());
    expect(editable).toHaveLength(1);
    const mon = editable[0];
    if (!mon) throw new Error("Expected decoded party mon");
    expect(mon.instanceKey).toBe(origSummary.instanceKey);
    expect(mon.level).toBe(100);
    expect(mon.exp).toBe(1_059_860); // Charizard Medium Slow Lv.100
    expect(mon.statusRaw).toBe(0);
    expect(mon.heldItemId).toBe(200);
    // Charizard Lv.100 Modest 31 IVs 6 HP / 252 SpA / 252 Spe:
    // HP = 298, Atk = 183 (204*0.9), Def = 192, SpA = 348 (317*1.1), SpD = 206, Spe = 299
    expect(mon.stats).toEqual({
      hp: 298,
      maxHp: 298,
      atk: 183,
      def: 192,
      spa: 348,
      spd: 206,
      spe: 299,
    });
    expect(mon.moves.map((m) => [m.moveId, m.pp])).toEqual([
      [53, 15],
      [89, 10],
      [85, 15],
      [0, 0],
    ]);

    // Fainted mon keeps 0 HP when changing level without heal=true
    const faintedBuf = Uint8Array.from(partyBuf);
    new DataView(faintedBuf.buffer).setUint16(0x56, 0, true);
    const levelOnly = patchGen3PartySlot({
      partyBytes: faintedBuf,
      partyCount: 1,
      edit: { slot: 0, expectedInstanceKey: origSummary.instanceKey, level: 40 },
      profile,
    });
    const levelPatch = levelOnly.patches[0];
    if (!levelPatch) throw new Error("Expected level patch");
    faintedBuf.set(levelPatch.bytes, 0);
    const faintedAfter = decodeGen3PartyMon(
      faintedBuf.subarray(0, GEN3_PARTY_MON_SIZE),
      0,
      profile,
    );
    expect(faintedAfter?.hp).toBe(0);
    expect(faintedAfter?.level).toBe(40);

    // Undo restores exact original bytes
    updatedBuf.set(partyUndo.bytes, 0);
    expect(updatedBuf).toEqual(partyBuf);

    // Rejects edit if slot occupant changed in-game (expectedInstanceKey mismatch)
    expect(() =>
      patchGen3PartySlot({
        partyBytes: partyBuf,
        partyCount: 1,
        edit: { slot: 0, expectedInstanceKey: "ffffffff:00000000:std", heal: true },
        profile,
      }),
    ).toThrow(/changed in-game/);

    // Level 1 spawn in FRLG uses EXP = 1 so withdrawing from PC computes Level 1 (not Level 0)
    const lv1 = encodeGen3BoxedPokemon({
      layout: BPRD_REV0_LAYOUT,
      input: { speciesId: 6, level: 1 },
      trainer: { otName: "ROT", otGender: 0, tid: 1, sid: 2 },
      profile,
      pidSeed: 77,
    });
    const lv1Party = new Uint8Array(GEN3_PARTY_BUFFER_SIZE);
    lv1Party.set(boxMonToPartyMon(lv1.bytes, 1, 12, 12), 0);
    const lv1Editable = decodeGen3EditablePartyPokemon(lv1Party, 1, profile, new Set());
    expect(lv1Editable[0]?.exp).toBe(1);
  });

  it("rejects editing an Egg slot", () => {
    const profile = makeProfile();
    const { bytes: boxed } = encodeGen3BoxedPokemon({
      layout: BPRD_REV0_LAYOUT,
      input: { speciesId: 6, level: 5 },
      trainer: { otName: "ROT", otGender: 0, tid: 1, sid: 2 },
      profile,
      pidSeed: 7,
    });
    // Mark as egg with valid checksum
    const eggParty = boxMonToPartyMon(boxed, 5, 20, 20);
    eggParty[0x13] = 0x06; // hasSpecies | isEgg
    const view = new DataView(eggParty.buffer);
    const pid = view.getUint32(0, true);
    const otId = view.getUint32(4, true);
    const plain = gen3Crypt(eggParty.subarray(0x20, 80), pid, otId);
    const pos = GEN3_SUBSTRUCT_POSITIONS[(pid >>> 0) % 24];
    if (!pos) throw new Error("Expected substruct positions");
    const viewM = new DataView(plain.buffer, pos[3] * 12, 12);
    viewM.setUint32(4, (viewM.getUint32(4, true) | 0x40000000) >>> 0, true);
    view.setUint16(0x1c, gen3Checksum(plain), true);
    eggParty.set(gen3Crypt(plain, pid, otId), 0x20);

    const partyBuf = new Uint8Array(GEN3_PARTY_BUFFER_SIZE);
    partyBuf.set(eggParty, 0);

    const eggDecoded = decodeGen3PartyMon(partyBuf.subarray(0, GEN3_PARTY_MON_SIZE), 0, profile);
    if (!eggDecoded) throw new Error("Expected decoded egg");

    expect(() =>
      patchGen3PartySlot({
        partyBytes: partyBuf,
        partyCount: 1,
        edit: { slot: 0, expectedInstanceKey: eggDecoded.instanceKey, heal: true },
        profile,
      }),
    ).toThrow(/Egg/);
  });

  it("ignores unchanged fields on single-field edits so stats/EXP are preserved and Undo summaries stay accurate", () => {
    const profile = makeProfile();
    const { bytes: boxed } = encodeGen3BoxedPokemon({
      layout: BPRD_REV0_LAYOUT,
      input: {
        speciesId: 6,
        level: 36,
        moves: [33],
        heldItemId: 0,
        ivs: { hp: 10, atk: 12, def: 14, spa: 16, spd: 18, spe: 20 },
        evs: { hp: 4, atk: 8, def: 0, spa: 0, spd: 0, spe: 0 },
      },
      trainer: { otName: "ROT", otGender: 0, tid: 100, sid: 200 },
      profile,
      pidSeed: 99,
    });
    const partyBuf = new Uint8Array(GEN3_PARTY_BUFFER_SIZE);
    partyBuf.set(boxMonToPartyMon(boxed, 36, 55, 110), 0);

    const before = decodeGen3EditablePartyPokemon(partyBuf, 1, profile, new Set())[0];
    if (!before) throw new Error("Expected decoded party mon");

    // Pass unchanged IVs, EVs, moves, level, plus one changed heldItemId
    const res = patchGen3PartySlot({
      partyBytes: partyBuf,
      partyCount: 1,
      edit: {
        slot: 0,
        expectedInstanceKey: before.instanceKey,
        level: before.level,
        heldItemId: 200,
        moves: [33],
        ivs: before.ivs,
        evs: before.evs,
      },
      profile,
    });

    expect(res.patches).toHaveLength(1);
    expect(res.summary).toContain("held item");
    expect(res.summary).not.toContain("IVs");
    expect(res.summary).not.toContain("EVs");
    expect(res.summary).not.toContain("moves");

    const updated = Uint8Array.from(partyBuf);
    const patch = res.patches[0];
    if (!patch) throw new Error("Expected patch");
    updated.set(patch.bytes, patch.offset);
    const after = decodeGen3EditablePartyPokemon(updated, 1, profile, new Set())[0];
    expect(after?.heldItemId).toBe(200);
    expect(after?.stats.hp).toBe(55);
    expect(after?.stats.maxHp).toBe(110);
    expect(after?.exp).toBe(before.exp);

    // Repeating the exact same edit yields zero patches
    const noop = patchGen3PartySlot({
      partyBytes: updated,
      partyCount: 1,
      edit: {
        slot: 0,
        expectedInstanceKey: before.instanceKey,
        level: before.level,
        heldItemId: 200,
        moves: [33],
        ivs: before.ivs,
        evs: before.evs,
      },
      profile,
    });
    expect(noop.patches).toHaveLength(0);
  });
});
