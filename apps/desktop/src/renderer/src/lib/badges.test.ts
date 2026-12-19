import { describe, expect, it } from "vitest";
import { projectBadgeProgress, projectLeagueProgress } from "./badges.ts";

describe("projectBadgeProgress", () => {
  it("uses the sequel badges and lets the Unova Elite Four be challenged in any order", () => {
    const { badges, league } = projectBadgeProgress({
      gameId: "black2",
      badgeMask: 255,
      bossProgressMask: 4,
      levelCap: null,
    });
    expect(badges.map((b) => b.badgeId)).toEqual([34, 35, 36, 37, 38, 39, 41, 42]);
    expect(league.map((t) => t.status)).toEqual(["next", "next", "earned", "next", "locked"]);
    expect(league[2]?.name).toBe("Marshal");
  });

  it("uses Platinum gym order and the actual save bits", () => {
    const { badges } = projectBadgeProgress({
      gameId: "platinum",
      badgeMask: 0b0001_0011,
      levelCap: null,
    });

    expect(badges.map((badge) => badge.badgeId)).toEqual([25, 26, 29, 27, 28, 30, 31, 32]);
    expect(badges.map((badge) => badge.bit)).toEqual([0, 1, 4, 2, 3, 5, 6, 7]);
    expect(badges.map((badge) => badge.aceLevel)).toEqual([14, 22, 26, 32, 37, 41, 44, 50]);
    expect(badges.map((badge) => badge.status)).toEqual([
      "earned",
      "earned",
      "earned",
      "next",
      "locked",
      "locked",
      "locked",
      "locked",
    ]);
    expect(badges[2]).toMatchObject({ badgeName: "Relic", leaderName: "Fantina" });
  });

  it.each(["firered", "leafgreen"] as const)("uses Kanto badge metadata for %s", (gameId) => {
    const { badges } = projectBadgeProgress({ gameId, badgeMask: 0xff, levelCap: null });

    expect(badges.map((badge) => badge.badgeId)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(badges.map((badge) => badge.bit)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(badges.map((badge) => badge.aceLevel)).toEqual([14, 21, 24, 29, 43, 43, 47, 50]);
    expect(badges.map((badge) => badge.status)).toEqual(Array.from({ length: 8 }, () => "earned"));
    expect(badges[0]).toMatchObject({ badgeName: "Boulder", leaderName: "Brock" });
    expect(badges[7]).toMatchObject({ badgeName: "Earth", leaderName: "Giovanni" });
  });

  it("preserves badges earned out of order and picks the first missing gym", () => {
    const { badges } = projectBadgeProgress({
      gameId: "platinum",
      badgeMask: 0b1_0000_0111,
      levelCap: null,
    });

    expect(
      badges.filter((badge) => badge.status === "earned").map((badge) => badge.badgeId),
    ).toEqual([25, 26, 27]);
    expect(badges.filter((badge) => badge.status === "next").map((badge) => badge.badgeId)).toEqual(
      [29],
    );
  });

  it("shows the first gym as next when badge telemetry is absent", () => {
    const { badges } = projectBadgeProgress({ gameId: "firered", badgeMask: null, levelCap: null });
    expect(badges[0]?.status).toBe("next");
    expect(badges.slice(1).every((badge) => badge.status === "locked")).toBe(true);
  });

  it("uses Hoenn badges and sequential Hoenn League progression for emerald", () => {
    const { stage, badges, league } = projectBadgeProgress({
      gameId: "emerald",
      badgeMask: 0xff,
      bossProgressMask: (1 << 9) | (1 << 10),
      levelCap: null,
    });

    expect(stage).toBe("league");
    expect(badges.map((badge) => badge.badgeId)).toEqual([17, 18, 19, 20, 21, 22, 23, 24]);
    expect(badges.map((badge) => badge.aceLevel)).toEqual([15, 19, 24, 29, 31, 33, 42, 46]);
    expect(badges[0]).toMatchObject({ badgeName: "Stone", leaderName: "Roxanne" });
    expect(badges[7]).toMatchObject({ badgeName: "Rain", leaderName: "Juan" });
    expect(league.map((t) => t.name)).toEqual(["Sidney", "Phoebe", "Glacia", "Drake", "Wallace"]);
    expect(league.map((t) => t.status)).toEqual(["earned", "earned", "next", "locked", "locked"]);
  });

  it.each(["ruby", "unknown", null] as const)("returns no badge rows for %s", (gameId) => {
    expect(projectBadgeProgress({ gameId, badgeMask: 0xff, levelCap: null })).toEqual({
      stage: "gyms",
      badges: [],
      league: [],
      aceCap: null,
      restCap: null,
    });
  });

  it("uses the effective milestone or override cap with the rule offsets", () => {
    const progress = projectBadgeProgress({
      gameId: "platinum",
      badgeMask: 0x03,
      levelCap: {
        capLevel: 24,
        rule: { kind: "ace_plus_rest", aceCount: 1, aceOffset: 1, restOffset: -2 },
      },
    });

    expect(progress).toMatchObject({ aceCap: 25, restCap: 22 });
    expect(progress.badges.find((badge) => badge.status === "next")?.aceLevel).toBe(26);
  });

  it("uses a shared effective cap for flat rules and clamps both caps at level one", () => {
    const base = { gameId: "leafgreen", badgeMask: 0 } as const;
    expect(
      projectBadgeProgress({
        ...base,
        levelCap: { capLevel: 14, rule: { kind: "flat", offset: -2 } },
      }),
    ).toMatchObject({
      aceCap: 12,
      restCap: 12,
    });
    expect(
      projectBadgeProgress({
        ...base,
        levelCap: { capLevel: 2, rule: { kind: "flat", offset: -4 } },
      }),
    ).toMatchObject({
      aceCap: 1,
      restCap: 1,
    });
    expect(
      projectBadgeProgress({
        ...base,
        levelCap: {
          capLevel: 2,
          rule: { kind: "ace_plus_rest", aceCount: 1, aceOffset: -4, restOffset: 2 },
        },
      }),
    ).toMatchObject({
      aceCap: 1,
      restCap: 1,
    });
  });

  it("keeps badge progress when caps are disabled or unavailable", () => {
    const base = { gameId: "platinum", badgeMask: 1 } as const;
    for (const levelCap of [
      null,
      { capLevel: 14, rule: { kind: "none" } },
      { capLevel: null, rule: { kind: "flat", offset: 0 } },
    ] as const) {
      const progress = projectBadgeProgress({ ...base, levelCap });
      expect(progress).toMatchObject({ aceCap: null, restCap: null });
      expect(progress.badges[0]?.status).toBe("earned");
      expect(progress.badges[1]?.status).toBe("next");
    }
  });

  it("switches to the Elite Four and Champion once all 8 badges are earned", () => {
    const preLeague = projectBadgeProgress({
      gameId: "platinum",
      badgeMask: 0x7f,
      bossProgressMask: 0,
      levelCap: null,
    });
    expect(preLeague.stage).toBe("gyms");
    expect(preLeague.league).toEqual([]);

    const platinumLeague = projectBadgeProgress({
      gameId: "platinum",
      badgeMask: 0xff,
      bossProgressMask: (1 << 14) | (1 << 15),
      levelCap: null,
    });
    expect(platinumLeague.stage).toBe("league");
    expect(platinumLeague.league.map((t) => [t.name, t.status, t.isChampion])).toEqual([
      ["Aaron", "earned", false],
      ["Bertha", "earned", false],
      ["Flint", "next", false],
      ["Lucian", "locked", false],
      ["Cynthia", "locked", true],
    ]);

    const kantoCleared = projectBadgeProgress({
      gameId: "firered",
      badgeMask: 0xff,
      bossProgressMask: (1 << 7) | (1 << 8) | (1 << 9) | (1 << 10) | (1 << 11),
      levelCap: null,
    });
    expect(kantoCleared.stage).toBe("league");
    expect(kantoCleared.league.map((t) => [t.trainerSlug, t.status])).toEqual([
      ["lorelei-gen3", "earned"],
      ["bruno-gen3", "earned"],
      ["agatha-gen3", "earned"],
      ["lance-gen3", "earned"],
      ["blue-gen3champion", "earned"],
    ]);
  });

  it("marks the first Elite Four member as next when entering the League with 0 E4 flags", () => {
    const progress = projectBadgeProgress({
      gameId: "firered",
      badgeMask: 0xff,
      bossProgressMask: null,
      levelCap: null,
    });
    expect(progress.stage).toBe("league");
    expect(progress.league[0]).toMatchObject({ name: "Lorelei", status: "next" });
    expect(progress.league.slice(1).every((t) => t.status === "locked")).toBe(true);
  });

  it("supports any_order Elite Four specs while keeping the Champion locked until all four are beaten", () => {
    const unovaStyleSpec = {
      order: "any_order" as const,
      trainers: [
        {
          id: "e4_0",
          trainerSlug: "shauntal",
          name: "Shauntal",
          roleLabel: "Elite Four",
          isChampion: false,
          bit: 0,
          aceLevel: 58,
        },
        {
          id: "e4_1",
          trainerSlug: "grimsley",
          name: "Grimsley",
          roleLabel: "Elite Four",
          isChampion: false,
          bit: 1,
          aceLevel: 58,
        },
        {
          id: "e4_2",
          trainerSlug: "marshal",
          name: "Marshal",
          roleLabel: "Elite Four",
          isChampion: false,
          bit: 2,
          aceLevel: 58,
        },
        {
          id: "e4_3",
          trainerSlug: "caitlin",
          name: "Caitlin",
          roleLabel: "Elite Four",
          isChampion: false,
          bit: 3,
          aceLevel: 58,
        },
        {
          id: "champ",
          trainerSlug: "iris",
          name: "Iris",
          roleLabel: "Champion",
          isChampion: true,
          bit: 4,
          aceLevel: 59,
        },
      ],
    };

    const oneBeaten = projectLeagueProgress(unovaStyleSpec, 1 << 2);
    expect(oneBeaten.map((t) => t.status)).toEqual(["next", "next", "earned", "next", "locked"]);

    const allE4Beaten = projectLeagueProgress(unovaStyleSpec, 0b01111);
    expect(allE4Beaten.map((t) => t.status)).toEqual([
      "earned",
      "earned",
      "earned",
      "earned",
      "next",
    ]);
  });
});
