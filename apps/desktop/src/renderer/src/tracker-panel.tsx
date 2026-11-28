import {
  formatFailedEncounterReason,
  type AreaChoice,
  type AreaSlotStatus,
  type AreaSlotView,
  type AttemptTrackerView,
  type EncounterTrackKind,
  type PlayerCorrectionPayload,
  type SlotKind,
  type SoulLinkPokemonEffectiveStatus,
  type TrackedPokemonView,
} from "@lockin/domain";
import { useState } from "react";

type TrackerTab = "roster" | "areas" | "graveyard";

const SLOT_STATUS_STYLES: Readonly<Record<AreaSlotStatus, { label: string; badge: string }>> = {
  open: { label: "Open", badge: "bg-sky-500/15 text-sky-300 border-sky-500/30" },
  caught: { label: "Caught", badge: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30" },
  failed: { label: "Failed", badge: "bg-rose-500/15 text-rose-300 border-rose-500/30" },
  ignored: { label: "Ignored", badge: "bg-slate-800 text-slate-400 border-slate-700" },
};

const ENCOUNTER_KIND_LABELS: Readonly<Record<EncounterTrackKind, string>> = {
  wild: "Wild",
  static: "Static",
  safari: "Safari",
  roaming: "Roaming",
};

const CLASSIFY_KIND_OPTIONS: readonly { readonly value: SlotKind; readonly label: string }[] = [
  { value: "wild", label: "Wild" },
  { value: "static", label: "Static" },
  { value: "gift", label: "Gift" },
  { value: "egg", label: "Egg" },
  { value: "fossil", label: "Fossil" },
  { value: "starter", label: "Starter" },
  { value: "shiny_standalone", label: "Shiny" },
];

function formatLineage(mon: TrackedPokemonView): string {
  if (mon.speciesHistory.length <= 1) {
    return mon.currentSpeciesName;
  }
  return mon.speciesHistory.map((step) => step.speciesName).join(" → ");
}

function formatSlotBadge(mon: TrackedPokemonView): string {
  if (mon.status === "ignored") return "Ignored";
  if (mon.unresolved) return "Unresolved";
  if (!mon.assignedSlot) return "Unassigned";
  if (mon.assignedSlot.slotKind === "starter") return "Starter";
  if (mon.assignedSlot.slotKind === "shiny_standalone") return "Shiny Standalone";
  const kindLabel =
    mon.assignedSlot.slotKind.charAt(0).toUpperCase() + mon.assignedSlot.slotKind.slice(1);
  const altSuffix = mon.assignedSlot.isAlternative ? " (Alt)" : "";
  return `${mon.assignedSlot.areaName} • ${kindLabel}${altSuffix}`;
}

function formatLocationBadge(mon: TrackedPokemonView): string | null {
  if (mon.location === "party") {
    return mon.partySlot !== null ? `Party #${mon.partySlot + 1}` : "Party";
  }
  if (mon.location === "boxed") {
    return mon.boxName ?? "Boxed";
  }
  if (mon.location === "missing") {
    return "Not in save";
  }
  return null;
}

function deriveDefaultSlotKind(mon: TrackedPokemonView): SlotKind {
  if (
    mon.assignedSlot &&
    (mon.assignedSlot.slotKind === "starter" ||
      mon.assignedSlot.slotKind === "wild" ||
      mon.assignedSlot.slotKind === "static" ||
      mon.assignedSlot.slotKind === "gift" ||
      mon.assignedSlot.slotKind === "egg" ||
      mon.assignedSlot.slotKind === "fossil" ||
      mon.assignedSlot.slotKind === "shiny_standalone")
  ) {
    return mon.assignedSlot.slotKind;
  }
  if (mon.isEgg) return "egg";
  if (mon.isShiny) return "shiny_standalone";
  return "gift";
}

function extractLocKeyPrefix(
  mon: TrackedPokemonView,
  availableAreas: readonly AreaChoice[],
): string {
  const fromMon = mon.areaKey?.match(/^([a-z0-9_]+:)?loc:/)?.[0];
  if (fromMon) return fromMon;
  const fromAssigned = mon.assignedSlot?.areaKey.match(/^([a-z0-9_]+:)?loc:/)?.[0];
  if (fromAssigned) return fromAssigned;
  for (const area of availableAreas) {
    const match = area.areaKey.match(/^([a-z0-9_]+:)?loc:/)?.[0];
    if (match) return match;
  }
  return "loc:";
}

function getMetAreaChoice(mon: TrackedPokemonView, locPrefix: string): AreaChoice | null {
  if (mon.isEgg && mon.eggLocationId > 0 && mon.eggLocationId < 2000) {
    const areaKey = `${locPrefix}${mon.eggLocationId}`;
    const name = mon.eggLocationName?.trim();
    return { areaKey, areaName: name && name.length > 0 ? name : areaKey };
  }
  if (!mon.isEgg && mon.metLocationId > 0 && mon.metLocationId < 2000) {
    const areaKey = `${locPrefix}${mon.metLocationId}`;
    const name = mon.metLocationName.trim();
    return { areaKey, areaName: name.length > 0 ? name : areaKey };
  }
  return null;
}

function deriveDefaultAreaKey(mon: TrackedPokemonView, locPrefix: string): string {
  if (!mon.unresolved && mon.assignedSlot && mon.assignedSlot.slotKind !== "starter") {
    return mon.assignedSlot.areaKey;
  }
  return mon.areaKey ?? getMetAreaChoice(mon, locPrefix)?.areaKey ?? "";
}

function PokemonRow({
  mon,
  availableAreas,
  linkedStatus,
  disabled,
  onCorrect,
}: {
  readonly mon: TrackedPokemonView;
  readonly availableAreas: readonly AreaChoice[];
  readonly linkedStatus?: SoulLinkPokemonEffectiveStatus | undefined;
  readonly disabled: boolean;
  readonly onCorrect: (payload: PlayerCorrectionPayload) => Promise<void>;
}) {
  const locPrefix = extractLocKeyPrefix(mon, availableAreas);
  const [editing, setEditing] = useState(false);
  const [selectedKind, setSelectedKind] = useState<SlotKind>(() => deriveDefaultSlotKind(mon));
  const [selectedAreaKey, setSelectedAreaKey] = useState<string>(() =>
    deriveDefaultAreaKey(mon, locPrefix),
  );

  const locBadge = formatLocationBadge(mon);
  const lineage = formatLineage(mon);
  const metArea = getMetAreaChoice(mon, locPrefix);
  const showLineage =
    !mon.isEgg &&
    (mon.speciesHistory.length > 1 ||
      mon.displayName.toLowerCase() !== mon.currentSpeciesName.toLowerCase());

  const areaOptions: AreaChoice[] = [...availableAreas];
  if (metArea && !areaOptions.some((a) => a.areaKey === metArea.areaKey)) {
    areaOptions.unshift(metArea);
  }
  if (selectedAreaKey && !areaOptions.some((a) => a.areaKey === selectedAreaKey)) {
    areaOptions.unshift({
      areaKey: selectedAreaKey,
      areaName: mon.assignedSlot?.areaName ?? mon.areaName ?? selectedAreaKey,
    });
  }

  const handleToggleEdit = () => {
    setEditing((prev) => {
      if (!prev) {
        setSelectedKind(deriveDefaultSlotKind(mon));
        setSelectedAreaKey(deriveDefaultAreaKey(mon, locPrefix));
      }
      return !prev;
    });
  };

  const handleSaveClassification = async (ignore: boolean) => {
    const chosenArea = areaOptions.find((a) => a.areaKey === selectedAreaKey);
    const useArea = !ignore && selectedKind !== "starter";
    try {
      await onCorrect({
        type: "player_correction",
        action: "classify_pokemon",
        pokemonId: mon.pokemonId,
        slotKind: selectedKind,
        areaKey: useArea ? (chosenArea?.areaKey ?? (selectedAreaKey || null)) : null,
        areaName: useArea ? (chosenArea?.areaName ?? null) : null,
        ignore,
      });
      setEditing(false);
    } catch {
      // Keep the editor open so the user can retry if persistence failed.
    }
  };

  const isLinkRetired = linkedStatus === "linked_dead" || linkedStatus === "link_broken";

  return (
    <div
      className={`rounded-lg border px-3 py-2.5 text-xs ${
        mon.status === "dead" || isLinkRetired
          ? "border-rose-500/35 bg-rose-950/15"
          : mon.status === "ignored"
            ? "border-slate-800 bg-slate-950/30 opacity-70"
            : mon.unresolved
              ? "border-amber-500/35 bg-amber-950/15"
              : "border-slate-800 bg-slate-950/60"
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-semibold text-white">{mon.displayName}</span>
            {mon.isShiny && (
              <span className="rounded bg-amber-500/20 px-1 py-0.5 text-[10px] font-semibold text-amber-300">
                ★ SHINY
              </span>
            )}
            {mon.isEgg && (
              <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
                EGG
              </span>
            )}
            {mon.sourcePokemonId && (
              <span className="rounded bg-violet-500/15 px-1.5 py-0.5 text-[10px] text-violet-300">
                Shedinja Split
              </span>
            )}
            <span
              className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${
                mon.unresolved
                  ? "border-amber-500/30 bg-amber-500/15 text-amber-200"
                  : mon.status === "ignored"
                    ? "border-slate-700 bg-slate-800 text-slate-400"
                    : "border-slate-700/80 bg-slate-900 text-slate-300"
              }`}
            >
              {formatSlotBadge(mon)}
            </span>
            {locBadge && (
              <span className="rounded bg-slate-800/80 px-1.5 py-0.5 text-[10px] text-slate-400">
                {locBadge}
                {mon.level !== null ? ` • Lv.${mon.level}` : ""}
              </span>
            )}
            {mon.overridden && (
              <span className="text-[10px] text-slate-500" title="Adjusted by player correction">
                (edited)
              </span>
            )}
            {linkedStatus === "linked_dead" && mon.status === "alive" && (
              <span className="rounded border border-rose-500/45 bg-rose-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-rose-200">
                LINKED DEAD
              </span>
            )}
            {linkedStatus === "link_broken" && mon.status === "alive" && (
              <span className="rounded border border-rose-500/45 bg-rose-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-rose-200">
                LINK BROKEN
              </span>
            )}
            {linkedStatus === "linked_dead_grace" && mon.status === "alive" && (
              <span className="rounded border border-amber-500/45 bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-200">
                RETIRE AFTER BATTLE
              </span>
            )}
          </div>

          {showLineage && <div className="mt-0.5 text-[11px] text-slate-400">{lineage}</div>}

          {mon.isEgg && mon.eggLocationName && (
            <div className="mt-0.5 text-[11px] text-slate-400">
              Egg received: {mon.eggLocationName}
            </div>
          )}

          {!mon.isEgg && mon.unresolved && mon.metLocationName.trim().length > 0 && (
            <div className="mt-0.5 text-[11px] text-slate-400">Met: {mon.metLocationName}</div>
          )}

          {mon.status === "dead" && mon.death && (
            <div className="mt-1 text-[11px] text-rose-300">
              {mon.death.manual
                ? `Marked dead manually${mon.death.reason ? ` — ${mon.death.reason}` : ""}`
                : `Fainted${mon.death.level !== null ? ` at Lv.${mon.death.level}` : ""}${
                    mon.death.areaName ? ` in ${mon.death.areaName}` : ""
                  }${mon.death.opponentSpeciesName ? ` vs ${mon.death.opponentSpeciesName}` : ""}`}
            </div>
          )}

          {mon.status === "alive" && mon.preChallengeFaints > 0 && (
            <div className="mt-0.5 text-[11px] text-slate-500">
              {mon.preChallengeFaints} pre-challenge faint{mon.preChallengeFaints > 1 ? "s" : ""}{" "}
              (before Poké Balls)
            </div>
          )}

          {mon.warnings.length > 0 && (
            <div className="mt-1 flex flex-col gap-0.5">
              {mon.warnings.map((w) => (
                <span key={w} className="text-[11px] text-amber-300">
                  ⚠ {w}
                </span>
              ))}
            </div>
          )}
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          {mon.status === "dead" ? (
            <button
              type="button"
              disabled={disabled}
              onClick={() =>
                void onCorrect({
                  type: "player_correction",
                  action: "revive_pokemon",
                  pokemonId: mon.pokemonId,
                  reason: null,
                }).catch(() => undefined)
              }
              className="rounded border border-emerald-500/40 bg-emerald-950/40 px-2 py-1 text-[11px] font-medium text-emerald-200 hover:bg-emerald-900/50 disabled:opacity-40"
            >
              Revive
            </button>
          ) : mon.status === "alive" && !isLinkRetired ? (
            <button
              type="button"
              disabled={disabled}
              onClick={() =>
                void onCorrect({
                  type: "player_correction",
                  action: "mark_pokemon_dead",
                  pokemonId: mon.pokemonId,
                  reason: null,
                }).catch(() => undefined)
              }
              className="rounded border border-rose-500/35 bg-rose-950/30 px-2 py-1 text-[11px] font-medium text-rose-200 hover:bg-rose-900/40 disabled:opacity-40"
            >
              Mark Dead
            </button>
          ) : null}

          {mon.status === "ignored" ? (
            <button
              type="button"
              disabled={disabled}
              onClick={() =>
                void onCorrect({
                  type: "player_correction",
                  action: "classify_pokemon",
                  pokemonId: mon.pokemonId,
                  slotKind: deriveDefaultSlotKind(mon),
                  areaKey: mon.areaKey,
                  areaName: mon.areaName,
                  ignore: false,
                }).catch(() => undefined)
              }
              className="rounded border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] text-slate-200 hover:bg-slate-700 disabled:opacity-40"
            >
              Restore
            </button>
          ) : (
            <button
              type="button"
              disabled={disabled}
              onClick={handleToggleEdit}
              className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-300 hover:bg-slate-800 disabled:opacity-40"
            >
              {editing ? "Close" : mon.unresolved ? "Classify" : "Edit"}
            </button>
          )}
        </div>
      </div>

      {editing && mon.status !== "ignored" && (
        <div className="mt-2.5 flex flex-wrap items-center gap-2 border-t border-slate-800 pt-2">
          <span className="text-[11px] text-slate-400">Assign as:</span>
          <select
            value={selectedKind}
            disabled={disabled}
            onChange={(e) => {
              const matched = CLASSIFY_KIND_OPTIONS.find((opt) => opt.value === e.target.value);
              if (matched) setSelectedKind(matched.value);
            }}
            className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] text-white disabled:opacity-40"
          >
            {CLASSIFY_KIND_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
          {selectedKind !== "starter" && (
            <>
              <span className="text-[11px] text-slate-400">Area:</span>
              <select
                value={selectedAreaKey}
                disabled={disabled}
                onChange={(e) => setSelectedAreaKey(e.target.value)}
                className="max-w-52 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] text-white disabled:opacity-40"
              >
                {selectedAreaKey === "" && <option value="">Unknown area</option>}
                {areaOptions.map((area) => (
                  <option key={area.areaKey} value={area.areaKey}>
                    {area.areaName}
                  </option>
                ))}
              </select>
              {metArea && selectedAreaKey !== metArea.areaKey && (
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => setSelectedAreaKey(metArea.areaKey)}
                  className="rounded border border-sky-500/35 bg-sky-950/35 px-2 py-1 text-[11px] text-sky-200 hover:bg-sky-900/40 disabled:opacity-40"
                >
                  Use {metArea.areaName}
                </button>
              )}
            </>
          )}
          <button
            type="button"
            disabled={disabled}
            onClick={() => void handleSaveClassification(false)}
            className="rounded bg-sky-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-sky-500 disabled:opacity-40"
          >
            Save
          </button>
          <button
            type="button"
            disabled={disabled}
            onClick={() => void handleSaveClassification(true)}
            className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-400 hover:bg-slate-800 hover:text-slate-200 disabled:opacity-40"
          >
            Ignore Pokémon
          </button>
        </div>
      )}
    </div>
  );
}

function AreaSlotRow({
  slot,
  pokemonById,
  disabled,
  onCorrect,
}: {
  readonly slot: AreaSlotView;
  readonly pokemonById: ReadonlyMap<string, TrackedPokemonView>;
  readonly disabled: boolean;
  readonly onCorrect: (payload: PlayerCorrectionPayload) => Promise<void>;
}) {
  const style = SLOT_STATUS_STYLES[slot.status];
  const primary = slot.primaryPokemonId ? pokemonById.get(slot.primaryPokemonId) : undefined;
  const alts = slot.alternativePokemonIds
    .map((id) => pokemonById.get(id))
    .filter((m): m is TrackedPokemonView => m !== undefined);
  const extras = slot.extraPokemonIds
    .map((id) => pokemonById.get(id))
    .filter((m): m is TrackedPokemonView => m !== undefined);

  return (
    <div className="rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-semibold text-white">{slot.areaName}</span>
            <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
              {ENCOUNTER_KIND_LABELS[slot.encounterKind]}
            </span>
            <span className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${style.badge}`}>
              {style.label}
            </span>
            {slot.overridden && (
              <span className="text-[10px] text-slate-500" title="Adjusted by player correction">
                (edited)
              </span>
            )}
          </div>

          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-300">
            {primary && (
              <span>
                Caught:{" "}
                <span
                  className={
                    primary.status === "dead" ? "text-rose-300 line-through" : "text-emerald-300"
                  }
                >
                  {primary.displayName}
                </span>
              </span>
            )}
            {slot.failedEncounter && (
              <span className="text-rose-300">
                {formatFailedEncounterReason(
                  slot.failedEncounter.outcome,
                  slot.failedEncounter.speciesName,
                )}{" "}
                Lv.{slot.failedEncounter.level}
              </span>
            )}
            {alts.length > 0 && (
              <span className="text-amber-300">
                Alt: {alts.map((a) => `${a.displayName}${a.isShiny ? " ★" : ""}`).join(", ")}
              </span>
            )}
            {extras.length > 0 && (
              <span className="text-amber-200">
                Extra: {extras.map((e) => e.displayName).join(", ")}
              </span>
            )}
            {slot.rerolls.length > 0 && (
              <span className="text-slate-400">
                Rerolled dupes: {slot.rerolls.map((r) => r.speciesName).join(", ")}
              </span>
            )}
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          {slot.status !== "open" && (
            <button
              type="button"
              disabled={disabled}
              onClick={() =>
                void onCorrect({
                  type: "player_correction",
                  action: "override_area_slot",
                  areaKey: slot.areaKey,
                  encounterKind: slot.encounterKind,
                  status: "open",
                  reason: null,
                }).catch(() => undefined)
              }
              className="rounded border border-sky-500/35 bg-sky-950/35 px-2 py-1 text-[11px] text-sky-200 hover:bg-sky-900/40 disabled:opacity-40"
            >
              Reopen
            </button>
          )}
          {slot.status === "open" && (
            <button
              type="button"
              disabled={disabled}
              onClick={() =>
                void onCorrect({
                  type: "player_correction",
                  action: "override_area_slot",
                  areaKey: slot.areaKey,
                  encounterKind: slot.encounterKind,
                  status: "failed",
                  reason: null,
                }).catch(() => undefined)
              }
              className="rounded border border-rose-500/35 bg-rose-950/30 px-2 py-1 text-[11px] text-rose-200 hover:bg-rose-900/40 disabled:opacity-40"
            >
              Mark Failed
            </button>
          )}
          {slot.status !== "ignored" && (
            <button
              type="button"
              disabled={disabled}
              onClick={() =>
                void onCorrect({
                  type: "player_correction",
                  action: "override_area_slot",
                  areaKey: slot.areaKey,
                  encounterKind: slot.encounterKind,
                  status: "ignored",
                  reason: null,
                }).catch(() => undefined)
              }
              className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-400 hover:bg-slate-800 hover:text-slate-200 disabled:opacity-40"
            >
              Ignore
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function correctionTargetKey(payload: PlayerCorrectionPayload): string {
  if (
    payload.action === "revive_pokemon" ||
    payload.action === "mark_pokemon_dead" ||
    payload.action === "classify_pokemon"
  ) {
    return `pokemon:${payload.pokemonId}`;
  }
  if (payload.action === "override_area_slot") {
    return `slot:${payload.areaKey}:${payload.encounterKind}`;
  }
  return "challenge_started";
}

export function TrackerPanel({
  title,
  view,
  linkedStatusByPokemonId,
  busy,
  onCorrect,
  onClose,
}: {
  readonly title: string;
  readonly view: AttemptTrackerView;
  readonly linkedStatusByPokemonId?:
    | Readonly<Record<string, SoulLinkPokemonEffectiveStatus>>
    | undefined;
  readonly busy: boolean;
  readonly onCorrect: (payload: PlayerCorrectionPayload) => Promise<void>;
  readonly onClose?: (() => void) | undefined;
}) {
  const [tab, setTab] = useState<TrackerTab>("roster");
  const [pendingTargets, setPendingTargets] = useState<ReadonlySet<string>>(() => new Set());

  const runCorrection = async (payload: PlayerCorrectionPayload): Promise<void> => {
    const key = correctionTargetKey(payload);
    setPendingTargets((prev) => {
      const next = new Set(prev);
      next.add(key);
      return next;
    });
    try {
      await onCorrect(payload);
    } finally {
      setPendingTargets((prev) => {
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
    }
  };

  const pokemonById = new Map(view.pokemon.map((m) => [m.pokemonId, m]));
  const isLinkRetired = (mon: TrackedPokemonView): boolean => {
    const linked = linkedStatusByPokemonId?.[mon.pokemonId];
    return linked === "linked_dead" || linked === "link_broken";
  };
  const aliveMons = view.pokemon.filter((m) => m.status === "alive" && !isLinkRetired(m));
  const deadMons = view.pokemon.filter(
    (m) => m.status === "dead" || (m.status === "alive" && isLinkRetired(m)),
  );
  const ignoredMons = view.pokemon.filter((m) => m.status === "ignored");
  const unresolvedMons = view.pokemon.filter((m) => m.status !== "ignored" && m.unresolved);

  // Render each editable Pokémon once: unresolved mons live in the Needs Classification queue above.
  const resolvedAliveMons = aliveMons.filter((m) => !m.unresolved);
  const resolvedDeadMons = deadMons.filter((m) => !m.unresolved);

  const partyMons = resolvedAliveMons
    .filter((m) => m.location === "party")
    .toSorted((a, b) => (a.partySlot ?? 99) - (b.partySlot ?? 99));
  const boxedMons = resolvedAliveMons.filter((m) => m.location === "boxed");
  const otherAliveMons = resolvedAliveMons.filter(
    (m) => m.location !== "party" && m.location !== "boxed",
  );

  const caughtSlots = view.areaSlots.filter((s) => s.status === "caught").length;
  const failedSlots = view.areaSlots.filter((s) => s.status === "failed").length;
  const openSlots = view.areaSlots.filter((s) => s.status === "open").length;

  const isTargetDisabled = (key: string) => busy || pendingTargets.has(key);

  return (
    <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-200">
              {title}
            </h2>
            <span
              className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${
                view.challengeStarted
                  ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                  : "border-amber-500/40 bg-amber-500/15 text-amber-200"
              }`}
            >
              {view.challengeStarted ? "Nuzlocke Rules Active" : "Pre-Challenge (No Poké Balls)"}
            </span>
          </div>
          <p className="mt-1 text-xs text-slate-400">
            {view.challengeStarted
              ? view.challengeStartTrigger === "manual"
                ? "Rules enabled manually. Routine events auto-record; adjust any entry inline."
                : "Rules activated on receiving Poké Balls. Routine events auto-record; adjust any entry inline."
              : "Faints and missed wild encounters are logged as facts without penalizing until you receive Poké Balls."}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={isTargetDisabled("challenge_started")}
            onClick={() =>
              void runCorrection({
                type: "player_correction",
                action: "set_challenge_started",
                started: !view.challengeStarted,
              }).catch(() => undefined)
            }
            className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-40"
          >
            {view.challengeStarted ? "Pause Rules" : "Start Rules Now"}
          </button>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-400 hover:text-white"
            >
              Close
            </button>
          )}
        </div>
      </div>

      <div className="mt-2 flex flex-wrap gap-1.5 text-xs text-slate-300">
        <span className="rounded bg-slate-950/70 px-2.5 py-1">
          Alive: <strong className="text-emerald-300">{aliveMons.length}</strong>
        </span>
        <span className="rounded bg-slate-950/70 px-2.5 py-1">
          Graveyard: <strong className="text-rose-300">{deadMons.length}</strong>
        </span>
        <span className="rounded bg-slate-950/70 px-2.5 py-1">
          Areas: <strong className="text-emerald-300">{caughtSlots}</strong> caught ·{" "}
          <strong className="text-rose-300">{failedSlots}</strong> failed ·{" "}
          <strong className="text-sky-300">{openSlots}</strong> open
        </span>
        <span className="rounded bg-slate-950/70 px-2.5 py-1">
          Excluded Families:{" "}
          <strong className="text-slate-100">{view.excludedFamilyRootIds.length}</strong>
        </span>
        {unresolvedMons.length > 0 && (
          <span className="rounded border border-amber-500/35 bg-amber-950/30 px-2.5 py-1 text-amber-200">
            Unresolved: <strong>{unresolvedMons.length}</strong>
          </span>
        )}
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-1 border-b border-slate-800 pb-1">
        {(
          [
            { id: "roster", label: `Roster (${resolvedAliveMons.length})` },
            { id: "areas", label: `Area Encounters (${view.areaSlots.length})` },
            { id: "graveyard", label: `Graveyard (${resolvedDeadMons.length})` },
          ] as const
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            aria-pressed={tab === item.id}
            onClick={() => setTab(item.id)}
            className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
              tab === item.id
                ? "bg-slate-800 text-white"
                : "text-slate-400 hover:bg-slate-800/50 hover:text-slate-200"
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {view.warnings.length > 0 && (
        <div className="mt-2 flex flex-col gap-1 rounded-lg border border-amber-500/35 bg-amber-950/25 px-3 py-1.5 text-xs text-amber-200">
          {view.warnings.map((w) => (
            <div key={`${w.code}-${w.pokemonId ?? w.slotKey ?? w.message}`}>⚠ {w.message}</div>
          ))}
        </div>
      )}

      {unresolvedMons.length > 0 && (
        <div className="mt-2 rounded-lg border border-amber-500/35 bg-amber-950/20 p-2">
          <div className="mb-2 flex items-center justify-between">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-amber-200">
              Needs Classification ({unresolvedMons.length})
            </h3>
            <span className="text-[11px] text-amber-300/80">
              Classify when convenient — gameplay is never blocked
            </span>
          </div>
          <div className="flex flex-col gap-2">
            {unresolvedMons.map((mon) => (
              <PokemonRow
                key={mon.pokemonId}
                mon={mon}
                availableAreas={view.availableAreas}
                linkedStatus={linkedStatusByPokemonId?.[mon.pokemonId]}
                disabled={isTargetDisabled(`pokemon:${mon.pokemonId}`)}
                onCorrect={runCorrection}
              />
            ))}
          </div>
        </div>
      )}

      {tab === "roster" && (
        <div className="mt-2 flex flex-col gap-3">
          {resolvedAliveMons.length === 0 && ignoredMons.length === 0 ? (
            <p className="text-xs text-slate-500">
              {unresolvedMons.length > 0
                ? "All tracked alive Pokémon are awaiting classification above."
                : "No tracked Pokémon yet. Launch your attempt in BizHawk to start recording."}
            </p>
          ) : (
            <>
              {partyMons.length > 0 && (
                <div className="flex flex-col gap-2">
                  <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Active Party ({partyMons.length})
                  </h3>
                  {partyMons.map((mon) => (
                    <PokemonRow
                      key={mon.pokemonId}
                      mon={mon}
                      availableAreas={view.availableAreas}
                      linkedStatus={linkedStatusByPokemonId?.[mon.pokemonId]}
                      disabled={isTargetDisabled(`pokemon:${mon.pokemonId}`)}
                      onCorrect={runCorrection}
                    />
                  ))}
                </div>
              )}

              {boxedMons.length > 0 && (
                <div className="flex flex-col gap-2">
                  <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    PC Boxed ({boxedMons.length})
                  </h3>
                  {boxedMons.map((mon) => (
                    <PokemonRow
                      key={mon.pokemonId}
                      mon={mon}
                      availableAreas={view.availableAreas}
                      linkedStatus={linkedStatusByPokemonId?.[mon.pokemonId]}
                      disabled={isTargetDisabled(`pokemon:${mon.pokemonId}`)}
                      onCorrect={runCorrection}
                    />
                  ))}
                </div>
              )}

              {otherAliveMons.length > 0 && (
                <div className="flex flex-col gap-2">
                  <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    {partyMons.length > 0 || boxedMons.length > 0 ? "Other Tracked" : "Tracked"} (
                    {otherAliveMons.length})
                  </h3>
                  {otherAliveMons.map((mon) => (
                    <PokemonRow
                      key={mon.pokemonId}
                      mon={mon}
                      availableAreas={view.availableAreas}
                      linkedStatus={linkedStatusByPokemonId?.[mon.pokemonId]}
                      disabled={isTargetDisabled(`pokemon:${mon.pokemonId}`)}
                      onCorrect={runCorrection}
                    />
                  ))}
                </div>
              )}

              {ignoredMons.length > 0 && (
                <details className="rounded-lg border border-slate-800/80 bg-slate-950/30 p-3">
                  <summary className="cursor-pointer select-none text-xs font-medium text-slate-400">
                    Ignored Pokémon ({ignoredMons.length})
                  </summary>
                  <div className="mt-2 flex flex-col gap-2">
                    {ignoredMons.map((mon) => (
                      <PokemonRow
                        key={mon.pokemonId}
                        mon={mon}
                        availableAreas={view.availableAreas}
                        disabled={isTargetDisabled(`pokemon:${mon.pokemonId}`)}
                        onCorrect={runCorrection}
                      />
                    ))}
                  </div>
                </details>
              )}
            </>
          )}
        </div>
      )}

      {tab === "areas" && (
        <div className="mt-3 flex flex-col gap-2">
          {view.currentAreaName && (
            <div className="rounded-md border border-slate-800 bg-slate-950/50 px-3 py-1.5 text-xs text-slate-300">
              Current location: <strong className="text-white">{view.currentAreaName}</strong>
              {view.currentAreaKey &&
                !view.areaSlots.some(
                  (s) => s.areaKey === view.currentAreaKey && s.encounterKind === "wild",
                ) && (
                  <span className="ml-2 text-sky-300">• No recorded wild encounter here yet</span>
                )}
            </div>
          )}

          {view.areaSlots.length === 0 ? (
            <p className="text-xs text-slate-500">
              No area encounters recorded yet. Areas appear here automatically as you encounter or
              catch Pokémon.
            </p>
          ) : (
            view.areaSlots.map((slot) => (
              <AreaSlotRow
                key={slot.slotKey}
                slot={slot}
                pokemonById={pokemonById}
                disabled={isTargetDisabled(`slot:${slot.areaKey}:${slot.encounterKind}`)}
                onCorrect={runCorrection}
              />
            ))
          )}
        </div>
      )}

      {tab === "graveyard" && (
        <div className="mt-3 flex flex-col gap-3">
          {resolvedDeadMons.length === 0 ? (
            <p className="text-xs text-slate-500">
              {deadMons.length > 0
                ? "Unclassified fainted Pokémon are shown in Needs Classification above."
                : "No deaths recorded in this attempt."}
            </p>
          ) : (
            <div className="flex flex-col gap-2">
              {resolvedDeadMons.map((mon) => (
                <PokemonRow
                  key={mon.pokemonId}
                  mon={mon}
                  availableAreas={view.availableAreas}
                  linkedStatus={linkedStatusByPokemonId?.[mon.pokemonId]}
                  disabled={isTargetDisabled(`pokemon:${mon.pokemonId}`)}
                  onCorrect={runCorrection}
                />
              ))}
            </div>
          )}

          {view.wipes.length > 0 && (
            <div className="rounded-lg border border-slate-800 bg-slate-950/50 p-3 text-xs">
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Detected Party Wipes ({view.wipes.length})
              </h3>
              <div className="mt-2 flex flex-col gap-1.5">
                {view.wipes.map((wipe) => (
                  <div
                    key={wipe.eventId}
                    className="flex flex-wrap items-center justify-between gap-2 text-[11px]"
                  >
                    <span className={wipe.enforced ? "text-rose-300" : "text-slate-400"}>
                      {wipe.areaName ?? "Unknown location"} ({wipe.faintedPokemonIds.length}{" "}
                      fainted)
                    </span>
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] ${
                        wipe.enforced
                          ? "bg-rose-500/15 text-rose-300"
                          : "bg-slate-800 text-slate-400"
                      }`}
                    >
                      {wipe.enforced ? "Enforced" : "Pre-Challenge"}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
