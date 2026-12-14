import {
  DEFAULT_RANDOMIZER_SETTINGS,
  DEFAULT_RUN_RULES,
  formatGameDisplayName,
  randomizerSettingsEqual,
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
import { AlertTriangle, FileUp, FolderPlus, ScrollText, Shuffle, Gamepad2 } from "lucide-react";
import { useState } from "react";
import { GameCover } from "../../components/game-cover.tsx";
import { PresetSelect } from "../../components/settings/preset-select.tsx";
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
import { rulesEqual } from "./rule-sections.tsx";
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
  const [customName, setCustomName] = useState<string | null>(
    initialSelectedRomId ? "Platinum Hardcore Rando" : null,
  );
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
  const [rules, setRules] = useState<RunRules>(DEFAULT_RUN_RULES);
  const [rulePresetId, setRulePresetId] = useState<string | null>(null);
  const [randomizeFirst, setRandomizeFirst] = useState(true);
  const [rulesModalOpen, setRulesModalOpen] = useState(false);
  const [randomizerModalOpen, setRandomizerModalOpen] = useState(initialRandomizerModalOpen);

  const availableRoms = romLibrary.filter((r) => r.available && r.memoryProfile !== null);
  const selectedRom =
    availableRoms.find((r) => r.id === selectedRomId) ??
    (initialSelectedRomId ? availableRoms.find((r) => r.id === initialSelectedRomId) : null) ??
    null;

  const name =
    customName ??
    (selectedRom ? formatGameDisplayName(selectedRom.gameId, selectedRom.language) : "");
  const linkedProfile = selectedRandomizerProfileId
    ? (randomizerPresets.find(
        (p) =>
          p.id === selectedRandomizerProfileId &&
          randomizerSettings &&
          randomizerSettingsEqual(p.settings, randomizerSettings),
      ) ?? null)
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
  const supportsAttackBasedTmCompat = selectedRom
    ? selectedRom.postPatchCapabilities.attackBasedTmCompat
    : true;

  const randomizerValidationError = activeBuiltInSettings
    ? (validateRandomizerSettings(activeBuiltInSettings, selectedGameId)[0] ??
      (activeBuiltInSettings.tmsHmsCompatibilityMod === "vanilla_by_move" &&
      !supportsAttackBasedTmCompat
        ? "Attack-based TM compatibility is not supported for the selected ROM build."
        : null))
    : null;
  const selectedRules = rulePresets.find(
    (p) => p.id === rulePresetId && rulesEqual(p.rules, rules),
  );

  const handleAddRom = async () => {
    const added = await onAddRomToLibrary();
    if (!added) return;
    setSelectedRomId(added.id);
  };

  const handleSelectRandomizerProfile = (found: RandomizerPresetRecord | null) => {
    if (!found) {
      setSelectedRandomizerProfileId("");
      setRandomizerSettings(null);
      setRandomizerLabel(null);
      setExternalPresetPath(null);
      return;
    }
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
      setCustomName(null);
      setSelectedRomId("");
      setRandomizerSettings(null);
      setSelectedRandomizerProfileId("");
      setRandomizerLabel(null);
      setExternalPresetPath(null);
      setRules(DEFAULT_RUN_RULES);
      setRulePresetId(null);
      setRandomizeFirst(true);
      onOpenChange(false);
    }
  };

  const customRandomizerLabel = hasExternalPreset
    ? "File: " + effectiveRandomizerLabel
    : !linkedProfile && hasBuiltInRandomizer
      ? effectiveRandomizerLabel || "Custom settings"
      : undefined;

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-[35rem]">
          <DialogHeader className="px-6 pt-6 pb-2">
            <DialogTitle className="text-xl">New Solo Challenge</DialogTitle>
            <DialogDescription className="text-sm">
              Select a ROM from your library and configure optional randomization and rules.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-6 overflow-y-auto px-6 pt-4 pb-6 text-sm">
            <div className="space-y-1.5">
              <label htmlFor="solo-rom" className="text-sm font-semibold">
                Base ROM
              </label>
              <div className="flex items-center gap-2">
                {selectedRom ? (
                  <GameCover gameId={selectedRom.gameId} size="sm" />
                ) : (
                  <span className="grid size-9 shrink-0 place-items-center text-fg-subtle">
                    <Gamepad2 aria-hidden="true" size={22} />
                  </span>
                )}
                <Select
                  id="solo-rom"
                  aria-label="Select ROM from library"
                  value={selectedRom?.id ?? ""}
                  onChange={(e) => setSelectedRomId(e.target.value)}
                  className="h-9 min-w-0 flex-1 text-sm"
                >
                  <option value="">
                    {availableRoms.length > 0 ? "Choose a ROM" : "No compatible ROMs in Library"}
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
              {availableRoms.length === 0 && (
                <p className="text-xs text-fg-muted">
                  Live tracking supports German FireRed (BPRD rev 0) and German Platinum (CPUD rev
                  0).
                </p>
              )}
            </div>
            <div className="space-y-1.5">
              <label htmlFor="solo-name" className="text-sm font-semibold">
                Challenge name
              </label>
              <Input
                id="solo-name"
                value={name}
                onChange={(e) => setCustomName(e.target.value)}
                placeholder="e.g. Platinum Hardcore"
                className="h-9 text-sm"
              />
            </div>

            <div className="space-y-2.5">
              <div className="text-sm font-semibold">Randomizer</div>
              <div className="flex flex-wrap items-center gap-2">
                <PresetSelect
                  label="Select randomizer preset"
                  presets={randomizerPresets}
                  value={effectiveProfileId}
                  defaultLabel="Vanilla"
                  customLabel={customRandomizerLabel}
                  disabled={busy}
                  onSelect={handleSelectRandomizerProfile}
                />
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={busy}
                  onClick={() => setRandomizerModalOpen(true)}
                >
                  <Shuffle className="size-4 text-info" />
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
                  Attach .rnqs
                </Button>
              </div>

              {isRandomizedActive && (
                <div className="space-y-2 pt-0.5">
                  {hasExternalPreset && (
                    <p className="text-xs text-fg-muted">
                      This file will be used as supplied. Select Vanilla to remove it.
                    </p>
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
                    Randomize the first run
                  </label>

                  {randomizeFirst && !randomizerReady && (
                    <div className="flex items-center gap-1.5 rounded border border-warn-border bg-warn-surface/60 px-2.5 py-1.5 text-xs text-warn-fg">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                      Configure PokeRandoZX.jar and Java in Settings before randomizing Run #1.
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="space-y-2.5">
              <div className="text-sm font-semibold">Nuzlocke rules</div>
              <div className="flex items-center gap-2">
                <PresetSelect
                  label="Select rule preset"
                  presets={rulePresets}
                  value={selectedRules?.id ?? ""}
                  defaultLabel="Default rules"
                  customLabel={
                    !selectedRules && !rulesEqual(rules, DEFAULT_RUN_RULES)
                      ? "Custom rules"
                      : undefined
                  }
                  disabled={busy}
                  onSelect={(preset) => {
                    setRules(preset?.rules ?? DEFAULT_RUN_RULES);
                    setRulePresetId(preset?.id ?? null);
                  }}
                />
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={busy}
                  onClick={() => setRulesModalOpen(true)}
                >
                  <ScrollText className="size-4 text-shiny" /> Configure
                </Button>
              </div>
            </div>

            <div className="flex justify-end gap-3 pt-1">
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
          title="Nuzlocke rules"
          initialPresetId={selectedRules?.id ?? ""}
          mode="solo"
          initialRules={rules}
          presets={rulePresets}
          onSavePreset={onSaveRulePreset}
          onDeletePreset={onDeleteRulePreset}
          onApply={(nextRules, _applyMode, presetId) => {
            setRules(nextRules);
            setRulePresetId(presetId);
            setRulesModalOpen(false);
          }}
          onClose={() => setRulesModalOpen(false)}
        />
      )}

      {randomizerModalOpen && (
        <RandomizerModal
          title="Randomizer"
          gameId={selectedRom?.gameId ?? null}
          supportsAttackBasedTmCompat={supportsAttackBasedTmCompat}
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
