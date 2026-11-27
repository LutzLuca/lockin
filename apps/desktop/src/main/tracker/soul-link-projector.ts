import {
  DEFAULT_SOUL_LINK_RULES,
  type AreaChoice,
  type AreaSlotView,
  type AttemptEventRecord,
  type AttemptTrackerView,
  type LiveGameState,
  type MemberPresence,
  type MemberRunBinding,
  type RoomLogEntry,
  type RoomMemberInfo,
  type RoomSummary,
  type SoulLinkBattleGraceRecord,
  type SoulLinkGroupMemberSlot,
  type SoulLinkGroupStatus,
  type SoulLinkGroupView,
  type SoulLinkLinkedDeathDetail,
  type SoulLinkMemberProjection,
  type SoulLinkOverridePayload,
  type SoulLinkPokemonEffectiveStatus,
  type SoulLinkProjectedState,
  type SoulLinkRules,
  type SoulLinkWarning,
  type TrackedPokemonView,
} from "@lockin/domain";
import { resolveGen4PrimaryType } from "../gen4/types.ts";
import { projectAttemptState } from "./projector.ts";

export interface ProjectSoulLinkInput {
  readonly room: RoomSummary;
  readonly runNumber: number;
  readonly localMemberId: string;
  readonly members: readonly RoomMemberInfo[];
  readonly bindings: readonly MemberRunBinding[];
  readonly logEntries: readonly RoomLogEntry[];
  readonly appliedServerSeq?: number;
  readonly localPendingEvents?: readonly AttemptEventRecord[];
  readonly localLiveState?: LiveGameState | null;
  readonly localSpeciesPrimaryTypes?: readonly number[] | null;
  readonly presences?: ReadonlyMap<string, MemberPresence>;
  readonly resolveAreaName?: (areaKey: string) => string | null;
  readonly knownAreas?: readonly AreaChoice[];
  readonly activeBattleId?: string | null;
  readonly battleGraceRecords?: readonly SoulLinkBattleGraceRecord[];
}

interface IndexedAttemptEvent {
  readonly serverSeq: number;
  readonly record: AttemptEventRecord;
}

interface OverrideLogItem {
  readonly serverSeq: number;
  readonly override: SoulLinkOverridePayload;
}

interface RulesLogItem {
  readonly serverSeq: number;
  readonly rules: SoulLinkRules;
}

interface PokemonRef {
  readonly memberId: string;
  readonly attemptId: string;
  readonly pokemonId: string;
}

interface MutableGroupState {
  readonly groupId: string;
  label: string;
  readonly slotKey: string | null;
  readonly areaKey: string | null;
  readonly selections: Map<string, PokemonRef>;
  readonly manualMembers: Set<string>;
  statusOverride: "active" | "broken" | "ignored" | null;
  overrideReason: string | null;
}

interface LinkedDeathCause {
  readonly deathEventId: string;
  readonly sourceMemberId: string;
  readonly sourceMemberName: string;
  readonly sourcePokemonName: string;
  readonly groupId: string;
}

function pokemonRefKey(memberId: string, attemptId: string, pokemonId: string): string {
  return `${memberId}::${attemptId}::${pokemonId}`;
}

function memberAttemptKey(memberId: string, attemptId: string): string {
  return `${memberId}::${attemptId}`;
}

const AREA_SLOT_ENCOUNTER_KINDS = new Set<string>(["wild", "static", "safari", "roaming"]);

function isAutoLinkableNonAreaPrimary(mon: TrackedPokemonView): boolean {
  if (mon.status === "ignored" || mon.unresolved || !mon.assignedSlot) return false;
  if (mon.assignedSlot.isAlternative) return false;
  if (mon.assignedSlot.slotKind === "shiny_standalone") return false;
  if (AREA_SLOT_ENCOUNTER_KINDS.has(mon.assignedSlot.slotKind)) return false;
  return true;
}

function formatSlotLabel(slotKey: string, areaName: string, slotKind: string): string {
  if (slotKey === "starter:starter:0" || slotKind === "starter") return "Starter";
  const kindLabel = slotKind.charAt(0).toUpperCase() + slotKind.slice(1);
  return `${areaName} (${kindLabel})`;
}

function applyOverridesToGroups(params: {
  readonly trackersByMember: ReadonlyMap<
    string,
    { readonly attemptId: string; readonly view: AttemptTrackerView }
  >;
  readonly overrides: readonly OverrideLogItem[];
}): {
  readonly groups: Map<string, MutableGroupState>;
  readonly groupByPokemonKey: Map<string, string>;
} {
  const groups = new Map<string, MutableGroupState>();
  const explicitlyUnlinked = new Set<string>();
  const manualAssignments = new Map<
    string,
    { readonly groupId: string; readonly label: string | null; readonly ref: PokemonRef }
  >();
  const groupStatusOverrides = new Map<
    string,
    { readonly status: "active" | "broken" | "ignored"; readonly reason: string | null }
  >();
  const groupLabels = new Map<string, string>();

  for (const item of params.overrides) {
    const ov = item.override;
    switch (ov.action) {
      case "unlink_pokemon": {
        const key = pokemonRefKey(ov.memberId, ov.attemptId, ov.pokemonId);
        explicitlyUnlinked.add(key);
        manualAssignments.delete(key);
        break;
      }
      case "clear_override": {
        const key = pokemonRefKey(ov.memberId, ov.attemptId, ov.pokemonId);
        explicitlyUnlinked.delete(key);
        manualAssignments.delete(key);
        break;
      }
      case "assign_group_member": {
        const key = pokemonRefKey(ov.memberId, ov.attemptId, ov.pokemonId);
        explicitlyUnlinked.delete(key);
        // Remove any prior manual assignment for this same member inside the target group.
        for (const [existingKey, existing] of manualAssignments.entries()) {
          if (existing.groupId === ov.groupId && existing.ref.memberId === ov.memberId) {
            manualAssignments.delete(existingKey);
          }
        }
        manualAssignments.set(key, {
          groupId: ov.groupId,
          label: ov.label,
          ref: { memberId: ov.memberId, attemptId: ov.attemptId, pokemonId: ov.pokemonId },
        });
        if (ov.label && ov.label.trim().length > 0) {
          groupLabels.set(ov.groupId, ov.label.trim());
        }
        break;
      }
      case "override_group_status": {
        groupStatusOverrides.set(ov.groupId, { status: ov.status, reason: ov.reason });
        break;
      }
    }
  }

  const ensureGroup = (
    groupId: string,
    label: string,
    slotKey: string | null,
    areaKey: string | null,
  ): MutableGroupState => {
    const existing = groups.get(groupId);
    if (existing) {
      if (existing.label === existing.groupId && label.length > 0) {
        existing.label = label;
      }
      return existing;
    }
    const created: MutableGroupState = {
      groupId,
      label: groupLabels.get(groupId) ?? label,
      slotKey,
      areaKey,
      selections: new Map(),
      manualMembers: new Set(),
      statusOverride: null,
      overrideReason: null,
    };
    groups.set(groupId, created);
    return created;
  };

  // 1. Seed canonical slot groups:
  //    - Area slots (wild/static/safari/roaming) use `slot.primaryPokemonId` strictly so duplicate/extra catches never steal the link.
  //    - Non-area canonical slots (starter/gift/egg/fossil) use non-alternative primary Pokémon.
  for (const [memberId, { attemptId, view }] of params.trackersByMember.entries()) {
    const monById = new Map(view.pokemon.map((m) => [m.pokemonId, m]));

    for (const slot of view.areaSlots) {
      if (slot.status === "ignored") continue;
      if (slot.status === "caught" || slot.status === "failed") {
        const group = ensureGroup(
          `slot:${slot.slotKey}`,
          formatSlotLabel(slot.slotKey, slot.areaName, slot.encounterKind),
          slot.slotKey,
          slot.areaKey,
        );
        if (slot.primaryPokemonId) {
          const primaryMon = monById.get(slot.primaryPokemonId);
          if (primaryMon && primaryMon.status !== "ignored") {
            const refKey = pokemonRefKey(memberId, attemptId, primaryMon.pokemonId);
            if (!explicitlyUnlinked.has(refKey) && !manualAssignments.has(refKey)) {
              group.selections.set(memberId, {
                memberId,
                attemptId,
                pokemonId: primaryMon.pokemonId,
              });
            }
          }
        }
      }
    }

    for (const mon of view.pokemon) {
      if (!isAutoLinkableNonAreaPrimary(mon) || !mon.assignedSlot) continue;
      const refKey = pokemonRefKey(memberId, attemptId, mon.pokemonId);
      if (explicitlyUnlinked.has(refKey) || manualAssignments.has(refKey)) continue;

      const groupId = `slot:${mon.assignedSlot.slotKey}`;
      const group = ensureGroup(
        groupId,
        formatSlotLabel(
          mon.assignedSlot.slotKey,
          mon.assignedSlot.areaName,
          mon.assignedSlot.slotKind,
        ),
        mon.assignedSlot.slotKey,
        mon.assignedSlot.areaKey,
      );
      if (!group.selections.has(memberId)) {
        group.selections.set(memberId, { memberId, attemptId, pokemonId: mon.pokemonId });
      }
    }
  }

  // 2. Apply manual group member assignments (replacing any auto-selection for that member in the target group).
  for (const assignment of manualAssignments.values()) {
    const tracker = params.trackersByMember.get(assignment.ref.memberId);
    const mon = tracker?.view.pokemon.find((m) => m.pokemonId === assignment.ref.pokemonId);
    if (!tracker || !mon || tracker.attemptId !== assignment.ref.attemptId) continue;

    const existingGroup = groups.get(assignment.groupId);
    const fallbackLabel =
      assignment.label ??
      existingGroup?.label ??
      (mon.assignedSlot
        ? formatSlotLabel(
            mon.assignedSlot.slotKey,
            mon.assignedSlot.areaName,
            mon.assignedSlot.slotKind,
          )
        : assignment.groupId);
    const group = ensureGroup(
      assignment.groupId,
      fallbackLabel,
      existingGroup?.slotKey ?? null,
      existingGroup?.areaKey ?? mon.areaKey,
    );
    group.selections.set(assignment.ref.memberId, assignment.ref);
    group.manualMembers.add(assignment.ref.memberId);
  }

  // 3. Apply explicit group status overrides.
  for (const [groupId, ov] of groupStatusOverrides.entries()) {
    const group = groups.get(groupId);
    if (group) {
      group.statusOverride = ov.status;
      group.overrideReason = ov.reason;
    }
  }

  const groupByPokemonKey = new Map<string, string>();
  for (const group of groups.values()) {
    for (const ref of group.selections.values()) {
      groupByPokemonKey.set(
        pokemonRefKey(ref.memberId, ref.attemptId, ref.pokemonId),
        group.groupId,
      );
    }
  }

  return { groups, groupByPokemonKey };
}

function getLatestAttemptByMember(
  bindings: readonly MemberRunBinding[],
  logEntries: readonly RoomLogEntry[],
  runNumber: number,
): Map<string, string> {
  const result = new Map<string, string>();
  for (const b of bindings) {
    if (b.runNumber === runNumber) {
      result.set(b.memberId, b.attemptId);
    }
  }
  for (const entry of logEntries) {
    if (entry.payload.kind === "member_binding" && entry.payload.runNumber === runNumber) {
      result.set(entry.payload.memberId, entry.payload.attemptId);
    }
  }
  return result;
}

export function projectSoulLinkState(input: ProjectSoulLinkInput): SoulLinkProjectedState {
  const allSorted = input.logEntries.toSorted((a, b) => a.serverSeq - b.serverSeq);
  const appliedServerSeq = input.appliedServerSeq ?? allSorted.at(-1)?.serverSeq ?? 0;
  const sortedLog =
    input.appliedServerSeq !== undefined
      ? allSorted.filter((entry) => entry.serverSeq <= appliedServerSeq)
      : allSorted;

  const memberOrder = input.members.toSorted((a, b) => a.joinedAtMs - b.joinedAtMs);
  const memberNameById = new Map<string, string>();
  for (const m of memberOrder) {
    memberNameById.set(m.memberId, m.displayName);
  }

  const activeMembers = memberOrder.filter((m) => m.leftAtMs === null);
  const leftServerSeqByMember = new Map<string, number>();

  const boundAttemptByMember = getLatestAttemptByMember(input.bindings, sortedLog, input.runNumber);

  // Gather rules timeline, binding timeline, overrides, and per-(member, attempt) event logs.
  const rulesTimeline: RulesLogItem[] = [];
  const bindingTimeline: {
    readonly serverSeq: number;
    readonly memberId: string;
    readonly attemptId: string;
  }[] = [];
  const overridesForRun: OverrideLogItem[] = [];
  const syncedEventsByMemberAttempt = new Map<string, IndexedAttemptEvent[]>();
  const eventServerSeqByMemberEvent = new Map<string, number>();

  for (const entry of sortedLog) {
    const p = entry.payload;
    if (p.kind === "member_left") {
      leftServerSeqByMember.set(p.memberId, entry.serverSeq);
    } else if (p.kind === "room_rules_updated") {
      rulesTimeline.push({ serverSeq: entry.serverSeq, rules: p.rules });
    } else if (p.kind === "member_binding" && p.runNumber === input.runNumber) {
      bindingTimeline.push({
        serverSeq: entry.serverSeq,
        memberId: p.memberId,
        attemptId: p.attemptId,
      });
    } else if (p.kind === "link_override" && p.runNumber === input.runNumber) {
      overridesForRun.push({ serverSeq: entry.serverSeq, override: p.override });
    } else if (p.kind === "attempt_event" && p.runNumber === input.runNumber) {
      const key = memberAttemptKey(p.memberId, p.attemptId);
      const list = syncedEventsByMemberAttempt.get(key) ?? [];
      list.push({
        serverSeq: entry.serverSeq,
        record: {
          id: p.eventId,
          attemptId: p.attemptId,
          seq: p.clientSeq,
          source: p.source,
          epoch: p.epoch,
          frame: p.frame,
          createdAtMs: p.createdAtMs,
          observedServerSeq: p.observedServerSeq,
          payload: p.payload,
        },
      });
      syncedEventsByMemberAttempt.set(key, list);
      eventServerSeqByMemberEvent.set(`${p.memberId}::${p.eventId}`, entry.serverSeq);
    }
  }

  // Merge local unsynced events for the local member's bound attempt.
  const localAttemptId = boundAttemptByMember.get(input.localMemberId) ?? null;
  if (localAttemptId && input.localPendingEvents && input.localPendingEvents.length > 0) {
    const key = memberAttemptKey(input.localMemberId, localAttemptId);
    const existingList = syncedEventsByMemberAttempt.get(key) ?? [];
    const seenIds = new Set(existingList.map((item) => item.record.id));
    for (const pending of input.localPendingEvents) {
      if (pending.attemptId !== localAttemptId || seenIds.has(pending.id)) continue;
      existingList.push({
        serverSeq: Number.POSITIVE_INFINITY,
        record: {
          ...pending,
          observedServerSeq: pending.observedServerSeq ?? 0,
        },
      });
      seenIds.add(pending.id);
    }
    syncedEventsByMemberAttempt.set(key, existingList);
  }

  for (const [key, list] of syncedEventsByMemberAttempt.entries()) {
    syncedEventsByMemberAttempt.set(
      key,
      list.toSorted((a, b) => a.record.seq - b.record.seq),
    );
  }

  const getBoundAttemptAt = (memberId: string, cutoffServerSeq: number): string | null => {
    let resolved: string | null = null;
    for (const b of bindingTimeline) {
      if (b.memberId === memberId && b.serverSeq <= cutoffServerSeq) {
        resolved = b.attemptId;
      }
    }
    if (resolved !== null) return resolved;
    // Fallback to initial snapshot binding if no member_binding log entry preceded cutoff.
    return boundAttemptByMember.get(memberId) ?? null;
  };

  const isSharedDupesEnabledAt = (cutoffServerSeq: number): boolean => {
    if (rulesTimeline.length === 0) {
      return input.room.rules.sharedDupesClause;
    }
    let active =
      rulesTimeline[0]?.rules.sharedDupesClause ?? DEFAULT_SOUL_LINK_RULES.sharedDupesClause;
    for (const item of rulesTimeline) {
      if (item.serverSeq <= cutoffServerSeq) {
        active = item.rules.sharedDupesClause;
      } else {
        break;
      }
    }
    return active;
  };

  // Memoized causal projection of each member's prefix up to `cutoffServerSeq`.
  const prefixCache = new Map<string, AttemptTrackerView>();

  const projectMemberPrefix = (
    memberId: string,
    cutoffServerSeq: number,
    includeLiveState: boolean,
    liveExternalFamilies: ReadonlySet<number> | null,
  ): AttemptTrackerView | null => {
    const attemptId =
      cutoffServerSeq === Number.POSITIVE_INFINITY
        ? (boundAttemptByMember.get(memberId) ?? null)
        : getBoundAttemptAt(memberId, cutoffServerSeq);
    if (!attemptId) return null;

    const allEvents = syncedEventsByMemberAttempt.get(memberAttemptKey(memberId, attemptId)) ?? [];
    const filtered = allEvents.filter((item) => item.serverSeq <= cutoffServerSeq);
    const cacheKey = `${memberId}:${attemptId}:${filtered.length}:${cutoffServerSeq === Number.POSITIVE_INFINITY ? "inf" : cutoffServerSeq}`;
    if (!includeLiveState) {
      const cached = prefixCache.get(cacheKey);
      if (cached) return cached;
    }

    const records = filtered.map((item) => item.record);
    const serverSeqByRecordId = new Map<string, number>();
    for (const item of filtered) {
      serverSeqByRecordId.set(item.record.id, item.serverSeq);
    }

    const getExternalExcludedFamilies = (event: AttemptEventRecord): ReadonlySet<number> | null => {
      const observed = event.observedServerSeq ?? 0;
      if (observed <= 0) return null;
      const ownServerSeq = serverSeqByRecordId.get(event.id) ?? Number.POSITIVE_INFINITY;
      const effectiveCutoff = Math.min(observed, cutoffServerSeq, ownServerSeq - 1);
      if (effectiveCutoff <= 0) return null;
      if (!isSharedDupesEnabledAt(effectiveCutoff)) return null;

      const union = new Set<number>();
      for (const other of memberOrder) {
        if (other.memberId === memberId) continue;
        // Include a departed member only if they were still active at `effectiveCutoff`.
        const leftSeq = leftServerSeqByMember.get(other.memberId);
        if (leftSeq !== undefined && leftSeq <= effectiveCutoff) continue;
        if (leftSeq === undefined && other.leftAtMs !== null) continue;
        const otherView = projectMemberPrefix(other.memberId, effectiveCutoff, false, null);
        if (!otherView) continue;
        for (const rootId of otherView.excludedFamilyRootIds) {
          union.add(rootId);
        }
      }
      return union;
    };

    const view = projectAttemptState(attemptId, records, {
      liveState:
        includeLiveState && memberId === input.localMemberId
          ? (input.localLiveState ?? null)
          : null,
      ...(input.resolveAreaName ? { resolveAreaName: input.resolveAreaName } : {}),
      ...(input.knownAreas ? { knownAreas: input.knownAreas } : {}),
      getExternalExcludedFamilies,
      liveExternalExcludedFamilies: includeLiveState ? liveExternalFamilies : null,
    });

    if (!includeLiveState) {
      prefixCache.set(cacheKey, view);
    }
    return view;
  };

  // First project every active member's full historical state (without live hint) for shared exclusions.
  const baseTrackers = new Map<
    string,
    { readonly attemptId: string; readonly view: AttemptTrackerView }
  >();
  const sharedFamilyOwners = new Map<number, string[]>();

  for (const member of activeMembers) {
    const attemptId = boundAttemptByMember.get(member.memberId);
    if (!attemptId) continue;
    const view = projectMemberPrefix(member.memberId, Number.POSITIVE_INFINITY, false, null);
    if (!view) continue;
    baseTrackers.set(member.memberId, { attemptId, view });
    for (const rootId of view.excludedFamilyRootIds) {
      const owners = sharedFamilyOwners.get(rootId) ?? [];
      if (!owners.includes(member.displayName)) {
        owners.push(member.displayName);
      }
      sharedFamilyOwners.set(rootId, owners);
    }
  }

  // Compute live external excluded families for the local member's live encounter hint.
  const liveExternalForLocal = new Set<number>();
  if (input.room.rules.sharedDupesClause) {
    for (const [memberId, { view }] of baseTrackers.entries()) {
      if (memberId === input.localMemberId) continue;
      for (const rootId of view.excludedFamilyRootIds) {
        liveExternalForLocal.add(rootId);
      }
    }
  }

  // Re-project local member with liveState + liveExternalForLocal.
  const finalTrackers = new Map<
    string,
    { readonly attemptId: string; readonly view: AttemptTrackerView }
  >(baseTrackers);
  const localAttempt = boundAttemptByMember.get(input.localMemberId);
  if (localAttempt) {
    const localWithLive = projectMemberPrefix(
      input.localMemberId,
      Number.POSITIVE_INFINITY,
      true,
      input.room.rules.sharedDupesClause ? liveExternalForLocal : null,
    );
    if (localWithLive) {
      finalTrackers.set(input.localMemberId, { attemptId: localAttempt, view: localWithLive });
    }
  }

  // Build final groups from all overrides.
  const finalGroupState = applyOverridesToGroups({
    trackersByMember: finalTrackers,
    overrides: overridesForRun,
  });

  // Propagate active deaths using group membership captured at each death's serverSeq!
  const linkedDeathCausesByPokemonKey = new Map<string, LinkedDeathCause[]>();
  const brokenGroupInfo = new Map<
    string,
    { readonly byMemberName: string; readonly reason: string; readonly isDeath: boolean }
  >();

  const recordLinkedDeathCause = (targetKey: string, cause: LinkedDeathCause): void => {
    const list = linkedDeathCausesByPokemonKey.get(targetKey) ?? [];
    if (!list.some((c) => c.deathEventId === cause.deathEventId)) {
      list.push(cause);
      linkedDeathCausesByPokemonKey.set(targetKey, list);
    }
  };

  for (const member of activeMembers) {
    const tracker = finalTrackers.get(member.memberId);
    if (!tracker) continue;
    for (const mon of tracker.view.pokemon) {
      if (mon.status !== "dead" || !mon.death) continue;
      const deathEventId = mon.death.eventId;
      const deathServerSeq =
        eventServerSeqByMemberEvent.get(`${member.memberId}::${deathEventId}`) ??
        Number.POSITIVE_INFINITY;
      const overridesAtDeath = overridesForRun.filter((o) => o.serverSeq <= deathServerSeq);

      // Snapshot BOTH tracker state and overrides at `deathServerSeq` so later reclassifications or relinks
      // cannot erase an existing partner's linked death or leak an old death onto a replacement partner.
      let trackersAtDeath: ReadonlyMap<
        string,
        { readonly attemptId: string; readonly view: AttemptTrackerView }
      >;
      if (deathServerSeq === Number.POSITIVE_INFINITY) {
        trackersAtDeath = finalTrackers;
      } else {
        const snapMap = new Map<
          string,
          { readonly attemptId: string; readonly view: AttemptTrackerView }
        >();
        for (const m of activeMembers) {
          const attAtDeath = getBoundAttemptAt(m.memberId, deathServerSeq);
          if (!attAtDeath) continue;
          const viewAtDeath = projectMemberPrefix(m.memberId, deathServerSeq, false, null);
          if (viewAtDeath) {
            snapMap.set(m.memberId, { attemptId: attAtDeath, view: viewAtDeath });
          }
        }
        trackersAtDeath = snapMap;
      }

      const stateAtDeath = applyOverridesToGroups({
        trackersByMember: trackersAtDeath,
        overrides: overridesAtDeath,
      });

      const deadKey = pokemonRefKey(member.memberId, tracker.attemptId, mon.pokemonId);
      const groupIdAtDeath = stateAtDeath.groupByPokemonKey.get(deadKey);
      if (!groupIdAtDeath) continue;

      const finalGroup = finalGroupState.groups.get(groupIdAtDeath);
      if (finalGroup?.statusOverride === "active" || finalGroup?.statusOverride === "ignored") {
        continue;
      }
      const groupAtDeath = stateAtDeath.groups.get(groupIdAtDeath);
      if (!groupAtDeath) continue;

      const cause: LinkedDeathCause = {
        deathEventId,
        sourceMemberId: member.memberId,
        sourceMemberName: member.displayName,
        sourcePokemonName: mon.displayName,
        groupId: groupIdAtDeath,
      };

      if (!brokenGroupInfo.has(groupIdAtDeath)) {
        brokenGroupInfo.set(groupIdAtDeath, {
          byMemberName: member.displayName,
          reason: `${mon.displayName} (${member.displayName}) died`,
          isDeath: true,
        });
      }

      // 1. Affect every partner who was linked with this Pokémon when it died.
      for (const partnerRef of groupAtDeath.selections.values()) {
        if (partnerRef.memberId === member.memberId) continue;
        recordLinkedDeathCause(
          pokemonRefKey(partnerRef.memberId, partnerRef.attemptId, partnerRef.pokemonId),
          cause,
        );
      }

      // 2. For canonical slot groups, also affect a late catch ONLY for members whose slot was empty at death
      // (never onto a replacement Pokémon that later replaced a previously occupied partner!).
      if (groupAtDeath.slotKey !== null && finalGroup) {
        for (const partnerRef of finalGroup.selections.values()) {
          if (partnerRef.memberId === member.memberId) continue;
          if (groupAtDeath.selections.has(partnerRef.memberId)) continue;
          recordLinkedDeathCause(
            pokemonRefKey(partnerRef.memberId, partnerRef.attemptId, partnerRef.pokemonId),
            cause,
          );
        }
      }
    }
  }

  // Index battle grace records for the active local battle.
  const graceKeySet = new Set<string>();
  if (input.activeBattleId && input.battleGraceRecords) {
    for (const rec of input.battleGraceRecords) {
      if (rec.battleId === input.activeBattleId) {
        graceKeySet.add(`${rec.memberId}::${rec.pokemonId}::${rec.deathEventId}`);
      }
    }
  }

  const warnings: SoulLinkWarning[] = [];

  // Compute effective status and linked death details per member.
  const memberProjections: SoulLinkMemberProjection[] = [];
  const effectiveStatusByPokemonKey = new Map<string, SoulLinkPokemonEffectiveStatus>();
  const primaryCauseByPokemonKey = new Map<string, LinkedDeathCause>();

  for (const member of memberOrder) {
    const trackerEntry = finalTrackers.get(member.memberId);
    const presence = input.presences?.get(member.memberId);
    const effectiveMap: Record<string, SoulLinkPokemonEffectiveStatus> = {};
    const linkedDetailsMap: Record<string, SoulLinkLinkedDeathDetail> = {};

    if (trackerEntry) {
      for (const mon of trackerEntry.view.pokemon) {
        const key = pokemonRefKey(member.memberId, trackerEntry.attemptId, mon.pokemonId);
        const causes = linkedDeathCausesByPokemonKey.get(key) ?? [];

        if (mon.status === "ignored") {
          effectiveMap[mon.pokemonId] = "ignored";
          effectiveStatusByPokemonKey.set(key, "ignored");
          continue;
        }
        if (mon.status === "dead") {
          effectiveMap[mon.pokemonId] = "dead";
          effectiveStatusByPokemonKey.set(key, "dead");
          continue;
        }

        const primaryCause = causes[0];
        if (primaryCause) {
          primaryCauseByPokemonKey.set(key, primaryCause);
          const allInGrace =
            member.memberId === input.localMemberId &&
            input.activeBattleId !== null &&
            input.activeBattleId !== undefined &&
            mon.location === "party" &&
            causes.every((c) =>
              graceKeySet.has(`${member.memberId}::${mon.pokemonId}::${c.deathEventId}`),
            );

          const effectiveStatus: SoulLinkPokemonEffectiveStatus = allInGrace
            ? "linked_dead_grace"
            : "linked_dead";
          effectiveMap[mon.pokemonId] = effectiveStatus;
          effectiveStatusByPokemonKey.set(key, effectiveStatus);
          linkedDetailsMap[mon.pokemonId] = {
            deathEventId: primaryCause.deathEventId,
            allDeathEventIds: causes.map((c) => c.deathEventId),
            sourceMemberId: primaryCause.sourceMemberId,
            sourceMemberName: primaryCause.sourceMemberName,
            sourcePokemonName: primaryCause.sourcePokemonName,
            groupId: primaryCause.groupId,
            inBattleGrace: allInGrace,
          };

          if (member.memberId === input.localMemberId && mon.location === "party") {
            if (allInGrace) {
              warnings.push({
                code: "linked_dead_grace",
                message: `${mon.displayName}'s link partner (${primaryCause.sourcePokemonName} • ${primaryCause.sourceMemberName}) fainted — finish this battle, then box ${mon.displayName}.`,
                pokemonId: mon.pokemonId,
                groupId: primaryCause.groupId,
              });
            } else {
              warnings.push({
                code: "linked_dead_in_party",
                message: `${mon.displayName}'s link partner (${primaryCause.sourcePokemonName} • ${primaryCause.sourceMemberName}) fainted — box ${mon.displayName} when safe.`,
                pokemonId: mon.pokemonId,
                groupId: primaryCause.groupId,
              });
            }
          }
        } else {
          effectiveMap[mon.pokemonId] = "alive";
          effectiveStatusByPokemonKey.set(key, "alive");
        }
      }
    }

    memberProjections.push({
      memberId: member.memberId,
      displayName: member.displayName,
      isLocal: member.memberId === input.localMemberId,
      joinedAtMs: member.joinedAtMs,
      leftAtMs: member.leftAtMs,
      boundAttemptId: boundAttemptByMember.get(member.memberId) ?? null,
      connected: member.memberId === input.localMemberId ? true : (presence?.connected ?? false),
      telemetry: presence?.telemetry ?? null,
      tracker: trackerEntry?.view ?? null,
      pokemonEffectiveStatus: effectiveMap,
      linkedDeathDetails: linkedDetailsMap,
    });
  }

  // Build final SoulLinkGroupView list.
  const groupViews: SoulLinkGroupView[] = [];

  for (const group of finalGroupState.groups.values()) {
    const memberSlots: SoulLinkGroupMemberSlot[] = [];
    let failedByMemberName: string | null = null;
    let failedReason: string | null = null;
    let anyDead = false;
    let occupiedCount = 0;

    for (const member of activeMembers) {
      const trackerEntry = finalTrackers.get(member.memberId);
      const selected = group.selections.get(member.memberId);
      const areaSlot: AreaSlotView | undefined =
        group.slotKey && trackerEntry
          ? trackerEntry.view.areaSlots.find((s) => s.slotKey === group.slotKey)
          : undefined;

      if (selected && trackerEntry) {
        const mon = trackerEntry.view.pokemon.find((m) => m.pokemonId === selected.pokemonId);
        if (mon) {
          occupiedCount += 1;
          const refKey = pokemonRefKey(member.memberId, selected.attemptId, mon.pokemonId);
          const effectiveStatus = effectiveStatusByPokemonKey.get(refKey) ?? mon.status;
          const cause = primaryCauseByPokemonKey.get(refKey);
          if (mon.status === "dead") {
            anyDead = true;
          }
          memberSlots.push({
            memberId: member.memberId,
            displayName: member.displayName,
            attemptId: selected.attemptId,
            pokemonId: mon.pokemonId,
            displayNameMon: mon.displayName,
            speciesName: mon.currentSpeciesName,
            isShiny: mon.isShiny,
            status: effectiveStatus,
            failedSpeciesName: null,
            isManualOverride: group.manualMembers.has(member.memberId),
            linkedDeathSourceMemberName: cause?.sourceMemberName ?? null,
            linkedDeathSourceMonName: cause?.sourcePokemonName ?? null,
            linkedDeathEventId: cause?.deathEventId ?? null,
          });
          continue;
        }
      }

      if (areaSlot?.status === "failed") {
        if (!failedByMemberName) {
          failedByMemberName = member.displayName;
          failedReason = areaSlot.failedEncounter
            ? `${member.displayName} missed ${areaSlot.failedEncounter.speciesName}`
            : `${member.displayName} failed this encounter`;
        }
        memberSlots.push({
          memberId: member.memberId,
          displayName: member.displayName,
          attemptId: trackerEntry?.attemptId ?? null,
          pokemonId: null,
          displayNameMon: null,
          speciesName: null,
          isShiny: false,
          status: "failed",
          failedSpeciesName: areaSlot.failedEncounter?.speciesName ?? null,
          isManualOverride: false,
          linkedDeathSourceMemberName: null,
          linkedDeathSourceMonName: null,
          linkedDeathEventId: null,
        });
        continue;
      }

      memberSlots.push({
        memberId: member.memberId,
        displayName: member.displayName,
        attemptId: trackerEntry?.attemptId ?? null,
        pokemonId: null,
        displayNameMon: null,
        speciesName: null,
        isShiny: false,
        status: "empty",
        failedSpeciesName: null,
        isManualOverride: false,
        linkedDeathSourceMemberName: null,
        linkedDeathSourceMonName: null,
        linkedDeathEventId: null,
      });
    }

    const deathBreak = brokenGroupInfo.get(group.groupId);
    let status: SoulLinkGroupStatus;
    let brokenByMemberName: string | null = null;
    let brokenReason: string | null = null;

    if (group.statusOverride === "ignored") {
      status = "ignored";
    } else if (group.statusOverride === "broken") {
      status = "broken_failed";
      brokenReason = group.overrideReason ?? "Marked broken manually";
    } else if (group.statusOverride === "active") {
      status = occupiedCount >= Math.max(2, activeMembers.length) ? "linked" : "waiting_partner";
    } else if (anyDead || deathBreak?.isDeath) {
      status = "linked_dead";
      brokenByMemberName = deathBreak?.byMemberName ?? null;
      brokenReason = deathBreak?.reason ?? "Linked Pokémon fainted";
    } else if (failedByMemberName) {
      status = "broken_failed";
      brokenByMemberName = failedByMemberName;
      brokenReason = failedReason;
      if (occupiedCount > 0) {
        const localMemberInGroup = memberSlots.find(
          (s) => s.memberId === input.localMemberId && s.pokemonId !== null && s.status === "alive",
        );
        if (localMemberInGroup) {
          warnings.push({
            code: "broken_slot_conflict",
            message: `${group.label}: ${failedReason ?? `${failedByMemberName} failed the encounter`} — ${localMemberInGroup.displayNameMon ?? "your encounter"} has no linked partner.`,
            ...(localMemberInGroup.pokemonId ? { pokemonId: localMemberInGroup.pokemonId } : {}),
            groupId: group.groupId,
          });
        }
      }
    } else if (occupiedCount >= Math.max(2, activeMembers.length)) {
      status = "linked";
    } else {
      status = "waiting_partner";
    }

    groupViews.push({
      groupId: group.groupId,
      label: group.label,
      slotKey: group.slotKey,
      areaKey: group.areaKey,
      status,
      overridden: group.statusOverride !== null || group.manualMembers.size > 0,
      overrideReason: group.overrideReason,
      members: memberSlots,
      brokenByMemberName,
      brokenReason,
    });
  }

  // Primary-Type Party Clause (optional room rule, default OFF):
  // One primary type across the combined active parties of all room members.
  let primaryTypeCoveragePartial = false;
  if (input.room.rules.primaryTypeClause) {
    const byPrimaryType = new Map<
      number,
      {
        readonly typeName: string;
        readonly entries: { readonly monName: string; readonly memberName: string }[];
      }
    >();

    for (const member of activeMembers) {
      const boundAtt = boundAttemptByMember.get(member.memberId) ?? null;
      if (member.memberId === input.localMemberId) {
        const live = input.localLiveState;
        if (boundAtt && live && live.warning === null) {
          for (const mon of live.party) {
            if (mon.isEgg) continue;
            const resolved = resolveGen4PrimaryType(
              mon.speciesId,
              mon.form,
              input.localSpeciesPrimaryTypes,
            );
            if (resolved.typeId === null || !resolved.typeName) {
              primaryTypeCoveragePartial = true;
              continue;
            }
            const bucket = byPrimaryType.get(resolved.typeId) ?? {
              typeName: resolved.typeName,
              entries: [],
            };
            bucket.entries.push({ monName: mon.displayName, memberName: member.displayName });
            byPrimaryType.set(resolved.typeId, bucket);
          }
        } else {
          primaryTypeCoveragePartial = true;
        }
        continue;
      }

      const presence = input.presences?.get(member.memberId);
      if (
        !boundAtt ||
        !presence?.connected ||
        !presence.telemetry ||
        presence.telemetry.runNumber !== input.runNumber ||
        presence.telemetry.attemptId !== boundAtt
      ) {
        primaryTypeCoveragePartial = true;
        continue;
      }
      for (const mon of presence.telemetry.party) {
        if (mon.isEgg) continue;
        if (mon.primaryTypeId === null || !mon.primaryTypeName) {
          primaryTypeCoveragePartial = true;
          continue;
        }
        const bucket = byPrimaryType.get(mon.primaryTypeId) ?? {
          typeName: mon.primaryTypeName,
          entries: [],
        };
        bucket.entries.push({ monName: mon.displayName, memberName: member.displayName });
        byPrimaryType.set(mon.primaryTypeId, bucket);
      }
    }

    for (const bucket of byPrimaryType.values()) {
      if (bucket.entries.length < 2) continue;
      const listText = bucket.entries.map((e) => `${e.monName} (${e.memberName})`).join(", ");
      warnings.push({
        code: "primary_type_conflict",
        message: `Primary Type Clause: ${bucket.typeName} shared by ${listText}.`,
        primaryTypeName: bucket.typeName,
      });
    }
  }

  const sharedExcludedFamilyOwners: Record<number, readonly string[]> = {};
  for (const [rootId, owners] of sharedFamilyOwners.entries()) {
    sharedExcludedFamilyOwners[rootId] = owners;
  }

  return {
    roomCode: input.room.roomCode,
    roomName: input.room.name,
    runNumber: input.runNumber,
    rules: input.room.rules,
    appliedServerSeq,
    localMemberId: input.localMemberId,
    members: memberProjections,
    groups: groupViews,
    sharedExcludedFamilyRootIds: [...sharedFamilyOwners.keys()].toSorted((a, b) => a - b),
    sharedExcludedFamilyOwners,
    warnings,
    primaryTypeCoveragePartial,
  };
}
