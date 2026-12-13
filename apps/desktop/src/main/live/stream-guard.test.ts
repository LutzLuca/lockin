import { describe, expect, it } from "vitest";
import { SnapshotStreamGuard } from "./stream-guard.ts";

describe("SnapshotStreamGuard", () => {
  it("accepts the first zero-sequence message on both RAM and PC streams in a new epoch", () => {
    const guard = new SnapshotStreamGuard();
    expect(guard.accept("ram", 0, 0)).toEqual({ outcome: "accepted", epochChanged: true });
    expect(guard.accept("pc", 0, 0)).toEqual({ outcome: "accepted", epochChanged: false });
    expect(guard.accept("ram", 0, 0)).toEqual({ outcome: "stale_seq", epochChanged: false });
    expect(guard.accept("pc", 0, 0)).toEqual({ outcome: "stale_seq", epochChanged: false });
    expect(guard.accept("ram", 0, 1)).toEqual({ outcome: "accepted", epochChanged: false });
    expect(guard.accept("pc", 0, 1)).toEqual({ outcome: "accepted", epochChanged: false });
  });

  it("tracks RAM and PC sequences independently within an epoch", () => {
    const guard = new SnapshotStreamGuard();
    expect(guard.accept("ram", 1, 10)).toEqual({ outcome: "accepted", epochChanged: true });
    expect(guard.accept("pc", 1, 9)).toEqual({ outcome: "accepted", epochChanged: false });
    expect(guard.accept("ram", 1, 11)).toEqual({ outcome: "accepted", epochChanged: false });
    expect(guard.accept("pc", 1, 9)).toEqual({ outcome: "stale_seq", epochChanged: false });
    expect(guard.accept("pc", 1, 10)).toEqual({ outcome: "accepted", epochChanged: false });
  });

  it("resets both streams on epoch increase and rejects late packets from older epochs", () => {
    const guard = new SnapshotStreamGuard();
    expect(guard.accept("ram", 2, 50)).toEqual({ outcome: "accepted", epochChanged: true });
    expect(guard.accept("pc", 2, 40)).toEqual({ outcome: "accepted", epochChanged: false });

    expect(guard.accept("pc", 3, 1)).toEqual({ outcome: "accepted", epochChanged: true });
    expect(guard.accept("ram", 3, 1)).toEqual({ outcome: "accepted", epochChanged: false });

    expect(guard.accept("ram", 2, 99)).toEqual({ outcome: "stale_epoch", epochChanged: false });
    expect(guard.accept("pc", 2, 99)).toEqual({ outcome: "stale_epoch", epochChanged: false });
    expect(guard.epoch).toBe(3);
  });
});
