import { describe, expect, it } from "vitest";
import { SerialWorkQueue } from "./serial-queue.ts";

describe("SerialWorkQueue", () => {
  it("runs tasks strictly FIFO, tracks busy counts, drains, and continues after rejections", async () => {
    const queue = new SerialWorkQueue();
    const order: string[] = [];

    const firstGate = Promise.withResolvers<void>();

    const p1 = queue.enqueue(async () => {
      order.push("start:1");
      await firstGate.promise;
      order.push("end:1");
      return 1;
    });
    const p2 = queue.enqueue(async () => {
      order.push("fail:2");
      return Promise.reject(new Error("boom"));
    });
    const p3 = queue.enqueue(async () => {
      order.push("run:3");
      return 3;
    });

    expect(queue.isBusy).toBe(true);
    expect(queue.pendingCount).toBe(3);

    const drainPromise = queue.drain();
    firstGate.resolve();

    await expect(p1).resolves.toBe(1);
    await expect(p2).rejects.toThrow("boom");
    await expect(p3).resolves.toBe(3);
    await drainPromise;

    expect(order).toEqual(["start:1", "end:1", "fail:2", "run:3"]);
    expect(queue.isBusy).toBe(false);
    expect(queue.pendingCount).toBe(0);
  });
});
