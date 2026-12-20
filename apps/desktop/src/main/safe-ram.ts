import { Data, Effect, Schema } from "effect";
import { formatUnknownError } from "./errors.ts";

const PC_BOX_REGION_NAMES = [
  "pc_box_0",
  "pc_box_1",
  "pc_box_2",
  "pc_box_3",
  "pc_box_4",
  "pc_box_5",
  "pc_box_6",
  "pc_box_7",
  "pc_box_8",
  "pc_box_9",
  "pc_box_10",
  "pc_box_11",
  "pc_box_12",
  "pc_box_13",
  "pc_box_14",
  "pc_box_15",
  "pc_box_16",
  "pc_box_17",
  "pc_box_18",
  "pc_box_19",
  "pc_box_20",
  "pc_box_21",
  "pc_box_22",
  "pc_box_23",
] as const;

export const SafeRamRegionNameSchema = Schema.Literals([
  "bag",
  "options",
  "repel",
  "trainer",
  "party",
  ...PC_BOX_REGION_NAMES,
]);
export type SafeRamRegionName = Schema.Schema.Type<typeof SafeRamRegionNameSchema>;

export const SafeRamErrorCodeSchema = Schema.Literals([
  "uneditable",
  "cas_conflict",
  "pre_write_rejected",
  "uncertain_write",
]);
export type SafeRamErrorCode = Schema.Schema.Type<typeof SafeRamErrorCodeSchema>;

export class SafeRamError extends Data.TaggedError("SafeRamError")<{
  readonly code: SafeRamErrorCode;
  readonly message: string;
  readonly cause?: unknown;
}> {
  constructor(code: SafeRamErrorCode, message: string, options?: { readonly cause?: unknown }) {
    super({
      code,
      message,
      ...(options?.cause !== undefined ? { cause: options.cause } : {}),
    });
  }
}

export function isSafeRamError(err: unknown): err is SafeRamError {
  return err instanceof SafeRamError;
}

function toSafeRamError(err: unknown, fallbackCode: SafeRamErrorCode): SafeRamError {
  if (isSafeRamError(err)) return err;
  return new SafeRamError(fallbackCode, formatUnknownError(err), { cause: err });
}

const NAMED_REGION_LABELS: Readonly<Partial<Record<SafeRamRegionName, string>>> = {
  bag: "Bag",
  options: "Options",
  repel: "Repel",
  trainer: "Trainer",
  party: "Party",
};

export function formatSafeRamRegionLabel(region: SafeRamRegionName): string {
  const named = NAMED_REGION_LABELS[region];
  if (named) return named;
  const boxIndex = PC_BOX_REGION_NAMES.findIndex((name) => name === region);
  return boxIndex >= 0 ? `PC Box ${boxIndex + 1}` : region;
}

export function pcBoxRegionName(boxIndex: number): SafeRamRegionName {
  const name = Number.isInteger(boxIndex) ? PC_BOX_REGION_NAMES[boxIndex] : undefined;
  if (!name) {
    throw new SafeRamError("pre_write_rejected", `Invalid PC box index: ${boxIndex}`);
  }
  return name;
}

export interface SafeRamBytePatch {
  readonly offset: number;
  readonly bytes: Uint8Array;
}

export interface SafeRamRegionReadResult {
  readonly region: SafeRamRegionName;
  readonly epoch: number;
  readonly regionHash: string | null;
  readonly auxKey: number | null;
  readonly canEdit: boolean;
  readonly reason: string | null;
  readonly bytes: Buffer | null;
}

export interface SafeRamWriteParams {
  readonly region: SafeRamRegionName;
  readonly expectedEpoch: number;
  readonly expectedHash: string;
  readonly patches: readonly SafeRamBytePatch[];
}

export interface SafeRamRegionClient {
  readRegion(region: SafeRamRegionName): Promise<SafeRamRegionReadResult>;
  writeRegion(params: SafeRamWriteParams): Promise<SafeRamRegionReadResult>;
}

function sanitizeToken(raw: string, label: string): string {
  const safe = raw.replaceAll(/[^a-zA-Z0-9_-]/g, "");
  if (safe.length === 0) {
    throw new SafeRamError("pre_write_rejected", `Invalid ${label} for safe RAM command.`);
  }
  return safe;
}

function validateNonOverlappingPatches(patches: readonly SafeRamBytePatch[]): void {
  const ranges: { readonly start: number; readonly end: number }[] = [];
  for (const patch of patches) {
    if (!Number.isInteger(patch.offset) || patch.offset < 0) {
      throw new SafeRamError(
        "pre_write_rejected",
        `Invalid safe RAM patch offset: ${patch.offset}`,
      );
    }
    if (patch.bytes.byteLength === 0) {
      throw new SafeRamError(
        "pre_write_rejected",
        `Safe RAM patch at offset ${patch.offset} cannot be empty.`,
      );
    }
    ranges.push({ start: patch.offset, end: patch.offset + patch.bytes.byteLength });
  }
  ranges.sort((a, b) => a.start - b.start);
  for (let i = 1; i < ranges.length; i++) {
    const prev = ranges[i - 1];
    const curr = ranges[i];
    if (prev && curr && curr.start < prev.end) {
      throw new SafeRamError(
        "pre_write_rejected",
        `Overlapping safe RAM patches at offsets ${prev.start}..${prev.end} and ${curr.start}..${curr.end}.`,
      );
    }
  }
}

export function serializeRegionReadCommand(reqId: string, region: SafeRamRegionName): string {
  const safeReqId = sanitizeToken(reqId, "reqId");
  return `READ_REGION:${safeReqId}|${region}`;
}

export function serializeSetSteadyRepelCommand(reqId: string, enabled: boolean): string {
  const safeReqId = sanitizeToken(reqId, "reqId");
  return `SET_STEADY_REPEL:${safeReqId}|${enabled ? "1" : "0"}`;
}

export function serializeRegionWriteCommand(reqId: string, params: SafeRamWriteParams): string {
  const safeReqId = sanitizeToken(reqId, "reqId");
  const safeHash = sanitizeToken(params.expectedHash, "expectedHash");
  if (!Number.isInteger(params.expectedEpoch) || params.expectedEpoch < 0) {
    throw new SafeRamError("pre_write_rejected", `Invalid expectedEpoch: ${params.expectedEpoch}`);
  }
  validateNonOverlappingPatches(params.patches);
  const parts = params.patches.map((patch) => {
    const b64 = Buffer.from(
      patch.bytes.buffer,
      patch.bytes.byteOffset,
      patch.bytes.byteLength,
    ).toString("base64");
    return `${patch.offset}:${b64}`;
  });
  return `WRITE_REGION:${safeReqId}|${params.region}|${params.expectedEpoch}|${safeHash}|${parts.join("|")}`;
}

export function buildUndoPatches(
  beforeBytes: Uint8Array,
  forwardPatches: readonly SafeRamBytePatch[],
): readonly SafeRamBytePatch[] {
  validateNonOverlappingPatches(forwardPatches);
  return forwardPatches.map((patch) => {
    const end = patch.offset + patch.bytes.byteLength;
    if (end > beforeBytes.byteLength) {
      throw new SafeRamError(
        "pre_write_rejected",
        `Patch range ${patch.offset}..${end} exceeds region buffer size (${beforeBytes.byteLength}).`,
      );
    }
    return {
      offset: patch.offset,
      bytes: Uint8Array.from(beforeBytes.subarray(patch.offset, end)),
    };
  });
}

export interface SafeRegionEditResult {
  readonly before: SafeRamRegionReadResult;
  readonly after: SafeRamRegionReadResult;
  readonly changed: boolean;
  readonly undoPatches: readonly SafeRamBytePatch[];
}

function verifyAppliedPatchesEffect(
  afterBytes: Uint8Array | null,
  patches: readonly SafeRamBytePatch[],
  region: SafeRamRegionName,
): Effect.Effect<void, SafeRamError> {
  if (!afterBytes) {
    return Effect.fail(
      new SafeRamError(
        "uncertain_write",
        `RAM write to ${region} returned no post-write bytes to verify.`,
      ),
    );
  }
  for (const patch of patches) {
    const end = patch.offset + patch.bytes.byteLength;
    if (end > afterBytes.byteLength) {
      return Effect.fail(
        new SafeRamError(
          "uncertain_write",
          `RAM write to ${region} returned truncated memory (${afterBytes.byteLength} bytes).`,
        ),
      );
    }
    for (let i = 0; i < patch.bytes.byteLength; i++) {
      if (afterBytes[patch.offset + i] !== patch.bytes[i]) {
        return Effect.fail(
          new SafeRamError(
            "uncertain_write",
            `RAM write to ${region} did not take effect at offset ${patch.offset + i}.`,
          ),
        );
      }
    }
  }
  return Effect.void;
}

function verifyWriteResultEffect(
  after: SafeRamRegionReadResult,
  expectedRegion: SafeRamRegionName,
  expectedEpoch: number,
  patches: readonly SafeRamBytePatch[],
): Effect.Effect<void, SafeRamError> {
  if (after.region !== expectedRegion) {
    return Effect.fail(
      new SafeRamError(
        "uncertain_write",
        `RAM write to ${expectedRegion} returned mismatched region ${after.region}.`,
      ),
    );
  }
  if (after.epoch !== expectedEpoch) {
    return Effect.fail(
      new SafeRamError(
        "uncertain_write",
        `RAM write to ${expectedRegion} returned mismatched epoch ${after.epoch} (expected ${expectedEpoch}).`,
      ),
    );
  }
  if (!after.regionHash) {
    return Effect.fail(
      new SafeRamError(
        "uncertain_write",
        `RAM write to ${expectedRegion} returned no post-write hash to verify.`,
      ),
    );
  }
  return verifyAppliedPatchesEffect(after.bytes, patches, expectedRegion);
}

function writeAndVerifyRegionEffect(
  client: SafeRamRegionClient,
  params: SafeRamWriteParams,
): Effect.Effect<SafeRamRegionReadResult, SafeRamError> {
  return Effect.gen(function* () {
    const after = yield* Effect.tryPromise({
      try: () => client.writeRegion(params),
      catch: (err) => toSafeRamError(err, "uncertain_write"),
    });
    yield* verifyWriteResultEffect(after, params.region, params.expectedEpoch, params.patches);
    return after;
  });
}

export function applySafeRegionEditEffect(params: {
  readonly client: SafeRamRegionClient;
  readonly region: SafeRamRegionName;
  readonly computePatches: (read: {
    readonly bytes: Buffer;
    readonly auxKey: number | null;
  }) => readonly SafeRamBytePatch[];
  readonly throwIfUneditable?: boolean;
  readonly expectedEpoch?: number;
}): Effect.Effect<SafeRegionEditResult, SafeRamError> {
  return Effect.gen(function* () {
    const before = yield* Effect.tryPromise({
      try: () => params.client.readRegion(params.region),
      catch: (err) => toSafeRamError(err, "pre_write_rejected"),
    });
    if (params.expectedEpoch !== undefined && before.epoch !== params.expectedEpoch) {
      return yield* new SafeRamError(
        "cas_conflict",
        "Savestate changed between RAM reads. Refresh and retry.",
      );
    }
    if (!before.canEdit || !before.bytes || !before.regionHash) {
      if (params.throwIfUneditable !== false) {
        return yield* new SafeRamError(
          "uneditable",
          before.reason ?? `Cannot edit ${formatSafeRamRegionLabel(params.region)} right now.`,
        );
      }
      return { before, after: before, changed: false, undoPatches: [] };
    }

    const beforeBytes = before.bytes;
    const expectedHash = before.regionHash;
    // Pass a defensive copy so an in-place mutating patcher cannot corrupt `before.bytes` or `undoPatches`.
    const computed = yield* Effect.try({
      try: () => {
        const patches = params.computePatches({
          bytes: Buffer.from(beforeBytes),
          auxKey: before.auxKey,
        });
        if (patches.length === 0) {
          const undoPatches: readonly SafeRamBytePatch[] = [];
          return { patches, undoPatches };
        }
        return { patches, undoPatches: buildUndoPatches(beforeBytes, patches) };
      },
      catch: (err) => toSafeRamError(err, "pre_write_rejected"),
    });
    if (computed.patches.length === 0) {
      return { before, after: before, changed: false, undoPatches: [] };
    }

    const after = yield* writeAndVerifyRegionEffect(params.client, {
      region: params.region,
      expectedEpoch: before.epoch,
      expectedHash,
      patches: computed.patches,
    });
    return { before, after, changed: true, undoPatches: computed.undoPatches };
  });
}

export function applySafeRegionEdit(
  params: Parameters<typeof applySafeRegionEditEffect>[0],
): Promise<SafeRegionEditResult> {
  return Effect.runPromise(applySafeRegionEditEffect(params));
}

export function undoSafeRegionEditEffect(params: {
  readonly client: SafeRamRegionClient;
  readonly region: SafeRamRegionName;
  readonly expectedEpoch: number;
  readonly expectedHash: string;
  readonly undoPatches: readonly SafeRamBytePatch[];
}): Effect.Effect<SafeRamRegionReadResult, SafeRamError> {
  return Effect.gen(function* () {
    yield* Effect.try({
      try: () => validateNonOverlappingPatches(params.undoPatches),
      catch: (err) => toSafeRamError(err, "pre_write_rejected"),
    });
    return yield* writeAndVerifyRegionEffect(params.client, {
      region: params.region,
      expectedEpoch: params.expectedEpoch,
      expectedHash: params.expectedHash,
      patches: params.undoPatches,
    });
  });
}

export function undoSafeRegionEdit(params: {
  readonly client: SafeRamRegionClient;
  readonly region: SafeRamRegionName;
  readonly expectedEpoch: number;
  readonly expectedHash: string;
  readonly undoPatches: readonly SafeRamBytePatch[];
}): Promise<SafeRamRegionReadResult> {
  return Effect.runPromise(undoSafeRegionEditEffect(params));
}
