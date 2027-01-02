import { mkdtemp, rm, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { makeFakeGbaRom, makeFakeNdsRom } from "./rom-test-fixtures.ts";
import type { StoredRomLibraryRow } from "./db.ts";
import {
  addRomToLibrary,
  matchRomInLibrary,
  refreshRomLibrary,
  scanRomFolderToLibrary,
  type RomLibraryStore,
} from "./rom-library.ts";

const tempDirs: string[] = [];

afterEach(async () => {
  const dirs = tempDirs.splice(0, tempDirs.length);
  await Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true })));
});

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "lockin-romlib-"));
  tempDirs.push(dir);
  return dir;
}

function makeMemoryStore(): RomLibraryStore {
  const rows = new Map<string, StoredRomLibraryRow>();
  return {
    listRecords: async () => [...rows.values()],
    upsertRecord: async (row) => {
      rows.set(row.filePath.toLowerCase(), row);
    },
    updateRecordIfExists: async (row) => {
      for (const [key, value] of rows.entries()) {
        if (value.id === row.id && value.filePath === row.filePath) {
          rows.set(key, row);
          return;
        }
      }
    },
    deleteRecord: async (id) => {
      for (const [key, value] of rows.entries()) {
        if (value.id === id) rows.delete(key);
      }
    },
  };
}

describe("ROM Library", () => {
  it.each([
    {
      gameId: "emerald",
      en: "BPEE",
      de: "BPED",
      profile: "bpee_rev0",
      system: "gba",
      make: makeFakeGbaRom,
      title: "POKEMON EMER",
    },
    {
      gameId: "black2",
      en: "IREO",
      de: "IRED",
      profile: "ireo_rev0",
      system: "nds",
      make: makeFakeNdsRom,
      title: "POKEMON B2",
    },
  ] as const)(
    "indexes $en and prefers an exact Soul Link hash before falling back to $de",
    async ({ gameId, en, de, profile, system, make, title }) => {
      const dir = await makeTempDir();
      const store = makeMemoryStore();
      const add = async (code: string, revision = 0) => {
        const path = join(dir, code + revision + "." + system);
        await writeFile(path, make(title, code, revision));
        return addRomToLibrary(path, store);
      };
      const german = await add(de);
      const english = await add(en);
      expect(english).toMatchObject({
        gameId,
        memoryProfile: profile,
        language: "en",
        postPatchCapabilities: { attackBasedTmCompat: true },
      });
      await expect(add(en, 1)).rejects.toThrow(/Unsupported ROM/);
      const target = { gameId, preferredSha256: english.sha256 };
      expect(matchRomInLibrary([german, english], target)).toBe(english);
      expect(matchRomInLibrary([german], target)).toBe(german);
      expect(matchRomInLibrary([english], { gameId, preferredSha256: german.sha256 })).toBe(
        english,
      );
    },
  );
  it("pairs English and German HGSS builds while retaining the selected edition and revision", async () => {
    const dir = await makeTempDir();
    const store = makeMemoryStore();
    const add = async (code: string, revision = 0) => {
      const path = join(dir, code + revision + ".nds");
      await writeFile(path, makeFakeNdsRom("POKEMON", code, revision));
      return addRomToLibrary(path, store);
    };
    const hg = await add("IPKE");
    const ss = await add("IPGE");
    const de = await add("IPGD");
    expect(hg).toMatchObject({ language: "en", memoryProfile: "ipke_rev0" });
    expect(ss).toMatchObject({ language: "en", memoryProfile: "ipge_rev0" });
    expect(de).toMatchObject({ language: "de", memoryProfile: "ipgd_rev0" });
    expect(
      matchRomInLibrary([hg, ss, de], { gameId: "soulsilver", preferredGameCode: "IPGD" }),
    ).toBe(de);
    expect(matchRomInLibrary([hg, de], { gameId: "soulsilver", preferredSha256: hg.sha256 })).toBe(
      de,
    );
    expect(matchRomInLibrary([de], { gameId: "heartgold" })).toBe(de);
    expect(matchRomInLibrary([hg], { gameId: "soulsilver" })).toBe(hg);
    expect(matchRomInLibrary([ss], { gameId: "platinum" })).toBeNull();
    await expect(add("IPKE", 10)).rejects.toThrow();
    const hgDe = await add("IPKD");
    expect(hgDe).toMatchObject({ language: "de", memoryProfile: "ipkd_rev0" });
    for (const gold of [hg, hgDe]) {
      for (const silver of [ss, de]) {
        expect(
          matchRomInLibrary([silver], { gameId: gold.gameId, preferredGameCode: gold.gameCode }),
        ).toBe(silver);
        expect(
          matchRomInLibrary([gold], { gameId: silver.gameId, preferredGameCode: silver.gameCode }),
        ).toBe(gold);
      }
    }
    await expect(add("IPKD", 1)).rejects.toThrow();
  });

  it("prefers the selected Kanto edition and accepts the sister build for Soul Link", async () => {
    const dir = await makeTempDir();
    const store = makeMemoryStore();
    const leafPath = join(dir, "leaf.gba");
    const firePath = join(dir, "fire.gba");
    await writeFile(leafPath, makeFakeGbaRom("POKEMON LEAF", "BPGD"));
    await writeFile(firePath, makeFakeGbaRom("POKEMON FIRE", "BPRD"));
    const leaf = await addRomToLibrary(leafPath, store);
    const fire = await addRomToLibrary(firePath, store);
    expect(leaf).toMatchObject({
      gameId: "leafgreen",
      memoryProfile: "bpgd_rev0",
      postPatchCapabilities: { attackBasedTmCompat: true },
    });
    expect(
      matchRomInLibrary([fire, leaf], { gameId: "leafgreen", preferredSha256: fire.sha256 }),
    ).toBe(leaf);
    expect(matchRomInLibrary([fire], { gameId: "leafgreen" })).toBe(fire);
    expect(matchRomInLibrary([leaf], { gameId: "firered" })).toBe(leaf);
    expect(matchRomInLibrary([leaf], { gameId: "platinum" })).toBeNull();
    expect(matchRomInLibrary([{ ...leaf, available: false }], { gameId: "firered" })).toBeNull();
  });

  it("adds supported ROMs, rejects unsupported builds, tracks missing files, and recovers moved copies by hash", async () => {
    const dir = await makeTempDir();
    const store = makeMemoryStore();

    const supportedPath = join(dir, "firered-de.gba");
    const unsupportedRevPath = join(dir, "firered-en.gba");
    await writeFile(supportedPath, makeFakeGbaRom("POKEMON FIRE", "BPRD", 0));
    await writeFile(unsupportedRevPath, makeFakeGbaRom("POKEMON FIRE", "BPRE", 1));

    const entry = await addRomToLibrary(supportedPath, store);
    expect(entry.gameId).toBe("firered");
    expect(entry.memoryProfile).toBe("bprd_rev0");
    expect(entry.available).toBe(true);

    const emeraldPath = join(dir, "emerald-de.gba");
    await writeFile(emeraldPath, makeFakeGbaRom("POKEMON EMER", "BPED", 0));
    const emeraldEntry = await addRomToLibrary(emeraldPath, store);
    expect(emeraldEntry).toMatchObject({
      gameId: "emerald",
      memoryProfile: "bped_rev0",
      postPatchCapabilities: { attackBasedTmCompat: true },
    });

    await expect(addRomToLibrary(unsupportedRevPath, store)).rejects.toThrow(/Unsupported ROM/);

    // Deleting the file marks it unavailable without crashing
    await unlink(supportedPath);
    const afterDelete = await refreshRomLibrary(store);
    expect(afterDelete).toHaveLength(2);
    expect(afterDelete.find((r) => r.gameId === "firered")?.available).toBe(false);
    expect(afterDelete.find((r) => r.gameId === "emerald")?.available).toBe(true);

    // Re-adding the same ROM from a new path recovers the entry in place (same ID, no duplicate row)
    const movedPath = join(dir, "moved-firered-de.gba");
    await writeFile(movedPath, makeFakeGbaRom("POKEMON FIRE", "BPRD", 0));
    const recovered = await addRomToLibrary(movedPath, store);
    expect(recovered.id).toBe(entry.id);
    expect(recovered.filePath).toBe(movedPath);
    expect(recovered.available).toBe(true);
    expect(await refreshRomLibrary(store)).toHaveLength(2);
  });

  it("scans a folder on user request, skips unsupported ROMs, and matches preferred SHA-256 first", async () => {
    const dir = await makeTempDir();
    const store = makeMemoryStore();

    const platA = join(dir, "platin-a.nds");
    const platB = join(dir, "platin-b.nds");
    const unsupported = join(dir, "platinum-en.nds");
    const romA = makeFakeNdsRom("POKEMON PL", "CPUD", 0);
    const romB = makeFakeNdsRom("POKEMON PL", "CPUD", 0);
    romB[0x1ff] = 0x42; // different SHA-256, still valid CPUD rev0

    await writeFile(platA, romA);
    await writeFile(platB, romB);
    await writeFile(unsupported, makeFakeNdsRom("POKEMON PL", "CPUE", 10));

    const scan = await scanRomFolderToLibrary(dir, store);
    expect(scan.added).toBe(2);
    expect(scan.skippedUnsupported).toBe(1);
    expect(scan.entries).toHaveLength(2);

    const entryB = scan.entries.find((e) => e.filePath === platB);
    expect(entryB).toBeDefined();
    const matched = matchRomInLibrary(scan.entries, {
      gameId: "platinum",
      preferredSha256: entryB?.sha256 ?? null,
    });
    expect(matched?.filePath).toBe(platB);
  });

  it("never resurrects a ROM entry deleted while refreshRomLibrary is re-hashing a modified file", async () => {
    const dir = await makeTempDir();
    const baseStore = makeMemoryStore();
    const romPath = join(dir, "plat.nds");
    const romBytes = makeFakeNdsRom("POKEMON PL", "CPUD", 0);
    await writeFile(romPath, romBytes);

    const added = await addRomToLibrary(romPath, baseStore);

    // Modify file size so refreshRomLibrary must re-hash it.
    const modified = new Uint8Array(romBytes.length + 16);
    modified.set(romBytes);
    await writeFile(romPath, modified);

    // Simulate Remove arriving concurrently before updateRecordIfExists runs.
    const racingStore: RomLibraryStore = {
      ...baseStore,
      updateRecordIfExists: async (row) => {
        await baseStore.deleteRecord(added.id);
        await baseStore.updateRecordIfExists(row);
      },
    };

    const refreshed = await refreshRomLibrary(racingStore);
    expect(refreshed).toHaveLength(0);
    expect(await baseStore.listRecords()).toHaveLength(0);
  });
});
