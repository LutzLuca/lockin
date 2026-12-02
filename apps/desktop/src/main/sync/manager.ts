import { randomUUID } from "node:crypto";
import {
  DEFAULT_SOUL_LINK_RULES,
  LEVEL_CAP_RULE_OFF,
  formatCanonicalAreaKey,
  normalizeRoomCode,
  normalizeRunRules,
  type ApplySoulLinkOverrideInput,
  type AreaChoice,
  type AttemptEventRecord,
  type AttemptTrackerView,
  type BindSyncAttemptInput,
  type CreateSyncRoomInput,
  type JoinSyncRoomInput,
  type LevelCapRule,
  type LiveGameState,
  type MemberPresence,
  type MemberTelemetry,
  type RoomJoinResponse,
  type RunRules,
  type SoulLinkBattleGraceRecord,
  type SoulLinkRoomSnapshot,
  type StartSyncRunInput,
  type SyncConnectionState,
  type UpdateSyncRulesInput,
} from "@lockin/domain";
import type { Effect } from "effect";
import type { LockinDbService, SyncRoomRecord } from "../db.ts";
import {
  getAreaKeyNamespace,
  isTrackableLocationId,
  type GameRomProfile,
} from "../game-profile.ts";
import { resolvePrimaryType } from "../gen4/types.ts";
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
  readonly romProfile: GameRomProfile | null;
  readonly activeBattleId: string | null;
  readonly overLevelCapInstanceKeys?: readonly string[];
  readonly debugIgnoredInstanceKeys?: ReadonlySet<string> | null;
  readonly resolveAreaName: (areaKey: string) => string | null;
  readonly knownAreas: readonly AreaChoice[];
}

interface CachedRoomHistory {
  readonly historyVersion: number;
  readonly romProfile: GameRomProfile | null;
  readonly room: SyncRoomRecord;
  readonly localBindingAttemptId: string | null;
  existingGrace: readonly SoulLinkBattleGraceRecord[];
  readonly prepared: PreparedSoulLinkHistory;
}

interface ManagedRoomRuntime {
  readonly roomId: string;
  readonly connection: SoulLinkRoomConnection;
  readonly presences: Map<string, MemberPresence>;
  readonly seenDeathEventIds: Set<string>;
  readonly localBoundAttemptIds: Set<string>;
  historyVersion: number;
  cachedHistory: CachedRoomHistory | null;
  catchUpCompleted: boolean;
  hasPublishedTelemetry: boolean;
  connectionState: SyncConnectionState;
  lastError: string | null;
  lastSnapshot: SoulLinkRoomSnapshot | null;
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
    ...(() => {
      const filteredOverCap = (ctx.overLevelCapInstanceKeys ?? []).filter(
        (key) => !ctx.debugIgnoredInstanceKeys?.has(key),
      );
      return filteredOverCap.length > 0
        ? { overLevelCapInstanceKeys: filteredOverCap.slice(0, 6) }
        : {};
    })(),
    updatedAtMs: live.updatedAtMs,
  };
}

export class SoulLinkManager {
  readonly #runDb: <A>(fn: (db: LockinDbService) => Effect.Effect<A, unknown>) => Promise<A>;
  readonly #getActiveLiveContext: () => ActiveLiveContext;
  readonly #onPartnerStateChanged: () => void;
  readonly #runtimes = new Map<string, ManagedRoomRuntime>();
  readonly #pendingChallengeOps = new Set<string>();
  readonly #listeners = new Set<(rooms: readonly SoulLinkRoomSnapshot[]) => void>();
  #lastSnapshots: readonly SoulLinkRoomSnapshot[] = [];
  #lastLiveRecomputeKey = "";
  #recomputeInFlight: Promise<void> | null = null;
  #recomputeDirty = false;

  constructor(params: {
    readonly runDb: <A>(fn: (db: LockinDbService) => Effect.Effect<A, unknown>) => Promise<A>;
    readonly getActiveLiveContext: () => ActiveLiveContext;
    readonly onPartnerStateChanged: () => void;
  }) {
    this.#runDb = params.runDb;
    this.#getActiveLiveContext = params.getActiveLiveContext;
    this.#onPartnerStateChanged = params.onPartnerStateChanged;
  }

  async init(): Promise<void> {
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
      rules: normalizeRunRules(snap.projected.rules),
    };
  }

  hasStarterRareCandiesRuleForAttempt(attemptId: string): boolean {
    const resolved = this.getEffectiveRulesForAttempt(attemptId);
    return resolved.rules?.starterRareCandies === true;
  }

  getLevelCapRuleForAttempt(attemptId: string): {
    readonly boundToRoom: boolean;
    readonly rule: LevelCapRule;
  } {
    const resolved = this.getEffectiveRulesForAttempt(attemptId);
    if (!resolved.boundToRoom || !resolved.rules) {
      return { boundToRoom: false, rule: LEVEL_CAP_RULE_OFF };
    }
    return {
      boundToRoom: true,
      rule: resolved.rules.levelCapRule,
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
      room: {
        roomCode: room.roomCode,
        name: room.roomName,
        hostMemberId: room.hostMemberId,
        rules: room.rules,
        activeRunNumber: room.activeRunNumber,
        createdAtMs: room.createdAtMs,
        updatedAtMs: room.updatedAtMs,
      },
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
      // Wake outbox for ANY persisted local binding across current or prior runs.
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

  notifyLiveStateUpdated(immediatePresence = false): void {
    if (this.#runtimes.size === 0) return;
    const ctx = this.#getActiveLiveContext();
    let liveKey = `${ctx.attemptId ?? ""}|${ctx.activeBattleId ?? ""}`;
    for (const rt of this.#runtimes.values()) {
      const snap = rt.lastSnapshot;
      const localMember = snap?.projected.members.find((m) => m.isLocal);
      if (snap && ctx.attemptId && localMember?.boundAttemptId === ctx.attemptId) {
        const telemetry = buildTelemetryFromLive(ctx, snap.activeRunNumber);
        rt.connection.publishTelemetry(telemetry, immediatePresence);
        if (telemetry) {
          rt.hasPublishedTelemetry = true;
          const { updatedAtMs: _ignored, ...stableTelemetry } = telemetry;
          liveKey += `|${rt.roomId}:${JSON.stringify(stableTelemetry)}`;
        } else {
          rt.hasPublishedTelemetry = false;
        }
      } else if (!ctx.attemptId || rt.hasPublishedTelemetry) {
        rt.hasPublishedTelemetry = false;
        rt.connection.publishTelemetry(null, true);
      }
    }
    if (liveKey !== this.#lastLiveRecomputeKey) {
      this.#lastLiveRecomputeKey = liveKey;
      this.#scheduleRecompute();
    }
  }

  async #assertAttemptOwnership(challengeId: string, attemptId: string | null): Promise<void> {
    if (!attemptId) return;
    const attempt = await this.#runDb((db) => db.getAttemptById(attemptId));
    if (!attempt || attempt.challengeId !== challengeId) {
      throw new Error("Selected attempt does not belong to this challenge.");
    }
  }

  async #withChallengeSetupLock<T>(
    challengeId: string,
    boundAttemptId: string | null,
    fn: (serverUrl: string) => Promise<T>,
  ): Promise<T> {
    if (this.#pendingChallengeOps.has(challengeId)) {
      throw new Error("A room setup operation is already in progress for this challenge.");
    }
    this.#pendingChallengeOps.add(challengeId);
    try {
      const challenge = await this.#runDb((db) => db.getChallengeById(challengeId));
      if (!challenge) {
        throw new Error(`Challenge not found: ${challengeId}`);
      }
      await this.#assertAttemptOwnership(challengeId, boundAttemptId);
      const existing = await this.#runDb((db) => db.getSyncRoomByChallengeId(challengeId));
      if (existing) {
        throw new Error("This challenge is already linked to a Soul Link room. Leave it first.");
      }
      const settings = await this.#runDb((db) => db.getToolSettings);
      return await fn(normalizeSyncServerUrl(settings.syncServerUrl));
    } finally {
      this.#pendingChallengeOps.delete(challengeId);
    }
  }

  async #persistAndStartRoom(
    record: SyncRoomRecord,
    joined: RoomJoinResponse,
  ): Promise<SoulLinkRoomSnapshot> {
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

  createRoom(input: CreateSyncRoomInput): Promise<SoulLinkRoomSnapshot> {
    return this.#withChallengeSetupLock(
      input.challengeId,
      input.boundAttemptId,
      async (defaultUrl) => {
        const serverUrl = input.serverUrl ? normalizeSyncServerUrl(input.serverUrl) : defaultUrl;
        const roomCode = generateClientRoomCode();
        const requestId = randomUUID();
        const memberId = randomUUID();
        const memberToken = generateMemberToken();
        const rules = input.rules ?? DEFAULT_SOUL_LINK_RULES;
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
          boundAttemptId: input.boundAttemptId,
        });

        return this.#persistAndStartRoom(
          {
            id: randomUUID(),
            challengeId: input.challengeId,
            serverUrl,
            roomCode: joined.room.roomCode,
            roomName: joined.room.name,
            hostMemberId: joined.room.hostMemberId,
            rules: joined.room.rules,
            activeRunNumber: joined.room.activeRunNumber,
            localMemberId: memberId,
            localMemberToken: memberToken,
            localDisplayName: displayName,
            createRequestId: requestId,
            appliedServerSeq: 0,
            createdAtMs: joined.room.createdAtMs,
            updatedAtMs: joined.room.updatedAtMs,
          },
          joined,
        );
      },
    );
  }

  joinRoom(input: JoinSyncRoomInput): Promise<SoulLinkRoomSnapshot> {
    return this.#withChallengeSetupLock(
      input.challengeId,
      input.boundAttemptId,
      async (defaultUrl) => {
        const serverUrl = input.serverUrl ? normalizeSyncServerUrl(input.serverUrl) : defaultUrl;
        const normalizedCode =
          normalizeRoomCode(input.roomCode.trim()) ?? input.roomCode.trim().toUpperCase();
        const displayName = input.displayName.trim();

        // Persist pending join credentials before calling the server so a lost HTTP response
        // retries idempotently instead of creating duplicate ghost members in the room.
        const existingPending = await this.#runDb((db) =>
          db.getPendingSyncJoin(input.challengeId, serverUrl, normalizedCode),
        );
        const memberId = existingPending?.memberId ?? randomUUID();
        const memberToken = existingPending?.memberToken ?? generateMemberToken();
        if (!existingPending) {
          await this.#runDb((db) =>
            db.savePendingSyncJoin({
              challengeId: input.challengeId,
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
            boundAttemptId: input.boundAttemptId,
          });
        } catch (err) {
          if (err instanceof SyncHttpError && err.statusCode >= 400 && err.statusCode < 500) {
            await this.#runDb((db) =>
              db.deletePendingSyncJoin(input.challengeId, serverUrl, normalizedCode),
            );
          }
          throw err;
        }

        return this.#persistAndStartRoom(
          {
            id: randomUUID(),
            challengeId: input.challengeId,
            serverUrl,
            roomCode: joined.room.roomCode,
            roomName: joined.room.name,
            hostMemberId: joined.room.hostMemberId,
            rules: joined.room.rules,
            activeRunNumber: joined.room.activeRunNumber,
            localMemberId: memberId,
            localMemberToken: memberToken,
            localDisplayName: displayName,
            createRequestId: null,
            appliedServerSeq: 0,
            createdAtMs: joined.room.createdAtMs,
            updatedAtMs: joined.room.updatedAtMs,
          },
          joined,
        );
      },
    );
  }

  async leaveRoom(roomId: string, forceLocal = false): Promise<void> {
    const rt = this.#runtimes.get(roomId);
    if (rt) {
      if (forceLocal || rt.connectionState === "error") {
        rt.connection.dispose();
      } else {
        await rt.connection.leaveRoom();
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

  bindAttempt(input: BindSyncAttemptInput): Promise<SoulLinkRoomSnapshot> {
    return this.#mutateRoom(
      input.roomId,
      async (rt, room) => {
        await this.#assertAttemptOwnership(room.challengeId, input.attemptId);
        await rt.connection.bindAttempt(input.runNumber, input.attemptId);
      },
      true,
      true,
    );
  }

  startRun(input: StartSyncRunInput): Promise<SoulLinkRoomSnapshot> {
    return this.#mutateRoom(
      input.roomId,
      async (rt, room) => {
        await this.#assertAttemptOwnership(room.challengeId, input.boundAttemptId);
        await rt.connection.startRun(input.expectedActiveRunNumber, input.boundAttemptId);
      },
      Boolean(input.boundAttemptId),
      true,
    );
  }

  updateRules(input: UpdateSyncRulesInput): Promise<SoulLinkRoomSnapshot> {
    return this.#mutateRoom(input.roomId, async (rt) => {
      await rt.connection.updateRules(input.rules, input.applyMode);
    });
  }

  applyLinkOverride(input: ApplySoulLinkOverrideInput): Promise<SoulLinkRoomSnapshot> {
    return this.#mutateRoom(input.roomId, async (rt) => {
      await rt.connection.applyLinkOverride(input.runNumber, input.override);
    });
  }

  #createRuntime(room: SyncRoomRecord): ManagedRoomRuntime {
    const existing = this.#runtimes.get(room.id);
    if (existing) return existing;

    const presences = new Map<string, MemberPresence>();
    const runtime: ManagedRoomRuntime = {
      roomId: room.id,
      presences,
      seenDeathEventIds: new Set(),
      localBoundAttemptIds: new Set(),
      historyVersion: 1,
      cachedHistory: null,
      catchUpCompleted: false,
      hasPublishedTelemetry: false,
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
          getLocalBindings: async () => {
            const bindings = await this.#runDb((db) => db.listSyncRoomBindings(room.id));
            return bindings
              .filter((b) => b.memberId === room.localMemberId)
              .map((b) => ({
                runNumber: b.runNumber,
                attemptId: b.attemptId,
                ackedClientSeq: b.ackedClientSeq,
              }));
          },
          readAttemptEventsAfterSeq: (attemptId, afterSeq, limit) =>
            this.#runDb((db) => db.listAttemptEventsAfterSeq(attemptId, afterSeq, limit)),
          onApplyWelcome: async (welcome) => {
            const res = await this.#runDb((db) =>
              db.applySyncedRoomSnapshotAndEntries({
                roomId: room.id,
                roomUpdate: {
                  roomName: welcome.room.name,
                  hostMemberId: welcome.room.hostMemberId,
                  rules: welcome.room.rules,
                  activeRunNumber: welcome.room.activeRunNumber,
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
          onCatchUpFinished: async () => {
            await this.recomputeAllSnapshots();
            runtime.catchUpCompleted = true;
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
          onStateChange: (state, errorMessage) => {
            runtime.connectionState = state;
            runtime.lastError = errorMessage;
            if (state !== "connected") {
              presences.clear();
              runtime.hasPublishedTelemetry = false;
            }
            this.#scheduleRecompute();
          },
          getLatestTelemetry: () => {
            const ctx = this.#getActiveLiveContext();
            const snap = runtime.lastSnapshot;
            const localMember = snap?.projected.members.find((m) => m.isLocal);
            if (!snap || !ctx.attemptId || localMember?.boundAttemptId !== ctx.attemptId) {
              runtime.hasPublishedTelemetry = false;
              return null;
            }
            const telemetry = buildTelemetryFromLive(ctx, snap.activeRunNumber);
            runtime.hasPublishedTelemetry = telemetry !== null;
            return telemetry;
          },
        },
      }),
    };

    this.#runtimes.set(room.id, runtime);
    runtime.connection.start();
    return runtime;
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
    const cached = runtime.cachedHistory;
    if (
      cached &&
      cached.historyVersion === runtime.historyVersion &&
      cached.romProfile === liveCtx.romProfile
    ) {
      return cached;
    }

    const targetVersion = runtime.historyVersion;
    const room = await this.#runDb((db) => db.getSyncRoomById(runtime.roomId));
    if (!room) return null;

    const [members, bindings, logEntries, existingGrace] = await Promise.all([
      this.#runDb((db) => db.listSyncRoomMembers(room.id)),
      this.#runDb((db) => db.listSyncRoomBindings(room.id)),
      this.#runDb((db) => db.listSyncRoomLog(room.id)),
      this.#runDb((db) => db.listSyncBattleGrace(room.id)),
    ]);

    runtime.localBoundAttemptIds.clear();
    for (const b of bindings) {
      if (b.memberId === room.localMemberId) {
        runtime.localBoundAttemptIds.add(b.attemptId);
      }
    }

    const localBinding = bindings.find(
      (b) => b.runNumber === room.activeRunNumber && b.memberId === room.localMemberId,
    );
    const localPendingEvents: readonly AttemptEventRecord[] = localBinding
      ? await this.#runDb((db) => db.listAttemptEvents(localBinding.attemptId))
      : [];

    const prepared = prepareSoulLinkHistory({
      room: {
        roomCode: room.roomCode,
        name: room.roomName,
        hostMemberId: room.hostMemberId,
        rules: room.rules,
        activeRunNumber: room.activeRunNumber,
        createdAtMs: room.createdAtMs,
        updatedAtMs: room.updatedAtMs,
      },
      runNumber: room.activeRunNumber,
      localMemberId: room.localMemberId,
      localRoomKey: makeSyncRoomKey(room.serverUrl, room.roomCode),
      members,
      bindings,
      logEntries,
      appliedServerSeq: room.appliedServerSeq,
      localPendingEvents,
      resolveAreaName: liveCtx.resolveAreaName,
      areaKeyNamespace: getAreaKeyNamespace(liveCtx.romProfile?.profileId ?? null),
      isTrackableLocationId: (locId) =>
        isTrackableLocationId(locId, liveCtx.romProfile?.profileId ?? null),
      knownAreas: liveCtx.knownAreas,
    });

    const nextCache: CachedRoomHistory = {
      historyVersion: targetVersion,
      romProfile: liveCtx.romProfile,
      room,
      localBindingAttemptId: localBinding?.attemptId ?? null,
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
    const isLiveBound = Boolean(
      liveCtx.attemptId && localBindingAttemptId && localBindingAttemptId === liveCtx.attemptId,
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
        localDebugIgnoredInstanceKeys: isLiveBound
          ? (liveCtx.debugIgnoredInstanceKeys ?? null)
          : null,
        localTelemetry,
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
          // Only grant mid-battle grace for partner deaths newly observed AFTER initial catch-up while in a live battle.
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

      // Mark ALL observed partner deaths as seen — including deaths observed while the local slot
      // was still empty — so a later catch in a subsequent battle never gains mid-battle grace.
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

    const snapshot: SoulLinkRoomSnapshot = {
      roomId: room.id,
      challengeId: room.challengeId,
      serverUrl: room.serverUrl,
      roomCode: room.roomCode,
      roomName: room.roomName,
      hostMemberId: room.hostMemberId,
      localMemberId: room.localMemberId,
      localDisplayName: room.localDisplayName,
      activeRunNumber: room.activeRunNumber,
      connectionState: runtime.connectionState,
      lastError: runtime.lastError,
      projected,
    };
    runtime.lastSnapshot = snapshot;
    return snapshot;
  }
}
