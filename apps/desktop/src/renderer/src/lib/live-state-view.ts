import type {
  DecodedPartyPokemon,
  GameId,
  LevelCapMilestoneChoice,
  LiveBattleState,
  LiveEncounterHint,
  LiveGameState,
  LiveLevelCapView,
  RunRules,
} from "@lockin/domain";

const PROFILE_GAME_IDS = {
  cpud_rev0: "platinum",
  bprd_rev0: "firered",
} as const satisfies Record<LiveGameState["profile"], GameId>;

export function resolveLiveGameId(
  gameId: GameId | null | undefined,
  profile: LiveGameState["profile"] | null | undefined,
): GameId | null {
  if (gameId) return gameId;
  return profile ? PROFILE_GAME_IDS[profile] : null;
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

  const trainerUsed = battle.trainerItemsUsed ?? 0;
  const playerUsed = battle.playerItemsUsed ?? 0;

  if (mode === "none") {
    const violated = playerUsed > 0;
    return {
      label: violated ? `Battle Items Used: ${playerUsed} (Banned)` : "Battle Items: None",
      title: `In-battle items banned, you used ${playerUsed}`,
      tone: violated ? "danger" : "neutral",
    };
  }

  const remaining = trainerUsed - playerUsed;
  return {
    label: `Usable Items: ${remaining > 0 ? `+${remaining}` : remaining}`,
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
    const isSeen = isActive || (battle.seenEnemyIndices?.includes(enemy.slot) ?? false);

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
