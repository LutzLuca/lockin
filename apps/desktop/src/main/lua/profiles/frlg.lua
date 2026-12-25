local CATCH_LAYOUT = {
  enemy = 0x02023BE4 + 0x58, turns = 0x03004EE0 + 0x13, safariBalls = 0x02039994,
  seen1 = 0x5F8, seen2 = 0x3A18,
}
local SB1_PTR = 0x03004F58
local SB2_PTR = 0x03004F5C
local PC_PTR = 0x03004F60
local SB1_BASE = 0x0202552C
local SB2_BASE = 0x02024588
local PC_BASE = 0x02029314
local SB1_SIZE = 0x3D68
local SB2_SIZE = 0x0F24
local MAIN_ADDR = 0x03003040
local TASKS_ADDR = 0x03004FE0
local LOCK_FIELD_CONTROLS = 0x03000F9C
local SCRIPT_CTX_STATUS = 0x03000EA8
local SCRIPT_CTX1_MODE = 0x03000EB1
local SCRIPT_CTX2_MODE = 0x03000F29
local FIELD_CB = 0x03004F70
local FIELD_CB2 = 0x03004F74
local PALETTE_FADE_ACTIVE = 0x02037ABF
local START_MENU_WIN_ID = 0x0203ABE0
local BAG_MENU_OPEN = 0x0203AD01
local QUEST_LOG_STATE = 0x0203ADFA
local HELP_SYSTEM_ACTIVE = 0x0203F177
local HELP_SYSTEM_STATE = 0x0203F18D
local PLAYER_PARTY_COUNT = 0x02024029
local PLAYER_PARTY = 0x02024284
local ENEMY_PARTY_COUNT = 0x0202402A
local ENEMY_PARTY = 0x0202402C
local BATTLE_TYPE_FLAGS = 0x02022B4C
local BATTLE_OUTCOME = 0x02023E8A
local BATTLERS_COUNT = 0x02023BCC
local BATTLER_PARTY_INDEXES = 0x02023BCE
local BATTLE_STRUCT_PTR = 0x02023FE8
local BATTLE_RESOURCES_PTR = 0x02023FF4
local BATTLER_TARGET = 0x02023D6C
local TRAINER_OPPONENT_A = 0x020386AE
local SB1_FLAGS_OFFSET = 0xEE0
local TRAINER_FLAGS_START = 0x500
local CB1_OVERWORLD = 0x08056555
local CB2_OVERWORLD_BASIC = 0x080565C9
local CB2_OVERWORLD = 0x080565D5
local CB2_INIT_TITLE = 0x08078879
local CB2_TITLE_RUN = 0x08078B01
local CB2_INIT_MAIN_MENU = 0x0800C281
local CB2_MAIN_MENU = 0x0800C255
local CB2_INIT_BATTLE = 0x0800FD21
local CB2_INIT_BATTLE_INT = 0x0800FDA9
local CB2_HANDLE_START_BATTLE = 0x0801048D
local CB2_BATTLE_MAIN = 0x08011085
local CB1_BATTLE_MAIN = 0x08012369
local TASK_START_MENU = 0x0806F155
local TASK_FISHING = 0x0805D305
local BAG_BASE_OFFSET = 0x310
local ENC_KEY_SB2_OFFSET = 0xF20
local TRAINER_OPPONENT_B = nil
-- SaveBlock1.vars (+0x1000) + (VAR_REPEL_STEP_COUNT 0x4020 - VARS_START 0x4000) * 2 = +0x1040 (u16 LE).
local REPEL_SB1_OFFSET = 0x1040
local LATCH_BATTLE_MAP = false
local MAX_ITEM_ID = 374
local BALLS_OFFSET = 0x120
local BERRIES_OFFSET = 0x23C
local HISTORY_ITEMS_OFFSET = 0x24
local ALLOWED_BAG_POCKETS = {
  [0x000] = { byteSize = 42 * 4, maxQty = 999 }, -- Items
  [BALLS_OFFSET] = { byteSize = 13 * 4, maxQty = 999 }, -- Poké Balls
  [0x154] = { byteSize = 58 * 4, maxQty = 999 }, -- TMs & HMs
  [BERRIES_OFFSET] = { byteSize = 43 * 4, maxQty = 999 }, -- Berries
}

-- Covers flag 0x4B8 (byte 0x97) through FLAG_SYS_GAME_CLEAR 0x82C (byte 0x105) + badges (0x104).
local FLAGS_BULK_SIZE = 0x120

local function decodeBossMask(flagSet)
  local function anyTrainerDefeated(a, b, c)
    return flagSet(TRAINER_FLAGS_START + a)
      or (b ~= nil and flagSet(TRAINER_FLAGS_START + b))
      or (c ~= nil and flagSet(TRAINER_FLAGS_START + c))
  end
  -- FLAG_SYS_GAME_CLEAR (0x82C) persists after Hall of Fame, whereas FLAG_DEFEATED_LORELEI..CHAMP clear on HoF/wipe.
  local gameClear = flagSet(0x82C)
  local mask = 0
  if anyTrainerDefeated(332, 333, 334) then mask = mask + 1 end        -- bit 0: Rival Cerulean
  if anyTrainerDefeated(426, 427, 428) then mask = mask + 2 end        -- bit 1: Rival S.S. Anne
  if anyTrainerDefeated(429, 430, 431) then mask = mask + 4 end        -- bit 2: Rival Pokemon Tower
  if flagSet(TRAINER_FLAGS_START + 348) then mask = mask + 8 end  -- bit 3: Giovanni Hideout
  if anyTrainerDefeated(432, 433, 434) then mask = mask + 16 end       -- bit 4: Rival Silph Co.
  if flagSet(TRAINER_FLAGS_START + 349) then mask = mask + 32 end -- bit 5: Giovanni Silph Co.
  if anyTrainerDefeated(435, 436, 437) then mask = mask + 64 end       -- bit 6: Rival Route 22 Late
  if gameClear or flagSet(0x4B8) then mask = mask + 128 end            -- bit 7: Lorelei (E4 #1)
  if gameClear or flagSet(0x4B9) then mask = mask + 256 end            -- bit 8: Bruno (E4 #2)
  if gameClear or flagSet(0x4BA) then mask = mask + 512 end            -- bit 9: Agatha (E4 #3)
  if gameClear or flagSet(0x4BB) then mask = mask + 1024 end           -- bit 10: Lance (E4 #4)
  if gameClear or flagSet(0x4BC) then mask = mask + 2048 end           -- bit 11: Champion
  if anyTrainerDefeated(329, 330, 331) then mask = mask + 4096 end     -- bit 12: Rival Route 22 Early (optional)
  return mask
end

local function isE4GauntletActive(bossProgressMask)
  return math.floor(bossProgressMask / 128) % 2 == 1
    and math.floor(bossProgressMask / 2048) % 2 == 0
end

local function readBadges(sb1, gr8)
  return gr8(sb1 + 0xFE4) or 0
end

local isMovingSaveBlocks = nil

local function isBattleCallback(cb1, cb2, inBattleBit)
  return inBattleBit
    or cb1 == CB1_BATTLE_MAIN
    or cb2 == CB2_INIT_BATTLE
    or cb2 == CB2_INIT_BATTLE_INT
    or cb2 == CB2_HANDLE_START_BATTLE
    or cb2 == CB2_BATTLE_MAIN
end

local function createModeReader(gr8, gr16)
  local questLog = { hideSave = true, reason = "Finish the Quest Log recap" }
  local teachyTv = { hideParty = true, reason = "Finish the Teachy TV tutorial" }
  local oldMan = { hideBag = true, reason = "Finish the catching tutorial" }
  local help = { allowRead = true, reason = "Close the Help screen" }
  local function isTeachyTvAddr(addr)
    return addr >= TEACHY_TV_CODE_START and addr < TEACHY_TV_CODE_END
  end
  return function(saveLayout, cb2, savedCb, flags)
    local quest = gr8(QUEST_LOG_STATE)
    if quest == 2 or quest == 3 then return questLog end
    if isTeachyTvAddr(cb2) or isTeachyTvAddr(savedCb)
      or math.floor(flags / 0x10000) % 2 == 1
    then
      return teachyTv
    end
    if math.floor(flags / 0x4000) % 2 == 1 then return oldMan end
    if (gr8(HELP_SYSTEM_ACTIVE) or 0) ~= 0 or (gr8(HELP_SYSTEM_STATE) or 0) ~= 0 then
      return help
    end
  end
end

local function isMenuOpen(gr8)
  return (gr8(BAG_MENU_OPEN) or 0) ~= 0
end
