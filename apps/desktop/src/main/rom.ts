import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { open, stat } from "node:fs/promises";
import { extname } from "node:path";
import type { GameId, GameSystem, RomIdentity, RomLanguage } from "@lockin/domain";
import { Data, Effect } from "effect";

export class RomInspectError extends Data.TaggedError("RomInspectError")<{
  readonly message: string;
  readonly cause?: unknown;
}> {}

const GAME_PREFIX_MAP: Readonly<Record<string, GameId>> = {
  BPR: "firered",
  BPG: "leafgreen",
  AXV: "ruby",
  AXP: "sapphire",
  BPE: "emerald",
  ADA: "diamond",
  APA: "pearl",
  CPU: "platinum",
  IPK: "heartgold",
  IPG: "soulsilver",
  IRB: "black",
  IRA: "white",
  IRE: "black2",
  IRD: "white2",
};

const GEN5_PREFIXES = new Set(["IRB", "IRA", "IRE", "IRD"]);

const LANGUAGE_MAP: Readonly<Record<string, RomLanguage>> = {
  E: "en",
  D: "de",
  F: "fr",
  S: "es",
  I: "it",
  J: "jp",
  P: "eu",
};

function cleanAscii(bytes: Uint8Array): string {
  let out = "";
  for (const byte of bytes) {
    if (byte === 0) break;
    if (byte >= 0x20 && byte <= 0x7e) {
      out += String.fromCharCode(byte);
    }
  }
  return out.trim();
}

function resolveGameId(gameCode: string): GameId {
  if (gameCode.length < 3) return "unknown";
  return GAME_PREFIX_MAP[gameCode.slice(0, 3)] ?? "unknown";
}

function resolveLanguage(gameCode: string): RomLanguage {
  if (gameCode.length < 4) return "unknown";
  const prefix = gameCode.slice(0, 3);
  const region = gameCode.slice(3, 4);
  // Gen V USA/Europe English cartridges use region code 'O' (e.g., IRBO, IRAO, IREO, IRDO).
  if (region === "O") {
    return GEN5_PREFIXES.has(prefix) ? "en" : "eu";
  }
  return LANGUAGE_MAP[region] ?? "unknown";
}

export function parseGbaHeader(header: Uint8Array): {
  readonly headerTitle: string;
  readonly gameCode: string;
  readonly makerCode: string;
  readonly revision: number;
  readonly gameId: GameId;
  readonly language: RomLanguage;
} | null {
  if (header.length < 0xc0) return null;
  // GBA header complement check: -(sum(0xA0..0xBC) + 0x19) & 0xFF === header[0xBD]
  let sum = 0;
  for (let i = 0xa0; i <= 0xbc; i++) {
    sum += header[i] ?? 0;
  }
  const expectedChecksum = (-(sum + 0x19) & 0xff) >>> 0;
  if (expectedChecksum !== header[0xbd]) return null;

  const headerTitle = cleanAscii(header.subarray(0xa0, 0xac));
  const gameCode = cleanAscii(header.subarray(0xac, 0xb0));
  const makerCode = cleanAscii(header.subarray(0xb0, 0xb2));
  const revision = header[0xbc] ?? 0;
  return {
    headerTitle,
    gameCode,
    makerCode,
    revision,
    gameId: resolveGameId(gameCode),
    language: resolveLanguage(gameCode),
  };
}

export function parseNdsHeader(header: Uint8Array): {
  readonly headerTitle: string;
  readonly gameCode: string;
  readonly makerCode: string;
  readonly revision: number;
  readonly gameId: GameId;
  readonly language: RomLanguage;
} | null {
  if (header.length < 0x160) return null;
  const headerTitle = cleanAscii(header.subarray(0x00, 0x0c));
  const gameCode = cleanAscii(header.subarray(0x0c, 0x10));
  const makerCode = cleanAscii(header.subarray(0x10, 0x12));
  const revision = header[0x1e] ?? 0;
  if (gameCode.length !== 4 || !/^[A-Z0-9]{4}$/.test(gameCode)) return null;
  return {
    headerTitle,
    gameCode,
    makerCode,
    revision,
    gameId: resolveGameId(gameCode),
    language: resolveLanguage(gameCode),
  };
}

function hashFileSha256(filePath: string): Promise<string> {
  return new Promise((resolvePromise, rejectPromise) => {
    const hash = createHash("sha256");
    const stream = createReadStream(filePath);
    stream.on("data", (chunk) => {
      hash.update(chunk);
    });
    stream.on("end", () => {
      resolvePromise(hash.digest("hex"));
    });
    stream.on("error", rejectPromise);
  });
}

export interface RomHeaderInfo {
  readonly system: GameSystem;
  readonly gameId: GameId;
  readonly headerTitle: string;
  readonly gameCode: string;
  readonly makerCode: string;
  readonly revision: number;
  readonly language: RomLanguage;
  readonly sizeBytes: number;
}

export function inspectRomHeader(filePath: string): Effect.Effect<RomHeaderInfo, RomInspectError> {
  return Effect.tryPromise({
    try: async () => {
      const ext = extname(filePath).toLowerCase();
      let system: GameSystem;
      if (ext === ".gba") {
        system = "gba";
      } else if (ext === ".nds") {
        system = "nds";
      } else {
        throw new Error(`Unsupported ROM extension "${ext}". Expected .gba or .nds.`);
      }

      const info = await stat(filePath);
      if (!info.isFile()) {
        throw new Error("Selected ROM path is not a regular file.");
      }

      const minHeaderSize = system === "gba" ? 0xc0 : 0x160;
      const handle = await open(filePath, "r");
      const buffer = new Uint8Array(0x200);
      let bytesRead = 0;
      try {
        const result = await handle.read(buffer, 0, buffer.length, 0);
        bytesRead = result.bytesRead;
      } finally {
        await handle.close();
      }

      if (bytesRead < minHeaderSize) {
        throw new Error(`ROM file is too small to contain a valid ${system.toUpperCase()} header.`);
      }

      const header = buffer.subarray(0, bytesRead);
      const parsed = system === "gba" ? parseGbaHeader(header) : parseNdsHeader(header);
      if (!parsed) {
        throw new Error(`File does not have a valid ${system.toUpperCase()} ROM header.`);
      }

      return {
        system,
        gameId: parsed.gameId,
        headerTitle: parsed.headerTitle,
        gameCode: parsed.gameCode,
        makerCode: parsed.makerCode,
        revision: parsed.revision,
        language: parsed.language,
        sizeBytes: info.size,
      };
    },
    catch: (cause) =>
      new RomInspectError({
        message: cause instanceof Error ? cause.message : String(cause),
        cause,
      }),
  });
}

export function inspectRomFile(filePath: string): Effect.Effect<RomIdentity, RomInspectError> {
  return Effect.gen(function* () {
    const header = yield* inspectRomHeader(filePath);
    const sha256 = yield* Effect.tryPromise({
      try: () => hashFileSha256(filePath),
      catch: (cause) =>
        new RomInspectError({
          message: cause instanceof Error ? cause.message : String(cause),
          cause,
        }),
    });
    return {
      ...header,
      sha256,
    };
  });
}
