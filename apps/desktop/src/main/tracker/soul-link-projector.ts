import {
  formatFailedEncounterReason,
  type AreaChoice,
  type AreaSlotView,
  type AttemptEventRecord,
  type AttemptTrackerView,
  type LiveGameState,
  type MemberLobbyState,
  type MemberPresence,
  type MemberRunBinding,
  type MemberTelemetry,
  type RoomLogEntry,
  type RoomMemberInfo,
  type RoomSummary,
  type RuleApplyMode,
  type RunRules,
  type SoulLinkBattleGraceRecord,
  type SoulLinkGroupMemberSlot,
  type SoulLinkGroupPartyStatus,
  type SoulLinkGroupStatus,
  type SoulLinkGroupView,
  type SoulLinkLinkedDeathDetail,
  type SoulLinkMemberProjection,
  type SoulLinkOverridePayload,
  type SoulLinkPokemonEffectiveStatus,
  type SoulLinkProjectedState,
  type SoulLinkWarning,
  type TrackedPokemonView,
} from "@lockin/domain";
import { resolvePrimaryType, type FormPersonalIndexResolver } from "../pokemon-types.ts";
import { computeDupesStateFromTrackerView, projectAttemptState } from "./projector.ts";
import {
  getEvolutionBranchInfo,
  isLegendaryOrMythical,
  type DupesExclusionState,
} from "./species-rules.ts";

export interface ProjectSoulLinkHistoryInput {
  readonly room: RoomSummary;
  readonly runNumber: number;
  readonly localMemberId: string;
  readonly localRoomKey?: string | null;
  readonly members: readonly RoomMemberInfo[];
  readonly bindings: readonly MemberRunBinding[];
  readonly logEntries: readonly RoomLogEntry[];
  readonly appliedServerSeq?: number;
  readonly localPendingEvents?: readonly AttemptEventRecord[];
  readonly resolveAreaName?: (areaKey: string) => string | null;
  readonly areaKeyNamespace?: string | null;
  readonly isTrackableLocationId?: (locationId: number) => boolean;
  readonly knownAreas?: readonly AreaChoice[];
}

export interface ProjectSoulLinkLiveInput {
  readonly localLiveState?: LiveGameState | null;
  readonly localSpeciesPrimaryTypes?: readonly number[] | null;
  readonly localResolveFormPersonalIndex?: FormPersonalIndexResolver | null;
  readonly localDebugIgnoredInstanceKeys?: ReadonlySet<string> | null;
  readonly localTelemetry?: MemberTelemetry | null;
  readonly localLobbyState?: MemberLobbyState | null;
  readonly presences?: ReadonlyMap<string, MemberPresence>;
  readonly activeBattleId?: string | null;
  readonly battleGraceRecords?: readonly SoulLinkBattleGraceRecord[];
}

export type ProjectSoulLinkInput = ProjectSoulLinkHistoryInput & ProjectSoulLinkLiveInput;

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
  readonly rules: RunRules;
  readonly applyMode: RuleApplyMode;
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
  statusOverrideSeq: number | null;
  overrideReason: string | null;
}

interface LinkedDeathCause {
  readonly deathEventId: string;
  readonly sourceMemberId: string;
  readonly sourceMemberName: string;
  readonly sourcePokemonName: string;
  readonly groupId: string;
}

interface BrokenGroupInfo {
  readonly byMemberName: string;
  readonly reason: string;
  readonly isDeath: boolean;
}

export interface PreparedSoulLinkHistory {
  readonly room: RoomSummary;
  readonly resolvedRules: RunRules;
  readonly runNumber: number;
  readonly localMemberId: string;
  readonly appliedServerSeq: number;
  readonly memberOrder: readonly RoomMemberInfo[];
  readonly activeMembers: readonly RoomMemberInfo[];
  readonly boundAttemptByMember: ReadonlyMap<string, string>;
  readonly baseTrackers: ReadonlyMap<
    string,
    { readonly attemptId: string; readonly view: AttemptTrackerView }
  >;
  readonly departedTrackers: ReadonlyMap<
    string,
    { readonly attemptId: string; readonly view: AttemptTrackerView }
  >;
  readonly finalGroupState: {
    readonly groups: ReadonlyMap<string, MutableGroupState>;
    readonly groupByPokemonKey: ReadonlyMap<string, string>;
    readonly explicitlyUnlinkedKeys: ReadonlySet<string>;
  };
  readonly linkedDeathCausesByPokemonKey: ReadonlyMap<string, readonly LinkedDeathCause[]>;
  readonly unsuppressedDeadPokemonKeys: ReadonlySet<string>;
  readonly brokenGroupInfo: ReadonlyMap<string, BrokenGroupInfo>;
  readonly activeDeathEventIds: readonly string[];
  readonly sharedFamilyOwners: ReadonlyMap<number, readonly string[]>;
  readonly projectLocalWithLive: (
    liveState: LiveGameState | null,
    debugIgnoredInstanceKeys?: ReadonlySet<string> | null,
  ) => AttemptTrackerView | null;
}

function pokemonRefKey(memberId: string, attemptId: string, pokemonId: string): string {
  return `${memberId}::${attemptId}::${pokemonId}`;
}

function memberAttemptKey(memberId: string, attemptId: string): string {
  return `${memberId}::${attemptId}`;
}

const AREA_SLOT_ENCOUNTER_KINDS = new Set<string>(["wild", "static", "safari", "roaming"]);

function isAutoLinkableNonAreaPrimary(
  mon: TrackedPokemonView,
  duplicateFamilyPokemonIds: ReadonlySet<string>,
): boolean {
  if (mon.status === "ignored" || mon.unresolved || !mon.assignedSlot) return false;
  if (mon.assignedSlot.isAlternative) return false;
  if (mon.assignedSlot.slotKind === "shiny_standalone") return false;
  if (AREA_SLOT_ENCOUNTER_KINDS.has(mon.assignedSlot.slotKind)) return false;
  if (duplicateFamilyPokemonIds.has(mon.pokemonId)) return false;
  return true;
}

function formatSlotLabel(slotKey: string, areaName: string, slotKind: string): string {
  if (slotKey === "starter:starter:0" || slotKind === "starter") return "Starter";
  const kindLabel = slotKind.charAt(0).toUpperCase() + slotKind.slice(1);
  return `${areaName} (${kindLabel})`;
}

interface ActivePartyEntry {
  readonly memberId: string;
  readonly memberName: string;
  readonly instanceKey: string;
  readonly pokemonId: string;
  readonly displayName: string;
  readonly groupId: string;
  readonly groupLabel: string;
  readonly areaKey: string | null;
  readonly areaName: string | null;
  readonly kindLabel: string | null;
}

function isLiveGameplayScene(scene: LiveGameState["scene"]): boolean {
  return scene === "overworld" || scene === "battle";
}

function deriveAreaDisplayName(groupLabel: string, monAreaName: string | null): string {
  const fromGroup = groupLabel.replace(/\s+\([^)]+\)$/, "").trim();
  if (fromGroup.length > 0) return fromGroup;
  if (monAreaName && monAreaName.trim().length > 0) return monAreaName.trim();
  return groupLabel;
}

function deriveGroupKindLabel(
  groupLabel: string,
  slotKind: string | null | undefined,
): string | null {
  const fromLabel = groupLabel.match(/\(([^)]+)\)$/)?.[1]?.trim();
  if (fromLabel) return fromLabel;
  if (!slotKind) return null;
  if (slotKind === "shiny_standalone") return "Shiny";
  return slotKind.charAt(0).toUpperCase() + slotKind.slice(1);
}

function appendMismatchReason(
  target: Map<string, Map<string, string[]>>,
  memberId: string,
  instanceKey: string,
  reason: string,
): void {
  let byInstance = target.get(memberId);
  if (!byInstance) {
    byInstance = new Map();
    target.set(memberId, byInstance);
  }
  const existing = byInstance.get(instanceKey);
  if (existing) {
    if (!existing.includes(reason)) existing.push(reason);
  } else {
    byInstance.set(instanceKey, [reason]);
  }
}

function evaluatePartyLinkMismatches(params: {
  readonly history: PreparedSoulLinkHistory;
  readonly live: ProjectSoulLinkLiveInput;
  readonly finalTrackers: ReadonlyMap<
    string,
    { readonly attemptId: string; readonly view: AttemptTrackerView }
  >;
  readonly effectiveStatusByPokemonKey: ReadonlyMap<string, SoulLinkPokemonEffectiveStatus>;
  readonly groupViews: readonly SoulLinkGroupView[];
}): {
  readonly groupViews: readonly SoulLinkGroupView[];
  readonly warnings: readonly SoulLinkWarning[];
  readonly mismatchByMemberInstance: ReadonlyMap<string, Readonly<Record<string, string>>>;
  readonly partyLinkCoveragePartial: boolean;
} {
  const { history, live, finalTrackers, effectiveStatusByPokemonKey, groupViews } = params;
  const livePartyByMember = new Map<
    string,
    readonly { readonly instanceKey: string; readonly displayName: string }[]
  >();

  for (const member of history.activeMembers) {
    const boundAtt = history.boundAttemptByMember.get(member.memberId) ?? null;
    if (!boundAtt) continue;
    if (member.memberId === history.localMemberId) {
      const liveState = live.localLiveState;
      if (
        liveState &&
        liveState.warning === null &&
        isLiveGameplayScene(liveState.scene) &&
        liveState.party.length > 0
      ) {
        livePartyByMember.set(
          member.memberId,
          liveState.party.map((mon) => ({
            instanceKey: mon.instanceKey,
            displayName: mon.displayName,
          })),
        );
      } else {
        const tel = live.localTelemetry;
        if (
          tel &&
          tel.runNumber === history.runNumber &&
          tel.attemptId === boundAtt &&
          isLiveGameplayScene(tel.scene) &&
          tel.party.length > 0
        ) {
          livePartyByMember.set(
            member.memberId,
            tel.party.map((mon) => ({
              instanceKey: mon.instanceKey,
              displayName: mon.displayName,
            })),
          );
        }
      }
      continue;
    }

    const presence = live.presences?.get(member.memberId);
    if (
      presence?.connected &&
      presence.telemetry &&
      presence.telemetry.runNumber === history.runNumber &&
      presence.telemetry.attemptId === boundAtt &&
      isLiveGameplayScene(presence.telemetry.scene) &&
      presence.telemetry.party.length > 0
    ) {
      livePartyByMember.set(
        member.memberId,
        presence.telemetry.party.map((mon) => ({
          instanceKey: mon.instanceKey,
          displayName: mon.displayName,
        })),
      );
    }
  }

  const partyLinkCoveragePartial = livePartyByMember.size < history.activeMembers.length;
  const groupById = new Map(groupViews.map((g) => [g.groupId, g]));

  // Map each live member's living, tracked party Pokémon to their active Soul Link group.
  const entriesByMemberGroup = new Map<string, ActivePartyEntry[]>();
  const entriesByArea = new Map<string, ActivePartyEntry[]>();

  for (const member of history.activeMembers) {
    const liveParty = livePartyByMember.get(member.memberId);
    const trackerEntry = finalTrackers.get(member.memberId);
    if (!liveParty || !trackerEntry) continue;

    const trackedByInstance = new Map(trackerEntry.view.pokemon.map((m) => [m.instanceKey, m]));
    const seenInstances = new Set<string>();

    for (const pMon of liveParty) {
      if (seenInstances.has(pMon.instanceKey)) continue;
      seenInstances.add(pMon.instanceKey);

      const tracked = trackedByInstance.get(pMon.instanceKey);
      if (!tracked || tracked.status === "ignored") continue;

      const refKey = pokemonRefKey(member.memberId, trackerEntry.attemptId, tracked.pokemonId);
      const effectiveStatus = effectiveStatusByPokemonKey.get(refKey) ?? tracked.status;
      if (effectiveStatus !== "alive") continue;

      let groupId = history.finalGroupState.groupByPokemonKey.get(refKey) ?? null;
      if (
        !groupId &&
        !history.finalGroupState.explicitlyUnlinkedKeys.has(refKey) &&
        tracked.assignedSlot?.isAlternative &&
        tracked.assignedSlot.slotKind !== "shiny_standalone"
      ) {
        const candidateId = `slot:${tracked.assignedSlot.slotKey}`;
        const candidateGroup = groupById.get(candidateId);
        if (
          candidateGroup &&
          candidateGroup.status !== "ignored" &&
          candidateGroup.slotKey === tracked.assignedSlot.slotKey
        ) {
          groupId = candidateId;
        }
      }

      if (!groupId) continue;
      const group = groupById.get(groupId);
      if (!group || (group.status !== "linked" && group.status !== "waiting_partner")) continue;

      const entry: ActivePartyEntry = {
        memberId: member.memberId,
        memberName: member.displayName,
        instanceKey: pMon.instanceKey,
        pokemonId: tracked.pokemonId,
        displayName: pMon.displayName || tracked.displayName,
        groupId,
        groupLabel: group.label,
        areaKey: group.areaKey,
        areaName: tracked.assignedSlot?.areaName ?? tracked.areaName,
        kindLabel: deriveGroupKindLabel(group.label, tracked.assignedSlot?.slotKind),
      };

      const mgKey = `${member.memberId}::${groupId}`;
      const existingMg = entriesByMemberGroup.get(mgKey);
      if (existingMg) {
        existingMg.push(entry);
      } else {
        entriesByMemberGroup.set(mgKey, [entry]);
      }

      if (group.areaKey && group.areaKey !== "starter") {
        const existingArea = entriesByArea.get(group.areaKey);
        if (existingArea) {
          existingArea.push(entry);
        } else {
          entriesByArea.set(group.areaKey, [entry]);
        }
      }
    }
  }

  const warnings: SoulLinkWarning[] = [];
  const mismatchReasons = new Map<string, Map<string, string[]>>();

  // 1. Annotate group party status and detect divergent linked pairs across live members.
  const annotatedGroups: SoulLinkGroupView[] = [];
  for (const group of groupViews) {
    if (group.status !== "linked" && group.status !== "waiting_partner") {
      annotatedGroups.push({ ...group, partyStatus: "none" });
      continue;
    }

    const updatedMembers: SoulLinkGroupMemberSlot[] = [];
    for (const slot of group.members) {
      if (!livePartyByMember.has(slot.memberId) || slot.status !== "alive") {
        updatedMembers.push(slot);
        continue;
      }
      const inPartyEntries = entriesByMemberGroup.get(`${slot.memberId}::${group.groupId}`) ?? [];
      const inParty = inPartyEntries.length > 0;
      const primaryInParty = inPartyEntries.some((e) => e.pokemonId === slot.pokemonId);
      const altNames =
        inParty && !primaryInParty ? inPartyEntries.map((e) => e.displayName).join("/") : undefined;
      updatedMembers.push({
        ...slot,
        inParty,
        ...(altNames ? { inPartyAltName: altNames } : {}),
      });
    }

    if (group.status !== "linked") {
      const anyInParty = updatedMembers.some((s) => s.inParty === true);
      annotatedGroups.push({
        ...group,
        partyStatus: anyInParty ? "in_party" : "none",
        members: updatedMembers,
      });
      continue;
    }

    const aliveSlotsCount = updatedMembers.filter(
      (s) => s.pokemonId !== null && s.status === "alive",
    ).length;
    const liveSlots = updatedMembers.filter(
      (s) => s.pokemonId !== null && s.status === "alive" && s.inParty !== undefined,
    );
    const inPartySlots = liveSlots.filter((s) => s.inParty === true);
    const missingSlots = liveSlots.filter((s) => s.inParty === false);

    let partyStatus: SoulLinkGroupPartyStatus;
    if (inPartySlots.length === 0) {
      partyStatus = "none";
    } else if (missingSlots.length > 0) {
      partyStatus = "mismatch";
      const inPartyText = inPartySlots
        .map((s) => {
          const activeNames = entriesByMemberGroup
            .get(`${s.memberId}::${group.groupId}`)
            ?.map((e) => e.displayName)
            .join("/");
          return `${activeNames ?? s.displayNameMon ?? "Pokémon"} (${s.displayName})`;
        })
        .join(", ");
      const missingText = missingSlots
        .map((s) => `${s.displayNameMon ?? "Pokémon"} (${s.displayName})`)
        .join(", ");
      warnings.push({
        code: "party_link_mismatch",
        groupId: group.groupId,
        message: `${group.label}: ${inPartyText} in party, ${missingText} not in party.`,
      });
      const perMonReason = `${group.label}: ${missingText} not in party`;
      for (const s of inPartySlots) {
        const activeEntries = entriesByMemberGroup.get(`${s.memberId}::${group.groupId}`) ?? [];
        for (const entry of activeEntries) {
          appendMismatchReason(mismatchReasons, s.memberId, entry.instanceKey, perMonReason);
        }
      }
    } else {
      partyStatus =
        !partyLinkCoveragePartial && liveSlots.length >= aliveSlotsCount && aliveSlotsCount >= 2
          ? "matched"
          : "in_party";
    }

    annotatedGroups.push({
      ...group,
      partyStatus,
      members: updatedMembers,
    });
  }

  // 2. Detect multiple Pokémon from the SAME link group in one player's party (e.g. primary + shiny/Shedinja alt).
  for (const entries of entriesByMemberGroup.values()) {
    if (entries.length < 2) continue;
    const first = entries[0];
    if (!first) continue;
    const names = entries.map((e) => e.displayName).join(", ");
    warnings.push({
      code: "party_location_conflict",
      groupId: first.groupId,
      ...(first.areaKey ? { areaKey: first.areaKey } : {}),
      message: `${first.groupLabel}: ${first.memberName} has multiple Pokémon from the same link in party (${names}).`,
    });
    const reason = `${first.groupLabel}: multiple Pokémon from the same link in party`;
    for (const entry of entries) {
      appendMismatchReason(mismatchReasons, entry.memberId, entry.instanceKey, reason);
    }
  }

  // 3. Detect multiple distinct active links from the SAME location across combined live parties.
  for (const [areaKey, entries] of entriesByArea.entries()) {
    const distinctGroups = new Set(entries.map((e) => e.groupId));
    if (distinctGroups.size < 2) continue;
    const first = entries[0];
    if (!first) continue;
    const areaName = deriveAreaDisplayName(first.groupLabel, first.areaName);
    const distinctMembers = new Set(entries.map((e) => e.memberId));
    const entryList = entries
      .map((e) => {
        const detail = e.kindLabel ?? e.groupLabel;
        return distinctMembers.size === 1
          ? `${e.displayName} (${detail})`
          : `${e.displayName} (${e.memberName} · ${detail})`;
      })
      .join(", ");
    const message =
      distinctMembers.size === 1
        ? `${areaName}: ${first.memberName} has multiple links from this location in party (${entryList}).`
        : `${areaName}: mismatched links from the same location in party (${entryList}).`;
    warnings.push({
      code: "party_location_conflict",
      areaKey,
      message,
    });
    const reason = `${areaName}: multiple links from the same location in party`;
    for (const entry of entries) {
      appendMismatchReason(mismatchReasons, entry.memberId, entry.instanceKey, reason);
    }
  }

  const mismatchByMemberInstance = new Map<string, Readonly<Record<string, string>>>();
  for (const [memberId, byInstance] of mismatchReasons.entries()) {
    const record: Record<string, string> = {};
    for (const [instanceKey, reasons] of byInstance.entries()) {
      record[instanceKey] = reasons.join(" · ");
    }
    mismatchByMemberInstance.set(memberId, record);
  }

  return {
    groupViews: annotatedGroups,
    warnings,
    mismatchByMemberInstance,
    partyLinkCoveragePartial,
  };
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
  readonly explicitlyUnlinkedKeys: Set<string>;
} {
  const groups = new Map<string, MutableGroupState>();
  const explicitlyUnlinked = new Set<string>();
  const manualAssignments = new Map<
    string,
    { readonly groupId: string; readonly label: string | null; readonly ref: PokemonRef }
  >();
  const groupStatusOverrides = new Map<
    string,
    {
      readonly status: "active" | "broken" | "ignored";
      readonly reason: string | null;
      readonly serverSeq: number;
    }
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
        if (ov.status === null) {
          groupStatusOverrides.delete(ov.groupId);
        } else {
          groupStatusOverrides.set(ov.groupId, {
            status: ov.status,
            reason: ov.reason,
            serverSeq: item.serverSeq,
          });
        }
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
      statusOverrideSeq: null,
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

    const duplicateFamilyPokemonIds = new Set<string>();
    for (const warning of view.warnings) {
      if (warning.code === "duplicate_family_capture" && warning.pokemonId) {
        duplicateFamilyPokemonIds.add(warning.pokemonId);
      }
    }

    for (const mon of view.pokemon) {
      if (!isAutoLinkableNonAreaPrimary(mon, duplicateFamilyPokemonIds) || !mon.assignedSlot) {
        continue;
      }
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
      group.statusOverrideSeq = ov.serverSeq;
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

  return { groups, groupByPokemonKey, explicitlyUnlinkedKeys: explicitlyUnlinked };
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

export function prepareSoulLinkHistory(
  input: ProjectSoulLinkHistoryInput,
): PreparedSoulLinkHistory {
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
  const allMemberAttempts = new Map<
    string,
    { readonly memberId: string; readonly attemptId: string }
  >();
  const eventServerSeqByMemberEvent = new Map<string, number>();
  const eventSeqsByMember = new Map<string, number[]>();

  for (const [memberId, attemptId] of boundAttemptByMember.entries()) {
    allMemberAttempts.set(memberAttemptKey(memberId, attemptId), { memberId, attemptId });
  }

  // Scope rules timeline to this run so retroactive edits in later runs cannot rewrite archived runs.
  let nextRunStartSeq = Number.POSITIVE_INFINITY;
  for (const entry of sortedLog) {
    if (entry.payload.kind === "run_started" && entry.payload.runNumber > input.runNumber) {
      nextRunStartSeq = Math.min(nextRunStartSeq, entry.serverSeq);
    }
  }

  for (const entry of sortedLog) {
    const p = entry.payload;
    if (p.kind === "member_left") {
      leftServerSeqByMember.set(p.memberId, entry.serverSeq);
    } else if (p.kind === "room_rules_updated") {
      if (entry.serverSeq < nextRunStartSeq) {
        rulesTimeline.push({
          serverSeq: entry.serverSeq,
          rules: p.rules,
          applyMode: p.applyMode,
        });
      }
    } else if (p.kind === "member_binding" && p.runNumber === input.runNumber) {
      bindingTimeline.push({
        serverSeq: entry.serverSeq,
        memberId: p.memberId,
        attemptId: p.attemptId,
      });
      allMemberAttempts.set(memberAttemptKey(p.memberId, p.attemptId), {
        memberId: p.memberId,
        attemptId: p.attemptId,
      });
    } else if (p.kind === "link_override" && p.runNumber === input.runNumber) {
      overridesForRun.push({ serverSeq: entry.serverSeq, override: p.override });
    } else if (p.kind === "attempt_event" && p.runNumber === input.runNumber) {
      const key = memberAttemptKey(p.memberId, p.attemptId);
      allMemberAttempts.set(key, { memberId: p.memberId, attemptId: p.attemptId });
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
          observedRoomKey: null,
          payload: p.payload,
        },
      });
      syncedEventsByMemberAttempt.set(key, list);
      eventServerSeqByMemberEvent.set(`${p.memberId}::${p.eventId}`, entry.serverSeq);
      const memberSeqs = eventSeqsByMember.get(p.memberId) ?? [];
      memberSeqs.push(entry.serverSeq);
      eventSeqsByMember.set(p.memberId, memberSeqs);
    }
  }

  // Merge local unsynced events for the local member's bound attempt.
  const localAttemptId = boundAttemptByMember.get(input.localMemberId) ?? null;
  let hasLocalPending = false;
  if (localAttemptId && input.localPendingEvents && input.localPendingEvents.length > 0) {
    const key = memberAttemptKey(input.localMemberId, localAttemptId);
    allMemberAttempts.set(key, { memberId: input.localMemberId, attemptId: localAttemptId });
    const existingList = syncedEventsByMemberAttempt.get(key) ?? [];
    const seenIds = new Set(existingList.map((item) => item.record.id));
    for (const pending of input.localPendingEvents) {
      if (pending.attemptId !== localAttemptId || seenIds.has(pending.id)) continue;
      hasLocalPending = true;
      const observedServerSeq =
        pending.observedRoomKey &&
        input.localRoomKey &&
        pending.observedRoomKey !== input.localRoomKey
          ? 0
          : pending.observedServerSeq;
      existingList.push({
        serverSeq: Number.POSITIVE_INFINITY,
        record: {
          ...pending,
          observedServerSeq,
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

  const isMemberActiveAt = (member: RoomMemberInfo, cutoffServerSeq: number): boolean => {
    const leftSeq = leftServerSeqByMember.get(member.memberId);
    if (leftSeq !== undefined) {
      return leftSeq > cutoffServerSeq;
    }
    return member.leftAtMs === null;
  };

  let lastRetroactiveRuleIndex = -1;
  for (let i = 0; i < rulesTimeline.length; i++) {
    if (rulesTimeline[i]?.applyMode === "retroactive") {
      lastRetroactiveRuleIndex = i;
    }
  }
  const normalizedRoomRules =
    nextRunStartSeq < Number.POSITIVE_INFINITY && rulesTimeline.length > 0
      ? (rulesTimeline.at(-1)?.rules ?? input.room.rules)
      : input.room.rules;

  const getRulesAt = (cutoffServerSeq: number): RunRules => {
    if (rulesTimeline.length === 0) {
      return normalizedRoomRules;
    }
    const baseEntry =
      lastRetroactiveRuleIndex >= 0 ? rulesTimeline[lastRetroactiveRuleIndex] : rulesTimeline[0];
    let active = baseEntry?.rules ?? normalizedRoomRules;
    const startIdx = lastRetroactiveRuleIndex >= 0 ? lastRetroactiveRuleIndex + 1 : 0;
    for (let i = startIdx; i < rulesTimeline.length; i++) {
      const item = rulesTimeline[i];
      if (!item) continue;
      if (item.serverSeq <= cutoffServerSeq) {
        active = item.rules;
      } else {
        break;
      }
    }
    return active;
  };

  // Memoized causal projection keyed by `(memberId, attemptId, filteredEventCount)`.
  // Because every event in `filtered` satisfies `ownServerSeq <= cutoffServerSeq`,
  // `min(observed, cutoffServerSeq, ownServerSeq - 1)` depends only on `filtered` itself.
  const prefixCache = new Map<string, AttemptTrackerView>();

  const buildRulesAtEventLookup = (
    cutoffServerSeq: number,
    serverSeqByRecordId: ReadonlyMap<string, number>,
  ): ((event: AttemptEventRecord) => RunRules) => {
    return (event: AttemptEventRecord): RunRules => {
      const ownServerSeq = serverSeqByRecordId.get(event.id) ?? Number.POSITIVE_INFINITY;
      const observed = event.observedServerSeq;
      const effectiveRuleSeq =
        observed > 0
          ? Math.min(cutoffServerSeq, observed, ownServerSeq)
          : Math.min(cutoffServerSeq, ownServerSeq);
      return getRulesAt(effectiveRuleSeq);
    };
  };

  const buildExternalDupesLookup = (
    memberId: string,
    cutoffServerSeq: number,
    serverSeqByRecordId: ReadonlyMap<string, number>,
  ): ((event: AttemptEventRecord) => DupesExclusionState | null) => {
    return (event: AttemptEventRecord): DupesExclusionState | null => {
      const observed = event.observedServerSeq;
      if (observed <= 0) return null;
      const ownServerSeq = serverSeqByRecordId.get(event.id) ?? Number.POSITIVE_INFINITY;
      const effectiveCutoff = Math.min(observed, cutoffServerSeq, ownServerSeq - 1);
      if (effectiveCutoff <= 0) return null;
      const rulesAtCutoff = getRulesAt(effectiveCutoff);
      if (!rulesAtCutoff.sharedDupesClause || rulesAtCutoff.dupesMode === "off") return null;

      const excludedFamilyRoots = new Set<number>();
      const lockedBranchKeys = new Set<number>();
      const occupiedSharedBaseRoots = new Set<number>();
      for (const other of memberOrder) {
        if (other.memberId === memberId) continue;
        if (!isMemberActiveAt(other, effectiveCutoff)) continue;
        const otherAttempt = getBoundAttemptAt(other.memberId, effectiveCutoff);
        if (!otherAttempt) continue;
        const otherView = projectMemberAttemptPrefix(other.memberId, otherAttempt, effectiveCutoff);
        if (!otherView) continue;
        const otherDupes = computeDupesStateFromTrackerView(otherView);
        for (const id of otherDupes.excludedFamilyRoots) excludedFamilyRoots.add(id);
        for (const id of otherDupes.lockedBranchKeys) lockedBranchKeys.add(id);
        for (const id of otherDupes.occupiedSharedBaseRoots) occupiedSharedBaseRoots.add(id);
      }
      return { excludedFamilyRoots, lockedBranchKeys, occupiedSharedBaseRoots };
    };
  };

  const projectMemberAttemptPrefix = (
    memberId: string,
    attemptId: string,
    cutoffServerSeq: number,
  ): AttemptTrackerView | null => {
    const allEvents = syncedEventsByMemberAttempt.get(memberAttemptKey(memberId, attemptId)) ?? [];
    const filtered =
      cutoffServerSeq === Number.POSITIVE_INFINITY
        ? allEvents
        : allEvents.filter((item) => item.serverSeq <= cutoffServerSeq);
    const activeRuleVersion = rulesTimeline.reduce(
      (count, item) => (item.serverSeq <= cutoffServerSeq ? count + 1 : count),
      0,
    );
    const cacheKey = `${memberId}:${attemptId}:${filtered.length}:${activeRuleVersion}`;
    const cached = prefixCache.get(cacheKey);
    if (cached) return cached;

    const records = filtered.map((item) => item.record);
    const serverSeqByRecordId = new Map<string, number>();
    for (const item of filtered) {
      serverSeqByRecordId.set(item.record.id, item.serverSeq);
    }

    const view = projectAttemptState(attemptId, records, {
      rules: getRulesAt(0),
      getRulesAtEvent: buildRulesAtEventLookup(cutoffServerSeq, serverSeqByRecordId),
      liveRules: getRulesAt(cutoffServerSeq),
      liveState: null,
      ...(input.resolveAreaName ? { resolveAreaName: input.resolveAreaName } : {}),
      ...(input.areaKeyNamespace !== undefined ? { areaKeyNamespace: input.areaKeyNamespace } : {}),
      ...(input.isTrackableLocationId
        ? { isTrackableLocationId: input.isTrackableLocationId }
        : {}),
      ...(input.knownAreas ? { knownAreas: input.knownAreas } : {}),
      getExternalDupesState: buildExternalDupesLookup(
        memberId,
        cutoffServerSeq,
        serverSeqByRecordId,
      ),
      liveExternalDupesState: null,
    });

    prefixCache.set(cacheKey, view);
    return view;
  };

  // First project every active member's current bound attempt (without live overlay) for shared exclusions.
  const baseTrackers = new Map<
    string,
    { readonly attemptId: string; readonly view: AttemptTrackerView }
  >();
  const sharedFamilyOwners = new Map<number, string[]>();

  for (const member of activeMembers) {
    const attemptId = boundAttemptByMember.get(member.memberId);
    if (!attemptId) continue;
    const view = projectMemberAttemptPrefix(member.memberId, attemptId, Number.POSITIVE_INFINITY);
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

  // Keep departed members' historical trackers separate from active groups/dupes so death attribution stays intact.
  const departedTrackers = new Map<
    string,
    { readonly attemptId: string; readonly view: AttemptTrackerView }
  >();
  for (const member of memberOrder) {
    if (member.leftAtMs === null) continue;
    const attemptId = boundAttemptByMember.get(member.memberId);
    if (!attemptId) continue;
    const view = projectMemberAttemptPrefix(member.memberId, attemptId, Number.POSITIVE_INFINITY);
    if (view) {
      departedTrackers.set(member.memberId, { attemptId, view });
    }
  }

  const currentRoomRules = getRulesAt(Number.POSITIVE_INFINITY);

  // Compute live external dupes state for the local member's live encounter hint.
  const liveExternalExcludedFamilyRoots = new Set<number>();
  const liveExternalLockedBranchKeys = new Set<number>();
  const liveExternalOccupiedSharedBaseRoots = new Set<number>();
  if (currentRoomRules.sharedDupesClause && currentRoomRules.dupesMode !== "off") {
    for (const [memberId, { view }] of baseTrackers.entries()) {
      if (memberId === input.localMemberId) continue;
      const partnerDupes = computeDupesStateFromTrackerView(view);
      for (const id of partnerDupes.excludedFamilyRoots) liveExternalExcludedFamilyRoots.add(id);
      for (const id of partnerDupes.lockedBranchKeys) liveExternalLockedBranchKeys.add(id);
      for (const id of partnerDupes.occupiedSharedBaseRoots) {
        liveExternalOccupiedSharedBaseRoots.add(id);
      }
    }
  }
  const liveExternalDupesForLocal: DupesExclusionState | null =
    currentRoomRules.sharedDupesClause && currentRoomRules.dupesMode !== "off"
      ? {
          excludedFamilyRoots: liveExternalExcludedFamilyRoots,
          lockedBranchKeys: liveExternalLockedBranchKeys,
          occupiedSharedBaseRoots: liveExternalOccupiedSharedBaseRoots,
        }
      : null;

  // Build final groups from active members and all overrides.
  const finalGroupState = applyOverridesToGroups({
    trackersByMember: baseTrackers,
    overrides: overridesForRun,
  });

  // Propagate active deaths across ALL (memberId, attemptId) pairs seen in this run so leaving or
  // rebinding cannot silently revive a surviving partner, while explicit revivals in the source
  // attempt still clear the death.
  const linkedDeathCausesByPokemonKey = new Map<string, LinkedDeathCause[]>();
  const unsuppressedDeadPokemonKeys = new Set<string>();
  const brokenGroupInfo = new Map<string, BrokenGroupInfo>();
  const activeDeathEventIdSet = new Set<string>();
  const overrideSeqs = overridesForRun.map((o) => o.serverSeq);

  const recordLinkedDeathCause = (targetKey: string, cause: LinkedDeathCause): void => {
    const list = linkedDeathCausesByPokemonKey.get(targetKey) ?? [];
    if (!list.some((c) => c.deathEventId === cause.deathEventId)) {
      list.push(cause);
      linkedDeathCausesByPokemonKey.set(targetKey, list);
    }
  };

  const isPokemonSurvivingInAttempt = (
    memberId: string,
    attemptId: string,
    pokemonId: string,
  ): boolean => {
    const finalAttView = projectMemberAttemptPrefix(memberId, attemptId, Number.POSITIVE_INFINITY);
    return finalAttView?.pokemon.some((m) => m.pokemonId === pokemonId) ?? false;
  };

  const findFirstLateCatchAfterDeath = (
    targetMemberId: string,
    groupId: string,
    deathServerSeq: number,
  ): PokemonRef | null => {
    const memberSeqs = eventSeqsByMember.get(targetMemberId) ?? [];
    const candidateSet = new Set<number>();
    for (const seq of memberSeqs) {
      if (seq > deathServerSeq) candidateSet.add(seq);
    }
    for (const seq of overrideSeqs) {
      if (seq > deathServerSeq) candidateSet.add(seq);
    }
    const candidates = [...candidateSet].toSorted((a, b) => a - b);
    if (
      deathServerSeq !== Number.POSITIVE_INFINITY &&
      (hasLocalPending || candidates.length === 0)
    ) {
      candidates.push(Number.POSITIVE_INFINITY);
    }

    for (const seq of candidates) {
      const targetAtt =
        seq === Number.POSITIVE_INFINITY
          ? (boundAttemptByMember.get(targetMemberId) ?? null)
          : getBoundAttemptAt(targetMemberId, seq);
      if (!targetAtt) continue;
      const targetView = projectMemberAttemptPrefix(targetMemberId, targetAtt, seq);
      if (!targetView) continue;

      const singleMap = new Map<
        string,
        { readonly attemptId: string; readonly view: AttemptTrackerView }
      >([[targetMemberId, { attemptId: targetAtt, view: targetView }]]);
      const stepOverrides =
        seq === Number.POSITIVE_INFINITY
          ? overridesForRun
          : overridesForRun.filter((o) => o.serverSeq <= seq);
      const stepState = applyOverridesToGroups({
        trackersByMember: singleMap,
        overrides: stepOverrides,
      });
      const sel = stepState.groups.get(groupId)?.selections.get(targetMemberId);
      if (sel && isPokemonSurvivingInAttempt(sel.memberId, sel.attemptId, sel.pokemonId)) {
        return sel;
      }
    }
    return null;
  };

  const deadCandidates: {
    readonly memberId: string;
    readonly attemptId: string;
    readonly memberName: string;
    readonly fullView: AttemptTrackerView;
    readonly mon: TrackedPokemonView;
    readonly deathEventId: string;
    readonly deathServerSeq: number;
    readonly deathAtMs: number;
  }[] = [];

  for (const { memberId, attemptId } of allMemberAttempts.values()) {
    const fullView = projectMemberAttemptPrefix(memberId, attemptId, Number.POSITIVE_INFINITY);
    if (!fullView) continue;
    const memberName = memberNameById.get(memberId) ?? memberId;

    for (const mon of fullView.pokemon) {
      if (mon.status !== "dead" || !mon.death) continue;
      const deathEventId = mon.death.eventId;
      const deathServerSeq =
        eventServerSeqByMemberEvent.get(`${memberId}::${deathEventId}`) ?? Number.POSITIVE_INFINITY;
      deadCandidates.push({
        memberId,
        attemptId,
        memberName,
        fullView,
        mon,
        deathEventId,
        deathServerSeq,
        deathAtMs: mon.death.atMs,
      });
    }
  }

  // Process deaths in chronological server order so the FIRST death that broke a pair stays the primary cause.
  deadCandidates.sort((a, b) =>
    a.deathServerSeq !== b.deathServerSeq
      ? a.deathServerSeq - b.deathServerSeq
      : a.deathAtMs - b.deathAtMs,
  );

  for (const {
    memberId,
    attemptId,
    memberName,
    fullView,
    mon,
    deathEventId,
    deathServerSeq,
  } of deadCandidates) {
    const overridesAtDeath =
      deathServerSeq === Number.POSITIVE_INFINITY
        ? overridesForRun
        : overridesForRun.filter((o) => o.serverSeq <= deathServerSeq);

    // Snapshot BOTH tracker state and overrides at `deathServerSeq` across all members who were
    // active at that sequence so later leaves, rebinds, or relinks cannot erase an incurred linked death.
    let trackersAtDeath: ReadonlyMap<
      string,
      { readonly attemptId: string; readonly view: AttemptTrackerView }
    >;
    if (deathServerSeq === Number.POSITIVE_INFINITY) {
      const snapMap = new Map(baseTrackers);
      if (!snapMap.has(memberId) || snapMap.get(memberId)?.attemptId !== attemptId) {
        snapMap.set(memberId, { attemptId, view: fullView });
      }
      trackersAtDeath = snapMap;
    } else {
      const snapMap = new Map<
        string,
        { readonly attemptId: string; readonly view: AttemptTrackerView }
      >();
      for (const m of memberOrder) {
        if (m.memberId !== memberId && !isMemberActiveAt(m, deathServerSeq)) continue;
        const attAtDeath =
          m.memberId === memberId ? attemptId : getBoundAttemptAt(m.memberId, deathServerSeq);
        if (!attAtDeath) continue;
        const viewAtDeath = projectMemberAttemptPrefix(m.memberId, attAtDeath, deathServerSeq);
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

    const deadKey = pokemonRefKey(memberId, attemptId, mon.pokemonId);
    const groupIdAtDeath = stateAtDeath.groupByPokemonKey.get(deadKey);
    if (!groupIdAtDeath) continue;

    const finalGroup = finalGroupState.groups.get(groupIdAtDeath);
    if (finalGroup?.statusOverride === "ignored") {
      continue;
    }
    // `Mark Active` only clears deaths that had already occurred at or before the override;
    // any subsequent death still propagates and breaks the pair.
    if (
      finalGroup?.statusOverride === "active" &&
      finalGroup.statusOverrideSeq !== null &&
      deathServerSeq <= finalGroup.statusOverrideSeq
    ) {
      continue;
    }

    const groupAtDeath = stateAtDeath.groups.get(groupIdAtDeath);
    if (!groupAtDeath) continue;

    unsuppressedDeadPokemonKeys.add(deadKey);
    if (memberId !== input.localMemberId) {
      activeDeathEventIdSet.add(deathEventId);
    }

    const cause: LinkedDeathCause = {
      deathEventId,
      sourceMemberId: memberId,
      sourceMemberName: memberName,
      sourcePokemonName: mon.displayName,
      groupId: groupIdAtDeath,
    };

    if (!brokenGroupInfo.has(groupIdAtDeath)) {
      brokenGroupInfo.set(groupIdAtDeath, {
        byMemberName: memberName,
        reason: `${mon.displayName} (${memberName}) died`,
        isDeath: true,
      });
    }

    // 1. Affect every partner who was linked with this Pokémon when it died.
    for (const partnerRef of groupAtDeath.selections.values()) {
      if (partnerRef.memberId === memberId) continue;
      recordLinkedDeathCause(
        pokemonRefKey(partnerRef.memberId, partnerRef.attemptId, partnerRef.pokemonId),
        cause,
      );
    }

    // 2. For canonical slot groups, also affect the FIRST late catch for active members whose slot
    // was empty at death (or whose prior occupant was rewound away), retaining that Pokémon's
    // identity across later Pair Here overrides.
    if (groupAtDeath.slotKey !== null) {
      for (const targetMember of activeMembers) {
        if (targetMember.memberId === memberId) continue;
        const selAtDeath = groupAtDeath.selections.get(targetMember.memberId);
        if (
          selAtDeath &&
          isPokemonSurvivingInAttempt(
            selAtDeath.memberId,
            selAtDeath.attemptId,
            selAtDeath.pokemonId,
          )
        ) {
          continue;
        }
        const firstLateCatch = findFirstLateCatchAfterDeath(
          targetMember.memberId,
          groupIdAtDeath,
          deathServerSeq,
        );
        if (firstLateCatch) {
          recordLinkedDeathCause(
            pokemonRefKey(
              firstLateCatch.memberId,
              firstLateCatch.attemptId,
              firstLateCatch.pokemonId,
            ),
            cause,
          );
        }
      }
    }
  }

  // Fast live overlay helper for the local member using the already-warmed `prefixCache`.
  const localEvents = localAttemptId
    ? (syncedEventsByMemberAttempt.get(memberAttemptKey(input.localMemberId, localAttemptId)) ?? [])
    : [];
  const localRecords = localEvents.map((item) => item.record);
  const localServerSeqById = new Map<string, number>();
  for (const item of localEvents) {
    localServerSeqById.set(item.record.id, item.serverSeq);
  }
  const localRulesLookup = buildRulesAtEventLookup(Number.POSITIVE_INFINITY, localServerSeqById);
  const localExternalDupesLookup = buildExternalDupesLookup(
    input.localMemberId,
    Number.POSITIVE_INFINITY,
    localServerSeqById,
  );

  const projectLocalWithLive = (
    liveState: LiveGameState | null,
    debugIgnoredInstanceKeys?: ReadonlySet<string> | null,
  ): AttemptTrackerView | null => {
    if (!localAttemptId) return null;
    if (!liveState) {
      return baseTrackers.get(input.localMemberId)?.view ?? null;
    }
    return projectAttemptState(localAttemptId, localRecords, {
      rules: getRulesAt(0),
      getRulesAtEvent: localRulesLookup,
      liveRules: currentRoomRules,
      liveState,
      ...(debugIgnoredInstanceKeys ? { debugIgnoredInstanceKeys } : {}),
      ...(input.resolveAreaName ? { resolveAreaName: input.resolveAreaName } : {}),
      ...(input.areaKeyNamespace !== undefined ? { areaKeyNamespace: input.areaKeyNamespace } : {}),
      ...(input.isTrackableLocationId
        ? { isTrackableLocationId: input.isTrackableLocationId }
        : {}),
      ...(input.knownAreas ? { knownAreas: input.knownAreas } : {}),
      getExternalDupesState: localExternalDupesLookup,
      liveExternalDupesState: liveExternalDupesForLocal,
    });
  };

  return {
    room: input.room,
    resolvedRules: currentRoomRules,
    runNumber: input.runNumber,
    localMemberId: input.localMemberId,
    appliedServerSeq,
    memberOrder,
    activeMembers,
    boundAttemptByMember,
    baseTrackers,
    departedTrackers,
    finalGroupState,
    linkedDeathCausesByPokemonKey,
    unsuppressedDeadPokemonKeys,
    brokenGroupInfo,
    activeDeathEventIds: [...activeDeathEventIdSet],
    sharedFamilyOwners,
    projectLocalWithLive,
  };
}

export function projectSoulLinkWithLive(
  history: PreparedSoulLinkHistory,
  live: ProjectSoulLinkLiveInput,
): SoulLinkProjectedState {
  const finalTrackers = new Map<
    string,
    { readonly attemptId: string; readonly view: AttemptTrackerView }
  >(history.baseTrackers);
  const localAttempt = history.boundAttemptByMember.get(history.localMemberId);
  if (localAttempt && live.localLiveState) {
    const localWithLive = history.projectLocalWithLive(
      live.localLiveState,
      live.localDebugIgnoredInstanceKeys,
    );
    if (localWithLive) {
      finalTrackers.set(history.localMemberId, {
        attemptId: localAttempt,
        view: localWithLive,
      });
    }
  }

  // Index battle grace records for the active local battle.
  const graceKeySet = new Set<string>();
  if (live.activeBattleId && live.battleGraceRecords) {
    for (const rec of live.battleGraceRecords) {
      if (rec.battleId === live.activeBattleId) {
        graceKeySet.add(`${rec.memberId}::${rec.pokemonId}::${rec.deathEventId}`);
      }
    }
  }

  const warnings: SoulLinkWarning[] = [];

  // Compute effective status and linked death details per member.
  const memberProjections: SoulLinkMemberProjection[] = [];
  const effectiveStatusByPokemonKey = new Map<string, SoulLinkPokemonEffectiveStatus>();
  const primaryCauseByPokemonKey = new Map<string, LinkedDeathCause>();

  for (const member of history.memberOrder) {
    const trackerEntry =
      finalTrackers.get(member.memberId) ?? history.departedTrackers.get(member.memberId);
    const presence = live.presences?.get(member.memberId);
    const effectiveMap: Record<string, SoulLinkPokemonEffectiveStatus> = {};
    const linkedDetailsMap: Record<string, SoulLinkLinkedDeathDetail> = {};

    if (trackerEntry) {
      for (const mon of trackerEntry.view.pokemon) {
        const key = pokemonRefKey(member.memberId, trackerEntry.attemptId, mon.pokemonId);
        const causes = history.linkedDeathCausesByPokemonKey.get(key) ?? [];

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
            member.memberId === history.localMemberId &&
            live.activeBattleId !== null &&
            live.activeBattleId !== undefined &&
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

          if (member.memberId === history.localMemberId && mon.location === "party") {
            if (allInGrace) {
              warnings.push({
                code: "linked_dead_grace",
                message: `${mon.displayName}'s link partner (${primaryCause.sourcePokemonName} · ${primaryCause.sourceMemberName}) fainted: finish this battle, then box ${mon.displayName}.`,
                pokemonId: mon.pokemonId,
                groupId: primaryCause.groupId,
              });
            } else {
              warnings.push({
                code: "linked_dead_in_party",
                message: `${mon.displayName}'s link partner (${primaryCause.sourcePokemonName} · ${primaryCause.sourceMemberName}) fainted: box ${mon.displayName} when safe.`,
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

    const isLocal = member.memberId === history.localMemberId;
    memberProjections.push({
      memberId: member.memberId,
      displayName: member.displayName,
      isLocal,
      joinedAtMs: member.joinedAtMs,
      leftAtMs: member.leftAtMs,
      boundAttemptId: history.boundAttemptByMember.get(member.memberId) ?? null,
      connected: isLocal ? true : (presence?.connected ?? false),
      telemetry: isLocal
        ? (live.localTelemetry ?? presence?.telemetry ?? null)
        : (presence?.telemetry ?? null),
      lobbyState: isLocal
        ? (live.localLobbyState ?? presence?.lobbyState ?? null)
        : (presence?.lobbyState ?? null),
      tracker: trackerEntry?.view ?? null,
      pokemonEffectiveStatus: effectiveMap,
      linkedDeathDetails: linkedDetailsMap,
    });
  }

  // Build final SoulLinkGroupView list.
  const groupViews: SoulLinkGroupView[] = [];

  for (const group of history.finalGroupState.groups.values()) {
    const memberSlots: SoulLinkGroupMemberSlot[] = [];
    let failedByMemberName: string | null = null;
    let failedReason: string | null = null;
    let anyUnsuppressedDead = false;
    let occupiedCount = 0;

    for (const member of history.activeMembers) {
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
          if (mon.status === "dead" && history.unsuppressedDeadPokemonKeys.has(refKey)) {
            anyUnsuppressedDead = true;
          }
          memberSlots.push({
            memberId: member.memberId,
            displayName: member.displayName,
            attemptId: selected.attemptId,
            pokemonId: mon.pokemonId,
            displayNameMon: mon.displayName,
            speciesName: mon.currentSpeciesName,
            speciesId: mon.currentSpeciesId,
            isShiny: mon.isShiny,
            status: effectiveStatus,
            failedSpeciesName: null,
            failedOutcome: null,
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
            ? formatFailedEncounterReason(
                areaSlot.failedEncounter.outcome,
                areaSlot.failedEncounter.speciesName,
                member.displayName,
              )
            : `${member.displayName} failed this encounter`;
        }
        memberSlots.push({
          memberId: member.memberId,
          displayName: member.displayName,
          attemptId: trackerEntry?.attemptId ?? null,
          pokemonId: null,
          displayNameMon: null,
          speciesName: null,
          speciesId: areaSlot.failedEncounter?.speciesId ?? null,
          isShiny: false,
          status: "failed",
          failedSpeciesName: areaSlot.failedEncounter?.speciesName ?? null,
          failedOutcome: areaSlot.failedEncounter?.outcome ?? null,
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
        speciesId: null,
        isShiny: false,
        status: "empty",
        failedSpeciesName: null,
        failedOutcome: null,
        isManualOverride: false,
        linkedDeathSourceMemberName: null,
        linkedDeathSourceMonName: null,
        linkedDeathEventId: null,
      });
    }

    const deathBreak = history.brokenGroupInfo.get(group.groupId);
    let status: SoulLinkGroupStatus;
    let brokenByMemberName: string | null = null;
    let brokenReason: string | null = null;

    if (group.statusOverride === "ignored") {
      status = "ignored";
    } else if (group.statusOverride === "broken") {
      status = "broken_failed";
      brokenReason = group.overrideReason ?? "Marked broken manually";
    } else if (anyUnsuppressedDead || deathBreak?.isDeath) {
      status = "linked_dead";
      brokenByMemberName = deathBreak?.byMemberName ?? null;
      brokenReason = deathBreak?.reason ?? "Linked Pokémon fainted";
    } else if (group.statusOverride === "active") {
      status =
        occupiedCount >= Math.max(2, history.activeMembers.length) ? "linked" : "waiting_partner";
    } else if (failedByMemberName) {
      status = "broken_failed";
      brokenByMemberName = failedByMemberName;
      brokenReason = failedReason;
    } else if (occupiedCount >= Math.max(2, history.activeMembers.length)) {
      status = "linked";
    } else {
      status = "waiting_partner";
    }

    // When a group is broken by a missed/failed partner encounter (or manual broken override),
    // any surviving Pokémon in that group cannot be used (`link_broken`). Only warn while in party!
    const resolvedSlots: SoulLinkGroupMemberSlot[] = [];
    for (const slot of memberSlots) {
      if (
        status !== "broken_failed" ||
        occupiedCount === 0 ||
        !slot.pokemonId ||
        slot.status !== "alive"
      ) {
        resolvedSlots.push(slot);
        continue;
      }
      const memberIdx = memberProjections.findIndex((m) => m.memberId === slot.memberId);
      const memberProj = memberIdx >= 0 ? memberProjections[memberIdx] : undefined;
      if (memberProj) {
        memberProjections[memberIdx] = {
          ...memberProj,
          pokemonEffectiveStatus: {
            ...memberProj.pokemonEffectiveStatus,
            [slot.pokemonId]: "link_broken",
          },
        };
        if (slot.memberId === history.localMemberId) {
          const localMon = memberProj.tracker?.pokemon.find((m) => m.pokemonId === slot.pokemonId);
          if (localMon?.location === "party") {
            warnings.push({
              code: "broken_slot_conflict",
              message: `${group.label}: ${brokenReason ?? "Link broken"}: ${slot.displayNameMon ?? "your Pokémon"} has no linked partner; box ${slot.displayNameMon ?? "it"} when safe.`,
              pokemonId: slot.pokemonId,
              groupId: group.groupId,
            });
          }
        }
      }
      resolvedSlots.push({ ...slot, status: "link_broken" });
    }

    groupViews.push({
      groupId: group.groupId,
      label: group.label,
      slotKey: group.slotKey,
      areaKey: group.areaKey,
      status,
      partyStatus: "none",
      statusOverride: group.statusOverride,
      overridden: group.statusOverride !== null || group.manualMembers.size > 0,
      overrideReason: group.overrideReason,
      members: resolvedSlots,
      brokenByMemberName,
      brokenReason,
    });
  }

  // Enrich the local member's live encounter hint if a partner already broke this route's link.
  const localProjIdx = memberProjections.findIndex((m) => m.isLocal);
  const localProj = localProjIdx >= 0 ? memberProjections[localProjIdx] : undefined;
  const localHint = localProj?.tracker?.liveEncounterHint;
  if (localProj?.tracker && localHint) {
    const slotGroupId = `slot:${localHint.areaKey}:${localHint.encounterKind}:0`;
    const slotGroup = groupViews.find((g) => g.groupId === slotGroupId);
    if (
      slotGroup &&
      (slotGroup.status === "broken_failed" || slotGroup.status === "linked_dead") &&
      localHint.slotStatus === "open"
    ) {
      memberProjections[localProjIdx] = {
        ...localProj,
        tracker: {
          ...localProj.tracker,
          liveEncounterHint: {
            ...localHint,
            linkBrokenReason:
              slotGroup.brokenReason ??
              (slotGroup.status === "linked_dead" ? "Linked Pokémon fainted" : "Link broken"),
          },
        },
      };
    }
  }

  // Primary-Type Party Clause (optional room rule, default OFF):
  // One primary type across the combined active parties of all room members.
  let primaryTypeCoveragePartial = false;
  if (history.resolvedRules.primaryTypeClause) {
    const byPrimaryType = new Map<
      number,
      {
        readonly typeName: string;
        readonly entries: { readonly monName: string; readonly memberName: string }[];
      }
    >();

    for (const member of history.activeMembers) {
      const boundAtt = history.boundAttemptByMember.get(member.memberId) ?? null;
      if (member.memberId === history.localMemberId) {
        const liveState = live.localLiveState;
        if (boundAtt && liveState && liveState.warning === null) {
          const localTrackedByInstance = new Map(
            (finalTrackers.get(member.memberId)?.view.pokemon ?? []).map((p) => [p.instanceKey, p]),
          );
          for (const mon of liveState.party) {
            if (mon.isEgg) continue;
            if (live.localDebugIgnoredInstanceKeys?.has(mon.instanceKey)) continue;
            if (localTrackedByInstance.get(mon.instanceKey)?.status === "ignored") continue;
            const resolved = resolvePrimaryType(
              mon.speciesId,
              mon.form,
              live.localSpeciesPrimaryTypes,
              live.localResolveFormPersonalIndex,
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

      const presence = live.presences?.get(member.memberId);
      if (
        !boundAtt ||
        !presence?.connected ||
        !presence.telemetry ||
        presence.telemetry.runNumber !== history.runNumber ||
        presence.telemetry.attemptId !== boundAtt
      ) {
        primaryTypeCoveragePartial = true;
        continue;
      }
      const remoteTrackedByInstance = new Map(
        (finalTrackers.get(member.memberId)?.view.pokemon ?? []).map((p) => [p.instanceKey, p]),
      );
      for (const mon of presence.telemetry.party) {
        if (mon.isEgg) continue;
        if (remoteTrackedByInstance.get(mon.instanceKey)?.status === "ignored") continue;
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

  const partyLinkEval = evaluatePartyLinkMismatches({
    history,
    live,
    finalTrackers,
    effectiveStatusByPokemonKey,
    groupViews,
  });
  warnings.push(...partyLinkEval.warnings);

  // Over-level-cap link warning: if any member has a linked party mon over the level cap, warn on the link.
  if (history.resolvedRules.levelCapRule.kind !== "none") {
    const groupById = new Map(groupViews.map((g) => [g.groupId, g]));
    for (const member of history.activeMembers) {
      const boundAtt = history.boundAttemptByMember.get(member.memberId) ?? null;
      const trackerEntry = finalTrackers.get(member.memberId);
      if (!boundAtt || !trackerEntry) continue;
      const partnerPresence =
        member.memberId === history.localMemberId ? null : live.presences?.get(member.memberId);
      const telemetry =
        member.memberId === history.localMemberId
          ? live.localTelemetry
          : partnerPresence?.connected
            ? partnerPresence.telemetry
            : null;
      const overCapKeys = telemetry?.overLevelCapInstanceKeys;
      if (
        !telemetry ||
        telemetry.runNumber !== history.runNumber ||
        telemetry.attemptId !== boundAtt ||
        !overCapKeys ||
        overCapKeys.length === 0
      ) {
        continue;
      }
      const overCapSet = new Set(overCapKeys);
      const trackedByInstance = new Map(trackerEntry.view.pokemon.map((m) => [m.instanceKey, m]));
      for (const pMon of telemetry.party) {
        if (!overCapSet.has(pMon.instanceKey)) continue;
        const tracked = trackedByInstance.get(pMon.instanceKey);
        if (!tracked || tracked.status === "ignored") continue;
        const refKey = pokemonRefKey(member.memberId, trackerEntry.attemptId, tracked.pokemonId);
        let groupId = history.finalGroupState.groupByPokemonKey.get(refKey) ?? null;
        if (
          !groupId &&
          !history.finalGroupState.explicitlyUnlinkedKeys.has(refKey) &&
          tracked.assignedSlot?.isAlternative &&
          tracked.assignedSlot.slotKind !== "shiny_standalone"
        ) {
          const candidateId = `slot:${tracked.assignedSlot.slotKey}`;
          const candidateGroup = groupById.get(candidateId);
          if (
            candidateGroup &&
            candidateGroup.status !== "ignored" &&
            candidateGroup.slotKey === tracked.assignedSlot.slotKey
          ) {
            groupId = candidateId;
          }
        }
        if (!groupId) continue;
        const group = groupById.get(groupId);
        if (!group || (group.status !== "linked" && group.status !== "waiting_partner")) continue;
        warnings.push({
          code: "level_cap_link_warning",
          message: `${group.label}: ${pMon.displayName} (${member.displayName}, Lv ${pMon.level}) exceeds the level cap; this link cannot be used in battle until the cap increases.`,
          pokemonId: tracked.pokemonId,
          groupId: group.groupId,
        });
      }
    }
  }

  // Max Legendaries / Mythicals per party warning across live room members.
  if (history.resolvedRules.maxLegendariesInParty !== null) {
    const maxLegi = history.resolvedRules.maxLegendariesInParty;
    for (const member of history.activeMembers) {
      const boundAtt = history.boundAttemptByMember.get(member.memberId) ?? null;
      if (!boundAtt) continue;
      let party:
        | readonly {
            readonly speciesId: number;
            readonly displayName: string;
            readonly isEgg: boolean;
            readonly instanceKey: string;
          }[]
        | null = null;
      if (member.memberId === history.localMemberId) {
        if (live.localLiveState && live.localLiveState.warning === null) {
          party = live.localLiveState.party;
        } else if (
          live.localTelemetry &&
          live.localTelemetry.runNumber === history.runNumber &&
          live.localTelemetry.attemptId === boundAtt
        ) {
          party = live.localTelemetry.party;
        }
      } else {
        const presence = live.presences?.get(member.memberId);
        if (
          presence?.connected &&
          presence.telemetry &&
          presence.telemetry.runNumber === history.runNumber &&
          presence.telemetry.attemptId === boundAtt
        ) {
          party = presence.telemetry.party;
        }
      }
      if (!party) continue;
      const trackerEntry = finalTrackers.get(member.memberId);
      const trackedByInstance = trackerEntry
        ? new Map(trackerEntry.view.pokemon.map((m) => [m.instanceKey, m]))
        : null;
      const legis = party.filter((p) => {
        if (p.isEgg) return false;
        if (
          member.memberId === history.localMemberId &&
          live.localDebugIgnoredInstanceKeys?.has(p.instanceKey)
        ) {
          return false;
        }
        const tracked = trackedByInstance?.get(p.instanceKey);
        if (tracked && tracked.status === "ignored") return false;
        return isLegendaryOrMythical(p.speciesId);
      });
      if (legis.length > maxLegi) {
        const names = legis.map((p) => p.displayName).join(", ");
        warnings.push({
          code: "legendary_limit_exceeded",
          message: `${member.displayName} has ${legis.length} Legendary/Mythical Pokémon in party (${names}); limit is ${maxLegi}.`,
        });
      }
    }
  }

  // Cross-member branched evolution collision warning (e.g. two players evolving Tyrogue into Hitmonlee).
  if (history.resolvedRules.dupesMode === "branch" && history.resolvedRules.sharedDupesClause) {
    const byBranch = new Map<
      number,
      {
        readonly memberId: string;
        readonly memberName: string;
        readonly monName: string;
        readonly speciesName: string;
      }[]
    >();
    for (const member of history.activeMembers) {
      const trackerEntry = finalTrackers.get(member.memberId);
      if (!trackerEntry) continue;
      for (const mon of trackerEntry.view.pokemon) {
        if (mon.status === "ignored") continue;
        const info = getEvolutionBranchInfo(mon.currentSpeciesId);
        if (!info.isBranched || info.isSharedBase || info.branchKey === null) continue;
        const list = byBranch.get(info.branchKey) ?? [];
        list.push({
          memberId: member.memberId,
          memberName: member.displayName,
          monName: mon.displayName,
          speciesName: mon.currentSpeciesName,
        });
        byBranch.set(info.branchKey, list);
      }
    }
    for (const entries of byBranch.values()) {
      const distinctMembers = new Set(entries.map((e) => e.memberId));
      if (distinctMembers.size < 2) continue;
      const summary = entries.map((e) => `${e.monName} (${e.memberName})`).join(" & ");
      const speciesName = entries[0]?.speciesName ?? "branch";
      warnings.push({
        code: "duplicate_branch_evolution",
        message: `Evolution branch collision (${speciesName}): ${summary}.`,
      });
    }
  }

  const finalMembers: SoulLinkMemberProjection[] = [];
  for (const member of memberProjections) {
    const mismatches = partyLinkEval.mismatchByMemberInstance.get(member.memberId);
    finalMembers.push(mismatches ? { ...member, partyMismatchByInstanceKey: mismatches } : member);
  }

  const sharedExcludedFamilyOwners: Record<number, readonly string[]> = {};
  for (const [rootId, owners] of history.sharedFamilyOwners.entries()) {
    sharedExcludedFamilyOwners[rootId] = owners;
  }

  return {
    roomCode: history.room.roomCode,
    roomName: history.room.name,
    runNumber: history.runNumber,
    rules: history.resolvedRules,
    appliedServerSeq: history.appliedServerSeq,
    localMemberId: history.localMemberId,
    members: finalMembers,
    groups: partyLinkEval.groupViews,
    sharedExcludedFamilyRootIds: [...history.sharedFamilyOwners.keys()].toSorted((a, b) => a - b),
    sharedExcludedFamilyOwners,
    activeDeathEventIds: history.activeDeathEventIds,
    warnings,
    primaryTypeCoveragePartial,
    partyLinkCoveragePartial: partyLinkEval.partyLinkCoveragePartial,
  };
}

export function projectSoulLinkState(input: ProjectSoulLinkInput): SoulLinkProjectedState {
  return projectSoulLinkWithLive(prepareSoulLinkHistory(input), input);
}
