import type { SafeRamBytePatch } from "../safe-ram.ts";

// pret/pokeplatinum include/constants/savedata/save_table.h SAVE_TABLE_ENTRY_ENCOUNTERS (page 25):
// SpecialEncounter struct is 0x154 bytes, padded by SaveTableEntry_BodySize (+8) to page size 0x15C;
// repelSteps is a u8 at offset +0x14F.
export const PLATINUM_ENCOUNTERS_SAVE_PAGE_ID = 25;
export const PLATINUM_ENCOUNTERS_SAVE_PAGE_SIZE = 0x15c;
export const PLATINUM_ENCOUNTERS_STRUCT_SIZE = 0x154;
export const PLATINUM_REPEL_ENCOUNTERS_OFFSET = 0x14f;
export const PLATINUM_REPEL_BYTE_SIZE = 1;
export const PLATINUM_MAX_REPEL_STEPS = 250;

export function decodePlatinumRepelSteps(repelBytes: Uint8Array): number {
  if (repelBytes.length !== PLATINUM_REPEL_BYTE_SIZE) {
    throw new Error(
      `Expected ${PLATINUM_REPEL_BYTE_SIZE} Platinum repel byte, got ${repelBytes.length}.`,
    );
  }
  return repelBytes[0] ?? 0;
}

export function encodePlatinumRepelStepsPatch(steps: number): SafeRamBytePatch {
  if (!Number.isInteger(steps) || steps < 0 || steps > 0xff) {
    throw new Error(`Invalid Platinum repel step count: ${steps}`);
  }
  return {
    offset: 0,
    bytes: Uint8Array.from([steps & 0xff]),
  };
}
