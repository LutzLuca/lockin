import type { GameId } from "@lockin/domain";

export type MapAreaKind = "city" | "route" | "dungeon";

export type MapLabelAnchor =
  | "top"
  | "bottom"
  | "left"
  | "right"
  | "top-left"
  | "top-right"
  | "bottom-left"
  | "bottom-right";

export interface MapTerrainLayer {
  readonly id: string;
  readonly kind: "land" | "island" | "mountain" | "water_feature";
  readonly path: string;
}

export interface MapAreaNode {
  readonly locationId: number;
  readonly aliasLocationIds?: readonly number[];
  readonly label: string;
  readonly shortLabel?: string;
  readonly kind: MapAreaKind;
  readonly hasEncounter: boolean;
  readonly x: number;
  readonly y: number;
  readonly labelAnchor?: MapLabelAnchor;
}

export interface MapEdge {
  readonly from: number;
  readonly to: number;
  readonly kind?: "land" | "water" | "path";
  readonly via?: readonly (readonly [number, number])[];
}

export interface MapGymSpec {
  readonly id: string;
  readonly locationId: number;
  readonly badgeId: number | null;
  readonly bit: number | null;
  readonly badgeName: string;
  readonly leaderName: string;
  readonly specialty: string;
  readonly aceLevel: number;
  readonly isLeague?: boolean;
}

export interface RegionSubMapSpec {
  readonly id: string;
  readonly label: string;
  readonly width: number;
  readonly height: number;
  readonly terrain: readonly MapTerrainLayer[];
  readonly edges: readonly MapEdge[];
  readonly nodes: readonly MapAreaNode[];
  readonly gyms: readonly MapGymSpec[];
}

export interface RegionMapSpec {
  readonly id: string;
  readonly regionName: string;
  readonly gameIds: readonly GameId[];
  readonly defaultSubMapId: string;
  readonly subMaps: readonly RegionSubMapSpec[];
}

export type MapEncounterStatus = "open" | "caught" | "failed" | "unresolved" | "none";

export interface ProjectedMapPokemonSummary {
  readonly speciesId: number;
  readonly displayName: string;
  readonly speciesName: string;
  readonly status: "alive" | "dead" | "ignored" | "released";
  readonly isShiny: boolean;
}

export interface ProjectedPartnerPin {
  readonly memberId: string;
  readonly displayName: string;
  readonly initial: string;
  readonly colorIndex: number;
  readonly connected: boolean;
  readonly locationId: number;
  readonly areaName: string;
  readonly badgeCount: number | null;
  readonly battleEnemySummary: string | null;
}

export interface ProjectedGymPin extends MapGymSpec {
  readonly status: "earned" | "next" | "locked";
  readonly effectiveAceCap: number | null;
  readonly effectiveRestCap: number | null;
}

export interface ProjectedMapNode extends MapAreaNode {
  readonly displayName: string;
  readonly isPlayerHere: boolean;
  readonly partnersHere: readonly ProjectedPartnerPin[];
  readonly encounterStatus: MapEncounterStatus;
  readonly caughtPokemon: ProjectedMapPokemonSummary | null;
  readonly failedSpeciesName: string | null;
  readonly gym: ProjectedGymPin | null;
}

export interface ProjectedRegionMap {
  readonly regionName: string;
  readonly subMap: RegionSubMapSpec;
  readonly subMaps: readonly { readonly id: string; readonly label: string }[];
  readonly nodes: readonly ProjectedMapNode[];
  readonly playerLocationId: number | null;
  readonly unmappedPlayerLocationName: string | null;
  readonly openEncounterCount: number;
  readonly caughtEncounterCount: number;
}
