import type {
  AttemptTrackerView,
  LiveGameState,
  LiveBattleState,
  SoulLinkRoomSnapshot,
} from "@lockin/domain";
import {
  deriveWildCatchVerdict,
  type LinkedPartySlotView,
  type LinkedPartnerMonView,
  type WildCatchVerdict,
} from "./linked-party.ts";
import { deriveBattleItemAllowance, projectBattleEnemies } from "./live-state-view.ts";
import type { ProjectedMapNode } from "./maps/types.ts";
import { formatGameName, formatPokemonDisplayName } from "./pokemon-display.ts";

export function projectPartyRows(
  room: SoulLinkRoomSnapshot | null,
  slots: readonly LinkedPartySlotView[],
) {
  if (!room || room.phase !== "active") return [];
  return room.projected.members
    .filter((member) => !member.isLocal && member.leftAtMs === null)
    .map((member) => {
      const tel = member.telemetry;
      const online = member.connected && room.connectionState === "connected";
      const current =
        online &&
        tel?.runNumber === room.projected.runNumber &&
        (member.boundAttemptId === null || tel.attemptId === member.boundAttemptId)
          ? tel
          : null;
      const rawLocation = current?.battle?.areaName ?? current?.areaName ?? null;
      return {
        id: member.memberId,
        name: member.displayName,
        location: online ? (rawLocation ? formatGameName(rawLocation) : undefined) : "Offline",
        inBattle: Boolean(current?.battle),
        badgeCount: current?.badgeCount,
        enemies: current?.battle?.enemies ?? [],
        links: slots.map((slot) => {
          const partner = slot.partners.find((p) => p.memberId === member.memberId);
          return partner && !current
            ? {
                ...partner,
                connected: online,
                hp: null,
                maxHp: null,
                statusConditions: [],
                overLevelCap: false,
              }
            : partner;
        }),
      };
    });
}

export function partnerMessage(partner: LinkedPartnerMonView) {
  switch (partner.status) {
    case "failed":
      return "Missed";
    case "link_broken":
      return "Link broken";
    case "linked_dead":
      return "Retired";
    case "linked_dead_grace":
      return "Retire later";
    case "dead":
      return "Fainted";
    case "ignored":
      return "Ignored";
    case "empty":
      return null;
    case "alive":
      break;
  }
  if (partner.hp === 0) return "Fainted";
  if (partner.mismatchReason) return "Check link";
  return partner.overLevelCap ? "Over cap" : null;
}

export function partyJournalTab(slot: LinkedPartySlotView) {
  return slot.deathState === "dead" ||
    slot.deathState === "linked_dead" ||
    slot.deathState === "link_broken"
    ? "graveyard"
    : "roster";
}

function deathMessage(slot: LinkedPartySlotView) {
  const name = formatPokemonDisplayName(slot.mon.displayName, slot.mon.speciesName);
  switch (slot.deathState) {
    case "retire_after_battle":
      return `Retire ${name} after battle`;
    case "linked_dead":
      return `${name} is linked to a fallen Pokémon`;
    case "link_broken":
      return `${name}’s link is broken`;
    case "dead":
      return `Remove ${name} from the party`;
    case "fainted":
      return `${name} fainted`;
    case null:
      break;
  }
  return null;
}
export function partyMessage(slot: LinkedPartySlotView) {
  const death = deathMessage(slot);
  const messages = [
    death && slot.linkedDeathReason ? `${death} (${slot.linkedDeathReason})` : death,
    slot.mismatchReason,
    slot.primaryTypeConflict,
    slot.capViolation?.reason,
  ].filter(Boolean);
  return [...new Set(messages)].join("\n") || null;
}

type AreaSummary = { label: string; variant: "open" | "caught" | "blocked" | null };

export function areaSummary(
  state: Pick<LiveGameState, "scene" | "location">,
  tracker: Pick<
    AttemptTrackerView,
    "challengeStarted" | "areaSlots" | "currentAreaKey" | "pokemon"
  > | null,
  node: ProjectedMapNode | undefined,
): AreaSummary | null {
  if (state.scene === "booting" || state.scene === "title") return null;
  if (!tracker) return null;
  if (!tracker.challengeStarted) return { label: "Challenge hasn’t started", variant: null };
  if (!state.location?.settled) return null;
  const slot = tracker.areaSlots.find(
    (s) =>
      s.areaKey === tracker.currentAreaKey &&
      (s.encounterKind === "wild" || s.encounterKind === "safari"),
  );
  if (slot?.status === "ignored") return { label: "Encounter ignored", variant: null };
  const status = slot?.status ?? node?.encounterStatus;
  const link = node?.soulLinkPair?.status;
  if (link === "broken_failed") return { label: "Link broken", variant: "blocked" };
  if (status === "caught") {
    const caughtMon = tracker.pokemon.find((p) => p.pokemonId === slot?.primaryPokemonId);
    const name = caughtMon
      ? formatPokemonDisplayName(caughtMon.displayName, caughtMon.currentSpeciesName)
      : node?.caughtPokemon
        ? formatPokemonDisplayName(node.caughtPokemon.displayName, node.caughtPokemon.speciesName)
        : undefined;
    const label = name ? `Caught ${name}` : "Encounter caught";
    return { label: link === "linked_dead" ? `${label} (link retired)` : label, variant: "caught" };
  }
  if (link === "linked_dead") return { label: "Link retired", variant: "blocked" };
  if (status === "failed") return { label: "Encounter missed", variant: "blocked" };
  if (node?.hasUnresolved || status === "unresolved")
    return { label: "Check encounter in Journal", variant: null };
  if (status === "open")
    return {
      label: slot?.encounterKind === "safari" ? "Safari encounter open" : "Wild encounter open",
      variant: "open",
    };
  return null;
}

function verdictLabel(verdict: WildCatchVerdict, hint: AttemptTrackerView["liveEncounterHint"]) {
  if (verdict.ball === "dupes" && hint)
    return hint.maxAttempts !== null && hint.attemptsUsed >= hint.maxAttempts
      ? "Duplicate on final encounter"
      : "Reroll available";
  return verdict.label === "Catchable" ? "Eligible catch" : verdict.label;
}

export function projectBattle(
  battle: LiveBattleState,
  tracker: AttemptTrackerView | null,
  room: SoulLinkRoomSnapshot | null,
  hideUnseenTrainerPokemon: boolean,
) {
  const encounterHint = tracker?.liveEncounterHint ?? null;
  const activeRules = tracker?.activeRules;
  const wild = ["wild", "safari", "static", "roaming"].includes(battle.kind);
  const team = projectBattleEnemies({
    battle,
    encounterHint,
    activeRules,
    hideUnseenTrainerPokemon,
  });
  const active = team.flatMap((entry) => {
    if (entry.kind === "unseen" || (!wild && !entry.isActive)) return [];
    const enemy = entry.enemy;
    const verdict = wild
      ? deriveWildCatchVerdict({
          battle,
          encounterHint: encounterHint?.enemies.some(
            (hint) => hint.slot === enemy.slot && hint.speciesId === enemy.speciesId,
          )
            ? encounterHint
            : null,
          enemySlot: enemy.slot,
          activeRules,
          tracker,
          room,
        })
      : null;
    return [
      {
        enemy,
        verdict: verdict ? { ...verdict, label: verdictLabel(verdict, encounterHint) } : null,
      },
    ];
  });
  const kind = {
    wild: "Wild encounter",
    safari: "Safari",
    contest: "Bug-Catching Contest",
    static: "Static encounter",
    roaming: "Roaming encounter",
    trainer: "Trainer battle",
    tutorial: "Tutorial",
    unsupported: "Special battle",
    unknown: "Battle",
  }[battle.kind];
  return {
    active,
    team: wild ? [] : team,
    title: battle.isPartner
      ? "Partner battle"
      : battle.isDouble
        ? wild
          ? "Wild pair"
          : "Double battle"
        : kind,
    allowance: activeRules ? deriveBattleItemAllowance(battle, activeRules) : null,
  };
}
