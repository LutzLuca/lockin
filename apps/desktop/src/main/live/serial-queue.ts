/**
 * FIFO serial execution queue preserving ordering, drain barriers, busy counting,
 * and continued execution after individual task rejections.
 */
export class SerialWorkQueue {
  #tail: Promise<void> = Promise.resolve();
  #pendingCount = 0;

  get isBusy(): boolean {
    return this.#pendingCount > 0;
  }

  get pendingCount(): number {
    return this.#pendingCount;
  }

  enqueue<T>(fn: () => Promise<T>): Promise<T> {
    this.#pendingCount += 1;
    const run = this.#tail.catch(() => undefined).then(fn);
    this.#tail = run.then(
      () => undefined,
      () => undefined,
    );
    return run.finally(() => {
      this.#pendingCount -= 1;
    });
  }

  drain(): Promise<void> {
    return this.#tail.catch(() => undefined);
  }
}
