import { resolveLiveLevelCapView, type LiveGameState } from "@lockin/domain";
import { describe, expect, it } from "vitest";
import type { BizHawkRamSnapshot } from "./bridge-contracts.ts";
import { createLiveAssembler, getGameBossMilestones } from "./game-profile.ts";
import { makeTestPartyMon } from "./tracker/test-fixtures.ts";

const cases = [
  {
    profile: "bprd_rev0",
    id: "fr_brock",
    trainerId: 414,
    badges: 0,
    bossProgressMask: 0,
    cap: 14,
    next: 18,
  },
  {
    profile: "bprd_rev0",
    id: "fr_rival_cerulean",
    trainerId: 333,
    badges: 1,
    bossProgressMask: 0,
    cap: 18,
    next: 20,
  },
  {
    profile: "cpud_rev0",
    id: "pt_rival_r203",
    trainerId: 249,
    badges: 0,
    bossProgressMask: 0,
    cap: 9,
    next: 14,
  },
  {
    profile: "cpud_rev0",
    id: "pt_roark",
    trainerId: 246,
    badges: 0,
    bossProgressMask: 1,
    cap: 14,
    next: 17,
  },
] as const;

describe.each(cases)(
  "$id post-battle cap",
  ({ profile, id, trainerId, badges, bossProgressMask, cap, next }) => {
    const trainer = { tid: 1, sid: 2, badges, bossProgressMask };
    const saved =
      id === "fr_brock" || id === "pt_roark"
        ? { ...trainer, badges: 1 }
        : { ...trainer, bossProgressMask: 1 };
    const mon = makeTestPartyMon({ level: cap + 1 });

    function snapshot(
      frame: number,
      result: number | null = null,
      opponent: number | null = trainerId,
    ): BizHawkRamSnapshot {
      const base = {
        type: "ram_snapshot",
        epoch: 0,
        seq: frame,
        frame,
        reason: "edge",
        saveValid: true,
        fieldActive: true,
        trainer,
        hasPokeballs: true,
        partyB64: null,
        e4HealingItemCount: null,
        repelSteps: 0,
      } as const;
      const battle = {
        trainerId: opponent,
        trainerItemsUsed: null,
        playerBagConsumableCount: null,
        inLiveLoop: true,
        activeSlots: null,
        caughtBattlerIdx: 0,
        enemyPartyB64: null,
      };
      if (profile === "bprd_rev0") {
        return {
          ...base,
          profile,
          inOverworld: result === null,
          partyCount: 1,
          location: { mapGroup: 3, mapNum: 2, x: 24, y: 18 },
          battle:
            result === null
              ? null
              : {
                  ...battle,
                  battleInstanceId: 1,
                  battleType: 8,
                  outcome: result,
                  mapGroup: 3,
                  mapNum: 2,
                  battlersCount: 2,
                  enemyPartyCount: 1,
                },
        };
      }
      return {
        ...base,
        profile,
        runningFieldMap: result === null ? 1 : 0,
        location: { mapHeaderId: 47, warpId: 0, x: 5, z: 5, facing: 0 },
        battle:
          result === null
            ? null
            : {
                ...battle,
                dtoAddr: 0x02200000,
                taskFunc: 0,
                isWildTask: false,
                isSafariTask: false,
                isScriptedTask: true,
                execState: 2,
                procState: 9,
                battleType: 1,
                liveResult: result,
                dtoResult: 0,
                terrain: 0,
                mapLabel: 0,
                mapHeaderId: 47,
                battleStatusFlags: 0,
                trainerId2: null,
                playerPartyB64: null,
                partnerPartyB64: null,
                enemy2PartyB64: null,
              },
      };
    }

    function view(state: LiveGameState | null) {
      if (!state?.trainer) throw new Error("Missing trainer");
      return resolveLiveLevelCapView({
        milestones: getGameBossMilestones(profile),
        progress: state.trainer,
        override: null,
        rule: { kind: "flat", offset: 0 },
        ruleSource: "local",
        party: [mon],
        inBattle: state.battle !== null,
        battleTrainerIds:
          typeof state.battle?.trainerId === "number" ? [state.battle.trainerId] : [],
        battleEntryLevels: new Map([[mon.instanceKey, cap]]),
      });
    }

    it("uses entry levels through victory and the next cap throughout dialogue", () => {
      const asm = createLiveAssembler(profile, null);
      // Brock exits battle before the map settles. Roark waits through dialogue for 814 frames.
      const timing =
        profile === "bprd_rev0"
          ? { win: 259177, exit: 261916, dialogue: 261930, recorded: 261955 }
          : { win: 28107, exit: 28470, dialogue: 29283, recorded: 29284 };
      expect(view(asm.applyRamSnapshot(snapshot(timing.win, 1)))).toMatchObject({
        capLevel: cap,
        inBattleGraceActive: true,
        violations: [],
      });
      for (const frame of [timing.exit, timing.dialogue]) {
        const snap = snapshot(frame);
        const field = asm.applyRamSnapshot(
          snap.profile === "bprd_rev0" && frame === timing.exit
            ? { ...snap, inOverworld: false }
            : snap,
        );
        expect(field?.scene).toBe("overworld");
        expect(field?.trainer).toMatchObject({ ...trainer, pendingMilestoneId: id });
        expect(view(field)).toMatchObject({ capLevel: next, violations: [] });
      }
      const recorded = asm.applyRamSnapshot({ ...snapshot(timing.recorded), trainer: saved });
      expect(recorded?.trainer?.pendingMilestoneId).toBeUndefined();
      expect(view(recorded)).toMatchObject({ capLevel: next, violations: [] });
    });

    it.each([0, 2, 3])("keeps the original cap without a confirmed win (result %i)", (result) => {
      const asm = createLiveAssembler(profile, null);
      asm.applyRamSnapshot(snapshot(1, result));
      const field = asm.applyRamSnapshot(snapshot(2));
      expect(field?.trainer?.pendingMilestoneId).toBeUndefined();
      expect(view(field)).toMatchObject({ capLevel: cap, violations: [{ level: cap + 1 }] });
    });

    it("does not infer a boss win from an unidentified trainer", () => {
      const asm = createLiveAssembler(profile, null);
      asm.applyRamSnapshot(snapshot(1, 1, null));
      expect(view(asm.applyRamSnapshot(snapshot(2))).capLevel).toBe(cap);
    });

    it("recalculates from the restored checkpoint even during dialogue", () => {
      const asm = createLiveAssembler(profile, null);
      asm.applyRamSnapshot(snapshot(1, 1));
      expect(view(asm.applyRamSnapshot(snapshot(2))).capLevel).toBe(next);
      const before = asm.applyRamSnapshot({ ...snapshot(1), reason: "restore", epoch: 1 });
      expect(before?.trainer?.pendingMilestoneId).toBeUndefined();
      expect(view(before).capLevel).toBe(cap);
      const after = asm.applyRamSnapshot({
        ...snapshot(1),
        reason: "restore",
        epoch: 2,
        trainer: saved,
      });
      expect(view(after).capLevel).toBe(next);
    });
  },
);
