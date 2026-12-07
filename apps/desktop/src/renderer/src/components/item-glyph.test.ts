import { describe, expect, it } from "vitest";
import { resolveItemSpriteSlug } from "./item-glyph.tsx";

describe("resolveItemSpriteSlug", () => {
  it("resolves individual Poké Balls in both German and English", () => {
    expect(resolveItemSpriteSlug({ pocket: "pokeballs", name: "HYPERBALL" })).toBe("ultra-ball");
    expect(resolveItemSpriteSlug({ pocket: "pokeballs", name: "Superball" })).toBe("great-ball");
    expect(resolveItemSpriteSlug({ pocket: "pokeballs", name: "Finsterball" })).toBe("dusk-ball");
    expect(resolveItemSpriteSlug({ pocket: "pokeballs", name: "Flottball" })).toBe("quick-ball");
    expect(resolveItemSpriteSlug({ pocket: "pokeballs", name: "Poké Ball" })).toBe("poke-ball");
    expect(resolveItemSpriteSlug({ pocket: "pokeballs", name: "Master Ball" })).toBe("master-ball");
    expect(resolveItemSpriteSlug({ pocket: "pokeballs" })).toBe("poke-ball");
  });

  it("prefers explicit canonical spriteSlug over name/pocket heuristics", () => {
    expect(
      resolveItemSpriteSlug({ spriteSlug: "leaf-stone", pocket: "items", name: "Blattstein" }),
    ).toBe("leaf-stone");
    expect(
      resolveItemSpriteSlug({ spriteSlug: "tm-ground", pocket: "tms", name: "TM01: ERDBEBEN" }),
    ).toBe("tm-ground");
  });

  it("resolves TMs, HMs, berries, and common consumables", () => {
    expect(resolveItemSpriteSlug({ pocket: "tms", name: "TM01: ERDBEBEN" })).toBe("tm-normal");
    expect(resolveItemSpriteSlug({ pocket: "tms", name: "VM01: ZERSCHNEIDER" })).toBe("hm-normal");
    expect(resolveItemSpriteSlug({ pocket: "hms" })).toBe("hm-normal");
    expect(resolveItemSpriteSlug({ name: "HM03: Surf" })).toBe("hm-normal");
    expect(resolveItemSpriteSlug({ pocket: "items", name: "SONDERBONBON" })).toBe("rare-candy");
    expect(resolveItemSpriteSlug({ pocket: "items", name: "TOP-SCHUTZ" })).toBe("max-repel");
    expect(resolveItemSpriteSlug({ pocket: "medicine", name: "TOP-GENESUNG" })).toBe(
      "full-restore",
    );
    expect(resolveItemSpriteSlug({ pocket: "medicine", name: "TOP-TRANK" })).toBe("max-potion");
    expect(resolveItemSpriteSlug({ pocket: "medicine", name: "Hypertrank" })).toBe("hyper-potion");
    expect(resolveItemSpriteSlug({ pocket: "medicine", name: "Trank" })).toBe("potion");
    expect(resolveItemSpriteSlug({ pocket: "berries", name: "TSITRUBEERE" })).toBe("sitrus-berry");
    expect(resolveItemSpriteSlug({ pocket: "berries", name: "Amrenabeere" })).toBe("oran-berry");
    expect(resolveItemSpriteSlug({ pocket: "battle_items", name: "X-ANGRIFF" })).toBe("x-attack");
  });

  it("returns null for miscellaneous general items so they keep the shared default icon", () => {
    expect(resolveItemSpriteSlug({ pocket: "items", name: "Holzkohle" })).toBeNull();
    expect(resolveItemSpriteSlug({ pocket: "items", name: "Rauchball" })).toBeNull();
    expect(resolveItemSpriteSlug({ pocket: "items", name: "Leftovers" })).toBeNull();
    expect(resolveItemSpriteSlug({ pocket: "items" })).toBeNull();
  });
});
