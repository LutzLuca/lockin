import type {
  BattleKind,
  BattleOutcome,
  DecodedPartyPokemon,
  GameId,
  LevelCapOverride,
  LiveEncounterHint,
  LiveGameState,
  LiveLevelCapView,
  LiveSessionStatus,
  PokemonStatusCondition,
  RunRules,
  SoulLinkWarning,
  SpriteStyle,
} from "@lockin/domain";
import { memo, useState } from "react";
import { PokemonSprite } from "./components/pokemon-sprite.tsx";

const STATUS_LABELS: Readonly<Record<PokemonStatusCondition, { label: string; tone: string }>> = {
  sleep: { label: "SLP", tone: "bg-slate-700 text-slate-200" },
  poison: { label: "PSN", tone: "bg-purple-500/20 text-purple-300" },
  toxic: { label: "TOX", tone: "bg-fuchsia-500/20 text-fuchsia-300" },
  burn: { label: "BRN", tone: "bg-orange-500/20 text-orange-300" },
  freeze: { label: "FRZ", tone: "bg-cyan-500/20 text-cyan-300" },
  paralysis: { label: "PAR", tone: "bg-amber-500/20 text-amber-300" },
};

const BATTLE_KIND_LABELS: Readonly<Record<BattleKind, string>> = {
  wild: "Wild Encounter",
  trainer: "Trainer Battle",
  safari: "Safari Encounter",
  roaming: "Roaming Encounter",
  static: "Static / Scripted Encounter",
  tutorial: "Catching Tutorial",
  unsupported: "Special Battle",
  unknown: "Battle",
};

const BATTLE_OUTCOME_LABELS: Readonly<Record<BattleOutcome, { label: string; tone: string }>> = {
  in_progress: { label: "In Progress", tone: "bg-sky-500/15 text-sky-300" },
  win: { label: "Victory", tone: "bg-emerald-500/15 text-emerald-300" },
  lose: { label: "Defeat", tone: "bg-rose-500/20 text-rose-300" },
  draw: { label: "Draw", tone: "bg-slate-700 text-slate-200" },
  captured: { label: "Captured", tone: "bg-emerald-500/20 text-emerald-200" },
  fled: { label: "Fled", tone: "bg-amber-500/15 text-amber-300" },
  enemy_fled: { label: "Foe Fled", tone: "bg-amber-500/15 text-amber-300" },
  unknown: { label: "Unresolved", tone: "bg-slate-700 text-slate-300" },
};

function hpBarTone(hp: number, maxHp: number): string {
  if (hp <= 0) return "bg-rose-500";
  const pct = maxHp > 0 ? hp / maxHp : 0;
  if (pct <= 0.2) return "bg-rose-500";
  if (pct <= 0.5) return "bg-amber-400";
  return "bg-emerald-400";
}

function genderGlyph(gender: DecodedPartyPokemon["gender"]): string {
  if (gender === "male") return "♂";
  if (gender === "female") return "♀";
  return "";
}

function PokemonCard({
  mon,
  highlight = false,
  compact = false,
  markedDead = false,
  linkedDeadLabel = null,
  partyMismatchReason = null,
  badge,
  spriteStyle = "gen5-animated",
  gameId = null,
}: {
  readonly mon: DecodedPartyPokemon;
  readonly highlight?: boolean;
  readonly compact?: boolean;
  readonly markedDead?: boolean;
  readonly linkedDeadLabel?:
    | "LINKED DEAD"
    | "RETIRE AFTER BATTLE"
    | "LINK BROKEN"
    | null
    | undefined;
  readonly partyMismatchReason?: string | null | undefined;
  readonly badge?: { readonly label: string; readonly tone: string } | null | undefined;
  readonly spriteStyle?: SpriteStyle | undefined;
  readonly gameId?: GameId | null | undefined;
}) {
  const pct =
    mon.maxHp > 0 ? Math.max(0, Math.min(100, Math.round((mon.hp / mon.maxHp) * 100))) : 0;
  const fainted = !mon.isEgg && mon.hp === 0;
  const showSpeciesSub =
    !mon.isEgg && mon.displayName.toLowerCase() !== mon.speciesName.toLowerCase();
  const isHardDead =
    markedDead || linkedDeadLabel === "LINKED DEAD" || linkedDeadLabel === "LINK BROKEN";
  const isGrace = !markedDead && linkedDeadLabel === "RETIRE AFTER BATTLE";
  const hasPartyMismatch = !isHardDead && !isGrace && Boolean(partyMismatchReason);

  return (
    <div
      className={`rounded-lg border px-2.5 py-1.5 ${
        isHardDead
          ? "border-rose-500/60 bg-rose-950/30"
          : isGrace
            ? "border-amber-500/55 bg-amber-950/25"
            : fainted
              ? "border-rose-500/40 bg-rose-950/20"
              : hasPartyMismatch
                ? "border-amber-500/45 bg-amber-950/15"
                : highlight
                  ? "border-sky-500/50 bg-sky-950/25"
                  : "border-slate-800 bg-slate-950/70"
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <PokemonSprite
            speciesId={mon.speciesId}
            speciesName={mon.speciesName}
            isShiny={mon.isShiny}
            isEgg={mon.isEgg}
            mode="animated"
            spriteStyle={spriteStyle}
            gameId={gameId}
            size={compact ? 44 : 52}
            className={isHardDead || fainted ? "opacity-50 grayscale" : ""}
          />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span
                className={`truncate text-sm font-semibold ${
                  isHardDead ? "text-rose-200 line-through" : "text-white"
                }`}
              >
                {mon.displayName}
              </span>
              {genderGlyph(mon.gender) && !mon.isEgg && (
                <span
                  className={`text-xs ${mon.gender === "male" ? "text-sky-400" : "text-pink-400"}`}
                >
                  {genderGlyph(mon.gender)}
                </span>
              )}
              {mon.isShiny && (
                <span className="rounded bg-amber-500/20 px-1 py-0.5 text-[10px] font-semibold text-amber-300">
                  ★ SHINY
                </span>
              )}
              {mon.isEgg && (
                <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
                  EGG
                </span>
              )}
              {highlight && (
                <span className="rounded bg-sky-500/20 px-1.5 py-0.5 text-[10px] font-medium text-sky-300">
                  Active
                </span>
              )}
              {badge && (
                <span
                  className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${badge.tone}`}
                >
                  {badge.label}
                </span>
              )}
              {hasPartyMismatch && partyMismatchReason && (
                <span
                  title={partyMismatchReason}
                  className="rounded border border-amber-500/45 bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-200"
                >
                  LINK MISMATCH
                </span>
              )}
            </div>
            {showSpeciesSub && <div className="text-[11px] text-slate-400">{mon.speciesName}</div>}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {markedDead && (
            <span className="rounded border border-rose-500/45 bg-rose-500/25 px-1.5 py-0.5 text-[10px] font-semibold text-rose-200">
              DEAD
            </span>
          )}
          {!markedDead && linkedDeadLabel === "LINKED DEAD" && (
            <span className="rounded border border-rose-500/45 bg-rose-500/25 px-1.5 py-0.5 text-[10px] font-semibold text-rose-200">
              LINKED DEAD
            </span>
          )}
          {!markedDead && linkedDeadLabel === "LINK BROKEN" && (
            <span className="rounded border border-rose-500/45 bg-rose-500/25 px-1.5 py-0.5 text-[10px] font-semibold text-rose-200">
              LINK BROKEN
            </span>
          )}
          {!markedDead && linkedDeadLabel === "RETIRE AFTER BATTLE" && (
            <span className="rounded border border-amber-500/45 bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-200">
              RETIRE AFTER BATTLE
            </span>
          )}
          {!markedDead && !linkedDeadLabel && fainted && (
            <span className="rounded bg-rose-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-rose-300">
              FNT
            </span>
          )}
          {!fainted &&
            mon.statusConditions.map((cond) => (
              <span
                key={cond}
                className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${STATUS_LABELS[cond].tone}`}
              >
                {STATUS_LABELS[cond].label}
              </span>
            ))}
          {!mon.isEgg && <span className="font-mono text-xs text-slate-300">Lv.{mon.level}</span>}
        </div>
      </div>

      {!mon.isEgg && (
        <div className="mt-1">
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
            <div
              className={`h-full transition-all ${
                markedDead ? "bg-rose-500/70" : hpBarTone(mon.hp, mon.maxHp)
              }`}
              style={{ width: `${pct}%` }}
            />
          </div>
          <div className="mt-1 flex items-center justify-between text-[11px] text-slate-400">
            <span className="font-mono text-slate-300">
              HP {mon.hp}/{mon.maxHp}
            </span>
            {!compact && (
              <span className="truncate pl-2">
                {mon.heldItemName ? `Item: ${mon.heldItemName}` : mon.metLocationName}
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export const LiveStatePanel = memo(function LiveStatePanel({
  sessionState,
  hasMemoryProfile,
  liveState,
  activeRules,
  e4ItemsUsed = 0,
  e4GauntletActive = false,
  onSetE4ItemsUsed,
  encounterHint,
  levelCap,
  onSetLevelCapOverride,
  busy = false,
  deadInstanceKeys,
  linkedDeadLabelsByInstance,
  partyMismatchesByInstance,
  partyLinkWarnings,
  hideUnseenTrainerPokemon = true,
  spriteStyle = "gen5-animated",
  gameId = null,
}: {
  readonly sessionState: LiveSessionStatus["state"];
  readonly hasMemoryProfile: boolean;
  readonly liveState: LiveGameState | null;
  readonly activeRules?: RunRules | null | undefined;
  readonly e4ItemsUsed?: number | undefined;
  readonly e4GauntletActive?: boolean | undefined;
  readonly onSetE4ItemsUsed?: ((count: number) => Promise<void>) | undefined;
  readonly encounterHint?: LiveEncounterHint | null | undefined;
  readonly levelCap?: LiveLevelCapView | null | undefined;
  readonly onSetLevelCapOverride?:
    | ((override: LevelCapOverride | null) => Promise<void>)
    | undefined;
  readonly busy?: boolean | undefined;
  readonly deadInstanceKeys?: ReadonlySet<string> | undefined;
  readonly linkedDeadLabelsByInstance?:
    | ReadonlyMap<string, "LINKED DEAD" | "RETIRE AFTER BATTLE" | "LINK BROKEN">
    | undefined;
  readonly partyMismatchesByInstance?: ReadonlyMap<string, string> | undefined;
  readonly partyLinkWarnings?: readonly SoulLinkWarning[] | undefined;
  readonly hideUnseenTrainerPokemon?: boolean | undefined;
  readonly spriteStyle?: SpriteStyle | undefined;
  readonly gameId?: GameId | null | undefined;
}) {
  const [overrideOpen, setOverrideOpen] = useState(false);
  const [customCapDraft, setCustomCapDraft] = useState("");
  if (!hasMemoryProfile) {
    return (
      <div className="mt-4 rounded-lg border border-slate-800/80 bg-slate-950/50 px-4 py-3 text-xs text-slate-400">
        Live RAM decoding currently supports German Platinum (CPUD rev 0) and German FireRed (BPRD
        rev 0). Session heartbeat and checkpoints remain active for this ROM.
      </div>
    );
  }

  if (!liveState) {
    return (
      <div className="mt-4 rounded-lg border border-slate-800/80 bg-slate-950/50 px-4 py-3 text-xs text-slate-400">
        {sessionState === "connected"
          ? "Waiting for live RAM telemetry from BizHawk…"
          : "Connecting to BizHawk memory bridge…"}
      </div>
    );
  }

  const isDisconnected = sessionState === "disconnected";
  const sceneLabel =
    liveState.scene === "battle"
      ? "In Battle"
      : liveState.scene === "overworld"
        ? "Overworld"
        : liveState.scene === "title"
          ? "Title / Menu"
          : "Booting";

  return (
    <div
      className={`mt-2 flex flex-col gap-2 border-t border-slate-800/80 pt-2 ${
        isDisconnected ? "opacity-75" : ""
      }`}
    >
      {isDisconnected && (
        <div className="rounded-md border border-amber-500/40 bg-amber-950/35 px-3 py-1.5 text-xs text-amber-200">
          Bridge disconnected — displaying last known state until BizHawk reconnects.
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded bg-slate-800 px-2 py-0.5 font-medium text-slate-200">
            {sceneLabel}
          </span>
          {liveState.location && (
            <span className="font-medium text-white">{liveState.location.name}</span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-3 font-mono text-slate-400">
          {liveState.trainer && (
            <>
              <span>TID {String(liveState.trainer.tid).padStart(5, "0")}</span>
              <span>Badges {liveState.trainer.badgeCount}/8</span>
            </>
          )}
          <span>PC Boxed: {liveState.boxedCount}</span>
          {activeRules &&
            activeRules.eliteFourOutOfBattleItemCap !== null &&
            (e4GauntletActive || e4ItemsUsed > 0) && (
              <span
                className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 font-mono text-[11px] font-medium ${
                  e4ItemsUsed > activeRules.eliteFourOutOfBattleItemCap
                    ? "border-rose-500/45 bg-rose-500/20 text-rose-200"
                    : e4ItemsUsed >= activeRules.eliteFourOutOfBattleItemCap - 2
                      ? "border-amber-500/40 bg-amber-500/15 text-amber-200"
                      : "border-slate-700 bg-slate-900 text-slate-200"
                }`}
                title="Elite Four between-battle healing/status/PP items used (excludes Candies, TMs, Balls)"
              >
                <span>
                  Top 4 Healing: {e4ItemsUsed}/{activeRules.eliteFourOutOfBattleItemCap}
                </span>
                {onSetE4ItemsUsed && (
                  <>
                    <button
                      type="button"
                      disabled={busy || e4ItemsUsed <= 0}
                      onClick={() => void onSetE4ItemsUsed(Math.max(0, e4ItemsUsed - 1))}
                      className="rounded bg-slate-800 px-1 text-[10px] text-slate-200 hover:bg-slate-700 disabled:opacity-40"
                    >
                      −
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void onSetE4ItemsUsed(e4ItemsUsed + 1)}
                      className="rounded bg-slate-800 px-1 text-[10px] text-slate-200 hover:bg-slate-700 disabled:opacity-40"
                    >
                      +
                    </button>
                    {e4ItemsUsed > 0 && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void onSetE4ItemsUsed(0)}
                        className="rounded bg-slate-800 px-1 text-[10px] text-slate-400 hover:bg-slate-700 hover:text-white disabled:opacity-40"
                      >
                        0
                      </button>
                    )}
                  </>
                )}
              </span>
            )}
        </div>
      </div>

      {liveState.warning && (
        <div className="rounded-md border border-amber-500/30 bg-amber-950/30 px-3 py-1.5 text-xs text-amber-200">
          {liveState.warning}
        </div>
      )}

      {liveState.battle && (
        <div className="rounded-lg border border-sky-500/35 bg-sky-950/20 p-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-sky-300">
                {BATTLE_KIND_LABELS[liveState.battle.kind]}
              </span>
              {liveState.battle.isDouble && (
                <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
                  Double
                </span>
              )}
              {liveState.battle.isPartner && (
                <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
                  Partner
                </span>
              )}
              <span className="text-xs text-slate-400">@ {liveState.battle.locationName}</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {liveState.battle.kind === "trainer" &&
                (activeRules?.inBattleItems ?? "mirror_opponent") !== "unlimited" &&
                (() => {
                  const mode = activeRules?.inBattleItems ?? "mirror_opponent";
                  const trainerUsed = liveState.battle.trainerItemsUsed ?? 0;
                  const playerUsed = liveState.battle.playerItemsUsed ?? 0;
                  if (mode === "none") {
                    const violated = playerUsed > 0;
                    return (
                      <span
                        title={`In-battle items banned · You used ${playerUsed}`}
                        className={`rounded border px-2 py-0.5 font-mono text-[11px] font-medium ${
                          violated
                            ? "border-rose-500/45 bg-rose-500/20 text-rose-200"
                            : "border-slate-700 bg-slate-900 text-slate-300"
                        }`}
                      >
                        {violated
                          ? `Battle Items Used: ${playerUsed} (Banned)`
                          : "Battle Items: None"}
                      </span>
                    );
                  }
                  const remaining = trainerUsed - playerUsed;
                  const tone =
                    remaining > 0
                      ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-200"
                      : remaining < 0
                        ? "border-rose-500/45 bg-rose-500/20 text-rose-200"
                        : "border-slate-700 bg-slate-900 text-slate-300";
                  return (
                    <span
                      title={`Trainer used ${trainerUsed} · You used ${playerUsed}`}
                      className={`rounded border px-2 py-0.5 font-mono text-[11px] font-medium ${tone}`}
                    >
                      Usable Items: {remaining > 0 ? `+${remaining}` : remaining}
                    </span>
                  );
                })()}
              <span
                className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                  BATTLE_OUTCOME_LABELS[liveState.battle.outcome].tone
                }`}
              >
                {BATTLE_OUTCOME_LABELS[liveState.battle.outcome].label}
              </span>
            </div>
          </div>

          {encounterHint && (
            <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px]">
              {!encounterHint.challengeStarted ? (
                <span className="rounded border border-amber-500/35 bg-amber-950/35 px-2 py-0.5 text-amber-200">
                  Pre-challenge (before Poké Balls)
                </span>
              ) : encounterHint.linkBrokenReason ? (
                <>
                  <span className="rounded border border-rose-500/40 bg-rose-950/40 px-2 py-0.5 font-medium text-rose-200">
                    Link Broken
                  </span>
                  <span className="text-rose-300/90">{encounterHint.linkBrokenReason}</span>
                </>
              ) : encounterHint.slotStatus === "open" ? (
                <>
                  <span className="rounded border border-sky-500/35 bg-sky-950/35 px-2 py-0.5 text-sky-200">
                    Area Open
                  </span>
                  {encounterHint.exemptFromDupes && (
                    <span className="rounded border border-emerald-500/35 bg-emerald-950/35 px-2 py-0.5 text-emerald-200">
                      Dupes Exempt
                    </span>
                  )}
                  {!encounterHint.exemptFromDupes &&
                    encounterHint.maxAttempts !== undefined &&
                    encounterHint.maxAttempts !== null && (
                      <span
                        className={`rounded border px-2 py-0.5 font-mono ${
                          (encounterHint.attemptsUsed ?? 1) >= encounterHint.maxAttempts
                            ? "border-amber-500/40 bg-amber-950/40 text-amber-200"
                            : "border-slate-700 bg-slate-900 text-slate-300"
                        }`}
                      >
                        Attempt {encounterHint.attemptsUsed ?? 1}/{encounterHint.maxAttempts}
                      </span>
                    )}
                </>
              ) : (
                <span className="rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-slate-300">
                  Area already {encounterHint.slotStatus}
                </span>
              )}
            </div>
          )}

          {liveState.battle.enemies.length > 0 && (
            <div className="mt-1.5 grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
              {liveState.battle.enemies.map((enemy) => {
                const isActiveEnemy =
                  liveState.battle?.activeEnemyIndices.includes(enemy.slot) ?? false;
                const isSeenEnemy =
                  isActiveEnemy ||
                  (liveState.battle?.seenEnemyIndices?.includes(enemy.slot) ?? false);
                if (
                  hideUnseenTrainerPokemon &&
                  liveState.battle?.kind === "trainer" &&
                  !isSeenEnemy
                ) {
                  return (
                    <div
                      key={`hidden-enemy-${enemy.slot}`}
                      className="flex flex-col justify-between rounded-lg border border-slate-800/90 bg-slate-950/60 px-2.5 py-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-sm font-semibold text-slate-400">?</span>
                        <span className="rounded bg-slate-800/80 px-1.5 py-0.5 text-[10px] text-slate-400">
                          Unseen
                        </span>
                      </div>
                      <div className="mt-1">
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800/80" />
                        <div className="mt-1 text-[11px] text-slate-500">Not yet faced</div>
                      </div>
                    </div>
                  );
                }
                const enemyHint = encounterHint?.enemies.find((e) => e.slot === enemy.slot);
                let badge: { readonly label: string; readonly tone: string } | null = null;
                if (encounterHint && enemyHint) {
                  const shinyClause = activeRules?.shinyClause ?? "joker";
                  if (enemyHint.isShiny && shinyClause !== "off") {
                    badge = {
                      label: shinyClause === "joker" ? "Shiny Joker" : "Shiny exception",
                      tone: "border-amber-400/40 bg-amber-500/15 text-amber-200",
                    };
                  } else if (enemyHint.isDuplicateFamily) {
                    badge = {
                      label: "Duplicate family",
                      tone: "border-amber-500/35 bg-amber-950/35 text-amber-200",
                    };
                  } else if (
                    encounterHint.challengeStarted &&
                    encounterHint.slotStatus === "open" &&
                    !encounterHint.linkBrokenReason
                  ) {
                    badge = {
                      label: "New family",
                      tone: "border-emerald-500/35 bg-emerald-950/35 text-emerald-200",
                    };
                  }
                }
                return (
                  <PokemonCard
                    key={`${enemy.instanceKey}-${enemy.slot}`}
                    mon={enemy}
                    highlight={isActiveEnemy}
                    compact
                    badge={badge}
                    spriteStyle={spriteStyle}
                    gameId={gameId}
                  />
                );
              })}
            </div>
          )}
        </div>
      )}

      <div>
        {levelCap && levelCap.rule.kind !== "none" && (
          <div
            className={`mb-2 rounded-lg border px-2.5 py-2 text-xs ${
              levelCap.violations.length > 0
                ? "border-amber-500/50 bg-amber-950/25"
                : "border-slate-800 bg-slate-950/60"
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Level Cap
                </span>
                {levelCap.capLevel !== null ? (
                  <span
                    className={`rounded px-1.5 py-0.5 font-mono text-xs font-semibold ${
                      levelCap.violations.length > 0
                        ? "bg-amber-500/20 text-amber-200"
                        : "bg-emerald-500/15 text-emerald-300"
                    }`}
                  >
                    Lv {levelCap.capLevel}
                  </span>
                ) : levelCap.allMilestonesCleared ? (
                  <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[11px] font-medium text-emerald-300">
                    All Bosses Cleared
                  </span>
                ) : (
                  <span className="text-slate-500">Waiting for save…</span>
                )}
                {levelCap.milestoneLabel && (
                  <span className="font-medium text-white">{levelCap.milestoneLabel}</span>
                )}
                {levelCap.clampedFromPriorBoss && levelCap.rawMilestoneAceLevel !== null && (
                  <span className="text-[11px] text-slate-400">
                    (boss Lv {levelCap.rawMilestoneAceLevel}, held at prior cap)
                  </span>
                )}
                {levelCap.source === "override" && (
                  <span className="rounded bg-indigo-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-300">
                    OVERRIDE
                  </span>
                )}
                {levelCap.inBattleGraceActive && (
                  <span className="rounded bg-sky-500/20 px-1.5 py-0.5 text-[10px] font-medium text-sky-200">
                    Mid-battle level-up allowed
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
                <span>
                  {levelCap.ruleSummary}
                  {levelCap.ruleSource === "room" ? " · Room" : ""}
                </span>
                {onSetLevelCapOverride && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setOverrideOpen((open) => !open);
                      if (!overrideOpen && levelCap.capLevel !== null) {
                        setCustomCapDraft(String(levelCap.capLevel));
                      }
                    }}
                    className="rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-[11px] font-medium text-slate-300 hover:bg-slate-800 disabled:opacity-40"
                  >
                    {overrideOpen ? "Done" : "Adjust"}
                  </button>
                )}
              </div>
            </div>

            {levelCap.violations.length > 0 && (
              <div className="mt-1.5 flex flex-col gap-0.5 text-[11px] text-amber-200">
                {levelCap.violations.map((v) => (
                  <div key={v.instanceKey}>⚠ {v.reason}</div>
                ))}
              </div>
            )}

            {overrideOpen && onSetLevelCapOverride && (
              <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-slate-800/80 pt-2 text-[11px]">
                <select
                  aria-label="Level cap boss milestone"
                  disabled={busy}
                  value={
                    levelCap.override?.kind === "milestone"
                      ? levelCap.override.milestoneId
                      : levelCap.override?.kind === "custom"
                        ? "__custom__"
                        : "__auto__"
                  }
                  onChange={(e) => {
                    const val = e.target.value;
                    if (val === "__auto__") {
                      void onSetLevelCapOverride(null);
                    } else if (val !== "__custom__") {
                      void onSetLevelCapOverride({ kind: "milestone", milestoneId: val });
                    }
                  }}
                  className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] text-slate-200"
                >
                  <option value="__auto__">Auto (next undefeated boss)</option>
                  {levelCap.override?.kind === "custom" && (
                    <option value="__custom__">Custom (Lv {levelCap.override.capLevel})</option>
                  )}
                  {levelCap.milestones.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.defeated ? "✓ " : ""}
                      {m.label} (Lv {m.aceLevel}){m.optional ? " · Optional" : ""}
                    </option>
                  ))}
                </select>
                {(() => {
                  const currentIdx = levelCap.milestoneId
                    ? levelCap.milestones.findIndex((m) => m.id === levelCap.milestoneId)
                    : -1;
                  const nextUndefeated =
                    currentIdx >= 0
                      ? levelCap.milestones
                          .slice(currentIdx + 1)
                          .find((m) => !m.defeated && !m.optional)
                      : null;
                  if (!nextUndefeated) return null;
                  return (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void onSetLevelCapOverride({
                          kind: "milestone",
                          milestoneId: nextUndefeated.id,
                        })
                      }
                      className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-300 hover:bg-slate-800 disabled:opacity-40"
                    >
                      Skip to {nextUndefeated.label}
                    </button>
                  );
                })()}
                <div className="flex items-center gap-1">
                  <input
                    type="number"
                    aria-label="Custom level cap"
                    min={1}
                    max={100}
                    disabled={busy}
                    value={customCapDraft}
                    onChange={(e) => setCustomCapDraft(e.target.value)}
                    placeholder="Custom Lv"
                    className="w-20 rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-[11px] text-white"
                  />
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      const trimmed = customCapDraft.trim();
                      if (!/^\d{1,3}$/.test(trimmed)) return;
                      const parsed = Number(trimmed);
                      if (parsed >= 1 && parsed <= 100) {
                        void onSetLevelCapOverride({ kind: "custom", capLevel: parsed });
                      }
                    }}
                    className="rounded bg-slate-800 px-2 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-40"
                  >
                    Set Cap
                  </button>
                </div>
                {levelCap.source === "override" && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void onSetLevelCapOverride(null)}
                    className="rounded border border-slate-700 px-2 py-1 text-[11px] text-slate-300 hover:bg-slate-800 disabled:opacity-40"
                  >
                    Reset to Auto
                  </button>
                )}
              </div>
            )}
          </div>
        )}
        {partyLinkWarnings && partyLinkWarnings.length > 0 && (
          <div className="mb-2 flex flex-col gap-0.5 rounded-lg border border-amber-500/45 bg-amber-950/25 px-2.5 py-1.5 text-[11px] text-amber-200">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-amber-300">
              Party Link Mismatch
            </span>
            {partyLinkWarnings.map((w) => (
              <div key={`${w.code}-${w.groupId ?? w.areaKey ?? ""}-${w.message}`}>
                ⚠ {w.message}
              </div>
            ))}
          </div>
        )}
        <div className="mb-1 flex items-center justify-between">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
            Party ({liveState.party.length}/6)
          </h3>
          {liveState.boxedCount > 0 && liveState.currentBox !== null && (
            <span className="text-[11px] text-slate-500">
              Active PC Box #{liveState.currentBox + 1}
            </span>
          )}
        </div>
        {liveState.party.length === 0 ? (
          <p className="text-xs text-slate-500">
            {liveState.scene === "title" || liveState.scene === "booting"
              ? "Load your save in BizHawk to display live party data."
              : "No Pokémon in party yet."}
          </p>
        ) : (
          <div className="grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
            {(() => {
              const violationByInstance = new Map(
                (levelCap?.violations ?? []).map((v) => [v.instanceKey, v]),
              );
              return liveState.party.map((mon) => {
                const capViolation = violationByInstance.get(mon.instanceKey);
                return (
                  <PokemonCard
                    key={`${mon.instanceKey}-${mon.slot}`}
                    mon={mon}
                    markedDead={deadInstanceKeys?.has(mon.instanceKey) ?? false}
                    linkedDeadLabel={linkedDeadLabelsByInstance?.get(mon.instanceKey) ?? null}
                    partyMismatchReason={partyMismatchesByInstance?.get(mon.instanceKey) ?? null}
                    spriteStyle={spriteStyle}
                    gameId={gameId}
                    badge={
                      capViolation
                        ? {
                            label: `OVER CAP (≤${capViolation.maxAllowedLevel})`,
                            tone: "bg-amber-500/20 text-amber-200 border border-amber-500/40",
                          }
                        : null
                    }
                  />
                );
              });
            })()}
          </div>
        )}
      </div>

      {liveState.boxedPokemon.length > 0 && (
        <details className="rounded-lg border border-slate-800/80 bg-slate-950/40 px-3 py-2 text-xs">
          <summary className="cursor-pointer select-none font-medium text-slate-300">
            Boxed Pokémon ({liveState.boxedPokemon.length})
          </summary>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {liveState.boxedPokemon.map((mon) => {
              const isDead = deadInstanceKeys?.has(mon.instanceKey) ?? false;
              const linkedLabel = linkedDeadLabelsByInstance?.get(mon.instanceKey) ?? null;
              return (
                <span
                  key={`${mon.instanceKey}-${mon.box}-${mon.slot}`}
                  className={`rounded border px-2 py-0.5 text-[11px] ${
                    isDead || linkedLabel === "LINKED DEAD" || linkedLabel === "LINK BROKEN"
                      ? "border-rose-500/40 bg-rose-950/30 text-rose-200 line-through"
                      : "border-slate-800 bg-slate-900 text-slate-200"
                  }`}
                >
                  {mon.displayName}
                  {mon.isShiny ? " ★" : ""}
                  {isDead ? " [DEAD]" : linkedLabel ? ` [${linkedLabel}]` : ""}
                  <span className="ml-1 text-slate-500">({mon.boxName})</span>
                </span>
              );
            })}
          </div>
        </details>
      )}
    </div>
  );
});
