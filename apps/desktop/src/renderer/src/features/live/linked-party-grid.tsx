import type { GameId, SpriteStyle } from "@lockin/domain";
import { AlertTriangle, Sparkles } from "lucide-react";
import { PokemonSprite } from "../../components/pokemon-sprite.tsx";
import { StatusTag } from "../../components/status-tag.tsx";
import { cn } from "../../components/ui/cn.ts";
import { Tooltip, TooltipTrigger, TooltipContent } from "../../components/ui/tooltip.tsx";
import type { LinkedPartySlotView, LinkedPartnerMonView } from "../../lib/linked-party.ts";
import {
  partnerMessage,
  partyJournalTab,
  partyMessage,
  type projectPartyRows,
} from "../../lib/run-display.ts";
import {
  formatGameName,
  formatPokemonDisplayName,
  genderGlyph,
} from "../../lib/pokemon-display.ts";
import { HealthBar } from "./health-bar.tsx";

function PartnerSpriteTile({
  partner,
  spriteStyle,
  gameId,
}: {
  readonly partner: LinkedPartnerMonView;
  readonly spriteStyle: SpriteStyle;
  readonly gameId: GameId | null;
}) {
  const isDead =
    partner.hp === 0 ||
    partner.status === "dead" ||
    partner.status === "linked_dead" ||
    partner.status === "link_broken" ||
    partner.status === "failed";
  const isGrace = partner.status === "linked_dead_grace";
  const hasHp =
    partner.connected &&
    partner.hp !== null &&
    partner.maxHp !== null &&
    partner.maxHp > 0 &&
    !partner.isEgg;

  const partnerLabel = partner.displayName
    ? formatPokemonDisplayName(partner.displayName, partner.speciesName)
    : partner.failedSpeciesName
      ? formatGameName(partner.failedSpeciesName)
      : null;
  const note = partnerMessage(partner);
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          className="relative flex w-full flex-col items-center rounded-md hover:bg-surface-2"
          aria-label={partner.memberName + " " + (partnerLabel ?? partner.status)}
        >
          {partner.speciesId !== null && (
            <PokemonSprite
              speciesId={partner.speciesId}
              speciesName={partner.speciesName ?? undefined}
              isEgg={partner.isEgg}
              isShiny={partner.isShiny}
              spriteStyle={spriteStyle}
              gameId={gameId}
              size={56}
              className={cn(
                "partner-art",
                (isDead || isGrace || !partner.connected) && "opacity-45 grayscale",
              )}
            />
          )}
          {hasHp && !isDead && <HealthBar compact hp={partner.hp} maxHp={partner.maxHp} />}
          {note ? (
            <span
              className={cn(
                "text-xs",
                isDead
                  ? "text-danger-fg"
                  : partner.status === "ignored"
                    ? "text-fg-muted"
                    : "text-warn-fg",
              )}
            >
              {note}
            </span>
          ) : partner.status === "empty" ? (
            <span className="text-xs text-fg-muted">Waiting</span>
          ) : null}
        </button>
      </TooltipTrigger>
      <TooltipContent>
        <div>
          {partner.memberName} {partnerLabel} {partner.level !== null && `Lv. ${partner.level}`}
        </div>
        {hasHp && (
          <div>
            {partner.hp}/{partner.maxHp} HP {partner.statusConditions.join(", ")}
          </div>
        )}
        {partner.primaryTypeName} {partner.mismatchReason ?? note} {!partner.connected && "Offline"}
      </TooltipContent>
    </Tooltip>
  );
}

export function LinkedPartyGrid({
  slots,
  rows,
  spriteStyle,
  gameId,
  onOpenJournal,
}: {
  readonly slots: readonly LinkedPartySlotView[];
  readonly rows: ReturnType<typeof projectPartyRows>;
  readonly spriteStyle: SpriteStyle;
  readonly gameId: GameId | null;
  readonly onOpenJournal: ((tab: "roster" | "graveyard") => void) | null;
}) {
  return (
    <div className={cn("lineup", rows.length > 0 && "with-links")}>
      {rows.length > 0 && (
        <div className="player-name">
          You{slots.some((s) => s.isActiveInBattle) && <small>In battle</small>}
        </div>
      )}
      {!slots.length && (
        <p className="col-span-6 py-6 text-fg-muted">No Pokémon in your party yet.</p>
      )}
      {slots.map((slot) => {
        const { mon } = slot;
        const note = partyMessage(slot);
        const retired = slot.deathState !== null && slot.deathState !== "retire_after_battle";
        return (
          <Tooltip key={mon.instanceKey}>
            <TooltipTrigger asChild>
              <button
                type="button"
                aria-disabled={!onOpenJournal}
                onClick={() => onOpenJournal?.(partyJournalTab(slot))}
                className="relative flex min-w-0 flex-col items-center rounded-lg px-1 pb-3 hover:bg-surface-2"
              >
                <div className="party-portrait relative grid w-full place-items-center">
                  <PokemonSprite
                    speciesId={mon.speciesId}
                    speciesName={mon.speciesName}
                    isShiny={mon.isShiny}
                    isEgg={mon.isEgg}
                    mode="animated"
                    spriteStyle={spriteStyle}
                    gameId={gameId}
                    size={128}
                    className={cn("party-art", retired && "opacity-45 grayscale")}
                  />
                  <div className="absolute top-2 right-0 flex flex-col gap-1">
                    {mon.isShiny && <Sparkles className="size-4 text-shiny" aria-label="Shiny" />}
                    {mon.statusConditions.map((condition) => (
                      <StatusTag key={condition} condition={condition} className="text-xs" />
                    ))}
                    {note && <AlertTriangle className="size-4 text-warn" />}
                  </div>
                </div>
                <span
                  className={cn(
                    "max-w-full truncate text-[clamp(14px,1.94cqw,19px)] font-semibold tracking-tight",
                    slot.isActiveInBattle && "in-battle",
                    slot.deathState && "text-danger-fg",
                  )}
                >
                  {formatPokemonDisplayName(mon.displayName, mon.speciesName)}
                </span>
                {!mon.isEgg && (
                  <>
                    <span
                      className={cn(
                        "text-sm text-fg-muted",
                        slot.capViolation && "font-semibold text-warn-fg",
                      )}
                    >
                      Lv. {mon.level}
                    </span>
                    {mon.maxHp > 0 && (
                      <div className="mt-2 w-4/5 text-sm font-medium tabular-nums">
                        <HealthBar hp={mon.hp} maxHp={mon.maxHp} />
                        <div className="mt-1">
                          {mon.hp} <span className="text-fg-muted">/ {mon.maxHp}</span>
                        </div>
                      </div>
                    )}
                  </>
                )}
              </button>
            </TooltipTrigger>
            <TooltipContent>
              <div>
                {formatGameName(mon.speciesName)} {genderGlyph(mon.gender)}{" "}
                {slot.areaLabel ? formatGameName(slot.areaLabel) : null}
              </div>
              {mon.abilityName && <div>{formatGameName(mon.abilityName)}</div>}
              {mon.heldItemName && <div>Holding {formatGameName(mon.heldItemName)}</div>}
              {note && <div className="whitespace-pre-line">{note}</div>}
              {onOpenJournal && <div>Open Journal</div>}
            </TooltipContent>
          </Tooltip>
        );
      })}
      {rows.map((row) => (
        <div key={row.id} className="party-row">
          <Tooltip>
            <TooltipTrigger asChild>
              <button type="button" className="player-name text-left">
                <span className="max-w-full truncate">{row.name}</span>
                <small className="max-w-full">{row.inBattle ? "In battle" : row.location}</small>
              </button>
            </TooltipTrigger>
            <TooltipContent>
              <div>{row.name}</div>
              {row.location && <div>{row.location}</div>}
              {row.badgeCount !== null && row.badgeCount !== undefined && (
                <div>Badges {row.badgeCount}</div>
              )}
              {row.enemies.length > 0 && (
                <div>
                  {row.enemies
                    .map((enemy) => `${formatGameName(enemy.speciesName)} Lv. ${enemy.level}`)
                    .join(", ")}
                </div>
              )}
            </TooltipContent>
          </Tooltip>
          {row.links.map((partner, i) => (
            <div key={slots[i]?.mon.instanceKey} className="grid min-h-[6.6cqw] place-items-center">
              {partner ? (
                <PartnerSpriteTile partner={partner} spriteStyle={spriteStyle} gameId={gameId} />
              ) : (
                <span className="text-xs text-fg-muted">Unlinked</span>
              )}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
