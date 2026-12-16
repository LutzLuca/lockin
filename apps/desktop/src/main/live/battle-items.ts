import type { BattleKind } from "@lockin/domain";

interface BattleItemReading {
  readonly trainerItemsUsed: number | null;
  readonly playerBagConsumableCount: number | null;
}

// Battle clients can disappear before the result overlay. Keep confirmed counts until battle reset.
export class BattleItemCounter {
  #trainerUsed: number | undefined;
  #playerUsed: number | undefined;
  #openingCount: number | undefined;

  reset() {
    this.#trainerUsed = undefined;
    this.#playerUsed = undefined;
    this.#openingCount = undefined;
  }

  observe(kind: BattleKind, reading: BattleItemReading) {
    if (kind !== "trainer") return {};
    const { trainerItemsUsed, playerBagConsumableCount } = reading;
    if (trainerItemsUsed !== null && trainerItemsUsed >= 0) {
      this.#trainerUsed = Math.max(this.#trainerUsed ?? 0, trainerItemsUsed);
    }
    if (playerBagConsumableCount !== null && playerBagConsumableCount >= 0) {
      this.#openingCount ??= playerBagConsumableCount;
      this.#playerUsed = Math.max(
        this.#playerUsed ?? 0,
        this.#openingCount - playerBagConsumableCount,
      );
    }
    return {
      ...(this.#trainerUsed !== undefined ? { trainerItemsUsed: this.#trainerUsed } : {}),
      ...(this.#playerUsed !== undefined ? { playerItemsUsed: this.#playerUsed } : {}),
    };
  }
}
