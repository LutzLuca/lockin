import { readFile } from "node:fs/promises";
import { performance } from "node:perf_hooks";
import {
  DEFAULT_RUN_RULES,
  type AttemptEventPayload,
  type AttemptEventRecord,
  type LiveGameState,
  type MemoryProfileId,
} from "@lockin/domain";
import { BizHawkFrameParser } from "../../src/main/bridge-contracts.ts";
import type { GameRomProfile } from "../../src/main/game-contracts.ts";
import { createLiveAssembler } from "../../src/main/game-profile.ts";
import {
  buildProfileKnownAreas,
  getAreaKeyNamespace,
  isTrackableLocationId,
  resolveProfileAreaName,
} from "../../src/main/profile-policy.ts";
import { LiveObservationDetector, type DetectedEvent } from "../../src/main/tracker/detector.ts";
import { projectAttemptState } from "../../src/main/tracker/projector.ts";
import { parseWireTraceNdjson, type BenchTraceChunk, type ParsedWireTrace } from "./trace.ts";

export interface RecordedBenchEvent {
  readonly frame: number;
  readonly payload: AttemptEventPayload;
}

export interface EventParityDiff {
  readonly equal: boolean;
  readonly payloadDifferences: readonly string[];
  readonly frameDrifts: readonly string[];
}

export interface BenchReplaySummary {
  readonly profile: MemoryProfileId;
  readonly iterations: number;
  readonly chunkCount: number;
  readonly wireBytes: number;
  readonly totalMessages: number;
  readonly ramSnapshots: number;
  readonly pcDeltas: number;
  readonly heartbeats: number;
  readonly luaErrors: number;
  readonly parserDrops: number;
  readonly protocolErrors: number;
  readonly parseMs: number;
  readonly assembleMs: number;
  readonly detectMs: number;
  readonly projectMs: number;
  readonly totalMs: number;
  readonly events: readonly RecordedBenchEvent[];
}

export async function readWireTraceFile(filePath: string): Promise<ParsedWireTrace> {
  return parseWireTraceNdjson(await readFile(filePath, "utf8"));
}

function toAttemptEvent(ev: DetectedEvent, seq: number): AttemptEventRecord {
  return {
    id: ev.id,
    attemptId: "bench",
    seq,
    source: "auto",
    epoch: ev.epoch,
    frame: ev.frame,
    createdAtMs: ev.createdAtMs,
    observedServerSeq: 0,
    observedRoomKey: null,
    payload: ev.payload,
  };
}

export function diffRecordedEvents(
  expected: readonly RecordedBenchEvent[],
  actual: readonly RecordedBenchEvent[],
): EventParityDiff {
  const payloadDifferences: string[] = [];
  const frameDrifts: string[] = [];
  const maxLen = Math.max(expected.length, actual.length);
  for (let i = 0; i < maxLen; i++) {
    const exp = expected[i];
    const act = actual[i];
    if (!exp && act) {
      payloadDifferences.push(`+${i}: extra ${act.payload.type} @f${act.frame}`);
      continue;
    }
    if (exp && !act) {
      payloadDifferences.push(`-${i}: missing ${exp.payload.type} @f${exp.frame}`);
      continue;
    }
    if (!exp || !act) continue;
    const expJson = JSON.stringify(exp.payload);
    const actJson = JSON.stringify(act.payload);
    if (expJson !== actJson) {
      payloadDifferences.push(
        `~${i} (${exp.payload.type} vs ${act.payload.type}):\n  exp: ${expJson}\n  act: ${actJson}`,
      );
    } else if (exp.frame !== act.frame) {
      frameDrifts.push(`~${i} (${exp.payload.type}): frame ${exp.frame} -> ${act.frame}`);
    }
  }
  return {
    equal: payloadDifferences.length === 0,
    payloadDifferences,
    frameDrifts,
  };
}

export function replayWireTrace(params: {
  readonly profile: MemoryProfileId;
  readonly chunks: readonly BenchTraceChunk[];
  readonly romProfile: GameRomProfile | null;
  readonly iterations?: number;
  readonly runProjection?: boolean;
}): BenchReplaySummary {
  const iterations = Math.max(1, params.iterations ?? 1);
  const runProjection = params.runProjection ?? true;
  const decodedBuffers = params.chunks.map((chunk) => ({
    elapsedMs: Math.floor(chunk.elapsedNs / 1_000_000),
    buf: Buffer.from(chunk.dataB64, "base64"),
  }));
  const wireBytes = decodedBuffers.reduce((sum, item) => sum + item.buf.length, 0);

  let totalMessages = 0;
  let ramSnapshots = 0;
  let pcDeltas = 0;
  let heartbeats = 0;
  let luaErrors = 0;
  let parserDrops = 0;
  let protocolErrors = 0;
  let parseMs = 0;
  let assembleMs = 0;
  let detectMs = 0;
  let projectMs = 0;
  let lastEvents: readonly RecordedBenchEvent[] = [];

  const areaKeyNamespace = getAreaKeyNamespace(params.profile);
  const knownAreas = buildProfileKnownAreas(params.romProfile);
  const resolveAreaName = (areaKey: string) => resolveProfileAreaName(params.romProfile, areaKey);
  const checkTrackable = (locId: number) => isTrackableLocationId(locId, params.profile);

  const totalStart = performance.now();
  for (let iter = 0; iter < iterations; iter++) {
    const parser = new BizHawkFrameParser();
    const assembler = createLiveAssembler(params.profile, params.romProfile);
    let eventCounter = 0;
    const detector = new LiveObservationDetector([], () => `bench_ev_${++eventCounter}`);
    const recordedEvents: AttemptEventRecord[] = [];
    let lastState: LiveGameState | null = null;
    let iterMsgs = 0;
    let iterRam = 0;
    let iterPc = 0;
    let iterHb = 0;
    let iterLuaErr = 0;
    let iterDrops = 0;
    let iterProtoErr = 0;

    const observeAndProject = (state: LiveGameState): void => {
      const tDet0 = performance.now();
      const emitted = detector.observe(state);
      detectMs += performance.now() - tDet0;
      for (const ev of emitted) {
        recordedEvents.push(toAttemptEvent(ev, recordedEvents.length + 1));
      }
      if (runProjection) {
        const tProj0 = performance.now();
        projectAttemptState("bench", recordedEvents, {
          rules: DEFAULT_RUN_RULES,
          liveState: state,
          resolveAreaName,
          areaKeyNamespace,
          isTrackableLocationId: checkTrackable,
          knownAreas,
        });
        projectMs += performance.now() - tProj0;
      }
    };

    for (const item of decodedBuffers) {
      const nowMs = 1_700_000_000_000 + item.elapsedMs;
      const tParse0 = performance.now();
      const parsed = parser.push(item.buf);
      parseMs += performance.now() - tParse0;

      iterDrops += parsed.droppedFrames;
      if (parsed.protocolError !== null) iterProtoErr += 1;

      for (const msg of parsed.messages) {
        iterMsgs += 1;
        if (msg.type === "heartbeat") {
          iterHb += 1;
        } else if (msg.type === "error") {
          iterLuaErr += 1;
        } else if (msg.type === "ram_snapshot") {
          iterRam += 1;
          const tAsm0 = performance.now();
          const next = assembler.applyRamSnapshot(msg, nowMs);
          assembleMs += performance.now() - tAsm0;
          if (next && next !== lastState) {
            lastState = next;
            observeAndProject(next);
          }
        } else if (msg.type === "pc_boxes_delta") {
          iterPc += 1;
          const tAsm0 = performance.now();
          const res = assembler.applyPcBoxesDelta(msg, nowMs);
          assembleMs += performance.now() - tAsm0;
          if (!res.ignored && res.state) {
            lastState = res.state;
            observeAndProject(res.state);
          }
        }
      }
    }

    totalMessages = iterMsgs;
    ramSnapshots = iterRam;
    pcDeltas = iterPc;
    heartbeats = iterHb;
    luaErrors = iterLuaErr;
    parserDrops = iterDrops;
    protocolErrors = iterProtoErr;
    lastEvents = recordedEvents.map((ev) => ({ frame: ev.frame ?? 0, payload: ev.payload }));
  }
  const totalMs = performance.now() - totalStart;

  return {
    profile: params.profile,
    iterations,
    chunkCount: params.chunks.length,
    wireBytes,
    totalMessages,
    ramSnapshots,
    pcDeltas,
    heartbeats,
    luaErrors,
    parserDrops,
    protocolErrors,
    parseMs: parseMs / iterations,
    assembleMs: assembleMs / iterations,
    detectMs: detectMs / iterations,
    projectMs: projectMs / iterations,
    totalMs: totalMs / iterations,
    events: lastEvents,
  };
}
