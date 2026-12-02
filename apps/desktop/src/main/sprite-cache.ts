import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

export const LOCKIN_SPRITE_SCHEME = "lockin-sprite";

const POKEAPI_SPRITES_BASE =
  "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon";

const MAX_SPECIES_ID = 1025;
const MAX_SPRITE_BYTES = 2 * 1024 * 1024; // 2 MiB safety cap
const FETCH_TIMEOUT_MS = 8_000;
const FAILURE_COOLDOWN_MS = 30_000;

export type SpriteVariant = "gen5-ani" | "gen5" | "frlg" | "emerald" | "platinum" | "icon";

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

const VALID_VARIANTS = new Set<string>(["gen5-ani", "gen5", "frlg", "emerald", "platinum", "icon"]);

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

export function buildUpstreamSpriteCandidates(
  req: ParsedPokemonSpriteRequest,
): readonly UpstreamCandidate[] {
  const { variant, shiny, speciesId } = req;
  const shinyPath = shiny ? "shiny/" : "";
  const gen5Static: UpstreamCandidate = {
    url: `${POKEAPI_SPRITES_BASE}/versions/generation-v/black-white/${shinyPath}${speciesId}.png`,
    contentType: "image/png",
  };
  const defaultStatic: UpstreamCandidate = {
    url: `${POKEAPI_SPRITES_BASE}/${shinyPath}${speciesId}.png`,
    contentType: "image/png",
  };

  switch (variant) {
    case "gen5-ani":
      return [
        {
          url: `${POKEAPI_SPRITES_BASE}/versions/generation-v/black-white/animated/${shinyPath}${speciesId}.gif`,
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
          url: `${POKEAPI_SPRITES_BASE}/versions/generation-iii/firered-leafgreen/${shinyPath}${speciesId}.png`,
          contentType: "image/png",
        },
        {
          url: `${POKEAPI_SPRITES_BASE}/versions/generation-iii/emerald/${shinyPath}${speciesId}.png`,
          contentType: "image/png",
        },
        gen5Static,
        defaultStatic,
      ];
    case "emerald":
      return [
        {
          url: `${POKEAPI_SPRITES_BASE}/versions/generation-iii/emerald/${shinyPath}${speciesId}.png`,
          contentType: "image/png",
        },
        gen5Static,
        defaultStatic,
      ];
    case "platinum":
      return [
        {
          url: `${POKEAPI_SPRITES_BASE}/versions/generation-iv/platinum/${shinyPath}${speciesId}.png`,
          contentType: "image/png",
        },
        gen5Static,
        defaultStatic,
      ];
    case "icon":
    default:
      return [
        {
          url: `${POKEAPI_SPRITES_BASE}/versions/generation-vii/icons/${speciesId}.png`,
          contentType: "image/png",
        },
        {
          url: `${POKEAPI_SPRITES_BASE}/versions/generation-viii/sword-shield/icons/${speciesId}.png`,
          contentType: "image/png",
        },
        defaultStatic,
      ];
  }
}

const PNG_IEND_TRAILER = [0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82];

export function detectImageContentType(bytes: Uint8Array): "image/gif" | "image/png" | null {
  // Valid PNG: 8B signature + 25B IHDR + 12B IEND minimum, ending with the IEND chunk.
  if (
    bytes.length >= 45 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a &&
    bytes[12] === 0x49 &&
    bytes[13] === 0x48 &&
    bytes[14] === 0x44 &&
    bytes[15] === 0x52
  ) {
    const iendOffset = bytes.length - PNG_IEND_TRAILER.length;
    if (PNG_IEND_TRAILER.every((b, idx) => bytes[iendOffset + idx] === b)) {
      return "image/png";
    }
    return null;
  }
  // Valid GIF: 6B GIF87a/GIF89a header + 7B logical screen descriptor + trailer byte 0x3B.
  if (
    bytes.length >= 14 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61 &&
    bytes[bytes.length - 1] === 0x3b
  ) {
    return "image/gif";
  }
  return null;
}

export type SpriteFetcher = (url: string, signal: AbortSignal) => Promise<Response>;

export class SpriteCache {
  readonly #cacheDir: string;
  readonly #fetchImpl: SpriteFetcher;
  readonly #now: () => number;
  readonly #inFlight = new Map<string, Promise<SpriteAssetPayload | null>>();
  readonly #failedUntilMs = new Map<string, number>();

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

  #cacheKey(req: ParsedPokemonSpriteRequest): string {
    return `${req.variant}/${req.shiny ? "shiny" : "normal"}/${req.speciesId}`;
  }

  #cachePath(req: ParsedPokemonSpriteRequest, ext: "gif" | "png"): string {
    return join(
      this.#cacheDir,
      "pokemon",
      req.variant,
      req.shiny ? "shiny" : "normal",
      `${req.speciesId}.${ext}`,
    );
  }

  async #readCached(req: ParsedPokemonSpriteRequest): Promise<SpriteAssetPayload | null> {
    const exts: readonly ("gif" | "png")[] = req.variant === "gen5-ani" ? ["gif", "png"] : ["png"];
    const tryExt = async (idx: number): Promise<SpriteAssetPayload | null> => {
      const ext = exts[idx];
      if (!ext) return null;
      try {
        const buf = await readFile(this.#cachePath(req, ext));
        const contentType = detectImageContentType(buf);
        if (contentType) {
          return { bytes: buf, contentType };
        }
      } catch {
        // Cache miss.
      }
      return tryExt(idx + 1);
    };
    return tryExt(0);
  }

  async #writeCached(req: ParsedPokemonSpriteRequest, payload: SpriteAssetPayload): Promise<void> {
    const ext = payload.contentType === "image/gif" ? "gif" : "png";
    const filePath = this.#cachePath(req, ext);
    const tmpPath = `${filePath}.${randomUUID()}.tmp`;
    try {
      await mkdir(dirname(filePath), { recursive: true });
      await writeFile(tmpPath, payload.bytes);
      await rename(tmpPath, filePath);
    } catch {
      await unlink(tmpPath).catch(() => undefined);
    }
  }

  async #fetchFromUpstream(req: ParsedPokemonSpriteRequest): Promise<SpriteAssetPayload | null> {
    const candidates = buildUpstreamSpriteCandidates(req);
    const tryCandidate = async (
      idx: number,
      hadTransientFailure: boolean,
    ): Promise<SpriteAssetPayload | null> => {
      const candidate = candidates[idx];
      if (!candidate) return null;
      let nextTransientFailure = hadTransientFailure;
      try {
        const res = await this.#fetchImpl(candidate.url, AbortSignal.timeout(FETCH_TIMEOUT_MS));
        if (res.ok) {
          const buf = new Uint8Array(await res.arrayBuffer());
          if (buf.length > 0 && buf.length <= MAX_SPRITE_BYTES) {
            const detectedType = detectImageContentType(buf);
            if (detectedType) {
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

  async getPokemonSprite(req: ParsedPokemonSpriteRequest): Promise<SpriteAssetPayload | null> {
    const cached = await this.#readCached(req);
    if (cached) return cached;

    const key = this.#cacheKey(req);
    const cooldownUntil = this.#failedUntilMs.get(key);
    if (cooldownUntil !== undefined && this.#now() < cooldownUntil) {
      return null;
    }

    const existing = this.#inFlight.get(key);
    if (existing) return existing;

    const promise = (async () => {
      const fetched = await this.#fetchFromUpstream(req);
      if (!fetched) {
        this.#failedUntilMs.set(key, this.#now() + FAILURE_COOLDOWN_MS);
        return null;
      }
      this.#failedUntilMs.delete(key);
      if (!fetched.ephemeral) {
        await this.#writeCached(req, fetched);
      }
      return fetched;
    })().finally(() => {
      this.#inFlight.delete(key);
    });

    this.#inFlight.set(key, promise);
    return promise;
  }

  async handleRequest(request: Request): Promise<Response> {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response("Method Not Allowed", { status: 405 });
    }
    const parsed = parsePokemonSpriteUrl(request.url);
    if (!parsed) {
      return new Response("Invalid sprite URL", { status: 400 });
    }
    const payload = await this.getPokemonSprite(parsed);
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
