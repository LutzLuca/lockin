import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { gen4Characters, platinumMapLabels } from "./tables.ts";

describe("gen4/tables", () => {
  it("expands gen4Characters identically to pret/pokeplatinum charmap", () => {
    const entries = Object.entries(gen4Characters);
    expect(entries).toHaveLength(2872);
    expect(createHash("sha256").update(JSON.stringify(entries)).digest("hex")).toBe(
      "7e4abfee476d0cee1f49c01b6b5a886f9a289a690dd70075ad32bc66a1887308",
    );
    expect(gen4Characters[224]).toBeUndefined();
    expect(gen4Characters[223]).toBe("ｚ");
    expect(gen4Characters[245]).toBe("ｚ");
  });

  it("expands platinumMapLabels identically to pret/pokeplatinum map headers", () => {
    const entries = Object.entries(platinumMapLabels);
    expect(entries).toHaveLength(593);
    expect(createHash("sha256").update(JSON.stringify(entries)).digest("hex")).toBe(
      "2abc80da80a7ba90e5bc3931070cbe74e9f590a36cb56d54f20c750ca1f31bbd",
    );
    expect(platinumMapLabels[0]).toBe(0);
    expect(platinumMapLabels[592]).toBe(125);
  });
});
