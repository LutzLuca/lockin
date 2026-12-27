import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  SpriteCache,
  buildUpstreamSpriteCandidates,
  detectImageContentType,
  parseBadgeSpriteUrl,
  parseItemSpriteUrl,
  parsePokemonSpriteUrl,
  parseTrainerSpriteUrl,
} from "./sprite-cache.ts";

// Minimal structurally valid 1x1 GIF89a (header + LSD + 1 image frame + trailer 0x3B)
const VALID_GIF = Uint8Array.from([
  0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x01, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x2c, 0x00, 0x00,
  0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0x02, 0x02, 0x44, 0x01, 0x00, 0x3b,
]);
// Minimal structurally valid 1x1 PNG (sig + IHDR + non-empty IDAT + IEND)
const VALID_PNG = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
  0x42, 0x60, 0x82,
]);

const tempDirs: string[] = [];

afterEach(async () => {
  const dirs = tempDirs.splice(0, tempDirs.length);
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "lockin-sprites-"));
  tempDirs.push(dir);
  return dir;
}

describe("badge sprites", () => {
  it.each([1, 25, 45])("accepts badge ID %i", (badgeId) => {
    expect(parseBadgeSpriteUrl(`lockin-sprite://badge/${badgeId}.png`)).toBe(badgeId);
  });

  it.each([
    "lockin-sprite://badge/0.png",
    "lockin-sprite://badge/46.png",
    "lockin-sprite://badge/-1.png",
    "lockin-sprite://badge/1.5.png",
    "lockin-sprite://badge/2e1.png",
    "lockin-sprite://badge/01.png",
    "lockin-sprite://badge/1.gif",
    "lockin-sprite://badge/1",
    "lockin-sprite://badge/../1.png",
    "lockin-sprite://badge/%2e%2e/1.png",
    "lockin-sprite://badge//1.png",
    "lockin-sprite://badge/%31.png",
    "lockin-sprite://badge/1.png?anything",
    "lockin-sprite://badge/1.png#anything",
    "lockin-sprite://user@badge/1.png",
    "lockin-sprite://badge:123/1.png",
    "lockin-sprite://pokemon/1.png",
    "https://badge/1.png",
  ])("rejects %s", (url) => {
    expect(parseBadgeSpriteUrl(url)).toBeNull();
  });

  it("fetches the upstream badge PNG once and serves it from disk on restart", async () => {
    const dir = await makeTempDir();
    const fetchedUrls: string[] = [];
    const cache = new SpriteCache(dir, {
      fetchImpl: async (url) => {
        fetchedUrls.push(url);
        return new Response(Buffer.from(VALID_PNG));
      },
    });
    const url = "lockin-sprite://badge/29.png";
    const [image, head] = await Promise.all([
      cache.handleRequest(new Request(url)),
      cache.handleRequest(new Request(url, { method: "HEAD" })),
    ]);

    expect(image.status).toBe(200);
    expect(image.headers.get("Content-Type")).toBe("image/png");
    expect(image.headers.get("Cache-Control")).toContain("immutable");
    expect(new Uint8Array(await image.arrayBuffer())).toEqual(VALID_PNG);
    expect(head.status).toBe(200);
    expect(head.body).toBeNull();
    expect(await readdir(join(dir, "badges"))).toEqual(["29.png"]);
    expect(new Uint8Array(await readFile(join(dir, "badges", "29.png")))).toEqual(VALID_PNG);

    const offline = new SpriteCache(dir, {
      fetchImpl: async (upstreamUrl) => {
        fetchedUrls.push(upstreamUrl);
        return new Response(null, { status: 503 });
      },
    });
    const diskHit = await offline.handleRequest(new Request(url));
    expect(diskHit.status).toBe(200);
    expect(new Uint8Array(await diskHit.arrayBuffer())).toEqual(VALID_PNG);
    expect(fetchedUrls).toEqual([
      "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/badges/29.png",
    ]);
  });

  it.each([
    { format: "GIF", bytes: VALID_GIF },
    { format: "truncated PNG", bytes: VALID_PNG.subarray(0, 8) },
  ])("rejects $format bytes in the badge cache and upstream response", async ({ bytes }) => {
    const dir = await makeTempDir();
    const path = join(dir, "badges", "25.png");
    await mkdir(join(dir, "badges"));
    await writeFile(path, bytes);

    const url = "lockin-sprite://badge/25.png";
    const cache = new SpriteCache(dir, {
      fetchImpl: async () => new Response(Buffer.from(bytes)),
    });
    const response = await cache.handleRequest(new Request(url));
    expect(response.status).toBe(404);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(new Uint8Array(await readFile(path))).toEqual(bytes);

    const recovered = new SpriteCache(dir, {
      fetchImpl: async () => new Response(Buffer.from(VALID_PNG)),
    });
    expect((await recovered.handleRequest(new Request(url))).status).toBe(200);
    expect(new Uint8Array(await readFile(path))).toEqual(VALID_PNG);
  });

  it("rejects invalid badge requests before fetching", async () => {
    const dir = await makeTempDir();
    const fetchedUrls: string[] = [];
    const cache = new SpriteCache(dir, {
      fetchImpl: async (url) => {
        fetchedUrls.push(url);
        return new Response(Buffer.from(VALID_PNG));
      },
    });
    const invalidUrl = await cache.handleRequest(new Request("lockin-sprite://badge/46.png"));
    const invalidMethod = await cache.handleRequest(
      new Request("lockin-sprite://badge/1.png", { method: "POST" }),
    );
    expect(invalidUrl.status).toBe(400);
    expect(invalidMethod.status).toBe(405);
    expect(fetchedUrls).toEqual([]);
  });
});

describe("trainer sprites", () => {
  it.each(["lorelei-gen3", "blue-gen3champion", "aaron", "cynthia-gen4"])(
    "accepts allowlisted trainer slug %s",
    (slug) => {
      expect(parseTrainerSpriteUrl(`lockin-sprite://trainer/${slug}.png`)).toBe(slug);
    },
  );

  it.each([
    "lockin-sprite://trainer/unknown.png",
    "lockin-sprite://trainer/Cynthia-gen4.png",
    "lockin-sprite://trainer/aaron.gif",
    "lockin-sprite://trainer/../aaron.png",
    "lockin-sprite://trainer/aaron.png?foo=bar",
    "lockin-sprite://badge/aaron.png",
  ])("rejects %s", (url) => {
    expect(parseTrainerSpriteUrl(url)).toBeNull();
  });

  it("fetches the upstream trainer PNG once and serves it from disk on restart", async () => {
    const dir = await makeTempDir();
    const fetchedUrls: string[] = [];
    const cache = new SpriteCache(dir, {
      fetchImpl: async (url) => {
        fetchedUrls.push(url);
        return new Response(Buffer.from(VALID_PNG));
      },
    });
    const url = "lockin-sprite://trainer/cynthia-gen4.png";
    const image = await cache.handleRequest(new Request(url));
    expect(image.status).toBe(200);
    expect(image.headers.get("Content-Type")).toBe("image/png");
    expect(new Uint8Array(await image.arrayBuffer())).toEqual(VALID_PNG);
    expect(await readdir(join(dir, "trainers"))).toEqual(["cynthia-gen4.png"]);

    const offline = new SpriteCache(dir, {
      fetchImpl: async (upstreamUrl) => {
        fetchedUrls.push(upstreamUrl);
        return new Response(null, { status: 503 });
      },
    });
    const diskHit = await offline.handleRequest(new Request(url));
    expect(diskHit.status).toBe(200);
    expect(fetchedUrls).toEqual([
      "https://play.pokemonshowdown.com/sprites/trainers/cynthia-gen4.png",
    ]);
  });
});

describe("item sprites", () => {
  it.each(["poke-ball", "ultra-ball", "dusk-ball", "tm-normal", "hm-normal", "rare-candy"])(
    "accepts allowlisted item slug %s",
    (slug) => {
      expect(parseItemSpriteUrl(`lockin-sprite://item/${slug}.png`)).toBe(slug);
    },
  );

  it.each([
    "lockin-sprite://item/not-allowlisted.png",
    "lockin-sprite://item/Poke-Ball.png",
    "lockin-sprite://item/poke-ball.gif",
    "lockin-sprite://item/../poke-ball.png",
    "lockin-sprite://item/poke-ball.png?x=1",
    "lockin-sprite://trainer/poke-ball.png",
  ])("rejects %s", (url) => {
    expect(parseItemSpriteUrl(url)).toBeNull();
  });

  it("fetches the upstream item PNG once and serves it from disk on restart", async () => {
    const dir = await makeTempDir();
    const fetchedUrls: string[] = [];
    const cache = new SpriteCache(dir, {
      fetchImpl: async (url) => {
        fetchedUrls.push(url);
        return new Response(Buffer.from(VALID_PNG));
      },
    });
    const url = "lockin-sprite://item/ultra-ball.png";
    const image = await cache.handleRequest(new Request(url));
    expect(image.status).toBe(200);
    expect(image.headers.get("Content-Type")).toBe("image/png");
    expect(await readdir(join(dir, "items"))).toEqual(["ultra-ball.png"]);

    const offline = new SpriteCache(dir, {
      fetchImpl: async (upstreamUrl) => {
        fetchedUrls.push(upstreamUrl);
        return new Response(null, { status: 503 });
      },
    });
    const diskHit = await offline.handleRequest(new Request(url));
    expect(diskHit.status).toBe(200);
    expect(fetchedUrls).toEqual([
      "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/items/ultra-ball.png",
    ]);
  });
});

describe("sprite-cache", () => {
  it("strictly validates lockin-sprite:// URLs and rejects traversal or invalid species", () => {
    expect(parsePokemonSpriteUrl("lockin-sprite://pokemon/gen5-ani/171.gif")).toEqual({
      variant: "gen5-ani",
      shiny: false,
      speciesId: 171,
    });
    expect(parsePokemonSpriteUrl("lockin-sprite://pokemon/gen5-ani/shiny/250.gif")).toEqual({
      variant: "gen5-ani",
      shiny: true,
      speciesId: 250,
    });
    // Mini icons normalize shiny -> false so they share the single PokeAPI icon cache entry.
    expect(parsePokemonSpriteUrl("lockin-sprite://pokemon/icon/shiny/25.png")).toEqual({
      variant: "icon",
      shiny: false,
      speciesId: 25,
    });

    expect(parsePokemonSpriteUrl("lockin-sprite://pokemon/gen5-ani/171.png")).toBeNull();
    expect(parsePokemonSpriteUrl("lockin-sprite://pokemon/gen5/171.gif")).toBeNull();
    expect(parsePokemonSpriteUrl("lockin-sprite://pokemon/gen5/0.png")).toBeNull();
    expect(parsePokemonSpriteUrl("lockin-sprite://pokemon/gen5/9999.png")).toBeNull();
    expect(parsePokemonSpriteUrl("lockin-sprite://pokemon/../../etc/passwd")).toBeNull();
    expect(parsePokemonSpriteUrl("https://example.com/pokemon/gen5/25.png")).toBeNull();
  });

  it("builds ordered upstream fallback candidates for randomized/cross-gen species", () => {
    const frlgHoenn = buildUpstreamSpriteCandidates({
      variant: "frlg",
      shiny: true,
      speciesId: 252,
    });
    expect(frlgHoenn.map((c) => c.url)).toEqual([
      "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/versions/generation-iii/firered-leafgreen/shiny/252.png",
      "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/versions/generation-iii/emerald/shiny/252.png",
      "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/versions/generation-v/black-white/shiny/252.png",
      "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/shiny/252.png",
    ]);
  });

  it("validates PNG/GIF structure, accepts trailing padding, and rejects broken frames/HTML", () => {
    expect(detectImageContentType(VALID_GIF)).toBe("image/gif");
    expect(detectImageContentType(VALID_PNG)).toBe("image/png");
    // Trailing padding byte after IEND / 0x3B trailer is still decodable and accepted
    expect(detectImageContentType(Uint8Array.from([...VALID_PNG, 0x00]))).toBe("image/png");
    expect(detectImageContentType(Uint8Array.from([...VALID_GIF, 0x00]))).toBe("image/gif");
    // PNG missing IDAT and GIF missing any image frame must be rejected
    const pngWithoutIdat = Uint8Array.from([
      ...VALID_PNG.subarray(0, 33),
      ...VALID_PNG.subarray(VALID_PNG.length - 12),
    ]);
    const gifWithoutFrame = Uint8Array.from([...VALID_GIF.subarray(0, 13), 0x3b]);
    expect(detectImageContentType(pngWithoutIdat)).toBeNull();
    expect(detectImageContentType(gifWithoutFrame)).toBeNull();
    expect(detectImageContentType(new TextEncoder().encode("<html>404</html>"))).toBeNull();
  });

  it("caches fetched sprites to disk, deduplicates concurrent fetches, and falls back when a variant 404s", async () => {
    const dir = await makeTempDir();
    let fetchCount = 0;
    const cache = new SpriteCache(dir, {
      fetchImpl: async (url) => {
        fetchCount += 1;
        if (url.includes("/animated/")) {
          return new Response("Not Found", { status: 404 });
        }
        return new Response(Buffer.from(VALID_PNG), { status: 200 });
      },
    });

    // Two concurrent requests for a post-Gen-5 species (no animated GIF -> falls back to static PNG)
    const [res1, res2] = await Promise.all([
      cache.handleRequest(new Request("lockin-sprite://pokemon/gen5-ani/700.gif")),
      cache.handleRequest(new Request("lockin-sprite://pokemon/gen5-ani/700.gif")),
    ]);

    expect(res1.status).toBe(200);
    expect(res1.headers.get("Content-Type")).toBe("image/png");
    expect(res2.status).toBe(200);
    expect(fetchCount).toBe(2); // 1 miss on animated GIF + 1 hit on gen5 static PNG (deduped!)

    // A fresh SpriteCache instance on the same directory serves directly from disk with 0 network calls!
    let offlineFetchCount = 0;
    const offlineCache = new SpriteCache(dir, {
      fetchImpl: () => {
        offlineFetchCount += 1;
        return Promise.reject(new Error("offline"));
      },
    });
    const res3 = await offlineCache.handleRequest(
      new Request("lockin-sprite://pokemon/gen5-ani/700.gif"),
    );
    expect(res3.status).toBe(200);
    expect(res3.headers.get("Content-Type")).toBe("image/png");
    expect(offlineFetchCount).toBe(0);
  });

  it("applies failure cooldown when offline and recovers once cooldown expires", async () => {
    const dir = await makeTempDir();
    let nowMs = 1_000;
    let attempts = 0;
    let online = false;

    const cache = new SpriteCache(dir, {
      now: () => nowMs,
      fetchImpl: async () => {
        attempts += 1;
        if (!online) throw new Error("network down");
        return new Response(Buffer.from(VALID_GIF), { status: 200 });
      },
    });

    const miss1 = await cache.handleRequest(
      new Request("lockin-sprite://pokemon/gen5-ani/250.gif"),
    );
    expect(miss1.status).toBe(404);
    const attemptsAfterMiss1 = attempts;
    expect(attemptsAfterMiss1).toBeGreaterThan(0);

    // Within 30s cooldown: returns 404 immediately without retrying upstream
    nowMs += 5_000;
    const miss2 = await cache.handleRequest(
      new Request("lockin-sprite://pokemon/gen5-ani/250.gif"),
    );
    expect(miss2.status).toBe(404);
    expect(attempts).toBe(attemptsAfterMiss1);

    // After cooldown expires and network returns: succeeds and caches!
    nowMs += 35_000;
    online = true;
    const hit = await cache.handleRequest(new Request("lockin-sprite://pokemon/gen5-ani/250.gif"));
    expect(hit.status).toBe(200);
    expect(hit.headers.get("Content-Type")).toBe("image/gif");
  });

  it("does not permanently cache PNG fallback when animated GIF fails with transient 503", async () => {
    const dir = await makeTempDir();
    let gifDown = true;
    const cache = new SpriteCache(dir, {
      fetchImpl: async (url) => {
        if (url.includes("/animated/")) {
          return gifDown
            ? new Response("Service Unavailable", { status: 503 })
            : new Response(Buffer.from(VALID_GIF), { status: 200 });
        }
        return new Response(Buffer.from(VALID_PNG), { status: 200 });
      },
    });

    // Transient 503 on GIF -> serves ephemeral PNG fallback with no-store
    const fallback = await cache.handleRequest(
      new Request("lockin-sprite://pokemon/gen5-ani/25.gif"),
    );
    expect(fallback.status).toBe(200);
    expect(fallback.headers.get("Content-Type")).toBe("image/png");
    expect(fallback.headers.get("Cache-Control")).toBe("no-store");

    // Once GIF recovers, fresh cache instance must fetch and cache the real GIF
    gifDown = false;
    const recoveredCache = new SpriteCache(dir, {
      fetchImpl: async (url) => {
        if (url.includes("/animated/")) {
          return new Response(Buffer.from(VALID_GIF), { status: 200 });
        }
        return new Response("Unexpected fallback", { status: 500 });
      },
    });
    const gifRes = await recoveredCache.handleRequest(
      new Request("lockin-sprite://pokemon/gen5-ani/25.gif"),
    );
    expect(gifRes.status).toBe(200);
    expect(gifRes.headers.get("Content-Type")).toBe("image/gif");
    expect(gifRes.headers.get("Cache-Control")).toContain("immutable");
  });

  it("repairs truncated cached PNGs, serves sprites even if cache dir is unwritable, and uses Sword/Shield Gen 8 icon path", async () => {
    // Gen 8 icon fallback path check
    const iconCandidates = buildUpstreamSpriteCandidates({
      variant: "icon",
      shiny: false,
      speciesId: 810,
    });
    expect(iconCandidates[1]?.url).toBe(
      "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/versions/generation-viii/sword-shield/icons/810.png",
    );

    // Truncated 8-byte PNG signature must be rejected and repaired from upstream
    const dir = await makeTempDir();
    const corruptPath = join(dir, "pokemon", "gen5", "normal", "171.png");
    await mkdir(join(dir, "pokemon", "gen5", "normal"), { recursive: true });
    await writeFile(corruptPath, VALID_PNG.subarray(0, 8));

    const repairCache = new SpriteCache(dir, {
      fetchImpl: async () => new Response(Buffer.from(VALID_PNG), { status: 200 }),
    });
    const repaired = await repairCache.handleRequest(
      new Request("lockin-sprite://pokemon/gen5/171.png"),
    );
    expect(repaired.status).toBe(200);
    expect(new Uint8Array(await repaired.arrayBuffer())).toEqual(VALID_PNG);

    // Unwritable cacheDir (blocked by a regular file) must still serve the downloaded sprite
    const blockerFile = join(dir, "not-a-directory");
    await writeFile(blockerFile, "block");
    const unwritableCache = new SpriteCache(blockerFile, {
      fetchImpl: async () => new Response(Buffer.from(VALID_GIF), { status: 200 }),
    });
    const res = await unwritableCache.handleRequest(
      new Request("lockin-sprite://pokemon/gen5-ani/250.gif"),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("image/gif");
  });

  it("does not mark unwritable or ephemeral overlay warm attempts as known and respects cooldown", async () => {
    const dir = await makeTempDir();
    const blockerFile = join(dir, "not-a-directory");
    await writeFile(blockerFile, "block");

    let fetchCount = 0;
    let nowMs = 1_000;
    const unwritable = new SpriteCache(blockerFile, {
      now: () => nowMs,
      fetchImpl: async () => {
        fetchCount += 1;
        return new Response(Buffer.from(VALID_PNG), { status: 200 });
      },
    });

    const invalid = await Promise.all(
      [0, -1, 0.5, 1026].map((speciesId) =>
        unwritable.ensurePokemonSpriteRelativePath({ variant: "gen5", shiny: false, speciesId }),
      ),
    );
    expect(invalid).toEqual([null, null, null, null]);
    expect(fetchCount).toBe(0);
    const first = await unwritable.ensurePokemonSpriteRelativePath({
      variant: "gen5",
      shiny: false,
      speciesId: 25,
    });
    expect(first).toBeNull();
    expect(
      unwritable.getKnownPokemonSpriteRelativePath({
        variant: "gen5",
        shiny: false,
        speciesId: 25,
      }),
    ).toBeNull();

    // Repeated warm calls within cooldown should not re-fetch or re-probe.
    const second = await unwritable.ensurePokemonSpriteRelativePath({
      variant: "gen5",
      shiny: false,
      speciesId: 25,
    });
    expect(second).toBeNull();
    expect(fetchCount).toBe(1);

    // Ephemeral fallback (primary 503, secondary 200) must also cool down cleanly.
    const dir2 = await makeTempDir();
    let ephFetches = 0;
    const ephCache = new SpriteCache(dir2, {
      now: () => nowMs,
      fetchImpl: async () => {
        ephFetches += 1;
        if (ephFetches % 2 === 1) {
          return new Response("upstream error", { status: 503 });
        }
        return new Response(Buffer.from(VALID_PNG), { status: 200 });
      },
    });
    const eph1 = await ephCache.ensurePokemonSpriteRelativePath({
      variant: "gen5",
      shiny: false,
      speciesId: 133,
    });
    const eph2 = await ephCache.ensurePokemonSpriteRelativePath({
      variant: "gen5",
      shiny: false,
      speciesId: 133,
    });
    expect(eph1).toBeNull();
    expect(eph2).toBeNull();
    expect(ephFetches).toBe(2);
    nowMs += 31_000;
    expect(
      await ephCache.ensurePokemonSpriteRelativePath({
        variant: "gen5",
        shiny: false,
        speciesId: 133,
      }),
    ).toBeNull();
    expect(ephFetches).toBe(4);
  });
});
