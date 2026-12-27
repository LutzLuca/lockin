import { spawn, type ChildProcess } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { createServer, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { MEMORY_PROFILE_META, type MemoryProfileId } from "@lockin/domain";
import { Effect, Option } from "effect";
import {
  applyPathOverrides,
  buildBridgeProfile,
  buildGen4BridgeProfile,
  decodeJsonObjectOption,
  decodeRecordOption,
  extractZipEntryFromBuffer,
  parseCoreSyncSettingsFromZipBuffer,
  type CheckpointCoreSyncSettings,
} from "../../src/main/bizhawk-config.ts";
import type { GameRomProfile } from "../../src/main/game-contracts.ts";
import { detectMemoryProfile, loadGameRomProfile } from "../../src/main/game-profile.ts";
import { isHgssProfileId } from "../../src/main/gen4/hgss-profile.ts";
import { inspectRomHeader } from "../../src/main/rom.ts";
import { replayWireTrace, type RecordedBenchEvent } from "./replay.ts";
import {
  decodeLuaTimingReport,
  serializeWireTrace,
  type BenchMode,
  type BenchTraceChunk,
  type BenchTraceHeader,
} from "./trace.ts";

const LUA_DIR = resolve(import.meta.dirname, "..", "..", "src", "main", "lua");
const TIMING_LUA_PATH = resolve(import.meta.dirname, "timing.lua");
const activeChildren = new Set<ChildProcess>();

export async function readBridgeProfileSource(profile: MemoryProfileId): Promise<string> {
  const profilesDir = join(LUA_DIR, "profiles");
  const { gameId, system } = MEMORY_PROFILE_META[profile];
  const layout = (name: string) => readFile(join(LUA_DIR, "layouts", `${name}.lua`), "utf8");
  const engine = (name: string) => readFile(join(profilesDir, `${name}.lua`), "utf8");
  if (isHgssProfileId(profile) || profile === "cpud_rev0" || profile === "cpue_rev0") {
    const [build, source] = await Promise.all([
      gameId === "platinum" ? layout(profile) : engine("hgss"),
      engine("gen4"),
    ]);
    return buildGen4BridgeProfile(profile, build, source).luaSource;
  }
  const sources = await Promise.all([
    ...(profile === "bprd_rev0" || profile === "bpgd_rev0" ? [layout("frlg_de")] : []),
    layout(profile),
    ...(system === "gba"
      ? [engine(gameId === "emerald" ? "emerald" : "frlg"), engine("gen3")]
      : [engine(gameId)]),
  ]);
  return buildBridgeProfile(profile, ...sources).luaSource;
}

function cleanupChildren(): void {
  for (const child of activeChildren) {
    if (!child.killed) child.kill();
  }
}

let cleanupHooked = false;
function ensureCleanup(): void {
  if (cleanupHooked) return;
  cleanupHooked = true;
  process.once("SIGINT", () => {
    cleanupChildren();
    process.exit(130);
  });
  process.once("SIGTERM", () => {
    cleanupChildren();
    process.exit(143);
  });
}

export interface Bk2PlaybackInfo {
  readonly inputFrames: number;
  readonly syncSettings: CheckpointCoreSyncSettings | null;
}

export interface BenchRunMetrics {
  readonly mode: BenchMode;
  readonly runIndex: number;
  readonly instanceIndex: number;
  readonly measuredFrames: number;
  readonly luaElapsedMs: number;
  readonly effectiveFps: number;
  readonly usPerFrame: number;
  readonly wireBytes: number;
  readonly totalMessages: number;
  readonly ramSnapshots: number;
  readonly pcDeltas: number;
  readonly events: readonly RecordedBenchEvent[];
}

export function inspectBk2PlaybackBuffer(zip: Buffer): Bk2PlaybackInfo {
  const inputLog = extractZipEntryFromBuffer(zip, "Input Log.txt");
  if (!inputLog) {
    throw new Error("Invalid .bk2 archive: missing Input Log.txt.");
  }
  let inInput = false;
  let inputFrames = 0;
  for (const line of inputLog.toString("utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed === "[Input]") {
      inInput = true;
      continue;
    }
    if (trimmed === "[/Input]") break;
    if (inInput && trimmed.startsWith("|")) inputFrames += 1;
  }
  return {
    inputFrames,
    syncSettings: parseCoreSyncSettingsFromZipBuffer(zip),
  };
}

export async function resolveBenchInputs(params: {
  readonly bizhawkPath: string | null;
  readonly romPath: string;
  readonly moviePath: string;
}): Promise<{
  readonly bizhawkExePath: string;
  readonly romPath: string;
  readonly moviePath: string;
  readonly profile: MemoryProfileId;
  readonly romProfile: GameRomProfile | null;
  readonly bk2: Bk2PlaybackInfo;
}> {
  const rawExe = params.bizhawkPath ?? process.env["LOCKIN_BIZHAWK_EXE"]?.trim() ?? null;
  if (!rawExe) {
    throw new Error(
      "Missing BizHawk path. Pass --bizhawk <EmuHawk.exe> or set LOCKIN_BIZHAWK_EXE.",
    );
  }
  const bizhawkExePath = resolve(rawExe);
  const exeStat = await stat(bizhawkExePath).catch(() => null);
  if (!exeStat?.isFile()) {
    throw new Error(`BizHawk executable not found: ${bizhawkExePath}`);
  }
  const romPath = resolve(params.romPath);
  const moviePath = resolve(params.moviePath);
  const header = await Effect.runPromise(inspectRomHeader(romPath));
  const profile = detectMemoryProfile(header);
  if (!profile) {
    throw new Error(`Unsupported ROM profile (${header.gameCode} rev ${header.revision}).`);
  }
  const bk2 = inspectBk2PlaybackBuffer(await readFile(moviePath));
  if (bk2.inputFrames <= 0) {
    throw new Error(`Movie has 0 input frames: ${moviePath}`);
  }
  const romProfile = await Effect.runPromise(loadGameRomProfile(romPath, profile));
  return { bizhawkExePath, romPath, moviePath, profile, romProfile, bk2 };
}

export async function runSingleBenchInstance(params: {
  readonly bizhawkExePath: string;
  readonly romPath: string;
  readonly moviePath: string;
  readonly profile: MemoryProfileId;
  readonly romProfile: GameRomProfile | null;
  readonly bk2: Bk2PlaybackInfo;
  readonly mode: BenchMode;
  readonly runIndex: number;
  readonly instanceIndex: number;
  readonly warmupFrames: number;
  readonly maxFrames: number | null;
  readonly timeoutMs: number;
  readonly recordTracePath: string | null;
}): Promise<BenchRunMetrics> {
  ensureCleanup();
  const totalFrames =
    params.maxFrames !== null
      ? Math.min(params.bk2.inputFrames, params.maxFrames)
      : Math.max(1, params.bk2.inputFrames - 2);
  const warmupFrames = Math.min(params.warmupFrames, Math.max(1, Math.floor(totalFrames / 4)));
  const targetEndFrame = Math.max(warmupFrames + 1, totalFrames);

  const workDir = await mkdtemp(join(tmpdir(), `lockin-bench-${params.mode}-`));
  const netState: { server: Server | null; socket: Socket | null } = { server: null, socket: null };

  try {
    const savesDir = join(workDir, "saves");
    const statesDir = join(workDir, "states");
    const moviesDir = join(workDir, "movies");
    await Promise.all([
      mkdir(savesDir, { recursive: true }),
      mkdir(statesDir, { recursive: true }),
      mkdir(moviesDir, { recursive: true }),
    ]);

    const stockRaw = await readFile(
      join(dirname(params.bizhawkExePath), "config.ini"),
      "utf8",
    ).catch(() => "");
    const stockOpt = stockRaw.length > 0 ? decodeJsonObjectOption(stockRaw) : Option.none();
    const baseConfig: Record<string, unknown> = Option.isSome(stockOpt)
      ? { ...stockOpt.value }
      : {};

    const { config } = applyPathOverrides(baseConfig, [
      { system: "Global_NULL", type: "Base", path: dirname(params.bizhawkExePath) },
      { system: "Global_NULL", type: "Movies", path: moviesDir },
      { system: "GBA", type: "Save RAM", path: savesDir },
      { system: "GBA", type: "Savestates", path: statesDir },
      { system: "NDS", type: "Save RAM", path: savesDir },
      { system: "NDS", type: "Savestates", path: statesDir },
    ]);
    config["RunLuaDuringTurbo"] = true;
    config["SingleInstanceMode"] = false;
    config["SoundEnabled"] = false;
    config["Unthrottled"] = true;
    config["MovieEndAction"] = 2;
    if (params.bk2.syncSettings) {
      const syncOpt = decodeRecordOption(baseConfig["CoreSyncSettings"]);
      config["CoreSyncSettings"] = {
        ...(Option.isSome(syncOpt) ? syncOpt.value : {}),
        [params.bk2.syncSettings.coreKey]: params.bk2.syncSettings.syncSettings,
      };
    }

    const configPath = join(workDir, "bizhawk-config.ini");
    await writeFile(configPath, `${JSON.stringify(config, null, 2)}\n`, "utf8");

    const reportPath = join(workDir, "timing-report.json");
    const timingTrailer = [
      `LOCKIN_BENCH_WARMUP = ${warmupFrames}`,
      `LOCKIN_BENCH_TARGET = ${targetEndFrame}`,
      `LOCKIN_BENCH_REPORT = ${JSON.stringify(reportPath.replaceAll("\\", "/"))}`,
      await readFile(TIMING_LUA_PATH, "utf8"),
    ].join("\n");

    const luaEntryPath = join(workDir, "lockin-bench.lua");
    const useSocket = params.mode === "current";
    if (!useSocket) {
      await writeFile(luaEntryPath, timingTrailer, "utf8");
    } else {
      const [coreSource, profileSource] = await Promise.all([
        readFile(join(LUA_DIR, "core.lua"), "utf8"),
        readBridgeProfileSource(params.profile),
      ]);
      await Promise.all([
        writeFile(
          join(workDir, "bridge-config.lua"),
          `return { restorePath = nil, profile = ${JSON.stringify(params.profile)}, profileFile = "bridge-profile.lua" }\n`,
          "utf8",
        ),
        writeFile(join(workDir, "bridge-profile.lua"), profileSource, "utf8"),
        writeFile(luaEntryPath, `${coreSource}\n${timingTrailer}`, "utf8"),
      ]);
    }

    const chunks: BenchTraceChunk[] = [];
    const startedAtMs = Date.now();
    const startHrNs = process.hrtime.bigint();
    let port = 0;

    if (useSocket) {
      port = await new Promise<number>((resolvePort, rejectPort) => {
        const srv = createServer((socket) => {
          netState.socket = socket;
          socket.on("error", () => undefined);
          socket.on("data", (chunk: Buffer) => {
            chunks.push({
              kind: "chunk",
              elapsedNs: Number(process.hrtime.bigint() - startHrNs),
              dataB64: chunk.toString("base64"),
            });
          });
        });
        netState.server = srv;
        srv.once("error", rejectPort);
        srv.listen(0, "127.0.0.1", () => {
          const addr = srv.address();
          if (addr === null || typeof addr === "string") {
            rejectPort(new Error("Failed binding localhost TCP server for benchmark."));
            return;
          }
          resolvePort(addr.port);
        });
      });
    }

    const args = [`--config=${configPath}`, `--movie=${params.moviePath}`];
    if (useSocket) args.push("--socket_ip=127.0.0.1", `--socket_port=${port}`);
    args.push(`--lua=${luaEntryPath}`, params.romPath);

    const exitCode = await new Promise<number | null>((resolveExit, rejectExit) => {
      const child = spawn(params.bizhawkExePath, args, {
        cwd: dirname(params.bizhawkExePath),
        stdio: "ignore",
      });
      activeChildren.add(child);
      const timer = setTimeout(() => {
        if (!child.killed) child.kill();
        rejectExit(new Error(`Benchmark timed out after ${params.timeoutMs}ms (${params.mode}).`));
      }, params.timeoutMs);
      child.once("error", (err) => {
        clearTimeout(timer);
        activeChildren.delete(child);
        rejectExit(err);
      });
      child.once("exit", (code) => {
        clearTimeout(timer);
        activeChildren.delete(child);
        resolveExit(code);
      });
    });

    if (exitCode !== 0) {
      throw new Error(`BizHawk exited with non-zero code ${String(exitCode)} (${params.mode}).`);
    }

    const reportRaw = await readFile(reportPath, "utf8").catch(() => null);
    const decodedReport = reportRaw !== null ? decodeLuaTimingReport(reportRaw) : Option.none();
    if (
      Option.isNone(decodedReport) ||
      decodedReport.value.measuredFrames <= 0 ||
      decodedReport.value.luaElapsedSec <= 0
    ) {
      throw new Error(`Benchmark finished without a valid Lua timing report (${params.mode}).`);
    }

    const { measuredFrames, luaElapsedSec } = decodedReport.value;
    const luaElapsedMs = luaElapsedSec * 1000;

    if (params.recordTracePath && useSocket) {
      const header: BenchTraceHeader = {
        kind: "header",
        version: 1,
        profile: params.profile,
        mode: params.mode,
        movieName: basename(params.moviePath, ".bk2"),
        movieFrames: measuredFrames,
        romPath: params.romPath,
        startedAtMs,
      };
      await mkdir(dirname(params.recordTracePath), { recursive: true });
      await writeFile(params.recordTracePath, serializeWireTrace(header, chunks), "utf8");
    }

    const replay = useSocket
      ? replayWireTrace({
          profile: params.profile,
          chunks,
          romProfile: params.romProfile,
          iterations: 1,
          runProjection: false,
        })
      : null;

    if (replay) {
      if (replay.ramSnapshots <= 0) {
        throw new Error("Bridge benchmark received 0 RAM snapshots.");
      }
      if (replay.parserDrops > 0 || replay.protocolErrors > 0 || replay.luaErrors > 0) {
        throw new Error(
          `Bridge benchmark had wire/Lua errors (drops=${replay.parserDrops}, protoErr=${replay.protocolErrors}, luaErr=${replay.luaErrors}).`,
        );
      }
    }

    return {
      mode: params.mode,
      runIndex: params.runIndex,
      instanceIndex: params.instanceIndex,
      measuredFrames,
      luaElapsedMs,
      effectiveFps: (measuredFrames * 1000) / luaElapsedMs,
      usPerFrame: (luaElapsedMs * 1000) / measuredFrames,
      wireBytes: replay?.wireBytes ?? 0,
      totalMessages: replay?.totalMessages ?? 0,
      ramSnapshots: replay?.ramSnapshots ?? 0,
      pcDeltas: replay?.pcDeltas ?? 0,
      events: replay?.events ?? [],
    };
  } finally {
    if (netState.socket && !netState.socket.destroyed) netState.socket.destroy();
    if (netState.server) netState.server.close();
    await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
  }
}
