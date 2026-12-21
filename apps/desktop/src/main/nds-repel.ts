import { createRepelStepsCodec } from "./game-contracts.ts";

// Both DS profiles store the remaining Repel steps as a single byte.
const dsRepel = createRepelStepsCodec("DS", 1, 250);
export const DS_MAX_REPEL_STEPS = dsRepel.maxRepelSteps;
export const decodeDsRepelSteps = dsRepel.decodeSteps;
export const encodeDsRepelStepsPatch = dsRepel.encodeStepsPatch;
export const DS_REPEL_ADAPTER = dsRepel.adapter;
