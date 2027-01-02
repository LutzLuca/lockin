import { describe, expect, it } from "vitest";
import type { GameRomProfile } from "../game-contracts.ts";
import { cryptDsPokemon, DS_BLOCK_POSITIONS, dsPokemonChecksum } from "../nds-pokemon.ts";
import { buildUndoPatches } from "../safe-ram.ts";
import { black2PokemonAdapter } from "./pokemon-codec.ts";
import { IRED_REV0_LAYOUT, IREO_REV0_LAYOUT } from "./black2-profile.ts";
import { decodeGen5Box, decodeGen5Party } from "./pokemon.ts";

const editor = black2PokemonAdapter(IRED_REV0_LAYOUT);
const profile: GameRomProfile = {
  profileId: "ired_rev0",
  gameCode: "IRED",
  revision: 0,
  speciesNames: [],
  moves: [],
  items: [],
  abilities: [],
  locations: [],
  trainerMaxLevels: [],
  speciesPrimaryTypes: [],
  tmHmMoves: [],
  movePps: Array.from({ length: 560 }, (_, i) => (i === 559 ? 5 : 20)),
  speciesBaseStats: Array.from({ length: 651 }, (_, i) =>
    i === 650 ? [100, 100, 90, 90, 80, 70] : [60, 60, 60, 60, 60, 60],
  ),
  speciesGrowthRates: Array.from({ length: 650 }, () => 5),
  speciesAbilities: Array.from({ length: 650 }, () => [12, 164]),
  speciesGenderRatios: Array.from({ length: 650 }, () => 255),
  speciesBaseFriendship: [],
  resolveFormPersonalIndex: (id, form) => (form === 1 ? 650 : id),
};

const trainer = { otName: "Lütz", tid: 123, sid: 456, otGender: 1 } as const;
function spawn() {
  return editor.encodeBoxedSpawn({
    profile,
    trainer,
    input: {
      speciesId: 649,
      level: 50,
      nickname: "Grün♀",
      shiny: true,
      natureId: 3,
      abilitySlot: 1,
      moves: [559, 33],
      heldItemId: 116,
    },
  });
}

function partyFixture(egg = false) {
  // Selector one. Adamant nature is independent of PID % 25.
  const pid = 0x2001;
  const plain = Buffer.alloc(128);
  plain.writeUInt16LE(646, 0);
  plain.writeUInt16LE(33, 32);
  plain[40] = 3;
  plain[44] = 2;
  if (egg) plain.writeUInt32LE(0x40000000, 48);
  plain[56] = 1 << 3;
  plain[57] = 3;
  plain[58] = 1; // Hidden ability flag.
  plain[92] = 10;
  const tail = Buffer.alloc(84);
  tail[0] = 4;
  tail[4] = 10;
  tail[6] = 0;
  tail[8] = 30;
  tail[83] = 7;
  const party = Buffer.alloc(0x534);
  party.writeUInt32LE(6);
  party.writeUInt32LE(1, 4);
  party.writeUInt32LE(pid, 8);
  const checksum = dsPokemonChecksum(plain);
  party.writeUInt16LE(checksum, 14);
  party.set(cryptDsPokemon(plain, checksum), 16);
  party.set(cryptDsPokemon(tail, pid), 144);
  return party;
}

describe("Black 2 Pokémon editor", () => {
  it("uses the English egg name in the editor even without ROM metadata", () => {
    const english = black2PokemonAdapter(IREO_REV0_LAYOUT);
    expect(
      english.decodeEditableParty(partyFixture(true), null, null, new Set())[0]?.displayName,
    ).toBe("Egg");
  });

  it.each([IRED_REV0_LAYOUT, IREO_REV0_LAYOUT])(
    "writes $gameCode language in the encrypted PK5 growth block",
    (layout) => {
      const { bytes, decoded } = black2PokemonAdapter(layout).encodeBoxedSpawn({
        profile: { ...profile, profileId: layout.profileId, gameCode: layout.gameCode },
        trainer,
        input: { speciesId: 495, level: 5 },
      });
      const positions = DS_BLOCK_POSITIONS[((decoded.pid >>> 13) & 31) % 24];
      if (!positions) throw new Error("Missing block permutation");
      const raw = Buffer.from(bytes);
      const body = cryptDsPokemon(raw.subarray(8), raw.readUInt16LE(6));
      expect(body[positions[0] * 32 + 15]).toBe(layout.gameCode === "IREO" ? 2 : 5);
      expect(decoded.originGameId).toBe(23);
    },
  );

  it("uses the current trainer, PK5 ability bit and stored nature for a shiny PC spawn", () => {
    const data = Buffer.alloc(32);
    data.write("Lütz\uFFFF", "utf16le");
    data.writeUInt16LE(123, 16);
    data.writeUInt16LE(456, 18);
    data[29] = 1;
    expect(editor.decodeTrainerInfo(data)).toEqual(trainer);
    const { bytes, decoded } = spawn();
    expect(decoded).toMatchObject({
      speciesId: 649,
      nickname: "Grün♀",
      isShiny: true,
      isNicknamed: true,
      abilityId: 164,
      heldItemId: 116,
      gender: "genderless",
      originGameId: 23,
      metLevel: 50,
      metLocationId: 30008,
      otId: (456 << 16) | 123,
    });
    expect((decoded.pid >>> 16) & 1).toBe(1);
    const positions = DS_BLOCK_POSITIONS[((decoded.pid >>> 13) & 31) % 24];
    if (!positions) throw new Error("Missing block permutation");
    const raw = Buffer.from(bytes);
    const body = Buffer.from(cryptDsPokemon(raw.subarray(8), raw.readUInt16LE(6)));
    expect(body[positions[1] * 32 + 25]).toBe(3);
    expect(body[positions[1] * 32 + 8]).toBe(5);
    expect(body[positions[3] * 32 + 28]).toBe(50 | 128);
    expect(body.readUInt32LE(positions[0] * 32 + 8)).toBe(156250);
  });

  it("spawns into the last unlocked slot, rejects overwrite and restores native empty bytes", () => {
    const box = Buffer.alloc(4080);
    box.set(cryptDsPokemon(new Uint8Array(128), 0), 29 * 136 + 8);
    const before = Buffer.from(box);
    expect(editor.findEmptyPcSlot(box, 29)).toBe(29);
    const patches = editor.buildPcSpawnPatch(box, 29, spawn().bytes);
    const undo = buildUndoPatches(box, patches);
    for (const patch of patches) box.set(patch.bytes, patch.offset);
    expect(decodeGen5Box(box, 23, "BOX 24", profile)?.[0]).toMatchObject({
      slot: 29,
      speciesId: 649,
    });
    expect(editor.findEmptyPcSlot(box, 29)).toBeNull();
    expect(() => editor.buildPcSpawnPatch(box, 29, spawn().bytes)).toThrow(/occupied/);
    for (const patch of undo) box.set(patch.bytes, patch.offset);
    expect(box.equals(before)).toBe(true);
    expect([8, 16, 24, 25, null].map((n) => editor.availableBoxCount?.(n))).toEqual([
      8, 16, 24, 0, 0,
    ]);
  });

  it("recalculates form stats from the stored nature and preserves fainting, PP Ups and opaque data", () => {
    const party = partyFixture();
    const read = () => editor.decodeEditableParty(party, null, profile, new Set())[0];
    const mon = read();
    if (!mon) throw new Error("Missing party Pokémon");
    expect(mon.natureId).toBe(3);
    const edit = { slot: 0, expectedInstanceKey: mon.instanceKey };
    const before = Buffer.from(party);
    const { patches } = editor.patchPartySlot({
      auxCount: null,
      partyBytes: party,
      profile,
      edit: {
        ...edit,
        level: 50,
        moves: [559, 33],
        heldItemId: 591,
        ivs: { hp: 31, atk: 31, def: 31, spa: 31, spd: 31, spe: 31 },
        evs: { hp: 252, atk: 252, def: 4, spa: 0, spd: 0, spe: 0 },
      },
    });
    expect(party.equals(before)).toBe(true);
    expect(patches[0]?.offset).toBe(8);
    expect(patches[0]?.bytes.length).toBe(220);
    const undo = buildUndoPatches(party, patches);
    for (const patch of patches) party.set(patch.bytes, patch.offset);
    expect(read()).toMatchObject({
      level: 50,
      exp: 156250,
      heldItemId: 591,
      stats: { hp: 0, maxHp: 207, atk: 167 },
      statusConditions: ["burn"],
    });
    expect(read()?.moves.slice(0, 2)).toMatchObject([
      { moveId: 559, pp: 5 },
      { moveId: 33, pp: 3, ppUps: 2 },
    ]);
    expect(cryptDsPokemon(party.subarray(16, 144), party.readUInt16LE(14))[58]).toBe(1);
    expect(cryptDsPokemon(party.subarray(144, 228), party.readUInt32LE(8))[83]).toBe(7);
    const healed = editor.patchPartySlot({
      auxCount: null,
      partyBytes: party,
      profile,
      edit: { ...edit, heal: true },
    });
    for (const patch of healed.patches) party.set(patch.bytes, patch.offset);
    expect(read()?.moves[1]?.pp).toBe(28);
    expect(decodeGen5Party(party, profile)?.[0]).toMatchObject({ hp: 207, statusRaw: 0 });
    for (const patch of undo) party.set(patch.bytes, patch.offset);
    expect(party.equals(before)).toBe(true);
  });

  it("refuses stale, damaged or temporarily decrypted party slots", () => {
    const partyBytes = partyFixture();
    const mon = decodeGen5Party(partyBytes, profile)?.[0];
    if (!mon) throw new Error("Missing party Pokémon");
    const apply = (expectedInstanceKey: string) =>
      editor.patchPartySlot({
        auxCount: null,
        partyBytes,
        profile,
        edit: { slot: 0, expectedInstanceKey, heal: true },
      });
    expect(() => apply("old")).toThrow(/changed/);
    partyBytes[12] = 1;
    partyBytes.set(cryptDsPokemon(partyBytes.subarray(144, 228), mon.pid), 144);
    expect(() => apply(mon.instanceKey)).toThrow(/decrypted/);
    partyBytes.writeUInt16LE(partyBytes.readUInt16LE(14) ^ 1, 14);
    expect(() => apply(mon.instanceKey)).toThrow(/decoded/);
  });
});
