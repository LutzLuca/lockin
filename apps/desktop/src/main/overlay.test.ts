import {
  DEFAULT_RUN_RULES,
  EMPTY_SESSION_CAPABILITIES,
  formatCanonicalAreaKey,
  HGSS_PROFILE_IDS,
  resolveLiveLevelCapView,
  type AttemptTrackerView,
  type DecodedPartyPokemon,
  type LiveBattleState,
  type LiveGameState,
  type LiveSessionStatus,
  type SoulLinkRoomSnapshot,
} from "@lockin/domain";
import { describe, expect, it } from "@effect/vitest";
import {
  getAreaKeyNamespace,
  getGameBossMilestones,
  getSessionCapabilities,
} from "./game-profile.ts";
import { buildOverlayModel, serializeOverlayCommand } from "./overlay.ts";
import { projectAttemptState } from "./tracker/projector.ts";
import {
  makeAttemptEventRecord,
  makeChallengeStartedPayload,
  makeTestWildBattle,
} from "./tracker/test-fixtures.ts";

function makeSession(overrides: Partial<LiveSessionStatus> = {}): LiveSessionStatus {
  return {
    state: "connected",
    challengeId: "ch-1",
    attemptId: "att-1",
    backend: "bizhawk",
    memoryProfile: "cpud_rev0",
    capabilities: {
      ...EMPTY_SESSION_CAPABILITIES,
      catchOdds: true,
      steadyRepel: true,
    },
    frameCount: 100,
    emulatorGameName: "Platinum",
    connectedAtMs: 1000,
    lastHeartbeatMs: 2000,
    lastCheckpointPath: null,
    lastCheckpointAtMs: null,
    lastCheckpointKind: null,
    lastCheckpointLabel: null,
    lastRewind: null,
    restoreFailed: false,
    errorMessage: null,
    steadyRepel: { enabled: false, pending: false, reason: null },
    ...overrides,
  };
}

function makeMon(overrides: Partial<DecodedPartyPokemon> = {}): DecodedPartyPokemon {
  return {
    identityKey: "id-1",
    instanceKey: "inst-1",
    pid: 1,
    otId: 12345,
    speciesId: 396,
    speciesName: "STARLY",
    nickname: "STARLY",
    displayName: "STARLY",
    isNicknamed: false,
    isEgg: false,
    isShiny: false,
    gender: "male",
    form: 0,
    abilityId: 51,
    abilityName: "Keen Eye",
    heldItemId: 0,
    heldItemName: null,
    metLocationId: 16,
    metLocationName: "ROUTE 201",
    eggLocationId: 0,
    eggLocationName: null,
    metLevel: 2,
    originGameId: 12,
    slot: 0,
    level: 10,
    hp: 25,
    maxHp: 30,
    statusRaw: 0,
    statusConditions: [],
    ...overrides,
  };
}

function makeLiveState(overrides: Partial<LiveGameState> = {}): LiveGameState {
  return {
    profile: "cpud_rev0",
    epoch: 1,
    seq: 1,
    frame: 100,
    updatedAtMs: 2000,
    scene: "overworld",
    trainer: { tid: 123, sid: 456, badges: 0b0000_0011, badgeCount: 2, bossProgressMask: 0 },
    location: { mapHeaderId: 16, locationId: 16, name: "ROUTE 203", settled: true },
    hasPokeballs: true,
    party: [makeMon()],
    boxedCount: 0,
    currentBox: 0,
    boxedPokemon: [],
    battle: null,
    e4HealingItemCount: null,
    repelSteps: 120,
    warning: null,
    ...overrides,
  };
}

function makeTracker(overrides: Partial<AttemptTrackerView> = {}): AttemptTrackerView {
  return {
    attemptId: "att-1",
    eventCount: 1,
    lastEventSeq: 1,
    challengeStarted: true,
    challengeStartTrigger: "pokeballs_obtained",
    challengeStartedAtSeq: 1,
    pokemon: [],
    areaSlots: [
      {
        slotKey: "pt:16:wild",
        areaKey: "pt:16",
        areaName: "Route 203",
        encounterKind: "wild",
        status: "open",
        primaryPokemonId: null,
        alternativePokemonIds: [],
        extraPokemonIds: [],
        failedEncounter: null,
        rerolls: [],
        overridden: false,
        overrideReason: null,
        firstSeenAtMs: 1000,
        updatedAtMs: 1000,
      },
    ],
    availableAreas: [],
    excludedFamilyRootIds: [],
    lockedBranchKeys: [],
    occupiedSharedBaseRoots: [],
    wipes: [],
    warnings: [],
    liveEncounterHint: null,
    currentAreaKey: "pt:16",
    currentAreaName: "Route 203",
    activeRules: DEFAULT_RUN_RULES,
    e4ItemsUsed: 0,
    e4GauntletActive: false,
    fossilsClaimed: 0,
    badgesReached: 2,
    levelCap: {
      rule: { kind: "flat", offset: 0 },
      ruleLabel: "Next boss",
      ruleSummary: "Next boss",
      ruleSource: "local",
      active: true,
      source: "auto",
      override: null,
      milestoneId: "roark",
      milestoneLabel: "Roark",
      milestoneKind: "gym",
      capLevel: 14,
      rawMilestoneAceLevel: 14,
      clampedFromPriorBoss: false,
      inBattleGraceActive: false,
      allMilestonesCleared: false,
      violations: [],
      milestones: [],
    },
    ...overrides,
  };
}

describe("overlay projector and wire serializer", () => {
  it.each(HGSS_PROFILE_IDS)(
    "projects both regions and the 16-badge cap into the %s HUD",
    (profile) => {
      const attemptId = "attempt-1";
      const session = makeSession({
        attemptId,
        memoryProfile: profile,
        capabilities: getSessionCapabilities(profile),
      });
      const events = [
        makeAttemptEventRecord(1, makeChallengeStartedPayload("hgss:loc:177", "Route 29")),
      ];
      const trainer = { tid: 1, sid: 2, badges: 0xffff, badgeCount: 16, bossProgressMask: 511 };
      const modelAt = (mapHeaderId: number, locationId: number, name: string) => {
        const liveState = makeLiveState({
          profile,
          trainer,
          location: { mapHeaderId, locationId, name, settled: true },
        });
        const tracker = projectAttemptState(attemptId, events, { liveState });
        expect(tracker.badgesReached).toBe(16);
        const levelCap = resolveLiveLevelCapView({
          milestones: getGameBossMilestones(profile),
          progress: trainer,
          override: null,
          rule: { kind: "flat", offset: 0 },
          ruleSource: "local",
          party: liveState.party,
          inBattle: false,
        });
        return buildOverlayModel({
          mode: "auto",
          session,
          liveState,
          tracker: { ...tracker, levelCap },
          room: null,
          hideUnseenTrainerPokemon: true,
        });
      };
      const johto = modelAt(33, 177, "Route 29");
      expect(johto.areaStatus?.label).toBe("Wild open");
      expect(johto.repel).toBeNull();
      const kanto = modelAt(10, 150, "Route 2");
      const wire = Buffer.from(
        serializeOverlayCommand(kanto).slice("OVERLAY:".length),
        "base64",
      ).toString();
      expect(wire).toContain("M\tauto\t1\t1\nH\tRoute 2\tWild open\tok\tCap 88\tRed (Mt. Silver)");
      expect(modelAt(403, 121, "Rotom’s Room").areaStatus).toBeNull();
    },
  );

  it("labels the Bug-Catching Contest without claiming the National Park wild slot", () => {
    const profile = "ipke_rev0";
    const battle = makeTestWildBattle({
      kind: "contest",
      battleType: 0x1000,
      locationId: 207,
      locationName: "National Park",
    });
    const model = buildOverlayModel({
      mode: "auto",
      session: makeSession({ memoryProfile: profile }),
      liveState: makeLiveState({ profile, scene: "battle", battle }),
      tracker: makeTracker({ areaSlots: [], currentAreaKey: "hgss:loc:207" }),
      room: null,
      hideUnseenTrainerPokemon: true,
    });
    expect(model.areaStatus).toBeNull();
    expect(model.battle).toMatchObject({
      title: "Bug-Catching Contest",
      kind: "other",
      verdictLabel: null,
    });
  });

  it("hides overlay when mode is off or while on title screen without errors", () => {
    const off = buildOverlayModel({
      mode: "off",
      session: makeSession(),
      liveState: makeLiveState(),
      tracker: makeTracker(),
      room: null,
      hideUnseenTrainerPokemon: true,
    });
    expect(off.visible).toBe(false);
    expect(off.mode).toBe("off");

    const title = buildOverlayModel({
      mode: "auto",
      session: makeSession(),
      liveState: makeLiveState({ scene: "title" }),
      tracker: makeTracker(),
      room: null,
      hideUnseenTrainerPokemon: true,
    });
    expect(title.visible).toBe(false);
  });

  it("keeps a wipe visible with an empty party and revoked repel capability", () => {
    const model = buildOverlayModel({
      mode: "auto",
      session: makeSession({
        capabilities: EMPTY_SESSION_CAPABILITIES,
        steadyRepel: { enabled: true, pending: false, reason: null },
      }),
      liveState: makeLiveState({ party: [] }),
      tracker: makeTracker({ warnings: [{ code: "party_wipe", message: "Party wipe detected." }] }),
      room: null,
      hideUnseenTrainerPokemon: true,
    });
    expect(model.party).toEqual([]);
    expect(model.alerts).toEqual([{ text: "Party wiped", tone: "danger" }]);
    expect(model.repel).toBeNull();
  });

  it("projects overworld route status, level cap, steady repel, and party sprites", () => {
    const model = buildOverlayModel({
      mode: "sidebar",
      session: makeSession({ steadyRepel: { enabled: true, pending: false, reason: null } }),
      liveState: makeLiveState(),
      tracker: makeTracker(),
      room: null,
      hideUnseenTrainerPokemon: true,
      resolveSpritePath: (id) => (id === 396 ? "pokemon/gen5/normal/396.png" : null),
    });

    expect(model.visible).toBe(true);
    expect(model.area).toBe("Route 203");
    expect(model.areaStatus).toEqual({ label: "Wild open", tone: "ok" });
    expect(model.cap).toEqual({ label: "Cap 14", detail: "Roark", tone: "neutral" });
    expect(model.repel).toEqual({ label: "Steady Repel", tone: "info" });
    expect(model.party).toHaveLength(1);
    expect(model.party[0]?.name).toBe("Starly");
    expect(model.party[0]?.spritePath).toBe("pokemon/gen5/normal/396.png");
    expect(model.missingSprites).toEqual([]);
  });

  it("omits manual repel steps and tracks missing sprites for background warming", () => {
    const model = buildOverlayModel({
      mode: "auto",
      session: makeSession(),
      liveState: makeLiveState({ repelSteps: 200 }),
      tracker: makeTracker(),
      room: null,
      hideUnseenTrainerPokemon: true,
      resolveSpritePath: () => null,
    });

    expect(model.repel).toBeNull();
    expect(model.missingSprites).toEqual([{ speciesId: 396, shiny: false }]);
  });

  it("projects wild dupes verdict with enemy sprite and without catch-odds clutter", () => {
    const battle: LiveBattleState = {
      dtoAddr: 0x2000,
      kind: "wild",
      isDouble: false,
      isPartner: false,
      inLiveLoop: true,
      battleType: 0,
      outcome: "in_progress",
      rawOutcomeCode: 0,
      mapHeaderId: 16,
      locationId: 16,
      locationName: "ROUTE 203",
      caughtBattlerIdx: -1,
      activeSlots: [0],
      enemies: [
        makeMon({
          speciesId: 403,
          speciesName: "SHINX",
          displayName: "SHINX",
          level: 4,
          statusConditions: ["sleep"],
        }),
      ],
      activeEnemyIndices: [0],
      seenEnemyIndices: [0],
      trainerId: null,
    };

    const model = buildOverlayModel({
      mode: "auto",
      session: makeSession(),
      liveState: makeLiveState({ scene: "battle", battle }),
      tracker: makeTracker({
        pokemon: [
          {
            pokemonId: "pk-1",
            identityKey: "id-old",
            instanceKey: "inst-old",
            obtainedSpeciesId: 403,
            obtainedSpeciesName: "SHINX",
            currentSpeciesId: 404,
            currentSpeciesName: "LUXIO",
            familyRootId: 403,
            speciesHistory: [],
            nickname: "LUXIO",
            displayName: "LUXIO",
            isShiny: false,
            isEgg: false,
            originKind: "wild_capture",
            areaKey: "pt:15",
            areaName: "Route 202",
            metLocationId: 15,
            metLocationName: "Route 202",
            eggLocationId: 0,
            eggLocationName: null,
            sourcePokemonId: null,
            sourceSpeciesId: null,
            status: "alive",
            unresolved: false,
            assignedSlot: null,
            death: null,
            preChallengeFaints: 0,
            overridden: false,
            location: "party",
            partySlot: 0,
            box: null,
            boxName: null,
            level: 15,
            hp: 40,
            maxHp: 40,
            warnings: [],
            obtainedAtMs: 1000,
          },
        ],
        liveEncounterHint: {
          areaKey: "pt:16",
          areaName: "Route 203",
          encounterKind: "wild",
          slotStatus: "open",
          challengeStarted: true,
          attemptsUsed: 1,
          maxAttempts: 3,
          exemptFromDupes: false,
          enemies: [
            {
              slot: 0,
              speciesId: 403,
              speciesName: "SHINX",
              level: 4,
              isShiny: false,
              familyRootId: 403,
              isDuplicateFamily: true,
            },
          ],
        },
      }),
      room: null,
      hideUnseenTrainerPokemon: true,
      resolveSpritePath: (id) => `pokemon/gen5/normal/${id}.png`,
    });

    expect(model.battle?.verdictLabel).toBe("Dupes Reroll");
    expect(model.battle?.verdictDetail).toBe("Luxio");
    expect(model.battle?.verdictAttempts).toBe("1/3");
    expect(model.battle?.verdictTone).toBe("warn");
    expect(model.battle?.enemies[0]).toMatchObject({
      label: "Shinx",
      level: 4,
      status: "SLP",
      spritePath: "pokemon/gen5/normal/403.png",
    });
  });

  it("hides wild-encounter pill and unseen opponents during trainer battles", () => {
    const battle: LiveBattleState = {
      dtoAddr: 0x3000,
      kind: "trainer",
      isDouble: false,
      isPartner: false,
      inLiveLoop: true,
      battleType: 1,
      outcome: "in_progress",
      rawOutcomeCode: 0,
      mapHeaderId: 16,
      locationId: 16,
      locationName: "OREBURGH GYM",
      caughtBattlerIdx: -1,
      activeSlots: [0],
      enemies: [
        makeMon({
          slot: 0,
          speciesId: 74,
          speciesName: "GEODUDE",
          displayName: "GEODUDE",
          level: 12,
        }),
        makeMon({ slot: 1, speciesId: 95, speciesName: "ONIX", displayName: "ONIX", level: 12 }),
        makeMon({
          slot: 2,
          speciesId: 408,
          speciesName: "CRANIDOS",
          displayName: "CRANIDOS",
          level: 14,
        }),
      ],
      activeEnemyIndices: [0],
      seenEnemyIndices: [0],
      trainerId: 246,
      trainerItemsUsed: 1,
      playerItemsUsed: 2,
    };

    const baseTracker = makeTracker();
    const model = buildOverlayModel({
      mode: "auto",
      session: makeSession(),
      liveState: makeLiveState({ scene: "battle", battle }),
      tracker: makeTracker({
        levelCap: baseTracker.levelCap
          ? {
              ...baseTracker.levelCap,
              violations: [
                {
                  instanceKey: "inst-1",
                  displayName: "Starly",
                  level: 15,
                  maxAllowedLevel: 14,
                  reason: "Starly is Lv.15 (cap 14)",
                },
              ],
            }
          : null,
      }),
      room: null,
      hideUnseenTrainerPokemon: true,
    });

    expect(model.areaStatus).toBeNull();
    expect(model.battle?.kind).toBe("trainer");
    expect(model.battle?.verdictLabel).toBe("1 over item cap");
    expect(model.battle?.verdictTone).toBe("danger");
    expect(model.battle?.enemies).toHaveLength(1);
    expect(model.battle?.unseenCount).toBe(2);
    expect(model.cap?.tone).toBe("danger");
    expect(model.alerts.some((a) => a.text.includes("Over cap"))).toBe(false);
    expect(model.party[0]?.capWarn).toBe(">14");
    expect(model.party[0]?.tone).toBe("danger");
  });

  it("encodes base64 OVERLAY command safely without raw control characters", () => {
    const model = buildOverlayModel({
      mode: "auto",
      session: makeSession(),
      liveState: makeLiveState({
        location: { mapHeaderId: 16, locationId: 16, name: "ROUTE\t203\nNORTH", settled: true },
      }),
      tracker: makeTracker(),
      room: null satisfies SoulLinkRoomSnapshot | null,
      hideUnseenTrainerPokemon: true,
    });

    const cmd = serializeOverlayCommand(model);
    expect(cmd.startsWith("OVERLAY:")).toBe(true);
    expect(cmd).not.toContain("\n");
    expect(cmd).not.toContain("\r");

    const decoded = Buffer.from(cmd.slice("OVERLAY:".length), "base64").toString("utf8");
    const lines = decoded.split("\n");
    expect(lines[0]).toBe("M\tauto\t1\t1");
    expect(lines[1]).toContain("Route 203 North");
  });

  it("projects 3-player Soul Link associated partner mons with sprites and live HP", () => {
    const tracker = makeTracker({
      pokemon: [
        {
          pokemonId: "pk-local-1",
          identityKey: "id-1",
          instanceKey: "inst-1",
          obtainedSpeciesId: 396,
          obtainedSpeciesName: "STARLY",
          currentSpeciesId: 396,
          currentSpeciesName: "STARLY",
          familyRootId: 396,
          speciesHistory: [],
          nickname: "STARLY",
          displayName: "STARLY",
          isShiny: false,
          isEgg: false,
          originKind: "wild_capture",
          areaKey: "pt:16",
          areaName: "Route 203",
          metLocationId: 16,
          metLocationName: "Route 203",
          eggLocationId: 0,
          eggLocationName: null,
          sourcePokemonId: null,
          sourceSpeciesId: null,
          status: "alive",
          unresolved: false,
          assignedSlot: null,
          death: null,
          preChallengeFaints: 0,
          overridden: false,
          location: "party",
          partySlot: 0,
          box: null,
          boxName: null,
          level: 10,
          hp: 25,
          maxHp: 30,
          warnings: [],
          obtainedAtMs: 1000,
        },
      ],
    });

    const room: SoulLinkRoomSnapshot = {
      roomId: "room-1",
      challengeId: "ch-1",
      serverUrl: "http://127.0.0.1:8787",
      roomCode: "ABCD12",
      roomName: "Trio",
      hostMemberId: "m-local",
      localMemberId: "m-local",
      localDisplayName: "You",
      phase: "active",
      setup: {
        setupRevision: 1,
        gameId: "black2",
        gameLabel: "Black 2",
        preferredRomSha256: null,
        preset: null,
      },
      activeRunNumber: 1,
      nextRunVotes: [],
      localMatchedRomPath: null,
      localProvisioning: false,
      localProvisioningError: null,
      connectionState: "connected",
      lastError: null,
      projected: {
        roomCode: "ABCD12",
        roomName: "Trio",
        runNumber: 1,
        rules: DEFAULT_RUN_RULES,
        appliedServerSeq: 5,
        localMemberId: "m-local",
        sharedExcludedFamilyRootIds: [],
        sharedExcludedFamilyOwners: {},
        activeDeathEventIds: [],
        primaryTypeCoveragePartial: false,
        partyLinkCoveragePartial: false,
        members: [
          {
            memberId: "m-local",
            displayName: "You",
            isLocal: true,
            joinedAtMs: 1000,
            connected: true,
            leftAtMs: null,
            boundAttemptId: "att-1",
            lobbyState: null,
            tracker: null,
            telemetry: null,
            pokemonEffectiveStatus: { "pk-local-1": "alive" },
            linkedDeathDetails: {},
          },
          {
            memberId: "m-alex",
            displayName: "Alex",
            isLocal: false,
            joinedAtMs: 1000,
            connected: true,
            leftAtMs: null,
            boundAttemptId: "att-alex",
            lobbyState: null,
            tracker: null,
            telemetry: {
              runNumber: 1,
              attemptId: "att-alex",
              scene: "overworld",
              areaKey: "b2:10",
              areaName: "ROUTE 20",
              badgeCount: 1,
              updatedAtMs: 2000,
              battle: null,
              overLevelCapInstanceKeys: [],
              party: [
                {
                  slot: 0,
                  instanceKey: "alex-inst",
                  speciesId: 498,
                  speciesName: "TEPIG",
                  displayName: "Floink",
                  isShiny: false,
                  isEgg: false,
                  level: 11,
                  hp: 20,
                  maxHp: 35,
                  primaryTypeId: 10,
                  primaryTypeName: "Fire",
                  statusConditions: [],
                },
              ],
            },
            pokemonEffectiveStatus: {},
            linkedDeathDetails: {},
          },
          {
            memberId: "m-max",
            displayName: "Max",
            isLocal: false,
            joinedAtMs: 1000,
            connected: true,
            leftAtMs: null,
            boundAttemptId: "att-max",
            lobbyState: null,
            tracker: null,
            telemetry: {
              runNumber: 1,
              attemptId: "att-max",
              scene: "battle",
              areaKey: "b2:10",
              areaName: "ROUTE 20",
              badgeCount: 1,
              updatedAtMs: 2000,
              overLevelCapInstanceKeys: [],
              battle: {
                battleId: "b-1",
                kind: "wild",
                outcome: "in_progress",
                areaKey: "b2:10",
                areaName: "ROUTE 20",
                enemies: [],
              },
              party: [],
            },
            pokemonEffectiveStatus: {},
            linkedDeathDetails: {},
          },
        ],
        groups: [
          {
            groupId: "g-1",
            label: "Route 203",
            slotKey: "pt:16:wild:0",
            areaKey: "pt:16",
            status: "linked",
            partyStatus: "matched",
            statusOverride: null,
            overridden: false,
            overrideReason: null,
            brokenByMemberName: null,
            brokenReason: null,
            members: [
              {
                memberId: "m-local",
                displayName: "You",
                attemptId: "att-1",
                pokemonId: "pk-local-1",
                displayNameMon: "STARLY",
                speciesName: "STARLY",
                speciesId: 396,
                isShiny: false,
                status: "alive",
                failedSpeciesName: null,
                failedOutcome: null,
                isManualOverride: false,
                linkedDeathSourceMemberName: null,
                linkedDeathSourceMonName: null,
                linkedDeathEventId: null,
              },
              {
                memberId: "m-alex",
                displayName: "Alex",
                attemptId: "att-alex",
                pokemonId: "pk-alex-1",
                displayNameMon: "Floink",
                speciesName: "TEPIG",
                speciesId: 498,
                isShiny: false,
                status: "alive",
                failedSpeciesName: null,
                failedOutcome: null,
                isManualOverride: false,
                linkedDeathSourceMemberName: null,
                linkedDeathSourceMonName: null,
                linkedDeathEventId: null,
              },
              {
                memberId: "m-max",
                displayName: "Max",
                attemptId: "att-max",
                pokemonId: "pk-max-1",
                displayNameMon: "Ottaro",
                speciesName: "OSHAWOTT",
                speciesId: 501,
                isShiny: false,
                status: "dead",
                failedSpeciesName: null,
                failedOutcome: null,
                isManualOverride: false,
                linkedDeathSourceMemberName: null,
                linkedDeathSourceMonName: null,
                linkedDeathEventId: null,
              },
            ],
          },
        ],
        warnings: [],
      },
    };

    const model = buildOverlayModel({
      mode: "auto",
      session: makeSession(),
      liveState: makeLiveState(),
      tracker,
      room,
      hideUnseenTrainerPokemon: true,
      resolveSpritePath: (id) => `pokemon/gen5/normal/${id}.png`,
    });

    expect(model.party[0]?.links).toEqual([
      {
        partnerIndex: 0,
        label: "Floink",
        hp: 20,
        maxHp: 35,
        state: "alive",
        tone: "muted",
        spritePath: "pokemon/gen5/normal/498.png",
      },
      {
        partnerIndex: 1,
        label: "Ottaro",
        hp: 0,
        maxHp: -1,
        state: "dead",
        tone: "danger",
        spritePath: "pokemon/gen5/normal/501.png",
      },
    ]);

    const cmd = serializeOverlayCommand(model);
    const decoded = Buffer.from(cmd.slice("OVERLAY:".length), "base64").toString("utf8");
    expect(decoded).toContain("K\t1\t1\tFloink\t20\t35\talive\tmuted\tpokemon/gen5/normal/498.png");
    expect(decoded).toContain("K\t1\t2\tOttaro\t0\t-1\tdead\tdanger\tpokemon/gen5/normal/501.png");
    expect(decoded).not.toContain("\nL\t");

    const local = tracker.pokemon[0];
    if (!local) throw new Error("Missing local fixture");
    const unresolved = buildOverlayModel({
      mode: "auto",
      session: makeSession(),
      liveState: makeLiveState(),
      tracker: makeTracker({ pokemon: [{ ...local, unresolved: true }] }),
      room: null,
      hideUnseenTrainerPokemon: true,
    });
    expect(unresolved.areaStatus?.label).toBe("Check Journal");

    const partner = room.projected.members[1];
    const group = room.projected.groups[0];
    const slot = group?.members[1];
    if (!partner || !group || !slot) throw new Error("Missing trio fixture");
    const fourPlayer = buildOverlayModel({
      mode: "auto",
      session: makeSession(),
      liveState: makeLiveState(),
      tracker,
      room: {
        ...room,
        projected: {
          ...room.projected,
          members: [...room.projected.members, { ...partner, memberId: "four", telemetry: null }],
          groups: [
            {
              ...group,
              members: [
                ...group.members,
                { ...slot, memberId: "four", speciesId: 25, status: "link_broken" },
              ],
            },
          ],
        },
      },
      hideUnseenTrainerPokemon: true,
      resolveSpritePath: () => null,
    });
    expect(fourPlayer.party[0]?.extraLinksCount).toBe(1);
    expect(fourPlayer.party[0]?.links.map((link) => link.state)).toEqual(["dead", "broken"]);
    expect(fourPlayer.missingSprites.map((sprite) => sprite.speciesId)).toEqual([501, 25, 396]);
  });

  it("evaluates double wild battles per active enemy and updates when one faints", () => {
    const pikachu = makeMon({
      slot: 0,
      speciesId: 25,
      speciesName: "PIKACHU",
      displayName: "PIKACHU",
      level: 10,
      hp: 25,
      maxHp: 25,
      isShiny: false,
    });
    const voltorb = makeMon({
      slot: 1,
      speciesId: 100,
      speciesName: "VOLTORB",
      displayName: "VOLTORB",
      level: 10,
      hp: 24,
      maxHp: 24,
      isShiny: true,
    });
    const doubleBattle: LiveBattleState = {
      dtoAddr: 0x2000,
      kind: "wild",
      isDouble: true,
      isPartner: false,
      inLiveLoop: true,
      battleType: 0,
      outcome: "in_progress",
      rawOutcomeCode: 0,
      mapHeaderId: 16,
      locationId: 16,
      locationName: "ROUTE 20",
      caughtBattlerIdx: -1,
      activeSlots: [0, 1],
      enemies: [pikachu, voltorb],
      activeEnemyIndices: [0, 1],
      seenEnemyIndices: [0, 1],
      trainerId: null,
    };

    const tracker = makeTracker({
      liveEncounterHint: {
        areaKey: "b2w2:loc:19",
        areaName: "Route 20",
        encounterKind: "wild",
        slotStatus: "open",
        challengeStarted: true,
        attemptsUsed: 1,
        maxAttempts: 3,
        exemptFromDupes: false,
        enemies: [
          {
            slot: 0,
            speciesId: 25,
            speciesName: "PIKACHU",
            level: 10,
            isShiny: false,
            familyRootId: 25,
            isDuplicateFamily: true,
          },
          {
            slot: 1,
            speciesId: 100,
            speciesName: "VOLTORB",
            level: 10,
            isShiny: true,
            familyRootId: 100,
            isDuplicateFamily: false,
          },
        ],
      },
    });

    const bothAlive = buildOverlayModel({
      mode: "auto",
      session: makeSession(),
      liveState: makeLiveState({ scene: "battle", battle: doubleBattle }),
      tracker,
      room: null,
      hideUnseenTrainerPokemon: true,
    });

    expect(bothAlive.battle?.verdictLabel).toBe("Shiny: Voltorb");
    expect(bothAlive.battle?.enemies[0]).toMatchObject({
      label: "Pikachu",
      verdictLabel: "Dupes Reroll",
      verdictTone: "warn",
    });
    expect(bothAlive.battle?.enemies[1]).toMatchObject({
      label: "Voltorb",
      verdictLabel: "Shiny Joker",
      verdictTone: "shiny",
    });

    const shinyFainted = buildOverlayModel({
      mode: "auto",
      session: makeSession(),
      liveState: makeLiveState({
        scene: "battle",
        battle: {
          ...doubleBattle,
          enemies: [pikachu, { ...voltorb, hp: 0 }],
        },
      }),
      tracker,
      room: null,
      hideUnseenTrainerPokemon: true,
    });

    expect(shinyFainted.battle?.verdictLabel).toBe("Dupes Reroll");
    expect(shinyFainted.battle?.verdictTone).toBe("warn");

    const projectEnemies = (enemies: LiveBattleState["enemies"]) =>
      buildOverlayModel({
        mode: "auto",
        session: makeSession(),
        liveState: makeLiveState({ scene: "battle", battle: { ...doubleBattle, enemies } }),
        tracker,
        room: null,
        hideUnseenTrainerPokemon: true,
      });
    const injured = projectEnemies([{ ...pikachu, hp: 1 }, voltorb]);
    expect(serializeOverlayCommand(injured)).toBe(serializeOverlayCommand(bothAlive));
    expect(
      projectEnemies([
        { ...pikachu, hp: 0 },
        { ...voltorb, hp: 0 },
      ]).battle?.verdictLabel,
    ).toBe("KO");
    expect(projectEnemies([]).battle?.verdictLabel).toBe("Wild");
  });

  it("never lets a boxed partner inherit an unrelated fainted mon's HP and hides partner Egg species", () => {
    const baseTracked = {
      pokemonId: "pk-local-1",
      identityKey: "id-1",
      instanceKey: "inst-1",
      obtainedSpeciesId: 396,
      obtainedSpeciesName: "STARLY",
      currentSpeciesId: 396,
      currentSpeciesName: "STARLY",
      familyRootId: 396,
      speciesHistory: [],
      nickname: "STARLY",
      displayName: "STARLY",
      isShiny: false,
      isEgg: false,
      originKind: "wild_capture" as const,
      areaKey: "loc:16",
      areaName: "Route 203",
      metLocationId: 16,
      metLocationName: "Route 203",
      eggLocationId: 0,
      eggLocationName: null,
      sourcePokemonId: null,
      sourceSpeciesId: null,
      status: "alive" as const,
      unresolved: false,
      assignedSlot: null,
      death: null,
      preChallengeFaints: 0,
      overridden: false,
      location: "party" as const,
      partySlot: 0,
      box: null,
      boxName: null,
      level: 10,
      hp: 25,
      maxHp: 30,
      warnings: [],
      obtainedAtMs: 1000,
    };
    const tracker = makeTracker({
      pokemon: [baseTracked],
    });

    const room: SoulLinkRoomSnapshot = {
      roomId: "room-1",
      challengeId: "ch-1",
      serverUrl: "http://127.0.0.1:8787",
      roomCode: "ABCD12",
      roomName: "Trio",
      hostMemberId: "m-local",
      localMemberId: "m-local",
      localDisplayName: "You",
      phase: "active",
      setup: {
        setupRevision: 1,
        gameId: "black2",
        gameLabel: "Black 2",
        preferredRomSha256: null,
        preset: null,
      },
      activeRunNumber: 1,
      nextRunVotes: [],
      localMatchedRomPath: null,
      localProvisioning: false,
      localProvisioningError: null,
      connectionState: "connected",
      lastError: null,
      projected: {
        roomCode: "ABCD12",
        roomName: "Trio",
        runNumber: 1,
        rules: DEFAULT_RUN_RULES,
        appliedServerSeq: 5,
        localMemberId: "m-local",
        sharedExcludedFamilyRootIds: [],
        sharedExcludedFamilyOwners: {},
        activeDeathEventIds: [],
        primaryTypeCoveragePartial: false,
        partyLinkCoveragePartial: false,
        warnings: [],
        members: [
          {
            memberId: "m-local",
            displayName: "You",
            isLocal: true,
            joinedAtMs: 1000,
            connected: true,
            leftAtMs: null,
            boundAttemptId: "att-1",
            lobbyState: null,
            tracker: null,
            telemetry: null,
            pokemonEffectiveStatus: { "pk-local-1": "alive" },
            linkedDeathDetails: {},
          },
          {
            memberId: "m-alex",
            displayName: "Alex",
            isLocal: false,
            joinedAtMs: 1000,
            connected: true,
            leftAtMs: null,
            boundAttemptId: "att-alex",
            lobbyState: null,
            tracker: makeTracker({
              attemptId: "att-alex",
              pokemon: [
                {
                  ...baseTracked,
                  pokemonId: "pk-alex-boxed",
                  instanceKey: "alex-boxed-inst",
                  currentSpeciesId: 25,
                  currentSpeciesName: "PIKACHU",
                  displayName: "Pikachu",
                  location: "boxed",
                  partySlot: null,
                  box: 0,
                  status: "alive",
                },
              ],
            }),
            telemetry: {
              runNumber: 1,
              attemptId: "att-alex",
              scene: "overworld",
              areaKey: "b2w2:loc:19",
              areaName: "ROUTE 20",
              badgeCount: 1,
              updatedAtMs: 2000,
              battle: null,
              overLevelCapInstanceKeys: [],
              party: [
                {
                  slot: 0,
                  instanceKey: "alex-other-pikachu",
                  speciesId: 25,
                  speciesName: "PIKACHU",
                  displayName: "Pikachu",
                  isShiny: false,
                  isEgg: false,
                  level: 10,
                  hp: 0,
                  maxHp: 30,
                  primaryTypeId: 13,
                  primaryTypeName: "Electric",
                  statusConditions: [],
                },
              ],
            },
            pokemonEffectiveStatus: {},
            linkedDeathDetails: {},
          },
          {
            memberId: "m-max",
            displayName: "Max",
            isLocal: false,
            joinedAtMs: 1000,
            connected: true,
            leftAtMs: null,
            boundAttemptId: "att-max",
            lobbyState: null,
            tracker: makeTracker({
              attemptId: "att-max",
              pokemon: [
                {
                  ...baseTracked,
                  pokemonId: "pk-max-egg",
                  instanceKey: "max-egg-inst",
                  currentSpeciesId: 175,
                  currentSpeciesName: "TOGEPI",
                  displayName: "EGG",
                  isEgg: true,
                  status: "alive",
                },
              ],
            }),
            telemetry: {
              runNumber: 1,
              attemptId: "att-max",
              scene: "overworld",
              areaKey: "b2w2:loc:19",
              areaName: "ROUTE 20",
              badgeCount: 1,
              updatedAtMs: 2000,
              battle: null,
              overLevelCapInstanceKeys: [],
              party: [
                {
                  slot: 0,
                  instanceKey: "max-egg-inst",
                  speciesId: 175,
                  speciesName: "TOGEPI",
                  displayName: "EGG",
                  isShiny: false,
                  isEgg: true,
                  level: 1,
                  hp: 0,
                  maxHp: 12,
                  primaryTypeId: null,
                  primaryTypeName: null,
                  statusConditions: [],
                },
              ],
            },
            pokemonEffectiveStatus: {},
            linkedDeathDetails: {},
          },
        ],
        groups: [
          {
            groupId: "g-1",
            label: "Route 203",
            slotKey: "loc:16:wild:0",
            areaKey: "loc:16",
            status: "linked",
            partyStatus: "matched",
            statusOverride: null,
            overridden: false,
            overrideReason: null,
            brokenByMemberName: null,
            brokenReason: null,
            members: [
              {
                memberId: "m-local",
                displayName: "You",
                attemptId: "att-1",
                pokemonId: "pk-local-1",
                displayNameMon: "STARLY",
                speciesName: "STARLY",
                speciesId: 396,
                isShiny: false,
                status: "alive",
                failedSpeciesName: null,
                failedOutcome: null,
                isManualOverride: false,
                linkedDeathSourceMemberName: null,
                linkedDeathSourceMonName: null,
                linkedDeathEventId: null,
              },
              {
                memberId: "m-alex",
                displayName: "Alex",
                attemptId: "att-alex",
                pokemonId: "pk-alex-boxed",
                displayNameMon: "Pikachu",
                speciesName: "PIKACHU",
                speciesId: 25,
                isShiny: false,
                status: "alive",
                failedSpeciesName: null,
                failedOutcome: null,
                isManualOverride: false,
                linkedDeathSourceMemberName: null,
                linkedDeathSourceMonName: null,
                linkedDeathEventId: null,
              },
              {
                memberId: "m-max",
                displayName: "Max",
                attemptId: "att-max",
                pokemonId: "pk-max-egg",
                displayNameMon: "EGG",
                speciesName: "TOGEPI",
                speciesId: 175,
                isShiny: false,
                status: "alive",
                failedSpeciesName: null,
                failedOutcome: null,
                isManualOverride: false,
                linkedDeathSourceMemberName: null,
                linkedDeathSourceMonName: null,
                linkedDeathEventId: null,
              },
            ],
          },
        ],
      },
    };

    const model = buildOverlayModel({
      mode: "auto",
      session: makeSession(),
      liveState: makeLiveState(),
      tracker,
      room,
      hideUnseenTrainerPokemon: true,
      resolveSpritePath: (id) => `pokemon/gen5/normal/${id}.png`,
    });

    // Boxed Pikachu must stay alive with no HP bar from the unrelated fainted Pikachu.
    expect(model.party[0]?.links[0]).toMatchObject({
      label: "Pikachu",
      state: "alive",
      hp: -1,
      maxHp: -1,
    });
    // Partner Egg must not expose Togepi's sprite or treat hp=0 as KO.
    expect(model.party[0]?.links[1]).toEqual({
      partnerIndex: 1,
      label: "Egg",
      hp: -1,
      maxHp: -1,
      state: "alive",
      tone: "muted",
      spritePath: null,
    });
  });

  it("suppresses stale gameplay advice on failed restore or timeline desync and hides while buffering", () => {
    const failed = buildOverlayModel({
      mode: "auto",
      session: makeSession({ restoreFailed: true }),
      liveState: makeLiveState(),
      tracker: makeTracker(),
      room: null,
      hideUnseenTrainerPokemon: true,
    });
    expect(failed.visible).toBe(true);
    expect(failed.area).toBeNull();
    expect(failed.battle).toBeNull();
    expect(failed.party).toEqual([]);
    expect(failed.alerts).toEqual([{ text: "Checkpoint restore failed", tone: "danger" }]);
    const errorPayload = Buffer.from(
      serializeOverlayCommand(failed).slice("OVERLAY:".length),
      "base64",
    );
    expect(errorPayload.toString()).toBe("M\tauto\t1\t\nA\tdanger\tCheckpoint restore failed");

    const desynced = buildOverlayModel({
      mode: "auto",
      session: makeSession(),
      liveState: makeLiveState(),
      tracker: makeTracker(),
      room: null,
      hideUnseenTrainerPokemon: true,
      timelineState: "desynced",
    });
    expect(desynced.visible).toBe(true);
    expect(desynced.party).toEqual([]);
    expect(desynced.alerts).toEqual([{ text: "Tracker timeline out of sync", tone: "danger" }]);

    const buffering = buildOverlayModel({
      mode: "auto",
      session: makeSession(),
      liveState: makeLiveState(),
      tracker: makeTracker(),
      room: null,
      hideUnseenTrainerPokemon: true,
      timelineState: "buffering",
    });
    expect(buffering.visible).toBe(false);
  });

  it.each([
    ["bped_rev0", 16, 16, "ROUTE 101", "Route 101"],
    ["bpee_rev0", 16, 16, "ROUTE 101", "Route 101"],
    ["ired_rev0", 437, 124, "Route 19", "Route 19"],
    ["ireo_rev0", 437, 124, "Route 19", "Route 19"],
  ] as const)(
    "sends Wild open on fresh %s routes without slots",
    (profile, mapHeaderId, locationId, name, label) => {
      const freshOverworld = buildOverlayModel({
        mode: "auto",
        session: makeSession({
          memoryProfile: profile,
          capabilities: getSessionCapabilities(profile),
        }),
        liveState: makeLiveState({
          profile,
          location: { mapHeaderId, locationId, name, settled: true },
        }),
        tracker: makeTracker({
          areaSlots: [],
          currentAreaKey: formatCanonicalAreaKey(
            locationId,
            mapHeaderId,
            getAreaKeyNamespace(profile),
          ),
          currentAreaName: name,
        }),
        room: null,
        hideUnseenTrainerPokemon: true,
      });
      expect(freshOverworld.areaStatus).toEqual({ label: "Wild open", tone: "ok" });
      const command = serializeOverlayCommand(freshOverworld);
      expect(Buffer.from(command.slice("OVERLAY:".length), "base64").toString()).toContain(
        `H\t${label}\tWild open\tok\t`,
      );
    },
  );

  it("keeps tutorials neutral", () => {
    const tutorial = buildOverlayModel({
      mode: "auto",
      session: makeSession(),
      liveState: makeLiveState({
        scene: "battle",
        battle: {
          dtoAddr: 0x3000,
          kind: "tutorial",
          isDouble: false,
          isPartner: false,
          inLiveLoop: true,
          battleType: 0,
          outcome: "in_progress",
          rawOutcomeCode: 0,
          mapHeaderId: 19,
          locationId: 19,
          locationName: "ROUTE 20",
          caughtBattlerIdx: -1,
          activeSlots: [0],
          enemies: [makeMon({ slot: 0, speciesId: 509, speciesName: "PURRLOIN", level: 2 })],
          activeEnemyIndices: [0],
          seenEnemyIndices: [0],
          trainerId: null,
        },
      }),
      tracker: makeTracker(),
      room: null,
      hideUnseenTrainerPokemon: true,
    });
    expect(tutorial.battle?.kind).toBe("other");
    expect(tutorial.battle?.title).toBe("Tutorial");
    expect(tutorial.battle?.verdictLabel).toBeNull();
  });

  it("orders active trainer enemy ahead of four fainted opponents and ranks critical alerts first", () => {
    const battle: LiveBattleState = {
      dtoAddr: 0x3000,
      kind: "trainer",
      isDouble: false,
      isPartner: false,
      inLiveLoop: true,
      battleType: 1,
      outcome: "in_progress",
      rawOutcomeCode: 0,
      mapHeaderId: 16,
      locationId: 16,
      locationName: "CHAMPION",
      caughtBattlerIdx: -1,
      activeSlots: [0],
      enemies: [
        makeMon({ slot: 0, speciesId: 74, speciesName: "GEODUDE", level: 50, hp: 0 }),
        makeMon({ slot: 1, speciesId: 95, speciesName: "ONIX", level: 50, hp: 0 }),
        makeMon({ slot: 2, speciesId: 111, speciesName: "RHYHORN", level: 50, hp: 0 }),
        makeMon({ slot: 3, speciesId: 142, speciesName: "AERODACTYL", level: 50, hp: 0 }),
        makeMon({
          slot: 4,
          speciesId: 445,
          speciesName: "GARCHOMP",
          level: 62,
          hp: 180,
          maxHp: 180,
        }),
      ],
      activeEnemyIndices: [4],
      seenEnemyIndices: [0, 1, 2, 3, 4],
      trainerId: 99,
    };

    const model = buildOverlayModel({
      mode: "auto",
      session: makeSession(),
      liveState: makeLiveState({ scene: "battle", battle }),
      tracker: makeTracker({
        warnings: [
          { code: "e4_item_cap_exceeded", message: "E4 item cap exceeded" },
          { code: "dead_in_party", message: "Dead Pokémon in party" },
        ],
      }),
      room: null,
      hideUnseenTrainerPokemon: true,
    });

    expect(model.battle?.enemies[0]?.label).toBe("Garchomp");
    expect(model.battle?.enemies[0]?.isActive).toBe(true);
    expect(model.alerts[0]?.tone).toBe("danger");
  });
});
