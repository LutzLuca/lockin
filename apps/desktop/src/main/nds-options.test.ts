import { describe, expect, it } from "@effect/vitest";
import { encodeOptionsU16Patch, getGameOptionsAdapter } from "./game-profile.ts";
import { DS_BATTLE_STYLE_MASK, decodeDsBattleStyle, patchDsBattleStyle } from "./nds-options.ts";

function u16Bytes(value: number): Uint8Array {
  return Uint8Array.of(value & 0xff, (value >>> 8) & 0xff);
}

describe("DS options codec", () => {
  it("decodes Shift (0) and Set (1) from Options bit 6", () => {
    // Vanilla Options_Init: textSpeed=1 (NORMAL), all other fields 0.
    expect(decodeDsBattleStyle(u16Bytes(0x0001))).toBe("shift");
    expect(decodeDsBattleStyle(u16Bytes(0x0001 | DS_BATTLE_STYLE_MASK))).toBe("set");
    expect(decodeDsBattleStyle(u16Bytes(0xffff ^ DS_BATTLE_STYLE_MASK))).toBe("shift");
    expect(decodeDsBattleStyle(u16Bytes(0xffff))).toBe("set");
  });

  it("patches Battle Style while preserving all neighboring DS Options bits", () => {
    // textSpeed=2 (FAST), soundMode=1 (MONO, bit 4), battleStyle=0 (SHIFT),
    // battleScene=1 (OFF, bit 7), buttonMode=2 (L=A, bits 8..9), frame=19 (bits 10..14).
    const initial = 2 | (1 << 4) | (1 << 7) | (2 << 8) | (19 << 10);
    expect(initial).toBe(0x4e92);

    const toSet = patchDsBattleStyle(u16Bytes(initial), "set");
    expect(toSet).toEqual({ rawU16: 0x4ed2, changed: true });
    expect(decodeDsBattleStyle(u16Bytes(toSet.rawU16))).toBe("set");

    const alreadySet = patchDsBattleStyle(u16Bytes(toSet.rawU16), "set");
    expect(alreadySet).toEqual({ rawU16: 0x4ed2, changed: false });

    const backToShift = patchDsBattleStyle(u16Bytes(toSet.rawU16), "shift");
    expect(backToShift).toEqual({ rawU16: initial, changed: true });
    expect(decodeDsBattleStyle(u16Bytes(backToShift.rawU16))).toBe("shift");
  });

  it("rejects malformed buffers and encodes safe byte patches", () => {
    expect(() => decodeDsBattleStyle(new Uint8Array(1))).toThrow();
    expect(() => patchDsBattleStyle(new Uint8Array(4), "set")).toThrow();

    expect(encodeOptionsU16Patch(0x0041)).toEqual({
      offset: 0,
      bytes: Uint8Array.from([0x41, 0x00]),
    });
    expect(() => encodeOptionsU16Patch(-1)).toThrow();
    expect(() => encodeOptionsU16Patch(0x10000)).toThrow();

    expect(
      getGameOptionsAdapter("ired_rev0")?.computeBattleStylePatches(u16Bytes(0x0201), "set"),
    ).toEqual([encodeOptionsU16Patch(0x0241)]);
    expect(getGameOptionsAdapter("cpud_rev0")).not.toBeNull();
    expect(getGameOptionsAdapter("bprd_rev0")).not.toBeNull();
    expect(getGameOptionsAdapter(null)).toBeNull();
  });
});
