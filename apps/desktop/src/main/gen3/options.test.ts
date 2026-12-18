import { describe, expect, it } from "@effect/vitest";
import { FRLG_BATTLE_STYLE_MASK, decodeFrlgBattleStyle, patchFrlgBattleStyle } from "./options.ts";

function u16Bytes(value: number): Uint8Array {
  return Uint8Array.of(value & 0xff, (value >>> 8) & 0xff);
}

describe("Gen III FRLG options codec", () => {
  it("decodes Shift (0) and Set (1) from SaveBlock2 + 0x14 bit 9", () => {
    expect(decodeFrlgBattleStyle(u16Bytes(0x0000))).toBe("shift");
    expect(decodeFrlgBattleStyle(u16Bytes(FRLG_BATTLE_STYLE_MASK))).toBe("set");
    // All bits set except bit 9 -> still Shift
    expect(decodeFrlgBattleStyle(u16Bytes(0xffff ^ FRLG_BATTLE_STYLE_MASK))).toBe("shift");
    expect(decodeFrlgBattleStyle(u16Bytes(0xffff))).toBe("set");
  });

  it("patches Battle Style while preserving all neighboring SaveBlock2 option bits", () => {
    // textSpeed=2 (FAST), frame=19 (0x13 << 3 = 0x98), sound=1 (STEREO, bit 8 = 0x100),
    // battleStyle=0 (SHIFT), battleSceneOff=1 (bit 10 = 0x400), regionMapZoom=1 (bit 11 = 0x800).
    const initial = 2 | (19 << 3) | (1 << 8) | (1 << 10) | (1 << 11);
    expect(initial).toBe(0x0d9a);

    const toSet = patchFrlgBattleStyle(u16Bytes(initial), "set");
    expect(toSet).toEqual({ rawU16: 0x0f9a, changed: true });
    expect(decodeFrlgBattleStyle(u16Bytes(toSet.rawU16))).toBe("set");

    const alreadySet = patchFrlgBattleStyle(u16Bytes(toSet.rawU16), "set");
    expect(alreadySet).toEqual({ rawU16: 0x0f9a, changed: false });

    const backToShift = patchFrlgBattleStyle(u16Bytes(toSet.rawU16), "shift");
    expect(backToShift).toEqual({ rawU16: initial, changed: true });
    expect(decodeFrlgBattleStyle(u16Bytes(backToShift.rawU16))).toBe("shift");
  });

  it("rejects malformed options byte buffers", () => {
    expect(() => decodeFrlgBattleStyle(new Uint8Array(0))).toThrow();
    expect(() => decodeFrlgBattleStyle(new Uint8Array(1))).toThrow();
    expect(() => patchFrlgBattleStyle(new Uint8Array(3), "set")).toThrow();
  });
});
