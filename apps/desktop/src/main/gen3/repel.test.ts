import { describe, expect, it } from "@effect/vitest";
import {
  FIRERED_MAX_REPEL_STEPS,
  decodeFireRedRepelSteps,
  encodeFireRedRepelStepsPatch,
} from "./repel.ts";

describe("Gen III FireRed repel codec", () => {
  it("decodes little-endian u16 VAR_REPEL_STEP_COUNT values", () => {
    expect(decodeFireRedRepelSteps(Uint8Array.of(0x00, 0x00))).toBe(0);
    expect(decodeFireRedRepelSteps(Uint8Array.of(0xfa, 0x00))).toBe(FIRERED_MAX_REPEL_STEPS);
    expect(decodeFireRedRepelSteps(Uint8Array.of(0x34, 0x12))).toBe(0x1234);
  });

  it("encodes valid repel step patches and round-trips through decode", () => {
    const offPatch = encodeFireRedRepelStepsPatch(0);
    expect(offPatch).toEqual({ offset: 0, bytes: Uint8Array.of(0x00, 0x00) });
    expect(decodeFireRedRepelSteps(offPatch.bytes)).toBe(0);

    const onPatch = encodeFireRedRepelStepsPatch(FIRERED_MAX_REPEL_STEPS);
    expect(onPatch).toEqual({ offset: 0, bytes: Uint8Array.of(0xfa, 0x00) });
    expect(decodeFireRedRepelSteps(onPatch.bytes)).toBe(250);
  });

  it("rejects malformed buffers and out-of-range step counts", () => {
    expect(() => decodeFireRedRepelSteps(new Uint8Array(0))).toThrow();
    expect(() => decodeFireRedRepelSteps(new Uint8Array(1))).toThrow();
    expect(() => decodeFireRedRepelSteps(new Uint8Array(3))).toThrow();
    expect(() => encodeFireRedRepelStepsPatch(-1)).toThrow();
    expect(() => encodeFireRedRepelStepsPatch(256)).toThrow();
    expect(() => encodeFireRedRepelStepsPatch(1.5)).toThrow();
  });
});
