import type { GameId, MemoryProfileId } from "@lockin/domain";
import { HGSS_REGION_MAP } from "./hgss.ts";
import { HOENN_REGION_MAP } from "./hoenn.ts";
import { KANTO_REGION_MAP } from "./kanto.ts";
import { SINNOH_REGION_MAP } from "./sinnoh.ts";
import { UNOVA_REGION_MAP } from "./unova.ts";
import type { RegionMapSpec } from "./types.ts";

const REGION_MAPS: readonly RegionMapSpec[] = [
  KANTO_REGION_MAP,
  HGSS_REGION_MAP,
  HOENN_REGION_MAP,
  SINNOH_REGION_MAP,
  UNOVA_REGION_MAP,
];

const REGION_MAP_BY_GAME = new Map<GameId, RegionMapSpec>();
for (const spec of REGION_MAPS) {
  for (const gameId of spec.gameIds) {
    REGION_MAP_BY_GAME.set(gameId, spec);
  }
}

const englishUnova: RegionMapSpec = {
  ...UNOVA_REGION_MAP,
  regionName: "Unova",
  subMaps: UNOVA_REGION_MAP.subMaps.map((map) => Object.assign({}, map, { label: "Unova" })),
};

export function getRegionMapSpec(
  gameId: GameId | null | undefined,
  profile?: MemoryProfileId,
): RegionMapSpec | null {
  if (gameId === "black2" && profile === "ireo_rev0") return englishUnova;
  return gameId ? (REGION_MAP_BY_GAME.get(gameId) ?? null) : null;
}
