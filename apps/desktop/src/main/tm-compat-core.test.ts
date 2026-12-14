import { describe, expect, it } from "vitest";
import { GEN3_VANILLA_LEARNSETS } from "./gen3/vanilla-learnsets.ts";
import { GEN4_VANILLA_LEARNSETS } from "./gen4/vanilla-learnsets.ts";
import {
  computeTmHmBitmaskBytes,
  decodeVanillaLearnsetSets,
  propagatePreEvolutionLearnsets,
  readBit,
} from "./tm-compat-core.ts";

describe("tm-compat-core", () => {
  it("propagates pre-evolution moves transitively downward without sibling bleed or cycle hangs", () => {
    const base = new Map<number, ReadonlySet<number>>([
      [133, new Set([226])], // Eevee: Baton Pass
      [134, new Set([57])], // Vaporeon: Surf
      [135, new Set([85])], // Jolteon: Thunderbolt
      [172, new Set([344])], // Pichu: Volt Tackle
      [25, new Set([85])], // Pikachu: Thunderbolt
      [26, new Set([411])], // Raichu: Focus Blast
      [900, new Set([1])],
      [901, new Set([2])],
    ]);
    const preEvo = new Map<number, number>([
      [134, 133],
      [135, 133],
      [25, 172],
      [26, 25],
      [900, 901],
      [901, 900],
    ]);

    const resolved = propagatePreEvolutionLearnsets(base, preEvo);
    expect([...(resolved.get(134) ?? [])].toSorted((a, b) => a - b)).toEqual([57, 226]);
    expect([...(resolved.get(135) ?? [])].toSorted((a, b) => a - b)).toEqual([85, 226]);
    expect(resolved.get(135)?.has(57)).toBe(false);
    expect(resolved.get(133)?.has(57)).toBe(false);
    expect([...(resolved.get(26) ?? [])].toSorted((a, b) => a - b)).toEqual([85, 344, 411]);
    expect(resolved.get(900)?.has(1)).toBe(true);
    expect(resolved.get(901)?.has(2)).toBe(true);
  });

  it("handles shared TM50/HM01 and TM92/HM01 byte boundaries, HM toggling, universal learners, and trailing padding", () => {
    // Gen 3 boundary: 50 TMs (bits 0..49) + 8 HMs (bits 50..57) + 6 padding bits (58..63).
    // Bit 49 (TM50) and bit 50 (HM01) share byte 6.
    const existingFr = Uint8Array.from([
      0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0b1010_0000, 0b1100_0000,
    ]);
    const vanillaFr = Uint8Array.from([0, 0, 0, 0, 0, 0, 0b0000_0100, 0]); // Only HM01 (bit 50)
    const tmMovesFr = Array.from({ length: 50 }, (_, i) => i + 1);
    tmMovesFr[49] = 85; // TM50 = Thunderbolt

    const resFull = computeTmHmBitmaskBytes({
      existingBytes: existingFr,
      vanillaBytes: vanillaFr,
      tmCount: 50,
      hmCount: 8,
      randomizedTmMoves: tmMovesFr,
      vanillaMoves: new Set([85]),
      isUniversalTmLearner: false,
      fullHMCompat: true,
    });
    expect(resFull.tmBitsSet).toBe(1);
    expect(readBit(resFull.bytes, 48)).toBe(false);
    expect(readBit(resFull.bytes, 49)).toBe(true); // TM50
    for (let hm = 0; hm < 8; hm++) {
      expect(readBit(resFull.bytes, 50 + hm)).toBe(true);
    }
    // Padding bits 58..63 preserved verbatim (from existingFr byte 7 = 0b1100_0000 -> bits 62,63 = 1).
    expect((resFull.bytes[7] ?? 0) & 0xfc).toBe(0b1100_0000);

    const resVanillaHm = computeTmHmBitmaskBytes({
      existingBytes: existingFr,
      vanillaBytes: vanillaFr,
      tmCount: 50,
      hmCount: 8,
      randomizedTmMoves: tmMovesFr,
      vanillaMoves: new Set([10]),
      randomizedLevelUpMoves: new Set([85]),
      isUniversalTmLearner: false,
      fullHMCompat: false,
    });
    expect(readBit(resVanillaHm.bytes, 49)).toBe(true); // via randomizedLevelUpMoves sanity
    expect(readBit(resVanillaHm.bytes, 50)).toBe(true); // HM01 restored from vanillaFr
    expect(readBit(resVanillaHm.bytes, 51)).toBe(false); // HM02 restored as 0

    // Gen 4 boundary: 92 TMs (bits 0..91) + 8 HMs (bits 92..99) + 28 padding bits (100..127).
    // Bit 91 (TM92) and bit 92 (HM01) share byte 11.
    const existingPt = new Uint8Array(16);
    existingPt[12] = 0b1010_0000; // padding bits 101 & 103
    existingPt[15] = 0x5a;
    const vanillaPt = new Uint8Array(16);
    const tmMovesPt = Array.from({ length: 92 }, (_, i) => i + 1);

    const resMew = computeTmHmBitmaskBytes({
      existingBytes: existingPt,
      vanillaBytes: vanillaPt,
      tmCount: 92,
      hmCount: 8,
      randomizedTmMoves: tmMovesPt,
      vanillaMoves: new Set(),
      isUniversalTmLearner: true,
      fullHMCompat: true,
    });
    expect(resMew.tmBitsSet).toBe(92);
    for (let bit = 0; bit < 100; bit++) {
      expect(readBit(resMew.bytes, bit)).toBe(true);
    }
    expect((resMew.bytes[12] ?? 0) & 0xf0).toBe(0b1010_0000);
    expect(resMew.bytes[15]).toBe(0x5a);
  });

  it("verifies Gen 3 and Gen 4 vanilla learnset datasets cover PokeWiki special cases accurately", () => {
    const g3 = decodeVanillaLearnsetSets(GEN3_VANILLA_LEARNSETS);
    const g4 = decodeVanillaLearnsetSets(GEN4_VANILLA_LEARNSETS);

    // Transform (144) only on Ditto (132) & Mew (151).
    for (const table of [g3, g4]) {
      const transformLearners = [...table.entries()]
        .filter(([, moves]) => moves.has(144))
        .map(([id]) => id)
        .toSorted((a, b) => a - b);
      expect(transformLearners).toEqual([132, 151]);
      expect([...(table.get(132) ?? [])]).toEqual([144]); // Ditto
      expect([...(table.get(201) ?? [])]).toEqual([237]); // Unown -> Hidden Power
      expect([...(table.get(235) ?? [])]).toEqual([166]); // Smeargle -> Sketch
    }

    // Mew is a universal TM learner in both generations.
    expect(GEN3_VANILLA_LEARNSETS.universalTmSpecies).toContain(151);
    expect(GEN4_VANILLA_LEARNSETS.universalTmSpecies).toContain(151);

    // Pre-evolution inheritance (Egg, Level-up, Light Ball Egg) and branching sibling isolation.
    expect(g3.get(6)?.has(349)).toBe(true); // Charizard inherits Dragon Dance from Charmander
    expect(g3.get(6)?.has(307)).toBe(true); // Charizard Blast Burn tutor
    expect(g3.get(286)?.has(147)).toBe(true); // Breloom inherits Spore from Shroomish
    expect(g3.get(26)?.has(344)).toBe(true); // Raichu inherits Volt Tackle from Pichu
    expect(g3.get(134)?.has(57)).toBe(true); // Vaporeon Surf
    expect(g3.get(135)?.has(57)).toBe(false); // Jolteon does not inherit Vaporeon's Surf

    // Shedinja inherits Nincada + Ninjask evolution-level moves (Swords Dance 14, Baton Pass 226).
    expect(g3.get(292)?.has(14)).toBe(true);
    expect(g3.get(292)?.has(226)).toBe(true);
    expect(g4.get(292)?.has(14)).toBe(true);
    expect(g4.get(292)?.has(226)).toBe(true);

    // Gen 4 Draco Meteor (434): Dragon-types (including secondary Dragon) + Giratina Origin + Arceus.
    expect(g4.get(149)?.has(434)).toBe(true); // Dragonite
    expect(g4.get(230)?.has(434)).toBe(true); // Kingdra (secondary Dragon)
    expect(g4.get(445)?.has(434)).toBe(true); // Garchomp
    expect(g4.get(501)?.has(434)).toBe(true); // Giratina Origin
    expect(g4.get(493)?.has(434)).toBe(true); // Arceus
    expect(g4.get(6)?.has(434)).toBe(false); // Charizard is Fire/Flying

    // Gen 4 Starter ultimates include Gen 1-4 fully evolved starters.
    expect(g4.get(389)?.has(338)).toBe(true); // Torterra Frenzy Plant
    expect(g4.get(392)?.has(307)).toBe(true); // Infernape Blast Burn
    expect(g4.get(395)?.has(308)).toBe(true); // Empoleon Hydro Cannon

    // Gen 4 Rotom appliance forms get only their own signature move.
    expect(g4.get(503)?.has(315)).toBe(true); // Heat: Overheat
    expect(g4.get(503)?.has(56)).toBe(false);
    expect(g4.get(504)?.has(56)).toBe(true); // Wash: Hydro Pump
    expect(g4.get(504)?.has(315)).toBe(false);
    expect(g4.get(505)?.has(59)).toBe(true); // Frost: Blizzard
    expect(g4.get(506)?.has(403)).toBe(true); // Fan: Air Slash
    expect(g4.get(507)?.has(437)).toBe(true); // Mow: Leaf Storm

    // Wormadam alt forms inherit Burmy moves (Protect 182).
    expect(g4.get(499)?.has(182)).toBe(true);
    expect(g4.get(500)?.has(182)).toBe(true);
  });
});
