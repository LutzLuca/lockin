import { randomUUID } from "node:crypto";
import type {
  AttemptEventPayload,
  AttemptEventRecord,
  BattleKind,
  BattleOutcome,
  DecodedPokemonSummary,
  EncounterTrackKind,
  LiveBattleState,
  LiveGameState,
  PlayerCorrectionPayload,
  PokemonOriginKind,
} from "@lockin/domain";
import { platinumMapLabels } from "../gen4/tables.ts";

const SHEDINJA_SPECIES_ID = 292;
const RECENT_CAPTURE_WINDOW_FRAMES = 180;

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

export function formatCanonicalAreaKey(
  locationId: number | null,
  mapHeaderId: number | null,
): string | null {
  if (locationId !== null && locationId >= 0) return `loc:${locationId}`;
  if (mapHeaderId !== null && mapHeaderId >= 0) return `map:${mapHeaderId}`;
  return null;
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

function resolveBattleArea(
  battle: LiveBattleState,
  state: LiveGameState,
): {
  readonly areaKey: string;
  readonly areaName: string;
  readonly mapHeaderId: number;
  readonly locationId: number | null;
} {
  const mappedLocId = platinumMapLabels[battle.mapHeaderId];
  const locationId = mappedLocId !== undefined ? mappedLocId : (state.location?.locationId ?? null);
  const areaKey =
    formatCanonicalAreaKey(locationId, battle.mapHeaderId) ??
    formatCanonicalAreaKey(
      state.location?.locationId ?? null,
      state.location?.mapHeaderId ?? null,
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
  readonly #capturedNonShinyAreaKinds = new Set<string>();
  readonly #lastHpByPokemonId = new Map<string, number>();

  #challengeStarted = false;
  #challengeStartManuallySet = false;
  #activeEpoch: number | null = null;
  #activeBattle: PendingBattle | null = null;
  #recentCapturedBattle: RecentCapturedBattle | null = null;
  #partyWipedInCurrentStreak = false;

  constructor(
    existingEvents: readonly AttemptEventRecord[] = [],
    nextId: () => string = randomUUID,
  ) {
    this.#nextId = nextId;
    for (const record of existingEvents) {
      this.#applyHistoricalEvent(record.payload);
    }
  }

  applyPlayerCorrection(payload: PlayerCorrectionPayload): void {
    this.#applyHistoricalEvent(payload);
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

  #applyHistoricalEvent(payload: AttemptEventPayload): void {
    switch (payload.type) {
      case "challenge_started": {
        this.#challengeStarted = true;
        return;
      }
      case "pokemon_obtained": {
        const pidPart = payload.identityKey.split(":")[0] ?? "0";
        const pid = Number.parseInt(pidPart, 16) >>> 0;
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
        if (payload.areaKey && !payload.isShiny) {
          if (payload.originKind === "wild_capture") {
            this.#capturedNonShinyAreaKinds.add(`${payload.areaKey}:wild`);
          } else if (payload.originKind === "static_capture") {
            this.#capturedNonShinyAreaKinds.add(`${payload.areaKey}:static`);
          } else if (payload.originKind === "safari_capture") {
            this.#capturedNonShinyAreaKinds.add(`${payload.areaKey}:safari`);
          } else if (payload.originKind === "roaming_capture") {
            this.#capturedNonShinyAreaKinds.add(`${payload.areaKey}:roaming`);
          }
        }
        return;
      }
      case "pokemon_updated": {
        const known = this.#knownByPokemonId.get(payload.pokemonId);
        if (!known) return;
        known.speciesId = payload.toSpeciesId;
        known.speciesName = payload.toSpeciesName;
        known.nickname = payload.nickname;
        known.displayName = payload.displayName;
        if (payload.change === "hatched") {
          known.isEgg = false;
        }
        return;
      }
      case "encounter_resolved": {
        if (payload.outcome === "captured" && !payload.isShiny) {
          this.#capturedNonShinyAreaKinds.add(`${payload.areaKey}:${payload.encounterKind}`);
        }
        return;
      }
      case "player_correction": {
        if (payload.action === "set_challenge_started") {
          this.#challengeStarted = payload.started;
          this.#challengeStartManuallySet = true;
        }
        return;
      }
      case "pokemon_fainted":
      case "party_wipe_detected": {
        return;
      }
    }
  }

  #resetLiveStateForEpoch(epoch: number): void {
    this.#activeEpoch = epoch;
    this.#activeBattle = null;
    this.#recentCapturedBattle = null;
    this.#lastHpByPokemonId.clear();
    this.#partyWipedInCurrentStreak = false;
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
      this.#capturedNonShinyAreaKinds.has(areaKindKey)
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

    if (effectiveOutcome === "captured") {
      if (!resolvedEnemy.isShiny) {
        this.#capturedNonShinyAreaKinds.add(areaKindKey);
      }
      if (battle.caughtPokemonId === null) {
        this.#recentCapturedBattle = {
          eventId,
          encounterKind,
          areaKey: battle.areaKey,
          areaName: battle.areaName,
          epoch: state.epoch,
          endedAtFrame: state.frame,
          enemyPids: new Set(battle.enemiesByPid.keys()),
        };
      }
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
      // If a traded egg hatched under a new OTID, bind its new instanceKey to the same pokemonId.
      if (existing.instanceKey !== mon.instanceKey) {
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
      !isNewEpoch &&
      this.#recentCapturedBattle !== null &&
      this.#recentCapturedBattle.epoch === state.epoch &&
      state.frame - this.#recentCapturedBattle.endedAtFrame <= RECENT_CAPTURE_WINDOW_FRAMES &&
      this.#recentCapturedBattle.enemyPids.has(mon.pid)
        ? this.#recentCapturedBattle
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
      this.#recentCapturedBattle = null;
    } else if (
      this.#knownByInstance.size === 0 &&
      state.currentBox !== null &&
      state.party.length === 1 &&
      state.boxedCount === 0 &&
      !this.#challengeStarted &&
      (state.trainer?.badgeCount ?? 0) === 0 &&
      state.scene === "overworld" &&
      !mon.isEgg
    ) {
      originKind = "starter";
    }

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

    if (originAreaKey && !mon.isShiny) {
      if (originKind === "wild_capture") {
        this.#capturedNonShinyAreaKinds.add(`${originAreaKey}:wild`);
      } else if (originKind === "static_capture") {
        this.#capturedNonShinyAreaKinds.add(`${originAreaKey}:static`);
      } else if (originKind === "safari_capture") {
        this.#capturedNonShinyAreaKinds.add(`${originAreaKey}:safari`);
      } else if (originKind === "roaming_capture") {
        this.#capturedNonShinyAreaKinds.add(`${originAreaKey}:roaming`);
      }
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

  observe(state: LiveGameState): readonly DetectedEvent[] {
    if (state.scene === "booting" || state.scene === "title") {
      return [];
    }

    const emitted: DetectedEvent[] = [];
    const isNewEpoch = this.#activeEpoch !== state.epoch;
    if (isNewEpoch) {
      this.#resetLiveStateForEpoch(state.epoch);
    }

    if (
      this.#recentCapturedBattle &&
      (this.#recentCapturedBattle.epoch !== state.epoch ||
        state.frame - this.#recentCapturedBattle.endedAtFrame > RECENT_CAPTURE_WINDOW_FRAMES)
    ) {
      this.#recentCapturedBattle = null;
    }

    const areaKey = formatCanonicalAreaKey(
      state.location?.locationId ?? null,
      state.location?.mapHeaderId ?? null,
    );
    const areaName = state.location?.name ?? null;

    if (
      !this.#challengeStarted &&
      !this.#challengeStartManuallySet &&
      state.hasPokeballs === true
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

    let battleLostThisFrame = false;
    if (state.battle) {
      const b = state.battle;
      if (this.#activeBattle && this.#activeBattle.dtoAddr !== b.dtoAddr) {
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

    const partyConfirmed = state.warning === null;
    if (partyConfirmed) {
      const currentInstanceKeys = new Set<string>();
      for (const mon of state.party) currentInstanceKeys.add(mon.instanceKey);
      if (state.currentBox !== null) {
        for (const mon of state.boxedPokemon) currentInstanceKeys.add(mon.instanceKey);
      }

      const currentPartyRefs: {
        readonly known: KnownPokemon;
        readonly hp: number;
        readonly level: number;
      }[] = [];
      for (const mon of state.party) {
        const known = this.#processObservedMon(
          mon,
          state,
          isNewEpoch,
          currentInstanceKeys,
          areaKey,
          areaName,
          emitted,
        );
        currentPartyRefs.push({ known, hp: mon.hp, level: mon.level });
      }

      if (state.currentBox !== null) {
        for (const mon of state.boxedPokemon) {
          this.#processObservedMon(
            mon,
            state,
            isNewEpoch,
            currentInstanceKeys,
            areaKey,
            areaName,
            emitted,
          );
        }
      }

      let faintedThisFrame = false;
      const nonEggParty = currentPartyRefs.filter((item) => !item.known.isEgg);
      for (const { known, hp, level } of nonEggParty) {
        const prevHp = this.#lastHpByPokemonId.get(known.pokemonId);
        if (!isNewEpoch && prevHp !== undefined && prevHp > 0 && hp === 0) {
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
          !isNewEpoch &&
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
    }

    return emitted;
  }
}
