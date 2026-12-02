import type {
  EditPartyPokemonInput,
  EditablePartyPokemon,
  LivePokemonEditorState,
  PokemonEvSpread,
  PokemonIvSpread,
  SpawnPokemonInput,
  SpawnPokemonResult,
  UndoPokemonEditResult,
} from "@lockin/domain";
import { memo, useCallback, useEffect, useMemo, useState } from "react";

const NATURE_LABELS: readonly string[] = [
  "Hardy (Neutral)",
  "Lonely (+Atk / -Def)",
  "Brave (+Atk / -Spe)",
  "Adamant (+Atk / -SpA)",
  "Naughty (+Atk / -SpD)",
  "Bold (+Def / -Atk)",
  "Docile (Neutral)",
  "Relaxed (+Def / -Spe)",
  "Impish (+Def / -SpA)",
  "Lax (+Def / -SpD)",
  "Timid (+Spe / -Atk)",
  "Hasty (+Spe / -Def)",
  "Serious (Neutral)",
  "Jolly (+Spe / -SpA)",
  "Naive (+Spe / -SpD)",
  "Modest (+SpA / -Atk)",
  "Mild (+SpA / -Def)",
  "Quiet (+SpA / -Spe)",
  "Bashful (Neutral)",
  "Rash (+SpA / -SpD)",
  "Calm (+SpD / -Atk)",
  "Gentle (+SpD / -Def)",
  "Sassy (+SpD / -Spe)",
  "Careful (+SpD / -SpA)",
  "Quirky (Neutral)",
];

const STAT_KEYS = ["hp", "atk", "def", "spa", "spd", "spe"] as const;
const STAT_SHORT: Readonly<Record<(typeof STAT_KEYS)[number], string>> = {
  hp: "HP",
  atk: "Atk",
  def: "Def",
  spa: "SpA",
  spd: "SpD",
  spe: "Spe",
};

const DEFAULT_SPAWN_IVS: PokemonIvSpread = {
  hp: 15,
  atk: 15,
  def: 15,
  spa: 15,
  spd: 15,
  spe: 15,
};
const MAX_IVS: PokemonIvSpread = { hp: 31, atk: 31, def: 31, spa: 31, spd: 31, spe: 31 };
const ZERO_EVS: PokemonEvSpread = { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 };
const GOD_PHYSICAL_EVS: PokemonEvSpread = { hp: 6, atk: 252, def: 0, spa: 0, spd: 0, spe: 252 };
const GOD_SPECIAL_EVS: PokemonEvSpread = { hp: 6, atk: 0, def: 0, spa: 252, spd: 0, spe: 252 };
// Universal Gen III/IV high-power coverage moves: Earthquake, Ice Beam, Thunderbolt, Psychic.
const GOD_MOVES: readonly [number, number, number, number] = [89, 58, 85, 94];

function clampInt(raw: string, min: number, max: number, fallback: number): number {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return fallback;
  const n = Number(trimmed);
  if (!Number.isSafeInteger(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function sumEvs(evs: PokemonEvSpread): number {
  return evs.hp + evs.atk + evs.def + evs.spa + evs.spd + evs.spe;
}

function spreadEqual(
  a: PokemonIvSpread | PokemonEvSpread,
  b: PokemonIvSpread | PokemonEvSpread,
): boolean {
  return (
    a.hp === b.hp &&
    a.atk === b.atk &&
    a.def === b.def &&
    a.spa === b.spa &&
    a.spd === b.spd &&
    a.spe === b.spe
  );
}

function getNormalizedPartyMoves(mon: EditablePartyPokemon): readonly number[] {
  return mon.moves.map((m) => m.moveId).filter((id) => id > 0);
}

function movesEqual(a: readonly number[], b: readonly number[]): boolean {
  return a.length === b.length && a.every((id, idx) => id === b[idx]);
}

function hasMonChangedSinceBaseline(
  live: EditablePartyPokemon,
  baseline: EditablePartyPokemon,
): boolean {
  return (
    live.level !== baseline.level ||
    live.heldItemId !== baseline.heldItemId ||
    !movesEqual(getNormalizedPartyMoves(live), getNormalizedPartyMoves(baseline)) ||
    !spreadEqual(live.ivs, baseline.ivs) ||
    !spreadEqual(live.evs, baseline.evs)
  );
}

interface PartyEditDraft {
  readonly expectedInstanceKey: string;
  readonly baseline: EditablePartyPokemon;
  readonly level: string;
  readonly heldItemId: number;
  readonly moves: readonly [number, number, number, number];
  readonly restoreMovePp: boolean;
  readonly ivs: PokemonIvSpread;
  readonly evs: PokemonEvSpread;
}

function makeDraftFromPartyMon(mon: EditablePartyPokemon): PartyEditDraft {
  return {
    expectedInstanceKey: mon.instanceKey,
    baseline: mon,
    level: String(mon.level),
    heldItemId: mon.heldItemId,
    moves: [
      mon.moves[0]?.moveId ?? 0,
      mon.moves[1]?.moveId ?? 0,
      mon.moves[2]?.moveId ?? 0,
      mon.moves[3]?.moveId ?? 0,
    ],
    restoreMovePp: true,
    ivs: { ...mon.ivs },
    evs: { ...mon.evs },
  };
}

export const PokemonEditorDrawer = memo(function PokemonEditorDrawer({
  scene,
  disabled,
  onLoadEditor,
  onSpawnPokemon,
  onEditPartyPokemon,
  onUndoLastEdit,
  onSetDebugIgnored,
}: {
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
}) {
  const [editor, setEditor] = useState<LivePokemonEditorState | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [tab, setTab] = useState<"party" | "spawn">("spawn");
  const [statusMessage, setStatusMessage] = useState<{
    readonly tone: "ok" | "err";
    readonly text: string;
  } | null>(null);

  // Spawn form state
  const [speciesSearch, setSpeciesSearch] = useState("");
  const [speciesId, setSpeciesId] = useState<number>(6);
  const [spawnLevel, setSpawnLevel] = useState<string>("50");
  const [nickname, setNickname] = useState<string>("");
  const [shiny, setShiny] = useState<boolean>(false);
  const [natureId, setNatureId] = useState<number>(3);
  const [abilitySlot, setAbilitySlot] = useState<0 | 1>(0);
  const [heldItemSearch, setHeldItemSearch] = useState("");
  const [spawnHeldItemId, setSpawnHeldItemId] = useState<number>(0);
  const [spawnMoveSearch, setSpawnMoveSearch] = useState("");
  const [spawnMoves, setSpawnMoves] = useState<readonly [number, number, number, number]>([
    33, 0, 0, 0,
  ]);
  const [spawnIvs, setSpawnIvs] = useState<PokemonIvSpread>(DEFAULT_SPAWN_IVS);
  const [spawnEvs, setSpawnEvs] = useState<PokemonEvSpread>(ZERO_EVS);
  const [spawnBoxIdx, setSpawnBoxIdx] = useState<string>("auto");
  const [spawnSlotIdx, setSpawnSlotIdx] = useState<string>("auto");
  const [ignoreInTracker, setIgnoreInTracker] = useState<boolean>(true);
  const [showSpawnStats, setShowSpawnStats] = useState<boolean>(false);

  // Party edit state
  const [partyDraft, setPartyDraft] = useState<PartyEditDraft | null>(null);
  const [partyMoveSearch, setPartyMoveSearch] = useState("");
  const [partyItemSearch, setPartyItemSearch] = useState("");
  const [showPartyStats, setShowPartyStats] = useState(false);

  const refreshEditor = useCallback(async () => {
    setLoading(true);
    try {
      const next = await onLoadEditor();
      setEditor(next);
    } catch (err) {
      setStatusMessage({
        tone: "err",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setLoading(false);
    }
  }, [onLoadEditor]);

  useEffect(() => {
    if (scene === "battle") return undefined;
    let cancelled = false;
    void onLoadEditor()
      .then((next) => {
        if (!cancelled) setEditor(next);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setStatusMessage({
          tone: "err",
          text: err instanceof Error ? err.message : String(err),
        });
      });
    return () => {
      cancelled = true;
    };
  }, [onLoadEditor, scene]);

  const inBattle = scene === "battle";
  const waitingForMenuClose = Boolean(
    editor?.supported && !editor.canEdit && scene === "overworld",
  );

  useEffect(() => {
    if (!waitingForMenuClose || disabled || saving) return undefined;
    let cancelled = false;
    const timer = setInterval(() => {
      void onLoadEditor()
        .then((next) => {
          if (!cancelled) setEditor(next);
        })
        .catch(() => undefined);
    }, 1500);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [disabled, onLoadEditor, saving, waitingForMenuClose]);

  const filteredSpecies = useMemo(() => {
    if (!editor) return [];
    const q = speciesSearch.trim().toLowerCase();
    if (!q) return editor.speciesCatalog;
    return editor.speciesCatalog.filter(
      (s) => s.name.toLowerCase().includes(q) || String(s.speciesId).includes(q),
    );
  }, [editor, speciesSearch]);

  const effectiveSpeciesId = useMemo(() => {
    if (filteredSpecies.some((s) => s.speciesId === speciesId)) return speciesId;
    return filteredSpecies[0]?.speciesId ?? speciesId;
  }, [filteredSpecies, speciesId]);

  const selectedSpecies = useMemo(
    () => editor?.speciesCatalog.find((s) => s.speciesId === effectiveSpeciesId) ?? null,
    [editor, effectiveSpeciesId],
  );
  const effectiveAbilitySlot: 0 | 1 = selectedSpecies?.abilities[1] ? abilitySlot : 0;

  const filterMoves = useCallback(
    (query: string, selectedIds: readonly number[]) => {
      if (!editor) return [];
      const q = query.trim().toLowerCase();
      if (!q) return editor.moveCatalog;
      const keep = new Set(selectedIds);
      return editor.moveCatalog.filter(
        (m) =>
          keep.has(m.moveId) || m.name.toLowerCase().includes(q) || String(m.moveId).includes(q),
      );
    },
    [editor],
  );

  const filterItems = useCallback(
    (query: string, selectedId: number) => {
      if (!editor) return [];
      const q = query.trim().toLowerCase();
      if (!q) return editor.itemCatalog;
      return editor.itemCatalog.filter(
        (item) =>
          item.itemId === selectedId ||
          item.name.toLowerCase().includes(q) ||
          String(item.itemId).includes(q),
      );
    },
    [editor],
  );

  const spawnFilteredMoves = useMemo(
    () => filterMoves(spawnMoveSearch, spawnMoves),
    [filterMoves, spawnMoveSearch, spawnMoves],
  );
  const spawnFilteredItems = useMemo(
    () => filterItems(heldItemSearch, spawnHeldItemId),
    [filterItems, heldItemSearch, spawnHeldItemId],
  );
  const partyFilteredMoves = useMemo(
    () => filterMoves(partyMoveSearch, partyDraft?.moves ?? []),
    [filterMoves, partyMoveSearch, partyDraft],
  );
  const partyFilteredItems = useMemo(
    () => filterItems(partyItemSearch, partyDraft?.heldItemId ?? 0),
    [filterItems, partyItemSearch, partyDraft],
  );

  const selectedBoxSummary = useMemo(() => {
    if (!editor || spawnBoxIdx === "auto") return null;
    const idx = Number(spawnBoxIdx);
    return editor.boxes.find((b) => b.boxIndex === idx) ?? null;
  }, [editor, spawnBoxIdx]);

  const effectiveCanEdit = Boolean(editor?.supported && editor.canEdit && !inBattle);
  const effectiveDisabledReason = inBattle
    ? "Finish the current battle before editing Pokemon."
    : (editor?.disabledReason ?? null);
  const canWrite = effectiveCanEdit && !disabled && !saving && !loading;

  const applyGodPreset = (mode: "physical" | "special") => {
    setSpawnLevel("100");
    setShiny(true);
    setNatureId(mode === "physical" ? 3 : 15); // Adamant or Modest
    setSpawnIvs(MAX_IVS);
    setSpawnEvs(mode === "physical" ? GOD_PHYSICAL_EVS : GOD_SPECIAL_EVS);
    setSpawnMoves(GOD_MOVES);
    setIgnoreInTracker(true);
    setShowSpawnStats(true);
    setStatusMessage({
      tone: "ok",
      text: `Loaded ${mode === "physical" ? "GOD Physical (Adamant)" : "GOD Special (Modest)"} Lv.100 preset.`,
    });
  };

  const applyStandardPreset = () => {
    setSpawnLevel("5");
    setShiny(false);
    setNatureId(0);
    setAbilitySlot(0);
    setSpawnHeldItemId(0);
    setSpawnIvs(DEFAULT_SPAWN_IVS);
    setSpawnEvs(ZERO_EVS);
    setSpawnMoves([33, 0, 0, 0]);
    setNickname("");
    setIgnoreInTracker(true);
    setStatusMessage(null);
  };

  const handleSpawn = async () => {
    const level = clampInt(spawnLevel, 1, 100, -1);
    if (level < 1 || level > 100) {
      setStatusMessage({ tone: "err", text: "Level must be a whole number between 1 and 100." });
      return;
    }
    if (sumEvs(spawnEvs) > 510) {
      setStatusMessage({ tone: "err", text: "Total EVs cannot exceed 510." });
      return;
    }
    setSaving(true);
    setStatusMessage(null);
    try {
      const boxIndex = spawnBoxIdx === "auto" ? null : Number(spawnBoxIdx);
      const slotIndex = boxIndex !== null && spawnSlotIdx !== "auto" ? Number(spawnSlotIdx) : null;
      const nonZeroMoves = spawnMoves.filter((m) => m > 0);
      const res = await onSpawnPokemon({
        speciesId: effectiveSpeciesId,
        level,
        nickname: nickname.trim() ? nickname.trim() : null,
        shiny,
        natureId,
        abilitySlot: effectiveAbilitySlot,
        heldItemId: spawnHeldItemId,
        ...(nonZeroMoves.length > 0 ? { moves: nonZeroMoves } : {}),
        ivs: spawnIvs,
        evs: spawnEvs,
        boxIndex,
        slotIndex,
        ignoreInTracker,
      });
      setEditor(res.state);
      setStatusMessage({
        tone: "ok",
        text: `Spawned ${res.spawned.displayName} (Lv.${level}) into Box ${res.spawned.boxIndex + 1} Slot ${res.spawned.slotIndex + 1}${ignoreInTracker ? " (ignored in tracker)" : ""}.`,
      });
    } catch (err) {
      setStatusMessage({
        tone: "err",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setSaving(false);
    }
  };

  const handleQuickHeal = async (mon: EditablePartyPokemon) => {
    setSaving(true);
    setStatusMessage(null);
    try {
      const next = await onEditPartyPokemon({
        slot: mon.slot,
        expectedInstanceKey: mon.instanceKey,
        heal: true,
      });
      setEditor(next);
      setStatusMessage({
        tone: "ok",
        text: `Healed ${mon.displayName} (full HP, status cleared, PP restored).`,
      });
    } catch (err) {
      setStatusMessage({
        tone: "err",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setSaving(false);
    }
  };

  const handleApplyPartyDraft = async (slot: number, alsoHeal: boolean) => {
    if (!partyDraft) return;
    const level = clampInt(partyDraft.level, 1, 100, -1);
    if (level < 1 || level > 100) {
      setStatusMessage({ tone: "err", text: "Level must be a whole number between 1 and 100." });
      return;
    }
    if (sumEvs(partyDraft.evs) > 510) {
      setStatusMessage({ tone: "err", text: "Total EVs cannot exceed 510." });
      return;
    }
    const moves = partyDraft.moves.filter((m) => m > 0);
    if (moves.length === 0) {
      setStatusMessage({ tone: "err", text: "Select at least one move." });
      return;
    }

    const base = partyDraft.baseline;
    const levelChanged = level !== base.level;
    const heldItemChanged = partyDraft.heldItemId !== base.heldItemId;
    const movesChanged = !movesEqual(moves, getNormalizedPartyMoves(base));
    const ivsChanged = !spreadEqual(partyDraft.ivs, base.ivs);
    const evsChanged = !spreadEqual(partyDraft.evs, base.evs);
    const liveMon = editor?.party.find((p) => p.instanceKey === partyDraft.expectedInstanceKey);
    const ppNeedsRestore =
      !alsoHeal &&
      !movesChanged &&
      partyDraft.restoreMovePp &&
      (liveMon ?? base).moves.some((m) => m.moveId > 0 && m.pp < m.maxPp);

    if (
      !alsoHeal &&
      !levelChanged &&
      !heldItemChanged &&
      !movesChanged &&
      !ivsChanged &&
      !evsChanged &&
      !ppNeedsRestore
    ) {
      setStatusMessage({ tone: "ok", text: "No changes to apply." });
      return;
    }

    setSaving(true);
    setStatusMessage(null);
    try {
      const next = await onEditPartyPokemon({
        slot,
        expectedInstanceKey: partyDraft.expectedInstanceKey,
        ...(levelChanged ? { level } : {}),
        ...(heldItemChanged ? { heldItemId: partyDraft.heldItemId } : {}),
        ...(movesChanged ? { moves, restoreMovePp: partyDraft.restoreMovePp } : {}),
        ...(ppNeedsRestore ? { restoreMovePp: true } : {}),
        ...(ivsChanged ? { ivs: partyDraft.ivs } : {}),
        ...(evsChanged ? { evs: partyDraft.evs } : {}),
        ...(alsoHeal ? { heal: true } : {}),
      });
      setEditor(next);
      const updatedMon = next.party.find((p) => p.instanceKey === partyDraft.expectedInstanceKey);
      setPartyDraft(updatedMon ? makeDraftFromPartyMon(updatedMon) : null);
      setStatusMessage({
        tone: "ok",
        text: `Updated Slot ${slot + 1}${alsoHeal ? " and healed" : ""}.`,
      });
    } catch (err) {
      setStatusMessage({
        tone: "err",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setSaving(false);
    }
  };

  const handleUndo = async () => {
    setSaving(true);
    setStatusMessage(null);
    try {
      const res = await onUndoLastEdit();
      setEditor(res.state);
      if (partyDraft !== null) {
        const refreshed = res.state.party.find(
          (p) => p.instanceKey === partyDraft.expectedInstanceKey,
        );
        setPartyDraft(refreshed ? makeDraftFromPartyMon(refreshed) : null);
      }
      setStatusMessage({ tone: "ok", text: `Undone: ${res.undoneSummary}.` });
    } catch (err) {
      setStatusMessage({
        tone: "err",
        text: err instanceof Error ? err.message : String(err),
      });
      void refreshEditor();
    } finally {
      setSaving(false);
    }
  };

  const handleTrackDebugMon = async (instanceKey: string, displayName: string) => {
    setSaving(true);
    setStatusMessage(null);
    try {
      const next = await onSetDebugIgnored(instanceKey, false);
      setEditor(next);
      setStatusMessage({
        tone: "ok",
        text: `${displayName} is no longer debug-ignored and will be tracked normally.`,
      });
    } catch (err) {
      setStatusMessage({
        tone: "err",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setSaving(false);
    }
  };

  const spawnEvTotal = sumEvs(spawnEvs);

  return (
    <div className="mt-2 rounded-lg border border-emerald-500/35 bg-slate-950/80 p-2.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold uppercase tracking-wider text-emerald-300">
            Pokémon Spawner &amp; Party Editor
          </span>
          <span className="text-[11px] text-slate-400">
            Overworld-only CAS RAM edits with byte-exact Undo
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {editor?.pendingUndo && (
            <button
              type="button"
              disabled={!canWrite}
              title={`Restore exact pre-edit RAM bytes for: ${editor.pendingUndo.summary}`}
              onClick={() => void handleUndo()}
              className="rounded border border-amber-500/50 bg-amber-950/45 px-2 py-0.5 text-[11px] font-medium text-amber-200 hover:bg-amber-900/50 disabled:opacity-40"
            >
              Undo: {editor.pendingUndo.summary}
              {editor.undoDepth > 1 ? ` (${editor.undoDepth})` : ""}
            </button>
          )}
          <button
            type="button"
            disabled={loading || saving}
            onClick={() => void refreshEditor()}
            className="rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-[11px] text-slate-300 hover:bg-slate-800 disabled:opacity-40"
          >
            {loading ? "Reading…" : "Refresh"}
          </button>
        </div>
      </div>

      {editor && !effectiveCanEdit && effectiveDisabledReason && (
        <div className="mt-2 rounded-md border border-amber-500/35 bg-amber-950/30 px-2.5 py-1.5 text-[11px] text-amber-200">
          {effectiveDisabledReason}
        </div>
      )}

      {statusMessage && (
        <div
          className={`mt-2 rounded-md border px-2.5 py-1.5 text-[11px] ${
            statusMessage.tone === "ok"
              ? "border-emerald-500/35 bg-emerald-950/30 text-emerald-200"
              : "border-rose-500/40 bg-rose-950/35 text-rose-200"
          }`}
        >
          {statusMessage.text}
        </div>
      )}

      {editor && editor.supported && (
        <>
          <div className="mt-2 flex flex-wrap items-center gap-1 border-b border-slate-800 pb-2">
            <button
              type="button"
              aria-pressed={tab === "spawn"}
              onClick={() => setTab("spawn")}
              className={`rounded px-2.5 py-1 text-[11px] font-medium ${
                tab === "spawn"
                  ? "bg-emerald-600/30 text-emerald-100 ring-1 ring-emerald-500/50"
                  : "text-slate-400 hover:bg-slate-800/60 hover:text-slate-200"
              }`}
            >
              Spawn to PC Box
            </button>
            <button
              type="button"
              aria-pressed={tab === "party"}
              onClick={() => setTab("party")}
              className={`rounded px-2.5 py-1 text-[11px] font-medium ${
                tab === "party"
                  ? "bg-emerald-600/30 text-emerald-100 ring-1 ring-emerald-500/50"
                  : "text-slate-400 hover:bg-slate-800/60 hover:text-slate-200"
              }`}
            >
              Party Quick-Edit ({editor.party.length})
            </button>
          </div>

          {tab === "spawn" && (
            <div className="mt-2.5 flex flex-col gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  Presets:
                </span>
                <button
                  type="button"
                  onClick={() => applyGodPreset("physical")}
                  className="rounded border border-amber-500/45 bg-amber-950/35 px-2 py-0.5 text-[11px] font-medium text-amber-200 hover:bg-amber-900/45"
                >
                  ★ GOD Physical (Lv.100)
                </button>
                <button
                  type="button"
                  onClick={() => applyGodPreset("special")}
                  className="rounded border border-sky-500/45 bg-sky-950/35 px-2 py-0.5 text-[11px] font-medium text-sky-200 hover:bg-sky-900/45"
                >
                  ★ GOD Special (Lv.100)
                </button>
                <button
                  type="button"
                  onClick={applyStandardPreset}
                  className="rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-[11px] text-slate-300 hover:bg-slate-800"
                >
                  Reset Standard
                </button>
              </div>

              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                <label className="flex flex-col gap-1 sm:col-span-2">
                  <span className="text-[10px] font-medium uppercase tracking-wider text-slate-400">
                    Species
                  </span>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      value={speciesSearch}
                      onChange={(e) => setSpeciesSearch(e.target.value)}
                      placeholder="Filter name / #…"
                      className="w-32 rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-white placeholder:text-slate-500"
                    />
                    <select
                      aria-label="Species"
                      value={effectiveSpeciesId}
                      onChange={(e) => setSpeciesId(Number(e.target.value))}
                      className="min-w-0 flex-1 rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-white"
                    >
                      {filteredSpecies.map((s) => (
                        <option key={s.speciesId} value={s.speciesId}>
                          #{String(s.speciesId).padStart(3, "0")} {s.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-[10px] font-medium uppercase tracking-wider text-slate-400">
                    Level (1–100)
                  </span>
                  <input
                    type="number"
                    min={1}
                    max={100}
                    value={spawnLevel}
                    onChange={(e) => setSpawnLevel(e.target.value)}
                    className="rounded border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-[11px] text-white"
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-[10px] font-medium uppercase tracking-wider text-slate-400">
                    Nickname (optional)
                  </span>
                  <input
                    type="text"
                    maxLength={10}
                    value={nickname}
                    onChange={(e) => setNickname(e.target.value)}
                    placeholder={selectedSpecies?.name ?? "Default"}
                    className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-white placeholder:text-slate-500"
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-[10px] font-medium uppercase tracking-wider text-slate-400">
                    Nature
                  </span>
                  <select
                    aria-label="Nature"
                    value={natureId}
                    onChange={(e) => setNatureId(Number(e.target.value))}
                    className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-white"
                  >
                    {NATURE_LABELS.map((label, idx) => (
                      <option key={label} value={idx}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-[10px] font-medium uppercase tracking-wider text-slate-400">
                    Ability
                  </span>
                  <select
                    aria-label="Ability"
                    value={effectiveAbilitySlot}
                    onChange={(e) => setAbilitySlot(e.target.value === "1" ? 1 : 0)}
                    className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-white"
                  >
                    <option value={0}>
                      Slot 1
                      {selectedSpecies?.abilities[0] ? `: ${selectedSpecies.abilities[0]}` : ""}
                    </option>
                    {selectedSpecies?.abilities[1] && (
                      <option value={1}>Slot 2: {selectedSpecies.abilities[1]}</option>
                    )}
                  </select>
                </label>

                <label className="flex flex-col gap-1 sm:col-span-2">
                  <span className="text-[10px] font-medium uppercase tracking-wider text-slate-400">
                    Held Item (optional)
                  </span>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      value={heldItemSearch}
                      onChange={(e) => setHeldItemSearch(e.target.value)}
                      placeholder="Filter item…"
                      className="w-28 rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-white placeholder:text-slate-500"
                    />
                    <select
                      aria-label="Held item"
                      value={spawnHeldItemId}
                      onChange={(e) => setSpawnHeldItemId(Number(e.target.value))}
                      className="min-w-0 flex-1 rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-white"
                    >
                      <option value={0}>(None)</option>
                      {spawnFilteredItems.map((item) => (
                        <option key={item.itemId} value={item.itemId}>
                          {item.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </label>
              </div>

              <div className="rounded border border-slate-800/90 bg-slate-900/40 p-2">
                <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    Moves (up to 4)
                  </span>
                  <input
                    type="text"
                    value={spawnMoveSearch}
                    onChange={(e) => setSpawnMoveSearch(e.target.value)}
                    placeholder="Filter moves…"
                    className="w-36 rounded border border-slate-700 bg-slate-950 px-2 py-0.5 text-[11px] text-white placeholder:text-slate-500"
                  />
                </div>
                <div className="grid gap-1.5 sm:grid-cols-2 lg:grid-cols-4">
                  {[0, 1, 2, 3].map((idx) => (
                    <select
                      key={idx}
                      aria-label={`Spawn Move ${idx + 1}`}
                      value={spawnMoves[idx] ?? 0}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        setSpawnMoves((prev) => {
                          const copy: [number, number, number, number] = [
                            prev[0],
                            prev[1],
                            prev[2],
                            prev[3],
                          ];
                          copy[idx] = val;
                          return copy;
                        });
                      }}
                      className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] text-white"
                    >
                      <option value={0}>(Empty)</option>
                      {spawnFilteredMoves.map((m) => (
                        <option key={m.moveId} value={m.moveId}>
                          {m.name} ({m.basePp} PP)
                        </option>
                      ))}
                    </select>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setShowSpawnStats((prev) => !prev)}
                  className="text-[11px] font-medium text-slate-300 underline decoration-slate-600 hover:text-white"
                >
                  {showSpawnStats ? "Hide IVs / EVs" : "Customize IVs / EVs"} (EVs: {spawnEvTotal}
                  /510)
                </button>
                <div className="flex flex-wrap items-center gap-3">
                  <label className="flex items-center gap-1.5 text-[11px] text-amber-200">
                    <input
                      type="checkbox"
                      checked={shiny}
                      onChange={(e) => setShiny(e.target.checked)}
                      className="accent-amber-400"
                    />
                    ★ Shiny
                  </label>
                  <label className="flex items-center gap-1.5 text-[11px] text-slate-200">
                    <input
                      type="checkbox"
                      checked={ignoreInTracker}
                      onChange={(e) => setIgnoreInTracker(e.target.checked)}
                      className="accent-emerald-500"
                    />
                    Ignore in Nuzlocke &amp; Soul Link tracker
                  </label>
                </div>
              </div>

              {showSpawnStats && (
                <div className="rounded border border-slate-800/90 bg-slate-900/40 p-2">
                  <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      IVs (0–31) &amp; EVs (0–255, total {spawnEvTotal}/510)
                    </span>
                    <div className="flex flex-wrap gap-1">
                      <button
                        type="button"
                        onClick={() => setSpawnIvs(MAX_IVS)}
                        className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-[10px] text-slate-200 hover:bg-slate-800"
                      >
                        31 All IVs
                      </button>
                      <button
                        type="button"
                        onClick={() => setSpawnEvs(GOD_PHYSICAL_EVS)}
                        className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-[10px] text-slate-200 hover:bg-slate-800"
                      >
                        252 Atk/Spe
                      </button>
                      <button
                        type="button"
                        onClick={() => setSpawnEvs(GOD_SPECIAL_EVS)}
                        className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-[10px] text-slate-200 hover:bg-slate-800"
                      >
                        252 SpA/Spe
                      </button>
                      <button
                        type="button"
                        onClick={() => setSpawnEvs(ZERO_EVS)}
                        className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-[10px] text-slate-400 hover:bg-slate-800"
                      >
                        0 EVs
                      </button>
                    </div>
                  </div>
                  <div className="grid grid-cols-6 gap-1.5">
                    {STAT_KEYS.map((key) => (
                      <div key={key} className="flex flex-col gap-1">
                        <span className="text-center text-[10px] font-semibold text-slate-400">
                          {STAT_SHORT[key]}
                        </span>
                        <input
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
                          className="rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 text-center font-mono text-[11px] text-white"
                          title={`${STAT_SHORT[key]} IV`}
                        />
                        <input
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
                          className="rounded border border-slate-800 bg-slate-950 px-1.5 py-0.5 text-center font-mono text-[11px] text-emerald-200"
                          title={`${STAT_SHORT[key]} EV`}
                        />
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 pt-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] text-slate-400">Destination:</span>
                  <select
                    aria-label="Target PC Box"
                    value={spawnBoxIdx}
                    onChange={(e) => {
                      setSpawnBoxIdx(e.target.value);
                      setSpawnSlotIdx("auto");
                    }}
                    className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-white"
                  >
                    <option value="auto">Auto (First empty PC slot)</option>
                    {editor.boxes.map((box) => (
                      <option key={box.boxIndex} value={String(box.boxIndex)}>
                        {box.name} ({box.occupiedSlots.length}/{editor.slotsPerBox})
                      </option>
                    ))}
                  </select>
                  {selectedBoxSummary && (
                    <select
                      aria-label="Target PC Slot"
                      value={spawnSlotIdx}
                      onChange={(e) => setSpawnSlotIdx(e.target.value)}
                      className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-white"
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
                    </select>
                  )}
                </div>
                <button
                  type="button"
                  disabled={!canWrite || spawnEvTotal > 510}
                  onClick={() => void handleSpawn()}
                  className="rounded bg-emerald-600 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-500 disabled:opacity-40"
                >
                  {saving ? "Writing RAM…" : "Spawn into PC Box"}
                </button>
              </div>
            </div>
          )}

          {tab === "party" && (
            <div className="mt-2.5 flex flex-col gap-2">
              {editor.party.length === 0 ? (
                <p className="rounded border border-slate-800 bg-slate-900/40 px-2.5 py-2 text-[11px] text-slate-400">
                  No party Pokémon loaded yet. Enter the overworld and refresh.
                </p>
              ) : (
                editor.party.map((mon) => {
                  const isEditing = partyDraft?.expectedInstanceKey === mon.instanceKey;
                  const draftEvTotal = partyDraft ? sumEvs(partyDraft.evs) : 0;
                  return (
                    <div
                      key={`${mon.slot}-${mon.instanceKey}`}
                      className="rounded border border-slate-800 bg-slate-900/50 p-2"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono text-[10px] text-slate-400">
                            #{mon.slot + 1}
                          </span>
                          <span className="font-semibold text-white">{mon.displayName}</span>
                          {mon.isShiny && (
                            <span className="rounded bg-amber-500/20 px-1 py-0.5 text-[10px] font-semibold text-amber-300">
                              ★
                            </span>
                          )}
                          {mon.isDebugIgnored && (
                            <span className="rounded border border-emerald-500/40 bg-emerald-950/50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
                              DEBUG
                            </span>
                          )}
                          {!mon.isEgg && (
                            <span className="font-mono text-[11px] text-slate-300">
                              Lv.{mon.level} · HP {mon.stats.hp}/{mon.stats.maxHp}
                            </span>
                          )}
                          <span className="text-[11px] text-slate-400">{mon.natureName}</span>
                          {mon.heldItemName && (
                            <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
                              @ {mon.heldItemName}
                            </span>
                          )}
                        </div>
                        {!mon.isEgg && (
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={!canWrite}
                              onClick={() => void handleQuickHeal(mon)}
                              className="rounded border border-emerald-500/45 bg-emerald-950/40 px-2 py-0.5 text-[11px] font-medium text-emerald-200 hover:bg-emerald-900/50 disabled:opacity-40"
                            >
                              Full Heal
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                if (isEditing) {
                                  setPartyDraft(null);
                                } else {
                                  setPartyDraft(makeDraftFromPartyMon(mon));
                                  setPartyMoveSearch("");
                                  setPartyItemSearch("");
                                  setShowPartyStats(false);
                                }
                              }}
                              className="rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-[11px] text-slate-200 hover:bg-slate-800"
                            >
                              {isEditing ? "Close" : "Edit"}
                            </button>
                          </div>
                        )}
                      </div>

                      {!mon.isEgg && (
                        <div className="mt-1 flex flex-wrap gap-1.5 text-[10px] text-slate-400">
                          {mon.moves
                            .filter((m) => m.moveId > 0)
                            .map((m) => (
                              <span
                                key={m.moveId}
                                className="rounded bg-slate-950/70 px-1.5 py-0.5 font-mono text-slate-300"
                              >
                                {m.name} {m.pp}/{m.maxPp}
                              </span>
                            ))}
                        </div>
                      )}

                      {partyDraft !== null &&
                        partyDraft.expectedInstanceKey === mon.instanceKey && (
                          <div className="mt-2 flex flex-col gap-2 border-t border-slate-800 pt-2">
                            {hasMonChangedSinceBaseline(mon, partyDraft.baseline) && (
                              <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-amber-500/40 bg-amber-950/35 px-2 py-1 text-[11px] text-amber-200">
                                <span>
                                  This Pokémon changed in-game since you opened Edit. Only fields
                                  you change here will be written.
                                </span>
                                <button
                                  type="button"
                                  onClick={() => setPartyDraft(makeDraftFromPartyMon(mon))}
                                  className="rounded border border-amber-400/50 bg-amber-900/50 px-2 py-0.5 text-[10px] font-medium text-amber-100 hover:bg-amber-800/60"
                                >
                                  Reload from game
                                </button>
                              </div>
                            )}
                            <div className="grid gap-2 sm:grid-cols-3">
                              <label className="flex flex-col gap-1">
                                <span className="text-[10px] font-medium uppercase tracking-wider text-slate-400">
                                  Level (recalculates EXP &amp; stats)
                                </span>
                                <div className="flex items-center gap-1">
                                  <input
                                    type="number"
                                    min={1}
                                    max={100}
                                    value={partyDraft.level}
                                    onChange={(e) =>
                                      setPartyDraft((prev) =>
                                        prev ? { ...prev, level: e.target.value } : prev,
                                      )
                                    }
                                    className="w-16 rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-[11px] text-white"
                                  />
                                  <button
                                    type="button"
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
                                    className="rounded border border-slate-700 bg-slate-900 px-1.5 py-1 text-[10px] text-slate-200 hover:bg-slate-800"
                                  >
                                    +5
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setPartyDraft((prev) =>
                                        prev ? { ...prev, level: "100" } : prev,
                                      )
                                    }
                                    className="rounded border border-slate-700 bg-slate-900 px-1.5 py-1 text-[10px] text-slate-200 hover:bg-slate-800"
                                  >
                                    100
                                  </button>
                                </div>
                              </label>

                              <label className="flex flex-col gap-1 sm:col-span-2">
                                <span className="text-[10px] font-medium uppercase tracking-wider text-slate-400">
                                  Held Item
                                </span>
                                <div className="flex gap-1.5">
                                  <input
                                    type="text"
                                    value={partyItemSearch}
                                    onChange={(e) => setPartyItemSearch(e.target.value)}
                                    placeholder="Filter item…"
                                    className="w-28 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] text-white placeholder:text-slate-500"
                                  />
                                  <select
                                    aria-label="Party held item"
                                    value={partyDraft.heldItemId}
                                    onChange={(e) =>
                                      setPartyDraft((prev) =>
                                        prev
                                          ? { ...prev, heldItemId: Number(e.target.value) }
                                          : prev,
                                      )
                                    }
                                    className="min-w-0 flex-1 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] text-white"
                                  >
                                    <option value={0}>(None)</option>
                                    {partyFilteredItems.map((item) => (
                                      <option key={item.itemId} value={item.itemId}>
                                        {item.name}
                                      </option>
                                    ))}
                                  </select>
                                </div>
                              </label>
                            </div>

                            <div className="rounded border border-slate-800/80 bg-slate-950/60 p-2">
                              <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                                <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                                  Moves
                                </span>
                                <div className="flex items-center gap-2">
                                  <label className="flex items-center gap-1 text-[11px] text-slate-300">
                                    <input
                                      type="checkbox"
                                      checked={partyDraft.restoreMovePp}
                                      onChange={(e) =>
                                        setPartyDraft((prev) =>
                                          prev
                                            ? { ...prev, restoreMovePp: e.target.checked }
                                            : prev,
                                        )
                                      }
                                      className="accent-emerald-500"
                                    />
                                    Restore PP
                                  </label>
                                  <input
                                    type="text"
                                    value={partyMoveSearch}
                                    onChange={(e) => setPartyMoveSearch(e.target.value)}
                                    placeholder="Filter moves…"
                                    className="w-32 rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-[11px] text-white placeholder:text-slate-500"
                                  />
                                </div>
                              </div>
                              <div className="grid gap-1.5 sm:grid-cols-2 lg:grid-cols-4">
                                {[0, 1, 2, 3].map((idx) => (
                                  <select
                                    key={idx}
                                    aria-label={`Party Move ${idx + 1}`}
                                    value={partyDraft.moves[idx] ?? 0}
                                    onChange={(e) => {
                                      const val = Number(e.target.value);
                                      setPartyDraft((prev) => {
                                        if (!prev) return prev;
                                        const copy: [number, number, number, number] = [
                                          prev.moves[0],
                                          prev.moves[1],
                                          prev.moves[2],
                                          prev.moves[3],
                                        ];
                                        copy[idx] = val;
                                        return { ...prev, moves: copy };
                                      });
                                    }}
                                    className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-white"
                                  >
                                    <option value={0}>(Empty)</option>
                                    {partyFilteredMoves.map((m) => (
                                      <option key={m.moveId} value={m.moveId}>
                                        {m.name} ({m.basePp} PP)
                                      </option>
                                    ))}
                                  </select>
                                ))}
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <button
                                type="button"
                                onClick={() => setShowPartyStats((prev) => !prev)}
                                className="text-[11px] font-medium text-slate-300 underline decoration-slate-600 hover:text-white"
                              >
                                {showPartyStats ? "Hide IVs / EVs" : "Edit IVs / EVs"} (EVs:{" "}
                                {draftEvTotal}/510)
                              </button>
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={!canWrite || draftEvTotal > 510}
                                  onClick={() => void handleApplyPartyDraft(mon.slot, false)}
                                  className="rounded bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-slate-700 disabled:opacity-40"
                                >
                                  Apply Edits
                                </button>
                                <button
                                  type="button"
                                  disabled={!canWrite || draftEvTotal > 510}
                                  onClick={() => void handleApplyPartyDraft(mon.slot, true)}
                                  className="rounded bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-500 disabled:opacity-40"
                                >
                                  Apply &amp; Heal
                                </button>
                              </div>
                            </div>

                            {showPartyStats && (
                              <div className="rounded border border-slate-800/80 bg-slate-950/60 p-2">
                                <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                                  <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                                    IVs (top) &amp; EVs (bottom)
                                  </span>
                                  <div className="flex gap-1">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setPartyDraft((prev) =>
                                          prev ? { ...prev, ivs: MAX_IVS } : prev,
                                        )
                                      }
                                      className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-[10px] text-slate-200 hover:bg-slate-800"
                                    >
                                      31 All IVs
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setPartyDraft((prev) =>
                                          prev ? { ...prev, evs: ZERO_EVS } : prev,
                                        )
                                      }
                                      className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-[10px] text-slate-400 hover:bg-slate-800"
                                    >
                                      0 EVs
                                    </button>
                                  </div>
                                </div>
                                <div className="grid grid-cols-6 gap-1.5">
                                  {STAT_KEYS.map((key) => (
                                    <div key={key} className="flex flex-col gap-1">
                                      <span className="text-center text-[10px] font-semibold text-slate-400">
                                        {STAT_SHORT[key]}
                                      </span>
                                      <input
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
                                        className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-center font-mono text-[11px] text-white"
                                      />
                                      <input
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
                                        className="rounded border border-slate-800 bg-slate-900 px-1.5 py-0.5 text-center font-mono text-[11px] text-emerald-200"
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
            <div className="mt-2.5 border-t border-slate-800 pt-2">
              <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                Debug-Ignored Pokémon ({editor.debugPokemon.length})
              </div>
              <div className="flex flex-wrap gap-1.5">
                {editor.debugPokemon.map((rec) => (
                  <div
                    key={rec.instanceKey}
                    className="flex items-center gap-1.5 rounded border border-slate-800 bg-slate-900/70 px-2 py-0.5 text-[11px] text-slate-300"
                  >
                    <span>
                      {rec.displayName}
                      {rec.displayName !== rec.speciesName ? ` (${rec.speciesName})` : ""}
                    </span>
                    <button
                      type="button"
                      disabled={saving || disabled}
                      onClick={() => void handleTrackDebugMon(rec.instanceKey, rec.displayName)}
                      className="rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 text-[10px] text-slate-300 hover:border-emerald-500/50 hover:text-emerald-200 disabled:opacity-40"
                    >
                      Track in Nuzlocke
                    </button>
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
