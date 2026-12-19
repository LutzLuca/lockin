import {
  DEFAULT_RUN_RULES,
  RunRulesSchema,
  levelCapRulesEqual,
  type DupesMode,
  type InBattleItemsRule,
  type LevelCapScope,
  type RunRules,
  type ShinyClause,
} from "@lockin/domain";
import { Schema } from "effect";
import { Backpack, Swords, Trees } from "lucide-react";
import {
  ModeSelect,
  SettingSection,
  ToggleRow,
  ToggleStepperRow,
  type ModeOption,
} from "../../components/settings/setting-controls.tsx";
import type { SettingsCategory } from "../../components/settings/settings-categories.tsx";
import {
  formatCustomLevelCapOption,
  LEVEL_CAP_PRESETS,
  matchLevelCapPresetId,
  resolveLevelCapPresetRule,
} from "../../lib/level-cap-presets.ts";

type Category = "encounters" | "battles" | "team";
type Mode = "solo" | "soul_link";

export const RULE_CATEGORIES: readonly SettingsCategory<Category>[] = [
  {
    id: "encounters",
    label: "Encounters",
    icon: Trees,
    searchKeywords: [
      "dupes",
      "duplicates",
      "family",
      "branch",
      "rerolls",
      "attempts",
      "route",
      "shared",
      "failed",
      "static",
      "gift",
      "egg",
      "fossils",
      "shiny",
    ],
  },
  {
    id: "battles",
    label: "Battles",
    icon: Swords,
    searchKeywords: [
      "level cap",
      "milestones",
      "gyms",
      "bosses",
      "items",
      "healing",
      "battle style",
      "set",
      "elite four",
    ],
  },
  {
    id: "team",
    label: "Team & setup",
    icon: Backpack,
    searchKeywords: [
      "party",
      "legendary",
      "legendaries",
      "mythical",
      "primary type",
      "rare candies",
      "candy",
      "bag",
    ],
  },
];

export const rulesEqual = Schema.toEquivalence(RunRulesSchema);

export function modifiedRuleCategories(r: RunRules, mode: Mode): Record<Category, boolean> {
  const d = DEFAULT_RUN_RULES;
  return {
    encounters:
      r.dupesMode !== d.dupesMode ||
      r.maxEncounterAttempts !== d.maxEncounterAttempts ||
      r.failedEncounterExcludesSpecies !== d.failedEncounterExcludesSpecies ||
      r.exemptSpecialFromDupes !== d.exemptSpecialFromDupes ||
      (mode === "soul_link" && r.sharedDupesClause !== d.sharedDupesClause) ||
      r.shinyClause !== d.shinyClause ||
      r.maxFossils !== d.maxFossils,
    battles:
      !levelCapRulesEqual(r.levelCapRule, d.levelCapRule) ||
      r.levelCapScope !== d.levelCapScope ||
      r.inBattleItems !== d.inBattleItems ||
      r.battleStyleSet !== d.battleStyleSet ||
      r.eliteFourOutOfBattleItemCap !== d.eliteFourOutOfBattleItemCap,
    team:
      r.maxLegendariesInParty !== d.maxLegendariesInParty ||
      (mode === "soul_link" && r.primaryTypeClause !== d.primaryTypeClause) ||
      r.starterRareCandies !== d.starterRareCandies,
  };
}

export function RuleSection({
  category,
  rules,
  mode,
  disabled,
  onUpdate,
}: {
  readonly category: Category;
  readonly rules: RunRules;
  readonly mode: Mode;
  readonly disabled: boolean;
  readonly onUpdate: <K extends keyof RunRules>(key: K, value: RunRules[K]) => void;
}) {
  const linked = mode === "soul_link";

  if (category === "encounters") {
    return (
      <div className="space-y-5">
        <SettingSection title="Duplicate encounters">
          <ModeSelect<DupesMode>
            name="Dupes clause"
            value={rules.dupesMode}
            readOnly={disabled}
            onChange={(value) => onUpdate("dupesMode", value)}
            options={[
              [
                "family",
                "Evolution family",
                "Catching a Pokémon rules out its whole evolution family, including other branches.",
              ],
              [
                "branch",
                "Evolution branch",
                "After evolving Eevee into Vaporeon, you can catch another Eevee for a different evolution.",
              ],
              [
                "off",
                "Off",
                "Repeated species count as normal encounters. You don’t get a reroll.",
              ],
            ]}
          />
          {rules.dupesMode !== "off" && (
            <>
              {linked && (
                <ToggleRow
                  id="rule-shared-dupes"
                  label="Share duplicates across players"
                  description="When one player rules out a species, it counts as a duplicate for everyone."
                  checked={rules.sharedDupesClause}
                  disabled={disabled}
                  onCheckedChange={(v) => onUpdate("sharedDupesClause", v)}
                />
              )}
              <ToggleStepperRow
                id="rule-max-attempts"
                label="Attempts per route"
                description="Count the first encounter and all duplicate rerolls. The route closes when you run out of attempts."
                minActive={1}
                maxActive={99}
                initialValue={3}
                value={rules.maxEncounterAttempts}
                disabled={disabled}
                onChange={(v) => onUpdate("maxEncounterAttempts", v)}
              />
              <ToggleRow
                id="rule-failed-excludes"
                label="Count failed encounters"
                description="A Pokémon you knock out or fail to catch counts as a duplicate on later routes."
                checked={rules.failedEncounterExcludesSpecies}
                disabled={disabled}
                onCheckedChange={(v) => onUpdate("failedEncounterExcludesSpecies", v)}
              />
              <ToggleRow
                id="rule-exempt-special"
                label="Exempt special encounters"
                description="Allow duplicates for static encounters, gifts, eggs and revived fossils."
                checked={rules.exemptSpecialFromDupes}
                disabled={disabled}
                onCheckedChange={(v) => onUpdate("exemptSpecialFromDupes", v)}
              />
            </>
          )}
        </SettingSection>
        <SettingSection title="Shinies and fossils">
          <ModeSelect<ShinyClause>
            name="Shiny clause"
            value={rules.shinyClause}
            readOnly={disabled}
            onChange={(value) => onUpdate("shinyClause", value)}
            options={[
              [
                "joker",
                "Encounter joker",
                linked
                  ? "Catch a shiny without using the route. You can swap it into a living link."
                  : "Catch a shiny without using the route’s encounter, even if it’s a duplicate.",
              ],
              [
                "route_alternative",
                "Route alternative",
                "A shiny uses an open route’s encounter. On a closed route it becomes an alternative for that route.",
              ],
              ["off", "Off", "Apply the usual encounter and duplicate rules to shinies."],
            ]}
          />
          <ToggleStepperRow
            id="rule-max-fossils"
            label="Fossils per run"
            description="Warn when you claim more fossil Pokémon than allowed. Set zero to flag the first one."
            minActive={0}
            maxActive={20}
            initialValue={1}
            value={rules.maxFossils}
            disabled={disabled}
            onChange={(v) => onUpdate("maxFossils", v)}
          />
        </SettingSection>
      </div>
    );
  }

  if (category === "battles") {
    const selected = matchLevelCapPresetId(rules.levelCapRule);
    const caps: ModeOption<string>[] = LEVEL_CAP_PRESETS.map(({ id, label, description }) => [
      id,
      label,
      description,
    ]);
    if (selected === "__custom__")
      caps.unshift([selected, "Custom cap", formatCustomLevelCapOption(rules.levelCapRule)]);
    return (
      <div className="space-y-5">
        <SettingSection title="Level caps">
          <ModeSelect
            name="Level cap"
            value={selected}
            readOnly={disabled}
            options={caps}
            onChange={(id) => {
              const rule = resolveLevelCapPresetRule(id);
              if (rule) onUpdate("levelCapRule", rule);
            }}
          />
          {rules.levelCapRule.kind !== "none" && (
            <ModeSelect<LevelCapScope>
              name="Milestones"
              value={rules.levelCapScope}
              readOnly={disabled}
              onChange={(value) => onUpdate("levelCapScope", value)}
              options={[
                [
                  "all_major",
                  "All major fights",
                  "Include rivals and team bosses between gyms and League battles.",
                ],
                [
                  "gyms_and_league",
                  "Gyms and League",
                  "Skip intermediate caps for rivals and team bosses.",
                ],
              ]}
            />
          )}
        </SettingSection>
        <SettingSection title="Battle rules">
          <ToggleRow
            id="rule-battle-style"
            label="Use Set battle style"
            description="Automatically switch to Set in the overworld. You won’t get a free switch after knocking out an opponent."
            checked={rules.battleStyleSet}
            disabled={disabled}
            onCheckedChange={(v) => onUpdate("battleStyleSet", v)}
          />
          <ModeSelect<InBattleItemsRule>
            name="Items in trainer battles"
            value={rules.inBattleItems}
            readOnly={disabled}
            onChange={(value) => onUpdate("inBattleItems", value)}
            options={[
              [
                "mirror_opponent",
                "Mirror opponent",
                "Each item the opposing trainer uses lets you use one item in that battle.",
              ],
              ["none", "Banned", "Using any item in a trainer battle counts as a violation."],
              ["unlimited", "Unlimited", "Use as many items as you want in trainer battles."],
            ]}
          />
          <ToggleStepperRow
            id="rule-e4-healing"
            label="Elite Four healing items"
            description="Limit potions, status cures, Ethers and healing berries across the breaks between League battles."
            minActive={0}
            maxActive={99}
            initialValue={15}
            value={rules.eliteFourOutOfBattleItemCap}
            disabled={disabled}
            onChange={(v) => onUpdate("eliteFourOutOfBattleItemCap", v)}
          />
        </SettingSection>
      </div>
    );
  }
  return (
    <div className="space-y-5">
      <SettingSection title="Party limits">
        <ToggleStepperRow
          id="rule-legendaries"
          label="Legendaries and Mythicals"
          description="Limit how many can be in each active party at once. Set zero to ban them."
          minActive={0}
          maxActive={6}
          initialValue={2}
          value={rules.maxLegendariesInParty}
          disabled={disabled}
          onChange={(v) => onUpdate("maxLegendariesInParty", v)}
        />
        {linked && (
          <ToggleRow
            id="rule-primary-type"
            label="Unique primary types"
            description="Each primary type can appear only once across all players’ active parties."
            checked={rules.primaryTypeClause}
            disabled={disabled}
            onCheckedChange={(v) => onUpdate("primaryTypeClause", v)}
          />
        )}
      </SettingSection>
      <SettingSection title="Run setup">
        <ToggleRow
          id="rule-starter-candies"
          label="Starter Rare Candies"
          description="Once per run, top up the Bag to a full stack of Rare Candies when you enter the overworld."
          checked={rules.starterRareCandies}
          disabled={disabled}
          onCheckedChange={(v) => onUpdate("starterRareCandies", v)}
        />
      </SettingSection>
    </div>
  );
}
