import { describe, expect, it } from "vitest";
import { buildFireRedItemCatalog } from "./gen3/items.ts";
import { buildPlatinumItemCatalog } from "./gen4/items.ts";
import {
  ALLOWED_ITEM_SPRITES,
  resolveGen3ItemSpriteSlug,
  resolveGen4ItemSpriteSlug,
} from "./item-sprites.ts";
import { parseItemSpriteUrl } from "./sprite-cache.ts";

describe("item-sprites", () => {
  it("resolves every editable FireRed and Platinum item to an allowlisted sprite URL", () => {
    const frCatalog = buildFireRedItemCatalog(null);
    const ptCatalog = buildPlatinumItemCatalog(null);

    expect(frCatalog.length).toBeGreaterThan(200);
    expect(ptCatalog.length).toBeGreaterThan(350);

    for (const entry of [...frCatalog, ...ptCatalog]) {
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
});
