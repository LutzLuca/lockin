import type { EditablePartyPokemon } from "@lockin/domain";
import { HeartPulse, Sparkles } from "lucide-react";
import type { Dispatch, SetStateAction } from "react";
import { formatGameName } from "../../components/item-glyph.tsx";
import { PokemonSprite } from "../../components/pokemon-sprite.tsx";
import { Button } from "../../components/ui/button.tsx";
import { Checkbox } from "../../components/ui/checkbox.tsx";
import { Combobox, type ComboboxOption } from "../../components/ui/combobox.tsx";
import { Input } from "../../components/ui/input.tsx";
import {
  clampInt,
  hasMonChangedSinceBaseline,
  makeDraftFromPartyMon,
  MAX_IVS,
  STAT_KEYS,
  STAT_SHORT,
  sumEvs,
  ZERO_EVS,
  type PartyEditDraft,
} from "../../hooks/use-pokemon-editor.ts";

export function PartyQuickEditTab({
  party,
  itemOptions,
  moveOptions,
  partyDraft,
  setPartyDraft,
  showPartyStats,
  setShowPartyStats,
  canWrite,
  onQuickHeal,
  onApplyDraft,
}: {
  readonly party: readonly EditablePartyPokemon[];
  readonly itemOptions: readonly ComboboxOption[];
  readonly moveOptions: readonly ComboboxOption[];
  readonly partyDraft: PartyEditDraft | null;
  readonly setPartyDraft: Dispatch<SetStateAction<PartyEditDraft | null>>;
  readonly showPartyStats: boolean;
  readonly setShowPartyStats: Dispatch<SetStateAction<boolean>>;
  readonly canWrite: boolean;
  readonly onQuickHeal: (mon: EditablePartyPokemon) => Promise<void>;
  readonly onApplyDraft: (slot: number, heal: boolean) => Promise<void>;
}) {
  if (party.length === 0) {
    return (
      <p className="rounded-md border border-border bg-bg px-3 py-5 text-center text-xs text-fg-subtle">
        No party Pokémon loaded yet. Enter the overworld and refresh.
      </p>
    );
  }

  return (
    <div className="space-y-2.5">
      {party.map((mon) => {
        const isEditing = partyDraft?.expectedInstanceKey === mon.instanceKey;
        const draftEvTotal = partyDraft ? sumEvs(partyDraft.evs) : 0;
        return (
          <div
            key={`${mon.slot}-${mon.instanceKey}`}
            className="rounded-md border border-border bg-bg p-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2.5">
                <PokemonSprite
                  speciesId={mon.speciesId}
                  speciesName={mon.speciesName}
                  isShiny={mon.isShiny}
                  isEgg={mon.isEgg}
                  mode="icon"
                  size={30}
                />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-semibold text-fg">{mon.displayName}</span>
                    {mon.isShiny && <Sparkles className="h-3.5 w-3.5 text-shiny" />}
                    {!mon.isEgg && (
                      <span className="font-mono text-xs text-fg-muted tabular-nums">
                        Lv.{mon.level} · {mon.stats.hp}/{mon.stats.maxHp}
                      </span>
                    )}
                    {mon.isDebugIgnored && (
                      <span className="text-[11px] font-medium text-ok-fg">Debug</span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-fg-subtle">
                    <span>{mon.natureName}</span>
                    {mon.heldItemName && <span>· {formatGameName(mon.heldItemName)}</span>}
                  </div>
                </div>
              </div>

              {!mon.isEgg && (
                <div className="flex items-center gap-1.5">
                  <Button
                    size="xs"
                    variant="ok"
                    disabled={!canWrite}
                    onClick={() => void onQuickHeal(mon)}
                  >
                    <HeartPulse className="h-3.5 w-3.5" />
                    Heal
                  </Button>
                  <Button
                    size="xs"
                    variant="secondary"
                    onClick={() => {
                      if (isEditing) {
                        setPartyDraft(null);
                      } else {
                        setPartyDraft(makeDraftFromPartyMon(mon));
                        setShowPartyStats(false);
                      }
                    }}
                  >
                    {isEditing ? "Close" : "Edit"}
                  </Button>
                </div>
              )}
            </div>

            {!mon.isEgg && (
              <div className="mt-2 flex flex-wrap gap-1.5 text-xs text-fg-muted">
                {mon.moves
                  .filter((m) => m.moveId > 0)
                  .map((m) => (
                    <span
                      key={m.moveId}
                      className="rounded bg-surface-2 px-2 py-0.5 text-xs text-fg-muted"
                    >
                      {formatGameName(m.name)}{" "}
                      <span className="font-mono text-[11px] text-fg-subtle">
                        {m.pp}/{m.maxPp}
                      </span>
                    </span>
                  ))}
              </div>
            )}

            {partyDraft !== null && partyDraft.expectedInstanceKey === mon.instanceKey && (
              <div className="mt-3 space-y-3 border-t border-border pt-3">
                {hasMonChangedSinceBaseline(mon, partyDraft.baseline) && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-warn-border bg-warn-surface px-2.5 py-1.5 text-xs text-warn-fg">
                    <span>Changed in-game since opening Edit.</span>
                    <Button
                      size="xs"
                      variant="warn"
                      onClick={() => setPartyDraft(makeDraftFromPartyMon(mon))}
                    >
                      Reload
                    </Button>
                  </div>
                )}

                <div className="grid grid-cols-1 gap-3 @sm:grid-cols-3">
                  <div className="space-y-1">
                    <span className="text-xs font-medium text-fg-muted">Level</span>
                    <div className="flex items-center gap-1">
                      <Input
                        type="number"
                        min={1}
                        max={100}
                        value={partyDraft.level}
                        onChange={(e) =>
                          setPartyDraft((prev) =>
                            prev ? { ...prev, level: e.target.value } : prev,
                          )
                        }
                        className="w-16 font-mono tabular-nums"
                      />
                      <Button
                        size="xs"
                        variant="secondary"
                        onClick={() =>
                          setPartyDraft((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  level: String(
                                    Math.min(100, clampInt(prev.level, 1, 100, mon.level) + 5),
                                  ),
                                }
                              : prev,
                          )
                        }
                      >
                        +5
                      </Button>
                      <Button
                        size="xs"
                        variant="secondary"
                        onClick={() =>
                          setPartyDraft((prev) => (prev ? { ...prev, level: "100" } : prev))
                        }
                      >
                        100
                      </Button>
                    </div>
                  </div>

                  <div className="space-y-1 @sm:col-span-2">
                    <span className="text-xs font-medium text-fg-muted">Held Item</span>
                    <Combobox
                      ariaLabel="Party held item"
                      options={itemOptions}
                      value={String(partyDraft.heldItemId)}
                      onValueChange={(val) =>
                        setPartyDraft((prev) =>
                          prev ? { ...prev, heldItemId: Number(val) } : prev,
                        )
                      }
                      placeholder="(None)"
                      searchPlaceholder="Fuzzy search item…"
                    />
                  </div>
                </div>

                <div className="space-y-2 rounded-md border border-border bg-surface p-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-fg-muted">Moves</span>
                    <label className="flex cursor-pointer items-center gap-1.5 text-xs text-fg-muted">
                      <Checkbox
                        checked={partyDraft.restoreMovePp}
                        onCheckedChange={(v) =>
                          setPartyDraft((prev) =>
                            prev ? { ...prev, restoreMovePp: v === true } : prev,
                          )
                        }
                      />
                      Restore PP
                    </label>
                  </div>
                  <div className="grid grid-cols-1 gap-2 @sm:grid-cols-2">
                    {[0, 1, 2, 3].map((idx) => (
                      <Combobox
                        key={idx}
                        ariaLabel={`Party Move ${idx + 1}`}
                        options={moveOptions}
                        value={String(partyDraft.moves[idx] ?? 0)}
                        onValueChange={(val) => {
                          const parsed = Number(val);
                          setPartyDraft((prev) => {
                            if (!prev) return prev;
                            const copy: [number, number, number, number] = [
                              prev.moves[0],
                              prev.moves[1],
                              prev.moves[2],
                              prev.moves[3],
                            ];
                            copy[idx] = parsed;
                            return { ...prev, moves: copy };
                          });
                        }}
                        placeholder={`Move ${idx + 1}`}
                        searchPlaceholder="Fuzzy search move…"
                      />
                    ))}
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setShowPartyStats((prev) => !prev)}
                    className="cursor-pointer text-xs font-medium text-fg-muted underline underline-offset-2 hover:text-fg"
                  >
                    {showPartyStats ? "Hide IVs / EVs" : "Edit IVs / EVs"} (EVs: {draftEvTotal}
                    /510)
                  </button>
                  <div className="flex items-center gap-1.5">
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={!canWrite || draftEvTotal > 510}
                      onClick={() => void onApplyDraft(mon.slot, false)}
                    >
                      Apply Edits
                    </Button>
                    <Button
                      size="sm"
                      variant="default"
                      disabled={!canWrite || draftEvTotal > 510}
                      onClick={() => void onApplyDraft(mon.slot, true)}
                    >
                      Apply &amp; Heal
                    </Button>
                  </div>
                </div>

                {showPartyStats && (
                  <div className="space-y-2 rounded-md border border-border bg-surface p-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs text-fg-muted">IVs (top) &amp; EVs</span>
                      <div className="flex gap-1">
                        <Button
                          size="xs"
                          variant="outline"
                          onClick={() =>
                            setPartyDraft((prev) => (prev ? { ...prev, ivs: MAX_IVS } : prev))
                          }
                        >
                          31 IVs
                        </Button>
                        <Button
                          size="xs"
                          variant="ghost"
                          onClick={() =>
                            setPartyDraft((prev) => (prev ? { ...prev, evs: ZERO_EVS } : prev))
                          }
                        >
                          0 EVs
                        </Button>
                      </div>
                    </div>
                    <div className="grid grid-cols-6 gap-1.5">
                      {STAT_KEYS.map((key) => (
                        <div key={key} className="flex flex-col gap-1">
                          <span className="text-center text-[11px] font-medium text-fg-subtle">
                            {STAT_SHORT[key]}
                          </span>
                          <Input
                            type="number"
                            min={0}
                            max={31}
                            value={partyDraft.ivs[key]}
                            onChange={(e) =>
                              setPartyDraft((prev) =>
                                prev
                                  ? {
                                      ...prev,
                                      ivs: {
                                        ...prev.ivs,
                                        [key]: clampInt(e.target.value, 0, 31, 0),
                                      },
                                    }
                                  : prev,
                              )
                            }
                            className="h-7 px-1 text-center font-mono text-xs tabular-nums"
                          />
                          <Input
                            type="number"
                            min={0}
                            max={255}
                            value={partyDraft.evs[key]}
                            onChange={(e) =>
                              setPartyDraft((prev) =>
                                prev
                                  ? {
                                      ...prev,
                                      evs: {
                                        ...prev.evs,
                                        [key]: clampInt(e.target.value, 0, 255, 0),
                                      },
                                    }
                                  : prev,
                              )
                            }
                            className="h-7 px-1 text-center font-mono text-xs text-ok-fg tabular-nums"
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
