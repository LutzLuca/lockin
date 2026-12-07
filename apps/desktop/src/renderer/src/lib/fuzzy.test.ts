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

  it("returns -1 for non-matching queries", () => {
    expect(fuzzyScore("xyz", "Sonderbonbon")).toBe(-1);
  });
});
