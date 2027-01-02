import {
  HGSS_PROFILE_IDS,
  MEMORY_PROFILE_META,
  hasWildEncounterAreaKey,
  type LiveGameState,
} from "@lockin/domain";
import { describe, expect, it } from "vitest";
import { buildBadgeSpriteUrl, buildPokemonSpriteUrl } from "../../hooks/sprite-url.ts";
import { projectBadgeProgress } from "../badges.ts";
import { HGSS_REGION_MAP } from "./hgss.ts";
import { HOENN_REGION_MAP } from "./hoenn.ts";
import { KANTO_REGION_MAP } from "./kanto.ts";
import {
  parseAreaKeyLocationId,
  projectRegionMap,
  type RegionMapRoomInput,
  type RegionMapTrackerInput,
} from "./projector.ts";
import { getRegionMapSpec } from "./registry.ts";
import { SINNOH_REGION_MAP } from "./sinnoh.ts";
import { UNOVA_REGION_MAP } from "./unova.ts";

function makeLiveState(overrides?: Partial<LiveGameState>): LiveGameState {
  return {
    profile: "bprd_rev0",
    epoch: 1,
    seq: 1,
    frame: 100,
    updatedAtMs: 1_000,
    scene: "overworld",
    trainer: { tid: 1, sid: 2, badges: 0b0000_0011, badgeCount: 2, bossProgressMask: 0 },
    location: { mapHeaderId: 0x0305, locationId: 93, name: "ORANIA CITY", settled: true },
    hasPokeballs: true,
    party: [],
    boxedCount: 0,
    currentBox: 0,
    boxedPokemon: [],
    battle: null,
    e4HealingItemCount: null,
    repelSteps: null,
    warning: null,
    ...overrides,
  };
}

describe("region map registry and projector", () => {
  it("resolves supported specs, excludes Diamond/Pearl, and enforces areaKey namespaces", () => {
    expect(getRegionMapSpec("firered")?.id).toBe("kanto");
    expect(getRegionMapSpec("leafgreen")?.id).toBe("kanto");
    expect(getRegionMapSpec("emerald")?.id).toBe("hoenn");
    expect(getRegionMapSpec("platinum")?.id).toBe("sinnoh");
    expect(getRegionMapSpec("diamond")).toBeNull();
    expect(getRegionMapSpec("pearl")).toBeNull();
    expect(getRegionMapSpec("unknown")).toBeNull();

    expect(parseAreaKeyLocationId("frlg:loc:93", "frlg")).toBe(93);
    expect(parseAreaKeyLocationId("hoenn:loc:0", "hoenn")).toBe(0);
    expect(parseAreaKeyLocationId("loc:93", "frlg")).toBeNull();
    expect(parseAreaKeyLocationId("loc:126", null)).toBe(126);
    expect(parseAreaKeyLocationId("frlg:loc:93", null)).toBeNull();
    expect(parseAreaKeyLocationId("frlg:map:773", "frlg")).toBeNull();
    expect(parseAreaKeyLocationId(null, null)).toBeNull();
  });

  it("projects Emerald routes, Littleroot Town (loc 0), Emerald-only dungeons, and Hoenn gyms", () => {
    expect(getRegionMapSpec("emerald")).toBe(HOENN_REGION_MAP);
    const map = projectRegionMap({
      spec: HOENN_REGION_MAP,
      liveState: makeLiveState({
        profile: "bped_rev0",
        trainer: { tid: 1, sid: 2, badges: 0b0000_0001, badgeCount: 1, bossProgressMask: 0 },
        location: { mapHeaderId: 0x0000, locationId: 0, name: "WURZELHEIM", settled: true },
      }),
      tracker: {
        pokemon: [],
        areaSlots: [
          {
            areaKey: "hoenn:loc:16",
            areaName: "Route 101",
            encounterKind: "wild",
            status: "caught",
            primaryPokemonId: null,
            alternativePokemonIds: [],
            extraPokemonIds: [],
            failedEncounter: null,
          },
        ],
      },
    });
    expect(map.playerLocationId).toBe(0);
    expect(map.nodes.find((n) => n.isPlayerHere)).toMatchObject({
      locationId: 0,
      displayName: "Wurzelheim",
    });
    expect(map.nodes.find((n) => n.locationId === 16)?.encounterStatus).toBe("caught");
    expect(map.nodes.find((n) => n.locationId === 199)?.encounterStatus).toBe("open");
    expect(map.nodes.find((n) => n.gym?.status === "next")?.gym?.leaderName).toBe("Brawly");
    const ids = map.nodes.flatMap((n) => [n.locationId, ...(n.aliasLocationIds ?? [])]);
    expect(new Set(ids).size).toBe(ids.length);
    for (const node of map.nodes) {
      for (const [x, y] of node.cells) {
        expect(x >= 0 && x < map.subMap.imageWidth && y >= 0 && y < map.subMap.imageHeight).toBe(
          true,
        );
      }
    }
  });

  it("uses the English ROM's own city labels even for unvisited Unova locations", () => {
    const spec = getRegionMapSpec("black2", "ireo_rev0");
    if (!spec) throw new Error("Missing Unova map");
    const map = projectRegionMap({
      spec,
      liveState: makeLiveState({
        profile: "ireo_rev0",
        location: { mapHeaderId: 437, locationId: 124, name: "Route 19", settled: true },
      }),
      tracker: {
        areaSlots: [],
        pokemon: [],
        availableAreas: [
          { areaKey: "b2w2:loc:117", areaName: "Aspertia City" },
          { areaKey: "b2w2:loc:146", areaName: "Gate" },
          { areaKey: "hoenn:loc:117", areaName: "Other region" },
        ],
      },
    });
    expect(map.regionName).toBe("Unova");
    expect(map.nodes.find((n) => n.locationId === 117)?.displayName).toBe("Aspertia City");
    expect(map.playerLocationId).toBe(124);
  });

  it("projects Black 2 routes, interior aliases and League progress on the sequel map", () => {
    expect(getRegionMapSpec("black2")).toBe(UNOVA_REGION_MAP);
    expect(getRegionMapSpec("black")).toBeNull();
    const map = projectRegionMap({
      spec: UNOVA_REGION_MAP,
      liveState: makeLiveState({
        profile: "ired_rev0",
        location: { mapHeaderId: 437, locationId: 124, name: "Route 19", settled: true },
      }),
      tracker: {
        pokemon: [],
        areaSlots: [
          {
            areaKey: "b2w2:loc:124",
            areaName: "Route 19",
            encounterKind: "wild",
            status: "caught",
            primaryPokemonId: null,
            alternativePokemonIds: [],
            extraPokemonIds: [],
            failedEncounter: null,
          },
        ],
      },
    });
    expect(map.nodes.find((n) => n.isPlayerHere)).toMatchObject({
      locationId: 124,
      encounterStatus: "caught",
    });
    expect(map.nodes.find((n) => n.locationId === 125)?.encounterStatus).toBe("open");
    expect(map.nodes.find((n) => n.gym?.status === "next")?.gym?.leaderName).toBe("Burgh");
    const complete = projectRegionMap({
      spec: UNOVA_REGION_MAP,
      liveState: makeLiveState({
        profile: "ired_rev0",
        location: { mapHeaderId: 0, locationId: 146, name: "Gate", settled: true },
        trainer: { tid: 1, sid: 2, badgeCount: 8, badges: 255, bossProgressMask: 31 },
      }),
    });
    expect(complete.playerLocationId).toBe(117);
    expect(complete.nodes.find((n) => n.locationId === 44)?.gym?.status).toBe("earned");
    const ids = map.nodes.flatMap((n) => [n.locationId, ...(n.aliasLocationIds ?? [])]);
    expect(new Set(ids).size).toBe(ids.length);
    for (const node of map.nodes) {
      for (const [x, y] of node.cells) {
        expect(x >= 0 && x < map.subMap.imageWidth && y >= 0 && y < map.subMap.imageHeight).toBe(
          true,
        );
      }
    }
  });

  it("places player on current city, resolves verified aliases, and auto-switches Sevii sub-maps", () => {
    const vermilion = projectRegionMap({
      spec: KANTO_REGION_MAP,
      liveState: makeLiveState(),
    });
    expect(vermilion.subMap.id).toBe("kanto");
    expect(vermilion.playerLocationId).toBe(93);
    expect(vermilion.playerSubMapId).toBe("kanto");
    const vermilionNode = vermilion.nodes.find((n) => n.locationId === 93);
    expect(vermilionNode?.isPlayerHere).toBe(true);
    expect(vermilionNode?.displayName).toBe("Orania City");

    // Silph Co. (134) aliases cleanly onto Saffron City (98) without renaming Saffron
    const silph = projectRegionMap({
      spec: KANTO_REGION_MAP,
      liveState: makeLiveState({
        location: { mapHeaderId: 0x0120, locationId: 134, name: "SILPH CO.", settled: true },
      }),
    });
    expect(silph.playerLocationId).toBe(98);
    expect(silph.nodes.find((n) => n.locationId === 98)?.displayName).toBe("Saffron City");

    // Verified Sevii interior exit warps: Ember Spa (195) -> Kindle Road (150),
    // Rocket Warehouse (178) -> Five Isle Meadow (161), Tanoby Key (186) -> Sevault Canyon (169).
    const emberSpa = projectRegionMap({
      spec: KANTO_REGION_MAP,
      liveState: makeLiveState({
        location: { mapHeaderId: 0x0151, locationId: 195, name: "GLUTTHERME", settled: true },
      }),
    });
    expect(emberSpa.subMap.id).toBe("sevii_123");
    expect(emberSpa.playerLocationId).toBe(150);

    const warehouse = projectRegionMap({
      spec: KANTO_REGION_MAP,
      liveState: makeLiveState({
        location: { mapHeaderId: 0x0152, locationId: 178, name: "ROCKET-LAGER", settled: true },
      }),
    });
    expect(warehouse.subMap.id).toBe("sevii_45");
    expect(warehouse.playerLocationId).toBe(161);

    const tanobyKey = projectRegionMap({
      spec: KANTO_REGION_MAP,
      liveState: makeLiveState({
        location: { mapHeaderId: 0x0153, locationId: 186, name: "TANOBY-SCHLÜSSEL", settled: true },
      }),
    });
    expect(tanobyKey.subMap.id).toBe("sevii_67");
    expect(tanobyKey.playerLocationId).toBe(169);
  });

  it("preserves ignored, mixed wild/static, unresolved, linked-dead, and independent shared-cell encounters", () => {
    const tracker: RegionMapTrackerInput = {
      areaSlots: [
        // Ignored wild slot on Route 1 must NOT fall back to open
        {
          areaKey: "frlg:loc:101",
          areaName: "frlg:loc:101",
          encounterKind: "wild",
          status: "ignored",
          primaryPokemonId: null,
          alternativePokemonIds: [],
          extraPokemonIds: [],
          failedEncounter: null,
        },
        // Route 12 has BOTH an open wild slot and a caught static Snorlax
        {
          areaKey: "frlg:loc:112",
          areaName: "ROUTE 12",
          encounterKind: "wild",
          status: "open",
          primaryPokemonId: null,
          alternativePokemonIds: [],
          extraPokemonIds: [],
          failedEncounter: null,
        },
        {
          areaKey: "frlg:loc:112",
          areaName: "ROUTE 12",
          encounterKind: "static",
          status: "caught",
          primaryPokemonId: "mon_snorlax",
          alternativePokemonIds: [],
          extraPokemonIds: [],
          failedEncounter: null,
        },
        // Route 2 has a primary caught mon (linked-dead) AND a second unresolved mon
        {
          areaKey: "frlg:loc:102",
          areaName: "ROUTE 2",
          encounterKind: "wild",
          status: "caught",
          primaryPokemonId: "mon_r2",
          alternativePokemonIds: [],
          extraPokemonIds: [],
          failedEncounter: null,
        },
        // S.S. Anne (128) catch stays independent from Vermilion City (93)
        {
          areaKey: "frlg:loc:128",
          areaName: "M.S. ANNE",
          encounterKind: "wild",
          status: "caught",
          primaryPokemonId: "mon_anne",
          alternativePokemonIds: [],
          extraPokemonIds: [],
          failedEncounter: null,
        },
      ],
      pokemon: [
        {
          pokemonId: "mon_snorlax",
          currentSpeciesId: 143,
          currentSpeciesName: "Relaxo",
          displayName: "Nap",
          status: "alive",
          isShiny: false,
          unresolved: false,
          areaKey: "frlg:loc:112",
        },
        {
          pokemonId: "mon_r2",
          currentSpeciesId: 16,
          currentSpeciesName: "Taubsi",
          displayName: "Birb",
          status: "alive",
          isShiny: false,
          unresolved: false,
          areaKey: "frlg:loc:102",
        },
        {
          pokemonId: "mon_r2_unres",
          currentSpeciesId: 19,
          currentSpeciesName: "Rattfratz",
          displayName: "Rat",
          status: "alive",
          isShiny: false,
          unresolved: true,
          areaKey: "frlg:loc:102",
        },
        {
          pokemonId: "mon_anne",
          currentSpeciesId: 129,
          currentSpeciesName: "Karpador",
          displayName: "Splash",
          status: "alive",
          isShiny: false,
          unresolved: false,
          areaKey: "frlg:loc:128",
        },
      ],
    };

    const room: RegionMapRoomInput = {
      projected: {
        runNumber: 3,
        members: [
          {
            memberId: "me",
            displayName: "Luca",
            isLocal: true,
            leftAtMs: null,
            boundAttemptId: "att_me",
            connected: true,
            pokemonEffectiveStatus: { mon_r2: "linked_dead" },
            telemetry: null,
          },
          // Valid partner in battle with null overworld areaKey -> falls back to battle.areaKey
          {
            memberId: "p1",
            displayName: "Alex",
            isLocal: false,
            leftAtMs: null,
            boundAttemptId: "att_p1",
            connected: true,
            telemetry: {
              runNumber: 3,
              attemptId: "att_p1",
              areaKey: null,
              areaName: null,
              badgeCount: 2,
              battle: {
                areaKey: "frlg:loc:103",
                areaName: "ROUTE 3",
                enemies: [{ speciesName: "Pikachu", level: 7 }],
              },
            },
          },
          // Stale partner telemetry from run #2 must be rejected
          {
            memberId: "p_stale",
            displayName: "Old",
            isLocal: false,
            leftAtMs: null,
            boundAttemptId: "att_old_new",
            connected: true,
            telemetry: {
              runNumber: 2,
              attemptId: "att_old_prev",
              areaKey: "frlg:loc:104",
              areaName: "ROUTE 4",
              badgeCount: 1,
              battle: null,
            },
          },
          // Foreign namespace (Sinnoh bare loc:104) must be rejected on FireRed map
          {
            memberId: "p_foreign",
            displayName: "Sinnoh",
            isLocal: false,
            leftAtMs: null,
            boundAttemptId: "att_foreign",
            connected: true,
            telemetry: {
              runNumber: 3,
              attemptId: "att_foreign",
              areaKey: "loc:104",
              areaName: "Vista Lighthouse",
              badgeCount: 1,
              battle: null,
            },
          },
        ],
      },
    };

    const projected = projectRegionMap({
      spec: KANTO_REGION_MAP,
      liveState: makeLiveState(),
      tracker,
      room,
      levelCap: {
        capLevel: 24,
        rule: { kind: "ace_plus_rest", aceCount: 1, aceOffset: 0, restOffset: -2 },
      },
    });

    // Ignored Route 1 stays "none" and preserves clean label "Route 1" instead of fallback key
    const route1 = projected.nodes.find((n) => n.locationId === 101);
    expect(route1?.encounterStatus).toBe("none");
    expect(route1?.displayName).toBe("Route 1");

    // Route 12 keeps open wild slot AND preserves static Snorlax catch in secondaryEncounters
    const route12 = projected.nodes.find((n) => n.locationId === 112);
    expect(route12?.encounterStatus).toBe("open");
    expect(route12?.secondaryEncounters).toHaveLength(1);
    expect(route12?.secondaryEncounters[0]).toMatchObject({
      kindLabel: "Static",
      pokemon: { displayName: "Nap", speciesId: 143 },
    });

    // Route 2 keeps primary caught mon (marked linkedDead) AND flags hasUnresolved
    const route2 = projected.nodes.find((n) => n.locationId === 102);
    expect(route2?.encounterStatus).toBe("caught");
    expect(route2?.caughtPokemon).toMatchObject({ displayName: "Birb", linkedDead: true });
    expect(route2?.hasUnresolved).toBe(true);

    // S.S. Anne catch stays separate from Vermilion City
    expect(projected.nodes.find((n) => n.locationId === 93)?.encounterStatus).toBe("none");
    expect(projected.nodes.find((n) => n.locationId === 128)?.encounterStatus).toBe("caught");

    // Partner battle fallback works; stale and foreign-namespace partners are filtered out
    expect(projected.nodes.find((n) => n.locationId === 103)?.partnersHere).toHaveLength(1);
    expect(projected.nodes.find((n) => n.locationId === 103)?.partnersHere[0]).toMatchObject({
      displayName: "Alex",
      battleEnemySummary: "Pikachu Lv.7",
    });
    expect(projected.nodes.find((n) => n.locationId === 104)?.partnersHere).toHaveLength(0);
  });

  it("projects Platinum Sinnoh badges, independent Maniac Tunnel, and first Elite Four cap on League pin", () => {
    // 8 badges earned, 0 E4 beaten -> League pin must show Aaron (Lv.53), NOT Cynthia (Lv.62)
    const preE4 = projectRegionMap({
      spec: SINNOH_REGION_MAP,
      liveState: makeLiveState({
        profile: "cpud_rev0",
        trainer: { tid: 1, sid: 2, badges: 0xff, badgeCount: 8, bossProgressMask: 0 },
        location: { mapHeaderId: 150, locationId: 71, name: "Galaktik-Zentrale", settled: true },
      }),
      tracker: {
        areaSlots: [
          {
            areaKey: "loc:67",
            areaName: "Maniac-Tunnel",
            encounterKind: "wild",
            status: "caught",
            primaryPokemonId: "mon_tun",
            alternativePokemonIds: [],
            extraPokemonIds: [],
            failedEncounter: null,
          },
        ],
        pokemon: [
          {
            pokemonId: "mon_tun",
            currentSpeciesId: 74,
            currentSpeciesName: "Kleinstein",
            displayName: "Rock",
            status: "alive",
            isShiny: false,
            unresolved: false,
            areaKey: "loc:67",
          },
        ],
      },
      levelCap: {
        capLevel: 53,
        rule: { kind: "flat", offset: 0 },
      },
    });

    // Galactic HQ (71) aliases to Veilstone (12); Maniac Tunnel (67) stays separate from Ruin Maniac Cave (66)
    expect(preE4.playerLocationId).toBe(12);
    expect(preE4.nodes.find((n) => n.locationId === 67)?.encounterStatus).toBe("caught");
    expect(preE4.nodes.find((n) => n.locationId === 66)?.encounterStatus).toBe("open");
    // Spring Path (75) has no wild encounters
    expect(preE4.nodes.find((n) => n.locationId === 75)?.encounterStatus).toBe("none");

    const sinnohLeague = preE4.nodes.find((n) => n.locationId === 15)?.gym;
    expect(sinnohLeague).toMatchObject({
      status: "next",
      nextTargetName: "Aaron",
      nextTargetRole: "Elite Four #1",
      nextTargetAceLevel: 53,
      effectiveAceCap: 53,
      effectiveRestCap: 53,
    });

    // FireRed 8 badges, 0 E4 beaten -> Indigo League pin shows Lorelei (Lv.54), NOT Champion (Lv.63)
    const frPreE4 = projectRegionMap({
      spec: KANTO_REGION_MAP,
      liveState: makeLiveState({
        trainer: { tid: 1, sid: 2, badges: 0xff, badgeCount: 8, bossProgressMask: 0 },
      }),
      levelCap: { capLevel: 54, rule: { kind: "flat", offset: 0 } },
    });
    expect(frPreE4.nodes.find((n) => n.locationId === 97)?.gym).toMatchObject({
      status: "next",
      nextTargetName: "Lorelei",
      nextTargetAceLevel: 54,
      effectiveAceCap: 54,
    });

    // After Cynthia (bit 18) defeated -> Sinnoh League earned; Distortion World (117) aliases to Mt. Coronet (50)
    const cleared = projectRegionMap({
      spec: SINNOH_REGION_MAP,
      liveState: makeLiveState({
        profile: "cpud_rev0",
        trainer: { tid: 1, sid: 2, badges: 0xff, badgeCount: 8, bossProgressMask: 1 << 18 },
        location: { mapHeaderId: 573, locationId: 117, name: "Zerrwelt", settled: true },
      }),
    });
    expect(cleared.playerLocationId).toBe(50);
    expect(cleared.nodes.find((n) => n.locationId === 15)?.gym?.status).toBe("earned");
  });

  it("projects failedEncounterCount, full-region partners, and route Soul Link pairs", () => {
    const projected = projectRegionMap({
      spec: KANTO_REGION_MAP,
      liveState: makeLiveState({
        location: { mapHeaderId: 0, locationId: 101, name: "ROUTE 1", settled: true },
      }),
      tracker: {
        areaSlots: [
          {
            areaKey: "frlg:loc:102",
            areaName: "ROUTE 2",
            encounterKind: "wild",
            status: "failed",
            primaryPokemonId: null,
            alternativePokemonIds: [],
            extraPokemonIds: [],
            failedEncounter: {
              eventId: "ev-fail-1",
              speciesId: 19,
              speciesName: "Rattata",
              familyRootId: 19,
              level: 4,
              isShiny: false,
              outcome: "fled",
              atMs: 1_000,
            },
          },
        ],
        pokemon: [],
      },
      room: {
        projected: {
          runNumber: 2,
          localMemberId: "m-local",
          groups: [
            {
              areaKey: "frlg:loc:101",
              status: "linked",
              members: [
                {
                  memberId: "m-local",
                  displayName: "You",
                  speciesId: 16,
                  speciesName: "Pidgey",
                  displayNameMon: "Sky",
                  isShiny: false,
                  status: "alive",
                  failedSpeciesName: null,
                },
                {
                  memberId: "m-sevii",
                  displayName: "Alex",
                  speciesId: 19,
                  speciesName: "Rattata",
                  displayNameMon: "Fang",
                  isShiny: false,
                  status: "alive",
                  failedSpeciesName: null,
                },
              ],
            },
            {
              areaKey: "frlg:loc:103",
              status: "ignored",
              members: [
                {
                  memberId: "m-sevii",
                  displayName: "Alex",
                  speciesId: 21,
                  speciesName: "Spearow",
                  displayNameMon: "Beak",
                  isShiny: false,
                  status: "alive",
                  failedSpeciesName: null,
                },
              ],
            },
          ],
          members: [
            {
              memberId: "m-local",
              displayName: "You",
              isLocal: true,
              leftAtMs: null,
              boundAttemptId: "att-local",
              connected: true,
              telemetry: null,
            },
            {
              memberId: "m-sevii",
              displayName: "Alex",
              isLocal: false,
              leftAtMs: null,
              boundAttemptId: "att-alex",
              connected: true,
              telemetry: {
                runNumber: 2,
                attemptId: "att-alex",
                areaKey: "frlg:loc:143",
                areaName: "EILAND EINS",
                badgeCount: 7,
                battle: null,
              },
            },
            {
              memberId: "m-stale",
              displayName: "Sam",
              isLocal: false,
              leftAtMs: null,
              boundAttemptId: "att-sam",
              connected: false,
              telemetry: {
                runNumber: 1,
                attemptId: "att-old",
                areaKey: "frlg:loc:91",
                areaName: "AZURIA CITY",
                badgeCount: 2,
                battle: null,
              },
            },
          ],
        },
      },
    });

    expect(projected.failedEncounterCount).toBe(1);

    // Full-region partner list keeps cross-submap partners with locate coordinates and strips stale telemetry
    expect(projected.partners).toHaveLength(2);
    expect(projected.partners[0]).toMatchObject({
      memberId: "m-sevii",
      subMapId: "sevii_123",
      locationId: 143,
      areaName: "Eiland Eins",
      badgeCount: 7,
    });
    expect(projected.partners[0]?.cell).not.toBeNull();
    expect(projected.partners[1]).toMatchObject({
      memberId: "m-stale",
      connected: false,
      subMapId: null,
      locationId: null,
      cell: null,
      areaName: null,
      badgeCount: null,
    });

    // Soul Link pair attaches partner slot to Route 1 and ignores ignored groups
    const route1 = projected.nodes.find((n) => n.locationId === 101);
    expect(route1?.soulLinkPair).toEqual({
      status: "linked",
      partners: [
        {
          memberId: "m-sevii",
          displayName: "Alex",
          speciesId: 19,
          speciesName: "Rattata",
          pokemonName: "Fang",
          isShiny: false,
          status: "alive",
          failedSpeciesName: null,
        },
      ],
    });
    expect(projected.nodes.find((n) => n.locationId === 103)?.soulLinkPair).toBeNull();
  });

  it("matches the primary wild Soul Link group over an earlier static group and preserves shared-nickname secondary catches", () => {
    const projected = projectRegionMap({
      spec: KANTO_REGION_MAP,
      liveState: makeLiveState({
        location: { mapHeaderId: 0, locationId: 112, name: "ROUTE 12", settled: true },
      }),
      tracker: {
        areaSlots: [
          {
            slotKey: "frlg:loc:112:wild:0",
            areaKey: "frlg:loc:112",
            areaName: "ROUTE 12",
            encounterKind: "wild",
            status: "caught",
            primaryPokemonId: "pk-wild",
            alternativePokemonIds: [],
            extraPokemonIds: [],
            failedEncounter: null,
          },
          {
            slotKey: "frlg:loc:112:static:0",
            areaKey: "frlg:loc:112",
            areaName: "ROUTE 12",
            encounterKind: "static",
            status: "caught",
            primaryPokemonId: "pk-static",
            alternativePokemonIds: [],
            extraPokemonIds: [],
            failedEncounter: null,
          },
        ],
        pokemon: [
          {
            pokemonId: "pk-wild",
            currentSpeciesId: 16,
            currentSpeciesName: "Pidgey",
            displayName: "Buddy",
            status: "alive",
            isShiny: false,
            unresolved: false,
            areaKey: "frlg:loc:112",
          },
          {
            pokemonId: "pk-static",
            currentSpeciesId: 143,
            currentSpeciesName: "Snorlax",
            displayName: "Buddy",
            status: "alive",
            isShiny: false,
            unresolved: false,
            areaKey: "frlg:loc:112",
          },
        ],
      },
      room: {
        projected: {
          runNumber: 1,
          localMemberId: "m-local",
          groups: [
            // Static group intentionally appears BEFORE the wild group
            {
              slotKey: "frlg:loc:112:static:0",
              areaKey: "frlg:loc:112",
              status: "linked",
              members: [
                {
                  memberId: "m-local",
                  displayName: "You",
                  pokemonId: "pk-static",
                  speciesId: 143,
                  speciesName: "Snorlax",
                  displayNameMon: "Buddy",
                  isShiny: false,
                  status: "alive",
                  failedSpeciesName: null,
                },
                {
                  memberId: "m-partner",
                  displayName: "Alex",
                  pokemonId: "pk-partner-static",
                  speciesId: 143,
                  speciesName: "Snorlax",
                  displayNameMon: "Dozer",
                  isShiny: false,
                  status: "alive",
                  failedSpeciesName: null,
                },
              ],
            },
            {
              slotKey: "frlg:loc:112:wild:0",
              areaKey: "frlg:loc:112",
              status: "broken_failed",
              members: [
                {
                  memberId: "m-local",
                  displayName: "You",
                  pokemonId: "pk-wild",
                  speciesId: 16,
                  speciesName: "Pidgey",
                  displayNameMon: "Buddy",
                  isShiny: false,
                  status: "link_broken",
                  failedSpeciesName: null,
                },
                {
                  memberId: "m-partner",
                  displayName: "Alex",
                  pokemonId: null,
                  speciesId: null,
                  speciesName: null,
                  displayNameMon: null,
                  isShiny: false,
                  status: "failed",
                  failedSpeciesName: "Oddish",
                },
              ],
            },
          ],
          members: [
            {
              memberId: "m-local",
              displayName: "You",
              isLocal: true,
              leftAtMs: null,
              boundAttemptId: "att-local",
              connected: true,
              telemetry: null,
            },
            {
              memberId: "m-partner",
              displayName: "Alex",
              isLocal: false,
              leftAtMs: null,
              boundAttemptId: "att-partner",
              connected: true,
              telemetry: null,
            },
          ],
        },
      },
    });

    const route12 = projected.nodes.find((n) => n.locationId === 112);
    expect(route12?.caughtPokemon?.speciesName).toBe("Pidgey");
    // Static Snorlax named "Buddy" is NOT dropped despite sharing the primary catch's nickname
    expect(route12?.secondaryEncounters).toHaveLength(1);
    expect(route12?.secondaryEncounters[0]).toMatchObject({
      kindLabel: "Static",
      pokemon: { speciesName: "Snorlax", displayName: "Buddy" },
    });
    // Soul Link pair reflects the broken wild group, not the earlier linked static group
    expect(route12?.soulLinkPair).toMatchObject({
      status: "broken_failed",
      partners: [{ memberId: "m-partner", status: "failed", failedSpeciesName: "Oddish" }],
    });

    // Manual reassignment: if Route 12's wild Pidgey is manually linked into the static group,
    // its local pokemonId wins over the now-empty wild group's slotKey
    const reassigned = projectRegionMap({
      spec: KANTO_REGION_MAP,
      liveState: makeLiveState({
        location: { mapHeaderId: 0, locationId: 112, name: "ROUTE 12", settled: true },
      }),
      tracker: {
        areaSlots: [
          {
            slotKey: "frlg:loc:112:wild:0",
            areaKey: "frlg:loc:112",
            areaName: "ROUTE 12",
            encounterKind: "wild",
            status: "caught",
            primaryPokemonId: "pk-wild",
            alternativePokemonIds: [],
            extraPokemonIds: [],
            failedEncounter: null,
          },
        ],
        pokemon: [
          {
            pokemonId: "pk-wild",
            currentSpeciesId: 16,
            currentSpeciesName: "Pidgey",
            displayName: "Buddy",
            status: "alive",
            isShiny: false,
            unresolved: false,
            areaKey: "frlg:loc:112",
          },
        ],
      },
      room: {
        projected: {
          runNumber: 1,
          localMemberId: "m-local",
          groups: [
            {
              slotKey: "frlg:loc:112:wild:0",
              areaKey: "frlg:loc:112",
              status: "waiting_partner",
              members: [
                {
                  memberId: "m-local",
                  displayName: "You",
                  pokemonId: null,
                  speciesId: null,
                  speciesName: null,
                  displayNameMon: null,
                  isShiny: false,
                  status: "empty",
                  failedSpeciesName: null,
                },
                {
                  memberId: "m-partner",
                  displayName: "Alex",
                  pokemonId: "pk-partner-oddish",
                  speciesId: 43,
                  speciesName: "Oddish",
                  displayNameMon: "Sprout",
                  isShiny: false,
                  status: "alive",
                  failedSpeciesName: null,
                },
              ],
            },
            {
              slotKey: "frlg:loc:112:static:0",
              areaKey: "frlg:loc:112",
              status: "linked",
              members: [
                {
                  memberId: "m-local",
                  displayName: "You",
                  pokemonId: "pk-wild",
                  speciesId: 16,
                  speciesName: "Pidgey",
                  displayNameMon: "Buddy",
                  isShiny: false,
                  status: "alive",
                  failedSpeciesName: null,
                },
                {
                  memberId: "m-partner",
                  displayName: "Alex",
                  pokemonId: "pk-partner-snorlax",
                  speciesId: 143,
                  speciesName: "Snorlax",
                  displayNameMon: "Dozer",
                  isShiny: false,
                  status: "alive",
                  failedSpeciesName: null,
                },
              ],
            },
          ],
          members: [
            {
              memberId: "m-local",
              displayName: "You",
              isLocal: true,
              leftAtMs: null,
              boundAttemptId: "att-local",
              connected: true,
              telemetry: null,
            },
            {
              memberId: "m-partner",
              displayName: "Alex",
              isLocal: false,
              leftAtMs: null,
              boundAttemptId: "att-partner",
              connected: true,
              telemetry: null,
            },
          ],
        },
      },
    });
    expect(reassigned.nodes.find((n) => n.locationId === 112)?.soulLinkPair).toMatchObject({
      status: "linked",
      partners: [{ memberId: "m-partner", speciesName: "Snorlax", pokemonName: "Dozer" }],
    });
  });

  it("keeps domain hasWildEncounterAreaKey in lockstep with the region maps", () => {
    expect(hasWildEncounterAreaKey("constructor:loc:16")).toBe(false);
    expect(hasWildEncounterAreaKey("__proto__:loc:16")).toBe(false);
    for (const spec of [
      KANTO_REGION_MAP,
      HOENN_REGION_MAP,
      SINNOH_REGION_MAP,
      HGSS_REGION_MAP,
      UNOVA_REGION_MAP,
    ]) {
      const prefix = spec.areaNamespace ? `${spec.areaNamespace}:loc:` : "loc:";
      for (const subMap of spec.subMaps) {
        for (const node of subMap.nodes) {
          const allIds = [node.locationId, ...(node.aliasLocationIds ?? [])];
          for (const id of allIds) {
            // Pal Park shares Fuchsia's pin, but only allows recapturing transferred Pokémon.
            const palPark = spec === HGSS_REGION_MAP && id === 55;
            expect(
              hasWildEncounterAreaKey(`${prefix}${id}`),
              `${spec.id} ${node.label} (${prefix}${id})`,
            ).toBe(node.hasEncounter && !palPark);
          }
        }
      }
    }
  });
});

it.each(HGSS_PROFILE_IDS)(
  "projects both regions, the League and all 16 badges for %s",
  (profile) => {
    const { gameId } = MEMORY_PROFILE_META[profile];
    const spec = getRegionMapSpec(gameId);
    if (!spec) throw new Error("Missing HGSS map");
    expect(spec.areaNamespace).toBe("hgss");
    const ids = spec.subMaps.flatMap((sub) =>
      sub.nodes.flatMap((n) => [n.locationId, ...(n.aliasLocationIds ?? [])]),
    );
    expect(new Set(ids).size).toBe(ids.length);
    for (const sub of spec.subMaps) {
      for (const gym of sub.gyms)
        expect(sub.nodes.some((n) => n.locationId === gym.locationId)).toBe(true);
      for (const n of sub.nodes)
        for (const [x, y] of n.cells)
          expect(x >= 0 && y >= 0 && x < sub.imageWidth && y < sub.imageHeight).toBe(true);
    }
    const map = (locationId: number, badges: number, bossProgressMask: number) =>
      projectRegionMap({
        spec,
        liveState: makeLiveState({
          profile,
          location: { locationId, name: "", mapHeaderId: 33, settled: true },
          trainer: {
            tid: 1,
            sid: 2,
            badges,
            badgeCount: badges.toString(2).split("1").length - 1,
            bossProgressMask,
          },
        }),
      });
    const johto = map(177, 0, 0);
    expect(johto.subMap.id).toBe("johto");
    for (const id of [131, 231, 232]) {
      expect(johto.nodes.find((n) => n.locationId === id)?.encounterStatus).toBe("none");
    }
    expect(johto.nodes.find((n) => n.isPlayerHere)?.label).toBe("Route 29");
    expect(johto.nodes.find((n) => n.gym?.status === "next")?.gym?.leaderName).toBe("Falkner");
    const league = map(147, 255, 15);
    expect(league.nodes.find((n) => n.gym?.status === "next")?.gym?.leaderName).toBe("Lance");
    const rotomRoom = map(121, 255, 31);
    expect(rotomRoom.subMap.id).toBe("hgss-kanto");
    expect(rotomRoom.nodes.find((n) => n.isPlayerHere)?.label).toBe("Saffron City");
    const kanto = map(139, 0x80ff, 31);
    expect(kanto.subMap.id).toBe("hgss-kanto");
    expect(kanto.nodes.find((n) => n.isPlayerHere)?.gym?.status).toBe("earned");
    expect(kanto.nodes.find((n) => n.gym?.status === "next")?.gym?.leaderName).toBe("Janine");
    const badges = projectBadgeProgress({
      gameId,
      badgeMask: 65535,
      bossProgressMask: 31,
      levelCap: null,
    });
    expect(badges.stage).toBe("gyms");
    expect(badges.badges.filter((b) => b.status === "earned")).toHaveLength(16);
    expect(new Set(badges.badges.map((b) => b.badgeId)).size).toBe(16);
    for (const badge of badges.badges)
      expect(buildBadgeSpriteUrl(badge.badgeId)).toBe(
        "lockin-sprite://badge/" + badge.badgeId + ".png",
      );
    expect(buildPokemonSpriteUrl({ speciesId: 152, spriteStyle: "game-native", gameId })).toBe(
      "lockin-sprite://pokemon/hgss/152.png",
    );
  },
);
