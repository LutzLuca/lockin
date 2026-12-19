import { MemoryProfileIdSchema, type MemoryProfileId } from "@lockin/domain";
import { Option, Schema } from "effect";
import { SafeRamErrorCodeSchema, SafeRamRegionNameSchema } from "./safe-ram.ts";

export type BizHawkMemoryProfile = MemoryProfileId;

export const BridgeHello = Schema.Struct({
  type: Schema.Literal("hello"),
  system: Schema.String,
  game: Schema.String,
  frame: Schema.Number,
});

export const BridgeHeartbeat = Schema.Struct({
  type: Schema.Literal("heartbeat"),
  frame: Schema.Number,
});

export const BridgeCheckpointSaved = Schema.Struct({
  type: Schema.Literal("checkpoint_saved"),
  path: Schema.String,
  frame: Schema.Number,
  reqId: Schema.String,
});

export const BridgeCheckpointFailed = Schema.Struct({
  type: Schema.Literal("checkpoint_failed"),
  path: Schema.String,
  message: Schema.String,
  reqId: Schema.String,
});

export const BridgeCheckpointLoaded = Schema.Struct({
  type: Schema.Literal("checkpoint_loaded"),
  path: Schema.String,
  frame: Schema.Number,
  reqId: Schema.NullOr(Schema.String),
});

export const BridgeCheckpointRestoreFailed = Schema.Struct({
  type: Schema.Literal("checkpoint_restore_failed"),
  path: Schema.String,
  message: Schema.String,
  reqId: Schema.NullOr(Schema.String),
});

export const BridgeFlushed = Schema.Struct({
  type: Schema.Literal("flushed"),
  frame: Schema.Number,
});

export const BridgeClosing = Schema.Struct({
  type: Schema.Literal("closing"),
  frame: Schema.Number,
});

export const BridgeErrorMsg = Schema.Struct({
  type: Schema.Literal("error"),
  message: Schema.String,
});

export const BridgeTrainerSchema = Schema.Struct({
  tid: Schema.Number,
  sid: Schema.Number,
  badges: Schema.Number,
  bossProgressMask: Schema.Number,
});

export const BridgeLocationSchema = Schema.Struct({
  mapHeaderId: Schema.Number,
  warpId: Schema.Number,
  x: Schema.Number,
  z: Schema.Number,
  facing: Schema.Number,
});

export const BridgeBattleSchema = Schema.Struct({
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
  trainerId: Schema.NullOr(Schema.Number),
  trainerId2: Schema.NullOr(Schema.Number),
  trainerItemsUsed: Schema.NullOr(Schema.Number),
  playerBagConsumableCount: Schema.NullOr(Schema.Number),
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
  hasPokeballs: Schema.NullOr(Schema.Boolean),
  e4HealingItemCount: Schema.NullOr(Schema.Number),
  repelSteps: Schema.NullOr(Schema.Number),
  partyB64: Schema.NullOr(Schema.String),
  battle: Schema.NullOr(BridgeBattleSchema),
});
export type BizHawkCpudRamSnapshot = Schema.Schema.Type<typeof BridgeCpudRamSnapshot>;

const BridgeGen3LocationSchema = Schema.Struct({
  mapGroup: Schema.Number,
  mapNum: Schema.Number,
  x: Schema.Number,
  y: Schema.Number,
});

const BridgeFrlgBattleSchema = Schema.Struct({
  battleInstanceId: Schema.Number,
  inLiveLoop: Schema.Boolean,
  battleType: Schema.Number,
  outcome: Schema.Number,
  mapGroup: Schema.Number,
  mapNum: Schema.Number,
  battlersCount: Schema.Number,
  activeSlots: Schema.NullOr(Schema.Array(Schema.Number)),
  caughtBattlerIdx: Schema.Number,
  trainerId: Schema.NullOr(Schema.Number),
  trainerItemsUsed: Schema.NullOr(Schema.Number),
  playerBagConsumableCount: Schema.NullOr(Schema.Number),
  enemyPartyCount: Schema.Number,
  enemyPartyB64: Schema.NullOr(Schema.String),
});

export const BridgeFrlgRamSnapshot = Schema.Struct({
  type: Schema.Literal("ram_snapshot"),
  profile: Schema.Literals(["bprd_rev0", "bpgd_rev0"]),
  epoch: Schema.Number,
  seq: Schema.Number,
  frame: Schema.Number,
  reason: Schema.Literals(["init", "edge", "heartbeat", "restore"]),
  saveValid: Schema.Boolean,
  fieldActive: Schema.Boolean,
  inOverworld: Schema.Boolean,
  trainer: Schema.NullOr(BridgeTrainerSchema),
  location: Schema.NullOr(BridgeGen3LocationSchema),
  hasPokeballs: Schema.NullOr(Schema.Boolean),
  e4HealingItemCount: Schema.NullOr(Schema.Number),
  repelSteps: Schema.NullOr(Schema.Number),
  partyCount: Schema.Number,
  partyB64: Schema.NullOr(Schema.String),
  battle: Schema.NullOr(BridgeFrlgBattleSchema),
});
export type BizHawkFrlgRamSnapshot = Schema.Schema.Type<typeof BridgeFrlgRamSnapshot>;

const BridgeEmeraldBattleSchema = Schema.Struct({
  battleInstanceId: Schema.Number,
  inLiveLoop: Schema.Boolean,
  battleType: Schema.Number,
  outcome: Schema.Number,
  mapGroup: Schema.Number,
  mapNum: Schema.Number,
  battlersCount: Schema.Number,
  activeSlots: Schema.NullOr(Schema.Array(Schema.Number)),
  caughtBattlerIdx: Schema.Number,
  trainerId: Schema.NullOr(Schema.Number),
  trainerId2: Schema.NullOr(Schema.Number),
  trainerItemsUsed: Schema.NullOr(Schema.Number),
  playerBagConsumableCount: Schema.NullOr(Schema.Number),
  enemyPartyCount: Schema.Number,
  enemyPartyB64: Schema.NullOr(Schema.String),
});

export const BridgeEmeraldRamSnapshot = Schema.Struct({
  type: Schema.Literal("ram_snapshot"),
  profile: Schema.Literal("bped_rev0"),
  epoch: Schema.Number,
  seq: Schema.Number,
  frame: Schema.Number,
  reason: Schema.Literals(["init", "edge", "heartbeat", "restore"]),
  saveValid: Schema.Boolean,
  fieldActive: Schema.Boolean,
  inOverworld: Schema.Boolean,
  trainer: Schema.NullOr(BridgeTrainerSchema),
  location: Schema.NullOr(BridgeGen3LocationSchema),
  hasPokeballs: Schema.NullOr(Schema.Boolean),
  e4HealingItemCount: Schema.NullOr(Schema.Number),
  repelSteps: Schema.NullOr(Schema.Number),
  partyCount: Schema.Number,
  partyB64: Schema.NullOr(Schema.String),
  battle: Schema.NullOr(BridgeEmeraldBattleSchema),
});
export type BizHawkEmeraldRamSnapshot = Schema.Schema.Type<typeof BridgeEmeraldRamSnapshot>;

const BridgeIredBattle = Schema.Struct({
  setup: Schema.Int,
  battleType: Schema.Int,
  style: Schema.Int,
  flags: Schema.Int,
  zone: Schema.Int,
  result: Schema.NullOr(Schema.Int),
  caughtSlot: Schema.Int,
  trainerItemsUsed: Schema.NullOr(Schema.Int),
  playerBagConsumableCount: Schema.NullOr(Schema.Int),
  trainerId: Schema.NullOr(Schema.Int),
  playerPartyB64: Schema.String,
  enemyPartyB64: Schema.String,
  activeSlots: Schema.NullOr(Schema.Array(Schema.Int)),
  hp: Schema.Array(Schema.Int),
});
export const BridgeIredRamSnapshot = Schema.Struct({
  type: Schema.Literal("ram_snapshot"),
  profile: Schema.Literal("ired_rev0"),
  epoch: Schema.Int,
  seq: Schema.Int,
  frame: Schema.Int,
  reason: Schema.Literals(["init", "edge", "heartbeat", "restore"]),
  saveValid: Schema.Boolean,
  fieldActive: Schema.Boolean,
  trainer: Schema.NullOr(BridgeTrainerSchema),
  overlay: Schema.NullOr(Schema.Int),
  callback: Schema.NullOr(Schema.Int),
  event: Schema.NullOr(Schema.Int),
  e4HealingItemCount: Schema.NullOr(Schema.Int),
  repelSteps: Schema.NullOr(Schema.Int),
  zone: Schema.NullOr(Schema.Int),
  hasPokeballs: Schema.NullOr(Schema.Boolean),
  partyB64: Schema.NullOr(Schema.String),
  battle: Schema.NullOr(BridgeIredBattle),
});
export type BizHawkIredRamSnapshot = Schema.Schema.Type<typeof BridgeIredRamSnapshot>;
export const BridgeRamSnapshot = Schema.Union([
  BridgeCpudRamSnapshot,
  BridgeFrlgRamSnapshot,
  BridgeEmeraldRamSnapshot,
  BridgeIredRamSnapshot,
]);
export type BizHawkRamSnapshot = Schema.Schema.Type<typeof BridgeRamSnapshot>;

type AssertExact<A, B> = [A] extends [B] ? ([B] extends [A] ? true : never) : never;
const assertBridgeSnapshotProfilesMatch: AssertExact<
  BizHawkRamSnapshot["profile"],
  MemoryProfileId
> = true;
void assertBridgeSnapshotProfilesMatch;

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

export const BridgeRegionData = Schema.Struct({
  type: Schema.Literal("region_data"),
  reqId: Schema.String,
  region: SafeRamRegionNameSchema,
  epoch: Schema.Number,
  regionHash: Schema.NullOr(Schema.String),
  auxKey: Schema.NullOr(Schema.Number),
  canEdit: Schema.Boolean,
  reason: Schema.NullOr(Schema.String),
  dataB64: Schema.NullOr(Schema.String),
});

export const BridgeRegionError = Schema.Struct({
  type: Schema.Literal("region_error"),
  reqId: Schema.String,
  region: Schema.String,
  message: Schema.String,
  code: SafeRamErrorCodeSchema,
});

export const BridgeSteadyRepelState = Schema.Struct({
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

const MAX_MESSAGE_BYTES = 192 * 1024;
const MAX_SOCKET_BUFFER_BYTES = 256 * 1024;
const decodeBridgeMessage = Schema.decodeUnknownOption(Schema.fromJsonString(BizHawkBridgeMessage));

export interface FrameParseResult {
  readonly messages: readonly BizHawkBridgeMessage[];
  readonly overflow: boolean;
  readonly protocolError: string | null;
  readonly droppedFrames: number;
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
