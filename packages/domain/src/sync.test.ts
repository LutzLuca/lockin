import { Schema } from "effect";
import { expect, it } from "vitest";
import { SyncClientMessageSchema } from "./sync.ts";

const accepts = Schema.is(SyncClientMessageSchema);

const pushBadges = (badgeCount: number, badgesMask: number) => ({
  type: "push_events",
  runNumber: 1,
  attemptId: "attempt",
  events: [
    {
      entryId: "entry",
      eventId: "event",
      clientSeq: 1,
      source: "auto",
      epoch: 1,
      frame: 100,
      createdAtMs: 1000,
      observedServerSeq: 0,
      payload: { type: "badges_updated", badgeCount, badgesMask, areaKey: null, areaName: null },
    },
  ],
});

it("accepts a complete Johto and Kanto badge mask and rejects out-of-range events", () => {
  expect(accepts(pushBadges(16, 0xffff))).toBe(true);
  expect(accepts(pushBadges(17, 0xffff))).toBe(false);
  expect(accepts(pushBadges(16, 0x10000))).toBe(false);
});

it("accepts Bug-Catching Contest presence in a Soul Link room", () => {
  expect(
    accepts({
      type: "presence_update",
      lobbyState: null,
      telemetry: {
        runNumber: 1,
        attemptId: "attempt",
        scene: "battle",
        areaKey: "hgss:loc:207",
        areaName: "National Park",
        badgeCount: 16,
        battle: {
          battleId: "battle",
          kind: "contest",
          outcome: "in_progress",
          areaKey: "hgss:loc:207",
          areaName: "National Park",
          enemies: [],
        },
        party: [],
        overLevelCapInstanceKeys: [],
        updatedAtMs: 1000,
      },
    }),
  ).toBe(true);
});
