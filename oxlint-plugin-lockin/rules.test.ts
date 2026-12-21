import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const REPO_ROOT = resolve(import.meta.dirname, "..");
const PLUGIN_ENTRY = resolve(import.meta.dirname, "index.ts").replaceAll("\\", "/");
const OXLINT_JS = resolve(REPO_ROOT, "node_modules", "oxlint", "bin", "oxlint");

interface LintDiagnostic {
  readonly code: string;
  readonly filename: string;
  readonly message: string;
}

interface RuleFixtureCase {
  readonly ruleName: string;
  readonly description: string;
  readonly ext: ".ts" | ".tsx";
  readonly badCode: string;
  readonly expectedBadCount: number;
  readonly goodCode: string;
}

const RULE_CASES: readonly RuleFixtureCase[] = [
  {
    ruleName: "no-typographic-dash-copy",
    description: "flags em-dashes and en-dashes in JSX, strings, and templates",
    ext: ".tsx",
    badCode: [
      "export const A = <span>Hello \u2014 world</span>;",
      'export const B = "Level 1\u2013100";',
      "export const C = `Room \u2014 ${1}`;",
      "export const D = <span>0\u201331</span>;",
    ].join("\n"),
    expectedBadCount: 4,
    goodCode: [
      "// em-dash \u2014 and en-dash \u2013 in comments are allowed",
      "export const A = <span>Gym 1 \u00b7 Roark (0-31)</span>;",
      'export const B = "Ready - waiting";',
    ].join("\n"),
  },
  {
    ruleName: "no-continuous-animations",
    description: "flags animate-pulse/spin/bounce/ping in JSX className",
    ext: ".tsx",
    badCode: [
      'export const A = <span className="h-2 w-2 animate-pulse rounded-full" />;',
      "export const B = <div className={`icon ${'animate-spin'}`} />;",
    ].join("\n"),
    expectedBadCount: 2,
    goodCode: 'export const A = <span className="h-2 w-2 transition-colors rounded-full" />;',
  },
  {
    ruleName: "no-sync-setstate-in-effect",
    description: "flags direct setState in effect body but allows nested callbacks",
    ext: ".tsx",
    badCode: `
      import { useEffect, useState } from "react";
      export function Demo({ value }: { value: number }) {
        const [, setCount] = useState(0);
        useEffect(() => {
          setCount(value);
        }, [value]);
        return null;
      }
    `,
    expectedBadCount: 1,
    goodCode: `
      import { useEffect, useState } from "react";
      export function Demo() {
        const [, setCount] = useState(0);
        useEffect(() => {
          const onKey = () => setCount((c) => c + 1);
          window.addEventListener("keydown", onKey);
          const timer = setTimeout(() => setCount(1), 500);
          return () => {
            window.removeEventListener("keydown", onKey);
            clearTimeout(timer);
          };
        }, []);
        return null;
      }
    `,
  },
  {
    ruleName: "no-section-banner-comments",
    description: "flags ASCII separator banners but allows normal comments",
    ext: ".ts",
    badCode: ["// --- Helpers ---", "/* ====== State ====== */", "export const x = 1;"].join("\n"),
    expectedBadCount: 2,
    goodCode: [
      "// Keep party slots aligned with battle order.",
      "/** Decodes a saved Gen 4 party slot. */",
      "export const x = 1;",
    ].join("\n"),
  },
  {
    ruleName: "require-disable-reason",
    description: "flags unreasoned oxlint-disable and @ts-expect-error comments",
    ext: ".ts",
    badCode: [
      "// oxlint-disable-next-line no-console",
      "// @ts-expect-error",
      "export const x = 1;",
    ].join("\n"),
    expectedBadCount: 2,
    goodCode: [
      "// oxlint-disable-next-line no-console -- CLI startup banner",
      "// @ts-expect-error intentional invalid payload for schema test",
      "export const x = 1;",
    ].join("\n"),
  },
  {
    ruleName: "no-inline-schema-codec",
    description: "flags Schema.decode* inside functions but allows module-level codecs",
    ext: ".ts",
    badCode: `
      declare const Schema: { decodeUnknownSync: (s: unknown) => (u: unknown) => unknown };
      export function parseRow(schema: unknown, raw: unknown) {
        return Schema.decodeUnknownSync(schema)(raw);
      }
    `,
    expectedBadCount: 1,
    goodCode: `
      declare const Schema: { decodeUnknownSync: (s: unknown) => (u: unknown) => unknown };
      const decodeRow = Schema.decodeUnknownSync({});
      export function parseRow(raw: unknown) {
        return decodeRow(raw);
      }
    `,
  },
  {
    ruleName: "no-hookless-use-prefix",
    description: "flags non-hook functions starting with use*",
    ext: ".ts",
    badCode: `
      export function useFormattedName(name: string) {
        return name.trim();
      }
    `,
    expectedBadCount: 1,
    goodCode: `
      import { useMemo } from "react";
      export function useFormattedName(name: string) {
        return useMemo(() => name.trim(), [name]);
      }
    `,
  },
  {
    ruleName: "no-effect-promise",
    description: "flags Effect.promise but allows Effect.tryPromise",
    ext: ".ts",
    badCode: `
      declare const Effect: { promise: (fn: () => Promise<number>) => unknown };
      export const x = Effect.promise(() => Promise.resolve(1));
    `,
    expectedBadCount: 1,
    goodCode: `
      declare const Effect: { tryPromise: (opts: unknown) => unknown };
      export const x = Effect.tryPromise({ try: () => Promise.resolve(1), catch: () => "err" });
    `,
  },
  {
    ruleName: "no-throw-in-effect-gen",
    description: "flags direct throw/try-catch in Effect.gen but allows nested callbacks",
    ext: ".ts",
    badCode: `
      declare const Effect: { gen: (fn: () => Generator<unknown, unknown, unknown>) => unknown };
      export const a = Effect.gen(function* () {
        if (Math.random() > 0.5) throw new Error("boom");
        try {
          yield 1;
        } catch {
          return 0;
        }
        return 1;
      });
    `,
    expectedBadCount: 2,
    goodCode: `
      declare const Effect: { gen: (fn: () => Generator<unknown, unknown, unknown>) => unknown };
      export const a = Effect.gen(function* () {
        const helper = () => {
          try {
            if (Math.random() > 0.5) throw new Error("nested");
          } catch {
            return 0;
          }
          return 1;
        };
        try {
          yield 1;
          return helper();
        } finally {
          void 0;
        }
      });
    `,
  },
  {
    ruleName: "no-effect-run-outside-boundary",
    description: "flags Effect.runPromise and Effect.runSync but allows Effect.succeed",
    ext: ".ts",
    badCode: `
      declare const Effect: {
        runPromise: (e: unknown) => Promise<unknown>;
        runSync: (e: unknown) => unknown;
      };
      export const a = Effect.runPromise(null);
      export const b = Effect.runSync(null);
    `,
    expectedBadCount: 2,
    goodCode: `
      declare const Effect: { succeed: (v: number) => unknown };
      export const a = Effect.succeed(1);
    `,
  },
];

function parseDiagnosticsJson(raw: string): readonly LintDiagnostic[] {
  const parsed: unknown = JSON.parse(raw);
  if (typeof parsed !== "object" || parsed === null || !("diagnostics" in parsed)) {
    throw new Error(`Unexpected oxlint JSON output: ${raw.slice(0, 300)}`);
  }
  const list = parsed.diagnostics;
  if (!Array.isArray(list)) {
    throw new Error(`Expected diagnostics array in oxlint output: ${raw.slice(0, 300)}`);
  }
  const results: LintDiagnostic[] = [];
  for (const rawItem of list) {
    const item: unknown = rawItem;
    if (typeof item !== "object" || item === null) continue;
    const code = "code" in item && typeof item.code === "string" ? item.code : "";
    const filename = "filename" in item && typeof item.filename === "string" ? item.filename : "";
    const message = "message" in item && typeof item.message === "string" ? item.message : "";
    results.push({
      code,
      filename: basename(filename.replaceAll("\\", "/")),
      message,
    });
  }
  return results;
}

describe("oxlint-plugin-lockin", () => {
  let tempDir = "";
  const diagnosticsByFile = new Map<string, LintDiagnostic[]>();
  const expectedFiles = new Set<string>();

  beforeAll(() => {
    tempDir = mkdtempSync(join(tmpdir(), "lockin-oxlint-batch-"));
    const configPath = join(tempDir, ".oxlintrc.json");
    const filePaths: string[] = [];
    const overrides: {
      readonly files: readonly string[];
      readonly rules: Readonly<Record<string, "error">>;
    }[] = [];

    for (const testCase of RULE_CASES) {
      const badFile = `${testCase.ruleName}.bad${testCase.ext}`;
      const goodFile = `${testCase.ruleName}.good${testCase.ext}`;
      expectedFiles.add(badFile);
      expectedFiles.add(goodFile);
      writeFileSync(join(tempDir, badFile), testCase.badCode, "utf8");
      writeFileSync(join(tempDir, goodFile), testCase.goodCode, "utf8");
      filePaths.push(join(tempDir, badFile), join(tempDir, goodFile));
      overrides.push({
        files: [badFile, goodFile],
        rules: { [`lockin/${testCase.ruleName}`]: "error" },
      });
    }

    writeFileSync(
      configPath,
      JSON.stringify({
        plugins: [],
        jsPlugins: [PLUGIN_ENTRY],
        rules: {},
        overrides,
      }),
      "utf8",
    );

    let stdout = "";
    try {
      stdout = execFileSync(
        process.execPath,
        [OXLINT_JS, "--config", configPath, "--format", "json", ...filePaths],
        { cwd: REPO_ROOT, encoding: "utf8" },
      );
    } catch (error) {
      if (typeof error === "object" && error !== null && "stdout" in error) {
        const out = error.stdout;
        const stderr = "stderr" in error && typeof error.stderr === "string" ? error.stderr : "";
        const status = "status" in error && typeof error.status === "number" ? error.status : null;
        if (typeof out !== "string" || out.trim().length === 0 || (status !== null && status > 1)) {
          throw new Error(
            `oxlint CLI failed (status=${String(status)}): ${stderr || String(out)}`,
            {
              cause: error,
            },
          );
        }
        stdout = out;
      } else {
        throw error;
      }
    }

    for (const diag of parseDiagnosticsJson(stdout)) {
      if (!expectedFiles.has(diag.filename)) {
        throw new Error(
          `Unexpected diagnostic on file "${diag.filename}": ${diag.code} ${diag.message}`,
        );
      }
      const list = diagnosticsByFile.get(diag.filename) ?? [];
      list.push(diag);
      diagnosticsByFile.set(diag.filename, list);
    }
  });

  afterAll(() => {
    if (tempDir) {
      rmSync(tempDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  });

  for (const testCase of RULE_CASES) {
    it(`${testCase.ruleName} ${testCase.description}`, () => {
      const badFile = `${testCase.ruleName}.bad${testCase.ext}`;
      const goodFile = `${testCase.ruleName}.good${testCase.ext}`;
      const bad = diagnosticsByFile.get(badFile) ?? [];
      const good = diagnosticsByFile.get(goodFile) ?? [];

      expect(bad).toHaveLength(testCase.expectedBadCount);
      for (const diag of bad) {
        expect(diag.code).toBe(`lockin(${testCase.ruleName})`);
      }
      expect(good).toEqual([]);
    });
  }
});
