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
import { useCallback, useEffect, useMemo, useState } from "react";

export const NATURE_LABELS: readonly string[] = [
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

export const STAT_KEYS = ["hp", "atk", "def", "spa", "spd", "spe"] as const;
export const STAT_SHORT: Readonly<Record<(typeof STAT_KEYS)[number], string>> = {
  hp: "HP",
  atk: "Atk",
  def: "Def",
  spa: "SpA",
  spd: "SpD",
  spe: "Spe",
};

export const DEFAULT_SPAWN_IVS: PokemonIvSpread = {
  hp: 15,
  atk: 15,
  def: 15,
  spa: 15,
  spd: 15,
  spe: 15,
};
export const MAX_IVS: PokemonIvSpread = { hp: 31, atk: 31, def: 31, spa: 31, spd: 31, spe: 31 };
export const ZERO_EVS: PokemonEvSpread = { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 };
export const GOD_PHYSICAL_EVS: PokemonEvSpread = {
  hp: 6,
  atk: 252,
  def: 0,
  spa: 0,
  spd: 0,
  spe: 252,
};
export const GOD_SPECIAL_EVS: PokemonEvSpread = {
  hp: 6,
  atk: 0,
  def: 0,
  spa: 252,
  spd: 0,
  spe: 252,
};
// Universal Gen III/IV high-power coverage moves: Earthquake, Ice Beam, Thunderbolt, Psychic.
export const GOD_MOVES: readonly [number, number, number, number] = [89, 58, 85, 94];

export function clampInt(raw: string, min: number, max: number, fallback: number): number {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return fallback;
  const n = Number(trimmed);
  if (!Number.isSafeInteger(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

export function sumEvs(evs: PokemonEvSpread): number {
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

export function hasMonChangedSinceBaseline(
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

export interface PartyEditDraft {
  readonly expectedInstanceKey: string;
  readonly baseline: EditablePartyPokemon;
  readonly level: string;
  readonly heldItemId: number;
  readonly moves: readonly [number, number, number, number];
  readonly restoreMovePp: boolean;
  readonly ivs: PokemonIvSpread;
  readonly evs: PokemonEvSpread;
}

export function makeDraftFromPartyMon(mon: EditablePartyPokemon): PartyEditDraft {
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

export interface PokemonEditorStatusMessage {
  readonly tone: "ok" | "err";
  readonly text: string;
}

export interface UsePokemonEditorParams {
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

export function usePokemonEditor({
  scene,
  disabled,
  onLoadEditor,
  onSpawnPokemon,
  onEditPartyPokemon,
  onUndoLastEdit,
  onSetDebugIgnored,
}: UsePokemonEditorParams) {
  const [editor, setEditor] = useState<LivePokemonEditorState | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [tab, setTab] = useState<"party" | "spawn">("spawn");
  const [statusMessage, setStatusMessage] = useState<PokemonEditorStatusMessage | null>(null);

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

  const applyGodPreset = useCallback((mode: "physical" | "special") => {
    setSpawnLevel("100");
    setShiny(true);
    setNatureId(mode === "physical" ? 3 : 15);
    setSpawnIvs(MAX_IVS);
    setSpawnEvs(mode === "physical" ? GOD_PHYSICAL_EVS : GOD_SPECIAL_EVS);
    setSpawnMoves(GOD_MOVES);
    setIgnoreInTracker(true);
    setShowSpawnStats(true);
    setStatusMessage({
      tone: "ok",
      text: `Loaded ${mode === "physical" ? "GOD Physical (Adamant)" : "GOD Special (Modest)"} Lv.100 preset.`,
    });
  }, []);

  const applyStandardPreset = useCallback(() => {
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
  }, []);

  const handleSpawn = useCallback(async () => {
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
  }, [
    effectiveAbilitySlot,
    effectiveSpeciesId,
    ignoreInTracker,
    natureId,
    nickname,
    onSpawnPokemon,
    shiny,
    spawnBoxIdx,
    spawnEvs,
    spawnHeldItemId,
    spawnIvs,
    spawnLevel,
    spawnMoves,
    spawnSlotIdx,
  ]);

  const handleQuickHeal = useCallback(
    async (mon: EditablePartyPokemon) => {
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
    },
    [onEditPartyPokemon],
  );

  const handleApplyPartyDraft = useCallback(
    async (slot: number, alsoHeal: boolean) => {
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
    },
    [editor, onEditPartyPokemon, partyDraft],
  );

  const handleUndo = useCallback(async () => {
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
  }, [onUndoLastEdit, partyDraft, refreshEditor]);

  const handleTrackDebugMon = useCallback(
    async (instanceKey: string, displayName: string) => {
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
    },
    [onSetDebugIgnored],
  );

  const spawnEvTotal = sumEvs(spawnEvs);

  return {
    editor,
    loading,
    saving,
    tab,
    setTab,
    statusMessage,
    speciesSearch,
    setSpeciesSearch,
    speciesId,
    setSpeciesId,
    spawnLevel,
    setSpawnLevel,
    nickname,
    setNickname,
    shiny,
    setShiny,
    natureId,
    setNatureId,
    abilitySlot,
    setAbilitySlot,
    heldItemSearch,
    setHeldItemSearch,
    spawnHeldItemId,
    setSpawnHeldItemId,
    spawnMoveSearch,
    setSpawnMoveSearch,
    spawnMoves,
    setSpawnMoves,
    spawnIvs,
    setSpawnIvs,
    spawnEvs,
    setSpawnEvs,
    spawnBoxIdx,
    setSpawnBoxIdx,
    spawnSlotIdx,
    setSpawnSlotIdx,
    ignoreInTracker,
    setIgnoreInTracker,
    showSpawnStats,
    setShowSpawnStats,
    partyDraft,
    setPartyDraft,
    partyMoveSearch,
    setPartyMoveSearch,
    partyItemSearch,
    setPartyItemSearch,
    showPartyStats,
    setShowPartyStats,
    filteredSpecies,
    effectiveSpeciesId,
    selectedSpecies,
    effectiveAbilitySlot,
    spawnFilteredMoves,
    spawnFilteredItems,
    partyFilteredMoves,
    partyFilteredItems,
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
  };
}
