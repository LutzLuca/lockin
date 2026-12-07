import type {
  AttemptTrackerView,
  GameId,
  LiveGameState,
  LiveLevelCapView,
  SoulLinkGroupStatus,
  SoulLinkRoomSnapshot,
} from "@lockin/domain";
import {
  AlertTriangle,
  Award,
  ChevronDown,
  ChevronRight,
  Compass,
  Link2,
  Link2Off,
  LocateFixed,
  PanelRight,
  Swords,
  WifiOff,
  X,
} from "lucide-react";
import { memo, useCallback, useMemo, useState } from "react";
import { BadgeSprite } from "../../components/badge-sprite.tsx";
import { PokeBallGlyph } from "../../components/pokeball-glyph.tsx";
import { PokemonSprite } from "../../components/pokemon-sprite.tsx";
import { cn } from "../../components/ui/cn.ts";
import { projectRegionMap } from "../../lib/maps/projector.ts";
import { getRegionMapSpec } from "../../lib/maps/registry.ts";
import type {
  MapViewBox,
  ProjectedMapLinkPair,
  ProjectedMapNode,
  ProjectedMapPokemonSummary,
  ProjectedPartnerSummary,
} from "../../lib/maps/types.ts";
import { PARTNER_PIN_COLORS, RegionMapCanvas, type HoveredMapCell } from "./region-map-canvas.tsx";

type EncounterBrowserTab = "open" | "caught" | "failed";

const KIND_LABELS: Readonly<Record<ProjectedMapNode["kind"], string>> = {
  city: "City",
  route: "Route",
  dungeon: "Area",
};

const LINK_STATUS_LABELS: Readonly<Record<SoulLinkGroupStatus, string>> = {
  linked: "Linked",
  waiting_partner: "Waiting",
  linked_dead: "Linked Dead",
  broken_failed: "Broken",
  ignored: "Ignored",
};

function nodeToCell(subMapId: string, node: ProjectedMapNode): HoveredMapCell {
  return {
    subMapId,
    x: node.x,
    y: node.y,
    locationIds: [node.locationId],
  };
}

function EncounterLegendRow({
  openCount,
  caughtCount,
  failedCount,
  showCounts = false,
}: {
  readonly openCount: number;
  readonly caughtCount: number;
  readonly failedCount: number;
  readonly showCounts?: boolean;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px] text-fg-muted">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-[2px] border border-[#38bdf8] bg-[#38bdf8]/35" />
          Open
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-[2px] border border-[#4ade80] bg-[#22c55e]/55" />
          Caught
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-[2px] border border-[#f87171] bg-[#ef4444]/55" />
          Failed
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rotate-45 rounded-[1px] bg-fg-muted" />
          Dungeon
        </span>
      </div>
      {showCounts && (
        <div className="flex items-center gap-2 font-mono text-[11px] tabular-nums">
          <span className="text-info-fg">{openCount} open</span>
          <span className="text-ok-fg">{caughtCount} caught</span>
          {failedCount > 0 && <span className="text-danger-fg">{failedCount} failed</span>}
        </div>
      )}
    </div>
  );
}

function CaughtPokemonRow({
  pokemon,
  prefixLabel,
  size = "docked",
}: {
  readonly pokemon: ProjectedMapPokemonSummary;
  readonly prefixLabel?: string;
  readonly size?: "tooltip" | "docked";
}) {
  const isRetired = pokemon.status === "dead" || pokemon.linkedDead;
  const statusLabel =
    pokemon.status === "dead"
      ? "Dead"
      : pokemon.linkedDead
        ? "Linked Dead"
        : (prefixLabel ?? "Caught");
  const spriteSize = size === "docked" ? (prefixLabel ? 32 : 40) : 30;
  return (
    <div
      className={cn(
        "flex items-center gap-2",
        size === "docked" &&
          !prefixLabel &&
          cn(
            "rounded-md border px-2.5 py-1.5",
            isRetired
              ? "border-danger-border/50 bg-danger-surface/30"
              : "border-ok-border/45 bg-ok-surface/25",
          ),
      )}
    >
      <PokemonSprite
        speciesId={pokemon.speciesId}
        speciesName={pokemon.speciesName}
        isShiny={pokemon.isShiny}
        mode="icon"
        size={spriteSize}
        className={isRetired ? "opacity-50 grayscale" : ""}
      />
      <div className="min-w-0">
        <div
          className={cn(
            "truncate font-semibold",
            size === "docked" ? "text-[13px]" : "text-xs",
            isRetired ? "text-danger-fg line-through" : "text-ok-fg",
          )}
        >
          {pokemon.displayName}
        </div>
        <div className="text-[11px] text-fg-subtle">
          {prefixLabel && isRetired ? `${prefixLabel} · ${statusLabel}` : statusLabel}
        </div>
      </div>
    </div>
  );
}

function SoulLinkPairSection({
  pair,
  compact = false,
}: {
  readonly pair: ProjectedMapLinkPair;
  readonly compact?: boolean;
}) {
  const isBroken = pair.status === "broken_failed" || pair.status === "linked_dead";
  return (
    <div className="space-y-1.5 border-t border-border/70 pt-2">
      <div className="flex items-center justify-between gap-2 text-[10px]">
        <span className="inline-flex items-center gap-1 font-medium tracking-wide text-fg-subtle uppercase">
          {isBroken ? (
            <Link2Off className="h-3 w-3 text-danger" />
          ) : (
            <Link2 className="h-3 w-3 text-fg-subtle" />
          )}
          Soul Link
        </span>
        <span
          className={cn(
            "font-medium",
            isBroken
              ? "text-danger-fg"
              : pair.status === "linked"
                ? "text-ok-fg"
                : "text-fg-subtle",
          )}
        >
          {LINK_STATUS_LABELS[pair.status]}
        </span>
      </div>

      {pair.partners.map((slot) => {
        const retired =
          slot.status === "dead" ||
          slot.status === "linked_dead" ||
          slot.status === "link_broken" ||
          slot.status === "failed";
        return (
          <div key={slot.memberId} className="flex items-center gap-2 text-xs">
            {slot.speciesId !== null ? (
              <PokemonSprite
                speciesId={slot.speciesId}
                speciesName={slot.speciesName ?? undefined}
                isShiny={slot.isShiny}
                mode="icon"
                size={compact ? 24 : 30}
                className={retired ? "opacity-50 grayscale" : ""}
              />
            ) : (
              <PokeBallGlyph
                variant={slot.status === "failed" ? "blocked" : "open"}
                size={compact ? 15 : 18}
              />
            )}
            <span className="shrink-0 text-fg-subtle">{slot.displayName}:</span>
            <span
              className={cn(
                "truncate font-medium",
                retired ? "text-danger-fg line-through" : "text-fg",
              )}
            >
              {slot.pokemonName ??
                slot.speciesName ??
                (slot.status === "failed"
                  ? `Failed${slot.failedSpeciesName ? ` (${slot.failedSpeciesName})` : ""}`
                  : "Not caught")}
            </span>
          </div>
        );
      })}
    </div>
  );
}

function MapAreaDetails({
  node,
  showEncounters,
  showGyms,
  variant,
}: {
  readonly node: ProjectedMapNode;
  readonly showEncounters: boolean;
  readonly showGyms: boolean;
  readonly variant: "tooltip" | "docked";
}) {
  const isDocked = variant === "docked";
  const showEncounterSection =
    ((showEncounters || node.isPlayerHere) && node.encounterStatus !== "none") ||
    node.encounterStatus === "caught" ||
    node.encounterStatus === "failed" ||
    node.encounterStatus === "unresolved" ||
    node.hasUnresolved ||
    node.secondaryEncounters.length > 0;

  const gym = showGyms ? node.gym : null;

  return (
    <div className={isDocked ? "space-y-2.5" : "space-y-1.5"}>
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span
            className={cn(
              "truncate font-semibold text-fg",
              isDocked ? "text-[15px] leading-tight" : "text-[13px]",
            )}
          >
            {node.displayName}
          </span>
          {node.isPlayerHere && (
            <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-info-border/70 bg-info-surface/75 px-2 py-0.5 text-[10px] font-semibold text-info-fg">
              <span className="h-1.5 w-1.5 rounded-full bg-info" />
              You are here
            </span>
          )}
        </div>
        <span className="shrink-0 rounded bg-surface-2 px-1.5 py-0.5 text-[10px] font-medium tracking-wide text-fg-subtle uppercase">
          {KIND_LABELS[node.kind]}
        </span>
      </div>

      {node.partnersHere.length > 0 && (
        <div className="space-y-1 border-t border-border/70 pt-2">
          {node.partnersHere.map((partner) => (
            <div key={partner.memberId} className="space-y-0.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-fg">
                  {partner.displayName}
                  {!partner.connected && (
                    <span className="ml-1 font-normal text-fg-subtle">(offline)</span>
                  )}
                </span>
                {partner.badgeCount !== null && (
                  <span className="font-mono text-[11px] text-fg-subtle tabular-nums">
                    {partner.badgeCount}/8
                  </span>
                )}
              </div>
              {partner.battleEnemySummary && (
                <div className="flex items-center gap-1.5 text-[11px] text-info-fg">
                  <Swords className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{partner.battleEnemySummary}</span>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {showEncounterSection && (
        <div className={cn("space-y-1.5", !isDocked && "border-t border-border/70 pt-1.5")}>
          {node.encounterStatus === "open" && (
            <div
              className={cn(
                "flex items-center gap-2 text-info-fg",
                isDocked
                  ? "rounded-md border border-info-border/45 bg-info-surface/35 px-2.5 py-2 text-xs font-medium"
                  : "text-xs",
              )}
            >
              <PokeBallGlyph variant="open" size={isDocked ? 20 : 16} />
              <span>Encounter available</span>
            </div>
          )}
          {node.encounterStatus === "caught" &&
            (node.caughtPokemon ? (
              <CaughtPokemonRow pokemon={node.caughtPokemon} size={variant} />
            ) : (
              <div
                className={cn(
                  "flex items-center gap-2 text-ok-fg",
                  isDocked
                    ? "rounded-md border border-ok-border/45 bg-ok-surface/25 px-2.5 py-2 text-xs font-medium"
                    : "text-xs",
                )}
              >
                <PokeBallGlyph variant="caught" size={isDocked ? 20 : 16} />
                <span>Encounter caught</span>
              </div>
            ))}
          {node.encounterStatus === "failed" && (
            <div
              className={cn(
                "flex items-center gap-2 text-danger-fg",
                isDocked
                  ? "rounded-md border border-danger-border/50 bg-danger-surface/30 px-2.5 py-2 text-xs font-medium"
                  : "text-xs",
              )}
            >
              <PokeBallGlyph variant="blocked" size={isDocked ? 20 : 16} />
              <span>
                Encounter failed{node.failedSpeciesName ? ` (${node.failedSpeciesName})` : ""}
              </span>
            </div>
          )}
          {(node.encounterStatus === "unresolved" || node.hasUnresolved) && (
            <div
              className={cn(
                "flex items-center gap-2 text-warn-fg",
                isDocked
                  ? "rounded-md border border-warn-border/50 bg-warn-surface/30 px-2.5 py-2 text-xs font-medium"
                  : "text-xs",
              )}
            >
              <AlertTriangle className={cn("shrink-0", isDocked ? "h-4 w-4" : "h-3.5 w-3.5")} />
              <span>Needs classification</span>
            </div>
          )}
          {node.secondaryEncounters.map((sec) => (
            <CaughtPokemonRow
              key={`${sec.kindLabel}-${sec.pokemon.speciesId}-${sec.pokemon.displayName}`}
              pokemon={sec.pokemon}
              prefixLabel={sec.kindLabel}
              size={variant}
            />
          ))}
        </div>
      )}

      {node.soulLinkPair && <SoulLinkPairSection pair={node.soulLinkPair} compact={!isDocked} />}

      {gym && (
        <div
          className={cn(
            "flex items-center gap-2.5 border-t border-border/70 pt-2",
            isDocked && "rounded-md border border-border/70 bg-surface/60 px-2.5 py-2",
          )}
        >
          {gym.badgeId !== null ? (
            <BadgeSprite
              badgeId={gym.badgeId}
              badgeName={gym.badgeName}
              size={isDocked ? 32 : 24}
              className={gym.status === "locked" ? "opacity-40 grayscale" : ""}
            />
          ) : (
            <Award className={cn("shrink-0 text-shiny", isDocked ? "h-6 w-6" : "h-5 w-5")} />
          )}
          <div className="min-w-0 space-y-0.5 text-xs">
            <div className="font-semibold text-fg">
              {gym.isLeague ? gym.badgeName : `${gym.badgeName} Badge`}
              <span className="ml-1.5 font-normal text-fg-subtle">
                {gym.status === "earned" ? "Earned" : gym.status === "next" ? "Next" : "Upcoming"}
              </span>
            </div>
            {gym.isLeague && gym.nextTargetName && gym.nextTargetAceLevel !== null ? (
              <>
                <div className="text-[11px] text-fg-muted">
                  Next: {gym.nextTargetName} ({gym.nextTargetRole}) · Lv.{gym.nextTargetAceLevel}
                </div>
                <div className="text-[10px] text-fg-subtle">Champion Lv.{gym.aceLevel}</div>
              </>
            ) : (
              <div className="text-[11px] text-fg-muted">
                {gym.leaderName} · {gym.specialty} · Lv.{gym.aceLevel}
              </div>
            )}
            {gym.effectiveAceCap !== null && (
              <div className="font-mono text-[10px] text-fg-subtle tabular-nums">
                Cap:{" "}
                {gym.effectiveRestCap !== null && gym.effectiveRestCap !== gym.effectiveAceCap
                  ? `Ace ${gym.effectiveAceCap} · Rest ${gym.effectiveRestCap}`
                  : `Lv.${gym.effectiveAceCap}`}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function MapCellTooltip({
  cell,
  nodes,
  viewBox,
  showEncounters,
  showGyms,
}: {
  readonly cell: HoveredMapCell;
  readonly nodes: readonly ProjectedMapNode[];
  readonly viewBox: MapViewBox;
  readonly showEncounters: boolean;
  readonly showGyms: boolean;
}) {
  const leftPct = ((cell.x - viewBox.x) / viewBox.width) * 100;
  const topPct = ((cell.y - viewBox.y) / viewBox.height) * 100;
  const placeBelow = topPct < 38;
  const alignRight = leftPct > 68;
  const alignLeft = leftPct < 32;

  const translateX = alignRight ? "-100%" : alignLeft ? "0%" : "-50%";
  const translateY = placeBelow ? "14px" : "calc(-100% - 14px)";

  return (
    <div
      style={{
        left: `${Math.min(96, Math.max(4, leftPct))}%`,
        top: `${Math.min(94, Math.max(6, topPct))}%`,
        transform: `translate(${translateX}, ${translateY})`,
      }}
      className="pointer-events-none absolute z-20 w-max max-w-64 space-y-2 rounded-md border border-border-strong bg-surface/95 px-3 py-2.5 text-xs shadow-lg backdrop-blur-xs"
    >
      {nodes.map((node, idx) => (
        <div
          key={node.locationId}
          className={idx > 0 ? "border-t border-border-strong/80 pt-2" : ""}
        >
          <MapAreaDetails
            node={node}
            showEncounters={showEncounters}
            showGyms={showGyms}
            variant="tooltip"
          />
        </div>
      ))}
    </div>
  );
}

function PartnerStatusRow({
  partner,
  onLocate,
}: {
  readonly partner: ProjectedPartnerSummary;
  readonly onLocate: (partner: ProjectedPartnerSummary) => void;
}) {
  const color = PARTNER_PIN_COLORS[partner.colorIndex % PARTNER_PIN_COLORS.length] ?? "#46b873";
  const canLocate =
    partner.subMapId !== null && partner.locationId !== null && partner.cell !== null;

  const content = (
    <div className="flex w-full items-start justify-between gap-2 text-left">
      <div className="flex min-w-0 items-start gap-2">
        <span
          style={{ backgroundColor: color }}
          className={cn(
            "mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full font-mono text-[10px] font-bold text-[#0f172a]",
            !partner.connected && "opacity-50",
          )}
        >
          {partner.initial}
        </span>
        <div className="min-w-0 space-y-0.5">
          <div className="flex items-center gap-1.5 text-xs">
            <span
              className={cn(
                "truncate font-medium",
                partner.connected ? "text-fg" : "text-fg-subtle",
              )}
            >
              {partner.displayName}
            </span>
            {!partner.connected && <WifiOff className="h-3 w-3 shrink-0 text-fg-subtle" />}
          </div>
          <div className="truncate text-[11px] text-fg-muted">
            {partner.areaName ?? (partner.connected ? "Idle" : "Offline")}
          </div>
          {partner.battleEnemySummary && (
            <div className="flex items-center gap-1 text-[11px] text-info-fg">
              <Swords className="h-3 w-3 shrink-0" />
              <span className="truncate">{partner.battleEnemySummary}</span>
            </div>
          )}
        </div>
      </div>

      {partner.badgeCount !== null && (
        <span
          title={`${partner.badgeCount} of 8 gym badges`}
          className="inline-flex shrink-0 items-center gap-1 font-mono text-[11px] text-fg-muted tabular-nums"
        >
          <Award className="h-3.5 w-3.5 text-fg-subtle" />
          {partner.badgeCount}/8
        </span>
      )}
    </div>
  );

  if (!canLocate) {
    return <div className="rounded-md px-2 py-1.5">{content}</div>;
  }

  return (
    <button
      type="button"
      onClick={() => onLocate(partner)}
      title={`Locate ${partner.displayName} on map`}
      className="w-full cursor-pointer rounded-md px-2 py-1.5 transition-colors hover:bg-surface-2 focus-visible:ring-1 focus-visible:ring-info focus-visible:outline-none"
    >
      {content}
    </button>
  );
}

function SubMapEncounterBrowser({
  subMapId,
  nodes,
  showEncounters,
  openCount,
  caughtCount,
  failedCount,
  onHoverNode,
  onSelectNode,
}: {
  readonly subMapId: string;
  readonly nodes: readonly ProjectedMapNode[];
  readonly showEncounters: boolean;
  readonly openCount: number;
  readonly caughtCount: number;
  readonly failedCount: number;
  readonly onHoverNode: (cell: HoveredMapCell | null) => void;
  readonly onSelectNode: (cell: HoveredMapCell) => void;
}) {
  const [tab, setTab] = useState<EncounterBrowserTab>("open");

  const openNodes = useMemo(() => nodes.filter((n) => n.encounterStatus === "open"), [nodes]);
  const caughtNodes = useMemo(() => nodes.filter((n) => n.encounterStatus === "caught"), [nodes]);
  const failedNodes = useMemo(() => nodes.filter((n) => n.encounterStatus === "failed"), [nodes]);

  if (!showEncounters) {
    if (caughtNodes.length === 0) return null;
    return (
      <div className="flex min-h-0 flex-1 flex-col gap-1.5">
        <div className="shrink-0 text-[10px] font-semibold tracking-wider text-fg-subtle uppercase">
          Caught on this map ({caughtNodes.length})
        </div>
        <div
          onPointerLeave={() => onHoverNode(null)}
          className="grid max-h-[140px] min-h-0 flex-1 auto-rows-max grid-cols-2 gap-1.5 overflow-y-auto pr-0.5 md:max-h-none"
        >
          {caughtNodes.map((node) => {
            const mon = node.caughtPokemon;
            const retired = mon ? mon.status === "dead" || mon.linkedDead : false;
            return (
              <button
                key={node.locationId}
                type="button"
                onPointerEnter={() => onHoverNode(nodeToCell(subMapId, node))}
                onFocus={(e) => {
                  if (e.currentTarget.matches(":focus-visible")) {
                    onHoverNode(nodeToCell(subMapId, node));
                  }
                }}
                onBlur={() => onHoverNode(null)}
                onClick={() => onSelectNode(nodeToCell(subMapId, node))}
                className="flex cursor-pointer items-center gap-1.5 rounded-md border border-border/70 bg-bg/55 px-2 py-1 text-left transition-colors hover:border-border-strong hover:bg-surface-2"
              >
                {mon ? (
                  <PokemonSprite
                    speciesId={mon.speciesId}
                    speciesName={mon.speciesName}
                    isShiny={mon.isShiny}
                    mode="icon"
                    size={28}
                    className={retired ? "opacity-50 grayscale" : ""}
                  />
                ) : (
                  <PokeBallGlyph variant="caught" size={16} />
                )}
                <div className="min-w-0">
                  <div
                    className={cn(
                      "truncate text-[11px] font-medium",
                      retired ? "text-danger-fg line-through" : "text-fg",
                    )}
                  >
                    {mon?.displayName ?? "Caught"}
                  </div>
                  <div className="truncate text-[10px] text-fg-subtle">{node.displayName}</div>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div
        role="tablist"
        aria-label="Map encounters"
        className="flex shrink-0 items-center gap-1 rounded-md border border-border/80 bg-bg/55 p-0.5 text-[11px]"
      >
        <button
          type="button"
          role="tab"
          aria-selected={tab === "open"}
          onClick={() => {
            setTab("open");
            onHoverNode(null);
          }}
          className={cn(
            "flex-1 cursor-pointer rounded px-2 py-1 font-medium transition-colors",
            tab === "open" ? "bg-info-surface/80 text-info-fg" : "text-fg-muted hover:text-fg",
          )}
        >
          Open <span className="font-mono opacity-80 tabular-nums">{openCount}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "caught"}
          onClick={() => {
            setTab("caught");
            onHoverNode(null);
          }}
          className={cn(
            "flex-1 cursor-pointer rounded px-2 py-1 font-medium transition-colors",
            tab === "caught" ? "bg-ok-surface/80 text-ok-fg" : "text-fg-muted hover:text-fg",
          )}
        >
          Caught <span className="font-mono opacity-80 tabular-nums">{caughtCount}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "failed"}
          onClick={() => {
            setTab("failed");
            onHoverNode(null);
          }}
          className={cn(
            "flex-1 cursor-pointer rounded px-2 py-1 font-medium transition-colors",
            tab === "failed"
              ? "bg-danger-surface/80 text-danger-fg"
              : "text-fg-muted hover:text-fg",
          )}
        >
          Failed <span className="font-mono opacity-80 tabular-nums">{failedCount}</span>
        </button>
      </div>

      {tab === "open" &&
        (openNodes.length > 0 ? (
          <div
            onPointerLeave={() => onHoverNode(null)}
            className="flex max-h-[140px] min-h-0 flex-1 flex-wrap content-start gap-1.5 overflow-y-auto pr-0.5 md:max-h-none"
          >
            {openNodes.map((node) => (
              <button
                key={node.locationId}
                type="button"
                onPointerEnter={() => onHoverNode(nodeToCell(subMapId, node))}
                onFocus={(e) => {
                  if (e.currentTarget.matches(":focus-visible")) {
                    onHoverNode(nodeToCell(subMapId, node));
                  }
                }}
                onBlur={() => onHoverNode(null)}
                onClick={() => onSelectNode(nodeToCell(subMapId, node))}
                className={cn(
                  "inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] font-medium transition-colors",
                  node.isPlayerHere
                    ? "border-info-border bg-info-surface/60 text-info-fg"
                    : "border-border/75 bg-bg/55 text-fg-muted hover:border-info-border/70 hover:text-fg",
                )}
              >
                {node.kind === "dungeon" && (
                  <span className="h-1.5 w-1.5 rotate-45 rounded-[1px] bg-info" />
                )}
                <span>{node.displayName}</span>
              </button>
            ))}
          </div>
        ) : (
          <p className="text-[11px] text-fg-subtle">No open encounters left on this map.</p>
        ))}

      {tab === "caught" &&
        (caughtNodes.length > 0 ? (
          <div
            onPointerLeave={() => onHoverNode(null)}
            className="grid max-h-[140px] min-h-0 flex-1 auto-rows-max grid-cols-2 gap-1.5 overflow-y-auto pr-0.5 md:max-h-none"
          >
            {caughtNodes.map((node) => {
              const mon = node.caughtPokemon;
              const retired = mon ? mon.status === "dead" || mon.linkedDead : false;
              return (
                <button
                  key={node.locationId}
                  type="button"
                  onPointerEnter={() => onHoverNode(nodeToCell(subMapId, node))}
                  onFocus={(e) => {
                    if (e.currentTarget.matches(":focus-visible")) {
                      onHoverNode(nodeToCell(subMapId, node));
                    }
                  }}
                  onBlur={() => onHoverNode(null)}
                  onClick={() => onSelectNode(nodeToCell(subMapId, node))}
                  className="flex cursor-pointer items-center gap-1.5 rounded-md border border-border/70 bg-bg/55 px-2 py-1 text-left transition-colors hover:border-ok-border/70 hover:bg-surface-2"
                >
                  {mon ? (
                    <PokemonSprite
                      speciesId={mon.speciesId}
                      speciesName={mon.speciesName}
                      isShiny={mon.isShiny}
                      mode="icon"
                      size={28}
                      className={retired ? "opacity-50 grayscale" : ""}
                    />
                  ) : (
                    <PokeBallGlyph variant="caught" size={16} />
                  )}
                  <div className="min-w-0">
                    <div
                      className={cn(
                        "truncate text-[11px] font-medium",
                        retired ? "text-danger-fg line-through" : "text-fg",
                      )}
                    >
                      {mon?.displayName ?? "Caught"}
                    </div>
                    <div className="truncate text-[10px] text-fg-subtle">{node.displayName}</div>
                  </div>
                </button>
              );
            })}
          </div>
        ) : (
          <p className="text-[11px] text-fg-subtle">No encounters caught on this map yet.</p>
        ))}

      {tab === "failed" &&
        (failedNodes.length > 0 ? (
          <div
            onPointerLeave={() => onHoverNode(null)}
            className="flex max-h-[140px] min-h-0 flex-1 flex-wrap content-start gap-1.5 overflow-y-auto pr-0.5 md:max-h-none"
          >
            {failedNodes.map((node) => (
              <button
                key={node.locationId}
                type="button"
                onPointerEnter={() => onHoverNode(nodeToCell(subMapId, node))}
                onFocus={(e) => {
                  if (e.currentTarget.matches(":focus-visible")) {
                    onHoverNode(nodeToCell(subMapId, node));
                  }
                }}
                onBlur={() => onHoverNode(null)}
                onClick={() => onSelectNode(nodeToCell(subMapId, node))}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-danger-border/50 bg-danger-surface/25 px-2 py-1 text-[11px] text-danger-fg transition-colors hover:border-danger-border hover:bg-danger-surface/45"
              >
                <span className="font-medium">{node.displayName}</span>
                {node.failedSpeciesName && (
                  <span className="opacity-75">· {node.failedSpeciesName}</span>
                )}
              </button>
            ))}
          </div>
        ) : (
          <p className="text-[11px] text-fg-subtle">No failed encounters on this map.</p>
        ))}
    </div>
  );
}

export const RegionMapCard = memo(function RegionMapCard({
  gameId,
  liveState,
  tracker,
  room,
  levelCap,
  showContext = false,
  onToggleContext,
}: {
  readonly gameId: GameId | null;
  readonly liveState: LiveGameState | null;
  readonly tracker?: AttemptTrackerView | null | undefined;
  readonly room?: SoulLinkRoomSnapshot | null | undefined;
  readonly levelCap?: Pick<LiveLevelCapView, "capLevel" | "rule"> | null | undefined;
  readonly showContext?: boolean | undefined;
  readonly onToggleContext?: (() => void) | undefined;
}) {
  const spec = getRegionMapSpec(gameId);
  const [manualSubMapId, setManualSubMapId] = useState<string | null>(null);
  const [showEncounters, setShowEncounters] = useState(false);
  const [showGyms, setShowGyms] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [hoveredCell, setHoveredCell] = useState<HoveredMapCell | null>(null);
  const [pinnedCell, setPinnedCell] = useState<HoveredMapCell | null>(null);

  const projected = useMemo(
    () =>
      spec && !collapsed
        ? projectRegionMap({
            spec,
            selectedSubMapId: manualSubMapId,
            liveState,
            tracker,
            room,
            levelCap,
          })
        : null,
    [spec, collapsed, manualSubMapId, liveState, tracker, room, levelCap],
  );

  const activeSubMapId = projected?.subMap.id ?? null;
  const isHovering = Boolean(
    activeSubMapId && hoveredCell && hoveredCell.subMapId === activeSubMapId,
  );
  const isPinned = Boolean(activeSubMapId && pinnedCell && pinnedCell.subMapId === activeSubMapId);

  const activeCell = useMemo(() => {
    if (!activeSubMapId) return null;
    if (hoveredCell && hoveredCell.subMapId === activeSubMapId) return hoveredCell;
    if (pinnedCell && pinnedCell.subMapId === activeSubMapId) return pinnedCell;
    return null;
  }, [activeSubMapId, hoveredCell, pinnedCell]);

  const activeCellNodes = useMemo(() => {
    if (!projected || !activeCell) return [];
    const ids = new Set(activeCell.locationIds);
    const matching = projected.nodes.filter((n) => ids.has(n.locationId));
    if (matching.length <= 1) return matching;
    // Keep shared cells uncluttered by hiding quiet non-encounter sub-nodes (e.g. S.S. Anne on Vermilion) unless active.
    const visible = matching.filter(
      (n) =>
        n.kind !== "dungeon" ||
        n.hasEncounter ||
        n.isPlayerHere ||
        n.partnersHere.length > 0 ||
        n.encounterStatus !== "none" ||
        n.hasUnresolved ||
        n.secondaryEncounters.length > 0 ||
        n.soulLinkPair !== null,
    );
    return visible.length > 0 ? visible : matching;
  }, [projected, activeCell]);

  const inspectedNodes = useMemo(() => {
    if (activeCellNodes.length > 0) return activeCellNodes;
    if (!projected) return [];
    const playerNode = projected.nodes.find((n) => n.isPlayerHere);
    return playerNode ? [playerNode] : [];
  }, [projected, activeCellNodes]);

  const handleSelectCell = useCallback((cell: HoveredMapCell) => {
    setPinnedCell((prev) =>
      prev && prev.subMapId === cell.subMapId && prev.x === cell.x && prev.y === cell.y
        ? null
        : cell,
    );
  }, []);

  const handleDismissSelection = useCallback(() => {
    setPinnedCell(null);
    setHoveredCell(null);
  }, []);

  const handleLocatePartner = useCallback(
    (partner: ProjectedPartnerSummary) => {
      if (!partner.subMapId || partner.locationId === null || !partner.cell) return;
      setManualSubMapId(partner.subMapId === projected?.playerSubMapId ? null : partner.subMapId);
      setHoveredCell(null);
      setPinnedCell({
        subMapId: partner.subMapId,
        x: partner.cell[0],
        y: partner.cell[1],
        locationIds: [partner.locationId],
      });
    },
    [projected?.playerSubMapId],
  );

  if (!spec) return null;

  const isDetachedFromPlayerSubMap = Boolean(
    projected &&
    manualSubMapId !== null &&
    projected.playerSubMapId !== null &&
    projected.playerSubMapId !== projected.subMap.id,
  );

  const inspectorHeading = isHovering ? "Inspecting" : isPinned ? "Pinned" : "Current Area";

  return (
    <section aria-label={`${spec.regionName} map`} className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setCollapsed((prev) => !prev)}
            className="inline-flex cursor-pointer items-center gap-1 text-xs font-semibold tracking-wider text-fg-subtle uppercase hover:text-fg"
          >
            {collapsed ? (
              <ChevronRight className="h-3.5 w-3.5" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" />
            )}
            <span>{spec.regionName} Map</span>
          </button>

          {!collapsed && projected && projected.subMaps.length > 1 && (
            <div
              role="group"
              aria-label="Region sub-maps"
              className="flex items-center gap-0.5 rounded-md border border-border bg-surface p-0.5"
            >
              {projected.subMaps.map((sm) => {
                const active = projected.subMap.id === sm.id;
                return (
                  <button
                    key={sm.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      setManualSubMapId(sm.id === projected.playerSubMapId ? null : sm.id);
                      setHoveredCell(null);
                      setPinnedCell(null);
                    }}
                    className={cn(
                      "cursor-pointer rounded px-2 py-0.5 text-[11px] font-medium transition-colors",
                      active ? "bg-surface-3 text-fg" : "text-fg-muted hover:text-fg",
                    )}
                  >
                    {sm.label}
                  </button>
                );
              })}
            </div>
          )}

          {!collapsed && isDetachedFromPlayerSubMap && (
            <button
              type="button"
              onClick={() => {
                setManualSubMapId(null);
                setHoveredCell(null);
                setPinnedCell(null);
              }}
              className="inline-flex cursor-pointer items-center gap-1 rounded border border-info-border bg-info-surface px-1.5 py-0.5 text-[11px] font-medium text-info-fg hover:brightness-110"
            >
              <LocateFixed className="h-3 w-3" />
              <span>Locate me</span>
            </button>
          )}

          {!showContext && projected?.unmappedPlayerLocationName && (
            <span className="inline-flex items-center gap-1 rounded bg-surface-2 px-1.5 py-0.5 text-[11px] text-fg-muted">
              <Compass className="h-3 w-3 text-info" />
              {projected.unmappedPlayerLocationName}
            </span>
          )}
        </div>

        {!collapsed && projected && (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              aria-pressed={showEncounters}
              onClick={() => setShowEncounters((prev) => !prev)}
              className={cn(
                "inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2 py-1 text-xs leading-none font-medium transition-colors",
                showEncounters
                  ? "border-info-border bg-info-surface text-info-fg"
                  : "border-border bg-surface text-fg-muted hover:bg-surface-2 hover:text-fg",
              )}
            >
              <PokeBallGlyph variant={showEncounters ? "catchable" : "open"} size={12} />
              <span className="inline-flex items-baseline gap-1.5">
                <span>Encounters</span>
                {showEncounters && (
                  <span className="font-mono text-[11px] opacity-80 tabular-nums">
                    {projected.openEncounterCount} open
                  </span>
                )}
              </span>
            </button>

            {projected.subMap.gyms.length > 0 && (
              <button
                type="button"
                aria-pressed={showGyms}
                onClick={() => setShowGyms((prev) => !prev)}
                className={cn(
                  "inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2 py-1 text-xs leading-none font-medium transition-colors",
                  showGyms
                    ? "border-shiny-border bg-shiny-surface text-shiny-fg"
                    : "border-border bg-surface text-fg-muted hover:bg-surface-2 hover:text-fg",
                )}
              >
                <Award className="h-3 w-3" />
                <span>Gyms</span>
              </button>
            )}

            {onToggleContext && (
              <button
                type="button"
                aria-pressed={showContext}
                onClick={onToggleContext}
                className={cn(
                  "inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2 py-1 text-xs leading-none font-medium transition-colors",
                  showContext
                    ? "border-border-strong bg-surface-3 text-fg"
                    : "border-border bg-surface text-fg-muted hover:bg-surface-2 hover:text-fg",
                )}
              >
                <PanelRight className="h-3 w-3" />
                <span>Context</span>
              </button>
            )}
          </div>
        )}
      </div>

      {!collapsed && projected && (
        <div className="rounded-lg border border-border bg-surface/60 p-2.5">
          {showContext ? (
            <div className="flex flex-col gap-3 md:flex-row md:items-stretch">
              <div
                className="mx-auto w-full shrink-0 md:mx-0"
                style={{ maxWidth: projected.subMap.maxWidthPx ?? 448 }}
              >
                <div className="overflow-hidden rounded-md border border-border-strong/70 bg-bg shadow-sm">
                  <RegionMapCanvas
                    map={projected}
                    showEncounters={showEncounters}
                    showGyms={showGyms}
                    activeCell={activeCell}
                    onHoverCell={setHoveredCell}
                    onSelectCell={handleSelectCell}
                    onDismissSelection={handleDismissSelection}
                  />
                </div>
              </div>

              <div className="min-w-0 flex-1 border-t border-border/70 pt-2.5 md:relative md:border-t-0 md:border-l md:pt-0 md:pl-3">
                <aside
                  aria-label="Map context"
                  className="flex flex-col gap-2.5 md:absolute md:inset-y-0 md:right-0 md:left-3"
                >
                  <div className="h-[136px] shrink-0 overflow-y-auto rounded-md border border-border/80 bg-bg/60 p-2.5">
                    <div className="mb-1.5 flex items-center justify-between gap-2">
                      <span className="text-[10px] font-semibold tracking-wider text-fg-subtle uppercase">
                        {inspectorHeading}
                      </span>
                      {isPinned && !isHovering && (
                        <button
                          type="button"
                          onClick={handleDismissSelection}
                          className="inline-flex cursor-pointer items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] text-fg-muted hover:bg-surface-2 hover:text-fg"
                        >
                          <X className="h-2.5 w-2.5" />
                          <span>Clear</span>
                        </button>
                      )}
                    </div>

                    {inspectedNodes.length > 0 ? (
                      <div className="space-y-2.5">
                        {inspectedNodes.map((node, idx) => (
                          <div
                            key={node.locationId}
                            className={idx > 0 ? "border-t border-border/70 pt-2" : ""}
                          >
                            <MapAreaDetails
                              node={node}
                              showEncounters={showEncounters}
                              showGyms={showGyms}
                              variant="docked"
                            />
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="space-y-1 text-xs text-fg-muted">
                        {projected.unmappedPlayerLocationName && (
                          <div className="inline-flex items-center gap-1.5 font-medium text-fg">
                            <Compass className="h-4 w-4 shrink-0 text-info" />
                            <span className="truncate">{projected.unmappedPlayerLocationName}</span>
                          </div>
                        )}
                        <p className="text-[11px] text-fg-subtle">
                          Hover or click a location on the map to inspect.
                        </p>
                      </div>
                    )}
                  </div>

                  {projected.partners.length > 0 && (
                    <div className="shrink-0 space-y-1">
                      <div className="text-[10px] font-semibold tracking-wider text-fg-subtle uppercase">
                        {projected.partners.length === 1
                          ? "Partner"
                          : `Partners (${projected.partners.length})`}
                      </div>
                      <div className="-mx-2 max-h-[84px] space-y-0.5 overflow-y-auto">
                        {projected.partners.map((partner) => (
                          <PartnerStatusRow
                            key={partner.memberId}
                            partner={partner}
                            onLocate={handleLocatePartner}
                          />
                        ))}
                      </div>
                    </div>
                  )}

                  <SubMapEncounterBrowser
                    subMapId={projected.subMap.id}
                    nodes={projected.nodes}
                    showEncounters={showEncounters}
                    openCount={projected.openEncounterCount}
                    caughtCount={projected.caughtEncounterCount}
                    failedCount={projected.failedEncounterCount}
                    onHoverNode={setHoveredCell}
                    onSelectNode={handleSelectCell}
                  />

                  {showEncounters && (
                    <div className="mt-auto shrink-0 border-t border-border/70 pt-2">
                      <EncounterLegendRow
                        openCount={projected.openEncounterCount}
                        caughtCount={projected.caughtEncounterCount}
                        failedCount={projected.failedEncounterCount}
                      />
                    </div>
                  )}
                </aside>
              </div>
            </div>
          ) : (
            <div className="space-y-2">
              <div
                className="relative mx-auto w-full"
                style={{ maxWidth: projected.subMap.maxWidthPx ?? 448 }}
              >
                <div className="overflow-hidden rounded-md border border-border-strong/70 bg-bg shadow-sm">
                  <RegionMapCanvas
                    map={projected}
                    showEncounters={showEncounters}
                    showGyms={showGyms}
                    activeCell={activeCell}
                    onHoverCell={setHoveredCell}
                    onSelectCell={handleSelectCell}
                    onDismissSelection={handleDismissSelection}
                  />
                </div>

                {activeCell && activeCellNodes.length > 0 && (
                  <MapCellTooltip
                    cell={activeCell}
                    nodes={activeCellNodes}
                    viewBox={projected.subMap.viewBox}
                    showEncounters={showEncounters}
                    showGyms={showGyms}
                  />
                )}
              </div>

              {showEncounters && (
                <div
                  className="mx-auto w-full px-0.5"
                  style={{ maxWidth: projected.subMap.maxWidthPx ?? 448 }}
                >
                  <EncounterLegendRow
                    openCount={projected.openEncounterCount}
                    caughtCount={projected.caughtEncounterCount}
                    failedCount={projected.failedEncounterCount}
                    showCounts
                  />
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
});
