import { describe, expect, it } from "@effect/vitest";
import { getGameOptionsAdapter, serializeOptionsWriteCommand } from "../game-profile.ts";
import {
  PLATINUM_BATTLE_STYLE_MASK,
  decodePlatinumBattleStyle,
  patchPlatinumBattleStyle,
} from "./options.ts";

function u16Bytes(value: number): Uint8Array {
  return Uint8Array.of(value & 0xff, (value >>> 8) & 0xff);
}

describe("Gen IV Platinum options codec", () => {
  it("decodes Shift (0) and Set (1) from PlayerSave Options bit 6", () => {
    // Vanilla Options_Init: textSpeed=1 (NORMAL), all other fields 0.
    expect(decodePlatinumBattleStyle(u16Bytes(0x0001))).toBe("shift");
    expect(decodePlatinumBattleStyle(u16Bytes(0x0001 | PLATINUM_BATTLE_STYLE_MASK))).toBe("set");
    expect(decodePlatinumBattleStyle(u16Bytes(0xffff ^ PLATINUM_BATTLE_STYLE_MASK))).toBe("shift");
    expect(decodePlatinumBattleStyle(u16Bytes(0xffff))).toBe("set");
  });

  it("patches Battle Style while preserving all neighboring Platinum Options bits", () => {
    // textSpeed=2 (FAST), soundMode=1 (MONO, bit 4), battleStyle=0 (SHIFT),
    // battleScene=1 (OFF, bit 7), buttonMode=2 (L=A, bits 8..9), frame=19 (bits 10..14).
    const initial = 2 | (1 << 4) | (1 << 7) | (2 << 8) | (19 << 10);
    expect(initial).toBe(0x4e92);

    const toSet = patchPlatinumBattleStyle(u16Bytes(initial), "set");
    expect(toSet).toEqual({ rawU16: 0x4ed2, changed: true });
    expect(decodePlatinumBattleStyle(u16Bytes(toSet.rawU16))).toBe("set");

    const alreadySet = patchPlatinumBattleStyle(u16Bytes(toSet.rawU16), "set");
    expect(alreadySet).toEqual({ rawU16: 0x4ed2, changed: false });

    const backToShift = patchPlatinumBattleStyle(u16Bytes(toSet.rawU16), "shift");
    expect(backToShift).toEqual({ rawU16: initial, changed: true });
    expect(decodePlatinumBattleStyle(u16Bytes(backToShift.rawU16))).toBe("shift");
  });

  it("rejects malformed buffers and serializes safe CAS write commands", () => {
    expect(() => decodePlatinumBattleStyle(new Uint8Array(1))).toThrow();
    expect(() => patchPlatinumBattleStyle(new Uint8Array(4), "set")).toThrow();

    expect(serializeOptionsWriteCommand("opt_1", 3, "deadbeef", 0x0041)).toBe(
      "WRITE_OPTIONS:opt_1|3|deadbeef|65",
    );
    expect(() => serializeOptionsWriteCommand("opt_1", 3, "deadbeef", -1)).toThrow();
    expect(() => serializeOptionsWriteCommand("opt_1", 3, "deadbeef", 0x10000)).toThrow();

    expect(getGameOptionsAdapter("cpud_rev0")).not.toBeNull();
    expect(getGameOptionsAdapter("bprd_rev0")).not.toBeNull();
    expect(getGameOptionsAdapter(null)).toBeNull();
  });
});
