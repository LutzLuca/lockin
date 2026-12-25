local CATCH_LAYOUT = {
  enemy = 0x02024084 + 0x58, turns = 0x03005D10 + 0x13, safariBalls = 0x0203A04C,
  seen1 = 0x988, seen2 = 0x3B24, mapType = 0x02037318 + 0x17,
}
local SB1_PTR = 0x03005D8C
local SB2_PTR = 0x03005D90
local PC_PTR = 0x03005D94
local SB1_BASE = 0x02025A00
local SB2_BASE = 0x02024A54
local PC_BASE = 0x02029808
local SB1_SIZE = 0x3D88
local SB2_SIZE = 0x0F2C
local MAIN_ADDR = 0x030022C0
local TASKS_ADDR = 0x03005E00
local LOCK_FIELD_CONTROLS = 0x03000F2C
local SCRIPT_CTX_STATUS = 0x03000E38
local SCRIPT_CTX1_MODE = 0x03000E41
local SCRIPT_CTX2_MODE = 0x03000EB9
local FIELD_CB = 0x03005DAC
local FIELD_CB2 = 0x03005DB0
local PALETTE_FADE_ACTIVE = 0x02037FDB
local FIELD_MSG_BOX_MODE = 0x020375BC
local SPECIAL_FLAGS_ADDR = 0x020375FC
local MAP_HEADER_LAYOUT_ID = 0x0203732A
local PYRAMID_LAYOUT_FLOOR = 361
local PYRAMID_LAYOUT_TOP = 378
local START_MENU_WIN_ID = 0x0203CD8C
local PLAYER_PARTY_COUNT = 0x020244E9
local PLAYER_PARTY = 0x020244EC
local ENEMY_PARTY_COUNT = 0x020244EA
local ENEMY_PARTY = 0x02024744
local BATTLE_TYPE_FLAGS = 0x02022FEC
local BATTLE_OUTCOME = 0x0202433A
local BATTLERS_COUNT = 0x0202406C
local BATTLER_PARTY_INDEXES = 0x0202406E
local BATTLE_STRUCT_PTR = 0x0202449C
local BATTLE_RESOURCES_PTR = 0x020244A8
local BATTLER_TARGET = 0x0202420C
local TRAINER_OPPONENT_A = 0x02038BCA
local TRAINER_OPPONENT_B = 0x02038BCC
local SB1_FLAGS_OFFSET = 0x1270
local TRAINER_FLAGS_START = 0x500
-- Flags 0x867..0x86E span bytes 0x10C (bit 7) and 0x10D (bits 0..6) inside SB1.flags (+0x1270).
local SB1_BADGES_U16_OFFSET = 0x137C
local BAG_BASE_OFFSET = 0x560
local ENC_KEY_SB2_OFFSET = 0xAC
-- SaveBlock1.vars (+0x139C) + (VAR_REPEL_STEP_COUNT 0x4021 - VARS_START 0x4000) * 2 = +0x13DE (u16 LE).
local REPEL_SB1_OFFSET = 0x13DE
local PETALBURG_GYM_STATE_OFFSET = 0x139C + (0x4085 - 0x4000) * 2
local LATCH_BATTLE_MAP = true
local MAX_ITEM_ID = 376
local BALLS_OFFSET = 0x0F0
local BERRIES_OFFSET = 0x230
local HISTORY_ITEMS_OFFSET = 0x48
local ALLOWED_BAG_POCKETS = {
  [0x000] = { byteSize = 30 * 4, maxQty = 99 }, -- Items
  [BALLS_OFFSET] = { byteSize = 16 * 4, maxQty = 99 }, -- Poké Balls
  [0x130] = { byteSize = 64 * 4, maxQty = 99 }, -- TMs & HMs
  [BERRIES_OFFSET] = { byteSize = 46 * 4, maxQty = 999 }, -- Berries
}

-- Covers story flags (0x75..0xD3), E4 flags (0x4FB..0x4FE), trainer flags (0x500..0x85F), and FLAG_SYS_GAME_CLEAR (0x864).
local FLAGS_BULK_SIZE = 0x110

local function decodeBossMask(flagSet)
  local function anyTrainerDefeated(ids)
    for i = 1, #ids do
      if flagSet(TRAINER_FLAGS_START + ids[i]) then
        return true
      end
    end
    return false
  end
  -- FLAG_SYS_GAME_CLEAR (0x864) persists after Hall of Fame, whereas E4 room flags 0x4FB..0x4FE reset on exit/wipe.
  local gameClear = flagSet(0x864)
  local mask = 0
  if anyTrainerDefeated({ 521, 524, 527, 530, 533, 536 }) then mask = mask + 1 end           -- bit 0: Rival Route 110
  if flagSet(0xBE) or flagSet(TRAINER_FLAGS_START + 656) then mask = mask + 2 end            -- bit 1: Wally Mauville
  if flagSet(0x8B) or flagSet(TRAINER_FLAGS_START + 602) then mask = mask + 4 end            -- bit 2: Maxie Mt. Chimney
  if flagSet(TRAINER_FLAGS_START + 32) then mask = mask + 8 end                              -- bit 3: Shelly Weather Institute
  if anyTrainerDefeated({ 522, 525, 528, 531, 534, 537 }) then mask = mask + 16 end          -- bit 4: Rival Route 119
  if flagSet(TRAINER_FLAGS_START + 601) then mask = mask + 32 end                            -- bit 5: Maxie Magma Hideout
  if flagSet(0x75) or anyTrainerDefeated({ 734, 514 }) then mask = mask + 64 end             -- bit 6: Maxie & Tabitha Space Center
  if flagSet(TRAINER_FLAGS_START + 34) then mask = mask + 128 end                            -- bit 7: Archie Seafloor Cavern
  if flagSet(0x7E) or flagSet(TRAINER_FLAGS_START + 519) then mask = mask + 256 end          -- bit 8: Wally Victory Road
  if gameClear or flagSet(0x4FB) then mask = mask + 512 end                                  -- bit 9: Sidney (E4 #1)
  if gameClear or flagSet(0x4FC) then mask = mask + 1024 end                                 -- bit 10: Phoebe (E4 #2)
  if gameClear or flagSet(0x4FD) then mask = mask + 2048 end                                 -- bit 11: Glacia (E4 #3)
  if gameClear or flagSet(0x4FE) then mask = mask + 4096 end                                 -- bit 12: Drake (E4 #4)
  if gameClear then mask = mask + 8192 end                                                   -- bit 13: Champion Wallace
  if flagSet(0xD3) or anyTrainerDefeated({ 592, 593, 599, 600, 768, 769 }) then mask = mask + 16384 end -- bit 14: Rival Rustboro (optional)
  if anyTrainerDefeated({ 661, 662, 663, 664, 665, 666 }) then mask = mask + 32768 end       -- bit 15: Rival Lilycove (optional)
  return mask
end

local function isE4GauntletActive(bossProgressMask)
  return math.floor(bossProgressMask / 512) % 2 == 1
    and math.floor(bossProgressMask / 8192) % 2 == 0
end

local function readBadges(sb1, gr8, gr16)
  return math.floor((gr16(sb1 + SB1_BADGES_U16_OFFSET) or 0) / 128) % 256
end

local function isMovingSaveBlocks(cb2)
  -- MoveSaveBlocks_ResetHeap can expose aligned pointers before the save data is copied.
  return cb2 == CB2_INIT_BATTLE or cb2 == CB2_LOAD_MAP2
end

local function isBattleCallback(cb1, cb2, inBattleBit)
  return inBattleBit
    or cb1 == CB1_BATTLE_MAIN
    or cb2 == CB2_INIT_BATTLE
    or cb2 == CB2_INIT_BATTLE_INT
    or cb2 == CB2_PRE_INIT_PARTNER_BATTLE
    or cb2 == CB2_HANDLE_START_BATTLE
    or cb2 == CB2_HANDLE_START_MULTI_PARTNER
    or cb2 == CB2_HANDLE_START_MULTI
    or cb2 == CB2_BATTLE_MAIN
end

local function createModeReader(gr8, gr16)
  local tutorial = { hideParty = true, reason = "Finish the catching tutorial" }
  local pyramid = { hideBag = true, overworld = true, reason = "Leave the Battle Pyramid" }
  return function(saveLayout, cb2, savedCb, flags)
    -- Gym state 1 spans the whole escort, including the borrowed lead before and after battle.
    if (saveLayout and gr16(saveLayout.sb1 + PETALBURG_GYM_STATE_OFFSET) == 1)
      or math.floor(flags / 0x200) % 2 == 1
    then
      return tutorial
    end
    local layout = gr16(MAP_HEADER_LAYOUT_ID)
    if layout == PYRAMID_LAYOUT_FLOOR or layout == PYRAMID_LAYOUT_TOP
      or math.floor((gr8(SPECIAL_FLAGS_ADDR) or 0) / 16) % 2 == 1
      or math.floor(flags / 0x200000) % 2 == 1
    then
      return pyramid
    end
  end
end

local function isMenuOpen(gr8)
  return (gr8(FIELD_MSG_BOX_MODE) or 0) ~= 0
end
