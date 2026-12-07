import {
  DEFAULT_RUN_RULES,
  formatGameDisplayName,
  type CreateChallengeInput,
  type RomLibraryEntry,
  type RulePresetRecord,
  type RunRules,
  type SaveRulePresetInput,
} from "@lockin/domain";
import { FolderPlus, ScrollText } from "lucide-react";
import { useState } from "react";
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
import { RulesModal } from "./rules-modal.tsx";

export function NewSoloChallengeDialog({
  open,
  onOpenChange,
  romLibrary,
  rulePresets,
  busy,
  onAddRomToLibrary,
  onPickPreset,
  onSaveRulePreset,
  onDeleteRulePreset,
  onCreateChallenge,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly romLibrary: readonly RomLibraryEntry[];
  readonly rulePresets: readonly RulePresetRecord[];
  readonly busy: boolean;
  readonly onAddRomToLibrary: () => Promise<RomLibraryEntry | null>;
  readonly onPickPreset: () => Promise<string | null>;
  readonly onSaveRulePreset: (input: SaveRulePresetInput) => Promise<RulePresetRecord | null>;
  readonly onDeleteRulePreset: (id: string) => Promise<boolean>;
  readonly onCreateChallenge: (input: CreateChallengeInput) => Promise<boolean>;
}) {
  const [name, setName] = useState("");
  const [selectedRomId, setSelectedRomId] = useState("");
  const [presetPath, setPresetPath] = useState<string | null>(null);
  const [rules, setRules] = useState<RunRules>(() => ({ ...DEFAULT_RUN_RULES }));
  const [randomizeFirst, setRandomizeFirst] = useState(true);
  const [rulesModalOpen, setRulesModalOpen] = useState(false);

  const availableRoms = romLibrary.filter((r) => r.available && r.memoryProfile !== null);
  const selectedRom = availableRoms.find((r) => r.id === selectedRomId) ?? null;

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

  const handleCreate = async () => {
    if (!selectedRom || !name.trim()) return;
    const ok = await onCreateChallenge({
      name: name.trim(),
      mode: "solo",
      romPath: selectedRom.filePath,
      presetPath,
      randomizeFirstAttempt: randomizeFirst && Boolean(presetPath),
      rules,
    });
    if (ok) {
      setName("");
      setSelectedRomId("");
      setPresetPath(null);
      setRules({ ...DEFAULT_RUN_RULES });
      setRandomizeFirst(true);
      onOpenChange(false);
    }
  };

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
          <div className="space-y-3.5 p-4 text-[13px]">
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
                      ? "Choose ROM from Library…"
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

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  void onPickPreset().then((picked) => {
                    if (picked) setPresetPath(picked);
                  });
                }}
              >
                .rnqs Preset (Optional)
              </Button>
              <Button size="sm" variant="outline" onClick={() => setRulesModalOpen(true)}>
                <ScrollText className="h-3.5 w-3.5" />
                Configure Rules
              </Button>
            </div>

            {presetPath && (
              <div className="space-y-2 rounded-md bg-bg/70 px-3 py-2">
                <div className="truncate font-mono text-xs text-fg-muted">{presetPath}</div>
                <label className="flex cursor-pointer items-center gap-2 text-xs text-fg">
                  <Checkbox
                    checked={randomizeFirst}
                    onCheckedChange={(checked) => setRandomizeFirst(checked === true)}
                  />
                  Randomize Run #1 with preset
                </label>
              </div>
            )}

            <div className="flex justify-end gap-2 border-t border-border pt-3">
              <Button variant="ghost" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button
                variant="default"
                disabled={!selectedRom || !name.trim() || busy}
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
    </>
  );
}
