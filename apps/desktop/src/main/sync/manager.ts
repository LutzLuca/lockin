import { randomUUID } from "node:crypto";
import type { Effect } from "effect";
import {
  DEFAULT_SOUL_LINK_RULES,
  type ApplySoulLinkOverrideInput,
  type AreaChoice,
  type AttemptEventRecord,
  type BindSyncAttemptInput,
  type CreateSyncRoomInput,
  type JoinSyncRoomInput,
  type LiveGameState,
  type MemberPresence,
  type MemberTelemetry,
  type SoulLinkBattleGraceRecord,
  type SoulLinkRoomSnapshot,
  type StartSyncRunInput,
  type SyncConnectionState,
  type UpdateSyncRulesInput,
} from "@lockin/domain";
import type { LockinDbService, SyncRoomRecord } from "../db.ts";
import type { PlatinumRomProfile } from "../gen4/platinum-profile.ts";
import { resolveGen4PrimaryType } from "../gen4/types.ts";
import { formatCanonicalAreaKey } from "../tracker/detector.ts";
import { projectSoulLinkState } from "../tracker/soul-link-projector.ts";
import {
  createRemoteRoom,
  generateClientRoomCode,
  generateMemberToken,
  joinRemoteRoom,
  normalizeSyncServerUrl,
  SoulLinkRoomConnection,
} from "./client.ts";

export interface ActiveLiveContext {
  readonly attemptId: string | null;
  readonly liveState: LiveGameState | null;
  readonly romProfile: PlatinumRomProfile | null;
  readonly activeBattleId: string | null;
  readonly resolveAreaName: (areaKey: string) => string | null;
  readonly knownAreas: readonly AreaChoice[];
}

interface ManagedRoomRuntime {
  readonly roomId: string;
  readonly connection: SoulLinkRoomConnection;
  readonly presences: Map<string, MemberPresence>;
  readonly seenDeathEventIds: Set<string>;
  catchUpCompleted: boolean;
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
  const areaKey = live.location
    ? formatCanonicalAreaKey(live.location.locationId, live.location.mapHeaderId)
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
              formatCanonicalAreaKey(live.location?.locationId ?? null, live.battle.mapHeaderId) ??
              areaKey,
            areaName: live.battle.locationName || live.location?.name || "Unknown",
            enemies: live.battle.enemies.slice(0, 4).map((e) => ({
              speciesId: e.speciesId,
              speciesName: e.speciesName,
              level: e.level,
              isShiny: e.isShiny,
            })),
          }
        : null,
    party: live.party.slice(0, 6).map((mon) => {
      const typeInfo = resolveGen4PrimaryType(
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
  #recomputeChain: Promise<void> = Promise.resolve();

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
      this.#ensureRuntime(room);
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

  getObservedServerSeqForAttempt(attemptId: string): number {
    for (const snap of this.#lastSnapshots) {
      const localMember = snap.projected.members.find((m) => m.isLocal);
      if (localMember?.boundAttemptId === attemptId) {
        return snap.projected.appliedServerSeq;
      }
    }
    return 0;
  }

  getSharedDupesContextForAttempt(attemptId: string): {
    readonly boundToSharedDupesRoom: boolean;
    readonly externalExcludedFamilies: ReadonlySet<number>;
  } {
    for (const snap of this.#lastSnapshots) {
      const localMember = snap.projected.members.find((m) => m.isLocal);
      if (localMember?.boundAttemptId !== attemptId) continue;
      if (!snap.projected.rules.sharedDupesClause) {
        return { boundToSharedDupesRoom: false, externalExcludedFamilies: new Set() };
      }
      const external = new Set<number>();
      for (const member of snap.projected.members) {
        if (member.isLocal || !member.tracker) continue;
        for (const rootId of member.tracker.excludedFamilyRootIds) {
          external.add(rootId);
        }
      }
      return { boundToSharedDupesRoom: true, externalExcludedFamilies: external };
    }
    return { boundToSharedDupesRoom: false, externalExcludedFamilies: new Set() };
  }

  notifyLocalEventsAppended(attemptId: string): void {
    for (const rt of this.#runtimes.values()) {
      const localMember = rt.lastSnapshot?.projected.members.find((m) => m.isLocal);
      if (!localMember || localMember.boundAttemptId === attemptId) {
        rt.connection.notifyLocalEventsAppended();
      }
    }
    this.#scheduleRecompute();
  }

  notifyLiveStateUpdated(immediatePresence = false): void {
    const ctx = this.#getActiveLiveContext();
    for (const rt of this.#runtimes.values()) {
      const snap = rt.lastSnapshot;
      const localMember = snap?.projected.members.find((m) => m.isLocal);
      if (snap && ctx.attemptId && localMember?.boundAttemptId === ctx.attemptId) {
        const telemetry = buildTelemetryFromLive(ctx, snap.activeRunNumber);
        rt.connection.publishTelemetry(telemetry, immediatePresence);
      } else if (!ctx.attemptId) {
        rt.connection.publishTelemetry(null, true);
      }
    }
    this.#scheduleRecompute();
  }

  async #assertAttemptOwnership(challengeId: string, attemptId: string | null): Promise<void> {
    if (!attemptId) return;
    const attempt = await this.#runDb((db) => db.getAttemptById(attemptId));
    if (!attempt || attempt.challengeId !== challengeId) {
      throw new Error("Selected attempt does not belong to this challenge.");
    }
  }

  async createRoom(input: CreateSyncRoomInput): Promise<SoulLinkRoomSnapshot> {
    if (this.#pendingChallengeOps.has(input.challengeId)) {
      throw new Error("A room setup operation is already in progress for this challenge.");
    }
    this.#pendingChallengeOps.add(input.challengeId);
    try {
      const challenge = await this.#runDb((db) => db.getChallengeById(input.challengeId));
      if (!challenge) {
        throw new Error(`Challenge not found: ${input.challengeId}`);
      }
      await this.#assertAttemptOwnership(input.challengeId, input.boundAttemptId);
      const existing = await this.#runDb((db) => db.getSyncRoomByChallengeId(input.challengeId));
      if (existing) {
        throw new Error("This challenge is already linked to a Soul Link room. Leave it first.");
      }
      const settings = await this.#runDb((db) => db.getToolSettings);
      const serverUrl = normalizeSyncServerUrl(input.serverUrl ?? settings.syncServerUrl);
      const roomCode = generateClientRoomCode();
      const requestId = randomUUID();
      const memberId = randomUUID();
      const memberToken = generateMemberToken();
      const rules = input.rules ?? DEFAULT_SOUL_LINK_RULES;

      const joined = await createRemoteRoom({
        serverUrl,
        roomCode,
        requestId,
        roomName: input.roomName.trim(),
        displayName: input.displayName.trim(),
        memberId,
        memberToken,
        rules,
        boundAttemptId: input.boundAttemptId,
      });

      const roomId = randomUUID();
      const record: SyncRoomRecord = {
        id: roomId,
        challengeId: input.challengeId,
        serverUrl,
        roomCode: joined.room.roomCode,
        roomName: joined.room.name,
        hostMemberId: joined.room.hostMemberId,
        rules: joined.room.rules,
        activeRunNumber: joined.room.activeRunNumber,
        localMemberId: memberId,
        localMemberToken: memberToken,
        localDisplayName: input.displayName.trim(),
        createRequestId: requestId,
        appliedServerSeq: 0,
        createdAtMs: joined.room.createdAtMs,
        updatedAtMs: joined.room.updatedAtMs,
      };

      await this.#runDb((db) =>
        db.upsertSyncRoom({
          room: record,
          members: joined.members,
          bindings: joined.bindings,
        }),
      );

      this.#ensureRuntime(record);
      await this.recomputeAllSnapshots();
      const snap = this.#runtimes.get(roomId)?.lastSnapshot;
      if (!snap) throw new Error("Failed to project newly created Soul Link room.");
      return snap;
    } finally {
      this.#pendingChallengeOps.delete(input.challengeId);
    }
  }

  async joinRoom(input: JoinSyncRoomInput): Promise<SoulLinkRoomSnapshot> {
    if (this.#pendingChallengeOps.has(input.challengeId)) {
      throw new Error("A room setup operation is already in progress for this challenge.");
    }
    this.#pendingChallengeOps.add(input.challengeId);
    try {
      const challenge = await this.#runDb((db) => db.getChallengeById(input.challengeId));
      if (!challenge) {
        throw new Error(`Challenge not found: ${input.challengeId}`);
      }
      await this.#assertAttemptOwnership(input.challengeId, input.boundAttemptId);
      const existing = await this.#runDb((db) => db.getSyncRoomByChallengeId(input.challengeId));
      if (existing) {
        throw new Error("This challenge is already linked to a Soul Link room. Leave it first.");
      }
      const settings = await this.#runDb((db) => db.getToolSettings);
      const serverUrl = normalizeSyncServerUrl(input.serverUrl ?? settings.syncServerUrl);
      const memberId = randomUUID();
      const memberToken = generateMemberToken();

      const joined = await joinRemoteRoom({
        serverUrl,
        roomCode: input.roomCode.trim(),
        displayName: input.displayName.trim(),
        memberId,
        memberToken,
        boundAttemptId: input.boundAttemptId,
      });

      const roomId = randomUUID();
      const record: SyncRoomRecord = {
        id: roomId,
        challengeId: input.challengeId,
        serverUrl,
        roomCode: joined.room.roomCode,
        roomName: joined.room.name,
        hostMemberId: joined.room.hostMemberId,
        rules: joined.room.rules,
        activeRunNumber: joined.room.activeRunNumber,
        localMemberId: memberId,
        localMemberToken: memberToken,
        localDisplayName: input.displayName.trim(),
        createRequestId: null,
        appliedServerSeq: 0,
        createdAtMs: joined.room.createdAtMs,
        updatedAtMs: joined.room.updatedAtMs,
      };

      await this.#runDb((db) =>
        db.upsertSyncRoom({
          room: record,
          members: joined.members,
          bindings: joined.bindings,
        }),
      );

      this.#ensureRuntime(record);
      await this.recomputeAllSnapshots();
      const snap = this.#runtimes.get(roomId)?.lastSnapshot;
      if (!snap) throw new Error("Failed to project joined Soul Link room.");
      return snap;
    } finally {
      this.#pendingChallengeOps.delete(input.challengeId);
    }
  }

  async leaveRoom(roomId: string): Promise<void> {
    const rt = this.#runtimes.get(roomId);
    if (rt) {
      if (rt.connectionState === "error") {
        // Room was already deleted or member already revoked on server; safe to remove locally.
        rt.connection.dispose();
      } else {
        await rt.connection.leaveRoom();
      }
      this.#runtimes.delete(roomId);
    }
    await this.#runDb((db) => db.deleteSyncRoom(roomId));
    await this.recomputeAllSnapshots();
  }

  async bindAttempt(input: BindSyncAttemptInput): Promise<SoulLinkRoomSnapshot> {
    const rt = this.#runtimes.get(input.roomId);
    const room = await this.#runDb((db) => db.getSyncRoomById(input.roomId));
    if (!rt || !room) throw new Error(`Sync room not found: ${input.roomId}`);
    await this.#assertAttemptOwnership(room.challengeId, input.attemptId);
    await rt.connection.bindAttempt(input.runNumber, input.attemptId);
    await rt.connection.waitForApplied();
    await this.recomputeAllSnapshots();
    rt.connection.notifyLocalEventsAppended();
    const snap = rt.lastSnapshot;
    if (!snap) throw new Error("Room snapshot unavailable.");
    return snap;
  }

  async startRun(input: StartSyncRunInput): Promise<SoulLinkRoomSnapshot> {
    const rt = this.#runtimes.get(input.roomId);
    const room = await this.#runDb((db) => db.getSyncRoomById(input.roomId));
    if (!rt || !room) throw new Error(`Sync room not found: ${input.roomId}`);
    await this.#assertAttemptOwnership(room.challengeId, input.boundAttemptId);
    await rt.connection.startRun(room.activeRunNumber, input.boundAttemptId);
    await rt.connection.waitForApplied();
    await this.recomputeAllSnapshots();
    if (input.boundAttemptId) {
      rt.connection.notifyLocalEventsAppended();
    }
    const snap = rt.lastSnapshot;
    if (!snap) throw new Error("Room snapshot unavailable.");
    return snap;
  }

  async updateRules(input: UpdateSyncRulesInput): Promise<SoulLinkRoomSnapshot> {
    const rt = this.#runtimes.get(input.roomId);
    if (!rt) throw new Error(`Sync room not found: ${input.roomId}`);
    await rt.connection.updateRules(input.rules);
    await rt.connection.waitForApplied();
    await this.recomputeAllSnapshots();
    const snap = rt.lastSnapshot;
    if (!snap) throw new Error("Room snapshot unavailable.");
    return snap;
  }

  async applyLinkOverride(input: ApplySoulLinkOverrideInput): Promise<SoulLinkRoomSnapshot> {
    const rt = this.#runtimes.get(input.roomId);
    if (!rt) throw new Error(`Sync room not found: ${input.roomId}`);
    await rt.connection.applyLinkOverride(input.runNumber, input.override);
    await rt.connection.waitForApplied();
    await this.recomputeAllSnapshots();
    const snap = rt.lastSnapshot;
    if (!snap) throw new Error("Room snapshot unavailable.");
    return snap;
  }

  #ensureRuntime(room: SyncRoomRecord): ManagedRoomRuntime {
    const existing = this.#runtimes.get(room.id);
    if (existing) return existing;

    const presences = new Map<string, MemberPresence>();
    const runtime: ManagedRoomRuntime = {
      roomId: room.id,
      presences,
      seenDeathEventIds: new Set(),
      catchUpCompleted: false,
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
            this.#scheduleRecompute();
          },
          getLatestTelemetry: () => {
            const ctx = this.#getActiveLiveContext();
            const snap = runtime.lastSnapshot;
            const localMember = snap?.projected.members.find((m) => m.isLocal);
            if (!snap || !ctx.attemptId || localMember?.boundAttemptId !== ctx.attemptId) {
              return null;
            }
            return buildTelemetryFromLive(ctx, snap.activeRunNumber);
          },
        },
      }),
    };

    this.#runtimes.set(room.id, runtime);
    runtime.connection.start();
    return runtime;
  }

  #scheduleRecompute(): void {
    this.#recomputeChain = this.#recomputeChain
      .catch(() => undefined)
      .then(() => this.recomputeAllSnapshots())
      .catch(() => undefined);
  }

  async recomputeAllSnapshots(): Promise<void> {
    const rooms = await this.#runDb((db) => db.listSyncRooms());
    const liveCtx = this.#getActiveLiveContext();
    const snapshots: SoulLinkRoomSnapshot[] = [];

    const computed = await Promise.all(
      rooms.map((room) => this.#computeRoomSnapshot(room, liveCtx)),
    );
    for (const snap of computed) {
      snapshots.push(snap);
    }

    this.#lastSnapshots = snapshots;
    for (const listener of this.#listeners) {
      listener(snapshots);
    }
    this.#onPartnerStateChanged();
  }

  async #computeRoomSnapshot(
    room: SyncRoomRecord,
    liveCtx: ActiveLiveContext,
  ): Promise<SoulLinkRoomSnapshot> {
    const runtime = this.#ensureRuntime(room);
    const [members, bindings, logEntries, existingGrace] = await Promise.all([
      this.#runDb((db) => db.listSyncRoomMembers(room.id)),
      this.#runDb((db) => db.listSyncRoomBindings(room.id)),
      this.#runDb((db) => db.listSyncRoomLog(room.id)),
      this.#runDb((db) => db.listSyncBattleGrace(room.id)),
    ]);

    const localBinding = bindings.find(
      (b) => b.runNumber === room.activeRunNumber && b.memberId === room.localMemberId,
    );
    const localPendingEvents: readonly AttemptEventRecord[] = localBinding
      ? await this.#runDb((db) => db.listAttemptEvents(localBinding.attemptId))
      : [];

    const isLiveBound = Boolean(
      liveCtx.attemptId && localBinding && localBinding.attemptId === liveCtx.attemptId,
    );

    const roomSummary = {
      roomCode: room.roomCode,
      name: room.roomName,
      hostMemberId: room.hostMemberId,
      rules: room.rules,
      activeRunNumber: room.activeRunNumber,
      createdAtMs: room.createdAtMs,
      updatedAtMs: room.updatedAtMs,
    };

    const projectOnce = (graceRecords: readonly SoulLinkBattleGraceRecord[]) =>
      projectSoulLinkState({
        room: roomSummary,
        runNumber: room.activeRunNumber,
        localMemberId: room.localMemberId,
        members,
        bindings,
        logEntries,
        appliedServerSeq: room.appliedServerSeq,
        localPendingEvents,
        localLiveState: isLiveBound ? liveCtx.liveState : null,
        localSpeciesPrimaryTypes: isLiveBound
          ? (liveCtx.romProfile?.speciesPrimaryTypes ?? null)
          : null,
        presences: runtime.presences,
        resolveAreaName: liveCtx.resolveAreaName,
        knownAreas: liveCtx.knownAreas,
        activeBattleId: isLiveBound ? liveCtx.activeBattleId : null,
        battleGraceRecords: graceRecords,
      });

    let projected = projectOnce(existingGrace);
    const localMemberProj = projected.members.find((m) => m.isLocal);
    if (localMemberProj) {
      const newlyObservedGrace: SoulLinkBattleGraceRecord[] = [];
      const newlySeenNonGraceIds: string[] = [];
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
          } else {
            newlySeenNonGraceIds.push(deathId);
          }
        }
      }

      for (const deathId of newlySeenNonGraceIds) {
        runtime.seenDeathEventIds.add(deathId);
      }

      if (newlyObservedGrace.length > 0) {
        await this.#runDb((db) =>
          db.recordSyncBattleGrace(room.id, newlyObservedGrace, Date.now()),
        );
        for (const rec of newlyObservedGrace) {
          runtime.seenDeathEventIds.add(rec.deathEventId);
        }
        projected = projectOnce([...existingGrace, ...newlyObservedGrace]);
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
