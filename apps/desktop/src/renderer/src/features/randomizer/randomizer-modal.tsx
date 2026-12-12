import {
  DEFAULT_RANDOMIZER_SETTINGS,
  activeRandomizerCategories,
  randomizerSettingsEqual,
  validateRandomizerSettings,
  type ImportedRnqsPreset,
  type RandomizerCategoryId,
  type RandomizerPresetRecord,
  type RandomizerSettings,
  type SaveRandomizerPresetInput,
} from "@lockin/domain";

import {
  AlertTriangle,
  Check,
  ChevronDown,
  Save,
  Trash2,
  Backpack,
  Dna,
  FileUp,
  RotateCcw,
  Search,
  Shield,
  SlidersHorizontal,
  Sparkles,
  Swords,
  Trees,
  Wand2,
} from "lucide-react";
import { useState, type ComponentType } from "react";
import { Button } from "../../components/ui/button.tsx";
import { cn } from "../../components/ui/cn.ts";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog.tsx";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuLabel,
} from "../../components/ui/dropdown-menu.tsx";
import { Input } from "../../components/ui/input.tsx";
import { cleanIpcErrorMessage } from "../../components/ui/toast-stack.tsx";
import { RANDOMIZER_CATEGORIES } from "./randomizer-copy.ts";
import { RandomizerSectionContent } from "./randomizer-sections.tsx";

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
  staleNotice = null,
  onReloadFromRoom,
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
  readonly staleNotice?: string | null;
  readonly onReloadFromRoom?: (() => void) | undefined;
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
  const [draft, setDraft] = useState(initialSettings);
  const [activeCategory, setActiveCategory] = useState<RandomizerCategoryId>("wild");
  const [search, setSearch] = useState("");
  const [presetId, setPresetId] = useState(initialProfileId);
  const [sourceName, setSourceName] = useState(initialProfileName);
  const [panel, setPanel] = useState<"save" | "delete" | null>(null);
  const [name, setName] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const settings = readOnly ? initialSettings : draft;
  const preset = presets.find((p) => p.id === presetId);
  const edited = preset && !randomizerSettingsEqual(settings, preset.settings);
  const active = activeRandomizerCategories(settings);
  const hasChanges = Object.values(active).some(Boolean);
  const validationError = validateRandomizerSettings(settings, gameId)[0];
  const saveError = panel === "save" && validateRandomizerSettings(settings)[0];
  const disabled = busy || pending;

  const query = search.trim().toLowerCase().replaceAll("é", "e");
  const categories = RANDOMIZER_CATEGORIES.filter((category) =>
    [category.label, ...category.searchKeywords].some((word) =>
      word.toLowerCase().replaceAll("é", "e").includes(query),
    ),
  );
  const current = categories.find((category) => category.id === activeCategory) ?? categories[0];

  function load(next: RandomizerSettings, label = "", id = "") {
    setDraft(next);
    setPresetId(id);
    setSourceName(label);
    setPanel(null);
    setError(null);
  }

  async function run(action: () => Promise<void>) {
    if (disabled) return;
    setPending(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(cleanIpcErrorMessage(err instanceof Error ? err.message : String(err)));
    } finally {
      setPending(false);
    }
  }

  function save(overwrite: boolean) {
    if (!name.trim() || !onSavePreset || saveError) return;
    void run(async () => {
      const saved = await onSavePreset({
        ...(overwrite && preset ? { id: preset.id } : {}),
        name: name.trim(),
        settings,
      });
      if (saved) load(saved.settings, saved.name, saved.id);
      else setError("Could not save preset.");
    });
  }

  function apply() {
    if (!onApply || staleNotice || validationError) return;
    void run(async () => {
      await onApply(settings, {
        profileId: !edited && preset ? preset.id : null,
        profileName: edited
          ? preset.name.slice(0, 71) + " (Edited)"
          : (preset?.name ?? (sourceName || null)),
      });
    });
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="h-[min(88vh,740px)] max-w-[960px]">
        <DialogHeader className="flex-row items-center gap-3 py-2.5 pr-14">
          <DialogTitle className="min-w-0 flex-1 truncate text-[15px]">{title}</DialogTitle>
          <DialogDescription className="sr-only">
            {readOnly
              ? "Review the host’s randomizer settings."
              : "Choose settings for this challenge or load a saved preset."}
          </DialogDescription>
          {!readOnly && (
            <div className="flex min-w-0 items-center gap-2">
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="outline"
                    aria-label="Choose randomizer preset"
                    disabled={disabled}
                    className="max-w-60 min-w-0 shrink justify-between text-fg"
                  >
                    <span className="truncate">
                      {preset?.name ?? (sourceName || (hasChanges ? "Custom settings" : "Vanilla"))}
                    </span>
                    {edited && <span className="text-xs text-warn-fg">Edited</span>}
                    <ChevronDown className="size-3.5 shrink-0 text-fg-muted" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent className="w-64">
                  <DropdownMenuLabel>Saved presets</DropdownMenuLabel>
                  <div className="max-h-[36vh] overflow-y-auto">
                    {presets.length === 0 && (
                      <p className="px-2 py-1.5 text-xs text-fg-muted">No saved presets yet</p>
                    )}
                    {presets.map((p) => (
                      <DropdownMenuItem key={p.id} onSelect={() => load(p.settings, p.name, p.id)}>
                        <span className="flex-1 truncate">{p.name}</span>
                        {p.id === presetId && !edited && <Check className="size-3.5 text-ok" />}
                      </DropdownMenuItem>
                    ))}
                  </div>
                  <DropdownMenuSeparator />
                  {onImportRnqs && (
                    <DropdownMenuItem
                      onSelect={() =>
                        void run(async () => {
                          const imported = await onImportRnqs();
                          if (imported)
                            load(
                              imported.settings,
                              imported.fileName.replace(/\.rnqs$/i, "").slice(0, 80),
                            );
                        })
                      }
                    >
                      <FileUp className="size-3.5" /> Import .rnqs
                    </DropdownMenuItem>
                  )}
                  {edited && (
                    <DropdownMenuItem
                      onSelect={() => load(preset.settings, preset.name, preset.id)}
                    >
                      <RotateCcw className="size-3.5" /> Revert to saved preset
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuItem onSelect={() => load(DEFAULT_RANDOMIZER_SETTINGS)}>
                    <RotateCcw className="size-3.5" /> Reset to vanilla
                  </DropdownMenuItem>
                  {preset && onDeletePreset && (
                    <DropdownMenuItem
                      className="text-danger-fg"
                      onSelect={() => setPanel("delete")}
                    >
                      <Trash2 className="size-3.5" /> Delete preset…
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
              {onSavePreset && (
                <Button
                  disabled={disabled}
                  onClick={() => {
                    setName(preset?.name ?? sourceName);
                    setPanel("save");
                    setError(null);
                  }}
                >
                  <Save className="size-3.5" /> Save preset
                </Button>
              )}
            </div>
          )}
        </DialogHeader>

        {!readOnly && panel && (
          <div className="flex items-center gap-2 border-b border-border bg-bg/50 px-4 py-2 text-xs">
            {panel === "save" ? (
              <>
                <label htmlFor="preset-name" className="shrink-0 text-fg-muted">
                  Preset name
                </label>
                <Input
                  id="preset-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Name this preset"
                  maxLength={80}
                  disabled={disabled}
                  className="min-w-0 flex-1"
                />
                <Button
                  size="sm"
                  variant={preset ? "secondary" : "default"}
                  disabled={disabled || !name.trim() || Boolean(saveError)}
                  onClick={() => save(false)}
                >
                  {preset ? "Save as new" : "Save"}
                </Button>
                {preset && (
                  <Button
                    size="sm"
                    variant="default"
                    disabled={disabled || !name.trim() || Boolean(saveError)}
                    onClick={() => save(true)}
                  >
                    Update preset
                  </Button>
                )}
              </>
            ) : (
              preset &&
              onDeletePreset && (
                <>
                  <span className="min-w-0 flex-1 truncate">
                    Delete “{preset.name}” from saved presets?
                  </span>
                  <Button
                    size="sm"
                    variant="destructive"
                    disabled={disabled}
                    onClick={() =>
                      void run(async () => {
                        if (await onDeletePreset(preset.id)) load(settings);
                        else setError("Could not delete preset.");
                      })
                    }
                  >
                    Delete
                  </Button>
                </>
              )
            )}
            <Button
              size="sm"
              variant="ghost"
              disabled={disabled}
              onClick={() => {
                setPanel(null);
                setError(null);
              }}
            >
              Cancel
            </Button>
          </div>
        )}
        {!readOnly && staleNotice && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-warn-border bg-warn-surface/70 px-4 py-2 text-xs text-warn-fg">
            <span className="flex items-center gap-1.5">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              {staleNotice}
            </span>
            {onReloadFromRoom && (
              <Button size="xs" variant="secondary" disabled={disabled} onClick={onReloadFromRoom}>
                <RotateCcw className="h-3 w-3" />
                Reload Latest
              </Button>
            )}
          </div>
        )}

        <div className="flex min-h-0 flex-1">
          <aside className="flex w-52 shrink-0 flex-col gap-3 border-r border-border bg-bg/50 p-3">
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-fg-subtle" />
              <Input
                type="search"
                aria-label="Filter categories"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter categories…"
                className="pl-8"
              />
            </div>
            <nav aria-label="Randomizer categories" className="space-y-1 overflow-y-auto">
              {categories.map((category) => {
                const Icon = CATEGORY_ICONS[category.id];
                const selected = current?.id === category.id;
                return (
                  <button
                    type="button"
                    key={category.id}
                    aria-current={selected ? "page" : undefined}
                    onClick={() => setActiveCategory(category.id)}
                    className={cn(
                      "flex w-full cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2.5 text-left text-xs",
                      selected
                        ? "bg-surface-3 font-medium text-fg"
                        : "text-fg-muted hover:bg-surface-2 hover:text-fg",
                    )}
                  >
                    <Icon className={cn("size-4 shrink-0", selected && "text-ok")} />
                    <span className="flex-1">{category.label}</span>
                    {active[category.id] && (
                      <span
                        className="size-1.5 rounded-full bg-ok"
                        title="Modified"
                        aria-label="Modified"
                      />
                    )}
                  </button>
                );
              })}
            </nav>
          </aside>

          <div key={current?.id} className="min-w-0 flex-1 overflow-y-auto px-6 py-5">
            {current ? (
              <RandomizerSectionContent
                category={current.id}
                draft={settings}
                gameId={gameId}
                readOnly={readOnly || pending}
                onUpdate={(key, value) => setDraft((prev) => ({ ...prev, [key]: value }))}
                onPatch={(patch) => setDraft((prev) => ({ ...prev, ...patch }))}
              />
            ) : (
              <div className="flex h-full flex-col items-center justify-center gap-3 text-xs text-fg-muted">
                No matching categories
                <Button size="sm" onClick={() => setSearch("")}>
                  Clear filter
                </Button>
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-border px-4 py-3">
          {(error || validationError || saveError) && (
            <span role="alert" className="mr-auto text-xs text-warn-fg">
              {error || validationError || saveError}
            </span>
          )}
          {readOnly ? (
            <Button onClick={onClose}>Close</Button>
          ) : (
            <>
              <Button variant="ghost" disabled={disabled} onClick={onClose}>
                Cancel
              </Button>
              <Button
                variant="default"
                disabled={disabled || Boolean(validationError) || Boolean(staleNotice)}
                onClick={apply}
              >
                {hasChanges ? "Apply settings" : "Use vanilla"}
              </Button>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
