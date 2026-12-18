import type {
  AreaSlotView,
  DecodedPartyPokemon,
  SoulLinkGroupView,
  TrackedPokemonView,
} from "@lockin/domain";
import { describe, expect, it } from "vitest";
import {
  deriveWildCatchVerdict,
  formatLevelCapDisplay,
  projectLinkedParty,
  resolveDuplicateFamilyReason,
  type LinkedPartyRoomInput,
} from "./linked-party.ts";

function makePartyMon(slot: number, speciesId: number, speciesName: string): DecodedPartyPokemon {
  return {
    identityKey: `${1000 + slot}:42`,
    instanceKey: `${1000 + slot}:42:${speciesId}`,
    pid: 1000 + slot,
    otId: 42,
    speciesId,
    speciesName,
    nickname: speciesName,
    displayName: speciesName,
    isNicknamed: false,
    isEgg: false,
    isShiny: false,
    gender: "male",
    form: 0,
    abilityId: 1,
    abilityName: "Overgrow",
    heldItemId: 0,
    heldItemName: null,
    metLocationId: 1,
    metLocationName: "Route 201",
    eggLocationId: 0,
    eggLocationName: null,
    metLevel: 5,
    originGameId: 12,
    slot,
    level: 16,
    hp: 40,
    maxHp: 50,
    statusRaw: 0,
    statusConditions: [],
  };
}

function makeTracked(
  mon: DecodedPartyPokemon,
  pokemonId: string,
  familyRootId: number,
): TrackedPokemonView {
  return {
    pokemonId,
    identityKey: mon.identityKey,
    instanceKey: mon.instanceKey,
    obtainedSpeciesId: mon.speciesId,
    obtainedSpeciesName: mon.speciesName,
    currentSpeciesId: mon.speciesId,
    currentSpeciesName: mon.speciesName,
    familyRootId,
    speciesHistory: [],
    nickname: mon.nickname,
    displayName: mon.displayName,
    isShiny: false,
    isEgg: false,
    originKind: "wild_capture",
    areaKey: "dppt:loc:1",
    areaName: "Route 201",
    metLocationId: 1,
    metLocationName: "Route 201",
    eggLocationId: 0,
    eggLocationName: null,
    sourcePokemonId: null,
    sourceSpeciesId: null,
    status: "alive",
    unresolved: false,
    assignedSlot: {
      slotKey: "dppt:loc:1:wild:0",
      areaKey: "dppt:loc:1",
      areaName: "Route 201",
      slotKind: "wild",
      isAlternative: false,
    },
    death: null,
    preChallengeFaints: 0,
    overridden: false,
    location: "party",
    partySlot: mon.slot,
    box: null,
    boxName: null,
    level: mon.level,
    hp: mon.hp,
    maxHp: mon.maxHp,
    warnings: [],
    obtainedAtMs: 1,
  };
}

describe("formatLevelCapDisplay", () => {
  it("formats split ace/rest caps as ace/rest", () => {
    expect(
      formatLevelCapDisplay({
        capLevel: 24,
        rule: { kind: "ace_plus_rest", aceCount: 1, aceOffset: 0, restOffset: -2 },
      }),
    ).toEqual({
      primaryText: "24/22",
      aceCap: 24,
      restCap: 22,
      hasSplit: true,
    });
  });

  it("formats flat caps as a single level", () => {
    expect(
      formatLevelCapDisplay({
        capLevel: 22,
        rule: { kind: "flat", offset: 0 },
      }),
    ).toEqual({
      primaryText: "22",
      aceCap: 22,
      restCap: 22,
      hasSplit: false,
    });
  });
});

describe("deriveWildCatchVerdict", () => {
  it("keeps the Before Poké Balls detail through the escape message", () => {
    const areaKey = "frlg:loc:101";
    const battle = { kind: "wild", locationName: "ROUTE 1" } as const;
    const context = {
      tracker: { pokemon: [], areaSlots: [], currentAreaKey: areaKey, challengeStarted: false },
      activeRules: null,
      room: null,
    };
    const during = deriveWildCatchVerdict({
      ...context,
      battle: { ...battle, outcome: "in_progress" },
      encounterHint: {
        areaKey,
        areaName: battle.locationName,
        encounterKind: battle.kind,
        slotStatus: "open",
        challengeStarted: false,
        attemptsUsed: 0,
        maxAttempts: null,
        exemptFromDupes: false,
        enemies: [],
      },
    });
    const escaped = deriveWildCatchVerdict({
      ...context,
      battle: { ...battle, outcome: "fled" },
      encounterHint: null,
    });

    expect(during).toMatchObject({ label: "Pre-challenge", detail: "Before Poké Balls" });
    expect(escaped).toEqual(during);
  });

  it("preserves Area failed and crossed Poké Ball after fleeing when encounterHint clears", () => {
    const failedSlot: AreaSlotView = {
      slotKey: "frlg:loc:101:wild",
      areaKey: "frlg:loc:101",
      areaName: "ROUTE 1",
      encounterKind: "wild",
      status: "failed",
      primaryPokemonId: null,
      alternativePokemonIds: [],
      extraPokemonIds: [],
      failedEncounter: null,
      rerolls: [],
      overridden: false,
      overrideReason: null,
      firstSeenAtMs: 1,
      updatedAtMs: 1,
    };

    const verdict = deriveWildCatchVerdict({
      battle: { kind: "wild", outcome: "fled", locationName: "ROUTE 1" },
      encounterHint: null,
      activeRules: null,
      tracker: {
        pokemon: [],
        areaSlots: [failedSlot],
        currentAreaKey: "frlg:loc:101",
        challengeStarted: true,
      },
      room: null,
    });

    expect(verdict.ball).toBe("blocked");
    expect(verdict.label).toBe("Area failed");
  });

  it("grants Shiny Joker only to the shiny slot in a double battle on a spent route", () => {
    const hint = {
      areaKey: "dppt:loc:205",
      areaName: "Eterna Forest",
      encounterKind: "wild" as const,
      slotStatus: "caught" as const,
      challengeStarted: true,
      attemptsUsed: 1,
      maxAttempts: 3,
      exemptFromDupes: false,
      linkBrokenReason: null,
      enemies: [
        {
          slot: 0,
          speciesId: 427,
          speciesName: "Buneary",
          level: 10,
          isShiny: true,
          familyRootId: 427,
          isDuplicateFamily: false,
        },
        {
          slot: 1,
          speciesId: 265,
          speciesName: "Wurmple",
          level: 10,
          isShiny: false,
          familyRootId: 265,
          isDuplicateFamily: false,
        },
      ],
    };

    const shinySlot = deriveWildCatchVerdict({
      battle: { kind: "wild", outcome: "in_progress", locationName: "Eterna Forest" },
      encounterHint: hint,
      enemySlot: 0,
      activeRules: null,
      tracker: null,
      room: null,
    });
    const normalSlot = deriveWildCatchVerdict({
      battle: { kind: "wild", outcome: "in_progress", locationName: "Eterna Forest" },
      encounterHint: hint,
      enemySlot: 1,
      activeRules: null,
      tracker: null,
      room: null,
    });

    expect(shinySlot.ball).toBe("shiny");
    expect(shinySlot.label).toBe("Shiny Joker");
    expect(normalSlot.ball).toBe("blocked");
    expect(normalSlot.label).toBe("Area caught");
  });

  it("does not claim Area open when tracker data is missing", () => {
    const verdict = deriveWildCatchVerdict({
      battle: { kind: "wild", outcome: "in_progress", locationName: "Route 1" },
      encounterHint: null,
      activeRules: null,
      tracker: null,
      room: null,
    });
    expect(verdict.label).toBe("Wild");
  });
});

describe("projectLinkedParty", () => {
  it("keeps all partners in room order and surfaces the linked death reason", () => {
    const localMon = makePartyMon(0, 388, "Grotle");
    const trackedLocal = makeTracked(localMon, "p-local", 387);

    const group: SoulLinkGroupView = {
      groupId: "g-starter",
      label: "Starter",
      slotKey: "starter:0",
      areaKey: null,
      status: "linked",
      partyStatus: "matched",
      statusOverride: null,
      overridden: false,
      overrideReason: null,
      brokenByMemberName: null,
      brokenReason: null,
      members: [
        {
          memberId: "m1",
          displayName: "You",
          attemptId: "a1",
          pokemonId: "p-local",
          displayNameMon: "Grotle",
          speciesName: "Grotle",
          speciesId: 388,
          isShiny: false,
          status: "linked_dead",
          inParty: true,
          failedSpeciesName: null,
          failedOutcome: null,
          isManualOverride: false,
          linkedDeathSourceMemberName: "Alex",
          linkedDeathSourceMonName: "Monferno",
          linkedDeathEventId: "ev-1",
        },
        {
          memberId: "m2",
          displayName: "Alex",
          attemptId: "a2",
          pokemonId: "p-alex",
          displayNameMon: "Monferno",
          speciesName: "Monferno",
          speciesId: 391,
          isShiny: false,
          status: "dead",
          inParty: true,
          failedSpeciesName: null,
          failedOutcome: null,
          isManualOverride: false,
          linkedDeathSourceMemberName: null,
          linkedDeathSourceMonName: null,
          linkedDeathEventId: null,
        },
        {
          memberId: "m3",
          displayName: "Sam",
          attemptId: "a3",
          pokemonId: "p-sam",
          displayNameMon: "Prinplup",
          speciesName: "Prinplup",
          speciesId: 394,
          isShiny: false,
          status: "linked_dead",
          inParty: true,
          failedSpeciesName: null,
          failedOutcome: null,
          isManualOverride: false,
          linkedDeathSourceMemberName: null,
          linkedDeathSourceMonName: null,
          linkedDeathEventId: null,
        },
        {
          memberId: "m4",
          displayName: "Kai",
          attemptId: "a4",
          pokemonId: "p-kai",
          displayNameMon: "Luxio",
          speciesName: "Luxio",
          speciesId: 404,
          isShiny: false,
          status: "linked_dead",
          inParty: true,
          failedSpeciesName: null,
          failedOutcome: null,
          isManualOverride: false,
          linkedDeathSourceMemberName: null,
          linkedDeathSourceMonName: null,
          linkedDeathEventId: null,
        },
      ],
    };

    const room: LinkedPartyRoomInput = {
      phase: "active",
      projected: {
        localMemberId: "m1",
        groups: [group],
        members: [
          {
            memberId: "m1",
            displayName: "You",
            isLocal: true,
            leftAtMs: null,
            connected: true,
            telemetry: null,
            tracker: null,
            lobbyState: null,
            boundAttemptId: "a1",
            joinedAtMs: 1,
            pokemonEffectiveStatus: {},
            linkedDeathDetails: {
              "p-local": {
                deathEventId: "ev-1",
                allDeathEventIds: ["ev-1"],
                sourceMemberId: "m2",
                sourceMemberName: "Alex",
                sourcePokemonName: "Monferno",
                groupId: "g-starter",
                inBattleGrace: false,
              },
            },
          },
          {
            memberId: "m2",
            displayName: "Alex",
            isLocal: false,
            leftAtMs: null,
            connected: true,
            telemetry: null,
            tracker: null,
            lobbyState: null,
            boundAttemptId: "a2",
            joinedAtMs: 1,
            pokemonEffectiveStatus: {},
            linkedDeathDetails: {},
          },
          {
            memberId: "m3",
            displayName: "Sam",
            isLocal: false,
            leftAtMs: null,
            connected: true,
            telemetry: null,
            tracker: null,
            lobbyState: null,
            boundAttemptId: "a3",
            joinedAtMs: 1,
            pokemonEffectiveStatus: {},
            linkedDeathDetails: {},
          },
          {
            memberId: "m4",
            displayName: "Kai",
            isLocal: false,
            leftAtMs: null,
            connected: false,
            telemetry: null,
            tracker: null,
            lobbyState: null,
            boundAttemptId: "a4",
            joinedAtMs: 1,
            pokemonEffectiveStatus: {},
            linkedDeathDetails: {},
          },
        ],
        warnings: [],
        sharedExcludedFamilyOwners: { 396: ["Alex"] },
      },
    };

    const tracker = {
      pokemon: [trackedLocal],
    };

    const slots = projectLinkedParty({
      party: [localMon],
      tracker,
      room,
      activePartySlots: new Set([0]),
      levelCap: null,
      linkedDeadLabelsByInstance: new Map([[localMon.instanceKey, "LINKED DEAD"]]),
    });

    expect(slots).toHaveLength(1);
    expect(slots[0]?.partners).toHaveLength(3);
    expect(slots[0]?.partners[2]?.memberName).toBe("Kai");
    expect(slots[0]?.linkedDeathReason).toBe("Alex's Monferno fainted");

    expect(
      resolveDuplicateFamilyReason({
        enemy: {
          slot: 0,
          speciesId: 396,
          speciesName: "Starly",
          level: 5,
          isShiny: false,
          familyRootId: 396,
          isDuplicateFamily: true,
        },
        tracker,
        room,
      }),
    ).toBe("Alex");
  });
});
