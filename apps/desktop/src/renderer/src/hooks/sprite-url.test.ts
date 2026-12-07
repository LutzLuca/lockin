import { afterEach, describe, expect, it, vi } from "vitest";
import { buildBadgeSpriteUrl, buildItemSpriteUrl, buildTrainerSpriteUrl } from "./sprite-url.ts";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("buildBadgeSpriteUrl", () => {
  it("uses the Electron cache scheme for valid badge IDs", () => {
    expect(buildBadgeSpriteUrl(1)).toBe("lockin-sprite://badge/1.png");
    expect(buildBadgeSpriteUrl(45)).toBe("lockin-sprite://badge/45.png");
  });

  it("uses the PokeAPI badge sprite directly in browser preview", () => {
    vi.stubEnv("DEV", true);
    vi.stubGlobal("window", { lockin: { platform: "browser-preview" } });
    expect(buildBadgeSpriteUrl(25)).toBe(
      "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/badges/25.png",
    );
  });

  it.each([0, -1, 1.5, 46, Number.NaN, Number.POSITIVE_INFINITY])("rejects %s", (badgeId) => {
    expect(buildBadgeSpriteUrl(badgeId)).toBeNull();
  });
});

describe("buildTrainerSpriteUrl", () => {
  it("uses the Electron cache scheme for valid trainer slugs", () => {
    expect(buildTrainerSpriteUrl("lorelei-gen3")).toBe("lockin-sprite://trainer/lorelei-gen3.png");
    expect(buildTrainerSpriteUrl("cynthia-gen4")).toBe("lockin-sprite://trainer/cynthia-gen4.png");
  });

  it("uses the Showdown trainer sprite directly in browser preview", () => {
    vi.stubEnv("DEV", true);
    vi.stubGlobal("window", { lockin: { platform: "browser-preview" } });
    expect(buildTrainerSpriteUrl("blue-gen3champion")).toBe(
      "https://play.pokemonshowdown.com/sprites/trainers/blue-gen3champion.png",
    );
  });

  it.each(["", "Cynthia", "../aaron", "aaron.png", "aaron/1"])("rejects %s", (slug) => {
    expect(buildTrainerSpriteUrl(slug)).toBeNull();
  });
});

describe("buildItemSpriteUrl", () => {
  it("uses the Electron cache scheme for valid item slugs", () => {
    expect(buildItemSpriteUrl("ultra-ball")).toBe("lockin-sprite://item/ultra-ball.png");
    expect(buildItemSpriteUrl("tm-normal")).toBe("lockin-sprite://item/tm-normal.png");
  });

  it("uses the PokeAPI item sprite directly in browser preview", () => {
    vi.stubEnv("DEV", true);
    vi.stubGlobal("window", { lockin: { platform: "browser-preview" } });
    expect(buildItemSpriteUrl("rare-candy")).toBe(
      "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/items/rare-candy.png",
    );
  });

  it.each(["", "Ultra-Ball", "../poke-ball", "poke-ball.png"])("rejects %s", (slug) => {
    expect(buildItemSpriteUrl(slug)).toBeNull();
  });
});
