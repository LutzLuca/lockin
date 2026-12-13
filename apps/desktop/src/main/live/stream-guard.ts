export type StreamSequenceOutcome = "accepted" | "stale_epoch" | "stale_seq";

export interface StreamSequenceDecision {
  readonly outcome: StreamSequenceOutcome;
  readonly epochChanged: boolean;
}

export class SnapshotStreamGuard {
  #epoch = -1;
  #lastRamSeq = -1;
  #lastPcSeq = -1;

  get epoch(): number {
    return this.#epoch;
  }

  accept(stream: "ram" | "pc", epoch: number, seq: number): StreamSequenceDecision {
    if (epoch < this.#epoch) {
      return { outcome: "stale_epoch", epochChanged: false };
    }
    let epochChanged = false;
    if (epoch > this.#epoch) {
      this.#epoch = epoch;
      this.#lastRamSeq = -1;
      this.#lastPcSeq = -1;
      epochChanged = true;
    } else {
      const lastSeq = stream === "ram" ? this.#lastRamSeq : this.#lastPcSeq;
      if (seq <= lastSeq) {
        return { outcome: "stale_seq", epochChanged: false };
      }
    }
    if (stream === "ram") {
      this.#lastRamSeq = seq;
    } else {
      this.#lastPcSeq = seq;
    }
    return { outcome: "accepted", epochChanged };
  }
}
