import type {
  AreaChoice,
  AreaSlotView,
  LiveGameState,
  LiveLevelCapView,
  SoulLinkGroupStatus,
  SoulLinkPokemonEffectiveStatus,
  TrackedPokemonView,
} from "@lockin/domain";
import { formatGameName, formatPokemonDisplayName } from "../pokemon-display.ts";
import { projectBadgeProgress } from "../badges.ts";
import type {
  MapEncounterStatus,
  ProjectedGymPin,
  ProjectedMapLinkPair,
  ProjectedMapNode,
  ProjectedMapPokemonSummary,
  ProjectedPartnerPin,
  ProjectedPartnerSummary,
  ProjectedRegionMap,
  ProjectedSecondaryEncounter,
  RegionMapSpec,
  RegionSubMapSpec,
} from "./types.ts";

export interface RegionMapTrackerInput {
  readonly availableAreas?: readonly AreaChoice[];
  readonly areaSlots: readonly (Pick<
    AreaSlotView,
    | "areaKey"
    | "areaName"
    | "encounterKind"
    | "status"
    | "primaryPokemonId"
    | "alternativePokemonIds"
    | "extraPokemonIds"
    | "failedEncounter"
  > & { readonly slotKey?: string | null })[];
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
    readonly runNumber: number;
    readonly localMemberId?: string;
    readonly groups?: readonly {
      readonly slotKey?: string | null;
      readonly areaKey: string | null;
      readonly status: SoulLinkGroupStatus;
      readonly members: readonly {
        readonly memberId: string;
        readonly displayName: string;
        readonly pokemonId?: string | null;
        readonly speciesId: number | null;
        readonly speciesName: string | null;
        readonly displayNameMon: string | null;
        readonly isShiny: boolean;
        readonly status: SoulLinkPokemonEffectiveStatus | "empty" | "failed";
        readonly failedSpeciesName: string | null;
      }[];
    }[];
    readonly members: readonly {
      readonly memberId: string;
      readonly displayName: string;
      readonly isLocal: boolean;
      readonly leftAtMs: number | null;
      readonly boundAttemptId: string | null;
      readonly connected: boolean;
      readonly pokemonEffectiveStatus?: Readonly<Record<string, SoulLinkPokemonEffectiveStatus>>;
      readonly telemetry: {
        readonly runNumber: number | null;
        readonly attemptId: string | null;
        readonly areaKey: string | null;
        readonly areaName: string | null;
        readonly badgeCount: number | null;
        readonly battle: {
          readonly areaKey: string | null;
          readonly areaName: string;
          readonly enemies: readonly {
            readonly speciesName: string;
            readonly level: number;
          }[];
        } | null;
      } | null;
    }[];
  };
}

interface SpecLocationIndex {
  readonly canonicalByLocationId: ReadonlyMap<
    number,
    {
      readonly subMapId: string;
      readonly canonicalId: number;
      readonly anchor: readonly [number, number];
    }
  >;
}

const SPEC_INDEX_CACHE = new WeakMap<RegionMapSpec, SpecLocationIndex>();

function getSpecLocationIndex(spec: RegionMapSpec): SpecLocationIndex {
  const cached = SPEC_INDEX_CACHE.get(spec);
  if (cached) return cached;
  const canonicalByLocationId = new Map<
    number,
    {
      readonly subMapId: string;
      readonly canonicalId: number;
      readonly anchor: readonly [number, number];
    }
  >();
  for (const subMap of spec.subMaps) {
    for (const node of subMap.nodes) {
      const entry = {
        subMapId: subMap.id,
        canonicalId: node.locationId,
        anchor: [node.x, node.y] as const,
      };
      canonicalByLocationId.set(node.locationId, entry);
      if (node.aliasLocationIds) {
        for (const aliasId of node.aliasLocationIds) {
          canonicalByLocationId.set(aliasId, entry);
        }
      }
    }
  }
  const index: SpecLocationIndex = { canonicalByLocationId };
  SPEC_INDEX_CACHE.set(spec, index);
  return index;
}

const FALLBACK_AREA_KEY_RE = /^(?:[a-z0-9_-]+:)?(?:loc|map):\d+$/i;

export function parseAreaKeyLocationId(
  areaKey: string | null | undefined,
  expectedNamespace: string | null = null,
): number | null {
  if (!areaKey) return null;
  const expectedPrefix = expectedNamespace ? `${expectedNamespace}:loc:` : "loc:";
  if (!areaKey.startsWith(expectedPrefix)) return null;
  const idPart = areaKey.slice(expectedPrefix.length);
  if (!/^\d+$/.test(idPart)) return null;
  const id = Number.parseInt(idPart, 10);
  return Number.isInteger(id) ? id : null;
}

function isUsableAreaName(areaName: string, areaKey: string): boolean {
  const trimmed = areaName.trim();
  if (trimmed.length === 0) return false;
  if (trimmed === areaKey) return false;
  return !FALLBACK_AREA_KEY_RE.test(trimmed);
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

const ENCOUNTER_KIND_LABEL: Readonly<Record<AreaSlotView["encounterKind"], string>> = {
  wild: "Wild",
  safari: "Safari",
  static: "Static",
  roaming: "Roaming",
};

function toPokemonSummary(
  mon: Pick<
    TrackedPokemonView,
    "pokemonId" | "currentSpeciesId" | "displayName" | "currentSpeciesName" | "status" | "isShiny"
  >,
  linkedStatusByPokemonId: Readonly<Record<string, SoulLinkPokemonEffectiveStatus>> | null,
): ProjectedMapPokemonSummary {
  const effective = linkedStatusByPokemonId?.[mon.pokemonId];
  const linkedDead = effective === "linked_dead" || effective === "link_broken";
  return {
    speciesId: mon.currentSpeciesId,
    displayName: formatPokemonDisplayName(mon.displayName, mon.currentSpeciesName),
    speciesName: formatGameName(mon.currentSpeciesName),
    status: mon.status,
    linkedDead,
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
  const { canonicalByLocationId } = getSpecLocationIndex(spec);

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

  const localMember = room?.projected.members.find((m) => m.isLocal) ?? null;
  const linkedStatusByPokemonId = localMember?.pokemonEffectiveStatus ?? null;

  const pokemonById = new Map<string, RegionMapTrackerInput["pokemon"][number]>();
  if (tracker) {
    for (const mon of tracker.pokemon) {
      pokemonById.set(mon.pokemonId, mon);
    }
  }

  // Group tracker area slots by canonical node ID using strict namespace matching.
  const slotsByCanonicalId = new Map<number, RegionMapTrackerInput["areaSlots"][number][]>();
  const localizedNameByCanonicalId = new Map<number, string>();
  if (tracker) {
    for (const area of tracker.availableAreas ?? []) {
      const id = parseAreaKeyLocationId(area.areaKey, spec.areaNamespace);
      if (id !== null && isUsableAreaName(area.areaName, area.areaKey)) {
        localizedNameByCanonicalId.set(id, area.areaName);
      }
    }
    for (const slot of tracker.areaSlots) {
      const locId = parseAreaKeyLocationId(slot.areaKey, spec.areaNamespace);
      if (locId === null) continue;
      const mapped = canonicalByLocationId.get(locId);
      if (!mapped || mapped.subMapId !== activeSubMap.id) continue;
      const list = slotsByCanonicalId.get(mapped.canonicalId);
      if (list) {
        list.push(slot);
      } else {
        slotsByCanonicalId.set(mapped.canonicalId, [slot]);
      }
      if (
        locId === mapped.canonicalId &&
        !localizedNameByCanonicalId.has(locId) &&
        isUsableAreaName(slot.areaName, slot.areaKey)
      ) {
        localizedNameByCanonicalId.set(mapped.canonicalId, slot.areaName);
      }
    }
  }

  const unresolvedByCanonicalId = new Map<number, RegionMapTrackerInput["pokemon"][number]>();
  if (tracker) {
    for (const mon of tracker.pokemon) {
      if (!mon.unresolved) continue;
      const locId = parseAreaKeyLocationId(mon.areaKey, spec.areaNamespace);
      if (locId === null) continue;
      const mapped = canonicalByLocationId.get(locId);
      if (!mapped || mapped.subMapId !== activeSubMap.id) continue;
      if (!unresolvedByCanonicalId.has(mapped.canonicalId)) {
        unresolvedByCanonicalId.set(mapped.canonicalId, mon);
      }
    }
  }

  // Resolve Soul Link partners (full-region summaries for the side rail + pins on the active sub-map).
  const partnersByCanonicalId = new Map<number, ProjectedPartnerPin[]>();
  const partners: ProjectedPartnerSummary[] = [];
  const activeRunNumber = room?.projected.runNumber ?? null;
  const activePartners =
    room?.projected.members.filter((m) => !m.isLocal && m.leftAtMs === null) ?? [];
  for (let i = 0; i < activePartners.length; i++) {
    const member = activePartners[i];
    if (!member) continue;
    const initial = member.displayName.trim().slice(0, 1).toUpperCase() || "?";
    const colorIndex = i % 4;

    const rawTel = member.telemetry;
    const telMatchesRun =
      rawTel !== null &&
      (activeRunNumber === null || rawTel.runNumber === activeRunNumber) &&
      (member.boundAttemptId === null || rawTel.attemptId === member.boundAttemptId);
    const tel = telMatchesRun ? rawTel : null;

    const enemies = tel?.battle?.enemies ?? [];
    const battleEnemySummary =
      enemies.length > 0
        ? enemies.map((e) => `${formatGameName(e.speciesName)} Lv.${e.level}`).join(", ")
        : null;
    const rawAreaName = tel?.areaName ?? tel?.battle?.areaName ?? "";
    const formattedAreaName = rawAreaName ? formatGameName(rawAreaName) : null;

    const effectiveAreaKey = tel?.areaKey ?? tel?.battle?.areaKey ?? null;
    const locId = parseAreaKeyLocationId(effectiveAreaKey, spec.areaNamespace);
    const mapped = locId !== null ? (canonicalByLocationId.get(locId) ?? null) : null;

    partners.push({
      memberId: member.memberId,
      displayName: member.displayName,
      initial,
      colorIndex,
      connected: member.connected,
      subMapId: mapped?.subMapId ?? null,
      locationId: mapped?.canonicalId ?? null,
      cell: mapped?.anchor ?? null,
      areaName: formattedAreaName,
      badgeCount: tel?.badgeCount ?? null,
      battleEnemySummary,
    });

    if (!mapped || mapped.subMapId !== activeSubMap.id) continue;

    const pin: ProjectedPartnerPin = {
      memberId: member.memberId,
      displayName: member.displayName,
      initial,
      colorIndex,
      connected: member.connected,
      locationId: mapped.canonicalId,
      areaName: formattedAreaName ?? "",
      badgeCount: tel?.badgeCount ?? null,
      battleEnemySummary,
    };
    const existing = partnersByCanonicalId.get(mapped.canonicalId);
    if (existing) {
      existing.push(pin);
    } else {
      partnersByCanonicalId.set(mapped.canonicalId, [pin]);
    }
  }

  // Index Soul Link route pairs by local pokemonId (authoritative for manual reassignments) and by canonical node ID.
  const localMemberId = room?.projected.localMemberId ?? localMember?.memberId ?? null;
  type IndexedSoulLinkGroup = {
    readonly slotKey: string | null;
    readonly localPokemonId: string | null;
    readonly pair: ProjectedMapLinkPair;
  };
  const soulLinkGroupByLocalPokemonId = new Map<string, IndexedSoulLinkGroup>();
  const soulLinkGroupsByCanonicalId = new Map<number, IndexedSoulLinkGroup[]>();
  if (room?.projected.groups) {
    for (const group of room.projected.groups) {
      if (group.status === "ignored") continue;
      const localSlot =
        localMemberId !== null
          ? (group.members.find((m) => m.memberId === localMemberId) ?? null)
          : null;
      const partnerSlots = group.members
        .filter((m) => m.memberId !== localMemberId)
        .map((m) => ({
          memberId: m.memberId,
          displayName: m.displayName,
          speciesId: m.speciesId,
          speciesName: m.speciesName ? formatGameName(m.speciesName) : null,
          pokemonName: m.displayNameMon
            ? formatPokemonDisplayName(m.displayNameMon, m.speciesName)
            : null,
          isShiny: m.isShiny,
          status: m.status,
          failedSpeciesName: m.failedSpeciesName ? formatGameName(m.failedSpeciesName) : null,
        }));
      if (partnerSlots.length === 0) continue;
      const entry: IndexedSoulLinkGroup = {
        slotKey: group.slotKey ?? null,
        localPokemonId: localSlot?.pokemonId ?? null,
        pair: {
          status: group.status,
          partners: partnerSlots,
        },
      };
      if (entry.localPokemonId && !soulLinkGroupByLocalPokemonId.has(entry.localPokemonId)) {
        soulLinkGroupByLocalPokemonId.set(entry.localPokemonId, entry);
      }
      const locId = parseAreaKeyLocationId(group.areaKey, spec.areaNamespace);
      if (locId === null) continue;
      const mapped = canonicalByLocationId.get(locId);
      if (!mapped || mapped.subMapId !== activeSubMap.id) continue;
      const existing = soulLinkGroupsByCanonicalId.get(mapped.canonicalId);
      if (existing) {
        existing.push(entry);
      } else {
        soulLinkGroupsByCanonicalId.set(mapped.canonicalId, [entry]);
      }
    }
  }

  // Project Gyms & League pin states, reusing badges.ts for League trainer progression.
  const badgeMask = liveState?.trainer?.badges ?? 0;
  const bossMask = liveState?.trainer?.bossProgressMask ?? 0;
  const badgeProgress = projectBadgeProgress({
    gameId: spec.gameIds[0] ?? null,
    badgeMask,
    bossProgressMask: bossMask,
    levelCap: levelCap ?? null,
  });
  const nextLeagueTrainer =
    badgeProgress.stage === "league"
      ? (badgeProgress.league.find((t) => t.status === "next") ?? null)
      : null;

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

    const capReferenceLevel =
      gym.isLeague && status === "next" && nextLeagueTrainer
        ? nextLeagueTrainer.aceLevel
        : gym.aceLevel;
    const caps = computeGymEffectiveCaps(capReferenceLevel, levelCap?.rule ?? null);
    gymByLocationId.set(gym.locationId, {
      ...gym,
      status,
      nextTargetName: gym.isLeague && nextLeagueTrainer ? nextLeagueTrainer.name : null,
      nextTargetRole: gym.isLeague && nextLeagueTrainer ? nextLeagueTrainer.roleLabel : null,
      nextTargetAceLevel: gym.isLeague && nextLeagueTrainer ? nextLeagueTrainer.aceLevel : null,
      effectiveAceCap: caps.aceCap,
      effectiveRestCap: caps.restCap,
    });
  }

  let openEncounterCount = 0;
  let caughtEncounterCount = 0;
  let failedEncounterCount = 0;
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
      isUsableAreaName(liveState.location.name, "")
        ? formatGameName(liveState.location.name)
        : null;
    const localName = localizedNameByCanonicalId.get(node.locationId);
    const displayName = liveDirectName ?? (localName ? formatGameName(localName) : node.label);

    const rawSlots = slotsByCanonicalId.get(node.locationId) ?? [];
    const primaryWildSlot =
      rawSlots.find((s) => s.encounterKind === "wild") ??
      rawSlots.find((s) => s.encounterKind === "safari") ??
      null;
    const otherSlots = rawSlots.filter((s) => s !== primaryWildSlot);
    const unresolvedMon = unresolvedByCanonicalId.get(node.locationId) ?? null;

    let encounterStatus: MapEncounterStatus = "none";
    let caughtPokemon: ProjectedMapPokemonSummary | null = null;
    let primaryCaughtPokemonId: string | null = null;
    let primaryResolvedSlot: RegionMapTrackerInput["areaSlots"][number] | null = primaryWildSlot;
    let failedSpeciesName: string | null = null;
    const secondaryEncounters: ProjectedSecondaryEncounter[] = [];

    const appendExtraPokemon = (slot: RegionMapTrackerInput["areaSlots"][number]) => {
      for (const id of slot.alternativePokemonIds) {
        const mon = pokemonById.get(id);
        if (mon) {
          secondaryEncounters.push({
            kindLabel: "Alt",
            pokemon: toPokemonSummary(mon, linkedStatusByPokemonId),
          });
        }
      }
      for (const id of slot.extraPokemonIds) {
        const mon = pokemonById.get(id);
        if (mon) {
          secondaryEncounters.push({
            kindLabel: "Extra",
            pokemon: toPokemonSummary(mon, linkedStatusByPokemonId),
          });
        }
      }
    };

    if (primaryWildSlot) {
      if (primaryWildSlot.status === "caught") {
        encounterStatus = "caught";
        const mon = primaryWildSlot.primaryPokemonId
          ? (pokemonById.get(primaryWildSlot.primaryPokemonId) ?? null)
          : null;
        caughtPokemon = mon ? toPokemonSummary(mon, linkedStatusByPokemonId) : null;
        primaryCaughtPokemonId = mon?.pokemonId ?? null;
        appendExtraPokemon(primaryWildSlot);
        caughtEncounterCount += 1;
      } else if (primaryWildSlot.status === "failed") {
        encounterStatus = "failed";
        failedSpeciesName = primaryWildSlot.failedEncounter?.speciesName
          ? formatGameName(primaryWildSlot.failedEncounter.speciesName)
          : null;
        appendExtraPokemon(primaryWildSlot);
        failedEncounterCount += 1;
      } else if (primaryWildSlot.status === "open") {
        encounterStatus = "open";
        appendExtraPokemon(primaryWildSlot);
        openEncounterCount += 1;
      } else {
        // Explicitly ignored slot stays "none" instead of falling back to open.
        encounterStatus = "none";
      }
    } else if (node.hasEncounter) {
      encounterStatus = "open";
      openEncounterCount += 1;
    } else {
      const fallbackCaught = otherSlots.find((s) => s.status === "caught") ?? null;
      const fallbackFailed = otherSlots.find((s) => s.status === "failed") ?? null;
      if (fallbackCaught) {
        encounterStatus = "caught";
        primaryResolvedSlot = fallbackCaught;
        const mon = fallbackCaught.primaryPokemonId
          ? (pokemonById.get(fallbackCaught.primaryPokemonId) ?? null)
          : null;
        caughtPokemon = mon ? toPokemonSummary(mon, linkedStatusByPokemonId) : null;
        primaryCaughtPokemonId = mon?.pokemonId ?? null;
        appendExtraPokemon(fallbackCaught);
        caughtEncounterCount += 1;
      } else if (fallbackFailed) {
        encounterStatus = "failed";
        primaryResolvedSlot = fallbackFailed;
        failedSpeciesName = fallbackFailed.failedEncounter?.speciesName
          ? formatGameName(fallbackFailed.failedEncounter.speciesName)
          : null;
        appendExtraPokemon(fallbackFailed);
        failedEncounterCount += 1;
      }
    }

    // Preserve secondary (static/roaming) catches alongside the primary wild slot outcome.
    for (const slot of otherSlots) {
      if (
        slot.status === "caught" &&
        slot.primaryPokemonId &&
        slot.primaryPokemonId !== primaryCaughtPokemonId
      ) {
        const mon = pokemonById.get(slot.primaryPokemonId);
        if (mon) {
          secondaryEncounters.push({
            kindLabel: ENCOUNTER_KIND_LABEL[slot.encounterKind],
            pokemon: toPokemonSummary(mon, linkedStatusByPokemonId),
          });
        }
      }
    }

    if (unresolvedMon && encounterStatus !== "caught" && encounterStatus !== "failed") {
      if (encounterStatus === "open") {
        openEncounterCount = Math.max(0, openEncounterCount - 1);
      }
      encounterStatus = "unresolved";
      caughtPokemon = toPokemonSummary(unresolvedMon, linkedStatusByPokemonId);
    }

    const candidateGroups = soulLinkGroupsByCanonicalId.get(node.locationId) ?? [];
    const matchedGroup =
      (primaryCaughtPokemonId
        ? soulLinkGroupByLocalPokemonId.get(primaryCaughtPokemonId)
        : undefined) ??
      (primaryResolvedSlot?.slotKey
        ? candidateGroups.find((g) => g.slotKey === primaryResolvedSlot.slotKey)
        : undefined) ??
      (primaryWildSlot || node.hasEncounter
        ? candidateGroups.find(
            (g) =>
              g.slotKey !== null &&
              (/:wild(?::|$)/.test(g.slotKey) || /:safari(?::|$)/.test(g.slotKey)),
          )
        : undefined) ??
      candidateGroups[0] ??
      null;

    nodes.push({
      ...node,
      displayName,
      isPlayerHere,
      partnersHere: partnersByCanonicalId.get(node.locationId) ?? [],
      encounterStatus,
      hasUnresolved: unresolvedMon !== null,
      caughtPokemon,
      secondaryEncounters,
      failedSpeciesName,
      soulLinkPair: matchedGroup?.pair ?? null,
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
    partners,
    playerLocationId:
      resolvedPlayer && resolvedPlayer.subMapId === activeSubMap.id
        ? resolvedPlayer.canonicalId
        : null,
    playerSubMapId: resolvedPlayer?.subMapId ?? null,
    unmappedPlayerLocationName,
    openEncounterCount,
    caughtEncounterCount,
    failedEncounterCount,
  };
}
