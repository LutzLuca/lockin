import {
  DEFAULT_RUN_RULES,
  type AttemptEventPayload,
  type AttemptEventRecord,
  type DecodedBoxPokemon,
  type DecodedPartyPokemon,
  type LiveBattleState,
  type LiveGameState,
  type RunRules,
} from "@lockin/domain";

export function makeTestRules(overrides: Partial<RunRules> = {}): RunRules {
  return { ...DEFAULT_RUN_RULES, ...overrides };
}

export function makeTestPartyMon(
  overrides: Partial<DecodedPartyPokemon> = {},
): DecodedPartyPokemon {
  const pid = overrides.pid ?? 0x11111111;
  const otId = overrides.otId ?? 12345;
  const speciesId = overrides.speciesId ?? 166;
  const identityKey =
    overrides.identityKey ??
    `${pid.toString(16).padStart(8, "0")}:${otId.toString(16).padStart(8, "0")}`;
  const speciesName = overrides.speciesName ?? "LEDIAN";
  return {
    identityKey,
    instanceKey:
      overrides.instanceKey ?? `${identityKey}:${speciesId === 292 ? "shedinja" : "std"}`,
    pid,
    otId,
    speciesId,
    speciesName,
    nickname: overrides.nickname ?? speciesName,
    displayName: overrides.displayName ?? overrides.nickname ?? speciesName,
    isNicknamed: false,
    isEgg: false,
    isShiny: false,
    gender: "male",
    form: 0,
    abilityId: 1,
    abilityName: null,
    heldItemId: 0,
    heldItemName: null,
    metLocationId: 16,
    metLocationName: "Route 201",
    eggLocationId: 0,
    eggLocationName: null,
    metLevel: 5,
    originGameId: 12,
    slot: 0,
    level: 5,
    hp: 20,
    maxHp: 20,
    statusRaw: 0,
    statusConditions: [],
    ...overrides,
  };
}

export function makeTestBoxMon(overrides: Partial<DecodedBoxPokemon> = {}): DecodedBoxPokemon {
  const base = makeTestPartyMon(overrides);
  return {
    identityKey: base.identityKey,
    instanceKey: base.instanceKey,
    pid: base.pid,
    otId: base.otId,
    speciesId: base.speciesId,
    speciesName: base.speciesName,
    nickname: base.nickname,
    displayName: base.displayName,
    isNicknamed: base.isNicknamed,
    isEgg: base.isEgg,
    isShiny: base.isShiny,
    gender: base.gender,
    form: base.form,
    abilityId: base.abilityId,
    abilityName: base.abilityName,
    heldItemId: base.heldItemId,
    heldItemName: base.heldItemName,
    metLocationId: base.metLocationId,
    metLocationName: base.metLocationName,
    eggLocationId: base.eggLocationId,
    eggLocationName: base.eggLocationName,
    metLevel: base.metLevel,
    originGameId: base.originGameId,
    box: overrides.box ?? 0,
    boxName: overrides.boxName ?? "BOX 1",
    slot: overrides.slot ?? 0,
  };
}

export function makeTestLiveState(overrides: Partial<LiveGameState> = {}): LiveGameState {
  return {
    profile: "cpud_rev0",
    epoch: 1,
    seq: 1,
    frame: 100,
    updatedAtMs: 1_700_000_050_000,
    scene: "overworld",
    trainer: { tid: 12345, sid: 54321, badges: 0, badgeCount: 0, bossProgressMask: 0 },
    location: { mapHeaderId: 356, locationId: 17, name: "Route 202", settled: true },
    hasPokeballs: true,
    e4HealingItemCount: null,
    repelSteps: 0,
    party: [],
    boxedCount: 0,
    currentBox: 0,
    boxedPokemon: [],
    battle: null,
    warning: null,
    ...overrides,
  };
}

export function makeTestWildBattle(overrides: Partial<LiveBattleState> = {}): LiveBattleState {
  return {
    dtoAddr: 0x022c0000,
    kind: "wild",
    isDouble: false,
    isPartner: false,
    inLiveLoop: true,
    battleType: 0,
    outcome: "in_progress",
    rawOutcomeCode: 0,
    mapHeaderId: 3,
    locationId: 16,
    locationName: "Route 201",
    caughtBattlerIdx: 1,
    activeSlots: [0, 0, 6, 6],
    enemies: [
      makeTestPartyMon({
        pid: 0x11112222,
        speciesId: 396,
        speciesName: "STARALILI",
        level: 3,
        hp: 15,
        maxHp: 15,
      }),
    ],
    activeEnemyIndices: [0],
    seenEnemyIndices: [0],
    trainerId: null,
    ...overrides,
  };
}

export function makeChallengeStartedPayload(
  areaKey = "loc:17",
  areaName = "Route 202",
  trigger: Extract<
    AttemptEventPayload,
    { readonly type: "challenge_started" }
  >["trigger"] = "pokeballs_obtained",
): Extract<AttemptEventPayload, { readonly type: "challenge_started" }> {
  return { type: "challenge_started", trigger, areaKey, areaName };
}

export function makePokemonObtainedPayload(
  overrides: Partial<Extract<AttemptEventPayload, { readonly type: "pokemon_obtained" }>> & {
    readonly pokemonId: string;
    readonly speciesId: number;
    readonly speciesName: string;
  },
): Extract<AttemptEventPayload, { readonly type: "pokemon_obtained" }> {
  const identityKey = overrides.identityKey ?? `${overrides.pokemonId}:1`;
  const areaName = overrides.areaName ?? "Route 201";
  return {
    type: "pokemon_obtained",
    identityKey,
    instanceKey: overrides.instanceKey ?? `${identityKey}:0`,
    nickname: overrides.nickname ?? overrides.speciesName,
    displayName: overrides.displayName ?? overrides.nickname ?? overrides.speciesName,
    isShiny: false,
    isEgg: false,
    metLocationId: 16,
    metLocationName: overrides.metLocationName ?? areaName,
    eggLocationId: 0,
    eggLocationName: null,
    originKind: "wild_capture",
    areaKey: "loc:16",
    areaName,
    sourcePokemonId: null,
    sourceSpeciesId: null,
    linkedEncounterEventId: null,
    ...overrides,
  };
}

export function makeEncounterResolvedPayload(
  overrides: Partial<Extract<AttemptEventPayload, { readonly type: "encounter_resolved" }>> & {
    readonly areaKey: string;
    readonly areaName: string;
    readonly speciesId: number;
    readonly speciesName: string;
    readonly outcome: Extract<
      AttemptEventPayload,
      { readonly type: "encounter_resolved" }
    >["outcome"];
  },
): Extract<AttemptEventPayload, { readonly type: "encounter_resolved" }> {
  return {
    type: "encounter_resolved",
    mapHeaderId: 356,
    locationId: 17,
    encounterKind: "wild",
    level: 4,
    isShiny: false,
    caughtPokemonId: null,
    ...overrides,
  };
}

export function makePokemonFaintedPayload(
  overrides: Partial<Extract<AttemptEventPayload, { readonly type: "pokemon_fainted" }>> & {
    readonly pokemonId: string;
    readonly speciesId: number;
    readonly speciesName: string;
  },
): Extract<AttemptEventPayload, { readonly type: "pokemon_fainted" }> {
  return {
    type: "pokemon_fainted",
    displayName: overrides.displayName ?? overrides.speciesName,
    level: 5,
    areaKey: "loc:17",
    areaName: "Route 202",
    inBattle: true,
    battleKind: "wild",
    opponentSpeciesId: null,
    opponentSpeciesName: null,
    ...overrides,
  };
}

export function makeAttemptEventRecord(
  seq: number,
  payload: AttemptEventPayload,
  overrides: Partial<AttemptEventRecord> = {},
): AttemptEventRecord {
  return {
    id: overrides.id ?? `ev-${seq}`,
    attemptId: "attempt-1",
    seq,
    source: payload.type === "player_correction" ? "player" : "auto",
    epoch: 1,
    frame: seq * 60,
    createdAtMs: 1_700_000_000_000 + seq * 1000,
    observedServerSeq: 0,
    observedRoomKey: null,
    payload,
    ...overrides,
  };
}
