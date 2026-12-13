import { memo, useMemo } from "react";
import { buildBadgeSpriteUrl } from "../../hooks/sprite-url.ts";
import type {
  MapEncounterStatus,
  ProjectedPartnerPin,
  ProjectedRegionMap,
} from "../../lib/maps/types.ts";

export const PARTNER_PIN_COLORS = ["#46b873", "#e0a33b", "#a78bfa", "#f472b6"] as const;

export interface HoveredMapCell {
  readonly subMapId: string;
  readonly x: number;
  readonly y: number;
  readonly locationIds: readonly number[];
}

const ENCOUNTER_COLORS: Readonly<
  Record<MapEncounterStatus, { readonly fill: string; readonly stroke: string } | null>
> = {
  open: { fill: "rgba(70, 127, 235, 0.28)", stroke: "#437fe0" },
  caught: { fill: "rgba(34, 197, 94, 0.44)", stroke: "#4ade80" },
  failed: { fill: "rgba(239, 68, 68, 0.48)", stroke: "#f87171" },
  unresolved: { fill: "rgba(245, 158, 11, 0.48)", stroke: "#fbbf24" },
  none: null,
};

function getPartnerOffset(index: number, occupiedCenter: boolean): readonly [number, number] {
  const slots: readonly (readonly [number, number])[] = occupiedCenter
    ? [
        [6.5, -5.5],
        [-6.5, -5.5],
        [6.5, 5.5],
        [-6.5, 5.5],
      ]
    : [
        [0, 0],
        [6.5, -5],
        [-6.5, -5],
        [0, 6.5],
      ];
  return slots[index % slots.length] ?? [6.5, -5.5];
}

function PartnerPinMarker({
  partner,
  cx,
  cy,
}: {
  readonly partner: ProjectedPartnerPin;
  readonly cx: number;
  readonly cy: number;
}) {
  const color = PARTNER_PIN_COLORS[partner.colorIndex % PARTNER_PIN_COLORS.length] ?? "#46b873";
  return (
    <g opacity={partner.connected ? 1 : 0.55} className="pointer-events-none">
      <circle cx={cx} cy={cy} r={3.9} fill={color} stroke="#0f172a" strokeWidth={0.95} />
      <text
        x={cx}
        y={cy + 1.6}
        textAnchor="middle"
        fill="#0f172a"
        fontSize={4.8}
        fontWeight={800}
        fontFamily="var(--font-mono)"
      >
        {partner.initial}
      </text>
    </g>
  );
}

export interface RegionMapCanvasProps {
  readonly map: ProjectedRegionMap;
  readonly showEncounters: boolean;
  readonly showGyms: boolean;
  readonly expanded: boolean;
  readonly activeCell: HoveredMapCell | null;
  readonly onHoverCell: (cell: HoveredMapCell | null) => void;
  readonly onSelectCell: (cell: HoveredMapCell) => void;
  readonly onDismissSelection: () => void;
}

export const RegionMapCanvas = memo(function RegionMapCanvas({
  map,
  showEncounters,
  showGyms,
  activeCell,
  expanded,
  onHoverCell,
  onSelectCell,
  onDismissSelection,
}: RegionMapCanvasProps) {
  const { subMap, nodes } = map;
  const { viewBox, cellSize } = subMap;
  const half = cellSize / 2;

  const uniqueCells = useMemo(() => {
    const byKey = new Map<
      string,
      {
        readonly x: number;
        readonly y: number;
        readonly locationIds: number[];
        readonly names: string[];
      }
    >();
    for (const node of nodes) {
      for (const [cx, cy] of node.cells) {
        const key = `${cx}:${cy}`;
        const existing = byKey.get(key);
        if (existing) {
          if (!existing.locationIds.includes(node.locationId)) {
            existing.locationIds.push(node.locationId);
            existing.names.push(node.displayName);
          }
        } else {
          byKey.set(key, {
            x: cx,
            y: cy,
            locationIds: [node.locationId],
            names: [node.displayName],
          });
        }
      }
    }
    return [...byKey.values()];
  }, [nodes]);

  const activeIdSet = useMemo(() => new Set<number>(activeCell?.locationIds ?? []), [activeCell]);

  const playerNode = useMemo(() => nodes.find((n) => n.isPlayerHere) ?? null, [nodes]);
  const playerCoordKey = playerNode ? `${playerNode.x}:${playerNode.y}` : null;

  // Group partner pins and gym badges by shared screen coordinate so markers never stack directly on top of each other.
  const gymCoordKeys = useMemo(() => {
    const set = new Set<string>();
    if (!showGyms) return set;
    for (const node of nodes) {
      if (node.gym) set.add(`${node.x}:${node.y}`);
    }
    return set;
  }, [nodes, showGyms]);

  const partnerMarkers = useMemo(() => {
    const byCoord = new Map<
      string,
      { readonly x: number; readonly y: number; readonly partners: ProjectedPartnerPin[] }
    >();
    for (const node of nodes) {
      if (node.partnersHere.length === 0) continue;
      const key = `${node.x}:${node.y}`;
      const existing = byCoord.get(key);
      if (existing) {
        existing.partners.push(...node.partnersHere);
      } else {
        byCoord.set(key, { x: node.x, y: node.y, partners: [...node.partnersHere] });
      }
    }
    const result: {
      readonly partner: ProjectedPartnerPin;
      readonly cx: number;
      readonly cy: number;
    }[] = [];
    for (const [key, entry] of byCoord) {
      const occupiedCenter = key === playerCoordKey || gymCoordKeys.has(key);
      for (let i = 0; i < entry.partners.length; i++) {
        const partner = entry.partners[i];
        if (!partner) continue;
        const [ox, oy] = getPartnerOffset(i, occupiedCenter);
        result.push({ partner, cx: entry.x + ox, cy: entry.y + oy });
      }
    }
    return result;
  }, [nodes, playerCoordKey, gymCoordKeys]);

  const grayscaleFilterId = `map-gray-${subMap.id}`;

  return (
    <svg
      viewBox={`${viewBox.x} ${viewBox.y} ${viewBox.width} ${viewBox.height}`}
      role="img"
      aria-label={`${map.regionName} region map (${subMap.label})`}
      className="block h-auto w-full select-none"
      onPointerLeave={() => onHoverCell(null)}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onDismissSelection();
        }
      }}
    >
      <defs>
        <filter id={grayscaleFilterId}>
          <feColorMatrix type="saturate" values="0" />
        </filter>
      </defs>

      <image
        href={subMap.imageUrl}
        x={0}
        y={0}
        width={subMap.imageWidth}
        height={subMap.imageHeight}
        style={{ imageRendering: "pixelated" }}
        onPointerEnter={expanded ? undefined : () => onHoverCell(null)}
        onClick={onDismissSelection}
      />

      {showEncounters && (
        <g aria-hidden="true" className="pointer-events-none">
          {nodes.map((node) => {
            if (node.kind === "dungeon") return null;
            const colors = ENCOUNTER_COLORS[node.encounterStatus];
            if (!colors) return null;
            return (
              <g key={`enc-${node.locationId}`}>
                {node.cells.map(([cx, cy]) => (
                  <rect
                    key={`${cx}:${cy}`}
                    x={cx - half + 0.35}
                    y={cy - half + 0.35}
                    width={cellSize - 0.7}
                    height={cellSize - 0.7}
                    rx={0.8}
                    fill={colors.fill}
                    stroke={colors.stroke}
                    strokeWidth={0.65}
                  />
                ))}
              </g>
            );
          })}

          {nodes.map((node) => {
            if (node.kind !== "dungeon") return null;
            const colors = ENCOUNTER_COLORS[node.encounterStatus];
            if (!colors) return null;
            return (
              <g key={`enc-dungeon-${node.locationId}`}>
                {node.cells.map(([cx, cy]) => (
                  <rect
                    key={`${cx}:${cy}`}
                    x={cx - 2.1}
                    y={cy - 2.1}
                    width={4.2}
                    height={4.2}
                    rx={0.5}
                    transform={`rotate(45 ${cx} ${cy})`}
                    fill={colors.stroke}
                    stroke="#0f172a"
                    strokeWidth={0.75}
                  />
                ))}
              </g>
            );
          })}
        </g>
      )}

      {activeIdSet.size > 0 && (
        <g aria-hidden="true" className="pointer-events-none">
          {nodes.map((node) => {
            if (!activeIdSet.has(node.locationId)) return null;
            return (
              <g key={`hover-${node.locationId}`}>
                {node.cells.map(([cx, cy]) => (
                  <rect
                    key={`${cx}:${cy}`}
                    x={cx - half + 0.3}
                    y={cy - half + 0.3}
                    width={cellSize - 0.6}
                    height={cellSize - 0.6}
                    rx={0.8}
                    fill="rgba(255, 255, 255, 0.22)"
                    stroke="#ffffff"
                    strokeWidth={0.85}
                  />
                ))}
              </g>
            );
          })}
        </g>
      )}

      {showGyms && (
        <g className="pointer-events-none">
          {nodes.map((node) => {
            const gym = node.gym;
            if (!gym) return null;
            const badgeSrc = gym.badgeId !== null ? buildBadgeSpriteUrl(gym.badgeId) : null;
            const sharesWithPlayer = playerCoordKey === `${node.x}:${node.y}`;
            const offsetY = sharesWithPlayer ? -6.5 : 0;
            return (
              <g key={`gym-${gym.id}`} transform={`translate(${node.x} ${node.y + offsetY})`}>
                <circle
                  r={5.3}
                  fill="#14161a"
                  fillOpacity={0.92}
                  stroke={
                    gym.status === "next"
                      ? "#facc15"
                      : gym.status === "earned"
                        ? "#4ade80"
                        : "#64748b"
                  }
                  strokeWidth={gym.status === "next" ? 1.15 : 0.85}
                />
                {badgeSrc ? (
                  <image
                    href={badgeSrc}
                    x={-4}
                    y={-4}
                    width={8}
                    height={8}
                    opacity={gym.status === "locked" ? 0.38 : 1}
                    filter={gym.status === "locked" ? `url(#${grayscaleFilterId})` : undefined}
                  />
                ) : (
                  <text
                    y={1.6}
                    textAnchor="middle"
                    fontSize={4.5}
                    fontWeight={800}
                    fontFamily="var(--font-mono)"
                    fill={
                      gym.status === "next"
                        ? "#facc15"
                        : gym.status === "earned"
                          ? "#4ade80"
                          : "#94a3b8"
                    }
                  >
                    E4
                  </text>
                )}
              </g>
            );
          })}
        </g>
      )}

      {playerNode && (
        <g className="pointer-events-none">
          <circle
            cx={playerNode.x}
            cy={playerNode.y}
            r={6.2}
            fill="rgba(15, 23, 42, 0.35)"
            stroke="#0f172a"
            strokeWidth={1.6}
          />
          <circle
            cx={playerNode.x}
            cy={playerNode.y}
            r={5.1}
            fill="none"
            stroke="#ffffff"
            strokeWidth={0.9}
          />
          <circle
            cx={playerNode.x}
            cy={playerNode.y}
            r={4.9}
            fill="#e04c35"
            stroke="#ffffff"
            strokeWidth={0.9}
          />
        </g>
      )}

      {partnerMarkers.map(({ partner, cx, cy }) => (
        <PartnerPinMarker key={partner.memberId} partner={partner} cx={cx} cy={cy} />
      ))}

      <g>
        {uniqueCells.map((cell) => {
          const payload: HoveredMapCell = {
            subMapId: subMap.id,
            x: cell.x,
            y: cell.y,
            locationIds: cell.locationIds,
          };
          return (
            <rect
              key={`hit-${cell.x}:${cell.y}`}
              x={cell.x - half}
              y={cell.y - half}
              width={cellSize}
              height={cellSize}
              fill="transparent"
              role="button"
              tabIndex={-1}
              aria-label={cell.names.join(" / ")}
              className="cursor-pointer focus:outline-none"
              onPointerEnter={() => onHoverCell(payload)}
              onFocus={(e) => {
                if (e.currentTarget.matches(":focus-visible")) {
                  onHoverCell(payload);
                }
              }}
              onBlur={() => onHoverCell(null)}
              onClick={() => onSelectCell(payload)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onSelectCell(payload);
                } else if (e.key === "Escape") {
                  onDismissSelection();
                }
              }}
            />
          );
        })}
      </g>
    </svg>
  );
});
