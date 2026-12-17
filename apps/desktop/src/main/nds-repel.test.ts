import { describe, expect, it } from "@effect/vitest";
import { DS_MAX_REPEL_STEPS, decodeDsRepelSteps, encodeDsRepelStepsPatch } from "./nds-repel.ts";

describe("DS repel codec", () => {
  it("decodes u8 repelSteps values", () => {
    expect(decodeDsRepelSteps(Uint8Array.of(0x00))).toBe(0);
    expect(decodeDsRepelSteps(Uint8Array.of(0xfa))).toBe(DS_MAX_REPEL_STEPS);
    expect(decodeDsRepelSteps(Uint8Array.of(0xff))).toBe(255);
  });

  it("encodes valid repel step patches and round-trips through decode", () => {
    const offPatch = encodeDsRepelStepsPatch(0);
    expect(offPatch).toEqual({ offset: 0, bytes: Uint8Array.of(0x00) });
    expect(decodeDsRepelSteps(offPatch.bytes)).toBe(0);

    const onPatch = encodeDsRepelStepsPatch(DS_MAX_REPEL_STEPS);
    expect(onPatch).toEqual({ offset: 0, bytes: Uint8Array.of(0xfa) });
    expect(decodeDsRepelSteps(onPatch.bytes)).toBe(250);
  });

  it("rejects malformed buffers and out-of-range step counts", () => {
    expect(() => decodeDsRepelSteps(new Uint8Array(0))).toThrow();
    expect(() => decodeDsRepelSteps(new Uint8Array(2))).toThrow();
    expect(() => encodeDsRepelStepsPatch(-1)).toThrow();
    expect(() => encodeDsRepelStepsPatch(256)).toThrow();
    expect(() => encodeDsRepelStepsPatch(2.5)).toThrow();
  });
});
