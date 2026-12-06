import { spawn, type ChildProcess } from "node:child_process";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { createServer, type Server, type Socket } from "node:net";
import { dirname, join } from "node:path";
import { inflateRawSync } from "node:zlib";
import {
  MemoryProfileIdSchema,
  type CheckpointKind,
  type CheckpointReason,
  type LiveSessionStatus,
  type MemoryProfileId,
  type SteadyRepelStatus,
} from "@lockin/domain";
import { Data, Effect, Option, Schema } from "effect";
import bridgeCoreLua from "./lua/core.lua?raw";
import bprdRev0ProfileLua from "./lua/profiles/bprd_rev0.lua?raw";
import cpudRev0ProfileLua from "./lua/profiles/cpud_rev0.lua?raw";
import {
  SafeRamError,
  SafeRamErrorCodeSchema,
  SafeRamRegionNameSchema,
  formatSafeRamRegionLabel,
  serializeRegionReadCommand,
  serializeRegionWriteCommand,
  serializeSetSteadyRepelCommand,
  type SafeRamRegionClient,
  type SafeRamRegionName,
  type SafeRamRegionReadResult,
  type SafeRamWriteParams,
} from "./safe-ram.ts";
import { closeMainWindowGracefully, hideOwnedWindowByTitle } from "./win32-window.ts";

const PROFILE_LUA_BY_ID: Readonly<Record<MemoryProfileId, string>> = {
  cpud_rev0: cpudRev0ProfileLua,
  bprd_rev0: bprdRev0ProfileLua,
};

export class BizHawkError extends Data.TaggedError("BizHawkError")<{
  readonly message: string;
  readonly cause?: unknown;
}> {}

const MAX_MESSAGE_BYTES = 192 * 1024;
const MAX_SOCKET_BUFFER_BYTES = 256 * 1024;

export type BizHawkMemoryProfile = MemoryProfileId;

const BridgeHello = Schema.Struct({
  type: Schema.Literal("hello"),
  system: Schema.String,
  game: Schema.String,
  frame: Schema.Number,
});

const BridgeHeartbeat = Schema.Struct({
  type: Schema.Literal("heartbeat"),
  frame: Schema.Number,
});

const BridgeCheckpointSaved = Schema.Struct({
  type: Schema.Literal("checkpoint_saved"),
  path: Schema.String,
  frame: Schema.Number,
  reqId: Schema.optional(Schema.NullOr(Schema.String)),
});

const BridgeCheckpointFailed = Schema.Struct({
  type: Schema.Literal("checkpoint_failed"),
  path: Schema.String,
  message: Schema.String,
  reqId: Schema.optional(Schema.NullOr(Schema.String)),
});

const BridgeCheckpointLoaded = Schema.Struct({
  type: Schema.Literal("checkpoint_loaded"),
  path: Schema.String,
  frame: Schema.Number,
  reqId: Schema.optional(Schema.NullOr(Schema.String)),
});

const BridgeCheckpointRestoreFailed = Schema.Struct({
  type: Schema.Literal("checkpoint_restore_failed"),
  path: Schema.String,
  message: Schema.String,
  reqId: Schema.optional(Schema.NullOr(Schema.String)),
});

const BridgeFlushed = Schema.Struct({
  type: Schema.Literal("flushed"),
  frame: Schema.Number,
});

const BridgeClosing = Schema.Struct({
  type: Schema.Literal("closing"),
  frame: Schema.Number,
});

const BridgeErrorMsg = Schema.Struct({
  type: Schema.Literal("error"),
  message: Schema.String,
});

const BridgeTrainerSchema = Schema.Struct({
  tid: Schema.Number,
  sid: Schema.Number,
  badges: Schema.Number,
  bossProgressMask: Schema.optional(Schema.Number),
});

const BridgeLocationSchema = Schema.Struct({
  mapHeaderId: Schema.Number,
  warpId: Schema.Number,
  x: Schema.Number,
  z: Schema.Number,
  facing: Schema.Number,
});

const BridgeBattleSchema = Schema.Struct({
  dtoAddr: Schema.Number,
  taskFunc: Schema.Number,
  isWildTask: Schema.Boolean,
  isSafariTask: Schema.Boolean,
  isScriptedTask: Schema.Boolean,
  execState: Schema.Number,
  procState: Schema.Number,
  inLiveLoop: Schema.Boolean,
  battleType: Schema.Number,
  liveResult: Schema.NullOr(Schema.Number),
  dtoResult: Schema.Number,
  terrain: Schema.Number,
  mapLabel: Schema.Number,
  mapHeaderId: Schema.Number,
  caughtBattlerIdx: Schema.Number,
  battleStatusFlags: Schema.Number,
  activeSlots: Schema.NullOr(Schema.Array(Schema.Number)),
  trainerId: Schema.optional(Schema.NullOr(Schema.Number)),
  trainerId2: Schema.optional(Schema.NullOr(Schema.Number)),
  trainerItemsUsed: Schema.optional(Schema.NullOr(Schema.Number)),
  playerBagConsumableCount: Schema.optional(Schema.NullOr(Schema.Number)),
  playerPartyB64: Schema.NullOr(Schema.String),
  enemyPartyB64: Schema.NullOr(Schema.String),
  partnerPartyB64: Schema.NullOr(Schema.String),
  enemy2PartyB64: Schema.NullOr(Schema.String),
});

export const BridgeCpudRamSnapshot = Schema.Struct({
  type: Schema.Literal("ram_snapshot"),
  profile: Schema.Literal("cpud_rev0"),
  epoch: Schema.Number,
  seq: Schema.Number,
  frame: Schema.Number,
  reason: Schema.Literals(["init", "edge", "heartbeat", "restore"]),
  saveValid: Schema.Boolean,
  fieldActive: Schema.Boolean,
  runningFieldMap: Schema.Number,
  trainer: Schema.NullOr(BridgeTrainerSchema),
  location: Schema.NullOr(BridgeLocationSchema),
  hasPokeballs: Schema.optional(Schema.NullOr(Schema.Boolean)),
  e4HealingItemCount: Schema.optional(Schema.NullOr(Schema.Number)),
  repelSteps: Schema.optional(Schema.NullOr(Schema.Number)),
  partyB64: Schema.NullOr(Schema.String),
  battle: Schema.NullOr(BridgeBattleSchema),
});
export type BizHawkCpudRamSnapshot = Schema.Schema.Type<typeof BridgeCpudRamSnapshot>;

const BridgeBprdLocationSchema = Schema.Struct({
  mapGroup: Schema.Number,
  mapNum: Schema.Number,
  x: Schema.Number,
  y: Schema.Number,
});

const BridgeBprdBattleSchema = Schema.Struct({
  battleInstanceId: Schema.Number,
  inLiveLoop: Schema.Boolean,
  battleType: Schema.Number,
  outcome: Schema.Number,
  mapGroup: Schema.Number,
  mapNum: Schema.Number,
  battlersCount: Schema.Number,
  activeSlots: Schema.NullOr(Schema.Array(Schema.Number)),
  caughtBattlerIdx: Schema.Number,
  trainerId: Schema.optional(Schema.NullOr(Schema.Number)),
  trainerItemsUsed: Schema.optional(Schema.NullOr(Schema.Number)),
  playerBagConsumableCount: Schema.optional(Schema.NullOr(Schema.Number)),
  enemyPartyCount: Schema.Number,
  enemyPartyB64: Schema.NullOr(Schema.String),
});

export const BridgeBprdRamSnapshot = Schema.Struct({
  type: Schema.Literal("ram_snapshot"),
  profile: Schema.Literal("bprd_rev0"),
  epoch: Schema.Number,
  seq: Schema.Number,
  frame: Schema.Number,
  reason: Schema.Literals(["init", "edge", "heartbeat", "restore"]),
  saveValid: Schema.Boolean,
  fieldActive: Schema.Boolean,
  inOverworld: Schema.Boolean,
  trainer: Schema.NullOr(BridgeTrainerSchema),
  location: Schema.NullOr(BridgeBprdLocationSchema),
  hasPokeballs: Schema.optional(Schema.NullOr(Schema.Boolean)),
  e4HealingItemCount: Schema.optional(Schema.NullOr(Schema.Number)),
  repelSteps: Schema.optional(Schema.NullOr(Schema.Number)),
  partyCount: Schema.Number,
  partyB64: Schema.NullOr(Schema.String),
  battle: Schema.NullOr(BridgeBprdBattleSchema),
});
export type BizHawkBprdRamSnapshot = Schema.Schema.Type<typeof BridgeBprdRamSnapshot>;

export const BridgeRamSnapshot = Schema.Union([BridgeCpudRamSnapshot, BridgeBprdRamSnapshot]);
export type BizHawkRamSnapshot = Schema.Schema.Type<typeof BridgeRamSnapshot>;

const BridgePcBoxEntry = Schema.Struct({
  index: Schema.Number,
  dataB64: Schema.String,
});

export const BridgePcBoxesDelta = Schema.Struct({
  type: Schema.Literal("pc_boxes_delta"),
  profile: MemoryProfileIdSchema,
  epoch: Schema.Number,
  seq: Schema.Number,
  frame: Schema.Number,
  full: Schema.Boolean,
  currentBox: Schema.Number,
  boxNamesB64: Schema.NullOr(Schema.String),
  boxes: Schema.Array(BridgePcBoxEntry),
});
export type BizHawkPcBoxesDelta = Schema.Schema.Type<typeof BridgePcBoxesDelta>;

const BridgeRegionData = Schema.Struct({
  type: Schema.Literal("region_data"),
  reqId: Schema.String,
  region: SafeRamRegionNameSchema,
  epoch: Schema.Number,
  regionHash: Schema.NullOr(Schema.String),
  auxKey: Schema.optional(Schema.NullOr(Schema.Number)),
  canEdit: Schema.Boolean,
  reason: Schema.NullOr(Schema.String),
  dataB64: Schema.NullOr(Schema.String),
});

const BridgeRegionError = Schema.Struct({
  type: Schema.Literal("region_error"),
  reqId: Schema.String,
  region: Schema.optional(Schema.String),
  message: Schema.String,
  code: Schema.optional(SafeRamErrorCodeSchema),
});

const BridgeSteadyRepelState = Schema.Struct({
  type: Schema.Literal("steady_repel_state"),
  reqId: Schema.NullOr(Schema.String),
  enabled: Schema.Boolean,
  applied: Schema.Boolean,
  pending: Schema.Boolean,
  repelSteps: Schema.NullOr(Schema.Number),
  reason: Schema.NullOr(Schema.String),
});

export const BizHawkBridgeMessage = Schema.Union([
  BridgeHello,
  BridgeHeartbeat,
  BridgeCheckpointSaved,
  BridgeCheckpointFailed,
  BridgeCheckpointLoaded,
  BridgeCheckpointRestoreFailed,
  BridgeFlushed,
  BridgeClosing,
  BridgeErrorMsg,
  BridgeRamSnapshot,
  BridgePcBoxesDelta,
  BridgeRegionData,
  BridgeRegionError,
  BridgeSteadyRepelState,
]);

export type BizHawkBridgeMessage = Schema.Schema.Type<typeof BizHawkBridgeMessage>;

const decodeBridgeMessage = Schema.decodeUnknownOption(Schema.fromJsonString(BizHawkBridgeMessage));

/** Parses BizHawk SocketServer lines: `"<utf8ByteLen> <json>"` (length may include trailing `\n`) or raw `<json>`. */
export function parseBizHawkBridgeLine(line: string): Option.Option<BizHawkBridgeMessage> {
  const trimmed = line.replace(/\r$/, "");
  if (trimmed.length === 0) return Option.none();

  const prefixed = /^(\d+) (\{.*)$/.exec(trimmed);
  if (prefixed) {
    const declaredLen = Number(prefixed[1]);
    const payload = prefixed[2];
    if (!payload) return Option.none();
    const byteLen = Buffer.byteLength(payload, "utf8");
    if (declaredLen !== byteLen && declaredLen !== byteLen + 1) {
      return Option.none();
    }
    return decodeBridgeMessage(payload);
  }

  if (trimmed.startsWith("{")) {
    return decodeBridgeMessage(trimmed);
  }

  return Option.none();
}

export interface FrameParseResult {
  readonly messages: readonly BizHawkBridgeMessage[];
  readonly overflow: boolean;
  readonly protocolError: string | null;
  readonly droppedFrames: number;
}

export type BizHawkBridgeDiagnosticEvent =
  | {
      readonly kind: "lifecycle";
      readonly event:
        | "bridge_hello"
        | "checkpoint_loaded"
        | "checkpoint_restore_failed"
        | "checkpoint_saved"
        | "checkpoint_failed"
        | "bridge_disconnected"
        | "resync_sent"
        | "lua_error";
      readonly frame?: number;
      readonly detail?: string;
    }
  | {
      readonly kind: "parser_drop";
      readonly overflow: boolean;
      readonly droppedFrames: number;
      readonly reason: string;
    };

const KNOWN_SYSTEM_IDS = new Set(["NDS", "GBA", "GB", "GBC", "3DS"]);

function sanitizeSystemId(system: string): string {
  return KNOWN_SYSTEM_IDS.has(system) ? system : "unknown";
}

function classifyLuaErrorCode(message: string): string {
  if (message.startsWith("CPUD RAM probe error")) return "cpud_ram_probe_error";
  if (message.startsWith("BPRD RAM probe error")) return "bprd_ram_probe_error";
  return "bridge_error";
}

/** Incremental binary framing parser for BizHawk SocketServer `<utf8ByteLen> <payload>` streams. */
export class BizHawkFrameParser {
  #buf: Buffer = Buffer.alloc(0);

  reset(): void {
    this.#buf = Buffer.alloc(0);
  }

  push(chunk: Buffer): FrameParseResult {
    // Reject single hostile chunks far beyond any coalesced burst before concatenating.
    if (chunk.length > MAX_SOCKET_BUFFER_BYTES * 8) {
      this.reset();
      return { messages: [], overflow: true, protocolError: null, droppedFrames: 1 };
    }
    this.#buf = this.#buf.length === 0 ? chunk : Buffer.concat([this.#buf, chunk]);

    const messages: BizHawkBridgeMessage[] = [];
    let droppedFrames = 0;
    let offset = 0;

    while (offset < this.#buf.length) {
      while (
        offset < this.#buf.length &&
        (this.#buf[offset] === 0x0a || this.#buf[offset] === 0x0d)
      ) {
        offset++;
      }
      if (offset >= this.#buf.length) break;

      const firstByte = this.#buf[offset] ?? 0;

      // Length-prefixed BizHawk wire frame: `<decimalByteLen> <exact utf8 bytes>`
      if (firstByte >= 0x30 && firstByte <= 0x39) {
        const spaceIdx = this.#buf.indexOf(0x20, offset);
        if (spaceIdx === -1) {
          if (this.#buf.length - offset > 10) {
            this.reset();
            return {
              messages,
              overflow: false,
              protocolError: "Malformed length prefix from BizHawk bridge.",
              droppedFrames: droppedFrames + 1,
            };
          }
          break;
        }
        const lenStr = this.#buf.subarray(offset, spaceIdx).toString("ascii");
        if (!/^\d{1,7}$/.test(lenStr)) {
          this.reset();
          return {
            messages,
            overflow: false,
            protocolError: "Non-numeric length prefix from BizHawk bridge.",
            droppedFrames: droppedFrames + 1,
          };
        }
        const declaredLen = Number(lenStr);
        if (declaredLen <= 0 || declaredLen > MAX_MESSAGE_BYTES) {
          this.reset();
          return {
            messages,
            overflow: true,
            protocolError: `BizHawk bridge frame size ${declaredLen} exceeds limit.`,
            droppedFrames: droppedFrames + 1,
          };
        }
        const payloadStart = spaceIdx + 1;
        const payloadEnd = payloadStart + declaredLen;
        if (payloadEnd > this.#buf.length) {
          break;
        }
        const payload = this.#buf.subarray(payloadStart, payloadEnd).toString("utf8").trim();
        const parsed = decodeBridgeMessage(payload);
        if (Option.isNone(parsed)) {
          this.reset();
          return {
            messages,
            overflow: false,
            protocolError: "Corrupted or invalid frame payload from BizHawk bridge.",
            droppedFrames: droppedFrames + 1,
          };
        }
        messages.push(parsed.value);
        offset = payloadEnd;
        continue;
      }

      // Raw newline-delimited JSON fallback
      if (firstByte === 0x7b) {
        const nlIdx = this.#buf.indexOf(0x0a, offset);
        if (nlIdx === -1) break;
        const line = this.#buf.subarray(offset, nlIdx).toString("utf8").trim();
        const parsed = decodeBridgeMessage(line);
        if (Option.isSome(parsed)) {
          messages.push(parsed.value);
        } else {
          droppedFrames += 1;
        }
        offset = nlIdx + 1;
        continue;
      }

      // Unexpected byte; resync at next newline if present, otherwise discard.
      const nextNl = this.#buf.indexOf(0x0a, offset);
      if (nextNl === -1) {
        this.reset();
        return {
          messages,
          overflow: false,
          protocolError: "Unexpected framing byte from BizHawk bridge.",
          droppedFrames: droppedFrames + 1,
        };
      }
      droppedFrames += 1;
      offset = nextNl + 1;
    }

    if (offset > 0) {
      this.#buf = offset >= this.#buf.length ? Buffer.alloc(0) : this.#buf.subarray(offset);
    }

    if (this.#buf.length > MAX_SOCKET_BUFFER_BYTES) {
      this.reset();
      return { messages, overflow: true, protocolError: null, droppedFrames: droppedFrames + 1 };
    }

    return { messages, overflow: false, protocolError: null, droppedFrames };
  }
}

const JsonObjectSchema = Schema.Record(Schema.String, Schema.Unknown);
const JsonObjectFromString = Schema.fromJsonString(JsonObjectSchema);
const decodeJsonObject = Schema.decodeUnknownEffect(JsonObjectFromString);

const PathEntrySchema = Schema.Struct({
  Type: Schema.optional(Schema.String),
  Path: Schema.optional(Schema.String),
  System: Schema.optional(Schema.String),
});

const PathEntriesSectionSchema = Schema.Struct({
  Paths: Schema.Array(PathEntrySchema),
});

const decodePathEntries = Schema.decodeUnknownOption(PathEntriesSectionSchema);

type MutablePathEntry = {
  Type?: string;
  Path?: string;
  System?: string;
};

interface OverriddenPathBackup {
  readonly system: string;
  readonly type: string;
  readonly originalPath: string | null;
}

interface CheckpointSyncBackup {
  readonly coreKey: string;
  readonly hadCoreSyncSettings: boolean;
  readonly hadOriginalEntry: boolean;
  readonly originalEntry: unknown;
  readonly appliedEntry: Record<string, unknown>;
}

export interface BizHawkPrefSnapshot {
  readonly attemptConfigPath: string;
  readonly prefsPath: string;
  readonly overriddenPaths: readonly OverriddenPathBackup[];
  readonly mutedForSession: boolean;
  readonly hadSoundEnabled: boolean;
  readonly originalSoundEnabled: unknown;
  readonly hadRunLuaDuringTurbo: boolean;
  readonly originalRunLuaDuringTurbo: unknown;
  readonly hadSingleInstanceMode: boolean;
  readonly originalSingleInstanceMode: unknown;
  readonly hadRecentRoms: boolean;
  readonly originalRecentRoms: unknown;
  readonly hadRecentLua: boolean;
  readonly originalRecentLua: unknown;
  readonly checkpointSyncBackup: CheckpointSyncBackup | null;
}

function isEnoent(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === "ENOENT"
  );
}

function readJsonObjectFile(
  filePath: string,
): Effect.Effect<Option.Option<Record<string, unknown>>, BizHawkError> {
  return Effect.tryPromise({
    try: async () => {
      try {
        return Option.some(await readFile(filePath, "utf8"));
      } catch (err) {
        if (isEnoent(err)) return Option.none<string>();
        throw err;
      }
    },
    catch: (cause) =>
      new BizHawkError({ message: `Failed to read BizHawk config: ${filePath}`, cause }),
  }).pipe(
    Effect.flatMap((maybeRaw) =>
      Option.isNone(maybeRaw)
        ? Effect.succeed(Option.none<Record<string, unknown>>())
        : decodeJsonObject(maybeRaw.value).pipe(
            Effect.map((obj) => Option.some<Record<string, unknown>>({ ...obj })),
            Effect.mapError(
              (cause) =>
                new BizHawkError({
                  message: `BizHawk config is corrupted or invalid JSON: ${filePath}`,
                  cause,
                }),
            ),
          ),
    ),
  );
}

function writeJsonAtomic(
  filePath: string,
  data: Record<string, unknown>,
): Effect.Effect<void, BizHawkError> {
  return Effect.tryPromise({
    try: async () => {
      await mkdir(dirname(filePath), { recursive: true });
      const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
      await writeFile(tmpPath, `${JSON.stringify(data, null, 2)}\n`, "utf8");
      await rename(tmpPath, filePath);
    },
    catch: (cause) =>
      new BizHawkError({ message: `Failed to write BizHawk config: ${filePath}`, cause }),
  });
}

function clonePathEntries(source: Record<string, unknown>): MutablePathEntry[] {
  const decoded = decodePathEntries(source["PathEntries"]);
  if (Option.isNone(decoded)) return [];
  return decoded.value.Paths.map((p) => {
    const copy: MutablePathEntry = {};
    if (p.Type !== undefined) copy.Type = p.Type;
    if (p.Path !== undefined) copy.Path = p.Path;
    if (p.System !== undefined) copy.System = p.System;
    return copy;
  });
}

function withPathEntries(
  source: Record<string, unknown>,
  paths: readonly MutablePathEntry[],
): Record<string, unknown> {
  const existingSection = source["PathEntries"];
  const baseSection =
    typeof existingSection === "object" &&
    existingSection !== null &&
    !Array.isArray(existingSection)
      ? existingSection
      : {};
  return {
    ...source,
    PathEntries: {
      ...baseSection,
      Paths: paths,
    },
  };
}

const decodeRecord = Schema.decodeUnknownOption(Schema.Record(Schema.String, Schema.Unknown));
const decodeCheckpointSyncEnvelope = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      o: Schema.Record(Schema.String, Schema.Unknown),
    }),
  ),
);

function extractZipEntryFromBuffer(zip: Buffer, entryName: string): Buffer | null {
  if (zip.length < 22) return null;
  const minEocdOffset = Math.max(0, zip.length - 65_557);
  let eocdOffset = -1;
  for (let i = zip.length - 22; i >= minEocdOffset; i--) {
    if (zip.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) return null;

  const cdSize = zip.readUInt32LE(eocdOffset + 12);
  const cdOffset = zip.readUInt32LE(eocdOffset + 16);
  const cdEnd = cdOffset + cdSize;
  if (cdEnd > zip.length) return null;

  let pos = cdOffset;
  while (pos + 46 <= cdEnd) {
    if (zip.readUInt32LE(pos) !== 0x02014b50) break;
    const method = zip.readUInt16LE(pos + 10);
    const compressedSize = zip.readUInt32LE(pos + 20);
    const nameLen = zip.readUInt16LE(pos + 28);
    const extraLen = zip.readUInt16LE(pos + 30);
    const commentLen = zip.readUInt16LE(pos + 32);
    const localHeaderOffset = zip.readUInt32LE(pos + 42);
    const entryEnd = pos + 46 + nameLen + extraLen + commentLen;
    if (entryEnd > cdEnd) break;

    const name = zip.subarray(pos + 46, pos + 46 + nameLen).toString("utf8");
    if (name === entryName) {
      if (localHeaderOffset + 30 > zip.length) return null;
      if (zip.readUInt32LE(localHeaderOffset) !== 0x04034b50) return null;
      const lhNameLen = zip.readUInt16LE(localHeaderOffset + 26);
      const lhExtraLen = zip.readUInt16LE(localHeaderOffset + 28);
      const dataStart = localHeaderOffset + 30 + lhNameLen + lhExtraLen;
      const dataEnd = dataStart + compressedSize;
      if (dataEnd > zip.length) return null;
      const raw = zip.subarray(dataStart, dataEnd);
      if (method === 0) return raw;
      if (method === 8) return inflateRawSync(raw);
      return null;
    }
    pos = entryEnd;
  }
  return null;
}

export interface CheckpointCoreSyncSettings {
  readonly coreKey: string;
  readonly syncSettings: Record<string, unknown>;
}

/** Reads `SyncSettings.json` from a BizHawk `.state` zip so restored sessions match the saved core settings. */
export async function readCheckpointSyncSettings(
  checkpointPath: string,
): Promise<CheckpointCoreSyncSettings | null> {
  try {
    const zip = await readFile(checkpointPath);
    const entry = extractZipEntryFromBuffer(zip, "SyncSettings.json");
    if (!entry) return null;
    const decoded = decodeCheckpointSyncEnvelope(entry.toString("utf8"));
    if (Option.isNone(decoded)) return null;
    const obj = decoded.value.o;
    const typeField = obj["$type"];
    if (typeof typeField !== "string") return null;
    const plusIdx = typeField.indexOf("+");
    if (plusIdx <= 0) return null;
    const coreKey = typeField.slice(0, plusIdx).trim();
    if (coreKey.length === 0) return null;
    return { coreKey, syncSettings: { ...obj } };
  } catch {
    return null;
  }
}

function jsonValuesEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((item, idx) => jsonValuesEqual(item, b[idx]));
  }
  if (typeof a === "object" && typeof b === "object") {
    const recA = decodeRecord(a);
    const recB = decodeRecord(b);
    if (Option.isNone(recA) || Option.isNone(recB)) return false;
    const keysA = Object.keys(recA.value);
    const keysB = Object.keys(recB.value);
    if (keysA.length !== keysB.length) return false;
    return keysA.every(
      (key) => key in recB.value && jsonValuesEqual(recA.value[key], recB.value[key]),
    );
  }
  return false;
}

export function prepareAttemptBizHawkConfig(
  bizhawkExePath: string,
  dataDir: string,
  attemptDir: string,
  headlessMute = false,
  restoreCheckpointPath: string | null = null,
): Effect.Effect<BizHawkPrefSnapshot, BizHawkError> {
  return Effect.gen(function* () {
    const savesDir = join(attemptDir, "saves");
    const checkpointsDir = join(attemptDir, "checkpoints");
    yield* Effect.tryPromise({
      try: async () => {
        await mkdir(savesDir, { recursive: true });
        await mkdir(checkpointsDir, { recursive: true });
      },
      catch: (cause) =>
        new BizHawkError({ message: "Failed to create attempt save directories.", cause }),
    });

    const bizhawkDir = dirname(bizhawkExePath);
    const prefsPath = join(dataDir, "bizhawk-preferences.ini");
    const stockConfigPath = join(bizhawkDir, "config.ini");

    const maybePrefs = yield* readJsonObjectFile(prefsPath);
    let basePrefs: Record<string, unknown>;
    if (Option.isSome(maybePrefs)) {
      basePrefs = maybePrefs.value;
    } else {
      const maybeStock = yield* readJsonObjectFile(stockConfigPath);
      basePrefs = Option.isSome(maybeStock) ? maybeStock.value : {};
      yield* writeJsonAtomic(prefsPath, basePrefs);
    }

    const overrides = [
      { system: "Global_NULL", type: "Base", path: bizhawkDir },
      { system: "GBA", type: "Save RAM", path: savesDir },
      { system: "GBA", type: "Savestates", path: checkpointsDir },
      { system: "NDS", type: "Save RAM", path: savesDir },
      { system: "NDS", type: "Savestates", path: checkpointsDir },
    ] as const;

    const paths = clonePathEntries(basePrefs);
    const overriddenPaths: OverriddenPathBackup[] = [];
    for (const ov of overrides) {
      const existing = paths.find((p) => p.System === ov.system && p.Type === ov.type);
      overriddenPaths.push({
        system: ov.system,
        type: ov.type,
        originalPath: existing?.Path ?? null,
      });
      if (existing) {
        existing.Path = ov.path;
      } else {
        paths.push({ System: ov.system, Type: ov.type, Path: ov.path });
      }
    }

    const attemptConfig = withPathEntries(basePrefs, paths);

    // Align the restored core's SyncSettings to the attempt checkpoint so changing settings in
    // another attempt cannot trigger BizHawk sync-settings or Waterbox MemoryBlock mismatches.
    let checkpointSyncBackup: CheckpointSyncBackup | null = null;
    if (restoreCheckpointPath) {
      const checkpointSync = yield* Effect.promise(() =>
        readCheckpointSyncSettings(restoreCheckpointPath),
      );
      if (checkpointSync) {
        const hadCoreSyncSettings = "CoreSyncSettings" in basePrefs;
        const existingSyncOpt = decodeRecord(basePrefs["CoreSyncSettings"]);
        const baseSyncMap = Option.isSome(existingSyncOpt) ? existingSyncOpt.value : {};
        const hadOriginalEntry = checkpointSync.coreKey in baseSyncMap;
        const originalEntry = baseSyncMap[checkpointSync.coreKey];
        attemptConfig["CoreSyncSettings"] = {
          ...baseSyncMap,
          [checkpointSync.coreKey]: checkpointSync.syncSettings,
        };
        checkpointSyncBackup = {
          coreKey: checkpointSync.coreKey,
          hadCoreSyncSettings,
          hadOriginalEntry,
          originalEntry,
          appliedEntry: checkpointSync.syncSettings,
        };
      }
    }

    attemptConfig["RunLuaDuringTurbo"] = true;
    attemptConfig["SingleInstanceMode"] = false;
    if (headlessMute) {
      attemptConfig["SoundEnabled"] = false;
    }

    const attemptConfigPath = join(attemptDir, "bizhawk-config.ini");
    yield* writeJsonAtomic(attemptConfigPath, attemptConfig);

    return {
      attemptConfigPath,
      prefsPath,
      overriddenPaths,
      mutedForSession: headlessMute,
      hadSoundEnabled: "SoundEnabled" in basePrefs,
      originalSoundEnabled: basePrefs["SoundEnabled"],
      hadRunLuaDuringTurbo: "RunLuaDuringTurbo" in basePrefs,
      originalRunLuaDuringTurbo: basePrefs["RunLuaDuringTurbo"],
      hadSingleInstanceMode: "SingleInstanceMode" in basePrefs,
      originalSingleInstanceMode: basePrefs["SingleInstanceMode"],
      hadRecentRoms: "RecentRoms" in basePrefs,
      originalRecentRoms: basePrefs["RecentRoms"],
      hadRecentLua: "RecentLua" in basePrefs,
      originalRecentLua: basePrefs["RecentLua"],
      checkpointSyncBackup,
    };
  });
}

export function syncBackBizHawkPreferences(
  snapshot: BizHawkPrefSnapshot,
): Effect.Effect<void, BizHawkError> {
  return Effect.gen(function* () {
    const maybeUpdated = yield* readJsonObjectFile(snapshot.attemptConfigPath);
    if (Option.isNone(maybeUpdated)) {
      return yield* Effect.fail(
        new BizHawkError({
          message: `Attempt BizHawk config missing on exit: ${snapshot.attemptConfigPath}`,
        }),
      );
    }

    const updated = maybeUpdated.value;
    const paths = clonePathEntries(updated);
    for (const backup of snapshot.overriddenPaths) {
      const idx = paths.findIndex((p) => p.System === backup.system && p.Type === backup.type);
      if (backup.originalPath === null) {
        if (idx >= 0) paths.splice(idx, 1);
      } else if (idx >= 0 && paths[idx]) {
        paths[idx].Path = backup.originalPath;
      } else {
        paths.push({ System: backup.system, Type: backup.type, Path: backup.originalPath });
      }
    }

    const sanitized = withPathEntries(updated, paths);

    if (snapshot.mutedForSession) {
      if (snapshot.hadSoundEnabled) {
        sanitized["SoundEnabled"] = snapshot.originalSoundEnabled;
      } else {
        delete sanitized["SoundEnabled"];
      }
    }

    if (snapshot.hadRunLuaDuringTurbo) {
      sanitized["RunLuaDuringTurbo"] = snapshot.originalRunLuaDuringTurbo;
    } else {
      delete sanitized["RunLuaDuringTurbo"];
    }

    if (snapshot.hadSingleInstanceMode) {
      sanitized["SingleInstanceMode"] = snapshot.originalSingleInstanceMode;
    } else {
      delete sanitized["SingleInstanceMode"];
    }

    if (snapshot.hadRecentRoms) {
      sanitized["RecentRoms"] = snapshot.originalRecentRoms;
    } else {
      delete sanitized["RecentRoms"];
    }

    if (snapshot.hadRecentLua) {
      sanitized["RecentLua"] = snapshot.originalRecentLua;
    } else {
      delete sanitized["RecentLua"];
    }

    if (snapshot.checkpointSyncBackup) {
      const backup = snapshot.checkpointSyncBackup;
      const updatedSyncOpt = decodeRecord(sanitized["CoreSyncSettings"]);
      if (Option.isSome(updatedSyncOpt)) {
        const currentEntry = updatedSyncOpt.value[backup.coreKey];
        if (jsonValuesEqual(currentEntry, backup.appliedEntry)) {
          const nextSync = { ...updatedSyncOpt.value };
          if (backup.hadOriginalEntry) {
            nextSync[backup.coreKey] = backup.originalEntry;
          } else {
            delete nextSync[backup.coreKey];
          }
          if (!backup.hadCoreSyncSettings && Object.keys(nextSync).length === 0) {
            delete sanitized["CoreSyncSettings"];
          } else {
            sanitized["CoreSyncSettings"] = nextSync;
          }
        }
      }
    }

    return yield* writeJsonAtomic(snapshot.prefsPath, sanitized);
  });
}

function buildBridgeConfigLua(
  restoreCheckpointPath: string | null,
  memoryProfile: BizHawkMemoryProfile | null,
  profileFile: string | null,
): string {
  const restoreLiteral = restoreCheckpointPath
    ? JSON.stringify(restoreCheckpointPath.replaceAll("\\", "/"))
    : "nil";
  const profileLiteral = memoryProfile ? JSON.stringify(memoryProfile) : "nil";
  const profileFileLiteral = profileFile ? JSON.stringify(profileFile) : "nil";
  return `return { restorePath = ${restoreLiteral}, profile = ${profileLiteral}, profileFile = ${profileFileLiteral} }\n`;
}

export type PersistedSteadyRepelMode = "off" | "on" | "pending_clear";

export interface CheckpointSaveOptions {
  readonly kind?: CheckpointKind;
  readonly reason?: CheckpointReason;
  readonly label?: string | null;
}

export interface CheckpointSavedInfo {
  readonly checkpointPath: string;
  readonly sizeBytes: number;
  readonly atMs: number;
  readonly frame: number;
  readonly kind: CheckpointKind;
  readonly reason: CheckpointReason;
  readonly label: string | null;
}

export interface BizHawkLaunchOptions {
  readonly bizhawkExePath: string;
  readonly dataDir: string;
  readonly challengeId: string;
  readonly attemptId: string;
  readonly attemptDir: string;
  readonly romPath: string;
  readonly restoreCheckpointPath: string | null;
  readonly memoryProfile?: BizHawkMemoryProfile | null;
  readonly initialSteadyRepelMode?: PersistedSteadyRepelMode;
  readonly headlessMute?: boolean;
  readonly onStatusChange: (status: LiveSessionStatus) => void;
  readonly onCheckpointSaved: (info: CheckpointSavedInfo) => Promise<void>;
  readonly onRamSnapshot?: (snapshot: BizHawkRamSnapshot) => void;
  readonly onPcBoxesDelta?: (delta: BizHawkPcBoxesDelta) => void;
  readonly onBridgeEvent?: (event: BizHawkBridgeDiagnosticEvent) => void;
}

export function createIdleSessionStatus(): LiveSessionStatus {
  return {
    state: "idle",
    challengeId: null,
    attemptId: null,
    backend: null,
    memoryProfile: null,
    frameCount: 0,
    emulatorGameName: null,
    connectedAtMs: null,
    lastHeartbeatMs: null,
    lastCheckpointPath: null,
    lastCheckpointAtMs: null,
    lastCheckpointKind: null,
    lastCheckpointLabel: null,
    restoreFailed: false,
    errorMessage: null,
    steadyRepel: {
      enabled: false,
      pending: false,
      reason: null,
    },
  };
}

export class BizHawkSession implements SafeRamRegionClient {
  readonly #options: BizHawkLaunchOptions;
  #server: Server | null = null;
  #socket: Socket | null = null;
  #child: ChildProcess | null = null;
  #prefSnapshot: BizHawkPrefSnapshot | null = null;
  #frameParser = new BizHawkFrameParser();
  #luaConsoleHidden = false;
  #hideConsoleTimer: NodeJS.Timeout | null = null;
  #prefsSyncPromise: Promise<void> | null = null;
  #exitedPromise: Promise<void> = Promise.resolve();
  #resolveExited: (() => void) | null = null;
  #isClosing = false;
  #checkpointLoaded = false;
  #profileLoadError: string | null = null;
  #lastLivenessEmitMs = 0;
  #status: LiveSessionStatus;
  #steadyRepelSyncMode: PersistedSteadyRepelMode;
  #regionReqSeq = 0;
  #steadyRepelReqSeq = 0;
  #checkpointSeq = 0;
  readonly #pendingRegionReqs = new Map<
    string,
    {
      readonly region: SafeRamRegionName;
      readonly kind: "read" | "write";
      readonly resolve: (result: SafeRamRegionReadResult) => void;
      readonly reject: (err: Error) => void;
      readonly timer: NodeJS.Timeout;
    }
  >();
  readonly #pendingSteadyRepelReqs = new Map<
    string,
    {
      readonly resolve: (status: SteadyRepelStatus) => void;
      readonly reject: (err: Error) => void;
      readonly timer: NodeJS.Timeout;
    }
  >();
  #pendingCheckpoint: {
    readonly reqId: string;
    readonly path: string;
    readonly kind: CheckpointKind;
    readonly reason: CheckpointReason;
    readonly label: string | null;
    readonly resolve: (path: string) => void;
    readonly reject: (err: Error) => void;
    readonly timer: NodeJS.Timeout;
  } | null = null;
  #pendingLoad: {
    readonly reqId: string;
    readonly path: string;
    readonly kind: CheckpointKind | null;
    readonly label: string | null;
    readonly createdAtMs: number | null;
    readonly resolve: (result: { readonly frame: number; readonly atMs: number }) => void;
    readonly reject: (err: Error) => void;
    readonly timer: NodeJS.Timeout;
  } | null = null;

  constructor(options: BizHawkLaunchOptions) {
    this.#options = options;
    const initialMode: PersistedSteadyRepelMode = options.memoryProfile
      ? (options.initialSteadyRepelMode ?? "off")
      : "off";
    this.#steadyRepelSyncMode = initialMode;
    this.#status = {
      ...createIdleSessionStatus(),
      state: "launching",
      challengeId: options.challengeId,
      attemptId: options.attemptId,
      backend: "bizhawk",
      memoryProfile: options.memoryProfile ?? null,
      lastCheckpointPath: options.restoreCheckpointPath,
      steadyRepel: {
        enabled: initialMode === "on",
        pending: initialMode !== "off",
        reason: null,
      },
    };
  }

  get status(): LiveSessionStatus {
    return this.#status;
  }

  isCheckpointBusy(): boolean {
    return this.#pendingCheckpoint !== null || this.#pendingLoad !== null;
  }

  requestResync(): void {
    this.#sendCommand("RESYNC");
  }

  #sendRegionRequest(
    region: SafeRamRegionName,
    kind: "read" | "write",
    buildCommand: (reqId: string) => string,
  ): Promise<SafeRamRegionReadResult> {
    const socket = this.#socket;
    if (!socket || socket.destroyed || this.#status.state !== "connected") {
      return Promise.reject(
        new SafeRamError("pre_write_rejected", "BizHawk bridge is not connected."),
      );
    }
    const reqId = `reg_${++this.#regionReqSeq}`;
    const label = formatSafeRamRegionLabel(region);
    return new Promise<SafeRamRegionReadResult>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.#pendingRegionReqs.delete(reqId)) {
          reject(
            new SafeRamError(
              kind === "write" ? "uncertain_write" : "pre_write_rejected",
              kind === "write"
                ? `${label} write timed out (emulator may be paused) — outcome unknown; unpause and refresh before retrying.`
                : `${label} read timed out waiting for BizHawk (make sure emulation is not paused).`,
            ),
          );
        }
      }, 6_000);
      this.#pendingRegionReqs.set(reqId, { region, kind, resolve, reject, timer });
      try {
        this.#sendCommand(buildCommand(reqId));
      } catch (err) {
        clearTimeout(timer);
        this.#pendingRegionReqs.delete(reqId);
        reject(
          new SafeRamError("pre_write_rejected", err instanceof Error ? err.message : String(err), {
            cause: err,
          }),
        );
      }
    });
  }

  readRegion(region: SafeRamRegionName): Promise<SafeRamRegionReadResult> {
    return this.#sendRegionRequest(region, "read", (reqId) =>
      serializeRegionReadCommand(reqId, region),
    );
  }

  writeRegion(params: SafeRamWriteParams): Promise<SafeRamRegionReadResult> {
    return this.#sendRegionRequest(params.region, "write", (reqId) =>
      serializeRegionWriteCommand(reqId, params),
    );
  }

  setSteadyRepel(enabled: boolean): Promise<SteadyRepelStatus> {
    const socket = this.#socket;
    if (!socket || socket.destroyed || this.#status.state !== "connected") {
      return Promise.reject(new Error("BizHawk bridge is not connected."));
    }
    this.#steadyRepelSyncMode = enabled ? "on" : "pending_clear";
    const reqId = `repel_${++this.#steadyRepelReqSeq}`;
    return new Promise<SteadyRepelStatus>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.#pendingSteadyRepelReqs.delete(reqId)) {
          reject(
            new Error(
              "Timed out waiting for BizHawk to update Steady Repel (make sure emulation is not paused).",
            ),
          );
        }
      }, 6_000);
      this.#pendingSteadyRepelReqs.set(reqId, { resolve, reject, timer });
      try {
        this.#sendCommand(serializeSetSteadyRepelCommand(reqId, enabled));
      } catch (err) {
        clearTimeout(timer);
        this.#pendingSteadyRepelReqs.delete(reqId);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  #emit(patch: Partial<LiveSessionStatus>): void {
    this.#status = { ...this.#status, ...patch };
    this.#lastLivenessEmitMs = Date.now();
    this.#options.onStatusChange(this.#status);
  }

  #emitConnectedLiveness(frame: number, now: number): void {
    const wasConnected = this.#status.state === "connected";
    const patch: Partial<LiveSessionStatus> = {
      state: "connected",
      frameCount: frame,
      connectedAtMs: this.#status.connectedAtMs ?? now,
      lastHeartbeatMs: now,
    };
    this.#status = { ...this.#status, ...patch };
    if (!wasConnected || now - this.#lastLivenessEmitMs >= 1000) {
      this.#lastLivenessEmitMs = now;
      this.#options.onStatusChange(this.#status);
    }
  }

  async start(): Promise<void> {
    const exeInfo = await stat(this.#options.bizhawkExePath).catch(() => null);
    if (!exeInfo?.isFile()) {
      throw new Error(`BizHawk executable not found at: ${this.#options.bizhawkExePath}`);
    }

    const prefSnapshot = await Effect.runPromise(
      prepareAttemptBizHawkConfig(
        this.#options.bizhawkExePath,
        this.#options.dataDir,
        this.#options.attemptDir,
        this.#options.headlessMute ?? false,
        this.#options.restoreCheckpointPath,
      ),
    );
    this.#prefSnapshot = prefSnapshot;

    const configLuaPath = join(this.#options.attemptDir, "bridge-config.lua");
    const bridgeLuaPath = join(this.#options.attemptDir, "lockin-bridge.lua");
    const profileLuaPath = join(this.#options.attemptDir, "bridge-profile.lua");
    const activeProfileId = this.#options.memoryProfile ?? null;
    const profileLua = activeProfileId ? PROFILE_LUA_BY_ID[activeProfileId] : null;
    const profileFileName = profileLua ? "bridge-profile.lua" : null;
    await writeFile(
      configLuaPath,
      buildBridgeConfigLua(this.#options.restoreCheckpointPath, activeProfileId, profileFileName),
      "utf8",
    );
    await writeFile(bridgeLuaPath, bridgeCoreLua, "utf8");
    if (profileLua) {
      await writeFile(profileLuaPath, profileLua, "utf8");
    } else {
      await rm(profileLuaPath, { force: true });
    }

    const port = await this.#startTcpServer();
    this.#emit({ state: "launching" });

    this.#exitedPromise = new Promise<void>((resolvePromise) => {
      this.#resolveExited = resolvePromise;
    });

    const args = [
      `--config=${prefSnapshot.attemptConfigPath}`,
      "--socket_ip=127.0.0.1",
      `--socket_port=${port}`,
      `--lua=${bridgeLuaPath}`,
      this.#options.romPath,
    ];

    const child = spawn(this.#options.bizhawkExePath, args, {
      cwd: dirname(this.#options.bizhawkExePath),
      stdio: "ignore",
    });
    this.#child = child;

    child.once("error", (error) => {
      this.#child = null;
      this.#rejectPending(new Error(`BizHawk process error: ${error.message}`));
      this.#cleanupNetworkAndTimers();
      this.#markExited();
      this.#emit({
        ...createIdleSessionStatus(),
        state: "error",
        errorMessage: `BizHawk failed to launch: ${error.message}`,
      });
    });

    child.once("exit", (code, signal) => {
      const wasClosing = this.#isClosing;
      const prevRestoreFailed = this.#status.restoreFailed;
      const prevErrorMessage = this.#status.errorMessage;
      this.#child = null;
      this.#rejectPending(new Error("BizHawk exited before checkpoint completed."));
      this.#cleanupNetworkAndTimers();
      this.#markExited();

      const crashed = !wasClosing && ((code !== null && code !== 0) || signal !== null);
      const exitDetail =
        code !== null
          ? `0x${(code >>> 0).toString(16).toUpperCase()}`
          : (signal ?? "unknown signal");
      const crashMessage = crashed
        ? prevRestoreFailed && prevErrorMessage
          ? `BizHawk crashed (${exitDetail}) after checkpoint restore failed. ${prevErrorMessage}`
          : this.#options.restoreCheckpointPath && !this.#checkpointLoaded
            ? `BizHawk crashed (${exitDetail}) while restoring the saved checkpoint. Its core sync settings may not match the state snapshot.`
            : `BizHawk exited unexpectedly (${exitDetail}).`
        : null;

      void this.#persistUserPreferences()
        .then((syncErr) => {
          if (crashMessage) {
            this.#emit({
              ...createIdleSessionStatus(),
              state: "error",
              errorMessage: crashMessage,
            });
          } else if (syncErr) {
            this.#emit({
              ...createIdleSessionStatus(),
              errorMessage: `BizHawk closed, but saving preferences failed: ${syncErr}`,
            });
          } else {
            this.#emit(createIdleSessionStatus());
          }
        })
        .catch(() => {
          this.#emit(
            crashMessage
              ? { ...createIdleSessionStatus(), state: "error", errorMessage: crashMessage }
              : createIdleSessionStatus(),
          );
        });
    });
  }

  #assertReadyForCheckpoint(requireRestoreOk: boolean, disconnectedMessage: string): void {
    if (!this.#socket || this.#socket.destroyed || this.#status.state !== "connected") {
      throw new Error(disconnectedMessage);
    }
    if (requireRestoreOk && this.#status.restoreFailed) {
      throw new Error(
        "Checkpoint restore failed on startup. Refusing to overwrite progress; close without saving first.",
      );
    }
    if (this.#pendingCheckpoint || this.#pendingLoad) {
      throw new Error("A checkpoint operation is already in progress.");
    }
  }

  async saveCheckpoint(options?: CheckpointSaveOptions): Promise<string> {
    this.#assertReadyForCheckpoint(true, "BizHawk bridge is not connected.");

    const kind: CheckpointKind = options?.kind ?? "manual";
    const reason: CheckpointReason = options?.reason ?? (kind === "auto" ? "periodic" : "manual");
    const label = options?.label ?? (kind === "auto" ? "Periodic" : "Manual");
    const prefix = kind === "auto" ? "auto" : "cp";
    const checkpointsDir = join(this.#options.attemptDir, "checkpoints");
    await mkdir(checkpointsDir, { recursive: true });

    this.#assertReadyForCheckpoint(true, "BizHawk disconnected before save command was sent.");

    const seq = ++this.#checkpointSeq;
    const reqId = `save_${seq}`;
    const targetPath = join(checkpointsDir, `${prefix}-${Date.now()}-${seq}.state`).replaceAll(
      "\\",
      "/",
    );
    // Use a 9s Lua deadline strictly under the 10s Node timeout so paused queued commands expire safely.
    const deadlineSec = Math.floor(Date.now() / 1000) + 9;

    return new Promise<string>((resolvePending, rejectPending) => {
      const timer = setTimeout(() => {
        if (this.#pendingCheckpoint?.reqId === reqId) {
          this.#pendingCheckpoint = null;
          rejectPending(
            new Error(
              "Checkpoint save timed out waiting for BizHawk (make sure emulation is not paused).",
            ),
          );
        }
      }, 10_000);

      this.#pendingCheckpoint = {
        reqId,
        path: targetPath,
        kind,
        reason,
        label,
        resolve: resolvePending,
        reject: rejectPending,
        timer,
      };

      try {
        this.#sendCommand(`SAVE:${reqId}|${deadlineSec}|${targetPath}`);
      } catch (err) {
        clearTimeout(timer);
        this.#pendingCheckpoint = null;
        rejectPending(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  async loadCheckpoint(
    checkpointPath: string,
    metadata?: {
      readonly kind?: CheckpointKind | null;
      readonly label?: string | null;
      readonly createdAtMs?: number | null;
    },
  ): Promise<{ readonly frame: number; readonly atMs: number }> {
    this.#assertReadyForCheckpoint(false, "BizHawk bridge is not connected.");
    const info = await stat(checkpointPath).catch(() => null);
    if (!info?.isFile() || info.size === 0) {
      throw new Error("Checkpoint file is missing or empty.");
    }
    this.#assertReadyForCheckpoint(false, "BizHawk disconnected before load command was sent.");

    const reqId = `load_${++this.#checkpointSeq}`;
    const normalizedPath = checkpointPath.replaceAll("\\", "/");
    const deadlineSec = Math.floor(Date.now() / 1000) + 9;

    return new Promise<{ readonly frame: number; readonly atMs: number }>(
      (resolvePending, rejectPending) => {
        const timer = setTimeout(() => {
          if (this.#pendingLoad?.reqId === reqId) {
            this.#pendingLoad = null;
            rejectPending(
              new Error(
                "Checkpoint load timed out waiting for BizHawk (make sure emulation is not paused).",
              ),
            );
          }
        }, 10_000);

        this.#pendingLoad = {
          reqId,
          path: normalizedPath,
          kind: metadata?.kind ?? null,
          label: metadata?.label ?? null,
          createdAtMs: metadata?.createdAtMs ?? null,
          resolve: resolvePending,
          reject: rejectPending,
          timer,
        };

        try {
          this.#sendCommand(`LOAD:${reqId}|${deadlineSec}|${normalizedPath}`);
        } catch (err) {
          clearTimeout(timer);
          this.#pendingLoad = null;
          rejectPending(err instanceof Error ? err : new Error(String(err)));
        }
      },
    );
  }

  async close(saveBeforeClose = false): Promise<void> {
    if (saveBeforeClose) {
      await this.saveCheckpoint({ kind: "manual", reason: "close", label: "Save & Close" });
    }

    const child = this.#child;
    if (!child) {
      this.#cleanupNetworkAndTimers();
      await this.#persistUserPreferences();
      this.#emit(createIdleSessionStatus());
      return;
    }

    this.#isClosing = true;

    // WM_CLOSE triggers BizHawk's FormClosing -> SaveConfig() path; Lua client.exit() is fallback.
    if (this.#socket && !this.#socket.destroyed) {
      this.#sendCommand("FLUSH");
    }

    const pid = child.pid;
    const sentWmClose = pid ? await Effect.runPromise(closeMainWindowGracefully(pid)) : false;

    if (!sentWmClose && this.#socket && !this.#socket.destroyed) {
      this.#sendCommand("CLOSE");
    }

    const fallbackLuaTimer = setTimeout(() => {
      if (this.#child && this.#socket && !this.#socket.destroyed) {
        this.#sendCommand("CLOSE");
      }
    }, 2500);

    const killTimer = setTimeout(() => {
      if (this.#child) {
        this.#child.kill();
      }
    }, 6000);

    await this.#exitedPromise;
    clearTimeout(fallbackLuaTimer);
    clearTimeout(killTimer);
    this.#cleanupNetworkAndTimers();
    const syncErr = await this.#persistUserPreferences();
    if (syncErr) {
      throw new Error(`BizHawk closed, but saving preferences failed: ${syncErr}`);
    }
  }

  #markExited(): void {
    if (this.#resolveExited) {
      const resolve = this.#resolveExited;
      this.#resolveExited = null;
      resolve();
    }
  }

  #persistUserPreferences(): Promise<string | null> {
    if (this.#prefsSyncPromise) {
      return this.#prefsSyncPromise.then(() => null);
    }
    if (!this.#prefSnapshot) return Promise.resolve(null);
    const snapshot = this.#prefSnapshot;
    let errorMessage: string | null = null;
    this.#prefsSyncPromise = Effect.runPromise(
      syncBackBizHawkPreferences(snapshot).pipe(
        Effect.catch((err) => {
          errorMessage = err.message;
          return Effect.void;
        }),
      ),
    );
    return this.#prefsSyncPromise.then(() => errorMessage);
  }

  #hideLuaConsole(): void {
    const pid = this.#child?.pid;
    if (!pid || this.#luaConsoleHidden) return;
    this.#luaConsoleHidden = true;
    void Effect.runPromise(hideOwnedWindowByTitle(pid, "Lua Console")).then((hidden) => {
      if (!hidden && this.#child?.pid === pid) {
        this.#hideConsoleTimer = setTimeout(() => {
          this.#hideConsoleTimer = null;
          if (this.#child?.pid === pid) {
            void Effect.runPromise(hideOwnedWindowByTitle(pid, "Lua Console"));
          }
        }, 400);
      }
    });
  }

  #sendCommand(command: string): void {
    const socket = this.#socket;
    if (!socket || socket.destroyed) return;
    const byteLength = Buffer.byteLength(command, "utf8");
    socket.write(`${byteLength} ${command}`);
    if (command === "RESYNC") {
      this.#options.onBridgeEvent?.({ kind: "lifecycle", event: "resync_sent" });
    }
  }

  #startTcpServer(): Promise<number> {
    return new Promise((resolvePromise, rejectPromise) => {
      const server = createServer((socket) => {
        if (this.#socket && !this.#socket.destroyed) {
          this.#socket.destroy();
        }
        this.#socket = socket;
        this.#frameParser.reset();
        socket.on("data", (chunk: Buffer) => {
          this.#handleIncomingData(chunk);
        });
        const handleDrop = () => {
          if (this.#socket !== socket) return;
          this.#socket = null;
          this.#rejectPending(new Error("BizHawk bridge socket disconnected."));
          if (this.#child && !this.#isClosing) {
            this.#options.onBridgeEvent?.({ kind: "lifecycle", event: "bridge_disconnected" });
            this.#emit({
              state: "disconnected",
              errorMessage: "Lost Lua bridge connection to BizHawk.",
            });
          }
        };
        socket.on("error", handleDrop);
        socket.on("close", handleDrop);
      });

      this.#server = server;
      server.once("error", rejectPromise);
      server.listen(0, "127.0.0.1", () => {
        const address = server.address();
        if (!address || typeof address === "string") {
          rejectPromise(new Error("Failed to bind localhost TCP bridge port."));
          return;
        }
        resolvePromise(address.port);
      });
    });
  }

  #handleIncomingData(chunk: Buffer): void {
    const { messages, overflow, protocolError, droppedFrames } = this.#frameParser.push(chunk);
    for (const msg of messages) {
      this.#handleMessage(msg);
    }
    if (overflow) {
      const reason = protocolError ?? "Bridge received an oversized frame; resync requested.";
      this.#options.onBridgeEvent?.({
        kind: "parser_drop",
        overflow: true,
        droppedFrames: Math.max(1, droppedFrames),
        reason,
      });
      this.#sendCommand("RESYNC");
      this.#emit({ errorMessage: reason });
    } else if (protocolError) {
      this.#options.onBridgeEvent?.({
        kind: "parser_drop",
        overflow: false,
        droppedFrames: Math.max(1, droppedFrames),
        reason: protocolError,
      });
      this.#sendCommand("RESYNC");
      this.#emit({ errorMessage: protocolError });
    } else if (droppedFrames > 0) {
      this.#options.onBridgeEvent?.({
        kind: "parser_drop",
        overflow: false,
        droppedFrames,
        reason: "Dropped malformed fallback frame from BizHawk bridge.",
      });
    }
  }

  #handleMessage(msg: BizHawkBridgeMessage): void {
    const now = Date.now();
    switch (msg.type) {
      case "hello": {
        this.#hideLuaConsole();
        this.#options.onBridgeEvent?.({
          kind: "lifecycle",
          event: "bridge_hello",
          frame: msg.frame,
          detail: sanitizeSystemId(msg.system),
        });
        this.#emit({
          state: "connected",
          frameCount: msg.frame,
          emulatorGameName: msg.game,
          connectedAtMs: this.#status.connectedAtMs ?? now,
          lastHeartbeatMs: now,
          errorMessage: this.#status.restoreFailed
            ? this.#status.errorMessage
            : this.#profileLoadError,
        });
        if (this.#steadyRepelSyncMode !== "off" && this.#options.memoryProfile) {
          const syncReqId = `repel_sync_${++this.#steadyRepelReqSeq}`;
          this.#sendCommand(
            serializeSetSteadyRepelCommand(syncReqId, this.#steadyRepelSyncMode === "on"),
          );
        }
        return;
      }
      case "heartbeat": {
        this.#emitConnectedLiveness(msg.frame, now);
        return;
      }
      case "checkpoint_saved": {
        const pending = this.#pendingCheckpoint;
        const msgReqId = typeof msg.reqId === "string" ? msg.reqId : null;
        const matches =
          pending !== null &&
          pending.path === msg.path &&
          (msgReqId === null || pending.reqId === msgReqId);
        if (!matches) {
          return;
        }
        clearTimeout(pending.timer);
        this.#pendingCheckpoint = null;
        void this.#finalizeCheckpointSave(pending, msg.path, msg.frame, now);
        return;
      }
      case "checkpoint_failed": {
        this.#options.onBridgeEvent?.({
          kind: "lifecycle",
          event: "checkpoint_failed",
        });
        const pending = this.#pendingCheckpoint;
        const msgReqId = typeof msg.reqId === "string" ? msg.reqId : null;
        const matches =
          pending !== null &&
          pending.path === msg.path &&
          (msgReqId === null || pending.reqId === msgReqId);
        const isAuto = matches && pending.kind === "auto";
        if (matches) {
          clearTimeout(pending.timer);
          this.#pendingCheckpoint = null;
          pending.reject(new Error(`BizHawk failed to save checkpoint: ${msg.message}`));
        } else if (msgReqId !== null) {
          // Late reply for an already timed-out save request.
          return;
        }
        if (!isAuto) {
          this.#emit({ errorMessage: `Checkpoint save failed: ${msg.message}` });
        }
        return;
      }
      case "checkpoint_loaded": {
        this.#checkpointLoaded = true;
        this.#options.onBridgeEvent?.({
          kind: "lifecycle",
          event: "checkpoint_loaded",
          frame: msg.frame,
        });
        if (typeof msg.reqId === "string") {
          const pendingLoad = this.#pendingLoad;
          if (pendingLoad && pendingLoad.reqId === msg.reqId) {
            clearTimeout(pendingLoad.timer);
            this.#pendingLoad = null;
            this.#emit({
              frameCount: msg.frame,
              lastHeartbeatMs: now,
              lastCheckpointPath: msg.path,
              lastCheckpointAtMs: pendingLoad.createdAtMs ?? now,
              lastCheckpointKind: pendingLoad.kind,
              lastCheckpointLabel: pendingLoad.label,
              restoreFailed: false,
              errorMessage: this.#profileLoadError,
            });
            pendingLoad.resolve({ frame: msg.frame, atMs: now });
          }
          return;
        }
        this.#emit({
          frameCount: msg.frame,
          lastHeartbeatMs: now,
          restoreFailed: false,
          errorMessage: this.#profileLoadError,
        });
        return;
      }
      case "checkpoint_restore_failed": {
        this.#options.onBridgeEvent?.({
          kind: "lifecycle",
          event: "checkpoint_restore_failed",
        });
        if (typeof msg.reqId === "string") {
          const pendingLoad = this.#pendingLoad;
          if (pendingLoad && pendingLoad.reqId === msg.reqId) {
            clearTimeout(pendingLoad.timer);
            this.#pendingLoad = null;
            pendingLoad.reject(new Error(`BizHawk failed to load checkpoint: ${msg.message}`));
          }
          // Never treat an on-demand load failure (active or late) as a startup restore failure.
          return;
        }
        this.#emit({
          restoreFailed: true,
          errorMessage: `Failed to restore saved checkpoint (${msg.message}). Saving is paused to avoid overwriting progress.`,
        });
        return;
      }
      case "ram_snapshot": {
        this.#emitConnectedLiveness(msg.frame, now);
        this.#options.onRamSnapshot?.(msg);
        return;
      }
      case "pc_boxes_delta": {
        this.#emitConnectedLiveness(msg.frame, now);
        this.#options.onPcBoxesDelta?.(msg);
        return;
      }
      case "region_data": {
        const pending = this.#pendingRegionReqs.get(msg.reqId);
        if (!pending) return;
        this.#pendingRegionReqs.delete(msg.reqId);
        clearTimeout(pending.timer);
        if (msg.region !== pending.region) {
          pending.reject(
            new SafeRamError(
              pending.kind === "write" ? "uncertain_write" : "pre_write_rejected",
              `Mismatched region response: expected ${pending.region}, got ${msg.region}.`,
            ),
          );
          return;
        }
        pending.resolve({
          region: msg.region,
          epoch: msg.epoch,
          regionHash: msg.regionHash,
          auxKey: msg.auxKey ?? null,
          canEdit: msg.canEdit,
          reason: msg.reason,
          bytes: msg.dataB64 ? Buffer.from(msg.dataB64, "base64") : null,
        });
        return;
      }
      case "region_error": {
        const pending = this.#pendingRegionReqs.get(msg.reqId);
        if (!pending) return;
        this.#pendingRegionReqs.delete(msg.reqId);
        clearTimeout(pending.timer);
        const code =
          msg.code ?? (pending.kind === "write" ? "uncertain_write" : "pre_write_rejected");
        pending.reject(new SafeRamError(code, msg.message));
        return;
      }
      case "steady_repel_state": {
        const nextSteadyRepel: SteadyRepelStatus = {
          enabled: msg.enabled,
          pending: msg.pending,
          reason: msg.reason,
        };
        this.#steadyRepelSyncMode = msg.enabled ? "on" : msg.pending ? "pending_clear" : "off";
        const prev = this.#status.steadyRepel;
        if (
          prev.enabled !== nextSteadyRepel.enabled ||
          prev.pending !== nextSteadyRepel.pending ||
          prev.reason !== nextSteadyRepel.reason
        ) {
          this.#emit({ steadyRepel: nextSteadyRepel });
        }
        if (msg.reqId !== null) {
          const pending = this.#pendingSteadyRepelReqs.get(msg.reqId);
          if (pending) {
            this.#pendingSteadyRepelReqs.delete(msg.reqId);
            clearTimeout(pending.timer);
            pending.resolve(nextSteadyRepel);
          }
        }
        return;
      }
      case "flushed":
      case "closing": {
        this.#emit({
          frameCount: msg.frame,
          lastHeartbeatMs: now,
        });
        return;
      }
      case "error": {
        if (
          msg.message.startsWith("Failed loading bridge profile") ||
          msg.message.startsWith("Failed initializing bridge profile")
        ) {
          this.#profileLoadError = msg.message;
        }
        this.#options.onBridgeEvent?.({
          kind: "lifecycle",
          event: "lua_error",
          detail: classifyLuaErrorCode(msg.message),
        });
        this.#rejectPending(new Error(msg.message));
        this.#emit({ errorMessage: msg.message });
        return;
      }
    }
  }

  async #finalizeCheckpointSave(
    pending: {
      readonly kind: CheckpointKind;
      readonly reason: CheckpointReason;
      readonly label: string | null;
      readonly resolve: (path: string) => void;
      readonly reject: (err: Error) => void;
    },
    savedPath: string,
    frame: number,
    atMs: number,
  ): Promise<void> {
    try {
      const info = await stat(savedPath);
      if (!info.isFile() || info.size === 0) {
        throw new Error("Saved checkpoint file is missing or empty.");
      }
      await this.#options.onCheckpointSaved({
        checkpointPath: savedPath,
        sizeBytes: info.size,
        atMs,
        frame,
        kind: pending.kind,
        reason: pending.reason,
        label: pending.label,
      });
      this.#options.onBridgeEvent?.({
        kind: "lifecycle",
        event: "checkpoint_saved",
        frame,
        detail: `${pending.kind}:${pending.reason}`,
      });
      this.#emit({
        frameCount: frame,
        lastHeartbeatMs: atMs,
        lastCheckpointPath: savedPath,
        lastCheckpointAtMs: atMs,
        lastCheckpointKind: pending.kind,
        lastCheckpointLabel: pending.label,
        errorMessage: null,
      });
      pending.resolve(savedPath);
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      if (pending.kind !== "auto") {
        this.#emit({ errorMessage: `Failed to commit checkpoint: ${error.message}` });
      }
      pending.reject(error);
    }
  }

  #rejectPending(error: Error): void {
    for (const [reqId, pendingRegion] of this.#pendingRegionReqs) {
      clearTimeout(pendingRegion.timer);
      this.#pendingRegionReqs.delete(reqId);
      pendingRegion.reject(
        new SafeRamError(
          pendingRegion.kind === "write" ? "uncertain_write" : "pre_write_rejected",
          error.message,
          { cause: error },
        ),
      );
    }
    for (const [reqId, pendingRepel] of this.#pendingSteadyRepelReqs) {
      clearTimeout(pendingRepel.timer);
      this.#pendingSteadyRepelReqs.delete(reqId);
      pendingRepel.reject(error);
    }
    if (this.#pendingLoad) {
      clearTimeout(this.#pendingLoad.timer);
      const pendingLoad = this.#pendingLoad;
      this.#pendingLoad = null;
      pendingLoad.reject(error);
    }
    if (!this.#pendingCheckpoint) return;
    clearTimeout(this.#pendingCheckpoint.timer);
    const pending = this.#pendingCheckpoint;
    this.#pendingCheckpoint = null;
    pending.reject(error);
  }

  #cleanupNetworkAndTimers(): void {
    if (this.#hideConsoleTimer) {
      clearTimeout(this.#hideConsoleTimer);
      this.#hideConsoleTimer = null;
    }
    if (this.#socket) {
      this.#socket.destroy();
      this.#socket = null;
    }
    if (this.#server) {
      this.#server.close();
      this.#server = null;
    }
  }
}
