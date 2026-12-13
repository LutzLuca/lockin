import type { GameBattleStyle, OptionsPatchResult } from "../game-contracts.ts";

// pret/pokeplatinum include/game_options.h struct Options (PlayerSave +0x00, SAVE_TABLE_ENTRY_PLAYER):
// bits 0..3: textSpeed, bits 4..5: soundMode,
// bit 6: battleStyle (0=SHIFT, 1=SET), bit 7: battleScene,
// bits 8..9: buttonMode, bits 10..14: frame, bit 15: unused.
export const PLATINUM_OPTIONS_PLAYER_OFFSET = 0x00;
export const PLATINUM_OPTIONS_BYTE_SIZE = 2;
export const PLATINUM_BATTLE_STYLE_BIT = 6;
export const PLATINUM_BATTLE_STYLE_MASK = 1 << PLATINUM_BATTLE_STYLE_BIT;

function readOptionsU16(optionsBytes: Uint8Array): number {
  if (optionsBytes.length !== PLATINUM_OPTIONS_BYTE_SIZE) {
    throw new Error(
      `Expected ${PLATINUM_OPTIONS_BYTE_SIZE} Platinum options bytes, got ${optionsBytes.length}.`,
    );
  }
  const lo = optionsBytes[0] ?? 0;
  const hi = optionsBytes[1] ?? 0;
  return lo | (hi << 8);
}

export function decodePlatinumBattleStyle(optionsBytes: Uint8Array): GameBattleStyle {
  const raw = readOptionsU16(optionsBytes);
  return (raw & PLATINUM_BATTLE_STYLE_MASK) !== 0 ? "set" : "shift";
}

export function patchPlatinumBattleStyle(
  optionsBytes: Uint8Array,
  style: GameBattleStyle,
): OptionsPatchResult {
  const current = readOptionsU16(optionsBytes);
  const next =
    style === "set"
      ? current | PLATINUM_BATTLE_STYLE_MASK
      : current & ~PLATINUM_BATTLE_STYLE_MASK & 0xffff;
  return { rawU16: next, changed: next !== current };
}
