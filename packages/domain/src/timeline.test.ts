import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import {
  PushAttemptEventItemSchema,
  countDiscardedEventsOnRewind,
  isValidRewindTargetSeq,
  resolveAttemptTimeline,
  resolveAttemptTimelineAtSeq,
  resolveEffectiveAttemptEvents,
  type AttemptEventPayload,
  type AttemptEventRecord,
} from "./index.ts";

function makeEvent(seq: number, payload: AttemptEventPayload): AttemptEventRecord {
  return {
    id: `ev-${seq}`,
    attemptId: "att-1",
    seq,
    source: payload.type === "timeline_rewound" ? "player" : "auto",
    epoch: 1,
    frame: seq * 100,
    createdAtMs: 1_700_000_000_000 + seq * 1000,
    observedServerSeq: 0,
    observedRoomKey: null,
    payload,
  };
}

function makeBadge(seq: number, badgeCount: number): AttemptEventRecord {
  return makeEvent(seq, {
    type: "badges_updated",
    badgeCount,
    badgesMask: (1 << badgeCount) - 1,
    areaKey: null,
    areaName: null,
  });
}

function makeRewind(
  seq: number,
  targetSeq: number,
  reason: "checkpoint_restore" | "unsaved_exit" | "launch_reconcile" = "checkpoint_restore",
): AttemptEventRecord {
  return makeEvent(seq, {
    type: "timeline_rewound",
    targetSeq,
    reason,
    checkpointId: targetSeq > 0 ? `cp-${targetSeq}` : null,
    checkpointLabel: targetSeq > 0 ? `CP ${targetSeq}` : null,
  });
}

describe("Attempt timeline rewind resolution", () => {
  it("handles empty and linear histories without rewinds", () => {
    expect(resolveAttemptTimeline([])).toEqual({
      effectiveEvents: [],
      activeTipSeq: 0,
      lastRewind: null,
    });

    const events = [makeBadge(1, 1), makeBadge(2, 2), makeBadge(3, 3)];
    const resolved = resolveAttemptTimeline(events);
    expect(resolved.activeTipSeq).toBe(3);
    expect(resolved.effectiveEvents.map((e) => e.seq)).toEqual([1, 2, 3]);
    expect(resolved.lastRewind).toBeNull();
  });

  it("rewinds cleanly back to seq 0 when no checkpoint existed yet", () => {
    const events = [makeBadge(1, 1), makeBadge(2, 2), makeRewind(3, 0, "unsaved_exit")];
    const resolved = resolveAttemptTimeline(events);
    expect(resolved.activeTipSeq).toBe(0);
    expect(resolved.effectiveEvents).toEqual([]);
    expect(resolved.lastRewind?.seq).toBe(3);

    // Subsequent play after rewinding to 0 starts a fresh branch cleanly.
    const next = [...events, makeBadge(4, 1)];
    expect(resolveEffectiveAttemptEvents(next).map((e) => e.seq)).toEqual([4]);
  });

  it("supports repeated and nested rewinds without resurrecting discarded events", () => {
    const events = [
      makeBadge(1, 1),
      makeBadge(2, 2),
      makeBadge(3, 3),
      makeBadge(4, 4),
      makeRewind(5, 2),
      makeBadge(6, 3),
      makeBadge(7, 4),
      makeRewind(8, 6),
      makeBadge(9, 5),
      makeRewind(10, 2),
      makeRewind(11, 1),
    ];

    const resolved = resolveAttemptTimeline(events);
    expect(resolved.activeTipSeq).toBe(1);
    expect(resolved.effectiveEvents.map((e) => e.seq)).toEqual([1]);

    // Check intermediate historical checkpoints on the tree:
    expect(resolveAttemptTimelineAtSeq(events, 6).effectiveEvents.map((e) => e.seq)).toEqual([
      1, 2, 6,
    ]);
    expect(resolveAttemptTimelineAtSeq(events, 4).effectiveEvents.map((e) => e.seq)).toEqual([
      1, 2, 3, 4,
    ]);
  });

  it("supports forward and backward branch switching between saved checkpoints", () => {
    // Branch A: 1 -> 2 -> 3 (C1 at 2, C2 at 3)
    // Restore C1 (target 2), play Branch B: 5 -> 6 (C3 at 6)
    // Restore C2 (target 3) -> exact Branch A [1, 2, 3]
    // Restore C3 (target 6) -> exact Branch B [1, 2, 5, 6]
    const events = [
      makeBadge(1, 1),
      makeBadge(2, 2),
      makeBadge(3, 3),
      makeRewind(4, 2),
      makeBadge(5, 3),
      makeBadge(6, 4),
    ];

    const toC2 = [...events, makeRewind(7, 3)];
    expect(resolveAttemptTimeline(toC2).activeTipSeq).toBe(3);
    expect(resolveEffectiveAttemptEvents(toC2).map((e) => e.seq)).toEqual([1, 2, 3]);

    const backToC3 = [...toC2, makeRewind(8, 6)];
    expect(resolveAttemptTimeline(backToC3).activeTipSeq).toBe(6);
    expect(resolveEffectiveAttemptEvents(backToC3).map((e) => e.seq)).toEqual([1, 2, 5, 6]);
  });

  it("maps rewind targets pointing to another rewind marker to its canonical tip", () => {
    const events = [makeBadge(1, 1), makeBadge(2, 2), makeRewind(3, 1), makeBadge(4, 2)];
    const toRewindSeq = [...events, makeRewind(5, 3)];
    expect(resolveAttemptTimeline(toRewindSeq).activeTipSeq).toBe(1);
    expect(resolveEffectiveAttemptEvents(toRewindSeq).map((e) => e.seq)).toEqual([1]);
  });

  it("handles unsorted input and counts discarded events accurately", () => {
    const events = [makeBadge(3, 3), makeBadge(1, 1), makeBadge(2, 2)];
    expect(resolveEffectiveAttemptEvents(events).map((e) => e.seq)).toEqual([1, 2, 3]);
    expect(countDiscardedEventsOnRewind(events, 1)).toBe(2);
    expect(countDiscardedEventsOnRewind(events, 3)).toBe(0);
    expect(countDiscardedEventsOnRewind(events, 0)).toBe(3);
  });

  it("ignores malformed or future timeline_rewound markers and validates targetSeq bounds", () => {
    const events: AttemptEventRecord[] = [
      makeBadge(1, 1),
      makeBadge(2, 2),
      makeRewind(3, 99),
      makeRewind(4, 3),
      makeRewind(5, 5),
    ];
    expect(isValidRewindTargetSeq(events, 0)).toBe(true);
    expect(isValidRewindTargetSeq(events, 2)).toBe(true);
    expect(isValidRewindTargetSeq(events, -1)).toBe(false);
    expect(isValidRewindTargetSeq(events, 99)).toBe(false);
    expect(isValidRewindTargetSeq(events, 1.5)).toBe(false);

    const resolved = resolveAttemptTimeline(events);
    expect(resolved.activeTipSeq).toBe(2);
    expect(resolved.effectiveEvents.map((e) => e.seq)).toEqual([1, 2]);

    const decodePush = Schema.decodeUnknownSync(PushAttemptEventItemSchema);
    expect(() =>
      decodePush({
        entryId: "m1:ev-3",
        eventId: "ev-3",
        clientSeq: 3,
        source: "player",
        epoch: null,
        frame: null,
        createdAtMs: 1000,
        observedServerSeq: 0,
        payload: {
          type: "timeline_rewound",
          targetSeq: 3,
          reason: "checkpoint_restore",
          checkpointId: null,
          checkpointLabel: null,
        },
      }),
    ).toThrow();
    expect(
      decodePush({
        entryId: "m1:ev-3",
        eventId: "ev-3",
        clientSeq: 3,
        source: "player",
        epoch: null,
        frame: null,
        createdAtMs: 1000,
        observedServerSeq: 0,
        payload: {
          type: "timeline_rewound",
          targetSeq: 2,
          reason: "checkpoint_restore",
          checkpointId: null,
          checkpointLabel: null,
        },
      }).clientSeq,
    ).toBe(3);
  });
});
