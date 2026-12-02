import { describe, expect, it } from "vitest";
import {
  calculateMoveMaxPp,
  calculatePokemonStats,
  expForLevel,
  expForLevelGen3,
  generatePokemonPid,
  getNatureIdFromPid,
  getNatureInfo,
  levelForExp,
  validateEvSpread,
  validateIvSpread,
} from "./pokemon-math.ts";

describe("pokemon-math EXP curves, stat calculation, PP, and PID generation", () => {
  it("matches Gen III/IV experience curves across all 6 growth rates", () => {
    for (let rate = 0; rate <= 5; rate++) {
      expect(expForLevel(rate, 1)).toBe(0);
      expect(expForLevelGen3(rate, 1)).toBe(1);
      expect(expForLevelGen3(rate, 2)).toBe(expForLevel(rate, 2));
    }
    // Level 100 exact endpoints for all 6 curves:
    expect(expForLevel(0, 100)).toBe(1_000_000); // Medium Fast
    expect(expForLevel(1, 100)).toBe(600_000); // Erratic
    expect(expForLevel(2, 100)).toBe(1_640_000); // Fluctuating
    expect(expForLevel(3, 100)).toBe(1_059_860); // Medium Slow
    expect(expForLevel(4, 100)).toBe(800_000); // Fast
    expect(expForLevel(5, 100)).toBe(1_250_000); // Slow

    // Spot-check intermediate levels (including Erratic & Fluctuating piecewise segments):
    expect(expForLevel(3, 5)).toBe(135);
    expect(expForLevel(3, 50)).toBe(117_360);
    expect(expForLevel(1, 50)).toBe(125_000);
    expect(expForLevel(1, 68)).toBe(257_834);
    expect(expForLevel(1, 69)).toBe(267_406);
    expect(expForLevel(2, 15)).toBe(1_957);
    expect(expForLevel(2, 36)).toBe(46_656);

    for (let rate = 0; rate <= 5; rate++) {
      for (const lv of [1, 2, 5, 15, 36, 50, 68, 98, 100]) {
        expect(levelForExp(rate, expForLevel(rate, lv))).toBe(lv);
      }
    }
  });

  it("calculates exact Gen III/IV battle stats including natures and Shedinja 1 HP", () => {
    // Garchomp Lv.100, Adamant (+Atk / -SpA = nature 3), 31 all IVs, 252 Atk / 252 Spe / 6 HP
    // Base stats: HP 108, Atk 130, Def 95, SpA 80, SpD 85, Spe 102
    const garchomp = calculatePokemonStats({
      speciesId: 445,
      baseStats: [108, 130, 95, 80, 85, 102],
      ivs: { hp: 31, atk: 31, def: 31, spa: 31, spd: 31, spe: 31 },
      evs: { hp: 6, atk: 252, def: 0, spa: 0, spd: 0, spe: 252 },
      level: 100,
      natureId: 3,
    });
    expect(garchomp).toEqual({
      maxHp: 358,
      atk: 394,
      def: 226,
      spa: 176,
      spd: 206,
      spe: 303,
    });

    // Shedinja always has 1 Max HP regardless of level/IVs/EVs.
    const shedinja = calculatePokemonStats({
      speciesId: 292,
      baseStats: [1, 90, 45, 30, 30, 40],
      ivs: { hp: 31, atk: 31, def: 31, spa: 31, spd: 31, spe: 31 },
      evs: { hp: 252, atk: 252, def: 0, spa: 0, spd: 0, spe: 0 },
      level: 100,
      natureId: 0,
    });
    expect(shedinja.maxHp).toBe(1);
    expect(shedinja.atk).toBe(279);
  });

  it("computes move max PP with PP Ups and validates IV/EV spreads", () => {
    expect(calculateMoveMaxPp(10, 0)).toBe(10);
    expect(calculateMoveMaxPp(10, 3)).toBe(16);
    expect(calculateMoveMaxPp(5, 3)).toBe(8);
    expect(calculateMoveMaxPp(1, 3)).toBe(1);

    expect(() => validateIvSpread({ hp: 32, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 })).toThrow(
      /IV/,
    );
    expect(() => validateEvSpread({ hp: 252, atk: 252, def: 8, spa: 0, spd: 0, spe: 0 })).toThrow(
      /510/,
    );
    expect(() =>
      validateEvSpread({ hp: 252, atk: 252, def: 6, spa: 0, spd: 0, spe: 0 }),
    ).not.toThrow();
  });

  it("generates PIDs matching exact nature, shiny flag, and ability slot parity", () => {
    const tid = 12345;
    const sid = 54321;
    for (const natureId of [0, 3, 10, 13, 15, 24]) {
      for (const shiny of [false, true]) {
        for (const abilitySlot of [0, 1] as const) {
          const pid = generatePokemonPid({
            tid,
            sid,
            natureId,
            shiny,
            abilitySlot,
            seed: 0x1357 + natureId * 17,
          });
          expect(getNatureIdFromPid(pid)).toBe(natureId);
          expect(pid & 1).toBe(abilitySlot);
          const xorVal = (tid ^ sid ^ (pid & 0xffff) ^ ((pid >>> 16) & 0xffff)) & 0xffff;
          expect(xorVal < 8).toBe(shiny);
        }
      }
    }
    expect(getNatureInfo(3).name).toBe("Adamant");
    expect(getNatureInfo(13).label).toContain("+Spe / -SpA");
  });
});
