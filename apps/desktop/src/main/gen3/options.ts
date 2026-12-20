import { createU16BattleStyleOptions } from "../game-contracts.ts";

// SaveBlock2 (+0x14): bit 9 is optionsBattleStyle (0=SHIFT, 1=SET).
const frlgOptions = createU16BattleStyleOptions("FRLG", 9);
export const FRLG_BATTLE_STYLE_MASK = frlgOptions.mask;
export const decodeFrlgBattleStyle = frlgOptions.decodeBattleStyle;
export const patchFrlgBattleStyle = frlgOptions.patchBattleStyle;
export const FRLG_OPTIONS_ADAPTER = frlgOptions.adapter;
