-- Shared Gen 3 bridge. The build layout and game-specific readers are prepended at launch.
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
  local PC_SIZE = 0x83D0
  local PARTY_BUFFER_SIZE = 600
  local BAG_BYTE_SIZE = 0x2E8
  local OPTIONS_SB2_OFFSET = 0x14
  local OPTIONS_BYTE_SIZE = 2
  local BATTLE_STYLE_MASK = 0x0200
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

  local gbaDomainsReady = false
  local lastSnapshotFrame = -100
  local lastSnapshotClock = nil
  local lastInBattle = false
  local lastBattleCaptured = false
  local inGame = false
  local battleSeq = 0
  local latchedOutcome = 0
  local battleOutcomeArmed = false
  local latchedBattleMapGroup = 0
  local latchedBattleMapNum = 0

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

  local cachedLayout = nil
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
    local encKey = gr32(sb2 + ENC_KEY_SB2_OFFSET)
    if not encKey then return nil end
    local keyLo = encKey % 65536
    if cachedLayout and cachedLayout.sb1 == sb1 and cachedLayout.keyLo == keyLo then
      return cachedLayout
    end
    cachedLayout = {
      sb1 = sb1,
      sb2 = sb2,
      pc = pc,
      bag = sb1 + BAG_BASE_OFFSET,
      options = sb2 + OPTIONS_SB2_OFFSET,
      repel = sb1 + REPEL_SB1_OFFSET,
      keyLo = keyLo,
    }
    return cachedLayout
  end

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
    cachedFlagsBin = flagsBin
    cachedBossMask = decodeBossMask(flagSet)
    return cachedBossMask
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

    local balls = ALLOWED_BAG_POCKETS[BALLS_OFFSET]
    local hasBalls = false
    for off = BALLS_OFFSET, BALLS_OFFSET + balls.byteSize - 4, 4 do
      local itemId = readBinU16(bagBin, off)
      if itemId >= 1 and itemId <= 12 then
        local qty = bxor16(readBinU16(bagBin, off + 2), keyLo)
        if qty >= 1 and qty <= balls.maxQty then
          hasBalls = true
          break
        end
      end
    end

    local items = ALLOWED_BAG_POCKETS[0]
    local battleTotal = 0
    local e4Total = 0
    for off = 0, items.byteSize - 4, 4 do
      local itemId = readBinU16(bagBin, off)
      local isBattle = (itemId >= 13 and itemId <= 45) or (itemId >= 73 and itemId <= 79)
      local isE4 = (itemId >= 13 and itemId <= 38) or itemId == 44 or itemId == 45
      if isBattle or isE4 then
        local qty = bxor16(readBinU16(bagBin, off + 2), keyLo)
        if qty >= 1 and qty <= items.maxQty then
          if isBattle then battleTotal = battleTotal + qty end
          if isE4 then e4Total = e4Total + qty end
        end
      end
    end
    local berries = ALLOWED_BAG_POCKETS[BERRIES_OFFSET]
    for off = BERRIES_OFFSET, BERRIES_OFFSET + berries.byteSize - 4, 4 do
      local itemId = readBinU16(bagBin, off)
      if itemId >= 133 and itemId <= 175 then
        local qty = bxor16(readBinU16(bagBin, off + 2), keyLo)
        if qty >= 1 and qty <= berries.maxQty then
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

  local readMode = createModeReader(gr8, gr16)

  local REPEAT_BALL_ID = string.char(9, 0)
  local encodeCatchContext = host.createCatchContextEncoder()
  local function readCatchContext(battle, save, hasBalls)
    if not battle.inLiveLoop or battle.outcome ~= 0 or battle.battlersCount ~= 2
      or math.floor(battle.battleType / 8) % 2 == 1 then return nil end
    local mon = gReadBytes(CATCH_LAYOUT.enemy, 0x50)
    local mapType = CATCH_LAYOUT.mapType and gr8(CATCH_LAYOUT.mapType)
    local extra = ',"battler":1,"keyLo":' .. save.keyLo .. ',"mapType":' .. (mapType or "null")
    if math.floor(battle.battleType / 128) % 2 == 1 then
      local ptr = gr32(BATTLE_STRUCT_PTR)
      if not isEwramPtr(ptr, 0x7D) then return nil end
      return encodeCatchContext(mon, nil, nil, nil, gr8(CATCH_LAYOUT.safariBalls), gr8(ptr + 0x7C), extra)
    end
    if not hasBalls or not cachedBagBin then return nil end
    local balls = cachedBagBin:sub(BALLS_OFFSET + 1, BALLS_OFFSET + ALLOWED_BAG_POCKETS[BALLS_OFFSET].byteSize)
    if not balls:find(REPEAT_BALL_ID, 1, true) then
      return encodeCatchContext(mon, balls, nil, gr8(CATCH_LAYOUT.turns), nil, nil, extra)
    end
    -- Gen III checks owned and all three seen copies using the National Dex index.
    local owned, seen = gReadBytes(save.sb2 + 0x28, 49), gReadBytes(save.sb2 + 0x5C, 49)
    local seen1, seen2 = gReadBytes(save.sb1 + CATCH_LAYOUT.seen1, 49), gReadBytes(save.sb1 + CATCH_LAYOUT.seen2, 49)
    local dex = owned and seen and seen1 and seen2 and (owned .. seen .. seen1 .. seen2)
    return encodeCatchContext(mon, balls, dex, gr8(CATCH_LAYOUT.turns), nil, nil, extra)
  end

  local function inspectBattle(cb1, cb2, inBattleBit, battleType, mapGroup, mapNum, battleConsumableCount)
    if not inBattleBit or not isEwramPtr(gr32(BATTLE_STRUCT_PTR), 0x100) then
      return nil
    end

    local outcome = gr8(BATTLE_OUTCOME) or 0
    local battlersCount = gr8(BATTLERS_COUNT) or 0
    local inLiveLoop = cb1 == CB1_BATTLE_MAIN
      and cb2 == CB2_BATTLE_MAIN
      and battlersCount >= 2
      and battlersCount <= 4

    if not lastInBattle then
      battleSeq = battleSeq + 1
      latchedOutcome = 0
      latchedBattleMapGroup = mapGroup
      latchedBattleMapNum = mapNum
      -- On normal battle entry (inLiveLoop == false), gBattleOutcome still retains the previous
      -- battle's result until BattleMainCB2 clears it to 0.
      battleOutcomeArmed = inLiveLoop
    elseif latchedOutcome ~= 0 and outcome == 0 and inLiveLoop then
      battleSeq = battleSeq + 1
      latchedOutcome = 0
      latchedBattleMapGroup = mapGroup
      latchedBattleMapNum = mapNum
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
      activeSlots = gReadBytes(BATTLER_PARTY_INDEXES, 8)
    end

    local isTrainerBattle = math.floor(battleType / 8) % 2 == 1
    local trainerId = nil
    local trainerId2 = nil
    local trainerItemsUsed = nil
    if isTrainerBattle then
      local rawTid = gr16(TRAINER_OPPONENT_A) or 0
      if rawTid > 0 and rawTid < 1000 then
        trainerId = rawTid
      end
      if TRAINER_OPPONENT_B and math.floor(battleType / 0x8000) % 2 == 1 then
        local rawTid2 = gr16(TRAINER_OPPONENT_B) or 0
        if rawTid2 > 0 and rawTid2 < 1000 then
          trainerId2 = rawTid2
        end
      end
      local resPtr = gr32(BATTLE_RESOURCES_PTR)
      if isEwramPtr(resPtr, 0x20) then
        local histPtr = gr32(resPtr + 0x18)
        if isEwramPtr(histPtr, HISTORY_ITEMS_OFFSET + 12) then
          local items = gReadBytes(histPtr + HISTORY_ITEMS_OFFSET, 9)
          local itemsNo = items and string.byte(items, 9)
          if itemsNo ~= nil and itemsNo <= 4 then
            local rem = 0
            for i = 0, 3 do
              if readBinU16(items, i * 2) ~= 0 then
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
      mapGroup = LATCH_BATTLE_MAP and latchedBattleMapGroup or mapGroup,
      mapNum = LATCH_BATTLE_MAP and latchedBattleMapNum or mapNum,
      battlersCount = battlersCount,
      activeSlots = activeSlots,
      caughtBattlerIdx = caughtBattlerIdx,
      trainerId = trainerId,
      trainerId2 = trainerId2,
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

  local function sameBattle(a, b)
    if not a or not b then return a == b end
    return a.battleInstanceId == b.battleInstanceId
      and a.inLiveLoop == b.inLiveLoop
      and a.battleType == b.battleType
      and a.outcome == b.outcome
      and a.caughtBattlerIdx == b.caughtBattlerIdx
      and a.trainerId == b.trainerId
      and a.trainerId2 == b.trainerId2
      and a.trainerItemsUsed == b.trainerItemsUsed
      and a.playerBagConsumableCount == b.playerBagConsumableCount
      and a.catchContext == b.catchContext
      and a.enemyPartyCount == b.enemyPartyCount
      and a.enemyVersion == b.enemyVersion
      and a.activeSlots == b.activeSlots
  end

  local function pollFrame(frame, overrideReason)
    if not ensureGbaDomains() then
      return
    end

    local mainCbs = gReadBytes(MAIN_ADDR, 12)
    local cb1 = mainCbs and readBinU32(mainCbs, 0) or 0
    local cb2 = mainCbs and readBinU32(mainCbs, 4) or 0
    local savedCb = mainCbs and readBinU32(mainCbs, 8) or 0
    if isMovingSaveBlocks and isMovingSaveBlocks(cb2) then return end
    local saveLayout = validateSaveData()
    local inBattleByte = gr8(MAIN_ADDR + 0x439) or 0
    local inBattleBit = math.floor(inBattleByte / 2) % 2 == 1
    local isTitleOrMenu = cb2 == CB2_INIT_TITLE
      or cb2 == CB2_TITLE_RUN
      or cb2 == CB2_INIT_MAIN_MENU
      or cb2 == CB2_MAIN_MENU
    local isOverworldCb = cb1 == CB1_OVERWORLD
      and (cb2 == CB2_OVERWORLD or cb2 == CB2_OVERWORLD_BASIC)
    local isBattleCb = isBattleCallback(cb1, cb2, inBattleBit)
    local battleType = isBattleCb and gr32(BATTLE_TYPE_FLAGS) or 0
    local mode = readMode(saveLayout, cb2, isBattleCb and savedCb or 0, battleType)
    local hideParty = mode and mode.hideParty
    local hideBag = hideParty or (mode and mode.hideBag)
    local liveSave = saveLayout
    if mode and mode.hideSave then liveSave = nil end

    if not liveSave or isTitleOrMenu then
      inGame = false
    elseif cb1 == CB1_OVERWORLD or isBattleCb then
      inGame = true
    end

    local fieldActive = liveSave ~= nil and inGame
    local inOverworld = fieldActive and isOverworldCb and not isBattleCb and (not mode or mode.overworld == true)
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

    if liveSave then
      local trBin = gReadBytes(liveSave.sb2 + 0x0A, 4)
      if trBin then
        tid = readBinU16(trBin, 0)
        sid = readBinU16(trBin, 2)
      end
      badges = readBadges(liveSave.sb1, gr8, gr16)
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
      local e4Active = fieldActive and not inBattleNow and not hideParty and isE4GauntletActive(bossProgressMask)
      local bagBattleConsumables, bagE4Healing
      if not hideBag then
        if slowDue or e4Active then
          local bagHasBalls
          bagHasBalls, bagBattleConsumables, bagE4Healing = refreshBagMetrics(liveSave)
          hasPokeballs = bagHasBalls
        else
          hasPokeballs = cachedHasPokeballs
          bagBattleConsumables, bagE4Healing = cachedBattleConsumables, cachedE4Healing
        end
        repelSteps = gr16(liveSave.repel)
      end
      lastMapKey = mapKey

      if fieldActive then
        if not hideParty then
          partyCount = gr8(PLAYER_PARTY_COUNT) or 0
          if partyCount > 6 then
            partyCount = 0
          end
          partyBin = gReadBytes(PLAYER_PARTY, PARTY_BUFFER_SIZE)
          partyVer = playerPartyCache.observe(partyBin)
        end
        battle = inspectBattle(cb1, cb2, inBattleBit, battleType, mapGroup, mapNum, bagBattleConsumables)
        if battle then
          enemyBin = gReadBytes(ENEMY_PARTY, PARTY_BUFFER_SIZE)
          battle.enemyVersion = enemyPartyCache.observe(enemyBin)
          battle.catchContext = not hideBag and readCatchContext(battle, liveSave, hasPokeballs) or nil
        else
          latchedOutcome = 0
          battleOutcomeArmed = false
          if not hideBag and isE4GauntletActive(bossProgressMask) then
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
      or lastEdgeKey.mode ~= mode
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
      or not sameBattle(lastEdgeKey.battle, battle)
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

    if liveSave and fieldActive and not hideParty and pcDelta.needsBaseline() then
      sendPcBoxesIfNeeded(liveSave, frame, true)
    end

    if reason then
      local battleJson = "null"
      if battle then
        local activeJson = "null"
        if battle.activeSlots then
          local slots = battle.activeSlots
          activeJson = string.format("[%d,%d,%d,%d]", readBinU16(slots, 0), readBinU16(slots, 2),
            readBinU16(slots, 4), readBinU16(slots, 6))
        end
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
          .. (TRAINER_OPPONENT_B and (',"trainerId2":' .. (battle.trainerId2 or "null")) or "")
          .. ',"trainerItemsUsed":'
          .. (battle.trainerItemsUsed ~= nil and tostring(battle.trainerItemsUsed) or "null")
          .. ',"playerBagConsumableCount":'
          .. (battle.playerBagConsumableCount ~= nil and tostring(battle.playerBagConsumableCount) or "null")
          .. (battle.catchContext or "")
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
        .. playerPartyCache.encodeJson((liveSave and fieldActive and not hideParty) and partyBin or nil)
        .. ',"battle":'
        .. battleJson
        .. "}"

      local delivered = reason == "heartbeat" and sendJson(payload) or enqueueEdgePayload(payload)
      if delivered or reason ~= "heartbeat" then
        lastEdgeKey = {
          hasSave = liveSave ~= nil,
          fieldActive = fieldActive,
          inOverworld = inOverworld,
          mode = mode,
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
          battle = battle,
        }
        lastSnapshotFrame = frame
        lastSnapshotClock = os.clock()
        lastInBattle = nowInBattle
      end
    end

    if liveSave and fieldActive and not hideParty then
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
    local inBattleByte = gr8(MAIN_ADDR + 0x439) or 0
    local inBattleBit = math.floor(inBattleByte / 2) % 2 == 1
    local isBattleCb = isBattleCallback(cb1, cb2, inBattleBit)
    local savedCb = isBattleCb and gr32(MAIN_ADDR + 8) or 0
    local battleType = isBattleCb and gr32(BATTLE_TYPE_FLAGS) or 0
    local mode = readMode(saveLayout, cb2, savedCb, battleType)
    if mode then
      return mode.allowRead and saveLayout or nil, false, mode.reason .. " before " .. action .. "."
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
    if
      controlsLocked
      or globalCtxStatus ~= 2
      or globalCtxMode ~= 0
      or immCtxMode ~= 0
      or fadeActive
      or fieldCb ~= 0
      or fieldCb2 ~= 0
      or isMenuOpen(gr8)
      or startMenuWin ~= 0xFF
      or hasActiveTask(BLOCKING_BAG_TASKS)
    then
      return saveLayout, false, "Close in-game menus, shops, or dialogues before " .. action .. "."
    end
    saveLayout.epoch = host.getEpoch()
    saveLayout.repelHash = gHashRegion(saveLayout.repel, REPEL_BYTE_SIZE)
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
              if rawQty ~= 0 and qty ~= 0 then
                return false, "Rejected non-zero quantity on empty Bag slot."
              end
            elseif itemId < 1 or itemId > MAX_ITEM_ID or qty < 1 or qty > pocketRule.maxQty then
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
      latchedBattleMapGroup = 0
      latchedBattleMapNum = 0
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
        local mode = readMode(nil, 0, 0, 0)
        if mode and (mode.hideBag or mode.hideSave) then
          return nil
        end
        local saveLayout = validateSaveData()
        if not saveLayout then
          return nil
        end
        return gr16(saveLayout.repel)
      end,
      writeSteps = function(saveLayout, steps)
        if
          type(steps) ~= "number"
          or steps < 0
          or steps > 255
          or math.floor(steps) ~= steps
          or saveLayout.epoch ~= host.getEpoch()
          or not saveLayout.repelHash
          or saveLayout.repelHash == ""
          or gHashRegion(saveLayout.repel, REPEL_BYTE_SIZE) ~= saveLayout.repelHash
        then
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
