import type { SafeRamBytePatch } from "../safe-ram.ts";

// pret/pokefirered include/global.h struct SaveBlock1 (+0x1000 vars[]) + include/constants/vars.h:
// VAR_REPEL_STEP_COUNT = 0x4020 (VARS_START = 0x4000 -> vars[0x20] -> SaveBlock1 + 0x1040, u16 LE).
export const FRLG_REPEL_SB1_OFFSET = 0x1040;
export const FRLG_REPEL_BYTE_SIZE = 2;
export const FRLG_MAX_REPEL_STEPS = 250;

export function decodeFrlgRepelSteps(repelBytes: Uint8Array): number {
  if (repelBytes.length !== FRLG_REPEL_BYTE_SIZE) {
    throw new Error(`Expected ${FRLG_REPEL_BYTE_SIZE} FRLG repel bytes, got ${repelBytes.length}.`);
  }
  const lo = repelBytes[0] ?? 0;
  const hi = repelBytes[1] ?? 0;
  return lo | (hi << 8);
}

export function encodeFrlgRepelStepsPatch(steps: number): SafeRamBytePatch {
  if (!Number.isInteger(steps) || steps < 0 || steps > 0xff) {
    throw new Error(`Invalid FRLG repel step count: ${steps}`);
  }
  return {
    offset: 0,
    bytes: Uint8Array.from([steps & 0xff, (steps >>> 8) & 0xff]),
  };
}
