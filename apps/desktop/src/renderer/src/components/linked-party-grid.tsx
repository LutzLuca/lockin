import type { DecodedPartyPokemon, GameId, SpriteStyle } from "@lockin/domain";
import { AlertTriangle, Link2, Link2Off, Skull, Sparkles } from "lucide-react";
import { memo } from "react";
import type { LinkedPartnerMonView, LinkedPartySlotView } from "../lib/linked-party.ts";
import { PokemonSprite } from "./pokemon-sprite.tsx";
import { StatusTag } from "./status-tag.tsx";
import { cn } from "./ui/cn.ts";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover.tsx";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip.tsx";

function hpBarTone(hp: number, maxHp: number): string {
  if (hp <= 0) return "bg-danger";
  const pct = maxHp > 0 ? hp / maxHp : 0;
  if (pct <= 0.2) return "bg-danger";
  if (pct <= 0.5) return "bg-warn";
  return "bg-ok";
}

function genderGlyph(gender: DecodedPartyPokemon["gender"]): string {
  if (gender === "male") return "♂";
  if (gender === "female") return "♀";
  return "";
}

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
    partner.status === "dead" ||
    partner.status === "linked_dead" ||
    partner.status === "link_broken" ||
    partner.status === "failed";
  const isGrace = partner.status === "linked_dead_grace";
  const hasHp =
    partner.hp !== null && partner.maxHp !== null && partner.maxHp > 0 && !partner.isEgg;
  const pct =
    partner.hp !== null && partner.maxHp !== null && partner.maxHp > 0 && !partner.isEgg
      ? Math.max(0, Math.min(100, Math.round((partner.hp / partner.maxHp) * 100)))
      : 0;
  const isFainted = hasHp && partner.hp === 0;
  const hasWarn = Boolean(partner.mismatchReason || partner.overLevelCap || isGrace);

  const tooltipLines = [
    `${partner.memberName}${partner.connected ? "" : " (offline)"}`,
    partner.displayName
      ? `${partner.displayName}${partner.speciesName && partner.speciesName.toLowerCase() !== partner.displayName.toLowerCase() ? ` (${partner.speciesName})` : ""}${partner.level !== null ? ` · Lv.${partner.level}` : ""}`
      : partner.status === "failed"
        ? `Failed${partner.failedSpeciesName ? ` (${partner.failedSpeciesName})` : ""}`
        : "Not caught yet",
    hasHp
      ? `HP ${partner.hp}/${partner.maxHp}${partner.statusConditions.length > 0 ? ` · ${partner.statusConditions.join(", ").toUpperCase()}` : ""}`
      : partner.pokemonId
        ? partner.inParty
          ? "In party"
          : "In PC box"
        : null,
    partner.primaryTypeName ? `Type: ${partner.primaryTypeName}` : null,
    partner.overLevelCap ? "Over level cap" : null,
    partner.mismatchReason,
  ].filter((x): x is string => Boolean(x));

  const ownerInitial = partner.memberName.trim().slice(0, 1).toUpperCase();

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={tooltipLines.join(", ")}
          className={cn(
            "relative flex h-[62px] w-[58px] shrink-0 cursor-default flex-col items-center justify-center rounded-md border focus-visible:ring-1 focus-visible:ring-fg-muted focus-visible:outline-none",
            isDead
              ? "border-danger-border/80 bg-danger-surface/65"
              : hasWarn
                ? "border-warn-border/80 bg-warn-surface/65"
                : "border-border/80 bg-bg/75",
            !partner.connected && !isDead && "opacity-70",
            !partner.inParty && partner.pokemonId && !isDead && !hasWarn && "opacity-75",
          )}
        >
          {ownerInitial && (
            <span className="absolute top-1 left-1.5 font-mono text-[9px] leading-none font-semibold text-fg-subtle select-none">
              {ownerInitial}
            </span>
          )}
          {partner.speciesId !== null ? (
            <PokemonSprite
              speciesId={partner.speciesId}
              speciesName={partner.speciesName ?? undefined}
              isShiny={partner.isShiny}
              isEgg={partner.isEgg}
              mode="static"
              spriteStyle={spriteStyle}
              gameId={gameId}
              size={42}
              className={isDead || isFainted ? "opacity-45 grayscale" : ""}
            />
          ) : (
            <span className="font-mono text-xs text-fg-subtle">
              {partner.status === "failed" ? "x" : "o"}
            </span>
          )}

          {partner.hp !== null && partner.maxHp !== null && partner.maxHp > 0 && !partner.isEgg && (
            <div className="mt-0.5 h-[3px] w-10 overflow-hidden rounded-[1px] bg-surface-3">
              <div
                className={cn("h-full", hpBarTone(partner.hp, partner.maxHp))}
                style={{ width: `${pct}%` }}
              />
            </div>
          )}

          {isDead && <Skull className="absolute top-1 right-1 h-3 w-3 text-danger" />}
          {!isDead && hasWarn && (
            <AlertTriangle className="absolute top-1 right-1 h-3 w-3 text-warn" />
          )}
          {!isDead && !hasWarn && partner.statusConditions[0] && (
            <span className="absolute top-1 right-1 h-1.5 w-1.5 rounded-full bg-warn" />
          )}
        </button>
      </TooltipTrigger>
      <TooltipContent side="top" className="space-y-0.5">
        {tooltipLines.map((line, i) => (
          <div key={line} className={i === 0 ? "font-semibold text-fg" : "text-fg-muted"}>
            {line}
          </div>
        ))}
      </TooltipContent>
    </Tooltip>
  );
}

function PartySlotCell({
  slot,
  partnerSlotsCount,
  spriteStyle,
  gameId,
  borderClassName,
}: {
  readonly slot: LinkedPartySlotView;
  readonly partnerSlotsCount: number;
  readonly spriteStyle: SpriteStyle;
  readonly gameId: GameId | null;
  readonly borderClassName: string;
}) {
  const { mon } = slot;
  const pct =
    mon.maxHp > 0 ? Math.max(0, Math.min(100, Math.round((mon.hp / mon.maxHp) * 100))) : 0;
  const isHardDead =
    slot.deathState === "dead" ||
    slot.deathState === "linked_dead" ||
    slot.deathState === "link_broken";
  const isFainted = slot.deathState === "fainted";
  const isWarn =
    slot.deathState === "retire_after_battle" ||
    Boolean(slot.capViolation) ||
    Boolean(slot.mismatchReason) ||
    Boolean(slot.primaryTypeConflict);

  const showSpeciesSub =
    !mon.isEgg && mon.displayName.toLowerCase() !== mon.speciesName.toLowerCase();

  const surfaceClass =
    isHardDead || isFainted
      ? "bg-danger-surface/30 shadow-[inset_3px_0_0_0_var(--danger)]"
      : isWarn
        ? "bg-warn-surface/25 shadow-[inset_3px_0_0_0_var(--warn)]"
        : slot.isActiveInBattle
          ? "bg-info-surface/35 shadow-[inset_3px_0_0_0_var(--info)]"
          : "bg-surface";

  const warningText =
    slot.deathState === "retire_after_battle"
      ? (slot.linkedDeathReason ?? "Linked partner fainted: retire after battle")
      : (slot.mismatchReason ?? slot.primaryTypeConflict ?? null);

  return (
    <div
      className={cn(
        "flex min-h-[98px] items-center justify-between gap-3.5 px-4 py-3",
        surfaceClass,
        borderClassName,
      )}
    >
      <div className="flex min-w-0 flex-1 items-center gap-3.5">
        <PokemonSprite
          speciesId={mon.speciesId}
          speciesName={mon.speciesName}
          isShiny={mon.isShiny}
          isEgg={mon.isEgg}
          mode="animated"
          spriteStyle={spriteStyle}
          gameId={gameId}
          size={72}
          className={isHardDead || isFainted ? "opacity-45 grayscale" : ""}
        />

        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <span
                className={cn(
                  "truncate text-[15px] font-semibold leading-tight",
                  isHardDead ? "text-danger-fg line-through" : "text-fg",
                )}
              >
                {mon.displayName}
              </span>
              {!mon.isEgg && genderGlyph(mon.gender) && (
                <span
                  className={cn(
                    "shrink-0 text-xs",
                    mon.gender === "male" ? "text-info" : "text-[#e584a7]",
                  )}
                >
                  {genderGlyph(mon.gender)}
                </span>
              )}
              {mon.isShiny && <Sparkles className="h-3.5 w-3.5 shrink-0 text-shiny" />}
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              {isHardDead && (
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-danger">
                  <Skull className="h-3.5 w-3.5" />
                  {slot.deathState === "link_broken" ? "Broken" : "Dead"}
                </span>
              )}

              {!isHardDead && warningText && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span className="inline-flex items-center text-warn">
                      {slot.mismatchReason ? (
                        <Link2Off className="h-3.5 w-3.5" />
                      ) : (
                        <AlertTriangle className="h-3.5 w-3.5" />
                      )}
                    </span>
                  </TooltipTrigger>
                  <TooltipContent>{warningText}</TooltipContent>
                </Tooltip>
              )}

              {!mon.isEgg &&
                (slot.capViolation ? (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <span className="font-mono text-[13px] font-semibold text-warn tabular-nums underline decoration-warn/70 underline-offset-2">
                        Lv.{mon.level}
                      </span>
                    </TooltipTrigger>
                    <TooltipContent>{slot.capViolation.reason}</TooltipContent>
                  </Tooltip>
                ) : (
                  <span className="font-mono text-[13px] text-fg-muted tabular-nums">
                    Lv.{mon.level}
                  </span>
                ))}
            </div>
          </div>

          {!mon.isEgg ? (
            <>
              <div className="mt-2 flex items-center gap-2.5">
                <div className="h-1.5 w-full max-w-48 overflow-hidden rounded-[2px] bg-surface-3">
                  <div
                    className={cn(
                      "h-full transition-[width] duration-150",
                      isHardDead ? "bg-danger/70" : hpBarTone(mon.hp, mon.maxHp),
                    )}
                    style={{ width: `${pct}%` }}
                  />
                </div>
                <span className="shrink-0 font-mono text-xs text-fg-muted tabular-nums">
                  {mon.hp}/{mon.maxHp}
                </span>
              </div>

              <div className="mt-1.5 flex items-center gap-2 text-xs text-fg-subtle">
                {mon.statusConditions.map((cond) => (
                  <StatusTag key={cond} condition={cond} />
                ))}
                {slot.linkedDeathReason &&
                (isHardDead || slot.deathState === "retire_after_battle") ? (
                  <span
                    className={cn(
                      "truncate font-medium",
                      isHardDead ? "text-danger-fg" : "text-warn-fg",
                    )}
                  >
                    {slot.linkedDeathReason}
                  </span>
                ) : (
                  <>
                    {showSpeciesSub && <span className="truncate">{mon.speciesName}</span>}
                    {showSpeciesSub && slot.areaLabel && <span>·</span>}
                    {slot.areaLabel && <span className="truncate">{slot.areaLabel}</span>}
                  </>
                )}
              </div>
            </>
          ) : (
            <div className="mt-1.5 text-xs text-fg-subtle">
              Egg{slot.areaLabel ? ` · ${slot.areaLabel}` : ""}
            </div>
          )}
        </div>
      </div>

      {slot.isSoulLink && partnerSlotsCount > 0 && (
        <div
          className="flex shrink-0 items-center gap-2 border-l border-border/80 pl-3"
          style={{
            minWidth: partnerSlotsCount >= 2 ? 152 : 86,
          }}
        >
          {slot.mismatchReason || slot.deathState === "link_broken" ? (
            <Link2Off className="h-3.5 w-3.5 shrink-0 text-warn" />
          ) : (
            <Link2 className="h-3.5 w-3.5 shrink-0 text-fg-subtle" />
          )}

          {slot.visiblePartners.length > 0 ? (
            <div className="flex items-center gap-1.5">
              {slot.visiblePartners.map((partner) => (
                <PartnerSpriteTile
                  key={partner.memberId}
                  partner={partner}
                  spriteStyle={spriteStyle}
                  gameId={gameId}
                />
              ))}

              {slot.overflowPartners.length > 0 && (
                <Popover>
                  <PopoverTrigger asChild>
                    <button
                      type="button"
                      title={`${slot.overflowPartners.length} more linked partner${slot.overflowPartners.length === 1 ? "" : "s"}`}
                      className="inline-flex h-[62px] w-7 shrink-0 cursor-pointer items-center justify-center rounded-md border border-border bg-surface-2 font-mono text-xs font-semibold text-fg-muted hover:bg-surface-3 hover:text-fg"
                    >
                      +{slot.overflowPartners.length}
                    </button>
                  </PopoverTrigger>
                  <PopoverContent align="end" className="w-64 p-2.5">
                    <div className="mb-2 text-xs font-semibold text-fg">
                      Linked Partners · {slot.areaLabel ?? slot.mon.displayName}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {[...slot.visiblePartners, ...slot.overflowPartners].map((partner) => (
                        <div key={partner.memberId} className="flex flex-col items-center gap-0.5">
                          <PartnerSpriteTile
                            partner={partner}
                            spriteStyle={spriteStyle}
                            gameId={gameId}
                          />
                          <span className="max-w-14 truncate text-[11px] text-fg-muted">
                            {partner.memberName}
                          </span>
                        </div>
                      ))}
                    </div>
                  </PopoverContent>
                </Popover>
              )}
            </div>
          ) : (
            <span className="text-xs text-fg-subtle">Unlinked</span>
          )}
        </div>
      )}
    </div>
  );
}

export const LinkedPartyGrid = memo(function LinkedPartyGrid({
  slots,
  partnerSlotsCount,
  spriteStyle,
  gameId,
  emptyMessage,
}: {
  readonly slots: readonly LinkedPartySlotView[];
  readonly partnerSlotsCount: number;
  readonly spriteStyle: SpriteStyle;
  readonly gameId: GameId | null;
  readonly emptyMessage: string;
}) {
  if (slots.length === 0) {
    return (
      <div className="rounded-lg border border-border bg-surface/50 px-4 py-10 text-center text-[13px] text-fg-subtle">
        {emptyMessage}
      </div>
    );
  }

  const lastRowStartDesktop = slots.length % 2 === 0 ? slots.length - 2 : slots.length - 1;

  return (
    <div className="overflow-hidden rounded-lg border border-border bg-surface">
      <div className="grid grid-cols-1 md:grid-cols-2">
        {slots.map((slot, index) => {
          const isLastMobile = index === slots.length - 1;
          const isLastRowDesktop = index >= lastRowStartDesktop;
          const needsRightBorder = slots.length > 1 && index % 2 === 0;
          const borderClassName = cn(
            !isLastMobile && "border-b border-border/70",
            isLastRowDesktop && "md:border-b-0",
            needsRightBorder && "md:border-r md:border-border/70",
          );
          return (
            <PartySlotCell
              key={`${slot.mon.instanceKey}-${slot.mon.slot}`}
              slot={slot}
              partnerSlotsCount={partnerSlotsCount}
              spriteStyle={spriteStyle}
              gameId={gameId}
              borderClassName={borderClassName}
            />
          );
        })}
      </div>
    </div>
  );
});
