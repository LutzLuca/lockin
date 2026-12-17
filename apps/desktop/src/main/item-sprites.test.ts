import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { buildFireRedItemCatalog } from "./gen3/items.ts";
import { buildPlatinumItemCatalog } from "./gen4/items.ts";
import { buildBlack2ItemCatalog } from "./gen5/items.ts";
import {
  ALLOWED_ITEM_SPRITES,
  resolveGen3ItemSpriteSlug,
  resolveGen4ItemSpriteSlug,
} from "./item-sprites.ts";
import { parseItemSpriteUrl } from "./sprite-cache.ts";

describe("item-sprites", () => {
  it("resolves every editable FireRed, Platinum and Black 2 item to an allowlisted sprite URL", () => {
    const frCatalog = buildFireRedItemCatalog(null);
    const ptCatalog = buildPlatinumItemCatalog(null);

    expect(frCatalog.length).toBeGreaterThan(200);
    expect(ptCatalog.length).toBeGreaterThan(350);

    for (const entry of [...frCatalog, ...ptCatalog, ...buildBlack2ItemCatalog(null)]) {
      expect(entry.spriteSlug, `missing spriteSlug for #${entry.itemId}`).toBeTruthy();
      expect(ALLOWED_ITEM_SPRITES.has(entry.spriteSlug ?? "")).toBe(true);
      expect(parseItemSpriteUrl(`lockin-sprite://item/${entry.spriteSlug}.png`)).toBe(
        entry.spriteSlug,
      );
    }
  });

  it("maps Gen 3 and Gen 4 evolution stones, held items, vitamins, and type-colored TMs/HMs", () => {
    // FireRed (Gen 3)
    expect(resolveGen3ItemSpriteSlug(98)).toBe("leaf-stone");
    expect(resolveGen3ItemSpriteSlug(96)).toBe("thunder-stone");
    expect(resolveGen3ItemSpriteSlug(201)).toBe("dragon-scale");
    expect(resolveGen3ItemSpriteSlug(179)).toBe("bright-powder");
    expect(resolveGen3ItemSpriteSlug(66)).toBe("carbos");
    expect(resolveGen3ItemSpriteSlug(289, 89)).toBe("tm-ground"); // Earthquake
    expect(resolveGen3ItemSpriteSlug(341, 57)).toBe("hm-water"); // Surf
    expect(resolveGen3ItemSpriteSlug(340, 19)).toBe("hm-flying"); // Fly

    // Platinum (Gen 4)
    expect(resolveGen4ItemSpriteSlug(85)).toBe("leaf-stone");
    expect(resolveGen4ItemSpriteSlug(83)).toBe("thunder-stone");
    expect(resolveGen4ItemSpriteSlug(235)).toBe("dragon-scale");
    expect(resolveGen4ItemSpriteSlug(213)).toBe("bright-powder");
    expect(resolveGen4ItemSpriteSlug(48)).toBe("carbos");
    expect(resolveGen4ItemSpriteSlug(328, 53)).toBe("tm-fire"); // Flamethrower
    expect(resolveGen4ItemSpriteSlug(425, 249)).toBe("hm-fighting"); // Rock Smash
  });

  it("expands compact Gen 3 and Gen 4 sprite tables bit-for-bit identically", () => {
    const g3: [number, string | null][] = [];
    const g4: [number, string | null][] = [];
    for (let i = 0; i <= 600; i += 1) {
      g3.push([i, resolveGen3ItemSpriteSlug(i)]);
      g4.push([i, resolveGen4ItemSpriteSlug(i)]);
    }
    expect(createHash("sha256").update(JSON.stringify(g3)).digest("hex")).toBe(
      "855cc7e61ec6972d737702887416f3df81534fdaab8657c1c056a5754ef4b78f",
    );
    expect(createHash("sha256").update(JSON.stringify(g4)).digest("hex")).toBe(
      "a50e8d3aa9465175c1a838c04feb434ff1bfd2c45bbc1abfbb9795c8733a5479",
    );
    expect(
      createHash("sha256")
        .update(JSON.stringify([...ALLOWED_ITEM_SPRITES].toSorted()))
        .digest("hex"),
    ).toBe("bb8f7979809bc95da34aa83ba9c0e81ee733273902f73fb1e1c2838732ce1f8b");
  });
});
