import {
  MEMORY_PROFILE_META,
  type DecodedPartyPokemon,
  type GameId,
  type LevelCapMilestoneChoice,
  type LiveBattleState,
  type LiveEncounterHint,
  type LiveGameState,
  type LiveLevelCapView,
  type RunRules,
  type SessionCapabilities,
} from "@lockin/domain";

export interface SessionUtilityMenuVisibility {
  readonly showUtilitiesSection: boolean;
  readonly showSteadyRepel: boolean;
  readonly showBagEditor: boolean;
  readonly showPokemonEditor: boolean;
}

export function selectSessionUtilityMenu(
  capabilities: SessionCapabilities | null | undefined,
): SessionUtilityMenuVisibility {
  const showSteadyRepel = Boolean(capabilities?.steadyRepel);
  const showBagEditor = Boolean(capabilities?.bagEditor);
  const showPokemonEditor = Boolean(capabilities?.pokemonEditor);
  return {
    showUtilitiesSection: showSteadyRepel || showBagEditor || showPokemonEditor,
    showSteadyRepel,
    showBagEditor,
    showPokemonEditor,
  };
}

export function resolveLiveGameId(
  gameId: GameId | null | undefined,
  profile: LiveGameState["profile"] | null | undefined,
): GameId | null {
  if (gameId) return gameId;
  return profile ? MEMORY_PROFILE_META[profile].gameId : null;
}

export interface BattleItemAllowanceView {
  readonly label: string;
  readonly title: string;
  readonly tone: "neutral" | "positive" | "danger";
}

export function deriveBattleItemAllowance(
  battle: LiveBattleState,
  activeRules: RunRules | null | undefined,
): BattleItemAllowanceView | null {
  if (battle.kind !== "trainer") return null;
  const mode = activeRules?.inBattleItems ?? "mirror_opponent";
  if (mode === "unlimited") return null;

  const trainerUsed = battle.trainerItemsUsed;
  const playerUsed = battle.playerItemsUsed;

  if (mode === "none") {
    if (playerUsed === undefined) {
      return {
        label: "No items allowed",
        title: "In-battle items banned (item usage tracking unavailable for this game)",
        tone: "neutral",
      };
    }
    const violated = playerUsed > 0;
    return {
      label: violated
        ? `${playerUsed} banned ${playerUsed === 1 ? "item" : "items"} used`
        : "No items allowed",
      title: `In-battle items banned, you used ${playerUsed}`,
      tone: violated ? "danger" : "neutral",
    };
  }

  if (trainerUsed === undefined || playerUsed === undefined) {
    return {
      label: "Track items manually",
      title: "Match opponent's in-battle items (automatic counting unavailable for this game)",
      tone: "neutral",
    };
  }

  const remaining = trainerUsed - playerUsed;
  return {
    label:
      remaining < 0
        ? `${-remaining} over item limit`
        : `${remaining} ${remaining === 1 ? "item" : "items"} available`,
    title: `Trainer used ${trainerUsed}, you used ${playerUsed}`,
    tone: remaining > 0 ? "positive" : remaining < 0 ? "danger" : "neutral",
  };
}

export type BattleEnemyBadgeTone = "shiny" | "duplicate" | "new";

export interface BattleEnemyBadge {
  readonly label: string;
  readonly tone: BattleEnemyBadgeTone;
}

export type ProjectedBattleEnemy =
  | { readonly kind: "unseen"; readonly slot: number }
  | {
      readonly kind: "visible";
      readonly enemy: DecodedPartyPokemon;
      readonly isActive: boolean;
      readonly badge: BattleEnemyBadge | null;
    };

export function projectBattleEnemies(params: {
  readonly battle: LiveBattleState;
  readonly encounterHint: LiveEncounterHint | null | undefined;
  readonly activeRules: RunRules | null | undefined;
  readonly hideUnseenTrainerPokemon: boolean;
}): readonly ProjectedBattleEnemy[] {
  const { battle, encounterHint, activeRules, hideUnseenTrainerPokemon } = params;
  const shinyClause = activeRules?.shinyClause ?? "joker";

  return battle.enemies.map((enemy): ProjectedBattleEnemy => {
    const isActive = battle.activeEnemyIndices.includes(enemy.slot);
    const isSeen = isActive || battle.seenEnemyIndices.includes(enemy.slot);

    if (hideUnseenTrainerPokemon && battle.kind === "trainer" && !isSeen) {
      return { kind: "unseen", slot: enemy.slot };
    }

    const enemyHint = encounterHint?.enemies.find((e) => e.slot === enemy.slot);
    let badge: BattleEnemyBadge | null = null;
    if (encounterHint && enemyHint) {
      if (enemyHint.isShiny && shinyClause !== "off") {
        badge = {
          label: shinyClause === "joker" ? "Shiny Joker" : "Shiny exception",
          tone: "shiny",
        };
      } else if (enemyHint.isDuplicateFamily) {
        badge = { label: "Duplicate family", tone: "duplicate" };
      } else if (
        encounterHint.challengeStarted &&
        encounterHint.slotStatus === "open" &&
        !encounterHint.linkBrokenReason
      ) {
        badge = { label: "New family", tone: "new" };
      }
    }

    return { kind: "visible", enemy, isActive, badge };
  });
}

export function findNextSkippableMilestone(
  levelCap: Pick<LiveLevelCapView, "milestoneId" | "milestones"> | null | undefined,
): LevelCapMilestoneChoice | null {
  if (!levelCap?.milestoneId) return null;
  const currentIdx = levelCap.milestones.findIndex((m) => m.id === levelCap.milestoneId);
  if (currentIdx < 0) return null;
  return levelCap.milestones.slice(currentIdx + 1).find((m) => !m.defeated && !m.optional) ?? null;
}
