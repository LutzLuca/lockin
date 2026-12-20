import { createU16BattleStyleOptions } from "./game-contracts.ts";

// Platinum PlayerSave and Black 2 TrainerData both store battle style in bit 6.
const dsOptions = createU16BattleStyleOptions("DS", 6);
export const DS_BATTLE_STYLE_MASK = dsOptions.mask;
export const decodeDsBattleStyle = dsOptions.decodeBattleStyle;
export const patchDsBattleStyle = dsOptions.patchBattleStyle;
export const DS_OPTIONS_ADAPTER = dsOptions.adapter;
