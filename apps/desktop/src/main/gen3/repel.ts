import { createRepelStepsCodec } from "../game-contracts.ts";

// SaveBlock1 (+0x1040): VAR_REPEL_STEP_COUNT is a u16 LE.
const frlgRepel = createRepelStepsCodec("FRLG", 2, 250);
export const FRLG_MAX_REPEL_STEPS = frlgRepel.maxRepelSteps;
export const decodeFrlgRepelSteps = frlgRepel.decodeSteps;
export const encodeFrlgRepelStepsPatch = frlgRepel.encodeStepsPatch;
export const FRLG_REPEL_ADAPTER = frlgRepel.adapter;
