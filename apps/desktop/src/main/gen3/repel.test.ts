import { describe, expect, it } from "@effect/vitest";
import { FRLG_MAX_REPEL_STEPS, decodeFrlgRepelSteps, encodeFrlgRepelStepsPatch } from "./repel.ts";

describe("Gen III FRLG repel codec", () => {
  it("decodes little-endian u16 VAR_REPEL_STEP_COUNT values", () => {
    expect(decodeFrlgRepelSteps(Uint8Array.of(0x00, 0x00))).toBe(0);
    expect(decodeFrlgRepelSteps(Uint8Array.of(0xfa, 0x00))).toBe(FRLG_MAX_REPEL_STEPS);
    expect(decodeFrlgRepelSteps(Uint8Array.of(0x34, 0x12))).toBe(0x1234);
  });

  it("encodes valid repel step patches and round-trips through decode", () => {
    const offPatch = encodeFrlgRepelStepsPatch(0);
    expect(offPatch).toEqual({ offset: 0, bytes: Uint8Array.of(0x00, 0x00) });
    expect(decodeFrlgRepelSteps(offPatch.bytes)).toBe(0);

    const onPatch = encodeFrlgRepelStepsPatch(FRLG_MAX_REPEL_STEPS);
    expect(onPatch).toEqual({ offset: 0, bytes: Uint8Array.of(0xfa, 0x00) });
    expect(decodeFrlgRepelSteps(onPatch.bytes)).toBe(250);
  });

  it("rejects malformed buffers and out-of-range step counts", () => {
    expect(() => decodeFrlgRepelSteps(new Uint8Array(0))).toThrow();
    expect(() => decodeFrlgRepelSteps(new Uint8Array(1))).toThrow();
    expect(() => decodeFrlgRepelSteps(new Uint8Array(3))).toThrow();
    expect(() => encodeFrlgRepelStepsPatch(-1)).toThrow();
    expect(() => encodeFrlgRepelStepsPatch(256)).toThrow();
    expect(() => encodeFrlgRepelStepsPatch(1.5)).toThrow();
  });
});
