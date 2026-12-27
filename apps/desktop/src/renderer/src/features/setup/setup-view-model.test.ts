import {
  DEFAULT_SYNC_SERVER_URL,
  type RomLibraryEntry,
  type ToolSettings,
  type ToolStatus,
} from "@lockin/domain";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  buildIntervalOptions,
  buildRetentionOptions,
  buildRomLibraryView,
  buildToolsView,
  extractFileName,
  formatFileSize,
  parseSpriteStyle,
  resolveSyncServerDraft,
} from "./setup-view-model.ts";
import { RomLibrarySection } from "./rom-library-section.tsx";
import { SetupView } from "./setup-view.tsx";

function makeRom(overrides: Partial<RomLibraryEntry> = {}): RomLibraryEntry {
  return {
    id: "rom-1",
    filePath: "C:\\ROMs\\Pokemon - Platinum (DE).nds",
    fileSize: 134_217_728,
    mtimeMs: 1_700_000_000_000,
    sha256: "abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789",
    system: "nds",
    gameId: "platinum",
    headerTitle: "POKEMON PL",
    gameCode: "CPUD",
    makerCode: "01",
    revision: 0,
    language: "de",
    memoryProfile: "cpud_rev0",
    postPatchCapabilities: { attackBasedTmCompat: true },
    available: true,
    createdAtMs: 1_700_000_000_000,
    updatedAtMs: 1_700_000_000_000,
    ...overrides,
  };
}

function makeSettings(overrides: Partial<ToolSettings> = {}): ToolSettings {
  return {
    bizhawkPath: "C:\\Tools\\BizHawk\\EmuHawk.exe",
    randomizerJarPath: null,
    javaPath: "java",
    syncServerUrl: DEFAULT_SYNC_SERVER_URL,
    hideUnseenTrainerPokemon: true,
    showStatusEffects: false,
    showAbilitiesAndItems: false,
    spriteStyle: "gen5-animated",
    overlayMode: "auto",
    autoCheckpointEnabled: true,
    autoCheckpointIntervalMinutes: 5,
    autoCheckpointOnMilestones: true,
    autoCheckpointMaxCount: 5,
    ...overrides,
  };
}

describe("buildRomLibraryView", () => {
  it("separates missing file availability from tracking compatibility across all four states", () => {
    const ready = makeRom({
      id: "ready",
      gameId: "platinum",
      available: true,
      memoryProfile: "cpud_rev0",
    });
    const untracked = makeRom({
      id: "untracked",
      gameId: "emerald",
      system: "gba",
      gameCode: "BPEE",
      revision: 1,
      language: "en",
      filePath: "C:\\ROMs\\Emerald.gba",
      available: true,
      memoryProfile: null,
    });
    const missingSupported = makeRom({
      id: "missing-supported",
      gameId: "firered",
      system: "gba",
      gameCode: "BPRD",
      language: "de",
      filePath: "C:\\ROMs\\FireRed.gba",
      available: false,
      memoryProfile: "bprd_rev0",
    });
    const missingUnsupported = makeRom({
      id: "missing-unsupported",
      gameId: "heartgold",
      system: "nds",
      gameCode: "IPKE",
      revision: 10,
      language: "en",
      filePath: "C:\\ROMs\\HeartGold.nds",
      available: false,
      memoryProfile: null,
    });

    const view = buildRomLibraryView([missingUnsupported, untracked, missingSupported, ready]);

    expect(view.totalCount).toBe(4);
    expect(view.presentCount).toBe(2);
    expect(view.missingFileCount).toBe(2);
    expect(view.unsupportedTrackingCount).toBe(2);

    expect(view.presentItems.map((item) => item.id)).toEqual(["ready", "untracked"]);
    expect(view.missingItems.map((item) => item.id)).toEqual([
      "missing-supported",
      "missing-unsupported",
    ]);

    const readyView = view.presentItems[0];
    expect(readyView?.fileAvailability.status).toBe("available");
    expect(readyView?.trackingCompatibility.status).toBe("supported");
    expect(readyView?.trackingCompatibility.profileName).toBe("German Platinum (CPUD rev 0)");

    const untrackedView = view.presentItems[1];
    expect(untrackedView?.fileAvailability.status).toBe("available");
    expect(untrackedView?.trackingCompatibility.status).toBe("unsupported");
    expect(untrackedView?.trackingCompatibility.label).toBe("No live tracking");

    const missingSupportedView = view.missingItems[0];
    expect(missingSupportedView?.fileAvailability.status).toBe("missing");
    expect(missingSupportedView?.trackingCompatibility.status).toBe("supported");

    const missingUnsupportedView = view.missingItems[1];
    expect(missingUnsupportedView?.fileAvailability.status).toBe("missing");
    expect(missingUnsupportedView?.trackingCompatibility.status).toBe("unsupported");
  });

  it("shows filename hints only when multiple ROMs share the same game and language", () => {
    const view = buildRomLibraryView([
      makeRom({
        id: "a",
        gameId: "platinum",
        language: "de",
        filePath: "C:\\ROMs\\plat-clean.nds",
      }),
      makeRom({
        id: "b",
        gameId: "platinum",
        language: "de",
        filePath: "C:\\ROMs\\plat-backup.nds",
      }),
      makeRom({
        id: "c",
        gameId: "firered",
        system: "gba",
        language: "de",
        filePath: "C:\\ROMs\\fr.gba",
      }),
    ]);

    const byId = new Map(view.presentItems.map((item) => [item.id, item]));
    expect(byId.get("a")?.showFileNameHint).toBe(true);
    expect(byId.get("b")?.showFileNameHint).toBe(true);
    expect(byId.get("c")?.showFileNameHint).toBe(false);
  });

  it("enables browse controls at five entries and filters by query and system", () => {
    const entries = [
      makeRom({ id: "1", gameId: "platinum", system: "nds", gameCode: "CPUD" }),
      makeRom({ id: "2", gameId: "firered", system: "gba", gameCode: "BPRD" }),
      makeRom({
        id: "3",
        gameId: "emerald",
        system: "gba",
        gameCode: "BPEE",
        revision: 1,
        memoryProfile: null,
      }),
      makeRom({
        id: "4",
        gameId: "heartgold",
        system: "nds",
        gameCode: "IPKE",
        revision: 10,
        memoryProfile: null,
      }),
      makeRom({
        id: "5",
        gameId: "soulsilver",
        system: "nds",
        gameCode: "IPGE",
        memoryProfile: null,
      }),
    ];

    const unfiltered = buildRomLibraryView(entries);
    expect(unfiltered.showBrowseControls).toBe(true);
    expect(unfiltered.availableSystems).toEqual(["nds", "gba"]);

    const gbaOnly = buildRomLibraryView(entries, { systemFilter: "gba" });
    expect(gbaOnly.presentItems.map((item) => item.id)).toEqual(["2", "3"]);

    const byCode = buildRomLibraryView(entries, { query: "bprd" });
    expect(byCode.presentItems.map((item) => item.id)).toEqual(["2"]);
  });
});

describe("buildToolsView", () => {
  it("reports a neutral checking state while tool status is loading", () => {
    const items = buildToolsView(makeSettings({ bizhawkPath: null }), null);
    expect(
      items.every((item) => item.statusTone === "muted" && item.statusLabel === "Checking..."),
    ).toBe(true);
  });

  it("avoids warning about missing Java when no randomizer JAR is configured", () => {
    const status: ToolStatus = {
      bizhawkOk: true,
      randomizerOk: false,
      javaOk: false,
      javaVersion: null,
    };

    const withoutJar = buildToolsView(makeSettings({ randomizerJarPath: null }), status);
    const javaWithoutJar = withoutJar.find((item) => item.id === "java");
    expect(javaWithoutJar?.statusTone).toBe("muted");
    expect(javaWithoutJar?.statusLabel).toBe("Not detected");

    const withJar = buildToolsView(
      makeSettings({ randomizerJarPath: "C:\\Tools\\PokeRandoZX.jar" }),
      status,
    );
    const javaWithJar = withJar.find((item) => item.id === "java");
    expect(javaWithJar?.statusTone).toBe("warn");
    expect(javaWithJar?.statusLabel).toBe("Required for randomizer");
  });

  it("distinguishes missing configured executable paths from unset tools", () => {
    const status: ToolStatus = {
      bizhawkOk: false,
      randomizerOk: false,
      javaOk: true,
      javaVersion: "openjdk 21.0.4",
    };

    const items = buildToolsView(
      makeSettings({
        bizhawkPath: "C:\\Missing\\EmuHawk.exe",
        randomizerJarPath: null,
      }),
      status,
    );
    expect(items.find((item) => item.id === "bizhawk")?.statusLabel).toBe("File not found");
    expect(items.find((item) => item.id === "randomizer")?.statusLabel).toBe("Optional");
    expect(items.find((item) => item.id === "java")?.statusTone).toBe("ok");
  });
});

describe("formatting and settings helpers", () => {
  it("formats filenames, sizes, sprite styles, sync URLs, and custom checkpoint options", () => {
    expect(extractFileName("C:\\ROMs\\Platinum.nds")).toBe("Platinum.nds");
    expect(extractFileName("/home/roms/firered.gba")).toBe("firered.gba");
    expect(formatFileSize(16 * 1024 * 1024)).toBe("16.0 MB");
    expect(formatFileSize(128 * 1024 * 1024)).toBe("128 MB");
    expect(parseSpriteStyle("game-native")).toBe("game-native");
    expect(parseSpriteStyle("unexpected")).toBe("gen5-animated");
    expect(resolveSyncServerDraft("   ")).toBe(DEFAULT_SYNC_SERVER_URL);
    expect(resolveSyncServerDraft(" https://sync.example.com ")).toBe("https://sync.example.com");
    expect(buildIntervalOptions(7).some((opt) => opt.value === 7)).toBe(true);
    expect(buildRetentionOptions(12).some((opt) => opt.value === 12)).toBe(true);
  });
});

describe("SetupView markup", () => {
  it("renders player-first library and grouped settings without middot separators", () => {
    const html = renderToStaticMarkup(
      createElement(SetupView, {
        settings: makeSettings({ autoCheckpointEnabled: true }),
        toolStatus: {
          bizhawkOk: true,
          randomizerOk: false,
          javaOk: true,
          javaVersion: "openjdk 21.0.4",
        },
        busy: false,
        onPickTool: () => Promise.resolve(),
        onSaveSettingsPatch: () => Promise.resolve(true),
      }),
    );
    const library = renderToStaticMarkup(
      createElement(RomLibrarySection, {
        romLibrary: [
          makeRom({ id: "ready", gameId: "platinum", available: true, memoryProfile: "cpud_rev0" }),
          makeRom({
            id: "untracked",
            gameId: "emerald",
            system: "gba",
            language: "en",
            gameCode: "BPEE",
            revision: 1,
            filePath: "C:\\ROMs\\Emerald.gba",
            available: true,
            memoryProfile: null,
          }),
          makeRom({
            id: "missing",
            gameId: "firered",
            system: "gba",
            language: "de",
            gameCode: "BPRD",
            filePath: "C:\\ROMs\\FireRed.gba",
            available: false,
            memoryProfile: "bprd_rev0",
          }),
        ],
        busy: false,

        onAddRomToLibrary: () => Promise.resolve(null),
        onScanRomFolder: () => Promise.resolve(),
        onRemoveRomFromLibrary: () => Promise.resolve(true),
      }),
    );

    expect(library).toContain("ROM Library");
    expect(library).toContain("Pokémon Platinum");
    expect(library).toContain("Pokémon Emerald");
    expect(library).toContain("No live tracking");
    expect(library).toContain("Missing files");
    expect(library).toContain("File missing");
    expect(html).toContain("Tools");
    expect(html).toContain("Display");
    expect(html).toContain("Backups");
    expect(html.indexOf("Light theme")).toBeGreaterThan(html.indexOf("Display"));
    expect(html.indexOf("Light theme")).toBeLessThan(html.indexOf("Backups"));
    expect(library).toContain("Details for Pokémon Platinum");
    expect(library).not.toContain("Remove from library");
    expect(html).toContain("Soul Link");
    expect(html).toContain("Auto-checkpoints");
    expect(html + library).not.toContain("·");
    expect(library).not.toContain("C:\\ROMs\\Pokemon - Platinum (DE).nds");
  });

  it("hides dependent checkpoint cadence controls when auto-checkpoints are disabled", () => {
    const html = renderToStaticMarkup(
      createElement(SetupView, {
        settings: makeSettings({ autoCheckpointEnabled: false }),
        toolStatus: {
          bizhawkOk: true,
          randomizerOk: true,
          javaOk: true,
          javaVersion: "openjdk 21.0.4",
        },
        busy: false,
        onPickTool: () => Promise.resolve(),
        onSaveSettingsPatch: () => Promise.resolve(true),
      }),
    );
    const library = renderToStaticMarkup(
      createElement(RomLibrarySection, {
        romLibrary: [],
        busy: false,

        onAddRomToLibrary: () => Promise.resolve(null),
        onScanRomFolder: () => Promise.resolve(),
        onRemoveRomFromLibrary: () => Promise.resolve(true),
      }),
    );

    expect(library).toContain("No games added yet");
    expect(html).not.toContain("Auto-checkpoint interval");
    expect(html).not.toContain("Save on badges and catches");
  });
});
