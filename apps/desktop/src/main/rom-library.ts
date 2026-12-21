import { randomUUID } from "node:crypto";
import { readdir, stat } from "node:fs/promises";
import { extname, join, resolve } from "node:path";
import {
  formatGameDisplayName,
  matchRomLibraryEntry,
  type RomIdentity,
  type RomLibraryEntry,
  type ScanRomFolderResult,
} from "@lockin/domain";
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
    ...row,
    memoryProfile,
    postPatchCapabilities: getRomPostPatchCapabilities(memoryProfile),
    available,
  };
}

function buildStoredRow(
  prev: StoredRomLibraryRow | null | undefined,
  filePath: string,
  fileStat: { readonly size: number; readonly mtimeMs: number },
  identity: RomIdentity,
  timestamp: number,
): StoredRomLibraryRow {
  return {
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
}

function statFileOrNullEffect(
  filePath: string,
): Effect.Effect<{ readonly size: number; readonly mtimeMs: number } | null> {
  return Effect.tryPromise({
    try: async () => {
      const info = await stat(filePath);
      return info.isFile() ? { size: info.size, mtimeMs: Math.trunc(info.mtimeMs) } : null;
    },
    catch: () => null,
  }).pipe(Effect.orElseSucceed(() => null));
}

function runStoreCall<A>(fn: () => Promise<A>): Effect.Effect<A, RomLibraryError> {
  return Effect.tryPromise({
    try: fn,
    catch: (cause) =>
      new RomLibraryError({ code: "io_failed", message: formatUnknownError(cause), cause }),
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
          if (!fileStat) return toLibraryEntry(row, false);
          if (fileStat.size === row.fileSize && fileStat.mtimeMs === row.mtimeMs) {
            return toLibraryEntry(row, true);
          }
          const inspected = yield* inspectRomFile(row.filePath).pipe(
            Effect.orElseSucceed(() => null),
          );
          if (!inspected) return toLibraryEntry(row, false);
          const updated = buildStoredRow(row, row.filePath, fileStat, inspected, now());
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
      return yield* new RomLibraryError({
        code: "not_found",
        message: `ROM file not found: ${filePath}`,
      });
    }
    const identity = yield* inspectRomFile(filePath);
    if (!detectMemoryProfile(identity)) {
      return yield* new RomLibraryError({
        code: "unsupported_rom",
        message: `Unsupported ROM (${identity.gameCode} rev ${identity.revision}, ${identity.language.toUpperCase()}). Lockin currently supports ${SUPPORTED_LIVE_GAMES_LABEL}.`,
      });
    }

    const existing = yield* runStoreCall(() => store.listRecords());
    const samePath = existing.find((r) => r.filePath.toLowerCase() === filePath.toLowerCase());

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

    const prev = samePath ?? staleSameHash;
    const row = buildStoredRow(
      prev ? { ...prev, filePath: samePath?.filePath ?? filePath } : null,
      filePath,
      fileStat,
      identity,
      now(),
    );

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
    }).pipe(Effect.orElseSucceed(() => null));
    if (!dirEntries) return [];

    const files: string[] = [];
    const subdirs: string[] = [];
    for (const entry of dirEntries) {
      const fullPath = join(dirPath, entry.name);
      if (entry.isFile()) {
        const ext = extname(entry.name).toLowerCase();
        if (ext === ".gba" || ext === ".nds") files.push(resolve(fullPath));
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
      for (const group of nested) files.push(...group);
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
    const files = yield* collectRomFilesInFolderEffect(resolve(rawDirPath), 0);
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
        if (detectMemoryProfile(toRomIdentity(prev)) === null) skippedUnsupported += 1;
        continue;
      }

      const identity = yield* inspectRomFile(filePath).pipe(Effect.orElseSucceed(() => null));
      if (!identity || detectMemoryProfile(identity) === null) {
        skippedUnsupported += 1;
        continue;
      }

      const row = buildStoredRow(prev, filePath, fileStat, identity, now());
      yield* runStoreCall(() => store.upsertRecord(row));
      byLowerPath.set(filePath.toLowerCase(), row);
      if (prev) updated += 1;
      else added += 1;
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

export function formatRomEntryLabel(entry: Pick<RomLibraryEntry, "gameId" | "language">): string {
  return formatGameDisplayName(entry.gameId, entry.language).replace(/^Pokemon\b/, "Pokémon");
}

export const matchRomInLibrary = matchRomLibraryEntry;
