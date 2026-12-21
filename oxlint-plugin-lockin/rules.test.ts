import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const REPO_ROOT = resolve(import.meta.dirname, "..");
const PLUGIN_ENTRY = resolve(import.meta.dirname, "index.ts").replaceAll("\\", "/");
const OXLINT_JS = resolve(REPO_ROOT, "node_modules", "oxlint", "bin", "oxlint");

const tempDirs: string[] = [];

afterAll(() => {
  for (const dir of tempDirs) {
    rmSync(dir, { recursive: true, force: true });
  }
});

interface LintDiagnostic {
  readonly code?: string;
  readonly message?: string;
}

function extractStdout(error: unknown): string {
  if (typeof error === "object" && error !== null && "stdout" in error) {
    const out = error.stdout;
    return typeof out === "string" ? out : "";
  }
  return "";
}

function parseDiagnostics(raw: string): readonly LintDiagnostic[] {
  const parsed: unknown = JSON.parse(raw);
  if (typeof parsed !== "object" || parsed === null || !("diagnostics" in parsed)) {
    return [];
  }
  const list = parsed.diagnostics;
  if (!Array.isArray(list)) return [];
  const results: LintDiagnostic[] = [];
  for (const rawItem of list) {
    const item: unknown = rawItem;
    if (typeof item === "object" && item !== null) {
      const code = "code" in item && typeof item.code === "string" ? item.code : undefined;
      const message =
        "message" in item && typeof item.message === "string" ? item.message : undefined;
      results.push({
        ...(code ? { code } : {}),
        ...(message ? { message } : {}),
      });
    }
  }
  return results;
}

function runRule(ruleName: string, ext: ".ts" | ".tsx", code: string): readonly LintDiagnostic[] {
  const dir = mkdtempSync(join(tmpdir(), "lockin-oxlint-"));
  tempDirs.push(dir);

  const configPath = join(dir, ".oxlintrc.json");
  const filePath = join(dir, `fixture${ext}`);
  writeFileSync(
    configPath,
    JSON.stringify({
      plugins: [],
      jsPlugins: [PLUGIN_ENTRY],
      rules: {
        [`lockin/${ruleName}`]: "error",
      },
    }),
    "utf8",
  );
  writeFileSync(filePath, code, "utf8");

  let stdout = "";
  try {
    stdout = execFileSync(
      process.execPath,
      [OXLINT_JS, "--config", configPath, "--format", "json", filePath],
      {
        cwd: REPO_ROOT,
        encoding: "utf8",
      },
    );
  } catch (error) {
    stdout = extractStdout(error);
  }

  return parseDiagnostics(stdout);
}

describe("oxlint-plugin-lockin", () => {
  it("no-typographic-dash-copy flags em-dashes and en-dashes in JSX, strings, and templates", () => {
    const bad = runRule(
      "no-typographic-dash-copy",
      ".tsx",
      [
        "export const A = <span>Hello \u2014 world</span>;",
        'export const B = "Level 1\u2013100";',
        "export const C = `Room \u2014 ${1}`;",
        "export const D = <span>0\u201331</span>;",
      ].join("\n"),
    );
    expect(bad).toHaveLength(4);

    const good = runRule(
      "no-typographic-dash-copy",
      ".tsx",
      [
        "// em-dash \u2014 and en-dash \u2013 in comments are allowed",
        "export const A = <span>Gym 1 \u00b7 Roark (0-31)</span>;",
        'export const B = "Ready - waiting";',
      ].join("\n"),
    );
    expect(good).toHaveLength(0);
  });

  it("no-continuous-animations flags animate-pulse/spin/bounce/ping in JSX className", () => {
    const bad = runRule(
      "no-continuous-animations",
      ".tsx",
      [
        'export const A = <span className="h-2 w-2 animate-pulse rounded-full" />;',
        "export const B = <div className={`icon ${'animate-spin'}`} />;",
      ].join("\n"),
    );
    expect(bad).toHaveLength(2);

    const good = runRule(
      "no-continuous-animations",
      ".tsx",
      'export const A = <span className="h-2 w-2 transition-colors rounded-full" />;',
    );
    expect(good).toHaveLength(0);
  });

  it("no-sync-setstate-in-effect flags direct setState in effect body but allows nested callbacks", () => {
    const bad = runRule(
      "no-sync-setstate-in-effect",
      ".tsx",
      `
      import { useEffect, useState } from "react";
      export function Demo({ value }: { value: number }) {
        const [, setCount] = useState(0);
        useEffect(() => {
          setCount(value);
        }, [value]);
        return null;
      }
      `,
    );
    expect(bad).toHaveLength(1);

    const good = runRule(
      "no-sync-setstate-in-effect",
      ".tsx",
      `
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
    );
    expect(good).toHaveLength(0);
  });

  it("no-section-banner-comments flags ASCII separator banners but allows normal comments", () => {
    const bad = runRule(
      "no-section-banner-comments",
      ".ts",
      ["// --- Helpers ---", "/* ====== State ====== */", "export const x = 1;"].join("\n"),
    );
    expect(bad).toHaveLength(2);

    const good = runRule(
      "no-section-banner-comments",
      ".ts",
      [
        "// Keep party slots aligned with battle order.",
        "/** Decodes a saved Gen 4 party slot. */",
        "export const x = 1;",
      ].join("\n"),
    );
    expect(good).toHaveLength(0);
  });

  it("require-disable-reason flags unreasoned oxlint-disable and @ts-expect-error comments", () => {
    const bad = runRule(
      "require-disable-reason",
      ".ts",
      ["// oxlint-disable-next-line no-console", "// @ts-expect-error", "export const x = 1;"].join(
        "\n",
      ),
    );
    expect(bad).toHaveLength(2);

    const good = runRule(
      "require-disable-reason",
      ".ts",
      [
        "// oxlint-disable-next-line no-console -- CLI startup banner",
        "// @ts-expect-error intentional invalid payload for schema test",
        "export const x = 1;",
      ].join("\n"),
    );
    expect(good).toHaveLength(0);
  });

  it("no-inline-schema-codec flags Schema.decode* inside functions but allows module-level codecs", () => {
    const bad = runRule(
      "no-inline-schema-codec",
      ".ts",
      `
      declare const Schema: { decodeUnknownSync: (s: unknown) => (u: unknown) => unknown };
      export function parseRow(schema: unknown, raw: unknown) {
        return Schema.decodeUnknownSync(schema)(raw);
      }
      `,
    );
    expect(bad).toHaveLength(1);

    const good = runRule(
      "no-inline-schema-codec",
      ".ts",
      `
      declare const Schema: { decodeUnknownSync: (s: unknown) => (u: unknown) => unknown };
      const decodeRow = Schema.decodeUnknownSync({});
      export function parseRow(raw: unknown) {
        return decodeRow(raw);
      }
      `,
    );
    expect(good).toHaveLength(0);
  });

  it("no-hookless-use-prefix flags non-hook functions starting with use*", () => {
    const bad = runRule(
      "no-hookless-use-prefix",
      ".ts",
      `
      export function useFormattedName(name: string) {
        return name.trim();
      }
      `,
    );
    expect(bad).toHaveLength(1);

    const good = runRule(
      "no-hookless-use-prefix",
      ".ts",
      `
      import { useMemo } from "react";
      export function useFormattedName(name: string) {
        return useMemo(() => name.trim(), [name]);
      }
      `,
    );
    expect(good).toHaveLength(0);
  });

  it("no-effect-promise flags Effect.promise but allows Effect.tryPromise", () => {
    const bad = runRule(
      "no-effect-promise",
      ".ts",
      `
      declare const Effect: { promise: (fn: () => Promise<number>) => unknown };
      export const x = Effect.promise(() => Promise.resolve(1));
      `,
    );
    expect(bad).toHaveLength(1);

    const good = runRule(
      "no-effect-promise",
      ".ts",
      `
      declare const Effect: { tryPromise: (opts: unknown) => unknown };
      export const x = Effect.tryPromise({ try: () => Promise.resolve(1), catch: () => "err" });
      `,
    );
    expect(good).toHaveLength(0);
  });

  it("no-throw-in-effect-gen flags direct throw/try-catch in Effect.gen but allows nested callbacks", () => {
    const bad = runRule(
      "no-throw-in-effect-gen",
      ".ts",
      `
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
    );
    expect(bad).toHaveLength(2);

    const good = runRule(
      "no-throw-in-effect-gen",
      ".ts",
      `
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
    );
    expect(good).toHaveLength(0);
  });

  it("no-effect-run-outside-boundary flags Effect.runPromise and Effect.runSync", () => {
    const bad = runRule(
      "no-effect-run-outside-boundary",
      ".ts",
      `
      declare const Effect: {
        runPromise: (e: unknown) => Promise<unknown>;
        runSync: (e: unknown) => unknown;
      };
      export const a = Effect.runPromise(null);
      export const b = Effect.runSync(null);
      `,
    );
    expect(bad).toHaveLength(2);
  });
});
