import {
  DEFAULT_RUN_RULES,
  type RuleApplyMode,
  type RulePresetRecord,
  type RunRules,
  type SaveRulePresetInput,
} from "@lockin/domain";
import { useState } from "react";
import { ModeSelect } from "../../components/settings/setting-controls.tsx";
import { SettingsCategories } from "../../components/settings/settings-categories.tsx";
import { SettingsDialog } from "../../components/settings/settings-dialog.tsx";
import {
  RULE_CATEGORIES,
  RuleSection,
  modifiedRuleCategories,
  rulesEqual,
} from "./rule-sections.tsx";

function asPreset({ id, name, rules }: RulePresetRecord) {
  return { id, name, settings: rules };
}

export function RulesModal({
  title,
  mode,
  initialRules,
  initialPresetId = "",
  readOnly = false,
  staleNotice = null,
  onReloadFromRoom,
  presets,
  showApplyMode = false,
  busy = false,
  onSavePreset,
  onDeletePreset,
  onApply,
  onClose,
}: {
  readonly title: string;
  readonly mode: "solo" | "soul_link";
  readonly initialRules: RunRules;
  readonly initialPresetId?: string;
  readonly readOnly?: boolean;
  readonly staleNotice?: string | null;
  readonly onReloadFromRoom?: (() => void) | undefined;
  readonly presets: readonly RulePresetRecord[];
  readonly showApplyMode?: boolean;
  readonly busy?: boolean;
  readonly onSavePreset: (input: SaveRulePresetInput) => Promise<RulePresetRecord | null>;
  readonly onDeletePreset: (id: string) => Promise<boolean>;
  readonly onApply: (
    rules: RunRules,
    applyMode: RuleApplyMode,
    presetId: string | null,
  ) => Promise<void> | void;
  readonly onClose: () => void;
}) {
  const [draft, setDraft] = useState(initialRules);
  const [applyMode, setApplyMode] = useState<RuleApplyMode>("retroactive");
  const rules = readOnly ? initialRules : draft;

  return (
    <SettingsDialog
      title={title}
      settings={rules}
      onLoad={setDraft}
      defaults={DEFAULT_RUN_RULES}
      defaultLabel="Default rules"
      selectionLabel={rulesEqual(rules, DEFAULT_RUN_RULES) ? "Default rules" : "Custom rules"}
      equal={rulesEqual}
      initialPresetId={initialPresetId}
      presets={presets.map(asPreset)}
      busy={busy}
      readOnly={readOnly}
      staleNotice={staleNotice}
      onReloadFromRoom={onReloadFromRoom}
      onSavePreset={async ({ settings, ...meta }) => {
        const saved = await onSavePreset({ ...meta, rules: settings });
        return saved && asPreset(saved);
      }}
      onDeletePreset={onDeletePreset}
      applyLabel="Apply rules"
      onApply={({ profileId }) => onApply(rules, applyMode, profileId)}
      onClose={onClose}
      renderFooter={(disabled) =>
        showApplyMode && (
          <div className="mr-auto min-w-0 flex-1 pr-5">
            <ModeSelect<RuleApplyMode>
              name="Apply changes"
              value={applyMode}
              onChange={setApplyMode}
              readOnly={disabled}
              options={[
                ["retroactive", "Whole run", "Re-evaluate earlier encounters with these rules."],
                ["from_now", "From now on", "Keep earlier encounters under their original rules."],
              ]}
            />
          </div>
        )
      }
    >
      {(disabled) => (
        <SettingsCategories
          categories={RULE_CATEGORIES}
          modified={modifiedRuleCategories(rules, mode)}
        >
          {(category) => (
            <RuleSection
              category={category}
              rules={rules}
              mode={mode}
              disabled={disabled}
              onUpdate={(key, value) => setDraft((prev) => ({ ...prev, [key]: value }))}
            />
          )}
        </SettingsCategories>
      )}
    </SettingsDialog>
  );
}
