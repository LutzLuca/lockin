import { createHash, randomUUID } from "node:crypto";
import {
  DEFAULT_RUN_RULES,
  MAX_PRESET_DECODED_BYTES,
  decodeEffectivePresetSettings,
  encodeRnqsBytes,
  extractRandomizerPostOptions,
  formatCanonicalAreaKey,
  normalizeRoomCode,
  validateRandomizerSettings,
  type ApplySoulLinkOverrideInput,
  type AreaChoice,
  type AttemptEventRecord,
  type AttemptStatus,
  type AttemptTrackerView,
  type AvailableGameSummary,
  type CreateSyncRoomInput,
  type JoinSyncRoomInput,
  type KickSyncMemberInput,
  type LiveGameState,
  type MemberLobbyState,
  type MemberPresence,
  type MemberTelemetry,
  type MemoryProfileId,
  type PromoteSyncRoomInput,
  type RomLibraryEntry,
  type RoomJoinResponse,
  type RoomMemberInfo,
  type RoomPresetPayload,
  type RoomSummary,
  type RunRules,
  type SoulLinkBattleGraceRecord,
  type SoulLinkRoomSnapshot,
  type SoulLinkRunSummary,
  type SyncConnectionState,
  type ToolStatus,
  type UpdateRoomSetupInput,
  type UpdateSyncRulesInput,
  type VoteNextRunInput,
} from "@lockin/domain";
import type { Effect } from "effect";
import type { LockinDbService, SyncRoomRecord } from "../db.ts";
import { InvalidOperationError } from "../errors.ts";
import type { GameRomProfile } from "../game-contracts.ts";
import { resolvePrimaryType } from "../pokemon-types.ts";
import { getAreaKeyNamespace, isTrackableLocationId } from "../profile-policy.ts";
import { formatRomEntryLabel, matchRomInLibrary } from "../rom-library.ts";
import { computeSoulLinkRoomStats, computeSoulLinkRunSummary } from "../tracker/history-stats.ts";
import {
  prepareSoulLinkHistory,
  projectSoulLinkState,
  projectSoulLinkWithLive,
  type PreparedSoulLinkHistory,
} from "../tracker/soul-link-projector.ts";
import {
  createRemoteRoom,
  generateClientRoomCode,
  generateMemberToken,
  joinRemoteRoom,
  makeSyncRoomKey,
  normalizeSyncServerUrl,
  SoulLinkRoomConnection,
  SyncHttpError,
} from "./client.ts";

export interface ActiveLiveContext {
  readonly attemptId: string | null;
  readonly liveState: LiveGameState | null;
  readonly memoryProfile?: MemoryProfileId | null;
  readonly romProfile: GameRomProfile | null;
  readonly activeBattleId: string | null;
  readonly overLevelCapInstanceKeys?: readonly string[];
  readonly debugIgnoredInstanceKeys?: ReadonlySet<string> | null;
  readonly resolveAreaName: (areaKey: string) => string | null;
  readonly knownAreas: readonly AreaChoice[];
}

export interface LocalLobbyEnvironment {
  readonly romLibrary: readonly RomLibraryEntry[];
  readonly toolStatus: ToolStatus;
}

interface CachedRoomHistory {
  readonly historyVersion: number;
  readonly profileId: MemoryProfileId | null;
  readonly romProfile: GameRomProfile | null;
  readonly room: SyncRoomRecord;
  readonly members: readonly RoomMemberInfo[];
  readonly localBindingAttemptId: string | null;
  readonly localAttemptStatusByRun: ReadonlyMap<number, AttemptStatus>;
  readonly archivedRunSummaries: readonly SoulLinkRunSummary[];
  existingGrace: readonly SoulLinkBattleGraceRecord[];
  readonly prepared: PreparedSoulLinkHistory;
}

export type RoomRunStateChangeEvent =
  | {
      readonly kind: "run_advanced";
      readonly roomId: string;
      readonly challengeId: string;
      readonly runNumber: number;
      readonly boundAttemptId: string | null;
    }
  | {
      readonly kind: "binding_ready";
      readonly roomId: string;
      readonly challengeId: string;
      readonly runNumber: number;
      readonly boundAttemptId: string;
    };

interface ManagedRoomRuntime {
  readonly roomId: string;
  readonly connection: SoulLinkRoomConnection;
  readonly presences: Map<string, MemberPresence>;
  readonly seenDeathEventIds: Set<string>;
  readonly localBoundAttemptIds: Set<string>;
  readonly failedProvisionKeys: Set<string>;
  historyVersion: number;
  cachedHistory: CachedRoomHistory | null;
  catchUpCompleted: boolean;
  hasPublishedTelemetry: boolean;
  localLobbyState: MemberLobbyState | null;
  localLobbyStateKey: string;
  localMatchedRomPath: string | null;
  localProvisioning: boolean;
  localProvisioningError: string | null;
  lastObservedActiveRunNumber: number;
  lastObservedBoundKey: string | null;
  connectionState: SyncConnectionState;
  lastError: string | null;
  lastSnapshot: SoulLinkRoomSnapshot | null;
}

function toRoomSummary(room: SyncRoomRecord): RoomSummary {
  return {
    roomCode: room.roomCode,
    name: room.roomName,
    hostMemberId: room.hostMemberId,
    phase: room.phase,
    setup: room.setup,
    rules: room.rules,
    activeRunNumber: room.activeRunNumber,
    nextRunVotes: room.nextRunVotes,
    createdAtMs: room.createdAtMs,
    updatedAtMs: room.updatedAtMs,
  };
}

const MAX_LOBBY_REASON_LENGTH = 240;

function boundLobbyReason(message: string): string {
  const normalized = message.trim();
  if (normalized.length <= MAX_LOBBY_REASON_LENGTH) return normalized;
  return `${normalized.slice(0, MAX_LOBBY_REASON_LENGTH - 3)}...`;
}

function validateRoomPresetForTarget(
  preset: RoomPresetPayload,
  gameId: string | null,
  supportsAttackBasedTmCompat?: boolean,
): string | null {
  let decodedPreset: ReturnType<typeof decodeEffectivePresetSettings>;
  try {
    decodedPreset = decodeEffectivePresetSettings(preset);
  } catch (err) {
    return boundLobbyReason(
      err instanceof Error ? err.message : "Unsupported or invalid randomizer preset",
    );
  }
  const validationErrors = validateRandomizerSettings(
    decodedPreset.settings,
    gameId,
    supportsAttackBasedTmCompat !== undefined ? { supportsAttackBasedTmCompat } : undefined,
  );
  if (validationErrors.length > 0) {
    return boundLobbyReason(
      validationErrors[0] ?? "Attached randomizer preset is incompatible with the selected game.",
    );
  }
  return null;
}

export function evaluateLocalLobbyState(
  room: SyncRoomRecord,
  env: LocalLobbyEnvironment | null,
): {
  readonly lobbyState: MemberLobbyState | null;
  readonly matchedRomPath: string | null;
} {
  if (room.phase !== "lobby" || !env) {
    return { lobbyState: null, matchedRomPath: null };
  }

  const seenGames = new Set<string>();
  const availableGames: AvailableGameSummary[] = [];
  for (const entry of env.romLibrary) {
    if (!entry.available || entry.memoryProfile === null) continue;
    if (seenGames.has(entry.gameId)) continue;
    seenGames.add(entry.gameId);
    availableGames.push({
      gameId: entry.gameId,
      gameLabel: formatRomEntryLabel(entry),
      sha256: entry.sha256,
    });
    if (availableGames.length >= 16) break;
  }

  if (room.setup.gameId === null) {
    return {
      lobbyState: {
        availableGames,
        readySetupRevision: room.setup.setupRevision,
        readiness: "no_game_selected",
        matchedRomLabel: null,
        missingToolsReason: null,
      },
      matchedRomPath: null,
    };
  }

  const matched = matchRomInLibrary(env.romLibrary, {
    gameId: room.setup.gameId,
    preferredSha256: room.setup.preferredRomSha256,
  });
  if (!matched) {
    return {
      lobbyState: {
        availableGames,
        readySetupRevision: room.setup.setupRevision,
        readiness: "missing_rom",
        matchedRomLabel: null,
        missingToolsReason: null,
      },
      matchedRomPath: null,
    };
  }

  const missingTools: string[] = [];
  if (!env.toolStatus.bizhawkOk) {
    missingTools.push("BizHawk");
  }
  if (room.setup.preset !== null) {
    if (!env.toolStatus.javaOk) {
      missingTools.push("Java");
    }
    if (!env.toolStatus.randomizerOk) {
      missingTools.push("Randomizer JAR");
    }
    const presetBytes = Buffer.from(room.setup.preset.bytesBase64, "base64");
    const presetSha = createHash("sha256").update(presetBytes).digest("hex");
    if (
      presetBytes.byteLength === 0 ||
      presetBytes.byteLength > MAX_PRESET_DECODED_BYTES ||
      presetSha !== room.setup.preset.sha256.toLowerCase()
    ) {
      return {
        lobbyState: {
          availableGames,
          readySetupRevision: room.setup.setupRevision,
          readiness: "missing_tools",
          matchedRomLabel: formatRomEntryLabel(matched),
          missingToolsReason: "Attached .rnqs preset checksum is invalid; ask host to re-attach it",
        },
        matchedRomPath: matched.filePath,
      };
    }
    const presetError = validateRoomPresetForTarget(
      room.setup.preset,
      room.setup.gameId,
      matched.postPatchCapabilities.attackBasedTmCompat,
    );
    if (presetError !== null) {
      return {
        lobbyState: {
          availableGames,
          readySetupRevision: room.setup.setupRevision,
          readiness: "missing_tools",
          matchedRomLabel: formatRomEntryLabel(matched),
          missingToolsReason: presetError,
        },
        matchedRomPath: matched.filePath,
      };
    }
  }

  const matchedLabel = formatRomEntryLabel(matched);
  if (missingTools.length > 0) {
    return {
      lobbyState: {
        availableGames,
        readySetupRevision: room.setup.setupRevision,
        readiness: "missing_tools",
        matchedRomLabel: matchedLabel,
        missingToolsReason: `Missing ${missingTools.join(", ")} in Tool Setup`,
      },
      matchedRomPath: matched.filePath,
    };
  }

  return {
    lobbyState: {
      availableGames,
      readySetupRevision: room.setup.setupRevision,
      readiness: "ready",
      matchedRomLabel: matchedLabel,
      missingToolsReason: null,
    },
    matchedRomPath: matched.filePath,
  };
}

function buildTelemetryFromLive(
  ctx: ActiveLiveContext,
  runNumber: number | null,
): MemberTelemetry | null {
  const live = ctx.liveState;
  if (!live || live.warning !== null || !ctx.attemptId) return null;
  const areaNamespace = getAreaKeyNamespace(live.profile);
  const areaKey = live.location
    ? formatCanonicalAreaKey(live.location.locationId, live.location.mapHeaderId, areaNamespace)
    : null;
  return {
    runNumber,
    attemptId: ctx.attemptId,
    scene: live.scene,
    areaKey,
    areaName: live.location?.name ?? null,
    badgeCount: live.trainer?.badgeCount ?? null,
    battle:
      live.battle && ctx.activeBattleId
        ? {
            battleId: ctx.activeBattleId,
            kind: live.battle.kind,
            outcome: live.battle.outcome,
            areaKey:
              formatCanonicalAreaKey(
                live.battle.locationId ?? live.location?.locationId ?? null,
                live.battle.mapHeaderId,
                areaNamespace,
              ) ?? areaKey,
            areaName: live.battle.locationName || live.location?.name || "Unknown",
            enemies: (live.battle.kind === "trainer"
              ? live.battle.enemies.filter((e) => live.battle?.activeEnemyIndices.includes(e.slot))
              : live.battle.enemies
            )
              .slice(0, 4)
              .map((e) => ({
                speciesId: e.speciesId,
                speciesName: e.speciesName,
                level: e.level,
                isShiny: e.isShiny,
              })),
          }
        : null,
    party: live.party
      .filter((mon) => !ctx.debugIgnoredInstanceKeys?.has(mon.instanceKey))
      .slice(0, 6)
      .map((mon) => {
        const typeInfo = resolvePrimaryType(
          mon.speciesId,
          mon.form,
          ctx.romProfile?.speciesPrimaryTypes,
          ctx.romProfile?.resolveFormPersonalIndex,
        );
        return {
          slot: mon.slot,
          instanceKey: mon.instanceKey,
          speciesId: mon.speciesId,
          speciesName: mon.speciesName,
          displayName: mon.displayName,
          level: mon.level,
          hp: mon.hp,
          maxHp: mon.maxHp,
          isShiny: mon.isShiny,
          isEgg: mon.isEgg,
          primaryTypeId: typeInfo.typeId,
          primaryTypeName: typeInfo.typeName,
          statusConditions: [...mon.statusConditions],
        };
      }),
    overLevelCapInstanceKeys: (ctx.overLevelCapInstanceKeys ?? [])
      .filter((key) => !ctx.debugIgnoredInstanceKeys?.has(key))
      .slice(0, 6),
    updatedAtMs: live.updatedAtMs,
  };
}

export class SoulLinkManager {
  readonly #runDb: <A>(fn: (db: LockinDbService) => Effect.Effect<A, unknown>) => Promise<A>;
  readonly #getActiveLiveContext: () => ActiveLiveContext;
  readonly #onPartnerStateChanged: () => void;
  readonly #getLocalLobbyEnvironment: () => Promise<LocalLobbyEnvironment>;
  readonly #provisionRoomRun: (params: {
    readonly room: SyncRoomRecord;
    readonly runNumber: number;
  }) => Promise<{ readonly challengeId: string; readonly attemptId: string }>;
  readonly #onRoomRunStateChanged?: ((event: RoomRunStateChangeEvent) => void) | undefined;
  readonly #readPresetFileForSetup: (presetPath: string) => Promise<RoomPresetPayload>;

  readonly #runtimes = new Map<string, ManagedRoomRuntime>();
  readonly #pendingRoomOps = new Set<string>();
  readonly #provisioningRooms = new Set<string>();
  readonly #listeners = new Set<(rooms: readonly SoulLinkRoomSnapshot[]) => void>();
  #lobbyEnv: LocalLobbyEnvironment | null = null;
  #lobbyEnvSeq = 0;
  #lobbyEnvAppliedSeq = 0;
  #lastSnapshots: readonly SoulLinkRoomSnapshot[] = [];
  #lastLiveRecomputeKey = "";
  #recomputeInFlight: Promise<void> | null = null;
  #recomputeDirty = false;

  constructor(params: {
    readonly runDb: <A>(fn: (db: LockinDbService) => Effect.Effect<A, unknown>) => Promise<A>;
    readonly getActiveLiveContext: () => ActiveLiveContext;
    readonly onPartnerStateChanged: () => void;
    readonly getLocalLobbyEnvironment: () => Promise<LocalLobbyEnvironment>;
    readonly provisionRoomRun: (params: {
      readonly room: SyncRoomRecord;
      readonly runNumber: number;
    }) => Promise<{ readonly challengeId: string; readonly attemptId: string }>;
    readonly onRoomRunStateChanged?: (event: RoomRunStateChangeEvent) => void;
    readonly readPresetFileForSetup: (presetPath: string) => Promise<RoomPresetPayload>;
  }) {
    this.#runDb = params.runDb;
    this.#getActiveLiveContext = params.getActiveLiveContext;
    this.#onPartnerStateChanged = params.onPartnerStateChanged;
    this.#getLocalLobbyEnvironment = params.getLocalLobbyEnvironment;
    this.#provisionRoomRun = params.provisionRoomRun;
    this.#onRoomRunStateChanged = params.onRoomRunStateChanged;
    this.#readPresetFileForSetup = params.readPresetFileForSetup;
  }

  async init(): Promise<void> {
    await this.#refreshLobbyEnvironmentCache();
    const rooms = await this.#runDb((db) => db.listSyncRooms());
    for (const room of rooms) {
      this.#createRuntime(room);
    }
    await this.recomputeAllSnapshots();
  }

  dispose(): void {
    for (const rt of this.#runtimes.values()) {
      rt.connection.dispose();
    }
    this.#runtimes.clear();
  }

  subscribe(listener: (rooms: readonly SoulLinkRoomSnapshot[]) => void): () => void {
    this.#listeners.add(listener);
    listener(this.#lastSnapshots);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  getSnapshots(): readonly SoulLinkRoomSnapshot[] {
    return this.#lastSnapshots;
  }

  async #refreshLobbyEnvironmentCache(rethrow = false): Promise<void> {
    const seq = ++this.#lobbyEnvSeq;
    try {
      const next = await this.#getLocalLobbyEnvironment();
      if (seq >= this.#lobbyEnvAppliedSeq) {
        this.#lobbyEnvAppliedSeq = seq;
        this.#lobbyEnv = next;
      }
    } catch (err) {
      if (rethrow) throw err;
    }
  }

  async refreshLobbyReadiness(): Promise<void> {
    await this.#refreshLobbyEnvironmentCache();
    for (const rt of this.#runtimes.values()) {
      rt.failedProvisionKeys.clear();
      rt.localProvisioningError = null;
    }
    await this.recomputeAllSnapshots();
  }

  #findSnapshotBoundTo(attemptId: string): SoulLinkRoomSnapshot | null {
    for (const snap of this.#lastSnapshots) {
      const localMember = snap.projected.members.find((m) => m.isLocal);
      if (localMember?.boundAttemptId === attemptId) {
        return snap;
      }
    }
    return null;
  }

  getObservationCursorForAttempt(attemptId: string): {
    readonly observedServerSeq: number;
    readonly observedRoomKey: string | null;
  } {
    const snap = this.#findSnapshotBoundTo(attemptId);
    if (!snap) {
      return { observedServerSeq: 0, observedRoomKey: null };
    }
    return {
      observedServerSeq: snap.projected.appliedServerSeq,
      observedRoomKey: makeSyncRoomKey(snap.serverUrl, snap.roomCode),
    };
  }

  getEffectiveRulesForAttempt(attemptId: string): {
    readonly boundToRoom: boolean;
    readonly rules: RunRules | null;
  } {
    const snap = this.#findSnapshotBoundTo(attemptId);
    if (!snap) {
      return { boundToRoom: false, rules: null };
    }
    return {
      boundToRoom: true,
      rules: snap.projected.rules,
    };
  }

  getProjectedTrackerForAttempt(attemptId: string): AttemptTrackerView | null {
    const snap = this.#findSnapshotBoundTo(attemptId);
    const localMember = snap?.projected.members.find((m) => m.isLocal);
    if (!localMember?.tracker) return null;
    return {
      ...localMember.tracker,
      linkedStatusByPokemonId: localMember.pokemonEffectiveStatus,
    };
  }

  async projectOfflineAttemptTracker(
    attemptId: string,
    challengeId: string,
    resolveAreaName: (areaKey: string) => string | null,
    knownAreas: readonly AreaChoice[],
    checkTrackableLocationId?: (locationId: number) => boolean,
    areaKeyNamespace?: string | null,
  ): Promise<AttemptTrackerView | null> {
    const room = await this.#runDb((db) => db.getSyncRoomByChallengeId(challengeId));
    if (!room) return null;
    const [members, bindings, logEntries, localPendingEvents] = await Promise.all([
      this.#runDb((db) => db.listSyncRoomMembers(room.id)),
      this.#runDb((db) => db.listSyncRoomBindings(room.id)),
      this.#runDb((db) => db.listSyncRoomLog(room.id)),
      this.#runDb((db) => db.listAttemptEvents(attemptId)),
    ]);
    const binding = bindings.find(
      (b) => b.memberId === room.localMemberId && b.attemptId === attemptId,
    );
    if (!binding) return null;
    const projected = projectSoulLinkState({
      room: toRoomSummary(room),
      runNumber: binding.runNumber,
      localMemberId: room.localMemberId,
      localRoomKey: makeSyncRoomKey(room.serverUrl, room.roomCode),
      members,
      bindings,
      logEntries,
      appliedServerSeq: room.appliedServerSeq,
      localPendingEvents,
      resolveAreaName,
      ...(areaKeyNamespace !== undefined ? { areaKeyNamespace } : {}),
      ...(checkTrackableLocationId ? { isTrackableLocationId: checkTrackableLocationId } : {}),
      knownAreas,
    });
    const localMember = projected.members.find((m) => m.isLocal);
    if (!localMember?.tracker) return null;
    return {
      ...localMember.tracker,
      linkedStatusByPokemonId: localMember.pokemonEffectiveStatus,
    };
  }

  getSharedDupesContextForAttempt(attemptId: string): {
    readonly boundToSharedDupesRoom: boolean;
    readonly externalExcludedFamilies: ReadonlySet<number>;
  } {
    const snap = this.#findSnapshotBoundTo(attemptId);
    if (!snap || !snap.projected.rules.sharedDupesClause) {
      return { boundToSharedDupesRoom: false, externalExcludedFamilies: new Set() };
    }
    const external = new Set<number>();
    for (const member of snap.projected.members) {
      if (member.isLocal || member.leftAtMs !== null || !member.tracker) continue;
      for (const rootId of member.tracker.excludedFamilyRootIds) {
        external.add(rootId);
      }
    }
    return { boundToSharedDupesRoom: true, externalExcludedFamilies: external };
  }

  notifyLocalEventsAppended(attemptId: string): void {
    let anyMatched = false;
    for (const rt of this.#runtimes.values()) {
      if (rt.localBoundAttemptIds.size === 0 || rt.localBoundAttemptIds.has(attemptId)) {
        rt.historyVersion += 1;
        rt.connection.notifyLocalEventsAppended();
        anyMatched = true;
      }
    }
    if (anyMatched) {
      this.#scheduleRecompute();
    }
  }

  notifyAttemptStatusChanged(challengeId: string): void {
    let anyMatched = false;
    for (const rt of this.#runtimes.values()) {
      const linkedChallengeId =
        rt.cachedHistory?.room.challengeId ?? rt.lastSnapshot?.challengeId ?? null;
      if (linkedChallengeId === challengeId) {
        rt.historyVersion += 1;
        anyMatched = true;
      }
    }
    if (anyMatched) {
      this.#scheduleRecompute();
    }
  }

  notifyLiveStateUpdated(immediatePresence = false): void {
    if (this.#runtimes.size === 0) return;
    const ctx = this.#getActiveLiveContext();
    let liveKey = `${ctx.attemptId ?? ""}|${ctx.activeBattleId ?? ""}`;
    for (const rt of this.#runtimes.values()) {
      const snap = rt.lastSnapshot;
      const localMember = snap?.projected.members.find((m) => m.isLocal);
      if (
        snap &&
        snap.phase === "active" &&
        ctx.attemptId &&
        localMember?.boundAttemptId === ctx.attemptId
      ) {
        const telemetry = buildTelemetryFromLive(ctx, snap.activeRunNumber);
        rt.connection.publishPresence(telemetry, rt.localLobbyState, immediatePresence);
        if (telemetry) {
          rt.hasPublishedTelemetry = true;
          const { updatedAtMs: _ignored, ...stableTelemetry } = telemetry;
          liveKey += `|${rt.roomId}:${JSON.stringify(stableTelemetry)}`;
        } else {
          rt.hasPublishedTelemetry = false;
        }
      } else if (!ctx.attemptId || rt.hasPublishedTelemetry) {
        rt.hasPublishedTelemetry = false;
        rt.connection.publishPresence(null, rt.localLobbyState, true);
      }
    }
    if (liveKey !== this.#lastLiveRecomputeKey) {
      this.#lastLiveRecomputeKey = liveKey;
      this.#scheduleRecompute();
    }
  }

  async #persistAndStartRoom(
    record: SyncRoomRecord,
    joined: RoomJoinResponse,
  ): Promise<SoulLinkRoomSnapshot> {
    await this.#refreshLobbyEnvironmentCache();
    await this.#runDb((db) =>
      db.upsertSyncRoom({
        room: record,
        members: joined.members,
        bindings: joined.bindings,
      }),
    );
    const rt = this.#createRuntime(record);
    rt.historyVersion += 1;
    await this.recomputeAllSnapshots();
    this.notifyLiveStateUpdated(true);
    const snap = this.#runtimes.get(record.id)?.lastSnapshot;
    if (!snap) throw new Error("Failed to project Soul Link room.");
    return snap;
  }

  async createRoom(input: CreateSyncRoomInput): Promise<SoulLinkRoomSnapshot> {
    const lockKey = "create";
    if (this.#pendingRoomOps.has(lockKey)) {
      throw new Error("A room creation is already in progress.");
    }
    this.#pendingRoomOps.add(lockKey);
    try {
      const settings = await this.#runDb((db) => db.getToolSettings);
      const serverUrl = input.serverUrl
        ? normalizeSyncServerUrl(input.serverUrl)
        : normalizeSyncServerUrl(settings.syncServerUrl);
      const roomCode = generateClientRoomCode();
      const requestId = randomUUID();
      const memberId = randomUUID();
      const memberToken = generateMemberToken();
      const rules = input.rules ?? DEFAULT_RUN_RULES;
      const displayName = input.displayName.trim();

      const joined = await createRemoteRoom({
        serverUrl,
        roomCode,
        requestId,
        roomName: input.roomName.trim(),
        displayName,
        memberId,
        memberToken,
        rules,
      });

      return await this.#persistAndStartRoom(
        {
          id: randomUUID(),
          challengeId: null,
          serverUrl,
          roomCode: joined.room.roomCode,
          roomName: joined.room.name,
          hostMemberId: joined.room.hostMemberId,
          phase: joined.room.phase,
          setup: joined.room.setup,
          rules: joined.room.rules,
          activeRunNumber: joined.room.activeRunNumber,
          nextRunVotes: joined.room.nextRunVotes,
          localMemberId: memberId,
          localMemberToken: memberToken,
          localDisplayName: displayName,
          appliedServerSeq: 0,
          createdAtMs: joined.room.createdAtMs,
          updatedAtMs: joined.room.updatedAtMs,
        },
        joined,
      );
    } finally {
      this.#pendingRoomOps.delete(lockKey);
    }
  }

  async joinRoom(input: JoinSyncRoomInput): Promise<SoulLinkRoomSnapshot> {
    const settings = await this.#runDb((db) => db.getToolSettings);
    const serverUrl = input.serverUrl
      ? normalizeSyncServerUrl(input.serverUrl)
      : normalizeSyncServerUrl(settings.syncServerUrl);
    const normalizedCode =
      normalizeRoomCode(input.roomCode.trim()) ?? input.roomCode.trim().toUpperCase();
    const lockKey = `join:${serverUrl}:${normalizedCode}`;
    if (this.#pendingRoomOps.has(lockKey)) {
      throw new Error("A join request for this room code is already in progress.");
    }
    this.#pendingRoomOps.add(lockKey);
    try {
      const displayName = input.displayName.trim();

      const existingRooms = await this.#runDb((db) => db.listSyncRooms());
      const alreadyJoined = existingRooms.find(
        (r) =>
          normalizeSyncServerUrl(r.serverUrl) === serverUrl &&
          (normalizeRoomCode(r.roomCode) ?? r.roomCode) === normalizedCode,
      );
      if (alreadyJoined) {
        throw new Error("You are already a member of this Soul Link room.");
      }

      const existingPending = await this.#runDb((db) =>
        db.getPendingSyncJoin(serverUrl, normalizedCode),
      );
      const memberId = existingPending?.memberId ?? randomUUID();
      const memberToken = existingPending?.memberToken ?? generateMemberToken();
      if (!existingPending) {
        await this.#runDb((db) =>
          db.savePendingSyncJoin({
            serverUrl,
            roomCode: normalizedCode,
            memberId,
            memberToken,
            createdAtMs: Date.now(),
          }),
        );
      }

      let joined: RoomJoinResponse;
      try {
        joined = await joinRemoteRoom({
          serverUrl,
          roomCode: input.roomCode.trim(),
          displayName,
          memberId,
          memberToken,
        });
      } catch (err) {
        if (
          err instanceof SyncHttpError &&
          err.statusCode >= 400 &&
          err.statusCode < 500 &&
          err.statusCode !== 426 &&
          err.statusCode !== 429
        ) {
          await this.#runDb((db) => db.deletePendingSyncJoin(serverUrl, normalizedCode));
        }
        throw err;
      }

      return await this.#persistAndStartRoom(
        {
          id: randomUUID(),
          challengeId: null,
          serverUrl,
          roomCode: joined.room.roomCode,
          roomName: joined.room.name,
          hostMemberId: joined.room.hostMemberId,
          phase: joined.room.phase,
          setup: joined.room.setup,
          rules: joined.room.rules,
          activeRunNumber: joined.room.activeRunNumber,
          nextRunVotes: joined.room.nextRunVotes,
          localMemberId: memberId,
          localMemberToken: memberToken,
          localDisplayName: displayName,
          appliedServerSeq: 0,
          createdAtMs: joined.room.createdAtMs,
          updatedAtMs: joined.room.updatedAtMs,
        },
        joined,
      );
    } finally {
      this.#pendingRoomOps.delete(lockKey);
    }
  }

  async leaveRoom(roomId: string, forceLocal = false): Promise<void> {
    const rt = this.#runtimes.get(roomId);
    if (rt) {
      if (forceLocal || rt.connectionState === "error" || rt.lastSnapshot?.phase === "closed") {
        rt.connection.dispose();
      } else {
        await rt.connection.mutate({ action: "leave_room" });
      }
      this.#runtimes.delete(roomId);
    }
    await this.#runDb((db) => db.deleteSyncRoom(roomId));
    await this.recomputeAllSnapshots();
  }

  async #mutateRoom(
    roomId: string,
    fn: (rt: ManagedRoomRuntime, room: SyncRoomRecord) => Promise<void>,
    notifyOutbox = false,
    refreshPresence = false,
  ): Promise<SoulLinkRoomSnapshot> {
    const rt = this.#runtimes.get(roomId);
    const room = await this.#runDb((db) => db.getSyncRoomById(roomId));
    if (!rt || !room) throw new Error(`Sync room not found: ${roomId}`);
    await fn(rt, room);
    await rt.connection.waitForApplied();
    rt.historyVersion += 1;
    await this.recomputeAllSnapshots();
    if (notifyOutbox) {
      rt.connection.notifyLocalEventsAppended();
    }
    if (refreshPresence) {
      this.notifyLiveStateUpdated(true);
    }
    const snap = rt.lastSnapshot;
    if (!snap) throw new Error("Room snapshot unavailable.");
    return snap;
  }

  updateRoomSetup(input: UpdateRoomSetupInput): Promise<SoulLinkRoomSnapshot> {
    return this.#mutateRoom(input.roomId, async (rt, room) => {
      const gameId = input.gameId !== undefined ? input.gameId : room.setup.gameId;
      const gameLabel =
        input.gameId !== undefined
          ? (input.gameLabel ?? null)
          : input.gameLabel !== undefined
            ? input.gameLabel
            : room.setup.gameLabel;
      const preferredRomSha256 =
        input.gameId !== undefined
          ? (input.preferredRomSha256 ?? null)
          : input.preferredRomSha256 !== undefined
            ? input.preferredRomSha256
            : room.setup.preferredRomSha256;

      if (input.presetPath !== undefined && input.randomizerSettings !== undefined) {
        throw new InvalidOperationError({
          message:
            "Provide either a .rnqs preset file or structured randomizer settings, not both.",
        });
      }

      let preset: RoomPresetPayload | null = room.setup.preset;
      if (input.randomizerSettings === null) {
        preset = null;
      } else if (input.randomizerSettings !== undefined) {
        const validationErrors = validateRandomizerSettings(input.randomizerSettings, gameId);
        if (validationErrors.length > 0) {
          throw new InvalidOperationError({
            message: validationErrors[0] ?? "Randomizer settings are invalid for this room.",
          });
        }
        const bytes = encodeRnqsBytes(input.randomizerSettings);
        const sha256 = createHash("sha256").update(bytes).digest("hex");
        const postOptions = extractRandomizerPostOptions(input.randomizerSettings);
        const rawName = (input.randomizerPresetName ?? "lockin-randomizer").trim();
        const safeStem = rawName
          .replace(/\.rnqs$/i, "")
          .replaceAll(/[^a-zA-Z0-9._-]+/g, "-")
          .replaceAll(/^-+|-+$/g, "")
          .slice(0, 60);
        preset = {
          fileName: `${safeStem || "lockin-randomizer"}.rnqs`,
          sha256,
          bytesBase64: Buffer.from(bytes).toString("base64"),
          ...(postOptions ? { postOptions } : {}),
        };
      } else if (input.presetPath === null) {
        preset = null;
      } else if (input.presetPath !== undefined) {
        preset = await this.#readPresetFileForSetup(input.presetPath);
      }

      await rt.connection.mutate({
        action: "update_setup",
        expectedSetupRevision: input.expectedSetupRevision,
        gameId,
        gameLabel,
        preferredRomSha256,
        preset,
        ...(input.rules !== undefined ? { rules: input.rules } : {}),
      });
    });
  }

  promoteRoom(input: PromoteSyncRoomInput): Promise<SoulLinkRoomSnapshot> {
    return this.#mutateRoom(input.roomId, async (rt, room) => {
      if (room.setup.preset && room.setup.gameId) {
        const presetError = validateRoomPresetForTarget(room.setup.preset, room.setup.gameId);
        if (presetError !== null) {
          throw new InvalidOperationError({ message: presetError });
        }
      }
      await this.#refreshLobbyEnvironmentCache(true);
      const check = evaluateLocalLobbyState(room, this.#lobbyEnv);
      if (check.lobbyState?.readiness !== "ready") {
        await this.recomputeAllSnapshots();
        throw new InvalidOperationError({
          message:
            check.lobbyState?.missingToolsReason ??
            "Your local ROM or tool setup is no longer ready. Check Setup or ROM Library.",
        });
      }
      // Publish host's verified lobby readiness immediately before promote_room (strictly FIFO on WS).
      rt.localLobbyState = check.lobbyState;
      rt.localMatchedRomPath = check.matchedRomPath;
      rt.localLobbyStateKey = JSON.stringify(check.lobbyState);
      rt.connection.publishPresence(null, check.lobbyState, true);
      await rt.connection.mutate({
        action: "promote_room",
        expectedSetupRevision: input.expectedSetupRevision,
      });
    });
  }

  kickMember(input: KickSyncMemberInput): Promise<SoulLinkRoomSnapshot> {
    return this.#mutateRoom(input.roomId, async (rt) => {
      await rt.connection.mutate({
        action: "kick_member",
        targetMemberId: input.targetMemberId,
      });
    });
  }

  voteNextRun(input: VoteNextRunInput): Promise<SoulLinkRoomSnapshot> {
    return this.#mutateRoom(input.roomId, async (rt) => {
      await rt.connection.mutate({
        action: "vote_next_run",
        expectedActiveRunNumber: input.expectedActiveRunNumber,
        ready: input.ready,
      });
    });
  }

  async retryProvisioning(roomId: string): Promise<SoulLinkRoomSnapshot> {
    const rt = this.#runtimes.get(roomId);
    if (!rt) throw new Error(`Sync room not found: ${roomId}`);
    rt.failedProvisionKeys.clear();
    rt.localProvisioningError = null;
    await this.refreshLobbyReadiness();
    const snap = rt.lastSnapshot;
    if (!snap) throw new Error("Room snapshot unavailable.");
    return snap;
  }

  updateRules(input: UpdateSyncRulesInput): Promise<SoulLinkRoomSnapshot> {
    return this.#mutateRoom(input.roomId, async (rt) => {
      await rt.connection.mutate({
        action: "update_rules",
        rules: input.rules,
        applyMode: input.applyMode,
      });
    });
  }

  applyLinkOverride(input: ApplySoulLinkOverrideInput): Promise<SoulLinkRoomSnapshot> {
    return this.#mutateRoom(input.roomId, async (rt) => {
      await rt.connection.mutate({
        action: "apply_link_override",
        runNumber: input.runNumber,
        override: input.override,
      });
    });
  }

  #createRuntime(room: SyncRoomRecord): ManagedRoomRuntime {
    const existing = this.#runtimes.get(room.id);
    if (existing) return existing;

    const presences = new Map<string, MemberPresence>();
    const initialLobby = evaluateLocalLobbyState(room, this.#lobbyEnv);
    const runtime: ManagedRoomRuntime = {
      roomId: room.id,
      presences,
      seenDeathEventIds: new Set(),
      localBoundAttemptIds: new Set(),
      failedProvisionKeys: new Set(),
      historyVersion: 1,
      cachedHistory: null,
      catchUpCompleted: false,
      hasPublishedTelemetry: false,
      localLobbyState: initialLobby.lobbyState,
      localLobbyStateKey: "",
      localMatchedRomPath: initialLobby.matchedRomPath,
      localProvisioning: false,
      localProvisioningError: null,
      lastObservedActiveRunNumber: room.activeRunNumber,
      lastObservedBoundKey: null,
      connectionState: "disconnected",
      lastError: null,
      lastSnapshot: null,
      connection: new SoulLinkRoomConnection({
        serverUrl: room.serverUrl,
        roomCode: room.roomCode,
        memberId: room.localMemberId,
        memberToken: room.localMemberToken,
        callbacks: {
          getAppliedServerSeq: async () => {
            const fresh = await this.#runDb((db) => db.getSyncRoomById(room.id));
            return fresh?.appliedServerSeq ?? 0;
          },
          getLocalBindings: () =>
            this.#runDb((db) => db.listLocalSyncOutboxBindings(room.id, room.localMemberId)),
          readAttemptEventsAfterSeq: (attemptId, afterSeq, limit) =>
            this.#runDb((db) => db.listAttemptEventsAfterSeq(attemptId, afterSeq, limit)),
          onApplyWelcome: async (welcome) => {
            const res = await this.#runDb((db) =>
              db.applySyncedRoomSnapshotAndEntries({
                roomId: room.id,
                roomUpdate: {
                  roomName: welcome.room.name,
                  hostMemberId: welcome.room.hostMemberId,
                  phase: welcome.room.phase,
                  setup: welcome.room.setup,
                  rules: welcome.room.rules,
                  activeRunNumber: welcome.room.activeRunNumber,
                  nextRunVotes: welcome.room.nextRunVotes,
                  updatedAtMs: welcome.room.updatedAtMs,
                },
                members: welcome.members,
                bindings: welcome.bindings,
                entries: welcome.entries,
              }),
            );
            runtime.historyVersion += 1;
            this.#scheduleRecompute();
            return res;
          },
          onApplyRoomState: async (state) => {
            if (state.room.phase === "lobby") {
              await this.#refreshLobbyEnvironmentCache();
            }
            await this.#runDb((db) =>
              db.applySyncedRoomSnapshotAndEntries({
                roomId: room.id,
                roomUpdate: {
                  roomName: state.room.name,
                  hostMemberId: state.room.hostMemberId,
                  phase: state.room.phase,
                  setup: state.room.setup,
                  rules: state.room.rules,
                  activeRunNumber: state.room.activeRunNumber,
                  nextRunVotes: state.room.nextRunVotes,
                  updatedAtMs: state.room.updatedAtMs,
                },
                members: state.members,
                bindings: state.bindings,
                entries: [],
              }),
            );
            runtime.historyVersion += 1;
            this.#scheduleRecompute();
          },
          onApplyLogEntries: async (entries) => {
            const res = await this.#runDb((db) =>
              db.applySyncedRoomSnapshotAndEntries({
                roomId: room.id,
                entries,
              }),
            );
            runtime.historyVersion += 1;
            this.#scheduleRecompute();
            return res;
          },
          onCatchUpStarted: () => {
            runtime.catchUpCompleted = false;
          },
          onCatchUpFinished: async () => {
            runtime.failedProvisionKeys.clear();
            runtime.localProvisioningError = null;
            const currentRoom = await this.#runDb((db) => db.getSyncRoomById(room.id));
            if (currentRoom?.phase === "lobby") {
              await this.#refreshLobbyEnvironmentCache();
            }
            // Project catch-up replay while catchUpCompleted is still false so historical partner
            // deaths are recorded in seenDeathEventIds without granting mid-battle grace.
            await this.recomputeAllSnapshots();
            runtime.catchUpCompleted = true;
            await this.recomputeAllSnapshots();
          },
          onPushAck: async (ack) => {
            await this.#runDb((db) =>
              db.updateSyncBindingAck(
                room.id,
                ack.runNumber,
                room.localMemberId,
                ack.attemptId,
                ack.ackedClientSeq,
              ),
            );
          },
          onPresenceSnapshot: (list) => {
            presences.clear();
            for (const item of list) {
              presences.set(item.memberId, item);
            }
            this.#scheduleRecompute();
          },
          onPresenceUpdate: (presence) => {
            presences.set(presence.memberId, presence);
            this.#scheduleRecompute();
          },
          onPresenceRequested: () => {
            void (async () => {
              const currentRoom = await this.#runDb((db) => db.getSyncRoomById(room.id));
              if (currentRoom?.phase === "lobby") {
                await this.#refreshLobbyEnvironmentCache();
                await this.recomputeAllSnapshots();
              }
              const ctx = this.#getActiveLiveContext();
              const snap = runtime.lastSnapshot;
              const localMember = snap?.projected.members.find((m) => m.isLocal);
              const telemetry =
                snap &&
                snap.phase === "active" &&
                ctx.attemptId &&
                localMember?.boundAttemptId === ctx.attemptId
                  ? buildTelemetryFromLive(ctx, snap.activeRunNumber)
                  : null;
              runtime.hasPublishedTelemetry = telemetry !== null;
              runtime.connection.publishPresence(telemetry, runtime.localLobbyState, true);
            })();
          },
          onStateChange: (state, errorMessage) => {
            runtime.connectionState = state;
            runtime.lastError = errorMessage;
            if (state !== "connected") {
              presences.clear();
              runtime.hasPublishedTelemetry = false;
              runtime.catchUpCompleted = false;
              runtime.localLobbyStateKey = "";
            }
            this.#scheduleRecompute();
          },
          getLatestPresence: () => {
            const ctx = this.#getActiveLiveContext();
            const snap = runtime.lastSnapshot;
            const localMember = snap?.projected.members.find((m) => m.isLocal);
            let telemetry: MemberTelemetry | null = null;
            if (
              snap &&
              snap.phase === "active" &&
              ctx.attemptId &&
              localMember?.boundAttemptId === ctx.attemptId
            ) {
              telemetry = buildTelemetryFromLive(ctx, snap.activeRunNumber);
            }
            runtime.hasPublishedTelemetry = telemetry !== null;
            return { telemetry, lobbyState: runtime.localLobbyState };
          },
        },
      }),
    };

    this.#runtimes.set(room.id, runtime);
    runtime.connection.start();
    return runtime;
  }

  #maybeStartProvisioning(
    runtime: ManagedRoomRuntime,
    room: SyncRoomRecord,
    localBindingAttemptId: string | null,
    localMemberLeft: boolean,
  ): void {
    if (
      room.phase !== "active" ||
      room.activeRunNumber < 1 ||
      localBindingAttemptId !== null ||
      localMemberLeft ||
      runtime.connectionState !== "connected" ||
      !runtime.catchUpCompleted
    ) {
      return;
    }
    const key = `${room.id}:${room.activeRunNumber}`;
    // Serialize strictly per roomId so concurrent run advances can never create duplicate challenges.
    if (this.#provisioningRooms.has(room.id) || runtime.failedProvisionKeys.has(key)) {
      return;
    }
    this.#provisioningRooms.add(room.id);
    runtime.localProvisioning = true;
    runtime.localProvisioningError = null;

    const targetRunNumber = room.activeRunNumber;
    void (async () => {
      try {
        const provisioned = await this.#provisionRoomRun({
          room,
          runNumber: targetRunNumber,
        });
        if (!this.#runtimes.has(room.id)) return;
        await runtime.connection.mutate({
          action: "bind_attempt",
          runNumber: targetRunNumber,
          attemptId: provisioned.attemptId,
        });
        await runtime.connection.waitForApplied();
        runtime.localProvisioning = false;
        runtime.localProvisioningError = null;
        runtime.historyVersion += 1;
        runtime.connection.notifyLocalEventsAppended();
      } catch (err) {
        runtime.localProvisioning = false;
        runtime.localProvisioningError = err instanceof Error ? err.message : String(err);
        runtime.failedProvisionKeys.add(key);
      } finally {
        this.#provisioningRooms.delete(room.id);
        this.#scheduleRecompute();
      }
    })();
  }

  #consumeRecomputeDirty(): boolean {
    if (!this.#recomputeDirty) return false;
    this.#recomputeDirty = false;
    return true;
  }

  #scheduleRecompute(): void {
    if (this.#recomputeInFlight) {
      this.#recomputeDirty = true;
      return;
    }
    const run = async (): Promise<void> => {
      try {
        await this.#runRecomputePass();
      } catch {
        // Ignore transient recompute errors; next trigger will retry.
      } finally {
        this.#recomputeInFlight = null;
        if (this.#consumeRecomputeDirty()) {
          this.#scheduleRecompute();
        }
      }
    };
    this.#recomputeInFlight = run();
  }

  async recomputeAllSnapshots(): Promise<void> {
    if (this.#recomputeInFlight) {
      await this.#recomputeInFlight;
      return this.recomputeAllSnapshots();
    }
    const promise = this.#runRecomputePass();
    this.#recomputeInFlight = promise.then(
      () => undefined,
      () => undefined,
    );
    try {
      await promise;
    } finally {
      this.#recomputeInFlight = null;
      if (this.#consumeRecomputeDirty()) {
        this.#scheduleRecompute();
      }
    }
  }

  async #runRecomputePass(): Promise<void> {
    const liveCtx = this.#getActiveLiveContext();
    const runtimes = [...this.#runtimes.values()];
    if (runtimes.length === 0) {
      this.#lastSnapshots = [];
      for (const listener of this.#listeners) {
        listener(this.#lastSnapshots);
      }
      this.#onPartnerStateChanged();
      return;
    }

    const computed = await Promise.all(
      runtimes.map((rt) => this.#computeRoomSnapshot(rt, liveCtx)),
    );
    const snapshots = computed.filter((snap): snap is SoulLinkRoomSnapshot => snap !== null);

    this.#lastSnapshots = snapshots;
    for (const listener of this.#listeners) {
      listener(snapshots);
    }
    this.#onPartnerStateChanged();
  }

  async #ensurePreparedHistory(
    runtime: ManagedRoomRuntime,
    liveCtx: ActiveLiveContext,
  ): Promise<CachedRoomHistory | null> {
    const profileId = liveCtx.romProfile?.profileId ?? liveCtx.memoryProfile ?? null;
    const cached = runtime.cachedHistory;
    if (
      cached &&
      cached.historyVersion === runtime.historyVersion &&
      cached.profileId === profileId &&
      cached.romProfile === liveCtx.romProfile
    ) {
      return cached;
    }

    const targetVersion = runtime.historyVersion;
    const room = await this.#runDb((db) => db.getSyncRoomById(runtime.roomId));
    if (!room) return null;

    const [members, bindings, logEntries, existingGrace, localChallengeAttempts] =
      await Promise.all([
        this.#runDb((db) => db.listSyncRoomMembers(room.id)),
        this.#runDb((db) => db.listSyncRoomBindings(room.id)),
        this.#runDb((db) => db.listSyncRoomLog(room.id)),
        this.#runDb((db) => db.listSyncBattleGrace(room.id)),
        room.challengeId
          ? this.#runDb((db) => db.listAttemptsByChallengeId(room.challengeId ?? ""))
          : Promise.resolve([]),
      ]);

    const localAttemptStatusById = new Map(
      localChallengeAttempts.map((att) => [att.id, att.status]),
    );
    const localAttemptStatusByRun = new Map<number, AttemptStatus>();
    for (const att of localChallengeAttempts) {
      localAttemptStatusByRun.set(att.attemptNumber, att.status);
    }
    for (const b of bindings) {
      if (b.memberId === room.localMemberId) {
        const st = localAttemptStatusById.get(b.attemptId);
        if (st) {
          localAttemptStatusByRun.set(b.runNumber, st);
        }
      }
    }

    runtime.localBoundAttemptIds.clear();
    for (const b of bindings) {
      if (b.memberId === room.localMemberId) {
        runtime.localBoundAttemptIds.add(b.attemptId);
      }
    }
    for (const entry of logEntries) {
      if (
        entry.payload.kind === "member_binding" &&
        entry.payload.memberId === room.localMemberId
      ) {
        runtime.localBoundAttemptIds.add(entry.payload.attemptId);
      }
    }

    const localBinding =
      room.activeRunNumber > 0
        ? bindings.find(
            (b) => b.runNumber === room.activeRunNumber && b.memberId === room.localMemberId,
          )
        : undefined;
    const localPendingEvents: readonly AttemptEventRecord[] = localBinding
      ? await this.#runDb((db) => db.listAttemptEvents(localBinding.attemptId))
      : [];

    const roomSummary = toRoomSummary(room);
    const localRoomKey = makeSyncRoomKey(room.serverUrl, room.roomCode);
    const areaKeyNamespace = getAreaKeyNamespace(profileId);
    const checkTrackableLocation = (locId: number) => isTrackableLocationId(locId, profileId);

    const prepared = prepareSoulLinkHistory({
      room: roomSummary,
      runNumber: room.activeRunNumber,
      localMemberId: room.localMemberId,
      localRoomKey,
      members,
      bindings,
      logEntries,
      appliedServerSeq: room.appliedServerSeq,
      localPendingEvents,
      resolveAreaName: liveCtx.resolveAreaName,
      areaKeyNamespace,
      isTrackableLocationId: checkTrackableLocation,
      knownAreas: liveCtx.knownAreas,
    });

    const archivedRunSummaries: SoulLinkRunSummary[] = [];
    if (room.phase === "active" && room.activeRunNumber > 1) {
      const archivedRunNumbers = Array.from({ length: room.activeRunNumber - 1 }, (_, i) => i + 1);
      const archivedPendingEventsList = await Promise.all(
        archivedRunNumbers.map((runNum) => {
          const archivedLocalBinding = bindings.find(
            (b) => b.runNumber === runNum && b.memberId === room.localMemberId,
          );
          return archivedLocalBinding
            ? this.#runDb((db) => db.listAttemptEvents(archivedLocalBinding.attemptId))
            : Promise.resolve<readonly AttemptEventRecord[]>([]);
        }),
      );
      for (let i = 0; i < archivedRunNumbers.length; i++) {
        const runNum = archivedRunNumbers[i];
        if (runNum === undefined) continue;
        const archivedProjected = projectSoulLinkState({
          room: roomSummary,
          runNumber: runNum,
          localMemberId: room.localMemberId,
          localRoomKey,
          members,
          bindings,
          logEntries,
          appliedServerSeq: room.appliedServerSeq,
          localPendingEvents: archivedPendingEventsList[i] ?? [],
          resolveAreaName: liveCtx.resolveAreaName,
          areaKeyNamespace,
          isTrackableLocationId: checkTrackableLocation,
          knownAreas: liveCtx.knownAreas,
        });
        const rawArchivedOutcome = localAttemptStatusByRun.get(runNum);
        const archivedOutcome: AttemptStatus =
          rawArchivedOutcome === "completed" ? "completed" : "failed";
        archivedRunSummaries.push(
          computeSoulLinkRunSummary({
            runNumber: runNum,
            isActive: false,
            outcome: archivedOutcome,
            projected: archivedProjected,
          }),
        );
      }
    }

    const nextCache: CachedRoomHistory = {
      historyVersion: targetVersion,
      profileId,
      romProfile: liveCtx.romProfile,
      room,
      members,
      localBindingAttemptId: localBinding?.attemptId ?? null,
      localAttemptStatusByRun,
      archivedRunSummaries,
      existingGrace,
      prepared,
    };
    runtime.cachedHistory = nextCache;
    return nextCache;
  }

  async #computeRoomSnapshot(
    runtime: ManagedRoomRuntime,
    liveCtx: ActiveLiveContext,
  ): Promise<SoulLinkRoomSnapshot | null> {
    if (!this.#runtimes.has(runtime.roomId)) return null;
    const historyCache = await this.#ensurePreparedHistory(runtime, liveCtx);
    if (!historyCache) return null;

    const { room, localBindingAttemptId, prepared } = historyCache;

    // Recompute local lobby readiness & matched ROM path; only advance localLobbyStateKey
    // when we actually publish over an open caught-up connection so updates are never dropped.
    const evaluatedLobby = evaluateLocalLobbyState(room, this.#lobbyEnv);
    const nextLobbyKey = JSON.stringify(evaluatedLobby.lobbyState);
    runtime.localLobbyState = evaluatedLobby.lobbyState;
    runtime.localMatchedRomPath = evaluatedLobby.matchedRomPath;
    if (
      nextLobbyKey !== runtime.localLobbyStateKey &&
      runtime.connectionState === "connected" &&
      runtime.catchUpCompleted
    ) {
      runtime.localLobbyStateKey = nextLobbyKey;
      const isLiveBoundNow = Boolean(
        room.phase === "active" &&
        liveCtx.attemptId &&
        localBindingAttemptId &&
        localBindingAttemptId === liveCtx.attemptId,
      );
      const telemetry = isLiveBoundNow
        ? buildTelemetryFromLive(liveCtx, room.activeRunNumber)
        : null;
      runtime.connection.publishPresence(telemetry, runtime.localLobbyState, true);
    }

    const isLiveBound = Boolean(
      room.phase === "active" &&
      liveCtx.attemptId &&
      localBindingAttemptId &&
      localBindingAttemptId === liveCtx.attemptId,
    );
    const localTelemetry = isLiveBound
      ? buildTelemetryFromLive(liveCtx, room.activeRunNumber)
      : null;

    const projectOnce = (graceRecords: readonly SoulLinkBattleGraceRecord[]) =>
      projectSoulLinkWithLive(prepared, {
        localLiveState: isLiveBound ? liveCtx.liveState : null,
        localSpeciesPrimaryTypes: isLiveBound
          ? (liveCtx.romProfile?.speciesPrimaryTypes ?? null)
          : null,
        localResolveFormPersonalIndex: isLiveBound
          ? (liveCtx.romProfile?.resolveFormPersonalIndex ?? null)
          : null,
        localDebugIgnoredInstanceKeys: isLiveBound
          ? (liveCtx.debugIgnoredInstanceKeys ?? null)
          : null,
        localTelemetry,
        localLobbyState: runtime.localLobbyState,
        presences: runtime.presences,
        activeBattleId: isLiveBound ? liveCtx.activeBattleId : null,
        battleGraceRecords: graceRecords,
      });

    let projected = projectOnce(historyCache.existingGrace);
    const localMemberProj = projected.members.find((m) => m.isLocal);
    if (localMemberProj) {
      const newlyObservedGrace: SoulLinkBattleGraceRecord[] = [];
      const activeBattleId = isLiveBound ? liveCtx.activeBattleId : null;

      for (const [pokemonId, detail] of Object.entries(localMemberProj.linkedDeathDetails)) {
        for (const deathId of detail.allDeathEventIds) {
          if (runtime.seenDeathEventIds.has(deathId)) continue;
          if (runtime.catchUpCompleted && activeBattleId !== null) {
            newlyObservedGrace.push({
              deathEventId: deathId,
              memberId: room.localMemberId,
              pokemonId,
              battleId: activeBattleId,
            });
          }
        }
      }

      for (const deathId of projected.activeDeathEventIds) {
        runtime.seenDeathEventIds.add(deathId);
      }
      for (const detail of Object.values(localMemberProj.linkedDeathDetails)) {
        for (const deathId of detail.allDeathEventIds) {
          runtime.seenDeathEventIds.add(deathId);
        }
      }

      if (newlyObservedGrace.length > 0) {
        await this.#runDb((db) =>
          db.recordSyncBattleGrace(room.id, newlyObservedGrace, Date.now()),
        );
        const nextGrace = [...historyCache.existingGrace, ...newlyObservedGrace];
        historyCache.existingGrace = nextGrace;
        projected = projectOnce(nextGrace);
      }
    }

    this.#maybeStartProvisioning(
      runtime,
      room,
      localBindingAttemptId,
      localMemberProj?.leftAtMs !== null,
    );

    const stats =
      room.phase === "active" && room.activeRunNumber > 0
        ? computeSoulLinkRoomStats({
            members: historyCache.members,
            currentRun: computeSoulLinkRunSummary({
              runNumber: room.activeRunNumber,
              isActive: true,
              outcome: historyCache.localAttemptStatusByRun.get(room.activeRunNumber) ?? "active",
              projected,
            }),
            archivedRuns: historyCache.archivedRunSummaries,
          })
        : undefined;

    const snapshot: SoulLinkRoomSnapshot = {
      roomId: room.id,
      challengeId: room.challengeId,
      serverUrl: room.serverUrl,
      roomCode: room.roomCode,
      roomName: room.roomName,
      hostMemberId: room.hostMemberId,
      localMemberId: room.localMemberId,
      localDisplayName: room.localDisplayName,
      phase: room.phase,
      setup: room.setup,
      activeRunNumber: room.activeRunNumber,
      nextRunVotes: room.nextRunVotes,
      localMatchedRomPath: runtime.localMatchedRomPath,
      localProvisioning: runtime.localProvisioning,
      localProvisioningError: runtime.localProvisioningError,
      connectionState: runtime.connectionState,
      lastError: runtime.lastError,
      projected,
      ...(stats ? { stats } : {}),
    };
    runtime.lastSnapshot = snapshot;

    const prevRunNumber = runtime.lastObservedActiveRunNumber;
    if (room.phase === "active" && room.activeRunNumber > prevRunNumber) {
      runtime.lastObservedActiveRunNumber = room.activeRunNumber;
      if (prevRunNumber >= 1 && room.challengeId) {
        this.#onRoomRunStateChanged?.({
          kind: "run_advanced",
          roomId: room.id,
          challengeId: room.challengeId,
          runNumber: room.activeRunNumber,
          boundAttemptId: localBindingAttemptId,
        });
      }
    } else if (room.phase !== "active") {
      runtime.lastObservedActiveRunNumber = room.activeRunNumber;
    }

    const boundKey =
      room.phase === "active" && localBindingAttemptId
        ? `${room.activeRunNumber}:${localBindingAttemptId}`
        : null;
    if (
      boundKey !== null &&
      boundKey !== runtime.lastObservedBoundKey &&
      room.challengeId &&
      localBindingAttemptId
    ) {
      runtime.lastObservedBoundKey = boundKey;
      this.#onRoomRunStateChanged?.({
        kind: "binding_ready",
        roomId: room.id,
        challengeId: room.challengeId,
        runNumber: room.activeRunNumber,
        boundAttemptId: localBindingAttemptId,
      });
    }

    return snapshot;
  }
}
