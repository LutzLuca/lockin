import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { Effect } from "effect";
import { loadGameRomProfile } from "../../src/main/game-profile.ts";
import { diffRecordedEvents, readWireTraceFile, replayWireTrace } from "./replay.ts";
import { resolveBenchInputs, runSingleBenchInstance, type BenchRunMetrics } from "./run.ts";
import type { BenchMode } from "./trace.ts";

const out = (line: string): void => {
  process.stdout.write(`${line}\n`);
};
const errOut = (line: string): void => {
  process.stderr.write(`${line}\n`);
};

function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = values.toSorted((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? (sorted[mid] ?? 0)
    : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
}

function parseModes(raw: string): readonly BenchMode[] {
  const modes: BenchMode[] = [];
  for (const item of raw.split(",").map((s) => s.trim())) {
    if (item === "minimal" || item === "current") modes.push(item);
    else if (item.length > 0) throw new Error(`Unknown mode '${item}'. Expected: minimal, current`);
  }
  if (modes.length === 0) throw new Error("At least one mode is required.");
  return modes;
}

function runSequential<T>(tasks: readonly (() => Promise<T>)[]): Promise<T[]> {
  return tasks.reduce<Promise<T[]>>(
    (chain, task) =>
      chain.then(async (acc) => {
        acc.push(await task());
        return acc;
      }),
    Promise.resolve([]),
  );
}

async function main(): Promise<void> {
  const { positionals, values } = parseArgs({
    args: process.argv.slice(2),
    allowPositionals: true,
    options: {
      help: { type: "boolean", default: false },
      bizhawk: { type: "string" },
      rom: { type: "string" },
      movie: { type: "string" },
      modes: { type: "string", default: "minimal,current" },
      runs: { type: "string", default: "3" },
      instances: { type: "string", default: "1" },
      warmup: { type: "string", default: "60" },
      "max-frames": { type: "string" },
      "timeout-ms": { type: "string", default: "600000" },
      "record-trace": { type: "string" },
      trace: { type: "string" },
      baseline: { type: "string" },
      iterations: { type: "string", default: "10" },
      "no-project": { type: "boolean", default: false },
    },
  });

  const command = positionals[0];
  if (!command || values.help) {
    out("Usage:");
    out(
      "  pnpm bench:bridge run    --movie <file.bk2> --rom <file> [--bizhawk <EmuHawk.exe>] [--modes minimal,current] [--runs 3] [--instances 1] [--warmup 60] [--max-frames N] [--record-trace <file.ndjson>]",
    );
    out(
      "  pnpm bench:bridge replay --trace <file.ndjson> [--rom <file>] [--baseline <file.ndjson>] [--iterations 10] [--no-project]",
    );
    return;
  }

  if (command === "run") {
    if (!values.movie || !values.rom) {
      throw new Error("run requires --movie <file.bk2> and --rom <file>.");
    }
    const inputs = await resolveBenchInputs({
      bizhawkPath: values.bizhawk ?? null,
      romPath: values.rom,
      moviePath: values.movie,
    });
    const modes = parseModes(values.modes);
    const runs = Math.max(1, Number.parseInt(values.runs, 10) || 3);
    const instances = Math.max(1, Number.parseInt(values.instances, 10) || 1);
    const warmupFrames = Math.max(1, Number.parseInt(values.warmup, 10) || 60);
    const maxFrames = values["max-frames"] ? Number.parseInt(values["max-frames"], 10) : null;
    const timeoutMs = Math.max(10_000, Number.parseInt(values["timeout-ms"], 10) || 600_000);
    const recordTrace = values["record-trace"] ? resolve(values["record-trace"]) : null;

    const tasks: (() => Promise<readonly BenchRunMetrics[]>)[] = [];
    for (const mode of modes) {
      for (let runIdx = 0; runIdx < runs; runIdx++) {
        tasks.push(async () => {
          const batch = await Promise.all(
            Array.from({ length: instances }, (_, instIdx) =>
              runSingleBenchInstance({
                ...inputs,
                mode,
                runIndex: runIdx,
                instanceIndex: instIdx,
                warmupFrames,
                maxFrames: maxFrames !== null && Number.isFinite(maxFrames) ? maxFrames : null,
                timeoutMs,
                recordTracePath:
                  mode === "current" && runIdx === 0 && instIdx === 0 ? recordTrace : null,
              }),
            ),
          );
          for (const r of batch) {
            out(
              `[${r.mode} r${r.runIndex + 1} i${r.instanceIndex + 1}] ${r.effectiveFps.toFixed(1)} FPS | ${r.usPerFrame.toFixed(0)} us/f | ${r.measuredFrames}f | ${r.totalMessages} msgs | ${r.events.length} events`,
            );
          }
          return batch;
        });
      }
    }

    const all = (await runSequential(tasks)).flat();
    const minFps = median(all.filter((r) => r.mode === "minimal").map((r) => r.effectiveFps));
    for (const mode of modes) {
      const list = all.filter((r) => r.mode === mode);
      const medFps = median(list.map((r) => r.effectiveFps));
      const medUs = median(list.map((r) => r.usPerFrame));
      const medFrames = median(list.map((r) => r.measuredFrames));
      const bytesPerFrame = medFrames > 0 ? median(list.map((r) => r.wireBytes)) / medFrames : 0;
      const pct = minFps > 0 ? ` (${((medFps / minFps) * 100).toFixed(1)}% minimal)` : "";
      out(
        `SUMMARY ${mode.padEnd(7)}: ${medFps.toFixed(1)} FPS${pct} | ${medUs.toFixed(0)} us/f | ${bytesPerFrame.toFixed(1)} B/f`,
      );
    }

    const bridgeRuns = all.filter((r) => r.mode === "current");
    const ref = bridgeRuns[0];
    if (ref) {
      for (const cand of bridgeRuns.slice(1)) {
        const diff = diffRecordedEvents(ref.events, cand.events);
        if (!diff.equal) {
          errOut(`Event payload mismatch between current runs:`);
          for (const d of diff.payloadDifferences) errOut(`  ${d}`);
          process.exitCode = 1;
        }
      }
    }
    return;
  }

  if (command === "replay") {
    if (!values.trace) throw new Error("replay requires --trace <file.ndjson>.");
    const parsed = await readWireTraceFile(resolve(values.trace));
    const romPath = values.rom ?? parsed.header.romPath;
    const romProfile = romPath
      ? await Effect.runPromise(loadGameRomProfile(resolve(romPath), parsed.header.profile))
      : null;
    const iterations = Math.max(1, Number.parseInt(values.iterations, 10) || 10);

    const summary = replayWireTrace({
      profile: parsed.header.profile,
      chunks: parsed.chunks,
      romProfile,
      iterations,
      runProjection: !values["no-project"],
    });
    out(
      `REPLAY ${parsed.header.movieName} (${summary.profile}, ${summary.iterations}x full-projection): total=${summary.totalMs.toFixed(2)}ms | parse=${summary.parseMs.toFixed(2)}ms | assemble=${summary.assembleMs.toFixed(2)}ms | detect=${summary.detectMs.toFixed(2)}ms | project=${summary.projectMs.toFixed(2)}ms`,
    );
    out(
      `WIRE: ${summary.wireBytes} B | ${summary.totalMessages} msgs (ram=${summary.ramSnapshots}, pc=${summary.pcDeltas}, hb=${summary.heartbeats}, drops=${summary.parserDrops}, protoErr=${summary.protocolErrors}, luaErr=${summary.luaErrors}) | events=${summary.events.length}`,
    );

    if (values.baseline) {
      const base = await readWireTraceFile(resolve(values.baseline));
      const baseSummary = replayWireTrace({
        profile: base.header.profile,
        chunks: base.chunks,
        romProfile,
        iterations: 1,
        runProjection: false,
      });
      const diff = diffRecordedEvents(baseSummary.events, summary.events);
      if (diff.frameDrifts.length > 0) {
        out(`Frame drift (${diff.frameDrifts.length}): ${diff.frameDrifts.join("; ")}`);
      }
      if (!diff.equal) {
        errOut(`Baseline payload mismatch (${diff.payloadDifferences.length}):`);
        for (const d of diff.payloadDifferences) errOut(`  ${d}`);
        process.exitCode = 1;
      } else {
        out(`Baseline parity: EXACT PAYLOAD MATCH (${summary.events.length} events).`);
      }
    }
    return;
  }

  throw new Error(`Unknown command '${command}'. Run with --help.`);
}

main().catch((err: unknown) => {
  errOut(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
