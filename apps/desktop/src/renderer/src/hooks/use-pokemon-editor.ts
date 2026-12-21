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
import { useCallback, useMemo, useState } from "react";
import { useLiveRamResource } from "./use-live-ram-resource.ts";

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

const DEFAULT_SPAWN_IVS: PokemonIvSpread = {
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
const GOD_MOVES: readonly [number, number, number, number] = [89, 58, 85, 94];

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

function spreadEqual(a: PokemonIvSpread, b: PokemonIvSpread): boolean {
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
  const [tab, setTab] = useState<"party" | "spawn">("spawn");
  const {
    data: editor,
    loading,
    saving,
    statusMessage,
    setStatusMessage,
    effectiveCanEdit,
    effectiveDisabledReason,
    canWrite,
    refresh: refreshEditor,
    runMutation,
  } = useLiveRamResource({
    scene,
    disabled,
    battleReason: "Finish the current battle before editing Pokemon.",
    onLoad: onLoadEditor,
  });

  const [speciesId, setSpeciesId] = useState<number>(6);
  const [spawnLevel, setSpawnLevel] = useState<string>("50");
  const [nickname, setNickname] = useState<string>("");
  const [shiny, setShiny] = useState<boolean>(false);
  const [natureId, setNatureId] = useState<number>(3);
  const [abilitySlot, setAbilitySlot] = useState<0 | 1>(0);
  const [spawnHeldItemId, setSpawnHeldItemId] = useState<number>(0);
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
  const [showPartyStats, setShowPartyStats] = useState(false);

  const effectiveSpeciesId = useMemo(() => {
    const catalog = editor?.speciesCatalog ?? [];
    if (catalog.some((s) => s.speciesId === speciesId)) return speciesId;
    return catalog[0]?.speciesId ?? speciesId;
  }, [editor, speciesId]);

  const selectedSpecies = useMemo(
    () => editor?.speciesCatalog.find((s) => s.speciesId === effectiveSpeciesId) ?? null,
    [editor, effectiveSpeciesId],
  );
  const effectiveAbilitySlot: 0 | 1 = selectedSpecies?.abilities[1] ? abilitySlot : 0;

  const selectedBoxSummary = useMemo(() => {
    if (!editor || spawnBoxIdx === "auto") return null;
    const idx = Number(spawnBoxIdx);
    return editor.boxes.find((b) => b.boxIndex === idx) ?? null;
  }, [editor, spawnBoxIdx]);

  const applyGodPreset = useCallback(
    (mode: "physical" | "special") => {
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
    },
    [setStatusMessage],
  );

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
  }, [setStatusMessage]);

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
    const boxIndex = spawnBoxIdx === "auto" ? null : Number(spawnBoxIdx);
    const slotIndex = boxIndex !== null && spawnSlotIdx !== "auto" ? Number(spawnSlotIdx) : null;
    const nonZeroMoves = spawnMoves.filter((m) => m > 0);
    await runMutation(
      () =>
        onSpawnPokemon({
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
        }),
      (res) => ({
        next: res.state,
        message: `Spawned ${res.spawned.displayName} (Lv.${level}) into Box ${res.spawned.boxIndex + 1} Slot ${res.spawned.slotIndex + 1}${ignoreInTracker ? " (ignored in tracker)" : ""}.`,
      }),
    );
  }, [
    effectiveAbilitySlot,
    effectiveSpeciesId,
    ignoreInTracker,
    natureId,
    nickname,
    onSpawnPokemon,
    runMutation,
    setStatusMessage,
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
    (mon: EditablePartyPokemon) =>
      runMutation(
        () =>
          onEditPartyPokemon({
            slot: mon.slot,
            expectedInstanceKey: mon.instanceKey,
            heal: true,
          }),
        (next) => ({
          next,
          message: `Healed ${mon.displayName} (full HP, status cleared, PP restored).`,
        }),
      ),
    [onEditPartyPokemon, runMutation],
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

      const targetKey = partyDraft.expectedInstanceKey;
      await runMutation(
        () =>
          onEditPartyPokemon({
            slot,
            expectedInstanceKey: targetKey,
            ...(levelChanged ? { level } : {}),
            ...(heldItemChanged ? { heldItemId: partyDraft.heldItemId } : {}),
            ...(movesChanged ? { moves, restoreMovePp: partyDraft.restoreMovePp } : {}),
            ...(ppNeedsRestore ? { restoreMovePp: true } : {}),
            ...(ivsChanged ? { ivs: partyDraft.ivs } : {}),
            ...(evsChanged ? { evs: partyDraft.evs } : {}),
            ...(alsoHeal ? { heal: true } : {}),
          }),
        (next) => {
          const updatedMon = next.party.find((p) => p.instanceKey === targetKey);
          setPartyDraft(updatedMon ? makeDraftFromPartyMon(updatedMon) : null);
          return { next, message: `Updated Slot ${slot + 1}${alsoHeal ? " and healed" : ""}.` };
        },
      );
    },
    [editor, onEditPartyPokemon, partyDraft, runMutation, setStatusMessage],
  );

  const handleUndo = useCallback(
    () =>
      runMutation(
        () => onUndoLastEdit(),
        (res) => {
          if (partyDraft !== null) {
            const refreshed = res.state.party.find(
              (p) => p.instanceKey === partyDraft.expectedInstanceKey,
            );
            setPartyDraft(refreshed ? makeDraftFromPartyMon(refreshed) : null);
          }
          return { next: res.state, message: `Undone: ${res.undoneSummary}.` };
        },
        () => void refreshEditor(),
      ),
    [onUndoLastEdit, partyDraft, refreshEditor, runMutation],
  );

  const handleTrackDebugMon = useCallback(
    (instanceKey: string, displayName: string) =>
      runMutation(
        () => onSetDebugIgnored(instanceKey, false),
        (next) => ({
          next,
          message: `${displayName} is no longer debug-ignored and will be tracked normally.`,
        }),
      ),
    [onSetDebugIgnored, runMutation],
  );

  const spawnEvTotal = sumEvs(spawnEvs);

  return {
    editor,
    loading,
    saving,
    tab,
    setTab,
    statusMessage,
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
    spawnHeldItemId,
    setSpawnHeldItemId,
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
  };
}
