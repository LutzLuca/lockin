import { MemoryProfileIdSchema, type MemoryProfileId } from "@lockin/domain";
import { Option, Schema } from "effect";

export const BenchModeSchema = Schema.Literals(["minimal", "current"]);
export type BenchMode = Schema.Schema.Type<typeof BenchModeSchema>;

export const BenchTraceHeaderSchema = Schema.Struct({
  kind: Schema.Literal("header"),
  version: Schema.Literal(1),
  profile: MemoryProfileIdSchema,
  mode: BenchModeSchema,
  movieName: Schema.String,
  movieFrames: Schema.Number,
  romPath: Schema.NullOr(Schema.String),
  startedAtMs: Schema.Number,
});
export type BenchTraceHeader = Schema.Schema.Type<typeof BenchTraceHeaderSchema>;

export const BenchTraceChunkSchema = Schema.Struct({
  kind: Schema.Literal("chunk"),
  elapsedNs: Schema.Number,
  dataB64: Schema.String,
});
export type BenchTraceChunk = Schema.Schema.Type<typeof BenchTraceChunkSchema>;

export const BenchTraceLineSchema = Schema.Union([BenchTraceHeaderSchema, BenchTraceChunkSchema]);

export const LuaTimingReportSchema = Schema.Struct({
  startFrame: Schema.Number,
  endFrame: Schema.Number,
  measuredFrames: Schema.Number,
  luaElapsedSec: Schema.Number,
  reason: Schema.String,
});
export type LuaTimingReport = Schema.Schema.Type<typeof LuaTimingReportSchema>;

const decodeTraceLine = Schema.decodeUnknownOption(Schema.fromJsonString(BenchTraceLineSchema));
export const decodeLuaTimingReport = Schema.decodeUnknownOption(
  Schema.fromJsonString(LuaTimingReportSchema),
);

export interface ParsedWireTrace {
  readonly header: BenchTraceHeader;
  readonly chunks: readonly BenchTraceChunk[];
}

export function serializeWireTrace(
  header: BenchTraceHeader,
  chunks: readonly BenchTraceChunk[],
): string {
  return `${[JSON.stringify(header), ...chunks.map((c) => JSON.stringify(c))].join("\n")}\n`;
}

export function parseWireTraceNdjson(raw: string): ParsedWireTrace {
  let header: BenchTraceHeader | null = null;
  const chunks: BenchTraceChunk[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed.length === 0) continue;
    const decoded = decodeTraceLine(trimmed);
    if (Option.isNone(decoded)) {
      throw new Error(`Invalid wire trace line: ${trimmed.slice(0, 120)}`);
    }
    if (decoded.value.kind === "header") {
      header = decoded.value;
    } else {
      chunks.push(decoded.value);
    }
  }
  if (!header) {
    throw new Error("Wire trace is missing header line.");
  }
  return { header, chunks };
}

export type BenchProfileId = MemoryProfileId;
