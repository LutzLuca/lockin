import { describe, expect, it } from "vitest";
import { fuzzyFilter, fuzzyScore } from "./fuzzy.ts";

describe("fuzzyScore & fuzzyFilter", () => {
  it("ranks exact and prefix matches above loose subsequence matches", () => {
    const list = ["Megahieb", "Eishieb", "Feuerschlag", "Erdbeben", "Sonderbonbon"];
    expect(fuzzyFilter(list, "eish", (s) => s)).toEqual(["Eishieb"]);
    expect(fuzzyFilter(list, "snb", (s) => s)).toEqual(["Sonderbonbon"]);
    expect(fuzzyScore("Eishieb", "Eishieb")).toBeGreaterThan(fuzzyScore("eish", "Eishieb"));
    expect(fuzzyScore("eish", "Eishieb")).toBeGreaterThan(fuzzyScore("ehb", "Eishieb"));
  });

  it("matches abbreviated routes and ranks localized names and aliases independently", () => {
    const names = [["Route 201"], ["Route 205"], ["Erzelingen", "Oreburgh City"]];
    expect(fuzzyFilter(names, "rt205", (n) => n)).toEqual([["Route 205"]]);
    expect(fuzzyFilter(names, "orbc", (n) => n)).toEqual([names[2]]);
    expect(fuzzyFilter(names, "erz", (n) => n)).toEqual([names[2]]);
    expect(fuzzyFilter(names, "erzcity", (n) => n)).toEqual([]);
  });

  it("returns -1 for non-matching queries", () => {
    expect(fuzzyScore("xyz", "Sonderbonbon")).toBe(-1);
  });
});
