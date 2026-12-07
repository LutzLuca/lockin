import type {
  EditPartyPokemonInput,
  LivePokemonEditorState,
  SpawnPokemonInput,
  SpawnPokemonResult,
  UndoPokemonEditResult,
} from "@lockin/domain";
import { HeartPulse, RefreshCw, Sparkles, Undo2 } from "lucide-react";
import { memo, useMemo } from "react";
import { formatGameName, ItemGlyph } from "./components/item-glyph.tsx";
import { PokemonSprite } from "./components/pokemon-sprite.tsx";
import { Button } from "./components/ui/button.tsx";
import { Checkbox } from "./components/ui/checkbox.tsx";
import { cn } from "./components/ui/cn.ts";
import { Combobox, type ComboboxOption } from "./components/ui/combobox.tsx";
import { Input, Select } from "./components/ui/input.tsx";
import {
  clampInt,
  GOD_PHYSICAL_EVS,
  GOD_SPECIAL_EVS,
  hasMonChangedSinceBaseline,
  makeDraftFromPartyMon,
  MAX_IVS,
  NATURE_LABELS,
  STAT_KEYS,
  STAT_SHORT,
  sumEvs,
  usePokemonEditor,
  ZERO_EVS,
} from "./hooks/use-pokemon-editor.ts";

export interface PokemonEditorDrawerProps {
  readonly scene: string | null;
  readonly disabled: boolean;
  readonly onLoadEditor: () => Promise<LivePokemonEditorState>;
  readonly onSpawnPokemon: (input: SpawnPokemonInput) => Promise<SpawnPokemonResult>;
  readonly onEditPartyPokemon: (input: EditPartyPokemonInput) => Promise<LivePokemonEditorState>;
  readonly onUndoLastEdit: () => Promise<UndoPokemonEditResult>;
  readonly onSetDebugIgnored: (
    instanceKey: string,
    ignored: boolean,
  ) => Promise<LivePokemonEditorState>;
}

export const PokemonEditorDrawer = memo(function PokemonEditorDrawer({
  scene,
  disabled,
  onLoadEditor,
  onSpawnPokemon,
  onEditPartyPokemon,
  onUndoLastEdit,
  onSetDebugIgnored,
}: PokemonEditorDrawerProps) {
  const {
    editor,
    loading,
    saving,
    tab,
    setTab,
    statusMessage,
    setSpeciesId,
    spawnLevel,
    setSpawnLevel,
    nickname,
    setNickname,
    natureId,
    setNatureId,
    setAbilitySlot,
    spawnHeldItemId,
    setSpawnHeldItemId,
    spawnMoves,
    setSpawnMoves,
    shiny,
    setShiny,
    ignoreInTracker,
    setIgnoreInTracker,
    showSpawnStats,
    setShowSpawnStats,
    spawnIvs,
    setSpawnIvs,
    spawnEvs,
    setSpawnEvs,
    spawnBoxIdx,
    setSpawnBoxIdx,
    spawnSlotIdx,
    setSpawnSlotIdx,
    partyDraft,
    setPartyDraft,
    showPartyStats,
    setShowPartyStats,
    effectiveSpeciesId,
    selectedSpecies,
    effectiveAbilitySlot,
    selectedBoxSummary,
    effectiveCanEdit,
    effectiveDisabledReason,
    canWrite,
    spawnEvTotal,
    refreshEditor,
    applyGodPreset,
    applyStandardPreset,
    handleSpawn,
    handleQuickHeal,
    handleApplyPartyDraft,
    handleUndo,
    handleTrackDebugMon,
  } = usePokemonEditor({
    scene,
    disabled,
    onLoadEditor,
    onSpawnPokemon,
    onEditPartyPokemon,
    onUndoLastEdit,
    onSetDebugIgnored,
  });

  const speciesOptions = useMemo((): readonly ComboboxOption[] => {
    if (!editor) return [];
    return editor.speciesCatalog.map((s) => {
      const label = formatGameName(s.name);
      return {
        value: String(s.speciesId),
        label,
        searchText: `${s.name} ${s.speciesId} #${String(s.speciesId).padStart(3, "0")}`,
        secondary: `#${String(s.speciesId).padStart(3, "0")}`,
        icon: <PokemonSprite speciesId={s.speciesId} speciesName={label} mode="icon" size={22} />,
      };
    });
  }, [editor]);

  const itemOptions = useMemo((): readonly ComboboxOption[] => {
    const base: ComboboxOption[] = [{ value: "0", label: "(None)" }];
    if (!editor) return base;
    for (const item of editor.itemCatalog) {
      const label = formatGameName(item.name);
      base.push({
        value: String(item.itemId),
        label,
        searchText: `${item.name} ${item.itemId}`,
        icon: <ItemGlyph name={item.name} size={14} />,
      });
    }
    return base;
  }, [editor]);

  const moveOptions = useMemo((): readonly ComboboxOption[] => {
    const base: ComboboxOption[] = [{ value: "0", label: "(Empty)" }];
    if (!editor) return base;
    for (const m of editor.moveCatalog) {
      const label = formatGameName(m.name);
      base.push({
        value: String(m.moveId),
        label,
        searchText: `${m.name} ${m.moveId}`,
        secondary: `${m.basePp} PP`,
      });
    }
    return base;
  }, [editor]);

  return (
    <div className="space-y-4 text-[13px]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-fg-muted">
          Overworld-only CAS RAM edits with byte-exact undo.
        </span>
        <div className="flex items-center gap-1.5">
          {editor?.pendingUndo && (
            <Button
              size="sm"
              variant="warn"
              disabled={!canWrite}
              title={`Restore exact pre-edit RAM bytes for: ${editor.pendingUndo.summary}`}
              onClick={() => void handleUndo()}
            >
              <Undo2 className="h-3.5 w-3.5" />
              Undo{editor.undoDepth > 1 ? ` (${editor.undoDepth})` : ""}
            </Button>
          )}
          <Button
            size="sm"
            variant="secondary"
            disabled={loading || saving}
            onClick={() => void refreshEditor()}
          >
            <RefreshCw className="h-3.5 w-3.5" />
            {loading ? "Reading…" : "Refresh"}
          </Button>
        </div>
      </div>

      {!effectiveCanEdit && effectiveDisabledReason && (
        <div className="rounded-md border border-warn-border bg-warn-surface px-3 py-2 text-xs text-warn-fg">
          {effectiveDisabledReason}
        </div>
      )}

      {!editor && !effectiveDisabledReason && !statusMessage && (
        <p className="text-xs text-fg-subtle">Reading Pokémon data from RAM…</p>
      )}

      {statusMessage && (
        <div
          className={cn(
            "rounded-md border px-3 py-2 text-xs",
            statusMessage.tone === "ok"
              ? "border-ok-border bg-ok-surface text-ok-fg"
              : "border-danger-border bg-danger-surface text-danger-fg",
          )}
        >
          {statusMessage.text}
        </div>
      )}

      {editor && editor.supported && (
        <>
          <div className="flex items-center gap-1 border-b border-border pb-2">
            <button
              type="button"
              aria-pressed={tab === "spawn"}
              onClick={() => setTab("spawn")}
              className={cn(
                "cursor-pointer rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
                tab === "spawn"
                  ? "bg-surface-3 text-fg"
                  : "text-fg-muted hover:bg-surface-2 hover:text-fg",
              )}
            >
              Spawn to PC Box
            </button>
            <button
              type="button"
              aria-pressed={tab === "party"}
              onClick={() => setTab("party")}
              className={cn(
                "cursor-pointer rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
                tab === "party"
                  ? "bg-surface-3 text-fg"
                  : "text-fg-muted hover:bg-surface-2 hover:text-fg",
              )}
            >
              Party Quick-Edit ({editor.party.length})
            </button>
          </div>

          {tab === "spawn" && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="mr-1 text-xs text-fg-subtle">Presets</span>
                <Button size="xs" variant="secondary" onClick={() => applyGodPreset("physical")}>
                  GOD Physical (Lv.100)
                </Button>
                <Button size="xs" variant="secondary" onClick={() => applyGodPreset("special")}>
                  GOD Special (Lv.100)
                </Button>
                <Button size="xs" variant="ghost" onClick={applyStandardPreset}>
                  Reset
                </Button>
              </div>

              <div className="grid grid-cols-1 gap-3 @sm:grid-cols-2">
                <div className="space-y-1 @sm:col-span-2">
                  <span className="text-xs font-medium text-fg-muted">Species</span>
                  <Combobox
                    ariaLabel="Species"
                    options={speciesOptions}
                    value={String(effectiveSpeciesId)}
                    onValueChange={(val) => setSpeciesId(Number(val))}
                    placeholder="Choose species…"
                    searchPlaceholder="Fuzzy search species or #…"
                  />
                </div>

                <label className="space-y-1">
                  <span className="text-xs font-medium text-fg-muted">Level (1-100)</span>
                  <Input
                    type="number"
                    min={1}
                    max={100}
                    value={spawnLevel}
                    onChange={(e) => setSpawnLevel(e.target.value)}
                    className="font-mono tabular-nums"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-xs font-medium text-fg-muted">Nickname (optional)</span>
                  <Input
                    type="text"
                    maxLength={10}
                    value={nickname}
                    onChange={(e) => setNickname(e.target.value)}
                    placeholder={selectedSpecies ? formatGameName(selectedSpecies.name) : "Default"}
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-xs font-medium text-fg-muted">Nature</span>
                  <Select
                    aria-label="Nature"
                    value={natureId}
                    onChange={(e) => setNatureId(Number(e.target.value))}
                    className="w-full"
                  >
                    {NATURE_LABELS.map((label, idx) => (
                      <option key={label} value={idx}>
                        {label}
                      </option>
                    ))}
                  </Select>
                </label>

                <label className="space-y-1">
                  <span className="text-xs font-medium text-fg-muted">Ability</span>
                  <Select
                    aria-label="Ability"
                    value={effectiveAbilitySlot}
                    onChange={(e) => setAbilitySlot(e.target.value === "1" ? 1 : 0)}
                    className="w-full"
                  >
                    <option value={0}>
                      Slot 1
                      {selectedSpecies?.abilities[0]
                        ? `: ${formatGameName(selectedSpecies.abilities[0])}`
                        : ""}
                    </option>
                    {selectedSpecies?.abilities[1] && (
                      <option value={1}>
                        Slot 2: {formatGameName(selectedSpecies.abilities[1])}
                      </option>
                    )}
                  </Select>
                </label>

                <div className="space-y-1 @sm:col-span-2">
                  <span className="text-xs font-medium text-fg-muted">Held Item (optional)</span>
                  <Combobox
                    ariaLabel="Held item"
                    options={itemOptions}
                    value={String(spawnHeldItemId)}
                    onValueChange={(val) => setSpawnHeldItemId(Number(val))}
                    placeholder="(None)"
                    searchPlaceholder="Fuzzy search item…"
                  />
                </div>
              </div>

              <div className="space-y-2 rounded-md border border-border bg-bg p-3">
                <div className="text-xs font-medium text-fg-muted">Moves (up to 4)</div>
                <div className="grid grid-cols-1 gap-2 @sm:grid-cols-2">
                  {[0, 1, 2, 3].map((idx) => (
                    <Combobox
                      key={idx}
                      ariaLabel={`Spawn Move ${idx + 1}`}
                      options={moveOptions}
                      value={String(spawnMoves[idx] ?? 0)}
                      onValueChange={(val) => {
                        const parsed = Number(val);
                        setSpawnMoves((prev) => {
                          const copy: [number, number, number, number] = [
                            prev[0],
                            prev[1],
                            prev[2],
                            prev[3],
                          ];
                          copy[idx] = parsed;
                          return copy;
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
                  onClick={() => setShowSpawnStats((prev) => !prev)}
                  className="cursor-pointer text-xs font-medium text-fg-muted underline underline-offset-2 hover:text-fg"
                >
                  {showSpawnStats ? "Hide IVs / EVs" : "Customize IVs / EVs"} (EVs: {spawnEvTotal}
                  /510)
                </button>
                <div className="flex flex-wrap items-center gap-4 text-xs">
                  <label className="flex cursor-pointer items-center gap-1.5 text-shiny-fg">
                    <Checkbox checked={shiny} onCheckedChange={(v) => setShiny(v === true)} />
                    Shiny
                  </label>
                  <label className="flex cursor-pointer items-center gap-1.5 text-fg">
                    <Checkbox
                      checked={ignoreInTracker}
                      onCheckedChange={(v) => setIgnoreInTracker(v === true)}
                    />
                    Ignore in tracker
                  </label>
                </div>
              </div>

              {showSpawnStats && (
                <div className="space-y-2.5 rounded-md border border-border bg-bg p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs text-fg-muted">
                      IVs (top) &amp; EVs (bottom · {spawnEvTotal}/510)
                    </span>
                    <div className="flex flex-wrap gap-1">
                      <Button size="xs" variant="outline" onClick={() => setSpawnIvs(MAX_IVS)}>
                        31 IVs
                      </Button>
                      <Button
                        size="xs"
                        variant="outline"
                        onClick={() => setSpawnEvs(GOD_PHYSICAL_EVS)}
                      >
                        252 Atk/Spe
                      </Button>
                      <Button
                        size="xs"
                        variant="outline"
                        onClick={() => setSpawnEvs(GOD_SPECIAL_EVS)}
                      >
                        252 SpA/Spe
                      </Button>
                      <Button size="xs" variant="ghost" onClick={() => setSpawnEvs(ZERO_EVS)}>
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
                          aria-label={`Spawn ${STAT_SHORT[key]} IV`}
                          min={0}
                          max={31}
                          value={spawnIvs[key]}
                          onChange={(e) =>
                            setSpawnIvs((prev) => ({
                              ...prev,
                              [key]: clampInt(e.target.value, 0, 31, 0),
                            }))
                          }
                          className="h-7 px-1 text-center font-mono text-xs tabular-nums"
                        />
                        <Input
                          type="number"
                          aria-label={`Spawn ${STAT_SHORT[key]} EV`}
                          min={0}
                          max={255}
                          value={spawnEvs[key]}
                          onChange={(e) =>
                            setSpawnEvs((prev) => ({
                              ...prev,
                              [key]: clampInt(e.target.value, 0, 255, 0),
                            }))
                          }
                          className="h-7 px-1 text-center font-mono text-xs text-ok-fg tabular-nums"
                        />
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="sticky bottom-0 z-10 -mx-4 -mb-4 flex flex-wrap items-center justify-between gap-2 border-t border-border bg-surface px-4 py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Select
                    aria-label="Target PC Box"
                    value={spawnBoxIdx}
                    onChange={(e) => {
                      setSpawnBoxIdx(e.target.value);
                      setSpawnSlotIdx("auto");
                    }}
                  >
                    <option value="auto">Auto (First empty PC slot)</option>
                    {editor.boxes.map((box) => (
                      <option key={box.boxIndex} value={String(box.boxIndex)}>
                        {box.name} ({box.occupiedSlots.length}/{editor.slotsPerBox})
                      </option>
                    ))}
                  </Select>
                  {selectedBoxSummary && (
                    <Select
                      aria-label="Target PC Slot"
                      value={spawnSlotIdx}
                      onChange={(e) => setSpawnSlotIdx(e.target.value)}
                    >
                      <option value="auto">First empty in box</option>
                      {Array.from({ length: editor.slotsPerBox }, (_, idx) => {
                        const occupied = selectedBoxSummary.occupiedSlots.includes(idx);
                        return (
                          <option key={idx} value={String(idx)} disabled={occupied}>
                            Slot {idx + 1}
                            {occupied ? " (Occupied)" : ""}
                          </option>
                        );
                      })}
                    </Select>
                  )}
                </div>
                <Button
                  size="default"
                  variant="default"
                  disabled={!canWrite || spawnEvTotal > 510}
                  onClick={() => void handleSpawn()}
                >
                  {saving ? "Writing RAM…" : "Spawn into PC Box"}
                </Button>
              </div>
            </div>
          )}

          {tab === "party" && (
            <div className="space-y-2.5">
              {editor.party.length === 0 ? (
                <p className="rounded-md border border-border bg-bg px-3 py-5 text-center text-xs text-fg-subtle">
                  No party Pokémon loaded yet. Enter the overworld and refresh.
                </p>
              ) : (
                editor.party.map((mon) => {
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
                              {mon.heldItemName && (
                                <span>· {formatGameName(mon.heldItemName)}</span>
                              )}
                            </div>
                          </div>
                        </div>

                        {!mon.isEgg && (
                          <div className="flex items-center gap-1.5">
                            <Button
                              size="xs"
                              variant="ok"
                              disabled={!canWrite}
                              onClick={() => void handleQuickHeal(mon)}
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

                      {partyDraft !== null &&
                        partyDraft.expectedInstanceKey === mon.instanceKey && (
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
                                                Math.min(
                                                  100,
                                                  clampInt(prev.level, 1, 100, mon.level) + 5,
                                                ),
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
                                      setPartyDraft((prev) =>
                                        prev ? { ...prev, level: "100" } : prev,
                                      )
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
                                {showPartyStats ? "Hide IVs / EVs" : "Edit IVs / EVs"} (EVs:{" "}
                                {draftEvTotal}/510)
                              </button>
                              <div className="flex items-center gap-1.5">
                                <Button
                                  size="sm"
                                  variant="secondary"
                                  disabled={!canWrite || draftEvTotal > 510}
                                  onClick={() => void handleApplyPartyDraft(mon.slot, false)}
                                >
                                  Apply Edits
                                </Button>
                                <Button
                                  size="sm"
                                  variant="default"
                                  disabled={!canWrite || draftEvTotal > 510}
                                  onClick={() => void handleApplyPartyDraft(mon.slot, true)}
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
                                        setPartyDraft((prev) =>
                                          prev ? { ...prev, ivs: MAX_IVS } : prev,
                                        )
                                      }
                                    >
                                      31 IVs
                                    </Button>
                                    <Button
                                      size="xs"
                                      variant="ghost"
                                      onClick={() =>
                                        setPartyDraft((prev) =>
                                          prev ? { ...prev, evs: ZERO_EVS } : prev,
                                        )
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
                })
              )}
            </div>
          )}

          {editor.debugPokemon.length > 0 && (
            <div className="space-y-1.5 border-t border-border pt-3">
              <div className="text-xs font-medium text-fg-subtle">
                Debug-Ignored Pokémon ({editor.debugPokemon.length})
              </div>
              <div className="flex flex-wrap gap-1.5">
                {editor.debugPokemon.map((rec) => (
                  <div
                    key={rec.instanceKey}
                    className="flex items-center gap-2 rounded-md border border-border bg-bg px-2.5 py-1 text-xs text-fg-muted"
                  >
                    <span>
                      {rec.displayName}
                      {rec.displayName !== rec.speciesName ? ` (${rec.speciesName})` : ""}
                    </span>
                    <Button
                      size="xs"
                      variant="outline"
                      disabled={saving || disabled}
                      onClick={() => void handleTrackDebugMon(rec.instanceKey, rec.displayName)}
                    >
                      Track
                    </Button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
});
