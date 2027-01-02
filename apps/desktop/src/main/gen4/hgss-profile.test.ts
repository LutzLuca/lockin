import {
  HGSS_PROFILE_IDS,
  MEMORY_PROFILE_META,
  resolveLiveLevelCapView,
  type HgssProfileId,
} from "@lockin/domain";
import { describe, expect, it } from "vitest";
import {
  getGameBossMilestones,
  getSessionCapabilities,
  isE4GauntletActive,
  PROFILE_REGISTRY,
} from "../game-profile.ts";
import { buildNarc } from "../nds-test-fixtures.ts";
import { parseNitroFiles, parseNarcMembers } from "../nds.ts";
import { decodeDsBattleStyle, patchDsBattleStyle } from "../nds-options.ts";
import { decodeDsRepelSteps, encodeDsRepelStepsPatch } from "../nds-repel.ts";
import { readBit } from "../tm-compat-core.ts";
import { deriveHgssRomProfile } from "./hgss-profile.ts";
import { HGSS_BAG } from "./items.ts";
import { gen4PokemonAdapter } from "./pokemon-codec.ts";
import { GEN4_BLOCK_POSITIONS, gen4Crypt, decodeGen4StoredMon } from "./decoder.ts";

function bank(count: number, code: number) {
  const data = Buffer.alloc(4 + count * 12);
  data.writeUInt16LE(count);
  for (let i = 0; i < count; i++) {
    const offset = 4 + count * 8 + i * 4;
    data.writeUInt32LE(offset, 4 + i * 8);
    data.writeUInt32LE(2, 8 + i * 8);
    const seed = (i + 1) * 596947;
    data.writeUInt16LE((code ^ seed) & 65535, offset);
    data.writeUInt16LE((65535 ^ (seed + 18749)) & 65535, offset + 2);
  }
  return data;
}

const narc = (count: number, data: Buffer) => buildNarc(Array.from({ length: count }, () => data));
const wild = (species: number) => {
  const entry = Buffer.alloc(196);
  entry.writeUInt16LE(species, 20);
  return narc(1, entry);
};

function fixture(id: HgssProfileId) {
  const code = MEMORY_PROFILE_META[id].gameCode;
  const de = code.endsWith("D");
  const arm = Buffer.alloc(0x110000);
  const maps = de ? 0xf6b94 : 0xf6be0;
  arm.writeUInt32LE(de ? 0x021d2208 : 0x021d2228, 0x2729c);
  arm.writeUInt32LE(de ? 0x021d4138 : 0x021d4158, 0x3dea0);
  arm.writeUInt32LE(de ? 0x020fa438 : 0x020fa484, 0x3e3d0);
  [0x0203e3a9, 0x0203e3ad, 0x0203e3c1, 12].forEach((word, i) =>
    arm.writeUInt32LE(word, (de ? 0xfa438 : 0xfa484) + i * 4),
  );
  arm.writeUInt32LE(0x02000000 + maps, 0x3b2a8);
  arm.writeUInt32LE(0x02100004, 0x78020);
  arm.set([30, 0, 50, 0], 0x100000);
  const moves = [...Array.from({ length: 92 }, () => 144), 15, 19, 57, 70, 250, 249, 127, 431];
  moves.forEach((move, i) => arm.writeUInt16LE(move, 0x100004 + i * 2));
  arm[maps + 33 * 24 + 18] = 177;
  arm[maps + 34 * 24] = 255;
  const messages = Array.from({ length: 751 }, () => Buffer.alloc(0));
  for (const index of [222, 237, 279, 280, 281, 720, 729, 730, 750])
    messages[index] = bank(738, de ? 0x12e : 0x12f);
  const trainer = Buffer.alloc(20);
  trainer[3] = 1;
  const files = new Map([
    ["a/0/0/2", narc(508, Buffer.alloc(44))],
    ["a/0/1/1", narc(471, Buffer.alloc(16))],
    ["a/0/2/7", buildNarc(messages)],
    ["a/0/3/3", narc(508, Buffer.from([33, 0, 255, 255]))],
    ["a/0/5/5", narc(738, trainer)],
    ["a/0/5/6", narc(738, Buffer.from([0, 0, 73, 0, 1, 0, 0, 0]))],
    ["a/0/7/4", narc(2, Buffer.alloc(494 * 4))],
    ["a/0/3/7", wild(10)],
    ["a/1/3/6", wild(13)],
    ["a/2/5/2", narc(540, Buffer.alloc(4))],
    ["data/mushi/mushi_encount.bin", Buffer.alloc(320)],
    ["fielddata/maptable/mapname.bin", Buffer.alloc(540 * 16)],
  ]);
  // A single directory of full path names keeps this fixture independent of file IDs.
  const fnt = Buffer.concat([
    Buffer.alloc(8),
    ...[...files.keys()].map((path) => Buffer.from(String.fromCharCode(path.length) + path)),
    Buffer.alloc(1),
  ]);
  fnt.writeUInt32LE(8);
  const fat = Buffer.alloc(files.size * 8);
  const header = Buffer.alloc(512);
  header.write(code, 12);
  const fntStart = 512 + arm.length;
  const fatStart = fntStart + fnt.length;
  header.writeUInt32LE(512, 32);
  header.writeUInt32LE(0x02000000, 40);
  header.writeUInt32LE(arm.length, 44);
  header.writeUInt32LE(fntStart, 64);
  header.writeUInt32LE(fnt.length, 68);
  header.writeUInt32LE(fatStart, 72);
  header.writeUInt32LE(fat.length, 76);
  let offset = fatStart + fat.length;
  for (const [i, data] of [...files.values()].entries()) {
    fat.writeUInt32LE(offset, i * 8);
    offset += data.length;
    fat.writeUInt32LE(offset, i * 8 + 4);
  }
  return Buffer.concat([header, arm, fnt, fat, ...files.values()]);
}

describe.each(HGSS_PROFILE_IDS)("%s", (id) => {
  it("extracts build-specific encounters, maps, text and trainer levels", () => {
    const rom = fixture(id);
    const profile = deriveHgssRomProfile(rom, id);
    expect(profile.mapSections[33]).toBe(177);
    expect(profile.wildSpeciesByMap[33]).toEqual([id.startsWith("ipk") ? 10 : 13]);
    expect(profile.wildSpeciesByMap[34]).toEqual([]);
    expect(profile.tmHmMoves[96]).toBe(250);
    expect(profile.speciesNames[152]).toBe(id.includes("d_") ? "D" : "E");
    expect(getGameBossMilestones(id, profile).find((m) => m.id === "hgss_red")?.aceLevel).toBe(73);
    rom[30] = 10;
    expect(() => deriveHgssRomProfile(rom, id)).toThrow(/rev 0/);
    rom[30] = 0;
    rom[512 + 0x2729c] = 0;
    expect(() => deriveHgssRomProfile(rom, id)).toThrow(/layout/);
  });
  it("patches randomized machines in place within a copy and rejects a Platinum HM suffix", () => {
    const baseRom = fixture(id);
    const randomizedRom = Buffer.from(baseRom);
    const patch = () =>
      PROFILE_REGISTRY[id].romPatcher?.patchAttackBasedTmCompat({
        baseRom,
        randomizedRom,
        options: { fullHMCompat: true, includeRandomizedLevelUpSanity: true },
      });
    const result = patch();
    expect(result?.stats).toMatchObject({ speciesPatched: 505, tmCount: 92, hmCount: 8 });
    if (!result) throw new Error("Missing HGSS patcher");
    const personal = parseNitroFiles(result.patchedRom).get("a/0/0/2");
    if (!personal) throw new Error("Missing personal data");
    const mons = parseNarcMembers(personal);
    expect(readBit(mons[132]?.subarray(28) ?? Buffer.alloc(0), 0)).toBe(true);
    expect(readBit(mons[507]?.subarray(28) ?? Buffer.alloc(0), 96)).toBe(true);
    expect(mons[494]?.every((x) => x === 0)).toBe(true);
    expect(randomizedRom.equals(baseRom)).toBe(true);
    randomizedRom.writeUInt16LE(432, 512 + 0x100004 + 96 * 2);
    expect(patch).toThrow(/TM\/HM/);
  });
  it("keeps live editing disabled but round trips PK4 origin and rejects torn records", () => {
    expect(getSessionCapabilities(id)).toEqual({
      catchOdds: true,
      bagEditor: false,
      pokemonEditor: false,
      autoBattleStyle: false,
      steadyRepel: false,
    });
    const adapter = gen4PokemonAdapter(id);
    const profile = deriveHgssRomProfile(fixture(id), id);
    const mon = adapter.encodeBoxedSpawn({
      input: { speciesId: 152, level: 5, heldItemId: 492 },
      trainer: { otName: "ASH", otGender: 0, tid: 2, sid: 3 },
      profile,
    });
    expect(mon.decoded).toMatchObject({
      originGameId: id.startsWith("ipk") ? 7 : 8,
      heldItemId: 492,
    });
    const header = Buffer.from(mon.bytes);
    const order = GEN4_BLOCK_POSITIONS[((header.readUInt32LE(0) >>> 13) & 31) % 24];
    if (!order) throw new Error("Missing PK4 block order");
    const plain = gen4Crypt(mon.bytes.subarray(8), header.readUInt16LE(6));
    expect(plain[order[0] * 32 + 15]).toBe(MEMORY_PROFILE_META[id].gameCode.endsWith("E") ? 2 : 5);
    expect(plain[order[3] * 32 + 30]).toBe(4);
    mon.bytes[9] = (mon.bytes[9] ?? 0) ^ 1;
    expect(decodeGen4StoredMon(mon.bytes, profile)).toBeNull();
  });
});

it("packs 101 machine slots and 24 ball slots without touching Mail or registered IDs", () => {
  const bag = Buffer.alloc(0x79c);
  bag.writeUInt32LE(1234, 0x798);
  bag.fill(0x55, 0x4f0, 0x520);
  const patches = HGSS_BAG.adapter.computeBytePatches(bag, [
    { itemId: 492, quantity: 8 },
    { itemId: 498, quantity: 2 },
    { itemId: 424, quantity: 1 },
    { itemId: 328, quantity: 5 },
    { itemId: 50, quantity: 999 },
  ]);
  for (const patch of patches) bag.set(patch.bytes, patch.offset);
  expect(patches.find((p) => p.offset === 0x35c)?.bytes.length).toBe(404);
  expect(patches.find((p) => p.offset === 0x6c0)?.bytes.length).toBe(96);
  expect(bag.readUInt16LE(0x35c)).toBe(328);
  expect(bag.readUInt16LE(0x360)).toBe(424);
  expect(bag.readUInt16LE(0x520)).toBe(50);
  expect(bag.subarray(0x4f0, 0x520).every((b) => b === 0x55)).toBe(true);
  expect(bag.readUInt32LE(0x798)).toBe(1234);
  expect(HGSS_BAG.readItemQuantity(bag, 498)).toBe(2);
  for (const itemId of [485, 499, 500])
    expect(() => HGSS_BAG.adapter.computeBytePatches(bag, [{ itemId, quantity: 1 }])).toThrow();
  expect(decodeDsBattleStyle(Buffer.from([0x41, 0]))).toBe("set");
  expect(patchDsBattleStyle(Buffer.from([0x41, 0xff]), "shift").rawU16).toBe(0xff01);
  expect(decodeDsRepelSteps(encodeDsRepelStepsPatch(250).bytes)).toBe(250);
});

it("advances from Johto through the first League and out-of-order Kanto gyms to Red", () => {
  const milestones = getGameBossMilestones("ipkd_rev0");
  const cap = (badges: number, bossProgressMask: number) =>
    resolveLiveLevelCapView({
      milestones,
      progress: { badges, bossProgressMask },
      override: null,
      rule: { kind: "flat", offset: 0 },
      ruleSource: "local",
      party: [],
      inBattle: false,
    });
  expect(cap(0, 0).capLevel).toBe(13);
  expect(cap(3, 0).milestoneId).toBe("hgss_azalea");
  expect(cap(255, 480).capLevel).toBe(42);
  expect(isE4GauntletActive("ipge_rev0", 481)).toBe(true);
  expect(cap(255, 495).capLevel).toBe(50);
  expect(isE4GauntletActive("ipke_rev0", 511)).toBe(false);
  expect(cap(0x80ff, 511)).toMatchObject({ capLevel: 60, clampedFromPriorBoss: true });
  expect(cap(65535, 511)).toMatchObject({ milestoneId: "hgss_red", capLevel: 88 });
  expect(cap(65535, 1535).allMilestonesCleared).toBe(true);
});
