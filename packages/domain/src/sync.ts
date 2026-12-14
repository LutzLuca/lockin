import { Schema } from "effect";
import { RandomizerSettingsSchema } from "./randomizer.ts";
import {
  AttemptEventPayloadSchema,
  AttemptEventSourceSchema,
  BattleKindSchema,
  BattleOutcomeSchema,
  LiveGameSceneSchema,
  PokemonStatusConditionSchema,
  type AttemptStatus,
  type AttemptTrackerView,
  type BattleOutcome,
  type SoulLinkPokemonEffectiveStatus,
} from "./core.ts";
import {
  NonEmptyStringSchema,
  RuleApplyModeSchema,
  RunRulesSchema,
  type RunRules,
} from "./rules.ts";

export const SYNC_PROTOCOL_VERSION = 2 as const;
export const DEFAULT_SYNC_SERVER_URL = "http://127.0.0.1:8787";
export const MAX_ROOM_MEMBERS = 8;
export const MAX_PUSH_EVENTS_PER_BATCH = 100;
export const MAX_SYNC_PAGE_ROWS = 200;
export const MAX_SYNC_PAGE_BYTES = 512 * 1024;
export const MAX_WS_PAYLOAD_BYTES = 1024 * 1024;
export const MAX_HTTP_BODY_BYTES = 64 * 1024;
export const MAX_PRESET_DECODED_BYTES = 32 * 1024;
export const MAX_PRESET_BASE64_LENGTH = Math.ceil(MAX_PRESET_DECODED_BYTES / 3) * 4;
export const MAX_RULES_JSON_BYTES = 16 * 1024;
export const MAX_POST_OPTIONS_JSON_BYTES = 4 * 1024;

function utf8ByteLength(str: string): number {
  let bytes = 0;
  for (let i = 0; i < str.length; i += 1) {
    const code = str.charCodeAt(i);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) {
      const next = str.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        i += 1;
      } else {
        bytes += 3;
      }
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

// Forward-compatible wire rules schema: preserves unknown future rule keys through
// older sync-worker deployments while bounding total serialized UTF-8 byte length.
export const WireRunRulesSchema = Schema.StructWithRest(RunRulesSchema, [
  Schema.Record(Schema.String, Schema.Unknown),
]).check(
  Schema.makeFilter((value) => utf8ByteLength(JSON.stringify(value)) <= MAX_RULES_JSON_BYTES, {
    message: "Rules payload exceeds maximum allowed size",
  }),
);
export type WireRunRules = Schema.Schema.Type<typeof WireRunRulesSchema>;

const FiniteNumberSchema = Schema.Finite;
const NonNegIntSchema = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const PosIntSchema = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1));
const BoundedIdSchema = NonEmptyStringSchema.check(Schema.isMaxLength(128));
const BoundedNameSchema = NonEmptyStringSchema.check(Schema.isMaxLength(80));
const BoundedTokenSchema = Schema.String.check(Schema.isMinLength(16), Schema.isMaxLength(256));
const BoundedShortStringSchema = Schema.String.check(Schema.isMaxLength(160));
const BoundedReasonSchema = Schema.String.check(Schema.isMaxLength(240));

export const RoomMemberInfoSchema = Schema.Struct({
  memberId: BoundedIdSchema,
  displayName: BoundedNameSchema,
  joinedAtMs: FiniteNumberSchema,
  leftAtMs: Schema.NullOr(FiniteNumberSchema),
});
export type RoomMemberInfo = Schema.Schema.Type<typeof RoomMemberInfoSchema>;

export const MemberRunBindingSchema = Schema.Struct({
  runNumber: PosIntSchema,
  memberId: BoundedIdSchema,
  attemptId: BoundedIdSchema,
  updatedAtMs: FiniteNumberSchema,
});
export type MemberRunBinding = Schema.Schema.Type<typeof MemberRunBindingSchema>;

export const RoomPhaseSchema = Schema.Literals(["lobby", "active", "closed"]);
export type RoomPhase = Schema.Schema.Type<typeof RoomPhaseSchema>;

export const WireRandomizerPostOptionsSchema = Schema.Record(Schema.String, Schema.Unknown).check(
  Schema.makeFilter(
    (value) => utf8ByteLength(JSON.stringify(value)) <= MAX_POST_OPTIONS_JSON_BYTES,
    { message: "Randomizer post-options payload exceeds maximum allowed size" },
  ),
);
export type WireRandomizerPostOptions = Schema.Schema.Type<typeof WireRandomizerPostOptionsSchema>;

export const RoomPresetPayloadSchema = Schema.Struct({
  fileName: BoundedNameSchema,
  sha256: BoundedShortStringSchema,
  bytesBase64: Schema.String.check(
    Schema.isMinLength(1),
    Schema.isMaxLength(MAX_PRESET_BASE64_LENGTH),
  ),
  postOptions: Schema.optionalKey(WireRandomizerPostOptionsSchema),
});
export type RoomPresetPayload = Schema.Schema.Type<typeof RoomPresetPayloadSchema>;

export const RoomSetupSchema = Schema.Struct({
  setupRevision: NonNegIntSchema,
  gameId: Schema.NullOr(BoundedIdSchema),
  gameLabel: Schema.NullOr(BoundedNameSchema),
  preferredRomSha256: Schema.NullOr(BoundedShortStringSchema),
  preset: Schema.NullOr(RoomPresetPayloadSchema),
});
export type RoomSetup = Schema.Schema.Type<typeof RoomSetupSchema>;

export const DEFAULT_ROOM_SETUP: RoomSetup = {
  setupRevision: 0,
  gameId: null,
  gameLabel: null,
  preferredRomSha256: null,
  preset: null,
};

export const RoomSummarySchema = Schema.Struct({
  roomCode: BoundedIdSchema,
  name: BoundedNameSchema,
  hostMemberId: BoundedIdSchema,
  phase: RoomPhaseSchema,
  setup: RoomSetupSchema,
  rules: WireRunRulesSchema,
  activeRunNumber: NonNegIntSchema,
  nextRunVotes: Schema.Array(BoundedIdSchema).check(Schema.isMaxLength(MAX_ROOM_MEMBERS)),
  createdAtMs: FiniteNumberSchema,
  updatedAtMs: FiniteNumberSchema,
});
export type RoomSummary = Schema.Schema.Type<typeof RoomSummarySchema>;

export const SoulLinkOverridePayloadSchema = Schema.Union([
  Schema.Struct({
    action: Schema.Literal("assign_group_member"),
    groupId: BoundedIdSchema,
    label: Schema.NullOr(BoundedNameSchema),
    memberId: BoundedIdSchema,
    attemptId: BoundedIdSchema,
    pokemonId: BoundedIdSchema,
  }),
  Schema.Struct({
    action: Schema.Literal("unlink_pokemon"),
    memberId: BoundedIdSchema,
    attemptId: BoundedIdSchema,
    pokemonId: BoundedIdSchema,
  }),
  Schema.Struct({
    action: Schema.Literal("clear_override"),
    memberId: BoundedIdSchema,
    attemptId: BoundedIdSchema,
    pokemonId: BoundedIdSchema,
  }),
  Schema.Struct({
    action: Schema.Literal("override_group_status"),
    groupId: BoundedIdSchema,
    status: Schema.NullOr(Schema.Literals(["active", "broken", "ignored"])),
    reason: Schema.NullOr(BoundedReasonSchema),
  }),
]);
export type SoulLinkOverridePayload = Schema.Schema.Type<typeof SoulLinkOverridePayloadSchema>;

export const RoomLogPayloadSchema = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("member_joined"),
    memberId: BoundedIdSchema,
    displayName: BoundedNameSchema,
  }),
  Schema.Struct({
    kind: Schema.Literal("member_left"),
    memberId: BoundedIdSchema,
  }),
  Schema.Struct({
    kind: Schema.Literal("member_binding"),
    runNumber: PosIntSchema,
    memberId: BoundedIdSchema,
    attemptId: BoundedIdSchema,
  }),
  Schema.Struct({
    kind: Schema.Literal("run_started"),
    runNumber: PosIntSchema,
    startedByMemberId: BoundedIdSchema,
  }),
  Schema.Struct({
    kind: Schema.Literal("room_rules_updated"),
    rules: WireRunRulesSchema,
    updatedByMemberId: BoundedIdSchema,
    applyMode: RuleApplyModeSchema,
  }),
  Schema.Struct({
    kind: Schema.Literal("attempt_event"),
    eventId: BoundedIdSchema,
    runNumber: PosIntSchema,
    memberId: BoundedIdSchema,
    attemptId: BoundedIdSchema,
    clientSeq: PosIntSchema,
    source: AttemptEventSourceSchema,
    epoch: Schema.NullOr(FiniteNumberSchema),
    frame: Schema.NullOr(FiniteNumberSchema),
    createdAtMs: FiniteNumberSchema,
    observedServerSeq: NonNegIntSchema,
    payload: AttemptEventPayloadSchema,
  }).check(
    Schema.makeFilter(
      (item) => item.payload.type !== "timeline_rewound" || item.payload.targetSeq < item.clientSeq,
      { message: "timeline_rewound targetSeq must be strictly less than clientSeq" },
    ),
  ),
  Schema.Struct({
    kind: Schema.Literal("link_override"),
    runNumber: PosIntSchema,
    byMemberId: BoundedIdSchema,
    override: SoulLinkOverridePayloadSchema,
  }),
]);
export type RoomLogPayload = Schema.Schema.Type<typeof RoomLogPayloadSchema>;

export const RoomLogEntrySchema = Schema.Struct({
  serverSeq: PosIntSchema,
  entryId: BoundedIdSchema,
  receivedAtMs: FiniteNumberSchema,
  payload: RoomLogPayloadSchema,
});
export type RoomLogEntry = Schema.Schema.Type<typeof RoomLogEntrySchema>;

export const PresencePartyMonSchema = Schema.Struct({
  slot: NonNegIntSchema,
  instanceKey: BoundedShortStringSchema,
  speciesId: NonNegIntSchema,
  speciesName: BoundedNameSchema,
  displayName: BoundedNameSchema,
  level: NonNegIntSchema,
  hp: NonNegIntSchema,
  maxHp: NonNegIntSchema,
  isShiny: Schema.Boolean,
  isEgg: Schema.Boolean,
  primaryTypeId: Schema.NullOr(NonNegIntSchema),
  primaryTypeName: Schema.NullOr(BoundedNameSchema),
  statusConditions: Schema.Array(PokemonStatusConditionSchema).check(Schema.isMaxLength(6)),
});
export type PresencePartyMon = Schema.Schema.Type<typeof PresencePartyMonSchema>;

export const PresenceEnemySummarySchema = Schema.Struct({
  speciesId: NonNegIntSchema,
  speciesName: BoundedNameSchema,
  level: NonNegIntSchema,
  isShiny: Schema.Boolean,
});
export type PresenceEnemySummary = Schema.Schema.Type<typeof PresenceEnemySummarySchema>;

export const PresenceBattleSummarySchema = Schema.Struct({
  battleId: BoundedIdSchema,
  kind: BattleKindSchema,
  outcome: BattleOutcomeSchema,
  areaKey: Schema.NullOr(BoundedShortStringSchema),
  areaName: BoundedShortStringSchema,
  enemies: Schema.Array(PresenceEnemySummarySchema).check(Schema.isMaxLength(4)),
});
export type PresenceBattleSummary = Schema.Schema.Type<typeof PresenceBattleSummarySchema>;

export const MemberTelemetrySchema = Schema.Struct({
  runNumber: Schema.NullOr(PosIntSchema),
  attemptId: Schema.NullOr(BoundedIdSchema),
  scene: LiveGameSceneSchema,
  areaKey: Schema.NullOr(BoundedShortStringSchema),
  areaName: Schema.NullOr(BoundedShortStringSchema),
  badgeCount: Schema.NullOr(NonNegIntSchema),
  battle: Schema.NullOr(PresenceBattleSummarySchema),
  party: Schema.Array(PresencePartyMonSchema).check(Schema.isMaxLength(6)),
  overLevelCapInstanceKeys: Schema.Array(BoundedShortStringSchema).check(Schema.isMaxLength(6)),
  updatedAtMs: FiniteNumberSchema,
});
export type MemberTelemetry = Schema.Schema.Type<typeof MemberTelemetrySchema>;

export const AvailableGameSummarySchema = Schema.Struct({
  gameId: BoundedIdSchema,
  gameLabel: BoundedNameSchema,
  sha256: BoundedShortStringSchema,
});
export type AvailableGameSummary = Schema.Schema.Type<typeof AvailableGameSummarySchema>;

export const MemberLobbyReadinessSchema = Schema.Literals([
  "no_game_selected",
  "missing_rom",
  "missing_tools",
  "ready",
]);
export type MemberLobbyReadiness = Schema.Schema.Type<typeof MemberLobbyReadinessSchema>;

export const MemberLobbyStateSchema = Schema.Struct({
  availableGames: Schema.Array(AvailableGameSummarySchema).check(Schema.isMaxLength(16)),
  readySetupRevision: Schema.NullOr(NonNegIntSchema),
  readiness: MemberLobbyReadinessSchema,
  matchedRomLabel: Schema.NullOr(BoundedNameSchema),
  missingToolsReason: Schema.NullOr(BoundedReasonSchema),
});
export type MemberLobbyState = Schema.Schema.Type<typeof MemberLobbyStateSchema>;

export const MemberPresenceSchema = Schema.Struct({
  memberId: BoundedIdSchema,
  connected: Schema.Boolean,
  telemetry: Schema.NullOr(MemberTelemetrySchema),
  lobbyState: Schema.NullOr(MemberLobbyStateSchema),
});
export type MemberPresence = Schema.Schema.Type<typeof MemberPresenceSchema>;

export const CreateRoomRequestSchema = Schema.Struct({
  protocolVersion: Schema.Literal(SYNC_PROTOCOL_VERSION),
  requestId: BoundedIdSchema,
  roomCode: BoundedIdSchema,
  roomName: BoundedNameSchema,
  displayName: BoundedNameSchema,
  memberId: BoundedIdSchema,
  memberToken: BoundedTokenSchema,
  rules: WireRunRulesSchema,
});
export type CreateRoomRequest = Schema.Schema.Type<typeof CreateRoomRequestSchema>;

export const JoinRoomRequestSchema = Schema.Struct({
  protocolVersion: Schema.Literal(SYNC_PROTOCOL_VERSION),
  displayName: BoundedNameSchema,
  memberId: BoundedIdSchema,
  memberToken: BoundedTokenSchema,
});
export type JoinRoomRequest = Schema.Schema.Type<typeof JoinRoomRequestSchema>;

export const RoomJoinResponseSchema = Schema.Struct({
  protocolVersion: Schema.Literal(SYNC_PROTOCOL_VERSION),
  room: RoomSummarySchema,
  members: Schema.Array(RoomMemberInfoSchema),
  bindings: Schema.Array(MemberRunBindingSchema),
  memberId: BoundedIdSchema,
  headServerSeq: NonNegIntSchema,
});
export type RoomJoinResponse = Schema.Schema.Type<typeof RoomJoinResponseSchema>;

export const PushAttemptEventItemSchema = Schema.Struct({
  entryId: BoundedIdSchema,
  eventId: BoundedIdSchema,
  clientSeq: PosIntSchema,
  source: AttemptEventSourceSchema,
  epoch: Schema.NullOr(FiniteNumberSchema),
  frame: Schema.NullOr(FiniteNumberSchema),
  createdAtMs: FiniteNumberSchema,
  observedServerSeq: NonNegIntSchema,
  payload: AttemptEventPayloadSchema,
}).check(
  Schema.makeFilter(
    (item) => item.payload.type !== "timeline_rewound" || item.payload.targetSeq < item.clientSeq,
    { message: "timeline_rewound targetSeq must be strictly less than clientSeq" },
  ),
);
export type PushAttemptEventItem = Schema.Schema.Type<typeof PushAttemptEventItemSchema>;

export const SyncClientMessageSchema = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("hello"),
    protocolVersion: Schema.Literal(SYNC_PROTOCOL_VERSION),
    memberId: BoundedIdSchema,
    memberToken: BoundedTokenSchema,
    sinceServerSeq: NonNegIntSchema,
  }),
  Schema.Struct({
    type: Schema.Literal("sync_pull"),
    sinceServerSeq: NonNegIntSchema,
  }),
  Schema.Struct({
    type: Schema.Literal("push_events"),
    runNumber: PosIntSchema,
    attemptId: BoundedIdSchema,
    events: Schema.Array(PushAttemptEventItemSchema).check(
      Schema.isMaxLength(MAX_PUSH_EVENTS_PER_BATCH),
    ),
  }),
  Schema.Struct({
    type: Schema.Literal("bind_attempt"),
    entryId: BoundedIdSchema,
    runNumber: PosIntSchema,
    attemptId: BoundedIdSchema,
  }),
  Schema.Struct({
    type: Schema.Literal("update_setup"),
    entryId: BoundedIdSchema,
    expectedSetupRevision: NonNegIntSchema,
    gameId: Schema.NullOr(BoundedIdSchema),
    gameLabel: Schema.NullOr(BoundedNameSchema),
    preferredRomSha256: Schema.NullOr(BoundedShortStringSchema),
    preset: Schema.NullOr(RoomPresetPayloadSchema),
    rules: Schema.optionalKey(WireRunRulesSchema),
  }),
  Schema.Struct({
    type: Schema.Literal("promote_room"),
    entryId: BoundedIdSchema,
    expectedSetupRevision: NonNegIntSchema,
  }),
  Schema.Struct({
    type: Schema.Literal("kick_member"),
    entryId: BoundedIdSchema,
    targetMemberId: BoundedIdSchema,
  }),
  Schema.Struct({
    type: Schema.Literal("vote_next_run"),
    entryId: BoundedIdSchema,
    expectedActiveRunNumber: PosIntSchema,
    ready: Schema.Boolean,
  }),
  Schema.Struct({
    type: Schema.Literal("update_rules"),
    entryId: BoundedIdSchema,
    rules: WireRunRulesSchema,
    applyMode: RuleApplyModeSchema,
  }),
  Schema.Struct({
    type: Schema.Literal("apply_link_override"),
    entryId: BoundedIdSchema,
    runNumber: PosIntSchema,
    override: SoulLinkOverridePayloadSchema,
  }),
  Schema.Struct({
    type: Schema.Literal("leave_room"),
    entryId: BoundedIdSchema,
  }),
  Schema.Struct({
    type: Schema.Literal("presence_update"),
    telemetry: Schema.NullOr(MemberTelemetrySchema),
    lobbyState: Schema.NullOr(MemberLobbyStateSchema),
  }),
  Schema.Struct({
    type: Schema.Literal("ping"),
    atMs: FiniteNumberSchema,
  }),
]);
export type SyncClientMessage = Schema.Schema.Type<typeof SyncClientMessageSchema>;

export const SyncErrorCodeSchema = Schema.Literals([
  "unauthorized",
  "forbidden",
  "room_not_found",
  "room_full",
  "invalid_message",
  "invalid_phase",
  "invalid_binding",
  "not_ready",
  "sequence_gap",
  "conflict",
  "stale_setup",
  "stale_run",
  "protocol_mismatch",
  "payload_too_large",
  "internal_error",
]);
export type SyncErrorCode = Schema.Schema.Type<typeof SyncErrorCodeSchema>;

export const PushEventAckItemSchema = Schema.Struct({
  entryId: NonEmptyStringSchema,
  clientSeq: Schema.Number,
  serverSeq: Schema.Number,
});
export type PushEventAckItem = Schema.Schema.Type<typeof PushEventAckItemSchema>;

export const SyncServerMessageSchema = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("welcome"),
    protocolVersion: Schema.Literal(SYNC_PROTOCOL_VERSION),
    room: RoomSummarySchema,
    members: Schema.Array(RoomMemberInfoSchema),
    bindings: Schema.Array(MemberRunBindingSchema),
    headServerSeq: Schema.Number,
    entries: Schema.Array(RoomLogEntrySchema),
    hasMore: Schema.Boolean,
    nextSinceServerSeq: Schema.Number,
    presences: Schema.Array(MemberPresenceSchema),
  }),
  Schema.Struct({
    type: Schema.Literal("sync_page"),
    headServerSeq: Schema.Number,
    entries: Schema.Array(RoomLogEntrySchema),
    hasMore: Schema.Boolean,
    nextSinceServerSeq: Schema.Number,
  }),
  Schema.Struct({
    type: Schema.Literal("room_state"),
    room: RoomSummarySchema,
    members: Schema.Array(RoomMemberInfoSchema),
    bindings: Schema.Array(MemberRunBindingSchema),
  }),
  Schema.Struct({
    type: Schema.Literal("log_entries"),
    entries: Schema.Array(RoomLogEntrySchema),
  }),
  Schema.Struct({
    type: Schema.Literal("push_events_ack"),
    runNumber: Schema.Number,
    attemptId: NonEmptyStringSchema,
    ackedClientSeq: Schema.Number,
    results: Schema.Array(PushEventAckItemSchema),
  }),
  Schema.Struct({
    type: Schema.Literal("mutation_ack"),
    entryId: NonEmptyStringSchema,
    serverSeq: Schema.Number,
  }),
  Schema.Struct({
    type: Schema.Literal("presence_broadcast"),
    presence: MemberPresenceSchema,
  }),
  Schema.Struct({
    type: Schema.Literal("presence_request"),
  }),
  Schema.Struct({
    type: Schema.Literal("error"),
    code: SyncErrorCodeSchema,
    message: Schema.String,
    entryId: Schema.optionalKey(Schema.String),
    expectedClientSeq: Schema.optionalKey(Schema.Number),
    currentActiveRunNumber: Schema.optionalKey(Schema.Number),
    currentSetupRevision: Schema.optionalKey(Schema.Number),
  }),
  Schema.Struct({
    type: Schema.Literal("pong"),
    atMs: Schema.Number,
  }),
]);
export type SyncServerMessage = Schema.Schema.Type<typeof SyncServerMessageSchema>;

export type SyncConnectionState =
  | "disconnected"
  | "connecting"
  | "authenticating"
  | "connected"
  | "error";

export type { SoulLinkPokemonEffectiveStatus };

export type SoulLinkGroupStatus =
  | "linked"
  | "waiting_partner"
  | "linked_dead"
  | "broken_failed"
  | "ignored";

export type SoulLinkGroupPartyStatus = "none" | "in_party" | "matched" | "mismatch";

export interface SoulLinkBattleGraceRecord {
  readonly deathEventId: string;
  readonly memberId: string;
  readonly pokemonId: string;
  readonly battleId: string;
}

export interface SoulLinkGroupMemberSlot {
  readonly memberId: string;
  readonly displayName: string;
  readonly attemptId: string | null;
  readonly pokemonId: string | null;
  readonly displayNameMon: string | null;
  readonly speciesName: string | null;
  readonly speciesId: number | null;
  readonly isShiny: boolean;
  readonly status: SoulLinkPokemonEffectiveStatus | "empty" | "failed";
  readonly inParty?: boolean;
  readonly inPartyAltName?: string;
  readonly failedSpeciesName: string | null;
  readonly failedOutcome: BattleOutcome | null;
  readonly isManualOverride: boolean;
  readonly linkedDeathSourceMemberName: string | null;
  readonly linkedDeathSourceMonName: string | null;
  readonly linkedDeathEventId: string | null;
}

export interface SoulLinkGroupView {
  readonly groupId: string;
  readonly label: string;
  readonly slotKey: string | null;
  readonly areaKey: string | null;
  readonly status: SoulLinkGroupStatus;
  readonly partyStatus: SoulLinkGroupPartyStatus;
  readonly statusOverride: "active" | "broken" | "ignored" | null;
  readonly overridden: boolean;
  readonly overrideReason: string | null;
  readonly members: readonly SoulLinkGroupMemberSlot[];
  readonly brokenByMemberName: string | null;
  readonly brokenReason: string | null;
}

export interface SoulLinkWarning {
  readonly code:
    | "linked_dead_in_party"
    | "linked_dead_grace"
    | "primary_type_conflict"
    | "broken_slot_conflict"
    | "party_link_mismatch"
    | "party_location_conflict"
    | "level_cap_link_warning"
    | "legendary_limit_exceeded"
    | "duplicate_species_in_party"
    | "duplicate_branch_evolution";
  readonly message: string;
  readonly pokemonId?: string;
  readonly groupId?: string;
  readonly areaKey?: string;
  readonly primaryTypeName?: string;
}

export interface SoulLinkLinkedDeathDetail {
  readonly deathEventId: string;
  readonly allDeathEventIds: readonly string[];
  readonly sourceMemberId: string;
  readonly sourceMemberName: string;
  readonly sourcePokemonName: string;
  readonly groupId: string;
  readonly inBattleGrace: boolean;
}

export interface SoulLinkMemberProjection {
  readonly memberId: string;
  readonly displayName: string;
  readonly isLocal: boolean;
  readonly joinedAtMs: number;
  readonly leftAtMs: number | null;
  readonly boundAttemptId: string | null;
  readonly connected: boolean;
  readonly telemetry: MemberTelemetry | null;
  readonly lobbyState: MemberLobbyState | null;
  readonly tracker: AttemptTrackerView | null;
  readonly pokemonEffectiveStatus: Readonly<Record<string, SoulLinkPokemonEffectiveStatus>>;
  readonly linkedDeathDetails: Readonly<Record<string, SoulLinkLinkedDeathDetail>>;
  readonly partyMismatchByInstanceKey?: Readonly<Record<string, string>>;
}

export interface SoulLinkProjectedState {
  readonly roomCode: string;
  readonly roomName: string;
  readonly runNumber: number;
  readonly rules: RunRules;
  readonly appliedServerSeq: number;
  readonly localMemberId: string;
  readonly members: readonly SoulLinkMemberProjection[];
  readonly groups: readonly SoulLinkGroupView[];
  readonly sharedExcludedFamilyRootIds: readonly number[];
  readonly sharedExcludedFamilyOwners: Readonly<Record<number, readonly string[]>>;
  readonly activeDeathEventIds: readonly string[];
  readonly warnings: readonly SoulLinkWarning[];
  readonly primaryTypeCoveragePartial: boolean;
  readonly partyLinkCoveragePartial: boolean;
}

export interface MemberDeathAttribution {
  readonly memberId: string;
  readonly displayName: string;
  readonly directDeaths: number;
  readonly partnerLossesCaused: number;
  readonly linkedLossesSuffered: number;
}

export interface SoulLinkRunSummary {
  readonly runNumber: number;
  readonly isActive: boolean;
  readonly outcome: AttemptStatus;
  readonly badgesReached: number | null;
  readonly totalDirectDeaths: number;
  readonly totalLinkedLosses: number;
  readonly totalKilledMons: number;
  readonly wipeCount: number;
  readonly memberAttribution: readonly MemberDeathAttribution[];
}

export interface SoulLinkRoomStats {
  readonly currentRun: SoulLinkRunSummary;
  readonly allRunsTotal: {
    readonly runCount: number;
    readonly bestBadgesReached: number | null;
    readonly totalDirectDeaths: number;
    readonly totalLinkedLosses: number;
    readonly totalKilledMons: number;
    readonly memberAttribution: readonly MemberDeathAttribution[];
  };
  readonly runs: readonly SoulLinkRunSummary[];
}

export interface SoulLinkRoomSnapshot {
  readonly roomId: string;
  readonly challengeId: string | null;
  readonly serverUrl: string;
  readonly roomCode: string;
  readonly roomName: string;
  readonly hostMemberId: string;
  readonly localMemberId: string;
  readonly localDisplayName: string;
  readonly phase: RoomPhase;
  readonly setup: RoomSetup;
  readonly activeRunNumber: number;
  readonly nextRunVotes: readonly string[];
  readonly localMatchedRomPath: string | null;
  readonly localProvisioning: boolean;
  readonly localProvisioningError: string | null;
  readonly connectionState: SyncConnectionState;
  readonly lastError: string | null;
  readonly projected: SoulLinkProjectedState;
  readonly stats?: SoulLinkRoomStats;
}

export const CreateSyncRoomInputSchema = Schema.Struct({
  roomName: BoundedNameSchema,
  displayName: BoundedNameSchema,
  rules: Schema.optionalKey(RunRulesSchema),
  serverUrl: Schema.optionalKey(Schema.String),
});
export type CreateSyncRoomInput = Schema.Schema.Type<typeof CreateSyncRoomInputSchema>;

export const JoinSyncRoomInputSchema = Schema.Struct({
  roomCode: BoundedIdSchema,
  displayName: BoundedNameSchema,
  serverUrl: Schema.optionalKey(Schema.String),
});
export type JoinSyncRoomInput = Schema.Schema.Type<typeof JoinSyncRoomInputSchema>;

export const LeaveSyncRoomInputSchema = Schema.Struct({
  roomId: BoundedIdSchema,
  forceLocal: Schema.optionalKey(Schema.Boolean),
});
export type LeaveSyncRoomInput = Schema.Schema.Type<typeof LeaveSyncRoomInputSchema>;

export const UpdateRoomSetupInputSchema = Schema.Struct({
  roomId: BoundedIdSchema,
  expectedSetupRevision: NonNegIntSchema,
  gameId: Schema.optionalKey(Schema.NullOr(BoundedIdSchema)),
  gameLabel: Schema.optionalKey(Schema.NullOr(BoundedNameSchema)),
  preferredRomSha256: Schema.optionalKey(Schema.NullOr(BoundedShortStringSchema)),
  presetPath: Schema.optionalKey(Schema.NullOr(NonEmptyStringSchema)),
  randomizerSettings: Schema.optionalKey(Schema.NullOr(RandomizerSettingsSchema)),
  randomizerPresetName: Schema.optionalKey(Schema.NullOr(BoundedNameSchema)),
  rules: Schema.optionalKey(RunRulesSchema),
});
export type UpdateRoomSetupInput = Schema.Schema.Type<typeof UpdateRoomSetupInputSchema>;

export const PromoteSyncRoomInputSchema = Schema.Struct({
  roomId: BoundedIdSchema,
  expectedSetupRevision: NonNegIntSchema,
});
export type PromoteSyncRoomInput = Schema.Schema.Type<typeof PromoteSyncRoomInputSchema>;

export const KickSyncMemberInputSchema = Schema.Struct({
  roomId: BoundedIdSchema,
  targetMemberId: BoundedIdSchema,
});
export type KickSyncMemberInput = Schema.Schema.Type<typeof KickSyncMemberInputSchema>;

export const VoteNextRunInputSchema = Schema.Struct({
  roomId: BoundedIdSchema,
  expectedActiveRunNumber: PosIntSchema,
  ready: Schema.Boolean,
});
export type VoteNextRunInput = Schema.Schema.Type<typeof VoteNextRunInputSchema>;

export const RetryRoomProvisioningInputSchema = Schema.Struct({
  roomId: BoundedIdSchema,
});
export type RetryRoomProvisioningInput = Schema.Schema.Type<
  typeof RetryRoomProvisioningInputSchema
>;

export const SwitchToActiveRoomRunInputSchema = Schema.Struct({
  roomId: BoundedIdSchema,
});
export type SwitchToActiveRoomRunInput = Schema.Schema.Type<
  typeof SwitchToActiveRoomRunInputSchema
>;

export const UpdateSyncRulesInputSchema = Schema.Struct({
  roomId: BoundedIdSchema,
  rules: RunRulesSchema,
  applyMode: RuleApplyModeSchema,
});
export type UpdateSyncRulesInput = Schema.Schema.Type<typeof UpdateSyncRulesInputSchema>;

export const ApplySoulLinkOverrideInputSchema = Schema.Struct({
  roomId: BoundedIdSchema,
  runNumber: PosIntSchema,
  override: SoulLinkOverridePayloadSchema,
});
export type ApplySoulLinkOverrideInput = Schema.Schema.Type<
  typeof ApplySoulLinkOverrideInputSchema
>;
