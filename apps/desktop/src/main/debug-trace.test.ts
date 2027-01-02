import { HGSS_PROFILE_IDS } from "@lockin/domain";
import { describe, expect, it } from "vitest";
import type { BizHawkGen4RamSnapshot, BizHawkPcBoxesDelta } from "./bizhawk.ts";
import { DebugTraceRecorder } from "./debug-trace.ts";
import { GEN4_PC_BOX_BYTES, GEN4_PARTY_STRUCT_SIZE, Gen4LiveAssembler } from "./gen4/decoder.ts";

function makeSnapshot(overrides?: Partial<BizHawkGen4RamSnapshot>): BizHawkGen4RamSnapshot {
  const party = new Uint8Array(GEN4_PARTY_STRUCT_SIZE);
  new DataView(party.buffer).setUint32(0, 6, true);
  return {
    type: "ram_snapshot",
    profile: "cpud_rev0",
    epoch: 1,
    seq: 1,
    frame: 100,
    reason: "init",
    saveValid: true,
    fieldActive: true,
    runningFieldMap: 1,
    trainer: { tid: 14295, sid: 16651, badges: 0, bossProgressMask: 0 },
    location: { mapHeaderId: 411, warpId: 1, x: 10, z: 20, facing: 0 },
    hasPokeballs: true,
    e4HealingItemCount: null,
    repelSteps: 0,
    partyB64: Buffer.from(party).toString("base64"),
    battle: null,
    ...overrides,
  };
}

function makePcDelta(overrides?: Partial<BizHawkPcBoxesDelta>): BizHawkPcBoxesDelta {
  return {
    type: "pc_boxes_delta",
    profile: "cpud_rev0",
    epoch: 1,
    seq: 2,
    frame: 100,
    full: true,
    currentBox: 0,
    boxNamesB64: null,
    boxes: [
      { index: 0, dataB64: Buffer.from(new Uint8Array(GEN4_PC_BOX_BYTES)).toString("base64") },
    ],
    ...overrides,
  };
}

describe("DebugTraceRecorder", () => {
  it.each(["cpud_rev0", ...HGSS_PROFILE_IDS] as const)(
    "%s skips routine heartbeats, retains first clean recovery after a rejection, and replays cleanly",
    (profile) => {
      const recorder = new DebugTraceRecorder(profile, { startedAtMs: 1000 });
      const assembler = new Gen4LiveAssembler(profile, null, {
        onRamDecision: (snapshot, decision, atMs) => {
          recorder.recordRamSnapshot(snapshot, decision, atMs);
        },
        onPcDecision: (delta, decision, atMs) => {
          recorder.recordPcBoxesDelta(delta, decision, atMs);
        },
      });

      const initSnap = makeSnapshot({ profile, seq: 1, frame: 100, reason: "init" });
      assembler.applyRamSnapshot(initSnap, 1100);

      // Routine clean heartbeat is skipped.
      assembler.applyRamSnapshot(
        makeSnapshot({ profile, seq: 2, frame: 130, reason: "heartbeat" }),
        1200,
      );

      // Torn party read is recorded with its exact diagnostic reason.
      const badParty = new Uint8Array(GEN4_PARTY_STRUCT_SIZE);
      new DataView(badParty.buffer).setUint32(0, 99, true); // invalid capacity
      assembler.applyRamSnapshot(
        makeSnapshot({
          profile,
          seq: 3,
          frame: 131,
          reason: "edge",
          partyB64: Buffer.from(badParty).toString("base64"),
        }),
        1216,
      );

      // First clean heartbeat after a rejection MUST be retained as recovery evidence.
      assembler.applyRamSnapshot(
        makeSnapshot({ profile, seq: 4, frame: 160, reason: "heartbeat" }),
        1700,
      );

      // Subsequent routine heartbeat is skipped again.
      assembler.applyRamSnapshot(
        makeSnapshot({ profile, seq: 5, frame: 190, reason: "heartbeat" }),
        2200,
      );

      const exported = recorder.exportTrace(2500);
      expect(exported.version).toBe(1);
      expect(exported.counters.ramSnapshotsReceived).toBe(5);
      expect(exported.counters.ramHeartbeatsSkipped).toBe(2);
      expect(exported.counters.decodeRejections).toBe(1);
      expect(exported.entries).toHaveLength(3);

      const tornEntry = exported.entries[1];
      expect(tornEntry?.kind).toBe("ram_snapshot");
      if (tornEntry?.kind === "ram_snapshot") {
        expect(tornEntry.decision.retainedSavedParty).toBe(true);
        expect(tornEntry.decision.diagnostics).toEqual([
          { source: "save_party", reason: "bad_header" },
        ]);
      }

      // Exported trace entries replay cleanly into a fresh assembler.
      const replayAssembler = new Gen4LiveAssembler(profile, null);
      let replayedState = null;
      for (const entry of exported.entries) {
        if (entry.kind === "ram_snapshot") {
          replayedState = replayAssembler.applyRamSnapshot(entry.snapshot, entry.receivedAtMs);
        } else if (entry.kind === "pc_boxes_delta") {
          replayedState = replayAssembler.applyPcBoxesDelta(entry.delta, entry.receivedAtMs).state;
        }
      }
      expect(replayedState?.frame).toBe(160);
      expect(replayedState?.scene).toBe("overworld");
      expect(replayedState?.warning).toBeNull();
    },
  );

  it("enforces entry/byte caps, preserves latest PC baseline, and flags incomplete PC delta chains", () => {
    const recorder = new DebugTraceRecorder("cpud_rev0", {
      startedAtMs: 1000,
      maxEntries: 3,
      maxBytes: 256 * 1024,
    });

    const baseline = makePcDelta({ seq: 1, frame: 10, full: true });
    recorder.recordPcBoxesDelta(
      baseline,
      {
        outcome: "accepted",
        appliedBoxes: [0],
        retainedBoxes: [],
        needsResync: false,
        diagnostics: [],
      },
      1010,
    );

    const delta1 = makePcDelta({ seq: 2, frame: 20, full: false });
    recorder.recordPcBoxesDelta(
      delta1,
      {
        outcome: "accepted",
        appliedBoxes: [0],
        retainedBoxes: [],
        needsResync: false,
        diagnostics: [],
      },
      1020,
    );

    // Push 3 more RAM edges to evict both baseline and delta1 from the 3-entry ring.
    for (let i = 0; i < 3; i++) {
      recorder.recordRamSnapshot(
        makeSnapshot({ seq: 3 + i, frame: 30 + i, reason: "edge" }),
        {
          outcome: "accepted",
          scene: "overworld",
          usedBattleParty: false,
          retainedSavedParty: false,
          effectiveBattleOutcomeCode: null,
          diagnostics: [],
        },
        1030 + i * 10,
      );
    }

    const exported = recorder.exportTrace(2000);
    expect(exported.truncated).toBe(true);
    expect(exported.counters.evictions).toBe(3);
    expect(exported.entries).toHaveLength(2);
    expect(exported.latestPcBaseline?.delta.seq).toBe(1);
    expect(exported.entries.length + (exported.latestPcBaseline ? 1 : 0)).toBeLessThanOrEqual(3);
    expect(exported.pcDeltaChainIncomplete).toBe(true);
  });

  it("enforces byte budget, resets stale PC baseline on RAM epoch jump, and flags partial-without-baseline", () => {
    const recorder = new DebugTraceRecorder("cpud_rev0", {
      startedAtMs: 1000,
      maxEntries: 50,
      maxBytes: 12 * 1024,
    });

    // Partial delta before any baseline sets pcDeltaChainIncomplete.
    recorder.recordPcBoxesDelta(
      makePcDelta({ epoch: 1, seq: 1, frame: 10, full: false }),
      {
        outcome: "accepted",
        appliedBoxes: [0],
        retainedBoxes: [],
        needsResync: false,
        diagnostics: [],
      },
      1010,
    );
    expect(recorder.exportTrace(1020).pcDeltaChainIncomplete).toBe(true);

    // Clean full baseline clears pcDeltaChainIncomplete.
    recorder.recordPcBoxesDelta(
      makePcDelta({ epoch: 1, seq: 2, frame: 20, full: true }),
      {
        outcome: "accepted",
        appliedBoxes: [0],
        retainedBoxes: [],
        needsResync: false,
        diagnostics: [],
      },
      1030,
    );
    expect(recorder.exportTrace(1040).pcDeltaChainIncomplete).toBe(false);

    // Accepted RAM snapshot on a new epoch drops old-epoch baseline cleanly.
    recorder.recordRamSnapshot(
      makeSnapshot({ epoch: 2, seq: 1, frame: 5, reason: "restore" }),
      {
        outcome: "accepted",
        scene: "overworld",
        usedBattleParty: false,
        retainedSavedParty: false,
        effectiveBattleOutcomeCode: null,
        diagnostics: [],
      },
      1100,
    );
    expect(recorder.exportTrace(1110).latestPcBaseline).toBeNull();
    expect(recorder.exportTrace(1110).pcDeltaChainIncomplete).toBe(false);

    // Byte-cap eviction kicks in well before maxEntries (50).
    for (let i = 0; i < 12; i++) {
      recorder.recordRamSnapshot(
        makeSnapshot({ epoch: 2, seq: 2 + i, frame: 10 + i, reason: "edge" }),
        {
          outcome: "accepted",
          scene: "overworld",
          usedBattleParty: false,
          retainedSavedParty: false,
          effectiveBattleOutcomeCode: null,
          diagnostics: [],
        },
        1200 + i * 10,
      );
    }
    const byteCapped = recorder.exportTrace(1500);
    expect(byteCapped.truncated).toBe(true);
    expect(byteCapped.entries.length).toBeLessThan(10);
  });
});
