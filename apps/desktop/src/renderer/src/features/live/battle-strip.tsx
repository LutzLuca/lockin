import type { GameId, LiveCatchOdds, SpriteStyle } from "@lockin/domain";
import { Sparkles } from "lucide-react";
import { useState } from "react";
import { PokeBallGlyph } from "../../components/pokeball-glyph.tsx";
import { PokemonSprite } from "../../components/pokemon-sprite.tsx";
import { StatusTag } from "../../components/status-tag.tsx";
import { cn } from "../../components/ui/cn.ts";
import type { projectBattle } from "../../lib/run-display.ts";
import { formatGameName, genderGlyph } from "../../lib/pokemon-display.ts";
import { CatchOddsPopover } from "./catch-odds-popover.tsx";
import { HealthBar } from "./health-bar.tsx";

function EnemyHP({ hp, maxHp }: { readonly hp: number; readonly maxHp: number }) {
  const [show, setShow] = useState(false);
  if (maxHp <= 0) return null;
  return (
    <div className="mt-1 flex items-center gap-2">
      <HealthBar hp={hp} maxHp={maxHp} />
      <button
        type="button"
        className="group flex h-6 w-[7ch] shrink-0 cursor-pointer items-center justify-center text-sm text-fg-muted tabular-nums"
        aria-label={show ? `Opponent HP ${hp} of ${maxHp}` : "Show exact opponent HP"}
        aria-pressed={show}
        onClick={() => setShow(!show)}
      >
        <span
          className={cn(
            "select-none tabular-nums",
            !show && "blur-[4px] group-hover:blur-none group-focus-visible:blur-none",
          )}
        >
          {hp}/{maxHp}
        </span>
      </button>
    </div>
  );
}

export function BattleStrip({
  battle,
  catchOdds,
  spriteStyle,
  gameId,
}: {
  readonly catchOdds: LiveCatchOdds | undefined;
  readonly battle: ReturnType<typeof projectBattle>;
  readonly spriteStyle: SpriteStyle;
  readonly gameId: GameId | null;
}) {
  const { active, team } = battle;
  const attempts = active.find((a) => a.verdict?.attemptsText)?.verdict?.attemptsText;
  const single = active.length === 1;
  return (
    <div className="flex flex-1 flex-col justify-center">
      {active.map(({ enemy, verdict }) => (
        <div
          key={enemy.instanceKey + "-" + enemy.slot}
          className={cn("flex items-center gap-2", single ? "min-h-[15cqw]" : "min-h-[11cqw]")}
        >
          <PokemonSprite
            speciesId={enemy.speciesId}
            speciesName={enemy.speciesName}
            spriteStyle={spriteStyle}
            gameId={gameId}
            isShiny={enemy.isShiny}
            mode="animated"
            size={128}
            className={cn(
              "foe-art",
              single && "solo-art",
              enemy.hp === 0 && "opacity-45 grayscale",
            )}
          />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-baseline gap-x-2">
              <strong className="truncate text-[clamp(16px,2.2cqw,22px)] font-semibold tracking-tight">
                {formatGameName(enemy.speciesName)}
              </strong>
              {enemy.isShiny && <Sparkles className="size-4 text-shiny" aria-label="Shiny" />}
              <span className="text-sm text-fg-muted">
                {genderGlyph(enemy.gender)} Lv. {enemy.level}
              </span>
              {enemy.statusConditions.map((condition) => (
                <StatusTag key={condition} condition={condition} />
              ))}
            </div>
            <div className="flex items-center gap-1">
              <div className="min-w-0 flex-1">
                <EnemyHP hp={enemy.hp} maxHp={enemy.maxHp} />
              </div>
              {catchOdds?.targetSlot === enemy.slot && <CatchOddsPopover odds={catchOdds} />}
            </div>
            {verdict && (
              <div className="text-sm leading-tight">
                <span
                  className={cn(
                    "font-medium",
                    verdict.tone === "danger"
                      ? "text-danger-fg"
                      : verdict.tone === "ok"
                        ? "text-ok-fg"
                        : verdict.tone === "shiny"
                          ? "text-shiny"
                          : verdict.tone === "muted"
                            ? "text-fg-muted"
                            : "text-warn-fg",
                  )}
                >
                  {verdict.label}
                </span>
                {verdict.detail && (
                  <span className="ml-2 break-words text-fg-muted">{verdict.detail}</span>
                )}
              </div>
            )}
          </div>
        </div>
      ))}
      {attempts && <p className="mt-2 text-sm text-fg-muted">{attempts}</p>}
      {team.length > 1 && (
        <div className="flex items-center" aria-label="Opponent team">
          {team.map((entry) =>
            entry.kind === "unseen" ? (
              <span
                key={entry.slot}
                className="grid size-[7cqw] place-items-center"
                title="Unseen opponent"
              >
                <PokeBallGlyph variant="caught" size={30} title="Unseen opponent" />
              </span>
            ) : (
              <div
                key={entry.enemy.slot}
                title={
                  formatGameName(entry.enemy.speciesName) +
                  " Lv. " +
                  entry.enemy.level +
                  (entry.enemy.hp === 0 ? " (fainted)" : entry.isActive ? " (active)" : "")
                }
              >
                <PokemonSprite
                  speciesId={entry.enemy.speciesId}
                  speciesName={entry.enemy.speciesName}
                  spriteStyle={spriteStyle}
                  gameId={gameId}
                  isShiny={entry.enemy.isShiny}
                  size={64}
                  className={cn("bench-art", entry.enemy.hp === 0 && "opacity-35 grayscale")}
                />
              </div>
            ),
          )}
        </div>
      )}
    </div>
  );
}
