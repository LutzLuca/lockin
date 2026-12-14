#!/usr/bin/env node
import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";

// Generates reproducible, generation-wide vanilla learnset datasets for Lockin's
// attack-based TM compatibility post-patcher from pinned PokeAPI/Veekun CSVs.
//
// Included methods (matching PokeWiki Gen 3 / Gen 4 learnset tables):
//   1  = level-up
//   2  = egg
//   3  = tutor (regional, Battle Frontier, shard, HGSS, Draco Meteor, starter ultimates)
//   4  = machine (TMs & HMs)
//   6  = light-ball-egg (Volt Tackle)
//   10 = form-change (Rotom appliance signature moves)
//
// Usage:
//   node apps/desktop/scripts/generate-vanilla-learnsets.ts

const POKEAPI_COMMIT = "8ad646541e6b13fd4a51734ea7444bfd4da224be";
const POKEAPI_BASE = `https://raw.githubusercontent.com/PokeAPI/pokeapi/${POKEAPI_COMMIT}/data/v2/csv`;
const ALLOWED_MOVE_METHODS = new Set<number>([1, 2, 3, 4, 6, 10]);

interface AltFormSpec {
  readonly pokemonId: number;
  readonly index: number;
  readonly baseSpeciesId: number;
}

interface GenerationSpec {
  readonly generation: number;
  readonly exportName: string;
  readonly outputPath: string;
  readonly versionGroups: ReadonlySet<number>;
  readonly maxSpeciesId: number;
  readonly maxMoveId: number;
  readonly universalTmSpecies: readonly number[];
  readonly mergePokemonIntoIndex: Readonly<Record<number, number>>;
  readonly altForms: readonly AltFormSpec[];
  readonly shedinjaNinjaskMinLevel: number | null;
}

const GENERATIONS: readonly GenerationSpec[] = [
  {
    generation: 3,
    exportName: "GEN3_VANILLA_LEARNSETS",
    outputPath: "apps/desktop/src/main/gen3/vanilla-learnsets.ts",
    versionGroups: new Set([5, 6, 7]),
    maxSpeciesId: 386,
    maxMoveId: 354,
    universalTmSpecies: [151],
    mergePokemonIntoIndex: {
      10001: 386,
      10002: 386,
      10003: 386,
    },
    altForms: [],
    shedinjaNinjaskMinLevel: 20,
  },
  {
    generation: 4,
    exportName: "GEN4_VANILLA_LEARNSETS",
    outputPath: "apps/desktop/src/main/gen4/vanilla-learnsets.ts",
    versionGroups: new Set([8, 9, 10]),
    maxSpeciesId: 493,
    maxMoveId: 467,
    universalTmSpecies: [151],
    mergePokemonIntoIndex: {},
    altForms: [
      { pokemonId: 10001, index: 496, baseSpeciesId: 386 },
      { pokemonId: 10002, index: 497, baseSpeciesId: 386 },
      { pokemonId: 10003, index: 498, baseSpeciesId: 386 },
      { pokemonId: 10004, index: 499, baseSpeciesId: 413 },
      { pokemonId: 10005, index: 500, baseSpeciesId: 413 },
      { pokemonId: 10007, index: 501, baseSpeciesId: 487 },
      { pokemonId: 10006, index: 502, baseSpeciesId: 492 },
      { pokemonId: 10008, index: 503, baseSpeciesId: 479 },
      { pokemonId: 10009, index: 504, baseSpeciesId: 479 },
      { pokemonId: 10010, index: 505, baseSpeciesId: 479 },
      { pokemonId: 10011, index: 506, baseSpeciesId: 479 },
      { pokemonId: 10012, index: 507, baseSpeciesId: 479 },
    ],
    shedinjaNinjaskMinLevel: 20,
  },
];

async function fetchCsvRows(fileName: string): Promise<readonly Record<string, string>[]> {
  const response = await fetch(`${POKEAPI_BASE}/${fileName}`);
  if (!response.ok) {
    throw new Error(`Failed to fetch ${fileName}: ${response.status} ${response.statusText}`);
  }
  const text = await response.text();
  const lines = text.trim().split(/\r?\n/);
  const header = (lines[0] ?? "").split(",");
  return lines.slice(1).map((line) => {
    const cells = line.split(",");
    const row: Record<string, string> = {};
    for (let i = 0; i < header.length; i++) {
      const col = header[i];
      if (col) {
        row[col] = cells[i] ?? "";
      }
    }
    return row;
  });
}

function buildGenerationLearnsets(
  gen: GenerationSpec,
  moveRows: readonly Record<string, string>[],
  speciesRows: readonly Record<string, string>[],
): Map<number, Set<number>> {
  const altFormByPokemonId = new Map<number, AltFormSpec>(
    gen.altForms.map((form) => [form.pokemonId, form]),
  );

  const baseMovesByIndex = new Map<number, Set<number>>();
  for (let speciesId = 1; speciesId <= gen.maxSpeciesId; speciesId++) {
    baseMovesByIndex.set(speciesId, new Set<number>());
  }
  for (const form of gen.altForms) {
    baseMovesByIndex.set(form.index, new Set<number>());
  }

  const ninjaskEvoLevelMoves = new Set<number>();

  for (const row of moveRows) {
    const pokemonId = Number(row.pokemon_id);
    const versionGroupId = Number(row.version_group_id);
    const moveId = Number(row.move_id);
    const methodId = Number(row.pokemon_move_method_id);
    const level = Number(row.level);

    if (!gen.versionGroups.has(versionGroupId)) continue;
    if (!ALLOWED_MOVE_METHODS.has(methodId)) continue;
    if (!Number.isInteger(moveId) || moveId < 1 || moveId > gen.maxMoveId) continue;

    if (
      gen.shedinjaNinjaskMinLevel !== null &&
      pokemonId === 291 &&
      methodId === 1 &&
      level >= gen.shedinjaNinjaskMinLevel
    ) {
      ninjaskEvoLevelMoves.add(moveId);
    }

    let targetIndex: number | null = null;
    if (pokemonId >= 1 && pokemonId <= gen.maxSpeciesId) {
      targetIndex = pokemonId;
    } else if (pokemonId in gen.mergePokemonIntoIndex) {
      targetIndex = gen.mergePokemonIntoIndex[pokemonId] ?? null;
    } else {
      const alt = altFormByPokemonId.get(pokemonId);
      if (alt) targetIndex = alt.index;
    }

    if (targetIndex !== null) {
      baseMovesByIndex.get(targetIndex)?.add(moveId);
    }
  }

  const shedinjaSet = baseMovesByIndex.get(292);
  if (shedinjaSet) {
    for (const moveId of ninjaskEvoLevelMoves) {
      shedinjaSet.add(moveId);
    }
  }

  const preEvoByIndex = new Map<number, number>();
  for (const row of speciesRows) {
    const speciesId = Number(row.id);
    const preEvo = Number(row.evolves_from_species_id);
    if (
      Number.isInteger(speciesId) &&
      speciesId >= 1 &&
      speciesId <= gen.maxSpeciesId &&
      Number.isInteger(preEvo) &&
      preEvo >= 1 &&
      preEvo <= gen.maxSpeciesId
    ) {
      preEvoByIndex.set(speciesId, preEvo);
    }
  }
  for (const form of gen.altForms) {
    const basePreEvo = preEvoByIndex.get(form.baseSpeciesId);
    if (basePreEvo !== undefined) {
      preEvoByIndex.set(form.index, basePreEvo);
    }
  }

  const resolved = new Map<number, Set<number>>();
  const resolveIndex = (index: number, visiting: Set<number>): Set<number> => {
    const existing = resolved.get(index);
    if (existing) return existing;
    const moves = new Set<number>(baseMovesByIndex.get(index));
    const preEvo = preEvoByIndex.get(index);
    if (preEvo !== undefined && preEvo !== index && !visiting.has(preEvo)) {
      visiting.add(index);
      const inherited = resolveIndex(preEvo, visiting);
      visiting.delete(index);
      for (const moveId of inherited) {
        moves.add(moveId);
      }
    }
    resolved.set(index, moves);
    return moves;
  };

  for (const index of baseMovesByIndex.keys()) {
    resolveIndex(index, new Set<number>());
  }

  return resolved;
}

function formatModule(
  gen: GenerationSpec,
  learnsets: ReadonlyMap<number, ReadonlySet<number>>,
): string {
  const sortedIndices = [...learnsets.keys()].toSorted((a, b) => a - b);
  const lines = [
    `// Generated by apps/desktop/scripts/generate-vanilla-learnsets.ts from PokeAPI commit ${POKEAPI_COMMIT}.`,
    `// Generation ${gen.generation} mainline learnsets (level-up, TM/HM, tutor, egg, Light Ball egg, form-change, pre-evolution inheritance).`,
    `import type { VanillaLearnsetTable } from "../tm-compat-core.ts";`,
    "",
    `export const ${gen.exportName}: VanillaLearnsetTable = {`,
    `  generation: ${gen.generation},`,
    `  maxSpeciesId: ${gen.maxSpeciesId},`,
    `  maxMoveId: ${gen.maxMoveId},`,
    `  universalTmSpecies: [${gen.universalTmSpecies.join(", ")}],`,
    `  learnsetsByIndex: {`,
  ];

  for (const index of sortedIndices) {
    const moves = [...(learnsets.get(index) ?? [])].toSorted((a, b) => a - b);
    lines.push(`    ${index}: "${moves.join(",")}",`);
  }

  lines.push("  },", "};", "");
  return lines.join("\n");
}

async function main(): Promise<void> {
  const [moveRows, speciesRows] = await Promise.all([
    fetchCsvRows("pokemon_moves.csv"),
    fetchCsvRows("pokemon_species.csv"),
  ]);

  await Promise.all(
    GENERATIONS.map(async (gen) => {
      const learnsets = buildGenerationLearnsets(gen, moveRows, speciesRows);
      const content = formatModule(gen, learnsets);
      const outFile = resolve(process.cwd(), gen.outputPath);
      await writeFile(outFile, content, "utf8");
      process.stdout.write(
        `Generated ${gen.outputPath} (${learnsets.size} entries, maxMoveId=${gen.maxMoveId})\n`,
      );
    }),
  );
}

await main();
