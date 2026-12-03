import {
  DEFAULT_RUN_RULES,
  formatRunRulesSummaryParts,
  normalizeRunRules,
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
import { useEffect, useState } from "react";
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
  buttonLabel = "Configure Rules…",
  onConfigure,
}: {
  readonly rules: Partial<RunRules>;
  readonly includeSoulLink: boolean;
  readonly disabled?: boolean;
  readonly buttonLabel?: string;
  readonly onConfigure: () => void;
}) {
  const parts = formatRunRulesSummaryParts(rules, { includeSoulLink });
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950/60 px-2.5 py-1.5 text-[11px]">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="font-semibold text-slate-400">Rules:</span>
        {parts.map((part) => (
          <span
            key={part}
            className="rounded border border-slate-800 bg-slate-900 px-1.5 py-0.5 text-slate-200"
          >
            {part}
          </span>
        ))}
      </div>
      <button
        type="button"
        disabled={disabled}
        onClick={onConfigure}
        className="rounded border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-100 hover:bg-slate-700 disabled:opacity-40"
      >
        {buttonLabel}
      </button>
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
  readonly initialRules: Partial<RunRules>;
  readonly presets: readonly RulePresetRecord[];
  readonly showApplyMode?: boolean;
  readonly busy?: boolean;
  readonly onSavePreset: (input: SaveRulePresetInput) => Promise<RulePresetRecord | null>;
  readonly onDeletePreset: (id: string) => Promise<boolean>;
  readonly onApply: (rules: RunRules, applyMode: RuleApplyMode) => Promise<void> | void;
  readonly onClose: () => void;
}) {
  const [draft, setDraft] = useState<RunRules>(() => normalizeRunRules(initialRules));
  const [applyMode, setApplyMode] = useState<RuleApplyMode>("retroactive");
  const [selectedPresetId, setSelectedPresetId] = useState<string>("");
  const [presetNameDraft, setPresetNameDraft] = useState<string>("");
  const [savingPreset, setSavingPreset] = useState(false);
  const [presetFeedback, setPresetFeedback] = useState<string | null>(null);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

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
      setDraft(normalizeRunRules(found.rules));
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
        setPresetFeedback(`Saved "${saved.name}".`);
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
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-slate-700 bg-slate-900 text-slate-100 shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
          <div>
            <h2 className="text-sm font-semibold text-white">{title}</h2>
            <p className="text-[11px] text-slate-400">
              {isSoulLink
                ? "Shared rules enforced across all players in this Soul Link."
                : "Rules tracked and enforced for this Solo challenge."}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded px-2 py-1 text-xs text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            ✕
          </button>
        </div>

        <div className="border-b border-slate-800 bg-slate-950/50 px-4 py-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Load saved rule preset"
              value={selectedPresetId}
              onChange={(e) => handleLoadPreset(e.target.value)}
              className="min-w-40 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-100"
            >
              <option value="">
                {presets.length > 0 ? "Load saved preset…" : "No saved presets yet"}
              </option>
              {presets.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={presetNameDraft}
              onChange={(e) => setPresetNameDraft(e.target.value)}
              placeholder="Preset name (e.g. Platin Duo)"
              maxLength={80}
              className="min-w-44 flex-1 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-white placeholder:text-slate-500"
            />
            <button
              type="button"
              disabled={!presetNameDraft.trim() || savingPreset}
              onClick={() => void handleSaveNewPreset(false)}
              className="rounded border border-sky-500/40 bg-sky-950/50 px-2.5 py-1 text-xs font-medium text-sky-200 hover:bg-sky-900/50 disabled:opacity-40"
            >
              Save New
            </button>
            {selectedPreset && (
              <>
                <button
                  type="button"
                  disabled={!presetNameDraft.trim() || savingPreset}
                  onClick={() => void handleSaveNewPreset(true)}
                  className="rounded border border-slate-700 bg-slate-800 px-2 py-1 text-xs text-slate-200 hover:bg-slate-700 disabled:opacity-40"
                >
                  Update
                </button>
                <button
                  type="button"
                  disabled={savingPreset}
                  onClick={() => void handleDeleteSelectedPreset()}
                  className="rounded border border-rose-500/35 bg-rose-950/40 px-2 py-1 text-xs text-rose-200 hover:bg-rose-900/50 disabled:opacity-40"
                >
                  Delete
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => {
                setDraft({ ...DEFAULT_RUN_RULES });
                setSelectedPresetId("");
                setPresetFeedback("Reset to defaults.");
              }}
              className="ml-auto rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-300 hover:bg-slate-800"
            >
              Defaults
            </button>
          </div>
          {presetFeedback && <p className="mt-1 text-[11px] text-emerald-300">{presetFeedback}</p>}
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-4 py-3 text-xs">
          <section className="space-y-2.5 rounded-lg border border-slate-800 bg-slate-950/40 p-3">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Encounters &amp; Dupes
            </h3>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="font-medium text-slate-200">Dupes Clause</div>
                <div className="text-[11px] text-slate-500">
                  Branch-aware unlocks unevolved bases (e.g. Rabauz) once evolved to one branch.
                </div>
              </div>
              <select
                aria-label="Dupes clause mode"
                value={draft.dupesMode}
                onChange={(e) => {
                  const v = e.target.value;
                  const next: DupesMode = v === "branch" || v === "off" ? v : "family";
                  updateDraft("dupesMode", next);
                }}
                className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs text-white"
              >
                <option value="family">Evolution Family</option>
                <option value="branch">Branch-Aware (BW2)</option>
                <option value="off">Off</option>
              </select>
            </div>

            {isSoulLink && draft.dupesMode !== "off" && (
              <label className="flex items-center gap-2 text-slate-200">
                <input
                  type="checkbox"
                  checked={draft.sharedDupesClause}
                  onChange={(e) => updateDraft("sharedDupesClause", e.target.checked)}
                />
                Share Dupes across all players in the room
              </label>
            )}

            {draft.dupesMode !== "off" && (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-medium text-slate-200">Max Encounter Attempts / Route</div>
                    <div className="text-[11px] text-slate-500">
                      Total chances including dupe rerolls (3 = 1st + 2 rerolls). Route closes if
                      exhausted.
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <label className="flex items-center gap-1.5 text-slate-300">
                      <input
                        type="checkbox"
                        checked={draft.maxEncounterAttempts === null}
                        onChange={(e) =>
                          updateDraft("maxEncounterAttempts", e.target.checked ? null : 3)
                        }
                      />
                      Infinite
                    </label>
                    {draft.maxEncounterAttempts !== null && (
                      <input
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
                        className="w-16 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-right font-mono text-xs text-white"
                      />
                    )}
                  </div>
                </div>

                <label className="flex items-center gap-2 text-slate-200">
                  <input
                    type="checkbox"
                    checked={draft.failedEncounterExcludesSpecies}
                    onChange={(e) =>
                      updateDraft("failedEncounterExcludesSpecies", e.target.checked)
                    }
                  />
                  Failed / KO&apos;d encounters also exclude that species (unchecked = caught only)
                </label>

                <label className="flex items-center gap-2 text-slate-200">
                  <input
                    type="checkbox"
                    checked={draft.exemptSpecialFromDupes}
                    onChange={(e) => updateDraft("exemptSpecialFromDupes", e.target.checked)}
                  />
                  Exempt Static, Gift, Egg &amp; Fossil encounters from Dupes (still max 1 living
                  copy in party)
                </label>
              </>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="font-medium text-slate-200">Max Fossils per Run</div>
                <div className="text-[11px] text-slate-500">
                  Warn if more than this many Fossil Pokémon are claimed.
                </div>
              </div>
              <div className="flex items-center gap-2">
                <label className="flex items-center gap-1.5 text-slate-300">
                  <input
                    type="checkbox"
                    checked={draft.maxFossils === null}
                    onChange={(e) => updateDraft("maxFossils", e.target.checked ? null : 1)}
                  />
                  Unlimited
                </label>
                {draft.maxFossils !== null && (
                  <input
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
                    className="w-16 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-right font-mono text-xs text-white"
                  />
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="font-medium text-slate-200">Shiny Clause</div>
                <div className="text-[11px] text-slate-500">
                  Joker: always catchable, leaves open route open, swappable into any living link.
                </div>
              </div>
              <select
                aria-label="Shiny clause"
                value={draft.shinyClause}
                onChange={(e) => {
                  const v = e.target.value;
                  const next: ShinyClause = v === "route_alternative" || v === "off" ? v : "joker";
                  updateDraft("shinyClause", next);
                }}
                className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs text-white"
              >
                <option value="joker">Encounter Joker</option>
                <option value="route_alternative">Route Alternative</option>
                <option value="off">Off</option>
              </select>
            </div>
          </section>

          <section className="space-y-2.5 rounded-lg border border-slate-800 bg-slate-950/40 p-3">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Level Cap &amp; Battle
            </h3>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-medium text-slate-200">Level Cap</div>
              <select
                aria-label="Level cap rule"
                value={levelCapPresetId}
                onChange={(e) => handleLevelCapChange(e.target.value)}
                className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs text-white"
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
              </select>
            </div>

            {draft.levelCapRule.kind !== "none" && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-medium text-slate-200">Level Cap Milestones</div>
                  <div className="text-[11px] text-slate-500">
                    Choose whether Rivals &amp; Evil Team bosses enforce intermediate caps.
                  </div>
                </div>
                <select
                  aria-label="Level cap milestones"
                  value={draft.levelCapScope}
                  onChange={(e) => {
                    const next: LevelCapScope =
                      e.target.value === "gyms_and_league" ? "gyms_and_league" : "all_major";
                    updateDraft("levelCapScope", next);
                  }}
                  className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs text-white"
                >
                  <option value="all_major">
                    All Major Fights (Gyms, Rivals, Bosses &amp; League)
                  </option>
                  <option value="gyms_and_league">
                    Gyms &amp; League Only (Arenas + E4/Champ)
                  </option>
                </select>
              </div>
            )}

            <label className="flex items-center gap-2 text-slate-200">
              <input
                type="checkbox"
                checked={draft.battleStyleSet}
                onChange={(e) => updateDraft("battleStyleSet", e.target.checked)}
              />
              Auto-set Battle Style to Set (&ldquo;Folgen&rdquo;) on entering the overworld
            </label>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="font-medium text-slate-200">In-Battle Items</div>
                <div className="text-[11px] text-slate-500">
                  Mirror Opponent lets you use 1 item per item the trainer uses.
                </div>
              </div>
              <select
                aria-label="In-battle items rule"
                value={draft.inBattleItems}
                onChange={(e) => {
                  const v = e.target.value;
                  const next: InBattleItemsRule =
                    v === "none" || v === "unlimited" ? v : "mirror_opponent";
                  updateDraft("inBattleItems", next);
                }}
                className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs text-white"
              >
                <option value="mirror_opponent">Mirror Opponent (1:1)</option>
                <option value="none">None (Banned)</option>
                <option value="unlimited">Unlimited</option>
              </select>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="font-medium text-slate-200">
                  Elite Four Between-Battle Healing Cap
                </div>
                <div className="text-[11px] text-slate-500">
                  Counts Potions, Status heals, Ethers &amp; healing berries between E4 fights
                  (ignores Candies, TMs, Balls).
                </div>
              </div>
              <div className="flex items-center gap-2">
                <label className="flex items-center gap-1.5 text-slate-300">
                  <input
                    type="checkbox"
                    checked={draft.eliteFourOutOfBattleItemCap === null}
                    onChange={(e) =>
                      updateDraft("eliteFourOutOfBattleItemCap", e.target.checked ? null : 15)
                    }
                  />
                  Unlimited
                </label>
                {draft.eliteFourOutOfBattleItemCap !== null && (
                  <input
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
                    className="w-16 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-right font-mono text-xs text-white"
                  />
                )}
              </div>
            </div>
          </section>

          <section className="space-y-2.5 rounded-lg border border-slate-800 bg-slate-950/40 p-3">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Team &amp; Soul Link
            </h3>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="font-medium text-slate-200">
                  Max Legendaries &amp; Mythicals per Party
                </div>
                <div className="text-[11px] text-slate-500">
                  Set 0 to ban, or e.g. 2 to cap per team.
                </div>
              </div>
              <div className="flex items-center gap-2">
                <label className="flex items-center gap-1.5 text-slate-300">
                  <input
                    type="checkbox"
                    checked={draft.maxLegendariesInParty === null}
                    onChange={(e) =>
                      updateDraft("maxLegendariesInParty", e.target.checked ? null : 2)
                    }
                  />
                  Unlimited
                </label>
                {draft.maxLegendariesInParty !== null && (
                  <input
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
                    className="w-16 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-right font-mono text-xs text-white"
                  />
                )}
              </div>
            </div>

            {isSoulLink && (
              <label className="flex items-center gap-2 text-slate-200">
                <input
                  type="checkbox"
                  checked={draft.primaryTypeClause}
                  onChange={(e) => updateDraft("primaryTypeClause", e.target.checked)}
                />
                Primary-Type Party Clause (no duplicate primary type across combined parties)
              </label>
            )}
          </section>

          <section className="space-y-2 rounded-lg border border-slate-800 bg-slate-950/40 p-3">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              QoL
            </h3>
            <label className="flex items-center gap-2 text-slate-200">
              <input
                type="checkbox"
                checked={draft.starterRareCandies}
                onChange={(e) => updateDraft("starterRareCandies", e.target.checked)}
              />
              Auto-grant 999× Starter Rare Candies once upon entering the overworld
            </label>
          </section>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 bg-slate-950/60 px-4 py-3 text-xs">
          {showApplyMode ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] text-slate-400">Apply to history:</span>
              <label className="flex items-center gap-1 text-[11px] text-slate-200">
                <input
                  type="radio"
                  name="ruleApplyMode"
                  checked={applyMode === "retroactive"}
                  onChange={() => setApplyMode("retroactive")}
                />
                Re-evaluate whole run
              </label>
              <label className="flex items-center gap-1 text-[11px] text-slate-200">
                <input
                  type="radio"
                  name="ruleApplyMode"
                  checked={applyMode === "from_now"}
                  onChange={() => setApplyMode("from_now")}
                />
                From now on
              </label>
            </div>
          ) : (
            <span className="text-[11px] text-slate-500">
              You can edit these rules anytime mid-run.
            </span>
          )}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void onApply(draft, applyMode)}
              className="rounded-lg bg-emerald-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-40"
            >
              Apply Rules
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
