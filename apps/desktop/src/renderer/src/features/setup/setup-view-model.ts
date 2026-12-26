import {
  DEFAULT_SYNC_SERVER_URL,
  MEMORY_PROFILE_META,
  formatMemoryProfileList,
  type GameId,
  type GameSystem,
  type MemoryProfileId,
  type OverlayMode,
  type RomLanguage,
  type RomLibraryEntry,
  type SpriteStyle,
  type ToolSettings,
  type ToolStatus,
} from "@lockin/domain";

const GAME_TITLES: Readonly<Record<GameId, string>> = {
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
  unknown: "Unknown Pokémon ROM",
};

const LANGUAGE_LABELS: Readonly<Record<RomLanguage, string | null>> = {
  en: "English",
  de: "German",
  fr: "French",
  es: "Spanish",
  it: "Italian",
  jp: "Japanese",
  eu: "Europe",
  unknown: null,
};

const SYSTEM_SHORT_LABELS: Readonly<Record<GameSystem, string>> = {
  gba: "GBA",
  nds: "DS",
};

const SYSTEM_FULL_LABELS: Readonly<Record<GameSystem, string>> = {
  gba: "Game Boy Advance",
  nds: "Nintendo DS",
};

const BROWSE_CONTROLS_THRESHOLD = 5;

export type RomSystemFilter = "all" | GameSystem;

interface RomFileAvailabilityView {
  readonly status: "available" | "missing";
  readonly label: string;
  readonly detail: string | null;
}

interface RomTrackingCompatibilityView {
  readonly status: "supported" | "unsupported";
  readonly label: string;
  readonly profileId: MemoryProfileId | null;
  readonly profileName: string | null;
  readonly detail: string | null;
}

interface RomTechnicalDetailsView {
  readonly gameCode: string;
  readonly revisionLabel: string;
  readonly headerTitle: string;
  readonly makerCode: string;
  readonly fileSizeLabel: string;
  readonly filePath: string;
  readonly sha256Short: string;
  readonly sha256: string;
}

export interface RomLibraryItemView {
  readonly id: string;
  readonly gameId: GameId;
  readonly title: string;
  readonly languageLabel: string | null;
  readonly system: GameSystem;
  readonly systemShort: string;
  readonly systemFull: string;
  readonly fileName: string;
  readonly showFileNameHint: boolean;
  readonly fileAvailability: RomFileAvailabilityView;
  readonly trackingCompatibility: RomTrackingCompatibilityView;
  readonly technical: RomTechnicalDetailsView;
}

export interface RomLibraryView {
  readonly totalCount: number;
  readonly presentCount: number;
  readonly missingFileCount: number;
  readonly unsupportedTrackingCount: number;
  readonly availableSystems: readonly GameSystem[];
  readonly showBrowseControls: boolean;
  readonly hasActiveFilter: boolean;
  readonly presentItems: readonly RomLibraryItemView[];
  readonly missingItems: readonly RomLibraryItemView[];
}

type ToolReadinessTone = "ok" | "warn" | "muted";

export interface ToolStatusItemView {
  readonly id: "bizhawk" | "randomizer" | "java";
  readonly name: string;
  readonly description: string;
  readonly statusLabel: string;
  readonly statusTone: ToolReadinessTone;
  readonly locationLabel: string | null;
  readonly locationTitle: string | null;
  readonly actionLabel: string | null;
  readonly pickerField: "bizhawkPath" | "randomizerJarPath" | "javaPath" | null;
  readonly resetActionLabel?: string | null;
}

export interface SelectOption<T extends string | number> {
  readonly value: T;
  readonly label: string;
}

export const SPRITE_STYLE_OPTIONS: readonly SelectOption<SpriteStyle>[] = [
  { value: "gen5-animated", label: "Gen 5 Animated" },
  { value: "gen5-static", label: "Gen 5 Static" },
  { value: "game-native", label: "Game-Native Static" },
];

export const OVERLAY_MODE_OPTIONS: readonly SelectOption<OverlayMode>[] = [
  { value: "auto", label: "Auto (smart fit)" },
  { value: "sidebar", label: "Docked sidebar" },
  { value: "off", label: "Off" },
];

const BASE_INTERVAL_OPTIONS: readonly SelectOption<number>[] = [
  { value: 0, label: "Milestones only" },
  { value: 3, label: "Every 3 min" },
  { value: 5, label: "Every 5 min" },
  { value: 10, label: "Every 10 min" },
  { value: 15, label: "Every 15 min" },
];

const BASE_RETENTION_OPTIONS: readonly SelectOption<number>[] = [
  { value: 3, label: "Keep 3" },
  { value: 5, label: "Keep 5" },
  { value: 8, label: "Keep 8" },
  { value: 10, label: "Keep 10" },
];

export function extractFileName(filePath: string): string {
  const parts = filePath.split(/[\\/]/).filter((part) => part.length > 0);
  return parts.at(-1) ?? filePath;
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "Unknown";
  if (bytes < 1024) return `${Math.trunc(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb >= 100 ? Math.round(kb) : kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  return `${mb >= 100 ? Math.round(mb) : mb.toFixed(1)} MB`;
}

export function parseSpriteStyle(value: string): SpriteStyle {
  if (value === "gen5-static" || value === "game-native") {
    return value;
  }
  return "gen5-animated";
}

export function parseOverlayMode(value: string): OverlayMode {
  if (value === "sidebar" || value === "off") {
    return value;
  }
  return "auto";
}

function withCustomOption(
  base: readonly SelectOption<number>[],
  value: number,
  formatLabel: (v: number) => string,
): readonly SelectOption<number>[] {
  if (base.some((option) => option.value === value)) return base;
  return [...base, { value, label: formatLabel(value) }].toSorted((a, b) => a.value - b.value);
}

export function buildIntervalOptions(currentMinutes: number): readonly SelectOption<number>[] {
  return withCustomOption(BASE_INTERVAL_OPTIONS, currentMinutes, (v) => `Every ${v} min`);
}

export function buildRetentionOptions(currentCount: number): readonly SelectOption<number>[] {
  return withCustomOption(BASE_RETENTION_OPTIONS, currentCount, (v) => `Keep ${v}`);
}

export function resolveSyncServerDraft(draft: string): string {
  const trimmed = draft.trim();
  return trimmed.length > 0 ? trimmed : DEFAULT_SYNC_SERVER_URL;
}

function buildFileAvailability(entry: RomLibraryEntry): RomFileAvailabilityView {
  if (entry.available) {
    return {
      status: "available",
      label: "Found on disk",
      detail: null,
    };
  }
  return {
    status: "missing",
    label: "File missing",
    detail:
      "File could not be found at its saved path. Re-add the ROM or scan its folder to relink.",
  };
}

function buildTrackingCompatibility(entry: RomLibraryEntry): RomTrackingCompatibilityView {
  if (entry.memoryProfile !== null) {
    const meta = MEMORY_PROFILE_META[entry.memoryProfile];
    return {
      status: "supported",
      label: "Live tracking ready",
      profileId: entry.memoryProfile,
      profileName: meta.displayName,
      detail: null,
    };
  }
  return {
    status: "unsupported",
    label: "No live tracking",
    profileId: null,
    profileName: null,
    detail: `This ROM build has no live tracking profile. Supported builds: ${formatMemoryProfileList()}.`,
  };
}

function itemSortRank(item: RomLibraryItemView): number {
  if (item.fileAvailability.status === "missing") return 2;
  if (item.trackingCompatibility.status === "unsupported") return 1;
  return 0;
}

function compareRomItems(a: RomLibraryItemView, b: RomLibraryItemView): number {
  const rankDiff = itemSortRank(a) - itemSortRank(b);
  if (rankDiff !== 0) return rankDiff;
  const titleDiff = a.title.localeCompare(b.title);
  if (titleDiff !== 0) return titleDiff;
  const langDiff = (a.languageLabel ?? "").localeCompare(b.languageLabel ?? "");
  if (langDiff !== 0) return langDiff;
  return a.fileName.localeCompare(b.fileName);
}

function matchesFilter(
  item: RomLibraryItemView,
  normalizedQuery: string,
  systemFilter: RomSystemFilter,
): boolean {
  if (systemFilter !== "all" && item.system !== systemFilter) {
    return false;
  }
  if (normalizedQuery.length === 0) {
    return true;
  }
  const haystack = [
    item.title,
    item.languageLabel ?? "",
    item.systemShort,
    item.systemFull,
    item.fileName,
    item.technical.gameCode,
    item.technical.headerTitle,
  ]
    .join(" ")
    .toLowerCase();
  return haystack.includes(normalizedQuery);
}

export function buildRomLibraryView(
  entries: readonly RomLibraryEntry[],
  options: {
    readonly query?: string;
    readonly systemFilter?: RomSystemFilter;
  } = {},
): RomLibraryView {
  const pairCounts = new Map<string, number>();
  const systemSet = new Set<GameSystem>();
  let missingFileCount = 0;
  let unsupportedTrackingCount = 0;

  for (const entry of entries) {
    const key = `${entry.gameId}:${entry.language}`;
    pairCounts.set(key, (pairCounts.get(key) ?? 0) + 1);
    systemSet.add(entry.system);
    if (!entry.available) missingFileCount += 1;
    if (entry.memoryProfile === null) unsupportedTrackingCount += 1;
  }

  const allItems: RomLibraryItemView[] = entries
    .map((entry): RomLibraryItemView => {
      const pairKey = `${entry.gameId}:${entry.language}`;
      const fileName = extractFileName(entry.filePath);
      return {
        id: entry.id,
        gameId: entry.gameId,
        title: GAME_TITLES[entry.gameId],
        languageLabel: LANGUAGE_LABELS[entry.language],
        system: entry.system,
        systemShort: SYSTEM_SHORT_LABELS[entry.system],
        systemFull: SYSTEM_FULL_LABELS[entry.system],
        fileName,
        showFileNameHint: (pairCounts.get(pairKey) ?? 0) > 1,
        fileAvailability: buildFileAvailability(entry),
        trackingCompatibility: buildTrackingCompatibility(entry),
        technical: {
          gameCode: entry.gameCode,
          revisionLabel: `Rev ${entry.revision}`,
          headerTitle: entry.headerTitle,
          makerCode: entry.makerCode,
          fileSizeLabel: formatFileSize(entry.fileSize),
          filePath: entry.filePath,
          sha256Short: entry.sha256.slice(0, 12),
          sha256: entry.sha256,
        },
      };
    })
    .toSorted(compareRomItems);

  const normalizedQuery = (options.query ?? "").trim().toLowerCase();
  const systemFilter = options.systemFilter ?? "all";
  const hasActiveFilter = normalizedQuery.length > 0 || systemFilter !== "all";
  const filteredItems = hasActiveFilter
    ? allItems.filter((item) => matchesFilter(item, normalizedQuery, systemFilter))
    : allItems;

  const presentItems: RomLibraryItemView[] = [];
  const missingItems: RomLibraryItemView[] = [];
  for (const item of filteredItems) {
    if (item.fileAvailability.status === "available") {
      presentItems.push(item);
    } else {
      missingItems.push(item);
    }
  }

  const availableSystems: GameSystem[] = [];
  if (systemSet.has("nds")) availableSystems.push("nds");
  if (systemSet.has("gba")) availableSystems.push("gba");

  return {
    totalCount: entries.length,
    presentCount: entries.length - missingFileCount,
    missingFileCount,
    unsupportedTrackingCount,
    availableSystems,
    showBrowseControls: entries.length >= BROWSE_CONTROLS_THRESHOLD,
    hasActiveFilter,
    presentItems,
    missingItems,
  };
}

function resolveToolReadiness(
  toolStatus: ToolStatus | null,
  ok: boolean,
  configured: boolean,
  missingLabel: string,
  unset: { readonly label: string; readonly tone: ToolReadinessTone },
): { readonly label: string; readonly tone: ToolReadinessTone } {
  if (toolStatus === null) return { label: "Checking...", tone: "muted" };
  if (ok) return { label: "Ready", tone: "ok" };
  return configured ? { label: missingLabel, tone: "warn" } : unset;
}

export function buildToolsView(
  settings: ToolSettings,
  toolStatus: ToolStatus | null,
): readonly ToolStatusItemView[] {
  const hasRandomizerConfigured = Boolean(settings.randomizerJarPath);
  const bizhawkStatus = resolveToolReadiness(
    toolStatus,
    Boolean(toolStatus?.bizhawkOk),
    Boolean(settings.bizhawkPath),
    "File not found",
    { label: "Required to play", tone: "warn" },
  );
  const randomizerStatus = resolveToolReadiness(
    toolStatus,
    Boolean(toolStatus?.randomizerOk),
    hasRandomizerConfigured,
    "File not found",
    { label: "Optional", tone: "muted" },
  );
  const javaStatus = resolveToolReadiness(
    toolStatus,
    Boolean(toolStatus?.javaOk),
    hasRandomizerConfigured,
    "Required for randomizer",
    { label: "Not detected", tone: "muted" },
  );

  return [
    {
      id: "bizhawk",
      name: "BizHawk",
      description: "Emulator for launching and tracking runs",
      statusLabel: bizhawkStatus.label,
      statusTone: bizhawkStatus.tone,
      locationLabel: settings.bizhawkPath,
      locationTitle: settings.bizhawkPath,
      actionLabel: settings.bizhawkPath ? "Change" : "Select EmuHawk.exe",
      pickerField: "bizhawkPath",
    },
    {
      id: "randomizer",
      name: "PokeRandoZX",
      description: "Randomizer JAR for shuffled attempts",
      statusLabel: randomizerStatus.label,
      statusTone: randomizerStatus.tone,
      locationLabel: settings.randomizerJarPath,
      locationTitle: settings.randomizerJarPath,
      actionLabel: settings.randomizerJarPath ? "Change" : "Select JAR",
      pickerField: "randomizerJarPath",
    },
    {
      id: "java",
      name: "Java Runtime",
      description: "Only needed when running PokeRandoZX",
      statusLabel: javaStatus.label,
      statusTone: javaStatus.tone,
      locationLabel:
        toolStatus?.javaVersion ??
        (settings.javaPath !== "java"
          ? settings.javaPath
          : hasRandomizerConfigured
            ? settings.javaPath
            : null),
      locationTitle: toolStatus?.javaVersion ?? settings.javaPath,
      actionLabel: settings.javaPath !== "java" ? "Change" : "Select java.exe",
      pickerField: "javaPath",
      resetActionLabel: settings.javaPath !== "java" ? "Use PATH" : null,
    },
  ];
}
