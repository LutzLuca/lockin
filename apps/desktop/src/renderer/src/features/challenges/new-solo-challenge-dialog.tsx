import {
  DEFAULT_RANDOMIZER_SETTINGS,
  DEFAULT_RUN_RULES,
  formatGameDisplayName,
  formatRandomizerSummaryParts,
  formatRunRulesSummaryParts,
  isRandomizerSettingsModified,
  validateRandomizerSettings,
  type CreateChallengeInput,
  type ImportedRnqsPreset,
  type RandomizerPresetRecord,
  type RandomizerSettings,
  type RomLibraryEntry,
  type RulePresetRecord,
  type RunRules,
  type SaveRandomizerPresetInput,
  type SaveRulePresetInput,
} from "@lockin/domain";
import { AlertTriangle, FileUp, FolderPlus, ScrollText, Shuffle, X } from "lucide-react";
import { useMemo, useState } from "react";
import { GameCover } from "../../components/game-cover.tsx";
import { Button } from "../../components/ui/button.tsx";
import { Checkbox } from "../../components/ui/checkbox.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog.tsx";
import { Input, Select } from "../../components/ui/input.tsx";
import { RandomizerModal } from "../randomizer/randomizer-modal.tsx";
import { RulesModal } from "./rules-modal.tsx";

export function NewSoloChallengeDialog({
  open,
  onOpenChange,
  romLibrary,
  rulePresets,
  randomizerPresets,
  randomizerReady = true,
  initialSelectedRomId = "",
  initialRandomizerModalOpen = false,
  initialRandomizerPresetId = "",
  busy,
  onAddRomToLibrary,
  onPickPreset,
  onSaveRulePreset,
  onDeleteRulePreset,
  onSaveRandomizerPreset,
  onDeleteRandomizerPreset,
  onImportRnqsPreset,
  onCreateChallenge,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly romLibrary: readonly RomLibraryEntry[];
  readonly rulePresets: readonly RulePresetRecord[];
  readonly randomizerPresets: readonly RandomizerPresetRecord[];
  readonly randomizerReady?: boolean;
  readonly initialSelectedRomId?: string;
  readonly initialRandomizerModalOpen?: boolean;
  readonly initialRandomizerPresetId?: string;
  readonly busy: boolean;
  readonly onAddRomToLibrary: () => Promise<RomLibraryEntry | null>;
  readonly onPickPreset: () => Promise<string | null>;
  readonly onSaveRulePreset: (input: SaveRulePresetInput) => Promise<RulePresetRecord | null>;
  readonly onDeleteRulePreset: (id: string) => Promise<boolean>;
  readonly onSaveRandomizerPreset: (
    input: SaveRandomizerPresetInput,
  ) => Promise<RandomizerPresetRecord | null>;
  readonly onDeleteRandomizerPreset: (id: string) => Promise<boolean>;
  readonly onImportRnqsPreset: () => Promise<ImportedRnqsPreset | null>;
  readonly onCreateChallenge: (input: CreateChallengeInput) => Promise<boolean>;
}) {
  const initialPreset = initialRandomizerPresetId
    ? (randomizerPresets.find((p) => p.id === initialRandomizerPresetId) ?? null)
    : null;
  const [name, setName] = useState(() => (initialSelectedRomId ? "Platinum Hardcore Rando" : ""));
  const [selectedRomId, setSelectedRomId] = useState(initialSelectedRomId);
  const [randomizerSettings, setRandomizerSettings] = useState<RandomizerSettings | null>(
    () => initialPreset?.settings ?? null,
  );
  const [selectedRandomizerProfileId, setSelectedRandomizerProfileId] = useState<string>(
    () => initialPreset?.id ?? "",
  );
  const [randomizerLabel, setRandomizerLabel] = useState<string | null>(
    () => initialPreset?.name ?? null,
  );
  const [externalPresetPath, setExternalPresetPath] = useState<string | null>(null);
  const [rules, setRules] = useState<RunRules>(() => ({ ...DEFAULT_RUN_RULES }));
  const [randomizeFirst, setRandomizeFirst] = useState(true);
  const [rulesModalOpen, setRulesModalOpen] = useState(false);
  const [randomizerModalOpen, setRandomizerModalOpen] = useState(initialRandomizerModalOpen);

  const availableRoms = romLibrary.filter((r) => r.available && r.memoryProfile !== null);
  const selectedRom =
    availableRoms.find((r) => r.id === selectedRomId) ??
    (initialSelectedRomId ? availableRoms.find((r) => r.id === initialSelectedRomId) : null) ??
    null;

  const linkedProfile = selectedRandomizerProfileId
    ? (randomizerPresets.find((p) => p.id === selectedRandomizerProfileId) ?? null)
    : null;
  const effectiveProfileId = linkedProfile?.id ?? "";
  const effectiveRandomizerLabel = externalPresetPath
    ? (externalPresetPath.split(/[\\/]/).pop() ?? externalPresetPath)
    : linkedProfile
      ? linkedProfile.name
      : selectedRandomizerProfileId
        ? "Custom Settings"
        : randomizerLabel;

  const hasExternalPreset = externalPresetPath !== null;
  const activeBuiltInSettings =
    !hasExternalPreset &&
    randomizerSettings !== null &&
    isRandomizerSettingsModified(randomizerSettings)
      ? randomizerSettings
      : null;
  const hasBuiltInRandomizer = activeBuiltInSettings !== null;
  const isRandomizedActive = hasExternalPreset || hasBuiltInRandomizer;
  const selectedGameId = selectedRom?.gameId ?? null;

  const randoSummaryParts = activeBuiltInSettings
    ? formatRandomizerSummaryParts(activeBuiltInSettings)
    : [];
  const randomizerValidationError = activeBuiltInSettings
    ? (validateRandomizerSettings(activeBuiltInSettings, selectedGameId)[0] ?? null)
    : null;
  const ruleSummaryParts = useMemo(
    () => formatRunRulesSummaryParts(rules, { includeSoulLink: false }),
    [rules],
  );

  const handleSelectRom = (id: string) => {
    setSelectedRomId(id);
    const entry = availableRoms.find((r) => r.id === id);
    if (entry) {
      setName((prev) => (prev.trim() ? prev : formatGameDisplayName(entry.gameId, entry.language)));
    }
  };

  const handleAddRom = async () => {
    const added = await onAddRomToLibrary();
    if (!added) return;
    setSelectedRomId(added.id);
    setName((prev) => (prev.trim() ? prev : formatGameDisplayName(added.gameId, added.language)));
  };

  const handleSelectRandomizerProfile = (value: string) => {
    if (!value) {
      setSelectedRandomizerProfileId("");
      setRandomizerSettings(null);
      setRandomizerLabel(null);
      setExternalPresetPath(null);
      return;
    }
    const found = randomizerPresets.find((p) => p.id === value);
    if (!found) return;
    const wasRandomized = isRandomizedActive;
    setExternalPresetPath(null);
    setSelectedRandomizerProfileId(found.id);
    setRandomizerSettings(found.settings);
    setRandomizerLabel(found.name);
    if (!wasRandomized) {
      setRandomizeFirst(true);
    }
  };

  const handlePickExternalPreset = async () => {
    const picked = await onPickPreset();
    if (!picked) return;
    const wasRandomized = isRandomizedActive;
    setExternalPresetPath(picked);
    setRandomizerSettings(null);
    setSelectedRandomizerProfileId("");
    setRandomizerLabel(null);
    if (!wasRandomized) {
      setRandomizeFirst(true);
    }
  };

  const handleCreate = async () => {
    if (!selectedRom || !name.trim() || randomizerValidationError) return;
    const ok = await onCreateChallenge({
      name: name.trim(),
      mode: "solo",
      romPath: selectedRom.filePath,
      presetPath: hasExternalPreset ? externalPresetPath : null,
      randomizerSettings: hasBuiltInRandomizer ? randomizerSettings : null,
      randomizeFirstAttempt: randomizeFirst && isRandomizedActive,
      rules,
    });
    if (ok) {
      setName("");
      setSelectedRomId("");
      setRandomizerSettings(null);
      setSelectedRandomizerProfileId("");
      setRandomizerLabel(null);
      setExternalPresetPath(null);
      setRules({ ...DEFAULT_RUN_RULES });
      setRandomizeFirst(true);
      onOpenChange(false);
    }
  };

  const selectValue = hasExternalPreset
    ? "__external__"
    : effectiveProfileId
      ? effectiveProfileId
      : hasBuiltInRandomizer
        ? "__custom__"
        : "";

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="text-[15px]">New Solo Challenge</DialogTitle>
            <DialogDescription className="text-xs">
              Select a ROM from your library and configure optional randomization and rules.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3.5 overflow-y-auto p-4 text-[13px]">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-fg-muted">Challenge Name</label>
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Platinum Hardcore"
                className="text-[13px]"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-fg-muted">Base ROM</label>
              <div className="flex items-center gap-2">
                <Select
                  aria-label="Select ROM from library"
                  value={selectedRom?.id ?? ""}
                  onChange={(e) => handleSelectRom(e.target.value)}
                  className="flex-1 text-[13px]"
                >
                  <option value="">
                    {availableRoms.length > 0
                      ? "Choose ROM from Library..."
                      : "No ROMs in Library yet"}
                  </option>
                  {availableRoms.map((entry) => (
                    <option key={entry.id} value={entry.id}>
                      {formatGameDisplayName(entry.gameId, entry.language)} [{entry.gameCode}]
                    </option>
                  ))}
                </Select>
                <Button
                  size="default"
                  variant="secondary"
                  disabled={busy}
                  onClick={() => void handleAddRom()}
                >
                  <FolderPlus className="h-3.5 w-3.5" />
                  Add ROM
                </Button>
              </div>
              {selectedRom && (
                <div className="mt-2 flex items-center gap-3 rounded-md border border-border bg-bg/70 px-3 py-2">
                  <GameCover gameId={selectedRom.gameId} size="sm" />
                  <div className="min-w-0">
                    <div className="font-semibold text-fg">
                      {formatGameDisplayName(selectedRom.gameId, selectedRom.language)}
                    </div>
                    <div className="font-mono text-xs text-fg-subtle">
                      {selectedRom.gameCode} · Rev {selectedRom.revision} ·{" "}
                      {selectedRom.system.toUpperCase()}
                    </div>
                  </div>
                </div>
              )}
            </div>

            <div className="space-y-2.5 rounded-md border border-border bg-bg/60 p-3">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-medium text-fg-muted">Randomizer (PokeRandoZX)</div>
                <span className="truncate font-mono text-[11px] text-fg-subtle">
                  {isRandomizedActive ? (effectiveRandomizerLabel ?? "Custom Profile") : "Vanilla"}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Select
                  aria-label="Select randomizer profile"
                  value={selectValue}
                  onChange={(e) => {
                    if (e.target.value === "__custom__" || e.target.value === "__external__")
                      return;
                    handleSelectRandomizerProfile(e.target.value);
                  }}
                  className="min-w-0 flex-1 text-xs"
                >
                  <option value="">Vanilla (No Randomizer)</option>
                  {selectValue === "__custom__" && (
                    <option value="__custom__">
                      {effectiveRandomizerLabel ?? "Custom Settings"}
                    </option>
                  )}
                  {selectValue === "__external__" && (
                    <option value="__external__">
                      File: {effectiveRandomizerLabel ?? "External .rnqs"}
                    </option>
                  )}
                  {randomizerPresets.map((preset) => (
                    <option key={preset.id} value={preset.id}>
                      {preset.name}
                    </option>
                  ))}
                </Select>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={busy}
                  onClick={() => setRandomizerModalOpen(true)}
                >
                  <Shuffle className="h-3.5 w-3.5" />
                  Configure
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  title="Attach an existing PokeRandoZX .rnqs file verbatim"
                  onClick={() => void handlePickExternalPreset()}
                >
                  <FileUp className="h-3.5 w-3.5" />
                  .rnqs File
                </Button>
              </div>

              {isRandomizedActive && (
                <div className="space-y-2 pt-0.5">
                  {hasExternalPreset && externalPresetPath && (
                    <div className="flex items-center justify-between gap-2 rounded border border-border bg-surface px-2.5 py-1.5 text-xs">
                      <div className="min-w-0">
                        <div className="truncate font-mono text-fg">{effectiveRandomizerLabel}</div>
                        <div className="text-[11px] text-fg-subtle">
                          External .rnqs file (copied and used verbatim for each run)
                        </div>
                      </div>
                      <Button
                        size="icon-xs"
                        variant="ghost"
                        aria-label="Remove external .rnqs file"
                        onClick={() => setExternalPresetPath(null)}
                      >
                        <X className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  )}

                  {randoSummaryParts.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {randoSummaryParts.slice(0, 6).map((part) => (
                        <span
                          key={part}
                          className="rounded border border-border bg-surface px-1.5 py-0.5 text-[11px] text-fg-muted"
                        >
                          {part}
                        </span>
                      ))}
                      {randoSummaryParts.length > 6 && (
                        <span className="px-1 py-0.5 text-[11px] text-fg-subtle">
                          +{randoSummaryParts.length - 6} more
                        </span>
                      )}
                    </div>
                  )}

                  {randomizerValidationError && (
                    <div className="flex items-center gap-1.5 rounded border border-warn-border bg-warn-surface/60 px-2.5 py-1.5 text-xs text-warn-fg">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                      {randomizerValidationError}
                    </div>
                  )}

                  <label className="flex cursor-pointer items-center gap-2 text-xs text-fg">
                    <Checkbox
                      checked={randomizeFirst}
                      onCheckedChange={(checked) => setRandomizeFirst(checked === true)}
                    />
                    Generate randomized Run #1 (reuses profile with a new seed each run)
                  </label>

                  {randomizeFirst && !randomizerReady && (
                    <div className="flex items-center gap-1.5 rounded border border-warn-border bg-warn-surface/60 px-2.5 py-1.5 text-xs text-warn-fg">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                      Configure PokeRandoZX.jar and Java in Setup before randomizing Run #1.
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="space-y-2 rounded-md border border-border bg-bg/60 p-3">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-medium text-fg-muted">Nuzlocke Rules</div>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => setRulesModalOpen(true)}
                >
                  <ScrollText className="h-3.5 w-3.5" />
                  Configure Rules
                </Button>
              </div>
              <div className="flex flex-wrap gap-1">
                {ruleSummaryParts.map((part) => (
                  <span
                    key={part}
                    className="rounded border border-border bg-surface px-1.5 py-0.5 text-[11px] text-fg-muted"
                  >
                    {part}
                  </span>
                ))}
              </div>
            </div>

            <div className="flex justify-end gap-2 border-t border-border pt-3">
              <Button variant="ghost" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button
                variant="default"
                disabled={
                  !selectedRom ||
                  !name.trim() ||
                  busy ||
                  Boolean(randomizerValidationError) ||
                  (isRandomizedActive && randomizeFirst && !randomizerReady)
                }
                onClick={() => void handleCreate()}
              >
                Create Challenge
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {rulesModalOpen && (
        <RulesModal
          title="New Solo Challenge Rules"
          mode="solo"
          initialRules={rules}
          presets={rulePresets}
          onSavePreset={onSaveRulePreset}
          onDeletePreset={onDeleteRulePreset}
          onApply={(nextRules) => {
            setRules(nextRules);
            setRulesModalOpen(false);
          }}
          onClose={() => setRulesModalOpen(false)}
        />
      )}

      {randomizerModalOpen && (
        <RandomizerModal
          title="Challenge Randomizer Settings"
          gameId={selectedRom?.gameId ?? null}
          initialSettings={randomizerSettings ?? DEFAULT_RANDOMIZER_SETTINGS}
          initialProfileId={effectiveProfileId}
          initialProfileName={hasExternalPreset ? "" : (effectiveRandomizerLabel ?? "")}
          presets={randomizerPresets}
          busy={busy}
          onSavePreset={onSaveRandomizerPreset}
          onDeletePreset={onDeleteRandomizerPreset}
          onImportRnqs={onImportRnqsPreset}
          onApply={(nextSettings, meta) => {
            const wasRandomized = isRandomizedActive;
            setExternalPresetPath(null);
            if (isRandomizerSettingsModified(nextSettings)) {
              setRandomizerSettings(nextSettings);
              setSelectedRandomizerProfileId(meta.profileId ?? "");
              setRandomizerLabel(meta.profileName ?? "Custom Settings");
              if (!wasRandomized) {
                setRandomizeFirst(true);
              }
            } else {
              setRandomizerSettings(null);
              setSelectedRandomizerProfileId("");
              setRandomizerLabel(null);
            }
            setRandomizerModalOpen(false);
          }}
          onClose={() => setRandomizerModalOpen(false)}
        />
      )}
    </>
  );
}
