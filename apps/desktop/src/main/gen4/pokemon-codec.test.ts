import { describe, expect, it } from "vitest";
import { buildUndoPatches } from "../safe-ram.ts";
import {
  GEN4_PARTY_MON_SIZE,
  GEN4_PARTY_STRUCT_SIZE,
  GEN4_PC_BOX_BYTES,
  GEN4_STORED_MON_SIZE,
  decodeGen4PartyMon,
  decodeGen4StoredMon,
  decodeGen4String,
  gen4Crypt,
} from "./decoder.ts";
import { CPUD_REV0_LAYOUT, type PlatinumRomProfile } from "./platinum-profile.ts";
import {
  PLATINUM_TRAINER_REGION_SIZE,
  buildGen4PcSpawnPatch,
  createGen4PartyEditor,
  decodePlatinumTrainerInfo,
  encodeGen4BoxedPokemon,
  encodeGen4String,
  findGen4EmptyPcSlot,
  isGen4PcSlotEmpty,
} from "./pokemon-codec.ts";

const { decodeEditableParty: decodeGen4EditablePartyPokemon, patchPartySlot: patchGen4PartySlot } =
  createGen4PartyEditor(CPUD_REV0_LAYOUT.profileId);

// Real Lv. 5 Ledian captured live from German Platinum (CPUD rev 0) Main RAM.
const LIVE_CPUD_LEDIAN_HEX =
  "dc3b46e60000c54a70f16eb0918a583c6b81f29d32761780fa8f55231a5418aa" +
  "4398d6820d8ef6ed19fb553962e2e7a63dddec54e5c73fb0bbcb07e777d4277c" +
  "79b18c5f6ea08c897d2075a7d7e35a890614853b7cc8eaa2c6dc5a45d38db88b" +
  "73be8cac35fd4966999f2f7dba63a0dd1dfb8f7f3df84d2cee87723896685104" +
  "018163f574a130a74c9a87357ef0214325c78e80128df4d51424dce4d8be44d6" +
  "a09eeca300e96d4e6ca7ad785c172dc60966e88f5a4db5e5fb0f00aa21cbbbb6" +
  "7ac97b83685bc3d89e1f3dd6c14b1ece8997396f576280e5aafb0ab0b0c3cd50" +
  "43b040ccd83c6a0175de4e3f";

// Real native empty PC slot captured live from German Platinum (CPUD rev 0).
const LIVE_CPUD_EMPTY_PC_SLOT_HEX =
  "000000000000000000007ee97152b031428ecce2c5afdb6733fc2cef5efcc5ca" +
  "d6eb3d99bc7aa7cbd65d7891a6278d619216b8cf5d3780307c40fb481332e7fe" +
  "a3df693d9e63291d8dea9662689297a3491c036eaa3189aac5d3eac3d982c6e0" +
  "5c943b4e5f5a2824b3fbe1bf8e7b7f00c44048c8d1bfb6383b9023fb237d34be" +
  "00da6a70c5df84ba";

function makeProfile(): PlatinumRomProfile {
  const speciesNames = Array.from({ length: 496 }, (_, i) => (i === 0 ? "" : `Spec#${i}`));
  speciesNames[166] = "Ledian";
  speciesNames[445] = "Knakrack";
  speciesNames[487] = "Giratina";

  const abilities = Array.from({ length: 124 }, (_, i) => (i === 0 ? "" : `Abil#${i}`));
  abilities[8] = "Sandschleier";
  abilities[68] = "Hexaplaga";

  const items = Array.from({ length: 468 }, (_, i) => (i === 0 ? "" : `Item#${i}`));
  items[234] = "Überreste";

  const moves = Array.from({ length: 468 }, (_, i) => (i === 0 ? "" : `Move#${i}`));
  moves[33] = "Tackle";
  moves[58] = "Eisstrahl";
  moves[85] = "Donnerblitz";
  moves[89] = "Erdbeben";
  moves[407] = "Drachenstoß";

  const movePps = Array.from({ length: 468 }, () => 15);
  movePps[33] = 35;
  movePps[58] = 10;
  movePps[85] = 15;
  movePps[89] = 10;
  movePps[407] = 10;

  const speciesBaseStats: [number, number, number, number, number, number][] = Array.from(
    { length: 508 },
    () => [70, 70, 70, 70, 70, 70],
  );
  // Ledian: 55 / 35 / 50 / 55 / 110 / 85
  speciesBaseStats[166] = [55, 35, 50, 55, 110, 85];
  // Garchomp: 108 / 130 / 95 / 80 / 85 / 102
  speciesBaseStats[445] = [108, 130, 95, 80, 85, 102];

  const speciesGrowthRates = Array.from({ length: 508 }, () => 0);
  speciesGrowthRates[166] = 4; // Fast
  speciesGrowthRates[445] = 5; // Slow

  const speciesAbilities: [number, number][] = Array.from({ length: 508 }, () => [1, 0]);
  speciesAbilities[166] = [68, 48];
  speciesAbilities[445] = [8, 0];

  const speciesGenderRatios = Array.from({ length: 508 }, () => 127);
  speciesGenderRatios[487] = 0xff; // genderless

  return {
    profileId: "cpud_rev0",
    gameCode: "CPUD",
    revision: 0,
    saveDataPointer: 0x021c0934,
    fieldSystemPointer: 0x021c097c,
    speciesNames,
    abilities,
    items,
    moves,
    movePps,
    tmHmMoves: [],
    locations: Array.from({ length: 126 }, (_, i) => `Loc#${i}`),
    specialLocations: Array.from({ length: 13 }, (_, i) => `SpecLoc#${i}`),
    eventLocations: ["", "", "Entfernter Ort"],
    speciesCatchRates: [],
    speciesPrimaryTypes: Array.from({ length: 508 }, () => 0),
    speciesBaseStats,
    speciesGrowthRates,
    speciesAbilities,
    speciesGenderRatios,
    speciesBaseFriendship: Array.from({ length: 508 }, () => 70),
    trainerMaxLevels: [],
  };
}

describe("gen4 pokemon-codec (.pk4 spawner & party editor)", () => {
  it("encodes German Latin strings using Western codes and decodes Platinum TrainerInfo", () => {
    const encoded = encodeGen4String("Lütz ÄÖÜß", 10, 22);
    expect(decodeGen4String(encoded)).toEqual({ text: "Lütz ÄÖÜß", hasUnknown: false });
    // Verify Western 'L' (310 = 0x0136), not full-width Japanese 'Ｌ' (183)
    expect(new DataView(encoded.buffer).getUint16(0, true)).toBe(310);

    const trainerRaw = new Uint8Array(PLATINUM_TRAINER_REGION_SIZE);
    trainerRaw.set(encodeGen4String("LUCIA", 7, 16), 0);
    const view = new DataView(trainerRaw.buffer);
    view.setUint16(0x10, 14295, true);
    view.setUint16(0x12, 16651, true);
    trainerRaw[0x18] = 1; // female
    expect(decodePlatinumTrainerInfo(trainerRaw)).toEqual({
      otName: "LUCIA",
      otGender: 1,
      tid: 14295,
      sid: 16651,
    });
  });

  it("encodes valid encrypted .pk4 boxed Pokemon and round-trips through decodeGen4StoredMon", () => {
    const profile = makeProfile();
    const { bytes, decoded } = encodeGen4BoxedPokemon({
      input: {
        speciesId: 445, // Garchomp
        level: 100,
        nickname: "ChompÄ",
        shiny: true,
        natureId: 3, // Adamant
        heldItemId: 234,
        moves: [89, 407, 58, 85],
        ivs: { hp: 31, atk: 31, def: 31, spa: 31, spd: 31, spe: 31 },
        evs: { hp: 6, atk: 252, def: 0, spa: 0, spd: 0, spe: 252 },
      },
      trainer: { otName: "LUCIA", otGender: 1, tid: 14295, sid: 16651 },
      profile,
      pidSeed: 0x2222,
    });

    expect(bytes.length).toBe(GEN4_STORED_MON_SIZE);
    expect(decoded.speciesId).toBe(445);
    expect(decoded.speciesName).toBe("Knakrack");
    expect(decoded.nickname).toBe("ChompÄ");
    expect(decoded.isNicknamed).toBe(true);
    expect(decoded.isShiny).toBe(true);
    expect(decoded.abilityId).toBe(8);
    expect(decoded.heldItemId).toBe(234);
    expect(decoded.metLocationId).toBe(3002);
    expect(decoded.metLocationName).toBe("Entfernter Ort");
    expect(decoded.metLevel).toBe(100);
    expect(decoded.originGameId).toBe(12);
    expect((decoded.pid >>> 0) % 25).toBe(3);

    expect(decodeGen4StoredMon(bytes, profile)).toEqual(decoded);
  });

  it("recognizes native Platinum encrypted-zero empty PC slots, refuses overwrite, and restores exact bytes on undo", () => {
    const profile = makeProfile();
    const nativeEmpty = Buffer.from(LIVE_CPUD_EMPTY_PC_SLOT_HEX, "hex");
    expect(isGen4PcSlotEmpty(nativeEmpty)).toBe(true);

    const box = new Uint8Array(GEN4_PC_BOX_BYTES);
    for (let slot = 0; slot < 30; slot++) {
      box.set(nativeEmpty, slot * GEN4_STORED_MON_SIZE);
    }

    const { bytes: mon } = encodeGen4BoxedPokemon({
      input: { speciesId: 445, level: 50 },
      trainer: { otName: "LUCIA", otGender: 1, tid: 100, sid: 200 },
      profile,
      pidSeed: 99,
    });

    expect(findGen4EmptyPcSlot(box)).toBe(0);
    const patch = buildGen4PcSpawnPatch(box, 0, mon);
    const undo = buildUndoPatches(box, patch);
    const firstPatch = patch[0];
    const firstUndo = undo[0];
    if (!firstPatch || !firstUndo) throw new Error("Expected patch");
    box.set(firstPatch.bytes, firstPatch.offset);

    expect(findGen4EmptyPcSlot(box)).toBe(1);
    expect(() => buildGen4PcSpawnPatch(box, 0, mon)).toThrow(/occupied/);

    // Undo restores the EXACT native encrypted-zero bytes
    box.set(firstUndo.bytes, firstUndo.offset);
    expect(Buffer.from(box.subarray(0, GEN4_STORED_MON_SIZE))).toEqual(nativeEmpty);
    expect(findGen4EmptyPcSlot(box)).toBe(0);
  });

  it("edits a real live-captured German Platinum party Ledian (level, stats, moves, heal) and round-trips undo", () => {
    const profile = makeProfile();
    const ledianBytes = Buffer.from(LIVE_CPUD_LEDIAN_HEX, "hex");
    const partyBuf = new Uint8Array(GEN4_PARTY_STRUCT_SIZE);
    const hdr = new DataView(partyBuf.buffer);
    hdr.setUint32(0, 6, true); // capacity
    hdr.setUint32(4, 1, true); // count
    partyBuf.set(ledianBytes, 8);

    const beforeEditable = decodeGen4EditablePartyPokemon(partyBuf, profile, new Set());
    expect(beforeEditable).toHaveLength(1);
    const orig = beforeEditable[0];
    if (!orig) throw new Error("Expected decoded party mon");
    expect(orig.speciesId).toBe(166);
    expect(orig.level).toBe(5);

    const res = patchGen4PartySlot({
      partyBytes: partyBuf,
      edit: {
        slot: 0,
        expectedInstanceKey: orig.instanceKey,
        level: 50,
        heal: true,
        moves: [89, 58, 85],
        heldItemId: 234,
        ivs: { hp: 31, atk: 31, def: 31, spa: 31, spd: 31, spe: 31 },
        evs: { hp: 252, atk: 0, def: 0, spa: 0, spd: 252, spe: 6 },
      },
      profile,
    });

    expect(res.patches).toHaveLength(1);
    expect(res.patches[0]?.offset).toBe(8);
    expect(res.patches[0]?.bytes.length).toBe(GEN4_PARTY_MON_SIZE);

    const undo = buildUndoPatches(partyBuf, res.patches);
    const partyPatch = res.patches[0];
    const partyUndo = undo[0];
    if (!partyPatch || !partyUndo) throw new Error("Expected party patch");
    const updatedBuf = Uint8Array.from(partyBuf);
    updatedBuf.set(partyPatch.bytes, partyPatch.offset);

    const afterDecoded = decodeGen4PartyMon(
      updatedBuf.subarray(8, 8 + GEN4_PARTY_MON_SIZE),
      0,
      profile,
    );
    expect(afterDecoded?.instanceKey).toBe(orig.instanceKey);
    expect(afterDecoded?.level).toBe(50);
    expect(afterDecoded?.hp).toBe(afterDecoded?.maxHp);
    expect(afterDecoded?.statusRaw).toBe(0);
    expect(afterDecoded?.heldItemId).toBe(234);

    const afterEditable = decodeGen4EditablePartyPokemon(updatedBuf, profile, new Set())[0];
    if (!afterEditable) throw new Error("Expected updated party mon");
    expect(afterEditable.exp).toBe(100_000); // Fast growth rate Lv.50 = 4 * 50^3 / 5 = 100,000
    expect(afterEditable.stats.maxHp).toBe(162); // floor((110+31+63)*50/100) + 60 = 162
    expect(afterEditable.moves.map((m) => [m.moveId, m.pp])).toEqual([
      [89, 10],
      [58, 10],
      [85, 15],
      [0, 0],
    ]);

    // Undo restores exact original live RAM bytes
    updatedBuf.set(partyUndo.bytes, partyUndo.offset);
    expect(updatedBuf).toEqual(partyBuf);

    // Rejects edit if slot occupant changed in-game (expectedInstanceKey mismatch)
    expect(() =>
      patchGen4PartySlot({
        partyBytes: partyBuf,
        edit: { slot: 0, expectedInstanceKey: "ffffffff:00000000:std", heal: true },
        profile,
      }),
    ).toThrow(/changed in-game/);
  });

  it("handles in-place plaintext Platinum party tails without false-positive XOR decryption", () => {
    const profile = makeProfile();
    const plainTail = new Uint8Array(GEN4_PARTY_MON_SIZE - GEN4_STORED_MON_SIZE);
    const tailView = new DataView(plainTail.buffer);
    tailView.setUint32(0, 0x08, true); // Poisoned
    plainTail[4] = 50; // Level 50
    tailView.setUint16(6, 53, true); // HP 53
    tailView.setUint16(8, 100, true); // Max HP 100
    tailView.setUint16(10, 82, true); // Atk
    tailView.setUint16(12, 74, true); // Def
    tailView.setUint16(14, 91, true); // Spe
    tailView.setUint16(16, 65, true); // SpA
    tailView.setUint16(18, 70, true); // SpD

    const { bytes: boxed } = encodeGen4BoxedPokemon({
      input: { speciesId: 445, level: 50 },
      trainer: { otName: "LUCIA", otGender: 1, tid: 100, sid: 200 },
      profile,
      pidSeed: 1,
    });
    // Find a PID with the same block shuffle selector where naive XOR of plainTail produces
    // plausible lv/hp/maxHp (the old loose check) while statusRaw has invalid high bits.
    const baseSelector = ((new DataView(boxed.buffer).getUint32(0, true) >>> 13) & 31) % 24;
    let matchingPid = -1;
    for (let base = 0; base < 1_000_000; base++) {
      const pid = (((base & ~0x3e000) | (baseSelector << 13)) >>> 0) + 1;
      if (((pid >>> 13) & 31) % 24 !== baseSelector) continue;
      const dec = gen4Crypt(plainTail, pid);
      const dv = new DataView(dec.buffer);
      const lv = dec[4] ?? 0;
      const hp = dv.getUint16(6, true);
      const maxHp = dv.getUint16(8, true);
      const statusRaw = dv.getUint32(0, true);
      if (
        lv >= 1 &&
        lv <= 100 &&
        maxHp >= 1 &&
        maxHp <= 999 &&
        hp <= maxHp &&
        (statusRaw & ~0xff) !== 0
      ) {
        matchingPid = pid;
        break;
      }
    }
    expect(matchingPid).toBeGreaterThan(0);

    const partyMon = new Uint8Array(GEN4_PARTY_MON_SIZE);
    partyMon.set(boxed, 0);
    new DataView(partyMon.buffer).setUint32(0, matchingPid >>> 0, true);
    new DataView(partyMon.buffer).setUint16(4, 0, true); // flags = 0 (plaintext tail without bit 0)
    partyMon.set(plainTail, GEN4_STORED_MON_SIZE);

    const partyBuf = new Uint8Array(GEN4_PARTY_STRUCT_SIZE);
    const hdr = new DataView(partyBuf.buffer);
    hdr.setUint32(0, 6, true);
    hdr.setUint32(4, 1, true);
    partyBuf.set(partyMon, 8);

    const editable = decodeGen4EditablePartyPokemon(partyBuf, profile, new Set());
    expect(editable).toHaveLength(1);
    expect(editable[0]?.level).toBe(50);
    expect(editable[0]?.stats).toEqual({
      hp: 53,
      maxHp: 100,
      atk: 82,
      def: 74,
      spe: 91,
      spa: 65,
      spd: 70,
    });

    const firstEditable = editable[0];
    if (!firstEditable) throw new Error("Expected editable party mon");

    const healed = patchGen4PartySlot({
      partyBytes: partyBuf,
      edit: { slot: 0, expectedInstanceKey: firstEditable.instanceKey, heal: true },
      profile,
    });
    const healPatch = healed.patches[0];
    if (!healPatch) throw new Error("Expected heal patch");
    const nextParty = Uint8Array.from(partyBuf);
    nextParty.set(healPatch.bytes, healPatch.offset);

    const afterEditable = decodeGen4EditablePartyPokemon(nextParty, profile, new Set())[0];
    expect(afterEditable?.level).toBe(50);
    expect(afterEditable?.statusRaw).toBe(0);
    expect(afterEditable?.stats).toEqual({
      hp: 100,
      maxHp: 100,
      atk: 82,
      def: 74,
      spe: 91,
      spa: 65,
      spd: 70,
    });
  });

  it("ignores unchanged fields on single-field edits so stats/EXP are preserved and Undo summaries stay accurate", () => {
    const profile = makeProfile();
    const ledianBytes = Buffer.from(LIVE_CPUD_LEDIAN_HEX, "hex");
    const partyBuf = new Uint8Array(GEN4_PARTY_STRUCT_SIZE);
    const hdr = new DataView(partyBuf.buffer);
    hdr.setUint32(0, 6, true);
    hdr.setUint32(4, 1, true);
    partyBuf.set(ledianBytes, 8);

    const before = decodeGen4EditablePartyPokemon(partyBuf, profile, new Set())[0];
    if (!before) throw new Error("Expected decoded party mon");

    const origMoves = before.moves.map((m) => m.moveId).filter((id) => id > 0);
    const res = patchGen4PartySlot({
      partyBytes: partyBuf,
      edit: {
        slot: 0,
        expectedInstanceKey: before.instanceKey,
        level: before.level,
        heldItemId: 234,
        moves: origMoves,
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
    const after = decodeGen4EditablePartyPokemon(updated, profile, new Set())[0];
    expect(after?.heldItemId).toBe(234);
    expect(after?.stats).toEqual(before.stats);
    expect(after?.exp).toBe(before.exp);

    const noop = patchGen4PartySlot({
      partyBytes: updated,
      edit: {
        slot: 0,
        expectedInstanceKey: before.instanceKey,
        level: before.level,
        heldItemId: 234,
        moves: origMoves,
        ivs: before.ivs,
        evs: before.evs,
      },
      profile,
    });
    expect(noop.patches).toHaveLength(0);
  });
});
