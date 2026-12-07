import type {
  AreaChoice,
  AttemptTrackerView,
  ChallengeWithAttempts,
  EncounterTrackKind,
  SlotKind,
  SoulLinkPokemonEffectiveStatus,
  TrackedPokemonView,
} from "@lockin/domain";

export interface TrackerChallengeKilledTotals {
  readonly attemptCount: number;
  readonly totalKilledMons: number;
  readonly totalDirectDeaths: number;
  readonly totalLinkedLosses: number;
}

export function computeChallengeKilledTotals(
  challenges: readonly ChallengeWithAttempts[],
  attemptId: string,
  liveView: AttemptTrackerView | null,
  linkedStatus?: Readonly<Record<string, SoulLinkPokemonEffectiveStatus>>,
): TrackerChallengeKilledTotals | null {
  const ch = challenges.find((c) => c.attempts.some((a) => a.id === attemptId));
  if (!ch) return null;
  let totalDirectDeaths = 0;
  let totalLinkedLosses = 0;
  for (const att of ch.attempts) {
    if (att.id === attemptId && liveView) {
      for (const mon of liveView.pokemon) {
        if (mon.status === "dead") {
          totalDirectDeaths += 1;
        } else if (mon.status === "alive") {
          const eff = (linkedStatus ?? liveView.linkedStatusByPokemonId)?.[mon.pokemonId];
          if (eff === "linked_dead" || eff === "linked_dead_grace") {
            totalLinkedLosses += 1;
          }
        }
      }
    } else if (att.summary) {
      totalDirectDeaths += att.summary.directDeaths;
      totalLinkedLosses += att.summary.linkedLosses;
    }
  }
  return {
    attemptCount: ch.attempts.length,
    totalKilledMons: totalDirectDeaths + totalLinkedLosses,
    totalDirectDeaths,
    totalLinkedLosses,
  };
}

export const ENCOUNTER_KIND_LABELS: Readonly<Record<EncounterTrackKind, string>> = {
  wild: "Wild",
  static: "Static",
  safari: "Safari",
  roaming: "Roaming",
};

export const CLASSIFY_KIND_OPTIONS: readonly {
  readonly value: SlotKind;
  readonly label: string;
}[] = [
  { value: "wild", label: "Wild" },
  { value: "static", label: "Static" },
  { value: "gift", label: "Gift" },
  { value: "egg", label: "Egg" },
  { value: "fossil", label: "Fossil" },
  { value: "starter", label: "Starter" },
  { value: "shiny_standalone", label: "Shiny" },
];

export const WIPE_RESET_CONFIRMATION_MESSAGE =
  "You were wiped and lost, skill issue, get better; I hope you know what you are doing in resetting to before the wipe";

export function formatLineage(mon: TrackedPokemonView): string {
  if (mon.speciesHistory.length <= 1) {
    return mon.currentSpeciesName;
  }
  return mon.speciesHistory.map((step) => step.speciesName).join(" → ");
}

export function formatSlotBadge(mon: TrackedPokemonView): string {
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

export function formatLocationBadge(mon: TrackedPokemonView): string | null {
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

export function deriveDefaultSlotKind(mon: TrackedPokemonView): SlotKind {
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

export function extractLocKeyPrefix(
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

export function getMetAreaChoice(mon: TrackedPokemonView, locPrefix: string): AreaChoice | null {
  if (mon.isEgg && mon.eggLocationId > 0 && mon.eggLocationId < 2000) {
    const areaKey = `${locPrefix}${mon.eggLocationId}`;
    const name = mon.eggLocationName?.trim();
    return { areaKey, areaName: name && name.length > 0 ? name : areaKey };
  }
  if (!mon.isEgg && mon.metLocationId > 0 && mon.metLocationId < 2000) {
    const areaKey = `${locPrefix}${mon.metLocationId}`;
    const name = mon.metLocationName.trim();
    return { areaKey, areaName: name && name.length > 0 ? name : areaKey };
  }
  return null;
}

export function deriveDefaultAreaKey(mon: TrackedPokemonView, locPrefix: string): string {
  if (!mon.unresolved && mon.assignedSlot && mon.assignedSlot.slotKind !== "starter") {
    return mon.assignedSlot.areaKey;
  }
  return mon.areaKey ?? getMetAreaChoice(mon, locPrefix)?.areaKey ?? "";
}
