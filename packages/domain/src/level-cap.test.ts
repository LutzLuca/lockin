import { describe, expect, it } from "vitest";
import {
  LEVEL_CAP_RULE_ADJUSTED_HARDCORE,
  LEVEL_CAP_RULE_OFF,
  type DecodedPartyPokemon,
} from "./core.ts";
import {
  evaluatePartyLevelCap,
  resolveLiveLevelCapView,
  type BossMilestoneDefinition,
} from "./level-cap.ts";

function makeMon(slot: number, name: string, level: number, isEgg = false): DecodedPartyPokemon {
  return {
    slot,
    identityKey: `id-${slot}`,
    instanceKey: `inst-${slot}`,
    pid: slot + 1,
    otId: 12345,
    speciesId: slot + 1,
    speciesName: name,
    nickname: name,
    displayName: name,
    isNicknamed: false,
    isEgg,
    isShiny: false,
    gender: "male",
    form: 0,
    abilityId: 1,
    abilityName: "Overgrow",
    heldItemId: 0,
    heldItemName: null,
    metLocationId: 1,
    metLocationName: "Route 1",
    eggLocationId: 0,
    eggLocationName: null,
    metLevel: 5,
    originGameId: 1,
    level,
    hp: 30,
    maxHp: 30,
    statusRaw: 0,
    statusConditions: [],
  };
}

const SAMPLE_MILESTONES: readonly BossMilestoneDefinition[] = [
  {
    id: "rival_1",
    label: "Rival (Route 203)",
    kind: "rival",
    aceLevel: 9,
    trainerIds: [247, 248, 249],
    completion: { kind: "boss_flag", bit: 0 },
  },
  {
    id: "gym_1",
    label: "Roark (Gym 1)",
    kind: "gym",
    aceLevel: 14,
    trainerIds: [246],
    completion: { kind: "badge", bit: 0 },
  },
  {
    id: "gym_5",
    label: "Crasher Wake (Gym 5)",
    kind: "gym",
    aceLevel: 37,
    trainerIds: [316],
    completion: { kind: "badge", bit: 3 },
  },
  {
    id: "cyrus_1",
    label: "Cyrus (Celestic Ruins)",
    kind: "boss",
    aceLevel: 36,
    trainerIds: [913],
    completion: { kind: "boss_flag", bit: 5 },
  },
  {
    id: "spear_pillar",
    label: "Mars & Jupiter (Spear Pillar)",
    kind: "boss",
    aceLevel: 46,
    trainerIds: [528, 407],
    completion: { kind: "boss_flag", bit: 11 },
  },
  {
    id: "e4_1",
    label: "Aaron (Elite Four #1)",
    kind: "e4",
    aceLevel: 53,
    trainerIds: [261],
    completion: { kind: "boss_flag", bit: 14 },
  },
  {
    id: "champ",
    label: "Cynthia (Champion)",
    kind: "champion",
    aceLevel: 62,
    trainerIds: [267],
    completion: { kind: "boss_flag", bit: 18 },
  },
];

describe("Level cap evaluator and progression resolver", () => {
  it("evaluates Adjusted Hardcore (1 mon at cap, rest <= cap - 2) cleanly", () => {
    const legal = [
      makeMon(0, "Bulbasaur", 14),
      makeMon(1, "Pidgey", 12),
      makeMon(2, "Rattata", 11),
    ];
    expect(evaluatePartyLevelCap(legal, 14, LEVEL_CAP_RULE_ADJUSTED_HARDCORE)).toEqual([]);

    // Second mon above cap - 2 violates rest limit while highest mon keeps ace slot.
    const twoAboveRest = [
      makeMon(0, "Pidgey", 13),
      makeMon(1, "Bulbasaur", 14),
      makeMon(2, "Rattata", 12),
    ];
    const twoViolations = evaluatePartyLevelCap(twoAboveRest, 14, LEVEL_CAP_RULE_ADJUSTED_HARDCORE);
    expect(twoViolations.map((v) => [v.instanceKey, v.maxAllowedLevel])).toEqual([["inst-0", 12]]);

    // Mon strictly above cap is flagged, while a single legal ace remains valid.
    const overMax = [
      makeMon(0, "Bulbasaur", 15),
      makeMon(1, "Pidgey", 14),
      makeMon(2, "Rattata", 12),
    ];
    expect(
      evaluatePartyLevelCap(overMax, 14, LEVEL_CAP_RULE_ADJUSTED_HARDCORE).map((v) => [
        v.instanceKey,
        v.maxAllowedLevel,
      ]),
    ).toEqual([["inst-0", 14]]);

    // Eggs are ignored.
    const withEgg = [makeMon(0, "Bulbasaur", 14), makeMon(1, "Egg", 15, true)];
    expect(evaluatePartyLevelCap(withEgg, 14, LEVEL_CAP_RULE_ADJUSTED_HARDCORE)).toEqual([]);
  });

  it("supports flat offset rules (Standard Hardcore, -3 underleveled) and Off", () => {
    const party = [
      makeMon(0, "Infernape", 37),
      makeMon(1, "Staraptor", 35),
      makeMon(2, "Bibarel", 34),
    ];
    expect(evaluatePartyLevelCap(party, 37, LEVEL_CAP_RULE_OFF)).toEqual([]);
    expect(evaluatePartyLevelCap(party, 37, { kind: "flat", offset: 0 })).toEqual([]);
    expect(
      evaluatePartyLevelCap(party, 37, { kind: "flat", offset: -3 }).map((v) => [
        v.instanceKey,
        v.maxAllowedLevel,
      ]),
    ).toEqual([
      ["inst-0", 34],
      ["inst-1", 34],
    ]);
  });

  it("resolves active milestone, clamps non-monotonic bosses, supports overrides, and grants mid-battle level-up grace", () => {
    // Before Rival 1 -> Lv 9 cap.
    const initial = resolveLiveLevelCapView({
      milestones: SAMPLE_MILESTONES,
      progress: { badges: 0, bossProgressMask: 0 },
      override: null,
      rule: LEVEL_CAP_RULE_ADJUSTED_HARDCORE,
      ruleSource: "local",
      party: [makeMon(0, "Turtwig", 9), makeMon(1, "Starly", 7)],
      inBattle: false,
    });
    expect(initial.milestoneId).toBe("rival_1");
    expect(initial.capLevel).toBe(9);
    expect(initial.violations).toEqual([]);

    // After defeating Wake (Lv 37), Celestic Cyrus (Lv 36) clamps up to Lv 37.
    const clamped = resolveLiveLevelCapView({
      milestones: SAMPLE_MILESTONES,
      progress: { badges: (1 << 0) | (1 << 3), bossProgressMask: 1 << 0 },
      override: null,
      rule: LEVEL_CAP_RULE_ADJUSTED_HARDCORE,
      ruleSource: "room",
      party: [makeMon(0, "Torterra", 37), makeMon(1, "Staraptor", 35)],
      inBattle: false,
    });
    expect(clamped.milestoneId).toBe("cyrus_1");
    expect(clamped.rawMilestoneAceLevel).toBe(36);
    expect(clamped.capLevel).toBe(37);
    expect(clamped.clampedFromPriorBoss).toBe(true);
    expect(clamped.violations).toEqual([]);

    // Mid-battle level-up past cap is allowed ONLY in a boss battle with observed entry levels.
    const bossGrace = resolveLiveLevelCapView({
      milestones: SAMPLE_MILESTONES,
      progress: { badges: 0, bossProgressMask: 1 << 0 },
      override: null,
      rule: LEVEL_CAP_RULE_ADJUSTED_HARDCORE,
      ruleSource: "local",
      party: [makeMon(0, "Grotle", 15), makeMon(1, "Starly", 12)],
      inBattle: true,
      battleTrainerIds: [246],
      battleEntryLevels: new Map([
        ["inst-0", 14],
        ["inst-1", 12],
      ]),
    });
    expect(bossGrace.capLevel).toBe(14);
    expect(bossGrace.violations).toEqual([]);
    expect(bossGrace.inBattleGraceActive).toBe(true);

    // Wild and ordinary route trainer fights do NOT get boss level-up grace.
    const wildOverCap = resolveLiveLevelCapView({
      milestones: SAMPLE_MILESTONES,
      progress: { badges: 0, bossProgressMask: 1 << 0 },
      override: null,
      rule: LEVEL_CAP_RULE_ADJUSTED_HARDCORE,
      ruleSource: "local",
      party: [makeMon(0, "Grotle", 15), makeMon(1, "Starly", 12)],
      inBattle: true,
      battleTrainerIds: [],
      battleEntryLevels: new Map([
        ["inst-0", 14],
        ["inst-1", 12],
      ]),
    });
    expect(wildOverCap.violations).toHaveLength(1);
    expect(wildOverCap.inBattleGraceActive).toBe(false);

    const routeTrainerOverCap = resolveLiveLevelCapView({
      milestones: SAMPLE_MILESTONES,
      progress: { badges: 0, bossProgressMask: 1 << 0 },
      override: null,
      rule: LEVEL_CAP_RULE_ADJUSTED_HARDCORE,
      ruleSource: "local",
      party: [makeMon(0, "Grotle", 15), makeMon(1, "Starly", 12)],
      inBattle: true,
      battleTrainerIds: [12],
      battleEntryLevels: new Map([
        ["inst-0", 14],
        ["inst-1", 12],
      ]),
    });
    expect(routeTrainerOverCap.violations).toHaveLength(1);
    expect(routeTrainerOverCap.inBattleGraceActive).toBe(false);

    // Tag boss battle matches second trainerId too.
    const tagBossGrace = resolveLiveLevelCapView({
      milestones: SAMPLE_MILESTONES,
      progress: { badges: (1 << 0) | (1 << 3), bossProgressMask: (1 << 0) | (1 << 5) },
      override: null,
      rule: LEVEL_CAP_RULE_ADJUSTED_HARDCORE,
      ruleSource: "local",
      party: [makeMon(0, "Torterra", 47), makeMon(1, "Staraptor", 44)],
      inBattle: true,
      battleTrainerIds: [999, 407],
      battleEntryLevels: new Map([
        ["inst-0", 46],
        ["inst-1", 44],
      ]),
    });
    expect(tagBossGrace.violations).toEqual([]);
    expect(tagBossGrace.inBattleGraceActive).toBe(true);

    // Unobserved mid-battle savestate restore (battleEntryLevels = null) grants NO grace.
    const unobservedRestore = resolveLiveLevelCapView({
      milestones: SAMPLE_MILESTONES,
      progress: { badges: 0, bossProgressMask: 1 << 0 },
      override: null,
      rule: LEVEL_CAP_RULE_ADJUSTED_HARDCORE,
      ruleSource: "local",
      party: [makeMon(0, "Grotle", 15), makeMon(1, "Starly", 12)],
      inBattle: true,
      battleTrainerIds: [246],
      battleEntryLevels: null,
    });
    expect(unobservedRestore.violations).toHaveLength(1);
    expect(unobservedRestore.inBattleGraceActive).toBe(false);

    // Manual custom override stays persistent; milestone override auto-advances once defeated.
    const custom = resolveLiveLevelCapView({
      milestones: SAMPLE_MILESTONES,
      progress: { badges: 0, bossProgressMask: 0 },
      override: { kind: "custom", capLevel: 20 },
      rule: LEVEL_CAP_RULE_ADJUSTED_HARDCORE,
      ruleSource: "local",
      party: [makeMon(0, "Turtwig", 21)],
      inBattle: false,
    });
    expect(custom.source).toBe("override");
    expect(custom.capLevel).toBe(20);
    expect(custom.violations).toHaveLength(1);

    const picked = resolveLiveLevelCapView({
      milestones: SAMPLE_MILESTONES,
      progress: { badges: 0, bossProgressMask: 0 },
      override: { kind: "milestone", milestoneId: "e4_1" },
      rule: LEVEL_CAP_RULE_ADJUSTED_HARDCORE,
      ruleSource: "local",
      party: [makeMon(0, "Turtwig", 53)],
      inBattle: false,
    });
    expect(picked.source).toBe("override");
    expect(picked.milestoneId).toBe("e4_1");
    expect(picked.capLevel).toBe(53);
    expect(picked.violations).toEqual([]);

    // Once the selected milestone (e4_1) is defeated, auto-progression resumes cleanly.
    const pickedAfterDefeat = resolveLiveLevelCapView({
      milestones: SAMPLE_MILESTONES,
      progress: { badges: 0, bossProgressMask: 1 << 14 },
      override: { kind: "milestone", milestoneId: "e4_1" },
      rule: LEVEL_CAP_RULE_ADJUSTED_HARDCORE,
      ruleSource: "local",
      party: [makeMon(0, "Turtwig", 9)],
      inBattle: false,
    });
    expect(pickedAfterDefeat.source).toBe("auto");
    expect(pickedAfterDefeat.override).toBeNull();
    expect(pickedAfterDefeat.milestoneId).toBe("rival_1");

    // Once all milestones (including Hall of Fame) are cleared, allMilestonesCleared is true.
    const allCleared = resolveLiveLevelCapView({
      milestones: SAMPLE_MILESTONES,
      progress: {
        badges: (1 << 0) | (1 << 3),
        bossProgressMask: (1 << 0) | (1 << 5) | (1 << 11) | (1 << 14) | (1 << 18),
      },
      override: null,
      rule: LEVEL_CAP_RULE_ADJUSTED_HARDCORE,
      ruleSource: "local",
      party: [makeMon(0, "Torterra", 70)],
      inBattle: false,
    });
    expect(allCleared.allMilestonesCleared).toBe(true);
    expect(allCleared.capLevel).toBeNull();
    expect(allCleared.violations).toEqual([]);
  });
});
