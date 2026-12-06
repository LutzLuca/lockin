import { describe, expect, it } from "@effect/vitest";
import {
  PLATINUM_MAX_REPEL_STEPS,
  decodePlatinumRepelSteps,
  encodePlatinumRepelStepsPatch,
} from "./repel.ts";

describe("Gen IV Platinum repel codec", () => {
  it("decodes u8 SpecialEncounter.repelSteps values", () => {
    expect(decodePlatinumRepelSteps(Uint8Array.of(0x00))).toBe(0);
    expect(decodePlatinumRepelSteps(Uint8Array.of(0xfa))).toBe(PLATINUM_MAX_REPEL_STEPS);
    expect(decodePlatinumRepelSteps(Uint8Array.of(0xff))).toBe(255);
  });

  it("encodes valid repel step patches and round-trips through decode", () => {
    const offPatch = encodePlatinumRepelStepsPatch(0);
    expect(offPatch).toEqual({ offset: 0, bytes: Uint8Array.of(0x00) });
    expect(decodePlatinumRepelSteps(offPatch.bytes)).toBe(0);

    const onPatch = encodePlatinumRepelStepsPatch(PLATINUM_MAX_REPEL_STEPS);
    expect(onPatch).toEqual({ offset: 0, bytes: Uint8Array.of(0xfa) });
    expect(decodePlatinumRepelSteps(onPatch.bytes)).toBe(250);
  });

  it("rejects malformed buffers and out-of-range step counts", () => {
    expect(() => decodePlatinumRepelSteps(new Uint8Array(0))).toThrow();
    expect(() => decodePlatinumRepelSteps(new Uint8Array(2))).toThrow();
    expect(() => encodePlatinumRepelStepsPatch(-1)).toThrow();
    expect(() => encodePlatinumRepelStepsPatch(256)).toThrow();
    expect(() => encodePlatinumRepelStepsPatch(2.5)).toThrow();
  });
});
