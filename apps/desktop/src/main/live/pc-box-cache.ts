import type { DecodedBoxPokemon, LiveGameState } from "@lockin/domain";
import type { BizHawkPcBoxesDelta } from "../bridge-contracts.ts";
import type { DecodeDiagnostic } from "./diagnostics.ts";

export interface PcBoxCacheConfig {
  readonly boxCount: number;
  readonly requireCompleteBaseline?: boolean;
  readonly resyncOnBadBoxNames?: boolean;
  readonly decodeBoxNames: (
    bytes: Uint8Array,
    onDiagnostic?: (diag: DecodeDiagnostic) => void,
  ) => readonly string[] | null;
  readonly decodeBox: (
    bytes: Uint8Array,
    boxIndex: number,
    boxName: string,
    onDiagnostic?: (diag: DecodeDiagnostic) => void,
  ) => readonly DecodedBoxPokemon[] | null;
}

export interface PcBoxDeltaApplyResult {
  readonly appliedBoxes: readonly number[];
  readonly retainedBoxes: readonly number[];
  readonly hadInvalidBox: boolean;
  readonly needsResync: boolean;
  readonly currentBox: number | null;
}

const PC_BOX_MID_UPDATE_WARNING = "A PC box was read mid-update; requesting fresh PC sync.";

export class PcBoxCache {
  readonly #config: PcBoxCacheConfig;
  #boxNames: readonly string[];
  #boxes: (readonly DecodedBoxPokemon[] | null)[];
  readonly #invalidBoxes = new Set<number>();
  #hasInvalidBoxNames = false;
  #currentBox: number | null = null;

  constructor(config: PcBoxCacheConfig) {
    this.#config = config;
    this.#boxNames = Array.from({ length: config.boxCount }, (_, i) => `BOX ${i + 1}`);
    this.#boxes = Array.from({ length: config.boxCount }, () => null);
  }

  get currentBox(): number | null {
    return this.#currentBox;
  }

  get hasUnsettledState(): boolean {
    return (
      this.#invalidBoxes.size > 0 ||
      (Boolean(this.#config.resyncOnBadBoxNames) && this.#hasInvalidBoxNames)
    );
  }

  reset(): void {
    this.#boxNames = Array.from({ length: this.#config.boxCount }, (_, i) => `BOX ${i + 1}`);
    this.#boxes = Array.from({ length: this.#config.boxCount }, () => null);
    this.#invalidBoxes.clear();
    this.#hasInvalidBoxNames = false;
    this.#currentBox = null;
  }

  flatten(): readonly DecodedBoxPokemon[] {
    const all: DecodedBoxPokemon[] = [];
    for (let boxIdx = 0; boxIdx < this.#boxes.length; boxIdx++) {
      const box = this.#boxes[boxIdx];
      if (!box) continue;
      const boxName = this.#boxNames[boxIdx] ?? `BOX ${boxIdx + 1}`;
      for (const mon of box) {
        all.push(mon.boxName === boxName ? mon : { ...mon, boxName });
      }
    }
    return all;
  }

  applyDelta(
    delta: BizHawkPcBoxesDelta,
    options?: {
      readonly collectBoxIndices?: boolean;
      readonly onDiagnostic?: ((diag: DecodeDiagnostic) => void) | undefined;
    },
  ): PcBoxDeltaApplyResult {
    const onDiagnostic = options?.onDiagnostic;
    const collectBoxIndices = options?.collectBoxIndices ?? false;

    let nextBoxNames = this.#boxNames;
    if (delta.boxNamesB64) {
      const decodedNames = this.#config.decodeBoxNames(
        Buffer.from(delta.boxNamesB64, "base64"),
        onDiagnostic,
      );
      if (decodedNames) {
        nextBoxNames = decodedNames;
        this.#hasInvalidBoxNames = false;
      } else {
        this.#hasInvalidBoxNames = true;
      }
    }

    if (delta.full) {
      this.#invalidBoxes.clear();
    }
    const stagedBoxes: (readonly DecodedBoxPokemon[] | null)[] = delta.full
      ? Array.from({ length: this.#config.boxCount }, () => null)
      : [...this.#boxes];
    const appliedBoxes: number[] | null = collectBoxIndices ? [] : null;
    const retainedBoxes: number[] | null = collectBoxIndices ? [] : null;
    let hadInvalidBox = false;

    for (const entry of delta.boxes) {
      if (entry.index < 0 || entry.index >= this.#config.boxCount) continue;
      const boxName = nextBoxNames[entry.index] ?? `BOX ${entry.index + 1}`;
      const decoded = this.#config.decodeBox(
        Buffer.from(entry.dataB64, "base64"),
        entry.index,
        boxName,
        onDiagnostic,
      );
      if (decoded) {
        stagedBoxes[entry.index] = decoded;
        this.#invalidBoxes.delete(entry.index);
        appliedBoxes?.push(entry.index);
      } else {
        stagedBoxes[entry.index] = this.#boxes[entry.index] ?? null;
        this.#invalidBoxes.add(entry.index);
        retainedBoxes?.push(entry.index);
        hadInvalidBox = true;
      }
    }

    this.#boxNames = nextBoxNames;
    this.#boxes = stagedBoxes;
    this.#currentBox =
      delta.currentBox >= 0 && delta.currentBox < this.#config.boxCount ? delta.currentBox : null;

    const incompleteBaseline =
      Boolean(this.#config.requireCompleteBaseline) && this.#boxes.some((box) => box === null);
    const needsResync =
      this.#invalidBoxes.size > 0 ||
      incompleteBaseline ||
      (Boolean(this.#config.resyncOnBadBoxNames) && this.#hasInvalidBoxNames);

    return {
      appliedBoxes: appliedBoxes ?? [],
      retainedBoxes: retainedBoxes ?? [],
      hadInvalidBox,
      needsResync,
      currentBox: this.#currentBox,
    };
  }
}

export function mergePcBoxesIntoLiveState(
  prevState: LiveGameState,
  delta: BizHawkPcBoxesDelta,
  cache: PcBoxCache,
  result: PcBoxDeltaApplyResult,
  nowMs: number,
): LiveGameState {
  const boxedPokemon = cache.flatten();
  return {
    ...prevState,
    seq: Math.max(prevState.seq, delta.seq),
    frame: Math.max(prevState.frame, delta.frame),
    updatedAtMs: nowMs,
    currentBox: result.currentBox,
    boxedCount: boxedPokemon.length,
    boxedPokemon,
    warning: result.hadInvalidBox
      ? PC_BOX_MID_UPDATE_WARNING
      : !result.needsResync && prevState.warning === PC_BOX_MID_UPDATE_WARNING
        ? null
        : prevState.warning,
    partyUnsettled: prevState.partyUnsettled ?? false,
    pcUnsettled: cache.hasUnsettledState,
  };
}
