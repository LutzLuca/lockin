import type {
  GameId,
  SoulLinkGroupStatus,
  SoulLinkPokemonEffectiveStatus,
  TrackedPokemonStatus,
} from "@lockin/domain";

type MapAreaKind = "city" | "route" | "dungeon";

export interface MapViewBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface MapAreaNode {
  readonly locationId: number;
  readonly aliasLocationIds?: readonly number[];
  readonly label: string;
  readonly kind: MapAreaKind;
  readonly hasEncounter: boolean;
  readonly x: number;
  readonly y: number;
  readonly cells: readonly (readonly [number, number])[];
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
  readonly championBossBit?: number;
}

export interface RegionSubMapSpec {
  readonly id: string;
  readonly label: string;
  readonly imageUrl: string;
  readonly imageWidth: number;
  readonly imageHeight: number;
  readonly viewBox: MapViewBox;
  readonly cellSize: number;
  readonly maxWidthPx?: number;
  readonly nodes: readonly MapAreaNode[];
  readonly gyms: readonly MapGymSpec[];
}

export interface RegionMapSpec {
  readonly id: string;
  readonly regionName: string;
  readonly areaNamespace: string | null;
  readonly gameIds: readonly GameId[];
  readonly defaultSubMapId: string;
  readonly subMaps: readonly RegionSubMapSpec[];
}

export type MapEncounterStatus = "open" | "caught" | "failed" | "unresolved" | "none";

export interface ProjectedMapPokemonSummary {
  readonly speciesId: number;
  readonly displayName: string;
  readonly speciesName: string;
  readonly status: TrackedPokemonStatus;
  readonly linkedDead: boolean;
  readonly isShiny: boolean;
}

export interface ProjectedSecondaryEncounter {
  readonly kindLabel: string;
  readonly pokemon: ProjectedMapPokemonSummary;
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
  readonly totalBadges: number;
  readonly battleEnemySummary: string | null;
}

export interface ProjectedPartnerSummary {
  readonly memberId: string;
  readonly displayName: string;
  readonly initial: string;
  readonly colorIndex: number;
  readonly connected: boolean;
  readonly subMapId: string | null;
  readonly locationId: number | null;
  readonly cell: readonly [number, number] | null;
  readonly areaName: string | null;
  readonly badgeCount: number | null;
  readonly totalBadges: number;
  readonly battleEnemySummary: string | null;
}

interface ProjectedMapLinkPartnerSlot {
  readonly memberId: string;
  readonly displayName: string;
  readonly speciesId: number | null;
  readonly speciesName: string | null;
  readonly pokemonName: string | null;
  readonly isShiny: boolean;
  readonly status: SoulLinkPokemonEffectiveStatus | "empty" | "failed";
  readonly failedSpeciesName: string | null;
}

export interface ProjectedMapLinkPair {
  readonly status: SoulLinkGroupStatus;
  readonly partners: readonly ProjectedMapLinkPartnerSlot[];
}

export interface ProjectedGymPin extends MapGymSpec {
  readonly status: "earned" | "next" | "locked";
  readonly nextTargetName: string | null;
  readonly nextTargetRole: string | null;
  readonly nextTargetAceLevel: number | null;
  readonly effectiveAceCap: number | null;
  readonly effectiveRestCap: number | null;
}

export interface ProjectedMapNode extends MapAreaNode {
  readonly displayName: string;
  readonly isPlayerHere: boolean;
  readonly partnersHere: readonly ProjectedPartnerPin[];
  readonly encounterStatus: MapEncounterStatus;
  readonly hasUnresolved: boolean;
  readonly caughtPokemon: ProjectedMapPokemonSummary | null;
  readonly secondaryEncounters: readonly ProjectedSecondaryEncounter[];
  readonly failedSpeciesName: string | null;
  readonly soulLinkPair: ProjectedMapLinkPair | null;
  readonly gym: ProjectedGymPin | null;
}

export interface ProjectedRegionMap {
  readonly regionName: string;
  readonly subMap: RegionSubMapSpec;
  readonly subMaps: readonly { readonly id: string; readonly label: string }[];
  readonly nodes: readonly ProjectedMapNode[];
  readonly partners: readonly ProjectedPartnerSummary[];
  readonly playerLocationId: number | null;
  readonly playerSubMapId: string | null;
  readonly unmappedPlayerLocationName: string | null;
  readonly openEncounterCount: number;
  readonly caughtEncounterCount: number;
  readonly failedEncounterCount: number;
}
