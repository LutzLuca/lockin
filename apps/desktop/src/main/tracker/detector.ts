import { randomUUID } from "node:crypto";
import {
  formatCanonicalAreaKey,
  resolveEffectiveAttemptEvents,
  type AttemptEventPayload,
  type AttemptEventRecord,
  type BattleKind,
  type BattleOutcome,
  type DecodedPokemonSummary,
  type EncounterTrackKind,
  type LiveBattleState,
  type LiveGameState,
  type PlayerCorrectionPayload,
  type PokemonOriginKind,
} from "@lockin/domain";
import {
  getAreaKeyNamespace,
  isHealingBerryItem,
  isTrackableLocationId,
} from "../profile-policy.ts";
import { getSpeciesFamilyRoot } from "./families.ts";

const SHEDINJA_SPECIES_ID = 292;
const RECENT_CAPTURE_WINDOW_FRAMES = 180;

function countPartyHeldHealingBerries(state: LiveGameState): number {
  let count = 0;
  for (const mon of state.party) {
    if (isHealingBerryItem(mon.heldItemId, state.profile)) {
      count += 1;
    }
  }
  return count;
}

export interface DetectedEvent {
  readonly id: string;
  readonly epoch: number;
  readonly frame: number;
  readonly createdAtMs: number;
  readonly payload: AttemptEventPayload;
}

interface KnownPokemon {
  readonly pokemonId: string;
  readonly pid: number;
  readonly identityKey: string;
  instanceKey: string;
  speciesId: number;
  speciesName: string;
  nickname: string;
  displayName: string;
  isEgg: boolean;
}

interface EnemySnapshot {
  readonly pid: number;
  readonly speciesId: number;
  readonly speciesName: string;
  readonly level: number;
  readonly isShiny: boolean;
}

interface PendingBattle {
  readonly battleId: string;
  readonly dtoAddr: number;
  readonly encounterKind: EncounterTrackKind | null;
  readonly battleKind: BattleKind;
  readonly areaKey: string;
  readonly areaName: string;
  readonly mapHeaderId: number;
  readonly locationId: number | null;
  readonly enemiesByPid: Map<number, EnemySnapshot>;
  primaryEnemy: EnemySnapshot | null;
  caughtEnemy: EnemySnapshot | null;
  latestOutcome: BattleOutcome;
  caughtBattlerIdx: number;
  caughtPokemonId: string | null;
  preallocatedEventId: string | null;
}

interface RecentCapturedBattle {
  readonly eventId: string;
  readonly encounterKind: EncounterTrackKind;
  readonly areaKey: string;
  readonly areaName: string;
  readonly epoch: number;
  readonly endedAtFrame: number;
  readonly enemyPids: ReadonlySet<number>;
}

/**
 * Resolves a Pokémon's real in-game met/egg location from stored metadata when no live
 * capture battle was observed (e.g. pre-existing save Pokémon, gifts, fossils, eggs).
 */
function resolveOriginArea(
  mon: DecodedPokemonSummary,
  profile: LiveGameState["profile"],
  fallbackAreaKey: string | null,
  fallbackAreaName: string | null,
): { readonly areaKey: string | null; readonly areaName: string | null } {
  const areaNamespace = getAreaKeyNamespace(profile);
  if (mon.isEgg && isTrackableLocationId(mon.eggLocationId, profile)) {
    const eggName = mon.eggLocationName?.trim() ?? "";
    return {
      areaKey: formatCanonicalAreaKey(mon.eggLocationId, null, areaNamespace),
      areaName: eggName.length > 0 ? eggName : fallbackAreaName,
    };
  }
  if (!mon.isEgg && isTrackableLocationId(mon.metLocationId, profile)) {
    const metName = mon.metLocationName.trim();
    return {
      areaKey: formatCanonicalAreaKey(mon.metLocationId, null, areaNamespace),
      areaName: metName.length > 0 ? metName : fallbackAreaName,
    };
  }
  return { areaKey: fallbackAreaKey, areaName: fallbackAreaName };
}

const ENCOUNTER_TRACK_KIND_MAP: Readonly<Record<BattleKind, EncounterTrackKind | null>> = {
  wild: "wild",
  static: "static",
  safari: "safari",
  roaming: "roaming",
  trainer: null,
  tutorial: null,
  unsupported: null,
  unknown: null,
};

function toEncounterTrackKind(kind: BattleKind): EncounterTrackKind | null {
  return ENCOUNTER_TRACK_KIND_MAP[kind];
}

const CAPTURE_ORIGIN_MAP: Readonly<Record<EncounterTrackKind, PokemonOriginKind>> = {
  wild: "wild_capture",
  static: "static_capture",
  safari: "safari_capture",
  roaming: "roaming_capture",
};

function toCaptureOriginKind(kind: EncounterTrackKind): PokemonOriginKind {
  return CAPTURE_ORIGIN_MAP[kind];
}

const ORIGIN_TO_AREA_KIND: Readonly<Record<PokemonOriginKind, EncounterTrackKind | null>> = {
  wild_capture: "wild",
  static_capture: "static",
  safari_capture: "safari",
  roaming_capture: "roaming",
  starter: null,
  shedinja_split: null,
  unclassified: null,
};

function resolveBattleArea(
  battle: LiveBattleState,
  state: LiveGameState,
): {
  readonly areaKey: string;
  readonly areaName: string;
  readonly mapHeaderId: number;
  readonly locationId: number | null;
} {
  const locationId = battle.locationId ?? state.location?.locationId ?? null;
  const areaNamespace = getAreaKeyNamespace(state.profile);
  const areaKey =
    formatCanonicalAreaKey(locationId, battle.mapHeaderId, areaNamespace) ??
    formatCanonicalAreaKey(
      state.location?.locationId ?? null,
      state.location?.mapHeaderId ?? null,
      areaNamespace,
    ) ??
    "unknown";
  return {
    areaKey,
    areaName: battle.locationName || state.location?.name || areaKey,
    mapHeaderId: battle.mapHeaderId,
    locationId,
  };
}

function toEnemySnapshot(mon: LiveBattleState["enemies"][number]): EnemySnapshot {
  return {
    pid: mon.pid,
    speciesId: mon.speciesId,
    speciesName: mon.speciesName,
    level: mon.level,
    isShiny: mon.isShiny,
  };
}

function pickPrimaryEnemy(battle: LiveBattleState): EnemySnapshot | null {
  const activeIdx = battle.activeEnemyIndices[0];
  const chosen =
    (activeIdx !== undefined ? battle.enemies[activeIdx] : undefined) ?? battle.enemies[0];
  return chosen ? toEnemySnapshot(chosen) : null;
}

function pickCaughtEnemyFromBattlerIdx(battle: LiveBattleState): EnemySnapshot | null {
  if (battle.enemies.length === 0) return null;
  if (battle.enemies.length === 1) {
    const only = battle.enemies[0];
    return only ? toEnemySnapshot(only) : null;
  }
  // In Platinum doubles/partner battles, enemy battlers are 1 (left/enemy1) and 3 (right/enemy2).
  if (battle.caughtBattlerIdx === 3) {
    const rightSlot = battle.activeSlots?.[3];
    const rightMon =
      (rightSlot !== undefined && rightSlot < battle.enemies.length
        ? battle.enemies[rightSlot]
        : undefined) ?? battle.enemies[1];
    if (rightMon) return toEnemySnapshot(rightMon);
  }
  if (battle.caughtBattlerIdx === 1) {
    const leftSlot = battle.activeSlots?.[1];
    const leftMon =
      (leftSlot !== undefined && leftSlot < battle.enemies.length
        ? battle.enemies[leftSlot]
        : undefined) ?? battle.enemies[0];
    if (leftMon) return toEnemySnapshot(leftMon);
  }
  return pickPrimaryEnemy(battle);
}

export class LiveObservationDetector {
  readonly #nextId: () => string;
  readonly #knownByInstance = new Map<string, KnownPokemon>();
  readonly #knownByIdentity = new Map<string, KnownPokemon[]>();
  readonly #knownByPokemonId = new Map<string, KnownPokemon>();
  readonly #ignoredPokemonIds = new Set<string>();
  readonly #debugIgnoredInstanceKeys = new Set<string>();
  readonly #debugIgnoredIdentityKeys = new Set<string>();
  readonly #nonShinyOwnersByAreaKind = new Map<string, Set<string>>();
  readonly #forcedSuppressedAreaKinds = new Set<string>();
  readonly #ownedFamilies = new Set<number>();
  readonly #externalExcludedFamilies = new Set<number>();
  readonly #lastHpByPokemonId = new Map<string, number>();

  #disableGrindingSuppression = false;
  #challengeStarted = false;
  #challengeStartManuallySet = false;
  #activeEpoch: number | null = null;
  #awaitingPartyEpochBaseline = false;
  #awaitingPcEpochBaseline = false;
  #activeBattle: PendingBattle | null = null;
  #recentCapturedBattles: RecentCapturedBattle[] = [];
  #historicalPendingCaptures: {
    readonly eventId: string;
    readonly encounterKind: EncounterTrackKind;
    readonly areaKey: string;
    readonly areaName: string;
    readonly speciesId: number;
    readonly level: number;
    readonly isShiny: boolean;
  }[] = [];
  #partyWipedInCurrentStreak = false;
  #lastE4HealingItemCount: number | null = null;
  #lastRecordedBadgeCount: number | null = null;

  constructor(
    existingEvents: readonly AttemptEventRecord[] = [],
    nextId: () => string = randomUUID,
    options: {
      readonly externalExcludedFamilies?: ReadonlySet<number>;
      readonly disableGrindingSuppression?: boolean;
      readonly debugIgnoredPokemon?: readonly {
        readonly instanceKey: string;
        readonly identityKey: string;
      }[];
      readonly initialSuppressedSlots?: readonly {
        readonly areaKindKey: string;
        readonly primaryPokemonId: string | null;
      }[];
    } = {},
  ) {
    this.#nextId = nextId;
    this.#disableGrindingSuppression = options.disableGrindingSuppression ?? false;
    if (options.debugIgnoredPokemon) {
      for (const entry of options.debugIgnoredPokemon) {
        this.#debugIgnoredInstanceKeys.add(entry.instanceKey);
        this.#debugIgnoredIdentityKeys.add(entry.identityKey);
      }
    }
    if (options.externalExcludedFamilies) {
      for (const rootId of options.externalExcludedFamilies) {
        if (rootId > 0) this.#externalExcludedFamilies.add(rootId);
      }
    }
    for (const record of resolveEffectiveAttemptEvents(existingEvents)) {
      this.#applyHistoricalEvent(record.payload, record.id);
    }
    if (options.initialSuppressedSlots) {
      this.#nonShinyOwnersByAreaKind.clear();
      this.#forcedSuppressedAreaKinds.clear();
      for (const slot of options.initialSuppressedSlots) {
        if (slot.primaryPokemonId) {
          this.#addAreaKindOwner(slot.areaKindKey, slot.primaryPokemonId);
        } else {
          this.#forcedSuppressedAreaKinds.add(slot.areaKindKey);
        }
      }
    }
  }

  setExternalExcludedFamilies(families: ReadonlySet<number>): void {
    this.#externalExcludedFamilies.clear();
    for (const rootId of families) {
      if (rootId > 0) this.#externalExcludedFamilies.add(rootId);
    }
  }

  setDisableGrindingSuppression(disabled: boolean): void {
    this.#disableGrindingSuppression = disabled;
  }

  setSuppressedSlots(
    slots: readonly {
      readonly areaKindKey: string;
      readonly primaryPokemonId: string | null;
    }[],
  ): void {
    this.#nonShinyOwnersByAreaKind.clear();
    this.#forcedSuppressedAreaKinds.clear();
    for (const slot of slots) {
      if (slot.primaryPokemonId) {
        this.#addAreaKindOwner(slot.areaKindKey, slot.primaryPokemonId);
      } else {
        this.#forcedSuppressedAreaKinds.add(slot.areaKindKey);
      }
    }
  }

  getActiveBattleId(): string | null {
    return this.#activeBattle?.battleId ?? null;
  }

  applyPlayerCorrection(payload: PlayerCorrectionPayload): void {
    this.#applyHistoricalEvent(payload);
  }

  /** Clears cached party HP transition baseline before an intentional RAM undo so restoring 0 HP cannot fabricate a faint/wipe. */
  clearPartyHpBaseline(): void {
    this.#lastHpByPokemonId.clear();
  }

  addDebugIgnoredPokemon(entry: {
    readonly instanceKey: string;
    readonly identityKey: string;
  }): void {
    this.#debugIgnoredInstanceKeys.add(entry.instanceKey);
    this.#debugIgnoredIdentityKeys.add(entry.identityKey);
  }

  removeDebugIgnoredPokemon(
    instanceKey: string,
    remainingIdentityKeys?: ReadonlySet<string>,
  ): void {
    this.#debugIgnoredInstanceKeys.delete(instanceKey);
    const identityKey = instanceKey.split(":").slice(0, 2).join(":");
    if (!remainingIdentityKeys || !remainingIdentityKeys.has(identityKey)) {
      this.#debugIgnoredIdentityKeys.delete(identityKey);
    }
  }

  isDebugIgnored(
    mon: Pick<DecodedPokemonSummary, "instanceKey" | "identityKey" | "speciesId">,
  ): boolean {
    if (this.#debugIgnoredInstanceKeys.has(mon.instanceKey)) return true;
    // Also suppress Shedinja split if its parent Nincada was a debug-spawned Pokemon.
    if (
      mon.speciesId === SHEDINJA_SPECIES_ID &&
      this.#debugIgnoredIdentityKeys.has(mon.identityKey)
    ) {
      return true;
    }
    return false;
  }

  #registerKnown(mon: KnownPokemon): void {
    this.#knownByInstance.set(mon.instanceKey, mon);
    this.#knownByPokemonId.set(mon.pokemonId, mon);
    const list = this.#knownByIdentity.get(mon.identityKey) ?? [];
    if (!list.some((item) => item.pokemonId === mon.pokemonId)) {
      list.push(mon);
      this.#knownByIdentity.set(mon.identityKey, list);
    }
  }

  #addAreaKindOwner(areaKindKey: string, pokemonId: string): void {
    let owners = this.#nonShinyOwnersByAreaKind.get(areaKindKey);
    if (!owners) {
      owners = new Set();
      this.#nonShinyOwnersByAreaKind.set(areaKindKey, owners);
    }
    owners.add(pokemonId);
  }

  #removePokemonFromAreaKindOwners(pokemonId: string): void {
    for (const [key, owners] of this.#nonShinyOwnersByAreaKind.entries()) {
      owners.delete(pokemonId);
      if (owners.size === 0) {
        this.#nonShinyOwnersByAreaKind.delete(key);
      }
    }
  }

  #isAreaKindSuppressedForGrinding(areaKindKey: string): boolean {
    if (this.#disableGrindingSuppression) return false;
    if (this.#forcedSuppressedAreaKinds.has(areaKindKey)) return true;
    const owners = this.#nonShinyOwnersByAreaKind.get(areaKindKey);
    return owners !== undefined && owners.size > 0;
  }

  #applyHistoricalEvent(payload: AttemptEventPayload, eventId?: string): void {
    switch (payload.type) {
      case "challenge_started": {
        if (!this.#challengeStartManuallySet) {
          this.#challengeStarted = true;
        }
        return;
      }
      case "pokemon_obtained": {
        const pidPart = payload.identityKey.split(":")[0] ?? "0";
        const pid = Number.parseInt(pidPart, 16) >>> 0;
        const familyRoot = getSpeciesFamilyRoot(payload.speciesId);
        const wasDuplicate =
          familyRoot > 0 &&
          (this.#ownedFamilies.has(familyRoot) || this.#externalExcludedFamilies.has(familyRoot));

        this.#registerKnown({
          pokemonId: payload.pokemonId,
          pid,
          identityKey: payload.identityKey,
          instanceKey: payload.instanceKey,
          speciesId: payload.speciesId,
          speciesName: payload.speciesName,
          nickname: payload.nickname,
          displayName: payload.displayName,
          isEgg: payload.isEgg,
        });

        const areaKind = ORIGIN_TO_AREA_KIND[payload.originKind];
        if (payload.areaKey && areaKind && !payload.isShiny && !wasDuplicate) {
          this.#addAreaKindOwner(`${payload.areaKey}:${areaKind}`, payload.pokemonId);
        }
        if (familyRoot > 0) {
          this.#ownedFamilies.add(familyRoot);
        }
        if (payload.linkedEncounterEventId) {
          const idx = this.#historicalPendingCaptures.findIndex(
            (entry) => entry.eventId === payload.linkedEncounterEventId,
          );
          if (idx >= 0) {
            this.#historicalPendingCaptures.splice(idx, 1);
          }
        }
        return;
      }
      case "pokemon_updated": {
        const known = this.#knownByPokemonId.get(payload.pokemonId);
        if (!known) return;
        if (payload.newInstanceKey && payload.newInstanceKey !== known.instanceKey) {
          known.instanceKey = payload.newInstanceKey;
          this.#knownByInstance.set(payload.newInstanceKey, known);
        }
        known.speciesId = payload.toSpeciesId;
        known.speciesName = payload.toSpeciesName;
        known.nickname = payload.nickname;
        known.displayName = payload.displayName;
        if (payload.change === "hatched") {
          known.isEgg = false;
        }
        const familyRoot = getSpeciesFamilyRoot(payload.toSpeciesId);
        if (familyRoot > 0) {
          this.#ownedFamilies.add(familyRoot);
        }
        return;
      }
      case "encounter_resolved": {
        if (payload.outcome === "captured") {
          if (payload.caughtPokemonId) {
            if (!payload.isShiny) {
              const areaKindKey = `${payload.areaKey}:${payload.encounterKind}`;
              const owners = this.#nonShinyOwnersByAreaKind.get(areaKindKey);
              if (owners && owners.has(payload.caughtPokemonId)) {
                this.#addAreaKindOwner(areaKindKey, payload.caughtPokemonId);
              }
            }
          } else if (eventId) {
            this.#historicalPendingCaptures.push({
              eventId,
              encounterKind: payload.encounterKind,
              areaKey: payload.areaKey,
              areaName: payload.areaName,
              speciesId: payload.speciesId,
              level: payload.level,
              isShiny: payload.isShiny,
            });
          }
        }
        return;
      }
      case "player_correction": {
        if (payload.action === "set_challenge_started") {
          this.#challengeStarted = payload.started;
          this.#challengeStartManuallySet = true;
        } else if (payload.action === "override_area_slot") {
          const areaKindKey = `${payload.areaKey}:${payload.encounterKind}`;
          if (payload.status === "open") {
            this.#nonShinyOwnersByAreaKind.delete(areaKindKey);
            this.#forcedSuppressedAreaKinds.delete(areaKindKey);
          } else if (payload.status === "caught") {
            this.#forcedSuppressedAreaKinds.add(areaKindKey);
          } else {
            this.#forcedSuppressedAreaKinds.delete(areaKindKey);
          }
        } else if (payload.action === "classify_pokemon") {
          this.#removePokemonFromAreaKindOwners(payload.pokemonId);
          if (payload.ignore) {
            this.#ignoredPokemonIds.add(payload.pokemonId);
            this.#rebuildOwnedFamilies();
          } else {
            this.#ignoredPokemonIds.delete(payload.pokemonId);
            this.#rebuildOwnedFamilies();
            if (payload.areaKey && (payload.slotKind === "wild" || payload.slotKind === "static")) {
              this.#addAreaKindOwner(`${payload.areaKey}:${payload.slotKind}`, payload.pokemonId);
            }
          }
        }
        return;
      }
      case "badges_updated": {
        this.#lastRecordedBadgeCount = payload.badgeCount;
        return;
      }
      case "pokemon_fainted":
      case "party_wipe_detected":
      case "e4_item_used":
      case "timeline_rewound": {
        return;
      }
    }
  }

  #rebuildOwnedFamilies(): void {
    this.#ownedFamilies.clear();
    for (const mon of this.#knownByPokemonId.values()) {
      if (this.#ignoredPokemonIds.has(mon.pokemonId)) continue;
      const root = getSpeciesFamilyRoot(mon.speciesId);
      if (root > 0) this.#ownedFamilies.add(root);
    }
  }

  #resetLiveStateForEpoch(epoch: number): void {
    this.#activeEpoch = epoch;
    this.#awaitingPartyEpochBaseline = true;
    this.#awaitingPcEpochBaseline = true;
    this.#activeBattle = null;
    this.#recentCapturedBattles = [];
    this.#lastHpByPokemonId.clear();
    this.#partyWipedInCurrentStreak = false;
    this.#lastE4HealingItemCount = null;
  }

  #finalizeBattle(battle: PendingBattle, state: LiveGameState, emitted: DetectedEvent[]): void {
    const encounterKind = battle.encounterKind;
    const resolvedEnemy = battle.caughtEnemy ?? battle.primaryEnemy;
    if (!encounterKind || !resolvedEnemy) {
      return;
    }

    const effectiveOutcome: BattleOutcome =
      battle.caughtPokemonId !== null ? "captured" : battle.latestOutcome;

    // Suppress non-shiny grinding KOs/flees only after a non-shiny capture already claimed this area+kind.
    const areaKindKey = `${battle.areaKey}:${encounterKind}`;
    if (
      effectiveOutcome !== "captured" &&
      !resolvedEnemy.isShiny &&
      this.#isAreaKindSuppressedForGrinding(areaKindKey)
    ) {
      return;
    }

    const eventId = battle.preallocatedEventId ?? this.#nextId();
    emitted.push({
      id: eventId,
      epoch: state.epoch,
      frame: state.frame,
      createdAtMs: state.updatedAtMs,
      payload: {
        type: "encounter_resolved",
        areaKey: battle.areaKey,
        areaName: battle.areaName,
        mapHeaderId: battle.mapHeaderId,
        locationId: battle.locationId,
        encounterKind,
        speciesId: resolvedEnemy.speciesId,
        speciesName: resolvedEnemy.speciesName,
        level: resolvedEnemy.level,
        isShiny: resolvedEnemy.isShiny,
        outcome: effectiveOutcome,
        caughtPokemonId: battle.caughtPokemonId,
      },
    });

    if (effectiveOutcome === "captured" && battle.caughtPokemonId === null) {
      this.#recentCapturedBattles.push({
        eventId,
        encounterKind,
        areaKey: battle.areaKey,
        areaName: battle.areaName,
        epoch: state.epoch,
        endedAtFrame: state.frame,
        enemyPids: new Set(battle.enemiesByPid.keys()),
      });
    }
  }

  #findHatchedTradedEgg(
    mon: DecodedPokemonSummary,
    currentInstanceKeys: ReadonlySet<string>,
  ): KnownPokemon | null {
    if (mon.isEgg) return null;
    for (const candidate of this.#knownByPokemonId.values()) {
      if (
        candidate.isEgg &&
        candidate.pid === mon.pid &&
        candidate.speciesId === mon.speciesId &&
        !currentInstanceKeys.has(candidate.instanceKey)
      ) {
        return candidate;
      }
    }
    return null;
  }

  #consumeMatchingRecentCapture(pid: number, state: LiveGameState): RecentCapturedBattle | null {
    for (let i = 0; i < this.#recentCapturedBattles.length; i++) {
      const entry = this.#recentCapturedBattles[i];
      if (
        entry &&
        entry.epoch === state.epoch &&
        state.frame - entry.endedAtFrame <= RECENT_CAPTURE_WINDOW_FRAMES &&
        entry.enemyPids.has(pid)
      ) {
        this.#recentCapturedBattles.splice(i, 1);
        return entry;
      }
    }
    return null;
  }

  #consumeMatchingHistoricalCapture(mon: DecodedPokemonSummary): {
    readonly eventId: string;
    readonly encounterKind: EncounterTrackKind;
    readonly areaKey: string;
    readonly areaName: string;
  } | null {
    for (let i = 0; i < this.#historicalPendingCaptures.length; i += 1) {
      const entry = this.#historicalPendingCaptures[i];
      if (
        entry &&
        entry.speciesId === mon.speciesId &&
        entry.isShiny === mon.isShiny &&
        (mon.metLevel === 0 || mon.metLevel === entry.level)
      ) {
        this.#historicalPendingCaptures.splice(i, 1);
        return entry;
      }
    }
    return null;
  }

  #processObservedMon(
    mon: DecodedPokemonSummary,
    state: LiveGameState,
    isNewEpoch: boolean,
    currentInstanceKeys: ReadonlySet<string>,
    areaKey: string | null,
    areaName: string | null,
    emitted: DetectedEvent[],
  ): KnownPokemon {
    const existing =
      this.#knownByInstance.get(mon.instanceKey) ??
      (!isNewEpoch ? this.#findHatchedTradedEgg(mon, currentInstanceKeys) : null);

    if (existing) {
      const instanceKeyChanged = existing.instanceKey !== mon.instanceKey;
      if (instanceKeyChanged) {
        existing.instanceKey = mon.instanceKey;
        this.#knownByInstance.set(mon.instanceKey, existing);
      }

      if (isNewEpoch) {
        // Sync live snapshot on checkpoint load without fabricating backwards evolutions.
        existing.speciesId = mon.speciesId;
        existing.speciesName = mon.speciesName;
        existing.nickname = mon.nickname;
        existing.displayName = mon.displayName;
        existing.isEgg = mon.isEgg;
        return existing;
      }

      if (existing.isEgg && !mon.isEgg) {
        emitted.push({
          id: this.#nextId(),
          epoch: state.epoch,
          frame: state.frame,
          createdAtMs: state.updatedAtMs,
          payload: {
            type: "pokemon_updated",
            pokemonId: existing.pokemonId,
            change: "hatched",
            fromSpeciesId: existing.speciesId,
            fromSpeciesName: existing.speciesName,
            toSpeciesId: mon.speciesId,
            toSpeciesName: mon.speciesName,
            nickname: mon.nickname,
            displayName: mon.displayName,
            metLocationId: mon.metLocationId,
            metLocationName: mon.metLocationName,
            areaKey,
            areaName,
            ...(instanceKeyChanged ? { newInstanceKey: mon.instanceKey } : {}),
          },
        });
        existing.isEgg = false;
        existing.speciesId = mon.speciesId;
        existing.speciesName = mon.speciesName;
        existing.nickname = mon.nickname;
        existing.displayName = mon.displayName;
      } else if (existing.speciesId !== mon.speciesId) {
        emitted.push({
          id: this.#nextId(),
          epoch: state.epoch,
          frame: state.frame,
          createdAtMs: state.updatedAtMs,
          payload: {
            type: "pokemon_updated",
            pokemonId: existing.pokemonId,
            change: "evolved",
            fromSpeciesId: existing.speciesId,
            fromSpeciesName: existing.speciesName,
            toSpeciesId: mon.speciesId,
            toSpeciesName: mon.speciesName,
            nickname: mon.nickname,
            displayName: mon.displayName,
            metLocationId: mon.metLocationId,
            metLocationName: mon.metLocationName,
            areaKey,
            areaName,
          },
        });
        existing.speciesId = mon.speciesId;
        existing.speciesName = mon.speciesName;
        existing.nickname = mon.nickname;
        existing.displayName = mon.displayName;
        const familyRoot = getSpeciesFamilyRoot(mon.speciesId);
        if (familyRoot > 0) {
          this.#ownedFamilies.add(familyRoot);
        }
      } else if (existing.nickname !== mon.nickname) {
        emitted.push({
          id: this.#nextId(),
          epoch: state.epoch,
          frame: state.frame,
          createdAtMs: state.updatedAtMs,
          payload: {
            type: "pokemon_updated",
            pokemonId: existing.pokemonId,
            change: "renamed",
            fromSpeciesId: existing.speciesId,
            fromSpeciesName: existing.speciesName,
            toSpeciesId: mon.speciesId,
            toSpeciesName: mon.speciesName,
            nickname: mon.nickname,
            displayName: mon.displayName,
            metLocationId: mon.metLocationId,
            metLocationName: mon.metLocationName,
            areaKey,
            areaName,
          },
        });
        existing.nickname = mon.nickname;
        existing.displayName = mon.displayName;
      }
      return existing;
    }

    const pokemonId = this.#nextId();
    let originKind: PokemonOriginKind = "unclassified";
    let originAreaKey = areaKey;
    let originAreaName = areaName;
    let sourcePokemonId: string | null = null;
    let sourceSpeciesId: number | null = null;
    let linkedEncounterEventId: string | null = null;

    const sameIdentity = this.#knownByIdentity.get(mon.identityKey) ?? [];
    const shedinjaParent =
      mon.speciesId === SHEDINJA_SPECIES_ID
        ? sameIdentity.find((candidate) => candidate.speciesId !== SHEDINJA_SPECIES_ID)
        : undefined;

    const matchedActiveEnemy =
      !isNewEpoch &&
      this.#activeBattle?.encounterKind &&
      this.#activeBattle.caughtPokemonId === null
        ? this.#activeBattle.enemiesByPid.get(mon.pid)
        : undefined;

    const matchedRecentCapture =
      !isNewEpoch && !shedinjaParent && !matchedActiveEnemy
        ? this.#consumeMatchingRecentCapture(mon.pid, state)
        : null;

    const matchedHistoricalCapture =
      !shedinjaParent && !matchedActiveEnemy && !matchedRecentCapture
        ? this.#consumeMatchingHistoricalCapture(mon)
        : null;

    if (shedinjaParent) {
      originKind = "shedinja_split";
      sourcePokemonId = shedinjaParent.pokemonId;
      sourceSpeciesId = shedinjaParent.speciesId;
    } else if (matchedActiveEnemy && this.#activeBattle?.encounterKind) {
      originKind = toCaptureOriginKind(this.#activeBattle.encounterKind);
      originAreaKey = this.#activeBattle.areaKey;
      originAreaName = this.#activeBattle.areaName;
      const encId = this.#activeBattle.preallocatedEventId ?? this.#nextId();
      this.#activeBattle.preallocatedEventId = encId;
      this.#activeBattle.caughtPokemonId = pokemonId;
      this.#activeBattle.caughtEnemy = matchedActiveEnemy;
      linkedEncounterEventId = encId;
    } else if (matchedRecentCapture) {
      originKind = toCaptureOriginKind(matchedRecentCapture.encounterKind);
      originAreaKey = matchedRecentCapture.areaKey;
      originAreaName = matchedRecentCapture.areaName;
      linkedEncounterEventId = matchedRecentCapture.eventId;
    } else if (matchedHistoricalCapture) {
      originKind = toCaptureOriginKind(matchedHistoricalCapture.encounterKind);
      originAreaKey = matchedHistoricalCapture.areaKey;
      originAreaName = matchedHistoricalCapture.areaName;
      linkedEncounterEventId = matchedHistoricalCapture.eventId;
    } else if (
      this.#knownByInstance.size === 0 &&
      state.currentBox !== null &&
      state.party.filter((p) => !this.isDebugIgnored(p)).length === 1 &&
      state.boxedPokemon.filter((b) => !this.isDebugIgnored(b)).length === 0 &&
      !this.#challengeStarted &&
      (state.trainer?.badgeCount ?? 0) === 0 &&
      state.scene === "overworld" &&
      !mon.isEgg
    ) {
      originKind = "starter";
    } else {
      const origin = resolveOriginArea(mon, state.profile, areaKey, areaName);
      originAreaKey = origin.areaKey;
      originAreaName = origin.areaName;
    }

    const familyRoot = getSpeciesFamilyRoot(mon.speciesId);
    const wasDuplicate =
      familyRoot > 0 &&
      (this.#ownedFamilies.has(familyRoot) || this.#externalExcludedFamilies.has(familyRoot));

    const known: KnownPokemon = {
      pokemonId,
      pid: mon.pid,
      identityKey: mon.identityKey,
      instanceKey: mon.instanceKey,
      speciesId: mon.speciesId,
      speciesName: mon.speciesName,
      nickname: mon.nickname,
      displayName: mon.displayName,
      isEgg: mon.isEgg,
    };
    this.#registerKnown(known);

    const areaKind = ORIGIN_TO_AREA_KIND[originKind];
    if (originAreaKey && areaKind && !mon.isShiny && !wasDuplicate) {
      this.#addAreaKindOwner(`${originAreaKey}:${areaKind}`, pokemonId);
    }
    if (familyRoot > 0) {
      this.#ownedFamilies.add(familyRoot);
    }

    emitted.push({
      id: this.#nextId(),
      epoch: state.epoch,
      frame: state.frame,
      createdAtMs: state.updatedAtMs,
      payload: {
        type: "pokemon_obtained",
        pokemonId,
        identityKey: mon.identityKey,
        instanceKey: mon.instanceKey,
        speciesId: mon.speciesId,
        speciesName: mon.speciesName,
        nickname: mon.nickname,
        displayName: mon.displayName,
        isShiny: mon.isShiny,
        isEgg: mon.isEgg,
        metLocationId: mon.metLocationId,
        metLocationName: mon.metLocationName,
        eggLocationId: mon.eggLocationId,
        eggLocationName: mon.eggLocationName,
        originKind,
        areaKey: originAreaKey,
        areaName: originAreaName,
        sourcePokemonId,
        sourceSpeciesId,
        linkedEncounterEventId,
      },
    });

    return known;
  }

  #observeE4HealingItems(
    state: LiveGameState,
    areaKey: string | null,
    areaName: string | null,
    isEpochBaseline: boolean,
    emitted: DetectedEvent[],
  ): void {
    if (state.battle === null && typeof state.e4HealingItemCount === "number") {
      // Include healing berries held by party Pokémon so equipping/unequipping a berry does not spend the cap.
      const total = state.e4HealingItemCount + countPartyHeldHealingBerries(state);
      if (
        !isEpochBaseline &&
        this.#lastE4HealingItemCount !== null &&
        total < this.#lastE4HealingItemCount
      ) {
        const delta = Math.min(99, this.#lastE4HealingItemCount - total);
        if (delta > 0) {
          emitted.push({
            id: this.#nextId(),
            epoch: state.epoch,
            frame: state.frame,
            createdAtMs: state.updatedAtMs,
            payload: {
              type: "e4_item_used",
              count: delta,
              areaKey,
              areaName,
            },
          });
        }
      }
      this.#lastE4HealingItemCount = total;
    } else {
      this.#lastE4HealingItemCount = null;
    }
  }

  observe(state: LiveGameState): readonly DetectedEvent[] {
    const isNewEpoch = this.#activeEpoch !== state.epoch;
    if (isNewEpoch) {
      this.#resetLiveStateForEpoch(state.epoch);
    }
    const emitted: DetectedEvent[] = [];
    const areaKey = formatCanonicalAreaKey(
      state.location?.locationId ?? null,
      state.location?.mapHeaderId ?? null,
      getAreaKeyNamespace(state.profile),
    );
    const areaName = state.location?.name ?? null;
    if (state.scene === "booting" || state.scene === "title") {
      this.#activeBattle = null;
      // Platinum's Bag menu clears fieldActive (scene="title") while saveValid + e4HealingItemCount stay live.
      if (state.scene === "title" && typeof state.e4HealingItemCount === "number") {
        this.#observeE4HealingItems(
          state,
          areaKey,
          areaName,
          this.#awaitingPartyEpochBaseline,
          emitted,
        );
      } else {
        this.#lastE4HealingItemCount = null;
      }
      return emitted;
    }

    if (this.#recentCapturedBattles.length > 0) {
      this.#recentCapturedBattles = this.#recentCapturedBattles.filter(
        (entry) =>
          entry.epoch === state.epoch &&
          state.frame - entry.endedAtFrame <= RECENT_CAPTURE_WINDOW_FRAMES,
      );
    }

    if (
      !this.#challengeStarted &&
      !this.#challengeStartManuallySet &&
      state.hasPokeballs === true &&
      state.battle?.kind !== "tutorial"
    ) {
      this.#challengeStarted = true;
      emitted.push({
        id: this.#nextId(),
        epoch: state.epoch,
        frame: state.frame,
        createdAtMs: state.updatedAtMs,
        payload: {
          type: "challenge_started",
          trigger: "pokeballs_obtained",
          areaKey,
          areaName,
        },
      });
    }

    const partyConfirmed =
      state.partyUnsettled !== undefined ? !state.partyUnsettled : state.warning === null;
    const pcConfirmed =
      state.pcUnsettled !== undefined ? !state.pcUnsettled : state.warning === null;

    if (
      partyConfirmed &&
      state.trainer !== null &&
      state.trainer.badgeCount > 0 &&
      state.trainer.badgeCount <= 8 &&
      state.trainer.badgeCount !== this.#lastRecordedBadgeCount
    ) {
      const badgeCount = state.trainer.badgeCount;
      const badgesMask = state.trainer.badges & 0xff;
      this.#lastRecordedBadgeCount = badgeCount;
      emitted.push({
        id: this.#nextId(),
        epoch: state.epoch,
        frame: state.frame,
        createdAtMs: state.updatedAtMs,
        payload: {
          type: "badges_updated",
          badgeCount,
          badgesMask,
          areaKey,
          areaName,
        },
      });
    }

    let battleLostThisFrame = false;
    if (state.battle) {
      const b = state.battle;
      const isConsecutiveBattleAtSameDto =
        this.#activeBattle !== null &&
        this.#activeBattle.dtoAddr === b.dtoAddr &&
        ((this.#activeBattle.latestOutcome !== "in_progress" && b.outcome === "in_progress") ||
          this.#activeBattle.battleKind !== b.kind);
      if (
        this.#activeBattle &&
        (this.#activeBattle.dtoAddr !== b.dtoAddr || isConsecutiveBattleAtSameDto)
      ) {
        this.#finalizeBattle(this.#activeBattle, state, emitted);
        this.#activeBattle = null;
      }
      if (!this.#activeBattle) {
        const battleArea = resolveBattleArea(b, state);
        const enemiesByPid = new Map<number, EnemySnapshot>();
        for (const enemy of b.enemies) {
          enemiesByPid.set(enemy.pid, toEnemySnapshot(enemy));
        }
        this.#activeBattle = {
          battleId: this.#nextId(),
          dtoAddr: b.dtoAddr,
          encounterKind: toEncounterTrackKind(b.kind),
          battleKind: b.kind,
          areaKey: battleArea.areaKey,
          areaName: battleArea.areaName,
          mapHeaderId: battleArea.mapHeaderId,
          locationId: battleArea.locationId,
          enemiesByPid,
          primaryEnemy: pickPrimaryEnemy(b),
          caughtEnemy: b.outcome === "captured" ? pickCaughtEnemyFromBattlerIdx(b) : null,
          latestOutcome: b.outcome,
          caughtBattlerIdx: b.caughtBattlerIdx,
          caughtPokemonId: null,
          preallocatedEventId: null,
        };
      } else {
        for (const enemy of b.enemies) {
          this.#activeBattle.enemiesByPid.set(enemy.pid, toEnemySnapshot(enemy));
        }
        if (!this.#activeBattle.primaryEnemy) {
          this.#activeBattle.primaryEnemy = pickPrimaryEnemy(b);
        }
        if (b.caughtBattlerIdx !== 0) {
          this.#activeBattle.caughtBattlerIdx = b.caughtBattlerIdx;
        }
        if (b.outcome !== "in_progress") {
          if (b.outcome === "lose" && this.#activeBattle.latestOutcome !== "lose") {
            battleLostThisFrame = true;
          }
          this.#activeBattle.latestOutcome = b.outcome;
          if (b.outcome === "captured" && !this.#activeBattle.caughtEnemy) {
            this.#activeBattle.caughtEnemy = pickCaughtEnemyFromBattlerIdx(b);
          }
        }
      }
    } else if (this.#activeBattle) {
      if (this.#activeBattle.latestOutcome === "lose") {
        battleLostThisFrame = true;
      }
      this.#finalizeBattle(this.#activeBattle, state, emitted);
      this.#activeBattle = null;
    }

    if (partyConfirmed) {
      const isPartyEpochBaseline = this.#awaitingPartyEpochBaseline;
      this.#awaitingPartyEpochBaseline = false;
      const isPcEpochBaseline = this.#awaitingPcEpochBaseline;

      const currentInstanceKeys = new Set<string>();
      for (const mon of state.party) currentInstanceKeys.add(mon.instanceKey);
      if (pcConfirmed && state.currentBox !== null) {
        this.#awaitingPcEpochBaseline = false;
        for (const mon of state.boxedPokemon) currentInstanceKeys.add(mon.instanceKey);
      }

      const currentPartyRefs: {
        readonly known: KnownPokemon;
        readonly hp: number;
        readonly level: number;
      }[] = [];
      for (const mon of state.party) {
        if (this.isDebugIgnored(mon)) continue;
        const known = this.#processObservedMon(
          mon,
          state,
          isPartyEpochBaseline,
          currentInstanceKeys,
          areaKey,
          areaName,
          emitted,
        );
        currentPartyRefs.push({ known, hp: mon.hp, level: mon.level });
      }

      if (pcConfirmed && state.currentBox !== null) {
        for (const mon of state.boxedPokemon) {
          if (this.isDebugIgnored(mon)) continue;
          this.#processObservedMon(
            mon,
            state,
            isPcEpochBaseline,
            currentInstanceKeys,
            areaKey,
            areaName,
            emitted,
          );
        }
      }

      let faintedThisFrame = false;
      const nonEggParty = currentPartyRefs.filter(
        (item) => !item.known.isEgg && !this.#ignoredPokemonIds.has(item.known.pokemonId),
      );
      for (const { known, hp, level } of nonEggParty) {
        const prevHp = this.#lastHpByPokemonId.get(known.pokemonId);
        if (!isPartyEpochBaseline && prevHp !== undefined && prevHp > 0 && hp === 0) {
          faintedThisFrame = true;
          const activeEnemy = state.battle ? pickPrimaryEnemy(state.battle) : null;
          emitted.push({
            id: this.#nextId(),
            epoch: state.epoch,
            frame: state.frame,
            createdAtMs: state.updatedAtMs,
            payload: {
              type: "pokemon_fainted",
              pokemonId: known.pokemonId,
              speciesId: known.speciesId,
              speciesName: known.speciesName,
              displayName: known.displayName,
              level,
              areaKey: this.#activeBattle?.areaKey ?? areaKey,
              areaName: this.#activeBattle?.areaName ?? areaName,
              inBattle: state.battle !== null,
              battleKind: state.battle?.kind ?? null,
              opponentSpeciesId: activeEnemy?.speciesId ?? null,
              opponentSpeciesName: activeEnemy?.speciesName ?? null,
            },
          });
        }
        this.#lastHpByPokemonId.set(known.pokemonId, hp);
      }

      if (nonEggParty.length > 0 && nonEggParty.every((item) => item.hp === 0)) {
        if (
          !isPartyEpochBaseline &&
          !this.#partyWipedInCurrentStreak &&
          (faintedThisFrame || battleLostThisFrame)
        ) {
          this.#partyWipedInCurrentStreak = true;
          emitted.push({
            id: this.#nextId(),
            epoch: state.epoch,
            frame: state.frame,
            createdAtMs: state.updatedAtMs,
            payload: {
              type: "party_wipe_detected",
              areaKey: this.#activeBattle?.areaKey ?? areaKey,
              areaName: this.#activeBattle?.areaName ?? areaName,
              inBattle: state.battle !== null,
              battleKind: state.battle?.kind ?? null,
              faintedPokemonIds: nonEggParty.map((item) => item.known.pokemonId),
            },
          });
        }
      } else if (nonEggParty.some((item) => item.hp > 0)) {
        this.#partyWipedInCurrentStreak = false;
      }
      this.#observeE4HealingItems(state, areaKey, areaName, isPartyEpochBaseline, emitted);
    } else {
      this.#observeE4HealingItems(
        state,
        areaKey,
        areaName,
        this.#awaitingPartyEpochBaseline,
        emitted,
      );
    }

    return emitted;
  }
}
