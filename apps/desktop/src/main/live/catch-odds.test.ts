import { describe, expect, it } from "vitest";
import { throwProbability } from "./catch-odds.ts";

const chance = (status: number) => throwProbability(45, 10, 20, 100, status);

describe("Gen III/IV capture checks", () => {
  it("truncates the ball and HP divisions separately and checks all four shakes", () => {
    expect(throwProbability(45, 10, 20, 100, 0)).toBeCloseTo(0.16775552, 7);
    expect(throwProbability(45, 20, 20, 100, 0)).toBeCloseTo(0.33695, 5);
    expect(throwProbability(45, 22, 20, 100, 0)).toBe(throwProbability(45, 20, 20, 100, 0));
    expect(throwProbability(45, 23, 20, 100, 0)).toBeCloseTo(0.40958, 5);
    expect(throwProbability(3, 13, 1, 100, 0)).toBe(throwProbability(3, 10, 1, 100, 0));
  });
  it("uses the primary status bits and distinguishes a guarantee from a near guarantee", () => {
    for (const status of [1, 7, 32])
      expect(chance(status)).toBe(throwProbability(90, 10, 20, 100, 0));
    for (const status of [8, 16, 64, 128, 0x480])
      expect(chance(status)).toBe(throwProbability(45, 15, 20, 100, 0));
    expect(throwProbability(255, 30, 100, 100, 0)).toBe(1);
    expect(throwProbability(254, 30, 100, 100, 0)).toBe((65535 / 65536) ** 4);
  });
});
