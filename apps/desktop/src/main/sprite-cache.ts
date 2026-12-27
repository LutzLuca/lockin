import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { ALL_LEAGUE_TRAINER_SPRITE_SLUGS } from "@lockin/domain";
import { ALLOWED_ITEM_SPRITES } from "./item-sprites.ts";

export const LOCKIN_SPRITE_SCHEME = "lockin-sprite";

const POKEAPI_SPRITES_BASE = "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites";
const POKEAPI_POKEMON_BASE = `${POKEAPI_SPRITES_BASE}/pokemon`;
const SHOWDOWN_TRAINERS_BASE = "https://play.pokemonshowdown.com/sprites/trainers";

const ALLOWED_TRAINER_SPRITES = new Set<string>(ALL_LEAGUE_TRAINER_SPRITE_SLUGS);

const MAX_SPECIES_ID = 1025;
const MAX_SPRITE_BYTES = 2 * 1024 * 1024; // 2 MiB safety cap
const FETCH_TIMEOUT_MS = 8_000;
const FAILURE_COOLDOWN_MS = 30_000;

type SpriteVariant = "gen5-ani" | "gen5" | "frlg" | "emerald" | "platinum" | "hgss" | "icon";

export interface ParsedPokemonSpriteRequest {
  readonly variant: SpriteVariant;
  readonly shiny: boolean;
  readonly speciesId: number;
}

export interface SpriteAssetPayload {
  readonly bytes: Uint8Array;
  readonly contentType: "image/gif" | "image/png";
  readonly ephemeral?: boolean;
}

const VALID_VARIANTS = new Set<string>([
  "gen5-ani",
  "gen5",
  "frlg",
  "emerald",
  "platinum",
  "hgss",
  "icon",
]);

function isSpriteVariant(value: string): value is SpriteVariant {
  return VALID_VARIANTS.has(value);
}

/**
 * Strictly parses `lockin-sprite://pokemon/<variant>/[shiny/]<speciesId>.<gif|png>`.
 * Rejects any path traversal, unknown variant, or out-of-range species ID.
 */
export function parsePokemonSpriteUrl(rawUrl: string): ParsedPokemonSpriteRequest | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== `${LOCKIN_SPRITE_SCHEME}:` || parsed.hostname !== "pokemon") {
    return null;
  }
  const segments = parsed.pathname.split("/").filter((s) => s.length > 0);
  if (segments.length !== 2 && segments.length !== 3) {
    return null;
  }
  const variant = segments[0];
  if (!variant || !isSpriteVariant(variant)) {
    return null;
  }
  let shiny = false;
  let fileSegment: string | undefined;
  if (segments.length === 3) {
    if (segments[1] !== "shiny") return null;
    shiny = true;
    fileSegment = segments[2];
  } else {
    fileSegment = segments[1];
  }
  if (!fileSegment) return null;

  const expectedExt = variant === "gen5-ani" ? "gif" : "png";
  const match = /^(\d+)\.(gif|png)$/.exec(fileSegment);
  if (!match || match[2] !== expectedExt) {
    return null;
  }
  const speciesId = Number.parseInt(match[1] ?? "", 10);
  if (!Number.isInteger(speciesId) || speciesId < 1 || speciesId > MAX_SPECIES_ID) {
    return null;
  }
  return {
    variant,
    // PokeAPI mini box icons have no shiny subfolder; normalize so shiny icons share the base cache entry.
    shiny: variant === "icon" ? false : shiny,
    speciesId,
  };
}

interface UpstreamCandidate {
  readonly url: string;
  readonly contentType: "image/gif" | "image/png";
}

export function parseBadgeSpriteUrl(rawUrl: string): number | null {
  const match = /^lockin-sprite:\/\/badge\/([1-9]\d?)\.png$/.exec(rawUrl);
  if (!match) return null;
  const badgeId = Number(match[1]);
  return badgeId <= 45 ? badgeId : null;
}

export function parseTrainerSpriteUrl(rawUrl: string): string | null {
  const match = /^lockin-sprite:\/\/trainer\/([a-z0-9-]+)\.png$/.exec(rawUrl);
  const slug = match?.[1];
  return slug && ALLOWED_TRAINER_SPRITES.has(slug) ? slug : null;
}

export function parseItemSpriteUrl(rawUrl: string): string | null {
  const match = /^lockin-sprite:\/\/item\/([a-z0-9-]+)\.png$/.exec(rawUrl);
  const slug = match?.[1];
  return slug && ALLOWED_ITEM_SPRITES.has(slug) ? slug : null;
}

export function buildUpstreamSpriteCandidates(
  req: ParsedPokemonSpriteRequest,
): readonly UpstreamCandidate[] {
  const { variant, shiny, speciesId } = req;
  const shinyPath = shiny ? "shiny/" : "";
  const gen5Static: UpstreamCandidate = {
    url: `${POKEAPI_POKEMON_BASE}/versions/generation-v/black-white/${shinyPath}${speciesId}.png`,
    contentType: "image/png",
  };
  const defaultStatic: UpstreamCandidate = {
    url: `${POKEAPI_POKEMON_BASE}/${shinyPath}${speciesId}.png`,
    contentType: "image/png",
  };

  switch (variant) {
    case "gen5-ani":
      return [
        {
          url: `${POKEAPI_POKEMON_BASE}/versions/generation-v/black-white/animated/${shinyPath}${speciesId}.gif`,
          contentType: "image/gif",
        },
        gen5Static,
        defaultStatic,
      ];
    case "gen5":
      return [gen5Static, defaultStatic];
    case "frlg":
      return [
        {
          url: `${POKEAPI_POKEMON_BASE}/versions/generation-iii/firered-leafgreen/${shinyPath}${speciesId}.png`,
          contentType: "image/png",
        },
        {
          url: `${POKEAPI_POKEMON_BASE}/versions/generation-iii/emerald/${shinyPath}${speciesId}.png`,
          contentType: "image/png",
        },
        gen5Static,
        defaultStatic,
      ];
    case "emerald":
      return [
        {
          url: `${POKEAPI_POKEMON_BASE}/versions/generation-iii/emerald/${shinyPath}${speciesId}.png`,
          contentType: "image/png",
        },
        gen5Static,
        defaultStatic,
      ];
    case "hgss":
    case "platinum":
      return [
        {
          url: `${POKEAPI_POKEMON_BASE}/versions/generation-iv/${variant === "hgss" ? "heartgold-soulsilver" : "platinum"}/${shinyPath}${speciesId}.png`,
          contentType: "image/png",
        },
        gen5Static,
        defaultStatic,
      ];
    case "icon":
    default:
      return [
        {
          url: `${POKEAPI_POKEMON_BASE}/versions/generation-vii/icons/${speciesId}.png`,
          contentType: "image/png",
        },
        {
          url: `${POKEAPI_POKEMON_BASE}/versions/generation-viii/sword-shield/icons/${speciesId}.png`,
          contentType: "image/png",
        },
        defaultStatic,
      ];
  }
}

function isValidPng(bytes: Uint8Array): boolean {
  // 8B signature + minimum 25B IHDR + 12B IDAT + 12B IEND
  if (bytes.length < 57) return false;
  if (
    bytes[0] !== 0x89 ||
    bytes[1] !== 0x50 ||
    bytes[2] !== 0x4e ||
    bytes[3] !== 0x47 ||
    bytes[4] !== 0x0d ||
    bytes[5] !== 0x0a ||
    bytes[6] !== 0x1a ||
    bytes[7] !== 0x0a
  ) {
    return false;
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 8;
  let sawIhdr = false;
  let sawIdat = false;

  while (offset + 12 <= bytes.length) {
    const chunkLen = view.getUint32(offset, false);
    const chunkEnd = offset + 12 + chunkLen;
    if (chunkEnd > bytes.length) return false;

    const t0 = bytes[offset + 4];
    const t1 = bytes[offset + 5];
    const t2 = bytes[offset + 6];
    const t3 = bytes[offset + 7];

    // IHDR must be the first chunk with length 13 and non-zero dimensions
    if (!sawIhdr) {
      if (t0 !== 0x49 || t1 !== 0x48 || t2 !== 0x44 || t3 !== 0x52 || chunkLen !== 13) {
        return false;
      }
      const width = view.getUint32(offset + 8, false);
      const height = view.getUint32(offset + 12, false);
      if (width === 0 || height === 0) return false;
      sawIhdr = true;
    } else if (t0 === 0x49 && t1 === 0x44 && t2 === 0x41 && t3 === 0x54) {
      // IDAT
      if (chunkLen > 0) sawIdat = true;
    } else if (t0 === 0x49 && t1 === 0x45 && t2 === 0x4e && t3 === 0x44) {
      // IEND terminates the PNG stream (any trailing padding bytes are ignored by decoders)
      return chunkLen === 0 && sawIdat;
    }

    offset = chunkEnd;
  }
  return false;
}

function skipGifSubBlocks(bytes: Uint8Array, start: number): number {
  let offset = start;
  while (offset < bytes.length) {
    const blockSize = bytes[offset] ?? 0;
    offset += 1;
    if (blockSize === 0) return offset;
    offset += blockSize;
    if (offset > bytes.length) return -1;
  }
  return -1;
}

function isValidGif(bytes: Uint8Array): boolean {
  // 6B header + 7B logical screen descriptor + at least 1 frame + 0x3B trailer
  if (bytes.length < 24) return false;
  if (
    bytes[0] !== 0x47 ||
    bytes[1] !== 0x49 ||
    bytes[2] !== 0x46 ||
    bytes[3] !== 0x38 ||
    (bytes[4] !== 0x37 && bytes[4] !== 0x39) ||
    bytes[5] !== 0x61
  ) {
    return false;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint16(6, true);
  const height = view.getUint16(8, true);
  if (width === 0 || height === 0) return false;

  const packed = bytes[10] ?? 0;
  let offset = 13;
  if ((packed & 0x80) !== 0) {
    offset += 3 * (1 << ((packed & 0x07) + 1));
  }
  if (offset >= bytes.length) return false;

  let sawFrame = false;
  while (offset < bytes.length) {
    const introducer = bytes[offset];
    offset += 1;
    if (introducer === 0x3b) {
      // Trailer terminates the GIF stream (trailing padding bytes are ignored by decoders)
      return sawFrame;
    }
    if (introducer === 0x2c) {
      // Image Descriptor (9 bytes)
      if (offset + 9 >= bytes.length) return false;
      const imgPacked = bytes[offset + 8] ?? 0;
      offset += 9;
      if ((imgPacked & 0x80) !== 0) {
        offset += 3 * (1 << ((imgPacked & 0x07) + 1));
      }
      if (offset >= bytes.length) return false;
      // Skip LZW minimum code size byte, then sub-blocks
      offset = skipGifSubBlocks(bytes, offset + 1);
      if (offset < 0) return false;
      sawFrame = true;
    } else if (introducer === 0x21) {
      // Extension block (1B label + sub-blocks)
      if (offset >= bytes.length) return false;
      offset = skipGifSubBlocks(bytes, offset + 1);
      if (offset < 0) return false;
    } else {
      return false;
    }
  }
  return false;
}

export function detectImageContentType(bytes: Uint8Array): "image/gif" | "image/png" | null {
  if (isValidPng(bytes)) return "image/png";
  if (isValidGif(bytes)) return "image/gif";
  return null;
}

export type SpriteFetcher = (url: string, signal: AbortSignal) => Promise<Response>;

interface SpriteCacheEntry {
  readonly path: string;
  readonly extensions: readonly ("gif" | "png")[];
  readonly candidates: readonly UpstreamCandidate[];
  readonly requiredContentType?: SpriteAssetPayload["contentType"];
}

function pokemonSpriteKey(req: ParsedPokemonSpriteRequest): string {
  return `pokemon/${req.variant}/${req.shiny ? "shiny" : "normal"}/${req.speciesId}`;
}

export class SpriteCache {
  readonly #cacheDir: string;
  readonly #fetchImpl: SpriteFetcher;
  readonly #now: () => number;
  readonly #inFlight = new Map<string, Promise<SpriteAssetPayload | null>>();
  readonly #failedUntilMs = new Map<string, number>();
  readonly #warmFailedUntilMs = new Map<string, number>();
  readonly #knownLocalPaths = new Map<string, string>();

  constructor(
    cacheDir: string,
    options?: {
      readonly fetchImpl?: SpriteFetcher;
      readonly now?: () => number;
    },
  ) {
    this.#cacheDir = cacheDir;
    this.#fetchImpl = options?.fetchImpl ?? ((url, signal) => fetch(url, { signal }));
    this.#now = options?.now ?? (() => Date.now());
  }

  canWarmPokemonSprite(req: ParsedPokemonSpriteRequest): boolean {
    if (!Number.isInteger(req.speciesId) || req.speciesId < 1 || req.speciesId > MAX_SPECIES_ID)
      return false;
    const until = this.#warmFailedUntilMs.get(pokemonSpriteKey(req));
    return until === undefined || this.#now() >= until;
  }

  getKnownPokemonSpriteRelativePath(req: ParsedPokemonSpriteRequest): string | null {
    const key = pokemonSpriteKey(req);
    return this.#knownLocalPaths.get(key) ?? null;
  }

  async ensurePokemonSpriteRelativePath(req: ParsedPokemonSpriteRequest): Promise<string | null> {
    const key = pokemonSpriteKey(req);
    const existing = this.#knownLocalPaths.get(key);
    if (existing !== undefined) return existing;
    if (!this.canWarmPokemonSprite(req)) return null;

    const payload = await this.getPokemonSprite(req).catch(() => null);
    const known = this.#knownLocalPaths.get(key);
    if (payload && !payload.ephemeral && known !== undefined) {
      this.#warmFailedUntilMs.delete(key);
      return known;
    }
    this.#warmFailedUntilMs.set(key, this.#now() + FAILURE_COOLDOWN_MS);
    return null;
  }

  async #readCached(entry: SpriteCacheEntry): Promise<SpriteAssetPayload | null> {
    const tryExt = async (index: number): Promise<SpriteAssetPayload | null> => {
      const ext = entry.extensions[index];
      if (!ext) return null;
      try {
        const buf = await readFile(join(this.#cacheDir, `${entry.path}.${ext}`));
        const contentType = detectImageContentType(buf);
        if (
          contentType &&
          (!entry.requiredContentType || contentType === entry.requiredContentType)
        ) {
          this.#knownLocalPaths.set(entry.path, `${entry.path}.${ext}`);
          return { bytes: buf, contentType };
        }
      } catch {
        // Cache miss.
      }
      return tryExt(index + 1);
    };
    return tryExt(0);
  }

  async #writeCached(entry: SpriteCacheEntry, payload: SpriteAssetPayload): Promise<void> {
    const ext = payload.contentType === "image/gif" ? "gif" : "png";
    const filePath = join(this.#cacheDir, `${entry.path}.${ext}`);
    const tmpPath = `${filePath}.${randomUUID()}.tmp`;
    try {
      await mkdir(dirname(filePath), { recursive: true });
      await writeFile(tmpPath, payload.bytes);
      await rename(tmpPath, filePath);
      this.#knownLocalPaths.set(entry.path, `${entry.path}.${ext}`);
    } catch {
      await unlink(tmpPath).catch(() => undefined);
    }
  }

  async #fetchFromUpstream(entry: SpriteCacheEntry): Promise<SpriteAssetPayload | null> {
    const tryCandidate = async (
      idx: number,
      hadTransientFailure: boolean,
    ): Promise<SpriteAssetPayload | null> => {
      const candidate = entry.candidates[idx];
      if (!candidate) return null;
      let nextTransientFailure = hadTransientFailure;
      try {
        const res = await this.#fetchImpl(candidate.url, AbortSignal.timeout(FETCH_TIMEOUT_MS));
        if (res.ok) {
          const buf = new Uint8Array(await res.arrayBuffer());
          if (buf.length > 0 && buf.length <= MAX_SPRITE_BYTES) {
            const detectedType = detectImageContentType(buf);
            if (
              detectedType &&
              (!entry.requiredContentType || detectedType === entry.requiredContentType)
            ) {
              return {
                bytes: buf,
                contentType: detectedType,
                ...(hadTransientFailure ? { ephemeral: true } : {}),
              };
            }
          }
          nextTransientFailure = true;
        } else if (res.status !== 404) {
          nextTransientFailure = true;
        }
      } catch {
        nextTransientFailure = true;
      }
      return tryCandidate(idx + 1, nextTransientFailure);
    };
    return tryCandidate(0, false);
  }

  async #getSprite(entry: SpriteCacheEntry): Promise<SpriteAssetPayload | null> {
    const key = entry.path;
    const existing = this.#inFlight.get(key);
    if (existing) return existing;

    const promise = (async () => {
      const cached = await this.#readCached(entry);
      if (cached) return cached;

      const cooldownUntil = this.#failedUntilMs.get(key);
      if (cooldownUntil !== undefined && this.#now() < cooldownUntil) return null;

      const fetched = await this.#fetchFromUpstream(entry);
      if (!fetched) {
        this.#failedUntilMs.set(key, this.#now() + FAILURE_COOLDOWN_MS);
        return null;
      }
      this.#failedUntilMs.delete(key);
      if (!fetched.ephemeral) {
        await this.#writeCached(entry, fetched);
      }
      return fetched;
    })().finally(() => {
      this.#inFlight.delete(key);
    });

    this.#inFlight.set(key, promise);
    return promise;
  }

  async getPokemonSprite(req: ParsedPokemonSpriteRequest): Promise<SpriteAssetPayload | null> {
    return this.#getSprite({
      path: pokemonSpriteKey(req),
      extensions: req.variant === "gen5-ani" ? ["gif", "png"] : ["png"],
      candidates: buildUpstreamSpriteCandidates(req),
    });
  }

  async handleRequest(request: Request): Promise<Response> {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response("Method Not Allowed", { status: 405 });
    }
    const pokemon = parsePokemonSpriteUrl(request.url);
    const badgeId = parseBadgeSpriteUrl(request.url);
    const trainerSlug = parseTrainerSpriteUrl(request.url);
    const itemSlug = parseItemSpriteUrl(request.url);
    if (!pokemon && badgeId === null && trainerSlug === null && itemSlug === null) {
      return new Response("Invalid sprite URL", { status: 400 });
    }
    const payload = pokemon
      ? await this.getPokemonSprite(pokemon)
      : badgeId !== null
        ? await this.#getSprite({
            path: `badges/${badgeId}`,
            extensions: ["png"],
            candidates: [
              {
                url: `${POKEAPI_SPRITES_BASE}/badges/${badgeId}.png`,
                contentType: "image/png",
              },
            ],
            requiredContentType: "image/png",
          })
        : trainerSlug !== null
          ? await this.#getSprite({
              path: `trainers/${trainerSlug}`,
              extensions: ["png"],
              candidates: [
                {
                  url: `${SHOWDOWN_TRAINERS_BASE}/${trainerSlug}.png`,
                  contentType: "image/png",
                },
              ],
              requiredContentType: "image/png",
            })
          : await this.#getSprite({
              path: `items/${itemSlug}`,
              extensions: ["png"],
              candidates: [
                {
                  url: `${POKEAPI_SPRITES_BASE}/items/${itemSlug}.png`,
                  contentType: "image/png",
                },
              ],
              requiredContentType: "image/png",
            });
    if (!payload) {
      return new Response("Sprite unavailable", {
        status: 404,
        headers: { "Cache-Control": "no-store" },
      });
    }
    const body =
      request.method === "HEAD"
        ? null
        : new Uint8Array(payload.bytes.buffer, payload.bytes.byteOffset, payload.bytes.byteLength);
    return new Response(body ? Buffer.from(body) : null, {
      status: 200,
      headers: {
        "Content-Type": payload.contentType,
        "Cache-Control": payload.ephemeral ? "no-store" : "public, max-age=31536000, immutable",
      },
    });
  }
}
