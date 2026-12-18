-- German FireRed / LeafGreen rev 0. The active build layout is prepended by bizhawk.ts.
return function(host)
  local bxor16 = host.bxor16
  local readBinU16 = host.readBinU16
  local readBinS16 = host.readBinS16
  local readBinU32 = host.readBinU32
  local isWallIntervalDue = host.isWallIntervalDue
  local createCachedPartyBuffer = host.createCachedPartyBuffer
  local createPcDeltaTracker = host.createPcDeltaTracker
  local sendJson = host.sendJson
  local flushPendingEdgePayloads = host.flushPendingEdgePayloads
  local enqueueEdgePayload = host.enqueueEdgePayload
  local getEpoch = host.getEpoch
  local nextSeq = host.nextSeq

  local EWRAM_START = 0x02000000
  local EWRAM_END = 0x02040000
  local IWRAM_START = 0x03000000
  local IWRAM_END = 0x03008000
  local SB1_PTR = 0x03004F58
  local SB2_PTR = 0x03004F5C
  local PC_PTR = 0x03004F60
  local SB1_BASE = 0x0202552C
  local SB2_BASE = 0x02024588
  local PC_BASE = 0x02029314
  local SB1_SIZE = 0x3D68
  local SB2_SIZE = 0x0F24
  local PC_SIZE = 0x83D0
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
  local PARTY_BUFFER_SIZE = 600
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
  local BAG_BYTE_SIZE = 0x2E8
  local OPTIONS_SB2_OFFSET = 0x14
  local OPTIONS_BYTE_SIZE = 2
  local BATTLE_STYLE_MASK = 0x0200
  -- SaveBlock1.vars (+0x1000) + (VAR_REPEL_STEP_COUNT 0x4020 - VARS_START 0x4000) * 2 = +0x1040 (u16 LE).
  local REPEL_SB1_OFFSET = 0x1040
  local REPEL_BYTE_SIZE = 2
  local TRAINER_BYTE_SIZE = 14
  local STORED_MON_SIZE = 80
  local PARTY_MON_SIZE = 100
  local BOX_SIZE = 2400
  local BOX_COUNT = 14
  local ALL_ZERO_STORED_MON = string.rep("\0", 80)
  local BOX_NAMES_OFFSET = 0x8344
  local BOX_NAMES_SIZE = 14 * 9

  local BLOCKING_BAG_TASKS = {
    [TASK_START_MENU] = true,
    [TASK_FISHING] = true,
    [TASK_BATTLE_START] = true,
    [TASK_POKE_STORAGE] = true,
  }

  local ALLOWED_BAG_POCKETS = {
    [0x000] = { byteSize = 42 * 4, maxQty = 999 }, -- Items
    [0x120] = { byteSize = 13 * 4, maxQty = 999 }, -- Poké Balls
    [0x154] = { byteSize = 58 * 4, maxQty = 999 }, -- TMs & HMs
    [0x23C] = { byteSize = 43 * 4, maxQty = 999 }, -- Berries
  }

  local gbaDomainsReady = false
  local lastSnapshotFrame = -100
  local lastSnapshotClock = nil
  local lastInBattle = false
  local lastBattleCaptured = false
  local inGame = false
  local battleSeq = 0
  local latchedOutcome = 0
  local battleOutcomeArmed = false

  local cachedFlagsBin = nil
  local cachedBossMask = 0
  local cachedBagBin = nil
  local cachedBagKeyLo = nil
  local cachedHasPokeballs = nil
  local cachedBattleConsumables = nil
  local cachedE4Healing = nil
  local lastSlowSavePollFrame = -100
  local lastSlowSavePollClock = nil
  local lastMapKey = nil
  local lastEdgeKey = nil

  local playerPartyCache = createCachedPartyBuffer()
  local enemyPartyCache = createCachedPartyBuffer()

  local function ensureGbaDomains()
    if gbaDomainsReady then
      return true
    end
    local ok1, ewSize = pcall(memory.getmemorydomainsize, "EWRAM")
    local ok2, iwSize = pcall(memory.getmemorydomainsize, "IWRAM")
    if ok1 and ok2 and ewSize == 0x40000 and iwSize == 0x8000 then
      gbaDomainsReady = true
      return true
    end
    return false
  end

  local function gbaResolve(busAddr, len)
    if busAddr == nil then
      return nil, nil
    end
    local extent = len or 1
    if busAddr >= EWRAM_START and (busAddr + extent) <= EWRAM_END then
      return "EWRAM", busAddr - EWRAM_START
    end
    if busAddr >= IWRAM_START and (busAddr + extent) <= IWRAM_END then
      return "IWRAM", busAddr - IWRAM_START
    end
    return nil, nil
  end

  local function isEwramPtr(addr, size)
    local extent = size or 4
    return addr ~= nil and addr >= EWRAM_START and (addr % 4) == 0 and (addr + extent) <= EWRAM_END
  end

  local function gr32(busAddr)
    if busAddr == nil or (busAddr % 4) ~= 0 then
      return nil
    end
    local dom, off = gbaResolve(busAddr, 4)
    if not dom then
      return nil
    end
    return memory.read_u32_le(off, dom)
  end

  local function gr16(busAddr)
    local dom, off = gbaResolve(busAddr, 2)
    if not dom then
      return nil
    end
    return memory.read_u16_le(off, dom)
  end

  local function gr8(busAddr)
    local dom, off = gbaResolve(busAddr, 1)
    if not dom then
      return nil
    end
    return memory.read_u8(off, dom)
  end

  local function gReadBytes(busAddr, len)
    local dom, off = gbaResolve(busAddr, len)
    if not dom then
      return nil
    end
    local ok, bin = pcall(memory.read_bytes_as_binary_string, off, len, dom)
    if ok and type(bin) == "string" and #bin == len then
      return bin
    end
    return nil
  end

  local function gWriteBytes(busAddr, bin)
    if type(bin) ~= "string" then
      return false
    end
    local dom, off = gbaResolve(busAddr, #bin)
    if not dom then
      return false
    end
    for i = 1, #bin do
      memory.write_u8(off + i - 1, string.byte(bin, i), dom)
    end
    return true
  end

  local function gHashRegion(busAddr, len)
    local dom, off = gbaResolve(busAddr, len)
    if not dom then
      return ""
    end
    local ok, h = pcall(memory.hash_region, off, len, dom)
    if ok and type(h) == "string" then
      return h
    end
    return ""
  end

  local function validateSaveData()
    local sb1 = gr32(SB1_PTR)
    local sb2 = gr32(SB2_PTR)
    local pc = gr32(PC_PTR)
    if not isEwramPtr(sb1, SB1_SIZE) or not isEwramPtr(sb2, SB2_SIZE) or not isEwramPtr(pc, PC_SIZE) then
      return nil
    end
    -- SetSaveBlocksPointers shifts SB1, SB2, and PokemonStorage by the same (Random() & 0x7C) offset.
    local shift = sb1 - SB1_BASE
    if shift < 0 or shift > 0x7C or (shift % 4) ~= 0 then
      return nil
    end
    if sb2 ~= (SB2_BASE + shift) or pc ~= (PC_BASE + shift) then
      return nil
    end
    local encKey = gr32(sb2 + 0xF20) or 0
    return {
      sb1 = sb1,
      sb2 = sb2,
      pc = pc,
      bag = sb1 + BAG_BASE_OFFSET,
      options = sb2 + OPTIONS_SB2_OFFSET,
      repel = sb1 + REPEL_SB1_OFFSET,
      keyLo = encKey % 65536,
    }
  end

  -- Covers flag 0x4B8 (byte 0x97) through FLAG_SYS_GAME_CLEAR 0x82C (byte 0x105) + badges (0x104).
  local FLAGS_BULK_SIZE = 0x120

  local function readBossProgressMask(saveLayout)
    local flagsBin = gReadBytes(saveLayout.sb1 + SB1_FLAGS_OFFSET, FLAGS_BULK_SIZE)
    if not flagsBin then
      return 0
    end
    if flagsBin == cachedFlagsBin and cachedBossMask ~= nil then
      return cachedBossMask
    end
    local function flagSet(flagId)
      local b = string.byte(flagsBin, math.floor(flagId / 8) + 1) or 0
      return (math.floor(b / (2 ^ (flagId % 8))) % 2) == 1
    end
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
    cachedFlagsBin = flagsBin
    cachedBossMask = mask
    return mask
  end

  local function refreshBagMetrics(saveLayout)
    local bagBin = gReadBytes(saveLayout.bag, BAG_BYTE_SIZE)
    if not bagBin then
      return nil, nil, nil
    end
    local keyLo = saveLayout.keyLo
    if bagBin == cachedBagBin and keyLo == cachedBagKeyLo then
      return cachedHasPokeballs, cachedBattleConsumables, cachedE4Healing
    end

    -- Poké Balls pocket sits at bag + 0x120 (sb1 + 0x430, 13 slots).
    local hasBalls = false
    for i = 0, 12 do
      local off = 0x120 + i * 4
      local itemId = readBinU16(bagBin, off)
      if itemId >= 1 and itemId <= 12 then
        local qty = bxor16(readBinU16(bagBin, off + 2), keyLo)
        if qty >= 1 and qty <= 999 then
          hasBalls = true
          break
        end
      end
    end

    -- Items pocket at bag + 0x000 (42 slots) + Berries pocket at bag + 0x23C (43 slots).
    local battleTotal = 0
    local e4Total = 0
    for i = 0, 41 do
      local off = i * 4
      local itemId = readBinU16(bagBin, off)
      local isBattle = (itemId >= 13 and itemId <= 45) or (itemId >= 73 and itemId <= 79)
      local isE4 = (itemId >= 13 and itemId <= 38) or itemId == 44 or itemId == 45
      if isBattle or isE4 then
        local qty = bxor16(readBinU16(bagBin, off + 2), keyLo)
        if qty >= 1 and qty <= 999 then
          if isBattle then battleTotal = battleTotal + qty end
          if isE4 then e4Total = e4Total + qty end
        end
      end
    end
    for i = 0, 42 do
      local off = 0x23C + i * 4
      local itemId = readBinU16(bagBin, off)
      if itemId >= 133 and itemId <= 175 then
        local qty = bxor16(readBinU16(bagBin, off + 2), keyLo)
        if qty >= 1 and qty <= 999 then
          battleTotal = battleTotal + qty
          if itemId <= 147 then
            e4Total = e4Total + qty
          end
        end
      end
    end

    cachedBagBin = bagBin
    cachedBagKeyLo = keyLo
    cachedHasPokeballs = hasBalls
    cachedBattleConsumables = battleTotal
    cachedE4Healing = e4Total
    return hasBalls, battleTotal, e4Total
  end

  local function isE4GauntletActive(bossProgressMask)
    return math.floor(bossProgressMask / 128) % 2 == 1
      and math.floor(bossProgressMask / 2048) % 2 == 0
  end

  local function hasActiveTask(targetFuncs)
    for i = 0, 15 do
      local base = TASKS_ADDR + i * 0x28
      local isActive = gr8(base + 4) or 0
      if isActive ~= 0 then
        local fn = gr32(base) or 0
        if targetFuncs[fn] then
          return true
        end
      end
    end
    return false
  end

  local function isTeachyTvAddr(addr)
    return addr ~= nil and addr >= TEACHY_TV_CODE_START and addr < TEACHY_TV_CODE_END
  end

  local function isTeachyTvActive(cb2, savedCb, isBattleCb)
    if isTeachyTvAddr(cb2) then
      return true
    end
    if isBattleCb then
      if isTeachyTvAddr(savedCb) then
        return true
      end
      local bType = gr32(BATTLE_TYPE_FLAGS) or 0
      if math.floor(bType / 0x10000) % 2 == 1 then
        return true
      end
    end
    return false
  end

  local function isHelpSystemActive()
    return (gr8(HELP_SYSTEM_ACTIVE) or 0) ~= 0 or (gr8(HELP_SYSTEM_STATE) or 0) ~= 0
  end

  local function isOldManTutorialActive(isBattleCb)
    if not isBattleCb then
      return false
    end
    local bType = gr32(BATTLE_TYPE_FLAGS) or 0
    return math.floor(bType / 0x4000) % 2 == 1
  end

  local function inspectBattle(saveLayout, cb1, cb2, inBattleBit, mapGroup, mapNum, battleConsumableCount)
    local battleStruct = gr32(BATTLE_STRUCT_PTR)
    local battleActive = inBattleBit and isEwramPtr(battleStruct, 0x100)
    if not battleActive then
      return nil
    end

    local battleType = gr32(BATTLE_TYPE_FLAGS) or 0
    local outcome = gr8(BATTLE_OUTCOME) or 0
    local battlersCount = gr8(BATTLERS_COUNT) or 0
    local inLiveLoop = cb1 == CB1_BATTLE_MAIN
      and cb2 == CB2_BATTLE_MAIN
      and battlersCount >= 2
      and battlersCount <= 4

    if not lastInBattle then
      battleSeq = battleSeq + 1
      latchedOutcome = 0
      -- On normal battle entry (inLiveLoop == false), gBattleOutcome still retains the previous
      -- battle's result until BattleMainCB2 clears it to 0.
      battleOutcomeArmed = inLiveLoop
    elseif latchedOutcome ~= 0 and outcome == 0 and inLiveLoop then
      battleSeq = battleSeq + 1
      latchedOutcome = 0
      battleOutcomeArmed = true
    end
    if outcome == 0 then
      battleOutcomeArmed = true
    end
    if battleOutcomeArmed then
      if outcome ~= 0 then
        latchedOutcome = outcome
      elseif latchedOutcome ~= 0 then
        outcome = latchedOutcome
      end
    else
      outcome = 0
    end

    local activeSlots = nil
    if inLiveLoop then
      activeSlots = {
        gr16(BATTLER_PARTY_INDEXES) or 6,
        gr16(BATTLER_PARTY_INDEXES + 2) or 6,
        gr16(BATTLER_PARTY_INDEXES + 4) or 6,
        gr16(BATTLER_PARTY_INDEXES + 6) or 6,
      }
    end

    local isTrainerBattle = math.floor(battleType / 8) % 2 == 1
    local trainerId = nil
    local trainerItemsUsed = nil
    if isTrainerBattle then
      local rawTid = gr16(TRAINER_OPPONENT_A) or 0
      if rawTid > 0 and rawTid < 1000 then
        trainerId = rawTid
      end
      local resPtr = gr32(BATTLE_RESOURCES_PTR)
      if isEwramPtr(resPtr, 0x20) then
        local histPtr = gr32(resPtr + 0x18)
        if isEwramPtr(histPtr, 0x30) then
          local itemsNo = gr8(histPtr + 0x2C)
          if itemsNo ~= nil and itemsNo <= 4 then
            local rem = 0
            for i = 0, 3 do
              if (gr16(histPtr + 0x24 + i * 2) or 0) ~= 0 then
                rem = rem + 1
              end
            end
            if rem <= itemsNo then
              trainerItemsUsed = itemsNo - rem
            end
          end
        end
      end
    end

    local caughtBattlerIdx = ((outcome % 128) == 7) and (gr8(BATTLER_TARGET) or 1) or 0
    local enemyPartyCount = gr8(ENEMY_PARTY_COUNT) or 0
    if enemyPartyCount > 6 then
      enemyPartyCount = 0
    end

    return {
      battleInstanceId = battleSeq,
      inLiveLoop = inLiveLoop,
      battleType = battleType,
      outcome = outcome,
      mapGroup = mapGroup,
      mapNum = mapNum,
      battlersCount = battlersCount,
      activeSlots = activeSlots,
      caughtBattlerIdx = caughtBattlerIdx,
      trainerId = trainerId,
      trainerItemsUsed = trainerItemsUsed,
      playerBagConsumableCount = isTrainerBattle and battleConsumableCount or nil,
      enemyPartyCount = enemyPartyCount,
    }
  end

  local pcDelta = createPcDeltaTracker({
    profileId = PROFILE_ID,
    boxCount = BOX_COUNT,
    boxSize = BOX_SIZE,
    boxesOffset = 4,
    boxNamesOffset = BOX_NAMES_OFFSET,
    boxNamesSize = BOX_NAMES_SIZE,
    readCurrentBox = gr8,
    hashRegion = gHashRegion,
    readBytes = gReadBytes,
  })

  local function sendPcBoxesIfNeeded(saveLayout, frame, forceCheck)
    return pcDelta.sendIfNeeded(saveLayout.pc, frame, forceCheck)
  end

  local function pollFrame(frame, overrideReason)
    if not ensureGbaDomains() then
      return
    end

    local saveLayout = validateSaveData()
    local mainCbs = gReadBytes(MAIN_ADDR, 12)
    local cb1 = mainCbs and readBinU32(mainCbs, 0) or 0
    local cb2 = mainCbs and readBinU32(mainCbs, 4) or 0
    local savedCb = mainCbs and readBinU32(mainCbs, 8) or 0
    local inBattleByte = gr8(MAIN_ADDR + 0x439) or 0
    local inBattleBit = math.floor(inBattleByte / 2) % 2 == 1
    local questLogState = gr8(QUEST_LOG_STATE) or 0
    local questLogPlayback = questLogState == 2 or questLogState == 3
    local isTitleOrMenu = cb2 == CB2_INIT_TITLE
      or cb2 == CB2_TITLE_RUN
      or cb2 == CB2_INIT_MAIN_MENU
      or cb2 == CB2_MAIN_MENU
    local isOverworldCb = cb1 == CB1_OVERWORLD
      and (cb2 == CB2_OVERWORLD or cb2 == CB2_OVERWORLD_BASIC)
    local isBattleCb = inBattleBit
      or cb1 == CB1_BATTLE_MAIN
      or cb2 == CB2_INIT_BATTLE
      or cb2 == CB2_INIT_BATTLE_INT
      or cb2 == CB2_HANDLE_START_BATTLE
      or cb2 == CB2_BATTLE_MAIN
    local teachyTvActive = isTeachyTvActive(cb2, savedCb, isBattleCb)
    local oldManTutorialActive = isOldManTutorialActive(isBattleCb)
    local helpActive = isHelpSystemActive()

    if not saveLayout or isTitleOrMenu or questLogPlayback then
      inGame = false
    elseif cb1 == CB1_OVERWORLD or isBattleCb then
      inGame = true
    end

    local liveSave = (saveLayout ~= nil and not questLogPlayback) and saveLayout or nil
    local fieldActive = liveSave ~= nil and inGame
    local inOverworld = fieldActive and isOverworldCb and not isBattleCb and not teachyTvActive and not helpActive
    local tid, sid, badges, bossProgressMask = 0, 0, 0, 0
    local hasPokeballs = nil
    local e4HealingItemCount = nil
    local repelSteps = nil
    local mapGroup, mapNum, posX, posY = 0, 0, 0, 0
    local partyCount = 0
    local partyBin = nil
    local partyVer = 0
    local battle = nil
    local enemyBin = nil
    local battleKey = "none"

    if liveSave then
      local trBin = gReadBytes(liveSave.sb2 + 0x0A, 4)
      if trBin then
        tid = readBinU16(trBin, 0)
        sid = readBinU16(trBin, 2)
      end
      badges = gr8(liveSave.sb1 + 0xFE4) or 0
      local locBin = gReadBytes(liveSave.sb1, 6)
      if locBin then
        posX = readBinS16(locBin, 0)
        posY = readBinS16(locBin, 2)
        mapGroup = string.byte(locBin, 5) or 0
        mapNum = string.byte(locBin, 6) or 0
      end

      local mapKey = mapGroup * 256 + mapNum
      local mapChanged = mapKey ~= lastMapKey
      local inBattleNow = fieldActive and isBattleCb
      local slowDue = overrideReason ~= nil
        or lastEdgeKey == nil
        or mapChanged
        or inBattleNow
        or (inBattleNow ~= lastInBattle)
        or isWallIntervalDue(lastSlowSavePollClock, lastSlowSavePollFrame, frame, 0.25, 30)
      if slowDue then
        lastSlowSavePollFrame = frame
        lastSlowSavePollClock = os.clock()
        bossProgressMask = readBossProgressMask(liveSave)
      else
        bossProgressMask = cachedBossMask
      end
      local e4Active = fieldActive and not inBattleNow and not teachyTvActive and isE4GauntletActive(bossProgressMask)
      local bagBattleConsumables, bagE4Healing = cachedBattleConsumables, cachedE4Healing
      if not teachyTvActive and not oldManTutorialActive then
        -- Refresh Bag every frame during E4 gauntlet or active battle so held-berry equips and consumables stay aligned with party reads.
        if slowDue or e4Active then
          local bagHasBalls
          bagHasBalls, bagBattleConsumables, bagE4Healing = refreshBagMetrics(liveSave)
          hasPokeballs = bagHasBalls
        else
          hasPokeballs = cachedHasPokeballs
        end
        repelSteps = gr16(liveSave.repel)
      end
      lastMapKey = mapKey

      if fieldActive then
        if not teachyTvActive then
          partyCount = gr8(PLAYER_PARTY_COUNT) or 0
          if partyCount > 6 then
            partyCount = 0
          end
          partyBin = gReadBytes(PLAYER_PARTY, PARTY_BUFFER_SIZE)
          partyVer = playerPartyCache.observe(partyBin)
        end
        battle = inspectBattle(liveSave, cb1, cb2, inBattleBit, mapGroup, mapNum, bagBattleConsumables)
        if battle then
          local activeKey = battle.activeSlots and table.concat(battle.activeSlots, ",") or ""
          enemyBin = gReadBytes(ENEMY_PARTY, PARTY_BUFFER_SIZE)
          local eVer = enemyPartyCache.observe(enemyBin)
          battleKey = table.concat({
            tostring(battle.battleInstanceId),
            battle.inLiveLoop and "1" or "0",
            tostring(battle.battleType),
            tostring(battle.outcome),
            tostring(battle.caughtBattlerIdx),
            tostring(battle.trainerId),
            tostring(battle.trainerItemsUsed),
            tostring(battle.playerBagConsumableCount),
            tostring(battle.enemyPartyCount),
            activeKey,
            tostring(eVer),
          }, ":")
        else
          latchedOutcome = 0
          battleOutcomeArmed = false
          if not teachyTvActive and isE4GauntletActive(bossProgressMask) then
            e4HealingItemCount = bagE4Healing
          end
        end
      else
        latchedOutcome = 0
        battleOutcomeArmed = false
      end
    end

    flushPendingEdgePayloads()

    local ballsFlag = hasPokeballs == nil and -1 or (hasPokeballs and 1 or 0)
    local e4Key = e4HealingItemCount == nil and -1 or e4HealingItemCount
    local repelFlag = repelSteps == nil and -1 or (repelSteps > 0 and 1 or 0)
    local edgeChanged = lastEdgeKey == nil
      or lastEdgeKey.hasSave ~= (liveSave ~= nil)
      or lastEdgeKey.fieldActive ~= fieldActive
      or lastEdgeKey.inOverworld ~= inOverworld
      or lastEdgeKey.teachyTvActive ~= teachyTvActive
      or lastEdgeKey.mapGroup ~= mapGroup
      or lastEdgeKey.mapNum ~= mapNum
      or lastEdgeKey.tid ~= tid
      or lastEdgeKey.sid ~= sid
      or lastEdgeKey.badges ~= badges
      or lastEdgeKey.bossProgressMask ~= bossProgressMask
      or lastEdgeKey.ballsFlag ~= ballsFlag
      or lastEdgeKey.e4Key ~= e4Key
      or lastEdgeKey.repelFlag ~= repelFlag
      or lastEdgeKey.partyCount ~= partyCount
      or lastEdgeKey.partyVer ~= partyVer
      or lastEdgeKey.battleKey ~= battleKey
    local heartbeatDue = isWallIntervalDue(lastSnapshotClock, lastSnapshotFrame, frame, 3.0, 900)
    local reason = overrideReason
    if not reason then
      if lastEdgeKey == nil then
        reason = "init"
      elseif edgeChanged then
        reason = "edge"
      elseif heartbeatDue then
        reason = "heartbeat"
      end
    end

    local nowInBattle = battle ~= nil
    local battleJustEnded = lastInBattle and not nowInBattle
    local battleCaptured = battle ~= nil and (battle.outcome % 128) == 7
    if (battleCaptured and not lastBattleCaptured) or (battleJustEnded and lastBattleCaptured) then
      pcDelta.armCaptureFollowUp(frame)
    end
    lastBattleCaptured = battleCaptured

    if liveSave and fieldActive and not teachyTvActive and pcDelta.needsBaseline() then
      sendPcBoxesIfNeeded(liveSave, frame, true)
    end

    if reason then
      local battleJson = "null"
      if battle then
        local activeJson = battle.activeSlots and ("[" .. table.concat(battle.activeSlots, ",") .. "]") or "null"
        battleJson = '{"battleInstanceId":'
          .. tostring(battle.battleInstanceId)
          .. ',"inLiveLoop":'
          .. (battle.inLiveLoop and "true" or "false")
          .. ',"battleType":'
          .. tostring(battle.battleType)
          .. ',"outcome":'
          .. tostring(battle.outcome)
          .. ',"mapGroup":'
          .. tostring(battle.mapGroup)
          .. ',"mapNum":'
          .. tostring(battle.mapNum)
          .. ',"battlersCount":'
          .. tostring(battle.battlersCount)
          .. ',"activeSlots":'
          .. activeJson
          .. ',"caughtBattlerIdx":'
          .. tostring(battle.caughtBattlerIdx)
          .. ',"trainerId":'
          .. (battle.trainerId ~= nil and tostring(battle.trainerId) or "null")
          .. ',"trainerItemsUsed":'
          .. (battle.trainerItemsUsed ~= nil and tostring(battle.trainerItemsUsed) or "null")
          .. ',"playerBagConsumableCount":'
          .. (battle.playerBagConsumableCount ~= nil and tostring(battle.playerBagConsumableCount) or "null")
          .. ',"enemyPartyCount":'
          .. tostring(battle.enemyPartyCount)
          .. ',"enemyPartyB64":'
          .. enemyPartyCache.encodeJson(enemyBin)
          .. "}"
      end

      local trainerJson = liveSave
        and (
          '{"tid":'
          .. tostring(tid)
          .. ',"sid":'
          .. tostring(sid)
          .. ',"badges":'
          .. tostring(badges)
          .. ',"bossProgressMask":'
          .. tostring(bossProgressMask)
          .. "}"
        )
        or "null"
      local locJson = liveSave
        and (
          '{"mapGroup":'
          .. tostring(mapGroup)
          .. ',"mapNum":'
          .. tostring(mapNum)
          .. ',"x":'
          .. tostring(posX)
          .. ',"y":'
          .. tostring(posY)
          .. "}"
        )
        or "null"
      local hasBallsJson = hasPokeballs == nil and "null" or (hasPokeballs and "true" or "false")

      local payload = '{"type":"ram_snapshot","profile":"' .. PROFILE_ID .. '","epoch":'
        .. tostring(getEpoch())
        .. ',"seq":'
        .. tostring(nextSeq())
        .. ',"frame":'
        .. tostring(frame)
        .. ',"reason":"'
        .. reason
        .. '","saveValid":'
        .. (saveLayout and "true" or "false")
        .. ',"fieldActive":'
        .. (fieldActive and "true" or "false")
        .. ',"inOverworld":'
        .. (inOverworld and "true" or "false")
        .. ',"trainer":'
        .. trainerJson
        .. ',"location":'
        .. locJson
        .. ',"hasPokeballs":'
        .. hasBallsJson
        .. ',"e4HealingItemCount":'
        .. (e4HealingItemCount ~= nil and tostring(e4HealingItemCount) or "null")
        .. ',"repelSteps":'
        .. (repelSteps ~= nil and tostring(repelSteps) or "null")
        .. ',"partyCount":'
        .. tostring(partyCount)
        .. ',"partyB64":'
        .. playerPartyCache.encodeJson((liveSave and fieldActive and not teachyTvActive) and partyBin or nil)
        .. ',"battle":'
        .. battleJson
        .. "}"

      local delivered = reason == "heartbeat" and sendJson(payload) or enqueueEdgePayload(payload)
      if delivered or reason ~= "heartbeat" then
        lastEdgeKey = {
          hasSave = liveSave ~= nil,
          fieldActive = fieldActive,
          inOverworld = inOverworld,
          teachyTvActive = teachyTvActive,
          mapGroup = mapGroup,
          mapNum = mapNum,
          tid = tid,
          sid = sid,
          badges = badges,
          bossProgressMask = bossProgressMask,
          ballsFlag = ballsFlag,
          e4Key = e4Key,
          repelFlag = repelFlag,
          partyCount = partyCount,
          partyVer = partyVer,
          battleKey = battleKey,
        }
        lastSnapshotFrame = frame
        lastSnapshotClock = os.clock()
        lastInBattle = nowInBattle
      end
    end

    if liveSave and fieldActive and not teachyTvActive then
      local forcePc = battleJustEnded or overrideReason ~= nil or (edgeChanged and battleCaptured)
      sendPcBoxesIfNeeded(liveSave, frame, forcePc)
    end
  end

  local function resolveSafeWriteContext(actionLabel)
    local action = actionLabel or "editing RAM"
    if not ensureGbaDomains() then
      return nil, false, "GBA RAM domains are not ready yet."
    end
    local saveLayout = validateSaveData()
    if not saveLayout then
      return nil, false, "Load your save in BizHawk before " .. action .. "."
    end
    local cb1 = gr32(MAIN_ADDR) or 0
    local cb2 = gr32(MAIN_ADDR + 4) or 0
    local savedCb = gr32(MAIN_ADDR + 8) or 0
    local inBattleByte = gr8(MAIN_ADDR + 0x439) or 0
    local inBattleBit = math.floor(inBattleByte / 2) % 2 == 1
    local questLogState = gr8(QUEST_LOG_STATE) or 0
    if questLogState == 2 or questLogState == 3 then
      -- Suppress replay SaveBlock1 contents during Quest Log flashback.
      return nil, false, "Finish the Quest Log recap before " .. action .. "."
    end
    local isBattleCb = inBattleBit
      or cb1 == CB1_BATTLE_MAIN
      or cb2 == CB2_BATTLE_MAIN
      or cb2 == CB2_INIT_BATTLE
      or cb2 == CB2_INIT_BATTLE_INT
      or cb2 == CB2_HANDLE_START_BATTLE
    if isTeachyTvActive(cb2, savedCb, isBattleCb) then
      return nil, false, "Finish the Teachy TV tutorial before " .. action .. "."
    end
    if isOldManTutorialActive(isBattleCb) then
      return nil, false, "Finish the catching tutorial before " .. action .. "."
    end
    if isHelpSystemActive() then
      return saveLayout, false, "Close the Help screen before " .. action .. "."
    end
    if isBattleCb then
      return saveLayout, false, "Finish the current battle before " .. action .. "."
    end
    if
      cb2 == CB2_INIT_TITLE
      or cb2 == CB2_TITLE_RUN
      or cb2 == CB2_INIT_MAIN_MENU
      or cb2 == CB2_MAIN_MENU
      or not inGame
    then
      return saveLayout, false, "Enter the overworld before " .. action .. "."
    end
    if cb1 ~= CB1_OVERWORLD or cb2 ~= CB2_OVERWORLD then
      return saveLayout, false, "Close in-game menus, shops, or dialogues before " .. action .. "."
    end
    local controlsLocked = (gr8(LOCK_FIELD_CONTROLS) or 1) ~= 0
    local globalCtxStatus = gr8(SCRIPT_CTX_STATUS) or 0
    local globalCtxMode = gr8(SCRIPT_CTX1_MODE) or 1
    local immCtxMode = gr8(SCRIPT_CTX2_MODE) or 1
    local fadeActive = math.floor((gr8(PALETTE_FADE_ACTIVE) or 0) / 128) % 2 == 1
    local fieldCb = gr32(FIELD_CB) or 0
    local fieldCb2 = gr32(FIELD_CB2) or 0
    local startMenuWin = gr8(START_MENU_WIN_ID) or 0
    local bagOpen = (gr8(BAG_MENU_OPEN) or 0) ~= 0
    if
      controlsLocked
      or globalCtxStatus ~= 2
      or globalCtxMode ~= 0
      or immCtxMode ~= 0
      or fadeActive
      or fieldCb ~= 0
      or fieldCb2 ~= 0
      or startMenuWin ~= 0xFF
      or bagOpen
      or hasActiveTask(BLOCKING_BAG_TASKS)
    then
      return saveLayout, false, "Close in-game menus, shops, or dialogues before " .. action .. "."
    end
    return saveLayout, true, nil
  end

  local function isGen3StoredSlotEmpty(slotBin)
    if #slotBin ~= STORED_MON_SIZE then
      return false
    end
    if slotBin == ALL_ZERO_STORED_MON then
      return true
    end
    local flags = string.byte(slotBin, 0x14) or 0
    return (math.floor(flags / 2) % 2) == 0
      and readBinU32(slotBin, 0x00) == 0
      and readBinU32(slotBin, 0x04) == 0
      and readBinU16(slotBin, 0x1C) == 0
  end

  local function isValidGen3StoredHeader(slotBin)
    if #slotBin < STORED_MON_SIZE then
      return false
    end
    local flags = string.byte(slotBin, 0x14) or 0
    -- Require hasSpecies (bit 1), reject isBadEgg (bit 0) and unknown upper bits (>= 8).
    return flags < 8 and (flags % 2) == 0 and (math.floor(flags / 2) % 2) == 1
  end

  local regions = {
    bag = {
      actionLabel = "editing the Bag",
      size = BAG_BYTE_SIZE,
      read = function(saveLayout)
        local bin = gReadBytes(saveLayout.bag, BAG_BYTE_SIZE)
        local rawHash = gHashRegion(saveLayout.bag, BAG_BYTE_SIZE)
        local hash = rawHash ~= "" and (rawHash .. "_" .. tostring(saveLayout.keyLo)) or nil
        return bin, hash, saveLayout.keyLo
      end,
      validateWrite = function(saveLayout, patches)
        local keyLo = saveLayout.keyLo
        for i = 1, #patches do
          local patch = patches[i]
          local pocketRule = ALLOWED_BAG_POCKETS[patch.offset]
          if not pocketRule or #patch.bytes ~= pocketRule.byteSize then
            return false, "Rejected unsupported Bag pocket offset or size."
          end
          local bytes = patch.bytes
          for pos = 1, #bytes, 4 do
            local itemId = string.byte(bytes, pos) + string.byte(bytes, pos + 1) * 256
            local rawQty = string.byte(bytes, pos + 2) + string.byte(bytes, pos + 3) * 256
            local qty = bxor16(rawQty, keyLo)
            if itemId == 0 then
              -- Allow both vanilla untouched (0, 0) slots and SetBagItemQuantity-cleared (0, 0^keyLo) slots.
              if rawQty ~= 0 and qty ~= 0 then
                return false, "Rejected non-zero quantity on empty Bag slot."
              end
            elseif itemId < 1 or itemId > 374 or qty < 1 or qty > pocketRule.maxQty then
              return false, "Rejected invalid item ID or quantity."
            end
          end
        end
        return true, nil
      end,
      write = function(saveLayout, patches)
        for i = 1, #patches do
          local patch = patches[i]
          if not gWriteBytes(saveLayout.bag + patch.offset, patch.bytes) then
            return false, "Failed writing Bag memory."
          end
        end
        return true, nil
      end,
      postWrite = function(frame)
        pollFrame(frame, "edge")
      end,
    },
    options = {
      actionLabel = "updating Options",
      size = OPTIONS_BYTE_SIZE,
      read = function(saveLayout)
        local bin = gReadBytes(saveLayout.options, OPTIONS_BYTE_SIZE)
        local hash = gHashRegion(saveLayout.options, OPTIONS_BYTE_SIZE)
        return bin, (hash ~= "" and hash or nil), nil
      end,
      validateWrite = function(_, patches, currentBin)
        if #patches ~= 1 or patches[1].offset ~= 0 or #patches[1].bytes ~= OPTIONS_BYTE_SIZE then
          return false, "Rejected malformed Options patch."
        end
        local curVal = string.byte(currentBin, 1) + string.byte(currentBin, 2) * 256
        local newVal = string.byte(patches[1].bytes, 1) + string.byte(patches[1].bytes, 2) * 256
        local diff = bxor16(curVal, newVal)
        if diff ~= 0 and diff ~= BATTLE_STYLE_MASK then
          return false, "Rejected Options write outside Battle Style bit."
        end
        return true, nil
      end,
      write = function(saveLayout, patches)
        if not gWriteBytes(saveLayout.options, patches[1].bytes) then
          return false, "Failed writing Options memory."
        end
        return true, nil
      end,
    },
    repel = {
      actionLabel = "updating Repel",
      size = REPEL_BYTE_SIZE,
      read = function(saveLayout)
        local bin = gReadBytes(saveLayout.repel, REPEL_BYTE_SIZE)
        local hash = gHashRegion(saveLayout.repel, REPEL_BYTE_SIZE)
        return bin, (hash ~= "" and hash or nil), nil
      end,
      validateWrite = function(_, patches)
        if #patches ~= 1 or patches[1].offset ~= 0 or #patches[1].bytes ~= REPEL_BYTE_SIZE then
          return false, "Rejected malformed Repel patch."
        end
        local steps = string.byte(patches[1].bytes, 1) + string.byte(patches[1].bytes, 2) * 256
        if steps > 255 then
          return false, "Rejected out-of-range Repel step count."
        end
        return true, nil
      end,
      write = function(saveLayout, patches)
        if not gWriteBytes(saveLayout.repel, patches[1].bytes) then
          return false, "Failed writing Repel memory."
        end
        return true, nil
      end,
      postWrite = function(frame)
        pollFrame(frame, "edge")
      end,
    },
    trainer = {
      actionLabel = "reading Trainer identity",
      size = TRAINER_BYTE_SIZE,
      read = function(saveLayout)
        local bin = gReadBytes(saveLayout.sb2, TRAINER_BYTE_SIZE)
        local hash = gHashRegion(saveLayout.sb2, TRAINER_BYTE_SIZE)
        return bin, (hash ~= "" and hash or nil), nil
      end,
      validateWrite = function()
        return false, "Trainer identity region is read-only."
      end,
      write = function()
        return false, "Trainer identity region is read-only."
      end,
    },
    party = {
      actionLabel = "editing the Party",
      size = PARTY_BUFFER_SIZE,
      read = function()
        local partyCount = gr8(PLAYER_PARTY_COUNT) or 0
        if partyCount > 6 then
          partyCount = 0
        end
        local bin = gReadBytes(PLAYER_PARTY, PARTY_BUFFER_SIZE)
        local rawHash = gHashRegion(PLAYER_PARTY, PARTY_BUFFER_SIZE)
        local hash = rawHash ~= "" and (rawHash .. "_" .. tostring(partyCount)) or nil
        return bin, hash, partyCount
      end,
      validateWrite = function(_, patches)
        if #patches ~= 1 then
          return false, "Party edits must patch exactly one slot at a time."
        end
        local partyCount = gr8(PLAYER_PARTY_COUNT) or 0
        if partyCount < 1 or partyCount > 6 then
          return false, "Party is empty or unreadable."
        end
        local patch = patches[1]
        if
          #patch.bytes ~= PARTY_MON_SIZE
          or (patch.offset % PARTY_MON_SIZE) ~= 0
          or (patch.offset / PARTY_MON_SIZE) >= partyCount
        then
          return false, "Rejected out-of-bounds or misaligned Party slot patch."
        end
        local bytes = patch.bytes
        if not isValidGen3StoredHeader(bytes) then
          return false, "Rejected invalid Gen III Party Pokemon header flags."
        end
        local status = readBinU32(bytes, 0x50)
        local level = string.byte(bytes, 0x55) or 0
        local hp = readBinU16(bytes, 0x56)
        local maxHp = readBinU16(bytes, 0x58)
        if status >= 0x1000 or level < 1 or level > 100 or maxHp < 1 or maxHp > 999 or hp > maxHp then
          return false, "Rejected invalid Gen III Party Pokemon tail stats."
        end
        return true, nil
      end,
      write = function(_, patches)
        local patch = patches[1]
        if not gWriteBytes(PLAYER_PARTY + patch.offset, patch.bytes) then
          return false, "Failed writing Party memory."
        end
        return true, nil
      end,
      postWrite = function(frame)
        pollFrame(frame, "edge")
      end,
    },
  }

  local function makePcBoxRegion(boxIdx)
    return {
      actionLabel = "editing PC Box " .. tostring(boxIdx + 1),
      size = BOX_SIZE,
      read = function(saveLayout)
        local boxAddr = saveLayout.pc + 4 + boxIdx * BOX_SIZE
        local bin = gReadBytes(boxAddr, BOX_SIZE)
        local hash = gHashRegion(boxAddr, BOX_SIZE)
        return bin, (hash ~= "" and hash or nil), boxIdx
      end,
      validateWrite = function(_, patches, currentBin)
        if #patches ~= 1 then
          return false, "PC box writes must patch exactly one slot at a time."
        end
        local patch = patches[1]
        if
          #patch.bytes ~= STORED_MON_SIZE
          or (patch.offset % STORED_MON_SIZE) ~= 0
          or (patch.offset + STORED_MON_SIZE) > BOX_SIZE
        then
          return false, "Rejected out-of-bounds or misaligned PC box slot patch."
        end
        local curSlot = currentBin:sub(patch.offset + 1, patch.offset + STORED_MON_SIZE)
        local curEmpty = isGen3StoredSlotEmpty(curSlot)
        local newEmpty = isGen3StoredSlotEmpty(patch.bytes)
        if not curEmpty and not newEmpty then
          return false, "Cannot overwrite an occupied PC box slot."
        end
        if not newEmpty and not isValidGen3StoredHeader(patch.bytes) then
          return false, "Rejected invalid Gen III boxed Pokemon header flags."
        end
        return true, nil
      end,
      write = function(saveLayout, patches)
        local patch = patches[1]
        local slotAddr = saveLayout.pc + 4 + boxIdx * BOX_SIZE + patch.offset
        if not gWriteBytes(slotAddr, patch.bytes) then
          return false, "Failed writing PC Box memory."
        end
        return true, nil
      end,
      postWrite = function(frame)
        local liveSave = validateSaveData()
        if liveSave then
          sendPcBoxesIfNeeded(liveSave, frame, true)
        end
      end,
    }
  end

  local pcBoxRegions = {}
  for boxIdx = 0, BOX_COUNT - 1 do
    pcBoxRegions["pc_box_" .. tostring(boxIdx)] = makePcBoxRegion(boxIdx)
  end

  return {
    id = PROFILE_ID,
    errorPrefix = ERROR_PREFIX,
    pollFrame = pollFrame,
    resetState = function()
      lastEdgeKey = nil
      lastSnapshotClock = nil
      lastInBattle = false
      lastBattleCaptured = false
      inGame = false
      latchedOutcome = 0
      battleOutcomeArmed = false
      lastSlowSavePollFrame = -100
      lastSlowSavePollClock = nil
      lastMapKey = nil
      cachedFlagsBin = nil
      cachedBossMask = 0
      cachedBagBin = nil
      cachedBagKeyLo = nil
      cachedHasPokeballs = nil
      cachedBattleConsumables = nil
      cachedE4Healing = nil
      playerPartyCache.reset()
      enemyPartyCache.reset()
      pcDelta.reset()
    end,
    resyncState = function()
      -- Preserve active battle identity and outcome latches across PC/parser resyncs.
      lastEdgeKey = nil
      lastSnapshotClock = nil
      pcDelta.reset()
    end,
    resolveSafeWriteContext = resolveSafeWriteContext,
    resolveRegion = function(name)
      return regions[name] or pcBoxRegions[name]
    end,
    repel = {
      readSteps = function()
        if not ensureGbaDomains() then
          return nil
        end
        local questLogState = gr8(QUEST_LOG_STATE) or 0
        if questLogState == 2 or questLogState == 3 then
          return nil
        end
        local saveLayout = validateSaveData()
        if not saveLayout then
          return nil
        end
        return gr16(saveLayout.repel)
      end,
      writeSteps = function(saveLayout, steps)
        if type(steps) ~= "number" or steps < 0 or steps > 255 or math.floor(steps) ~= steps then
          return false
        end
        local bytes = string.char(steps % 256, math.floor(steps / 256))
        if not gWriteBytes(saveLayout.repel, bytes) then
          return false
        end
        return gr16(saveLayout.repel) == steps
      end,
    },
  }
end
