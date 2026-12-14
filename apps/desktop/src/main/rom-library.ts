import { randomUUID } from "node:crypto";
import { readdir, stat } from "node:fs/promises";
import { extname, join, resolve } from "node:path";
import type { RomIdentity, RomLibraryEntry, ScanRomFolderResult } from "@lockin/domain";
import { Effect } from "effect";
import type { StoredRomLibraryRow } from "./db.ts";
import { RomLibraryError, formatUnknownError } from "./errors.ts";
import {
  SUPPORTED_LIVE_GAMES_LABEL,
  detectMemoryProfile,
  getRomPostPatchCapabilities,
} from "./game-profile.ts";
import { inspectRomFile, type RomInspectError } from "./rom.ts";

const MAX_SCAN_DEPTH = 2;

export interface RomLibraryStore {
  readonly listRecords: () => Promise<readonly StoredRomLibraryRow[]>;
  readonly upsertRecord: (row: StoredRomLibraryRow) => Promise<void>;
  readonly updateRecordIfExists: (row: StoredRomLibraryRow) => Promise<void>;
  readonly deleteRecord: (id: string) => Promise<void>;
}

function toRomIdentity(row: StoredRomLibraryRow): RomIdentity {
  return {
    system: row.system,
    gameId: row.gameId,
    headerTitle: row.headerTitle,
    gameCode: row.gameCode,
    makerCode: row.makerCode,
    revision: row.revision,
    language: row.language,
    sizeBytes: row.fileSize,
    sha256: row.sha256,
  };
}

function toLibraryEntry(row: StoredRomLibraryRow, available: boolean): RomLibraryEntry {
  const memoryProfile = detectMemoryProfile(toRomIdentity(row));
  return {
    id: row.id,
    filePath: row.filePath,
    fileSize: row.fileSize,
    mtimeMs: row.mtimeMs,
    sha256: row.sha256,
    system: row.system,
    gameId: row.gameId,
    headerTitle: row.headerTitle,
    gameCode: row.gameCode,
    makerCode: row.makerCode,
    revision: row.revision,
    language: row.language,
    memoryProfile,
    postPatchCapabilities: getRomPostPatchCapabilities(memoryProfile),
    available,
    createdAtMs: row.createdAtMs,
    updatedAtMs: row.updatedAtMs,
  };
}

function statFileOrNullEffect(
  filePath: string,
): Effect.Effect<{ readonly size: number; readonly mtimeMs: number } | null> {
  return Effect.tryPromise({
    try: async () => {
      const info = await stat(filePath);
      if (!info.isFile()) return null;
      return { size: info.size, mtimeMs: Math.trunc(info.mtimeMs) };
    },
    catch: () => null,
  }).pipe(Effect.catch(() => Effect.succeed(null)));
}

function runStoreCall<A>(fn: () => Promise<A>): Effect.Effect<A, RomLibraryError> {
  return Effect.tryPromise({
    try: fn,
    catch: (cause) =>
      new RomLibraryError({
        code: "io_failed",
        message: formatUnknownError(cause),
        cause,
      }),
  });
}

export function refreshRomLibraryEffect(
  store: RomLibraryStore,
  now: () => number = () => Date.now(),
): Effect.Effect<readonly RomLibraryEntry[], RomLibraryError> {
  return Effect.gen(function* () {
    const rows = yield* runStoreCall(() => store.listRecords());
    const entries = yield* Effect.forEach(
      rows,
      (row) =>
        Effect.gen(function* () {
          const fileStat = yield* statFileOrNullEffect(row.filePath);
          if (!fileStat) {
            return toLibraryEntry(row, false);
          }
          if (fileStat.size === row.fileSize && fileStat.mtimeMs === row.mtimeMs) {
            return toLibraryEntry(row, true);
          }
          const inspected = yield* inspectRomFile(row.filePath).pipe(
            Effect.catch(() => Effect.succeed(null)),
          );
          if (!inspected) {
            return toLibraryEntry(row, false);
          }
          const updated: StoredRomLibraryRow = {
            ...row,
            fileSize: fileStat.size,
            mtimeMs: fileStat.mtimeMs,
            sha256: inspected.sha256,
            system: inspected.system,
            gameId: inspected.gameId,
            headerTitle: inspected.headerTitle,
            gameCode: inspected.gameCode,
            makerCode: inspected.makerCode,
            revision: inspected.revision,
            language: inspected.language,
            updatedAtMs: now(),
          };
          yield* runStoreCall(() => store.updateRecordIfExists(updated));
          return toLibraryEntry(updated, true);
        }),
      { concurrency: "unbounded" },
    );
    const remaining = yield* runStoreCall(() => store.listRecords());
    const remainingKeys = new Set(remaining.map((r) => `${r.id}\0${r.filePath}`));
    return entries
      .filter((entry) => remainingKeys.has(`${entry.id}\0${entry.filePath}`))
      .toSorted((a, b) => {
        if (a.available !== b.available) return a.available ? -1 : 1;
        return a.gameId.localeCompare(b.gameId) || a.filePath.localeCompare(b.filePath);
      });
  });
}

export function refreshRomLibrary(
  store: RomLibraryStore,
  now: () => number = () => Date.now(),
): Promise<readonly RomLibraryEntry[]> {
  return Effect.runPromise(refreshRomLibraryEffect(store, now));
}

export function addRomToLibraryEffect(
  rawFilePath: string,
  store: RomLibraryStore,
  now: () => number = () => Date.now(),
): Effect.Effect<RomLibraryEntry, RomLibraryError | RomInspectError> {
  return Effect.gen(function* () {
    const filePath = resolve(rawFilePath);
    const fileStat = yield* statFileOrNullEffect(filePath);
    if (!fileStat) {
      return yield* Effect.fail(
        new RomLibraryError({
          code: "not_found",
          message: `ROM file not found: ${filePath}`,
        }),
      );
    }
    const identity = yield* inspectRomFile(filePath);
    const memoryProfile = detectMemoryProfile(identity);
    if (!memoryProfile) {
      return yield* Effect.fail(
        new RomLibraryError({
          code: "unsupported_rom",
          message: `Unsupported ROM (${identity.gameCode} rev ${identity.revision}, ${identity.language.toUpperCase()}). Lockin currently supports ${SUPPORTED_LIVE_GAMES_LABEL}.`,
        }),
      );
    }

    const existing = yield* runStoreCall(() => store.listRecords());
    const samePath = existing.find((r) => r.filePath.toLowerCase() === filePath.toLowerCase());
    const timestamp = now();

    // If a previously added copy with the same SHA-256 went missing, recover it in place.
    let staleSameHash: StoredRomLibraryRow | null = null;
    if (!samePath) {
      const candidates = existing.filter((r) => r.sha256 === identity.sha256);
      const stats = yield* Effect.forEach(candidates, (c) => statFileOrNullEffect(c.filePath), {
        concurrency: "unbounded",
      });
      for (let i = 0; i < candidates.length; i++) {
        if (stats[i] === null) {
          staleSameHash = candidates[i] ?? null;
          break;
        }
      }
    }

    const row: StoredRomLibraryRow = {
      id: samePath?.id ?? staleSameHash?.id ?? randomUUID(),
      filePath: samePath?.filePath ?? filePath,
      fileSize: fileStat.size,
      mtimeMs: fileStat.mtimeMs,
      sha256: identity.sha256,
      system: identity.system,
      gameId: identity.gameId,
      headerTitle: identity.headerTitle,
      gameCode: identity.gameCode,
      makerCode: identity.makerCode,
      revision: identity.revision,
      language: identity.language,
      createdAtMs: samePath?.createdAtMs ?? staleSameHash?.createdAtMs ?? timestamp,
      updatedAtMs: timestamp,
    };

    if (staleSameHash) {
      const staleId = staleSameHash.id;
      yield* runStoreCall(() => store.deleteRecord(staleId));
    }
    yield* runStoreCall(() => store.upsertRecord(row));
    return toLibraryEntry(row, true);
  });
}

export function addRomToLibrary(
  rawFilePath: string,
  store: RomLibraryStore,
  now: () => number = () => Date.now(),
): Promise<RomLibraryEntry> {
  return Effect.runPromise(addRomToLibraryEffect(rawFilePath, store, now));
}

function collectRomFilesInFolderEffect(
  dirPath: string,
  depth: number,
): Effect.Effect<readonly string[]> {
  return Effect.gen(function* () {
    const dirEntries = yield* Effect.tryPromise({
      try: () => readdir(dirPath, { withFileTypes: true }),
      catch: () => null,
    }).pipe(Effect.catch(() => Effect.succeed(null)));
    if (!dirEntries) return [];

    const files: string[] = [];
    const subdirs: string[] = [];
    for (const entry of dirEntries) {
      const fullPath = join(dirPath, entry.name);
      if (entry.isFile()) {
        const ext = extname(entry.name).toLowerCase();
        if (ext === ".gba" || ext === ".nds") {
          files.push(resolve(fullPath));
        }
      } else if (entry.isDirectory() && depth < MAX_SCAN_DEPTH) {
        subdirs.push(fullPath);
      }
    }
    if (subdirs.length > 0) {
      const nested = yield* Effect.forEach(
        subdirs,
        (sub) => collectRomFilesInFolderEffect(sub, depth + 1),
        { concurrency: "unbounded" },
      );
      for (const group of nested) {
        files.push(...group);
      }
    }
    return files;
  });
}

export function scanRomFolderToLibraryEffect(
  rawDirPath: string,
  store: RomLibraryStore,
  now: () => number = () => Date.now(),
): Effect.Effect<ScanRomFolderResult, RomLibraryError> {
  return Effect.gen(function* () {
    const dirPath = resolve(rawDirPath);
    const files = yield* collectRomFilesInFolderEffect(dirPath, 0);
    const existing = yield* runStoreCall(() => store.listRecords());
    const byLowerPath = new Map(existing.map((r) => [r.filePath.toLowerCase(), r]));

    let added = 0;
    let updated = 0;
    let skippedUnsupported = 0;

    for (const filePath of files) {
      const fileStat = yield* statFileOrNullEffect(filePath);
      if (!fileStat) continue;

      const prev = byLowerPath.get(filePath.toLowerCase());
      if (prev && prev.fileSize === fileStat.size && prev.mtimeMs === fileStat.mtimeMs) {
        if (detectMemoryProfile(toRomIdentity(prev)) === null) {
          skippedUnsupported += 1;
        }
        continue;
      }

      const identity = yield* inspectRomFile(filePath).pipe(
        Effect.catch(() => Effect.succeed(null)),
      );
      if (!identity || detectMemoryProfile(identity) === null) {
        skippedUnsupported += 1;
        continue;
      }

      const timestamp = now();
      const row: StoredRomLibraryRow = {
        id: prev?.id ?? randomUUID(),
        filePath: prev?.filePath ?? filePath,
        fileSize: fileStat.size,
        mtimeMs: fileStat.mtimeMs,
        sha256: identity.sha256,
        system: identity.system,
        gameId: identity.gameId,
        headerTitle: identity.headerTitle,
        gameCode: identity.gameCode,
        makerCode: identity.makerCode,
        revision: identity.revision,
        language: identity.language,
        createdAtMs: prev?.createdAtMs ?? timestamp,
        updatedAtMs: timestamp,
      };
      yield* runStoreCall(() => store.upsertRecord(row));
      byLowerPath.set(filePath.toLowerCase(), row);
      if (prev) {
        updated += 1;
      } else {
        added += 1;
      }
    }

    const entries = yield* refreshRomLibraryEffect(store, now);
    return { added, updated, skippedUnsupported, entries };
  });
}

export function scanRomFolderToLibrary(
  rawDirPath: string,
  store: RomLibraryStore,
  now: () => number = () => Date.now(),
): Promise<ScanRomFolderResult> {
  return Effect.runPromise(scanRomFolderToLibraryEffect(rawDirPath, store, now));
}

const GAME_DISPLAY_NAMES: Readonly<Record<string, string>> = {
  firered: "Pokémon FireRed",
  leafgreen: "Pokémon LeafGreen",
  ruby: "Pokémon Ruby",
  sapphire: "Pokémon Sapphire",
  emerald: "Pokémon Emerald",
  diamond: "Pokémon Diamond",
  pearl: "Pokémon Pearl",
  platinum: "Pokémon Platinum",
  heartgold: "Pokémon HeartGold",
  soulsilver: "Pokémon SoulSilver",
  black: "Pokémon Black",
  white: "Pokémon White",
  black2: "Pokémon Black 2",
  white2: "Pokémon White 2",
};

export function formatRomEntryLabel(entry: Pick<RomLibraryEntry, "gameId" | "language">): string {
  const base = GAME_DISPLAY_NAMES[entry.gameId] ?? entry.gameId;
  return entry.language !== "unknown" ? `${base} (${entry.language.toUpperCase()})` : base;
}

export function matchRomInLibrary(
  entries: readonly RomLibraryEntry[],
  target: {
    readonly gameId: string;
    readonly preferredSha256?: string | null;
    readonly preferredGameCode?: string | null;
    readonly preferredRevision?: number | null;
  },
): RomLibraryEntry | null {
  const eligible = entries.filter(
    (entry) => entry.available && entry.memoryProfile !== null && entry.gameId === target.gameId,
  );
  if (eligible.length === 0) return null;
  if (target.preferredSha256) {
    const exactHash = eligible.find((e) => e.sha256 === target.preferredSha256);
    if (exactHash) return exactHash;
  }
  if (target.preferredGameCode) {
    const exactBuild = eligible.find(
      (e) =>
        e.gameCode === target.preferredGameCode &&
        (target.preferredRevision === null ||
          target.preferredRevision === undefined ||
          e.revision === target.preferredRevision),
    );
    if (exactBuild) return exactBuild;
  }
  return eligible[0] ?? null;
}
