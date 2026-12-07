import {
  DEFAULT_ROOM_SETUP,
  DEFAULT_RUN_RULES,
  type AttemptEventPayload,
  type LiveGameState,
  type MemberPresence,
  type MemberRunBinding,
  type RoomLogEntry,
  type RoomMemberInfo,
  type RoomSummary,
  type RunRules,
  type SoulLinkOverridePayload,
} from "@lockin/domain";
import { describe, expect, it } from "vitest";
import { LiveObservationDetector } from "./detector.ts";
import { projectSoulLinkState } from "./soul-link-projector.ts";

function makeRules(overrides: Partial<RunRules> = {}): RunRules {
  return { ...DEFAULT_RUN_RULES, ...overrides };
}

function makeRoom(rules: Partial<RunRules> = {}): RoomSummary {
  return {
    roomCode: "K7P9M-2XQ4V",
    name: "Platinum Link",
    hostMemberId: "alice",
    phase: "active",
    setup: DEFAULT_ROOM_SETUP,
    rules: makeRules(rules),
    activeRunNumber: 1,
    nextRunVotes: [],
    createdAtMs: 1000,
    updatedAtMs: 1000,
  };
}

function makeMembers(...names: readonly [string, string][]): RoomMemberInfo[] {
  return names.map(([memberId, displayName], idx) => ({
    memberId,
    displayName,
    joinedAtMs: 1000 + idx * 10,
    leftAtMs: null,
  }));
}

function makeBindings(...pairs: readonly [string, string][]): MemberRunBinding[] {
  return pairs.map(([memberId, attemptId]) => ({
    runNumber: 1,
    memberId,
    attemptId,
    updatedAtMs: 1000,
  }));
}

function makeAttemptLogEntry(params: {
  readonly serverSeq: number;
  readonly entryId: string;
  readonly memberId: string;
  readonly attemptId: string;
  readonly clientSeq: number;
  readonly observedServerSeq: number;
  readonly payload: AttemptEventPayload;
}): RoomLogEntry {
  return {
    serverSeq: params.serverSeq,
    entryId: params.entryId,
    receivedAtMs: 2000 + params.serverSeq * 10,
    payload: {
      kind: "attempt_event",
      eventId: params.entryId,
      runNumber: 1,
      memberId: params.memberId,
      attemptId: params.attemptId,
      clientSeq: params.clientSeq,
      source: "auto",
      epoch: 1,
      frame: params.serverSeq * 10,
      createdAtMs: 2000 + params.serverSeq * 10,
      observedServerSeq: params.observedServerSeq,
      payload: params.payload,
    },
  };
}

function makeOverrideLogEntry(
  serverSeq: number,
  entryId: string,
  byMemberId: string,
  override: SoulLinkOverridePayload,
): RoomLogEntry {
  return {
    serverSeq,
    entryId,
    receivedAtMs: 2000 + serverSeq * 10,
    payload: {
      kind: "link_override",
      runNumber: 1,
      byMemberId,
      override,
    },
  };
}

function makeStarterPayload(
  pokemonId: string,
  speciesId: number,
  name: string,
): AttemptEventPayload {
  return {
    type: "pokemon_obtained",
    pokemonId,
    identityKey: `${pokemonId}:1`,
    instanceKey: `${pokemonId}:1:0`,
    speciesId,
    speciesName: name,
    nickname: name,
    displayName: name,
    isShiny: false,
    isEgg: false,
    metLocationId: 16,
    metLocationName: "Route 201",
    eggLocationId: 0,
    eggLocationName: null,
    originKind: "starter",
    areaKey: "starter",
    areaName: "Starter",
    sourcePokemonId: null,
    sourceSpeciesId: null,
    linkedEncounterEventId: null,
  };
}

function makeWildPayload(
  pokemonId: string,
  speciesId: number,
  name: string,
  areaKey: string,
  areaName: string,
): Extract<AttemptEventPayload, { readonly type: "pokemon_obtained" }> {
  return {
    type: "pokemon_obtained",
    pokemonId,
    identityKey: `${pokemonId}:1`,
    instanceKey: `${pokemonId}:1:0`,
    speciesId,
    speciesName: name,
    nickname: name,
    displayName: name,
    isShiny: false,
    isEgg: false,
    metLocationId: 17,
    metLocationName: areaName,
    eggLocationId: 0,
    eggLocationName: null,
    originKind: "wild_capture",
    areaKey,
    areaName,
    sourcePokemonId: null,
    sourceSpeciesId: null,
    linkedEncounterEventId: null,
  };
}

function makeLiveStateWithParty(
  party: readonly {
    readonly slot: number;
    readonly instanceKey: string;
    readonly speciesId: number;
    readonly speciesName: string;
    readonly displayName: string;
    readonly hp?: number;
  }[],
  inBattle = false,
): LiveGameState {
  return {
    profile: "cpud_rev0",
    epoch: 1,
    seq: 1,
    frame: 500,
    updatedAtMs: 5000,
    scene: inBattle ? "battle" : "overworld",
    trainer: { tid: 12345, sid: 1, badges: 0, badgeCount: 0, bossProgressMask: 0 },
    location: { mapHeaderId: 16, locationId: 16, name: "Route 201", settled: true },
    hasPokeballs: true,
    e4HealingItemCount: null,
    repelSteps: 0,
    party: party.map((m) => ({
      slot: m.slot,
      identityKey: m.instanceKey,
      instanceKey: m.instanceKey,
      pid: m.slot + 100,
      otId: 12345,
      speciesId: m.speciesId,
      speciesName: m.speciesName,
      nickname: m.displayName,
      displayName: m.displayName,
      isNicknamed: m.displayName !== m.speciesName,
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
      metLevel: 3,
      originGameId: 12,
      level: 5,
      hp: m.hp ?? 20,
      maxHp: 20,
      statusRaw: 0,
      statusConditions: [],
    })),
    boxedCount: 0,
    currentBox: 0,
    boxedPokemon: [],
    battle: inBattle
      ? {
          dtoAddr: 0x02250000,
          kind: "trainer",
          isDouble: false,
          isPartner: false,
          inLiveLoop: true,
          battleType: 1,
          outcome: "in_progress",
          rawOutcomeCode: 0,
          mapHeaderId: 16,
          locationId: 16,
          locationName: "Route 201",
          trainerId: 1,
          caughtBattlerIdx: 0,
          activeSlots: [0, 0, 0, 0],
          enemies: [],
          activeEnemyIndices: [],
          seenEnemyIndices: [],
        }
      : null,
    warning: null,
  };
}

function makeMemberPresence(
  memberId: string,
  attemptId: string,
  party: readonly {
    readonly slot: number;
    readonly instanceKey: string;
    readonly speciesId: number;
    readonly speciesName: string;
    readonly displayName: string;
  }[],
  scene: "overworld" | "battle" | "title" = "overworld",
  connected = true,
): ReadonlyMap<string, MemberPresence> {
  return new Map([
    [
      memberId,
      {
        memberId,
        connected,
        lobbyState: null,
        telemetry: connected
          ? {
              runNumber: 1,
              attemptId,
              scene,
              areaKey: "loc:16",
              areaName: "Route 201",
              badgeCount: 0,
              battle: null,
              party: party.map((m) => ({
                ...m,
                level: 5,
                hp: 20,
                maxHp: 20,
                isShiny: false,
                isEgg: false,
                primaryTypeId: 0,
                primaryTypeName: "Normal",
                statusConditions: [],
              })),
              overLevelCapInstanceKeys: [],
              updatedAtMs: 5000,
            }
          : null,
      },
    ],
  ]);
}

function makeStaticPayload(
  pokemonId: string,
  speciesId: number,
  name: string,
  areaKey: string,
  areaName: string,
): AttemptEventPayload {
  return {
    ...makeWildPayload(pokemonId, speciesId, name, areaKey, areaName),
    originKind: "static_capture",
  };
}

describe("projectSoulLinkState", () => {
  it("Acceptance Gate #1: reproduces the Starly shared-dupe race identically across both upload orders", () => {
    const room = makeRoom({ sharedDupesClause: true, primaryTypeClause: false });
    const members = makeMembers(["alice", "Alice"], ["bob", "Bob"]);
    const bindings = makeBindings(["alice", "att-a"], ["bob", "att-b"]);

    const startA: AttemptEventPayload = {
      type: "challenge_started",
      trigger: "pokeballs_obtained",
      areaKey: "loc:16",
      areaName: "Route 201",
    };
    const startB: AttemptEventPayload = { ...startA };
    const aliceCatchesStarly: AttemptEventPayload = {
      type: "pokemon_obtained",
      pokemonId: "a-starly",
      identityKey: "a1:1",
      instanceKey: "a1:1:0",
      speciesId: 396,
      speciesName: "Starly",
      nickname: "Starly",
      displayName: "Starly",
      isShiny: false,
      isEgg: false,
      metLocationId: 16,
      metLocationName: "Route 201",
      eggLocationId: 0,
      eggLocationName: null,
      originKind: "wild_capture",
      areaKey: "loc:16",
      areaName: "Route 201",
      sourcePokemonId: null,
      sourceSpeciesId: null,
      linkedEncounterEventId: null,
    };
    const bobFleesStarly: AttemptEventPayload = {
      type: "encounter_resolved",
      areaKey: "loc:17",
      areaName: "Route 202",
      mapHeaderId: 17,
      locationId: 17,
      encounterKind: "wild",
      speciesId: 396,
      speciesName: "Starly",
      level: 3,
      isShiny: false,
      outcome: "fled",
      caughtPokemonId: null,
    };

    // Case 1A: Alice's Starly was already visible (serverSeq 3) when Bob fled Starly (observedServerSeq 3) -> reroll!
    const syncedLog: RoomLogEntry[] = [
      makeAttemptLogEntry({
        serverSeq: 1,
        entryId: "a-start",
        memberId: "alice",
        attemptId: "att-a",
        clientSeq: 1,
        observedServerSeq: 0,
        payload: startA,
      }),
      makeAttemptLogEntry({
        serverSeq: 2,
        entryId: "b-start",
        memberId: "bob",
        attemptId: "att-b",
        clientSeq: 1,
        observedServerSeq: 1,
        payload: startB,
      }),
      makeAttemptLogEntry({
        serverSeq: 3,
        entryId: "a-catch",
        memberId: "alice",
        attemptId: "att-a",
        clientSeq: 2,
        observedServerSeq: 2,
        payload: aliceCatchesStarly,
      }),
      makeAttemptLogEntry({
        serverSeq: 4,
        entryId: "b-flee",
        memberId: "bob",
        attemptId: "att-b",
        clientSeq: 2,
        observedServerSeq: 3,
        payload: bobFleesStarly,
      }),
    ];

    const syncedProj = projectSoulLinkState({
      room,
      runNumber: 1,
      localMemberId: "bob",
      members,
      bindings,
      logEntries: syncedLog,
    });
    const bobRoute202 = syncedProj.members
      .find((m) => m.memberId === "bob")
      ?.tracker?.areaSlots.find((s) => s.slotKey === "loc:17:wild:0");
    expect(bobRoute202?.status).toBe("open");
    expect(bobRoute202?.rerolls).toHaveLength(1);

    const startEntryA = syncedLog[0];
    const startEntryB = syncedLog[1];
    if (!startEntryA || !startEntryB) throw new Error("Missing start log entries");

    // Case 1B: Offline race — Bob fled Starly while only having observed serverSeq 2 (before Alice's catch).
    // Verify BOTH upload orders produce the exact same outcome (Route 202 failed on both clients).
    const orderAliceFirst: RoomLogEntry[] = [
      startEntryA,
      startEntryB,
      makeAttemptLogEntry({
        serverSeq: 3,
        entryId: "a-catch",
        memberId: "alice",
        attemptId: "att-a",
        clientSeq: 2,
        observedServerSeq: 2,
        payload: aliceCatchesStarly,
      }),
      makeAttemptLogEntry({
        serverSeq: 4,
        entryId: "b-flee",
        memberId: "bob",
        attemptId: "att-b",
        clientSeq: 2,
        observedServerSeq: 2,
        payload: bobFleesStarly,
      }),
    ];
    const orderBobFirst: RoomLogEntry[] = [
      startEntryA,
      startEntryB,
      makeAttemptLogEntry({
        serverSeq: 3,
        entryId: "b-flee",
        memberId: "bob",
        attemptId: "att-b",
        clientSeq: 2,
        observedServerSeq: 2,
        payload: bobFleesStarly,
      }),
      makeAttemptLogEntry({
        serverSeq: 4,
        entryId: "a-catch",
        memberId: "alice",
        attemptId: "att-a",
        clientSeq: 2,
        observedServerSeq: 2,
        payload: aliceCatchesStarly,
      }),
    ];

    const projOrder1 = projectSoulLinkState({
      room,
      runNumber: 1,
      localMemberId: "alice",
      members,
      bindings,
      logEntries: orderAliceFirst,
    });
    const projOrder2 = projectSoulLinkState({
      room,
      runNumber: 1,
      localMemberId: "bob",
      members,
      bindings,
      logEntries: orderBobFirst,
    });

    const slot1 = projOrder1.members
      .find((m) => m.memberId === "bob")
      ?.tracker?.areaSlots.find((s) => s.slotKey === "loc:17:wild:0");
    const slot2 = projOrder2.members
      .find((m) => m.memberId === "bob")
      ?.tracker?.areaSlots.find((s) => s.slotKey === "loc:17:wild:0");
    expect(slot1?.status).toBe("failed");
    expect(slot2?.status).toBe("failed");
  });

  it("Acceptance Gate #2: shared-duplicate catch keeps route open so a subsequent flee is detected and resolves the route", () => {
    // Verify detector does not suppress follow-up flee when the caught species was externally excluded.
    let idSeq = 0;
    const detector = new LiveObservationDetector([], () => `det-${++idSeq}`, {
      externalExcludedFamilies: new Set([396]),
    });

    // Simulate Bob receiving Poké Balls, then catching a duplicate Starly on Route 202, then fleeing Bidoof on Route 202.
    const baseState = makeLiveStateWithParty([
      {
        slot: 0,
        instanceKey: "starter:1",
        speciesId: 387,
        speciesName: "Turtwig",
        displayName: "Turtwig",
      },
    ]);
    detector.observe({ ...baseState, frame: 100 });

    const starterTemplate = baseState.party[0];
    if (!starterTemplate) throw new Error("Missing starter template");

    const starlyEnemy = {
      ...starterTemplate,
      slot: 0,
      pid: 999,
      identityKey: "3e7:1",
      instanceKey: "3e7:1:0",
      speciesId: 396,
      speciesName: "Starly",
      nickname: "Starly",
      displayName: "Starly",
    };

    const starlyBattleObj = {
      dtoAddr: 0x02251000,
      kind: "wild" as const,
      isDouble: false,
      isPartner: false,
      inLiveLoop: true,
      battleType: 0,
      outcome: "in_progress" as const,
      rawOutcomeCode: 0,
      mapHeaderId: 17,
      locationId: 17,
      locationName: "Route 202",
      trainerId: 0,
      caughtBattlerIdx: 0,
      activeSlots: [0, 0, 0, 0],
      enemies: [starlyEnemy],
      activeEnemyIndices: [0],
      seenEnemyIndices: [0],
    };

    const wildStarlyBattle: LiveGameState = {
      ...baseState,
      frame: 120,
      scene: "battle",
      location: { mapHeaderId: 17, locationId: 17, name: "Route 202", settled: true },
      battle: starlyBattleObj,
    };
    detector.observe(wildStarlyBattle);

    // Starly captured into party slot 1.
    const caughtStarly = starlyEnemy;
    detector.observe({
      ...wildStarlyBattle,
      frame: 140,
      party: [...baseState.party, { ...caughtStarly, slot: 1 }],
      battle: { ...starlyBattleObj, outcome: "captured" },
    });
    // Back to overworld.
    detector.observe({
      ...baseState,
      frame: 160,
      location: { mapHeaderId: 17, locationId: 17, name: "Route 202", settled: true },
      party: [...baseState.party, { ...caughtStarly, slot: 1 }],
      battle: null,
    });

    // Next encounter on Route 202: wild Bidoof, fled!
    const bidoofBattleObj = {
      dtoAddr: 0x02252000,
      kind: "wild" as const,
      isDouble: false,
      isPartner: false,
      inLiveLoop: true,
      battleType: 0,
      outcome: "in_progress" as const,
      rawOutcomeCode: 0,
      mapHeaderId: 17,
      locationId: 17,
      locationName: "Route 202",
      trainerId: 0,
      caughtBattlerIdx: 0,
      activeSlots: [0, 0, 0, 0],
      enemies: [
        {
          ...starterTemplate,
          slot: 0,
          pid: 888,
          identityKey: "378:1",
          instanceKey: "378:1:0",
          speciesId: 399,
          speciesName: "Bidoof",
          nickname: "Bidoof",
          displayName: "Bidoof",
        },
      ],
      activeEnemyIndices: [0],
      seenEnemyIndices: [0],
    };
    const wildBidoofBattle: LiveGameState = {
      ...baseState,
      frame: 180,
      scene: "battle",
      location: { mapHeaderId: 17, locationId: 17, name: "Route 202", settled: true },
      party: [...baseState.party, { ...caughtStarly, slot: 1 }],
      battle: bidoofBattleObj,
    };
    detector.observe(wildBidoofBattle);
    detector.observe({
      ...wildBidoofBattle,
      frame: 190,
      battle: { ...bidoofBattleObj, outcome: "fled" },
    });
    const fleeEmitted = detector.observe({
      ...baseState,
      frame: 200,
      location: { mapHeaderId: 17, locationId: 17, name: "Route 202", settled: true },
      party: [...baseState.party, { ...caughtStarly, slot: 1 }],
      battle: null,
    });
    expect(
      fleeEmitted.some(
        (e) =>
          e.payload.type === "encounter_resolved" &&
          e.payload.speciesId === 399 &&
          e.payload.outcome === "fled",
      ),
    ).toBe(true);
  });

  it("Acceptance Gate #3: 3-player linked death grants mid-battle grace only to the survivor in that battle and retires after battle", () => {
    const room = makeRoom();
    const members = makeMembers(["alice", "Alice"], ["bob", "Bob"], ["carol", "Carol"]);
    const bindings = makeBindings(["alice", "att-a"], ["bob", "att-b"], ["carol", "att-c"]);

    const logEntries: RoomLogEntry[] = [
      makeAttemptLogEntry({
        serverSeq: 1,
        entryId: "a-s",
        memberId: "alice",
        attemptId: "att-a",
        clientSeq: 1,
        observedServerSeq: 0,
        payload: makeStarterPayload("a-turtwig", 387, "Turtwig"),
      }),
      makeAttemptLogEntry({
        serverSeq: 2,
        entryId: "b-s",
        memberId: "bob",
        attemptId: "att-b",
        clientSeq: 1,
        observedServerSeq: 1,
        payload: makeStarterPayload("b-chimchar", 390, "Chimchar"),
      }),
      makeAttemptLogEntry({
        serverSeq: 3,
        entryId: "c-s",
        memberId: "carol",
        attemptId: "att-c",
        clientSeq: 1,
        observedServerSeq: 2,
        payload: makeStarterPayload("c-piplup", 393, "Piplup"),
      }),
      makeAttemptLogEntry({
        serverSeq: 4,
        entryId: "b-start",
        memberId: "bob",
        attemptId: "att-b",
        clientSeq: 2,
        observedServerSeq: 3,
        payload: {
          type: "challenge_started",
          trigger: "pokeballs_obtained",
          areaKey: "loc:16",
          areaName: "Route 201",
        },
      }),
      makeAttemptLogEntry({
        serverSeq: 5,
        entryId: "b-death",
        memberId: "bob",
        attemptId: "att-b",
        clientSeq: 3,
        observedServerSeq: 4,
        payload: {
          type: "pokemon_fainted",
          pokemonId: "b-chimchar",
          speciesId: 390,
          speciesName: "Chimchar",
          displayName: "Chimchar",
          level: 8,
          areaKey: "loc:17",
          areaName: "Route 202",
          inBattle: true,
          battleKind: "trainer",
          opponentSpeciesId: 403,
          opponentSpeciesName: "Shinx",
        },
      }),
    ];

    const aliceInBattleState = makeLiveStateWithParty(
      [
        {
          slot: 0,
          instanceKey: "a-turtwig:1:0",
          speciesId: 387,
          speciesName: "Turtwig",
          displayName: "Turtwig",
        },
      ],
      true,
    );

    // Alice is in battle B1 when Bob's Chimchar dies (even after reconnecting mid-battle B1):
    const aliceDuringBattle = projectSoulLinkState({
      room,
      runNumber: 1,
      localMemberId: "alice",
      members,
      bindings,
      logEntries,
      localLiveState: aliceInBattleState,
      activeBattleId: "battle-1",
      battleGraceRecords: [
        {
          deathEventId: "b-death",
          memberId: "alice",
          pokemonId: "a-turtwig",
          battleId: "battle-1",
        },
      ],
    });
    const aliceProj = aliceDuringBattle.members.find((m) => m.memberId === "alice");
    const carolProj = aliceDuringBattle.members.find((m) => m.memberId === "carol");
    expect(aliceProj?.pokemonEffectiveStatus["a-turtwig"]).toBe("linked_dead_grace");
    expect(carolProj?.pokemonEffectiveStatus["c-piplup"]).toBe("linked_dead");
    expect(aliceDuringBattle.warnings.some((w) => w.code === "linked_dead_grace")).toBe(true);
    expect(aliceDuringBattle.warnings.some((w) => w.code === "linked_dead_in_party")).toBe(false);

    // Once Alice finishes battle B1 (activeBattleId = null) and is back in overworld with Turtwig still in party:
    const aliceAfterBattle = projectSoulLinkState({
      room,
      runNumber: 1,
      localMemberId: "alice",
      members,
      bindings,
      logEntries,
      localLiveState: makeLiveStateWithParty(
        [
          {
            slot: 0,
            instanceKey: "a-turtwig:1:0",
            speciesId: 387,
            speciesName: "Turtwig",
            displayName: "Turtwig",
          },
        ],
        false,
      ),
      activeBattleId: null,
      battleGraceRecords: [
        {
          deathEventId: "b-death",
          memberId: "alice",
          pokemonId: "a-turtwig",
          battleId: "battle-1",
        },
      ],
    });
    expect(
      aliceAfterBattle.members.find((m) => m.memberId === "alice")?.pokemonEffectiveStatus[
        "a-turtwig"
      ],
    ).toBe("linked_dead");
    expect(aliceAfterBattle.warnings.some((w) => w.code === "linked_dead_in_party")).toBe(true);

    // If Bob revives Chimchar via manual correction, Alice's and Carol's starters become alive again!
    const afterRevive = projectSoulLinkState({
      room,
      runNumber: 1,
      localMemberId: "alice",
      members,
      bindings,
      logEntries: [
        ...logEntries,
        makeAttemptLogEntry({
          serverSeq: 6,
          entryId: "b-revive",
          memberId: "bob",
          attemptId: "att-b",
          clientSeq: 4,
          observedServerSeq: 5,
          payload: {
            type: "player_correction",
            action: "revive_pokemon",
            pokemonId: "b-chimchar",
            reason: "misclick",
          },
        }),
      ],
    });
    expect(
      afterRevive.members.find((m) => m.memberId === "alice")?.pokemonEffectiveStatus["a-turtwig"],
    ).toBe("alive");
    expect(
      afterRevive.members.find((m) => m.memberId === "carol")?.pokemonEffectiveStatus["c-piplup"],
    ).toBe("alive");
  });

  it("supports persistent unlink/relink overrides without moving an old death onto a new partner, and evaluates Primary-Type Party Clause", () => {
    const room = makeRoom({ sharedDupesClause: true, primaryTypeClause: true });
    const members = makeMembers(["alice", "Alice"], ["bob", "Bob"]);
    const bindings = makeBindings(["alice", "att-a"], ["bob", "att-b"]);

    const logEntries: RoomLogEntry[] = [
      makeAttemptLogEntry({
        serverSeq: 1,
        entryId: "a1",
        memberId: "alice",
        attemptId: "att-a",
        clientSeq: 1,
        observedServerSeq: 0,
        payload: makeStarterPayload("a-piplup", 393, "Piplup"),
      }),
      makeAttemptLogEntry({
        serverSeq: 2,
        entryId: "b1",
        memberId: "bob",
        attemptId: "att-b",
        clientSeq: 1,
        observedServerSeq: 1,
        payload: makeStarterPayload("b-turtwig", 387, "Turtwig"),
      }),
      // Unlink Alice's starter persistently.
      makeOverrideLogEntry(3, "ov-unlink", "alice", {
        action: "unlink_pokemon",
        memberId: "alice",
        attemptId: "att-a",
        pokemonId: "a-piplup",
      }),
    ];

    // Primary-Type Clause: Alice has Piplup (Water = 11) + Psyduck (Water = 11), Bob has Buizel (Water = 11).
    const speciesPrimaryTypes = Array.from({ length: 500 }, () => -1);
    speciesPrimaryTypes[393] = 11; // Water
    speciesPrimaryTypes[54] = 11; // Water

    const bobPresence: MemberPresence = {
      memberId: "bob",
      connected: true,
      lobbyState: null,
      telemetry: {
        runNumber: 1,
        attemptId: "att-b",
        scene: "overworld",
        areaKey: "loc:16",
        areaName: "Route 201",
        badgeCount: 0,
        battle: null,
        party: [
          {
            slot: 0,
            instanceKey: "b-buizel:1:0",
            speciesId: 418,
            speciesName: "Buizel",
            displayName: "Buizel",
            level: 9,
            hp: 25,
            maxHp: 25,
            isShiny: false,
            isEgg: false,
            primaryTypeId: 11,
            primaryTypeName: "Water",
            statusConditions: [],
          },
        ],
        overLevelCapInstanceKeys: [],
        updatedAtMs: 5000,
      },
    };

    const proj = projectSoulLinkState({
      room,
      runNumber: 1,
      localMemberId: "alice",
      members,
      bindings,
      logEntries,
      localLiveState: makeLiveStateWithParty([
        {
          slot: 0,
          instanceKey: "a-piplup:1:0",
          speciesId: 393,
          speciesName: "Piplup",
          displayName: "Piplup",
        },
        {
          slot: 1,
          instanceKey: "a-psyduck:1:0",
          speciesId: 54,
          speciesName: "Psyduck",
          displayName: "Psyduck",
        },
      ]),
      localSpeciesPrimaryTypes: speciesPrimaryTypes,
      presences: new Map([["bob", bobPresence]]),
    });

    // Starter group should not contain Alice's explicitly unlinked Piplup.
    const starterGroup = proj.groups.find((g) => g.groupId === "slot:starter:starter:0");
    expect(starterGroup?.members.find((m) => m.memberId === "alice")?.pokemonId).toBeNull();
    expect(starterGroup?.members.find((m) => m.memberId === "bob")?.pokemonId).toBe("b-turtwig");

    // Primary-Type Clause emits ONE consolidated Water warning naming all 3 Pokémon!
    const typeWarnings = proj.warnings.filter((w) => w.code === "primary_type_conflict");
    expect(typeWarnings).toHaveLength(1);
    expect(typeWarnings[0]?.message).toContain("Water");
    expect(typeWarnings[0]?.message).toContain("Piplup (Alice)");
    expect(typeWarnings[0]?.message).toContain("Psyduck (Alice)");
    expect(typeWarnings[0]?.message).toContain("Buizel (Bob)");
    expect(proj.primaryTypeCoveragePartial).toBe(false);
  });

  it("seeds area links strictly from primaryPokemonId (not duplicate extras) and does not leak old deaths onto replacements", () => {
    const room = makeRoom({ sharedDupesClause: true, primaryTypeClause: false });
    const members = makeMembers(["alice", "Alice"], ["bob", "Bob"]);
    const bindings = makeBindings(["alice", "att-a"], ["bob", "att-b"]);

    const logEntries: RoomLogEntry[] = [
      makeAttemptLogEntry({
        serverSeq: 1,
        entryId: "a-s",
        memberId: "alice",
        attemptId: "att-a",
        clientSeq: 1,
        observedServerSeq: 0,
        payload: makeStarterPayload("a-turtwig", 387, "Turtwig"),
      }),
      makeAttemptLogEntry({
        serverSeq: 2,
        entryId: "b-s",
        memberId: "bob",
        attemptId: "att-b",
        clientSeq: 1,
        observedServerSeq: 1,
        payload: makeStarterPayload("b-chimchar", 390, "Chimchar"),
      }),
      makeAttemptLogEntry({
        serverSeq: 3,
        entryId: "a-starly",
        memberId: "alice",
        attemptId: "att-a",
        clientSeq: 2,
        observedServerSeq: 2,
        payload: makeWildPayload("a-starly", 396, "Starly", "loc:16", "Route 201"),
      }),
      // Bob catches duplicate Starly on Route 202, then legal Bidoof on Route 202.
      makeAttemptLogEntry({
        serverSeq: 4,
        entryId: "b-dup-starly",
        memberId: "bob",
        attemptId: "att-b",
        clientSeq: 2,
        observedServerSeq: 3,
        payload: makeWildPayload("b-dup-starly", 396, "Starly", "loc:17", "Route 202"),
      }),
      makeAttemptLogEntry({
        serverSeq: 5,
        entryId: "b-bidoof",
        memberId: "bob",
        attemptId: "att-b",
        clientSeq: 3,
        observedServerSeq: 4,
        payload: makeWildPayload("b-bidoof", 399, "Bidoof", "loc:17", "Route 202"),
      }),
      // Bob's starter dies while linked to Alice's Turtwig.
      makeAttemptLogEntry({
        serverSeq: 6,
        entryId: "b-start",
        memberId: "bob",
        attemptId: "att-b",
        clientSeq: 4,
        observedServerSeq: 5,
        payload: {
          type: "challenge_started",
          trigger: "pokeballs_obtained",
          areaKey: "loc:16",
          areaName: "Route 201",
        },
      }),
      makeAttemptLogEntry({
        serverSeq: 7,
        entryId: "b-die",
        memberId: "bob",
        attemptId: "att-b",
        clientSeq: 5,
        observedServerSeq: 6,
        payload: {
          type: "pokemon_fainted",
          pokemonId: "b-chimchar",
          speciesId: 390,
          speciesName: "Chimchar",
          displayName: "Chimchar",
          level: 6,
          areaKey: "loc:17",
          areaName: "Route 202",
          inBattle: true,
          battleKind: "trainer",
          opponentSpeciesId: 403,
          opponentSpeciesName: "Shinx",
        },
      }),
      // Later, Alice manually replaces her starter slot with her Starly — old death must NOT leak onto Starly!
      makeOverrideLogEntry(8, "ov-replace", "alice", {
        action: "assign_group_member",
        groupId: "slot:starter:starter:0",
        label: null,
        memberId: "alice",
        attemptId: "att-a",
        pokemonId: "a-starly",
      }),
    ];

    const proj = projectSoulLinkState({
      room,
      runNumber: 1,
      localMemberId: "alice",
      members,
      bindings,
      logEntries,
    });

    // Route 202 must select Bob's legal Bidoof, NOT his duplicate Starly.
    const route202 = proj.groups.find((g) => g.groupId === "slot:loc:17:wild:0");
    expect(route202?.members.find((m) => m.memberId === "bob")?.pokemonId).toBe("b-bidoof");

    // Alice's original Turtwig stays linked_dead, while replacement Starly stays alive!
    const aliceProj = proj.members.find((m) => m.memberId === "alice");
    expect(aliceProj?.pokemonEffectiveStatus["a-turtwig"]).toBe("linked_dead");
    expect(aliceProj?.pokemonEffectiveStatus["a-starly"]).toBe("alive");
  });

  it("retains late-catch death identity across Pair Here, preserves deaths on leave/rebind, scopes Mark Active, and ignores foreign room cursors", () => {
    const room = makeRoom({ sharedDupesClause: true, primaryTypeClause: false });
    const members = makeMembers(["alice", "Alice"], ["bob", "Bob"]);
    const bindings = makeBindings(["alice", "att-a"], ["bob", "att-b"]);

    // 1. Late-catch death identity: Bob's Route 202 mon dies while Alice's Route 202 slot is empty.
    // Alice catches Bidoof later (receives linked_dead), then uses Pair Here to put Shinx in Route 202.
    // Bidoof MUST stay linked_dead and Shinx MUST stay alive.
    const lateCatchLog: RoomLogEntry[] = [
      makeAttemptLogEntry({
        serverSeq: 1,
        entryId: "b-start",
        memberId: "bob",
        attemptId: "att-b",
        clientSeq: 1,
        observedServerSeq: 0,
        payload: {
          type: "challenge_started",
          trigger: "pokeballs_obtained",
          areaKey: "loc:16",
          areaName: "Route 201",
        },
      }),
      makeAttemptLogEntry({
        serverSeq: 2,
        entryId: "b-r202",
        memberId: "bob",
        attemptId: "att-b",
        clientSeq: 2,
        observedServerSeq: 1,
        payload: makeWildPayload("b-r202", 396, "Starly", "loc:17", "Route 202"),
      }),
      makeAttemptLogEntry({
        serverSeq: 3,
        entryId: "b-r202-die",
        memberId: "bob",
        attemptId: "att-b",
        clientSeq: 3,
        observedServerSeq: 2,
        payload: {
          type: "pokemon_fainted",
          pokemonId: "b-r202",
          speciesId: 396,
          speciesName: "Starly",
          displayName: "Starly",
          level: 4,
          areaKey: "loc:17",
          areaName: "Route 202",
          inBattle: true,
          battleKind: "wild",
          opponentSpeciesId: 399,
          opponentSpeciesName: "Bidoof",
        },
      }),
      makeAttemptLogEntry({
        serverSeq: 4,
        entryId: "a-bidoof",
        memberId: "alice",
        attemptId: "att-a",
        clientSeq: 1,
        observedServerSeq: 3,
        payload: makeWildPayload("a-bidoof", 399, "Bidoof", "loc:17", "Route 202"),
      }),
      makeAttemptLogEntry({
        serverSeq: 5,
        entryId: "a-shinx",
        memberId: "alice",
        attemptId: "att-a",
        clientSeq: 2,
        observedServerSeq: 4,
        payload: makeWildPayload("a-shinx", 403, "Shinx", "loc:18", "Route 203"),
      }),
      makeOverrideLogEntry(6, "ov-late-replace", "alice", {
        action: "assign_group_member",
        groupId: "slot:loc:17:wild:0",
        label: null,
        memberId: "alice",
        attemptId: "att-a",
        pokemonId: "a-shinx",
      }),
    ];

    // Before Alice catches Bidoof (seq 3), Bob's death is already exposed in activeDeathEventIds.
    const atDeathProj = projectSoulLinkState({
      room,
      runNumber: 1,
      localMemberId: "alice",
      members,
      bindings,
      logEntries: lateCatchLog.slice(0, 3),
    });
    expect(atDeathProj.activeDeathEventIds).toContain("b-r202-die");

    const lateProj = projectSoulLinkState({
      room,
      runNumber: 1,
      localMemberId: "alice",
      members,
      bindings,
      logEntries: lateCatchLog,
    });
    const aliceLate = lateProj.members.find((m) => m.memberId === "alice");
    expect(aliceLate?.pokemonEffectiveStatus["a-bidoof"]).toBe("linked_dead");
    expect(aliceLate?.pokemonEffectiveStatus["a-shinx"]).toBe("alive");

    // 2. Partner leaving or rebinding does NOT revive Alice's linked-dead starter.
    const leaveRebindLog: RoomLogEntry[] = [
      makeAttemptLogEntry({
        serverSeq: 1,
        entryId: "a-turtwig",
        memberId: "alice",
        attemptId: "att-a",
        clientSeq: 1,
        observedServerSeq: 0,
        payload: makeStarterPayload("a-turtwig", 387, "Turtwig"),
      }),
      makeAttemptLogEntry({
        serverSeq: 2,
        entryId: "b-chimchar",
        memberId: "bob",
        attemptId: "att-b",
        clientSeq: 1,
        observedServerSeq: 1,
        payload: makeStarterPayload("b-chimchar", 390, "Chimchar"),
      }),
      makeAttemptLogEntry({
        serverSeq: 3,
        entryId: "b-start",
        memberId: "bob",
        attemptId: "att-b",
        clientSeq: 2,
        observedServerSeq: 2,
        payload: {
          type: "challenge_started",
          trigger: "pokeballs_obtained",
          areaKey: "loc:16",
          areaName: "Route 201",
        },
      }),
      makeAttemptLogEntry({
        serverSeq: 4,
        entryId: "b-die",
        memberId: "bob",
        attemptId: "att-b",
        clientSeq: 3,
        observedServerSeq: 3,
        payload: {
          type: "pokemon_fainted",
          pokemonId: "b-chimchar",
          speciesId: 390,
          speciesName: "Chimchar",
          displayName: "Chimchar",
          level: 5,
          areaKey: "loc:16",
          areaName: "Route 201",
          inBattle: true,
          battleKind: "wild",
          opponentSpeciesId: 396,
          opponentSpeciesName: "Starly",
        },
      }),
      {
        serverSeq: 5,
        entryId: "b-rebind",
        receivedAtMs: 2500,
        payload: { kind: "member_binding", runNumber: 1, memberId: "bob", attemptId: "att-b2" },
      },
      {
        serverSeq: 6,
        entryId: "b-left",
        receivedAtMs: 2600,
        payload: { kind: "member_left", memberId: "bob" },
      },
    ];
    const membersWithBobLeft: RoomMemberInfo[] = [
      { memberId: "alice", displayName: "Alice", joinedAtMs: 1000, leftAtMs: null },
      { memberId: "bob", displayName: "Bob", joinedAtMs: 1010, leftAtMs: 2600 },
    ];
    const afterLeaveProj = projectSoulLinkState({
      room,
      runNumber: 1,
      localMemberId: "alice",
      members: membersWithBobLeft,
      bindings: [
        { runNumber: 1, memberId: "alice", attemptId: "att-a", updatedAtMs: 1000 },
        { runNumber: 1, memberId: "bob", attemptId: "att-b2", updatedAtMs: 2500 },
      ],
      logEntries: leaveRebindLog,
    });
    expect(
      afterLeaveProj.members.find((m) => m.memberId === "alice")?.pokemonEffectiveStatus[
        "a-turtwig"
      ],
    ).toBe("linked_dead");

    // 3. Mark Active clears prior breaks but does NOT suppress future deaths; status: null resets auto.
    const markActiveLog: RoomLogEntry[] = [
      makeAttemptLogEntry({
        serverSeq: 1,
        entryId: "a-turtwig",
        memberId: "alice",
        attemptId: "att-a",
        clientSeq: 1,
        observedServerSeq: 0,
        payload: makeStarterPayload("a-turtwig", 387, "Turtwig"),
      }),
      makeOverrideLogEntry(2, "ov-active", "alice", {
        action: "override_group_status",
        groupId: "slot:starter:starter:0",
        status: "active",
        reason: null,
      }),
      makeAttemptLogEntry({
        serverSeq: 3,
        entryId: "b-chimchar",
        memberId: "bob",
        attemptId: "att-b",
        clientSeq: 1,
        observedServerSeq: 2,
        payload: makeStarterPayload("b-chimchar", 390, "Chimchar"),
      }),
      makeAttemptLogEntry({
        serverSeq: 4,
        entryId: "b-start",
        memberId: "bob",
        attemptId: "att-b",
        clientSeq: 2,
        observedServerSeq: 3,
        payload: {
          type: "challenge_started",
          trigger: "pokeballs_obtained",
          areaKey: "loc:16",
          areaName: "Route 201",
        },
      }),
      makeAttemptLogEntry({
        serverSeq: 5,
        entryId: "b-later-die",
        memberId: "bob",
        attemptId: "att-b",
        clientSeq: 3,
        observedServerSeq: 4,
        payload: {
          type: "pokemon_fainted",
          pokemonId: "b-chimchar",
          speciesId: 390,
          speciesName: "Chimchar",
          displayName: "Chimchar",
          level: 5,
          areaKey: "loc:16",
          areaName: "Route 201",
          inBattle: true,
          battleKind: "wild",
          opponentSpeciesId: 396,
          opponentSpeciesName: "Starly",
        },
      }),
    ];
    const markActiveProj = projectSoulLinkState({
      room,
      runNumber: 1,
      localMemberId: "alice",
      members,
      bindings,
      logEntries: markActiveLog,
    });
    expect(markActiveProj.groups.find((g) => g.groupId === "slot:starter:starter:0")?.status).toBe(
      "linked_dead",
    );
    expect(
      markActiveProj.members.find((m) => m.memberId === "alice")?.pokemonEffectiveStatus[
        "a-turtwig"
      ],
    ).toBe("linked_dead");

    // 4. Foreign roomKey on pending local event ignores foreign observedServerSeq.
    const foreignRoomProj = projectSoulLinkState({
      room,
      runNumber: 1,
      localMemberId: "alice",
      localRoomKey: "http://127.0.0.1:8787::ROOMB",
      members,
      bindings,
      logEntries: [
        makeAttemptLogEntry({
          serverSeq: 1,
          entryId: "b-starly",
          memberId: "bob",
          attemptId: "att-b",
          clientSeq: 1,
          observedServerSeq: 0,
          payload: makeWildPayload("b-starly", 396, "Starly", "loc:16", "Route 201"),
        }),
      ],
      localPendingEvents: [
        {
          id: "a-pending-starly",
          attemptId: "att-a",
          seq: 1,
          source: "auto",
          epoch: 1,
          frame: 100,
          createdAtMs: 3000,
          observedServerSeq: 50,
          observedRoomKey: "http://127.0.0.1:8787::ROOMA",
          payload: makeWildPayload("a-pending-starly", 396, "Starly", "loc:17", "Route 202"),
        },
      ],
    });
    const aliceR202 = foreignRoomProj.members
      .find((m) => m.memberId === "alice")
      ?.tracker?.areaSlots.find((s) => s.slotKey === "loc:17:wild:0");
    expect(aliceR202?.status).toBe("caught");
  });

  it("formats failure outcomes, surfaces broken links in live hints, badges broken-link mons (clearing warning when boxed), and preserves first death cause", () => {
    const room = makeRoom({ sharedDupesClause: true, primaryTypeClause: false });
    const members = makeMembers(["p1", "Jaullink"], ["p2", "Player2"]);
    const bindings = makeBindings(["p1", "att-1"], ["p2", "att-2"]);

    const logEntries: RoomLogEntry[] = [
      makeAttemptLogEntry({
        serverSeq: 1,
        entryId: "p1-start",
        memberId: "p1",
        attemptId: "att-1",
        clientSeq: 1,
        observedServerSeq: 0,
        payload: {
          type: "challenge_started",
          trigger: "pokeballs_obtained",
          areaKey: "loc:16",
          areaName: "Route 201",
        },
      }),
      makeAttemptLogEntry({
        serverSeq: 2,
        entryId: "p2-start",
        memberId: "p2",
        attemptId: "att-2",
        clientSeq: 1,
        observedServerSeq: 1,
        payload: {
          type: "challenge_started",
          trigger: "pokeballs_obtained",
          areaKey: "loc:16",
          areaName: "Route 201",
        },
      }),
      // Route 201 linked pair: Golking (P1) + Quiekel (P2)
      makeAttemptLogEntry({
        serverSeq: 3,
        entryId: "p1-golking",
        memberId: "p1",
        attemptId: "att-1",
        clientSeq: 2,
        observedServerSeq: 2,
        payload: makeWildPayload("p1-golking", 119, "GOLKING", "loc:16", "Route 201"),
      }),
      makeAttemptLogEntry({
        serverSeq: 4,
        entryId: "p2-quiekel",
        memberId: "p2",
        attemptId: "att-2",
        clientSeq: 2,
        observedServerSeq: 3,
        payload: makeWildPayload("p2-quiekel", 220, "QUIEKEL", "loc:16", "Route 201"),
      }),
      // Quiekel (P2) dies FIRST at seq 5, then Golking (P1) dies later at seq 6.
      makeAttemptLogEntry({
        serverSeq: 5,
        entryId: "p2-quiekel-die",
        memberId: "p2",
        attemptId: "att-2",
        clientSeq: 3,
        observedServerSeq: 4,
        payload: {
          type: "pokemon_fainted",
          pokemonId: "p2-quiekel",
          speciesId: 220,
          speciesName: "QUIEKEL",
          displayName: "QUIEKEL",
          level: 3,
          areaKey: "loc:16",
          areaName: "Route 201",
          inBattle: true,
          battleKind: "wild",
          opponentSpeciesId: 396,
          opponentSpeciesName: "Starly",
        },
      }),
      makeAttemptLogEntry({
        serverSeq: 6,
        entryId: "p1-golking-die",
        memberId: "p1",
        attemptId: "att-1",
        clientSeq: 3,
        observedServerSeq: 5,
        payload: {
          type: "pokemon_fainted",
          pokemonId: "p1-golking",
          speciesId: 119,
          speciesName: "GOLKING",
          displayName: "GOLKING",
          level: 4,
          areaKey: "loc:16",
          areaName: "Route 201",
          inBattle: true,
          battleKind: "wild",
          opponentSpeciesId: 396,
          opponentSpeciesName: "Starly",
        },
      }),
      // Route 202: P1 defeats (win) Minun -> breaks Route 202 for P2 too.
      makeAttemptLogEntry({
        serverSeq: 7,
        entryId: "p1-minun-ko",
        memberId: "p1",
        attemptId: "att-1",
        clientSeq: 4,
        observedServerSeq: 6,
        payload: {
          type: "encounter_resolved",
          areaKey: "loc:17",
          areaName: "Route 202",
          mapHeaderId: 17,
          locationId: 17,
          encounterKind: "wild",
          speciesId: 312,
          speciesName: "MINUN",
          level: 4,
          isShiny: false,
          outcome: "win",
          caughtPokemonId: null,
        },
      }),
      // Erzelingen-Tor (loc:46): P1 catches Voltobal, P2 flees from Formeo.
      makeAttemptLogEntry({
        serverSeq: 8,
        entryId: "p1-voltobal",
        memberId: "p1",
        attemptId: "att-1",
        clientSeq: 5,
        observedServerSeq: 7,
        payload: makeWildPayload("p1-voltobal", 100, "VOLTOBAL", "loc:46", "Erzelingen-Tor"),
      }),
      makeAttemptLogEntry({
        serverSeq: 9,
        entryId: "p2-formeo-fled",
        memberId: "p2",
        attemptId: "att-2",
        clientSeq: 4,
        observedServerSeq: 8,
        payload: {
          type: "encounter_resolved",
          areaKey: "loc:46",
          areaName: "Erzelingen-Tor",
          mapHeaderId: 46,
          locationId: 46,
          encounterKind: "wild",
          speciesId: 351,
          speciesName: "FORMEO",
          level: 6,
          isShiny: false,
          outcome: "fled",
          caughtPokemonId: null,
        },
      }),
    ];

    // P1 has Voltobal in active party -> gets link_broken badge + broken_slot_conflict warning.
    const liveWithVoltobalInParty = makeLiveStateWithParty([
      {
        slot: 0,
        instanceKey: "p1-voltobal:1:0",
        speciesId: 100,
        speciesName: "VOLTOBAL",
        displayName: "VOLTOBAL",
      },
    ]);
    const projInParty = projectSoulLinkState({
      room,
      runNumber: 1,
      localMemberId: "p1",
      members,
      bindings,
      logEntries,
      localLiveState: liveWithVoltobalInParty,
    });

    // First death cause (QUIEKEL • Jaullink vs Player2) is preserved as QUIEKEL (Player2) died.
    const r201 = projInParty.groups.find((g) => g.groupId === "slot:loc:16:wild:0");
    expect(r201?.brokenReason).toBe("QUIEKEL (Player2) died");
    expect(r201?.members.find((m) => m.memberId === "p2")).toMatchObject({
      speciesId: 220,
      status: "dead",
    });

    // Failure reasons use exact outcome wording instead of generic "missed".
    const r202 = projInParty.groups.find((g) => g.groupId === "slot:loc:17:wild:0");
    expect(r202?.brokenReason).toBe("Jaullink defeated MINUN");
    expect(r202?.members.find((m) => m.memberId === "p1")).toMatchObject({
      speciesId: 312,
      status: "failed",
      failedOutcome: "win",
    });
    expect(r202?.members.find((m) => m.memberId === "p2")).toMatchObject({
      speciesId: null,
      status: "empty",
    });

    const gate = projInParty.groups.find((g) => g.groupId === "slot:loc:46:wild:0");
    expect(gate?.brokenReason).toBe("Player2 fled from FORMEO");
    expect(gate?.members.find((m) => m.memberId === "p1")?.status).toBe("link_broken");

    const p1InParty = projInParty.members.find((m) => m.memberId === "p1");
    expect(p1InParty?.pokemonEffectiveStatus["p1-voltobal"]).toBe("link_broken");
    expect(projInParty.warnings.some((w) => w.code === "broken_slot_conflict")).toBe(true);

    // Move Voltobal to PC box -> keeps link_broken badge, clears broken_slot_conflict warning!
    const liveWithVoltobalBoxed: LiveGameState = {
      ...makeLiveStateWithParty([]),
      boxedCount: 1,
      boxedPokemon: [
        {
          box: 0,
          boxName: "BOX 1",
          slot: 0,
          identityKey: "p1-voltobal:1",
          instanceKey: "p1-voltobal:1:0",
          pid: 100,
          otId: 12345,
          speciesId: 100,
          speciesName: "VOLTOBAL",
          nickname: "VOLTOBAL",
          displayName: "VOLTOBAL",
          isNicknamed: false,
          isEgg: false,
          isShiny: false,
          gender: "genderless",
          form: 0,
          abilityId: 1,
          abilityName: null,
          heldItemId: 0,
          heldItemName: null,
          metLocationId: 46,
          metLocationName: "Erzelingen-Tor",
          eggLocationId: 0,
          eggLocationName: null,
          metLevel: 6,
          originGameId: 12,
        },
      ],
    };
    const projBoxed = projectSoulLinkState({
      room,
      runNumber: 1,
      localMemberId: "p1",
      members,
      bindings,
      logEntries,
      localLiveState: liveWithVoltobalBoxed,
    });
    const p1Boxed = projBoxed.members.find((m) => m.memberId === "p1");
    expect(p1Boxed?.pokemonEffectiveStatus["p1-voltobal"]).toBe("link_broken");
    expect(p1Boxed?.tracker?.pokemon.find((m) => m.pokemonId === "p1-voltobal")?.location).toBe(
      "boxed",
    );
    const boxedGroup = projBoxed.groups.find((g) => g.groupId === "slot:loc:46:wild:0");
    expect(boxedGroup?.members.find((m) => m.memberId === "p1")?.speciesId).toBe(100);
    expect(projBoxed.warnings.some((w) => w.code === "broken_slot_conflict")).toBe(false);

    // P2 enters wild battle on Route 202 -> liveEncounterHint surfaces linkBrokenReason instead of Area Open!
    const p2WildOnR202: LiveGameState = {
      ...makeLiveStateWithParty([], true),
      location: { mapHeaderId: 9999, locationId: 17, name: "Route 202", settled: true },
      battle: {
        dtoAddr: 0x02250000,
        kind: "wild",
        isDouble: false,
        isPartner: false,
        inLiveLoop: true,
        battleType: 0,
        outcome: "in_progress",
        rawOutcomeCode: 0,
        mapHeaderId: 9999,
        locationId: 17,
        locationName: "Route 202",
        trainerId: 0,
        caughtBattlerIdx: 0,
        activeSlots: [0, 0, 0, 0],
        enemies: [
          {
            slot: 0,
            identityKey: "xatu:1",
            instanceKey: "xatu:1:0",
            pid: 555,
            otId: 0,
            speciesId: 178,
            speciesName: "XATU",
            nickname: "XATU",
            displayName: "XATU",
            isNicknamed: false,
            isEgg: false,
            isShiny: false,
            gender: "female",
            form: 0,
            abilityId: 1,
            abilityName: null,
            heldItemId: 0,
            heldItemName: null,
            metLocationId: 17,
            metLocationName: "Route 202",
            eggLocationId: 0,
            eggLocationName: null,
            metLevel: 4,
            originGameId: 12,
            level: 4,
            hp: 20,
            maxHp: 20,
            statusRaw: 0,
            statusConditions: [],
          },
        ],
        activeEnemyIndices: [0],
        seenEnemyIndices: [0],
      },
    };
    const p2Proj = projectSoulLinkState({
      room,
      runNumber: 1,
      localMemberId: "p2",
      members,
      bindings,
      logEntries,
      localLiveState: p2WildOnR202,
    });
    const p2Hint = p2Proj.members.find((m) => m.memberId === "p2")?.tracker?.liveEncounterHint;
    expect(p2Hint?.linkBrokenReason).toBe("Jaullink defeated MINUN");
  });

  it("detects party link mismatches across live players and pauses safely when a partner is offline or on title", () => {
    const room = makeRoom({ sharedDupesClause: true, primaryTypeClause: false });
    const members = makeMembers(["alice", "Alice"], ["bob", "Bob"]);
    const bindings = makeBindings(["alice", "att-a"], ["bob", "att-b"]);

    const logEntries: RoomLogEntry[] = [
      makeAttemptLogEntry({
        serverSeq: 1,
        entryId: "e-a-starter",
        memberId: "alice",
        attemptId: "att-a",
        clientSeq: 1,
        observedServerSeq: 0,
        payload: makeStarterPayload("a-chimchar", 390, "Chimchar"),
      }),
      makeAttemptLogEntry({
        serverSeq: 2,
        entryId: "e-b-starter",
        memberId: "bob",
        attemptId: "att-b",
        clientSeq: 1,
        observedServerSeq: 1,
        payload: makeStarterPayload("b-piplup", 393, "Piplup"),
      }),
      makeAttemptLogEntry({
        serverSeq: 3,
        entryId: "e-a-r201",
        memberId: "alice",
        attemptId: "att-a",
        clientSeq: 2,
        observedServerSeq: 2,
        payload: makeWildPayload("a-starly", 396, "Starly", "loc:16", "Route 201"),
      }),
      makeAttemptLogEntry({
        serverSeq: 4,
        entryId: "e-b-r201",
        memberId: "bob",
        attemptId: "att-b",
        clientSeq: 2,
        observedServerSeq: 3,
        payload: makeWildPayload("b-bidoof", 399, "Bidoof", "loc:16", "Route 201"),
      }),
      makeAttemptLogEntry({
        serverSeq: 5,
        entryId: "e-a-r202-waiting",
        memberId: "alice",
        attemptId: "att-a",
        clientSeq: 3,
        observedServerSeq: 4,
        payload: makeWildPayload("a-shinx", 403, "Shinx", "loc:17", "Route 202"),
      }),
    ];

    const alicePartyAll = makeLiveStateWithParty([
      {
        slot: 0,
        instanceKey: "a-chimchar:1:0",
        speciesId: 390,
        speciesName: "Chimchar",
        displayName: "Chimchar",
      },
      {
        slot: 1,
        instanceKey: "a-starly:1:0",
        speciesId: 396,
        speciesName: "Starly",
        displayName: "Starly",
      },
      {
        slot: 2,
        instanceKey: "a-shinx:1:0",
        speciesId: 403,
        speciesName: "Shinx",
        displayName: "Shinx",
      },
    ]);

    // 1. Both players have Starter + Route 201 in party (plus Alice has waiting_partner Shinx) -> zero mismatches.
    const matched = projectSoulLinkState({
      room,
      runNumber: 1,
      localMemberId: "alice",
      members,
      bindings,
      logEntries,
      localLiveState: alicePartyAll,
      presences: makeMemberPresence("bob", "att-b", [
        {
          slot: 0,
          instanceKey: "b-piplup:1:0",
          speciesId: 393,
          speciesName: "Piplup",
          displayName: "Piplup",
        },
        {
          slot: 1,
          instanceKey: "b-bidoof:1:0",
          speciesId: 399,
          speciesName: "Bidoof",
          displayName: "Bidoof",
        },
      ]),
    });
    expect(matched.partyLinkCoveragePartial).toBe(false);
    expect(matched.warnings.filter((w) => w.code === "party_link_mismatch")).toEqual([]);
    expect(matched.groups.find((g) => g.groupId === "slot:starter:starter:0")?.partyStatus).toBe(
      "matched",
    );
    expect(matched.groups.find((g) => g.groupId === "slot:loc:16:wild:0")?.partyStatus).toBe(
      "matched",
    );
    expect(matched.groups.find((g) => g.groupId === "slot:loc:17:wild:0")?.partyStatus).toBe(
      "in_party",
    );

    // 2. Bob boxes Bidoof -> Route 201 flags party_link_mismatch and highlights Alice's Starly.
    const diverged = projectSoulLinkState({
      room,
      runNumber: 1,
      localMemberId: "alice",
      members,
      bindings,
      logEntries,
      localLiveState: alicePartyAll,
      presences: makeMemberPresence("bob", "att-b", [
        {
          slot: 0,
          instanceKey: "b-piplup:1:0",
          speciesId: 393,
          speciesName: "Piplup",
          displayName: "Piplup",
        },
      ]),
    });
    const mismatchWarnings = diverged.warnings.filter((w) => w.code === "party_link_mismatch");
    expect(mismatchWarnings).toHaveLength(1);
    expect(mismatchWarnings[0]?.groupId).toBe("slot:loc:16:wild:0");
    expect(mismatchWarnings[0]?.message).toContain("Starly (Alice)");
    expect(mismatchWarnings[0]?.message).toContain("Bidoof (Bob)");

    const r201Group = diverged.groups.find((g) => g.groupId === "slot:loc:16:wild:0");
    expect(r201Group?.partyStatus).toBe("mismatch");
    expect(r201Group?.members.find((m) => m.memberId === "alice")).toMatchObject({
      inParty: true,
      speciesId: 396,
    });
    expect(r201Group?.members.find((m) => m.memberId === "bob")).toMatchObject({
      inParty: false,
      speciesId: 399,
    });

    const aliceProj = diverged.members.find((m) => m.memberId === "alice");
    expect(aliceProj?.partyMismatchByInstanceKey?.["a-starly:1:0"]).toContain("Bidoof (Bob)");
    expect(aliceProj?.partyMismatchByInstanceKey?.["a-chimchar:1:0"]).toBeUndefined();

    // 3. Partner on title screen or offline -> partial coverage, NO false mismatch warning.
    const bobOnTitle = projectSoulLinkState({
      room,
      runNumber: 1,
      localMemberId: "alice",
      members,
      bindings,
      logEntries,
      localLiveState: alicePartyAll,
      presences: makeMemberPresence("bob", "att-b", [], "title", true),
    });
    expect(bobOnTitle.partyLinkCoveragePartial).toBe(true);
    expect(bobOnTitle.warnings.filter((w) => w.code === "party_link_mismatch")).toEqual([]);
    expect(bobOnTitle.groups.find((g) => g.groupId === "slot:loc:16:wild:0")?.partyStatus).toBe(
      "in_party",
    );
  });

  it("detects same-location link conflicts and handles shiny link alternatives accurately", () => {
    const room = makeRoom({
      sharedDupesClause: true,
      primaryTypeClause: false,
      shinyClause: "route_alternative",
    });
    const members = makeMembers(["alice", "Alice"], ["bob", "Bob"]);
    const bindings = makeBindings(["alice", "att-a"], ["bob", "att-b"]);

    const shinyAltPayload: AttemptEventPayload = {
      ...makeWildPayload("a-r201-shiny", 401, "Kricketot", "loc:16", "Route 201"),
      isShiny: true,
    };

    const logEntries: RoomLogEntry[] = [
      makeAttemptLogEntry({
        serverSeq: 1,
        entryId: "e-a-start",
        memberId: "alice",
        attemptId: "att-a",
        clientSeq: 1,
        observedServerSeq: 0,
        payload: {
          type: "challenge_started",
          trigger: "pokeballs_obtained",
          areaKey: "loc:16",
          areaName: "Route 201",
        },
      }),
      makeAttemptLogEntry({
        serverSeq: 2,
        entryId: "e-b-start",
        memberId: "bob",
        attemptId: "att-b",
        clientSeq: 1,
        observedServerSeq: 1,
        payload: {
          type: "challenge_started",
          trigger: "pokeballs_obtained",
          areaKey: "loc:16",
          areaName: "Route 201",
        },
      }),
      makeAttemptLogEntry({
        serverSeq: 3,
        entryId: "e-a-wild",
        memberId: "alice",
        attemptId: "att-a",
        clientSeq: 2,
        observedServerSeq: 2,
        payload: makeWildPayload("a-starly", 396, "Starly", "loc:16", "Route 201"),
      }),
      makeAttemptLogEntry({
        serverSeq: 4,
        entryId: "e-b-wild",
        memberId: "bob",
        attemptId: "att-b",
        clientSeq: 2,
        observedServerSeq: 3,
        payload: makeWildPayload("b-bidoof", 399, "Bidoof", "loc:16", "Route 201"),
      }),
      makeAttemptLogEntry({
        serverSeq: 5,
        entryId: "e-a-static",
        memberId: "alice",
        attemptId: "att-a",
        clientSeq: 3,
        observedServerSeq: 4,
        payload: makeStaticPayload("a-rotom", 479, "Rotom", "loc:16", "Route 201"),
      }),
      makeAttemptLogEntry({
        serverSeq: 6,
        entryId: "e-b-static",
        memberId: "bob",
        attemptId: "att-b",
        clientSeq: 3,
        observedServerSeq: 5,
        payload: makeStaticPayload("b-drifloon", 425, "Drifloon", "loc:16", "Route 201"),
      }),
      makeAttemptLogEntry({
        serverSeq: 7,
        entryId: "e-a-shiny-alt",
        memberId: "alice",
        attemptId: "att-a",
        clientSeq: 4,
        observedServerSeq: 6,
        payload: shinyAltPayload,
      }),
    ];

    const bobWithBidoof: ReadonlyMap<string, MemberPresence> = new Map([
      [
        "bob",
        {
          memberId: "bob",
          connected: true,
          lobbyState: null,
          telemetry: {
            runNumber: 1,
            attemptId: "att-b",
            scene: "overworld",
            areaKey: "loc:16",
            areaName: "Route 201",
            badgeCount: 0,
            battle: null,
            party: [
              {
                slot: 0,
                instanceKey: "b-bidoof:1:0",
                speciesId: 399,
                speciesName: "Bidoof",
                displayName: "Bidoof",
                level: 5,
                hp: 20,
                maxHp: 20,
                isShiny: false,
                isEgg: false,
                primaryTypeId: 0,
                primaryTypeName: "Normal",
                statusConditions: [],
              },
            ],
            overLevelCapInstanceKeys: [],
            updatedAtMs: 5000,
          },
        },
      ],
    ]);

    // A. Alice runs her shiny Route 201 alternative (Kricketot) paired with Bob's Route 201 Bidoof -> valid match!
    const altMatched = projectSoulLinkState({
      room: { ...room, rules: { ...room.rules, shinyClause: "route_alternative" } },
      runNumber: 1,
      localMemberId: "alice",
      members,
      bindings,
      logEntries,
      localLiveState: makeLiveStateWithParty([
        {
          slot: 0,
          instanceKey: "a-r201-shiny:1:0",
          speciesId: 401,
          speciesName: "Kricketot",
          displayName: "Kricketot",
        },
      ]),
      presences: bobWithBidoof,
    });
    expect(altMatched.warnings).toEqual([]);
    expect(altMatched.groups.find((g) => g.groupId === "slot:loc:16:wild:0")?.partyStatus).toBe(
      "matched",
    );

    // B. Alice puts BOTH Starly (primary) and Kricketot (shiny alt) from the same link in party -> conflict!
    const dupSameGroup = projectSoulLinkState({
      room: { ...room, rules: { ...room.rules, shinyClause: "route_alternative" } },
      runNumber: 1,
      localMemberId: "alice",
      members,
      bindings,
      logEntries,
      localLiveState: makeLiveStateWithParty([
        {
          slot: 0,
          instanceKey: "a-starly:1:0",
          speciesId: 396,
          speciesName: "Starly",
          displayName: "Starly",
        },
        {
          slot: 1,
          instanceKey: "a-r201-shiny:1:0",
          speciesId: 401,
          speciesName: "Kricketot",
          displayName: "Kricketot",
        },
      ]),
      presences: bobWithBidoof,
    });
    const sameGroupConflicts = dupSameGroup.warnings.filter(
      (w) => w.code === "party_location_conflict",
    );
    expect(sameGroupConflicts).toHaveLength(1);
    expect(sameGroupConflicts[0]?.message).toContain("multiple Pokémon from the same link");

    // C. Alice has Route 201 Static (Rotom) while Bob has Route 201 Wild (Bidoof) -> same-location conflict!
    const crossLocationConflict = projectSoulLinkState({
      room,
      runNumber: 1,
      localMemberId: "alice",
      members,
      bindings,
      logEntries,
      localLiveState: makeLiveStateWithParty([
        {
          slot: 0,
          instanceKey: "a-rotom:1:0",
          speciesId: 479,
          speciesName: "Rotom",
          displayName: "Rotom",
        },
      ]),
      presences: bobWithBidoof,
    });
    const locConflict = crossLocationConflict.warnings.find(
      (w) => w.code === "party_location_conflict" && w.areaKey === "loc:16",
    );
    expect(locConflict?.message).toContain("mismatched links from the same location");
    expect(locConflict?.message).toContain("Rotom");
    expect(locConflict?.message).toContain("Bidoof");
    expect(
      crossLocationConflict.members.find((m) => m.memberId === "alice")
        ?.partyMismatchByInstanceKey?.["a-rotom:1:0"],
    ).toBeDefined();
    expect(
      crossLocationConflict.members.find((m) => m.memberId === "bob")?.partyMismatchByInstanceKey?.[
        "b-bidoof:1:0"
      ],
    ).toBeDefined();

    // D. Alice fields shiny alt (Kricketot) while Bob boxes Bidoof -> slot records inPartyAltName = "Kricketot".
    const altMismatch = projectSoulLinkState({
      room,
      runNumber: 1,
      localMemberId: "alice",
      members,
      bindings,
      logEntries,
      localLiveState: makeLiveStateWithParty([
        {
          slot: 0,
          instanceKey: "a-r201-shiny:1:0",
          speciesId: 401,
          speciesName: "Kricketot",
          displayName: "Kricketot",
        },
      ]),
      presences: makeMemberPresence("bob", "att-b", [
        {
          slot: 0,
          instanceKey: "b-drifloon:1:0",
          speciesId: 425,
          speciesName: "Drifloon",
          displayName: "Drifloon",
        },
      ]),
    });
    const r201AltGroup = altMismatch.groups.find((g) => g.groupId === "slot:loc:16:wild:0");
    expect(r201AltGroup?.partyStatus).toBe("mismatch");
    expect(r201AltGroup?.members.find((m) => m.memberId === "alice")?.inPartyAltName).toBe(
      "Kricketot",
    );

    // E. Manual re-pair of a Route 202 mon into Route 201 Wild uses Route 201 as the conflict location name,
    // and Mark Active over a dead partner slot does not flag the dead slot as "Not in party".
    const rePairedLogs: RoomLogEntry[] = [
      ...logEntries,
      makeAttemptLogEntry({
        serverSeq: 8,
        entryId: "e-a-r202",
        memberId: "alice",
        attemptId: "att-a",
        clientSeq: 5,
        observedServerSeq: 7,
        payload: makeWildPayload("a-shinx", 403, "Shinx", "loc:17", "Route 202"),
      }),
      makeOverrideLogEntry(9, "ov-repair", "alice", {
        action: "assign_group_member",
        groupId: "slot:loc:16:wild:0",
        label: null,
        memberId: "alice",
        attemptId: "att-a",
        pokemonId: "a-shinx",
      }),
      makeAttemptLogEntry({
        serverSeq: 10,
        entryId: "e-b-drifloon-dead",
        memberId: "bob",
        attemptId: "att-b",
        clientSeq: 4,
        observedServerSeq: 9,
        payload: {
          type: "pokemon_fainted",
          pokemonId: "b-drifloon",
          speciesId: 425,
          speciesName: "Drifloon",
          displayName: "Drifloon",
          level: 8,
          areaKey: "loc:16",
          areaName: "Route 201",
          inBattle: true,
          battleKind: "wild",
          opponentSpeciesId: 396,
          opponentSpeciesName: "Starly",
        },
      }),
      makeOverrideLogEntry(11, "ov-mark-active", "alice", {
        action: "override_group_status",
        groupId: "slot:loc:16:static:0",
        status: "active",
        reason: "Keep alive",
      }),
    ];

    const rePairedProj = projectSoulLinkState({
      room,
      runNumber: 1,
      localMemberId: "alice",
      members,
      bindings,
      logEntries: rePairedLogs,
      localLiveState: makeLiveStateWithParty([
        {
          slot: 0,
          instanceKey: "a-shinx:1:0",
          speciesId: 403,
          speciesName: "Shinx",
          displayName: "Shinx",
        },
        {
          slot: 1,
          instanceKey: "a-rotom:1:0",
          speciesId: 479,
          speciesName: "Rotom",
          displayName: "Rotom",
        },
      ]),
      presences: makeMemberPresence("bob", "att-b", [
        {
          slot: 0,
          instanceKey: "b-bidoof:1:0",
          speciesId: 399,
          speciesName: "Bidoof",
          displayName: "Bidoof",
        },
      ]),
    });

    const repairedLocConflict = rePairedProj.warnings.find(
      (w) => w.code === "party_location_conflict" && w.areaKey === "loc:16",
    );
    expect(repairedLocConflict?.message.startsWith("Route 201:")).toBe(true);

    const staticGroup = rePairedProj.groups.find((g) => g.groupId === "slot:loc:16:static:0");
    expect(staticGroup?.members.find((m) => m.memberId === "bob")?.inParty).toBeUndefined();
    expect(
      rePairedProj.warnings.some(
        (w) => w.code === "party_link_mismatch" && w.groupId === "slot:loc:16:static:0",
      ),
    ).toBe(false);
  });

  it("enforces branch-aware shared dupes (Rabauz -> Kicklee unlocks Rabauz, warns on branch collision), partner level-cap link warnings, and legendary party limit", () => {
    const room = makeRoom({
      sharedDupesClause: true,
      primaryTypeClause: false,
      dupesMode: "branch",
      maxLegendariesInParty: 1,
      levelCapRule: { kind: "flat", offset: 0 },
    });
    const members: RoomMemberInfo[] = [
      { memberId: "alice", displayName: "Alice", joinedAtMs: 1000, leftAtMs: null },
      { memberId: "bob", displayName: "Bob", joinedAtMs: 2000, leftAtMs: null },
    ];
    const bindings: MemberRunBinding[] = [
      { runNumber: 1, memberId: "alice", attemptId: "att-a", updatedAtMs: 1000 },
      { runNumber: 1, memberId: "bob", attemptId: "att-b", updatedAtMs: 2000 },
    ];

    const logEntries: RoomLogEntry[] = [
      makeAttemptLogEntry({
        serverSeq: 1,
        entryId: "br-1",
        memberId: "alice",
        attemptId: "att-a",
        clientSeq: 1,
        observedServerSeq: 0,
        payload: {
          type: "challenge_started",
          trigger: "pokeballs_obtained",
          areaKey: "loc:16",
          areaName: "Route 201",
        },
      }),
      makeAttemptLogEntry({
        serverSeq: 2,
        entryId: "br-2",
        memberId: "bob",
        attemptId: "att-b",
        clientSeq: 1,
        observedServerSeq: 1,
        payload: {
          type: "challenge_started",
          trigger: "pokeballs_obtained",
          areaKey: "loc:16",
          areaName: "Route 201",
        },
      }),
      // Alice catches Tyrogue (236) on Route 201
      makeAttemptLogEntry({
        serverSeq: 3,
        entryId: "br-3",
        memberId: "alice",
        attemptId: "att-a",
        clientSeq: 2,
        observedServerSeq: 2,
        payload: {
          type: "pokemon_obtained",
          pokemonId: "a-tyrogue",
          identityKey: "a1:1",
          instanceKey: "a-tyrogue:1:0",
          speciesId: 236,
          speciesName: "RABAUZ",
          nickname: "RABAUZ",
          displayName: "RABAUZ",
          isShiny: false,
          isEgg: false,
          metLocationId: 16,
          metLocationName: "Route 201",
          eggLocationId: 0,
          eggLocationName: null,
          originKind: "wild_capture",
          areaKey: "loc:16",
          areaName: "Route 201",
          sourcePokemonId: null,
          sourceSpeciesId: null,
          linkedEncounterEventId: null,
        },
      }),
      // Alice evolves Tyrogue -> Hitmonlee (106)
      makeAttemptLogEntry({
        serverSeq: 4,
        entryId: "br-4",
        memberId: "alice",
        attemptId: "att-a",
        clientSeq: 3,
        observedServerSeq: 3,
        payload: {
          type: "pokemon_updated",
          pokemonId: "a-tyrogue",
          change: "evolved",
          fromSpeciesId: 236,
          fromSpeciesName: "RABAUZ",
          toSpeciesId: 106,
          toSpeciesName: "KICKLEE",
          nickname: "KICKLEE",
          displayName: "KICKLEE",
          metLocationId: 16,
          metLocationName: "Route 201",
          areaKey: "loc:16",
          areaName: "Route 201",
        },
      }),
      // Bob catches Tyrogue (236) on Route 201 AFTER Alice evolved -> NOT a dupe!
      makeAttemptLogEntry({
        serverSeq: 5,
        entryId: "br-5",
        memberId: "bob",
        attemptId: "att-b",
        clientSeq: 2,
        observedServerSeq: 4,
        payload: {
          type: "pokemon_obtained",
          pokemonId: "b-tyrogue",
          identityKey: "b1:1",
          instanceKey: "b-tyrogue:1:0",
          speciesId: 236,
          speciesName: "RABAUZ",
          nickname: "RABAUZ2",
          displayName: "RABAUZ2",
          isShiny: false,
          isEgg: false,
          metLocationId: 16,
          metLocationName: "Route 201",
          eggLocationId: 0,
          eggLocationName: null,
          originKind: "wild_capture",
          areaKey: "loc:16",
          areaName: "Route 201",
          sourcePokemonId: null,
          sourceSpeciesId: null,
          linkedEncounterEventId: null,
        },
      }),
      // Bob evolves Tyrogue -> Hitmonlee (106) -> branch collision!
      makeAttemptLogEntry({
        serverSeq: 6,
        entryId: "br-6",
        memberId: "bob",
        attemptId: "att-b",
        clientSeq: 3,
        observedServerSeq: 4,
        payload: {
          type: "pokemon_updated",
          pokemonId: "b-tyrogue",
          change: "evolved",
          fromSpeciesId: 236,
          fromSpeciesName: "RABAUZ",
          toSpeciesId: 106,
          toSpeciesName: "KICKLEE",
          nickname: "KICKLEE2",
          displayName: "KICKLEE2",
          metLocationId: 16,
          metLocationName: "Route 201",
          areaKey: "loc:16",
          areaName: "Route 201",
        },
      }),
    ];

    const bobPresence: ReadonlyMap<string, MemberPresence> = new Map([
      [
        "bob",
        {
          memberId: "bob",
          connected: true,
          lobbyState: null,
          telemetry: {
            runNumber: 1,
            attemptId: "att-b",
            scene: "overworld",
            areaKey: "loc:16",
            areaName: "Route 201",
            badgeCount: 0,
            battle: null,
            overLevelCapInstanceKeys: ["b-tyrogue:1:0"],
            party: [
              {
                slot: 0,
                instanceKey: "b-tyrogue:1:0",
                speciesId: 106,
                speciesName: "KICKLEE",
                displayName: "KICKLEE2",
                level: 25,
                hp: 60,
                maxHp: 60,
                isShiny: false,
                isEgg: false,
                primaryTypeId: 1,
                primaryTypeName: "Fighting",
                statusConditions: [],
              },
              {
                slot: 1,
                instanceKey: "b-legi-1:1:0",
                speciesId: 150,
                speciesName: "MEWTU",
                displayName: "MEWTU",
                level: 10,
                hp: 40,
                maxHp: 40,
                isShiny: false,
                isEgg: false,
                primaryTypeId: 14,
                primaryTypeName: "Psychic",
                statusConditions: [],
              },
              {
                slot: 2,
                instanceKey: "b-legi-2:1:0",
                speciesId: 487,
                speciesName: "GIRATINA",
                displayName: "GIRATINA",
                level: 10,
                hp: 40,
                maxHp: 40,
                isShiny: false,
                isEgg: false,
                primaryTypeId: 7,
                primaryTypeName: "Ghost",
                statusConditions: [],
              },
            ],
            updatedAtMs: 5000,
          },
        },
      ],
    ]);

    const proj = projectSoulLinkState({
      room,
      runNumber: 1,
      localMemberId: "alice",
      members,
      bindings,
      logEntries,
      presences: bobPresence,
    });

    // Bob's Tyrogue caught Route 201 cleanly as primary (NOT blocked as dupe after Alice evolved!)
    const bobMember = proj.members.find((m) => m.memberId === "bob");
    expect(
      bobMember?.tracker?.areaSlots.find((s) => s.areaKey === "loc:16")?.primaryPokemonId,
    ).toBe("b-tyrogue");
    expect(bobMember?.tracker?.warnings.some((w) => w.code === "duplicate_family_capture")).toBe(
      false,
    );
    // Branch collision detected!
    expect(proj.warnings.some((w) => w.code === "duplicate_branch_evolution")).toBe(true);
    // Partner over-level-cap link warning surfaced!
    expect(proj.warnings.some((w) => w.code === "level_cap_link_warning")).toBe(true);
    // Partner exceeded maxLegendariesInParty=1!
    expect(proj.warnings.some((w) => w.code === "legendary_limit_exceeded")).toBe(true);
  });

  it("scopes retroactive rule edits to the active run and preserves offline catches under prior from_now rules", () => {
    const baseRules = makeRules({
      sharedDupesClause: true,
      primaryTypeClause: false,
      shinyClause: "route_alternative",
    });
    const jokerRules = makeRules({
      ...baseRules,
      shinyClause: "joker",
    });
    const room = makeRoom(jokerRules);
    const members: RoomMemberInfo[] = [
      { memberId: "alice", displayName: "Alice", joinedAtMs: 1000, leftAtMs: null },
      { memberId: "bob", displayName: "Bob", joinedAtMs: 2000, leftAtMs: null },
    ];
    const bindings: MemberRunBinding[] = [
      { runNumber: 1, memberId: "alice", attemptId: "att-a1", updatedAtMs: 1000 },
      { runNumber: 1, memberId: "bob", attemptId: "att-b1", updatedAtMs: 2000 },
    ];

    const logEntries: RoomLogEntry[] = [
      {
        serverSeq: 1,
        entryId: "sys:rules:init",
        receivedAtMs: 1000,
        payload: {
          kind: "room_rules_updated",
          rules: baseRules,
          updatedByMemberId: "alice",
          applyMode: "from_now",
        },
      },
      makeAttemptLogEntry({
        serverSeq: 2,
        entryId: "r1-b-catch",
        memberId: "bob",
        attemptId: "att-b1",
        clientSeq: 1,
        observedServerSeq: 1,
        payload: makeWildPayload("b-bidoof", 399, "Bidoof", "loc:16", "Route 201"),
      }),
      // Bob switches to Joker with from_now at seq 3 while Alice is offline
      {
        serverSeq: 3,
        entryId: "r1-rules-from-now",
        receivedAtMs: 3000,
        payload: {
          kind: "room_rules_updated",
          rules: jokerRules,
          updatedByMemberId: "bob",
          applyMode: "from_now",
        },
      },
      // Alice reconnects and uploads her shiny Route 201 catch that was recorded at observedServerSeq=2 (before seq 3!)
      makeAttemptLogEntry({
        serverSeq: 4,
        entryId: "r1-a-offline-shiny",
        memberId: "alice",
        attemptId: "att-a1",
        clientSeq: 1,
        observedServerSeq: 2,
        payload: {
          ...makeWildPayload("a-shiny", 396, "Starly", "loc:16", "Route 201"),
          isShiny: true,
        },
      }),
      // Run 2 starts at seq 5, then a retroactive Joker edit happens in Run 2 at seq 6
      {
        serverSeq: 5,
        entryId: "r2-start",
        receivedAtMs: 5000,
        payload: { kind: "run_started", runNumber: 2, startedByMemberId: "alice" },
      },
      {
        serverSeq: 6,
        entryId: "r2-retro-joker",
        receivedAtMs: 6000,
        payload: {
          kind: "room_rules_updated",
          rules: jokerRules,
          updatedByMemberId: "alice",
          applyMode: "retroactive",
        },
      },
    ];

    const run1 = projectSoulLinkState({
      room,
      runNumber: 1,
      localMemberId: "alice",
      members,
      bindings,
      logEntries,
    });
    // Alice's offline catch stays paired on Route 201 (neither rewritten by seq 3 from_now nor seq 6 Run 2 retroactive!)
    const route201 = run1.groups.find((g) => g.groupId === "slot:loc:16:wild:0");
    expect(route201?.status).toBe("linked");
    expect(route201?.members.find((m) => m.memberId === "alice")?.pokemonId).toBe("a-shiny");
  });

  it("ignores debug-spawned local party Pokemon under Primary Type Clause, legendary limit, and party link checks", () => {
    const room = makeRoom({
      sharedDupesClause: true,
      primaryTypeClause: true,
      maxLegendariesInParty: 0,
    });
    const members = makeMembers(["alice", "Alice"], ["bob", "Bob"]);
    const bindings = makeBindings(["alice", "att-a"], ["bob", "att-b"]);
    const logEntries: RoomLogEntry[] = [
      makeAttemptLogEntry({
        serverSeq: 1,
        entryId: "e-a-starter",
        memberId: "alice",
        attemptId: "att-a",
        clientSeq: 1,
        observedServerSeq: 0,
        payload: makeStarterPayload("a-chimchar", 390, "Chimchar"),
      }),
      makeAttemptLogEntry({
        serverSeq: 2,
        entryId: "e-b-starter",
        memberId: "bob",
        attemptId: "att-b",
        clientSeq: 1,
        observedServerSeq: 1,
        payload: makeStarterPayload("b-piplup", 393, "Piplup"),
      }),
    ];

    const speciesPrimaryTypes = Array.from({ length: 494 }, () => 0);
    speciesPrimaryTypes[390] = 10; // Fire
    speciesPrimaryTypes[393] = 11; // Water
    speciesPrimaryTypes[130] = 11; // Water (debug Gyarados sharing Bob's Water primary type!)

    const projected = projectSoulLinkState({
      room,
      runNumber: 1,
      localMemberId: "alice",
      members,
      bindings,
      logEntries,
      localLiveState: makeLiveStateWithParty([
        {
          slot: 0,
          instanceKey: "a-chimchar:1:0",
          speciesId: 390,
          speciesName: "Chimchar",
          displayName: "Chimchar",
        },
        {
          slot: 1,
          instanceKey: "debug-gyarados:1:std",
          speciesId: 130,
          speciesName: "Gyarados",
          displayName: "DebugGyarados",
        },
        {
          slot: 2,
          instanceKey: "debug-mewtwo:1:std",
          speciesId: 150,
          speciesName: "Mewtwo",
          displayName: "DebugMewtwo",
        },
      ]),
      localSpeciesPrimaryTypes: speciesPrimaryTypes,
      localDebugIgnoredInstanceKeys: new Set(["debug-gyarados:1:std", "debug-mewtwo:1:std"]),
      presences: new Map([
        [
          "bob",
          {
            memberId: "bob",
            connected: true,
            lobbyState: null,
            telemetry: {
              runNumber: 1,
              attemptId: "att-b",
              scene: "overworld",
              areaKey: "loc:16",
              areaName: "Route 201",
              badgeCount: 0,
              battle: null,
              party: [
                {
                  slot: 0,
                  instanceKey: "b-piplup:1:0",
                  speciesId: 393,
                  speciesName: "Piplup",
                  displayName: "Piplup",
                  level: 5,
                  hp: 20,
                  maxHp: 20,
                  isShiny: false,
                  isEgg: false,
                  primaryTypeId: 11,
                  primaryTypeName: "Water",
                  statusConditions: [],
                },
              ],
              overLevelCapInstanceKeys: [],
              updatedAtMs: 5000,
            },
          },
        ],
      ]),
    });

    expect(projected.warnings.filter((w) => w.code === "primary_type_conflict")).toEqual([]);
    expect(projected.warnings.filter((w) => w.code === "party_link_mismatch")).toEqual([]);
    expect(projected.warnings.filter((w) => w.code === "legendary_limit_exceeded")).toEqual([]);
    const aliceTracker = projected.members.find((m) => m.memberId === "alice")?.tracker;
    expect(
      aliceTracker?.warnings.filter((w) => w.code === "legendary_limit_exceeded") ?? [],
    ).toEqual([]);
  });

  it("uses run-scoped resolvedRules for Primary Type Clause and deduplicates branch collisions by memberId", () => {
    // Room head rules have primaryTypeClause: true (enabled in Run 2), while Run 1 had it disabled.
    const run1Rules = makeRules({
      sharedDupesClause: true,
      primaryTypeClause: false,
      dupesMode: "branch",
    });
    const run2Rules = makeRules({
      sharedDupesClause: true,
      primaryTypeClause: true,
      dupesMode: "branch",
    });
    const room = makeRoom(run2Rules);
    // Both members intentionally share the exact same display name!
    const members: RoomMemberInfo[] = [
      { memberId: "alice", displayName: "Player", joinedAtMs: 1000, leftAtMs: null },
      { memberId: "bob", displayName: "Player", joinedAtMs: 2000, leftAtMs: null },
    ];
    const bindings: MemberRunBinding[] = [
      { runNumber: 1, memberId: "alice", attemptId: "att-a", updatedAtMs: 1000 },
      { runNumber: 1, memberId: "bob", attemptId: "att-b", updatedAtMs: 2000 },
    ];

    const logEntries: RoomLogEntry[] = [
      {
        serverSeq: 1,
        entryId: "sys:r1-rules",
        receivedAtMs: 1000,
        payload: {
          kind: "room_rules_updated",
          rules: run1Rules,
          updatedByMemberId: "alice",
          applyMode: "from_now",
        },
      },
      makeAttemptLogEntry({
        serverSeq: 2,
        entryId: "e-a-eevee",
        memberId: "alice",
        attemptId: "att-a",
        clientSeq: 1,
        observedServerSeq: 1,
        payload: makeWildPayload("a-eevee", 133, "EVOLI", "loc:16", "Route 201"),
      }),
      makeAttemptLogEntry({
        serverSeq: 3,
        entryId: "e-a-vap",
        memberId: "alice",
        attemptId: "att-a",
        clientSeq: 2,
        observedServerSeq: 2,
        payload: {
          type: "pokemon_updated",
          pokemonId: "a-eevee",
          change: "evolved",
          fromSpeciesId: 133,
          fromSpeciesName: "EVOLI",
          toSpeciesId: 134,
          toSpeciesName: "AQUANA",
          nickname: "AQUANA",
          displayName: "AQUANA",
          metLocationId: 16,
          metLocationName: "Route 201",
          areaKey: "loc:16",
          areaName: "Route 201",
        },
      }),
      makeAttemptLogEntry({
        serverSeq: 4,
        entryId: "e-b-eevee",
        memberId: "bob",
        attemptId: "att-b",
        clientSeq: 1,
        observedServerSeq: 3,
        payload: makeWildPayload("b-eevee", 133, "EVOLI", "loc:16", "Route 201"),
      }),
      makeAttemptLogEntry({
        serverSeq: 5,
        entryId: "e-b-vap",
        memberId: "bob",
        attemptId: "att-b",
        clientSeq: 2,
        observedServerSeq: 4,
        payload: {
          type: "pokemon_updated",
          pokemonId: "b-eevee",
          change: "evolved",
          fromSpeciesId: 133,
          fromSpeciesName: "EVOLI",
          toSpeciesId: 134,
          toSpeciesName: "AQUANA",
          nickname: "AQUANA2",
          displayName: "AQUANA2",
          metLocationId: 16,
          metLocationName: "Route 201",
          areaKey: "loc:16",
          areaName: "Route 201",
        },
      }),
      // Run 2 starts and enables Primary Type Clause
      {
        serverSeq: 6,
        entryId: "sys:r2-start",
        receivedAtMs: 5000,
        payload: { kind: "run_started", runNumber: 2, startedByMemberId: "alice" },
      },
      {
        serverSeq: 7,
        entryId: "sys:r2-rules",
        receivedAtMs: 6000,
        payload: {
          kind: "room_rules_updated",
          rules: run2Rules,
          updatedByMemberId: "alice",
          applyMode: "retroactive",
        },
      },
    ];

    const speciesPrimaryTypes = Array.from({ length: 494 }, () => 0);
    speciesPrimaryTypes[134] = 11; // Water

    const run1 = projectSoulLinkState({
      room,
      runNumber: 1,
      localMemberId: "alice",
      members,
      bindings,
      logEntries,
      localLiveState: makeLiveStateWithParty([
        {
          slot: 0,
          instanceKey: "a-eevee:1:0",
          speciesId: 134,
          speciesName: "AQUANA",
          displayName: "AQUANA",
        },
      ]),
      localSpeciesPrimaryTypes: speciesPrimaryTypes,
      presences: new Map([
        [
          "bob",
          {
            memberId: "bob",
            connected: true,
            lobbyState: null,
            telemetry: {
              runNumber: 1,
              attemptId: "att-b",
              scene: "overworld",
              areaKey: "loc:16",
              areaName: "Route 201",
              badgeCount: 0,
              battle: null,
              party: [
                {
                  slot: 0,
                  instanceKey: "b-eevee:1:0",
                  speciesId: 134,
                  speciesName: "AQUANA",
                  displayName: "AQUANA2",
                  level: 20,
                  hp: 60,
                  maxHp: 60,
                  isShiny: false,
                  isEgg: false,
                  primaryTypeId: 11,
                  primaryTypeName: "Water",
                  statusConditions: [],
                },
              ],
              overLevelCapInstanceKeys: [],
              updatedAtMs: 5000,
            },
          },
        ],
      ]),
    });

    // Run 1 had primaryTypeClause=false -> must NOT warn even though room head has true!
    expect(run1.warnings.filter((w) => w.code === "primary_type_conflict")).toEqual([]);
    // Both members share displayName "Player", yet branch collision must still be detected by memberId!
    expect(run1.warnings.some((w) => w.code === "duplicate_branch_evolution")).toBe(true);
  });

  it("recovers broken links, linked deaths, and shared dupes cleanly when a member rewinds, while preserving causal rerolls and dead-slot late catches", () => {
    const room = makeRoom({ sharedDupesClause: true, dupesMode: "family" });
    const members = makeMembers(["alice", "Alice"], ["bob", "Bob"]);
    const bindings = makeBindings(["alice", "att-a"], ["bob", "att-b"]);

    const baseLog: RoomLogEntry[] = [
      // Both start challenge and catch Route 201 linked pair (Alice: Starly, Bob: Shinx)
      makeAttemptLogEntry({
        serverSeq: 1,
        entryId: "a-1",
        memberId: "alice",
        attemptId: "att-a",
        clientSeq: 1,
        observedServerSeq: 0,
        payload: {
          type: "challenge_started",
          trigger: "pokeballs_obtained",
          areaKey: "loc:16",
          areaName: "Route 201",
        },
      }),
      makeAttemptLogEntry({
        serverSeq: 2,
        entryId: "a-2",
        memberId: "alice",
        attemptId: "att-a",
        clientSeq: 2,
        observedServerSeq: 0,
        payload: makeWildPayload("a-starly", 396, "Starly", "loc:16", "Route 201"),
      }),
      makeAttemptLogEntry({
        serverSeq: 3,
        entryId: "b-1",
        memberId: "bob",
        attemptId: "att-b",
        clientSeq: 1,
        observedServerSeq: 2,
        payload: {
          type: "challenge_started",
          trigger: "pokeballs_obtained",
          areaKey: "loc:16",
          areaName: "Route 201",
        },
      }),
      makeAttemptLogEntry({
        serverSeq: 4,
        entryId: "b-2",
        memberId: "bob",
        attemptId: "att-b",
        clientSeq: 2,
        observedServerSeq: 2,
        payload: makeWildPayload("b-shinx", 403, "Shinx", "loc:16", "Route 201"),
      }),
      // Alice catches Bidoof on Route 202 (clientSeq 3), fails Route 203 (clientSeq 4), and loses Starly (clientSeq 5)
      makeAttemptLogEntry({
        serverSeq: 5,
        entryId: "a-3",
        memberId: "alice",
        attemptId: "att-a",
        clientSeq: 3,
        observedServerSeq: 4,
        payload: makeWildPayload("a-bidoof", 399, "Bidoof", "loc:17", "Route 202"),
      }),
      // Bob sees Alice's Bidoof (observedServerSeq=5), rerolls a Bidoof on Route 202, and catches Kricketot on Route 203
      makeAttemptLogEntry({
        serverSeq: 6,
        entryId: "b-3",
        memberId: "bob",
        attemptId: "att-b",
        clientSeq: 3,
        observedServerSeq: 5,
        payload: {
          type: "encounter_resolved",
          areaKey: "loc:17",
          areaName: "Route 202",
          mapHeaderId: 356,
          locationId: 17,
          encounterKind: "wild",
          speciesId: 399,
          speciesName: "Bidoof",
          level: 3,
          isShiny: false,
          outcome: "fled",
          caughtPokemonId: null,
        },
      }),
      makeAttemptLogEntry({
        serverSeq: 7,
        entryId: "b-4",
        memberId: "bob",
        attemptId: "att-b",
        clientSeq: 4,
        observedServerSeq: 5,
        payload: makeWildPayload("b-kricketot", 401, "Kricketot", "loc:18", "Route 203"),
      }),
      makeAttemptLogEntry({
        serverSeq: 8,
        entryId: "a-4",
        memberId: "alice",
        attemptId: "att-a",
        clientSeq: 4,
        observedServerSeq: 7,
        payload: {
          type: "encounter_resolved",
          areaKey: "loc:18",
          areaName: "Route 203",
          mapHeaderId: 357,
          locationId: 18,
          encounterKind: "wild",
          speciesId: 63,
          speciesName: "Abra",
          level: 4,
          isShiny: false,
          outcome: "win",
          caughtPokemonId: null,
        },
      }),
      makeAttemptLogEntry({
        serverSeq: 9,
        entryId: "a-5",
        memberId: "alice",
        attemptId: "att-a",
        clientSeq: 5,
        observedServerSeq: 7,
        payload: {
          type: "pokemon_fainted",
          pokemonId: "a-starly",
          speciesId: 396,
          speciesName: "Starly",
          displayName: "Starly",
          level: 5,
          areaKey: "loc:18",
          areaName: "Route 203",
          inBattle: true,
          battleKind: "wild",
          opponentSpeciesId: 63,
          opponentSpeciesName: "Abra",
        },
      }),
    ];

    // Before Alice's rewind: Route 201 is linked_dead (Bob's Shinx is linked_dead), Route 203 is broken_failed (Bob's Kricketot is link_broken), Bidoof (399) is excluded.
    const beforeRewind = projectSoulLinkState({
      room,
      runNumber: 1,
      localMemberId: "bob",
      members,
      bindings,
      logEntries: baseLog,
    });
    expect(beforeRewind.groups.find((g) => g.groupId === "slot:loc:16:wild:0")?.status).toBe(
      "linked_dead",
    );
    expect(beforeRewind.groups.find((g) => g.groupId === "slot:loc:18:wild:0")?.status).toBe(
      "broken_failed",
    );
    expect(
      beforeRewind.members.find((m) => m.memberId === "bob")?.pokemonEffectiveStatus["b-shinx"],
    ).toBe("linked_dead");
    expect(
      beforeRewind.members.find((m) => m.memberId === "bob")?.pokemonEffectiveStatus["b-kricketot"],
    ).toBe("link_broken");
    expect(beforeRewind.sharedExcludedFamilyRootIds).toContain(399);

    // Alice rewinds to clientSeq=2 (right after catching Starly, before Bidoof, Route 203 failure, and Starly faint)!
    const afterAliceRewindLog: RoomLogEntry[] = [
      ...baseLog,
      makeAttemptLogEntry({
        serverSeq: 10,
        entryId: "a-6-rewind",
        memberId: "alice",
        attemptId: "att-a",
        clientSeq: 6,
        observedServerSeq: 9,
        payload: {
          type: "timeline_rewound",
          targetSeq: 2,
          reason: "unsaved_exit",
          checkpointId: "cp-1",
          checkpointLabel: "Caught Starly",
        },
      }),
    ];

    const afterRewind = projectSoulLinkState({
      room,
      runNumber: 1,
      localMemberId: "bob",
      members,
      bindings,
      logEntries: afterAliceRewindLog,
    });
    // Route 201 recovers to linked (both alive); Route 203 recovers to waiting_partner (Bob's Kricketot alive); Bidoof is no longer excluded!
    expect(afterRewind.groups.find((g) => g.groupId === "slot:loc:16:wild:0")?.status).toBe(
      "linked",
    );
    expect(afterRewind.groups.find((g) => g.groupId === "slot:loc:18:wild:0")?.status).toBe(
      "waiting_partner",
    );
    const bobAfter = afterRewind.members.find((m) => m.memberId === "bob");
    expect(bobAfter?.pokemonEffectiveStatus["b-shinx"]).toBe("alive");
    expect(bobAfter?.pokemonEffectiveStatus["b-kricketot"]).toBe("alive");
    expect(afterRewind.sharedExcludedFamilyRootIds).not.toContain(399);
    expect(afterRewind.activeDeathEventIds).toEqual([]);
    // Bob's historical Route 202 reroll of Bidoof (at observedServerSeq=5) stays open (NOT retroactively failed)!
    expect(bobAfter?.tracker?.areaSlots.find((s) => s.areaKey === "loc:17")?.status).toBe("open");
    expect(bobAfter?.tracker?.areaSlots.find((s) => s.areaKey === "loc:17")?.rerolls).toHaveLength(
      1,
    );

    // Now test dead-slot propagation when Bob's Shinx dies while Alice had Starly, Alice rewinds Starly to seq=1, then catches a new Route 201 mon!
    const deadSlotLog: RoomLogEntry[] = [
      ...afterAliceRewindLog,
      makeAttemptLogEntry({
        serverSeq: 11,
        entryId: "b-5-faint",
        memberId: "bob",
        attemptId: "att-b",
        clientSeq: 5,
        observedServerSeq: 10,
        payload: {
          type: "pokemon_fainted",
          pokemonId: "b-shinx",
          speciesId: 403,
          speciesName: "Shinx",
          displayName: "Shinx",
          level: 6,
          areaKey: "loc:17",
          areaName: "Route 202",
          inBattle: true,
          battleKind: "trainer",
          opponentSpeciesId: 399,
          opponentSpeciesName: "Bidoof",
        },
      }),
      // Alice rewinds to clientSeq=1 (before catching Starly) and then catches a new Route 201 mon (Pidgey).
      makeAttemptLogEntry({
        serverSeq: 12,
        entryId: "a-7-rewind",
        memberId: "alice",
        attemptId: "att-a",
        clientSeq: 7,
        observedServerSeq: 11,
        payload: {
          type: "timeline_rewound",
          targetSeq: 1,
          reason: "checkpoint_restore",
          checkpointId: "cp-0",
          checkpointLabel: "Before Route 201",
        },
      }),
      makeAttemptLogEntry({
        serverSeq: 13,
        entryId: "a-8-new-catch",
        memberId: "alice",
        attemptId: "att-a",
        clientSeq: 8,
        observedServerSeq: 12,
        payload: makeWildPayload("a-pidgey-new", 16, "Pidgey", "loc:16", "Route 201"),
      }),
    ];

    const deadSlotProj = projectSoulLinkState({
      room,
      runNumber: 1,
      localMemberId: "alice",
      members,
      bindings,
      logEntries: deadSlotLog,
    });
    expect(deadSlotProj.groups.find((g) => g.groupId === "slot:loc:16:wild:0")?.status).toBe(
      "linked_dead",
    );
    expect(
      deadSlotProj.members.find((m) => m.memberId === "alice")?.pokemonEffectiveStatus[
        "a-pidgey-new"
      ],
    ).toBe("linked_dead");
  });
});
