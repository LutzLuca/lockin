import type {
  AttemptTrackerView,
  GameId,
  LiveGameState,
  LiveLevelCapView,
  SoulLinkRoomSnapshot,
} from "@lockin/domain";
import {
  AlertTriangle,
  Award,
  ChevronDown,
  ChevronRight,
  Compass,
  LocateFixed,
  Swords,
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
  ProjectedMapNode,
  ProjectedMapPokemonSummary,
} from "../../lib/maps/types.ts";
import { RegionMapCanvas, type HoveredMapCell } from "./region-map-canvas.tsx";

const KIND_LABELS: Readonly<Record<ProjectedMapNode["kind"], string>> = {
  city: "City",
  route: "Route",
  dungeon: "Area",
};

function CaughtPokemonRow({
  pokemon,
  prefixLabel,
}: {
  readonly pokemon: ProjectedMapPokemonSummary;
  readonly prefixLabel?: string;
}) {
  const isRetired = pokemon.status === "dead" || pokemon.linkedDead;
  const statusLabel =
    pokemon.status === "dead"
      ? "Dead"
      : pokemon.linkedDead
        ? "Linked Dead"
        : (prefixLabel ?? "Caught");
  return (
    <div className="flex items-center gap-1.5 text-[11px]">
      <PokemonSprite
        speciesId={pokemon.speciesId}
        speciesName={pokemon.speciesName}
        isShiny={pokemon.isShiny}
        mode="icon"
        size={22}
        className={isRetired ? "opacity-50 grayscale" : ""}
      />
      <div className="min-w-0">
        <div
          className={cn(
            "truncate font-medium",
            isRetired ? "text-danger-fg line-through" : "text-ok-fg",
          )}
        >
          {pokemon.displayName}
        </div>
        <div className="text-[10px] text-fg-subtle">
          {prefixLabel && isRetired ? `${prefixLabel} · ${statusLabel}` : statusLabel}
        </div>
      </div>
    </div>
  );
}

function MapAreaTooltipBlock({
  node,
  showEncounters,
  showGyms,
}: {
  readonly node: ProjectedMapNode;
  readonly showEncounters: boolean;
  readonly showGyms: boolean;
}) {
  const showEncounterSection =
    (showEncounters && node.encounterStatus !== "none") ||
    node.encounterStatus === "caught" ||
    node.encounterStatus === "failed" ||
    node.encounterStatus === "unresolved" ||
    node.hasUnresolved ||
    node.secondaryEncounters.length > 0;

  const gym = showGyms ? node.gym : null;

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold text-fg">{node.displayName}</span>
        <span className="text-[10px] tracking-wide text-fg-subtle uppercase">
          {KIND_LABELS[node.kind]}
        </span>
      </div>

      {node.isPlayerHere && (
        <div className="flex items-center gap-1.5 text-[11px] font-medium text-info-fg">
          <span className="h-1.5 w-1.5 rounded-full bg-info" />
          <span>You are here</span>
        </div>
      )}

      {node.partnersHere.length > 0 && (
        <div className="space-y-1 border-t border-border/70 pt-1">
          {node.partnersHere.map((partner) => (
            <div key={partner.memberId} className="space-y-0.5 text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-fg">
                  {partner.displayName}
                  {!partner.connected && (
                    <span className="ml-1 font-normal text-fg-subtle">(offline)</span>
                  )}
                </span>
                {partner.badgeCount !== null && (
                  <span className="font-mono text-[10px] text-fg-subtle tabular-nums">
                    {partner.badgeCount}/8
                  </span>
                )}
              </div>
              {partner.battleEnemySummary && (
                <div className="flex items-center gap-1 text-info-fg">
                  <Swords className="h-3 w-3 shrink-0" />
                  <span className="truncate">{partner.battleEnemySummary}</span>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {showEncounterSection && (
        <div className="space-y-1 border-t border-border/70 pt-1">
          {node.encounterStatus === "open" && (
            <div className="flex items-center gap-1.5 text-[11px] text-info-fg">
              <PokeBallGlyph variant="open" size={13} />
              <span>Encounter available</span>
            </div>
          )}
          {node.encounterStatus === "caught" &&
            (node.caughtPokemon ? (
              <CaughtPokemonRow pokemon={node.caughtPokemon} />
            ) : (
              <div className="flex items-center gap-1.5 text-[11px]">
                <PokeBallGlyph variant="caught" size={13} />
                <span className="text-ok-fg">Encounter caught</span>
              </div>
            ))}
          {node.encounterStatus === "failed" && (
            <div className="flex items-center gap-1.5 text-[11px] text-danger-fg">
              <PokeBallGlyph variant="blocked" size={13} />
              <span>
                Encounter failed{node.failedSpeciesName ? ` (${node.failedSpeciesName})` : ""}
              </span>
            </div>
          )}
          {(node.encounterStatus === "unresolved" || node.hasUnresolved) && (
            <div className="flex items-center gap-1.5 text-[11px] text-warn-fg">
              <AlertTriangle className="h-3 w-3 shrink-0" />
              <span>Needs classification</span>
            </div>
          )}
          {node.secondaryEncounters.map((sec) => (
            <CaughtPokemonRow
              key={`${sec.kindLabel}-${sec.pokemon.speciesId}-${sec.pokemon.displayName}`}
              pokemon={sec.pokemon}
              prefixLabel={sec.kindLabel}
            />
          ))}
        </div>
      )}

      {gym && (
        <div className="flex items-center gap-2 border-t border-border/70 pt-1">
          {gym.badgeId !== null ? (
            <BadgeSprite
              badgeId={gym.badgeId}
              badgeName={gym.badgeName}
              size={20}
              className={gym.status === "locked" ? "opacity-40 grayscale" : ""}
            />
          ) : (
            <Award className="h-4 w-4 shrink-0 text-shiny" />
          )}
          <div className="min-w-0 space-y-0.5 text-[11px]">
            <div className="font-medium text-fg">
              {gym.isLeague ? gym.badgeName : `${gym.badgeName} Badge`}
              <span className="ml-1.5 font-normal text-fg-subtle">
                {gym.status === "earned" ? "Earned" : gym.status === "next" ? "Next" : "Upcoming"}
              </span>
            </div>
            {gym.isLeague && gym.nextTargetName && gym.nextTargetAceLevel !== null ? (
              <>
                <div className="text-fg-muted">
                  Next: {gym.nextTargetName} ({gym.nextTargetRole}) · Lv.{gym.nextTargetAceLevel}
                </div>
                <div className="text-[10px] text-fg-subtle">Champion Lv.{gym.aceLevel}</div>
              </>
            ) : (
              <div className="text-fg-muted">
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
      className="pointer-events-none absolute z-20 w-max max-w-60 space-y-2 rounded-md border border-border-strong bg-surface/95 px-2.5 py-2 text-xs shadow-lg backdrop-blur-xs"
    >
      {nodes.map((node, idx) => (
        <div
          key={node.locationId}
          className={idx > 0 ? "border-t border-border-strong/80 pt-2" : ""}
        >
          <MapAreaTooltipBlock node={node} showEncounters={showEncounters} showGyms={showGyms} />
        </div>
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
}: {
  readonly gameId: GameId | null;
  readonly liveState: LiveGameState | null;
  readonly tracker?: AttemptTrackerView | null | undefined;
  readonly room?: SoulLinkRoomSnapshot | null | undefined;
  readonly levelCap?: Pick<LiveLevelCapView, "capLevel" | "rule"> | null | undefined;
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
  const activeCell = useMemo(() => {
    if (!activeSubMapId) return null;
    if (hoveredCell && hoveredCell.subMapId === activeSubMapId) return hoveredCell;
    if (pinnedCell && pinnedCell.subMapId === activeSubMapId) return pinnedCell;
    return null;
  }, [activeSubMapId, hoveredCell, pinnedCell]);

  const activeNodes = useMemo(() => {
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
        n.secondaryEncounters.length > 0,
    );
    return visible.length > 0 ? visible : matching;
  }, [projected, activeCell]);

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

  if (!spec) return null;

  const isDetachedFromPlayerSubMap = Boolean(
    projected &&
    manualSubMapId !== null &&
    projected.playerSubMapId !== null &&
    projected.playerSubMapId !== projected.subMap.id,
  );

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

          {projected?.unmappedPlayerLocationName && (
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
          </div>
        )}
      </div>

      {!collapsed && projected && (
        <div className="rounded-lg border border-border bg-surface/60 p-2">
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

            {showEncounters && (
              <div className="pointer-events-none absolute bottom-2 left-2 flex items-center gap-2.5 rounded-md border border-border-strong/80 bg-surface/90 px-2 py-1 text-[10px] text-fg-muted backdrop-blur-xs">
                <span className="inline-flex items-center gap-1">
                  <span className="h-2 w-2 rounded-[2px] border border-[#38bdf8] bg-[#38bdf8]/35" />
                  Open
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="h-2 w-2 rounded-[2px] border border-[#4ade80] bg-[#22c55e]/55" />
                  Caught
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="h-2 w-2 rounded-[2px] border border-[#f87171] bg-[#ef4444]/55" />
                  Failed
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="h-2 w-2 rotate-45 rounded-[1px] bg-fg-muted" />
                  Dungeon
                </span>
              </div>
            )}

            {activeCell && activeNodes.length > 0 && (
              <MapCellTooltip
                cell={activeCell}
                nodes={activeNodes}
                viewBox={projected.subMap.viewBox}
                showEncounters={showEncounters}
                showGyms={showGyms}
              />
            )}
          </div>
        </div>
      )}
    </section>
  );
});
