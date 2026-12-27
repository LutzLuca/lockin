-- Build-specific pointers and callbacks are prepended at launch.
return function(host)
  local readBinU16 = host.readBinU16
  local readBinU32 = host.readBinU32
  local readBinS32 = host.readBinS32
  local isWallIntervalDue = host.isWallIntervalDue
  local createCachedPartyBuffer = host.createCachedPartyBuffer
  local createPcDeltaTracker = host.createPcDeltaTracker
  local sendJson = host.sendJson
  local flushPendingEdgePayloads = host.flushPendingEdgePayloads
  local enqueueEdgePayload = host.enqueueEdgePayload
  local getEpoch = host.getEpoch
  local nextSeq = host.nextSeq

  local RAM_START = 0x02000000
  local RAM_END = 0x02400000
  local SAVE_BODY_SIZE = 0x20000
  local BATTLE_TMPL_3 = hgss and 12 or 0x00000010
  local PARTY_PAGE_SIZE = 0x598
  local PARTY_STRUCT_SIZE = 0x590
  local BAG_BYTE_SIZE = hgss and 0x79C or 0x770
  -- SAVE_TABLE_ENTRY_ENCOUNTERS (page 25): SpecialEncounter struct (0x154) + 8-byte SaveTableEntry_BodySize overhead = 0x15C;
  -- SpecialEncounter.repelSteps (u8) sits at offset +0x14F.
  local ENCOUNTERS_PAGE_ID = 25
  local ENCOUNTERS_PAGE_SIZE = 0x15C
  local ENCOUNTERS_STRUCT_SIZE = 0x154
  local REPEL_ENCOUNTERS_OFFSET = 0x14F
  local TRAINER_BYTE_SIZE = 28
  local FULL_SAVE_REQUIRED_OFFSET = 0x0C
  local STORED_MON_SIZE = 136
  local PARTY_MON_SIZE = 236
  local BAG_MEDICINE_OFFSET = hgss and 0x520 or 0x51C
  local BAG_MEDICINE_SLOTS = 40
  local BAG_BERRIES_OFFSET = hgss and 0x5C0 or 0x5BC
  local BAG_BERRIES_SLOTS = 64
  local BAG_POKEBALLS_OFFSET = hgss and 0x6C0 or 0x6BC
  local BAG_POKEBALLS_SLOTS = hgss and 24 or 15
  local BAG_BATTLE_ITEMS_OFFSET = hgss and 0x720 or 0x6F8
  local BAG_BATTLE_ITEMS_SLOTS = 30
  local AI_TRAINER_ITEMS_OFFSET = 0x39C
  local AI_TRAINER_ITEM_COUNTS_OFFSET = 0x3CD
  local BOX_SIZE = 4080
  local BOX_COUNT = 18
  local BOX_NAMES_OFFSET = hgss and 0x12008 or 0x11EE4
  local BOX_NAMES_SIZE = 18 * 40

  local ALLOWED_BAG_POCKETS = {
    [0x000] = { byteSize = 165 * 4, maxQty = 999 }, -- Items
    [0x35C] = { byteSize = 100 * 4, maxQty = 99 }, -- TMs & HMs
    [0x51C] = { byteSize = 40 * 4, maxQty = 999 }, -- Medicine
    [0x5BC] = { byteSize = 64 * 4, maxQty = 999 }, -- Berries
    [0x6BC] = { byteSize = 15 * 4, maxQty = 999 }, -- Poké Balls
    [0x6F8] = { byteSize = 30 * 4, maxQty = 999 }, -- Battle Items
  }

  local domainReady = false
  local lastSnapshotFrame = -100
  local lastSnapshotClock = nil
  local lastInBattle = false
  local lastBattleCaptured = false
  local latchedBattleDto = nil
  local latchedBattleLiveResult = nil
  local latchedCaughtBattler = 0

  local cachedSaveAddr = nil
  local cachedPageBin = nil
  local cachedSaveLayout = nil
  local lastLayoutVerifyFrame = -100
  local lastSlowSavePollFrame = -100
  local lastSlowSavePollClock = nil
  local cachedVfBin = nil
  local cachedBossMask = 0
  local cachedSaveBagAddr = nil
  local cachedSaveBagSlice = nil
  local cachedSaveHasPokeballs = false
  local cachedSaveE4Healing = nil
  local cachedBattleBagAddr = nil
  local cachedBattleBagSlice = nil
  local cachedBattleConsumables = nil
  local lastMapHeaderId = nil
  local lastEdgeKey = nil

  local savePartyCache = createCachedPartyBuffer()
  local battlePlayerPartyCache = createCachedPartyBuffer()
  local battleEnemyPartyCache = createCachedPartyBuffer()
  local battleEnemy2PartyCache = createCachedPartyBuffer()

  local function ensureMainRam()
    if domainReady then
      return true
    end
    local ok, res = pcall(function()
      return memory.usememorydomain("Main RAM")
    end)
    if ok and res == true then
      domainReady = true
      return true
    end
    return false
  end

  local function isRamPtr(addr, size)
    local extent = size or 4
    return addr ~= nil and addr >= RAM_START and (addr % 4) == 0 and (addr + extent) <= RAM_END
  end

  local function isRamRange(addr, len)
    return addr ~= nil and len ~= nil and len >= 0 and addr >= RAM_START and (addr + len) <= RAM_END
  end

  local function r32(busAddr)
    if not isRamPtr(busAddr, 4) then
      return nil
    end
    return memory.read_u32_le(busAddr - RAM_START)
  end

  local function r16(busAddr)
    if not isRamRange(busAddr, 2) then
      return nil
    end
    return memory.read_u16_le(busAddr - RAM_START)
  end

  local function r8(busAddr)
    if not isRamRange(busAddr, 1) then
      return nil
    end
    return memory.read_u8(busAddr - RAM_START)
  end

  local function readBytes(busAddr, len)
    if not isRamRange(busAddr, len) then
      return nil
    end
    local ok, bin = pcall(memory.read_bytes_as_binary_string, busAddr - RAM_START, len)
    if ok and type(bin) == "string" and #bin == len then
      return bin
    end
    return nil
  end

  local function writeBytes(busAddr, bin)
    if type(bin) ~= "string" or not isRamRange(busAddr, #bin) then
      return false
    end
    local base = busAddr - RAM_START
    for i = 1, #bin do
      memory.write_u8(base + i - 1, string.byte(bin, i))
    end
    return true
  end

  local function hashRegion(busAddr, len)
    if not isRamRange(busAddr, len) then
      return ""
    end
    local ok, h = pcall(memory.hash_region, busAddr - RAM_START, len)
    if ok and type(h) == "string" then
      return h
    end
    return ""
  end

  local function invalidateSaveLayoutCache()
    cachedSaveAddr = nil
    cachedPageBin = nil
    cachedSaveLayout = nil
    lastLayoutVerifyFrame = -100
  end

  local function validateSaveData(saveAddr, useCache, frame, forceVerify)
    if hgss then
      if not isRamPtr(saveAddr, 0x2330C) then return nil end
      local pages = readBytes(saveAddr + 0x23014, 42 * 16)
      if not pages then return nil end
      if cachedSaveAddr ~= saveAddr or cachedPageBin ~= pages then
        cachedSaveLayout = hgss.layout(host, saveAddr, pages)
        cachedSaveAddr, cachedPageBin = saveAddr, pages
      end
      return cachedSaveLayout
    end
    if not isRamPtr(saveAddr, 0x20300) then
      if useCache then
        invalidateSaveLayoutCache()
      end
      return nil
    end
    if
      useCache
      and not forceVerify
      and saveAddr == cachedSaveAddr
      and cachedSaveLayout ~= nil
      and frame ~= nil
      and frame >= lastLayoutVerifyFrame
      and (frame - lastLayoutVerifyFrame) < 60
    then
      return cachedSaveLayout
    end
    local pages = saveAddr + 0x20024
    local pageBin = readBytes(pages, 38 * 16)
    if not pageBin then
      if useCache then
        invalidateSaveLayoutCache()
      end
      return nil
    end
    if useCache and saveAddr == cachedSaveAddr and pageBin == cachedPageBin and cachedSaveLayout ~= nil then
      lastLayoutVerifyFrame = frame or lastLayoutVerifyFrame
      return cachedSaveLayout
    end
    if
      readBinU32(pageBin, 0) ~= 0
      or readBinU32(pageBin, 4) ~= 0x64
      or readBinU32(pageBin, 16) ~= 1
      or readBinU32(pageBin, 32) ~= 2
    then
      if useCache then
        invalidateSaveLayoutCache()
      end
      return nil
    end
    local p1Size = readBinU32(pageBin, 1 * 16 + 4)
    local p1Off = readBinU32(pageBin, 1 * 16 + 8)
    local p2Size = readBinU32(pageBin, 2 * 16 + 4)
    local p2Off = readBinU32(pageBin, 2 * 16 + 8)
    local p3Size = readBinU32(pageBin, 3 * 16 + 4)
    local p3Off = readBinU32(pageBin, 3 * 16 + 8)
    local p4Id = readBinU32(pageBin, 4 * 16)
    local p4Size = readBinU32(pageBin, 4 * 16 + 4)
    local p4Off = readBinU32(pageBin, 4 * 16 + 8)
    local p6Size = readBinU32(pageBin, 6 * 16 + 4)
    local p6Off = readBinU32(pageBin, 6 * 16 + 8)
    local p20Size = readBinU32(pageBin, 20 * 16 + 4)
    local p20Off = readBinU32(pageBin, 20 * 16 + 8)
    local p25Id = readBinU32(pageBin, ENCOUNTERS_PAGE_ID * 16)
    local p25Size = readBinU32(pageBin, ENCOUNTERS_PAGE_ID * 16 + 4)
    local p25Off = readBinU32(pageBin, ENCOUNTERS_PAGE_ID * 16 + 8)
    local p37Size = readBinU32(pageBin, 37 * 16 + 4)
    local p37Off = readBinU32(pageBin, 37 * 16 + 8)
    local p37Block = readBinU16(pageBin, 37 * 16 + 14)

    if
      p1Size < 0x2C
      or p2Size ~= PARTY_PAGE_SIZE
      or p3Size < BAG_BYTE_SIZE
      or p4Id ~= 4
      or p4Size < 0x3AC
      or p6Size ~= 0xA8
      or p20Size ~= 0x1C4
      or p25Id ~= ENCOUNTERS_PAGE_ID
      or p25Size ~= ENCOUNTERS_PAGE_SIZE
      or p37Size ~= 0x121D0
      or p37Block ~= 1
    then
      return nil
    end
    if
      (p1Off + p1Size) > SAVE_BODY_SIZE
      or (p2Off + p2Size) > SAVE_BODY_SIZE
      or (p3Off + p3Size) > SAVE_BODY_SIZE
      or (p4Off + p4Size) > SAVE_BODY_SIZE
      or (p6Off + p6Size) > SAVE_BODY_SIZE
      or (p20Off + p20Size) > SAVE_BODY_SIZE
      or (p25Off + p25Size) > SAVE_BODY_SIZE
      or (p37Off + p37Size) > SAVE_BODY_SIZE
    then
      return nil
    end

    local optionsAddr = saveAddr + 0x14 + p1Off
    local partyAddr = saveAddr + 0x14 + p2Off
    local bagAddr = saveAddr + 0x14 + p3Off
    local varsFlagsAddr = saveAddr + 0x14 + p4Off
    local locAddr = saveAddr + 0x14 + p6Off
    local recordsAddr = saveAddr + 0x14 + p20Off
    local encountersAddr = saveAddr + 0x14 + p25Off
    local pcAddr = saveAddr + 0x14 + p37Off
    if
      not isRamPtr(optionsAddr, 0x2C)
      or not isRamPtr(partyAddr, PARTY_STRUCT_SIZE)
      or not isRamPtr(bagAddr, BAG_BYTE_SIZE)
      or not isRamPtr(varsFlagsAddr, 0x3AC)
      or not isRamPtr(locAddr, 0xA8)
      or not isRamPtr(recordsAddr, 0x1C4)
      or not isRamPtr(encountersAddr, ENCOUNTERS_STRUCT_SIZE)
      or not isRamPtr(pcAddr, 0x121D0)
    then
      return nil
    end

    local layout = {
      save = saveAddr,
      options = optionsAddr,
      party = partyAddr,
      bag = bagAddr,
      varsFlags = varsFlagsAddr,
      loc = locAddr,
      records = recordsAddr,
      encounters = encountersAddr,
      repel = encountersAddr + REPEL_ENCOUNTERS_OFFSET,
      pc = pcAddr,
    }
    if useCache then
      cachedSaveAddr = saveAddr
      cachedPageBin = pageBin
      cachedSaveLayout = layout
      lastLayoutVerifyFrame = frame or 0
    end
    return layout
  end

  -- Verified against pret/pokeplatinum generated/vars_flags.txt:
  -- VarsFlags = u16 vars[0x120] (0x000..0x23F) + u8 flags[0x16C] (0x240..0x3AB), total 0x3AC bytes.
  local function readBossProgressMask(vf)
    local vfBin = readBytes(vf, hgss and 0x44C or 0x3AC)
    if not vfBin then
      return 0
    end
    if vfBin == cachedVfBin and cachedBossMask ~= nil then
      return cachedBossMask
    end
    local function varGe(byteOff, minVal)
      return readBinU16(vfBin, byteOff) >= minVal
    end
    local function flagSet(byteOff, bit)
      local b = string.byte(vfBin, byteOff + 1) or 0
      return (math.floor(b / (2 ^ bit)) % 2) == 1
    end
    if hgss then
      cachedBossMask = hgss.bossMask(varGe, flagSet)
      cachedVfBin = vfBin
      return cachedBossMask
    end
    -- FLAG_GAME_COMPLETED (0x964 -> 0x240 + 0x12C = 0x36C bit 4) persists after Hall of Fame;
    -- per-member E4 flags clear on League lobby re-entry for pre-clear wipe resets.
    local gameClear = flagSet(0x36C, 4)
    local mask = 0
    if varGe(0x110, 1) then mask = mask + 1 end                   -- bit 0: Rival Route 203 (0x4088)
    if varGe(0x112, 2) then mask = mask + 2 end                   -- bit 1: Mars Windworks (0x4089)
    if flagSet(0x250, 1) then mask = mask + 4 end                 -- bit 2: Jupiter Eterna (0x081)
    if varGe(0xF6, 2) then mask = mask + 8 end                    -- bit 3: Rival Hearthome Gate (0x407B)
    if varGe(0xF8, 2) then mask = mask + 16 end                   -- bit 4: Rival Pastoria (0x407C)
    if varGe(0xE8, 1) then mask = mask + 32 end                   -- bit 5: Cyrus Celestic (0x4074)
    if varGe(0xF0, 1) then mask = mask + 64 end                   -- bit 6: Rival Canalave (0x4078)
    if flagSet(0x267, 6) then mask = mask + 128 end               -- bit 7: Saturn Valor Cavern (0x13E)
    if flagSet(0x257, 2) then mask = mask + 256 end               -- bit 8: Mars Lake Verity (0x0BA)
    if varGe(0x1AC, 1) then mask = mask + 512 end                 -- bit 9: Cyrus Galactic HQ (0x40D6)
    if flagSet(0x255, 5) then mask = mask + 1024 end              -- bit 10: Saturn Galactic HQ (0x0AD)
    if varGe(0x130, 2) then mask = mask + 2048 end                -- bit 11: Mars & Jupiter Spear Pillar (0x4098)
    if varGe(0xAA, 10) then mask = mask + 4096 end                -- bit 12: Cyrus Distortion World (0x4055)
    if varGe(0x1DE, 1) then mask = mask + 8192 end                -- bit 13: Rival Pokemon League (0x40EF)
    if gameClear or flagSet(0x256, 0) then mask = mask + 16384 end  -- bit 14: Aaron (0x0B0)
    if gameClear or flagSet(0x256, 1) then mask = mask + 32768 end  -- bit 15: Bertha (0x0B1)
    if gameClear or flagSet(0x256, 2) then mask = mask + 65536 end  -- bit 16: Flint (0x0B2)
    if gameClear or flagSet(0x256, 3) then mask = mask + 131072 end -- bit 17: Lucian (0x0B3)
    if gameClear or flagSet(0x256, 4) then mask = mask + 262144 end -- bit 18: Cynthia (0x0B4)
    cachedVfBin = vfBin
    cachedBossMask = mask
    return mask
  end

  local BAG_TAIL_SLICE_SIZE = BAG_BYTE_SIZE - BAG_MEDICINE_OFFSET

  local function readSaveBagMetrics(bagAddr)
    local slice = readBytes(bagAddr + BAG_MEDICINE_OFFSET, BAG_TAIL_SLICE_SIZE)
    if not slice then
      return nil, nil
    end
    if bagAddr == cachedSaveBagAddr and slice == cachedSaveBagSlice then
      return cachedSaveHasPokeballs, cachedSaveE4Healing
    end

    local hasBalls = false
    local ballsBase = BAG_POKEBALLS_OFFSET - BAG_MEDICINE_OFFSET
    for i = 0, BAG_POKEBALLS_SLOTS - 1 do
      local off = ballsBase + i * 4
      local itemId = readBinU16(slice, off)
      if (itemId >= 1 and itemId <= 16) or (hgss and itemId >= 492 and itemId <= 498) then
        local qty = readBinU16(slice, off + 2)
        if qty >= 1 and qty <= 999 then
          hasBalls = true
          break
        end
      end
    end

    -- Out-of-battle healing/status/PP medicine (17..44, 54 Old Gateau) and healing berries (149..163).
    local e4Total = 0
    for i = 0, BAG_MEDICINE_SLOTS - 1 do
      local off = i * 4
      local itemId = readBinU16(slice, off)
      if (itemId >= 17 and itemId <= 44) or itemId == 54 then
        local qty = readBinU16(slice, off + 2)
        if qty >= 1 and qty <= 999 then
          e4Total = e4Total + qty
        end
      end
    end
    local berriesBase = BAG_BERRIES_OFFSET - BAG_MEDICINE_OFFSET
    for i = 0, BAG_BERRIES_SLOTS - 1 do
      local off = berriesBase + i * 4
      local itemId = readBinU16(slice, off)
      if itemId >= 149 and itemId <= 163 then
        local qty = readBinU16(slice, off + 2)
        if qty >= 1 and qty <= 999 then
          e4Total = e4Total + qty
        end
      end
    end

    cachedSaveBagAddr = bagAddr
    cachedSaveBagSlice = slice
    cachedSaveHasPokeballs = hasBalls
    cachedSaveE4Healing = e4Total
    return hasBalls, e4Total
  end

  local function readBagPocketTotalFromSlice(slice, baseOff, slots)
    local total = 0
    for i = 0, slots - 1 do
      local off = baseOff + i * 4
      local itemId = readBinU16(slice, off)
      local qty = readBinU16(slice, off + 2)
      if itemId >= 1 and itemId <= 512 and qty >= 1 and qty <= 999 then
        total = total + qty
      end
    end
    return total
  end

  local function readBagBattleConsumableCount(bagAddr)
    if not isRamPtr(bagAddr, BAG_BYTE_SIZE) then
      return nil
    end
    local slice = readBytes(bagAddr + BAG_MEDICINE_OFFSET, BAG_TAIL_SLICE_SIZE)
    if not slice then
      return nil
    end
    if bagAddr == cachedBattleBagAddr and slice == cachedBattleBagSlice then
      return cachedBattleConsumables
    end
    local total = readBagPocketTotalFromSlice(slice, 0, BAG_MEDICINE_SLOTS)
      + readBagPocketTotalFromSlice(slice, BAG_BERRIES_OFFSET - BAG_MEDICINE_OFFSET, BAG_BERRIES_SLOTS)
      + readBagPocketTotalFromSlice(slice, BAG_BATTLE_ITEMS_OFFSET - BAG_MEDICINE_OFFSET, BAG_BATTLE_ITEMS_SLOTS)
    cachedBattleBagAddr = bagAddr
    cachedBattleBagSlice = slice
    cachedBattleConsumables = total
    return total
  end

  local function isE4GauntletActive(bossProgressMask)
    if hgss then return bossProgressMask % 2 == 1 and math.floor(bossProgressMask / 16) % 2 == 0 end
    return math.floor(bossProgressMask / 16384) % 2 == 1
      and math.floor(bossProgressMask / 262144) % 2 == 0
  end

  local REPEAT_BALL_ID = string.char(9, 0)
  local encodeCatchContext = host.createCatchContextEncoder()
  local function readCatchContext(system, ctx, battleType)
    if not isRamPtr(ctx, 0x3120) or battleType % 2 == 1 then return nil end
    -- BattleContext.battleMons starts at +0x2D40, stride 0xC0. Only one living foe is targetable.
    local battler = 1
    local enemy = ctx + 0x2D40 + 0xC0
    if math.floor(battleType / 2) % 2 == 1 then
      local right = enemy + 2 * 0xC0
      if r32(right + 0x4C) > 0 then
        if r32(enemy + 0x4C) > 0 then return nil end
        battler, enemy = 3, right
      end
    end
    local mon = readBytes(enemy, 0x7C)
    local extra = ',"battler":' .. battler .. ',"time":' .. (r32(system + 0x2410) or "null")
      .. ',"terrain":' .. (r32(system + 0x2400) or "null")
    if hgss then
      extra = extra .. ',"fishing":' .. tostring(math.floor(r8(system + 0x2478) / 8) % 2 == 1)
    end
    if hgss and math.floor(battleType / 4096) % 2 == 1 then
      return encodeCatchContext(mon, nil, nil, nil, r32(system + 0x2414), nil, extra)
    end
    if math.floor(battleType / 32) % 2 == 1 then
      return encodeCatchContext(mon, nil, nil, nil, r32(system + 0x2414), r8(ctx + 0x311C), extra)
    end
    local bag = r32(system + 0x58)
    if not isRamPtr(bag, BAG_BYTE_SIZE) then return nil end
    local balls = readBytes(bag + BAG_POKEBALLS_OFFSET, BAG_POKEBALLS_SLOTS * 4)
    if not balls or not balls:find(REPEAT_BALL_ID, 1, true) then
      return encodeCatchContext(mon, balls, nil, r32(ctx + 0x150), nil, nil, extra)
    end
    local dex = r32(system + 0x60)
    local flags = isRamPtr(dex, 0x84) and r32(dex) == 0xBEEFCAFE and readBytes(dex + 4, 128) or nil
    return encodeCatchContext(mon, balls, flags, r32(ctx + 0x150), nil, nil, extra)
  end

  local function inspectBattle(saveLayout, fieldAddr)
    local isBattleChild = false
    local execState = -1
    local procState = -1
    local childDto = nil
    local childData = nil

    local mgr = r32(fieldAddr)
    if isRamPtr(mgr, 0x10) then
      local child = r32(mgr + 4)
      if isRamPtr(child, 0x28) then
        if
          r32(child) == BATTLE_TMPL_0
          and r32(child + 4) == BATTLE_TMPL_1
          and r32(child + 8) == BATTLE_TMPL_2
          and r32(child + 12) == BATTLE_TMPL_3
        then
          isBattleChild = true
          execState = r32(child + 0x10) or -1
          procState = r32(child + 0x14) or -1
          childDto = r32(child + 0x18)
          childData = r32(child + 0x1C)
        end
      end
    end

    local taskDto = nil
    local taskFunc = 0
    local isWildTask = false
    local isSafariTask = false
    local isScriptedTask = false

    local task = r32(fieldAddr + 0x10)
    local seen = {}
    for _ = 1, 16 do
      if not isRamPtr(task, 0x20) or seen[task] or r32(task + 0x18) ~= fieldAddr then
        break
      end
      seen[task] = true
      local fn = r32(task + 4) or 0
      local env = r32(task + 0x0C)
      if fn == TASK_WILD then
        local d = isRamPtr(env, 0x14) and r32(env + 0x10) or nil
        if isRamPtr(d, 0x1C8) then
          taskDto = d
          taskFunc = fn
          isWildTask = true
        end
      elseif fn == TASK_SAFARI then
        local d = isRamPtr(env, 0x14) and r32(env + 0x10) or nil
        if isRamPtr(d, 0x1C8) then
          taskDto = d
          taskFunc = fn
          isSafariTask = true
        end
      elseif fn == TASK_ENCOUNTER or (hgss and (fn == 0x02050EB9 or fn == 0x0205128D)) then
        local d = isRamPtr(env, 0x14) and r32(env + 0x10) or nil
        if isRamPtr(d, 0x1C8) then
          taskDto = d
          taskFunc = fn
          isScriptedTask = true
        end
      elseif fn == TASK_BATTLE_RUN then
        if isRamPtr(env, 0x1C8) and not taskDto then
          taskDto = env
          taskFunc = fn
        end
      elseif hgss and fn == 0x0203FF45 then
        isScriptedTask = true
      elseif not hgss and not taskDto and isRamPtr(env, 0x14) then
        local d = r32(env + 0x10)
        if isRamPtr(d, 0x1C8) and r32(d + 0x114) == saveLayout.pc and r32(d + 0x1C0) == saveLayout.save then
          taskDto = d
          taskFunc = fn
          if isRamPtr(r32(env), 4) then
            isScriptedTask = true
          end
        end
      end
      task = r32(task)
    end

    local dto = nil
    if isBattleChild and isRamPtr(childDto, 0x1C8) then
      dto = childDto
    elseif isRamPtr(taskDto, 0x1C8) then
      dto = taskDto
    end

    if not dto then
      return nil
    end

    local dtoPc = r32(dto + 0x114)
    local dtoRecords = r32(dto + 0x144)
    local dtoSave = r32(dto + 0x1C0)
    local dtoOwned = dtoPc == saveLayout.pc and (dtoSave == saveLayout.save or dtoRecords == saveLayout.records)
    if hgss and (dtoPc ~= saveLayout.pc or dtoSave ~= saveLayout.save) then return nil end
    if not dtoOwned then
      local dtoType = r32(dto) or 0
      local isTutorial = isBattleChild and (math.floor(dtoType / 1024) % 2 == 1)
      if not (isTutorial and dtoPc == saveLayout.pc) then
        return nil
      end
    end

    -- BattleSystem is only guaranteed live during execState==2 && procState==9; teardown frees B at procState==10.
    local inLiveLoop = isBattleChild
      and execState == 2
      and procState == 9
      and isRamPtr(childData, hgss and 0x247C or 0x2424)
      and (not hgss or r32(childData + 0x2C) == r32(dto))
      and r32(childData + 0x64) == saveLayout.pc

    local battleType = inLiveLoop and (r32(childData + 0x2C) or 0) or (r32(dto) or 0)
    local liveResult = inLiveLoop and r8(childData + 0x2420) or nil
    local dtoResult = r32(dto + 0x14) or 0
    local terrain = r32(dto + (hgss and 0x150 or 0x154)) or 0
    local mapLabel = r32(dto + (hgss and 0x154 or 0x158)) or 0
    local mapHeaderId = r32(dto + (hgss and 0x158 or 0x15C)) or 0
    local caughtBattlerIdx = hgss and 0 or r32(dto + 0x170) or 0
    local battleStatusFlags = r32(dto + 0x18C) or 0

    local playerPartyPtr = inLiveLoop and r32(childData + 0x68) or r32(dto + 0x04)
    local enemyPartyPtr = inLiveLoop and r32(childData + 0x6C) or r32(dto + 0x08)
    local enemy2PartyPtr = inLiveLoop and r32(childData + 0x74) or r32(dto + 0x10)

    local activeSlots = nil
    local trainerItemsUsed = nil
    local catchContext = nil
    if inLiveLoop then
      local ctx = r32(childData + 0x30)
      if liveResult == 0 then catchContext = readCatchContext(childData, ctx, battleType) end
      -- HGSS overlay 12 Task_GetPokemon chooses the right foe when switchInFlag bit 1 is set.
      if hgss and liveResult and liveResult % 64 == 4 and isRamPtr(ctx, 0x3109) then
        local right = math.floor(r8(ctx + 0x3108) / 2) % 2 == 1
        caughtBattlerIdx = right and 3 or 1
      end
      if isRamPtr(ctx, 0x21A0) then
        activeSlots = {
          r8(ctx + 0x219C) or 6,
          r8(ctx + 0x219D) or 6,
          r8(ctx + 0x219E) or 6,
          r8(ctx + 0x219F) or 6,
        }
        local c0 = r8(ctx + AI_TRAINER_ITEM_COUNTS_OFFSET)
        local c1 = r8(ctx + AI_TRAINER_ITEM_COUNTS_OFFSET + 1)
        if c0 ~= nil and c1 ~= nil and c0 <= 4 and c1 <= 4 then
          local rem0 = 0
          local rem1 = 0
          for i = 0, 3 do
            if (r16(ctx + AI_TRAINER_ITEMS_OFFSET + i * 2) or 0) ~= 0 then
              rem0 = rem0 + 1
            end
            if (r16(ctx + AI_TRAINER_ITEMS_OFFSET + 8 + i * 2) or 0) ~= 0 then
              rem1 = rem1 + 1
            end
          end
          if rem0 <= c0 and rem1 <= c1 then
            trainerItemsUsed = (c0 - rem0) + (c1 - rem1)
          end
        end
      end
    end

    local isTrainerBattle = (battleType % 2) == 1
    local battleBagPtr = (inLiveLoop and isTrainerBattle) and r32(childData + 0x58) or nil
    local activeBagPtr = isRamPtr(battleBagPtr, BAG_BYTE_SIZE) and battleBagPtr or saveLayout.bag
    local playerBagConsumableCount = isTrainerBattle and readBagBattleConsumableCount(activeBagPtr) or nil
    local rawTrainerId = r32(dto + 0x1C) or 0
    local trainerId = (rawTrainerId > 0 and rawTrainerId < 2000) and rawTrainerId or nil
    local rawTrainerId2 = r32(dto + 0x24) or 0
    local trainerId2 = (rawTrainerId2 > 0 and rawTrainerId2 < 2000) and rawTrainerId2 or nil

    return {
      dtoAddr = dto,
      taskFunc = taskFunc,
      isWildTask = isWildTask,
      isSafariTask = isSafariTask,
      isScriptedTask = isScriptedTask,
      execState = execState,
      procState = procState,
      inLiveLoop = inLiveLoop,
      battleType = battleType,
      liveResult = liveResult,
      dtoResult = dtoResult,
      terrain = terrain,
      mapLabel = mapLabel,
      mapHeaderId = mapHeaderId,
      caughtBattlerIdx = caughtBattlerIdx,
      catchContext = catchContext,
      battleStatusFlags = battleStatusFlags,
      activeSlots = activeSlots,
      trainerId = trainerId,
      trainerId2 = trainerId2,
      trainerItemsUsed = trainerItemsUsed,
      playerBagConsumableCount = playerBagConsumableCount,
      playerPartyPtr = isRamPtr(playerPartyPtr, PARTY_STRUCT_SIZE) and playerPartyPtr or nil,
      enemyPartyPtr = isRamPtr(enemyPartyPtr, PARTY_STRUCT_SIZE) and enemyPartyPtr or nil,
      enemy2PartyPtr = isRamPtr(enemy2PartyPtr, PARTY_STRUCT_SIZE) and enemy2PartyPtr or nil,
    }
  end

  local pcDelta = createPcDeltaTracker({
    profileId = PROFILE_ID,
    boxCount = BOX_COUNT,
    boxSize = BOX_SIZE,
    boxesOffset = hgss and 0 or 4,
    boxStride = hgss and 0x1000 or BOX_SIZE,
    boxNamesOffset = BOX_NAMES_OFFSET,
    boxNamesSize = BOX_NAMES_SIZE,
    readCurrentBox = hgss and function(pc) return r32(pc + 0x12000) end or r32,
    hashRegion = hashRegion,
    readBytes = readBytes,
  })

  local function sendPcBoxesIfNeeded(saveLayout, frame, forceCheck)
    return pcDelta.sendIfNeeded(saveLayout.pc, frame, forceCheck)
  end

  local function pollFrame(frame, overrideReason)
    if not ensureMainRam() then
      return
    end

    local saveAddr = r32(SAVE_PTR)
    local fieldAddr = r32(FIELD_PTR)
    local topApp = not hgss and r32(TOP_APP_PTR)
    local saveLayout = validateSaveData(saveAddr, true, frame, overrideReason ~= nil)
    local fieldActive = saveLayout ~= nil
      and not hgss and isRamPtr(topApp, 0x24)
      and isRamPtr(fieldAddr, 0xC4)
      and r32(topApp + 4) == FIELD_MAIN_CB
      and r32(topApp + 0x1C) == fieldAddr
      and r32(fieldAddr + 0x0C) == saveAddr

    local runningFieldMap = fieldActive and (r32(fieldAddr + 0x68) or 0) or 0
    local liveLocation
    if hgss and saveLayout and isRamPtr(fieldAddr, 0x70) and r32(fieldAddr + 12) == saveAddr then
      local mgr = r32(fieldAddr)
      if isRamPtr(mgr, 16) and r32(mgr + 12) == 0 then
        local parent = r32(mgr)
        -- The field parent can be unloaded while the battle child runs.
        fieldActive = (parent == 0 and (isRamPtr(r32(mgr + 4), 0x28) or isRamPtr(r32(fieldAddr + 0x10), 0x20)))
          or (isRamPtr(parent, 0x20)
          and r32(parent + 4) == FIELD_MAIN_CB and r32(parent + 0x18) == fieldAddr)
        local loc = r32(fieldAddr + 0x20)
        if fieldActive and isRamPtr(loc, 20) and r32(loc) < 540 then
          liveLocation = loc
          if parent ~= 0 and r32(parent + 0x10) == 2 and r32(mgr + 4) == 0 and r32(mgr + 8) == 0 then
            runningFieldMap = r32(fieldAddr + 0x6C)
          end
        end
      end
    end
    local tid, sid, badges, bossProgressMask = 0, 0, 0, 0
    local hasPokeballs = false
    local e4HealingItemCount = nil
    local repelSteps = nil
    local mapHeaderId, warpId, posX, posZ, facing = 0, 0, 0, 0, 0
    local partyBin = nil
    local partyVer = 0
    local battle = nil
    local battlePBin, battleEBin, battleE2Bin = nil, nil, nil
    local battleKey = "none"

    if saveLayout then
      local trBin = readBytes(hgss and saveLayout.options + 0x14 or saveLayout.save + 0x8C, hgss and 16 or 12)
      if trBin then
        tid = readBinU16(trBin, 0)
        sid = readBinU16(trBin, 2)
        badges = string.byte(trBin, 11) or 0
        if hgss then badges = badges + string.byte(trBin, 16) * 256 end
      end
      local locBin = readBytes(liveLocation or saveLayout.loc, 20)
      if locBin then
        mapHeaderId = readBinU32(locBin, 0)
        warpId = readBinS32(locBin, 4)
        posX = readBinS32(locBin, 8)
        posZ = readBinS32(locBin, 12)
        facing = readBinS32(locBin, 16)
      end

      if fieldActive then
        battle = inspectBattle(saveLayout, fieldAddr)
        if battle then
          if latchedBattleDto ~= battle.dtoAddr or (battle.inLiveLoop and battle.liveResult == 0) then
            latchedBattleDto = battle.dtoAddr
            latchedBattleLiveResult = nil
            latchedCaughtBattler = 0
          end
          if battle.liveResult ~= nil and battle.liveResult ~= 0 then
            latchedBattleLiveResult = battle.liveResult
            latchedCaughtBattler = battle.caughtBattlerIdx
          elseif battle.liveResult == nil and latchedBattleLiveResult ~= nil then
            -- Preserve terminal state-9 result across teardown even if an earlier frame failed to send.
            battle.liveResult = latchedBattleLiveResult
            if hgss then battle.caughtBattlerIdx = latchedCaughtBattler end
          end
          local activeKey = battle.activeSlots and table.concat(battle.activeSlots, ",") or ""
          battlePBin = battle.playerPartyPtr and readBytes(battle.playerPartyPtr, PARTY_STRUCT_SIZE) or nil
          battleEBin = battle.enemyPartyPtr and readBytes(battle.enemyPartyPtr, PARTY_STRUCT_SIZE) or nil
          battleE2Bin = battle.enemy2PartyPtr and readBytes(battle.enemy2PartyPtr, PARTY_STRUCT_SIZE) or nil
          local pVer = battlePlayerPartyCache.observe(battlePBin)
          local eVer = battleEnemyPartyCache.observe(battleEBin)
          local e2Ver = battleEnemy2PartyCache.observe(battleE2Bin)
          battleKey = table.concat({
            tostring(battle.dtoAddr),
            tostring(battle.taskFunc),
            battle.isWildTask and "1" or "0",
            battle.isScriptedTask and "1" or "0",
            tostring(battle.execState),
            tostring(battle.procState),
            battle.inLiveLoop and "1" or "0",
            tostring(battle.battleType),
            tostring(battle.battleStatusFlags),
            tostring(battle.liveResult),
            tostring(battle.dtoResult),
            tostring(battle.caughtBattlerIdx),
            tostring(battle.trainerId),
            tostring(battle.trainerId2),
            tostring(battle.trainerItemsUsed),
            tostring(battle.playerBagConsumableCount),
            battle.catchContext or "",
            activeKey,
            tostring(pVer),
            tostring(eVer),
            tostring(e2Ver),
          }, ":")
        else
          latchedBattleDto = nil
          latchedBattleLiveResult = nil
          latchedCaughtBattler = 0
        end
      end

      local mapChanged = mapHeaderId ~= lastMapHeaderId
      local battleTransition = (battle ~= nil) ~= lastInBattle
      local slowDue = overrideReason ~= nil
        or lastEdgeKey == nil
        or mapChanged
        or battleTransition
        or isWallIntervalDue(lastSlowSavePollClock, lastSlowSavePollFrame, frame, 0.25, 30)
      if slowDue then
        lastSlowSavePollFrame = frame
        lastSlowSavePollClock = os.clock()
        bossProgressMask = readBossProgressMask(saveLayout.varsFlags)
      else
        bossProgressMask = cachedBossMask
      end
      local e4Active = battle == nil and isE4GauntletActive(bossProgressMask)
      -- During the E4 gauntlet, keep Bag reads in lockstep with per-frame party reads so equipping berries never skews counts.
      if slowDue or e4Active then
        local bagHasBalls, bagE4Healing = readSaveBagMetrics(saveLayout.bag)
        if bagHasBalls ~= nil then
          hasPokeballs = bagHasBalls
        else
          hasPokeballs = nil
        end
        if e4Active then
          e4HealingItemCount = bagE4Healing
        end
      else
        hasPokeballs = cachedSaveHasPokeballs
      end
      lastMapHeaderId = mapHeaderId

      repelSteps = r8(saveLayout.repel)
      if not (battle and battle.inLiveLoop and battlePBin ~= nil) then
        partyBin = readBytes(saveLayout.party, PARTY_STRUCT_SIZE)
        partyVer = savePartyCache.observe(partyBin)
      else
        partyVer = savePartyCache.observe(nil)
      end
    end

    flushPendingEdgePayloads()

    local ballsFlag = hasPokeballs == nil and -1 or (hasPokeballs and 1 or 0)
    local repelFlag = repelSteps == nil and -1 or (repelSteps > 0 and 1 or 0)
    local e4Key = e4HealingItemCount == nil and -1 or e4HealingItemCount
    local edgeChanged = lastEdgeKey == nil
      or lastEdgeKey.hasSave ~= (saveLayout ~= nil)
      or lastEdgeKey.fieldActive ~= fieldActive
      or lastEdgeKey.runningFieldMap ~= runningFieldMap
      or lastEdgeKey.mapHeaderId ~= mapHeaderId
      or lastEdgeKey.tid ~= tid
      or lastEdgeKey.sid ~= sid
      or lastEdgeKey.badges ~= badges
      or lastEdgeKey.bossProgressMask ~= bossProgressMask
      or lastEdgeKey.ballsFlag ~= ballsFlag
      or lastEdgeKey.e4Key ~= e4Key
      or lastEdgeKey.repelFlag ~= repelFlag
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
    local battleCaptured = battle ~= nil
      and (
        (battle.liveResult ~= nil and (battle.liveResult % 64) == 4)
        or (battle.dtoResult % 64) == 4
      )
    if (battleCaptured and not lastBattleCaptured) or (battleJustEnded and lastBattleCaptured) then
      pcDelta.armCaptureFollowUp(frame)
    end
    lastBattleCaptured = battleCaptured

    if saveLayout and fieldActive and pcDelta.needsBaseline() then
      sendPcBoxesIfNeeded(saveLayout, frame, true)
    end

    if reason then
      if saveLayout and partyBin == nil then
        partyBin = readBytes(saveLayout.party, PARTY_STRUCT_SIZE)
      end
      local battleJson = "null"
      if battle then
        local activeJson = battle.activeSlots and ("[" .. table.concat(battle.activeSlots, ",") .. "]") or "null"
        battleJson = '{"dtoAddr":'
          .. tostring(battle.dtoAddr)
          .. ',"taskFunc":'
          .. tostring(battle.taskFunc)
          .. ',"isWildTask":'
          .. (battle.isWildTask and "true" or "false")
          .. ',"isSafariTask":'
          .. (battle.isSafariTask and "true" or "false")
          .. ',"isScriptedTask":'
          .. (battle.isScriptedTask and "true" or "false")
          .. ',"execState":'
          .. tostring(battle.execState)
          .. ',"procState":'
          .. tostring(battle.procState)
          .. ',"inLiveLoop":'
          .. (battle.inLiveLoop and "true" or "false")
          .. ',"battleType":'
          .. tostring(battle.battleType)
          .. ',"liveResult":'
          .. (battle.liveResult ~= nil and tostring(battle.liveResult) or "null")
          .. ',"dtoResult":'
          .. tostring(battle.dtoResult)
          .. ',"terrain":'
          .. tostring(battle.terrain)
          .. ',"mapLabel":'
          .. tostring(battle.mapLabel)
          .. ',"mapHeaderId":'
          .. tostring(battle.mapHeaderId)
          .. ',"caughtBattlerIdx":'
          .. tostring(battle.caughtBattlerIdx)
          .. ',"battleStatusFlags":'
          .. tostring(battle.battleStatusFlags)
          .. ',"activeSlots":'
          .. activeJson
          .. ',"trainerId":'
          .. (battle.trainerId ~= nil and tostring(battle.trainerId) or "null")
          .. ',"trainerId2":'
          .. (battle.trainerId2 ~= nil and tostring(battle.trainerId2) or "null")
          .. ',"trainerItemsUsed":'
          .. (battle.trainerItemsUsed ~= nil and tostring(battle.trainerItemsUsed) or "null")
          .. ',"playerBagConsumableCount":'
          .. (battle.playerBagConsumableCount ~= nil and tostring(battle.playerBagConsumableCount) or "null")
          .. (battle.catchContext or "")
          .. ',"playerPartyB64":'
          .. battlePlayerPartyCache.encodeJson(battlePBin)
          .. ',"enemyPartyB64":'
          .. battleEnemyPartyCache.encodeJson(battleEBin)
          .. ',"partnerPartyB64":null,"enemy2PartyB64":'
          .. battleEnemy2PartyCache.encodeJson(battleE2Bin)
          .. "}"
      end

      local trainerJson = saveLayout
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
      local locJson = saveLayout
        and (
          '{"mapHeaderId":'
          .. tostring(mapHeaderId)
          .. ',"warpId":'
          .. tostring(warpId)
          .. ',"x":'
          .. tostring(posX)
          .. ',"z":'
          .. tostring(posZ)
          .. ',"facing":'
          .. tostring(facing)
          .. "}"
        )
        or "null"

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
        .. ',"runningFieldMap":'
        .. tostring(runningFieldMap)
        .. ',"trainer":'
        .. trainerJson
        .. ',"location":'
        .. locJson
        .. ',"hasPokeballs":'
        .. (hasPokeballs == nil and "null" or (hasPokeballs and "true" or "false"))
        .. ',"e4HealingItemCount":'
        .. (e4HealingItemCount ~= nil and tostring(e4HealingItemCount) or "null")
        .. ',"repelSteps":'
        .. (repelSteps ~= nil and tostring(repelSteps) or "null")
        .. ',"partyB64":'
        .. savePartyCache.encodeJson(partyBin)
        .. ',"battle":'
        .. battleJson
        .. "}"

      local delivered = reason == "heartbeat" and sendJson(payload) or enqueueEdgePayload(payload)
      if delivered or reason ~= "heartbeat" then
        lastEdgeKey = {
          hasSave = saveLayout ~= nil,
          fieldActive = fieldActive,
          runningFieldMap = runningFieldMap,
          mapHeaderId = mapHeaderId,
          tid = tid,
          sid = sid,
          badges = badges,
          bossProgressMask = bossProgressMask,
          ballsFlag = ballsFlag,
          e4Key = e4Key,
          repelFlag = repelFlag,
          partyVer = partyVer,
          battleKey = battleKey,
        }
        lastSnapshotFrame = frame
        lastSnapshotClock = os.clock()
        lastInBattle = nowInBattle
      end
    end

    if saveLayout and fieldActive then
      local forcePc = battleJustEnded or overrideReason ~= nil or (edgeChanged and battleCaptured)
      sendPcBoxesIfNeeded(saveLayout, frame, forcePc)
    end
  end

  local profile = {
    id = PROFILE_ID,
    errorPrefix = ERROR_PREFIX,
    pollFrame = pollFrame,
    resetState = function()
      lastEdgeKey = nil
      lastSnapshotClock = nil
      lastInBattle = false
      lastBattleCaptured = false
      latchedBattleDto = nil
      latchedBattleLiveResult = nil
      latchedCaughtBattler = 0
      invalidateSaveLayoutCache()
      lastSlowSavePollFrame = -100
      lastSlowSavePollClock = nil
      lastMapHeaderId = nil
      cachedVfBin = nil
      cachedBossMask = 0
      cachedSaveBagAddr = nil
      cachedSaveBagSlice = nil
      cachedSaveE4Healing = nil
      cachedBattleBagAddr = nil
      cachedBattleBagSlice = nil
      cachedBattleConsumables = nil
      savePartyCache.reset()
      battlePlayerPartyCache.reset()
      battleEnemyPartyCache.reset()
      battleEnemy2PartyCache.reset()
      pcDelta.reset()
    end,
    resyncState = function()
      -- Preserve active battle identity and outcome latches across PC/parser resyncs.
      lastEdgeKey = nil
      lastSnapshotClock = nil
      pcDelta.reset()
    end,
  }

  -- No regions, write context or steady-repel handler until HGSS persistence is verified.
  if hgss then return profile end

  local function resolveSafeWriteContext(actionLabel)
    local action = actionLabel or "editing RAM"
    if not ensureMainRam() then
      return nil, false, "Main RAM domain is not ready yet."
    end
    local saveAddr = r32(SAVE_PTR)
    local fieldAddr = r32(FIELD_PTR)
    local topApp = r32(TOP_APP_PTR)
    local saveLayout = validateSaveData(saveAddr)
    if not saveLayout then
      return nil, false, "Load your save in BizHawk before " .. action .. "."
    end
    local fieldActive = isRamPtr(topApp, 0x24)
      and isRamPtr(fieldAddr, 0xC4)
      and r32(topApp + 4) == FIELD_MAIN_CB
      and r32(topApp + 0x1C) == fieldAddr
      and r32(fieldAddr + 0x0C) == saveAddr
    if not fieldActive then
      return saveLayout, false, "Enter the overworld before " .. action .. "."
    end
    local battle = inspectBattle(saveLayout, fieldAddr)
    if battle ~= nil then
      return saveLayout, false, "Finish the current battle before " .. action .. "."
    end
    local runningFieldMap = r32(fieldAddr + 0x68) or 0
    local mgr = r32(fieldAddr)
    local task = r32(fieldAddr + 0x10) or 0
    if not isRamPtr(mgr, 0x10) then
      return saveLayout, false, "Wait until the overworld finishes loading before " .. action .. "."
    end
    local parentApp = r32(mgr) or 0
    local childApp = r32(mgr + 4) or 0
    local paused = r32(mgr + 8) or 0
    local killing = r32(mgr + 12) or 0
    if
      runningFieldMap == 0
      or parentApp == 0
      or childApp ~= 0
      or paused ~= 0
      or killing ~= 0
      or task ~= 0
    then
      return saveLayout, false, "Close in-game menus, shops, or dialogues before " .. action .. "."
    end
    saveLayout.epoch = host.getEpoch()
    saveLayout.repelHash = hashRegion(saveLayout.repel, 1)
    return saveLayout, true, nil
  end

  local function isValidGen4Header(slotBin)
    if #slotBin < STORED_MON_SIZE then
      return false
    end
    local flags = readBinU16(slotBin, 4)
    return flags <= 3
  end

  local utilities = host.createDsUtilityRegions(readBytes, hashRegion, writeBytes, pollFrame)
  local regions = {
    bag = {
      actionLabel = "editing the Bag",
      size = BAG_BYTE_SIZE,
      read = function(saveLayout)
        local bin = readBytes(saveLayout.bag, BAG_BYTE_SIZE)
        local hash = hashRegion(saveLayout.bag, BAG_BYTE_SIZE)
        return bin, (hash ~= "" and hash or nil), nil
      end,
      validateWrite = function(_, patches)
        for i = 1, #patches do
          local patch = patches[i]
          local pocketRule = ALLOWED_BAG_POCKETS[patch.offset]
          if not pocketRule or #patch.bytes ~= pocketRule.byteSize then
            return false, "Rejected unsupported Bag pocket offset or size."
          end
          local bytes = patch.bytes
          for pos = 1, #bytes, 4 do
            local itemId = string.byte(bytes, pos) + string.byte(bytes, pos + 1) * 256
            local qty = string.byte(bytes, pos + 2) + string.byte(bytes, pos + 3) * 256
            if itemId == 0 then
              if qty ~= 0 then
                return false, "Rejected non-zero quantity on empty Bag slot."
              end
            elseif itemId < 1 or itemId > 512 or qty < 1 or qty > pocketRule.maxQty then
              return false, "Rejected invalid item ID or quantity."
            end
          end
        end
        return true, nil
      end,
      write = function(saveLayout, patches)
        for i = 1, #patches do
          local patch = patches[i]
          if not writeBytes(saveLayout.bag + patch.offset, patch.bytes) then
            return false, "Failed writing Bag memory."
          end
        end
        return true, nil
      end,
      postWrite = function(frame)
        pollFrame(frame, "edge")
      end,
    },
    options = utilities.options,
    repel = utilities.repel,
    trainer = {
      actionLabel = "reading Trainer identity",
      size = TRAINER_BYTE_SIZE,
      read = function(saveLayout)
        local trainerAddr = saveLayout.options + 0x04
        local bin = readBytes(trainerAddr, TRAINER_BYTE_SIZE)
        local hash = hashRegion(trainerAddr, TRAINER_BYTE_SIZE)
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
      size = PARTY_STRUCT_SIZE,
      read = function(saveLayout)
        local bin = readBytes(saveLayout.party, PARTY_STRUCT_SIZE)
        local hash = hashRegion(saveLayout.party, PARTY_STRUCT_SIZE)
        local count = r32(saveLayout.party + 4) or 0
        return bin, (hash ~= "" and hash or nil), count
      end,
      validateWrite = function(_, patches, currentBin)
        if #patches ~= 1 then
          return false, "Party edits must patch exactly one slot at a time."
        end
        local capacity = readBinU32(currentBin, 0)
        local count = readBinU32(currentBin, 4)
        if capacity ~= 6 or count < 1 or count > 6 then
          return false, "Party is empty or unreadable."
        end
        local patch = patches[1]
        if
          #patch.bytes ~= PARTY_MON_SIZE
          or patch.offset < 8
          or ((patch.offset - 8) % PARTY_MON_SIZE) ~= 0
          or ((patch.offset - 8) / PARTY_MON_SIZE) >= count
        then
          return false, "Rejected out-of-bounds or misaligned Party slot patch."
        end
        if not isValidGen4Header(patch.bytes) then
          return false, "Rejected invalid Gen IV Party Pokemon header flags."
        end
        return true, nil
      end,
      write = function(saveLayout, patches)
        local patch = patches[1]
        if not writeBytes(saveLayout.party + patch.offset, patch.bytes) then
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
        local bin = readBytes(boxAddr, BOX_SIZE)
        local hash = hashRegion(boxAddr, BOX_SIZE)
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
        local curEmpty = host.isDsPcSlotEmpty(curSlot)
        local newEmpty = host.isDsPcSlotEmpty(patch.bytes)
        if not curEmpty and not newEmpty then
          return false, "Cannot overwrite an occupied PC box slot."
        end
        if not newEmpty and not isValidGen4Header(patch.bytes) then
          return false, "Rejected invalid Gen IV boxed Pokemon header flags."
        end
        return true, nil
      end,
      write = function(saveLayout, patches)
        local patch = patches[1]
        local slotAddr = saveLayout.pc + 4 + boxIdx * BOX_SIZE + patch.offset
        if not writeBytes(slotAddr, patch.bytes) then
          return false, "Failed writing PC Box memory."
        end
        -- Match SaveData_SetFullSaveRequired() in pokeplatinum so in-game Save flushes Block 1 (PC Boxes) to flash.
        writeBytes(saveLayout.save + FULL_SAVE_REQUIRED_OFFSET, "\1\0\0\0")
        return true, nil
      end,
      postWrite = function(frame)
        local saveAddr = r32(SAVE_PTR)
        local liveSave = validateSaveData(saveAddr)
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

  profile.resolveSafeWriteContext = resolveSafeWriteContext
  profile.resolveRegion = function(name)
    return regions[name] or pcBoxRegions[name]
  end
  profile.repel = {
      readSteps = function()
        if not ensureMainRam() then
          return nil
        end
        local saveLayout = validateSaveData(r32(SAVE_PTR))
        if not saveLayout then
          return nil
        end
        return r8(saveLayout.repel)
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
          or hashRegion(saveLayout.repel, 1) ~= saveLayout.repelHash
        then
          return false
        end
        if not writeBytes(saveLayout.repel, string.char(steps)) then
          return false
        end
        return r8(saveLayout.repel) == steps
      end,
  }
  return profile
end
