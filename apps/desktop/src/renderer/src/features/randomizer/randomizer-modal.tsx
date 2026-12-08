import {
  DEFAULT_RANDOMIZER_SETTINGS,
  GameIdSchema,
  countCategoryChanges,
  formatGameDisplayName,
  formatRandomizerSummaryParts,
  getGameGeneration,
  isRandomizerSettingsModified,
  type ImportedRnqsPreset,
  type RandomizerCategoryId,
  type RandomizerPresetRecord,
  type RandomizerSettings,
  type SaveRandomizerPresetInput,
} from "@lockin/domain";
import { Schema } from "effect";
import {
  Backpack,
  Dna,
  FileUp,
  Search,
  Shield,
  SlidersHorizontal,
  Sparkles,
  Swords,
  Trees,
  Wand2,
} from "lucide-react";
import { useMemo, useState, type ComponentType } from "react";
import { Button } from "../../components/ui/button.tsx";
import { cn } from "../../components/ui/cn.ts";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog.tsx";
import { Input, Select } from "../../components/ui/input.tsx";
import { RANDOMIZER_CATEGORIES } from "./randomizer-copy.ts";
import { RandomizerSectionContent } from "./randomizer-sections.tsx";

const isGameId = Schema.is(GameIdSchema);

const CATEGORY_ICONS: Record<RandomizerCategoryId, ComponentType<{ className?: string }>> = {
  general: SlidersHorizontal,
  traits: Dna,
  evolutions: Sparkles,
  starters_statics: Shield,
  wild: Trees,
  trainers: Swords,
  moves_tms: Wand2,
  items_tweaks: Backpack,
};

export function RandomizerModal({
  title,
  gameId = null,
  initialSettings,
  initialProfileId = "",
  initialProfileName = "",
  presets,
  readOnly = false,
  busy = false,
  onSavePreset,
  onDeletePreset,
  onImportRnqs,
  onApply,
  onClose,
}: {
  readonly title: string;
  readonly gameId?: string | null;
  readonly initialSettings: RandomizerSettings;
  readonly initialProfileId?: string;
  readonly initialProfileName?: string;
  readonly presets: readonly RandomizerPresetRecord[];
  readonly readOnly?: boolean;
  readonly busy?: boolean;
  readonly onSavePreset?: (
    input: SaveRandomizerPresetInput,
  ) => Promise<RandomizerPresetRecord | null>;
  readonly onDeletePreset?: (id: string) => Promise<boolean>;
  readonly onImportRnqs?: () => Promise<ImportedRnqsPreset | null>;
  readonly onApply?: (
    settings: RandomizerSettings,
    meta: { readonly profileId: string | null; readonly profileName: string | null },
  ) => Promise<void> | void;
  readonly onClose: () => void;
}) {
  const [draft, setDraft] = useState<RandomizerSettings>(() => ({
    ...initialSettings,
    genRestrictions: { ...initialSettings.genRestrictions },
    customStarters: [...initialSettings.customStarters] as [number, number, number],
  }));
  const [activeCategory, setActiveCategory] = useState<RandomizerCategoryId>("wild");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedPresetId, setSelectedPresetId] = useState<string>(initialProfileId);
  const [presetNameDraft, setPresetNameDraft] = useState<string>(initialProfileName);
  const [savingPreset, setSavingPreset] = useState(false);
  const [importing, setImporting] = useState(false);
  const [presetFeedback, setPresetFeedback] = useState<string | null>(null);

  const selectedPreset = presets.find((p) => p.id === selectedPresetId) ?? null;
  const gen = getGameGeneration(gameId);

  const categoryCounts = useMemo(() => countCategoryChanges(draft), [draft]);
  const summaryParts = useMemo(() => formatRandomizerSummaryParts(draft), [draft]);
  const hasChanges = useMemo(() => isRandomizerSettingsModified(draft), [draft]);
  const activeCategoryCount = useMemo(
    () => Object.values(categoryCounts).filter((n) => n > 0).length,
    [categoryCounts],
  );

  const validationError = useMemo(() => {
    const maxGen = gen ?? 5;
    if (draft.limitPokemon) {
      const gr = draft.genRestrictions;
      const anyAllowed =
        gr.allowGen1 ||
        gr.allowGen2 ||
        gr.allowGen3 ||
        (maxGen >= 4 && gr.allowGen4) ||
        (maxGen >= 5 && gr.allowGen5);
      if (!anyAllowed) {
        return "Select at least one allowed generation in General & Pool.";
      }
    }
    if (
      draft.raceMode &&
      draft.wildPokemonMod === "unchanged" &&
      draft.trainersMod === "unchanged"
    ) {
      return "Race Mode requires either Wild Pokemon or Trainer Pokemon randomization.";
    }
    return null;
  }, [draft, gen]);

  const filteredCategories = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return RANDOMIZER_CATEGORIES;
    return RANDOMIZER_CATEGORIES.filter(
      (cat) =>
        cat.label.toLowerCase().includes(q) ||
        cat.description.toLowerCase().includes(q) ||
        cat.searchKeywords.some((kw) => kw.includes(q)),
    );
  }, [searchQuery]);

  const displayedCategoryMeta =
    RANDOMIZER_CATEGORIES.find((c) => c.id === activeCategory) ?? RANDOMIZER_CATEGORIES[0];

  const updateDraft = <K extends keyof RandomizerSettings>(
    key: K,
    value: RandomizerSettings[K],
  ) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
  };

  const patchDraft = (patch: Partial<RandomizerSettings>) => {
    setDraft((prev) => ({ ...prev, ...patch }));
  };

  const handleLoadPreset = (id: string) => {
    setSelectedPresetId(id);
    setPresetFeedback(null);
    const found = presets.find((p) => p.id === id);
    if (found) {
      setDraft({
        ...found.settings,
        genRestrictions: { ...found.settings.genRestrictions },
        customStarters: [...found.settings.customStarters] as [number, number, number],
      });
      setPresetNameDraft(found.name);
    }
  };

  const handleSavePreset = async (overwriteExisting: boolean) => {
    const name = presetNameDraft.trim();
    if (!name || savingPreset || !onSavePreset) return;
    setSavingPreset(true);
    setPresetFeedback(null);
    try {
      const saved = await onSavePreset({
        ...(overwriteExisting && selectedPreset ? { id: selectedPreset.id } : {}),
        name,
        settings: draft,
      });
      if (saved) {
        setSelectedPresetId(saved.id);
        setPresetNameDraft(saved.name);
        setPresetFeedback(
          overwriteExisting ? `Updated "${saved.name}".` : `Saved profile "${saved.name}".`,
        );
      }
    } finally {
      setSavingPreset(false);
    }
  };

  const handleDeleteSelectedPreset = async () => {
    if (!selectedPreset || savingPreset || !onDeletePreset) return;
    setSavingPreset(true);
    setPresetFeedback(null);
    try {
      const ok = await onDeletePreset(selectedPreset.id);
      if (ok) {
        setSelectedPresetId("");
        setPresetNameDraft("");
        setPresetFeedback(`Deleted "${selectedPreset.name}".`);
      }
    } finally {
      setSavingPreset(false);
    }
  };

  const handleImportRnqs = async () => {
    if (!onImportRnqs || importing) return;
    setImporting(true);
    setPresetFeedback(null);
    try {
      const imported = await onImportRnqs();
      if (imported) {
        setDraft({
          ...imported.settings,
          genRestrictions: { ...imported.settings.genRestrictions },
          customStarters: [...imported.settings.customStarters] as [number, number, number],
        });
        setSelectedPresetId("");
        const stem = imported.fileName.replace(/\.rnqs$/i, "");
        if (!presetNameDraft.trim() && stem) {
          setPresetNameDraft(stem.slice(0, 80));
        }
        setPresetFeedback(`Imported settings from "${imported.fileName}".`);
      }
    } finally {
      setImporting(false);
    }
  };

  const gameContextLabel =
    gameId && gameId !== "unknown" && isGameId(gameId)
      ? `${formatGameDisplayName(gameId, "en")}${gen ? ` (Gen ${gen})` : ""}`
      : "All Supported Games";

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="h-[min(88vh,760px)] max-w-5xl">
        <DialogHeader>
          <div className="flex flex-wrap items-center gap-2">
            <DialogTitle className="text-[15px]">{title}</DialogTitle>
            <span className="rounded border border-border bg-surface-2 px-2 py-0.5 font-mono text-[11px] text-fg-muted">
              {gameContextLabel}
            </span>
          </div>
          <DialogDescription className="text-xs">
            {readOnly
              ? "Review the PokeRandoZX settings configured by the room host. Each run generates a fresh random seed from this profile."
              : "Configure PokeRandoZX settings directly in Lockin. Saved profiles generate a reusable .rnqs file with a fresh seed on every new run."}
          </DialogDescription>
        </DialogHeader>

        {!readOnly && (
          <div className="border-b border-border bg-bg/60 px-4 py-2.5 text-[13px]">
            <div className="flex flex-wrap items-center gap-2">
              <Select
                aria-label="Load saved randomizer profile"
                value={selectedPresetId}
                onChange={(e) => handleLoadPreset(e.target.value)}
                className="min-w-48"
              >
                <option value="">
                  {presets.length > 0 ? "Load saved profile..." : "No saved profiles yet"}
                </option>
                {presets.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
              <Input
                type="text"
                value={presetNameDraft}
                onChange={(e) => setPresetNameDraft(e.target.value)}
                placeholder="Profile name (e.g. Platinum Balanced)"
                maxLength={80}
                className="min-w-44 flex-1"
              />
              {onSavePreset && (
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={!presetNameDraft.trim() || savingPreset}
                  onClick={() => void handleSavePreset(false)}
                >
                  Save New
                </Button>
              )}
              {selectedPreset && onSavePreset && (
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={!presetNameDraft.trim() || savingPreset}
                  onClick={() => void handleSavePreset(true)}
                >
                  Update
                </Button>
              )}
              {selectedPreset && onDeletePreset && (
                <Button
                  size="sm"
                  variant="destructive"
                  disabled={savingPreset}
                  onClick={() => void handleDeleteSelectedPreset()}
                >
                  Delete
                </Button>
              )}
              {onImportRnqs && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={importing || savingPreset}
                  onClick={() => void handleImportRnqs()}
                >
                  <FileUp className="h-3.5 w-3.5" />
                  Import .rnqs
                </Button>
              )}
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setDraft({
                    ...DEFAULT_RANDOMIZER_SETTINGS,
                    genRestrictions: { ...DEFAULT_RANDOMIZER_SETTINGS.genRestrictions },
                    customStarters: [...DEFAULT_RANDOMIZER_SETTINGS.customStarters] as [
                      number,
                      number,
                      number,
                    ],
                  });
                  setSelectedPresetId("");
                  setPresetFeedback("Reset all settings to vanilla defaults.");
                }}
              >
                Vanilla
              </Button>
            </div>
            {presetFeedback && <p className="mt-1.5 text-xs text-ok-fg">{presetFeedback}</p>}
          </div>
        )}

        <div className="flex min-h-0 flex-1 overflow-hidden">
          <aside className="flex w-56 shrink-0 flex-col border-r border-border bg-bg/45">
            <div className="border-b border-border p-2.5">
              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-fg-subtle" />
                <Input
                  type="text"
                  aria-label="Filter randomizer categories"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Find setting..."
                  className="h-7 pl-8 text-xs"
                />
              </div>
            </div>

            <nav
              aria-label="Randomizer categories"
              className="flex-1 space-y-0.5 overflow-y-auto p-2"
            >
              {filteredCategories.map((cat) => {
                const Icon = CATEGORY_ICONS[cat.id];
                const count = categoryCounts[cat.id];
                const isActive = activeCategory === cat.id;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setActiveCategory(cat.id)}
                    className={cn(
                      "flex w-full cursor-pointer items-center justify-between gap-2 rounded-md px-2.5 py-2 text-left text-xs transition-colors",
                      isActive
                        ? "bg-surface-2 font-semibold text-fg"
                        : "text-fg-muted hover:bg-surface-2/60 hover:text-fg",
                    )}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <Icon
                        className={cn(
                          "h-3.5 w-3.5 shrink-0",
                          isActive ? "text-ok" : "text-fg-subtle",
                        )}
                      />
                      <span className="truncate">{cat.shortLabel}</span>
                    </span>
                    {count > 0 && (
                      <span className="rounded-full border border-ok-border bg-ok-surface px-1.5 py-0.5 font-mono text-[10px] leading-none text-ok-fg tabular-nums">
                        {count}
                      </span>
                    )}
                  </button>
                );
              })}

              {filteredCategories.length === 0 && (
                <p className="px-2.5 py-4 text-xs text-fg-subtle">
                  No categories match &ldquo;{searchQuery.trim()}&rdquo;.
                </p>
              )}
            </nav>

            <div className="border-t border-border bg-surface/60 p-3">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-fg-subtle">
                Active Summary
              </div>
              {summaryParts.length > 0 ? (
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {summaryParts.slice(0, 6).map((part) => (
                    <span
                      key={part}
                      className="rounded border border-border bg-bg px-1.5 py-0.5 text-[10px] text-fg-muted"
                    >
                      {part}
                    </span>
                  ))}
                  {summaryParts.length > 6 && (
                    <span className="px-1 py-0.5 text-[10px] text-fg-subtle">
                      +{summaryParts.length - 6} more
                    </span>
                  )}
                </div>
              ) : (
                <p className="mt-1 text-[11px] text-fg-subtle">
                  Vanilla ROM (no randomization enabled).
                </p>
              )}
            </div>
          </aside>

          <div className="flex-1 overflow-y-auto px-5 py-4">
            {displayedCategoryMeta && (
              <div className="mb-4">
                <h2 className="text-sm font-semibold text-fg">{displayedCategoryMeta.label}</h2>
                <p className="mt-0.5 text-xs text-fg-muted">{displayedCategoryMeta.description}</p>
              </div>
            )}

            <RandomizerSectionContent
              category={activeCategory}
              draft={draft}
              gameId={gameId}
              readOnly={readOnly}
              onUpdate={updateDraft}
              onPatch={patchDraft}
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border bg-surface-2/50 px-4 py-3 text-xs">
          <div className="min-w-0 flex-1">
            {validationError ? (
              <span className="text-warn-fg">{validationError}</span>
            ) : hasChanges ? (
              <span className="text-fg-muted">
                {activeCategoryCount} {activeCategoryCount === 1 ? "category" : "categories"} active
                {" · "}Generates a PokeRandoZX v4.6 .rnqs file reused with a new seed each run.
              </span>
            ) : (
              <span className="text-fg-subtle">
                All options are currently vanilla. Enable any randomization above or apply as
                vanilla.
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            {readOnly ? (
              <Button size="default" variant="default" onClick={onClose}>
                Close
              </Button>
            ) : (
              <>
                <Button size="default" variant="ghost" onClick={onClose}>
                  Cancel
                </Button>
                <Button
                  size="default"
                  variant="default"
                  disabled={busy || Boolean(validationError)}
                  onClick={() => {
                    if (!onApply) return;
                    const trimmedName = presetNameDraft.trim();
                    void onApply(draft, {
                      profileId: selectedPreset?.id ?? null,
                      profileName: selectedPreset?.name ?? (trimmedName || null),
                    });
                  }}
                >
                  {hasChanges ? "Apply Randomizer" : "Use Vanilla"}
                </Button>
              </>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
