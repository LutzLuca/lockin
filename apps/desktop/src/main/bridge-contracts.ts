import { MemoryProfileIdSchema, type MemoryProfileId } from "@lockin/domain";
import { Schema } from "effect";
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
  trainerId: Schema.NullOr(Schema.Number),
  trainerItemsUsed: Schema.NullOr(Schema.Number),
  playerBagConsumableCount: Schema.NullOr(Schema.Number),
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
  hasPokeballs: Schema.NullOr(Schema.Boolean),
  e4HealingItemCount: Schema.NullOr(Schema.Number),
  repelSteps: Schema.NullOr(Schema.Number),
  partyCount: Schema.Number,
  partyB64: Schema.NullOr(Schema.String),
  battle: Schema.NullOr(BridgeBprdBattleSchema),
});
export type BizHawkBprdRamSnapshot = Schema.Schema.Type<typeof BridgeBprdRamSnapshot>;

export const BridgeRamSnapshot = Schema.Union([BridgeCpudRamSnapshot, BridgeBprdRamSnapshot]);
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
