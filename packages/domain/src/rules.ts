import { Schema } from "effect";

export const NonEmptyStringSchema = Schema.String.check(Schema.isMinLength(1));

export const LevelCapRuleSchema = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("none"),
  }),
  Schema.Struct({
    kind: Schema.Literal("flat"),
    offset: Schema.Int.check(Schema.isGreaterThanOrEqualTo(-20), Schema.isLessThanOrEqualTo(20)),
  }),
  Schema.Struct({
    kind: Schema.Literal("ace_plus_rest"),
    aceCount: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1), Schema.isLessThanOrEqualTo(6)),
    aceOffset: Schema.Int.check(Schema.isGreaterThanOrEqualTo(-20), Schema.isLessThanOrEqualTo(20)),
    restOffset: Schema.Int.check(
      Schema.isGreaterThanOrEqualTo(-20),
      Schema.isLessThanOrEqualTo(20),
    ),
  }),
]);
export type LevelCapRule = Schema.Schema.Type<typeof LevelCapRuleSchema>;

export const LEVEL_CAP_RULE_OFF: LevelCapRule = { kind: "none" };
export const LEVEL_CAP_RULE_ADJUSTED_HARDCORE: LevelCapRule = {
  kind: "ace_plus_rest",
  aceCount: 1,
  aceOffset: 0,
  restOffset: -2,
};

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

export const DupesModeSchema = Schema.Literals(["off", "family", "branch"]);
export type DupesMode = Schema.Schema.Type<typeof DupesModeSchema>;

export const ShinyClauseSchema = Schema.Literals(["off", "route_alternative", "joker"]);
export type ShinyClause = Schema.Schema.Type<typeof ShinyClauseSchema>;

export const LevelCapScopeSchema = Schema.Literals(["all_major", "gyms_and_league"]);
export type LevelCapScope = Schema.Schema.Type<typeof LevelCapScopeSchema>;

export const InBattleItemsRuleSchema = Schema.Literals(["none", "mirror_opponent", "unlimited"]);
export type InBattleItemsRule = Schema.Schema.Type<typeof InBattleItemsRuleSchema>;

export const RuleApplyModeSchema = Schema.Literals(["retroactive", "from_now"]);
export type RuleApplyMode = Schema.Schema.Type<typeof RuleApplyModeSchema>;

export const RunRulesSchema = Schema.Struct({
  dupesMode: DupesModeSchema,
  sharedDupesClause: Schema.Boolean,
  maxEncounterAttempts: Schema.NullOr(
    Schema.Int.check(Schema.isGreaterThanOrEqualTo(1), Schema.isLessThanOrEqualTo(99)),
  ),
  failedEncounterExcludesSpecies: Schema.Boolean,
  exemptSpecialFromDupes: Schema.Boolean,
  maxFossils: Schema.NullOr(
    Schema.Int.check(Schema.isGreaterThanOrEqualTo(0), Schema.isLessThanOrEqualTo(20)),
  ),
  shinyClause: ShinyClauseSchema,
  levelCapRule: LevelCapRuleSchema,
  levelCapScope: LevelCapScopeSchema,
  battleStyleSet: Schema.Boolean,
  inBattleItems: InBattleItemsRuleSchema,
  eliteFourOutOfBattleItemCap: Schema.NullOr(
    Schema.Int.check(Schema.isGreaterThanOrEqualTo(0), Schema.isLessThanOrEqualTo(99)),
  ),
  maxLegendariesInParty: Schema.NullOr(
    Schema.Int.check(Schema.isGreaterThanOrEqualTo(0), Schema.isLessThanOrEqualTo(6)),
  ),
  primaryTypeClause: Schema.Boolean,
  starterRareCandies: Schema.Boolean,
});
export type RunRules = Schema.Schema.Type<typeof RunRulesSchema>;

export const DEFAULT_RUN_RULES: RunRules = {
  dupesMode: "family",
  sharedDupesClause: true,
  maxEncounterAttempts: 3,
  failedEncounterExcludesSpecies: true,
  exemptSpecialFromDupes: true,
  maxFossils: 1,
  shinyClause: "joker",
  levelCapRule: LEVEL_CAP_RULE_ADJUSTED_HARDCORE,
  levelCapScope: "all_major",
  battleStyleSet: true,
  inBattleItems: "mirror_opponent",
  eliteFourOutOfBattleItemCap: 15,
  maxLegendariesInParty: null,
  primaryTypeClause: false,
  starterRareCandies: false,
};

export function formatRunRulesSummaryParts(
  r: RunRules,
  options?: { readonly includeSoulLink?: boolean },
): readonly string[] {
  const includeSoulLink = options?.includeSoulLink ?? true;
  const parts: string[] = [];

  if (r.dupesMode === "off") {
    parts.push("No Dupes");
  } else {
    const modeLabel = r.dupesMode === "branch" ? "Branch Dupes" : "Family Dupes";
    const attemptsLabel = r.maxEncounterAttempts === null ? "∞" : `${r.maxEncounterAttempts}×`;
    parts.push(`${modeLabel} (${attemptsLabel})`);
  }

  if (r.levelCapRule.kind !== "none") {
    const scopeSuffix = r.levelCapScope === "gyms_and_league" ? " (Gyms)" : "";
    parts.push(`Cap: ${formatLevelCapRuleLabel(r.levelCapRule)}${scopeSuffix}`);
  } else {
    parts.push("No Cap");
  }

  if (r.battleStyleSet) parts.push("Set");

  if (r.inBattleItems === "mirror_opponent") {
    parts.push("Mirror Items");
  } else if (r.inBattleItems === "none") {
    parts.push("No Battle Items");
  }

  if (r.eliteFourOutOfBattleItemCap !== null) {
    parts.push(`E4: ${r.eliteFourOutOfBattleItemCap} items`);
  }

  if (r.maxLegendariesInParty !== null) {
    parts.push(
      r.maxLegendariesInParty === 0 ? "No Legendaries" : `Max ${r.maxLegendariesInParty} Legi`,
    );
  }

  if (r.shinyClause === "joker") {
    parts.push("Shiny Joker");
  } else if (r.shinyClause === "route_alternative") {
    parts.push("Shiny Alt");
  }

  if (includeSoulLink && r.primaryTypeClause) {
    parts.push("Type Clause");
  }

  if (r.starterRareCandies) {
    parts.push("999× Candies");
  }

  return parts;
}

export const RulePresetRecordSchema = Schema.Struct({
  id: NonEmptyStringSchema,
  name: NonEmptyStringSchema.check(Schema.isMaxLength(80)),
  rules: RunRulesSchema,
  createdAtMs: Schema.Finite,
  updatedAtMs: Schema.Finite,
});
export type RulePresetRecord = Schema.Schema.Type<typeof RulePresetRecordSchema>;

export const SaveRulePresetInputSchema = Schema.Struct({
  id: Schema.optionalKey(NonEmptyStringSchema),
  name: NonEmptyStringSchema.check(Schema.isMaxLength(80)),
  rules: RunRulesSchema,
});
export type SaveRulePresetInput = Schema.Schema.Type<typeof SaveRulePresetInputSchema>;

export const DeleteRulePresetInputSchema = Schema.Struct({
  id: NonEmptyStringSchema,
});
export type DeleteRulePresetInput = Schema.Schema.Type<typeof DeleteRulePresetInputSchema>;

export const UpdateChallengeRulesInputSchema = Schema.Struct({
  challengeId: NonEmptyStringSchema,
  rules: RunRulesSchema,
  applyMode: RuleApplyModeSchema,
  attemptId: Schema.optionalKey(Schema.NullOr(NonEmptyStringSchema)),
});
export type UpdateChallengeRulesInput = Schema.Schema.Type<typeof UpdateChallengeRulesInputSchema>;
