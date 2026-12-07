import type { LiveGameState } from "@lockin/domain";
import { describe, expect, it } from "vitest";
import { KANTO_REGION_MAP } from "./kanto.ts";
import {
  parseAreaKeyLocationId,
  projectRegionMap,
  type RegionMapRoomInput,
  type RegionMapTrackerInput,
} from "./projector.ts";
import { getRegionMapSpec } from "./registry.ts";
import { SINNOH_REGION_MAP } from "./sinnoh.ts";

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
  it("resolves Kanto spec for FireRed and LeafGreen and parses canonical area keys", () => {
    expect(getRegionMapSpec("firered")?.id).toBe("kanto");
    expect(getRegionMapSpec("leafgreen")?.id).toBe("kanto");
    expect(getRegionMapSpec("platinum")?.id).toBe("sinnoh");
    expect(getRegionMapSpec("unknown")).toBeNull();

    expect(parseAreaKeyLocationId("fr:loc:93")).toBe(93);
    expect(parseAreaKeyLocationId("loc:126")).toBe(126);
    expect(parseAreaKeyLocationId("fr:map:773")).toBeNull();
    expect(parseAreaKeyLocationId(null)).toBeNull();
  });

  it("places player on current city, resolves indoor aliases, and auto-switches to Sevii Islands", () => {
    // Directly in Vermilion City (localized German name normalized)
    const vermilion = projectRegionMap({
      spec: KANTO_REGION_MAP,
      liveState: makeLiveState(),
    });
    expect(vermilion.subMap.id).toBe("kanto");
    expect(vermilion.playerLocationId).toBe(93);
    const vermilionNode = vermilion.nodes.find((n) => n.locationId === 93);
    expect(vermilionNode?.isPlayerHere).toBe(true);
    expect(vermilionNode?.displayName).toBe("Orania City");

    // Inside Silph Co. (134) aliases cleanly onto Saffron City (98) without renaming Saffron
    const silph = projectRegionMap({
      spec: KANTO_REGION_MAP,
      liveState: makeLiveState({
        location: { mapHeaderId: 0x0120, locationId: 134, name: "SILPH CO.", settled: true },
      }),
    });
    expect(silph.playerLocationId).toBe(98);
    expect(silph.nodes.find((n) => n.locationId === 98)?.displayName).toBe("Saffron City");

    // Entering Mt. Ember (175) auto-selects Sevii Islands sub-map
    const sevii = projectRegionMap({
      spec: KANTO_REGION_MAP,
      liveState: makeLiveState({
        location: { mapHeaderId: 0x0150, locationId: 175, name: "GLUTBERG", settled: true },
      }),
    });
    expect(sevii.subMap.id).toBe("sevii_123");
    expect(sevii.playerLocationId).toBe(175);
  });

  it("projects encounter states, gym badge statuses, level caps, and Soul Link partner pins", () => {
    const tracker: RegionMapTrackerInput = {
      areaSlots: [
        {
          areaKey: "fr:loc:101",
          areaName: "ROUTE 1",
          encounterKind: "wild",
          status: "caught",
          primaryPokemonId: "mon_1",
          failedEncounter: null,
        },
        {
          areaKey: "fr:loc:126",
          areaName: "VERTANIA-WALD",
          encounterKind: "wild",
          status: "failed",
          primaryPokemonId: null,
          failedEncounter: {
            eventId: "ev_1",
            speciesId: 13,
            speciesName: "Hornliu",
            familyRootId: 13,
            level: 4,
            isShiny: false,
            outcome: "win",
            atMs: 1_000,
          },
        },
      ],
      pokemon: [
        {
          pokemonId: "mon_1",
          currentSpeciesId: 16,
          currentSpeciesName: "Taubsi",
          displayName: "Birb",
          status: "alive",
          isShiny: false,
          unresolved: false,
          areaKey: "fr:loc:101",
        },
      ],
    };

    const room: RegionMapRoomInput = {
      projected: {
        members: [
          {
            memberId: "me",
            displayName: "Luca",
            isLocal: true,
            leftAtMs: null,
            connected: true,
            telemetry: null,
          },
          {
            memberId: "p1",
            displayName: "Alex",
            isLocal: false,
            leftAtMs: null,
            connected: true,
            telemetry: {
              areaKey: "fr:loc:102",
              areaName: "ROUTE 2",
              badgeCount: 2,
              battle: {
                enemies: [{ speciesName: "Pikachu", level: 7 }],
              },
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

    const route1 = projected.nodes.find((n) => n.locationId === 101);
    expect(route1?.encounterStatus).toBe("caught");
    expect(route1?.caughtPokemon).toMatchObject({ speciesId: 16, displayName: "Birb" });

    const forest = projected.nodes.find((n) => n.locationId === 126);
    expect(forest?.encounterStatus).toBe("failed");
    expect(forest?.failedSpeciesName).toBe("Hornliu");
    expect(forest?.displayName).toBe("Vertania-Wald");

    const route2 = projected.nodes.find((n) => n.locationId === 102);
    expect(route2?.encounterStatus).toBe("open");
    expect(route2?.partnersHere).toHaveLength(1);
    expect(route2?.partnersHere[0]).toMatchObject({
      displayName: "Alex",
      initial: "A",
      battleEnemySummary: "Pikachu Lv.7",
    });

    // Badges 0 & 1 earned -> Brock & Misty earned, Lt. Surge next with Ace 24 / Rest 22
    const pewterGym = projected.nodes.find((n) => n.locationId === 90)?.gym;
    const vermilionGym = projected.nodes.find((n) => n.locationId === 93)?.gym;
    expect(pewterGym?.status).toBe("earned");
    expect(vermilionGym).toMatchObject({
      leaderName: "Lt. Surge",
      status: "next",
      effectiveAceCap: 24,
      effectiveRestCap: 22,
    });
  });

  it("projects Platinum Sinnoh out-of-order badge bits, indoor aliases, and Cynthia champion bit", () => {
    // Coal (bit 0) + Forest (bit 1) + Relic (bit 4) earned -> Maylene (Cobble, bit 2) is next
    const midRun = projectRegionMap({
      spec: SINNOH_REGION_MAP,
      liveState: makeLiveState({
        profile: "cpud_rev0",
        trainer: { tid: 1, sid: 2, badges: 0b0001_0011, badgeCount: 3, bossProgressMask: 0 },
        location: { mapHeaderId: 150, locationId: 71, name: "Galaktik-Zentrale", settled: true },
      }),
    });

    // Galactic HQ (71) aliases onto Veilstone City (12) without renaming Veilstone
    expect(midRun.playerLocationId).toBe(12);
    const veilstone = midRun.nodes.find((n) => n.locationId === 12);
    expect(veilstone?.isPlayerHere).toBe(true);
    expect(veilstone?.displayName).toBe("Veilstone City");
    expect(veilstone?.gym).toMatchObject({ leaderName: "Maylene", status: "next" });
    expect(midRun.nodes.find((n) => n.locationId === 10)?.gym?.status).toBe("earned");
    expect(midRun.nodes.find((n) => n.locationId === 15)?.gym?.status).toBe("locked");

    // All 8 badges + Cynthia bit 18 defeated -> Sinnoh League earned; Distortion World (117) aliases to Mt. Coronet (50)
    const cleared = projectRegionMap({
      spec: SINNOH_REGION_MAP,
      liveState: makeLiveState({
        profile: "cpud_rev0",
        trainer: {
          tid: 1,
          sid: 2,
          badges: 0xff,
          badgeCount: 8,
          bossProgressMask: 1 << 18,
        },
        location: { mapHeaderId: 573, locationId: 117, name: "Zerrwelt", settled: true },
      }),
    });
    expect(cleared.playerLocationId).toBe(50);
    expect(cleared.nodes.find((n) => n.locationId === 15)?.gym?.status).toBe("earned");
  });
});
