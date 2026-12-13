import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { createPreviewApi } from "../../dev/preview-bridge.ts";
import { TrackerPanel } from "./tracker-panel.tsx";

describe("TrackerPanel", () => {
  it("normalizes ALL-CAPS ROM species names in route failure reasons and caught entries", async () => {
    const api = createPreviewApi("live-overworld");
    const baseView = await api.getActiveTrackerView();
    if (!baseView) throw new Error("Missing tracker fixture");
    const firstMon = baseView.pokemon[0];
    if (!firstMon) throw new Error("Missing tracked pokemon fixture");

    const view = {
      ...baseView,
      pokemon: [
        {
          ...firstMon,
          pokemonId: "mon-staralili",
          obtainedSpeciesId: 396,
          obtainedSpeciesName: "STARALILI",
          currentSpeciesId: 396,
          currentSpeciesName: "STARALILI",
          nickname: "STARALILI",
          displayName: "STARALILI",
          areaKey: "cpud:loc:201",
          areaName: "ROUTE 201",
        },
      ],
      areaSlots: [
        {
          slotKey: "cpud:loc:201:wild",
          areaKey: "cpud:loc:201",
          areaName: "ROUTE 201",
          encounterKind: "wild" as const,
          status: "caught" as const,
          primaryPokemonId: "mon-staralili",
          alternativePokemonIds: [],
          extraPokemonIds: [],
          failedEncounter: null,
          rerolls: [],
          overridden: false,
          overrideReason: null,
          firstSeenAtMs: 1_000,
          updatedAtMs: 1_000,
        },
        {
          slotKey: "cpud:loc:204:wild",
          areaKey: "cpud:loc:204",
          areaName: "Route 204",
          encounterKind: "wild" as const,
          status: "failed" as const,
          primaryPokemonId: null,
          alternativePokemonIds: [],
          extraPokemonIds: [],
          failedEncounter: {
            eventId: "ev-1",
            speciesId: 325,
            speciesName: "SPOINK",
            familyRootId: 325,
            level: 6,
            isShiny: false,
            outcome: "win" as const,
            atMs: 2_000,
          },
          rerolls: [],
          overridden: false,
          overrideReason: null,
          firstSeenAtMs: 2_000,
          updatedAtMs: 2_000,
        },
        {
          slotKey: "cpud:loc:203:wild",
          areaKey: "cpud:loc:203",
          areaName: "Route 203",
          encounterKind: "wild" as const,
          status: "failed" as const,
          primaryPokemonId: null,
          alternativePokemonIds: [],
          extraPokemonIds: [],
          failedEncounter: {
            eventId: "ev-2",
            speciesId: 408,
            speciesName: "KOKNODON",
            familyRootId: 408,
            level: 7,
            isShiny: false,
            outcome: "fled" as const,
            atMs: 3_000,
          },
          rerolls: [],
          overridden: false,
          overrideReason: null,
          firstSeenAtMs: 3_000,
          updatedAtMs: 3_000,
        },
      ],
    };

    const html = renderToStaticMarkup(
      createElement(TrackerPanel, {
        title: "Journal",
        view,
        busy: false,
        onCorrect: async () => undefined,
      }),
    );

    expect(html).toContain("Route 201");
    expect(html).toContain("Staralili");
    expect(html).toContain("Defeated Spoink");
    expect(html).toContain("Fled from Koknodon");
    expect(html).not.toContain("SPOINK");
    expect(html).not.toContain("KOKNODON");
    expect(html).not.toContain("STARALILI");
  });
});
