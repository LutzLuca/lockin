import {
  DEFAULT_RUN_RULES,
  EMPTY_SESSION_CAPABILITIES,
  MEMORY_PROFILE_IDS,
  MEMORY_PROFILE_META,
  type DecodedPartyPokemon,
  type LiveBattleState,
} from "@lockin/domain";
import { describe, expect, it } from "vitest";
import {
  deriveBattleItemAllowance,
  findNextSkippableMilestone,
  projectBattleEnemies,
  resolveLiveGameId,
  selectSessionUtilityMenu,
} from "./live-state-view.ts";

function makeMon(overrides: Partial<DecodedPartyPokemon> = {}): DecodedPartyPokemon {
  return {
    identityKey: "id-1",
    instanceKey: "inst-1",
    pid: 1,
    otId: 12345,
    speciesId: 396,
    speciesName: "Starly",
    nickname: "Starly",
    displayName: "Starly",
    isNicknamed: false,
    isEgg: false,
    isShiny: false,
    gender: "male",
    form: 0,
    abilityId: 51,
    abilityName: "Keen Eye",
    heldItemId: 0,
    heldItemName: null,
    metLocationId: 16,
    metLocationName: "Route 201",
    eggLocationId: 0,
    eggLocationName: null,
    metLevel: 3,
    originGameId: 12,
    slot: 0,
    level: 5,
    hp: 18,
    maxHp: 18,
    statusRaw: 0,
    statusConditions: [],
    ...overrides,
  };
}

function makeBattle(overrides: Partial<LiveBattleState> = {}): LiveBattleState {
  return {
    dtoAddr: 0,
    kind: "trainer",
    isDouble: false,
    isPartner: false,
    inLiveLoop: true,
    battleType: 0,
    outcome: "in_progress",
    rawOutcomeCode: 0,
    mapHeaderId: 1,
    locationId: null,
    locationName: "Eterna Gym",
    caughtBattlerIdx: -1,
    activeSlots: [0, 0],
    enemies: [makeMon({ slot: 0 }), makeMon({ slot: 1, instanceKey: "inst-2", speciesId: 315 })],
    activeEnemyIndices: [0],
    seenEnemyIndices: [0],
    trainerId: null,
    trainerItemsUsed: 0,
    playerItemsUsed: 0,
    ...overrides,
  };
}

describe("live-state-view", () => {
  it("resolves gameId with profile fallback for every registered memory profile", () => {
    expect(resolveLiveGameId("leafgreen", "bprd_rev0")).toBe("leafgreen");
    for (const id of MEMORY_PROFILE_IDS) {
      expect(resolveLiveGameId(null, id)).toBe(MEMORY_PROFILE_META[id].gameId);
      expect(resolveLiveGameId(undefined, id)).toBe(MEMORY_PROFILE_META[id].gameId);
    }
    expect(resolveLiveGameId(null, null)).toBeNull();
  });

  it("derives trainer battle item allowance for none, mirror, and unlimited", () => {
    expect(deriveBattleItemAllowance(makeBattle({ kind: "wild" }), DEFAULT_RUN_RULES)).toBeNull();
    expect(
      deriveBattleItemAllowance(makeBattle(), {
        ...DEFAULT_RUN_RULES,
        inBattleItems: "unlimited",
      }),
    ).toBeNull();

    expect(
      deriveBattleItemAllowance(makeBattle({ playerItemsUsed: 1 }), {
        ...DEFAULT_RUN_RULES,
        inBattleItems: "none",
      }),
    ).toMatchObject({ label: "1 banned item used", tone: "danger" });

    expect(
      deriveBattleItemAllowance(makeBattle({ trainerItemsUsed: 2, playerItemsUsed: 1 }), {
        ...DEFAULT_RUN_RULES,
        inBattleItems: "mirror_opponent",
      }),
    ).toMatchObject({ label: "1 item available", tone: "positive" });

    expect(
      deriveBattleItemAllowance(makeBattle({ trainerItemsUsed: 0, playerItemsUsed: 1 }), {
        ...DEFAULT_RUN_RULES,
        inBattleItems: "mirror_opponent",
      }),
    ).toMatchObject({ label: "1 over item limit", tone: "danger" });

    expect(
      deriveBattleItemAllowance(makeBattle({ trainerItemsUsed: 0, playerItemsUsed: 0 }), {
        ...DEFAULT_RUN_RULES,
        inBattleItems: "mirror_opponent",
      }),
    ).toMatchObject({ label: "0 items available", tone: "neutral" });
  });

  it("distinguishes unknown battle item counters from measured zeroes", () => {
    const { trainerItemsUsed: _t, playerItemsUsed: _p, ...withoutCounts } = makeBattle();

    expect(
      deriveBattleItemAllowance(withoutCounts, {
        ...DEFAULT_RUN_RULES,
        inBattleItems: "mirror_opponent",
      }),
    ).toMatchObject({ label: "Track items manually", tone: "neutral" });

    expect(
      deriveBattleItemAllowance(
        { ...withoutCounts, trainerItemsUsed: 1 },
        { ...DEFAULT_RUN_RULES, inBattleItems: "mirror_opponent" },
      ),
    ).toMatchObject({ label: "Track items manually", tone: "neutral" });

    expect(
      deriveBattleItemAllowance(
        { ...withoutCounts, playerItemsUsed: 0 },
        { ...DEFAULT_RUN_RULES, inBattleItems: "mirror_opponent" },
      ),
    ).toMatchObject({ label: "Track items manually", tone: "neutral" });

    const noneUnknown = deriveBattleItemAllowance(withoutCounts, {
      ...DEFAULT_RUN_RULES,
      inBattleItems: "none",
    });
    expect(noneUnknown).toMatchObject({ label: "No items allowed", tone: "neutral" });
    expect(noneUnknown?.title).not.toContain("you used 0");

    expect(
      deriveBattleItemAllowance(
        { ...withoutCounts, playerItemsUsed: 0 },
        { ...DEFAULT_RUN_RULES, inBattleItems: "none" },
      ),
    ).toMatchObject({
      label: "No items allowed",
      title: "In-battle items banned, you used 0",
      tone: "neutral",
    });

    expect(
      deriveBattleItemAllowance(
        { ...withoutCounts, playerItemsUsed: 2 },
        { ...DEFAULT_RUN_RULES, inBattleItems: "none" },
      ),
    ).toMatchObject({ label: "2 banned items used", tone: "danger" });
  });

  it("gates utility menu entries per capability without grouping unrelated editors", () => {
    expect(selectSessionUtilityMenu(null)).toEqual({
      showUtilitiesSection: false,
      showSteadyRepel: false,
      showBagEditor: false,
      showPokemonEditor: false,
    });

    expect(selectSessionUtilityMenu(EMPTY_SESSION_CAPABILITIES)).toEqual({
      showUtilitiesSection: false,
      showSteadyRepel: false,
      showBagEditor: false,
      showPokemonEditor: false,
    });

    expect(
      selectSessionUtilityMenu({
        ...EMPTY_SESSION_CAPABILITIES,
        bagEditor: true,
      }),
    ).toEqual({
      showUtilitiesSection: true,
      showSteadyRepel: false,
      showBagEditor: true,
      showPokemonEditor: false,
    });

    expect(
      selectSessionUtilityMenu({
        bagEditor: true,
        pokemonEditor: true,
        steadyRepel: true,
        autoBattleStyle: true,
        catchOdds: true,
      }),
    ).toEqual({
      showUtilitiesSection: true,
      showSteadyRepel: true,
      showBagEditor: true,
      showPokemonEditor: true,
    });
  });

  it("masks unseen trainer enemies and assigns wild encounter badges", () => {
    const trainerEnemies = projectBattleEnemies({
      battle: makeBattle(),
      encounterHint: null,
      activeRules: DEFAULT_RUN_RULES,
      hideUnseenTrainerPokemon: true,
    });
    expect(trainerEnemies[0]?.kind).toBe("visible");
    expect(trainerEnemies[1]).toEqual({ kind: "unseen", slot: 1 });

    const wildEnemies = projectBattleEnemies({
      battle: makeBattle({
        kind: "wild",
        enemies: [makeMon({ slot: 0, isShiny: true }), makeMon({ slot: 1, instanceKey: "i2" })],
        activeEnemyIndices: [0, 1],
      }),
      encounterHint: {
        areaKey: "pt:205",
        areaName: "Route 205",
        encounterKind: "wild",
        slotStatus: "open",
        challengeStarted: true,
        attemptsUsed: 1,
        maxAttempts: 3,
        exemptFromDupes: false,
        enemies: [
          {
            slot: 0,
            speciesId: 396,
            speciesName: "Starly",
            level: 5,
            isShiny: true,
            familyRootId: 396,
            isDuplicateFamily: true,
          },
          {
            slot: 1,
            speciesId: 396,
            speciesName: "Starly",
            level: 5,
            isShiny: false,
            familyRootId: 396,
            isDuplicateFamily: true,
          },
        ],
      },
      activeRules: DEFAULT_RUN_RULES,
      hideUnseenTrainerPokemon: true,
    });

    expect(wildEnemies[0]?.kind === "visible" && wildEnemies[0].badge).toEqual({
      label: "Shiny Joker",
      tone: "shiny",
    });
    expect(wildEnemies[1]?.kind === "visible" && wildEnemies[1].badge).toEqual({
      label: "Duplicate family",
      tone: "duplicate",
    });
  });

  it("finds next undefeated non-optional milestone", () => {
    const next = findNextSkippableMilestone({
      milestoneId: "gym-1",
      milestones: [
        { id: "gym-1", label: "Roark", kind: "gym", aceLevel: 14, defeated: false },
        {
          id: "rival-1",
          label: "Rival",
          kind: "rival",
          aceLevel: 16,
          defeated: false,
          optional: true,
        },
        { id: "gym-2", label: "Gardenia", kind: "gym", aceLevel: 22, defeated: false },
      ],
    });
    expect(next?.id).toBe("gym-2");
    expect(findNextSkippableMilestone(null)).toBeNull();
  });
});
