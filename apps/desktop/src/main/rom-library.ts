import { randomUUID } from "node:crypto";
import { readdir, stat } from "node:fs/promises";
import { extname, join, resolve } from "node:path";
import type { RomIdentity, RomLibraryEntry, ScanRomFolderResult } from "@lockin/domain";
import { Effect } from "effect";
import type { StoredRomLibraryRow } from "./db.ts";
import { SUPPORTED_LIVE_GAMES_LABEL, detectMemoryProfile } from "./game-profile.ts";
import { inspectRomFile } from "./rom.ts";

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
    memoryProfile: detectMemoryProfile(toRomIdentity(row)),
    available,
    createdAtMs: row.createdAtMs,
    updatedAtMs: row.updatedAtMs,
  };
}

async function statFileOrNull(
  filePath: string,
): Promise<{ readonly size: number; readonly mtimeMs: number } | null> {
  try {
    const info = await stat(filePath);
    if (!info.isFile()) return null;
    return { size: info.size, mtimeMs: Math.trunc(info.mtimeMs) };
  } catch {
    return null;
  }
}

export async function refreshRomLibrary(
  store: RomLibraryStore,
  now: () => number = () => Date.now(),
): Promise<readonly RomLibraryEntry[]> {
  const rows = await store.listRecords();
  const entries = await Promise.all(
    rows.map(async (row): Promise<RomLibraryEntry> => {
      const fileStat = await statFileOrNull(row.filePath);
      if (!fileStat) {
        return toLibraryEntry(row, false);
      }
      if (fileStat.size === row.fileSize && fileStat.mtimeMs === row.mtimeMs) {
        return toLibraryEntry(row, true);
      }
      try {
        const identity = await Effect.runPromise(inspectRomFile(row.filePath));
        const updated: StoredRomLibraryRow = {
          ...row,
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
          updatedAtMs: now(),
        };
        await store.updateRecordIfExists(updated);
        return toLibraryEntry(updated, true);
      } catch {
        return toLibraryEntry(row, false);
      }
    }),
  );
  const remainingKeys = new Set((await store.listRecords()).map((r) => `${r.id}\0${r.filePath}`));
  return entries
    .filter((entry) => remainingKeys.has(`${entry.id}\0${entry.filePath}`))
    .toSorted((a, b) => {
      if (a.available !== b.available) return a.available ? -1 : 1;
      return a.gameId.localeCompare(b.gameId) || a.filePath.localeCompare(b.filePath);
    });
}

export async function addRomToLibrary(
  rawFilePath: string,
  store: RomLibraryStore,
  now: () => number = () => Date.now(),
): Promise<RomLibraryEntry> {
  const filePath = resolve(rawFilePath);
  const fileStat = await statFileOrNull(filePath);
  if (!fileStat) {
    throw new Error(`ROM file not found: ${filePath}`);
  }
  const identity = await Effect.runPromise(inspectRomFile(filePath));
  const memoryProfile = detectMemoryProfile(identity);
  if (!memoryProfile) {
    throw new Error(
      `Unsupported ROM (${identity.gameCode} rev ${identity.revision}, ${identity.language.toUpperCase()}). Lockin currently supports ${SUPPORTED_LIVE_GAMES_LABEL}.`,
    );
  }

  const existing = await store.listRecords();
  const samePath = existing.find((r) => r.filePath.toLowerCase() === filePath.toLowerCase());
  const timestamp = now();

  // If a previously added copy with the same SHA-256 went missing, recover it in place.
  let staleSameHash: StoredRomLibraryRow | null = null;
  if (!samePath) {
    const candidates = existing.filter((r) => r.sha256 === identity.sha256);
    const stats = await Promise.all(candidates.map((c) => statFileOrNull(c.filePath)));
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
    await store.deleteRecord(staleSameHash.id);
  }
  await store.upsertRecord(row);
  return toLibraryEntry(row, true);
}

async function collectRomFilesInFolder(dirPath: string, depth: number): Promise<readonly string[]> {
  let dirEntries;
  try {
    dirEntries = await readdir(dirPath, { withFileTypes: true });
  } catch {
    return [];
  }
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
    const nested = await Promise.all(subdirs.map((sub) => collectRomFilesInFolder(sub, depth + 1)));
    for (const group of nested) {
      files.push(...group);
    }
  }
  return files;
}

export async function scanRomFolderToLibrary(
  rawDirPath: string,
  store: RomLibraryStore,
  now: () => number = () => Date.now(),
): Promise<ScanRomFolderResult> {
  const dirPath = resolve(rawDirPath);
  const files = await collectRomFilesInFolder(dirPath, 0);
  const existing = await store.listRecords();
  const byLowerPath = new Map(existing.map((r) => [r.filePath.toLowerCase(), r]));

  let added = 0;
  let updated = 0;
  let skippedUnsupported = 0;

  const processFile = async (idx: number): Promise<void> => {
    const filePath = files[idx];
    if (!filePath) return;
    const fileStat = await statFileOrNull(filePath);
    if (fileStat) {
      const prev = byLowerPath.get(filePath.toLowerCase());
      if (prev && prev.fileSize === fileStat.size && prev.mtimeMs === fileStat.mtimeMs) {
        if (detectMemoryProfile(toRomIdentity(prev)) === null) {
          skippedUnsupported += 1;
        }
      } else {
        try {
          const identity = await Effect.runPromise(inspectRomFile(filePath));
          if (detectMemoryProfile(identity) === null) {
            skippedUnsupported += 1;
          } else {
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
            await store.upsertRecord(row);
            byLowerPath.set(filePath.toLowerCase(), row);
            if (prev) {
              updated += 1;
            } else {
              added += 1;
            }
          }
        } catch {
          skippedUnsupported += 1;
        }
      }
    }
    await processFile(idx + 1);
  };

  await processFile(0);
  const entries = await refreshRomLibrary(store, now);
  return { added, updated, skippedUnsupported, entries };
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
