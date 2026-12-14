import {
  DEFAULT_RANDOMIZER_SETTINGS,
  type RandomizerSettings,
  type RandomizerCategoryId,
} from "@lockin/domain";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { RANDOMIZER_CATEGORIES } from "./randomizer-copy.ts";
import { RandomizerSectionContent } from "./randomizer-sections.tsx";

function renderSection(
  category: RandomizerCategoryId,
  patch: Partial<RandomizerSettings> = {},
  readOnly = false,
  supportsAttackBasedTmCompat = true,
) {
  return renderToStaticMarkup(
    createElement(RandomizerSectionContent, {
      category,
      draft: { ...DEFAULT_RANDOMIZER_SETTINGS, ...patch },
      gameId: "platinum",
      supportsAttackBasedTmCompat,
      readOnly,
      onUpdate: () => undefined,
      onPatch: () => undefined,
    }),
  );
}

it("only shows applicable wild rules and the selected mode’s explanation", () => {
  const vanilla = renderSection("wild");
  expect(vanilla).not.toContain("Choose replacements");
  expect(vanilla).toContain("Set a minimum catch rate");
  const random = renderSection("wild", {
    wildPokemonMod: "random",
    wildPokemonRestrictionMod: "similar_strength",
  });
  expect(random).toContain("Per encounter slot");
  expect(random).toContain("Choose replacements");
  expect(random).toContain("Similar strength");
  expect(random).not.toContain("Once per game");
  expect(random).not.toContain("Balance rare encounters");
});

it("disables all controls when reviewing a host’s settings", () => {
  for (const { id } of RANDOMIZER_CATEGORIES) {
    const markup = renderSection(
      id,
      {
        limitPokemon: true,
        startersMod: "custom",
        trainersMod: "random",
        wildPokemonMod: "area_mapping",
        wildLevelsModified: true,
        additionalRegularTrainerPokemon: 1,
      },
      true,
    );
    const controls = markup.match(/<(?:button|input|select)\b[^>]*>/g) ?? [];
    expect(controls.length, id).toBeGreaterThan(0);
    for (const control of controls) expect(control, id).toContain('disabled=""');
  }
});

it("renders Lockin attack-based TM compatibility mode with HM and sanity toggles and accurate availability hints", () => {
  const active = renderSection("moves_tms", {
    tmsMod: "random",
    tmsHmsCompatibilityMod: "vanilla_by_move",
    fullHMCompat: true,
  });
  expect(active).toContain("By move learnset (Lockin)");
  expect(active).toContain("Allow every HM");
  expect(active).toContain("Match level-up moves");
  expect(active).not.toContain("Keep TM compatibility on evolution");

  const unsupportedRom = renderSection(
    "moves_tms",
    {
      tmsMod: "random",
      tmsHmsCompatibilityMod: "vanilla_by_move",
    },
    false,
    false,
  );
  expect(unsupportedRom).toContain("Not supported for this ROM build.");

  const nonRandomTm = renderSection("moves_tms", {
    tmsMod: "unchanged",
    tmsHmsCompatibilityMod: "vanilla_by_move",
  });
  expect(nonRandomTm).toContain("Set TM moves to Random to use attack-based compatibility.");
});
