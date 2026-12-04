import { afterEach, describe, expect, it, vi } from "vitest";
import { buildBadgeSpriteUrl } from "./sprite-url.ts";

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
