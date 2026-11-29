import type {
  BossMilestoneKind,
  DecodedPartyPokemon,
  LevelCapMilestoneChoice,
  LevelCapOverride,
  LevelCapRule,
  LevelCapViolation,
  LiveLevelCapView,
} from "./core.ts";

export interface BossMilestoneDefinition {
  readonly id: string;
  readonly label: string;
  readonly kind: BossMilestoneKind;
  readonly aceLevel: number;
  readonly optional?: boolean;
  readonly trainerIds?: readonly number[];
  readonly completion:
    | { readonly kind: "badge"; readonly bit: number }
    | { readonly kind: "boss_flag"; readonly bit: number };
}

export interface LiveBossProgress {
  readonly badges: number;
  readonly bossProgressMask: number;
}

export function levelCapRulesEqual(
  a: LevelCapRule | undefined,
  b: LevelCapRule | undefined,
): boolean {
  if (a === b) return true;
  if (!a || !b || a.kind !== b.kind) return false;
  switch (a.kind) {
    case "none":
      return true;
    case "flat":
      return b.kind === "flat" && a.offset === b.offset;
    case "ace_plus_rest":
      return (
        b.kind === "ace_plus_rest" &&
        a.aceCount === b.aceCount &&
        a.aceOffset === b.aceOffset &&
        a.restOffset === b.restOffset
      );
    default:
      return false;
  }
}

export function formatLevelCapRuleLabel(rule: LevelCapRule): string {
  switch (rule.kind) {
    case "none":
      return "Off";
    case "flat":
      if (rule.offset === 0) return "Standard Hardcore";
      return rule.offset < 0 ? `Hardcore (${rule.offset})` : `Relaxed (+${rule.offset})`;
    case "ace_plus_rest":
      if (rule.aceCount === 1 && rule.aceOffset === 0 && rule.restOffset === -2) {
        return "Adjusted Hardcore";
      }
      return `Ace ×${rule.aceCount} (${rule.aceOffset >= 0 ? `+${rule.aceOffset}` : rule.aceOffset}) / Rest (${rule.restOffset >= 0 ? `+${rule.restOffset}` : rule.restOffset})`;
    default:
      return "Off";
  }
}

export function formatLevelCapRuleSummary(rule: LevelCapRule, capLevel: number | null): string {
  if (rule.kind === "none") return "Level caps disabled";
  if (capLevel === null) return formatLevelCapRuleLabel(rule);
  switch (rule.kind) {
    case "flat": {
      const limit = Math.max(1, capLevel + rule.offset);
      return `All ≤ Lv ${limit}`;
    }
    case "ace_plus_rest": {
      const aceLimit = Math.max(1, capLevel + rule.aceOffset);
      const restLimit = Math.max(1, Math.min(aceLimit, capLevel + rule.restOffset));
      return `${rule.aceCount} ≤ Lv ${aceLimit}, rest ≤ Lv ${restLimit}`;
    }
    default:
      return formatLevelCapRuleLabel(rule);
  }
}

export function isBossMilestoneDefeated(
  milestone: BossMilestoneDefinition,
  progress: LiveBossProgress,
): boolean {
  const mask = milestone.completion.kind === "badge" ? progress.badges : progress.bossProgressMask;
  return ((mask >>> milestone.completion.bit) & 1) === 1;
}

export interface PartyLevelSubject {
  readonly instanceKey: string;
  readonly displayName: string;
  readonly level: number;
  readonly isEgg: boolean;
}

export function evaluatePartyLevelCap(
  party: readonly PartyLevelSubject[],
  capLevel: number,
  rule: LevelCapRule,
): readonly LevelCapViolation[] {
  if (rule.kind === "none") return [];
  const activeParty = party.filter((mon) => !mon.isEgg);
  if (activeParty.length === 0) return [];

  switch (rule.kind) {
    case "flat": {
      const limit = Math.max(1, capLevel + rule.offset);
      const violations: LevelCapViolation[] = [];
      for (const mon of activeParty) {
        if (mon.level > limit) {
          violations.push({
            instanceKey: mon.instanceKey,
            displayName: mon.displayName,
            level: mon.level,
            maxAllowedLevel: limit,
            reason: `${mon.displayName} (Lv ${mon.level}) exceeds Lv ${limit} cap`,
          });
        }
      }
      return violations;
    }
    case "ace_plus_rest": {
      const aceLimit = Math.max(1, capLevel + rule.aceOffset);
      const restLimit = Math.max(1, Math.min(aceLimit, capLevel + rule.restOffset));
      const violationsByKey = new Map<string, LevelCapViolation>();

      // Candidates in (restLimit, aceLimit] compete for the limited ace slot(s); highest levels claim slots first.
      const aceCandidates: { readonly mon: PartyLevelSubject; readonly index: number }[] = [];
      for (let i = 0; i < activeParty.length; i++) {
        const mon = activeParty[i];
        if (!mon) continue;
        if (mon.level > aceLimit) {
          violationsByKey.set(mon.instanceKey, {
            instanceKey: mon.instanceKey,
            displayName: mon.displayName,
            level: mon.level,
            maxAllowedLevel: aceLimit,
            reason: `${mon.displayName} (Lv ${mon.level}) exceeds max cap Lv ${aceLimit}`,
          });
        } else if (mon.level > restLimit) {
          aceCandidates.push({ mon, index: i });
        }
      }

      if (aceCandidates.length > rule.aceCount) {
        aceCandidates.sort((a, b) => b.mon.level - a.mon.level || a.index - b.index);
        for (const extra of aceCandidates.slice(rule.aceCount)) {
          violationsByKey.set(extra.mon.instanceKey, {
            instanceKey: extra.mon.instanceKey,
            displayName: extra.mon.displayName,
            level: extra.mon.level,
            maxAllowedLevel: restLimit,
            reason: `${extra.mon.displayName} (Lv ${extra.mon.level}) exceeds rest cap Lv ${restLimit} (only ${rule.aceCount} allowed above Lv ${restLimit})`,
          });
        }
      }

      const ordered: LevelCapViolation[] = [];
      for (const mon of activeParty) {
        const violation = violationsByKey.get(mon.instanceKey);
        if (violation) ordered.push(violation);
      }
      return ordered;
    }
    default:
      return [];
  }
}

export function resolveLiveLevelCapView(params: {
  readonly milestones: readonly BossMilestoneDefinition[];
  readonly progress: LiveBossProgress | null;
  readonly override: LevelCapOverride | null;
  readonly rule: LevelCapRule;
  readonly ruleSource: "local" | "room";
  readonly party: readonly DecodedPartyPokemon[];
  readonly inBattle: boolean;
  readonly battleTrainerIds?: readonly number[] | null;
  readonly battleEntryLevels?: ReadonlyMap<string, number> | null;
}): LiveLevelCapView {
  const {
    milestones,
    progress,
    override,
    rule,
    ruleSource,
    party,
    inBattle,
    battleTrainerIds = null,
    battleEntryLevels = null,
  } = params;

  const choices: LevelCapMilestoneChoice[] = milestones.map((m) => ({
    id: m.id,
    label: m.label,
    kind: m.kind,
    aceLevel: m.aceLevel,
    defeated: progress !== null ? isBossMilestoneDefeated(m, progress) : false,
    ...(m.optional ? { optional: true } : {}),
  }));

  let highestDefeatedAceLevel = 0;
  let firstUndefeated: LevelCapMilestoneChoice | null = null;
  for (const choice of choices) {
    if (choice.defeated) {
      if (choice.aceLevel > highestDefeatedAceLevel) {
        highestDefeatedAceLevel = choice.aceLevel;
      }
    } else if (firstUndefeated === null && !choice.optional) {
      firstUndefeated = choice;
    }
  }

  let source: "auto" | "override" = "auto";
  let effectiveOverride: LevelCapOverride | null = override;
  let milestoneId: string | null = null;
  let milestoneLabel: string | null = null;
  let milestoneKind: BossMilestoneKind | null = null;
  let capLevel: number | null = null;
  let rawMilestoneAceLevel: number | null = null;
  let clampedFromPriorBoss = false;
  let allMilestonesCleared = false;

  if (override?.kind === "custom") {
    source = "override";
    milestoneLabel = "Custom Cap";
    capLevel = override.capLevel;
  } else if (override?.kind === "milestone") {
    const matched = choices.find((c) => c.id === override.milestoneId) ?? null;
    // Once a selected boss is defeated, automatically resume progression instead of pinning the beaten cap.
    if (matched && !matched.defeated) {
      source = "override";
      milestoneId = matched.id;
      milestoneLabel = matched.label;
      milestoneKind = matched.kind;
      rawMilestoneAceLevel = matched.aceLevel;
      capLevel = matched.aceLevel;
    } else {
      effectiveOverride = null;
    }
  }

  if (source === "auto" && progress !== null) {
    if (firstUndefeated) {
      milestoneId = firstUndefeated.id;
      milestoneLabel = firstUndefeated.label;
      milestoneKind = firstUndefeated.kind;
      rawMilestoneAceLevel = firstUndefeated.aceLevel;
      // Never lower the cap below an already-defeated boss (e.g. Platinum Celestic Cyrus Lv 36 after Wake Lv 37).
      if (highestDefeatedAceLevel > firstUndefeated.aceLevel) {
        capLevel = highestDefeatedAceLevel;
        clampedFromPriorBoss = true;
      } else {
        capLevel = firstUndefeated.aceLevel;
      }
    } else if (choices.some((c) => !c.optional)) {
      allMilestonesCleared = true;
    }
  }

  const active = rule.kind !== "none" && capLevel !== null;

  let isBossBattle = false;
  if (inBattle && battleTrainerIds && battleTrainerIds.length > 0) {
    const bossTrainerIds = new Set<number>();
    for (const m of milestones) {
      if (m.trainerIds) {
        for (const id of m.trainerIds) bossTrainerIds.add(id);
      }
    }
    isBossBattle = battleTrainerIds.some((id) => bossTrainerIds.has(id));
  }

  let violations: readonly LevelCapViolation[] = [];
  let inBattleGraceActive = false;

  if (active && capLevel !== null) {
    if (isBossBattle && battleEntryLevels) {
      const effectiveParty: PartyLevelSubject[] = party.map((mon) => {
        const entryLevel = battleEntryLevels.get(mon.instanceKey);
        return entryLevel !== undefined && entryLevel < mon.level
          ? { ...mon, level: entryLevel }
          : mon;
      });
      violations = evaluatePartyLevelCap(effectiveParty, capLevel, rule);
      if (violations.length === 0) {
        const liveViolations = evaluatePartyLevelCap(party, capLevel, rule);
        inBattleGraceActive = liveViolations.length > 0;
      }
    } else {
      violations = evaluatePartyLevelCap(party, capLevel, rule);
    }
  }

  return {
    rule,
    ruleLabel: formatLevelCapRuleLabel(rule),
    ruleSummary: formatLevelCapRuleSummary(rule, capLevel),
    ruleSource,
    active,
    source,
    override: effectiveOverride,
    milestoneId,
    milestoneLabel,
    milestoneKind,
    capLevel,
    rawMilestoneAceLevel,
    clampedFromPriorBoss,
    inBattleGraceActive,
    allMilestonesCleared,
    violations,
    milestones: choices,
  };
}
