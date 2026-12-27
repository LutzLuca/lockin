import type {
  AttemptEventRecord,
  DecodedBoxPokemon,
  DecodedPartyPokemon,
  LiveGameState,
} from "@lockin/domain";
import { describe, expect, it } from "vitest";
import { LiveObservationDetector } from "./detector.ts";
import {
  makeTestBoxMon,
  makeTestLiveState,
  makeTestPartyMon,
  makeTestWildBattle as makeWildBattle,
} from "./test-fixtures.ts";

function makePartyMon(overrides?: Partial<DecodedPartyPokemon>): DecodedPartyPokemon {
  return makeTestPartyMon({
    pid: 0xe6463bdc,
    otId: 0x410b37d7,
    abilityId: 68,
    abilityName: "Hexaplaga",
    hp: 21,
    maxHp: 21,
    ...overrides,
  });
}

function makeBoxMon(overrides?: Partial<DecodedBoxPokemon>): DecodedBoxPokemon {
  return makeTestBoxMon({
    pid: 0xe6463bdc,
    otId: 0x410b37d7,
    abilityId: 68,
    abilityName: "Hexaplaga",
    ...overrides,
  });
}

function makeState(overrides?: Partial<LiveGameState>): LiveGameState {
  return makeTestLiveState({
    updatedAtMs: 1000,
    trainer: { tid: 14295, sid: 16651, badges: 0, badgeCount: 0, bossProgressMask: 0 },
    location: { mapHeaderId: 411, locationId: 1, name: "Zweiblattdorf", settled: true },
    hasPokeballs: false,
    ...overrides,
  });
}

describe("LiveObservationDetector", () => {
  it("detects starter, Poké Ball challenge start, wild capture during battle, and suppresses post-capture grinding", () => {
    let seqId = 0;
    const detector = new LiveObservationDetector([], () => `ev-${++seqId}`);
    const starter = makePartyMon();

    // Starter obtained before Poké Balls
    const e1 = detector.observe(makeState({ frame: 100, party: [starter], hasPokeballs: false }));
    expect(e1.map((e) => e.payload.type)).toEqual(["pokemon_obtained"]);
    if (e1[0]?.payload.type === "pokemon_obtained") {
      expect(e1[0].payload.originKind).toBe("starter");
    }

    // Receive first Poké Ball -> challenge_started
    const e2 = detector.observe(makeState({ frame: 200, party: [starter], hasPokeballs: true }));
    expect(e2.map((e) => e.payload.type)).toEqual(["challenge_started"]);

    // Enter wild battle on Route 201, catch Staralili (appears in party while still on nickname screen!)
    const caughtStarly = makePartyMon({
      pid: 0x11112222,
      speciesId: 396,
      speciesName: "STARALILI",
      slot: 1,
      level: 3,
      hp: 5,
      maxHp: 15,
    });
    const battle = makeWildBattle();
    expect(
      detector.observe(
        makeState({ frame: 300, scene: "battle", hasPokeballs: true, party: [starter], battle }),
      ),
    ).toEqual([]);

    const eCatch = detector.observe(
      makeState({
        frame: 350,
        scene: "battle",
        hasPokeballs: true,
        party: [starter, caughtStarly],
        battle: { ...battle, outcome: "captured", rawOutcomeCode: 4 },
      }),
    );
    expect(eCatch).toHaveLength(1);
    expect(eCatch[0]?.payload.type).toBe("pokemon_obtained");
    const caughtPayload = eCatch[0]?.payload;
    expect(caughtPayload?.type === "pokemon_obtained" && caughtPayload.originKind).toBe(
      "wild_capture",
    );

    // Battle exits -> encounter_resolved shares the linkedEncounterEventId
    const eEnd = detector.observe(
      makeState({
        frame: 380,
        scene: "overworld",
        hasPokeballs: true,
        party: [starter, caughtStarly],
        battle: null,
      }),
    );
    expect(eEnd).toHaveLength(1);
    expect(eEnd[0]?.payload.type).toBe("encounter_resolved");
    if (
      eEnd[0]?.payload.type === "encounter_resolved" &&
      caughtPayload?.type === "pokemon_obtained"
    ) {
      expect(eEnd[0].id).toBe(caughtPayload.linkedEncounterEventId);
      expect(eEnd[0].payload.outcome).toBe("captured");
      expect(eEnd[0].payload.caughtPokemonId).toBe(caughtPayload.pokemonId);
    }

    // Subsequent ordinary non-shiny wild KO on Route 201 is suppressed as grinding.
    const grindBattle = makeWildBattle({ dtoAddr: 0x022c1000, outcome: "win", rawOutcomeCode: 1 });
    detector.observe(
      makeState({
        frame: 400,
        scene: "battle",
        hasPokeballs: true,
        party: [starter, caughtStarly],
        battle: grindBattle,
      }),
    );
    const eGrindEnd = detector.observe(
      makeState({
        frame: 420,
        scene: "overworld",
        hasPokeballs: true,
        party: [starter, caughtStarly],
        battle: null,
      }),
    );
    expect(eGrindEnd).toEqual([]);
  });

  it("correlates a capture sent directly to PC when party is full and preserves Shedinja + evolution lineage", () => {
    let seqId = 0;
    const detector = new LiveObservationDetector([], () => `ev-${++seqId}`);
    const nincada = makePartyMon({
      pid: 0x55aa1234,
      speciesId: 290,
      speciesName: "NINCADA",
      slot: 0,
    });
    const initEvents = detector.observe(
      makeState({ frame: 10, party: [nincada], hasPokeballs: true }),
    );
    const obtainedNincada = initEvents.find((e) => e.payload.type === "pokemon_obtained")?.payload;
    const nincadaId =
      obtainedNincada && obtainedNincada.type === "pokemon_obtained"
        ? obtainedNincada.pokemonId
        : "";
    expect(nincadaId).not.toBe("");

    // Nincada evolves into Ninjask + spawns Shedinja with identical PID/OTID!
    const ninjask = makePartyMon({
      pid: 0x55aa1234,
      speciesId: 291,
      speciesName: "NINJASK",
      slot: 0,
    });
    const shedinja = makePartyMon({
      pid: 0x55aa1234,
      speciesId: 292,
      speciesName: "NINJATOM",
      slot: 1,
      hp: 1,
      maxHp: 1,
    });
    const evoEvents = detector.observe(
      makeState({ frame: 50, party: [ninjask, shedinja], hasPokeballs: true }),
    );
    expect(evoEvents.map((e) => e.payload.type)).toEqual(["pokemon_updated", "pokemon_obtained"]);
    const upd = evoEvents[0]?.payload;
    const shed = evoEvents[1]?.payload;
    expect(upd?.type === "pokemon_updated" && upd.change).toBe("evolved");
    expect(upd?.type === "pokemon_updated" && upd.pokemonId).toBe(nincadaId);
    if (shed?.type === "pokemon_obtained") {
      expect(shed.originKind).toBe("shedinja_split");
      expect(shed.sourcePokemonId).toBe(nincadaId);
      expect(shed.sourceSpeciesId).toBe(291);
    }

    // Wild capture sent directly to PC box 10 frames after battle exits
    const wildBattle = makeWildBattle({
      dtoAddr: 0x022c2000,
      outcome: "captured",
      rawOutcomeCode: 4,
    });
    detector.observe(
      makeState({
        frame: 100,
        scene: "battle",
        hasPokeballs: true,
        party: [ninjask, shedinja],
        battle: wildBattle,
      }),
    );
    const encEnd = detector.observe(
      makeState({
        frame: 110,
        scene: "overworld",
        hasPokeballs: true,
        party: [ninjask, shedinja],
        battle: null,
      }),
    );
    expect(encEnd).toHaveLength(1);
    const encId = encEnd[0]?.id;

    const pcCatch = detector.observe(
      makeState({
        frame: 120,
        scene: "overworld",
        hasPokeballs: true,
        party: [ninjask, shedinja],
        boxedCount: 1,
        boxedPokemon: [makeBoxMon({ pid: 0x11112222, speciesId: 396, speciesName: "STARALILI" })],
      }),
    );
    expect(pcCatch).toHaveLength(1);
    if (pcCatch[0]?.payload.type === "pokemon_obtained") {
      expect(pcCatch[0].payload.originKind).toBe("wild_capture");
      expect(pcCatch[0].payload.linkedEncounterEventId).toBe(encId);
    }
  });

  it("detects faints and party wipes cleanly without firing false faints across savestate/epoch restores or rehydration", () => {
    let seqId = 0;
    const detector = new LiveObservationDetector([], () => `ev-${++seqId}`);
    const mon = makePartyMon({ hp: 21, maxHp: 21 });
    const trainerBattle = makeWildBattle({
      dtoAddr: 0x022c3000,
      kind: "trainer",
      battleType: 1,
      enemies: [
        makePartyMon({ pid: 0x99990001, speciesId: 110, speciesName: "SMOGMOG", level: 5 }),
      ],
    });

    const initial = detector.observe(
      makeState({
        epoch: 1,
        frame: 100,
        scene: "battle",
        hasPokeballs: true,
        party: [mon],
        battle: trainerBattle,
      }),
    );
    expect(initial.map((e) => e.payload.type)).toEqual(["challenge_started", "pokemon_obtained"]);

    // Faint + wipe inside trainer battle
    const wipeEvents = detector.observe(
      makeState({
        epoch: 1,
        frame: 150,
        scene: "battle",
        hasPokeballs: true,
        party: [{ ...mon, hp: 0 }],
        battle: { ...trainerBattle, outcome: "lose", rawOutcomeCode: 2 },
      }),
    );
    expect(wipeEvents.map((e) => e.payload.type)).toEqual([
      "pokemon_fainted",
      "party_wipe_detected",
    ]);
    if (wipeEvents[0]?.payload.type === "pokemon_fainted") {
      expect(wipeEvents[0].payload.opponentSpeciesName).toBe("SMOGMOG");
      expect(wipeEvents[0].payload.battleKind).toBe("trainer");
    }

    // Rehydrate a new detector from persisted events, then load a checkpoint at epoch 2 with mon at 0 HP -> zero duplicate events!
    const historical: AttemptEventRecord[] = [...initial, ...wipeEvents].map((e, i) => ({
      id: e.id,
      attemptId: "att-1",
      seq: i + 1,
      source: "auto",
      epoch: e.epoch,
      frame: e.frame,
      observedServerSeq: 0,
      observedRoomKey: null,
      createdAtMs: e.createdAtMs,
      payload: e.payload,
    }));
    const rehydrated = new LiveObservationDetector(historical, () => `ev-${++seqId}`);
    const afterRestore = rehydrated.observe(
      makeState({
        epoch: 2,
        frame: 50,
        scene: "overworld",
        hasPokeballs: true,
        party: [{ ...mon, hp: 0 }],
      }),
    );
    expect(afterRestore).toEqual([]);
  });

  it.each([3, 0])(
    "keeps the surviving right foe when a Gen IV split-party capture reaches the PC later (battler %i)",
    (caughtBattlerIdx) => {
      const detector = new LiveObservationDetector();
      const left = makePartyMon({ pid: 12, speciesId: 16, hp: 0 });
      const right = makePartyMon({ pid: 13, speciesId: 19, slot: 1, isShiny: true });
      const battle = makeWildBattle({
        battleType: 0x4a,
        isDouble: true,
        isPartner: true,
        enemies: [left, right],
        activeEnemyIndices: [0, 1],
        activeSlots: [0, 0, 0, 0],
        caughtBattlerIdx,
        locationId: 177,
        locationName: "Route 29",
        mapHeaderId: 33,
        outcome: "captured",
        rawOutcomeCode: 4,
      });
      const baseline = makeState({
        profile: "ipkd_rev0",
        party: [makePartyMon()],
        hasPokeballs: true,
      });
      detector.observe(baseline);
      detector.observe({ ...baseline, frame: 110, scene: "battle", battle });
      const resolved = detector
        .observe({ ...baseline, frame: 120 })
        .find((e) => e.payload.type === "encounter_resolved");
      expect(resolved?.payload).toMatchObject({
        speciesId: 19,
        areaKey: "hgss:loc:177",
        isShiny: true,
        outcome: "captured",
      });
      const obtained = detector
        .observe({
          ...baseline,
          frame: 130,
          boxedCount: 1,
          boxedPokemon: [makeBoxMon({ pid: right.pid, speciesId: 19, isShiny: true })],
        })
        .find((e) => e.payload.type === "pokemon_obtained");
      expect(obtained?.payload).toMatchObject({
        linkedEncounterEventId: resolved?.id,
        originKind: "wild_capture",
      });
    },
  );
  it("prevents mid-battle capture fabrication, tracks wild double catch by PID, handles traded egg hatch, and respects manual challenge_started", () => {
    let seqId = 0;
    const detector = new LiveObservationDetector([], () => `ev-${++seqId}`);
    const lead = makePartyMon({ pid: 0xaaaaaaaa, speciesId: 166, speciesName: "LEDIAN" });
    const wildLeft = makePartyMon({ pid: 0xbbbb0001, speciesId: 396, speciesName: "STARALILI" });
    const wildRight = makePartyMon({
      pid: 0xbbbb0002,
      speciesId: 403,
      speciesName: "SHEINUX",
      isShiny: true,
    });

    // Attaching mid-battle must NOT fabricate a capture from the player's unseen lead!
    const doubleWild = makeWildBattle({
      dtoAddr: 0x022c4000,
      isDouble: true,
      battleType: 0x04a,
      enemies: [wildLeft, wildRight],
      activeEnemyIndices: [0, 1],
    });
    const attachEvents = detector.observe(
      makeState({
        epoch: 1,
        frame: 100,
        scene: "battle",
        hasPokeballs: true,
        party: [lead],
        battle: doubleWild,
      }),
    );
    const leadObtained = attachEvents.find((e) => e.payload.type === "pokemon_obtained")?.payload;
    expect(leadObtained?.type === "pokemon_obtained" && leadObtained.originKind).toBe(
      "unclassified",
    );

    // Catch the SECOND (shiny) enemy in the wild double battle -> PID matches wildRight (SHEINUX)!
    const caughtRight = makePartyMon({
      pid: 0xbbbb0002,
      speciesId: 403,
      speciesName: "SHEINUX",
      isShiny: true,
      slot: 1,
    });
    const catchEvs = detector.observe(
      makeState({
        epoch: 1,
        frame: 140,
        scene: "battle",
        hasPokeballs: true,
        party: [lead, caughtRight],
        battle: { ...doubleWild, outcome: "captured", rawOutcomeCode: 4, caughtBattlerIdx: 3 },
      }),
    );
    expect(catchEvs).toHaveLength(1);
    const endEvs = detector.observe(
      makeState({
        epoch: 1,
        frame: 160,
        scene: "overworld",
        hasPokeballs: true,
        party: [lead, caughtRight],
        battle: null,
      }),
    );
    expect(endEvs).toHaveLength(1);
    if (endEvs[0]?.payload.type === "encounter_resolved") {
      expect(endEvs[0].payload.speciesId).toBe(403);
      expect(endEvs[0].payload.isShiny).toBe(true);
    }

    // Because the caught mon was SHINY, ordinary non-shiny wild encounters on Route 201 are NOT suppressed.
    const nextWild = makeWildBattle({ dtoAddr: 0x022c5000, outcome: "fled", rawOutcomeCode: 5 });
    detector.observe(
      makeState({
        epoch: 1,
        frame: 170,
        scene: "battle",
        hasPokeballs: true,
        party: [lead, caughtRight],
        battle: nextWild,
      }),
    );
    const fledEvs = detector.observe(
      makeState({
        epoch: 1,
        frame: 180,
        scene: "overworld",
        hasPokeballs: true,
        party: [lead, caughtRight],
        battle: null,
      }),
    );
    expect(fledEvs.map((e) => e.payload.type)).toEqual(["encounter_resolved"]);

    // Traded egg hatches under new OTID -> preserves original pokemonId via PID match!
    const tradedEgg = makePartyMon({
      pid: 0xcccc1234,
      otId: 0x11112222,
      speciesId: 175,
      speciesName: "TOGEPI",
      isEgg: true,
      slot: 2,
    });
    const eggEvs = detector.observe(
      makeState({
        epoch: 1,
        frame: 200,
        hasPokeballs: true,
        party: [lead, caughtRight, tradedEgg],
      }),
    );
    const eggId = eggEvs[0]?.payload.type === "pokemon_obtained" ? eggEvs[0].payload.pokemonId : "";
    expect(eggId).not.toBe("");

    const hatchedTogepi = makePartyMon({
      pid: 0xcccc1234,
      otId: 0x410b37d7, // new hatcher OTID!
      speciesId: 175,
      speciesName: "TOGEPI",
      isEgg: false,
      slot: 2,
    });
    const hatchEvs = detector.observe(
      makeState({
        epoch: 1,
        frame: 220,
        hasPokeballs: true,
        party: [lead, caughtRight, hatchedTogepi],
      }),
    );
    expect(hatchEvs).toHaveLength(1);
    expect(hatchEvs[0]?.payload.type).toBe("pokemon_updated");
    if (hatchEvs[0]?.payload.type === "pokemon_updated") {
      expect(hatchEvs[0].payload.pokemonId).toBe(eggId);
      expect(hatchEvs[0].payload.change).toBe("hatched");
      expect(hatchEvs[0].payload.newInstanceKey).toBe(hatchedTogepi.instanceKey);
    }

    // Rehydrating a fresh detector from the egg + hatched events recognizes hatchedTogepi without re-emitting!
    const eggHistory: AttemptEventRecord[] = [...eggEvs, ...hatchEvs].map((e, i) => ({
      id: e.id,
      attemptId: "att-egg",
      seq: i + 1,
      source: "auto",
      epoch: e.epoch,
      frame: e.frame,
      observedServerSeq: 0,
      observedRoomKey: null,
      createdAtMs: e.createdAtMs,
      payload: e.payload,
    }));
    const rehydratedEggDetector = new LiveObservationDetector(eggHistory, () => `ev-${++seqId}`);
    expect(
      rehydratedEggDetector.observe(
        makeState({ epoch: 2, frame: 10, hasPokeballs: false, party: [hatchedTogepi] }),
      ),
    ).toEqual([]);

    // Manual set_challenge_started: false is NOT immediately overwritten by hasPokeballs: true!
    detector.applyPlayerCorrection({
      type: "player_correction",
      action: "set_challenge_started",
      started: false,
    });
    const afterManual = detector.observe(
      makeState({
        epoch: 1,
        frame: 240,
        hasPokeballs: true,
        party: [lead, caughtRight, hatchedTogepi],
      }),
    );
    expect(afterManual).toEqual([]);
  });

  it("correlates multiple overlapping delayed PC captures and unsuppresses grinding after ignoring a capture", () => {
    let seqId = 0;
    const detector = new LiveObservationDetector([], () => `ev-${++seqId}`);
    const lead = makePartyMon({ pid: 0x10000001, speciesId: 166, speciesName: "LEDIAN" });
    detector.observe(makeState({ frame: 10, party: [lead], hasPokeballs: true }));

    // Battle 1 (Route 201): catch Staralili sent to PC
    const b1 = makeWildBattle({
      dtoAddr: 0x022c6000,
      mapHeaderId: 3,
      locationName: "Route 201",
      outcome: "captured",
      rawOutcomeCode: 4,
      enemies: [makePartyMon({ pid: 0x20000001, speciesId: 396, speciesName: "STARALILI" })],
    });
    detector.observe(
      makeState({ frame: 20, scene: "battle", hasPokeballs: true, party: [lead], battle: b1 }),
    );
    const end1 = detector.observe(
      makeState({ frame: 30, scene: "overworld", hasPokeballs: true, party: [lead], battle: null }),
    );
    const enc1Id = end1[0]?.id;
    expect(enc1Id).toBeDefined();

    // Battle 2 (Route 202) finishes BEFORE first PC delta arrives!
    const b2 = makeWildBattle({
      dtoAddr: 0x022c7000,
      mapHeaderId: 356,
      locationId: 17,
      locationName: "Route 202",
      outcome: "captured",
      rawOutcomeCode: 4,
      enemies: [makePartyMon({ pid: 0x20000002, speciesId: 403, speciesName: "SHEINUX" })],
    });
    detector.observe(
      makeState({ frame: 40, scene: "battle", hasPokeballs: true, party: [lead], battle: b2 }),
    );
    const end2 = detector.observe(
      makeState({ frame: 50, scene: "overworld", hasPokeballs: true, party: [lead], battle: null }),
    );
    const enc2Id = end2[0]?.id;
    expect(enc2Id).toBeDefined();

    // Single PC delta delivers BOTH Pokémon -> both correlate to their own encounters!
    const pcEvents = detector.observe(
      makeState({
        frame: 60,
        scene: "overworld",
        hasPokeballs: true,
        party: [lead],
        boxedCount: 2,
        boxedPokemon: [
          makeBoxMon({ pid: 0x20000001, speciesId: 396, speciesName: "STARALILI", slot: 0 }),
          makeBoxMon({ pid: 0x20000002, speciesId: 403, speciesName: "SHEINUX", slot: 1 }),
        ],
      }),
    );
    expect(pcEvents).toHaveLength(2);
    const first = pcEvents[0]?.payload;
    const second = pcEvents[1]?.payload;
    expect(first?.type === "pokemon_obtained" && first.linkedEncounterEventId).toBe(enc1Id);
    expect(second?.type === "pokemon_obtained" && second.linkedEncounterEventId).toBe(enc2Id);

    // Ignoring Staralili unsuppresses Route 201 so the next ordinary wild KO is recorded.
    const starlyId = first?.type === "pokemon_obtained" ? first.pokemonId : "";
    detector.applyPlayerCorrection({
      type: "player_correction",
      action: "classify_pokemon",
      pokemonId: starlyId,
      slotKind: "wild",
      areaKey: null,
      areaName: null,
      ignore: true,
    });
    const koBattle = makeWildBattle({
      dtoAddr: 0x022c8000,
      mapHeaderId: 3,
      locationName: "Route 201",
      outcome: "win",
      rawOutcomeCode: 1,
      enemies: [makePartyMon({ pid: 0x20000003, speciesId: 399, speciesName: "BIDIZA" })],
    });
    detector.observe(
      makeState({
        frame: 80,
        scene: "battle",
        hasPokeballs: true,
        party: [lead],
        battle: koBattle,
      }),
    );
    const afterIgnoreKo = detector.observe(
      makeState({ frame: 90, scene: "overworld", hasPokeballs: true, party: [lead], battle: null }),
    );
    expect(afterIgnoreKo.map((e) => e.payload.type)).toEqual(["encounter_resolved"]);
  });

  it("uses PK4 metLocation/eggLocation for unclassified Pokémon instead of the current overworld map", () => {
    let seqId = 0;
    const detector = new LiveObservationDetector([], () => `ev-${++seqId}`);
    const events = detector.observe(
      makeState({
        frame: 10,
        scene: "overworld",
        hasPokeballs: true,
        location: { mapHeaderId: 3, locationId: 6, name: "Jubelstadt", settled: true },
        party: [
          makePartyMon({
            slot: 0,
            pid: 0x01010101,
            speciesId: 207,
            speciesName: "SKORGLA",
            metLocationId: 17,
            metLocationName: "Route 202",
          }),
          makePartyMon({
            slot: 1,
            pid: 0x02020202,
            speciesId: 122,
            speciesName: "PANTIMOS",
            metLocationId: 76,
            metLocationName: "See der Wahrheit",
          }),
          makePartyMon({
            slot: 2,
            pid: 0x03030303,
            speciesId: 175,
            speciesName: "TOGEPI",
            isEgg: true,
            metLocationId: 0,
            metLocationName: "Mystery Zone",
            eggLocationId: 10,
            eggLocationName: "Ewigenau",
          }),
          makePartyMon({
            slot: 3,
            pid: 0x04040404,
            speciesId: 133,
            speciesName: "EVOLI",
            metLocationId: 2001,
            metLocationName: "Linktausch",
          }),
        ],
      }),
    );

    const obtained = events.map((e) => e.payload).filter((p) => p.type === "pokemon_obtained");
    expect(obtained).toHaveLength(4);
    expect(obtained[0]?.areaKey).toBe("loc:17");
    expect(obtained[0]?.areaName).toBe("Route 202");
    expect(obtained[1]?.areaKey).toBe("loc:76");
    expect(obtained[1]?.areaName).toBe("See der Wahrheit");
    expect(obtained[2]?.areaKey).toBe("loc:10");
    expect(obtained[2]?.areaName).toBe("Ewigenau");
    // Special PK4 location IDs (>= 2000) fall back to the current overworld map.
    expect(obtained[3]?.areaKey).toBe("loc:6");
    expect(obtained[3]?.areaName).toBe("Jubelstadt");
  });

  it("preserves epoch baseline guard across boot/title frames and respects causal initialSuppressedSlots", () => {
    let seqId = 0;
    const raichuHist: AttemptEventRecord[] = [
      {
        id: "hist-1",
        attemptId: "att-1",
        seq: 1,
        source: "auto",
        epoch: 1,
        frame: 100,
        observedServerSeq: 0,
        observedRoomKey: null,
        createdAtMs: 1000,
        payload: {
          type: "pokemon_obtained",
          pokemonId: "mon-pika",
          identityKey: "12345678:410b37d7",
          instanceKey: "12345678:410b37d7:std",
          speciesId: 26,
          speciesName: "RAICHU",
          nickname: "Sparky",
          displayName: "Sparky",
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
      },
    ];

    // Rehydrate with empty initialSuppressedSlots (e.g. Route 201 catch was a shared dupe, so slot is still open).
    const detector = new LiveObservationDetector(raichuHist, () => `ev-${++seqId}`, {
      initialSuppressedSlots: [],
    });

    // Epoch 2 starts with a booting frame, then loads an older save where the same mon is still Pikachu.
    expect(
      detector.observe(makeState({ epoch: 2, frame: 1, scene: "booting", party: [] })),
    ).toEqual([]);
    const loaded = detector.observe(
      makeState({
        epoch: 2,
        frame: 50,
        scene: "overworld",
        hasPokeballs: true,
        party: [
          makePartyMon({
            pid: 0x12345678,
            speciesId: 25,
            speciesName: "PIKACHU",
            nickname: "Sparky",
            displayName: "Sparky",
          }),
        ],
      }),
    );
    // Must NOT emit a bogus backwards evolution (Raichu -> Pikachu).
    expect(loaded.some((e) => e.payload.type === "pokemon_updated")).toBe(false);

    // Because Route 201 was NOT suppressed in initialSuppressedSlots, fleeing a Bidoof on Route 201 IS emitted.
    const bidoofBattle = makeWildBattle({
      dtoAddr: 0x022c9000,
      outcome: "fled",
      rawOutcomeCode: 5,
      enemies: [makePartyMon({ pid: 0x99887766, speciesId: 399, speciesName: "BIDIZA" })],
    });
    detector.observe(
      makeState({
        epoch: 2,
        frame: 100,
        scene: "battle",
        hasPokeballs: true,
        party: [makePartyMon({ pid: 0x12345678, speciesId: 25, speciesName: "PIKACHU" })],
        battle: bidoofBattle,
      }),
    );
    const fled = detector.observe(
      makeState({
        epoch: 2,
        frame: 120,
        scene: "overworld",
        hasPokeballs: true,
        party: [makePartyMon({ pid: 0x12345678, speciesId: 25, speciesName: "PIKACHU" })],
        battle: null,
      }),
    );
    expect(fled).toHaveLength(1);
    expect(fled[0]?.payload.type).toBe("encounter_resolved");
  });

  it("tracks FireRed (bprd_rev0) encounters using battle.locationId and skips special met locations (0xFD..0xFF)", () => {
    let seqId = 0;
    const detector = new LiveObservationDetector([], () => `ev-${++seqId}`);
    const starter = makePartyMon({
      pid: 0x33330001,
      speciesId: 4,
      speciesName: "GLUMANDA",
      metLocationId: 0x58,
      metLocationName: "ALABASTIA",
    });
    const inGameTrade = makePartyMon({
      slot: 1,
      pid: 0x33330002,
      speciesId: 122,
      speciesName: "PANTIMOS",
      metLocationId: 0xfe,
      metLocationName: "Ingame-Tausch",
    });

    const initial = detector.observe(
      makeState({
        profile: "bprd_rev0",
        frame: 10,
        scene: "overworld",
        hasPokeballs: true,
        location: { mapHeaderId: (3 << 8) | 19, locationId: 0x65, name: "ROUTE 1", settled: true },
        party: [starter, inGameTrade],
      }),
    );
    const obtained = initial.map((e) => e.payload).filter((p) => p.type === "pokemon_obtained");
    expect(obtained[0]?.areaKey).toBe("frlg:loc:88");
    expect(obtained[0]?.areaName).toBe("ALABASTIA");
    // In-game trade metLocationId 0xFE falls back to current overworld area instead of frlg:loc:254.
    expect(obtained[1]?.areaKey).toBe("frlg:loc:101");
    expect(obtained[1]?.areaName).toBe("ROUTE 1");

    // Wild encounter on Route 1 using FireRed battle.locationId (0x65) instead of Platinum map table.
    const wildPidgey = makePartyMon({ pid: 0x44440001, speciesId: 16, speciesName: "TAUBSI" });
    const frBattle = makeWildBattle({
      dtoAddr: 1,
      mapHeaderId: (3 << 8) | 19,
      locationId: 0x65,
      locationName: "ROUTE 1",
      outcome: "fled",
      rawOutcomeCode: 4,
      enemies: [wildPidgey],
    });
    detector.observe(
      makeState({
        profile: "bprd_rev0",
        frame: 30,
        scene: "battle",
        hasPokeballs: true,
        location: { mapHeaderId: (3 << 8) | 19, locationId: 0x65, name: "ROUTE 1", settled: false },
        party: [starter, inGameTrade],
        battle: frBattle,
      }),
    );
    const resolved = detector.observe(
      makeState({
        profile: "bprd_rev0",
        frame: 50,
        scene: "overworld",
        hasPokeballs: true,
        location: { mapHeaderId: (3 << 8) | 19, locationId: 0x65, name: "ROUTE 1", settled: true },
        party: [starter, inGameTrade],
        battle: null,
      }),
    );
    expect(resolved).toHaveLength(1);
    expect(resolved[0]?.payload).toMatchObject({
      type: "encounter_resolved",
      areaKey: "frlg:loc:101",
      areaName: "ROUTE 1",
      locationId: 0x65,
      speciesId: 16,
      outcome: "fled",
    });

    // Catching tutorial (e.g. Old Man demo) with temporary Poké Ball must NOT start the challenge.
    const freshDetector = new LiveObservationDetector([], () => `ev-${++seqId}`);
    const tutorialEvents = freshDetector.observe(
      makeState({
        profile: "bprd_rev0",
        frame: 60,
        scene: "battle",
        hasPokeballs: true,
        location: {
          mapHeaderId: (3 << 8) | 1,
          locationId: 0x59,
          name: "VERTANIA CITY",
          settled: false,
        },
        party: [starter],
        battle: {
          ...frBattle,
          kind: "tutorial",
          outcome: "in_progress",
          rawOutcomeCode: 0,
        },
      }),
    );
    expect(tutorialEvents.some((e) => e.payload.type === "challenge_started")).toBe(false);
  });

  it("tracks Platinum E4 healing items inside the Bag sub-app (scene=title) and ignores equipping healing berries", () => {
    let seqId = 0;
    const detector = new LiveObservationDetector([], () => `ev-${++seqId}`);
    const mon = makePartyMon({ pid: 0x10000001, speciesId: 393, speciesName: "PLINFA" });

    // Epoch baseline in overworld during E4 gauntlet with 10 healing items
    detector.observe(
      makeState({
        epoch: 1,
        frame: 10,
        scene: "overworld",
        hasPokeballs: true,
        party: [mon],
        e4HealingItemCount: 10,
      }),
    );

    // Equip an Oran Berry (155) from Bag onto mon while in Bag sub-app (scene=title) -> total unchanged (9 + 1 = 10)
    const equipEvs = detector.observe(
      makeState({
        epoch: 1,
        frame: 20,
        scene: "title",
        hasPokeballs: true,
        party: [{ ...mon, heldItemId: 155 }],
        e4HealingItemCount: 9,
      }),
    );
    expect(equipEvs.filter((e) => e.payload.type === "e4_item_used")).toHaveLength(0);

    // Use 2 Hyper Potions while still in Platinum Bag sub-app (scene=title) -> emits e4_item_used (count: 2)
    const useEvs = detector.observe(
      makeState({
        epoch: 1,
        frame: 30,
        scene: "title",
        hasPokeballs: true,
        party: [{ ...mon, heldItemId: 155 }],
        e4HealingItemCount: 7,
      }),
    );
    expect(useEvs).toHaveLength(1);
    expect(useEvs[0]?.payload).toMatchObject({ type: "e4_item_used", count: 2 });
  });

  it("cleanly ignores debug-spawned Pokemon across PC, party, faints, wipes, and starter detection, and supports un-ignoring", () => {
    let seqId = 0;
    const debugMewtwo = makePartyMon({
      slot: 0,
      pid: 0xdeadbeef,
      speciesId: 150,
      speciesName: "MEWTU",
      displayName: "MEWTU",
      hp: 350,
      maxHp: 350,
    });
    const realStarter = makePartyMon({
      slot: 1,
      pid: 0x11112222,
      speciesId: 4,
      speciesName: "GLUMANDA",
      displayName: "GLUMANDA",
      hp: 20,
      maxHp: 20,
    });

    const detector = new LiveObservationDetector([], () => `ev-${++seqId}`, {
      debugIgnoredPokemon: [
        { instanceKey: debugMewtwo.instanceKey, identityKey: debugMewtwo.identityKey },
      ],
    });

    // Spawning debug Mewtwo in PC before picking starter must not emit events or block starter classification.
    const boxFrame = detector.observe(
      makeState({
        frame: 10,
        scene: "overworld",
        hasPokeballs: false,
        currentBox: 0,
        boxedCount: 1,
        boxedPokemon: [
          {
            ...debugMewtwo,
            box: 0,
            boxName: "BOX 1",
            slot: 0,
          },
        ],
        party: [realStarter],
      }),
    );
    expect(boxFrame).toHaveLength(1);
    expect(boxFrame[0]?.payload).toMatchObject({
      type: "pokemon_obtained",
      speciesId: 4,
      originKind: "starter",
    });

    // Moving debug Mewtwo into party and having it faint must NOT emit pokemon_obtained, pokemon_fainted, or party_wipe_detected.
    const partyHealthy = detector.observe(
      makeState({
        frame: 20,
        scene: "overworld",
        hasPokeballs: true,
        currentBox: 0,
        boxedCount: 0,
        boxedPokemon: [],
        party: [debugMewtwo, realStarter],
      }),
    );
    expect(partyHealthy.every((e) => e.payload.type === "challenge_started")).toBe(true);

    const mewtwoFaints = detector.observe(
      makeState({
        frame: 30,
        scene: "overworld",
        hasPokeballs: true,
        currentBox: 0,
        party: [{ ...debugMewtwo, hp: 0 }, realStarter],
      }),
    );
    expect(mewtwoFaints).toEqual([]);

    // Even if ONLY the debug mon is in party and faints, no party_wipe_detected fires.
    const debugOnlyFaint = detector.observe(
      makeState({
        frame: 40,
        scene: "overworld",
        hasPokeballs: true,
        currentBox: 0,
        party: [{ ...debugMewtwo, hp: 0 }],
      }),
    );
    expect(debugOnlyFaint).toEqual([]);

    // Un-ignoring debug Mewtwo makes it trackable cleanly on the next observation.
    detector.removeDebugIgnoredPokemon(debugMewtwo.instanceKey);
    const trackedAfterUnignore = detector.observe(
      makeState({
        frame: 50,
        scene: "overworld",
        hasPokeballs: true,
        currentBox: 0,
        party: [debugMewtwo, realStarter],
      }),
    );
    expect(trackedAfterUnignore).toHaveLength(1);
    expect(trackedAfterUnignore[0]?.payload).toMatchObject({
      type: "pokemon_obtained",
      instanceKey: debugMewtwo.instanceKey,
      speciesId: 150,
    });
  });

  it("does not emit false faint or party wipe when clearPartyHpBaseline precedes an Undo Heal (0 -> full -> 0 HP)", () => {
    let seqId = 0;
    const detector = new LiveObservationDetector([], () => `ev-${++seqId}`);
    const mon = makePartyMon({
      slot: 0,
      pid: 0x55556666,
      speciesId: 25,
      speciesName: "PIKACHU",
      displayName: "PIKACHU",
      hp: 0,
      maxHp: 50,
    });

    // Observe initial fainted mon (0 HP) — no transition yet.
    detector.observe(
      makeState({
        frame: 10,
        scene: "overworld",
        hasPokeballs: true,
        party: [mon],
      }),
    );

    // User clicks Full Heal -> HP transitions 0 -> 50.
    const afterHeal = detector.observe(
      makeState({
        frame: 20,
        scene: "overworld",
        hasPokeballs: true,
        party: [{ ...mon, hp: 50 }],
      }),
    );
    expect(afterHeal).toEqual([]);

    // User clicks Undo Heal -> service clears party HP baseline before RAM reverts 50 -> 0.
    detector.clearPartyHpBaseline();
    const afterUndo = detector.observe(
      makeState({
        frame: 30,
        scene: "overworld",
        hasPokeballs: true,
        party: [{ ...mon, hp: 0 }],
      }),
    );
    expect(afterUndo).toEqual([]);
  });

  it("ignores rewound challenge_started, catches, and badges so re-experiencing them emits fresh events", () => {
    const starter = makePartyMon({
      slot: 0,
      pid: 0x11112222,
      speciesId: 390,
      speciesName: "PANFLAM",
      displayName: "PANFLAM",
      hp: 20,
      maxHp: 20,
    });
    const historical: AttemptEventRecord[] = [
      {
        id: "ev-1",
        attemptId: "att-1",
        seq: 1,
        source: "auto",
        epoch: 1,
        frame: 10,
        observedServerSeq: 0,
        observedRoomKey: null,
        createdAtMs: 1000,
        payload: {
          type: "pokemon_obtained",
          pokemonId: "pk-starter",
          identityKey: starter.identityKey,
          instanceKey: starter.instanceKey,
          speciesId: starter.speciesId,
          speciesName: starter.speciesName,
          nickname: starter.nickname,
          displayName: starter.displayName,
          isShiny: false,
          isEgg: false,
          metLocationId: 16,
          metLocationName: "Route 201",
          eggLocationId: 0,
          eggLocationName: null,
          originKind: "starter",
          areaKey: "loc:16",
          areaName: "Route 201",
          sourcePokemonId: null,
          sourceSpeciesId: null,
          linkedEncounterEventId: null,
        },
      },
      {
        id: "ev-2",
        attemptId: "att-1",
        seq: 2,
        source: "auto",
        epoch: 1,
        frame: 20,
        observedServerSeq: 0,
        observedRoomKey: null,
        createdAtMs: 2000,
        payload: {
          type: "challenge_started",
          trigger: "pokeballs_obtained",
          areaKey: "loc:16",
          areaName: "Route 201",
        },
      },
      {
        id: "ev-3",
        attemptId: "att-1",
        seq: 3,
        source: "auto",
        epoch: 1,
        frame: 30,
        observedServerSeq: 0,
        observedRoomKey: null,
        createdAtMs: 3000,
        payload: {
          type: "badges_updated",
          badgeCount: 1,
          badgesMask: 1,
          areaKey: "loc:10",
          areaName: "Erzelingen",
        },
      },
      {
        id: "ev-4",
        attemptId: "att-1",
        seq: 4,
        source: "auto",
        epoch: null,
        frame: null,
        observedServerSeq: 0,
        observedRoomKey: null,
        createdAtMs: 4000,
        payload: {
          type: "timeline_rewound",
          targetSeq: 1,
          reason: "unsaved_exit",
          checkpointId: "cp-1",
          checkpointLabel: "Starter",
        },
      },
    ];

    let idSeq = 0;
    const detector = new LiveObservationDetector(historical, () => `new-${++idSeq}`);

    // First frame in restored epoch (before Poké Balls & badges): starter is already known, no duplicate obtained event.
    const baseline = detector.observe(
      makeState({
        epoch: 2,
        frame: 100,
        scene: "overworld",
        hasPokeballs: false,
        trainer: { tid: 1, sid: 1, badges: 0, badgeCount: 0, bossProgressMask: 0 },
        party: [starter],
      }),
    );
    expect(baseline).toEqual([]);

    // Player obtains Poké Balls and Badge 1 again -> fresh events MUST emit!
    const reObserved = detector.observe(
      makeState({
        epoch: 2,
        frame: 200,
        scene: "overworld",
        hasPokeballs: true,
        trainer: { tid: 1, sid: 1, badges: 1, badgeCount: 1, bossProgressMask: 0 },
        party: [starter],
      }),
    );
    expect(reObserved.map((e) => e.payload.type)).toEqual(["challenge_started", "badges_updated"]);
  });

  it("correlates a delayed boxed capture across a checkpoint restore epoch boundary", () => {
    const starter = makePartyMon({
      slot: 0,
      pid: 0x0a0a0a0a,
      speciesId: 387,
      speciesName: "CHELAST",
      nickname: "Leafy",
      metLocationId: 76,
      metLocationName: "See der Wahrheit",
    });
    const historical: AttemptEventRecord[] = [
      {
        id: "ev-1",
        attemptId: "att-1",
        seq: 1,
        source: "auto",
        epoch: 1,
        frame: 10,
        observedServerSeq: 0,
        observedRoomKey: null,
        createdAtMs: 1000,
        payload: {
          type: "pokemon_obtained",
          pokemonId: "mon-starter",
          identityKey: starter.identityKey,
          instanceKey: starter.instanceKey,
          speciesId: starter.speciesId,
          speciesName: starter.speciesName,
          nickname: starter.nickname,
          displayName: starter.displayName,
          isShiny: false,
          isEgg: false,
          metLocationId: 76,
          metLocationName: "See der Wahrheit",
          eggLocationId: 0,
          eggLocationName: null,
          originKind: "starter",
          areaKey: "loc:76",
          areaName: "See der Wahrheit",
          sourcePokemonId: null,
          sourceSpeciesId: null,
          linkedEncounterEventId: null,
        },
      },
      {
        id: "ev-2-cap",
        attemptId: "att-1",
        seq: 2,
        source: "auto",
        epoch: 1,
        frame: 50,
        observedServerSeq: 0,
        observedRoomKey: null,
        createdAtMs: 2000,
        payload: {
          type: "encounter_resolved",
          areaKey: "loc:16",
          areaName: "Route 201",
          mapHeaderId: 358,
          locationId: 16,
          encounterKind: "wild",
          speciesId: 396,
          speciesName: "STARALILI",
          level: 3,
          isShiny: false,
          outcome: "captured",
          caughtPokemonId: null,
        },
      },
    ];

    let idSeq = 0;
    const detector = new LiveObservationDetector(historical, () => `ev-new-${++idSeq}`);
    const boxedStarly = makePartyMon({
      slot: 0,
      pid: 0x42424242,
      speciesId: 396,
      speciesName: "STARALILI",
      nickname: "Sky",
      level: 3,
      metLevel: 3,
      metLocationId: 16,
      metLocationName: "Route 201",
    });

    const emitted = detector.observe(
      makeState({
        epoch: 2,
        frame: 60,
        scene: "overworld",
        hasPokeballs: true,
        party: [starter],
        boxedPokemon: [
          {
            box: 0,
            boxName: "Box 1",
            slot: 0,
            identityKey: boxedStarly.identityKey,
            instanceKey: boxedStarly.instanceKey,
            pid: boxedStarly.pid,
            otId: boxedStarly.otId,
            speciesId: boxedStarly.speciesId,
            speciesName: boxedStarly.speciesName,
            nickname: boxedStarly.nickname,
            displayName: boxedStarly.displayName,
            isNicknamed: true,
            isEgg: false,
            isShiny: false,
            gender: "male",
            form: 0,
            abilityId: 0,
            abilityName: null,
            heldItemId: 0,
            heldItemName: null,
            metLocationId: 16,
            metLocationName: "Route 201",
            eggLocationId: 0,
            eggLocationName: null,
            metLevel: 3,
            originGameId: 12,
          },
        ],
      }),
    );
    const obtained = emitted.find((e) => e.payload.type === "pokemon_obtained");
    expect(obtained?.payload.type).toBe("pokemon_obtained");
    if (obtained?.payload.type === "pokemon_obtained") {
      expect(obtained.payload.originKind).toBe("wild_capture");
      expect(obtained.payload.linkedEncounterEventId).toBe("ev-2-cap");
      expect(obtained.payload.areaKey).toBe("loc:16");
    }
  });

  it("detects party faints under PC warnings and avoids fake backwards evolutions on PC recovery", () => {
    const detector = new LiveObservationDetector([]);
    const lead = makePartyMon({ slot: 0, pid: 0x33330001, speciesId: 393, hp: 20, maxHp: 20 });
    const backup = makePartyMon({ slot: 1, pid: 0x33330002, speciesId: 396, hp: 18, maxHp: 18 });
    const makeBoxed = (speciesId: number, speciesName: string) => {
      const m = makePartyMon({ slot: 0, pid: 0x33330003, speciesId, speciesName });
      return {
        box: 0,
        boxName: "Box 1",
        slot: 0,
        identityKey: m.identityKey,
        instanceKey: m.instanceKey,
        pid: m.pid,
        otId: m.otId,
        speciesId: m.speciesId,
        speciesName: m.speciesName,
        nickname: m.nickname,
        displayName: m.displayName,
        isNicknamed: false,
        isEgg: false,
        isShiny: false,
        gender: "male" as const,
        form: 0,
        abilityId: 0,
        abilityName: null,
        heldItemId: 0,
        heldItemName: null,
        metLocationId: 16,
        metLocationName: "Route 201",
        eggLocationId: 0,
        eggLocationName: null,
        metLevel: 5,
        originGameId: 12,
      };
    };

    detector.observe(
      makeState({
        epoch: 1,
        frame: 100,
        party: [lead, backup],
        boxedPokemon: [makeBoxed(25, "PIKACHU")],
        partyUnsettled: false,
        pcUnsettled: false,
      }),
    );

    const faintEmitted = detector.observe(
      makeState({
        epoch: 1,
        frame: 120,
        scene: "battle",
        party: [{ ...lead, hp: 0 }, backup],
        warning: "A PC box was read mid-update; requesting fresh PC sync.",
        partyUnsettled: false,
        pcUnsettled: true,
      }),
    );
    expect(faintEmitted.some((e) => e.payload.type === "pokemon_fainted")).toBe(true);

    // Restoring to epoch 2 with settled party + unsettled PC must still baseline PC on recovery.
    detector.observe(
      makeState({
        epoch: 2,
        frame: 50,
        party: [lead, backup],
        boxedPokemon: [],
        partyUnsettled: false,
        pcUnsettled: true,
      }),
    );
    const recoveredEmitted = detector.observe(
      makeState({
        epoch: 2,
        frame: 60,
        party: [lead, backup],
        boxedPokemon: [makeBoxed(172, "PICHU")],
        partyUnsettled: false,
        pcUnsettled: false,
      }),
    );
    expect(recoveredEmitted.some((e) => e.payload.type === "pokemon_updated")).toBe(false);
  });
});
