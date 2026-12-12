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
) {
  return renderToStaticMarkup(
    createElement(RandomizerSectionContent, {
      category,
      draft: { ...DEFAULT_RANDOMIZER_SETTINGS, ...patch },
      gameId: "platinum",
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
