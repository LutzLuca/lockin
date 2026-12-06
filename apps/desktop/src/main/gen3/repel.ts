import type { SafeRamBytePatch } from "../safe-ram.ts";

// pret/pokefirered include/global.h struct SaveBlock1 (+0x1000 vars[]) + include/constants/vars.h:
// VAR_REPEL_STEP_COUNT = 0x4020 (VARS_START = 0x4000 -> vars[0x20] -> SaveBlock1 + 0x1040, u16 LE).
export const FIRERED_REPEL_SB1_OFFSET = 0x1040;
export const FIRERED_REPEL_BYTE_SIZE = 2;
export const FIRERED_MAX_REPEL_STEPS = 250;

export function decodeFireRedRepelSteps(repelBytes: Uint8Array): number {
  if (repelBytes.length !== FIRERED_REPEL_BYTE_SIZE) {
    throw new Error(
      `Expected ${FIRERED_REPEL_BYTE_SIZE} FireRed repel bytes, got ${repelBytes.length}.`,
    );
  }
  const lo = repelBytes[0] ?? 0;
  const hi = repelBytes[1] ?? 0;
  return lo | (hi << 8);
}

export function encodeFireRedRepelStepsPatch(steps: number): SafeRamBytePatch {
  if (!Number.isInteger(steps) || steps < 0 || steps > 0xff) {
    throw new Error(`Invalid FireRed repel step count: ${steps}`);
  }
  return {
    offset: 0,
    bytes: Uint8Array.from([steps & 0xff, (steps >>> 8) & 0xff]),
  };
}
