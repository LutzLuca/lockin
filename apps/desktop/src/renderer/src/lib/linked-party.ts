import type {
  AreaSlotView,
  AttemptTrackerView,
  DecodedPartyPokemon,
  LevelCapViolation,
  LiveBattleState,
  LiveEncounterEnemyHint,
  LiveEncounterHint,
  LiveLevelCapView,
  PokemonStatusCondition,
  PresencePartyMon,
  RunRules,
  SoulLinkGroupMemberSlot,
  SoulLinkGroupView,
  SoulLinkMemberProjection,
  SoulLinkRoomSnapshot,
  TrackedPokemonView,
} from "@lockin/domain";
import type { PokeBallGlyphVariant } from "../components/pokeball-glyph.tsx";
import { projectBadgeProgress } from "./badges.ts";
import { formatGameName } from "./pokemon-display.ts";

export interface LinkedPartnerMonView {
  readonly memberId: string;
  readonly memberName: string;
  readonly connected: boolean;
  readonly pokemonId: string | null;
  readonly speciesId: number | null;
  readonly speciesName: string | null;
  readonly displayName: string | null;
  readonly isShiny: boolean;
  readonly isEgg: boolean;
  readonly level: number | null;
  readonly hp: number | null;
  readonly maxHp: number | null;
  readonly statusConditions: readonly PokemonStatusCondition[];
  readonly primaryTypeName: string | null;
  readonly inParty: boolean;
  readonly status: SoulLinkGroupMemberSlot["status"];
  readonly failedSpeciesName: string | null;
  readonly overLevelCap: boolean;
  readonly mismatchReason: string | null;
}

export type PartyDeathState =
  | "dead"
  | "linked_dead"
  | "retire_after_battle"
  | "link_broken"
  | "fainted"
  | null;

export interface LinkedPartySlotView {
  readonly mon: DecodedPartyPokemon;
  readonly isActiveInBattle: boolean;
  readonly trackedMon: TrackedPokemonView | null;
  readonly areaLabel: string | null;
  readonly capViolation: LevelCapViolation | null;
  readonly deathState: PartyDeathState;
  readonly linkedDeathReason: string | null;
  readonly mismatchReason: string | null;
  readonly primaryTypeConflict: string | null;
  readonly linkGroup: SoulLinkGroupView | null;
  readonly partners: readonly LinkedPartnerMonView[];
  readonly isSoulLink: boolean;
}

export interface LinkedPartyRoomInput {
  readonly phase: SoulLinkRoomSnapshot["phase"];
  readonly projected: Pick<
    SoulLinkRoomSnapshot["projected"],
    "localMemberId" | "groups" | "members" | "warnings" | "sharedExcludedFamilyOwners"
  > & { readonly runNumber?: number };
}

function resolvePartnerLiveMon(
  member: SoulLinkMemberProjection | undefined,
  slot: SoulLinkGroupMemberSlot,
  runNumber: number | undefined,
): {
  readonly livePartyMon: PresencePartyMon | null;
  readonly trackedMon: TrackedPokemonView | null;
} {
  if (!member || !slot.pokemonId) {
    return { livePartyMon: null, trackedMon: null };
  }
  const trackedMon = member.tracker?.pokemon.find((p) => p.pokemonId === slot.pokemonId) ?? null;
  if (
    !member.connected ||
    !member.telemetry ||
    (runNumber !== undefined && member.telemetry.runNumber !== runNumber) ||
    (member.boundAttemptId !== null && member.telemetry.attemptId !== member.boundAttemptId)
  )
    return { livePartyMon: null, trackedMon };
  let livePartyMon: PresencePartyMon | null = null;
  if (trackedMon) {
    livePartyMon =
      member.telemetry.party.find((p) => p.instanceKey === trackedMon.instanceKey) ?? null;
  }
  if (!trackedMon && slot.speciesId !== null && slot.displayNameMon) {
    livePartyMon =
      member.telemetry.party.find(
        (p) => p.speciesId === slot.speciesId && p.displayName === slot.displayNameMon,
      ) ?? null;
  }
  return { livePartyMon, trackedMon };
}

export function projectLinkedParty(params: {
  readonly party: readonly DecodedPartyPokemon[];
  readonly tracker: Pick<AttemptTrackerView, "pokemon"> | null | undefined;
  readonly room: LinkedPartyRoomInput | null | undefined;
  readonly activePartySlots: ReadonlySet<number>;
  readonly levelCap: LiveLevelCapView | null | undefined;
  readonly deadInstanceKeys?: ReadonlySet<string> | undefined;
  readonly linkedDeadLabelsByInstance?:
    | ReadonlyMap<string, "LINKED DEAD" | "RETIRE AFTER BATTLE" | "LINK BROKEN">
    | undefined;
  readonly partyMismatchesByInstance?: ReadonlyMap<string, string> | undefined;
}): readonly LinkedPartySlotView[] {
  const {
    party,
    tracker,
    room,
    activePartySlots,
    levelCap,
    deadInstanceKeys,
    linkedDeadLabelsByInstance,
    partyMismatchesByInstance,
  } = params;

  const isSoulLink = Boolean(room && room.phase === "active");
  const violationByInstance = new Map((levelCap?.violations ?? []).map((v) => [v.instanceKey, v]));

  const trackedByInstance = new Map<string, TrackedPokemonView>();
  for (const t of tracker?.pokemon ?? []) {
    trackedByInstance.set(t.instanceKey, t);
  }

  const membersById = new Map<string, SoulLinkMemberProjection>();
  const localMemberId = room?.projected.localMemberId ?? null;
  for (const m of room?.projected.members ?? []) {
    membersById.set(m.memberId, m);
  }
  const localMemberProjection = localMemberId ? membersById.get(localMemberId) : undefined;

  const groupByLocalPokemonId = new Map<string, SoulLinkGroupView>();
  if (room && localMemberId) {
    for (const g of room.projected.groups) {
      for (const slot of g.members) {
        if (slot.memberId === localMemberId && slot.pokemonId) {
          groupByLocalPokemonId.set(slot.pokemonId, g);
        }
      }
    }
  }

  const primaryTypeConflictByPokemonId = new Map<string, string>();
  for (const w of room?.projected.warnings ?? []) {
    if (w.code === "primary_type_conflict" && w.pokemonId) {
      primaryTypeConflictByPokemonId.set(w.pokemonId, w.message);
    }
  }

  return party.map((mon, idx): LinkedPartySlotView => {
    const trackedMon = trackedByInstance.get(mon.instanceKey) ?? null;
    const linkGroup = trackedMon ? (groupByLocalPokemonId.get(trackedMon.pokemonId) ?? null) : null;

    const markedDead = deadInstanceKeys?.has(mon.instanceKey) ?? false;
    const linkedDeadLabel = linkedDeadLabelsByInstance?.get(mon.instanceKey) ?? null;
    const fainted = !mon.isEgg && mon.hp === 0;

    let deathState: PartyDeathState = null;
    if (markedDead) {
      deathState = "dead";
    } else if (linkedDeadLabel === "LINKED DEAD") {
      deathState = "linked_dead";
    } else if (linkedDeadLabel === "LINK BROKEN") {
      deathState = "link_broken";
    } else if (linkedDeadLabel === "RETIRE AFTER BATTLE") {
      deathState = "retire_after_battle";
    } else if (fainted) {
      deathState = "fainted";
    }

    let linkedDeathReason: string | null = null;
    if (trackedMon && localMemberProjection) {
      const detail = localMemberProjection.linkedDeathDetails[trackedMon.pokemonId];
      if (detail) {
        linkedDeathReason = `${detail.sourceMemberName}'s ${detail.sourcePokemonName} fainted`;
      }
    }
    if (!linkedDeathReason && linkGroup?.brokenReason && deathState === "link_broken") {
      linkedDeathReason = linkGroup.brokenReason;
    }

    const partners: LinkedPartnerMonView[] = [];
    if (isSoulLink && linkGroup) {
      for (const slot of linkGroup.members) {
        if (slot.memberId === localMemberId) continue;
        const member = membersById.get(slot.memberId);
        if (member?.leftAtMs !== null && member?.leftAtMs !== undefined && !slot.pokemonId) {
          continue;
        }
        const { livePartyMon, trackedMon: partnerTracked } = resolvePartnerLiveMon(
          member,
          slot,
          room?.projected.runNumber,
        );
        const overLevelCap = Boolean(
          livePartyMon &&
          member?.telemetry?.overLevelCapInstanceKeys.includes(livePartyMon.instanceKey),
        );
        const partnerMismatch = livePartyMon
          ? (member?.partyMismatchByInstanceKey?.[livePartyMon.instanceKey] ?? null)
          : null;

        partners.push({
          memberId: slot.memberId,
          memberName: slot.displayName,
          connected: member?.connected ?? false,
          pokemonId: slot.pokemonId,
          speciesId: livePartyMon?.speciesId ?? partnerTracked?.currentSpeciesId ?? slot.speciesId,
          speciesName:
            livePartyMon?.speciesName ?? partnerTracked?.currentSpeciesName ?? slot.speciesName,
          displayName:
            livePartyMon?.displayName ?? partnerTracked?.displayName ?? slot.displayNameMon,
          isShiny: livePartyMon?.isShiny ?? slot.isShiny,
          isEgg: livePartyMon?.isEgg ?? partnerTracked?.isEgg ?? false,
          level: livePartyMon?.level ?? partnerTracked?.level ?? null,
          hp: livePartyMon?.hp ?? null,
          maxHp: livePartyMon?.maxHp ?? null,
          statusConditions: livePartyMon?.statusConditions ?? [],
          primaryTypeName: livePartyMon?.primaryTypeName ?? null,
          inParty: Boolean(livePartyMon) || slot.inParty === true,
          status: slot.status,
          failedSpeciesName: slot.failedSpeciesName,
          overLevelCap,
          mismatchReason: partnerMismatch,
        });
      }
    }

    const areaLabel =
      linkGroup?.label ??
      trackedMon?.assignedSlot?.areaName ??
      (trackedMon?.assignedSlot?.slotKind === "starter"
        ? "Starter"
        : (trackedMon?.areaName ?? null));

    return {
      mon,
      isActiveInBattle: activePartySlots.has(idx),
      trackedMon,
      areaLabel,
      capViolation: violationByInstance.get(mon.instanceKey) ?? null,
      deathState,
      linkedDeathReason,
      mismatchReason: partyMismatchesByInstance?.get(mon.instanceKey) ?? null,
      primaryTypeConflict: trackedMon
        ? (primaryTypeConflictByPokemonId.get(trackedMon.pokemonId) ?? null)
        : null,
      linkGroup,
      partners,
      isSoulLink,
    };
  });
}

export interface FormattedLevelCap {
  readonly primaryText: string;
  readonly aceCap: number | null;
  readonly restCap: number | null;
  readonly hasSplit: boolean;
}

export function formatLevelCapDisplay(
  levelCap: Pick<LiveLevelCapView, "capLevel" | "rule"> | null | undefined,
): FormattedLevelCap | null {
  if (!levelCap || levelCap.rule.kind === "none" || levelCap.capLevel === null) {
    return null;
  }
  const { aceCap, restCap } = projectBadgeProgress({
    gameId: null,
    badgeMask: null,
    levelCap,
  });
  if (aceCap === null) return null;
  const hasSplit = restCap !== null && restCap !== aceCap;
  return {
    primaryText: hasSplit ? `${aceCap}/${restCap}` : `${aceCap}`,
    aceCap,
    restCap,
    hasSplit,
  };
}

export function resolveDuplicateFamilyReason(params: {
  readonly enemy: LiveEncounterEnemyHint;
  readonly tracker: Pick<AttemptTrackerView, "pokemon"> | null | undefined;
  readonly room: LinkedPartyRoomInput | null | undefined;
}): string | null {
  const { enemy, tracker, room } = params;
  if (!enemy.isDuplicateFamily) return null;

  if (room) {
    const owners = room.projected.sharedExcludedFamilyOwners[enemy.familyRootId];
    if (owners && owners.length > 0) {
      const details: string[] = [];
      for (const ownerName of owners) {
        const member = room.projected.members.find((m) => m.displayName === ownerName);
        const matchedMon = member?.tracker?.pokemon.find(
          (p) => p.familyRootId === enemy.familyRootId && p.status !== "ignored",
        );
        if (matchedMon) {
          details.push(
            `${member?.isLocal ? "You" : ownerName}: ${formatGameName(matchedMon.currentSpeciesName)}`,
          );
        } else {
          details.push(member?.isLocal ? "You" : ownerName);
        }
      }
      if (details.length > 0) {
        return details.slice(0, 2).join(", ");
      }
    }
  }

  const localMatch = tracker?.pokemon.find(
    (p) => p.familyRootId === enemy.familyRootId && p.status !== "ignored",
  );
  if (localMatch) {
    return formatGameName(localMatch.currentSpeciesName);
  }
  return "Duplicate family";
}

export interface WildCatchVerdict {
  readonly ball: PokeBallGlyphVariant;
  readonly label: string;
  readonly detail: string | null;
  readonly tone: "ok" | "shiny" | "warn" | "danger" | "muted";
  readonly attemptsText: string | null;
}

function findMatchingAreaSlot(
  battle: Pick<LiveBattleState, "kind" | "locationName">,
  tracker: Pick<AttemptTrackerView, "areaSlots" | "currentAreaKey"> | null | undefined,
): AreaSlotView | null {
  if (!tracker) return null;
  const targetKind =
    battle.kind === "safari"
      ? "safari"
      : battle.kind === "roaming"
        ? "roaming"
        : battle.kind === "static"
          ? "static"
          : "wild";
  if (tracker.currentAreaKey) {
    const byKey = tracker.areaSlots.find(
      (s) => s.areaKey === tracker.currentAreaKey && s.encounterKind === targetKind,
    );
    if (byKey) return byKey;
  }
  const normalizedName = battle.locationName.trim().toLowerCase();
  if (!normalizedName) return null;
  return (
    tracker.areaSlots.find(
      (s) => s.areaName.trim().toLowerCase() === normalizedName && s.encounterKind === targetKind,
    ) ?? null
  );
}

export function deriveWildCatchVerdict(params: {
  readonly battle: Pick<LiveBattleState, "kind" | "outcome" | "locationName">;
  readonly encounterHint: LiveEncounterHint | null | undefined;
  readonly enemySlot?: number | undefined;
  readonly activeRules: RunRules | null | undefined;
  readonly tracker:
    | Pick<AttemptTrackerView, "pokemon" | "areaSlots" | "currentAreaKey" | "challengeStarted">
    | null
    | undefined;
  readonly room: LinkedPartyRoomInput | null | undefined;
}): WildCatchVerdict {
  const { battle, encounterHint, enemySlot, activeRules, tracker, room } = params;
  const shinyClause = activeRules?.shinyClause ?? "joker";

  if (encounterHint) {
    const targetedEnemy =
      enemySlot !== undefined
        ? (encounterHint.enemies.find((e) => e.slot === enemySlot) ?? null)
        : null;
    const isThisEnemyShiny = targetedEnemy
      ? targetedEnemy.isShiny
      : encounterHint.enemies.length === 1 && Boolean(encounterHint.enemies[0]?.isShiny);

    const attemptsText =
      !encounterHint.exemptFromDupes && encounterHint.maxAttempts !== null
        ? `Attempt ${encounterHint.attemptsUsed}/${encounterHint.maxAttempts}`
        : null;

    if (isThisEnemyShiny && shinyClause !== "off") {
      return {
        ball: "shiny",
        label: shinyClause === "joker" ? "Shiny Joker" : "Shiny Clause",
        detail: null,
        tone: "shiny",
        attemptsText: null,
      };
    }

    if (!encounterHint.challengeStarted) {
      return {
        ball: "open",
        label: "Pre-challenge",
        detail: "Before Poké Balls",
        tone: "muted",
        attemptsText: null,
      };
    }

    if (encounterHint.linkBrokenReason) {
      return {
        ball: "blocked",
        label: "Link broken",
        detail: encounterHint.linkBrokenReason,
        tone: "danger",
        attemptsText: null,
      };
    }

    if (encounterHint.slotStatus !== "open") {
      return {
        ball: "blocked",
        label:
          encounterHint.slotStatus === "caught"
            ? "Area caught"
            : encounterHint.slotStatus === "failed"
              ? "Area failed"
              : "Area ignored",
        detail: null,
        tone: encounterHint.slotStatus === "failed" ? "danger" : "muted",
        attemptsText: null,
      };
    }

    const dupeCandidate = targetedEnemy
      ? targetedEnemy.isDuplicateFamily
        ? targetedEnemy
        : null
      : encounterHint.enemies.length > 0 && encounterHint.enemies.every((e) => e.isDuplicateFamily)
        ? (encounterHint.enemies[0] ?? null)
        : null;

    if (dupeCandidate && !encounterHint.exemptFromDupes) {
      const owner = resolveDuplicateFamilyReason({ enemy: dupeCandidate, tracker, room });
      const capHit =
        encounterHint.maxAttempts !== null &&
        encounterHint.attemptsUsed >= encounterHint.maxAttempts;
      return {
        ball: "dupes",
        label: "Dupes",
        detail: owner,
        tone: capHit ? "danger" : "warn",
        attemptsText,
      };
    }

    return {
      ball: "catchable",
      label: encounterHint.exemptFromDupes ? "Exempt" : "Catchable",
      detail: null,
      tone: "ok",
      attemptsText,
    };
  }

  // Fallback when encounterHint clears (e.g. post-flee / battle fadeout): consult areaSlots so
  // failed or already-caught routes never flash a false catchable Poké Ball, and never claim
  // "Area open" when tracker data is absent.
  const matchedSlot = findMatchingAreaSlot(battle, tracker);
  if (matchedSlot && matchedSlot.status !== "open") {
    return {
      ball: "blocked",
      label:
        matchedSlot.status === "caught"
          ? "Area caught"
          : matchedSlot.status === "failed"
            ? "Area failed"
            : "Area ignored",
      detail: null,
      tone: matchedSlot.status === "failed" ? "danger" : "muted",
      attemptsText: null,
    };
  }

  if (tracker && !tracker.challengeStarted) {
    return {
      ball: "open",
      label: "Pre-challenge",
      detail: null,
      tone: "muted",
      attemptsText: null,
    };
  }

  if (!tracker) {
    return {
      ball: "open",
      label:
        battle.outcome === "captured"
          ? "Caught"
          : battle.outcome === "fled" || battle.outcome === "enemy_fled"
            ? "Fled"
            : "Wild",
      detail: null,
      tone: "muted",
      attemptsText: null,
    };
  }

  return {
    ball: battle.outcome === "in_progress" ? "open" : "blocked",
    label:
      battle.outcome === "captured"
        ? "Caught"
        : battle.outcome === "fled" || battle.outcome === "enemy_fled"
          ? "Fled"
          : "Area open",
    detail: null,
    tone: "muted",
    attemptsText: null,
  };
}
