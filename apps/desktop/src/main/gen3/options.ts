import type { GameBattleStyle, OptionsPatchResult } from "../game-contracts.ts";

// pret/pokefirered include/global.h struct SaveBlock2 (+0x14):
// bits 0..2: optionsTextSpeed, bits 3..7: optionsWindowFrameType,
// bit 8: optionsSound, bit 9: optionsBattleStyle (0=SHIFT, 1=SET),
// bit 10: optionsBattleSceneOff, bit 11: regionMapZoom.
export const FRLG_OPTIONS_SB2_OFFSET = 0x14;
export const FRLG_OPTIONS_BYTE_SIZE = 2;
export const FRLG_BATTLE_STYLE_BIT = 9;
export const FRLG_BATTLE_STYLE_MASK = 1 << FRLG_BATTLE_STYLE_BIT;

function readOptionsU16(optionsBytes: Uint8Array): number {
  if (optionsBytes.length !== FRLG_OPTIONS_BYTE_SIZE) {
    throw new Error(
      `Expected ${FRLG_OPTIONS_BYTE_SIZE} FRLG options bytes, got ${optionsBytes.length}.`,
    );
  }
  const lo = optionsBytes[0] ?? 0;
  const hi = optionsBytes[1] ?? 0;
  return lo | (hi << 8);
}

export function decodeFrlgBattleStyle(optionsBytes: Uint8Array): GameBattleStyle {
  const raw = readOptionsU16(optionsBytes);
  return (raw & FRLG_BATTLE_STYLE_MASK) !== 0 ? "set" : "shift";
}

export function patchFrlgBattleStyle(
  optionsBytes: Uint8Array,
  style: GameBattleStyle,
): OptionsPatchResult {
  const current = readOptionsU16(optionsBytes);
  const next =
    style === "set" ? current | FRLG_BATTLE_STYLE_MASK : current & ~FRLG_BATTLE_STYLE_MASK & 0xffff;
  return { rawU16: next, changed: next !== current };
}
