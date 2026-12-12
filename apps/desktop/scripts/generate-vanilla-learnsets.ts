#!/usr/bin/env node
import { rename, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { Data, Effect, Schema } from "effect";
import { PLATINUM_ALT_FORM_PERSONAL_INDEX } from "../src/main/gen4/platinum-profile.ts";
import { propagatePreEvolutionLearnsets } from "../src/main/tm-compat-core.ts";

// Generates reproducible, generation-wide vanilla learnset datasets for Lockin's
// attack-based TM compatibility post-patcher from PokeAPI/Veekun CSVs.
//
// Usage:
//   node apps/desktop/scripts/generate-vanilla-learnsets.ts
//   node apps/desktop/scripts/generate-vanilla-learnsets.ts --ref=master

const PINNED_POKEAPI_COMMIT = "8ad646541e6b13fd4a51734ea7444bfd4da224be";

class FetchCsvError extends Data.TaggedError("FetchCsvError")<{
  readonly fileName: string;
  readonly message: string;
  readonly cause?: unknown;
}> {}

class CsvParseError extends Data.TaggedError("CsvParseError")<{
  readonly fileName: string;
  readonly row: number;
  readonly message: string;
  readonly cause?: unknown;
}> {}

class LearnsetValidationError extends Data.TaggedError("LearnsetValidationError")<{
  readonly generation: number;
  readonly message: string;
}> {}

class FileWriteError extends Data.TaggedError("FileWriteError")<{
  readonly filePath: string;
  readonly message: string;
  readonly cause?: unknown;
}> {}

const MoveLearnMethodSchema = Schema.Literals([
  "level-up",
  "egg",
  "tutor",
  "machine",
  "stadium-surfing-pikachu",
  "light-ball-egg",
  "colosseum-purification",
  "xd-shadow",
  "xd-purification",
  "form-change",
  "zygarde-cube",
  "train",
  "reminder",
]);
type MoveLearnMethod = Schema.Schema.Type<typeof MoveLearnMethodSchema>;

const INCLUDED_LEARN_METHODS: ReadonlySet<MoveLearnMethod> = new Set([
  "level-up",
  "egg",
  "tutor",
  "machine",
  "light-ball-egg",
  "form-change",
]);

const MainlineVersionGroupSchema = Schema.Literals([
  "ruby-sapphire",
  "emerald",
  "firered-leafgreen",
  "diamond-pearl",
  "platinum",
  "heartgold-soulsilver",
  "black-white",
  "black-2-white-2",
]);
type MainlineVersionGroup = Schema.Schema.Type<typeof MainlineVersionGroupSchema>;

const NonEmptyString = Schema.String.check(Schema.isMinLength(1));

const PosIntFromString = Schema.NumberFromString.check(
  Schema.isInt(),
  Schema.isGreaterThanOrEqualTo(1),
);

const NonNegIntFromString = Schema.NumberFromString.check(
  Schema.isInt(),
  Schema.isGreaterThanOrEqualTo(0),
);

const OptionalPosIntFromString = Schema.Union([Schema.Literal(""), PosIntFromString]);

const MoveMethodRowSchema = Schema.Struct({
  id: PosIntFromString,
  identifier: MoveLearnMethodSchema,
});

const VersionGroupRowSchema = Schema.Struct({
  id: PosIntFromString,
  identifier: NonEmptyString,
  generation_id: PosIntFromString,
});

const PokemonRowSchema = Schema.Struct({
  id: PosIntFromString,
  identifier: NonEmptyString,
  species_id: PosIntFromString,
});

const PokemonSpeciesRowSchema = Schema.Struct({
  id: PosIntFromString,
  identifier: NonEmptyString,
  evolves_from_species_id: OptionalPosIntFromString,
});

const PokemonMoveRowSchema = Schema.Struct({
  pokemon_id: PosIntFromString,
  version_group_id: PosIntFromString,
  move_id: PosIntFromString,
  pokemon_move_method_id: PosIntFromString,
  level: NonNegIntFromString,
});

const decodeMoveMethodRow = Schema.decodeUnknownSync(MoveMethodRowSchema);
const decodeVersionGroupRow = Schema.decodeUnknownSync(VersionGroupRowSchema);
const decodePokemonRow = Schema.decodeUnknownSync(PokemonRowSchema);
const decodePokemonSpeciesRow = Schema.decodeUnknownSync(PokemonSpeciesRowSchema);
const decodePokemonMoveRow = Schema.decodeUnknownSync(PokemonMoveRowSchema);

interface AltFormTargetSpec {
  readonly pokemonIdentifier: string;
  readonly personalIndex: number;
}

interface ShedinjaEvolutionRule {
  readonly sourcePokemon: string;
  readonly targetPokemon: string;
  readonly minLevel: number;
}

interface GenerationSpec {
  readonly generation: number;
  readonly exportName: string;
  readonly outputPath: string;
  readonly versionGroups: readonly MainlineVersionGroup[];
  readonly maxSpeciesId: number;
  readonly maxMoveId: number;
  readonly universalTmSpecies: readonly string[];
  readonly mergeFormsIntoBaseSpecies: readonly string[];
  readonly altForms: readonly AltFormTargetSpec[];
  readonly shedinjaEvolutionRule: ShedinjaEvolutionRule | null;
}

function requirePlatinumAltIndex(key: string): number {
  const index = PLATINUM_ALT_FORM_PERSONAL_INDEX[key];
  if (index === undefined) {
    throw new Error(`Missing Platinum alternate form index for key "${key}".`);
  }
  return index;
}

const GENERATIONS: readonly GenerationSpec[] = [
  {
    generation: 3,
    exportName: "GEN3_VANILLA_LEARNSETS",
    outputPath: "apps/desktop/src/main/gen3/vanilla-learnsets.ts",
    versionGroups: ["ruby-sapphire", "emerald", "firered-leafgreen"],
    maxSpeciesId: 386,
    maxMoveId: 354,
    universalTmSpecies: ["mew"],
    mergeFormsIntoBaseSpecies: ["deoxys-attack", "deoxys-defense", "deoxys-speed"],
    altForms: [],
    shedinjaEvolutionRule: {
      sourcePokemon: "ninjask",
      targetPokemon: "shedinja",
      minLevel: 20,
    },
  },
  {
    generation: 4,
    exportName: "GEN4_VANILLA_LEARNSETS",
    outputPath: "apps/desktop/src/main/gen4/vanilla-learnsets.ts",
    versionGroups: ["diamond-pearl", "platinum", "heartgold-soulsilver"],
    maxSpeciesId: 493,
    maxMoveId: 467,
    universalTmSpecies: ["mew"],
    mergeFormsIntoBaseSpecies: [],
    altForms: [
      { pokemonIdentifier: "deoxys-attack", personalIndex: requirePlatinumAltIndex("386:1") },
      { pokemonIdentifier: "deoxys-defense", personalIndex: requirePlatinumAltIndex("386:2") },
      { pokemonIdentifier: "deoxys-speed", personalIndex: requirePlatinumAltIndex("386:3") },
      { pokemonIdentifier: "wormadam-sandy", personalIndex: requirePlatinumAltIndex("413:1") },
      { pokemonIdentifier: "wormadam-trash", personalIndex: requirePlatinumAltIndex("413:2") },
      { pokemonIdentifier: "giratina-origin", personalIndex: requirePlatinumAltIndex("487:1") },
      { pokemonIdentifier: "shaymin-sky", personalIndex: requirePlatinumAltIndex("492:1") },
      { pokemonIdentifier: "rotom-heat", personalIndex: requirePlatinumAltIndex("479:1") },
      { pokemonIdentifier: "rotom-wash", personalIndex: requirePlatinumAltIndex("479:2") },
      { pokemonIdentifier: "rotom-frost", personalIndex: requirePlatinumAltIndex("479:3") },
      { pokemonIdentifier: "rotom-fan", personalIndex: requirePlatinumAltIndex("479:4") },
      { pokemonIdentifier: "rotom-mow", personalIndex: requirePlatinumAltIndex("479:5") },
    ],
    shedinjaEvolutionRule: {
      sourcePokemon: "ninjask",
      targetPokemon: "shedinja",
      minLevel: 20,
    },
  },
  {
    generation: 5,
    exportName: "GEN5_VANILLA_LEARNSETS",
    outputPath: "apps/desktop/src/main/gen5/vanilla-learnsets.ts",
    versionGroups: ["black-white", "black-2-white-2"],
    maxSpeciesId: 649,
    maxMoveId: 559,
    universalTmSpecies: ["mew"],
    mergeFormsIntoBaseSpecies: [],
    // Black 2 personal records 650..684 are reserved for non-roster entries.
    altForms: [
      { pokemonIdentifier: "deoxys-attack", personalIndex: 685 },
      { pokemonIdentifier: "deoxys-defense", personalIndex: 686 },
      { pokemonIdentifier: "deoxys-speed", personalIndex: 687 },
      { pokemonIdentifier: "wormadam-sandy", personalIndex: 688 },
      { pokemonIdentifier: "wormadam-trash", personalIndex: 689 },
      { pokemonIdentifier: "shaymin-sky", personalIndex: 690 },
      { pokemonIdentifier: "giratina-origin", personalIndex: 691 },
      { pokemonIdentifier: "rotom-heat", personalIndex: 692 },
      { pokemonIdentifier: "rotom-wash", personalIndex: 693 },
      { pokemonIdentifier: "rotom-frost", personalIndex: 694 },
      { pokemonIdentifier: "rotom-fan", personalIndex: 695 },
      { pokemonIdentifier: "rotom-mow", personalIndex: 696 },
      { pokemonIdentifier: "castform-sunny", personalIndex: 697 },
      { pokemonIdentifier: "castform-rainy", personalIndex: 698 },
      { pokemonIdentifier: "castform-snowy", personalIndex: 699 },
      { pokemonIdentifier: "basculin-blue-striped", personalIndex: 700 },
      { pokemonIdentifier: "darmanitan-zen", personalIndex: 701 },
      { pokemonIdentifier: "meloetta-pirouette", personalIndex: 702 },
      { pokemonIdentifier: "kyurem-white", personalIndex: 703 },
      { pokemonIdentifier: "kyurem-black", personalIndex: 704 },
      { pokemonIdentifier: "keldeo-resolute", personalIndex: 705 },
      { pokemonIdentifier: "tornadus-therian", personalIndex: 706 },
      { pokemonIdentifier: "thundurus-therian", personalIndex: 707 },
      { pokemonIdentifier: "landorus-therian", personalIndex: 708 },
    ],
    shedinjaEvolutionRule: null,
  },
];

// RFC-4180 CSV parser preserving exact 1-based CSV row numbers for diagnostics.
function parseRfc4180Csv(
  fileName: string,
  text: string,
): Effect.Effect<
  readonly { readonly rowNumber: number; readonly record: Record<string, string> }[],
  CsvParseError
> {
  return Effect.try({
    try: () => {
      const rows: { readonly rowNumber: number; readonly fields: string[] }[] = [];
      let fields: string[] = [];
      let field = "";
      let inQuotes = false;
      let rowNumber = 1;
      let rowStartLine = 1;

      const pushRow = () => {
        fields.push(field);
        field = "";
        if (fields.length > 1 || (fields[0]?.length ?? 0) > 0) {
          rows.push({ rowNumber: rowStartLine, fields });
        }
        fields = [];
      };

      for (let i = 0; i < text.length; i++) {
        const ch = text[i] ?? "";
        if (inQuotes) {
          if (ch === '"') {
            if (text[i + 1] === '"') {
              field += '"';
              i++;
            } else {
              inQuotes = false;
            }
          } else {
            if (ch === "\n") rowNumber++;
            field += ch;
          }
          continue;
        }

        if (ch === '"' && field.length === 0) {
          inQuotes = true;
        } else if (ch === ",") {
          fields.push(field);
          field = "";
        } else if (ch === "\r") {
          if (text[i + 1] === "\n") i++;
          pushRow();
          rowNumber++;
          rowStartLine = rowNumber;
        } else if (ch === "\n") {
          pushRow();
          rowNumber++;
          rowStartLine = rowNumber;
        } else {
          field += ch;
        }
      }

      if (inQuotes) {
        throw new Error(`Unterminated quoted field starting at line ${rowStartLine}.`);
      }
      if (field.length > 0 || fields.length > 0) {
        pushRow();
      }

      const headerRow = rows[0];
      if (!headerRow || headerRow.fields.length === 0) {
        throw new Error("CSV file is missing a header row.");
      }
      const header = headerRow.fields.map((col, idx) =>
        idx === 0 ? col.replace(/^\uFEFF/, "").trim() : col.trim(),
      );

      return rows.slice(1).map(({ rowNumber: line, fields: values }) => {
        if (values.length < header.length) {
          throw new Error(
            `Row ${line} has ${values.length} column(s), expected at least ${header.length}.`,
          );
        }
        const record: Record<string, string> = {};
        for (let i = 0; i < header.length; i++) {
          const col = header[i];
          if (col) {
            record[col] = values[i] ?? "";
          }
        }
        return { rowNumber: line, record };
      });
    },
    catch: (cause) =>
      new CsvParseError({
        fileName,
        row: 1,
        message: cause instanceof Error ? cause.message : String(cause),
        cause,
      }),
  });
}

function fetchDecodedCsv<T>(
  baseUrl: string,
  fileName: string,
  decodeRow: (raw: Record<string, string>) => T,
): Effect.Effect<readonly T[], FetchCsvError | CsvParseError> {
  return Effect.gen(function* () {
    const url = `${baseUrl}/${fileName}`;
    const text = yield* Effect.tryPromise({
      try: async () => {
        const response = await fetch(url);
        if (!response.ok) {
          throw new Error(`HTTP ${response.status} ${response.statusText}`);
        }
        return response.text();
      },
      catch: (cause) =>
        new FetchCsvError({
          fileName,
          message: `Failed to fetch ${url}: ${cause instanceof Error ? cause.message : String(cause)}`,
          cause,
        }),
    });

    const parsedRows = yield* parseRfc4180Csv(fileName, text);
    const decoded: T[] = [];
    for (const { rowNumber, record } of parsedRows) {
      const row = yield* Effect.try({
        try: () => decodeRow(record),
        catch: (cause) =>
          new CsvParseError({
            fileName,
            row: rowNumber,
            message: `Invalid CSV row ${rowNumber} in ${fileName}: ${cause instanceof Error ? cause.message : String(cause)}`,
            cause,
          }),
      });
      decoded.push(row);
    }
    return decoded;
  });
}

interface PokeApiCatalog {
  readonly methodById: ReadonlyMap<number, MoveLearnMethod>;
  readonly versionGroupIdByName: ReadonlyMap<string, number>;
  readonly pokemonByIdentifier: ReadonlyMap<
    string,
    { readonly id: number; readonly speciesId: number }
  >;
  readonly speciesRows: readonly Schema.Schema.Type<typeof PokemonSpeciesRowSchema>[];
  readonly moveRows: readonly Schema.Schema.Type<typeof PokemonMoveRowSchema>[];
}

function buildValidatedGenerationDataset(
  gen: GenerationSpec,
  catalog: PokeApiCatalog,
): Effect.Effect<
  {
    readonly universalTmSpeciesIds: readonly number[];
    readonly learnsets: ReadonlyMap<number, ReadonlySet<number>>;
  },
  LearnsetValidationError
> {
  return Effect.gen(function* () {
    const versionGroupIds = new Set<number>();
    for (const vgName of gen.versionGroups) {
      const vgId = catalog.versionGroupIdByName.get(vgName);
      if (vgId === undefined) {
        return yield* Effect.fail(
          new LearnsetValidationError({
            generation: gen.generation,
            message: `Unknown PokeAPI version group "${vgName}".`,
          }),
        );
      }
      versionGroupIds.add(vgId);
    }

    const resolvePokemon = (
      identifier: string,
    ): Effect.Effect<
      { readonly id: number; readonly speciesId: number },
      LearnsetValidationError
    > => {
      const found = catalog.pokemonByIdentifier.get(identifier);
      if (!found) {
        return Effect.fail(
          new LearnsetValidationError({
            generation: gen.generation,
            message: `Unknown PokeAPI pokemon identifier "${identifier}".`,
          }),
        );
      }
      return Effect.succeed(found);
    };

    const universalTmSpeciesIds: number[] = [];
    for (const identifier of gen.universalTmSpecies) {
      const mon = yield* resolvePokemon(identifier);
      universalTmSpeciesIds.push(mon.speciesId);
    }

    const mergePokemonIntoBase = new Map<number, number>();
    for (const identifier of gen.mergeFormsIntoBaseSpecies) {
      const mon = yield* resolvePokemon(identifier);
      mergePokemonIntoBase.set(mon.id, mon.speciesId);
    }

    const altFormTargetByPokemonId = new Map<
      number,
      { readonly personalIndex: number; readonly baseSpeciesId: number }
    >();
    for (const alt of gen.altForms) {
      const mon = yield* resolvePokemon(alt.pokemonIdentifier);
      altFormTargetByPokemonId.set(mon.id, {
        personalIndex: alt.personalIndex,
        baseSpeciesId: mon.speciesId,
      });
    }

    let shedinjaSourcePokemonId: number | null = null;
    let shedinjaTargetSpeciesId: number | null = null;
    if (gen.shedinjaEvolutionRule) {
      const source = yield* resolvePokemon(gen.shedinjaEvolutionRule.sourcePokemon);
      const target = yield* resolvePokemon(gen.shedinjaEvolutionRule.targetPokemon);
      shedinjaSourcePokemonId = source.id;
      shedinjaTargetSpeciesId = target.speciesId;
    }

    const baseMovesByIndex = new Map<number, Set<number>>();
    for (let speciesId = 1; speciesId <= gen.maxSpeciesId; speciesId++) {
      baseMovesByIndex.set(speciesId, new Set<number>());
    }
    for (const alt of gen.altForms) {
      baseMovesByIndex.set(alt.personalIndex, new Set<number>());
    }

    const shedinjaEvoLevelMoves = new Set<number>();

    for (const row of catalog.moveRows) {
      if (!versionGroupIds.has(row.version_group_id)) continue;

      const method = catalog.methodById.get(row.pokemon_move_method_id);
      if (!method) {
        return yield* Effect.fail(
          new LearnsetValidationError({
            generation: gen.generation,
            message: `Unknown move learn method ID ${row.pokemon_move_method_id} for pokemon #${row.pokemon_id}.`,
          }),
        );
      }
      if (!INCLUDED_LEARN_METHODS.has(method)) continue;

      if (row.move_id > gen.maxMoveId) {
        return yield* Effect.fail(
          new LearnsetValidationError({
            generation: gen.generation,
            message: `Move ID ${row.move_id} exceeds Gen ${gen.generation} max move ID ${gen.maxMoveId}.`,
          }),
        );
      }

      if (
        gen.shedinjaEvolutionRule !== null &&
        shedinjaSourcePokemonId !== null &&
        row.pokemon_id === shedinjaSourcePokemonId &&
        method === "level-up" &&
        row.level >= gen.shedinjaEvolutionRule.minLevel
      ) {
        shedinjaEvoLevelMoves.add(row.move_id);
      }

      let targetIndex: number | null = null;
      if (row.pokemon_id >= 1 && row.pokemon_id <= gen.maxSpeciesId) {
        targetIndex = row.pokemon_id;
      } else {
        const mergedBase = mergePokemonIntoBase.get(row.pokemon_id);
        if (mergedBase !== undefined) {
          targetIndex = mergedBase;
        } else {
          const altTarget = altFormTargetByPokemonId.get(row.pokemon_id);
          if (altTarget !== undefined) {
            targetIndex = altTarget.personalIndex;
          }
        }
      }

      if (targetIndex !== null) {
        baseMovesByIndex.get(targetIndex)?.add(row.move_id);
      }
    }

    if (shedinjaTargetSpeciesId !== null) {
      const shedinjaMoves = baseMovesByIndex.get(shedinjaTargetSpeciesId);
      if (shedinjaMoves) {
        for (const moveId of shedinjaEvoLevelMoves) {
          shedinjaMoves.add(moveId);
        }
      }
    }

    const preEvoByIndex = new Map<number, number>();
    for (const row of catalog.speciesRows) {
      if (
        row.id >= 1 &&
        row.id <= gen.maxSpeciesId &&
        typeof row.evolves_from_species_id === "number" &&
        row.evolves_from_species_id >= 1 &&
        row.evolves_from_species_id <= gen.maxSpeciesId
      ) {
        preEvoByIndex.set(row.id, row.evolves_from_species_id);
      }
    }
    for (const altTarget of altFormTargetByPokemonId.values()) {
      const basePreEvo = preEvoByIndex.get(altTarget.baseSpeciesId);
      if (basePreEvo !== undefined) {
        preEvoByIndex.set(altTarget.personalIndex, basePreEvo);
      }
    }

    const learnsets = propagatePreEvolutionLearnsets(baseMovesByIndex, preEvoByIndex);

    for (const index of baseMovesByIndex.keys()) {
      const moves = learnsets.get(index);
      if (!moves || moves.size === 0) {
        return yield* Effect.fail(
          new LearnsetValidationError({
            generation: gen.generation,
            message: `Empty learnset computed for Gen ${gen.generation} index #${index}.`,
          }),
        );
      }
    }

    return { universalTmSpeciesIds, learnsets };
  });
}

function formatModule(
  gen: GenerationSpec,
  gitRef: string,
  universalTmSpeciesIds: readonly number[],
  learnsets: ReadonlyMap<number, ReadonlySet<number>>,
): string {
  const sortedIndices = [...learnsets.keys()].toSorted((a, b) => a - b);
  const lines = [
    `// Generated by apps/desktop/scripts/generate-vanilla-learnsets.ts from PokeAPI ref ${gitRef}.`,
    `// Generation ${gen.generation} mainline learnsets (${gen.versionGroups.join(", ")}): level-up, TM/HM, tutor, egg, Light Ball egg, form-change, pre-evolution inheritance.`,
    `import type { VanillaLearnsetTable } from "../tm-compat-core.ts";`,
    "",
    `export const ${gen.exportName}: VanillaLearnsetTable = {`,
    `  generation: ${gen.generation},`,
    `  maxSpeciesId: ${gen.maxSpeciesId},`,
    `  maxMoveId: ${gen.maxMoveId},`,
    `  universalTmSpecies: [${universalTmSpeciesIds.join(", ")}],`,
    `  learnsetsByIndex: {`,
  ];

  for (const index of sortedIndices) {
    const moves = [...(learnsets.get(index) ?? [])].toSorted((a, b) => a - b);
    lines.push(`    ${index}: "${moves.join(",")}",`);
  }

  lines.push("  },", "};", "");
  return lines.join("\n");
}

function writeFileAtomically(
  filePath: string,
  content: string,
): Effect.Effect<void, FileWriteError> {
  const tmpPath = `${filePath}.tmp`;
  return Effect.tryPromise({
    try: async () => {
      try {
        await writeFile(tmpPath, content, "utf8");
        await rename(tmpPath, filePath);
      } catch (err) {
        await rm(tmpPath, { force: true }).catch(() => undefined);
        throw err;
      }
    },
    catch: (cause) =>
      new FileWriteError({
        filePath,
        message: `Failed writing ${filePath}: ${cause instanceof Error ? cause.message : String(cause)}`,
        cause,
      }),
  });
}

function resolveGitRef(argv: readonly string[]): string {
  for (const arg of argv) {
    if (arg.startsWith("--ref=")) {
      const value = arg.slice("--ref=".length).trim();
      if (value.length > 0) return value;
    }
  }
  return PINNED_POKEAPI_COMMIT;
}

const program = Effect.gen(function* () {
  const gitRef = resolveGitRef(process.argv.slice(2));
  const baseUrl = `https://raw.githubusercontent.com/PokeAPI/pokeapi/${gitRef}/data/v2/csv`;

  const [methodRows, versionGroupRows, pokemonRows, speciesRows, moveRows] = yield* Effect.all(
    [
      fetchDecodedCsv(baseUrl, "pokemon_move_methods.csv", decodeMoveMethodRow),
      fetchDecodedCsv(baseUrl, "version_groups.csv", decodeVersionGroupRow),
      fetchDecodedCsv(baseUrl, "pokemon.csv", decodePokemonRow),
      fetchDecodedCsv(baseUrl, "pokemon_species.csv", decodePokemonSpeciesRow),
      fetchDecodedCsv(baseUrl, "pokemon_moves.csv", decodePokemonMoveRow),
    ],
    { concurrency: "unbounded" },
  );

  const catalog: PokeApiCatalog = {
    methodById: new Map(methodRows.map((row) => [row.id, row.identifier])),
    versionGroupIdByName: new Map(versionGroupRows.map((row) => [row.identifier, row.id])),
    pokemonByIdentifier: new Map(
      pokemonRows.map((row) => [row.identifier, { id: row.id, speciesId: row.species_id }]),
    ),
    speciesRows,
    moveRows,
  };

  // Build and validate EVERY generation before touching any output file on disk.
  const outputs = yield* Effect.forEach(GENERATIONS, (gen) =>
    buildValidatedGenerationDataset(gen, catalog).pipe(
      Effect.map(({ universalTmSpeciesIds, learnsets }) => ({
        outputPath: resolve(process.cwd(), gen.outputPath),
        displayPath: gen.outputPath,
        entryCount: learnsets.size,
        maxMoveId: gen.maxMoveId,
        content: formatModule(gen, gitRef, universalTmSpeciesIds, learnsets),
      })),
    ),
  );

  yield* Effect.forEach(
    outputs,
    (output) =>
      writeFileAtomically(output.outputPath, output.content).pipe(
        Effect.tap(() =>
          Effect.sync(() => {
            process.stdout.write(
              `Generated ${output.displayPath} (${output.entryCount} entries, maxMoveId=${output.maxMoveId})\n`,
            );
          }),
        ),
      ),
    { concurrency: "unbounded" },
  );
});

await Effect.runPromise(program);
