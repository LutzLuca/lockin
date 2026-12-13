import {
  formatFailedEncounterReason,
  type AreaChoice,
  type AreaSlotView,
  type AttemptTrackerView,
  type PlayerCorrectionPayload,
  type SoulLinkLinkedDeathDetail,
  type SoulLinkPokemonEffectiveStatus,
  type TrackedPokemonView,
} from "@lockin/domain";
import { AlertTriangle, HeartPulse, Pencil, RotateCcw, Skull, Sparkles } from "lucide-react";
import { useState } from "react";
import { PokeBallGlyph } from "../../components/pokeball-glyph.tsx";
import { PokemonSprite } from "../../components/pokemon-sprite.tsx";
import { Button } from "../../components/ui/button.tsx";
import { cn } from "../../components/ui/cn.ts";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu.tsx";
import { ClassifyPokemonPopover } from "./classify-pokemon-popover.tsx";
import { formatGameName, formatPokemonDisplayName } from "../../lib/pokemon-display.ts";
import {
  deriveDefaultSlotKind,
  formatLocationBadge,
  formatSlotBadge,
  type TrackerChallengeKilledTotals,
} from "./tracker-helpers.ts";

export type TrackerTab = "areas" | "roster" | "graveyard";

function formatGraveyardCause(
  mon: TrackedPokemonView,
  linkedStatus: SoulLinkPokemonEffectiveStatus | undefined,
  linkedDeathDetail: SoulLinkLinkedDeathDetail | undefined,
): string {
  if (mon.status === "dead" && mon.death) {
    if (mon.death.manual) {
      return mon.death.reason ? `Marked dead: ${mon.death.reason}` : "Marked dead manually";
    }
    const parts = ["Fainted"];
    if (mon.death.level !== null) parts.push(`at Lv.${mon.death.level}`);
    if (mon.death.opponentSpeciesName) {
      parts.push(`vs ${formatGameName(mon.death.opponentSpeciesName)}`);
    }
    if (mon.death.areaName) parts.push(`in ${formatGameName(mon.death.areaName)}`);
    return parts.join(" ");
  }
  if (linkedDeathDetail) {
    return `Linked loss: ${linkedDeathDetail.sourceMemberName}'s ${formatGameName(linkedDeathDetail.sourcePokemonName)} fainted`;
  }
  if (linkedStatus === "linked_dead") {
    return "Linked loss (partner fainted)";
  }
  if (linkedStatus === "link_broken") {
    return "Link broken";
  }
  return "Retired";
}

function CompactPokemonRow({
  mon,
  availableAreas,
  linkedStatus,
  linkedDeathDetail,
  graveyardMode = false,
  disabled,
  onCorrect,
}: {
  readonly mon: TrackedPokemonView;
  readonly availableAreas: readonly AreaChoice[];
  readonly linkedStatus?: SoulLinkPokemonEffectiveStatus | undefined;
  readonly linkedDeathDetail?: SoulLinkLinkedDeathDetail | undefined;
  readonly graveyardMode?: boolean;
  readonly disabled: boolean;
  readonly onCorrect: (payload: PlayerCorrectionPayload) => Promise<void>;
}) {
  const isLinkRetired = linkedStatus === "linked_dead" || linkedStatus === "link_broken";
  const isDead = mon.status === "dead" || isLinkRetired;
  const displayName = formatPokemonDisplayName(mon.displayName, mon.currentSpeciesName);
  const locBadge = formatLocationBadge(mon);

  return (
    <div
      className={cn(
        "flex items-center justify-between gap-3 rounded-lg border px-3.5 py-2 text-[13px]",
        isDead
          ? "border-danger-border/70 bg-danger-surface/25"
          : mon.unresolved
            ? "border-warn-border/70 bg-warn-surface/25"
            : mon.status === "ignored"
              ? "border-border/60 bg-surface/40 opacity-55"
              : "border-border bg-surface/80",
      )}
    >
      <div className="flex min-w-0 items-center gap-3">
        <PokemonSprite
          speciesId={mon.currentSpeciesId}
          speciesName={mon.currentSpeciesName}
          isShiny={mon.isShiny}
          isEgg={mon.isEgg}
          mode="icon"
          size={32}
          className={isDead ? "opacity-45 grayscale" : ""}
        />
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span
              className={cn(
                "truncate font-semibold",
                isDead ? "text-danger-fg line-through" : "text-fg",
              )}
            >
              {displayName}
            </span>
            {mon.isShiny && <Sparkles className="h-3.5 w-3.5 shrink-0 text-shiny" />}
            {!mon.isEgg && mon.level !== null && (
              <span className="font-mono text-xs text-fg-subtle tabular-nums">Lv.{mon.level}</span>
            )}
            {mon.warnings.length > 0 && (
              <span title={mon.warnings.join(" • ")}>
                <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-warn" />
              </span>
            )}
          </div>

          {graveyardMode ? (
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs">
              <span className="font-medium text-danger-fg">
                {formatGraveyardCause(mon, linkedStatus, linkedDeathDetail)}
              </span>
              <span className="text-fg-subtle">{formatSlotBadge(mon)}</span>
            </div>
          ) : (
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-fg-subtle">
              <span>{formatSlotBadge(mon)}</span>
              {locBadge && <span>{locBadge}</span>}
            </div>
          )}
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        {mon.status === "dead" ? (
          <Button
            size="sm"
            variant="ghost"
            disabled={disabled}
            onClick={() =>
              void onCorrect({
                type: "player_correction",
                action: "revive_pokemon",
                pokemonId: mon.pokemonId,
                reason: null,
              }).catch(() => undefined)
            }
          >
            <HeartPulse className="h-3.5 w-3.5 text-ok" />
            Revive
          </Button>
        ) : mon.status === "alive" && !isLinkRetired ? (
          <Button
            size="icon-xs"
            variant="ghost"
            disabled={disabled}
            title="Mark dead"
            aria-label={`Mark ${displayName} dead`}
            onClick={() =>
              void onCorrect({
                type: "player_correction",
                action: "mark_pokemon_dead",
                pokemonId: mon.pokemonId,
                reason: null,
              }).catch(() => undefined)
            }
          >
            <Skull className="h-3.5 w-3.5 text-fg-subtle hover:text-danger" />
          </Button>
        ) : null}

        {mon.status === "ignored" ? (
          <Button
            size="sm"
            variant="ghost"
            disabled={disabled}
            onClick={() =>
              void onCorrect({
                type: "player_correction",
                action: "classify_pokemon",
                pokemonId: mon.pokemonId,
                slotKind: deriveDefaultSlotKind(mon),
                areaKey: mon.areaKey,
                areaName: mon.areaName,
                ignore: false,
              }).catch(() => undefined)
            }
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Restore
          </Button>
        ) : (
          <ClassifyPokemonPopover
            mon={mon}
            availableAreas={availableAreas}
            disabled={disabled}
            onCorrect={onCorrect}
          />
        )}
      </div>
    </div>
  );
}

function TidyAreaCell({
  slot,
  pokemonById,
  disabled,
  onCorrect,
}: {
  readonly slot: AreaSlotView;
  readonly pokemonById: ReadonlyMap<string, TrackedPokemonView>;
  readonly disabled: boolean;
  readonly onCorrect: (payload: PlayerCorrectionPayload) => Promise<void>;
}) {
  const primary = slot.primaryPokemonId ? pokemonById.get(slot.primaryPokemonId) : undefined;
  const ballVariant =
    slot.status === "caught" ? "caught" : slot.status === "open" ? "open" : "blocked";

  return (
    <div className="flex items-center justify-between gap-2 rounded-lg hover:bg-surface-2 px-3 py-3 text-sm">
      <div className="flex min-w-0 items-center gap-2.5">
        <PokeBallGlyph variant={ballVariant} size={16} />
        <span className="truncate font-medium text-fg">{formatGameName(slot.areaName)}</span>
        {slot.encounterKind !== "wild" && (
          <span className="text-[11px] uppercase tracking-wider text-fg-subtle">
            {slot.encounterKind}
          </span>
        )}
      </div>

      <div className="flex min-w-0 shrink-0 items-center gap-2">
        {primary ? (
          <div className="flex items-center gap-1.5">
            <PokemonSprite
              speciesId={primary.currentSpeciesId}
              speciesName={primary.currentSpeciesName}
              isShiny={primary.isShiny}
              isEgg={primary.isEgg}
              mode="icon"
              size={26}
              className={primary.status === "dead" ? "opacity-45 grayscale" : ""}
            />
            <span
              className={cn(
                "max-w-36 truncate text-xs font-medium",
                primary.status === "dead" ? "text-danger-fg line-through" : "text-fg-muted",
              )}
            >
              {formatPokemonDisplayName(primary.displayName, primary.currentSpeciesName)}
            </span>
          </div>
        ) : slot.failedEncounter ? (
          <span className="max-w-44 truncate text-xs text-danger-fg/90">
            {formatFailedEncounterReason(
              slot.failedEncounter.outcome,
              formatGameName(slot.failedEncounter.speciesName),
            )}
          </span>
        ) : (
          <span className="text-xs text-fg-subtle">
            {slot.status === "open" ? "Open" : slot.status === "ignored" ? "Ignored" : "Failed"}
          </span>
        )}

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              size="icon-xs"
              variant="ghost"
              disabled={disabled}
              title="Correct encounter"
              aria-label={`Edit ${formatGameName(slot.areaName)} encounter`}
            >
              <Pencil className="h-3.5 w-3.5" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {slot.status !== "open" && (
              <DropdownMenuItem
                onSelect={() =>
                  void onCorrect({
                    type: "player_correction",
                    action: "override_area_slot",
                    areaKey: slot.areaKey,
                    encounterKind: slot.encounterKind,
                    status: "open",
                    reason: null,
                  })
                }
              >
                Reopen Area
              </DropdownMenuItem>
            )}
            {slot.status !== "failed" && (
              <DropdownMenuItem
                onSelect={() =>
                  void onCorrect({
                    type: "player_correction",
                    action: "override_area_slot",
                    areaKey: slot.areaKey,
                    encounterKind: slot.encounterKind,
                    status: "failed",
                    reason: null,
                  })
                }
              >
                Mark Failed
              </DropdownMenuItem>
            )}
            {slot.status !== "ignored" && (
              <DropdownMenuItem
                onSelect={() =>
                  void onCorrect({
                    type: "player_correction",
                    action: "override_area_slot",
                    areaKey: slot.areaKey,
                    encounterKind: slot.encounterKind,
                    status: "ignored",
                    reason: null,
                  })
                }
              >
                Ignore Area
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  );
}

export function TrackerPanel({
  title,
  view,
  linkedStatusByPokemonId,
  linkedDeathDetails,
  challengeTotals,
  busy,
  initialTab = "areas",
  embeddedInLive = false,
  onCorrect,
  onClose,
}: {
  readonly title: string;
  readonly view: AttemptTrackerView;
  readonly linkedStatusByPokemonId?:
    | Readonly<Record<string, SoulLinkPokemonEffectiveStatus>>
    | undefined;
  readonly linkedDeathDetails?: Readonly<Record<string, SoulLinkLinkedDeathDetail>> | undefined;
  readonly challengeTotals?: TrackerChallengeKilledTotals | null | undefined;
  readonly busy: boolean;
  readonly initialTab?: TrackerTab;
  readonly embeddedInLive?: boolean;
  readonly onCorrect: (payload: PlayerCorrectionPayload) => Promise<void>;
  readonly onClose?: () => void;
}) {
  const [tab, setTab] = useState<TrackerTab>(initialTab);
  const [pendingTargets, setPendingTargets] = useState<ReadonlySet<string>>(() => new Set());

  const runCorrection = async (payload: PlayerCorrectionPayload) => {
    const key =
      payload.action === "override_area_slot"
        ? `slot:${payload.areaKey}:${payload.encounterKind}`
        : payload.action === "set_challenge_started" ||
            payload.action === "set_rules" ||
            payload.action === "set_e4_items_used"
          ? "challenge"
          : `pokemon:${payload.pokemonId}`;
    setPendingTargets((prev) => new Set(prev).add(key));
    try {
      await onCorrect(payload);
    } finally {
      setPendingTargets((prev) => {
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
    }
  };

  const isTargetDisabled = (key: string) => busy || pendingTargets.has(key);

  const pokemonById = new Map(view.pokemon.map((p) => [p.pokemonId, p]));
  const unresolvedMons = view.pokemon.filter((m) => m.unresolved && m.status !== "ignored");
  const isEffectivelyDead = (mon: TrackedPokemonView) => {
    if (mon.status === "dead") return true;
    const eff = linkedStatusByPokemonId?.[mon.pokemonId];
    return eff === "linked_dead" || eff === "link_broken";
  };
  const resolvedAliveMons = view.pokemon.filter(
    (m) => m.status === "alive" && !m.unresolved && !isEffectivelyDead(m),
  );
  const resolvedDeadMons = view.pokemon.filter((m) => !m.unresolved && isEffectivelyDead(m));
  const ignoredMons = view.pokemon.filter((m) => m.status === "ignored");
  const partyMons = resolvedAliveMons.filter((m) => m.location === "party");
  const boxedMons = resolvedAliveMons.filter((m) => m.location === "boxed");
  const otherAliveMons = resolvedAliveMons.filter(
    (m) => m.location !== "party" && m.location !== "boxed",
  );

  return (
    <section className={cn("workspace-page flex flex-col gap-6", !embeddedInLive && "bg-bg")}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <h2 className="text-2xl font-semibold tracking-tight text-fg">{title}</h2>
          {!view.challengeStarted && (
            <Button
              size="sm"
              variant="outline"
              disabled={isTargetDisabled("challenge")}
              onClick={() =>
                void runCorrection({
                  type: "player_correction",
                  action: "set_challenge_started",
                  started: true,
                })
              }
            >
              Start Challenge
            </Button>
          )}
        </div>
        {onClose && (
          <Button size="sm" variant="ghost" onClick={onClose}>
            Close
          </Button>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          {(
            [
              { id: "areas", label: "Routes", count: view.areaSlots.length },
              { id: "roster", label: "Roster", count: resolvedAliveMons.length },
              { id: "graveyard", label: "Graveyard", count: resolvedDeadMons.length },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              aria-pressed={tab === item.id}
              onClick={() => setTab(item.id)}
              className={cn(
                "cursor-pointer rounded-md px-3 py-2 text-sm font-medium transition-colors",
                tab === item.id
                  ? "bg-primary/10 text-primary"
                  : "text-fg-muted hover:bg-surface-2 hover:text-fg",
              )}
            >
              {item.label}{" "}
              <span className="font-mono text-[11px] text-fg-subtle">{item.count}</span>
            </button>
          ))}
        </div>

        <div className="flex items-center gap-3 text-xs text-fg-subtle">
          <span className="font-mono tabular-nums">{view.excludedFamilyRootIds.length} dupes</span>
          {challengeTotals && challengeTotals.totalKilledMons > 0 && (
            <span className="font-mono text-danger-fg/85 tabular-nums">
              {challengeTotals.totalKilledMons} killed total
            </span>
          )}
        </div>
      </div>

      {unresolvedMons.length > 0 && (
        <div className="space-y-1.5 rounded-lg border border-warn-border bg-warn-surface/20 p-3">
          <div className="text-xs font-semibold uppercase tracking-wider text-warn-fg">
            Needs Classification ({unresolvedMons.length})
          </div>
          <div className="space-y-1.5">
            {unresolvedMons.map((mon) => (
              <CompactPokemonRow
                key={mon.pokemonId}
                mon={mon}
                availableAreas={view.availableAreas}
                linkedStatus={linkedStatusByPokemonId?.[mon.pokemonId]}
                linkedDeathDetail={linkedDeathDetails?.[mon.pokemonId]}
                disabled={isTargetDisabled(`pokemon:${mon.pokemonId}`)}
                onCorrect={runCorrection}
              />
            ))}
          </div>
        </div>
      )}

      {tab === "areas" && (
        <div>
          {view.areaSlots.length === 0 ? (
            <div className="px-4 py-8 text-center text-[13px] text-fg-subtle">
              No route encounters recorded yet.
            </div>
          ) : (
            <div className="-mx-3 grid grid-cols-1 gap-x-6 gap-y-1 md:grid-cols-2">
              {view.areaSlots.map((slot) => (
                <TidyAreaCell
                  key={slot.slotKey}
                  slot={slot}
                  pokemonById={pokemonById}
                  disabled={isTargetDisabled(`slot:${slot.areaKey}:${slot.encounterKind}`)}
                  onCorrect={runCorrection}
                />
              ))}
            </div>
          )}
        </div>
      )}

      {tab === "roster" && (
        <div className="space-y-4">
          {resolvedAliveMons.length === 0 && ignoredMons.length === 0 ? (
            <div className="px-4 py-8 text-center text-[13px] text-fg-subtle">
              No alive Pokémon recorded yet.
            </div>
          ) : (
            <>
              {partyMons.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-xs font-semibold uppercase tracking-wider text-fg-subtle">
                    Party ({partyMons.length})
                  </div>
                  <div className="space-y-1.5">
                    {partyMons.map((mon) => (
                      <CompactPokemonRow
                        key={mon.pokemonId}
                        mon={mon}
                        availableAreas={view.availableAreas}
                        linkedStatus={linkedStatusByPokemonId?.[mon.pokemonId]}
                        linkedDeathDetail={linkedDeathDetails?.[mon.pokemonId]}
                        disabled={isTargetDisabled(`pokemon:${mon.pokemonId}`)}
                        onCorrect={runCorrection}
                      />
                    ))}
                  </div>
                </div>
              )}

              {boxedMons.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-xs font-semibold uppercase tracking-wider text-fg-subtle">
                    Box ({boxedMons.length})
                  </div>
                  <div className="space-y-1.5">
                    {boxedMons.map((mon) => (
                      <CompactPokemonRow
                        key={mon.pokemonId}
                        mon={mon}
                        availableAreas={view.availableAreas}
                        linkedStatus={linkedStatusByPokemonId?.[mon.pokemonId]}
                        linkedDeathDetail={linkedDeathDetails?.[mon.pokemonId]}
                        disabled={isTargetDisabled(`pokemon:${mon.pokemonId}`)}
                        onCorrect={runCorrection}
                      />
                    ))}
                  </div>
                </div>
              )}

              {otherAliveMons.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-xs font-semibold uppercase tracking-wider text-fg-subtle">
                    Other ({otherAliveMons.length})
                  </div>
                  <div className="space-y-1.5">
                    {otherAliveMons.map((mon) => (
                      <CompactPokemonRow
                        key={mon.pokemonId}
                        mon={mon}
                        availableAreas={view.availableAreas}
                        linkedStatus={linkedStatusByPokemonId?.[mon.pokemonId]}
                        linkedDeathDetail={linkedDeathDetails?.[mon.pokemonId]}
                        disabled={isTargetDisabled(`pokemon:${mon.pokemonId}`)}
                        onCorrect={runCorrection}
                      />
                    ))}
                  </div>
                </div>
              )}

              {ignoredMons.length > 0 && (
                <details className="rounded-lg border border-border bg-surface/40 p-3">
                  <summary className="cursor-pointer text-xs font-medium text-fg-subtle select-none hover:text-fg">
                    Ignored ({ignoredMons.length})
                  </summary>
                  <div className="mt-2 space-y-1.5">
                    {ignoredMons.map((mon) => (
                      <CompactPokemonRow
                        key={mon.pokemonId}
                        mon={mon}
                        availableAreas={view.availableAreas}
                        disabled={isTargetDisabled(`pokemon:${mon.pokemonId}`)}
                        onCorrect={runCorrection}
                      />
                    ))}
                  </div>
                </details>
              )}
            </>
          )}
        </div>
      )}

      {tab === "graveyard" && (
        <div className="space-y-3">
          {resolvedDeadMons.length === 0 ? (
            <div className="px-4 py-8 text-center text-[13px] text-fg-subtle">
              No deaths recorded in this run.
            </div>
          ) : (
            <div className="space-y-1.5">
              {resolvedDeadMons.map((mon) => (
                <CompactPokemonRow
                  key={mon.pokemonId}
                  mon={mon}
                  availableAreas={view.availableAreas}
                  linkedStatus={linkedStatusByPokemonId?.[mon.pokemonId]}
                  linkedDeathDetail={linkedDeathDetails?.[mon.pokemonId]}
                  graveyardMode
                  disabled={isTargetDisabled(`pokemon:${mon.pokemonId}`)}
                  onCorrect={runCorrection}
                />
              ))}
            </div>
          )}

          {view.wipes.length > 0 && (
            <div className="rounded-lg border border-border bg-surface/60 p-3 text-xs">
              <div className="mb-1.5 font-semibold uppercase tracking-wider text-fg-subtle">
                Party Wipes ({view.wipes.length})
              </div>
              <div className="space-y-1">
                {view.wipes.map((wipe) => (
                  <div key={wipe.eventId} className="flex items-center justify-between">
                    <span className={wipe.enforced ? "text-danger-fg" : "text-fg-muted"}>
                      {wipe.areaName ? formatGameName(wipe.areaName) : "Unknown location"} (
                      {wipe.faintedPokemonIds.length} fainted)
                    </span>
                    <span className="text-fg-subtle">
                      {wipe.enforced ? "Enforced" : "Pre-challenge"}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
