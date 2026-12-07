import {
  DEFAULT_RUN_RULES,
  formatRunRulesSummaryParts,
  type DupesMode,
  type InBattleItemsRule,
  type LevelCapRule,
  type LevelCapScope,
  type RuleApplyMode,
  type RulePresetRecord,
  type RunRules,
  type SaveRulePresetInput,
  type ShinyClause,
} from "@lockin/domain";
import { useState } from "react";
import { Button } from "./components/ui/button.tsx";
import { Checkbox } from "./components/ui/checkbox.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "./components/ui/dialog.tsx";
import { Input, Select } from "./components/ui/input.tsx";
import { Switch } from "./components/ui/switch.tsx";
import {
  formatCustomLevelCapOption,
  LEVEL_CAP_PRESETS,
  matchLevelCapPresetId,
  resolveLevelCapPresetRule,
} from "./level-cap-presets.ts";

export function RulesSummaryBar({
  rules,
  includeSoulLink,
  disabled,
  buttonLabel = "Configure Rules",
  onConfigure,
}: {
  readonly rules: RunRules;
  readonly includeSoulLink: boolean;
  readonly disabled?: boolean;
  readonly buttonLabel?: string;
  readonly onConfigure: () => void;
}) {
  const parts = formatRunRulesSummaryParts(rules, { includeSoulLink });
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-bg px-3 py-2 text-xs">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-fg-muted">
        {parts.map((part) => (
          <span key={part} className="text-fg">
            {part}
          </span>
        ))}
      </div>
      <Button size="sm" variant="secondary" disabled={disabled} onClick={onConfigure}>
        {buttonLabel}
      </Button>
    </div>
  );
}

export function RulesModal({
  title,
  mode,
  initialRules,
  presets,
  showApplyMode = false,
  busy = false,
  onSavePreset,
  onDeletePreset,
  onApply,
  onClose,
}: {
  readonly title: string;
  readonly mode: "solo" | "soul_link";
  readonly initialRules: RunRules;
  readonly presets: readonly RulePresetRecord[];
  readonly showApplyMode?: boolean;
  readonly busy?: boolean;
  readonly onSavePreset: (input: SaveRulePresetInput) => Promise<RulePresetRecord | null>;
  readonly onDeletePreset: (id: string) => Promise<boolean>;
  readonly onApply: (rules: RunRules, applyMode: RuleApplyMode) => Promise<void> | void;
  readonly onClose: () => void;
}) {
  const [draft, setDraft] = useState<RunRules>(() => ({ ...initialRules }));
  const [applyMode, setApplyMode] = useState<RuleApplyMode>("retroactive");
  const [selectedPresetId, setSelectedPresetId] = useState<string>("");
  const [presetNameDraft, setPresetNameDraft] = useState<string>("");
  const [savingPreset, setSavingPreset] = useState(false);
  const [presetFeedback, setPresetFeedback] = useState<string | null>(null);

  const isSoulLink = mode === "soul_link";
  const selectedPreset = presets.find((p) => p.id === selectedPresetId) ?? null;

  const updateDraft = <K extends keyof RunRules>(key: K, value: RunRules[K]) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
  };

  const handleLoadPreset = (id: string) => {
    setSelectedPresetId(id);
    setPresetFeedback(null);
    const found = presets.find((p) => p.id === id);
    if (found) {
      setDraft({ ...found.rules });
      setPresetNameDraft(found.name);
    }
  };

  const handleSaveNewPreset = async (overwriteExisting: boolean) => {
    const name = presetNameDraft.trim();
    if (!name || savingPreset) return;
    setSavingPreset(true);
    setPresetFeedback(null);
    try {
      const saved = await onSavePreset({
        ...(overwriteExisting && selectedPreset ? { id: selectedPreset.id } : {}),
        name,
        rules: draft,
      });
      if (saved) {
        setSelectedPresetId(saved.id);
        setPresetNameDraft(saved.name);
        setPresetFeedback(
          overwriteExisting ? `Updated "${saved.name}".` : `Saved "${saved.name}".`,
        );
      }
    } finally {
      setSavingPreset(false);
    }
  };

  const handleDeleteSelectedPreset = async () => {
    if (!selectedPreset || savingPreset) return;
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

  const levelCapPresetId = matchLevelCapPresetId(draft.levelCapRule);

  const handleLevelCapChange = (value: string) => {
    const resolved: LevelCapRule | null = resolveLevelCapPresetRule(value);
    if (resolved) {
      updateDraft("levelCapRule", resolved);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle className="text-[15px]">{title}</DialogTitle>
          <DialogDescription className="text-xs">
            {isSoulLink
              ? "Shared rules enforced across all players in this Soul Link."
              : "Rules tracked and enforced for this Solo challenge."}
          </DialogDescription>
        </DialogHeader>

        <div className="border-b border-border bg-bg/60 px-4 py-2.5 text-[13px]">
          <div className="flex flex-wrap items-center gap-2">
            <Select
              aria-label="Load saved rule preset"
              value={selectedPresetId}
              onChange={(e) => handleLoadPreset(e.target.value)}
              className="min-w-44"
            >
              <option value="">
                {presets.length > 0 ? "Load saved preset…" : "No saved presets yet"}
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
              placeholder="Preset name (e.g. Platinum Duo)"
              maxLength={80}
              className="min-w-44 flex-1"
            />
            <Button
              size="sm"
              variant="secondary"
              disabled={!presetNameDraft.trim() || savingPreset}
              onClick={() => void handleSaveNewPreset(false)}
            >
              Save New
            </Button>
            {selectedPreset && (
              <>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={!presetNameDraft.trim() || savingPreset}
                  onClick={() => void handleSaveNewPreset(true)}
                >
                  Update
                </Button>
                <Button
                  size="sm"
                  variant="destructive"
                  disabled={savingPreset}
                  onClick={() => void handleDeleteSelectedPreset()}
                >
                  Delete
                </Button>
              </>
            )}
            <Button
              size="sm"
              variant="ghost"
              className="ml-auto"
              onClick={() => {
                setDraft({ ...DEFAULT_RUN_RULES });
                setSelectedPresetId("");
                setPresetFeedback("Reset to defaults.");
              }}
            >
              Defaults
            </Button>
          </div>
          {presetFeedback && <p className="mt-1.5 text-xs text-ok-fg">{presetFeedback}</p>}
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-4 py-4 text-[13px]">
          <section className="space-y-3.5 rounded-lg border border-border bg-bg p-4">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-fg-subtle">
              Encounters &amp; Dupes
            </h3>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="font-medium text-fg">Dupes Clause</div>
                <div className="text-xs text-fg-subtle">
                  Branch-aware unlocks unevolved bases once evolved to one branch.
                </div>
              </div>
              <Select
                aria-label="Dupes clause mode"
                value={draft.dupesMode}
                onChange={(e) => {
                  const v = e.target.value;
                  const next: DupesMode = v === "branch" || v === "off" ? v : "family";
                  updateDraft("dupesMode", next);
                }}
              >
                <option value="family">Evolution Family</option>
                <option value="branch">Branch-Aware (BW2)</option>
                <option value="off">Off</option>
              </Select>
            </div>

            {isSoulLink && draft.dupesMode !== "off" && (
              <div className="flex items-center justify-between gap-3">
                <label htmlFor="rule-shared-dupes" className="cursor-pointer text-fg">
                  Share Dupes across all players in the room
                </label>
                <Switch
                  id="rule-shared-dupes"
                  checked={draft.sharedDupesClause}
                  onCheckedChange={(v) => updateDraft("sharedDupesClause", v)}
                />
              </div>
            )}

            {draft.dupesMode !== "off" && (
              <>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="font-medium text-fg">Max Encounter Attempts / Route</div>
                    <div className="text-xs text-fg-subtle">
                      Total chances including dupe rerolls. Route closes if exhausted.
                    </div>
                  </div>
                  <div className="flex items-center gap-2.5">
                    <label className="flex cursor-pointer items-center gap-2 text-xs text-fg-muted">
                      <Checkbox
                        checked={draft.maxEncounterAttempts === null}
                        onCheckedChange={(checked) =>
                          updateDraft("maxEncounterAttempts", checked === true ? null : 3)
                        }
                      />
                      Infinite
                    </label>
                    {draft.maxEncounterAttempts !== null && (
                      <Input
                        type="number"
                        aria-label="Max encounter attempts"
                        min={1}
                        max={99}
                        value={draft.maxEncounterAttempts}
                        onChange={(e) => {
                          const parsed = Number.parseInt(e.target.value, 10);
                          if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 99) {
                            updateDraft("maxEncounterAttempts", parsed);
                          }
                        }}
                        className="w-16 text-right font-mono tabular-nums"
                      />
                    )}
                  </div>
                </div>

                <div className="flex items-center justify-between gap-3">
                  <label htmlFor="rule-failed-excludes" className="cursor-pointer text-fg">
                    Failed / KO&apos;d encounters also exclude that species
                  </label>
                  <Switch
                    id="rule-failed-excludes"
                    checked={draft.failedEncounterExcludesSpecies}
                    onCheckedChange={(v) => updateDraft("failedEncounterExcludesSpecies", v)}
                  />
                </div>

                <div className="flex items-center justify-between gap-3">
                  <label htmlFor="rule-exempt-special" className="cursor-pointer text-fg">
                    Exempt Static, Gift, Egg &amp; Fossil encounters from Dupes
                  </label>
                  <Switch
                    id="rule-exempt-special"
                    checked={draft.exemptSpecialFromDupes}
                    onCheckedChange={(v) => updateDraft("exemptSpecialFromDupes", v)}
                  />
                </div>
              </>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="font-medium text-fg">Max Fossils per Run</div>
                <div className="text-xs text-fg-subtle">
                  Warn if more than this many Fossil Pokémon are claimed.
                </div>
              </div>
              <div className="flex items-center gap-2.5">
                <label className="flex cursor-pointer items-center gap-2 text-xs text-fg-muted">
                  <Checkbox
                    checked={draft.maxFossils === null}
                    onCheckedChange={(checked) =>
                      updateDraft("maxFossils", checked === true ? null : 1)
                    }
                  />
                  Unlimited
                </label>
                {draft.maxFossils !== null && (
                  <Input
                    type="number"
                    aria-label="Max fossils"
                    min={0}
                    max={20}
                    value={draft.maxFossils}
                    onChange={(e) => {
                      const parsed = Number.parseInt(e.target.value, 10);
                      if (Number.isInteger(parsed) && parsed >= 0 && parsed <= 20) {
                        updateDraft("maxFossils", parsed);
                      }
                    }}
                    className="w-16 text-right font-mono tabular-nums"
                  />
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="font-medium text-fg">Shiny Clause</div>
                <div className="text-xs text-fg-subtle">
                  Joker: always catchable, leaves open route open, swappable into any living link.
                </div>
              </div>
              <Select
                aria-label="Shiny clause"
                value={draft.shinyClause}
                onChange={(e) => {
                  const v = e.target.value;
                  const next: ShinyClause = v === "route_alternative" || v === "off" ? v : "joker";
                  updateDraft("shinyClause", next);
                }}
              >
                <option value="joker">Encounter Joker</option>
                <option value="route_alternative">Route Alternative</option>
                <option value="off">Off</option>
              </Select>
            </div>
          </section>

          <section className="space-y-3.5 rounded-lg border border-border bg-bg p-4">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-fg-subtle">
              Level Cap &amp; Battle
            </h3>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="font-medium text-fg">Level Cap</div>
              <Select
                aria-label="Level cap rule"
                value={levelCapPresetId}
                onChange={(e) => handleLevelCapChange(e.target.value)}
              >
                {levelCapPresetId === "__custom__" && (
                  <option value="__custom__">
                    {formatCustomLevelCapOption(draft.levelCapRule)}
                  </option>
                )}
                {LEVEL_CAP_PRESETS.map((preset) => (
                  <option key={preset.id} value={preset.id}>
                    {preset.label}
                  </option>
                ))}
              </Select>
            </div>

            {draft.levelCapRule.kind !== "none" && (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="font-medium text-fg">Level Cap Milestones</div>
                  <div className="text-xs text-fg-subtle">
                    Choose whether Rivals &amp; Evil Team bosses enforce intermediate caps.
                  </div>
                </div>
                <Select
                  aria-label="Level cap milestones"
                  value={draft.levelCapScope}
                  onChange={(e) => {
                    const next: LevelCapScope =
                      e.target.value === "gyms_and_league" ? "gyms_and_league" : "all_major";
                    updateDraft("levelCapScope", next);
                  }}
                >
                  <option value="all_major">All Major Fights (Gyms, Rivals, Bosses)</option>
                  <option value="gyms_and_league">Gyms &amp; League Only</option>
                </Select>
              </div>
            )}

            <div className="flex items-center justify-between gap-3">
              <label htmlFor="rule-battle-style" className="cursor-pointer text-fg">
                Auto-set Battle Style to Set (&ldquo;Folgen&rdquo;) on entering overworld
              </label>
              <Switch
                id="rule-battle-style"
                checked={draft.battleStyleSet}
                onCheckedChange={(v) => updateDraft("battleStyleSet", v)}
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="font-medium text-fg">In-Battle Items</div>
                <div className="text-xs text-fg-subtle">
                  Mirror Opponent lets you use 1 item per item the trainer uses.
                </div>
              </div>
              <Select
                aria-label="In-battle items rule"
                value={draft.inBattleItems}
                onChange={(e) => {
                  const v = e.target.value;
                  const next: InBattleItemsRule =
                    v === "none" || v === "unlimited" ? v : "mirror_opponent";
                  updateDraft("inBattleItems", next);
                }}
              >
                <option value="mirror_opponent">Mirror Opponent (1:1)</option>
                <option value="none">None (Banned)</option>
                <option value="unlimited">Unlimited</option>
              </Select>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="font-medium text-fg">Elite Four Healing Cap</div>
                <div className="text-xs text-fg-subtle">
                  Counts Potions, Status heals, Ethers &amp; healing berries between E4 fights.
                </div>
              </div>
              <div className="flex items-center gap-2.5">
                <label className="flex cursor-pointer items-center gap-2 text-xs text-fg-muted">
                  <Checkbox
                    checked={draft.eliteFourOutOfBattleItemCap === null}
                    onCheckedChange={(checked) =>
                      updateDraft("eliteFourOutOfBattleItemCap", checked === true ? null : 15)
                    }
                  />
                  Unlimited
                </label>
                {draft.eliteFourOutOfBattleItemCap !== null && (
                  <Input
                    type="number"
                    aria-label="Elite Four healing item cap"
                    min={0}
                    max={99}
                    value={draft.eliteFourOutOfBattleItemCap}
                    onChange={(e) => {
                      const parsed = Number.parseInt(e.target.value, 10);
                      if (Number.isInteger(parsed) && parsed >= 0 && parsed <= 99) {
                        updateDraft("eliteFourOutOfBattleItemCap", parsed);
                      }
                    }}
                    className="w-16 text-right font-mono tabular-nums"
                  />
                )}
              </div>
            </div>
          </section>

          <section className="space-y-3.5 rounded-lg border border-border bg-bg p-4">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-fg-subtle">
              Team &amp; Soul Link
            </h3>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="font-medium text-fg">Max Legendaries &amp; Mythicals per Party</div>
                <div className="text-xs text-fg-subtle">
                  Set 0 to ban, or e.g. 2 to cap per team.
                </div>
              </div>
              <div className="flex items-center gap-2.5">
                <label className="flex cursor-pointer items-center gap-2 text-xs text-fg-muted">
                  <Checkbox
                    checked={draft.maxLegendariesInParty === null}
                    onCheckedChange={(checked) =>
                      updateDraft("maxLegendariesInParty", checked === true ? null : 2)
                    }
                  />
                  Unlimited
                </label>
                {draft.maxLegendariesInParty !== null && (
                  <Input
                    type="number"
                    aria-label="Max legendaries in party"
                    min={0}
                    max={6}
                    value={draft.maxLegendariesInParty}
                    onChange={(e) => {
                      const parsed = Number.parseInt(e.target.value, 10);
                      if (Number.isInteger(parsed) && parsed >= 0 && parsed <= 6) {
                        updateDraft("maxLegendariesInParty", parsed);
                      }
                    }}
                    className="w-16 text-right font-mono tabular-nums"
                  />
                )}
              </div>
            </div>

            {isSoulLink && (
              <div className="flex items-center justify-between gap-3">
                <label htmlFor="rule-primary-type" className="cursor-pointer text-fg">
                  Primary-Type Party Clause (no duplicate primary type across combined parties)
                </label>
                <Switch
                  id="rule-primary-type"
                  checked={draft.primaryTypeClause}
                  onCheckedChange={(v) => updateDraft("primaryTypeClause", v)}
                />
              </div>
            )}
          </section>

          <section className="space-y-3 rounded-lg border border-border bg-bg p-4">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-fg-subtle">
              QoL
            </h3>
            <div className="flex items-center justify-between gap-3">
              <label htmlFor="rule-starter-candies" className="cursor-pointer text-fg">
                Auto-grant 999x Starter Rare Candies once upon entering overworld
              </label>
              <Switch
                id="rule-starter-candies"
                checked={draft.starterRareCandies}
                onCheckedChange={(v) => updateDraft("starterRareCandies", v)}
              />
            </div>
          </section>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border bg-surface-2/50 px-4 py-3 text-xs">
          {showApplyMode ? (
            <div className="flex flex-wrap items-center gap-3">
              <span className="font-medium text-fg-muted">Scope:</span>
              <label className="flex cursor-pointer items-center gap-1.5 text-[13px] text-fg">
                <input
                  type="radio"
                  name="ruleApplyMode"
                  checked={applyMode === "retroactive"}
                  onChange={() => setApplyMode("retroactive")}
                  className="accent-fg"
                />
                Re-evaluate whole run
              </label>
              <label className="flex cursor-pointer items-center gap-1.5 text-[13px] text-fg">
                <input
                  type="radio"
                  name="ruleApplyMode"
                  checked={applyMode === "from_now"}
                  onChange={() => setApplyMode("from_now")}
                  className="accent-fg"
                />
                From now on
              </label>
            </div>
          ) : (
            <span className="text-xs text-fg-subtle">Editable anytime mid-run.</span>
          )}
          <div className="flex items-center gap-2">
            <Button size="default" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button
              size="default"
              variant="default"
              disabled={busy}
              onClick={() => void onApply(draft, applyMode)}
            >
              Apply Rules
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
