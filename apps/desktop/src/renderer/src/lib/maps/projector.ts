import type {
  AreaSlotView,
  LiveGameState,
  LiveLevelCapView,
  TrackedPokemonView,
} from "@lockin/domain";
import { formatGameName } from "../../components/item-glyph.tsx";
import type {
  MapEncounterStatus,
  ProjectedGymPin,
  ProjectedMapNode,
  ProjectedMapPokemonSummary,
  ProjectedPartnerPin,
  ProjectedRegionMap,
  RegionMapSpec,
  RegionSubMapSpec,
} from "./types.ts";

export interface RegionMapTrackerInput {
  readonly areaSlots: readonly Pick<
    AreaSlotView,
    "areaKey" | "areaName" | "encounterKind" | "status" | "primaryPokemonId" | "failedEncounter"
  >[];
  readonly pokemon: readonly Pick<
    TrackedPokemonView,
    | "pokemonId"
    | "currentSpeciesId"
    | "currentSpeciesName"
    | "displayName"
    | "status"
    | "isShiny"
    | "unresolved"
    | "areaKey"
  >[];
}

export interface RegionMapRoomInput {
  readonly projected: {
    readonly members: readonly {
      readonly memberId: string;
      readonly displayName: string;
      readonly isLocal: boolean;
      readonly leftAtMs: number | null;
      readonly connected: boolean;
      readonly telemetry: {
        readonly areaKey: string | null;
        readonly areaName: string | null;
        readonly badgeCount: number | null;
        readonly battle: {
          readonly enemies: readonly {
            readonly speciesName: string;
            readonly level: number;
          }[];
        } | null;
      } | null;
    }[];
  };
}

export function parseAreaKeyLocationId(areaKey: string | null | undefined): number | null {
  if (!areaKey) return null;
  const match = /(?:^|:)loc:(\d+)$/.exec(areaKey);
  if (!match?.[1]) return null;
  const id = Number.parseInt(match[1], 10);
  return Number.isInteger(id) ? id : null;
}

function computeGymEffectiveCaps(
  aceLevel: number,
  rule: LiveLevelCapView["rule"] | null | undefined,
): { readonly aceCap: number | null; readonly restCap: number | null } {
  if (!rule || rule.kind === "none") {
    return { aceCap: null, restCap: null };
  }
  if (rule.kind === "flat") {
    const cap = Math.max(1, aceLevel + rule.offset);
    return { aceCap: cap, restCap: cap };
  }
  const aceCap = Math.max(1, aceLevel + rule.aceOffset);
  const restCap = Math.max(1, Math.min(aceCap, aceLevel + rule.restOffset));
  return { aceCap, restCap };
}

const SLOT_PRIORITY: Readonly<Record<AreaSlotView["encounterKind"], number>> = {
  wild: 0,
  safari: 1,
  static: 2,
  roaming: 3,
};

function toPokemonSummary(
  mon: Pick<
    TrackedPokemonView,
    "currentSpeciesId" | "displayName" | "currentSpeciesName" | "status" | "isShiny"
  >,
): ProjectedMapPokemonSummary {
  return {
    speciesId: mon.currentSpeciesId,
    displayName: mon.displayName,
    speciesName: mon.currentSpeciesName,
    status: mon.status,
    isShiny: mon.isShiny,
  };
}

export function projectRegionMap({
  spec,
  selectedSubMapId,
  liveState,
  tracker,
  room,
  levelCap,
}: {
  readonly spec: RegionMapSpec;
  readonly selectedSubMapId?: string | null | undefined;
  readonly liveState: LiveGameState | null;
  readonly tracker?: RegionMapTrackerInput | null | undefined;
  readonly room?: RegionMapRoomInput | null | undefined;
  readonly levelCap?: Pick<LiveLevelCapView, "capLevel" | "rule"> | null | undefined;
}): ProjectedRegionMap {
  const canonicalByLocationId = new Map<
    number,
    { readonly subMapId: string; readonly canonicalId: number }
  >();
  for (const subMap of spec.subMaps) {
    for (const node of subMap.nodes) {
      canonicalByLocationId.set(node.locationId, {
        subMapId: subMap.id,
        canonicalId: node.locationId,
      });
      if (node.aliasLocationIds) {
        for (const aliasId of node.aliasLocationIds) {
          canonicalByLocationId.set(aliasId, {
            subMapId: subMap.id,
            canonicalId: node.locationId,
          });
        }
      }
    }
  }

  const rawPlayerLocationId = liveState?.location?.locationId ?? null;
  const resolvedPlayer =
    rawPlayerLocationId !== null ? (canonicalByLocationId.get(rawPlayerLocationId) ?? null) : null;

  const fallbackSubMap = spec.subMaps[0];
  if (!fallbackSubMap) {
    throw new Error(`Region map ${spec.id} must define at least one sub-map.`);
  }
  const activeSubMap: RegionSubMapSpec =
    (selectedSubMapId ? spec.subMaps.find((m) => m.id === selectedSubMapId) : undefined) ??
    (resolvedPlayer ? spec.subMaps.find((m) => m.id === resolvedPlayer.subMapId) : undefined) ??
    spec.subMaps.find((m) => m.id === spec.defaultSubMapId) ??
    fallbackSubMap;

  const pokemonById = new Map<string, RegionMapTrackerInput["pokemon"][number]>();
  if (tracker) {
    for (const mon of tracker.pokemon) {
      pokemonById.set(mon.pokemonId, mon);
    }
  }

  // Group tracker area slots by canonical node ID, keeping the strongest status/slot per area.
  const slotsByCanonicalId = new Map<number, RegionMapTrackerInput["areaSlots"][number][]>();
  const localizedNameByCanonicalId = new Map<number, string>();
  if (tracker) {
    for (const slot of tracker.areaSlots) {
      const locId = parseAreaKeyLocationId(slot.areaKey);
      if (locId === null) continue;
      const mapped = canonicalByLocationId.get(locId);
      if (!mapped || mapped.subMapId !== activeSubMap.id) continue;
      const list = slotsByCanonicalId.get(mapped.canonicalId);
      if (list) {
        list.push(slot);
      } else {
        slotsByCanonicalId.set(mapped.canonicalId, [slot]);
      }
      if (locId === mapped.canonicalId && slot.areaName.trim().length > 0) {
        localizedNameByCanonicalId.set(mapped.canonicalId, formatGameName(slot.areaName));
      }
    }
  }

  const unresolvedByCanonicalId = new Map<number, RegionMapTrackerInput["pokemon"][number]>();
  if (tracker) {
    for (const mon of tracker.pokemon) {
      if (!mon.unresolved) continue;
      const locId = parseAreaKeyLocationId(mon.areaKey);
      if (locId === null) continue;
      const mapped = canonicalByLocationId.get(locId);
      if (!mapped || mapped.subMapId !== activeSubMap.id) continue;
      if (!unresolvedByCanonicalId.has(mapped.canonicalId)) {
        unresolvedByCanonicalId.set(mapped.canonicalId, mon);
      }
    }
  }

  // Resolve Soul Link partner pins for the active sub-map.
  const partnersByCanonicalId = new Map<number, ProjectedPartnerPin[]>();
  const activePartners =
    room?.projected.members.filter((m) => !m.isLocal && m.leftAtMs === null) ?? [];
  for (let i = 0; i < activePartners.length; i++) {
    const member = activePartners[i];
    if (!member) continue;
    const locId = parseAreaKeyLocationId(member.telemetry?.areaKey);
    if (locId === null) continue;
    const mapped = canonicalByLocationId.get(locId);
    if (!mapped || mapped.subMapId !== activeSubMap.id) continue;

    const enemies = member.telemetry?.battle?.enemies ?? [];
    const battleEnemySummary =
      enemies.length > 0 ? enemies.map((e) => `${e.speciesName} Lv.${e.level}`).join(", ") : null;
    const pin: ProjectedPartnerPin = {
      memberId: member.memberId,
      displayName: member.displayName,
      initial: member.displayName.trim().slice(0, 1).toUpperCase() || "?",
      colorIndex: i % 4,
      connected: member.connected,
      locationId: mapped.canonicalId,
      areaName: member.telemetry?.areaName ? formatGameName(member.telemetry.areaName) : "",
      badgeCount: member.telemetry?.badgeCount ?? null,
      battleEnemySummary,
    };
    const existing = partnersByCanonicalId.get(mapped.canonicalId);
    if (existing) {
      existing.push(pin);
    } else {
      partnersByCanonicalId.set(mapped.canonicalId, [pin]);
    }
  }

  // Project Gyms & League pin states.
  const badgeMask = liveState?.trainer?.badges ?? 0;
  const bossMask = liveState?.trainer?.bossProgressMask ?? 0;
  const regularGyms = activeSubMap.gyms.filter((g) => !g.isLeague && g.bit !== null);
  const nextRegularGym = regularGyms.find(
    (g) => g.bit !== null && ((badgeMask >>> g.bit) & 1) === 0,
  );
  const allRegularGymsEarned = regularGyms.length > 0 && nextRegularGym === undefined;

  const gymByLocationId = new Map<number, ProjectedGymPin>();
  for (const gym of activeSubMap.gyms) {
    let status: "earned" | "next" | "locked";
    if (gym.isLeague) {
      const championDefeated =
        gym.championBossBit !== undefined && ((bossMask >>> gym.championBossBit) & 1) !== 0;
      status = championDefeated ? "earned" : allRegularGymsEarned ? "next" : "locked";
    } else if (gym.bit !== null && ((badgeMask >>> gym.bit) & 1) !== 0) {
      status = "earned";
    } else if (gym === nextRegularGym) {
      status = "next";
    } else {
      status = "locked";
    }
    const caps = computeGymEffectiveCaps(gym.aceLevel, levelCap?.rule ?? null);
    gymByLocationId.set(gym.locationId, {
      ...gym,
      status,
      effectiveAceCap: caps.aceCap,
      effectiveRestCap: caps.restCap,
    });
  }

  let openEncounterCount = 0;
  let caughtEncounterCount = 0;
  const nodes: ProjectedMapNode[] = [];

  for (const node of activeSubMap.nodes) {
    const isPlayerHere =
      resolvedPlayer !== null &&
      resolvedPlayer.subMapId === activeSubMap.id &&
      resolvedPlayer.canonicalId === node.locationId;

    const liveDirectName =
      isPlayerHere &&
      rawPlayerLocationId === node.locationId &&
      liveState?.location?.name &&
      liveState.location.name.trim().length > 0
        ? formatGameName(liveState.location.name)
        : null;
    const displayName =
      liveDirectName ?? localizedNameByCanonicalId.get(node.locationId) ?? node.label;

    const rawSlots = slotsByCanonicalId.get(node.locationId) ?? [];
    const sortedSlots = rawSlots.toSorted(
      (a, b) => SLOT_PRIORITY[a.encounterKind] - SLOT_PRIORITY[b.encounterKind],
    );
    const unresolvedMon = unresolvedByCanonicalId.get(node.locationId) ?? null;
    const caughtSlot = sortedSlots.find((s) => s.status === "caught") ?? null;
    const failedSlot = sortedSlots.find((s) => s.status === "failed") ?? null;

    let encounterStatus: MapEncounterStatus = "none";
    let caughtPokemon: ProjectedMapPokemonSummary | null = null;
    let failedSpeciesName: string | null = null;

    if (unresolvedMon) {
      encounterStatus = "unresolved";
      caughtPokemon = toPokemonSummary(unresolvedMon);
    } else if (caughtSlot) {
      encounterStatus = "caught";
      const mon = caughtSlot.primaryPokemonId
        ? (pokemonById.get(caughtSlot.primaryPokemonId) ?? null)
        : null;
      caughtPokemon = mon ? toPokemonSummary(mon) : null;
      caughtEncounterCount += 1;
    } else if (failedSlot) {
      encounterStatus = "failed";
      failedSpeciesName = failedSlot.failedEncounter?.speciesName ?? null;
    } else if (node.hasEncounter) {
      encounterStatus = "open";
      openEncounterCount += 1;
    }

    nodes.push({
      ...node,
      displayName,
      isPlayerHere,
      partnersHere: partnersByCanonicalId.get(node.locationId) ?? [],
      encounterStatus,
      caughtPokemon,
      failedSpeciesName,
      gym: gymByLocationId.get(node.locationId) ?? null,
    });
  }

  const unmappedPlayerLocationName =
    rawPlayerLocationId !== null && resolvedPlayer === null && liveState?.location?.name
      ? formatGameName(liveState.location.name)
      : null;

  return {
    regionName: spec.regionName,
    subMap: activeSubMap,
    subMaps: spec.subMaps.map((m) => ({ id: m.id, label: m.label })),
    nodes,
    playerLocationId:
      resolvedPlayer && resolvedPlayer.subMapId === activeSubMap.id
        ? resolvedPlayer.canonicalId
        : null,
    unmappedPlayerLocationName,
    openEncounterCount,
    caughtEncounterCount,
  };
}
