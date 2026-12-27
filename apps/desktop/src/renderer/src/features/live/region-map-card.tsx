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
  Expand,
  Compass,
  Link2,
  Link2Off,
  LocateFixed,
  Swords,
  WifiOff,
  Pin,
  PinOff,
} from "lucide-react";
import { memo, useCallback, useMemo, useState } from "react";
import { BadgeSprite } from "../../components/badge-sprite.tsx";
import { PokeBallGlyph } from "../../components/pokeball-glyph.tsx";
import { PokemonSprite } from "../../components/pokemon-sprite.tsx";
import { LocationSearch } from "./location-search.tsx";
import { Select } from "../../components/ui/input.tsx";
import { cn } from "../../components/ui/cn.ts";
import { projectRegionMap } from "../../lib/maps/projector.ts";
import { getRegionMapSpec } from "../../lib/maps/registry.ts";
import type {
  MapViewBox,
  ProjectedRegionMap,
  ProjectedMapLinkPair,
  ProjectedMapNode,
  ProjectedMapPokemonSummary,
  ProjectedPartnerSummary,
} from "../../lib/maps/types.ts";
import { PARTNER_PIN_COLORS, RegionMapCanvas, type HoveredMapCell } from "./region-map-canvas.tsx";

import {
  Dialog,
  DialogContent,
  DialogTrigger,
  DialogTitle,
  DialogDescription,
} from "../../components/ui/dialog.tsx";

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
          {prefixLabel && isRetired ? `${prefixLabel} / ${statusLabel}` : statusLabel}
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
    <div className="space-y-1.5 pt-2">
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
              isDocked ? "text-lg leading-tight" : "text-[13px]",
            )}
          >
            {node.displayName}
          </span>
        </div>
        {!node.displayName.includes(KIND_LABELS[node.kind]) && (
          <span className="shrink-0 text-xs text-fg-muted">{KIND_LABELS[node.kind]}</span>
        )}
      </div>

      {node.partnersHere.length > 0 && (
        <div className="space-y-1 pt-2">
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
                    {partner.badgeCount}/{partner.totalBadges}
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
        <div className={cn("space-y-1.5", !isDocked && "pt-1.5")}>
          {node.encounterStatus === "open" && (
            <div
              className={cn(
                "flex items-center gap-2 text-info-fg",
                isDocked ? "py-1 text-sm font-medium" : "text-xs",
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
                  isDocked ? "py-1 text-sm font-medium" : "text-xs",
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
                isDocked ? "py-1 text-sm font-medium" : "text-xs",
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
                isDocked ? "py-1 text-sm font-medium" : "text-xs",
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
        <div className={cn("flex items-center gap-2.5 pt-2", isDocked && "py-2")}>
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
                  Next: {gym.nextTargetName} ({gym.nextTargetRole}) / Lv.{gym.nextTargetAceLevel}
                </div>
                <div className="text-[10px] text-fg-subtle">Champion Lv.{gym.aceLevel}</div>
              </>
            ) : (
              <div className="text-[11px] text-fg-muted">
                {gym.leaderName} / {gym.specialty} / Lv.{gym.aceLevel}
              </div>
            )}
            {gym.effectiveAceCap !== null && (
              <div className="text-xs text-fg-muted tabular-nums">
                Level cap{" "}
                <strong className="text-shiny">
                  {gym.effectiveAceCap}
                  {gym.effectiveRestCap !== null &&
                    gym.effectiveRestCap !== gym.effectiveAceCap &&
                    `/${gym.effectiveRestCap}`}
                </strong>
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
        <div key={node.locationId} className={idx > 0 ? "pt-2" : ""}>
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
          title={`${partner.badgeCount} of ${partner.totalBadges} gym badges`}
          className="inline-flex shrink-0 items-center gap-1 font-mono text-[11px] text-fg-muted tabular-nums"
        >
          <Award className="h-3.5 w-3.5 text-fg-subtle" />
          {partner.badgeCount}/{partner.totalBadges}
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

export const RegionMapCard = memo(function RegionMapCard({
  gameId,
  liveState,
  tracker,
  room,
  levelCap,
  map,
}: {
  readonly gameId: GameId | null;
  readonly liveState: LiveGameState | null;
  readonly tracker?: AttemptTrackerView | null | undefined;
  readonly room?: SoulLinkRoomSnapshot | null | undefined;
  readonly levelCap?: Pick<LiveLevelCapView, "capLevel" | "rule"> | null | undefined;
  readonly map: ProjectedRegionMap;
}) {
  const spec = getRegionMapSpec(gameId, liveState?.profile);
  const [manualSubMapId, setManualSubMapId] = useState<string | null>(null);
  const [showEncounters, setShowEncounters] = useState(false);
  const [showGyms, setShowGyms] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [filter, setFilter] = useState<"open" | "caught" | "failed">("open");
  const [hoveredCell, setHoveredCell] = useState<HoveredMapCell | null>(null);
  const [pinnedCell, setPinnedCell] = useState<HoveredMapCell | null>(null);

  const projected = useMemo(
    () =>
      spec && expanded && manualSubMapId !== null
        ? projectRegionMap({
            spec,
            selectedSubMapId: manualSubMapId,
            liveState,
            tracker,
            room,
            levelCap,
          })
        : map,
    [spec, expanded, map, manualSubMapId, liveState, tracker, room, levelCap],
  );

  const activeSubMapId = projected.subMap.id;
  const isPinned = pinnedCell?.subMapId === activeSubMapId;
  const preview = hoveredCell?.subMapId === activeSubMapId ? hoveredCell : null;
  const activeCell = isPinned ? pinnedCell : preview;

  const activeCellNodes = useMemo(() => {
    if (!activeCell) return [];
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
    const playerNode = projected.nodes.find((n) => n.isPlayerHere);
    return playerNode ? [playerNode] : [];
  }, [projected, activeCellNodes]);

  const handleSelectCell = useCallback((cell: HoveredMapCell) => {
    setHoveredCell(null);
    setPinnedCell((prev) =>
      prev &&
      prev.subMapId === cell.subMapId &&
      prev.x === cell.x &&
      prev.y === cell.y &&
      prev.locationIds.length === cell.locationIds.length &&
      prev.locationIds.every((id, index) => id === cell.locationIds[index])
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
      setManualSubMapId(partner.subMapId === projected.playerSubMapId ? null : partner.subMapId);
      setHoveredCell(null);
      setPinnedCell({
        subMapId: partner.subMapId,
        x: partner.cell[0],
        y: partner.cell[1],
        locationIds: [partner.locationId],
      });
    },
    [projected.playerSubMapId],
  );

  if (!spec) return null;
  const counts = {
    open: projected.openEncounterCount,
    caught: projected.caughtEncounterCount,
    failed: projected.failedEncounterCount,
  };
  const filteredNodes = expanded ? projected.nodes.filter((n) => n.encounterStatus === filter) : [];
  const canvas = (
    <RegionMapCanvas
      map={projected}
      showEncounters={expanded && showEncounters}
      showGyms={expanded && showGyms}
      expanded={expanded}
      activeCell={activeCell}
      onHoverCell={setHoveredCell}
      onSelectCell={handleSelectCell}
      onDismissSelection={handleDismissSelection}
    />
  );
  return (
    <Dialog
      open={expanded}
      onOpenChange={(open) => {
        setExpanded(open);
        setHoveredCell(null);
        if (!open) {
          setManualSubMapId(null);
          setPinnedCell(null);
        }
      }}
    >
      <div
        className="relative min-w-0 self-center"
        style={{ aspectRatio: map.subMap.viewBox.width / map.subMap.viewBox.height }}
      >
        {!expanded && <div className="overflow-hidden rounded-lg">{canvas}</div>}
        <DialogTrigger
          aria-label="Expand region map"
          className="absolute right-2 bottom-2 grid size-8 cursor-pointer place-items-center rounded-md bg-black/75 text-white hover:bg-black"
        >
          <Expand size={18} />
        </DialogTrigger>
        {!expanded && activeCell && activeCellNodes.length > 0 && (
          <MapCellTooltip
            cell={activeCell}
            nodes={activeCellNodes}
            viewBox={projected.subMap.viewBox}
            showEncounters={false}
            showGyms={false}
          />
        )}
      </div>

      <DialogContent className="h-[48rem] max-h-[calc(100vh-2rem)] max-w-[62rem] gap-4 bg-bg px-5 pt-4 pb-5">
        <div className="flex h-8 shrink-0 items-center gap-3 pr-9">
          <DialogTitle className="text-xl">{spec.regionName}</DialogTitle>
          <DialogDescription className="sr-only">
            Select an area or use the encounter list to inspect it. Toggle markers on the map with
            the layer controls.
          </DialogDescription>
          {projected.subMaps.length > 1 && (
            <>
              <Select
                aria-label="Region sub-map"
                value={activeSubMapId}
                onChange={(event) => {
                  const id = event.target.value;
                  setManualSubMapId(id === projected.playerSubMapId ? null : id);
                  handleDismissSelection();
                }}
              >
                {projected.subMaps.map((sm) => (
                  <option key={sm.id} value={sm.id}>
                    {sm.label}
                  </option>
                ))}
              </Select>
              <button
                type="button"
                className="run-link text-xs disabled:opacity-40"
                disabled={!manualSubMapId && !isPinned}
                onClick={() => {
                  setManualSubMapId(null);
                  handleDismissSelection();
                }}
              >
                <LocateFixed />
                Locate me
              </button>
            </>
          )}
          <div className="ml-auto flex gap-2" role="group" aria-label="Map layers">
            <button
              type="button"
              aria-pressed={showEncounters}
              onClick={() => setShowEncounters((v) => !v)}
              className="map-layer"
            >
              <PokeBallGlyph variant="open" size={15} />
              Encounters
            </button>
            {projected.subMap.gyms.length > 0 && (
              <button
                type="button"
                aria-pressed={showGyms}
                onClick={() => setShowGyms((v) => !v)}
                className="map-layer"
              >
                <Award size={15} />
                Gyms
              </button>
            )}
          </div>
        </div>
        <div className="grid shrink-0 grid-cols-[min(61%,63vh)_minmax(0,1fr)] items-start gap-6">
          <div className="overflow-hidden rounded-lg">{canvas}</div>
          <aside className="flex h-0 min-h-full min-w-0 flex-col">
            <div>
              <LocationSearch
                key={activeSubMapId}
                nodes={projected.nodes}
                onSelect={(node) => {
                  setHoveredCell(null);
                  setPinnedCell(nodeToCell(activeSubMapId, node));
                }}
              />
              <div className="mt-3 mb-1 flex h-9 items-center justify-between gap-2 text-[13px] text-fg-muted">
                {isPinned ? (
                  <>
                    <span className="inline-flex items-center gap-1.5 font-medium">
                      <Pin size={15} /> Pinned
                    </span>
                    <button
                      type="button"
                      onClick={handleDismissSelection}
                      className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md bg-surface-2 px-3 font-medium text-fg hover:bg-surface-3"
                    >
                      <PinOff size={15} />
                      Unpin
                    </button>
                  </>
                ) : (
                  <span>
                    {inspectedNodes.some((n) => n.isPlayerHere)
                      ? "Current area"
                      : preview
                        ? "Preview"
                        : "Location"}
                  </span>
                )}
              </div>
            </div>
            <div
              key={activeCell?.locationIds.join(",") ?? "current"}
              className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain pr-1 [scrollbar-gutter:stable]"
            >
              {inspectedNodes.length > 0 ? (
                <div className="shrink-0 space-y-2.5">
                  {inspectedNodes.map((node, idx) => (
                    <div key={node.locationId} className={idx > 0 ? "pt-2" : ""}>
                      <MapAreaDetails node={node} showEncounters showGyms variant="docked" />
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

              {projected.partners.length > 0 && (
                <div className="mt-auto shrink-0 space-y-1">
                  <div className="text-[10px] font-semibold tracking-wider text-fg-subtle uppercase">
                    {projected.partners.length === 1
                      ? "Partner"
                      : `Partners (${projected.partners.length})`}
                  </div>
                  <div className="space-y-0.5">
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
            </div>
          </aside>
        </div>
        <div
          className="flex items-center gap-5 text-sm"
          role="group"
          aria-label="Filter encounters"
        >
          {(["open", "caught", "failed"] as const).map((status) => (
            <button
              key={status}
              type="button"
              className="run-link capitalize tabular-nums"
              aria-pressed={filter === status}
              onClick={() => {
                setHoveredCell(null);
                setFilter(status);
              }}
            >
              <span
                className={cn(
                  "size-2 rounded-sm",
                  status === "open" ? "bg-info" : status === "caught" ? "bg-ok" : "bg-danger",
                )}
              />
              {status} {counts[status]}
            </button>
          ))}
          <span className="ml-auto flex items-center gap-2 text-xs text-fg-muted">
            <span className="size-2 rotate-45 bg-fg-muted" />
            Dungeon
          </span>
        </div>
        <div
          key={activeSubMapId + filter}
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain [scrollbar-gutter:stable]"
        >
          <div
            className="grid grid-cols-3 text-[13px]"
            onPointerLeave={() => setHoveredCell(null)}
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget)) setHoveredCell(null);
            }}
          >
            {filteredNodes.map((node) => (
              <button
                key={node.locationId}
                type="button"
                aria-pressed={isPinned && pinnedCell.locationIds.includes(node.locationId)}
                className="flex h-9 min-w-0 cursor-pointer items-center justify-between gap-2 rounded-md px-2.5 text-left text-fg-muted hover:bg-surface-2 hover:text-fg aria-pressed:bg-surface-3 aria-pressed:text-fg"
                onPointerEnter={() => setHoveredCell(nodeToCell(activeSubMapId, node))}
                onFocus={(event) => {
                  if (event.currentTarget.matches(":focus-visible"))
                    setHoveredCell(nodeToCell(activeSubMapId, node));
                }}
                onClick={() => handleSelectCell(nodeToCell(activeSubMapId, node))}
              >
                <span className="truncate">{node.displayName}</span>
                <span className="truncate text-xs text-fg-subtle">
                  {node.caughtPokemon?.displayName ?? node.failedSpeciesName}
                </span>
              </button>
            ))}
            {!filteredNodes.length && (
              <p className="col-span-full py-3 text-sm text-fg-muted">
                No {filter} encounters in this region.
              </p>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
});
