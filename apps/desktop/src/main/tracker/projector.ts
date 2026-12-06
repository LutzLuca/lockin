import {
  DEFAULT_RUN_RULES,
  normalizeRunRules,
  type AreaChoice,
  type AreaSlotStatus,
  type AreaSlotView,
  type AttemptEventRecord,
  type AttemptTrackerView,
  type BattleKind,
  type BattleOutcome,
  type DupeRerollView,
  type EncounterTrackKind,
  type FailedEncounterView,
  type LiveEncounterHint,
  type LiveGameState,
  type PokemonOriginKind,
  type RunRules,
  type ShinyClause,
  type SlotKind,
  type TrackedPokemonAssignedSlot,
  type TrackedPokemonDeath,
  type TrackedPokemonLocationKind,
  type TrackedPokemonStatus,
  type TrackedPokemonView,
  type TrackedSpeciesStep,
  type TrackerWarning,
  type WipeEventView,
} from "@lockin/domain";
import {
  getAreaKeyNamespace,
  isE4GauntletActive,
  isTrackableLocationId,
  isTrackableLocationIdForPrefix,
  resolveBattleMapLocationId,
} from "../game-profile.ts";
import { getSpeciesFamilyRoot } from "../gen4/families.ts";
import { formatCanonicalAreaKey } from "./detector.ts";
import {
  getEvolutionBranchInfo,
  getPartySpeciesConflictKey,
  isLegendaryOrMythical,
  isSpeciesExcludedByDupes,
  mergeDupesExclusionStates,
  type DupesExclusionState,
} from "./species-rules.ts";

interface MutablePokemon {
  readonly pokemonId: string;
  readonly identityKey: string;
  instanceKey: string;
  readonly obtainedSpeciesId: number;
  readonly obtainedSpeciesName: string;
  currentSpeciesId: number;
  currentSpeciesName: string;
  readonly speciesHistory: TrackedSpeciesStep[];
  nickname: string;
  displayName: string;
  readonly isShiny: boolean;
  isEgg: boolean;
  readonly originKind: PokemonOriginKind;
  areaKey: string | null;
  areaName: string | null;
  metLocationId: number;
  metLocationName: string;
  readonly eggLocationId: number;
  readonly eggLocationName: string | null;
  readonly sourcePokemonId: string | null;
  readonly sourceSpeciesId: number | null;
  status: TrackedPokemonStatus;
  unresolved: boolean;
  assignedSlot: TrackedPokemonAssignedSlot | null;
  death: TrackedPokemonDeath | null;
  preChallengeFaints: number;
  overridden: boolean;
  duplicateCaptureWarning: boolean;
  duplicateBranchWarning: boolean;
  extraCaptureWarning: boolean;
  readonly obtainedAtMs: number;
}

type PendingCaptureRole =
  | "primary"
  | "alternative"
  | "shiny_joker"
  | "extra"
  | "duplicate_extra"
  | "unresolved";

interface PendingCaptureRecord {
  readonly eventId: string;
  readonly slotKey: string | null;
  readonly areaKey: string;
  readonly areaName: string;
  readonly speciesId: number;
  readonly familyRootId: number | null;
  readonly isShiny: boolean;
  readonly wasDuplicate: boolean;
  role: PendingCaptureRole;
}

interface MutableAreaSlot {
  readonly slotKey: string;
  readonly areaKey: string;
  areaName: string;
  readonly encounterKind: EncounterTrackKind;
  status: AreaSlotStatus;
  primaryPokemonId: string | null;
  readonly alternativePokemonIds: string[];
  readonly extraPokemonIds: string[];
  failedEncounter: FailedEncounterView | null;
  failedExcludesSpecies: boolean;
  readonly rerolls: DupeRerollView[];
  overridden: boolean;
  overrideReason: string | null;
  pendingPrimaryEventId: string | null;
  readonly firstSeenAtMs: number;
  updatedAtMs: number;
}

const ORIGIN_TO_ENCOUNTER_KIND: Readonly<Record<PokemonOriginKind, EncounterTrackKind | null>> = {
  wild_capture: "wild",
  static_capture: "static",
  safari_capture: "safari",
  roaming_capture: "roaming",
  starter: null,
  shedinja_split: null,
  unclassified: null,
};

const BATTLE_KIND_TO_ENCOUNTER_KIND: Readonly<Record<BattleKind, EncounterTrackKind | null>> = {
  wild: "wild",
  static: "static",
  safari: "safari",
  roaming: "roaming",
  trainer: null,
  tutorial: null,
  unsupported: null,
  unknown: null,
};

const CONFIRMED_NON_CAPTURE_OUTCOMES: Readonly<Record<BattleOutcome, boolean>> = {
  in_progress: false,
  unknown: false,
  captured: false,
  win: true,
  lose: true,
  draw: true,
  fled: true,
  enemy_fled: true,
};

function formatAreaSlotKey(areaKey: string, encounterKind: EncounterTrackKind): string {
  return `${areaKey}:${encounterKind}:0`;
}

function appendSpeciesHistory(
  history: TrackedSpeciesStep[],
  speciesId: number,
  speciesName: string,
): void {
  if (speciesId <= 0) return;
  const last = history.at(-1);
  if (last && last.speciesId === speciesId) return;
  history.push({ speciesId, speciesName });
}

function removeFromList(list: string[], value: string): boolean {
  const idx = list.indexOf(value);
  if (idx < 0) return false;
  list.splice(idx, 1);
  return true;
}

export interface ProjectAttemptOptions {
  readonly rules?: Partial<RunRules> | null;
  readonly getRulesAtEvent?: (event: AttemptEventRecord) => RunRules | null;
  readonly liveRules?: RunRules | null;
  readonly liveState?: LiveGameState | null;
  readonly debugIgnoredInstanceKeys?: ReadonlySet<string> | null;
  readonly resolveAreaName?: (areaKey: string) => string | null;
  readonly areaKeyNamespace?: string | null;
  readonly isTrackableLocationId?: (locationId: number) => boolean;
  readonly knownAreas?: readonly AreaChoice[];
  readonly getExternalDupesState?: (event: AttemptEventRecord) => DupesExclusionState | null;
  readonly liveExternalDupesState?: DupesExclusionState | null;
}

export function resolveLocalEffectiveRules(
  initialRules: Partial<RunRules> | null | undefined,
  events: readonly AttemptEventRecord[],
): RunRules {
  let active = normalizeRunRules(initialRules ?? DEFAULT_RUN_RULES);
  let lastRetroSeq = -1;
  for (const ev of events) {
    if (
      ev.payload.type === "player_correction" &&
      ev.payload.action === "set_rules" &&
      ev.payload.applyMode === "retroactive"
    ) {
      active = normalizeRunRules(ev.payload.rules);
      lastRetroSeq = ev.seq;
    }
  }
  for (const ev of events) {
    if (
      ev.payload.type === "player_correction" &&
      ev.payload.action === "set_rules" &&
      ev.payload.applyMode === "from_now" &&
      ev.seq > lastRetroSeq
    ) {
      active = normalizeRunRules(ev.payload.rules);
    }
  }
  return active;
}

export function computeDupesStateFromTrackerView(view: AttemptTrackerView): DupesExclusionState {
  if (view.lockedBranchKeys !== undefined && view.occupiedSharedBaseRoots !== undefined) {
    return {
      excludedFamilyRoots: new Set(view.excludedFamilyRootIds),
      lockedBranchKeys: new Set(view.lockedBranchKeys),
      occupiedSharedBaseRoots: new Set(view.occupiedSharedBaseRoots),
    };
  }
  const excludedFamilyRoots = new Set<number>(view.excludedFamilyRootIds);
  const lockedBranchKeys = new Set<number>();
  const occupiedSharedBaseRoots = new Set<number>();

  for (const mon of view.pokemon) {
    if (mon.status === "ignored") continue;
    for (const step of mon.speciesHistory) {
      if (step.speciesId > 0) {
        excludedFamilyRoots.add(getSpeciesFamilyRoot(step.speciesId));
        const stepInfo = getEvolutionBranchInfo(step.speciesId);
        if (!stepInfo.isSharedBase && stepInfo.branchKey !== null) {
          lockedBranchKeys.add(stepInfo.branchKey);
        }
      }
    }
    if (mon.currentSpeciesId > 0) {
      excludedFamilyRoots.add(getSpeciesFamilyRoot(mon.currentSpeciesId));
      const curInfo = getEvolutionBranchInfo(mon.currentSpeciesId);
      if (curInfo.isSharedBase) {
        if (mon.status === "alive") {
          occupiedSharedBaseRoots.add(curInfo.familyRootId);
        }
      } else if (curInfo.branchKey !== null) {
        lockedBranchKeys.add(curInfo.branchKey);
      }
    }
  }

  return { excludedFamilyRoots, lockedBranchKeys, occupiedSharedBaseRoots };
}

export function projectAttemptState(
  attemptId: string,
  events: readonly AttemptEventRecord[],
  options: ProjectAttemptOptions = {},
): AttemptTrackerView {
  const {
    rules: initialRulesInput,
    getRulesAtEvent,
    liveRules = null,
    liveState = null,
    resolveAreaName,
    areaKeyNamespace = getAreaKeyNamespace(liveState?.profile),
    isTrackableLocationId: checkTrackableLocationId = (locId: number) =>
      isTrackableLocationId(locId, liveState?.profile),
    knownAreas = [],
    getExternalDupesState,
    liveExternalDupesState = null,
  } = options;
  const locKeyPrefix = areaKeyNamespace ? `${areaKeyNamespace}:loc:` : "loc:";

  let baselineRules = normalizeRunRules(initialRulesInput ?? DEFAULT_RUN_RULES);
  let lastRetroactiveRuleSeq = -1;
  if (!getRulesAtEvent) {
    for (const record of events) {
      if (
        record.payload.type === "player_correction" &&
        record.payload.action === "set_rules" &&
        record.payload.applyMode === "retroactive"
      ) {
        baselineRules = normalizeRunRules(record.payload.rules);
        lastRetroactiveRuleSeq = record.seq;
      }
    }
  }
  let activeRules: RunRules = baselineRules;

  let challengeStarted = false;
  let challengeStartManuallySet = false;
  let challengeStartTrigger: "pokeballs_obtained" | "manual" | null = null;
  let challengeStartedAtSeq: number | null = null;
  let e4ItemsUsed = 0;
  let badgesReached: number | null = null;

  const pokemonById = new Map<string, MutablePokemon>();
  const pokemonOrder: MutablePokemon[] = [];
  const slotsByKey = new Map<string, MutableAreaSlot>();
  const slotOrder: MutableAreaSlot[] = [];
  const knownAreaNames = new Map<string, string>();
  const claimedEncounterEventIds = new Set<string>();
  const pendingCapturesByEventId = new Map<string, PendingCaptureRecord>();
  const wipes: WipeEventView[] = [];
  const excludedFamilies = new Set<number>();
  const lockedBranchKeys = new Set<number>();
  const occupiedSharedBaseRoots = new Set<number>();

  const getLocalDupesState = (): DupesExclusionState => ({
    excludedFamilyRoots: excludedFamilies,
    lockedBranchKeys,
    occupiedSharedBaseRoots,
  });

  const getMergedDupesStateForEvent = (record: AttemptEventRecord): DupesExclusionState =>
    mergeDupesExclusionStates(getLocalDupesState(), getExternalDupesState?.(record) ?? null);

  const rememberAreaName = (areaKey: string | null, areaName: string | null): void => {
    if (areaKey && areaName && areaName.trim().length > 0) {
      knownAreaNames.set(areaKey, areaName);
    }
  };

  const lookupAreaName = (areaKey: string, fallback: string | null = null): string => {
    if (fallback && fallback.trim().length > 0) return fallback;
    const remembered = knownAreaNames.get(areaKey);
    if (remembered) return remembered;
    const resolved = resolveAreaName?.(areaKey);
    if (resolved && resolved.trim().length > 0) return resolved;
    return areaKey;
  };

  const addSpeciesToDupes = (speciesId: number, alive: boolean): void => {
    if (speciesId <= 0) return;
    excludedFamilies.add(getSpeciesFamilyRoot(speciesId));
    const info = getEvolutionBranchInfo(speciesId);
    if (info.isSharedBase) {
      if (alive) {
        occupiedSharedBaseRoots.add(info.familyRootId);
      }
    } else if (info.branchKey !== null) {
      lockedBranchKeys.add(info.branchKey);
    }
  };

  const getLocalDupesStateExcluding = (excludePokemonId: string): DupesExclusionState => {
    const excl = new Set<number>();
    const locked = new Set<number>();
    const occupied = new Set<number>();
    for (const other of pokemonOrder) {
      if (other.status === "ignored" || other.pokemonId === excludePokemonId) continue;
      for (const step of other.speciesHistory) {
        if (step.speciesId > 0) {
          excl.add(getSpeciesFamilyRoot(step.speciesId));
          const stepInfo = getEvolutionBranchInfo(step.speciesId);
          if (!stepInfo.isSharedBase && stepInfo.branchKey !== null) {
            locked.add(stepInfo.branchKey);
          }
        }
      }
      if (other.currentSpeciesId > 0) {
        excl.add(getSpeciesFamilyRoot(other.currentSpeciesId));
        const curInfo = getEvolutionBranchInfo(other.currentSpeciesId);
        if (curInfo.isSharedBase) {
          if (other.status === "alive") {
            occupied.add(curInfo.familyRootId);
          }
        } else if (curInfo.branchKey !== null) {
          locked.add(curInfo.branchKey);
        }
      }
    }
    for (const slot of slotOrder) {
      if (slot.status === "ignored") continue;
      if (
        slot.failedEncounter &&
        slot.failedExcludesSpecies &&
        slot.failedEncounter.speciesId > 0
      ) {
        excl.add(slot.failedEncounter.familyRootId);
        const info = getEvolutionBranchInfo(slot.failedEncounter.speciesId);
        if (!info.isSharedBase && info.branchKey !== null) {
          locked.add(info.branchKey);
        }
      }
    }
    return {
      excludedFamilyRoots: excl,
      lockedBranchKeys: locked,
      occupiedSharedBaseRoots: occupied,
    };
  };

  const recordSlotDupeAttempt = (slot: MutableAreaSlot, entry: DupeRerollView): void => {
    if (slot.rerolls.some((r) => r.eventId === entry.eventId)) return;
    slot.rerolls.push(entry);
    slot.updatedAtMs = Math.max(slot.updatedAtMs, entry.atMs);
    if (
      slot.status === "open" &&
      activeRules.maxEncounterAttempts !== null &&
      slot.rerolls.length >= activeRules.maxEncounterAttempts
    ) {
      slot.status = "failed";
      slot.failedEncounter = { ...entry };
      slot.failedExcludesSpecies = activeRules.failedEncounterExcludesSpecies;
      if (slot.failedExcludesSpecies) {
        rebuildExcludedFamilies();
      }
    }
  };

  const rebuildExcludedFamilies = (): void => {
    excludedFamilies.clear();
    lockedBranchKeys.clear();
    occupiedSharedBaseRoots.clear();
    for (const mon of pokemonOrder) {
      if (mon.status === "ignored") continue;
      for (const step of mon.speciesHistory) {
        if (step.speciesId > 0) {
          excludedFamilies.add(getSpeciesFamilyRoot(step.speciesId));
          const stepInfo = getEvolutionBranchInfo(step.speciesId);
          if (!stepInfo.isSharedBase && stepInfo.branchKey !== null) {
            lockedBranchKeys.add(stepInfo.branchKey);
          }
        }
      }
      addSpeciesToDupes(mon.currentSpeciesId, mon.status === "alive");
    }
    for (const slot of slotOrder) {
      if (slot.status === "ignored") continue;
      if (
        slot.failedEncounter &&
        slot.failedExcludesSpecies &&
        slot.failedEncounter.speciesId > 0
      ) {
        excludedFamilies.add(slot.failedEncounter.familyRootId);
        const info = getEvolutionBranchInfo(slot.failedEncounter.speciesId);
        if (!info.isSharedBase && info.branchKey !== null) {
          lockedBranchKeys.add(info.branchKey);
        }
      }
    }
    for (const pending of pendingCapturesByEventId.values()) {
      const slot = pending.slotKey ? slotsByKey.get(pending.slotKey) : undefined;
      if (slot?.status === "ignored") continue;
      addSpeciesToDupes(pending.speciesId, true);
    }
  };

  const ensureAreaSlot = (
    areaKey: string,
    areaName: string | null,
    encounterKind: EncounterTrackKind,
    atMs: number,
  ): MutableAreaSlot => {
    rememberAreaName(areaKey, areaName);
    const slotKey = formatAreaSlotKey(areaKey, encounterKind);
    const existing = slotsByKey.get(slotKey);
    if (existing) {
      if (areaName && areaName.trim().length > 0 && existing.areaName === existing.areaKey) {
        existing.areaName = areaName;
      }
      existing.updatedAtMs = Math.max(existing.updatedAtMs, atMs);
      return existing;
    }
    const created: MutableAreaSlot = {
      slotKey,
      areaKey,
      areaName: lookupAreaName(areaKey, areaName),
      encounterKind,
      status: "open",
      primaryPokemonId: null,
      alternativePokemonIds: [],
      extraPokemonIds: [],
      failedEncounter: null,
      failedExcludesSpecies: false,
      rerolls: [],
      overridden: false,
      overrideReason: null,
      pendingPrimaryEventId: null,
      firstSeenAtMs: atMs,
      updatedAtMs: atMs,
    };
    slotsByKey.set(slotKey, created);
    slotOrder.push(created);
    return created;
  };

  const detachPokemonFromSlots = (pokemonId: string, skipSlotKey?: string): void => {
    for (let i = slotOrder.length - 1; i >= 0; i--) {
      const slot = slotOrder[i];
      if (!slot || (skipSlotKey && slot.slotKey === skipSlotKey)) continue;
      removeFromList(slot.alternativePokemonIds, pokemonId);
      removeFromList(slot.extraPokemonIds, pokemonId);
      if (slot.primaryPokemonId === pokemonId) {
        slot.primaryPokemonId = null;
        const promotedId = slot.extraPokemonIds.shift() ?? null;
        if (promotedId) {
          slot.primaryPokemonId = promotedId;
          const promotedMon = pokemonById.get(promotedId);
          if (promotedMon) {
            promotedMon.extraCaptureWarning = false;
            promotedMon.assignedSlot = {
              slotKey: slot.slotKey,
              areaKey: slot.areaKey,
              areaName: slot.areaName,
              slotKind: slot.encounterKind,
              isAlternative: false,
            };
          }
        } else if (
          !slot.overridden &&
          slot.failedEncounter === null &&
          slot.pendingPrimaryEventId === null
        ) {
          slot.status = "open";
        }
      }
      if (
        !slot.overridden &&
        slot.status === "open" &&
        slot.primaryPokemonId === null &&
        slot.alternativePokemonIds.length === 0 &&
        slot.extraPokemonIds.length === 0 &&
        slot.failedEncounter === null &&
        slot.rerolls.length === 0 &&
        slot.pendingPrimaryEventId === null
      ) {
        slotsByKey.delete(slot.slotKey);
        slotOrder.splice(i, 1);
      }
    }
  };

  const decideCaptureRole = (
    slot: MutableAreaSlot,
    isShiny: boolean,
    isDuplicate: boolean,
    shinyClause: ShinyClause,
  ): PendingCaptureRole => {
    if (isShiny && shinyClause === "joker") {
      return "shiny_joker";
    }
    if (isShiny && shinyClause === "route_alternative") {
      return slot.status === "open" &&
        slot.primaryPokemonId === null &&
        slot.pendingPrimaryEventId === null
        ? "primary"
        : "alternative";
    }
    if (
      slot.status === "open" &&
      slot.primaryPokemonId === null &&
      slot.pendingPrimaryEventId === null
    ) {
      return isDuplicate ? "duplicate_extra" : "primary";
    }
    return "extra";
  };

  const assignShinyJoker = (
    mon: MutablePokemon,
    areaKey: string | null,
    areaName: string | null,
  ): void => {
    mon.assignedSlot = {
      slotKey: `shiny:joker:${mon.pokemonId}`,
      areaKey: areaKey ?? "shiny",
      areaName: areaName ?? "Shiny Joker",
      slotKind: "shiny_standalone",
      isAlternative: false,
    };
  };

  const applyResolvedCaptureRole = (
    mon: MutablePokemon,
    slot: MutableAreaSlot | null,
    role: PendingCaptureRole,
    wasDuplicate: boolean,
    fallbackAreaKey: string | null = null,
    fallbackAreaName: string | null = null,
    attemptEventId: string | null = null,
  ): void => {
    if (role === "shiny_joker") {
      assignShinyJoker(mon, slot?.areaKey ?? fallbackAreaKey, slot?.areaName ?? fallbackAreaName);
      return;
    }
    if (role === "unresolved" || !slot) {
      mon.assignedSlot = null;
      mon.unresolved = true;
      if (wasDuplicate && !(mon.isShiny && activeRules.shinyClause !== "off")) {
        mon.duplicateCaptureWarning = true;
      }
      return;
    }
    if (role === "primary") {
      slot.primaryPokemonId = mon.pokemonId;
      slot.status = "caught";
      mon.assignedSlot = {
        slotKey: slot.slotKey,
        areaKey: slot.areaKey,
        areaName: slot.areaName,
        slotKind: slot.encounterKind,
        isAlternative: false,
      };
      return;
    }
    if (role === "alternative") {
      if (!slot.alternativePokemonIds.includes(mon.pokemonId)) {
        slot.alternativePokemonIds.push(mon.pokemonId);
      }
      mon.assignedSlot = {
        slotKey: slot.slotKey,
        areaKey: slot.areaKey,
        areaName: slot.areaName,
        slotKind: slot.encounterKind,
        isAlternative: true,
      };
      return;
    }
    if (role === "duplicate_extra") {
      // A caught duplicate does not claim the route, but still spends an encounter attempt.
      if (!slot.extraPokemonIds.includes(mon.pokemonId)) {
        slot.extraPokemonIds.push(mon.pokemonId);
      }
      mon.duplicateCaptureWarning = true;
      mon.assignedSlot = {
        slotKey: slot.slotKey,
        areaKey: slot.areaKey,
        areaName: slot.areaName,
        slotKind: slot.encounterKind,
        isAlternative: false,
      };
      recordSlotDupeAttempt(slot, {
        eventId: attemptEventId ?? mon.pokemonId,
        speciesId: mon.obtainedSpeciesId,
        speciesName: mon.obtainedSpeciesName,
        familyRootId: getSpeciesFamilyRoot(mon.obtainedSpeciesId),
        level: 0,
        isShiny: mon.isShiny,
        outcome: "captured",
        atMs: mon.obtainedAtMs,
      });
      return;
    }
    if (!slot.extraPokemonIds.includes(mon.pokemonId)) {
      slot.extraPokemonIds.push(mon.pokemonId);
    }
    mon.extraCaptureWarning = true;
    if (wasDuplicate && !(mon.isShiny && activeRules.shinyClause !== "off")) {
      mon.duplicateCaptureWarning = true;
    }
    mon.assignedSlot = {
      slotKey: slot.slotKey,
      areaKey: slot.areaKey,
      areaName: slot.areaName,
      slotKind: slot.encounterKind,
      isAlternative: false,
    };
  };

  const attachPokemonToAreaSlot = (
    mon: MutablePokemon,
    slot: MutableAreaSlot,
    linkedEncounterEventId: string | null,
    isManualClassification: boolean,
    mergedDupes: DupesExclusionState | null,
  ): void => {
    const pending = linkedEncounterEventId
      ? pendingCapturesByEventId.get(linkedEncounterEventId)
      : undefined;

    if (pending) {
      pendingCapturesByEventId.delete(pending.eventId);
      if (slot.pendingPrimaryEventId === pending.eventId) {
        slot.pendingPrimaryEventId = null;
      }
      applyResolvedCaptureRole(
        mon,
        slot,
        pending.role,
        pending.wasDuplicate,
        pending.areaKey,
        pending.areaName,
        pending.eventId,
      );
      return;
    }

    if (isManualClassification) {
      if (slot.primaryPokemonId === mon.pokemonId) {
        slot.status = "caught";
        mon.extraCaptureWarning = false;
        mon.assignedSlot = {
          slotKey: slot.slotKey,
          areaKey: slot.areaKey,
          areaName: slot.areaName,
          slotKind: slot.encounterKind,
          isAlternative: false,
        };
        return;
      }
      if (slot.primaryPokemonId === null && slot.status !== "ignored") {
        slot.primaryPokemonId = mon.pokemonId;
        slot.status = "caught";
        slot.failedEncounter = null;
        slot.failedExcludesSpecies = false;
        slot.pendingPrimaryEventId = null;
        mon.extraCaptureWarning = false;
        mon.assignedSlot = {
          slotKey: slot.slotKey,
          areaKey: slot.areaKey,
          areaName: slot.areaName,
          slotKind: slot.encounterKind,
          isAlternative: false,
        };
        return;
      }
      const manualRole: PendingCaptureRole =
        mon.isShiny && activeRules.shinyClause === "route_alternative" ? "alternative" : "extra";
      applyResolvedCaptureRole(mon, slot, manualRole, false);
      return;
    }

    const shinyProtectsFromDupes = mon.isShiny && activeRules.shinyClause !== "off";
    const specialExempt = activeRules.exemptSpecialFromDupes && slot.encounterKind === "static";
    const isDuplicate =
      !shinyProtectsFromDupes &&
      !specialExempt &&
      isSpeciesExcludedByDupes(
        mon.currentSpeciesId,
        activeRules.dupesMode,
        mergedDupes ?? getLocalDupesState(),
      );
    const role = decideCaptureRole(slot, mon.isShiny, isDuplicate, activeRules.shinyClause);
    applyResolvedCaptureRole(mon, slot, role, isDuplicate, null, null, linkedEncounterEventId);
  };

  for (const record of events) {
    if (getRulesAtEvent) {
      const resolvedRule = getRulesAtEvent(record);
      if (resolvedRule) {
        activeRules = resolvedRule;
      }
    }
    const { payload } = record;
    switch (payload.type) {
      case "challenge_started": {
        rememberAreaName(payload.areaKey, payload.areaName);
        if (!challengeStarted && !challengeStartManuallySet) {
          challengeStarted = true;
          challengeStartTrigger = payload.trigger;
          challengeStartedAtSeq = record.seq;
        }
        break;
      }

      case "pokemon_obtained": {
        rememberAreaName(payload.areaKey, payload.areaName);
        const eventLocPrefix = payload.areaKey?.match(/^([a-z0-9_]+:)?loc:/)?.[0] ?? locKeyPrefix;
        if (
          isTrackableLocationIdForPrefix(
            payload.metLocationId,
            eventLocPrefix,
            checkTrackableLocationId,
          )
        ) {
          rememberAreaName(`${eventLocPrefix}${payload.metLocationId}`, payload.metLocationName);
        }
        if (
          isTrackableLocationIdForPrefix(
            payload.eggLocationId,
            eventLocPrefix,
            checkTrackableLocationId,
          )
        ) {
          rememberAreaName(`${eventLocPrefix}${payload.eggLocationId}`, payload.eggLocationName);
        }
        if (pokemonById.has(payload.pokemonId)) {
          break;
        }

        const speciesHistory: TrackedSpeciesStep[] = [];
        appendSpeciesHistory(speciesHistory, payload.speciesId, payload.speciesName);

        let initialAreaKey = payload.areaKey;
        let initialAreaName = payload.areaKey
          ? lookupAreaName(payload.areaKey, payload.areaName)
          : null;
        if (payload.originKind === "unclassified") {
          if (
            payload.isEgg &&
            isTrackableLocationIdForPrefix(
              payload.eggLocationId,
              eventLocPrefix,
              checkTrackableLocationId,
            )
          ) {
            initialAreaKey = `${eventLocPrefix}${payload.eggLocationId}`;
            initialAreaName = lookupAreaName(initialAreaKey, payload.eggLocationName);
          } else if (
            !payload.isEgg &&
            isTrackableLocationIdForPrefix(
              payload.metLocationId,
              eventLocPrefix,
              checkTrackableLocationId,
            )
          ) {
            initialAreaKey = `${eventLocPrefix}${payload.metLocationId}`;
            initialAreaName = lookupAreaName(initialAreaKey, payload.metLocationName);
          }
        }

        const mon: MutablePokemon = {
          pokemonId: payload.pokemonId,
          identityKey: payload.identityKey,
          instanceKey: payload.instanceKey,
          obtainedSpeciesId: payload.speciesId,
          obtainedSpeciesName: payload.speciesName,
          currentSpeciesId: payload.speciesId,
          currentSpeciesName: payload.speciesName,
          speciesHistory,
          nickname: payload.nickname,
          displayName: payload.displayName,
          isShiny: payload.isShiny,
          isEgg: payload.isEgg,
          originKind: payload.originKind,
          areaKey: initialAreaKey,
          areaName: initialAreaName,
          metLocationId: payload.metLocationId,
          metLocationName: payload.metLocationName,
          eggLocationId: payload.eggLocationId,
          eggLocationName: payload.eggLocationName,
          sourcePokemonId: payload.sourcePokemonId,
          sourceSpeciesId: payload.sourceSpeciesId,
          status: "alive",
          unresolved: false,
          assignedSlot: null,
          death: null,
          preChallengeFaints: 0,
          overridden: false,
          duplicateCaptureWarning: false,
          duplicateBranchWarning: false,
          extraCaptureWarning: false,
          obtainedAtMs: record.createdAtMs,
        };

        if (payload.linkedEncounterEventId) {
          claimedEncounterEventIds.add(payload.linkedEncounterEventId);
        }

        const captureEncounterKind = ORIGIN_TO_ENCOUNTER_KIND[payload.originKind];
        const pendingCapture = payload.linkedEncounterEventId
          ? pendingCapturesByEventId.get(payload.linkedEncounterEventId)
          : undefined;

        if (payload.originKind === "starter") {
          mon.assignedSlot = {
            slotKey: "starter:starter:0",
            areaKey: "starter",
            areaName: "Starter",
            slotKind: "starter",
            isAlternative: false,
          };
        } else if (payload.originKind === "shedinja_split") {
          const parent = payload.sourcePokemonId
            ? pokemonById.get(payload.sourcePokemonId)
            : undefined;
          if (parent?.assignedSlot) {
            mon.assignedSlot = {
              ...parent.assignedSlot,
              isAlternative: true,
            };
            const parentAreaSlot = slotsByKey.get(parent.assignedSlot.slotKey);
            if (parentAreaSlot && !parentAreaSlot.alternativePokemonIds.includes(mon.pokemonId)) {
              parentAreaSlot.alternativePokemonIds.push(mon.pokemonId);
              parentAreaSlot.updatedAtMs = Math.max(parentAreaSlot.updatedAtMs, record.createdAtMs);
            }
          } else {
            mon.unresolved = true;
          }
        } else if (pendingCapture?.role === "shiny_joker") {
          pendingCapturesByEventId.delete(pendingCapture.eventId);
          assignShinyJoker(mon, pendingCapture.areaKey, pendingCapture.areaName);
        } else if (
          captureEncounterKind &&
          payload.areaKey &&
          mon.isShiny &&
          activeRules.shinyClause === "joker" &&
          !pendingCapture
        ) {
          assignShinyJoker(mon, payload.areaKey, lookupAreaName(payload.areaKey, payload.areaName));
        } else if (captureEncounterKind && payload.areaKey) {
          const slot = ensureAreaSlot(
            payload.areaKey,
            payload.areaName,
            captureEncounterKind,
            record.createdAtMs,
          );
          const mergedDupes = getMergedDupesStateForEvent(record);
          attachPokemonToAreaSlot(mon, slot, payload.linkedEncounterEventId, false, mergedDupes);
        } else {
          mon.unresolved = true;
        }

        pokemonById.set(mon.pokemonId, mon);
        pokemonOrder.push(mon);
        addSpeciesToDupes(mon.currentSpeciesId, mon.status === "alive");
        break;
      }

      case "pokemon_updated": {
        rememberAreaName(payload.areaKey, payload.areaName);
        const mon = pokemonById.get(payload.pokemonId);
        if (!mon) break;
        if (payload.newInstanceKey) {
          mon.instanceKey = payload.newInstanceKey;
        }
        mon.currentSpeciesId = payload.toSpeciesId;
        mon.currentSpeciesName = payload.toSpeciesName;
        mon.nickname = payload.nickname;
        mon.displayName = payload.displayName;
        mon.metLocationId = payload.metLocationId;
        mon.metLocationName = payload.metLocationName;
        if (checkTrackableLocationId(payload.metLocationId)) {
          rememberAreaName(`${locKeyPrefix}${payload.metLocationId}`, payload.metLocationName);
        }
        if (payload.change === "hatched") {
          mon.isEgg = false;
        }
        appendSpeciesHistory(mon.speciesHistory, payload.toSpeciesId, payload.toSpeciesName);
        if (
          payload.change === "evolved" &&
          mon.status !== "ignored" &&
          activeRules.dupesMode === "branch"
        ) {
          const fromInfo = getEvolutionBranchInfo(payload.fromSpeciesId);
          const evoInfo = getEvolutionBranchInfo(payload.toSpeciesId);
          if (
            evoInfo.isBranched &&
            !evoInfo.isSharedBase &&
            evoInfo.branchKey !== null &&
            fromInfo.branchKey !== evoInfo.branchKey
          ) {
            const mergedDupes = getMergedDupesStateForEvent(record);
            if (mergedDupes.lockedBranchKeys.has(evoInfo.branchKey)) {
              mon.duplicateBranchWarning = true;
            }
          }
        }
        rebuildExcludedFamilies();
        break;
      }

      case "encounter_resolved": {
        rememberAreaName(payload.areaKey, payload.areaName);
        const familyRootId = getSpeciesFamilyRoot(payload.speciesId);

        if (payload.outcome === "captured") {
          if (claimedEncounterEventIds.has(record.id)) {
            const existingSlot = slotsByKey.get(
              formatAreaSlotKey(payload.areaKey, payload.encounterKind),
            );
            if (existingSlot) {
              existingSlot.updatedAtMs = Math.max(existingSlot.updatedAtMs, record.createdAtMs);
            }
            break;
          }
          if (payload.isShiny && activeRules.shinyClause === "joker") {
            pendingCapturesByEventId.set(record.id, {
              eventId: record.id,
              slotKey: null,
              areaKey: payload.areaKey,
              areaName: lookupAreaName(payload.areaKey, payload.areaName),
              speciesId: payload.speciesId,
              familyRootId: familyRootId > 0 ? familyRootId : null,
              isShiny: true,
              wasDuplicate: false,
              role: "shiny_joker",
            });
            addSpeciesToDupes(payload.speciesId, true);
            break;
          }
          // Delayed PC capture (6/6 party): snapshot disposition at battle resolution time.
          const slot = ensureAreaSlot(
            payload.areaKey,
            payload.areaName,
            payload.encounterKind,
            record.createdAtMs,
          );
          const mergedDupes = getMergedDupesStateForEvent(record);
          const shinyProtects = payload.isShiny && activeRules.shinyClause !== "off";
          const specialExempt =
            activeRules.exemptSpecialFromDupes && payload.encounterKind === "static";
          const wasDuplicate =
            !shinyProtects &&
            !specialExempt &&
            isSpeciesExcludedByDupes(payload.speciesId, activeRules.dupesMode, mergedDupes);
          const role = decideCaptureRole(
            slot,
            payload.isShiny,
            wasDuplicate,
            activeRules.shinyClause,
          );
          pendingCapturesByEventId.set(record.id, {
            eventId: record.id,
            slotKey: slot.slotKey,
            areaKey: slot.areaKey,
            areaName: slot.areaName,
            speciesId: payload.speciesId,
            familyRootId: familyRootId > 0 ? familyRootId : null,
            isShiny: payload.isShiny,
            wasDuplicate,
            role,
          });
          if (role === "primary") {
            slot.status = "caught";
            slot.pendingPrimaryEventId = record.id;
          } else if (role === "duplicate_extra") {
            recordSlotDupeAttempt(slot, {
              eventId: record.id,
              speciesId: payload.speciesId,
              speciesName: payload.speciesName,
              familyRootId,
              level: payload.level,
              isShiny: payload.isShiny,
              outcome: "captured",
              atMs: record.createdAtMs,
            });
          }
          addSpeciesToDupes(payload.speciesId, true);
          break;
        }

        // Ignore unconfirmed outcomes (`in_progress`, `unknown`) and pre-challenge non-captures.
        if (!CONFIRMED_NON_CAPTURE_OUTCOMES[payload.outcome] || !challengeStarted) {
          break;
        }

        const slot = ensureAreaSlot(
          payload.areaKey,
          payload.areaName,
          payload.encounterKind,
          record.createdAtMs,
        );

        // Ordinary grinding on an already-closed slot never modifies slot state or dupes exclusions.
        if (slot.status !== "open") {
          break;
        }

        const mergedDupes = getMergedDupesStateForEvent(record);
        const specialExempt =
          activeRules.exemptSpecialFromDupes && payload.encounterKind === "static";
        const isDuplicate =
          !specialExempt &&
          isSpeciesExcludedByDupes(payload.speciesId, activeRules.dupesMode, mergedDupes);

        if (isDuplicate) {
          recordSlotDupeAttempt(slot, {
            eventId: record.id,
            speciesId: payload.speciesId,
            speciesName: payload.speciesName,
            familyRootId,
            level: payload.level,
            isShiny: payload.isShiny,
            outcome: payload.outcome,
            atMs: record.createdAtMs,
          });
          break;
        }

        slot.status = "failed";
        slot.failedEncounter = {
          eventId: record.id,
          speciesId: payload.speciesId,
          speciesName: payload.speciesName,
          familyRootId,
          level: payload.level,
          isShiny: payload.isShiny,
          outcome: payload.outcome,
          atMs: record.createdAtMs,
        };
        slot.failedExcludesSpecies = activeRules.failedEncounterExcludesSpecies;
        slot.updatedAtMs = Math.max(slot.updatedAtMs, record.createdAtMs);
        if (slot.failedExcludesSpecies) {
          rebuildExcludedFamilies();
        }
        break;
      }

      case "pokemon_fainted": {
        rememberAreaName(payload.areaKey, payload.areaName);
        const mon = pokemonById.get(payload.pokemonId);
        if (!mon || mon.status === "ignored") break;

        if (!challengeStarted) {
          mon.preChallengeFaints += 1;
          break;
        }

        if (mon.status === "alive") {
          mon.status = "dead";
          mon.death = {
            eventId: record.id,
            atMs: record.createdAtMs,
            level: payload.level,
            areaKey: payload.areaKey,
            areaName: payload.areaKey ? lookupAreaName(payload.areaKey, payload.areaName) : null,
            inBattle: payload.inBattle,
            battleKind: payload.battleKind,
            opponentSpeciesId: payload.opponentSpeciesId,
            opponentSpeciesName: payload.opponentSpeciesName,
            manual: false,
            reason: null,
          };
          rebuildExcludedFamilies();
        }
        break;
      }

      case "party_wipe_detected": {
        rememberAreaName(payload.areaKey, payload.areaName);
        if (challengeStarted) {
          e4ItemsUsed = 0;
        }
        wipes.push({
          eventId: record.id,
          atMs: record.createdAtMs,
          areaKey: payload.areaKey,
          areaName: payload.areaKey ? lookupAreaName(payload.areaKey, payload.areaName) : null,
          inBattle: payload.inBattle,
          battleKind: payload.battleKind,
          faintedPokemonIds: payload.faintedPokemonIds,
          enforced: challengeStarted,
        });
        break;
      }

      case "e4_item_used": {
        rememberAreaName(payload.areaKey, payload.areaName);
        e4ItemsUsed += payload.count;
        break;
      }

      case "badges_updated": {
        rememberAreaName(payload.areaKey, payload.areaName);
        badgesReached =
          badgesReached === null ? payload.badgeCount : Math.max(badgesReached, payload.badgeCount);
        break;
      }

      case "player_correction": {
        switch (payload.action) {
          case "set_challenge_started": {
            challengeStarted = payload.started;
            challengeStartManuallySet = true;
            challengeStartTrigger = "manual";
            challengeStartedAtSeq = payload.started ? record.seq : null;
            break;
          }

          case "revive_pokemon": {
            const mon = pokemonById.get(payload.pokemonId);
            if (!mon) break;
            if (mon.status === "dead") {
              mon.status = "alive";
            }
            mon.death = null;
            mon.overridden = true;
            rebuildExcludedFamilies();
            break;
          }

          case "mark_pokemon_dead": {
            const mon = pokemonById.get(payload.pokemonId);
            if (!mon) break;
            mon.death = {
              eventId: record.id,
              atMs: record.createdAtMs,
              level: null,
              areaKey: mon.areaKey,
              areaName: mon.areaName,
              inBattle: false,
              battleKind: null,
              opponentSpeciesId: null,
              opponentSpeciesName: null,
              manual: true,
              reason: payload.reason,
            };
            // Preserve an explicit ignore classification until the player un-ignores the Pokémon.
            if (mon.status !== "ignored") {
              mon.status = "dead";
            }
            mon.overridden = true;
            rebuildExcludedFamilies();
            break;
          }

          case "classify_pokemon": {
            rememberAreaName(payload.areaKey, payload.areaName);
            const mon = pokemonById.get(payload.pokemonId);
            if (!mon) break;

            const targetAreaKey = payload.areaKey ?? mon.areaKey;
            const targetAreaName = targetAreaKey
              ? lookupAreaName(targetAreaKey, payload.areaName ?? mon.areaName)
              : (payload.areaName ?? mon.areaName);
            const samePrimarySlotKey =
              !payload.ignore &&
              (payload.slotKind === "wild" || payload.slotKind === "static") &&
              mon.assignedSlot &&
              mon.assignedSlot.slotKey ===
                formatAreaSlotKey(targetAreaKey ?? "unknown", payload.slotKind) &&
              slotsByKey.get(mon.assignedSlot.slotKey)?.primaryPokemonId === mon.pokemonId
                ? mon.assignedSlot.slotKey
                : undefined;

            detachPokemonFromSlots(mon.pokemonId, samePrimarySlotKey);
            mon.unresolved = false;
            mon.overridden = true;
            mon.extraCaptureWarning = false;
            mon.duplicateCaptureWarning = false;
            mon.duplicateBranchWarning = false;

            if (payload.ignore) {
              mon.status = "ignored";
              mon.assignedSlot = null;
              rebuildExcludedFamilies();
              break;
            }

            if (mon.status === "ignored") {
              mon.status = mon.death ? "dead" : "alive";
            }

            if (targetAreaKey) {
              mon.areaKey = targetAreaKey;
              mon.areaName = targetAreaName;
            }

            const kind: SlotKind = payload.slotKind;
            if (kind === "starter") {
              mon.assignedSlot = {
                slotKey: "starter:starter:0",
                areaKey: "starter",
                areaName: "Starter",
                slotKind: "starter",
                isAlternative: false,
              };
            } else if (kind === "shiny_standalone") {
              mon.assignedSlot = {
                slotKey: `shiny:${mon.pokemonId}`,
                areaKey: targetAreaKey ?? "shiny",
                areaName: targetAreaName ?? "Shiny",
                slotKind: "shiny_standalone",
                isAlternative: true,
              };
            } else if (kind === "wild" || kind === "static") {
              const effectiveAreaKey = targetAreaKey ?? "unknown";
              const slot = ensureAreaSlot(
                effectiveAreaKey,
                targetAreaName,
                kind,
                record.createdAtMs,
              );
              attachPokemonToAreaSlot(mon, slot, null, true, null);
            } else {
              const effectiveAreaKey = targetAreaKey ?? kind;
              if (
                !activeRules.exemptSpecialFromDupes &&
                !(mon.isShiny && activeRules.shinyClause !== "off")
              ) {
                const mergedWithoutMon = mergeDupesExclusionStates(
                  getLocalDupesStateExcluding(mon.pokemonId),
                  getExternalDupesState?.(record) ?? null,
                );
                if (
                  isSpeciesExcludedByDupes(
                    mon.currentSpeciesId,
                    activeRules.dupesMode,
                    mergedWithoutMon,
                  )
                ) {
                  mon.duplicateCaptureWarning = true;
                }
              }
              mon.assignedSlot = {
                slotKey: `${effectiveAreaKey}:${kind}:0`,
                areaKey: effectiveAreaKey,
                areaName: targetAreaName ?? effectiveAreaKey,
                slotKind: kind,
                isAlternative: false,
              };
            }
            rebuildExcludedFamilies();
            break;
          }

          case "override_area_slot": {
            const slot = ensureAreaSlot(
              payload.areaKey,
              null,
              payload.encounterKind,
              record.createdAtMs,
            );
            slot.status = payload.status;
            slot.overridden = true;
            slot.overrideReason = payload.reason;
            slot.updatedAtMs = Math.max(slot.updatedAtMs, record.createdAtMs);

            if (payload.status === "open") {
              slot.failedEncounter = null;
              slot.failedExcludesSpecies = false;
              slot.rerolls.length = 0;
              if (slot.pendingPrimaryEventId) {
                const pendingPrimary = pendingCapturesByEventId.get(slot.pendingPrimaryEventId);
                if (pendingPrimary) {
                  pendingPrimary.role = pendingPrimary.isShiny ? "alternative" : "unresolved";
                }
                slot.pendingPrimaryEventId = null;
              }
              if (slot.primaryPokemonId) {
                const prevPrimary = pokemonById.get(slot.primaryPokemonId);
                if (prevPrimary) {
                  prevPrimary.extraCaptureWarning = false;
                  if (prevPrimary.isShiny) {
                    if (!slot.alternativePokemonIds.includes(prevPrimary.pokemonId)) {
                      slot.alternativePokemonIds.push(prevPrimary.pokemonId);
                    }
                    prevPrimary.assignedSlot = {
                      slotKey: slot.slotKey,
                      areaKey: slot.areaKey,
                      areaName: slot.areaName,
                      slotKind: slot.encounterKind,
                      isAlternative: true,
                    };
                  } else {
                    prevPrimary.assignedSlot = null;
                    prevPrimary.unresolved = true;
                  }
                }
                slot.primaryPokemonId = null;
              }
            } else if (payload.status === "ignored") {
              slot.failedEncounter = null;
              slot.failedExcludesSpecies = false;
              if (slot.pendingPrimaryEventId) {
                const pendingPrimary = pendingCapturesByEventId.get(slot.pendingPrimaryEventId);
                if (pendingPrimary) {
                  pendingPrimary.role = "unresolved";
                }
                slot.pendingPrimaryEventId = null;
              }
            }
            rebuildExcludedFamilies();
            break;
          }

          case "set_rules": {
            if (
              !getRulesAtEvent &&
              payload.applyMode === "from_now" &&
              record.seq > lastRetroactiveRuleSeq
            ) {
              activeRules = normalizeRunRules(payload.rules);
            }
            break;
          }

          case "set_e4_items_used": {
            e4ItemsUsed = payload.count;
            break;
          }
        }
        break;
      }
    }
  }

  const finalRules: RunRules = liveRules ?? activeRules;
  rebuildExcludedFamilies();

  const liveConfirmed = liveState !== null && liveState.warning === null;
  const livePartyByInstance = new Map<string, LiveGameState["party"][number]>();
  const liveBoxByInstance = new Map<string, LiveGameState["boxedPokemon"][number]>();
  const liveHasFullPc = liveConfirmed && liveState.currentBox !== null;
  if (liveConfirmed) {
    for (const mon of liveState.party) {
      livePartyByInstance.set(mon.instanceKey, mon);
    }
    if (liveHasFullPc) {
      for (const mon of liveState.boxedPokemon) {
        liveBoxByInstance.set(mon.instanceKey, mon);
      }
    }
  }

  const warnings: TrackerWarning[] = [];
  const pokemonViews: TrackedPokemonView[] = pokemonOrder.map((mon) => {
    const liveParty = livePartyByInstance.get(mon.instanceKey);
    const liveBox = liveParty ? undefined : liveBoxByInstance.get(mon.instanceKey);

    let location: TrackedPokemonLocationKind = "unknown";
    let partySlot: number | null = null;
    let box: number | null = null;
    let boxName: string | null = null;
    let level: number | null = null;
    let hp: number | null = null;
    let maxHp: number | null = null;

    if (liveParty) {
      location = "party";
      partySlot = liveParty.slot;
      level = liveParty.level;
      hp = liveParty.hp;
      maxHp = liveParty.maxHp;
    } else if (liveBox) {
      location = "boxed";
      box = liveBox.box;
      boxName = liveBox.boxName;
    } else if (liveHasFullPc) {
      location = "missing";
    }

    const monWarnings: string[] = [];
    if (mon.status !== "ignored") {
      if (mon.status === "dead" && location === "party") {
        const msg = `${mon.displayName} is marked dead but is currently in your party.`;
        monWarnings.push(msg);
        warnings.push({ code: "dead_in_party", message: msg, pokemonId: mon.pokemonId });
      }
      if (mon.extraCaptureWarning && mon.assignedSlot) {
        const msg = `Extra capture on ${mon.assignedSlot.areaName} (${mon.assignedSlot.slotKind}).`;
        monWarnings.push(msg);
        warnings.push({
          code: "extra_area_capture",
          message: msg,
          pokemonId: mon.pokemonId,
          slotKey: mon.assignedSlot.slotKey,
        });
      }
      if (mon.duplicateCaptureWarning) {
        const msg = `${mon.displayName} belongs to an already-used species family.`;
        monWarnings.push(msg);
        warnings.push({ code: "duplicate_family_capture", message: msg, pokemonId: mon.pokemonId });
      }
      if (mon.duplicateBranchWarning) {
        const msg = `${mon.displayName} evolved into an already-claimed evolution branch (${mon.currentSpeciesName}).`;
        monWarnings.push(msg);
        warnings.push({
          code: "duplicate_branch_evolution",
          message: msg,
          pokemonId: mon.pokemonId,
        });
      }
      if (mon.unresolved) {
        const msg = `${mon.displayName} needs encounter classification.`;
        monWarnings.push(msg);
        warnings.push({ code: "unclassified_pokemon", message: msg, pokemonId: mon.pokemonId });
      }
    }

    return {
      pokemonId: mon.pokemonId,
      identityKey: mon.identityKey,
      instanceKey: mon.instanceKey,
      obtainedSpeciesId: mon.obtainedSpeciesId,
      obtainedSpeciesName: mon.obtainedSpeciesName,
      currentSpeciesId: mon.currentSpeciesId,
      currentSpeciesName: mon.currentSpeciesName,
      familyRootId: getSpeciesFamilyRoot(mon.currentSpeciesId),
      speciesHistory: [...mon.speciesHistory],
      nickname: mon.nickname,
      displayName: mon.displayName,
      isShiny: mon.isShiny,
      isEgg: mon.isEgg,
      originKind: mon.originKind,
      areaKey: mon.areaKey,
      areaName: mon.areaName,
      metLocationId: mon.metLocationId,
      metLocationName: mon.metLocationName,
      eggLocationId: mon.eggLocationId,
      eggLocationName: mon.eggLocationName,
      sourcePokemonId: mon.sourcePokemonId,
      sourceSpeciesId: mon.sourceSpeciesId,
      status: mon.status,
      unresolved: mon.unresolved,
      assignedSlot: mon.assignedSlot ? { ...mon.assignedSlot } : null,
      death: mon.death ? { ...mon.death } : null,
      preChallengeFaints: mon.preChallengeFaints,
      overridden: mon.overridden,
      location,
      partySlot,
      box,
      boxName,
      level,
      hp,
      maxHp,
      warnings: monWarnings,
      obtainedAtMs: mon.obtainedAtMs,
    };
  });

  const enforcedWipes = wipes.filter((w) => w.enforced);
  if (enforcedWipes.length > 0) {
    const latest = enforcedWipes.at(-1);
    if (latest) {
      warnings.push({
        code: "party_wipe",
        message: latest.areaName
          ? `Party wipe detected at ${latest.areaName}.`
          : "Party wipe detected.",
      });
    }
  }

  const fossilsClaimed = pokemonOrder.filter(
    (mon) => mon.status !== "ignored" && mon.assignedSlot?.slotKind === "fossil",
  ).length;
  if (finalRules.maxFossils !== null && fossilsClaimed > finalRules.maxFossils) {
    warnings.push({
      code: "fossil_limit_exceeded",
      message: `${fossilsClaimed} fossil Pokémon claimed (rule limit: ${finalRules.maxFossils}).`,
    });
  }

  const e4GauntletActive = liveConfirmed
    ? isE4GauntletActive(liveState.profile, liveState.trainer?.bossProgressMask)
    : false;
  if (
    finalRules.eliteFourOutOfBattleItemCap !== null &&
    e4ItemsUsed > finalRules.eliteFourOutOfBattleItemCap
  ) {
    warnings.push({
      code: "e4_item_cap_exceeded",
      message: `Elite Four between-battle healing items: ${e4ItemsUsed}/${finalRules.eliteFourOutOfBattleItemCap} used.`,
    });
  }

  if (liveConfirmed) {
    const trackedByInstance = new Map(pokemonViews.map((m) => [m.instanceKey, m]));
    const activePartyNonEgg = liveState.party.filter((p) => {
      if (p.isEgg) return false;
      if (options.debugIgnoredInstanceKeys?.has(p.instanceKey)) return false;
      const tracked = trackedByInstance.get(p.instanceKey);
      return !tracked || tracked.status !== "ignored";
    });

    if (finalRules.maxLegendariesInParty !== null) {
      const legendaries = activePartyNonEgg.filter((p) => isLegendaryOrMythical(p.speciesId));
      if (legendaries.length > finalRules.maxLegendariesInParty) {
        const names = legendaries.map((p) => p.displayName).join(", ");
        warnings.push({
          code: "legendary_limit_exceeded",
          message: `${legendaries.length} Legendary/Mythical Pokémon in party (${names}) — limit is ${finalRules.maxLegendariesInParty}.`,
        });
      }
    }

    if (finalRules.dupesMode !== "off") {
      const byConflictKey = new Map<number, string[]>();
      for (const p of activePartyNonEgg) {
        const tracked = trackedByInstance.get(p.instanceKey);
        if (tracked && tracked.status !== "alive") continue;
        const key = getPartySpeciesConflictKey(p.speciesId, finalRules.dupesMode);
        if (key === null) continue;
        const list = byConflictKey.get(key) ?? [];
        list.push(p.displayName);
        byConflictKey.set(key, list);
      }
      for (const names of byConflictKey.values()) {
        if (names.length >= 2) {
          warnings.push({
            code: "duplicate_species_in_party",
            message: `Duplicate species/line in active party: ${names.join(" & ")}.`,
          });
        }
      }
    }
  }

  const areaSlotViews: AreaSlotView[] = slotOrder.map((slot) => ({
    slotKey: slot.slotKey,
    areaKey: slot.areaKey,
    areaName: slot.areaName,
    encounterKind: slot.encounterKind,
    status: slot.status,
    primaryPokemonId: slot.primaryPokemonId,
    alternativePokemonIds: [...slot.alternativePokemonIds],
    extraPokemonIds: [...slot.extraPokemonIds],
    failedEncounter: slot.failedEncounter ? { ...slot.failedEncounter } : null,
    rerolls: slot.rerolls.map((r) => ({ ...r })),
    overridden: slot.overridden,
    overrideReason: slot.overrideReason,
    firstSeenAtMs: slot.firstSeenAtMs,
    updatedAtMs: slot.updatedAtMs,
  }));

  const currentAreaKey = liveState?.location
    ? formatCanonicalAreaKey(
        liveState.location.locationId,
        liveState.location.mapHeaderId,
        getAreaKeyNamespace(liveState.profile),
      )
    : null;
  const currentAreaName = liveState?.location?.name ?? null;
  rememberAreaName(currentAreaKey, currentAreaName);

  const areaChoicesMap = new Map<string, string>();
  for (const area of knownAreas) {
    if (area.areaKey.trim().length > 0 && area.areaName.trim().length > 0) {
      areaChoicesMap.set(area.areaKey, area.areaName);
    }
  }
  for (const [key, name] of knownAreaNames) {
    if (!areaChoicesMap.has(key)) {
      areaChoicesMap.set(key, name);
    }
  }
  const availableAreas: AreaChoice[] = [...areaChoicesMap.entries()]
    .map(([areaKey, areaName]) => ({ areaKey, areaName }))
    .toSorted((a, b) =>
      a.areaName.localeCompare(b.areaName, undefined, { numeric: true, sensitivity: "base" }),
    );

  let liveEncounterHint: LiveEncounterHint | null = null;
  if (liveState?.battle && liveState.battle.outcome === "in_progress") {
    const encounterKind = BATTLE_KIND_TO_ENCOUNTER_KIND[liveState.battle.kind];
    if (encounterKind) {
      const mappedLocId =
        liveState.battle.locationId !== undefined
          ? liveState.battle.locationId
          : resolveBattleMapLocationId(liveState.battle.mapHeaderId, liveState.profile);
      const battleLocId =
        mappedLocId !== undefined && mappedLocId !== null
          ? mappedLocId
          : (liveState.location?.locationId ?? null);
      const battleAreaKey =
        formatCanonicalAreaKey(
          battleLocId,
          liveState.battle.mapHeaderId,
          getAreaKeyNamespace(liveState.profile),
        ) ??
        currentAreaKey ??
        "unknown";
      const battleAreaName =
        liveState.battle.locationName ||
        currentAreaName ||
        lookupAreaName(battleAreaKey, battleAreaKey);
      const existingSlot = slotsByKey.get(formatAreaSlotKey(battleAreaKey, encounterKind));
      const liveMergedDupes = mergeDupesExclusionStates(
        getLocalDupesState(),
        liveExternalDupesState,
      );
      const exemptFromDupes = finalRules.exemptSpecialFromDupes && encounterKind === "static";
      const attemptsUsed = existingSlot ? existingSlot.rerolls.length + 1 : 1;
      liveEncounterHint = {
        areaKey: battleAreaKey,
        areaName: battleAreaName,
        encounterKind,
        slotStatus: existingSlot?.status ?? "open",
        challengeStarted,
        attemptsUsed,
        maxAttempts: finalRules.maxEncounterAttempts,
        exemptFromDupes,
        enemies: liveState.battle.enemies.map((enemy) => {
          const familyRootId = getSpeciesFamilyRoot(enemy.speciesId);
          return {
            slot: enemy.slot,
            speciesId: enemy.speciesId,
            speciesName: enemy.speciesName,
            level: enemy.level,
            isShiny: enemy.isShiny,
            familyRootId,
            isDuplicateFamily:
              !exemptFromDupes &&
              isSpeciesExcludedByDupes(enemy.speciesId, finalRules.dupesMode, liveMergedDupes),
          };
        }),
      };
    }
  }

  const effectiveBadgesReached =
    liveConfirmed && liveState.trainer
      ? badgesReached === null
        ? liveState.trainer.badgeCount
        : Math.max(badgesReached, liveState.trainer.badgeCount)
      : badgesReached;

  return {
    attemptId,
    eventCount: events.length,
    lastEventSeq: events.at(-1)?.seq ?? 0,
    challengeStarted,
    challengeStartTrigger,
    challengeStartedAtSeq,
    pokemon: pokemonViews,
    areaSlots: areaSlotViews,
    availableAreas,
    excludedFamilyRootIds: [...excludedFamilies].toSorted((a, b) => a - b),
    lockedBranchKeys: [...lockedBranchKeys].toSorted((a, b) => a - b),
    occupiedSharedBaseRoots: [...occupiedSharedBaseRoots].toSorted((a, b) => a - b),
    wipes,
    warnings,
    liveEncounterHint,
    currentAreaKey,
    currentAreaName,
    activeRules: finalRules,
    e4ItemsUsed,
    e4GauntletActive,
    fossilsClaimed,
    badgesReached: effectiveBadgesReached,
  };
}
