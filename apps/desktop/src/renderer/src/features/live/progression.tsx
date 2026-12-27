import { LevelCapPopover } from "./level-cap-popover.tsx";
import type { LevelCapOverride, AttemptTrackerView, GameId, LiveTrainerInfo } from "@lockin/domain";
import { Minus, Plus, RotateCcw } from "lucide-react";
import { BadgeSprite } from "../../components/badge-sprite.tsx";
import { TrainerSprite } from "../../components/trainer-sprite.tsx";
import { Button } from "../../components/ui/button.tsx";
import { cn } from "../../components/ui/cn.ts";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../components/ui/tooltip.tsx";
import { projectBadgeProgress } from "../../lib/badges.ts";

export function Progression({
  trainer,
  tracker,
  gameId,
  busy,
  onSetLevelCapOverride,
  onSetE4ItemsUsed,
}: {
  readonly trainer: LiveTrainerInfo | null;
  readonly tracker: AttemptTrackerView | null;
  readonly gameId: GameId | null;
  readonly busy: boolean;
  readonly onSetLevelCapOverride: (override: LevelCapOverride | null) => Promise<void>;
  readonly onSetE4ItemsUsed: (count: number) => Promise<void>;
}) {
  const levelCap = tracker?.levelCap;
  const badgeProgress = projectBadgeProgress({
    gameId,
    badgeMask: trainer?.badges ?? null,
    bossProgressMask: trainer?.bossProgressMask ?? null,
    levelCap: levelCap ?? null,
  });
  const e4ItemCap = tracker?.activeRules.eliteFourOutOfBattleItemCap ?? null;
  const e4ItemsUsed = tracker?.e4ItemsUsed ?? 0;
  if (!trainer && !levelCap && e4ItemsUsed === 0) return null;
  return (
    <div className="flex min-h-14 items-center justify-between gap-3 text-[15px]">
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
        {levelCap?.milestoneLabel && levelCap.milestoneKind && (
          <>
            <span className="whitespace-nowrap text-fg-muted">
              {levelCap.source === "override" ? "Selected" : "Up next"}
            </span>
            <span className="font-medium">{levelCap.milestoneLabel}</span>
          </>
        )}
        {levelCap?.allMilestonesCleared && <span>All milestones cleared</span>}
        {levelCap && (
          <LevelCapPopover
            levelCap={levelCap}
            busy={busy}
            onSetLevelCapOverride={onSetLevelCapOverride}
          />
        )}
      </div>
      {e4ItemCap !== null && (tracker?.e4GauntletActive || e4ItemsUsed > 0) && (
        <div
          className={cn(
            "flex items-center gap-1 px-2 py-0.5 text-sm tabular-nums",
            e4ItemsUsed > e4ItemCap ? "border-danger-border text-danger-fg" : "text-fg-muted",
          )}
          title="Elite Four between-battle healing items used"
        >
          <span>
            Items {e4ItemsUsed}/{e4ItemCap}
          </span>
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label="Remove healing item"
            disabled={busy || e4ItemsUsed <= 0}
            onClick={() => void onSetE4ItemsUsed(Math.max(0, e4ItemsUsed - 1))}
          >
            <Minus className="h-3 w-3" />
          </Button>
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label="Add healing item"
            disabled={busy || e4ItemsUsed >= 999}
            onClick={() => void onSetE4ItemsUsed(e4ItemsUsed + 1)}
          >
            <Plus className="h-3 w-3" />
          </Button>
          {e4ItemsUsed > 0 && (
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label="Reset healing items"
              disabled={busy}
              onClick={() => void onSetE4ItemsUsed(0)}
            >
              <RotateCcw className="h-3 w-3" />
            </Button>
          )}
        </div>
      )}

      {trainer &&
        (badgeProgress.stage === "league" && badgeProgress.league.length > 0 ? (
          <div
            aria-label={`Pokémon League ${badgeProgress.league.filter((t) => t.status === "earned").length} of ${badgeProgress.league.length}`}
            className="flex shrink-0 items-center gap-0.5 max-[850px]:[&>span]:w-7"
          >
            {badgeProgress.league.map((opponent) => (
              <div
                key={opponent.id}
                className={cn(
                  "flex items-center",
                  opponent.isChampion && "ml-1 border-l border-border pl-1.5",
                )}
              >
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span
                      className={cn(
                        "inline-flex h-9 w-9 items-center justify-center rounded-md",
                        opponent.status === "next" && "opacity-70 grayscale",
                        opponent.isChampion &&
                          opponent.status === "earned" &&
                          "ring-1 ring-shiny/60",
                      )}
                    >
                      <TrainerSprite
                        trainerSlug={opponent.trainerSlug}
                        trainerName={opponent.name}
                        size={40}
                        className={opponent.status === "locked" ? "opacity-25 grayscale" : ""}
                      />
                    </span>
                  </TooltipTrigger>
                  <TooltipContent>
                    <div className="font-medium text-fg">{opponent.name}</div>
                    <div className="text-fg-muted">
                      {opponent.roleLabel} / Lv.{opponent.aceLevel}
                      {opponent.status === "earned"
                        ? " / Defeated"
                        : opponent.status === "next"
                          ? " / Next"
                          : ""}
                    </div>
                  </TooltipContent>
                </Tooltip>
              </div>
            ))}
          </div>
        ) : (
          badgeProgress.badges.length > 0 && (
            <div
              aria-label={`Badges ${trainer.badgeCount} of ${badgeProgress.badges.length}`}
              className={
                badgeProgress.badges.length > 8
                  ? "grid grid-cols-8 gap-0.5"
                  : "flex items-center gap-0.5"
              }
            >
              {badgeProgress.badges.map((badge) => (
                <Tooltip key={badge.badgeId}>
                  <TooltipTrigger asChild>
                    <span
                      className={cn(
                        "inline-flex h-9 w-9 items-center justify-center rounded-md",
                        badge.status === "next" && "opacity-70 grayscale",
                      )}
                    >
                      <BadgeSprite
                        badgeId={badge.badgeId}
                        badgeName={badge.badgeName}
                        size={26}
                        className={badge.status === "locked" ? "opacity-25 grayscale" : ""}
                      />
                    </span>
                  </TooltipTrigger>
                  <TooltipContent>
                    <div className="font-medium text-fg">{badge.badgeName} Badge</div>
                    <div className="text-fg-muted">
                      {badge.leaderName} / Lv.{badge.aceLevel}
                      {badge.status === "earned"
                        ? " / Earned"
                        : badge.status === "next"
                          ? " / Next"
                          : ""}
                    </div>
                  </TooltipContent>
                </Tooltip>
              ))}
            </div>
          )
        ))}
    </div>
  );
}
