-- German Platinum (CPUD rev 0) NDS profile module loaded by core.lua.
return function(host)
  local base64Encode = host.base64Encode
  local bxor16 = host.bxor16
  local jsonStrOrNull = host.jsonStrOrNull
  local sendJson = host.sendJson
  local flushPendingEdgePayloads = host.flushPendingEdgePayloads
  local enqueueEdgePayload = host.enqueueEdgePayload
  local getEpoch = host.getEpoch
  local nextSeq = host.nextSeq

  local RAM_START = 0x02000000
  local RAM_END = 0x02400000
  local SAVE_BODY_SIZE = 0x20000
  local CPUD_SAVE_PTR = 0x021C0934
  local CPUD_FIELD_PTR = 0x021C097C
  local CPUD_TOP_APP_PTR = 0x02101ECC
  local CPUD_FIELD_MAIN_CB = 0x0203CD71
  local CPUD_BATTLE_TMPL_0 = 0x0203D25D
  local CPUD_BATTLE_TMPL_1 = 0x0203D261
  local CPUD_BATTLE_TMPL_2 = 0x0203D275
  local CPUD_BATTLE_TMPL_3 = 0x00000010
  local CPUD_TASK_WILD = 0x02050F85
  local CPUD_TASK_SAFARI = 0x02051119
  local CPUD_TASK_ENCOUNTER = 0x02050BD5
  local CPUD_TASK_BATTLE_RUN = 0x02050B19
  local PARTY_PAGE_SIZE = 0x598
  local PARTY_STRUCT_SIZE = 0x590
  local CPUD_BAG_BYTE_SIZE = 0x770
  local CPUD_OPTIONS_BYTE_SIZE = 2
  local CPUD_BATTLE_STYLE_MASK = 0x0040
  -- SAVE_TABLE_ENTRY_ENCOUNTERS (page 25): SpecialEncounter struct (0x154) + 8-byte SaveTableEntry_BodySize overhead = 0x15C;
  -- SpecialEncounter.repelSteps (u8) sits at offset +0x14F.
  local CPUD_ENCOUNTERS_PAGE_ID = 25
  local CPUD_ENCOUNTERS_PAGE_SIZE = 0x15C
  local CPUD_ENCOUNTERS_STRUCT_SIZE = 0x154
  local CPUD_REPEL_ENCOUNTERS_OFFSET = 0x14F
  local CPUD_REPEL_BYTE_SIZE = 1
  local CPUD_TRAINER_BYTE_SIZE = 28
  local CPUD_FULL_SAVE_REQUIRED_OFFSET = 0x0C
  local CPUD_STORED_MON_SIZE = 136
  local CPUD_PARTY_MON_SIZE = 236
  local CPUD_ALL_ZERO_STORED_MON = string.rep("\0", 136)
  -- Native Platinum empty PC slot (PID=0, flags=0, checksum=0, encrypted zero body).
  local CPUD_NATIVE_EMPTY_PC_SLOT = (
    "000000000000000000007ee97152b031428ecce2c5afdb6733fc2cef5efcc5ca"
    .. "d6eb3d99bc7aa7cbd65d7891a6278d619216b8cf5d3780307c40fb481332e7fe"
    .. "a3df693d9e63291d8dea9662689297a3491c036eaa3189aac5d3eac3d982c6e0"
    .. "5c943b4e5f5a2824b3fbe1bf8e7b7f00c44048c8d1bfb6383b9023fb237d34be"
    .. "00da6a70c5df84ba"
  ):gsub("..", function(hex)
    return string.char(tonumber(hex, 16))
  end)
  local BAG_MEDICINE_OFFSET = 0x51C
  local BAG_MEDICINE_SLOTS = 40
  local BAG_BERRIES_OFFSET = 0x5BC
  local BAG_BERRIES_SLOTS = 64
  local BAG_POKEBALLS_OFFSET = 0x6BC
  local BAG_POKEBALLS_SLOTS = 15
  local BAG_BATTLE_ITEMS_OFFSET = 0x6F8
  local BAG_BATTLE_ITEMS_SLOTS = 30
  local AI_TRAINER_ITEMS_OFFSET = 0x39C
  local AI_TRAINER_ITEM_COUNTS_OFFSET = 0x3CD
  local BOX_SIZE = 4080
  local BOX_COUNT = 18
  local BOX_NAMES_OFFSET = 0x11EE4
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
  local lastPcCheckFrame = -100
  local lastSentinel = nil
  local lastInBattle = false
  local latchedBattleDto = nil
  local latchedBattleLiveResult = nil
  local forcePcBaseline = true
  local lastBoxHashes = {}
  local lastBoxNamesHash = nil
  local lastCurrentBox = nil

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

  local function rs32(busAddr)
    if not isRamPtr(busAddr, 4) then
      return nil
    end
    return memory.read_s32_le(busAddr - RAM_START)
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

  local function validateSaveData(saveAddr)
    if not isRamPtr(saveAddr, 0x20300) then
      return nil
    end
    local pages = saveAddr + 0x20024
    if r32(pages) ~= 0 or r32(pages + 4) ~= 0x64 or r32(pages + 16) ~= 1 or r32(pages + 32) ~= 2 then
      return nil
    end
    local p1Size = r32(pages + 1 * 16 + 4)
    local p1Off = r32(pages + 1 * 16 + 8)
    local p2Size = r32(pages + 2 * 16 + 4)
    local p2Off = r32(pages + 2 * 16 + 8)
    local p3Size = r32(pages + 3 * 16 + 4)
    local p3Off = r32(pages + 3 * 16 + 8)
    local p4Id = r32(pages + 4 * 16)
    local p4Size = r32(pages + 4 * 16 + 4)
    local p4Off = r32(pages + 4 * 16 + 8)
    local p6Size = r32(pages + 6 * 16 + 4)
    local p6Off = r32(pages + 6 * 16 + 8)
    local p20Size = r32(pages + 20 * 16 + 4)
    local p20Off = r32(pages + 20 * 16 + 8)
    local p25Id = r32(pages + CPUD_ENCOUNTERS_PAGE_ID * 16)
    local p25Size = r32(pages + CPUD_ENCOUNTERS_PAGE_ID * 16 + 4)
    local p25Off = r32(pages + CPUD_ENCOUNTERS_PAGE_ID * 16 + 8)
    local p37Size = r32(pages + 37 * 16 + 4)
    local p37Off = r32(pages + 37 * 16 + 8)
    local p37Block = r16(pages + 37 * 16 + 14)

    if
      p1Size == nil
      or p1Size < 0x2C
      or p2Size ~= PARTY_PAGE_SIZE
      or p3Size == nil
      or p3Size < CPUD_BAG_BYTE_SIZE
      or p4Id ~= 4
      or p4Size == nil
      or p4Size < 0x3AC
      or p6Size ~= 0xA8
      or p20Size ~= 0x1C4
      or p25Id ~= CPUD_ENCOUNTERS_PAGE_ID
      or p25Size ~= CPUD_ENCOUNTERS_PAGE_SIZE
      or p37Size ~= 0x121D0
      or p37Block ~= 1
    then
      return nil
    end
    if
      p1Off == nil
      or p2Off == nil
      or p3Off == nil
      or p4Off == nil
      or p6Off == nil
      or p20Off == nil
      or p25Off == nil
      or p37Off == nil
      or (p1Off + p1Size) > SAVE_BODY_SIZE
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
      or not isRamPtr(bagAddr, CPUD_BAG_BYTE_SIZE)
      or not isRamPtr(varsFlagsAddr, 0x3AC)
      or not isRamPtr(locAddr, 0xA8)
      or not isRamPtr(recordsAddr, 0x1C4)
      or not isRamPtr(encountersAddr, CPUD_ENCOUNTERS_STRUCT_SIZE)
      or not isRamPtr(pcAddr, 0x121D0)
    then
      return nil
    end

    return {
      save = saveAddr,
      options = optionsAddr,
      party = partyAddr,
      bag = bagAddr,
      varsFlags = varsFlagsAddr,
      loc = locAddr,
      records = recordsAddr,
      encounters = encountersAddr,
      repel = encountersAddr + CPUD_REPEL_ENCOUNTERS_OFFSET,
      pc = pcAddr,
    }
  end

  -- Verified against pret/pokeplatinum generated/vars_flags.txt & CPUD rev 0:
  -- VarsFlags = u16 vars[0x120] (0x000..0x23F) + u8 flags[0x16C] (0x240..0x3AB), total 0x3AC bytes.
  local function readBossProgressMask(vf)
    local function varGe(byteOff, minVal)
      return (r16(vf + byteOff) or 0) >= minVal
    end
    local function flagSet(byteOff, bit)
      local b = r8(vf + byteOff) or 0
      return (math.floor(b / (2 ^ bit)) % 2) == 1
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
    return mask
  end

  local function readHasPokeballs(bagAddr)
    local pocket = bagAddr + BAG_POKEBALLS_OFFSET
    for i = 0, BAG_POKEBALLS_SLOTS - 1 do
      local itemId = r16(pocket + i * 4) or 0
      local qty = r16(pocket + i * 4 + 2) or 0
      if itemId >= 1 and itemId <= 16 and qty >= 1 and qty <= 999 then
        return true
      end
    end
    return false
  end

  local function readBagPocketTotal(bagAddr, offset, slots)
    local pocket = bagAddr + offset
    local total = 0
    for i = 0, slots - 1 do
      local itemId = r16(pocket + i * 4) or 0
      local qty = r16(pocket + i * 4 + 2) or 0
      if itemId >= 1 and itemId <= 512 and qty >= 1 and qty <= 999 then
        total = total + qty
      end
    end
    return total
  end

  local function readBagBattleConsumableCount(bagAddr)
    if not isRamPtr(bagAddr, CPUD_BAG_BYTE_SIZE) then
      return nil
    end
    return readBagPocketTotal(bagAddr, BAG_MEDICINE_OFFSET, BAG_MEDICINE_SLOTS)
      + readBagPocketTotal(bagAddr, BAG_BERRIES_OFFSET, BAG_BERRIES_SLOTS)
      + readBagPocketTotal(bagAddr, BAG_BATTLE_ITEMS_OFFSET, BAG_BATTLE_ITEMS_SLOTS)
  end

  local function isE4GauntletActive(bossProgressMask)
    return math.floor(bossProgressMask / 16384) % 2 == 1
      and math.floor(bossProgressMask / 262144) % 2 == 0
  end

  -- Counts out-of-battle healing/status/PP medicine (17..44, 54 Old Gateau) and healing berries (149..163);
  -- explicitly excludes Rare Candy (50), vitamins (45..49, 52), PP Up/Max (51, 53), TMs, and Poké Balls.
  local function readE4HealingItemCount(bagAddr)
    if not isRamPtr(bagAddr, CPUD_BAG_BYTE_SIZE) then
      return nil
    end
    local total = 0
    local medPocket = bagAddr + BAG_MEDICINE_OFFSET
    for i = 0, BAG_MEDICINE_SLOTS - 1 do
      local itemId = r16(medPocket + i * 4) or 0
      if (itemId >= 17 and itemId <= 44) or itemId == 54 then
        local qty = r16(medPocket + i * 4 + 2) or 0
        if qty >= 1 and qty <= 999 then
          total = total + qty
        end
      end
    end
    local berryPocket = bagAddr + BAG_BERRIES_OFFSET
    for i = 0, BAG_BERRIES_SLOTS - 1 do
      local itemId = r16(berryPocket + i * 4) or 0
      if itemId >= 149 and itemId <= 163 then
        local qty = r16(berryPocket + i * 4 + 2) or 0
        if qty >= 1 and qty <= 999 then
          total = total + qty
        end
      end
    end
    return total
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
          r32(child) == CPUD_BATTLE_TMPL_0
          and r32(child + 4) == CPUD_BATTLE_TMPL_1
          and r32(child + 8) == CPUD_BATTLE_TMPL_2
          and r32(child + 12) == CPUD_BATTLE_TMPL_3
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
      if fn == CPUD_TASK_WILD then
        local d = isRamPtr(env, 0x14) and r32(env + 0x10) or nil
        if isRamPtr(d, 0x1C8) then
          taskDto = d
          taskFunc = fn
          isWildTask = true
        end
      elseif fn == CPUD_TASK_SAFARI then
        local d = isRamPtr(env, 0x14) and r32(env + 0x10) or nil
        if isRamPtr(d, 0x1C8) then
          taskDto = d
          taskFunc = fn
          isSafariTask = true
        end
      elseif fn == CPUD_TASK_ENCOUNTER then
        local d = isRamPtr(env, 0x14) and r32(env + 0x10) or nil
        if isRamPtr(d, 0x1C8) then
          taskDto = d
          taskFunc = fn
          isScriptedTask = true
        end
      elseif fn == CPUD_TASK_BATTLE_RUN then
        if isRamPtr(env, 0x1C8) and not taskDto then
          taskDto = env
          taskFunc = fn
        end
      elseif not taskDto and isRamPtr(env, 0x14) then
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
      and isRamPtr(childData, 0x2424)
      and r32(childData + 0x64) == saveLayout.pc

    local battleType = inLiveLoop and (r32(childData + 0x2C) or 0) or (r32(dto) or 0)
    local liveResult = inLiveLoop and r8(childData + 0x2420) or nil
    local dtoResult = r32(dto + 0x14) or 0
    local terrain = r32(dto + 0x154) or 0
    local mapLabel = r32(dto + 0x158) or 0
    local mapHeaderId = r32(dto + 0x15C) or 0
    local caughtBattlerIdx = r32(dto + 0x170) or 0
    local battleStatusFlags = r32(dto + 0x18C) or 0

    local playerPartyPtr = inLiveLoop and r32(childData + 0x68) or r32(dto + 0x04)
    local enemyPartyPtr = inLiveLoop and r32(childData + 0x6C) or r32(dto + 0x08)
    local partnerPartyPtr = inLiveLoop and r32(childData + 0x70) or r32(dto + 0x0C)
    local enemy2PartyPtr = inLiveLoop and r32(childData + 0x74) or r32(dto + 0x10)

    local activeSlots = nil
    local trainerItemsUsed = nil
    if inLiveLoop then
      local ctx = r32(childData + 0x30)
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

    local battleBagPtr = inLiveLoop and r32(childData + 0x58) or nil
    local activeBagPtr = isRamPtr(battleBagPtr, CPUD_BAG_BYTE_SIZE) and battleBagPtr or saveLayout.bag
    local playerBagConsumableCount = readBagBattleConsumableCount(activeBagPtr)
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
      battleStatusFlags = battleStatusFlags,
      activeSlots = activeSlots,
      trainerId = trainerId,
      trainerId2 = trainerId2,
      trainerItemsUsed = trainerItemsUsed,
      playerBagConsumableCount = playerBagConsumableCount,
      playerPartyPtr = isRamPtr(playerPartyPtr, PARTY_STRUCT_SIZE) and playerPartyPtr or nil,
      enemyPartyPtr = isRamPtr(enemyPartyPtr, PARTY_STRUCT_SIZE) and enemyPartyPtr or nil,
      partnerPartyPtr = isRamPtr(partnerPartyPtr, PARTY_STRUCT_SIZE) and partnerPartyPtr or nil,
      enemy2PartyPtr = isRamPtr(enemy2PartyPtr, PARTY_STRUCT_SIZE) and enemy2PartyPtr or nil,
    }
  end

  local function sendPcBoxesIfNeeded(saveLayout, frame, forceCheck)
    if not forceCheck and not forcePcBaseline and (frame - lastPcCheckFrame) < 60 and frame >= lastPcCheckFrame then
      return
    end
    lastPcCheckFrame = frame

    local pc = saveLayout.pc
    local currentBox = r32(pc) or 0
    if currentBox > 17 then
      return
    end
    local namesHash = hashRegion(pc + BOX_NAMES_OFFSET, BOX_NAMES_SIZE)
    local newHashes = {}
    local changedBoxes = {}

    for box = 0, BOX_COUNT - 1 do
      local boxAddr = pc + 4 + box * BOX_SIZE
      local h = hashRegion(boxAddr, BOX_SIZE)
      newHashes[box] = h
      if forcePcBaseline or lastBoxHashes[box] ~= h then
        changedBoxes[#changedBoxes + 1] = box
      end
    end

    local namesChanged = forcePcBaseline or namesHash ~= lastBoxNamesHash
    local curBoxChanged = forcePcBaseline or currentBox ~= lastCurrentBox
    if not forcePcBaseline and #changedBoxes == 0 and not namesChanged and not curBoxChanged then
      return
    end

    local boxItems = {}
    for i = 1, #changedBoxes do
      local box = changedBoxes[i]
      local bin = readBytes(pc + 4 + box * BOX_SIZE, BOX_SIZE)
      if not bin then
        return
      end
      boxItems[#boxItems + 1] = '{"index":' .. tostring(box) .. ',"dataB64":"' .. base64Encode(bin) .. '"}'
    end

    local boxNamesJson = "null"
    if namesChanged then
      local namesBin = readBytes(pc + BOX_NAMES_OFFSET, BOX_NAMES_SIZE)
      if not namesBin then
        return
      end
      boxNamesJson = '"' .. base64Encode(namesBin) .. '"'
    end

    local payload = '{"type":"pc_boxes_delta","profile":"cpud_rev0","epoch":'
      .. tostring(getEpoch())
      .. ',"seq":'
      .. tostring(nextSeq())
      .. ',"frame":'
      .. tostring(frame)
      .. ',"full":'
      .. (forcePcBaseline and "true" or "false")
      .. ',"currentBox":'
      .. tostring(currentBox)
      .. ',"boxNamesB64":'
      .. boxNamesJson
      .. ',"boxes":['
      .. table.concat(boxItems, ",")
      .. "]}"

    if sendJson(payload) then
      forcePcBaseline = false
      lastBoxHashes = newHashes
      lastBoxNamesHash = namesHash
      lastCurrentBox = currentBox
    end
  end

  local function pollFrame(frame, overrideReason)
    if not ensureMainRam() then
      return
    end

    local saveAddr = r32(CPUD_SAVE_PTR)
    local fieldAddr = r32(CPUD_FIELD_PTR)
    local topApp = r32(CPUD_TOP_APP_PTR)
    local saveLayout = validateSaveData(saveAddr)
    local fieldActive = saveLayout ~= nil
      and isRamPtr(topApp, 0x24)
      and isRamPtr(fieldAddr, 0xC4)
      and r32(topApp + 4) == CPUD_FIELD_MAIN_CB
      and r32(topApp + 0x1C) == fieldAddr
      and r32(fieldAddr + 0x0C) == saveAddr

    local runningFieldMap = fieldActive and (r32(fieldAddr + 0x68) or 0) or 0
    local tid, sid, badges, bossProgressMask = 0, 0, 0, 0
    local hasPokeballs = false
    local e4HealingItemCount = nil
    local repelSteps = nil
    local mapHeaderId, warpId, posX, posZ, facing = 0, 0, 0, 0, 0
    local partyHash = ""
    local battle = nil
    local battleKey = "none"

    if saveLayout then
      tid = r16(saveLayout.save + 0x8C) or 0
      sid = r16(saveLayout.save + 0x8E) or 0
      badges = r8(saveLayout.save + 0x96) or 0
      bossProgressMask = readBossProgressMask(saveLayout.varsFlags)
      hasPokeballs = readHasPokeballs(saveLayout.bag)
      repelSteps = r8(saveLayout.repel)
      mapHeaderId = r32(saveLayout.loc) or 0
      warpId = rs32(saveLayout.loc + 4) or 0
      posX = rs32(saveLayout.loc + 8) or 0
      posZ = rs32(saveLayout.loc + 12) or 0
      facing = rs32(saveLayout.loc + 16) or 0
      partyHash = hashRegion(saveLayout.party, PARTY_STRUCT_SIZE)

      if fieldActive then
        battle = inspectBattle(saveLayout, fieldAddr)
        if battle then
          if latchedBattleDto ~= battle.dtoAddr then
            latchedBattleDto = battle.dtoAddr
            latchedBattleLiveResult = nil
          end
          if battle.liveResult ~= nil and battle.liveResult ~= 0 then
            latchedBattleLiveResult = battle.liveResult
          elseif battle.liveResult == nil and latchedBattleLiveResult ~= nil then
            -- Preserve terminal state-9 result across teardown even if an earlier frame failed to send.
            battle.liveResult = latchedBattleLiveResult
          end
          local activeKey = battle.activeSlots and table.concat(battle.activeSlots, ",") or ""
          local pHash = battle.playerPartyPtr and hashRegion(battle.playerPartyPtr, PARTY_STRUCT_SIZE) or ""
          local eHash = battle.enemyPartyPtr and hashRegion(battle.enemyPartyPtr, PARTY_STRUCT_SIZE) or ""
          local paHash = battle.partnerPartyPtr and hashRegion(battle.partnerPartyPtr, PARTY_STRUCT_SIZE) or ""
          local e2Hash = battle.enemy2PartyPtr and hashRegion(battle.enemy2PartyPtr, PARTY_STRUCT_SIZE) or ""
          battleKey = table.concat({
            tostring(battle.dtoAddr),
            tostring(battle.taskFunc),
            tostring(battle.execState),
            tostring(battle.procState),
            battle.inLiveLoop and "1" or "0",
            tostring(battle.battleType),
            tostring(battle.liveResult),
            tostring(battle.dtoResult),
            tostring(battle.caughtBattlerIdx),
            tostring(battle.trainerId),
            tostring(battle.trainerId2),
            tostring(battle.trainerItemsUsed),
            tostring(battle.playerBagConsumableCount),
            activeKey,
            pHash,
            eHash,
            paHash,
            e2Hash,
          }, ":")
        else
          latchedBattleDto = nil
          latchedBattleLiveResult = nil
        end
      end
      if battle == nil and isE4GauntletActive(bossProgressMask) then
        e4HealingItemCount = readE4HealingItemCount(saveLayout.bag)
      end
    end

    flushPendingEdgePayloads()

    local sentinel = table.concat({
      saveLayout and "1" or "0",
      fieldActive and "1" or "0",
      tostring(runningFieldMap),
      tostring(mapHeaderId),
      tostring(tid),
      tostring(sid),
      tostring(badges),
      tostring(bossProgressMask),
      hasPokeballs and "1" or "0",
      e4HealingItemCount == nil and "n" or tostring(e4HealingItemCount),
      repelSteps == nil and "n" or (repelSteps > 0 and "1" or "0"),
      partyHash,
      battleKey,
    }, "|")

    local edgeChanged = sentinel ~= lastSentinel
    local heartbeatDue = (frame - lastSnapshotFrame) >= 180 or frame < lastSnapshotFrame
    local reason = overrideReason
    if not reason then
      if lastSentinel == nil then
        reason = "init"
      elseif edgeChanged then
        reason = "edge"
      elseif heartbeatDue then
        reason = "heartbeat"
      end
    end

    local nowInBattle = battle ~= nil
    local battleJustEnded = lastInBattle and not nowInBattle

    if saveLayout and fieldActive and forcePcBaseline then
      sendPcBoxesIfNeeded(saveLayout, frame, true)
    end

    if reason then
      local partyBin = saveLayout and readBytes(saveLayout.party, PARTY_STRUCT_SIZE) or nil
      local battleJson = "null"
      if battle then
        local pBin = battle.playerPartyPtr and readBytes(battle.playerPartyPtr, PARTY_STRUCT_SIZE) or nil
        local eBin = battle.enemyPartyPtr and readBytes(battle.enemyPartyPtr, PARTY_STRUCT_SIZE) or nil
        local paBin = battle.partnerPartyPtr and readBytes(battle.partnerPartyPtr, PARTY_STRUCT_SIZE) or nil
        local e2Bin = battle.enemy2PartyPtr and readBytes(battle.enemy2PartyPtr, PARTY_STRUCT_SIZE) or nil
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
          .. ',"playerPartyB64":'
          .. jsonStrOrNull(pBin)
          .. ',"enemyPartyB64":'
          .. jsonStrOrNull(eBin)
          .. ',"partnerPartyB64":'
          .. jsonStrOrNull(paBin)
          .. ',"enemy2PartyB64":'
          .. jsonStrOrNull(e2Bin)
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

      local payload = '{"type":"ram_snapshot","profile":"cpud_rev0","epoch":'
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
        .. (saveLayout and (hasPokeballs and "true" or "false") or "null")
        .. ',"e4HealingItemCount":'
        .. (e4HealingItemCount ~= nil and tostring(e4HealingItemCount) or "null")
        .. ',"repelSteps":'
        .. (repelSteps ~= nil and tostring(repelSteps) or "null")
        .. ',"partyB64":'
        .. jsonStrOrNull(partyBin)
        .. ',"battle":'
        .. battleJson
        .. "}"

      local delivered = reason == "heartbeat" and sendJson(payload) or enqueueEdgePayload(payload)
      if delivered or reason ~= "heartbeat" then
        lastSentinel = sentinel
        lastSnapshotFrame = frame
        lastInBattle = nowInBattle
      end
    end

    if saveLayout and fieldActive then
      sendPcBoxesIfNeeded(saveLayout, frame, edgeChanged or battleJustEnded or overrideReason ~= nil)
    end
  end

  local function resolveSafeWriteContext(actionLabel)
    local action = actionLabel or "editing RAM"
    if not ensureMainRam() then
      return nil, false, "Main RAM domain is not ready yet."
    end
    local saveAddr = r32(CPUD_SAVE_PTR)
    local fieldAddr = r32(CPUD_FIELD_PTR)
    local topApp = r32(CPUD_TOP_APP_PTR)
    local saveLayout = validateSaveData(saveAddr)
    if not saveLayout then
      return nil, false, "Load your save in BizHawk before " .. action .. "."
    end
    local fieldActive = isRamPtr(topApp, 0x24)
      and isRamPtr(fieldAddr, 0xC4)
      and r32(topApp + 4) == CPUD_FIELD_MAIN_CB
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
    return saveLayout, true, nil
  end

  local function readBinU16(bin, offset0)
    local b1, b2 = string.byte(bin, offset0 + 1, offset0 + 2)
    return b1 + b2 * 256
  end

  local function readBinU32(bin, offset0)
    local b1, b2, b3, b4 = string.byte(bin, offset0 + 1, offset0 + 4)
    return b1 + b2 * 256 + b3 * 65536 + b4 * 16777216
  end

  local function isGen4StoredSlotEmpty(slotBin)
    return slotBin == CPUD_ALL_ZERO_STORED_MON or slotBin == CPUD_NATIVE_EMPTY_PC_SLOT
  end

  local function isValidGen4Header(slotBin)
    if #slotBin < CPUD_STORED_MON_SIZE then
      return false
    end
    local flags = readBinU16(slotBin, 4)
    return flags <= 3
  end

  local regions = {
    bag = {
      actionLabel = "editing the Bag",
      size = CPUD_BAG_BYTE_SIZE,
      read = function(saveLayout)
        local bin = readBytes(saveLayout.bag, CPUD_BAG_BYTE_SIZE)
        local hash = hashRegion(saveLayout.bag, CPUD_BAG_BYTE_SIZE)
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
    options = {
      actionLabel = "updating Options",
      size = CPUD_OPTIONS_BYTE_SIZE,
      read = function(saveLayout)
        local bin = readBytes(saveLayout.options, CPUD_OPTIONS_BYTE_SIZE)
        local hash = hashRegion(saveLayout.options, CPUD_OPTIONS_BYTE_SIZE)
        return bin, (hash ~= "" and hash or nil), nil
      end,
      validateWrite = function(_, patches, currentBin)
        if #patches ~= 1 or patches[1].offset ~= 0 or #patches[1].bytes ~= CPUD_OPTIONS_BYTE_SIZE then
          return false, "Rejected malformed Options patch."
        end
        local curVal = string.byte(currentBin, 1) + string.byte(currentBin, 2) * 256
        local newVal = string.byte(patches[1].bytes, 1) + string.byte(patches[1].bytes, 2) * 256
        local diff = bxor16(curVal, newVal)
        if diff ~= 0 and diff ~= CPUD_BATTLE_STYLE_MASK then
          return false, "Rejected Options write outside Battle Style bit."
        end
        return true, nil
      end,
      write = function(saveLayout, patches)
        if not writeBytes(saveLayout.options, patches[1].bytes) then
          return false, "Failed writing Options memory."
        end
        return true, nil
      end,
    },
    repel = {
      actionLabel = "updating Repel",
      size = CPUD_REPEL_BYTE_SIZE,
      read = function(saveLayout)
        local bin = readBytes(saveLayout.repel, CPUD_REPEL_BYTE_SIZE)
        local hash = hashRegion(saveLayout.repel, CPUD_REPEL_BYTE_SIZE)
        return bin, (hash ~= "" and hash or nil), nil
      end,
      validateWrite = function(_, patches)
        if #patches ~= 1 or patches[1].offset ~= 0 or #patches[1].bytes ~= CPUD_REPEL_BYTE_SIZE then
          return false, "Rejected malformed Repel patch."
        end
        return true, nil
      end,
      write = function(saveLayout, patches)
        if not writeBytes(saveLayout.repel, patches[1].bytes) then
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
      size = CPUD_TRAINER_BYTE_SIZE,
      read = function(saveLayout)
        local trainerAddr = saveLayout.options + 0x04
        local bin = readBytes(trainerAddr, CPUD_TRAINER_BYTE_SIZE)
        local hash = hashRegion(trainerAddr, CPUD_TRAINER_BYTE_SIZE)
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
          #patch.bytes ~= CPUD_PARTY_MON_SIZE
          or patch.offset < 8
          or ((patch.offset - 8) % CPUD_PARTY_MON_SIZE) ~= 0
          or ((patch.offset - 8) / CPUD_PARTY_MON_SIZE) >= count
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
          #patch.bytes ~= CPUD_STORED_MON_SIZE
          or (patch.offset % CPUD_STORED_MON_SIZE) ~= 0
          or (patch.offset + CPUD_STORED_MON_SIZE) > BOX_SIZE
        then
          return false, "Rejected out-of-bounds or misaligned PC box slot patch."
        end
        local curSlot = currentBin:sub(patch.offset + 1, patch.offset + CPUD_STORED_MON_SIZE)
        local curEmpty = isGen4StoredSlotEmpty(curSlot)
        local newEmpty = isGen4StoredSlotEmpty(patch.bytes)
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
        writeBytes(saveLayout.save + CPUD_FULL_SAVE_REQUIRED_OFFSET, "\1\0\0\0")
        return true, nil
      end,
      postWrite = function(frame)
        local saveAddr = r32(CPUD_SAVE_PTR)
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

  return {
    id = "cpud_rev0",
    errorPrefix = "CPUD RAM probe error",
    pollFrame = pollFrame,
    resetState = function()
      lastSentinel = nil
      lastInBattle = false
      latchedBattleDto = nil
      latchedBattleLiveResult = nil
      forcePcBaseline = true
      lastBoxHashes = {}
      lastBoxNamesHash = nil
      lastCurrentBox = nil
    end,
    resyncState = function()
      -- Preserve active battle identity and outcome latches across PC/parser resyncs.
      lastSentinel = nil
      forcePcBaseline = true
      lastBoxHashes = {}
      lastBoxNamesHash = nil
      lastCurrentBox = nil
    end,
    resolveSafeWriteContext = resolveSafeWriteContext,
    resolveRegion = function(name)
      return regions[name] or pcBoxRegions[name]
    end,
    repel = {
      readSteps = function()
        if not ensureMainRam() then
          return nil
        end
        local saveLayout = validateSaveData(r32(CPUD_SAVE_PTR))
        if not saveLayout then
          return nil
        end
        return r8(saveLayout.repel)
      end,
      writeSteps = function(saveLayout, steps)
        if type(steps) ~= "number" or steps < 0 or steps > 255 or math.floor(steps) ~= steps then
          return false
        end
        if not writeBytes(saveLayout.repel, string.char(steps)) then
          return false
        end
        return r8(saveLayout.repel) == steps
      end,
    },
  }
end
