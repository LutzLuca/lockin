import { spawn } from "node:child_process";
import { mkdir, readFile, rename, rm, stat } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { Data, Effect } from "effect";

export class RandomizerError extends Data.TaggedError("RandomizerError")<{
  readonly message: string;
  readonly output?: string;
  readonly cause?: unknown;
}> {}

export interface RandomizeSpec {
  readonly javaPath: string;
  readonly randomizerJarPath: string;
  readonly inputRomPath: string;
  readonly outputRomPath: string;
  readonly presetPath: string;
  readonly saveLog?: boolean;
  readonly timeoutMs?: number;
  readonly postProcessRom?: (context: {
    readonly stagedRomPath: string;
    readonly stagedLogPath: string | null;
  }) => Promise<void>;
}

export interface RandomizeResult {
  readonly outputRomPath: string;
  readonly logPath: string | null;
  readonly seed: string | null;
}

export function parseSeedFromLog(logText: string): string | null {
  const match = /^\s*Random Seed:\s*(\S+)/im.exec(logText);
  return match?.[1] ?? null;
}

function runCommand(
  command: string,
  args: readonly string[],
  timeoutMs: number,
): Promise<{ readonly code: number; readonly output: string }> {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(command, args, {
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    const collect = (chunk: Buffer) => {
      output = (output + chunk.toString("utf8")).slice(-32_768);
    };
    child.stdout.on("data", collect);
    child.stderr.on("data", collect);

    const timer = setTimeout(() => {
      child.kill();
      rejectPromise(new Error(`Randomizer timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    child.once("error", (error) => {
      clearTimeout(timer);
      rejectPromise(error);
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      resolvePromise({ code: code ?? 1, output });
    });
  });
}

export function detectJavaVersion(javaPath: string): Effect.Effect<string | null> {
  return Effect.tryPromise({
    try: async () => {
      const result = await runCommand(javaPath, ["-version"], 5000);
      if (result.code !== 0) return null;
      const firstLine = result.output.split(/\r?\n/).find((line) => line.trim().length > 0);
      return firstLine?.trim() ?? null;
    },
    catch: () => null,
  }).pipe(Effect.catch(() => Effect.succeed(null)));
}

export function runRandomizer(
  spec: RandomizeSpec,
): Effect.Effect<RandomizeResult, RandomizerError> {
  return Effect.tryPromise({
    try: async () => {
      const outputDir = dirname(spec.outputRomPath);
      const stagingDir = join(outputDir, ".staging");
      await rm(stagingDir, { recursive: true, force: true });
      await mkdir(stagingDir, { recursive: true });

      const stagingRomPath = join(stagingDir, basename(spec.outputRomPath));
      const stagingLogPath = `${stagingRomPath}.log`;
      const finalLogPath = `${spec.outputRomPath}.log`;

      const args = [
        "-jar",
        spec.randomizerJarPath,
        "cli",
        "-s",
        spec.presetPath,
        "-i",
        spec.inputRomPath,
        "-o",
        stagingRomPath,
        ...(spec.saveLog !== false ? ["-l"] : []),
      ];

      const { code, output } = await runCommand(spec.javaPath, args, spec.timeoutMs ?? 90_000);

      if (code !== 0) {
        await rm(stagingDir, { recursive: true, force: true });
        throw Object.assign(new Error(`Randomizer exited with code ${code}: ${output.trim()}`), {
          output,
        });
      }

      const romInfo = await stat(stagingRomPath).catch(() => null);
      if (!romInfo?.isFile() || romInfo.size === 0) {
        await rm(stagingDir, { recursive: true, force: true });
        throw Object.assign(
          new Error(`Randomizer did not produce expected output ROM. Output: ${output.trim()}`),
          { output },
        );
      }

      const logStat = await stat(stagingLogPath).catch(() => null);
      const hasStagedLog = Boolean(logStat?.isFile());

      if (spec.postProcessRom) {
        try {
          await spec.postProcessRom({
            stagedRomPath: stagingRomPath,
            stagedLogPath: hasStagedLog ? stagingLogPath : null,
          });
        } catch (err) {
          await rm(stagingDir, { recursive: true, force: true });
          throw err;
        }
      }

      await rename(stagingRomPath, spec.outputRomPath);

      let seed: string | null = null;
      let logPath: string | null = null;
      if (hasStagedLog) {
        await rename(stagingLogPath, finalLogPath);
        logPath = finalLogPath;
        const logHead = (await readFile(finalLogPath, "utf8")).slice(0, 4096);
        seed = parseSeedFromLog(logHead);
      }

      await rm(stagingDir, { recursive: true, force: true });

      return {
        outputRomPath: spec.outputRomPath,
        logPath,
        seed,
      };
    },
    catch: (cause) => {
      const output =
        typeof cause === "object" &&
        cause !== null &&
        "output" in cause &&
        typeof cause.output === "string"
          ? cause.output
          : undefined;
      return new RandomizerError({
        message: cause instanceof Error ? cause.message : String(cause),
        ...(output !== undefined ? { output } : {}),
        cause,
      });
    },
  });
}
