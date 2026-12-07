import { memo, useMemo } from "react";
import { buildBadgeSpriteUrl } from "../../hooks/sprite-url.ts";
import type {
  MapEdge,
  ProjectedMapNode,
  ProjectedPartnerPin,
  ProjectedRegionMap,
} from "../../lib/maps/types.ts";

const PARTNER_PIN_COLORS = ["#46b873", "#e0a33b", "#a78bfa", "#f472b6"] as const;

function buildEdgePath(
  edge: MapEdge,
  nodeById: ReadonlyMap<number, ProjectedMapNode>,
): string | null {
  const from = nodeById.get(edge.from);
  const to = nodeById.get(edge.to);
  if (!from || !to) return null;
  const pts: (readonly [number, number])[] = [[from.x, from.y], ...(edge.via ?? []), [to.x, to.y]];
  return pts.map(([x, y], idx) => `${idx === 0 ? "M" : "L"} ${x} ${y}`).join(" ");
}

function getLabelOffset(node: ProjectedMapNode): {
  readonly dx: number;
  readonly dy: number;
  readonly anchor: "start" | "middle" | "end";
} {
  switch (node.labelAnchor ?? "top") {
    case "bottom":
      return { dx: 0, dy: 18, anchor: "middle" };
    case "left":
      return { dx: -11, dy: 3.5, anchor: "end" };
    case "right":
      return { dx: 11, dy: 3.5, anchor: "start" };
    case "top-left":
      return { dx: -10, dy: -10, anchor: "end" };
    case "top-right":
      return { dx: 10, dy: -10, anchor: "start" };
    case "bottom-left":
      return { dx: -10, dy: 16, anchor: "end" };
    case "bottom-right":
      return { dx: 10, dy: 16, anchor: "start" };
    case "top":
    default:
      return { dx: 0, dy: -11, anchor: "middle" };
  }
}

function getGymBadgeOffset(node: ProjectedMapNode): readonly [number, number] {
  switch (node.labelAnchor ?? "top") {
    case "bottom":
      return [0, 18];
    case "left":
      return [-18, 0];
    case "right":
      return [18, 0];
    case "top-left":
      return [-15, -14];
    case "top-right":
      return [15, -14];
    case "bottom-left":
      return [-15, 14];
    case "bottom-right":
      return [15, 14];
    case "top":
    default:
      return [0, -17];
  }
}

function getPartnerOffset(index: number, hasPlayer: boolean): readonly [number, number] {
  const slots: readonly (readonly [number, number])[] = hasPlayer
    ? [
        [15, -10],
        [-15, -10],
        [15, 11],
        [-15, 11],
      ]
    : [
        [0, -12],
        [14, -8],
        [-14, -8],
        [0, 13],
      ];
  return slots[index % slots.length] ?? [15, -10];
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
    <g opacity={partner.connected ? 1 : 0.5} className="pointer-events-none">
      <circle cx={cx} cy={cy} r={8} fill={color} stroke="var(--bg)" strokeWidth={1.75} />
      <text
        x={cx}
        y={cy + 3.2}
        textAnchor="middle"
        fill="#111214"
        fontSize={9}
        fontWeight={700}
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
  readonly hoveredLocationId: number | null;
  readonly onHoverNode: (locationId: number | null) => void;
}

export const RegionMapCanvas = memo(function RegionMapCanvas({
  map,
  showEncounters,
  showGyms,
  hoveredLocationId,
  onHoverNode,
}: RegionMapCanvasProps) {
  const { subMap, nodes } = map;

  const nodeById = useMemo(() => {
    const m = new Map<number, ProjectedMapNode>();
    for (const n of nodes) m.set(n.locationId, n);
    return m;
  }, [nodes]);

  const edgePaths = useMemo(() => {
    const list: { readonly key: string; readonly d: string; readonly kind: MapEdge["kind"] }[] = [];
    for (const edge of subMap.edges) {
      const d = buildEdgePath(edge, nodeById);
      if (d) {
        list.push({ key: `${edge.from}-${edge.to}`, d, kind: edge.kind ?? "land" });
      }
    }
    return list;
  }, [subMap.edges, nodeById]);

  const patternId = `map-grid-${subMap.id}`;
  const grayscaleFilterId = `map-gray-${subMap.id}`;

  return (
    <svg
      viewBox={`0 0 ${subMap.width} ${subMap.height}`}
      role="img"
      aria-label={`${map.regionName} region map (${subMap.label})`}
      className="block h-auto w-full select-none"
      onMouseLeave={() => onHoverNode(null)}
    >
      <defs>
        <pattern id={patternId} width="24" height="24" patternUnits="userSpaceOnUse">
          <circle cx="12" cy="12" r="0.85" fill="var(--border)" fillOpacity="0.45" />
        </pattern>
        <filter id={grayscaleFilterId}>
          <feColorMatrix type="saturate" values="0" />
        </filter>
      </defs>

      <rect
        x={0}
        y={0}
        width={subMap.width}
        height={subMap.height}
        fill="color-mix(in srgb, var(--info) 4%, var(--bg))"
      />
      <rect x={0} y={0} width={subMap.width} height={subMap.height} fill={`url(#${patternId})`} />

      <g aria-hidden="true">
        {subMap.terrain.map((layer) => {
          if (layer.kind === "mountain") {
            return (
              <path
                key={layer.id}
                d={layer.path}
                fill="color-mix(in srgb, var(--surface-3) 55%, transparent)"
                stroke="var(--border)"
                strokeOpacity={0.55}
                strokeWidth={1}
                strokeLinejoin="round"
              />
            );
          }
          if (layer.kind === "water_feature") {
            return (
              <path
                key={layer.id}
                d={layer.path}
                fill="color-mix(in srgb, var(--info) 12%, var(--bg))"
                stroke="var(--info)"
                strokeOpacity={0.25}
                strokeWidth={1}
                strokeLinejoin="round"
              />
            );
          }
          return (
            <g key={layer.id}>
              <path
                d={layer.path}
                fill="none"
                stroke="var(--info)"
                strokeOpacity={0.1}
                strokeWidth={6}
                strokeLinejoin="round"
              />
              <path
                d={layer.path}
                fill="var(--surface)"
                stroke="var(--border-strong)"
                strokeOpacity={0.75}
                strokeWidth={1.25}
                strokeLinejoin="round"
              />
            </g>
          );
        })}
      </g>

      <g aria-hidden="true">
        {edgePaths.map((edge) => {
          if (edge.kind === "water") {
            return (
              <path
                key={edge.key}
                d={edge.d}
                fill="none"
                stroke="var(--info)"
                strokeOpacity={0.42}
                strokeWidth={2}
                strokeDasharray="4 4"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            );
          }
          if (edge.kind === "path") {
            return (
              <path
                key={edge.key}
                d={edge.d}
                fill="none"
                stroke="var(--fg-subtle)"
                strokeOpacity={0.45}
                strokeWidth={1.5}
                strokeDasharray="2 3"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            );
          }
          return (
            <g key={edge.key}>
              <path
                d={edge.d}
                fill="none"
                stroke="var(--bg)"
                strokeWidth={4.5}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <path
                d={edge.d}
                fill="none"
                stroke="var(--border-strong)"
                strokeWidth={2.2}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </g>
          );
        })}
      </g>

      <g>
        {nodes.map((node) => {
          const isHovered = hoveredLocationId === node.locationId;
          const showEnc = showEncounters && node.encounterStatus !== "none";
          const gymBadge = showGyms ? node.gym : null;
          const badgeSrc =
            gymBadge && gymBadge.badgeId !== null ? buildBadgeSpriteUrl(gymBadge.badgeId) : null;

          let encFill = "var(--surface-2)";
          let encStroke = "var(--border-strong)";
          if (showEnc) {
            if (node.encounterStatus === "open") {
              encFill = "var(--info-surface)";
              encStroke = "var(--info)";
            } else if (node.encounterStatus === "caught") {
              encFill = "var(--ok)";
              encStroke = "var(--bg)";
            } else if (node.encounterStatus === "failed") {
              encFill = "var(--danger)";
              encStroke = "var(--bg)";
            } else {
              encFill = "var(--warn)";
              encStroke = "var(--bg)";
            }
          }

          const labelPos = getLabelOffset(node);
          const [badgeDx, badgeDy] = getGymBadgeOffset(node);

          return (
            <g
              key={node.locationId}
              className="cursor-pointer"
              onMouseEnter={() => onHoverNode(node.locationId)}
              onFocus={() => onHoverNode(node.locationId)}
              onBlur={() => onHoverNode(null)}
              tabIndex={0}
              role="button"
              aria-label={node.displayName}
            >
              <circle cx={node.x} cy={node.y} r={14} fill="transparent" />

              {node.kind === "city" ? (
                <>
                  <rect
                    x={node.x - 5.5}
                    y={node.y - 5.5}
                    width={11}
                    height={11}
                    rx={3}
                    fill={
                      showEnc && node.encounterStatus !== "open"
                        ? encFill
                        : node.isPlayerHere
                          ? "var(--info-surface)"
                          : "var(--surface-3)"
                    }
                    stroke={
                      isHovered || node.isPlayerHere
                        ? "var(--fg)"
                        : showEnc
                          ? encStroke
                          : "var(--fg-muted)"
                    }
                    strokeWidth={isHovered || node.isPlayerHere ? 1.8 : 1.4}
                  />
                  {!gymBadge && (
                    <text
                      x={node.x + labelPos.dx}
                      y={node.y + labelPos.dy}
                      textAnchor={labelPos.anchor}
                      fill={isHovered || node.isPlayerHere ? "var(--fg)" : "var(--fg-muted)"}
                      fontSize={9.5}
                      fontWeight={node.isPlayerHere ? 600 : 500}
                      stroke="var(--bg)"
                      strokeWidth={3}
                      paintOrder="stroke"
                      className="pointer-events-none"
                    >
                      {node.shortLabel ?? node.displayName}
                    </text>
                  )}
                </>
              ) : node.kind === "dungeon" ? (
                <g transform={`translate(${node.x} ${node.y})`}>
                  <rect
                    x={-4.5}
                    y={-4.5}
                    width={9}
                    height={9}
                    rx={1.5}
                    transform="rotate(45)"
                    fill={showEnc ? encFill : "var(--surface-3)"}
                    stroke={isHovered ? "var(--fg)" : showEnc ? encStroke : "var(--fg-subtle)"}
                    strokeWidth={isHovered ? 1.8 : 1.4}
                  />
                  {showEnc && node.encounterStatus === "open" && (
                    <circle r={1.8} fill="var(--info)" />
                  )}
                </g>
              ) : (
                <g>
                  <circle
                    cx={node.x}
                    cy={node.y}
                    r={showEnc ? 5.2 : isHovered ? 5 : 3.8}
                    fill={showEnc ? encFill : "var(--surface-2)"}
                    stroke={isHovered ? "var(--fg)" : showEnc ? encStroke : "var(--border-strong)"}
                    strokeWidth={isHovered ? 1.8 : 1.5}
                  />
                  {showEnc && node.encounterStatus === "open" && (
                    <circle cx={node.x} cy={node.y} r={1.8} fill="var(--info)" />
                  )}
                  {showEnc && node.encounterStatus === "failed" && (
                    <path
                      d={`M ${node.x - 2} ${node.y - 2} L ${node.x + 2} ${node.y + 2} M ${node.x + 2} ${node.y - 2} L ${node.x - 2} ${node.y + 2}`}
                      stroke="var(--bg)"
                      strokeWidth={1.3}
                      strokeLinecap="round"
                    />
                  )}
                </g>
              )}

              {gymBadge && (
                <g
                  transform={`translate(${node.x + badgeDx} ${node.y + badgeDy})`}
                  className="pointer-events-none"
                >
                  <circle
                    r={10}
                    fill="var(--surface)"
                    stroke={
                      gymBadge.status === "next"
                        ? "var(--shiny)"
                        : gymBadge.status === "earned"
                          ? "var(--ok)"
                          : "var(--border-strong)"
                    }
                    strokeWidth={gymBadge.status === "next" ? 1.8 : 1.25}
                  />
                  {badgeSrc ? (
                    <image
                      href={badgeSrc}
                      x={-7.5}
                      y={-7.5}
                      width={15}
                      height={15}
                      opacity={gymBadge.status === "locked" ? 0.35 : 1}
                      filter={
                        gymBadge.status === "locked" ? `url(#${grayscaleFilterId})` : undefined
                      }
                    />
                  ) : (
                    <text
                      y={3.5}
                      textAnchor="middle"
                      fontSize={9}
                      fontWeight={700}
                      fontFamily="var(--font-mono)"
                      fill={
                        gymBadge.status === "next"
                          ? "var(--shiny)"
                          : gymBadge.status === "earned"
                            ? "var(--ok)"
                            : "var(--fg-subtle)"
                      }
                    >
                      E4
                    </text>
                  )}
                </g>
              )}

              {node.isPlayerHere && (
                <g className="pointer-events-none">
                  <circle
                    cx={node.x}
                    cy={node.y}
                    r={11.5}
                    fill="var(--info)"
                    fillOpacity={0.18}
                    stroke="var(--info)"
                    strokeOpacity={0.75}
                    strokeWidth={1.4}
                  />
                  <circle
                    cx={node.x}
                    cy={node.y}
                    r={4.2}
                    fill="var(--info)"
                    stroke="var(--bg)"
                    strokeWidth={1.5}
                  />
                </g>
              )}

              {node.partnersHere.map((partner, idx) => {
                const [ox, oy] = getPartnerOffset(idx, node.isPlayerHere);
                return (
                  <PartnerPinMarker
                    key={partner.memberId}
                    partner={partner}
                    cx={node.x + ox}
                    cy={node.y + oy}
                  />
                );
              })}
            </g>
          );
        })}
      </g>
    </svg>
  );
});
