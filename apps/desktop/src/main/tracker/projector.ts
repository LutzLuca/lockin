import type {
  AreaChoice,
  AreaSlotStatus,
  AreaSlotView,
  AttemptEventRecord,
  AttemptTrackerView,
  BattleKind,
  BattleOutcome,
  DupeRerollView,
  EncounterTrackKind,
  FailedEncounterView,
  LiveEncounterHint,
  LiveGameState,
  PokemonOriginKind,
  SlotKind,
  TrackedPokemonAssignedSlot,
  TrackedPokemonDeath,
  TrackedPokemonLocationKind,
  TrackedPokemonStatus,
  TrackedPokemonView,
  TrackedSpeciesStep,
  TrackerWarning,
  WipeEventView,
} from "@lockin/domain";
import { getAreaKeyNamespace, isTrackableLocationId } from "../game-profile.ts";
import { getSpeciesFamilyRoot } from "../gen4/families.ts";
import { platinumMapLabels } from "../gen4/tables.ts";
import { formatCanonicalAreaKey } from "./detector.ts";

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
  extraCaptureWarning: boolean;
  readonly obtainedAtMs: number;
}

type PendingCaptureRole = "primary" | "alternative" | "extra" | "duplicate_extra" | "unresolved";

interface PendingCaptureRecord {
  readonly eventId: string;
  readonly slotKey: string;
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
  readonly liveState?: LiveGameState | null;
  readonly resolveAreaName?: (areaKey: string) => string | null;
  readonly areaKeyNamespace?: string | null;
  readonly isTrackableLocationId?: (locationId: number) => boolean;
  readonly knownAreas?: readonly AreaChoice[];
  readonly getExternalExcludedFamilies?: (event: AttemptEventRecord) => ReadonlySet<number> | null;
  readonly liveExternalExcludedFamilies?: ReadonlySet<number> | null;
}

export function projectAttemptState(
  attemptId: string,
  events: readonly AttemptEventRecord[],
  options: ProjectAttemptOptions = {},
): AttemptTrackerView {
  const {
    liveState = null,
    resolveAreaName,
    areaKeyNamespace = getAreaKeyNamespace(liveState?.profile),
    isTrackableLocationId: checkTrackableLocationId = (locId: number) =>
      isTrackableLocationId(locId, liveState?.profile),
    knownAreas = [],
    getExternalExcludedFamilies,
    liveExternalExcludedFamilies = null,
  } = options;
  const locKeyPrefix = areaKeyNamespace ? `${areaKeyNamespace}:loc:` : "loc:";

  let challengeStarted = false;
  let challengeStartManuallySet = false;
  let challengeStartTrigger: "pokeballs_obtained" | "manual" | null = null;
  let challengeStartedAtSeq: number | null = null;

  const pokemonById = new Map<string, MutablePokemon>();
  const pokemonOrder: MutablePokemon[] = [];
  const slotsByKey = new Map<string, MutableAreaSlot>();
  const slotOrder: MutableAreaSlot[] = [];
  const knownAreaNames = new Map<string, string>();
  const claimedEncounterEventIds = new Set<string>();
  const pendingCapturesByEventId = new Map<string, PendingCaptureRecord>();
  const wipes: WipeEventView[] = [];
  const excludedFamilies = new Set<number>();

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

  const rebuildExcludedFamilies = (): void => {
    excludedFamilies.clear();
    for (const mon of pokemonOrder) {
      if (mon.status === "ignored") continue;
      for (const step of mon.speciesHistory) {
        excludedFamilies.add(getSpeciesFamilyRoot(step.speciesId));
      }
      if (mon.currentSpeciesId > 0) {
        excludedFamilies.add(getSpeciesFamilyRoot(mon.currentSpeciesId));
      }
    }
    for (const slot of slotOrder) {
      if (slot.status === "ignored") continue;
      if (slot.failedEncounter && slot.failedEncounter.speciesId > 0) {
        excludedFamilies.add(slot.failedEncounter.familyRootId);
      }
    }
    for (const pending of pendingCapturesByEventId.values()) {
      const slot = slotsByKey.get(pending.slotKey);
      if (slot?.status === "ignored") continue;
      if (pending.familyRootId !== null && pending.familyRootId > 0) {
        excludedFamilies.add(pending.familyRootId);
      }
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
  ): PendingCaptureRole => {
    if (isShiny) {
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

  const applyResolvedCaptureRole = (
    mon: MutablePokemon,
    slot: MutableAreaSlot,
    role: PendingCaptureRole,
    wasDuplicate: boolean,
  ): void => {
    if (role === "unresolved") {
      mon.assignedSlot = null;
      mon.unresolved = true;
      if (wasDuplicate && !mon.isShiny) {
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
      // A caught duplicate does not consume an open route under the reroll rule.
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
      return;
    }
    if (!slot.extraPokemonIds.includes(mon.pokemonId)) {
      slot.extraPokemonIds.push(mon.pokemonId);
    }
    mon.extraCaptureWarning = true;
    if (wasDuplicate && !mon.isShiny) {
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
    externalExcluded: ReadonlySet<number> | null,
  ): void => {
    const pending = linkedEncounterEventId
      ? pendingCapturesByEventId.get(linkedEncounterEventId)
      : undefined;

    if (pending) {
      pendingCapturesByEventId.delete(pending.eventId);
      if (slot.pendingPrimaryEventId === pending.eventId) {
        slot.pendingPrimaryEventId = null;
      }
      applyResolvedCaptureRole(mon, slot, pending.role, pending.wasDuplicate);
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
      const manualRole: PendingCaptureRole = mon.isShiny ? "alternative" : "extra";
      applyResolvedCaptureRole(mon, slot, manualRole, false);
      return;
    }

    const familyRoot = getSpeciesFamilyRoot(mon.currentSpeciesId);
    const isDuplicate =
      !mon.isShiny &&
      familyRoot > 0 &&
      (excludedFamilies.has(familyRoot) || (externalExcluded?.has(familyRoot) ?? false));
    const role = decideCaptureRole(slot, mon.isShiny, isDuplicate);
    applyResolvedCaptureRole(mon, slot, role, isDuplicate);
  };

  for (const record of events) {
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
        const eventCheckTrackable =
          eventLocPrefix === "frlg:loc:"
            ? (locId: number) => locId >= 88 && locId <= 196
            : eventLocPrefix === "loc:"
              ? (locId: number) => locId > 0 && locId < 2000
              : checkTrackableLocationId;
        if (eventCheckTrackable(payload.metLocationId)) {
          rememberAreaName(`${eventLocPrefix}${payload.metLocationId}`, payload.metLocationName);
        }
        if (eventCheckTrackable(payload.eggLocationId)) {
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
          if (payload.isEgg && eventCheckTrackable(payload.eggLocationId)) {
            initialAreaKey = `${eventLocPrefix}${payload.eggLocationId}`;
            initialAreaName = lookupAreaName(initialAreaKey, payload.eggLocationName);
          } else if (!payload.isEgg && eventCheckTrackable(payload.metLocationId)) {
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
          extraCaptureWarning: false,
          obtainedAtMs: record.createdAtMs,
        };

        if (payload.linkedEncounterEventId) {
          claimedEncounterEventIds.add(payload.linkedEncounterEventId);
        }

        const captureEncounterKind = ORIGIN_TO_ENCOUNTER_KIND[payload.originKind];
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
        } else if (captureEncounterKind && payload.areaKey) {
          const slot = ensureAreaSlot(
            payload.areaKey,
            payload.areaName,
            captureEncounterKind,
            record.createdAtMs,
          );
          const externalExcluded = getExternalExcludedFamilies?.(record) ?? null;
          attachPokemonToAreaSlot(
            mon,
            slot,
            payload.linkedEncounterEventId,
            false,
            externalExcluded,
          );
        } else {
          mon.unresolved = true;
        }

        pokemonById.set(mon.pokemonId, mon);
        pokemonOrder.push(mon);
        if (mon.currentSpeciesId > 0) {
          excludedFamilies.add(getSpeciesFamilyRoot(mon.currentSpeciesId));
        }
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
        if (mon.status !== "ignored" && payload.toSpeciesId > 0) {
          excludedFamilies.add(getSpeciesFamilyRoot(payload.toSpeciesId));
        }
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
          // Delayed PC capture (6/6 party): snapshot disposition at battle resolution time.
          const slot = ensureAreaSlot(
            payload.areaKey,
            payload.areaName,
            payload.encounterKind,
            record.createdAtMs,
          );
          const externalExcluded = getExternalExcludedFamilies?.(record) ?? null;
          const wasDuplicate =
            !payload.isShiny &&
            familyRootId > 0 &&
            (excludedFamilies.has(familyRootId) || (externalExcluded?.has(familyRootId) ?? false));
          const role = decideCaptureRole(slot, payload.isShiny, wasDuplicate);
          pendingCapturesByEventId.set(record.id, {
            eventId: record.id,
            slotKey: slot.slotKey,
            familyRootId: familyRootId > 0 ? familyRootId : null,
            isShiny: payload.isShiny,
            wasDuplicate,
            role,
          });
          if (role === "primary") {
            slot.status = "caught";
            slot.pendingPrimaryEventId = record.id;
          }
          if (familyRootId > 0) {
            excludedFamilies.add(familyRootId);
          }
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

        const externalExcluded = getExternalExcludedFamilies?.(record) ?? null;
        if (
          familyRootId > 0 &&
          (excludedFamilies.has(familyRootId) || (externalExcluded?.has(familyRootId) ?? false))
        ) {
          slot.rerolls.push({
            eventId: record.id,
            speciesId: payload.speciesId,
            speciesName: payload.speciesName,
            familyRootId,
            level: payload.level,
            isShiny: payload.isShiny,
            outcome: payload.outcome,
            atMs: record.createdAtMs,
          });
          slot.updatedAtMs = Math.max(slot.updatedAtMs, record.createdAtMs);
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
        slot.updatedAtMs = Math.max(slot.updatedAtMs, record.createdAtMs);
        if (familyRootId > 0) {
          excludedFamilies.add(familyRootId);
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
        }
        break;
      }

      case "party_wipe_detected": {
        rememberAreaName(payload.areaKey, payload.areaName);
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
        }
        break;
      }
    }
  }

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
          : liveState.profile === "cpud_rev0"
            ? platinumMapLabels[liveState.battle.mapHeaderId]
            : undefined;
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
      liveEncounterHint = {
        areaKey: battleAreaKey,
        areaName: battleAreaName,
        encounterKind,
        slotStatus: existingSlot?.status ?? "open",
        challengeStarted,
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
              familyRootId > 0 &&
              (excludedFamilies.has(familyRootId) ||
                (liveExternalExcludedFamilies?.has(familyRootId) ?? false)),
          };
        }),
      };
    }
  }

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
    wipes,
    warnings,
    liveEncounterHint,
    currentAreaKey,
    currentAreaName,
  };
}
