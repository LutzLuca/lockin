import { DEFAULT_RUN_RULES, type RunRules } from "@lockin/domain";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import type * as DialogModule from "../../components/ui/dialog.tsx";
import { RuleSection, modifiedRuleCategories, type RULE_CATEGORIES } from "./rule-sections.tsx";
import { RulesModal } from "./rules-modal.tsx";

// Render the dialog inline because the server renderer has no portal target.
vi.mock("../../components/ui/dialog.tsx", async (importOriginal) => ({
  ...(await importOriginal<typeof DialogModule>()),
  DialogContent: ({ children }: { children: ReactNode }) => children,
}));

function section(
  category: (typeof RULE_CATEGORIES)[number]["id"],
  patch: Partial<RunRules> = {},
  mode: "solo" | "soul_link" = "solo",
) {
  return renderToStaticMarkup(
    createElement(RuleSection, {
      category,
      rules: { ...DEFAULT_RUN_RULES, ...patch },
      mode,
      disabled: false,
      onUpdate: () => undefined,
    }),
  );
}

it("only shows applicable encounter and party rules", () => {
  expect(section("encounters")).not.toContain("Share duplicates across players");
  expect(section("team")).not.toContain("Unique primary types");
  expect(section("team", {}, "soul_link")).toContain("Unique primary types");
  expect(section("encounters", {}, "soul_link")).toContain("Share duplicates across players");
  const off = section("encounters", { dupesMode: "off" }, "soul_link");
  expect(off).not.toContain("Attempts per route");
  expect(off).not.toContain("Share duplicates across players");
  expect(off).toContain("Shiny clause");
  expect(off).toContain("Fossils per run");
});

it("keeps a zero limit distinct from unlimited and respects the encounter minimum", () => {
  const banned = section("team", { maxLegendariesInParty: 0 });
  expect(banned).toContain('value="0"');
  expect(banned).not.toContain("Unlimited");
  expect(section("team")).toContain("Unlimited");
  expect(section("encounters")).toMatch(/aria-label="Attempts per route"[^>]+min="1"[^>]+max="99"/);
});

it("preserves custom level caps and hides milestones when caps are off", () => {
  const custom = section("battles", { levelCapRule: { kind: "flat", offset: -3 } });
  expect(custom).toContain("Hardcore (-3)");
  expect(custom).toContain("Milestones");
  expect(section("battles", { levelCapRule: { kind: "none" } })).not.toContain("Milestones");
});

it("marks only categories changed for the current challenge mode", () => {
  const rules = {
    ...DEFAULT_RUN_RULES,
    primaryTypeClause: true,
    sharedDupesClause: false,
    levelCapRule: { ...DEFAULT_RUN_RULES.levelCapRule },
  };
  expect(modifiedRuleCategories(rules, "solo")).toEqual({
    encounters: false,
    team: false,
    battles: false,
  });
  expect(modifiedRuleCategories(rules, "soul_link")).toEqual({
    encounters: true,
    team: true,
    battles: false,
  });
});

function dialog(showApplyMode: boolean, readOnly = false, staleNotice: string | null = null) {
  return renderToStaticMarkup(
    createElement(RulesModal, {
      title: "Rules",
      mode: "soul_link",
      initialRules: DEFAULT_RUN_RULES,
      initialPresetId: "saved",
      presets: [
        { id: "saved", name: "Duo", rules: DEFAULT_RUN_RULES, createdAtMs: 1, updatedAtMs: 1 },
      ],
      showApplyMode,
      staleNotice,
      onReloadFromRoom: () => undefined,
      readOnly,
      onSavePreset: async () => null,
      onDeletePreset: async () => false,
      onApply: () => undefined,
      onClose: () => undefined,
    }),
  );
}

it("shows the selected preset and offers scope only for active runs", () => {
  expect(dialog(false)).toContain("Duo");
  expect(dialog(false)).not.toContain("Whole run");
  expect(dialog(true)).toContain("Whole run");
  expect(dialog(true)).toContain("Apply rules");
});

it("lets lobby guests inspect rules without preset or apply actions", () => {
  const markup = dialog(false, true);
  expect(markup).toContain("Evolution family");
  expect(markup).not.toContain("Save preset");
  expect(markup).not.toContain("Apply rules");
  const controls =
    markup.match(/<(?:button|input)[^>]+(?:role="(?:switch|combobox)"|type="number")[^>]*>/g) ?? [];
  expect(controls.length).toBeGreaterThan(0);
  for (const control of controls) {
    expect(control).toContain('disabled=""');
  }
});

it("blocks applying a stale lobby draft and offers to reload", () => {
  const markup = dialog(false, false, "The lobby changed.");
  expect(markup).toContain("The lobby changed.");
  expect(markup).toContain("Reload Latest");
  expect(markup).toMatch(/<button[^>]+disabled=""[^>]*>Apply rules<\/button>/);
});
