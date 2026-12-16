import type { SafeRamBytePatch } from "./safe-ram.ts";

// Both DS profiles store the remaining Repel steps as a single byte.
export const DS_REPEL_BYTE_SIZE = 1;
export const DS_MAX_REPEL_STEPS = 250;

export function decodeDsRepelSteps(repelBytes: Uint8Array): number {
  if (repelBytes.length !== DS_REPEL_BYTE_SIZE) {
    throw new Error(`Expected ${DS_REPEL_BYTE_SIZE} DS repel byte, got ${repelBytes.length}.`);
  }
  return repelBytes[0] ?? 0;
}

export function encodeDsRepelStepsPatch(steps: number): SafeRamBytePatch {
  if (!Number.isInteger(steps) || steps < 0 || steps > 0xff) {
    throw new Error(`Invalid DS repel step count: ${steps}`);
  }
  return {
    offset: 0,
    bytes: Uint8Array.from([steps & 0xff]),
  };
}
