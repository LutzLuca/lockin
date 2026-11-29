import {
  LEVEL_CAP_RULE_ADJUSTED_HARDCORE,
  LEVEL_CAP_RULE_OFF,
  formatLevelCapRuleLabel,
  levelCapRulesEqual,
  type LevelCapRule,
} from "@lockin/domain";

export interface LevelCapPresetOption {
  readonly id: string;
  readonly label: string;
  readonly rule: LevelCapRule;
}

export const LEVEL_CAP_PRESETS: readonly LevelCapPresetOption[] = [
  {
    id: "adjusted_hardcore",
    label: "Adjusted Hardcore (1 at cap, rest −2)",
    rule: LEVEL_CAP_RULE_ADJUSTED_HARDCORE,
  },
  {
    id: "off",
    label: "Off",
    rule: LEVEL_CAP_RULE_OFF,
  },
];

export function matchLevelCapPresetId(rule: LevelCapRule | undefined): string {
  const effective = rule ?? LEVEL_CAP_RULE_OFF;
  const matched = LEVEL_CAP_PRESETS.find((p) => levelCapRulesEqual(p.rule, effective));
  return matched ? matched.id : "__custom__";
}

export function resolveLevelCapPresetRule(presetId: string): LevelCapRule | null {
  return LEVEL_CAP_PRESETS.find((p) => p.id === presetId)?.rule ?? null;
}

export function formatCustomLevelCapOption(rule: LevelCapRule | undefined): string {
  return formatLevelCapRuleLabel(rule ?? LEVEL_CAP_RULE_OFF);
}
