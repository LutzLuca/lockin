import type { GameBattleStyle, OptionsPatchResult } from "./game-contracts.ts";

// Platinum PlayerSave and Black 2 TrainerData both store battle style in bit 6.
export const DS_OPTIONS_BYTE_SIZE = 2;
export const DS_BATTLE_STYLE_BIT = 6;
export const DS_BATTLE_STYLE_MASK = 1 << DS_BATTLE_STYLE_BIT;

function readOptionsU16(optionsBytes: Uint8Array): number {
  if (optionsBytes.length !== DS_OPTIONS_BYTE_SIZE) {
    throw new Error(
      `Expected ${DS_OPTIONS_BYTE_SIZE} DS options bytes, got ${optionsBytes.length}.`,
    );
  }
  const lo = optionsBytes[0] ?? 0;
  const hi = optionsBytes[1] ?? 0;
  return lo | (hi << 8);
}

export function decodeDsBattleStyle(optionsBytes: Uint8Array): GameBattleStyle {
  const raw = readOptionsU16(optionsBytes);
  return (raw & DS_BATTLE_STYLE_MASK) !== 0 ? "set" : "shift";
}

export function patchDsBattleStyle(
  optionsBytes: Uint8Array,
  style: GameBattleStyle,
): OptionsPatchResult {
  const current = readOptionsU16(optionsBytes);
  const next =
    style === "set" ? current | DS_BATTLE_STYLE_MASK : current & ~DS_BATTLE_STYLE_MASK & 0xffff;
  return { rawU16: next, changed: next !== current };
}
