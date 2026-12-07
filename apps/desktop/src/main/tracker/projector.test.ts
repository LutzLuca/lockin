import {
  DEFAULT_RUN_RULES,
  type AttemptEventPayload,
  type AttemptEventRecord,
  type DecodedPartyPokemon,
  type LiveGameState,
  type RunRules,
} from "@lockin/domain";

function makeRules(overrides: Partial<RunRules> = {}): RunRules {
  return { ...DEFAULT_RUN_RULES, ...overrides };
}
import { describe, expect, it } from "vitest";
import { gen4FamilyRoots, getGen4FamilyRoot } from "../gen4/families.ts";
import { projectAttemptState } from "./projector.ts";

let nextSeq = 1;
function makeEvent(
  payload: AttemptEventPayload,
  overrides: Partial<AttemptEventRecord> = {},
): AttemptEventRecord {
  const seq = overrides.seq ?? nextSeq++;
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

function makePartyMon(overrides: Partial<DecodedPartyPokemon> = {}): DecodedPartyPokemon {
  const pid = overrides.pid ?? 0x11111111;
  const otId = overrides.otId ?? 12345;
  return {
    identityKey: `${pid.toString(16).padStart(8, "0")}:${otId.toString(16).padStart(8, "0")}`,
    instanceKey: `${pid.toString(16).padStart(8, "0")}:${otId.toString(16).padStart(8, "0")}:0`,
    pid,
    otId,
    speciesId: 166,
    speciesName: "LEDIAN",
    nickname: "LEDIAN",
    displayName: "LEDIAN",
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

function makeLiveState(overrides: Partial<LiveGameState> = {}): LiveGameState {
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

describe("gen4FamilyRoots", () => {
  it("maps every entry directly to a canonical fixed-point root", () => {
    for (const [speciesStr, root] of Object.entries(gen4FamilyRoots)) {
      const speciesId = Number(speciesStr);
      expect(speciesId).toBeGreaterThanOrEqual(1);
      expect(speciesId).toBeLessThanOrEqual(493);
      expect(gen4FamilyRoots[root]).toBeUndefined();
      expect(getGen4FamilyRoot(speciesId)).toBe(root);
    }
  });

  it("unifies branched and baby evolution families across Gen I-IV", () => {
    // Eevee + 7 Gen IV evolutions
    for (const id of [133, 134, 135, 136, 196, 197, 470, 471]) {
      expect(getGen4FamilyRoot(id)).toBe(133);
    }
    // Ralts -> Kirlia -> Gardevoir / Gallade
    for (const id of [280, 281, 282, 475]) {
      expect(getGen4FamilyRoot(id)).toBe(280);
    }
    // Pichu / Pikachu / Raichu
    for (const id of [172, 25, 26]) {
      expect(getGen4FamilyRoot(id)).toBe(25);
    }
    // Nincada / Ninjask / Shedinja
    for (const id of [290, 291, 292]) {
      expect(getGen4FamilyRoot(id)).toBe(290);
    }
    // Wurmple branches
    for (const id of [265, 266, 267, 268, 269]) {
      expect(getGen4FamilyRoot(id)).toBe(265);
    }
    // Budew / Roselia / Roserade
    for (const id of [406, 315, 407]) {
      expect(getGen4FamilyRoot(id)).toBe(315);
    }
    // Snorunt / Glalie / Froslass
    for (const id of [361, 362, 478]) {
      expect(getGen4FamilyRoot(id)).toBe(361);
    }
    // Tyrogue / Hitmonlee / Hitmonchan / Hitmontop
    for (const id of [236, 106, 107, 237]) {
      expect(getGen4FamilyRoot(id)).toBe(106);
    }
  });
});

describe("projectAttemptState", () => {
  it("enforces deaths and failed encounters only after challenge_started", () => {
    nextSeq = 1;
    const events: AttemptEventRecord[] = [
      makeEvent({
        type: "pokemon_obtained",
        pokemonId: "mon-starter",
        identityKey: "11111111:00003039",
        instanceKey: "11111111:00003039:0",
        speciesId: 393,
        speciesName: "PLINFA",
        nickname: "PLINFA",
        displayName: "PLINFA",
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
      }),
      // Opening rival faint + wipe before Poké Balls
      makeEvent({
        type: "pokemon_fainted",
        pokemonId: "mon-starter",
        speciesId: 393,
        speciesName: "PLINFA",
        displayName: "PLINFA",
        level: 5,
        areaKey: "loc:16",
        areaName: "Route 201",
        inBattle: true,
        battleKind: "trainer",
        opponentSpeciesId: 387,
        opponentSpeciesName: "CHELAST",
      }),
      makeEvent({
        type: "party_wipe_detected",
        areaKey: "loc:16",
        areaName: "Route 201",
        inBattle: true,
        battleKind: "trainer",
        faintedPokemonIds: ["mon-starter"],
      }),
      // Pre-Poké-Ball wild KO on Route 201 should NOT consume Route 201 or exclude Starly
      makeEvent({
        type: "encounter_resolved",
        areaKey: "loc:16",
        areaName: "Route 201",
        mapHeaderId: 355,
        locationId: 16,
        encounterKind: "wild",
        speciesId: 396,
        speciesName: "STARALILI",
        level: 2,
        isShiny: false,
        outcome: "win",
        caughtPokemonId: null,
      }),
      // Player receives Poké Balls -> rules now enforced
      makeEvent({
        type: "challenge_started",
        trigger: "pokeballs_obtained",
        areaKey: "loc:17",
        areaName: "Route 202",
      }),
      // Now knocking out Starly on Route 201 DOES fail the slot and excludes Starly family
      makeEvent({
        type: "encounter_resolved",
        areaKey: "loc:16",
        areaName: "Route 201",
        mapHeaderId: 355,
        locationId: 16,
        encounterKind: "wild",
        speciesId: 396,
        speciesName: "STARALILI",
        level: 3,
        isShiny: false,
        outcome: "win",
        caughtPokemonId: null,
      }),
      // Fainting after Poké Balls kills the starter
      makeEvent({
        type: "pokemon_fainted",
        pokemonId: "mon-starter",
        speciesId: 393,
        speciesName: "PLINFA",
        displayName: "PLINFA",
        level: 6,
        areaKey: "loc:17",
        areaName: "Route 202",
        inBattle: true,
        battleKind: "wild",
        opponentSpeciesId: 403,
        opponentSpeciesName: "SHEINUX",
      }),
    ];

    const preView = projectAttemptState("attempt-1", events.slice(0, 4));
    expect(preView.challengeStarted).toBe(false);
    expect(preView.pokemon[0]?.status).toBe("alive");
    expect(preView.pokemon[0]?.preChallengeFaints).toBe(1);
    expect(preView.areaSlots).toHaveLength(0);
    expect(preView.excludedFamilyRootIds).toEqual([393]);
    expect(preView.wipes).toHaveLength(1);
    expect(preView.wipes[0]?.enforced).toBe(false);
    expect(preView.warnings.some((w) => w.code === "party_wipe")).toBe(false);

    const postView = projectAttemptState("attempt-1", events);
    expect(postView.challengeStarted).toBe(true);
    expect(postView.challengeStartTrigger).toBe("pokeballs_obtained");
    expect(postView.pokemon[0]?.status).toBe("dead");
    expect(postView.pokemon[0]?.death?.opponentSpeciesName).toBe("SHEINUX");
    expect(postView.areaSlots).toHaveLength(1);
    expect(postView.areaSlots[0]?.status).toBe("failed");
    expect(postView.areaSlots[0]?.failedEncounter?.speciesId).toBe(396);
    expect(postView.excludedFamilyRootIds).toEqual([393, 396]);

    const caughtOnlyView = projectAttemptState("attempt-1", events, {
      rules: makeRules({ failedEncounterExcludesSpecies: false }),
    });
    expect(caughtOnlyView.excludedFamilyRootIds).toEqual([393]);
  });

  it("handles whole-family dupes rerolls, eligible failed exclusions, and grinding isolation", () => {
    nextSeq = 1;
    const events: AttemptEventRecord[] = [
      makeEvent({
        type: "challenge_started",
        trigger: "pokeballs_obtained",
        areaKey: "loc:17",
        areaName: "Route 202",
      }),
      // Eligible failed Raichu (26 -> root 25) on Route 202
      makeEvent({
        type: "encounter_resolved",
        areaKey: "loc:17",
        areaName: "Route 202",
        mapHeaderId: 356,
        locationId: 17,
        encounterKind: "wild",
        speciesId: 26,
        speciesName: "RAICHU",
        level: 4,
        isShiny: false,
        outcome: "win",
        caughtPokemonId: null,
      }),
      // Grinding KO on already-failed Route 202 with Bidoof (399) must NOT exclude 399
      makeEvent({
        type: "encounter_resolved",
        areaKey: "loc:17",
        areaName: "Route 202",
        mapHeaderId: 356,
        locationId: 17,
        encounterKind: "wild",
        speciesId: 399,
        speciesName: "BIDIZA",
        level: 4,
        isShiny: false,
        outcome: "win",
        caughtPokemonId: null,
      }),
      // Pichu (172 -> root 25) on Route 203 is a duplicate reroll: Route 203 stays open!
      makeEvent({
        type: "encounter_resolved",
        areaKey: "loc:18",
        areaName: "Route 203",
        mapHeaderId: 357,
        locationId: 18,
        encounterKind: "wild",
        speciesId: 172,
        speciesName: "PICHU",
        level: 5,
        isShiny: false,
        outcome: "fled",
        caughtPokemonId: null,
      }),
      // Catching Bidoof (399) on Route 203 succeeds with zero dupe warnings!
      makeEvent({
        type: "pokemon_obtained",
        pokemonId: "mon-bidoof",
        identityKey: "22222222:00003039",
        instanceKey: "22222222:00003039:0",
        speciesId: 399,
        speciesName: "BIDIZA",
        nickname: "BIDIZA",
        displayName: "BIDIZA",
        isShiny: false,
        isEgg: false,
        metLocationId: 18,
        metLocationName: "Route 203",
        eggLocationId: 0,
        eggLocationName: null,
        originKind: "wild_capture",
        areaKey: "loc:18",
        areaName: "Route 203",
        sourcePokemonId: null,
        sourceSpeciesId: null,
        linkedEncounterEventId: "enc-203",
      }),
      makeEvent(
        {
          type: "encounter_resolved",
          areaKey: "loc:18",
          areaName: "Route 203",
          mapHeaderId: 357,
          locationId: 18,
          encounterKind: "wild",
          speciesId: 399,
          speciesName: "BIDIZA",
          level: 5,
          isShiny: false,
          outcome: "captured",
          caughtPokemonId: "mon-bidoof",
        },
        { id: "enc-203" },
      ),
    ];

    const view = projectAttemptState("attempt-1", events, {
      rules: makeRules({ failedEncounterExcludesSpecies: true }),
    });
    const route202 = view.areaSlots.find((s) => s.areaKey === "loc:17");
    const route203 = view.areaSlots.find((s) => s.areaKey === "loc:18");

    expect(route202?.status).toBe("failed");
    expect(route202?.failedEncounter?.familyRootId).toBe(25);
    expect(route203?.status).toBe("caught");
    expect(route203?.primaryPokemonId).toBe("mon-bidoof");
    expect(route203?.rerolls).toHaveLength(1);
    expect(route203?.rerolls[0]?.speciesId).toBe(172);
    expect(view.excludedFamilyRootIds).toEqual([25, 399]);
    expect(view.warnings).toHaveLength(0);
  });

  it("handles 6/6 delayed PC captures, separate static slots, and shiny alternatives", () => {
    nextSeq = 1;
    const events: AttemptEventRecord[] = [
      makeEvent({
        type: "challenge_started",
        trigger: "pokeballs_obtained",
        areaKey: "loc:50",
        areaName: "Alte Villa",
      }),
      // Delayed PC capture: encounter_resolved arrives BEFORE pokemon_obtained
      makeEvent(
        {
          type: "encounter_resolved",
          areaKey: "loc:50",
          areaName: "Alte Villa",
          mapHeaderId: 300,
          locationId: 50,
          encounterKind: "wild",
          speciesId: 92,
          speciesName: "NEBULAK",
          level: 14,
          isShiny: false,
          outcome: "captured",
          caughtPokemonId: null,
        },
        { id: "enc-pc-1" },
      ),
      makeEvent({
        type: "pokemon_obtained",
        pokemonId: "mon-gastly",
        identityKey: "33333333:00003039",
        instanceKey: "33333333:00003039:0",
        speciesId: 92,
        speciesName: "NEBULAK",
        nickname: "NEBULAK",
        displayName: "NEBULAK",
        isShiny: false,
        isEgg: false,
        metLocationId: 50,
        metLocationName: "Alte Villa",
        eggLocationId: 0,
        eggLocationName: null,
        originKind: "wild_capture",
        areaKey: "loc:50",
        areaName: "Alte Villa",
        sourcePokemonId: null,
        sourceSpeciesId: null,
        linkedEncounterEventId: "enc-pc-1",
      }),
      // Static Rotom in the same location uses a separate static slot!
      makeEvent({
        type: "encounter_resolved",
        areaKey: "loc:50",
        areaName: "Alte Villa",
        mapHeaderId: 300,
        locationId: 50,
        encounterKind: "static",
        speciesId: 479,
        speciesName: "ROTOM",
        level: 20,
        isShiny: false,
        outcome: "win",
        caughtPokemonId: null,
      }),
      // Shiny caught on the already-caught wild slot becomes an alternative with zero warnings
      makeEvent({
        type: "pokemon_obtained",
        pokemonId: "mon-shiny-haunter",
        identityKey: "44444444:00003039",
        instanceKey: "44444444:00003039:0",
        speciesId: 93,
        speciesName: "ALPOLLO",
        nickname: "GLITZER",
        displayName: "GLITZER",
        isShiny: true,
        isEgg: false,
        metLocationId: 50,
        metLocationName: "Alte Villa",
        eggLocationId: 0,
        eggLocationName: null,
        originKind: "wild_capture",
        areaKey: "loc:50",
        areaName: "Alte Villa",
        sourcePokemonId: null,
        sourceSpeciesId: null,
        linkedEncounterEventId: "enc-shiny",
      }),
    ];

    const view = projectAttemptState("attempt-1", events, {
      rules: makeRules({ shinyClause: "route_alternative" }),
    });
    const wildSlot = view.areaSlots.find((s) => s.slotKey === "loc:50:wild:0");
    const staticSlot = view.areaSlots.find((s) => s.slotKey === "loc:50:static:0");

    expect(wildSlot?.status).toBe("caught");
    expect(wildSlot?.primaryPokemonId).toBe("mon-gastly");
    expect(wildSlot?.alternativePokemonIds).toEqual(["mon-shiny-haunter"]);
    expect(staticSlot?.status).toBe("failed");
    expect(staticSlot?.failedEncounter?.speciesId).toBe(479);
    expect(view.warnings).toHaveLength(0);
  });

  it("tracks randomized evolutions and Shedinja split lineage", () => {
    nextSeq = 1;
    const events: AttemptEventRecord[] = [
      makeEvent({
        type: "pokemon_obtained",
        pokemonId: "mon-nincada",
        identityKey: "55555555:00003039",
        instanceKey: "55555555:00003039:0",
        speciesId: 290,
        speciesName: "NINCADA",
        nickname: "NINCADA",
        displayName: "NINCADA",
        isShiny: false,
        isEgg: false,
        metLocationId: 17,
        metLocationName: "Route 202",
        eggLocationId: 0,
        eggLocationName: null,
        originKind: "wild_capture",
        areaKey: "loc:17",
        areaName: "Route 202",
        sourcePokemonId: null,
        sourceSpeciesId: null,
        linkedEncounterEventId: "enc-202",
      }),
      // Randomized evolution: Nincada -> Hariyama (297, family root 296)
      makeEvent({
        type: "pokemon_updated",
        pokemonId: "mon-nincada",
        change: "evolved",
        fromSpeciesId: 290,
        fromSpeciesName: "NINCADA",
        toSpeciesId: 297,
        toSpeciesName: "HARIYAMA",
        nickname: "HARIYAMA",
        displayName: "HARIYAMA",
        metLocationId: 17,
        metLocationName: "Route 202",
        areaKey: "loc:18",
        areaName: "Route 203",
      }),
      // Shedinja split on Route 203 should link to Route 202 slot, NOT claim Route 203
      makeEvent({
        type: "pokemon_obtained",
        pokemonId: "mon-shedinja",
        identityKey: "55555555:00003039",
        instanceKey: "55555555:00003039:1",
        speciesId: 292,
        speciesName: "NINJATOM",
        nickname: "NINJATOM",
        displayName: "NINJATOM",
        isShiny: false,
        isEgg: false,
        metLocationId: 17,
        metLocationName: "Route 202",
        eggLocationId: 0,
        eggLocationName: null,
        originKind: "shedinja_split",
        areaKey: "loc:18",
        areaName: "Route 203",
        sourcePokemonId: "mon-nincada",
        sourceSpeciesId: 297,
        linkedEncounterEventId: null,
      }),
    ];

    const view = projectAttemptState("attempt-1", events);
    const parent = view.pokemon.find((m) => m.pokemonId === "mon-nincada");
    const shedinja = view.pokemon.find((m) => m.pokemonId === "mon-shedinja");

    expect(parent?.speciesHistory).toEqual([
      { speciesId: 290, speciesName: "NINCADA" },
      { speciesId: 297, speciesName: "HARIYAMA" },
    ]);
    expect(parent?.assignedSlot?.slotKey).toBe("loc:17:wild:0");
    expect(shedinja?.unresolved).toBe(false);
    expect(shedinja?.assignedSlot?.slotKey).toBe("loc:17:wild:0");
    expect(shedinja?.assignedSlot?.isAlternative).toBe(true);
    expect(view.areaSlots).toHaveLength(1);
    expect(view.areaSlots[0]?.alternativePokemonIds).toEqual(["mon-shedinja"]);
    expect(view.excludedFamilyRootIds).toEqual([290, 296]);
  });

  it("applies player corrections and overlays live state and encounter hints", () => {
    nextSeq = 1;
    const events: AttemptEventRecord[] = [
      makeEvent({
        type: "challenge_started",
        trigger: "pokeballs_obtained",
        areaKey: "loc:17",
        areaName: "Route 202",
      }),
      makeEvent({
        type: "pokemon_obtained",
        pokemonId: "mon-gift",
        identityKey: "11111111:00003039",
        instanceKey: "11111111:00003039:0",
        speciesId: 166,
        speciesName: "LEDIAN",
        nickname: "LEDIAN",
        displayName: "LEDIAN",
        isShiny: false,
        isEgg: false,
        metLocationId: 16,
        metLocationName: "Route 201",
        eggLocationId: 0,
        eggLocationName: null,
        originKind: "unclassified",
        areaKey: "loc:16",
        areaName: "Route 201",
        sourcePokemonId: null,
        sourceSpeciesId: null,
        linkedEncounterEventId: null,
      }),
      makeEvent({
        type: "pokemon_fainted",
        pokemonId: "mon-gift",
        speciesId: 166,
        speciesName: "LEDIAN",
        displayName: "LEDIAN",
        level: 5,
        areaKey: "loc:17",
        areaName: "Route 202",
        inBattle: true,
        battleKind: "wild",
        opponentSpeciesId: 403,
        opponentSpeciesName: "SHEINUX",
      }),
    ];

    const liveWithDeadInParty = makeLiveState({
      party: [makePartyMon()],
      battle: {
        dtoAddr: 0x02200000,
        kind: "wild",
        isDouble: false,
        isPartner: false,
        inLiveLoop: true,
        battleType: 0,
        outcome: "in_progress",
        rawOutcomeCode: 0,
        mapHeaderId: 356,
        locationId: 17,
        locationName: "Route 202",
        trainerId: 0,
        caughtBattlerIdx: 0,
        activeSlots: [0, 0],
        enemies: [
          makePartyMon({
            pid: 0x99999999,
            speciesId: 165,
            speciesName: "LEDYBA",
            displayName: "LEDYBA",
          }),
        ],
        activeEnemyIndices: [0],
        seenEnemyIndices: [0],
      },
    });

    const beforeFix = projectAttemptState("attempt-1", events, { liveState: liveWithDeadInParty });
    expect(beforeFix.pokemon[0]?.unresolved).toBe(true);
    expect(beforeFix.pokemon[0]?.status).toBe("dead");
    expect(beforeFix.pokemon[0]?.location).toBe("party");
    expect(beforeFix.warnings.map((w) => w.code)).toEqual([
      "dead_in_party",
      "unclassified_pokemon",
    ]);
    expect(beforeFix.liveEncounterHint?.slotStatus).toBe("open");
    expect(beforeFix.liveEncounterHint?.enemies[0]?.isDuplicateFamily).toBe(true);

    // Player revives Ledian and classifies it as Gift
    const fixedEvents: AttemptEventRecord[] = [
      ...events,
      makeEvent({
        type: "player_correction",
        action: "revive_pokemon",
        pokemonId: "mon-gift",
        reason: "accidental misclick",
      }),
      makeEvent({
        type: "player_correction",
        action: "classify_pokemon",
        pokemonId: "mon-gift",
        slotKind: "gift",
        areaKey: "loc:16",
        areaName: "Route 201",
        ignore: false,
      }),
    ];

    const afterFix = projectAttemptState("attempt-1", fixedEvents, {
      liveState: liveWithDeadInParty,
    });
    expect(afterFix.pokemon[0]?.status).toBe("alive");
    expect(afterFix.pokemon[0]?.unresolved).toBe(false);
    expect(afterFix.pokemon[0]?.assignedSlot?.slotKind).toBe("gift");
    expect(afterFix.warnings).toHaveLength(0);

    // Ignoring the Pokémon removes its family exclusion too
    const ignoredEvents: AttemptEventRecord[] = [
      ...fixedEvents,
      makeEvent({
        type: "player_correction",
        action: "classify_pokemon",
        pokemonId: "mon-gift",
        slotKind: "gift",
        areaKey: null,
        areaName: null,
        ignore: true,
      }),
    ];
    const afterIgnore = projectAttemptState("attempt-1", ignoredEvents, {
      liveState: liveWithDeadInParty,
    });
    expect(afterIgnore.pokemon[0]?.status).toBe("ignored");
    expect(afterIgnore.excludedFamilyRootIds).toEqual([]);
    expect(afterIgnore.liveEncounterHint?.enemies[0]?.isDuplicateFamily).toBe(false);
  });

  it("reopens failed area slots via override_area_slot and clears failed family exclusions", () => {
    nextSeq = 1;
    const events: AttemptEventRecord[] = [
      makeEvent({
        type: "challenge_started",
        trigger: "pokeballs_obtained",
        areaKey: "loc:17",
        areaName: "Route 202",
      }),
      makeEvent({
        type: "encounter_resolved",
        areaKey: "loc:17",
        areaName: "Route 202",
        mapHeaderId: 356,
        locationId: 17,
        encounterKind: "wild",
        speciesId: 403,
        speciesName: "SHEINUX",
        level: 4,
        isShiny: false,
        outcome: "win",
        caughtPokemonId: null,
      }),
      makeEvent({
        type: "player_correction",
        action: "override_area_slot",
        areaKey: "loc:17",
        encounterKind: "wild",
        status: "open",
        reason: "reopen after rule check",
      }),
    ];

    const view = projectAttemptState("attempt-1", events);
    expect(view.areaSlots[0]?.status).toBe("open");
    expect(view.areaSlots[0]?.failedEncounter).toBeNull();
    expect(view.areaSlots[0]?.overridden).toBe(true);
    expect(view.excludedFamilyRootIds).toEqual([]);
  });

  it("ignores unconfirmed outcomes, keeps routes open on duplicate catches, and preserves delayed shiny disposition", () => {
    nextSeq = 1;
    const events: AttemptEventRecord[] = [
      makeEvent({
        type: "challenge_started",
        trigger: "pokeballs_obtained",
        areaKey: "loc:17",
        areaName: "Route 202",
      }),
      // Unconfirmed battle outcomes must NOT close an open route or add family exclusions.
      makeEvent({
        type: "encounter_resolved",
        areaKey: "loc:17",
        areaName: "Route 202",
        mapHeaderId: 356,
        locationId: 17,
        encounterKind: "wild",
        speciesId: 403,
        speciesName: "SHEINUX",
        level: 4,
        isShiny: false,
        outcome: "in_progress",
        caughtPokemonId: null,
      }),
      makeEvent({
        type: "encounter_resolved",
        areaKey: "loc:17",
        areaName: "Route 202",
        mapHeaderId: 356,
        locationId: 17,
        encounterKind: "wild",
        speciesId: 403,
        speciesName: "SHEINUX",
        level: 4,
        isShiny: false,
        outcome: "unknown",
        caughtPokemonId: null,
      }),
      // Own starter Pikachu (25), then catch a duplicate Pichu (172 -> root 25) on open Route 202:
      // route must STAY OPEN while warning about the duplicate catch!
      makeEvent({
        type: "pokemon_obtained",
        pokemonId: "mon-pika",
        identityKey: "10000001:00003039",
        instanceKey: "10000001:00003039:0",
        speciesId: 25,
        speciesName: "PIKACHU",
        nickname: "PIKACHU",
        displayName: "PIKACHU",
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
      }),
      makeEvent({
        type: "pokemon_obtained",
        pokemonId: "mon-dup-pichu",
        identityKey: "10000002:00003039",
        instanceKey: "10000002:00003039:0",
        speciesId: 172,
        speciesName: "PICHU",
        nickname: "PICHU",
        displayName: "PICHU",
        isShiny: false,
        isEgg: false,
        metLocationId: 17,
        metLocationName: "Route 202",
        eggLocationId: 0,
        eggLocationName: null,
        originKind: "wild_capture",
        areaKey: "loc:17",
        areaName: "Route 202",
        sourcePokemonId: null,
        sourceSpeciesId: null,
        linkedEncounterEventId: "enc-dup",
      }),
      // Now failing a non-dupe Starly (396) on Route 202 still works because the route stayed open!
      makeEvent({
        type: "encounter_resolved",
        areaKey: "loc:17",
        areaName: "Route 202",
        mapHeaderId: 356,
        locationId: 17,
        encounterKind: "wild",
        speciesId: 396,
        speciesName: "STARALILI",
        level: 4,
        isShiny: false,
        outcome: "win",
        caughtPokemonId: null,
      }),
      // Delayed shiny catch on that failed Route 202, followed by reopening Route 202 BEFORE PC delivery:
      // the shiny keeps its snapshotted "alternative" role (matching immediate delivery)!
      makeEvent(
        {
          type: "encounter_resolved",
          areaKey: "loc:17",
          areaName: "Route 202",
          mapHeaderId: 356,
          locationId: 17,
          encounterKind: "wild",
          speciesId: 399,
          speciesName: "BIDIZA",
          level: 4,
          isShiny: true,
          outcome: "captured",
          caughtPokemonId: null,
        },
        { id: "enc-delayed-shiny" },
      ),
      makeEvent({
        type: "player_correction",
        action: "override_area_slot",
        areaKey: "loc:17",
        encounterKind: "wild",
        status: "open",
        reason: "reopen route",
      }),
      makeEvent({
        type: "pokemon_obtained",
        pokemonId: "mon-delayed-shiny",
        identityKey: "10000003:00003039",
        instanceKey: "10000003:00003039:0",
        speciesId: 399,
        speciesName: "BIDIZA",
        nickname: "GLANZ",
        displayName: "GLANZ",
        isShiny: true,
        isEgg: false,
        metLocationId: 17,
        metLocationName: "Route 202",
        eggLocationId: 0,
        eggLocationName: null,
        originKind: "wild_capture",
        areaKey: "loc:17",
        areaName: "Route 202",
        sourcePokemonId: null,
        sourceSpeciesId: null,
        linkedEncounterEventId: "enc-delayed-shiny",
      }),
    ];

    const viewBeforeFail = projectAttemptState("attempt-1", events.slice(0, 5));
    expect(viewBeforeFail.areaSlots[0]?.status).toBe("open");
    expect(viewBeforeFail.areaSlots[0]?.primaryPokemonId).toBeNull();
    expect(viewBeforeFail.areaSlots[0]?.extraPokemonIds).toEqual(["mon-dup-pichu"]);
    expect(viewBeforeFail.warnings.some((w) => w.code === "duplicate_family_capture")).toBe(true);

    const finalView = projectAttemptState("attempt-1", events, {
      rules: makeRules({ shinyClause: "route_alternative" }),
    });
    const route202 = finalView.areaSlots.find((s) => s.areaKey === "loc:17");
    expect(route202?.status).toBe("open");
    expect(route202?.primaryPokemonId).toBeNull();
    expect(route202?.alternativePokemonIds).toEqual(["mon-delayed-shiny"]);
  });

  it("handles traded egg newInstanceKey, unsettled live warnings, manual start precedence, same-slot reclassification, and ignored death preservation", () => {
    nextSeq = 1;
    const events: AttemptEventRecord[] = [
      // Manual pause of challenge start must NOT be undone by a later auto challenge_started!
      makeEvent({
        type: "player_correction",
        action: "set_challenge_started",
        started: false,
      }),
      makeEvent({
        type: "challenge_started",
        trigger: "pokeballs_obtained",
        areaKey: "loc:17",
        areaName: "Route 202",
      }),
      // Primary + extra on Route 202: reclassifying primary back into Route 202 keeps it primary.
      makeEvent({
        type: "pokemon_obtained",
        pokemonId: "mon-primary",
        identityKey: "20000001:00003039",
        instanceKey: "20000001:00003039:0",
        speciesId: 396,
        speciesName: "STARALILI",
        nickname: "STARALILI",
        displayName: "STARALILI",
        isShiny: false,
        isEgg: false,
        metLocationId: 17,
        metLocationName: "Route 202",
        eggLocationId: 0,
        eggLocationName: null,
        originKind: "wild_capture",
        areaKey: "loc:17",
        areaName: "Route 202",
        sourcePokemonId: null,
        sourceSpeciesId: null,
        linkedEncounterEventId: "enc-1",
      }),
      makeEvent({
        type: "pokemon_obtained",
        pokemonId: "mon-extra",
        identityKey: "20000002:00003039",
        instanceKey: "20000002:00003039:0",
        speciesId: 403,
        speciesName: "SHEINUX",
        nickname: "SHEINUX",
        displayName: "SHEINUX",
        isShiny: false,
        isEgg: false,
        metLocationId: 17,
        metLocationName: "Route 202",
        eggLocationId: 0,
        eggLocationName: null,
        originKind: "wild_capture",
        areaKey: "loc:17",
        areaName: "Route 202",
        sourcePokemonId: null,
        sourceSpeciesId: null,
        linkedEncounterEventId: "enc-2",
      }),
      makeEvent({
        type: "player_correction",
        action: "classify_pokemon",
        pokemonId: "mon-primary",
        slotKind: "wild",
        areaKey: "loc:17",
        areaName: "Route 202",
        ignore: false,
      }),
      // Ignoring mon-extra then marking it dead preserves "ignored" and keeps 403 out of excludedFamilies.
      makeEvent({
        type: "player_correction",
        action: "classify_pokemon",
        pokemonId: "mon-extra",
        slotKind: "wild",
        areaKey: null,
        areaName: null,
        ignore: true,
      }),
      makeEvent({
        type: "player_correction",
        action: "mark_pokemon_dead",
        pokemonId: "mon-extra",
        reason: "note death while ignored",
      }),
      // Traded egg hatches under newInstanceKey and gets marked dead
      makeEvent({
        type: "pokemon_obtained",
        pokemonId: "mon-egg",
        identityKey: "30000001:00001111",
        instanceKey: "30000001:00001111:std",
        speciesId: 175,
        speciesName: "TOGEPI",
        nickname: "EI",
        displayName: "EI",
        isShiny: false,
        isEgg: true,
        metLocationId: 10,
        metLocationName: "Ewigenau",
        eggLocationId: 10,
        eggLocationName: "Ewigenau",
        originKind: "unclassified",
        areaKey: "loc:10",
        areaName: "Ewigenau",
        sourcePokemonId: null,
        sourceSpeciesId: null,
        linkedEncounterEventId: null,
      }),
      makeEvent({
        type: "pokemon_updated",
        pokemonId: "mon-egg",
        change: "hatched",
        fromSpeciesId: 175,
        fromSpeciesName: "TOGEPI",
        toSpeciesId: 175,
        toSpeciesName: "TOGEPI",
        nickname: "TOGEPI",
        displayName: "TOGEPI",
        metLocationId: 10,
        metLocationName: "Ewigenau",
        areaKey: "loc:10",
        areaName: "Ewigenau",
        newInstanceKey: "30000001:00003039:std",
      }),
      makeEvent({
        type: "player_correction",
        action: "mark_pokemon_dead",
        pokemonId: "mon-egg",
        reason: "fainted",
      }),
    ];

    const hatchedPartyMon = makePartyMon({
      pid: 0x30000001,
      otId: 0x00003039,
      instanceKey: "30000001:00003039:std",
      speciesId: 175,
      speciesName: "TOGEPI",
      displayName: "TOGEPI",
    });

    // Confirmed live snapshot matches hatched traded egg via newInstanceKey and warns dead_in_party
    const confirmedView = projectAttemptState("attempt-1", events, {
      liveState: makeLiveState({ party: [hatchedPartyMon], warning: null }),
    });
    expect(confirmedView.challengeStarted).toBe(false);
    expect(confirmedView.areaSlots[0]?.primaryPokemonId).toBe("mon-primary");
    expect(confirmedView.pokemon.find((m) => m.pokemonId === "mon-extra")?.status).toBe("ignored");
    expect(confirmedView.excludedFamilyRootIds).toEqual([175, 396]);
    const togepiView = confirmedView.pokemon.find((m) => m.pokemonId === "mon-egg");
    expect(togepiView?.location).toBe("party");
    expect(confirmedView.warnings.some((w) => w.code === "dead_in_party")).toBe(true);

    // Unsettled live snapshot (warning !== null) must NOT report missing or dead_in_party!
    const unsettledView = projectAttemptState("attempt-1", events, {
      liveState: makeLiveState({
        party: [hatchedPartyMon],
        warning: "Party memory was unsettled; showing last confirmed party.",
      }),
    });
    expect(unsettledView.pokemon.find((m) => m.pokemonId === "mon-egg")?.location).toBe("unknown");
    expect(unsettledView.pokemon.find((m) => m.pokemonId === "mon-primary")?.location).toBe(
      "unknown",
    );
    expect(unsettledView.warnings.some((w) => w.code === "dead_in_party")).toBe(false);
  });

  it("defaults unclassified Pokémon to PK4 met location, exposes availableAreas, and prunes empty moved slots", () => {
    nextSeq = 1;
    const baseEvents: AttemptEventRecord[] = [
      makeEvent({
        type: "pokemon_obtained",
        pokemonId: "mon-gligar",
        identityKey: "aa000001:00003039",
        instanceKey: "aa000001:00003039:std",
        speciesId: 207,
        speciesName: "SKORGLA",
        nickname: "SKORGLA",
        displayName: "SKORGLA",
        isShiny: false,
        isEgg: false,
        metLocationId: 17,
        metLocationName: "Route 202",
        eggLocationId: 0,
        eggLocationName: null,
        originKind: "unclassified",
        areaKey: "loc:6",
        areaName: "Jubelstadt",
        sourcePokemonId: null,
        sourceSpeciesId: null,
        linkedEncounterEventId: null,
      }),
    ];

    const beforeClassify = projectAttemptState("attempt-1", baseEvents, {
      knownAreas: [
        { areaKey: "loc:6", areaName: "Jubelstadt" },
        { areaKey: "loc:17", areaName: "Route 202" },
        { areaKey: "loc:76", areaName: "See der Wahrheit" },
      ],
    });
    expect(beforeClassify.pokemon[0]?.areaKey).toBe("loc:17");
    expect(beforeClassify.pokemon[0]?.areaName).toBe("Route 202");
    expect(beforeClassify.pokemon[0]?.metLocationId).toBe(17);
    expect(beforeClassify.availableAreas.map((a) => a.areaName)).toEqual([
      "Jubelstadt",
      "Route 202",
      "See der Wahrheit",
    ]);

    // Mistakenly classify into Jubelstadt, then re-edit into Route 202 -> Jubelstadt ghost slot is pruned!
    const movedEvents: AttemptEventRecord[] = [
      ...baseEvents,
      makeEvent({
        type: "player_correction",
        action: "classify_pokemon",
        pokemonId: "mon-gligar",
        slotKind: "wild",
        areaKey: "loc:6",
        areaName: "Jubelstadt",
        ignore: false,
      }),
      makeEvent({
        type: "player_correction",
        action: "classify_pokemon",
        pokemonId: "mon-gligar",
        slotKind: "wild",
        areaKey: "loc:17",
        areaName: "Route 202",
        ignore: false,
      }),
    ];
    const afterMove = projectAttemptState("attempt-1", movedEvents);
    expect(afterMove.areaSlots).toHaveLength(1);
    expect(afterMove.areaSlots[0]?.areaKey).toBe("loc:17");
    expect(afterMove.areaSlots[0]?.primaryPokemonId).toBe("mon-gligar");
    expect(afterMove.pokemon[0]?.assignedSlot?.areaName).toBe("Route 202");
  });

  it("preserves namespaced FireRed areaKey on unclassified acquisitions across Platinum/offline replay", () => {
    nextSeq = 1;
    const events: AttemptEventRecord[] = [
      makeEvent({
        type: "pokemon_obtained",
        pokemonId: "mon-fr-gift",
        identityKey: "bb000001:00001234",
        instanceKey: "bb000001:00001234:std",
        speciesId: 133,
        speciesName: "EVOLI",
        nickname: "EVOLI",
        displayName: "EVOLI",
        isShiny: false,
        isEgg: false,
        metLocationId: 88,
        metLocationName: "ALABASTIA",
        eggLocationId: 0,
        eggLocationName: null,
        originKind: "unclassified",
        areaKey: "frlg:loc:88",
        areaName: "ALABASTIA",
        sourcePokemonId: null,
        sourceSpeciesId: null,
        linkedEncounterEventId: null,
      }),
    ];

    const offlineView = projectAttemptState("attempt-fr", events);
    const platinumViewerView = projectAttemptState("attempt-fr", events, {
      areaKeyNamespace: null,
      isTrackableLocationId: (id) => id > 0 && id < 2000,
    });
    expect(offlineView.pokemon[0]?.areaKey).toBe("frlg:loc:88");
    expect(offlineView.pokemon[0]?.areaName).toBe("ALABASTIA");
    expect(platinumViewerView.pokemon[0]?.areaKey).toBe("frlg:loc:88");
    expect(platinumViewerView.pokemon[0]?.areaName).toBe("ALABASTIA");
  });

  it("closes a route when maxEncounterAttempts is exhausted on dupes, and supports infinite rerolls", () => {
    nextSeq = 1;
    const events: AttemptEventRecord[] = [
      makeEvent({
        type: "challenge_started",
        trigger: "pokeballs_obtained",
        areaKey: "loc:16",
        areaName: "Route 201",
      }),
      makeEvent({
        type: "pokemon_obtained",
        pokemonId: "mon-starly",
        identityKey: "11:1",
        instanceKey: "11:1:0",
        speciesId: 396,
        speciesName: "STARALILI",
        nickname: "STARALILI",
        displayName: "STARALILI",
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
      }),
      ...[1, 2, 3].map((n) =>
        makeEvent({
          type: "encounter_resolved",
          areaKey: "loc:17",
          areaName: "Route 202",
          mapHeaderId: 356,
          locationId: 17,
          encounterKind: "wild",
          speciesId: 396,
          speciesName: "STARALILI",
          level: 3 + n,
          isShiny: false,
          outcome: "fled",
          caughtPokemonId: null,
        }),
      ),
    ];

    const viewAfter2 = projectAttemptState("att-1", events.slice(0, 4), {
      rules: makeRules({ maxEncounterAttempts: 3 }),
    });
    expect(viewAfter2.areaSlots.find((s) => s.areaKey === "loc:17")?.status).toBe("open");
    expect(viewAfter2.areaSlots.find((s) => s.areaKey === "loc:17")?.rerolls).toHaveLength(2);

    const viewAfter3 = projectAttemptState("att-1", events, {
      rules: makeRules({ maxEncounterAttempts: 3 }),
    });
    expect(viewAfter3.areaSlots.find((s) => s.areaKey === "loc:17")?.status).toBe("failed");
    expect(viewAfter3.areaSlots.find((s) => s.areaKey === "loc:17")?.rerolls).toHaveLength(3);

    const viewInfinite = projectAttemptState("att-1", events, {
      rules: makeRules({ maxEncounterAttempts: null }),
    });
    expect(viewInfinite.areaSlots.find((s) => s.areaKey === "loc:17")?.status).toBe("open");
    expect(viewInfinite.areaSlots.find((s) => s.areaKey === "loc:17")?.rerolls).toHaveLength(3);
  });

  it("handles Shiny Joker without consuming open routes, Static dupes exemption, maxFossils, Legendaries, and E4 item cap", () => {
    nextSeq = 1;
    const events: AttemptEventRecord[] = [
      makeEvent({
        type: "challenge_started",
        trigger: "pokeballs_obtained",
        areaKey: "loc:16",
        areaName: "Route 201",
      }),
      makeEvent({
        type: "pokemon_obtained",
        pokemonId: "mon-pika-1",
        identityKey: "10:1",
        instanceKey: "10:1:0",
        speciesId: 25,
        speciesName: "PIKACHU",
        nickname: "PIKACHU",
        displayName: "PIKACHU",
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
      }),
      makeEvent({
        type: "pokemon_obtained",
        pokemonId: "mon-shiny-joker",
        identityKey: "20:1",
        instanceKey: "20:1:0",
        speciesId: 399,
        speciesName: "BIDIZA",
        nickname: "GOLD",
        displayName: "GOLD",
        isShiny: true,
        isEgg: false,
        metLocationId: 17,
        metLocationName: "Route 202",
        eggLocationId: 0,
        eggLocationName: null,
        originKind: "wild_capture",
        areaKey: "loc:17",
        areaName: "Route 202",
        sourcePokemonId: null,
        sourceSpeciesId: null,
        linkedEncounterEventId: null,
      }),
      makeEvent({
        type: "pokemon_obtained",
        pokemonId: "mon-pika-static",
        identityKey: "30:1",
        instanceKey: "30:1:0",
        speciesId: 25,
        speciesName: "PIKACHU",
        nickname: "STATIC",
        displayName: "STATIC",
        isShiny: false,
        isEgg: false,
        metLocationId: 18,
        metLocationName: "Route 203",
        eggLocationId: 0,
        eggLocationName: null,
        originKind: "static_capture",
        areaKey: "loc:18",
        areaName: "Route 203",
        sourcePokemonId: null,
        sourceSpeciesId: null,
        linkedEncounterEventId: null,
      }),
      makeEvent({
        type: "pokemon_obtained",
        pokemonId: "mon-fossil-1",
        identityKey: "40:1",
        instanceKey: "40:1:0",
        speciesId: 138,
        speciesName: "AMONITAS",
        nickname: "F1",
        displayName: "F1",
        isShiny: false,
        isEgg: false,
        metLocationId: 10,
        metLocationName: "Erzelingen",
        eggLocationId: 0,
        eggLocationName: null,
        originKind: "unclassified",
        areaKey: "loc:10",
        areaName: "Erzelingen",
        sourcePokemonId: null,
        sourceSpeciesId: null,
        linkedEncounterEventId: null,
      }),
      makeEvent({
        type: "player_correction",
        action: "classify_pokemon",
        pokemonId: "mon-fossil-1",
        slotKind: "fossil",
        areaKey: "loc:10",
        areaName: "Erzelingen",
        ignore: false,
      }),
      makeEvent({
        type: "pokemon_obtained",
        pokemonId: "mon-fossil-2",
        identityKey: "41:1",
        instanceKey: "41:1:0",
        speciesId: 140,
        speciesName: "KABUTO",
        nickname: "F2",
        displayName: "F2",
        isShiny: false,
        isEgg: false,
        metLocationId: 10,
        metLocationName: "Erzelingen",
        eggLocationId: 0,
        eggLocationName: null,
        originKind: "unclassified",
        areaKey: "loc:10",
        areaName: "Erzelingen",
        sourcePokemonId: null,
        sourceSpeciesId: null,
        linkedEncounterEventId: null,
      }),
      makeEvent({
        type: "player_correction",
        action: "classify_pokemon",
        pokemonId: "mon-fossil-2",
        slotKind: "fossil",
        areaKey: "loc:10",
        areaName: "Erzelingen",
        ignore: false,
      }),
      makeEvent({
        type: "e4_item_used",
        count: 16,
        areaKey: "loc:99",
        areaName: "Pokémon-Liga",
      }),
    ];

    const liveWithDupesAndLegis = {
      profile: "cpud_rev0" as const,
      epoch: 1,
      seq: 10,
      frame: 100,
      updatedAtMs: 5000,
      scene: "overworld" as const,
      trainer: { tid: 1, sid: 1, badges: 0xff, badgeCount: 8, bossProgressMask: 1 << 14 },
      location: { mapHeaderId: 1, locationId: 99, name: "Pokémon-Liga", settled: true },
      hasPokeballs: true,
      party: [
        {
          slot: 0,
          identityKey: "10:1",
          instanceKey: "10:1:0",
          pid: 1,
          otId: 1,
          speciesId: 25,
          speciesName: "PIKACHU",
          nickname: "PIKACHU",
          displayName: "PIKACHU",
          isNicknamed: false,
          isEgg: false,
          isShiny: false,
          gender: "male" as const,
          form: 0,
          abilityId: 9,
          abilityName: "Static",
          heldItemId: 0,
          heldItemName: null,
          metLocationId: 16,
          metLocationName: "Route 201",
          eggLocationId: 0,
          eggLocationName: null,
          metLevel: 5,
          originGameId: 12,
          level: 20,
          hp: 40,
          maxHp: 40,
          statusRaw: 0,
          statusConditions: [],
        },
        {
          slot: 1,
          identityKey: "30:1",
          instanceKey: "30:1:0",
          pid: 2,
          otId: 1,
          speciesId: 25,
          speciesName: "PIKACHU",
          nickname: "STATIC",
          displayName: "STATIC",
          isNicknamed: true,
          isEgg: false,
          isShiny: false,
          gender: "female" as const,
          form: 0,
          abilityId: 9,
          abilityName: "Static",
          heldItemId: 0,
          heldItemName: null,
          metLocationId: 18,
          metLocationName: "Route 203",
          eggLocationId: 0,
          eggLocationName: null,
          metLevel: 5,
          originGameId: 12,
          level: 20,
          hp: 40,
          maxHp: 40,
          statusRaw: 0,
          statusConditions: [],
        },
        {
          slot: 2,
          identityKey: "50:1",
          instanceKey: "50:1:0",
          pid: 3,
          otId: 1,
          speciesId: 150,
          speciesName: "MEWTU",
          nickname: "MEWTU",
          displayName: "MEWTU",
          isNicknamed: false,
          isEgg: false,
          isShiny: false,
          gender: "genderless" as const,
          form: 0,
          abilityId: 46,
          abilityName: "Pressure",
          heldItemId: 0,
          heldItemName: null,
          metLocationId: 18,
          metLocationName: "Route 203",
          eggLocationId: 0,
          eggLocationName: null,
          metLevel: 70,
          originGameId: 12,
          level: 70,
          hp: 200,
          maxHp: 200,
          statusRaw: 0,
          statusConditions: [],
        },
        {
          slot: 3,
          identityKey: "51:1",
          instanceKey: "51:1:0",
          pid: 4,
          otId: 1,
          speciesId: 487,
          speciesName: "GIRATINA",
          nickname: "GIRATINA",
          displayName: "GIRATINA",
          isNicknamed: false,
          isEgg: false,
          isShiny: false,
          gender: "genderless" as const,
          form: 0,
          abilityId: 46,
          abilityName: "Pressure",
          heldItemId: 0,
          heldItemName: null,
          metLocationId: 18,
          metLocationName: "Route 203",
          eggLocationId: 0,
          eggLocationName: null,
          metLevel: 47,
          originGameId: 12,
          level: 47,
          hp: 200,
          maxHp: 200,
          statusRaw: 0,
          statusConditions: [],
        },
      ],
      boxedCount: 0,
      currentBox: 0,
      boxedPokemon: [],
      e4HealingItemCount: null,
      repelSteps: 0,
      battle: null,
      warning: null,
    };

    const view = projectAttemptState("att-rules", events, {
      rules: makeRules({
        shinyClause: "joker",
        exemptSpecialFromDupes: true,
        maxFossils: 1,
        maxLegendariesInParty: 1,
        eliteFourOutOfBattleItemCap: 15,
      }),
      liveState: liveWithDupesAndLegis,
    });

    expect(view.areaSlots.find((s) => s.areaKey === "loc:17")).toBeUndefined();
    expect(
      view.pokemon.find((m) => m.pokemonId === "mon-shiny-joker")?.assignedSlot?.slotKind,
    ).toBe("shiny_standalone");
    expect(view.areaSlots.find((s) => s.slotKey === "loc:18:static:0")?.primaryPokemonId).toBe(
      "mon-pika-static",
    );
    expect(view.warnings.some((w) => w.code === "duplicate_family_capture")).toBe(false);
    expect(view.warnings.some((w) => w.code === "duplicate_species_in_party")).toBe(true);
    expect(view.fossilsClaimed).toBe(2);
    expect(view.warnings.some((w) => w.code === "fossil_limit_exceeded")).toBe(true);
    expect(view.warnings.some((w) => w.code === "legendary_limit_exceeded")).toBe(true);
    expect(view.e4ItemsUsed).toBe(16);
    expect(view.e4GauntletActive).toBe(true);
    expect(view.warnings.some((w) => w.code === "e4_item_cap_exceeded")).toBe(true);
  });

  it("counts caught duplicates toward maxEncounterAttempts and flags duplicate gifts when exemptSpecialFromDupes is false", () => {
    nextSeq = 1;
    const events: AttemptEventRecord[] = [
      makeEvent({
        type: "challenge_started",
        trigger: "pokeballs_obtained",
        areaKey: "loc:16",
        areaName: "Route 201",
      }),
      makeEvent({
        type: "pokemon_obtained",
        pokemonId: "mon-starly-1",
        identityKey: "10:1",
        instanceKey: "10:1:0",
        speciesId: 396,
        speciesName: "STARALILI",
        nickname: "S1",
        displayName: "S1",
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
      }),
      // Catch two dupe Starly on Route 202 with maxEncounterAttempts = 2 -> exhausts route!
      makeEvent({
        type: "pokemon_obtained",
        pokemonId: "mon-dup-1",
        identityKey: "11:1",
        instanceKey: "11:1:0",
        speciesId: 396,
        speciesName: "STARALILI",
        nickname: "D1",
        displayName: "D1",
        isShiny: false,
        isEgg: false,
        metLocationId: 17,
        metLocationName: "Route 202",
        eggLocationId: 0,
        eggLocationName: null,
        originKind: "wild_capture",
        areaKey: "loc:17",
        areaName: "Route 202",
        sourcePokemonId: null,
        sourceSpeciesId: null,
        linkedEncounterEventId: null,
      }),
      makeEvent({
        type: "pokemon_obtained",
        pokemonId: "mon-dup-2",
        identityKey: "12:1",
        instanceKey: "12:1:0",
        speciesId: 396,
        speciesName: "STARALILI",
        nickname: "D2",
        displayName: "D2",
        isShiny: false,
        isEgg: false,
        metLocationId: 17,
        metLocationName: "Route 202",
        eggLocationId: 0,
        eggLocationName: null,
        originKind: "wild_capture",
        areaKey: "loc:17",
        areaName: "Route 202",
        sourcePokemonId: null,
        sourceSpeciesId: null,
        linkedEncounterEventId: null,
      }),
      // Third catch (Bidoof) on Route 202 must be an extra capture because the route already closed!
      makeEvent({
        type: "pokemon_obtained",
        pokemonId: "mon-bidoof",
        identityKey: "13:1",
        instanceKey: "13:1:0",
        speciesId: 399,
        speciesName: "BIDIZA",
        nickname: "B1",
        displayName: "B1",
        isShiny: false,
        isEgg: false,
        metLocationId: 17,
        metLocationName: "Route 202",
        eggLocationId: 0,
        eggLocationName: null,
        originKind: "wild_capture",
        areaKey: "loc:17",
        areaName: "Route 202",
        sourcePokemonId: null,
        sourceSpeciesId: null,
        linkedEncounterEventId: null,
      }),
      // Duplicate gift classified as Gift when exemptSpecialFromDupes is false -> duplicate warning!
      makeEvent({
        type: "pokemon_obtained",
        pokemonId: "mon-gift-dup",
        identityKey: "14:1",
        instanceKey: "14:1:0",
        speciesId: 396,
        speciesName: "STARALILI",
        nickname: "GIFT",
        displayName: "GIFT",
        isShiny: false,
        isEgg: false,
        metLocationId: 10,
        metLocationName: "Jubelstadt",
        eggLocationId: 0,
        eggLocationName: null,
        originKind: "unclassified",
        areaKey: "loc:10",
        areaName: "Jubelstadt",
        sourcePokemonId: null,
        sourceSpeciesId: null,
        linkedEncounterEventId: null,
      }),
      makeEvent({
        type: "player_correction",
        action: "classify_pokemon",
        pokemonId: "mon-gift-dup",
        slotKind: "gift",
        areaKey: "loc:10",
        areaName: "Jubelstadt",
        ignore: false,
      }),
    ];

    const view = projectAttemptState("att-cap-gift", events, {
      rules: makeRules({ maxEncounterAttempts: 2, exemptSpecialFromDupes: false }),
    });
    const route202 = view.areaSlots.find((s) => s.areaKey === "loc:17");
    expect(route202?.status).toBe("failed");
    expect(route202?.primaryPokemonId).toBeNull();
    expect(route202?.rerolls).toHaveLength(2);
    expect(
      view.warnings.some((w) => w.code === "extra_area_capture" && w.pokemonId === "mon-bidoof"),
    ).toBe(true);
    expect(
      view.warnings.some(
        (w) => w.code === "duplicate_family_capture" && w.pokemonId === "mon-gift-dup",
      ),
    ).toBe(true);
  });

  it("clears prior dupe rerolls when an exhausted area slot is reopened via override_area_slot", () => {
    const events: AttemptEventRecord[] = [
      makeEvent({
        type: "challenge_started",
        trigger: "pokeballs_obtained",
        areaKey: "loc:16",
        areaName: "Route 201",
      }),
      makeEvent({
        type: "pokemon_obtained",
        pokemonId: "mon-starly",
        identityKey: "20:1",
        instanceKey: "20:1:0",
        speciesId: 396,
        speciesName: "STARALILI",
        nickname: "STAR",
        displayName: "STAR",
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
      }),
      // Exhaust Route 202 with 2 dupe encounters (maxEncounterAttempts = 2)
      makeEvent({
        type: "encounter_resolved",
        areaKey: "loc:17",
        areaName: "Route 202",
        mapHeaderId: 356,
        locationId: 17,
        encounterKind: "wild",
        speciesId: 396,
        speciesName: "STARALILI",
        level: 3,
        isShiny: false,
        outcome: "fled",
        caughtPokemonId: null,
      }),
      makeEvent({
        type: "encounter_resolved",
        areaKey: "loc:17",
        areaName: "Route 202",
        mapHeaderId: 356,
        locationId: 17,
        encounterKind: "wild",
        speciesId: 396,
        speciesName: "STARALILI",
        level: 4,
        isShiny: false,
        outcome: "fled",
        caughtPokemonId: null,
      }),
      // Player reopens Route 202
      makeEvent({
        type: "player_correction",
        action: "override_area_slot",
        areaKey: "loc:17",
        encounterKind: "wild",
        status: "open",
        reason: "accidental reroll",
      }),
      // One more dupe on the reopened route should be Attempt 1/2 (still open, NOT immediately failed!)
      makeEvent({
        type: "encounter_resolved",
        areaKey: "loc:17",
        areaName: "Route 202",
        mapHeaderId: 356,
        locationId: 17,
        encounterKind: "wild",
        speciesId: 396,
        speciesName: "STARALILI",
        level: 5,
        isShiny: false,
        outcome: "fled",
        caughtPokemonId: null,
      }),
    ];

    const view = projectAttemptState("att-reopen", events, {
      rules: makeRules({ maxEncounterAttempts: 2 }),
    });
    const route202 = view.areaSlots.find((s) => s.areaKey === "loc:17");
    expect(route202?.status).toBe("open");
    expect(route202?.rerolls).toHaveLength(1);
  });

  it("rewinds phantom challenge starts, failed encounters, catches, faints, wipes, badges, and rules cleanly", () => {
    nextSeq = 1;
    const starter = makeEvent({
      type: "pokemon_obtained",
      pokemonId: "mon-starter",
      identityKey: "aa:1",
      instanceKey: "aa:1:0",
      speciesId: 390,
      speciesName: "PANFLAM",
      nickname: "PANFLAM",
      displayName: "PANFLAM",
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
    });
    const started = makeEvent({
      type: "challenge_started",
      trigger: "pokeballs_obtained",
      areaKey: "loc:16",
      areaName: "Route 201",
    });
    const failedRoute1 = makeEvent({
      type: "encounter_resolved",
      areaKey: "loc:16",
      areaName: "Route 201",
      mapHeaderId: 355,
      locationId: 16,
      encounterKind: "wild",
      speciesId: 396,
      speciesName: "STARALILI",
      level: 3,
      isShiny: false,
      outcome: "win",
      caughtPokemonId: null,
    });
    const badge1 = makeEvent({
      type: "badges_updated",
      badgeCount: 1,
      badgesMask: 1,
      areaKey: "loc:10",
      areaName: "Erzelingen",
    });
    const fainted = makeEvent({
      type: "pokemon_fainted",
      pokemonId: "mon-starter",
      speciesId: 390,
      speciesName: "PANFLAM",
      displayName: "PANFLAM",
      level: 12,
      areaKey: "loc:10",
      areaName: "Erzelingen",
      inBattle: true,
      battleKind: "trainer",
      opponentSpeciesId: 408,
      opponentSpeciesName: "KOKNODON",
    });
    const wipe = makeEvent({
      type: "party_wipe_detected",
      areaKey: "loc:10",
      areaName: "Erzelingen",
      inBattle: true,
      battleKind: "trainer",
      faintedPokemonIds: ["mon-starter"],
    });
    const rulesEdit = makeEvent({
      type: "player_correction",
      action: "set_rules",
      rules: makeRules({ maxFossils: 3 }),
      applyMode: "from_now",
    });

    // Rewind back to starter (seq 1) removes challenge_started, Route 201 failure, badge, death, wipe, and rules edit.
    const rewindToStarter = makeEvent({
      type: "timeline_rewound",
      targetSeq: starter.seq,
      reason: "unsaved_exit",
      checkpointId: "cp-1",
      checkpointLabel: "Manual",
    });

    const eventsAfterRewind = [
      starter,
      started,
      failedRoute1,
      badge1,
      fainted,
      wipe,
      rulesEdit,
      rewindToStarter,
    ];
    const view = projectAttemptState("att-rw", eventsAfterRewind, {
      rules: makeRules({ maxFossils: 1 }),
    });
    expect(view.eventCount).toBe(1);
    expect(view.lastEventSeq).toBe(starter.seq);
    expect(view.challengeStarted).toBe(false);
    expect(view.areaSlots).toEqual([]);
    expect(view.badgesReached).toBeNull();
    expect(view.wipes).toEqual([]);
    expect(view.pokemon).toHaveLength(1);
    expect(view.pokemon[0]?.status).toBe("alive");
    expect(view.activeRules.maxFossils).toBe(1);

    // Rewind all the way to seq 0 (no checkpoint saved yet) produces an empty slate.
    const rewindToZero = makeEvent({
      type: "timeline_rewound",
      targetSeq: 0,
      reason: "unsaved_exit",
      checkpointId: null,
      checkpointLabel: null,
    });
    const zeroView = projectAttemptState("att-rw", [...eventsAfterRewind, rewindToZero]);
    expect(zeroView.eventCount).toBe(0);
    expect(zeroView.lastEventSeq).toBe(0);
    expect(zeroView.pokemon).toEqual([]);
    expect(zeroView.challengeStarted).toBe(false);
  });
});
