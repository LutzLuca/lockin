import type { DecodedBoxPokemon, LiveGameState } from "@lockin/domain";
import { describe, expect, it } from "vitest";
import type { BizHawkPcBoxesDelta } from "../bridge-contracts.ts";
import type { DecodeDiagnostic } from "./diagnostics.ts";
import { PcBoxCache, mergePcBoxesIntoLiveState } from "./pc-box-cache.ts";

function makeBoxMon(
  box: number,
  boxName: string,
  slot: number,
  speciesId: number,
): DecodedBoxPokemon {
  return {
    identityKey: `id-${speciesId}-${slot}`,
    instanceKey: `inst-${speciesId}-${slot}`,
    pid: speciesId * 100 + slot,
    otId: 12345,
    speciesId,
    speciesName: `Species#${speciesId}`,
    nickname: `Mon${speciesId}`,
    displayName: `Mon${speciesId}`,
    isNicknamed: false,
    isEgg: false,
    isShiny: false,
    gender: "male",
    form: 0,
    abilityId: 1,
    abilityName: null,
    heldItemId: 0,
    heldItemName: null,
    metLocationId: 16,
    metLocationName: "Route 201",
    eggLocationId: 0,
    eggLocationName: null,
    metLevel: 5,
    originGameId: 12,
    box,
    boxName,
    slot,
  };
}

function makeDelta(overrides: Partial<BizHawkPcBoxesDelta> = {}): BizHawkPcBoxesDelta {
  return {
    type: "pc_boxes_delta",
    profile: "cpud_rev0",
    epoch: 1,
    seq: 1,
    frame: 100,
    full: true,
    currentBox: 0,
    boxNamesB64: null,
    boxes: [],
    ...overrides,
  };
}

describe("PcBoxCache", () => {
  it("applies full baseline, delta updates, torn-box retention, box renames, and full clears", () => {
    const cache = new PcBoxCache({
      boxCount: 3,
      decodeBoxNames: (bytes, onDiagnostic) => {
        const text = Buffer.from(bytes).toString("utf8");
        if (text === "INVALID") {
          onDiagnostic?.({ source: "pc_box_names", reason: "bad_text" });
          return null;
        }
        return text.split(",");
      },
      decodeBox: (bytes, boxIndex, boxName, onDiagnostic) => {
        const text = Buffer.from(bytes).toString("utf8");
        if (text === "TORN") {
          onDiagnostic?.({ source: "pc_box", box: boxIndex, reason: "bad_checksum" });
          return null;
        }
        if (text === "EMPTY") return [];
        const speciesId = Number.parseInt(text, 10);
        return [makeBoxMon(boxIndex, boxName, 0, speciesId)];
      },
    });

    // Full baseline populates box 0 and box 1.
    const r1 = cache.applyDelta(
      makeDelta({
        seq: 1,
        full: true,
        currentBox: 1,
        boxNamesB64: Buffer.from("ALPHA,BETA,GAMMA").toString("base64"),
        boxes: [
          { index: 0, dataB64: Buffer.from("25").toString("base64") },
          { index: 1, dataB64: Buffer.from("133").toString("base64") },
        ],
      }),
      { collectBoxIndices: true },
    );
    expect(r1).toEqual({
      appliedBoxes: [0, 1],
      retainedBoxes: [],
      hadInvalidBox: false,
      needsResync: false,
      currentBox: 1,
    });
    expect(cache.flatten().map((m) => `${m.box}:${m.boxName}:${m.speciesId}`)).toEqual([
      "0:ALPHA:25",
      "1:BETA:133",
    ]);

    // Torn box 1 retains previous Eevee and requests resync; renamed boxes propagate on flatten.
    const diags: DecodeDiagnostic[] = [];
    const r2 = cache.applyDelta(
      makeDelta({
        seq: 2,
        full: false,
        currentBox: 0,
        boxNamesB64: Buffer.from("FIRST,SECOND,THIRD").toString("base64"),
        boxes: [{ index: 1, dataB64: Buffer.from("TORN").toString("base64") }],
      }),
      { collectBoxIndices: true, onDiagnostic: (d) => diags.push(d) },
    );
    expect(r2.appliedBoxes).toEqual([]);
    expect(r2.retainedBoxes).toEqual([1]);
    expect(r2.hadInvalidBox).toBe(true);
    expect(r2.needsResync).toBe(true);
    expect(diags).toEqual([{ source: "pc_box", box: 1, reason: "bad_checksum" }]);
    expect(cache.flatten().map((m) => `${m.box}:${m.boxName}:${m.speciesId}`)).toEqual([
      "0:FIRST:25",
      "1:SECOND:133",
    ]);

    // An unrelated clean delta for box 0 does NOT clear needsResync while box 1 is still unresolved.
    const r2b = cache.applyDelta(
      makeDelta({
        seq: 3,
        full: false,
        currentBox: 0,
        boxes: [{ index: 0, dataB64: Buffer.from("26").toString("base64") }],
      }),
      { collectBoxIndices: true },
    );
    expect(r2b.appliedBoxes).toEqual([0]);
    expect(r2b.hadInvalidBox).toBe(false);
    expect(r2b.needsResync).toBe(true);

    // Decoding box 1 cleanly resolves the pending resync.
    const r2c = cache.applyDelta(
      makeDelta({
        seq: 4,
        full: false,
        currentBox: 1,
        boxes: [{ index: 1, dataB64: Buffer.from("134").toString("base64") }],
      }),
      { collectBoxIndices: true },
    );
    expect(r2c.hadInvalidBox).toBe(false);
    expect(r2c.needsResync).toBe(false);

    // A full update that omits previously cached box 1 clears box 1.
    const r3 = cache.applyDelta(
      makeDelta({
        seq: 5,
        full: true,
        currentBox: 0,
        boxes: [{ index: 0, dataB64: Buffer.from("25").toString("base64") }],
      }),
      { collectBoxIndices: true },
    );
    expect(r3.needsResync).toBe(false);
    expect(cache.flatten().map((m) => `${m.box}:${m.speciesId}`)).toEqual(["0:25"]);
  });

  it("supports requireCompleteBaseline and resyncOnBadBoxNames policies", () => {
    const cache = new PcBoxCache({
      boxCount: 2,
      requireCompleteBaseline: true,
      resyncOnBadBoxNames: true,
      decodeBoxNames: (bytes) => {
        const text = Buffer.from(bytes).toString("utf8");
        return text === "BAD" ? null : text.split(",");
      },
      decodeBox: (_bytes, boxIndex, boxName) => [makeBoxMon(boxIndex, boxName, 0, 1 + boxIndex)],
    });

    const partial = cache.applyDelta(
      makeDelta({
        seq: 1,
        full: false,
        boxes: [{ index: 0, dataB64: Buffer.from("ok").toString("base64") }],
      }),
    );
    expect(partial.hadInvalidBox).toBe(false);
    expect(partial.needsResync).toBe(true);

    const completeWithBadNames = cache.applyDelta(
      makeDelta({
        seq: 2,
        full: false,
        boxNamesB64: Buffer.from("BAD").toString("base64"),
        boxes: [{ index: 1, dataB64: Buffer.from("ok").toString("base64") }],
      }),
    );
    expect(completeWithBadNames.hadInvalidBox).toBe(false);
    expect(completeWithBadNames.needsResync).toBe(true);

    // An unrelated delta without replacement names must keep needsResync sticky.
    const unrelatedNoNames = cache.applyDelta(
      makeDelta({
        seq: 3,
        full: false,
        boxNamesB64: null,
        boxes: [{ index: 0, dataB64: Buffer.from("ok").toString("base64") }],
      }),
    );
    expect(unrelatedNoNames.needsResync).toBe(true);

    const completeClean = cache.applyDelta(
      makeDelta({
        seq: 4,
        full: false,
        boxNamesB64: Buffer.from("ONE,TWO").toString("base64"),
        boxes: [],
      }),
    );
    expect(completeClean.needsResync).toBe(false);
  });

  it("merges cached PC boxes into an existing LiveGameState", () => {
    const cache = new PcBoxCache({
      boxCount: 2,
      decodeBoxNames: () => ["BOX 1", "BOX 2"],
      decodeBox: (bytes, boxIndex, boxName) =>
        Buffer.from(bytes).toString("utf8") === "TORN"
          ? null
          : [makeBoxMon(boxIndex, boxName, 0, 25)],
    });
    const prevState: LiveGameState = {
      profile: "cpud_rev0",
      epoch: 1,
      seq: 5,
      frame: 200,
      updatedAtMs: 1000,
      scene: "overworld",
      trainer: null,
      location: null,
      hasPokeballs: true,
      party: [],
      boxedCount: 0,
      currentBox: null,
      boxedPokemon: [],
      battle: null,
      e4HealingItemCount: null,
      repelSteps: 0,
      warning: null,
    };

    const delta = makeDelta({
      seq: 4,
      frame: 250,
      currentBox: 1,
      boxes: [{ index: 0, dataB64: Buffer.from("ok").toString("base64") }],
    });
    const res = cache.applyDelta(delta);
    const merged = mergePcBoxesIntoLiveState(prevState, delta, cache, res, 2000);
    expect(merged.seq).toBe(5);
    expect(merged.frame).toBe(250);
    expect(merged.currentBox).toBe(1);
    expect(merged.boxedCount).toBe(1);
    expect(merged.warning).toBeNull();

    const tornDelta = makeDelta({
      seq: 6,
      frame: 260,
      full: false,
      currentBox: 1,
      boxes: [{ index: 0, dataB64: Buffer.from("TORN").toString("base64") }],
    });
    const tornRes = cache.applyDelta(tornDelta);
    const mergedTorn = mergePcBoxesIntoLiveState(merged, tornDelta, cache, tornRes, 3000);
    expect(mergedTorn.boxedCount).toBe(1);
    expect(mergedTorn.warning).toContain("PC box was read mid-update");
    expect(mergedTorn.pcUnsettled).toBe(true);
    expect(cache.hasUnsettledState).toBe(true);

    // Once the torn box recovers cleanly, the PC mid-update warning clears.
    const recoveredDelta = makeDelta({
      seq: 7,
      frame: 270,
      full: false,
      currentBox: 1,
      boxNamesB64: Buffer.from("BAD_NAMES").toString("base64"),
      boxes: [{ index: 0, dataB64: Buffer.from("ok").toString("base64") }],
    });
    const recoveredRes = cache.applyDelta(recoveredDelta);
    const mergedRecovered = mergePcBoxesIntoLiveState(
      mergedTorn,
      recoveredDelta,
      cache,
      recoveredRes,
      4000,
    );
    expect(mergedRecovered.warning).toBeNull();
    // Invalid box names do not mark PC unsettled unless resyncOnBadBoxNames is enabled.
    expect(cache.hasUnsettledState).toBe(false);
    expect(mergedRecovered.pcUnsettled).toBe(false);
  });
});
