import type {
  AttemptTrackerView,
  DecodedPartyPokemon,
  GameId,
  LiveBattleState,
  LiveEncounterHint,
  RunRules,
  SoulLinkRoomSnapshot,
  SpriteStyle,
} from "@lockin/domain";
import { Sparkles, Swords } from "lucide-react";
import { memo, useState } from "react";
import { deriveWildCatchVerdict, type WildCatchVerdict } from "../lib/linked-party.ts";
import {
  deriveBattleItemAllowance,
  projectBattleEnemies,
  type ProjectedBattleEnemy,
} from "../lib/live-state-view.ts";
import { PokeBallGlyph, type PokeBallGlyphVariant } from "./pokeball-glyph.tsx";
import { PokemonSprite } from "./pokemon-sprite.tsx";
import { StatusTag } from "./status-tag.tsx";
import { cn } from "./ui/cn.ts";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip.tsx";

function hpBarColor(hp: number, maxHp: number): string {
  if (hp <= 0) return "bg-danger";
  const ratio = maxHp > 0 ? hp / maxHp : 0;
  if (ratio <= 0.2) return "bg-danger";
  if (ratio <= 0.5) return "bg-warn";
  return "bg-ok";
}

function genderGlyph(gender: DecodedPartyPokemon["gender"]): string {
  if (gender === "male") return "♂";
  if (gender === "female") return "♀";
  return "";
}

function isWildCatchableBattle(kind: LiveBattleState["kind"]): boolean {
  return kind === "wild" || kind === "safari" || kind === "roaming" || kind === "static";
}

const BATTLE_TITLES: Readonly<Record<LiveBattleState["kind"], string>> = {
  trainer: "Trainer Battle",
  tutorial: "Tutorial",
  unsupported: "Special Battle",
  unknown: "Battle",
  wild: "Wild Encounter",
  safari: "Safari Encounter",
  roaming: "Roaming Encounter",
  static: "Static Encounter",
};

function BlurredEnemyHp({ hp, maxHp }: { readonly hp: number; readonly maxHp: number }) {
  const [pinnedReveal, setPinnedReveal] = useState(false);
  return (
    <button
      type="button"
      onClick={() => setPinnedReveal((prev) => !prev)}
      title={
        pinnedReveal ? "Click to hide exact enemy HP" : "Hover or click to reveal exact enemy HP"
      }
      className={cn(
        "cursor-pointer rounded px-1 font-mono text-xs text-fg-muted tabular-nums transition-[filter,opacity] duration-150 select-none focus-visible:blur-none focus-visible:outline-none",
        pinnedReveal
          ? "blur-none opacity-100"
          : "blur-[4px] opacity-80 hover:blur-none hover:opacity-100",
      )}
    >
      {hp}/{maxHp}
    </button>
  );
}

function WildEnemyCell({
  entry,
  verdict,
  spriteStyle,
  gameId,
}: {
  readonly entry: Extract<ProjectedBattleEnemy, { readonly kind: "visible" }>;
  readonly verdict: WildCatchVerdict;
  readonly spriteStyle: SpriteStyle;
  readonly gameId: GameId | null;
}) {
  const { enemy } = entry;
  const pct =
    enemy.maxHp > 0 ? Math.max(0, Math.min(100, Math.round((enemy.hp / enemy.maxHp) * 100))) : 0;

  const ballVariant: PokeBallGlyphVariant = verdict.ball;
  const verdictTone =
    ballVariant === "shiny"
      ? "text-shiny-fg"
      : ballVariant === "dupes"
        ? "text-warn-fg"
        : ballVariant === "blocked" && verdict.tone === "danger"
          ? "text-danger-fg"
          : ballVariant === "catchable"
            ? "text-ok-fg"
            : "text-fg-muted";

  return (
    <div className="flex min-w-0 items-center gap-4">
      <PokemonSprite
        speciesId={enemy.speciesId}
        speciesName={enemy.speciesName}
        isShiny={enemy.isShiny}
        mode="animated"
        spriteStyle={spriteStyle}
        gameId={gameId}
        size={68}
        className={enemy.hp <= 0 ? "opacity-45 grayscale" : ""}
      />

      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="truncate text-[16px] font-semibold text-fg">{enemy.speciesName}</span>
          {genderGlyph(enemy.gender) && (
            <span
              className={cn("text-xs", enemy.gender === "male" ? "text-info" : "text-[#e584a7]")}
            >
              {genderGlyph(enemy.gender)}
            </span>
          )}
          {enemy.isShiny && <Sparkles className="h-4 w-4 shrink-0 text-shiny" />}
          <span className="font-mono text-[13px] font-medium text-fg-muted tabular-nums">
            Lv.{enemy.level}
          </span>
          {enemy.statusConditions.map((cond) => (
            <StatusTag key={cond} condition={cond} />
          ))}
        </div>

        <div className="flex items-center gap-2.5">
          <div className="h-1.5 w-44 overflow-hidden rounded-[2px] bg-surface-3 sm:w-56">
            <div
              className={cn(
                "h-full transition-[width] duration-150",
                hpBarColor(enemy.hp, enemy.maxHp),
              )}
              style={{ width: `${pct}%` }}
            />
          </div>
          <BlurredEnemyHp hp={enemy.hp} maxHp={enemy.maxHp} />
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-0.5 text-[13px]">
          <PokeBallGlyph variant={ballVariant} size={18} />
          <span className={cn("font-semibold", verdictTone)}>{verdict.label}</span>
          {verdict.detail && (
            <>
              <span className="text-fg-subtle">·</span>
              <span className="text-xs text-fg-muted">{verdict.detail}</span>
            </>
          )}
          {verdict.attemptsText && (
            <>
              <span className="text-fg-subtle">·</span>
              <span className="font-mono text-xs text-fg-subtle tabular-nums">
                {verdict.attemptsText}
              </span>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function TrainerActiveFoe({
  enemy,
  spriteStyle,
  gameId,
}: {
  readonly enemy: DecodedPartyPokemon;
  readonly spriteStyle: SpriteStyle;
  readonly gameId: GameId | null;
}) {
  const pct =
    enemy.maxHp > 0 ? Math.max(0, Math.min(100, Math.round((enemy.hp / enemy.maxHp) * 100))) : 0;
  const fainted = enemy.hp <= 0;

  return (
    <div className="flex min-w-0 items-center gap-3.5">
      <PokemonSprite
        speciesId={enemy.speciesId}
        speciesName={enemy.speciesName}
        isShiny={enemy.isShiny}
        mode="animated"
        spriteStyle={spriteStyle}
        gameId={gameId}
        size={64}
        className={fainted ? "opacity-45 grayscale" : ""}
      />
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <span className="truncate text-[15px] font-semibold text-fg">{enemy.speciesName}</span>
          {enemy.isShiny && <Sparkles className="h-4 w-4 shrink-0 text-shiny" />}
          <span className="font-mono text-[13px] text-fg-muted tabular-nums">Lv.{enemy.level}</span>
          {enemy.statusConditions.map((cond) => (
            <StatusTag key={cond} condition={cond} />
          ))}
        </div>
        <div className="mt-2 flex items-center gap-2.5">
          <div className="h-1.5 w-40 overflow-hidden rounded-[2px] bg-surface-3 sm:w-48">
            <div
              className={cn(
                "h-full transition-[width] duration-150",
                hpBarColor(enemy.hp, enemy.maxHp),
              )}
              style={{ width: `${pct}%` }}
            />
          </div>
          <BlurredEnemyHp hp={enemy.hp} maxHp={enemy.maxHp} />
        </div>
      </div>
    </div>
  );
}

function TrainerBenchSlot({
  entry,
  spriteStyle,
  gameId,
}: {
  readonly entry: ProjectedBattleEnemy;
  readonly spriteStyle: SpriteStyle;
  readonly gameId: GameId | null;
}) {
  if (entry.kind === "unseen") {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <div className="flex h-16 w-14 shrink-0 flex-col items-center justify-center rounded-md border border-border bg-bg/60 font-mono text-sm text-fg-subtle">
            ?
          </div>
        </TooltipTrigger>
        <TooltipContent>Unrevealed opponent Pokémon</TooltipContent>
      </Tooltip>
    );
  }

  const { enemy, isActive } = entry;
  const pct =
    enemy.maxHp > 0 ? Math.max(0, Math.min(100, Math.round((enemy.hp / enemy.maxHp) * 100))) : 0;
  const fainted = enemy.hp <= 0;

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <div
          className={cn(
            "flex h-16 w-14 shrink-0 flex-col items-center justify-center rounded-md border px-1 py-1",
            isActive ? "border-info-border bg-info-surface/50" : "border-border bg-bg/70",
            fainted && "opacity-45",
          )}
        >
          <PokemonSprite
            speciesId={enemy.speciesId}
            speciesName={enemy.speciesName}
            isShiny={enemy.isShiny}
            mode="static"
            spriteStyle={spriteStyle}
            gameId={gameId}
            size={40}
            className={fainted ? "grayscale" : ""}
          />
          <div className="mt-0.5 flex w-full items-center justify-between gap-1 px-0.5">
            <div className="h-[3px] flex-1 overflow-hidden rounded-[1px] bg-surface-3">
              <div
                className={cn("h-full", hpBarColor(enemy.hp, enemy.maxHp))}
                style={{ width: `${pct}%` }}
              />
            </div>
            <span className="font-mono text-[9px] text-fg-subtle tabular-nums">{enemy.level}</span>
          </div>
        </div>
      </TooltipTrigger>
      <TooltipContent>
        <div className="font-medium text-fg">
          {enemy.speciesName} · Lv.{enemy.level}
        </div>
        <div className="text-fg-muted">
          {fainted ? "Fainted" : isActive ? "Active in battle" : "In reserve"}
        </div>
      </TooltipContent>
    </Tooltip>
  );
}

export const BattleStrip = memo(function BattleStrip({
  battle,
  encounterHint,
  activeRules,
  tracker,
  room,
  hideUnseenTrainerPokemon,
  spriteStyle,
  gameId,
}: {
  readonly battle: LiveBattleState;
  readonly encounterHint: LiveEncounterHint | null | undefined;
  readonly activeRules: RunRules | null | undefined;
  readonly tracker: AttemptTrackerView | null | undefined;
  readonly room: SoulLinkRoomSnapshot | null | undefined;
  readonly hideUnseenTrainerPokemon: boolean;
  readonly spriteStyle: SpriteStyle;
  readonly gameId: GameId | null;
}) {
  const isWild = isWildCatchableBattle(battle.kind);
  const projectedEnemies = projectBattleEnemies({
    battle,
    encounterHint,
    activeRules,
    hideUnseenTrainerPokemon,
  });

  if (isWild) {
    const visibleEnemies = projectedEnemies.filter(
      (e): e is Extract<ProjectedBattleEnemy, { readonly kind: "visible" }> => e.kind === "visible",
    );
    const enemyVerdicts = visibleEnemies.map((entry) =>
      deriveWildCatchVerdict({
        battle,
        encounterHint,
        enemySlot: entry.enemy.slot,
        activeRules,
        tracker,
        room,
      }),
    );
    const primaryVerdict =
      enemyVerdicts.find((v) => v.ball === "shiny") ??
      enemyVerdicts.find((v) => v.ball === "catchable") ??
      enemyVerdicts[0] ??
      deriveWildCatchVerdict({ battle, encounterHint, activeRules, tracker, room });

    const accentBorder =
      primaryVerdict.ball === "shiny"
        ? "border-l-shiny"
        : primaryVerdict.ball === "catchable"
          ? "border-l-ok"
          : primaryVerdict.ball === "dupes"
            ? "border-l-warn"
            : primaryVerdict.ball === "blocked" && primaryVerdict.tone === "danger"
              ? "border-l-danger"
              : "border-l-border-strong";

    return (
      <section
        aria-label="Wild encounter"
        className={cn(
          "rounded-lg border border-l-[3px] border-border-strong/75 bg-surface px-4 py-3.5",
          accentBorder,
        )}
      >
        <div className="mb-2.5 flex items-center gap-2 text-xs">
          <span className="font-semibold uppercase tracking-wider text-fg-subtle">
            {BATTLE_TITLES[battle.kind]}
          </span>
          <span className="text-fg-subtle">·</span>
          <span className="font-medium text-fg-muted">{battle.locationName}</span>
          {battle.isDouble && <span className="text-fg-subtle">· Double</span>}
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {visibleEnemies.map((entry, idx) => (
            <WildEnemyCell
              key={`${entry.enemy.instanceKey}-${entry.enemy.slot}`}
              entry={entry}
              verdict={enemyVerdicts[idx] ?? primaryVerdict}
              spriteStyle={spriteStyle}
              gameId={gameId}
            />
          ))}
        </div>
      </section>
    );
  }

  const itemAllowance = deriveBattleItemAllowance(battle, activeRules);
  const activeFoes = projectedEnemies.filter(
    (e): e is Extract<ProjectedBattleEnemy, { readonly kind: "visible" }> =>
      e.kind === "visible" && e.isActive,
  );
  const remainingCount = projectedEnemies.filter(
    (e) => e.kind === "unseen" || e.enemy.hp > 0,
  ).length;

  return (
    <section
      aria-label="Trainer battle"
      className="rounded-lg border border-l-[3px] border-border-strong/75 border-l-info bg-surface px-4 py-3.5"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2">
          <Swords className="h-3.5 w-3.5 text-info" />
          <span className="font-semibold uppercase tracking-wider text-fg-subtle">
            {BATTLE_TITLES[battle.kind]}
          </span>
          <span className="text-fg-subtle">·</span>
          <span className="font-medium text-fg-muted">{battle.locationName}</span>
          {battle.isDouble && <span className="text-fg-subtle">· Double</span>}
          {battle.isPartner && <span className="text-fg-subtle">· Partner</span>}
        </div>

        {itemAllowance && (
          <span
            title={itemAllowance.title}
            className={cn(
              "font-mono text-xs tabular-nums",
              itemAllowance.tone === "danger"
                ? "font-semibold text-danger-fg"
                : itemAllowance.tone === "positive"
                  ? "text-ok-fg"
                  : "text-fg-muted",
            )}
          >
            {itemAllowance.label}
          </span>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-5">
          {activeFoes.map((entry) => (
            <TrainerActiveFoe
              key={`${entry.enemy.instanceKey}-${entry.enemy.slot}`}
              enemy={entry.enemy}
              spriteStyle={spriteStyle}
              gameId={gameId}
            />
          ))}
        </div>

        {projectedEnemies.length > 1 && (
          <div className="space-y-1">
            <div className="text-right text-[11px] font-medium text-fg-subtle">
              Remaining ·{" "}
              <span className="font-mono tabular-nums">
                {remainingCount}/{projectedEnemies.length}
              </span>
            </div>
            <div aria-label="Opponent party roster" className="flex items-center gap-1.5">
              {projectedEnemies.map((entry) => (
                <TrainerBenchSlot
                  key={
                    entry.kind === "unseen"
                      ? `unseen-${entry.slot}`
                      : `${entry.enemy.instanceKey}-${entry.enemy.slot}`
                  }
                  entry={entry}
                  spriteStyle={spriteStyle}
                  gameId={gameId}
                />
              ))}
            </div>
          </div>
        )}
      </div>
    </section>
  );
});
