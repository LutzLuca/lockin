-- Reads optional runtime config from sibling bridge-config.lua.

local config = {}
local scriptSource = debug.getinfo(1, "S").source
local scriptDir = scriptSource:match("^@(.+[\\/])") or ""
local configOk, loaded = pcall(dofile, scriptDir .. "bridge-config.lua")
if configOk and type(loaded) == "table" then
  config = loaded
end

local restorePath = config.restorePath
local memoryProfile = config.profile
local restored = false
local sentHello = false
local lastHeartbeatFrame = -100
local lastSnapshotFrame = -100
local lastPcCheckFrame = -100
local lastFrame = nil
local epoch = 0
local seq = 0
local pendingClose = false
local domainReady = false
local gbaDomainsReady = false

local lastSentinel = nil
local lastInBattle = false
local latchedBattleDto = nil
local latchedBattleLiveResult = nil
local bprdInGame = false
local bprdBattleSeq = 0
local bprdLatchedOutcome = 0
local bprdBattleOutcomeArmed = false
local pendingEdgePayloads = {}
local stateLoadPending = false
local forcePcBaseline = true
local lastBoxHashes = {}
local lastBoxNamesHash = nil
local lastCurrentBox = nil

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
local CPUD_OPTIONS_BYTE_SIZE = 2
local CPUD_BATTLE_STYLE_MASK = 0x0040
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

comm.socketServerSetTimeout(1)

local B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
local b64Chars = {}
for i = 1, 64 do
  b64Chars[i - 1] = B64:sub(i, i)
end

local function base64Encode(data)
  if not data or #data == 0 then
    return ""
  end
  local out = {}
  local outIdx = 0
  local len = #data
  local i = 1
  while i <= len do
    local a = string.byte(data, i) or 0
    local b = i + 1 <= len and string.byte(data, i + 1) or nil
    local c = i + 2 <= len and string.byte(data, i + 2) or nil
    local bv = b or 0
    local cv = c or 0
    local n = a * 65536 + bv * 256 + cv
    local c1 = math.floor(n / 262144) % 64
    local c2 = math.floor(n / 4096) % 64
    local c3 = math.floor(n / 64) % 64
    local c4 = n % 64
    outIdx = outIdx + 1
    out[outIdx] = b64Chars[c1]
      .. b64Chars[c2]
      .. (b and b64Chars[c3] or "=")
      .. (c and b64Chars[c4] or "=")
    i = i + 3
  end
  return table.concat(out)
end

-- Avoid BizHawk's deprecated `bit` library: in BizHawk 2.9+/Lua 5.4 every `bit.bxor` call
-- logs a deprecation warning to the Lua Console and progressively tanks FPS under turbo.
local nativeBxor16 = nil
do
  local okLoad, chunk = pcall(load, "return function(a, b) return (a % 65536) ~ (b % 65536) end")
  if okLoad and type(chunk) == "function" then
    local okRun, fn = pcall(chunk)
    if okRun and type(fn) == "function" then
      nativeBxor16 = fn
    end
  end
end

local function bxor16(a, b)
  if nativeBxor16 then
    return nativeBxor16(a, b)
  end
  local x = a % 65536
  local y = b % 65536
  local res = 0
  local p = 1
  for _ = 1, 16 do
    local xb = x % 2
    local yb = y % 2
    if xb ~= yb then
      res = res + p
    end
    x = math.floor(x / 2)
    y = math.floor(y / 2)
    p = p * 2
  end
  return res
end

local function escapeJson(str)
  if str == nil then
    return ""
  end
  return tostring(str)
    :gsub("\\", "\\\\")
    :gsub('"', '\\"')
    :gsub("\r", "")
    :gsub("\n", " ")
end

local function sendJson(payload)
  local wire = payload .. "\n"
  -- BizHawk SocketServerSend prepends "<byteLen> " before transmitting wire bytes.
  local expectedSent = #tostring(#wire) + 1 + #wire
  local ok, sent = pcall(function()
    return comm.socketServerSend(wire)
  end)
  if not ok then
    return false
  end
  if type(sent) == "number" and sent < expectedSent then
    return false
  end
  return true
end

local function flushPendingEdgePayloads()
  while #pendingEdgePayloads > 0 do
    if not sendJson(pendingEdgePayloads[1]) then
      return false
    end
    table.remove(pendingEdgePayloads, 1)
  end
  return true
end

local function enqueueEdgePayload(payload)
  if #pendingEdgePayloads == 0 and sendJson(payload) then
    return true
  end
  if #pendingEdgePayloads >= 16 then
    table.remove(pendingEdgePayloads, 1)
  end
  pendingEdgePayloads[#pendingEdgePayloads + 1] = payload
  return false
end

local function resetTrackingState()
  lastSentinel = nil
  lastInBattle = false
  latchedBattleDto = nil
  latchedBattleLiveResult = nil
  bprdInGame = false
  bprdLatchedOutcome = 0
  bprdBattleOutcomeArmed = false
  pendingEdgePayloads = {}
  lastFrame = nil
  forcePcBaseline = true
  lastBoxHashes = {}
  lastBoxNamesHash = nil
  lastCurrentBox = nil
end

local function resyncTrackingState()
  -- Preserve active battle identity and outcome latches across PC/parser resyncs.
  lastSentinel = nil
  pendingEdgePayloads = {}
  forcePcBaseline = true
  lastBoxHashes = {}
  lastBoxNamesHash = nil
  lastCurrentBox = nil
end

pcall(function()
  event.onloadstate(function()
    epoch = epoch + 1
    stateLoadPending = true
    resetTrackingState()
  end)
end)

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
  if busAddr == nil or busAddr < RAM_START or (busAddr + 2) > RAM_END then
    return nil
  end
  return memory.read_u16_le(busAddr - RAM_START)
end

local function w16(busAddr, value)
  if busAddr == nil or busAddr < RAM_START or (busAddr + 2) > RAM_END then
    return false
  end
  memory.write_u16_le(busAddr - RAM_START, value)
  return true
end

local function r8(busAddr)
  if busAddr == nil or busAddr < RAM_START or (busAddr + 1) > RAM_END then
    return nil
  end
  return memory.read_u8(busAddr - RAM_START)
end

local function readBytes(busAddr, len)
  if busAddr == nil or busAddr < RAM_START or (busAddr + len) > RAM_END then
    return nil
  end
  local ok, bin = pcall(memory.read_bytes_as_binary_string, busAddr - RAM_START, len)
  if ok and type(bin) == "string" and #bin == len then
    return bin
  end
  return nil
end

local function hashRegion(busAddr, len)
  if busAddr == nil or busAddr < RAM_START or (busAddr + len) > RAM_END then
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
  local p37Size = r32(pages + 37 * 16 + 4)
  local p37Off = r32(pages + 37 * 16 + 8)
  local p37Block = r16(pages + 37 * 16 + 14)

  if
    p1Size == nil
    or p1Size < 0x2C
    or p2Size ~= PARTY_PAGE_SIZE
    or p3Size == nil
    or p3Size < 0x770
    or p4Id ~= 4
    or p4Size == nil
    or p4Size < 0x3AC
    or p6Size ~= 0xA8
    or p20Size ~= 0x1C4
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
    or p37Off == nil
    or (p1Off + p1Size) > SAVE_BODY_SIZE
    or (p2Off + p2Size) > SAVE_BODY_SIZE
    or (p3Off + p3Size) > SAVE_BODY_SIZE
    or (p4Off + p4Size) > SAVE_BODY_SIZE
    or (p6Off + p6Size) > SAVE_BODY_SIZE
    or (p20Off + p20Size) > SAVE_BODY_SIZE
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
  local pcAddr = saveAddr + 0x14 + p37Off
  if
    not isRamPtr(optionsAddr, 0x2C)
    or not isRamPtr(partyAddr, PARTY_STRUCT_SIZE)
    or not isRamPtr(bagAddr, 0x770)
    or not isRamPtr(varsFlagsAddr, 0x3AC)
    or not isRamPtr(locAddr, 0xA8)
    or not isRamPtr(recordsAddr, 0x1C4)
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
    pc = pcAddr,
  }
end

-- Verified against pret/pokeplatinum generated/vars_flags.txt & CPUD rev 0:
-- VarsFlags = u16 vars[0x120] (0x000..0x23F) + u8 flags[0x16C] (0x240..0x3AB), total 0x3AC bytes.
local function readCpudBossProgressMask(vf)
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
  if not isRamPtr(bagAddr, 0x770) then
    return nil
  end
  return readBagPocketTotal(bagAddr, BAG_MEDICINE_OFFSET, BAG_MEDICINE_SLOTS)
    + readBagPocketTotal(bagAddr, BAG_BERRIES_OFFSET, BAG_BERRIES_SLOTS)
    + readBagPocketTotal(bagAddr, BAG_BATTLE_ITEMS_OFFSET, BAG_BATTLE_ITEMS_SLOTS)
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
  local activeBagPtr = isRamPtr(battleBagPtr, 0x770) and battleBagPtr or saveLayout.bag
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

local function jsonStrOrNull(bin)
  if not bin then
    return "null"
  end
  return '"' .. base64Encode(bin) .. '"'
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

  seq = seq + 1
  local payload = '{"type":"pc_boxes_delta","profile":"cpud_rev0","epoch":'
    .. tostring(epoch)
    .. ',"seq":'
    .. tostring(seq)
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

local function pollCpudFrame(frame, overrideReason)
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
  local mapHeaderId, warpId, posX, posZ, facing = 0, 0, 0, 0, 0
  local partyHash = ""
  local battle = nil
  local battleKey = "none"

  if saveLayout then
    tid = r16(saveLayout.save + 0x8C) or 0
    sid = r16(saveLayout.save + 0x8E) or 0
    badges = r8(saveLayout.save + 0x96) or 0
    bossProgressMask = readCpudBossProgressMask(saveLayout.varsFlags)
    hasPokeballs = readHasPokeballs(saveLayout.bag)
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

    seq = seq + 1
    local payload = '{"type":"ram_snapshot","profile":"cpud_rev0","epoch":'
      .. tostring(epoch)
      .. ',"seq":'
      .. tostring(seq)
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

local BPRD_EWRAM_START = 0x02000000
local BPRD_EWRAM_END = 0x02040000
local BPRD_IWRAM_START = 0x03000000
local BPRD_IWRAM_END = 0x03008000
local BPRD_SB1_PTR = 0x03004F58
local BPRD_SB2_PTR = 0x03004F5C
local BPRD_PC_PTR = 0x03004F60
local BPRD_SB1_BASE = 0x0202552C
local BPRD_SB2_BASE = 0x02024588
local BPRD_PC_BASE = 0x02029314
local BPRD_SB1_SIZE = 0x3D68
local BPRD_SB2_SIZE = 0x0F24
local BPRD_PC_SIZE = 0x83D0
local BPRD_MAIN_ADDR = 0x03003040
local BPRD_TASKS_ADDR = 0x03004FE0
local BPRD_LOCK_FIELD_CONTROLS = 0x03000F9C
local BPRD_SCRIPT_CTX_STATUS = 0x03000EA8
local BPRD_SCRIPT_CTX1_MODE = 0x03000EB1
local BPRD_SCRIPT_CTX2_MODE = 0x03000F29
local BPRD_FIELD_CB = 0x03004F70
local BPRD_FIELD_CB2 = 0x03004F74
local BPRD_PALETTE_FADE_ACTIVE = 0x02037ABF
local BPRD_START_MENU_WIN_ID = 0x0203ABE0
local BPRD_BAG_MENU_OPEN = 0x0203AD01
local BPRD_QUEST_LOG_STATE = 0x0203ADFA
local BPRD_HELP_SYSTEM_ACTIVE = 0x0203F177
local BPRD_HELP_SYSTEM_STATE = 0x0203F18D
local BPRD_PLAYER_PARTY_COUNT = 0x02024029
local BPRD_PLAYER_PARTY = 0x02024284
local BPRD_ENEMY_PARTY_COUNT = 0x0202402A
local BPRD_ENEMY_PARTY = 0x0202402C
local BPRD_PARTY_BUFFER_SIZE = 600
local BPRD_BATTLE_TYPE_FLAGS = 0x02022B4C
local BPRD_BATTLE_OUTCOME = 0x02023E8A
local BPRD_BATTLERS_COUNT = 0x02023BCC
local BPRD_BATTLER_PARTY_INDEXES = 0x02023BCE
local BPRD_BATTLE_STRUCT_PTR = 0x02023FE8
local BPRD_BATTLE_RESOURCES_PTR = 0x02023FF4
local BPRD_BATTLER_TARGET = 0x02023D6C
local BPRD_TRAINER_OPPONENT_A = 0x020386AE
local BPRD_SB1_FLAGS_OFFSET = 0xEE0
local BPRD_TRAINER_FLAGS_START = 0x500
local BPRD_CB1_OVERWORLD = 0x08056555
local BPRD_CB2_OVERWORLD_BASIC = 0x080565C9
local BPRD_CB2_OVERWORLD = 0x080565D5
local BPRD_CB2_INIT_TITLE = 0x08078879
local BPRD_CB2_TITLE_RUN = 0x08078B01
local BPRD_CB2_INIT_MAIN_MENU = 0x0800C281
local BPRD_CB2_MAIN_MENU = 0x0800C255
local BPRD_CB2_INIT_BATTLE = 0x0800FD21
local BPRD_CB2_INIT_BATTLE_INT = 0x0800FDA9
local BPRD_CB2_HANDLE_START_BATTLE = 0x0801048D
local BPRD_CB2_BATTLE_MAIN = 0x08011085
local BPRD_CB1_BATTLE_MAIN = 0x08012369
local BPRD_TASK_BATTLE_START = 0x0807F585
local BPRD_TASK_START_MENU = 0x0806F155
local BPRD_TASK_FISHING = 0x0805D305
local BPRD_TASK_POKE_STORAGE = 0x0808D3D5
local BPRD_TEACHY_TV_CODE_START = 0x0815A840
local BPRD_TEACHY_TV_CODE_END = 0x0815C000
local BPRD_BAG_BASE_OFFSET = 0x310
local BPRD_BAG_BYTE_SIZE = 0x2E8
local BPRD_OPTIONS_SB2_OFFSET = 0x14
local BPRD_OPTIONS_BYTE_SIZE = 2
local BPRD_BATTLE_STYLE_MASK = 0x0200
local BPRD_BOX_SIZE = 2400
local BPRD_BOX_COUNT = 14
local BPRD_BOX_NAMES_OFFSET = 0x8344
local BPRD_BOX_NAMES_SIZE = 14 * 9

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
  if busAddr >= BPRD_EWRAM_START and (busAddr + extent) <= BPRD_EWRAM_END then
    return "EWRAM", busAddr - BPRD_EWRAM_START
  end
  if busAddr >= BPRD_IWRAM_START and (busAddr + extent) <= BPRD_IWRAM_END then
    return "IWRAM", busAddr - BPRD_IWRAM_START
  end
  return nil, nil
end

local function isEwramPtr(addr, size)
  local extent = size or 4
  return addr ~= nil and addr >= BPRD_EWRAM_START and (addr % 4) == 0 and (addr + extent) <= BPRD_EWRAM_END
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

local function grs16(busAddr)
  local v = gr16(busAddr)
  if v == nil then
    return nil
  end
  return v >= 32768 and (v - 65536) or v
end

local function gw16(busAddr, value)
  local dom, off = gbaResolve(busAddr, 2)
  if not dom then
    return false
  end
  memory.write_u16_le(off, value, dom)
  return true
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

local function validateBprdSaveData()
  local sb1 = gr32(BPRD_SB1_PTR)
  local sb2 = gr32(BPRD_SB2_PTR)
  local pc = gr32(BPRD_PC_PTR)
  if not isEwramPtr(sb1, BPRD_SB1_SIZE) or not isEwramPtr(sb2, BPRD_SB2_SIZE) or not isEwramPtr(pc, BPRD_PC_SIZE) then
    return nil
  end
  -- SetSaveBlocksPointers shifts SB1, SB2, and PokemonStorage by the same (Random() & 0x7C) offset.
  local shift = sb1 - BPRD_SB1_BASE
  if shift < 0 or shift > 0x7C or (shift % 4) ~= 0 then
    return nil
  end
  if sb2 ~= (BPRD_SB2_BASE + shift) or pc ~= (BPRD_PC_BASE + shift) then
    return nil
  end
  local encKey = gr32(sb2 + 0xF20) or 0
  return {
    sb1 = sb1,
    sb2 = sb2,
    pc = pc,
    bag = sb1 + BPRD_BAG_BASE_OFFSET,
    options = sb2 + BPRD_OPTIONS_SB2_OFFSET,
    keyLo = encKey % 65536,
  }
end

local function readBprdBossProgressMask(saveLayout)
  local flagsBase = saveLayout.sb1 + BPRD_SB1_FLAGS_OFFSET
  local function flagSet(flagId)
    local b = gr8(flagsBase + math.floor(flagId / 8)) or 0
    return (math.floor(b / (2 ^ (flagId % 8))) % 2) == 1
  end
  local function anyTrainerDefeated(a, b, c)
    return flagSet(BPRD_TRAINER_FLAGS_START + a)
      or (b ~= nil and flagSet(BPRD_TRAINER_FLAGS_START + b))
      or (c ~= nil and flagSet(BPRD_TRAINER_FLAGS_START + c))
  end
  -- FLAG_SYS_GAME_CLEAR (0x82C) persists after Hall of Fame, whereas FLAG_DEFEATED_LORELEI..CHAMP clear on HoF/wipe.
  local gameClear = flagSet(0x82C)
  local mask = 0
  if anyTrainerDefeated(332, 333, 334) then mask = mask + 1 end        -- bit 0: Rival Cerulean
  if anyTrainerDefeated(426, 427, 428) then mask = mask + 2 end        -- bit 1: Rival S.S. Anne
  if anyTrainerDefeated(429, 430, 431) then mask = mask + 4 end        -- bit 2: Rival Pokemon Tower
  if flagSet(BPRD_TRAINER_FLAGS_START + 348) then mask = mask + 8 end  -- bit 3: Giovanni Hideout
  if anyTrainerDefeated(432, 433, 434) then mask = mask + 16 end       -- bit 4: Rival Silph Co.
  if flagSet(BPRD_TRAINER_FLAGS_START + 349) then mask = mask + 32 end -- bit 5: Giovanni Silph Co.
  if anyTrainerDefeated(435, 436, 437) then mask = mask + 64 end       -- bit 6: Rival Route 22 Late
  if gameClear or flagSet(0x4B8) then mask = mask + 128 end            -- bit 7: Lorelei (E4 #1)
  if gameClear or flagSet(0x4B9) then mask = mask + 256 end            -- bit 8: Bruno (E4 #2)
  if gameClear or flagSet(0x4BA) then mask = mask + 512 end            -- bit 9: Agatha (E4 #3)
  if gameClear or flagSet(0x4BB) then mask = mask + 1024 end           -- bit 10: Lance (E4 #4)
  if gameClear or flagSet(0x4BC) then mask = mask + 2048 end           -- bit 11: Champion
  if anyTrainerDefeated(329, 330, 331) then mask = mask + 4096 end     -- bit 12: Rival Route 22 Early (optional)
  return mask
end

local function readBprdHasPokeballs(saveLayout)
  local pocket = saveLayout.sb1 + 0x430
  local keyLo = saveLayout.keyLo
  for i = 0, 12 do
    local itemId = gr16(pocket + i * 4) or 0
    if itemId >= 1 and itemId <= 12 then
      local qty = bxor16(gr16(pocket + i * 4 + 2) or 0, keyLo)
      if qty >= 1 and qty <= 999 then
        return true
      end
    end
  end
  return false
end

local function readBprdBattleConsumableCount(saveLayout)
  local keyLo = saveLayout.keyLo
  local total = 0
  -- Medicine (13..45) and X-stat/battle items (73..79) live in bagPocket_Items (+0x310, 42 slots).
  local itemsPocket = saveLayout.sb1 + 0x310
  for i = 0, 41 do
    local itemId = gr16(itemsPocket + i * 4) or 0
    if (itemId >= 13 and itemId <= 45) or (itemId >= 73 and itemId <= 79) then
      local qty = bxor16(gr16(itemsPocket + i * 4 + 2) or 0, keyLo)
      if qty >= 1 and qty <= 999 then
        total = total + qty
      end
    end
  end
  -- Berries (133..175) live in bagPocket_Berries (+0x54C, 43 slots).
  local berriesPocket = saveLayout.sb1 + 0x54C
  for i = 0, 42 do
    local itemId = gr16(berriesPocket + i * 4) or 0
    if itemId >= 133 and itemId <= 175 then
      local qty = bxor16(gr16(berriesPocket + i * 4 + 2) or 0, keyLo)
      if qty >= 1 and qty <= 999 then
        total = total + qty
      end
    end
  end
  return total
end

local function hasActiveBprdTask(targetFuncs)
  for i = 0, 15 do
    local base = BPRD_TASKS_ADDR + i * 0x28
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

local BPRD_BLOCKING_BAG_TASKS = {
  [BPRD_TASK_START_MENU] = true,
  [BPRD_TASK_FISHING] = true,
  [BPRD_TASK_BATTLE_START] = true,
  [BPRD_TASK_POKE_STORAGE] = true,
}

local function isBprdTeachyTvAddr(addr)
  return addr ~= nil and addr >= BPRD_TEACHY_TV_CODE_START and addr < BPRD_TEACHY_TV_CODE_END
end

local function isBprdTeachyTvActive(cb2, savedCb, isBattleCb)
  if isBprdTeachyTvAddr(cb2) then
    return true
  end
  if isBattleCb then
    if isBprdTeachyTvAddr(savedCb) then
      return true
    end
    local bType = gr32(BPRD_BATTLE_TYPE_FLAGS) or 0
    if math.floor(bType / 0x10000) % 2 == 1 then
      return true
    end
  end
  return false
end

local function inspectBprdBattle(saveLayout, cb1, cb2, inBattleBit, mapGroup, mapNum)
  local battleStruct = gr32(BPRD_BATTLE_STRUCT_PTR)
  local battleActive = inBattleBit and isEwramPtr(battleStruct, 0x100)
  if not battleActive then
    return nil
  end

  local battleType = gr32(BPRD_BATTLE_TYPE_FLAGS) or 0
  local outcome = gr8(BPRD_BATTLE_OUTCOME) or 0
  local battlersCount = gr8(BPRD_BATTLERS_COUNT) or 0
  local inLiveLoop = cb1 == BPRD_CB1_BATTLE_MAIN
    and cb2 == BPRD_CB2_BATTLE_MAIN
    and battlersCount >= 2
    and battlersCount <= 4

  if not lastInBattle then
    bprdBattleSeq = bprdBattleSeq + 1
    bprdLatchedOutcome = 0
    -- On normal battle entry (inLiveLoop == false), gBattleOutcome still retains the previous
    -- battle's result until BattleMainCB2 clears it to 0.
    bprdBattleOutcomeArmed = inLiveLoop
  elseif bprdLatchedOutcome ~= 0 and outcome == 0 and inLiveLoop then
    bprdBattleSeq = bprdBattleSeq + 1
    bprdLatchedOutcome = 0
    bprdBattleOutcomeArmed = true
  end
  if outcome == 0 then
    bprdBattleOutcomeArmed = true
  end
  if bprdBattleOutcomeArmed then
    if outcome ~= 0 then
      bprdLatchedOutcome = outcome
    elseif bprdLatchedOutcome ~= 0 then
      outcome = bprdLatchedOutcome
    end
  else
    outcome = 0
  end

  local activeSlots = nil
  if inLiveLoop then
    activeSlots = {
      gr16(BPRD_BATTLER_PARTY_INDEXES) or 6,
      gr16(BPRD_BATTLER_PARTY_INDEXES + 2) or 6,
      gr16(BPRD_BATTLER_PARTY_INDEXES + 4) or 6,
      gr16(BPRD_BATTLER_PARTY_INDEXES + 6) or 6,
    }
  end

  local isTrainerBattle = math.floor(battleType / 8) % 2 == 1
  local trainerId = nil
  local trainerItemsUsed = nil
  if isTrainerBattle then
    local rawTid = gr16(BPRD_TRAINER_OPPONENT_A) or 0
    if rawTid > 0 and rawTid < 1000 then
      trainerId = rawTid
    end
    local resPtr = gr32(BPRD_BATTLE_RESOURCES_PTR)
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

  local caughtBattlerIdx = ((outcome % 128) == 7) and (gr8(BPRD_BATTLER_TARGET) or 1) or 0
  local enemyPartyCount = gr8(BPRD_ENEMY_PARTY_COUNT) or 0
  if enemyPartyCount > 6 then
    enemyPartyCount = 0
  end

  return {
    battleInstanceId = bprdBattleSeq,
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
    playerBagConsumableCount = isTrainerBattle and readBprdBattleConsumableCount(saveLayout) or nil,
    enemyPartyCount = enemyPartyCount,
  }
end

local function sendBprdPcBoxesIfNeeded(saveLayout, frame, forceCheck)
  if not forceCheck and not forcePcBaseline and (frame - lastPcCheckFrame) < 60 and frame >= lastPcCheckFrame then
    return
  end
  lastPcCheckFrame = frame

  local pc = saveLayout.pc
  local currentBox = gr8(pc) or 0
  if currentBox >= BPRD_BOX_COUNT then
    return
  end
  local namesHash = gHashRegion(pc + BPRD_BOX_NAMES_OFFSET, BPRD_BOX_NAMES_SIZE)
  local newHashes = {}
  local changedBoxes = {}

  for box = 0, BPRD_BOX_COUNT - 1 do
    local boxAddr = pc + 4 + box * BPRD_BOX_SIZE
    local h = gHashRegion(boxAddr, BPRD_BOX_SIZE)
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
    local bin = gReadBytes(pc + 4 + box * BPRD_BOX_SIZE, BPRD_BOX_SIZE)
    if not bin then
      return
    end
    boxItems[#boxItems + 1] = '{"index":' .. tostring(box) .. ',"dataB64":"' .. base64Encode(bin) .. '"}'
  end

  local boxNamesJson = "null"
  if namesChanged then
    local namesBin = gReadBytes(pc + BPRD_BOX_NAMES_OFFSET, BPRD_BOX_NAMES_SIZE)
    if not namesBin then
      return
    end
    boxNamesJson = '"' .. base64Encode(namesBin) .. '"'
  end

  seq = seq + 1
  local payload = '{"type":"pc_boxes_delta","profile":"bprd_rev0","epoch":'
    .. tostring(epoch)
    .. ',"seq":'
    .. tostring(seq)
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

local function isBprdHelpSystemActive()
  return (gr8(BPRD_HELP_SYSTEM_ACTIVE) or 0) ~= 0 or (gr8(BPRD_HELP_SYSTEM_STATE) or 0) ~= 0
end

local function isBprdOldManTutorialActive(isBattleCb)
  if not isBattleCb then
    return false
  end
  local bType = gr32(BPRD_BATTLE_TYPE_FLAGS) or 0
  return math.floor(bType / 0x4000) % 2 == 1
end

local function pollBprdFrame(frame, overrideReason)
  if not ensureGbaDomains() then
    return
  end

  local saveLayout = validateBprdSaveData()
  local cb1 = gr32(BPRD_MAIN_ADDR) or 0
  local cb2 = gr32(BPRD_MAIN_ADDR + 4) or 0
  local savedCb = gr32(BPRD_MAIN_ADDR + 8) or 0
  local inBattleByte = gr8(BPRD_MAIN_ADDR + 0x439) or 0
  local inBattleBit = math.floor(inBattleByte / 2) % 2 == 1
  local questLogState = gr8(BPRD_QUEST_LOG_STATE) or 0
  local questLogPlayback = questLogState == 2 or questLogState == 3
  local isTitleOrMenu = cb2 == BPRD_CB2_INIT_TITLE
    or cb2 == BPRD_CB2_TITLE_RUN
    or cb2 == BPRD_CB2_INIT_MAIN_MENU
    or cb2 == BPRD_CB2_MAIN_MENU
  local isOverworldCb = cb1 == BPRD_CB1_OVERWORLD
    and (cb2 == BPRD_CB2_OVERWORLD or cb2 == BPRD_CB2_OVERWORLD_BASIC)
  local isBattleCb = inBattleBit
    or cb1 == BPRD_CB1_BATTLE_MAIN
    or cb2 == BPRD_CB2_INIT_BATTLE
    or cb2 == BPRD_CB2_INIT_BATTLE_INT
    or cb2 == BPRD_CB2_HANDLE_START_BATTLE
    or cb2 == BPRD_CB2_BATTLE_MAIN
  local teachyTvActive = isBprdTeachyTvActive(cb2, savedCb, isBattleCb)
  local oldManTutorialActive = isBprdOldManTutorialActive(isBattleCb)
  local helpActive = isBprdHelpSystemActive()

  if not saveLayout or isTitleOrMenu or questLogPlayback then
    bprdInGame = false
  elseif cb1 == BPRD_CB1_OVERWORLD or isBattleCb then
    bprdInGame = true
  end

  local liveSave = (saveLayout ~= nil and not questLogPlayback) and saveLayout or nil
  local fieldActive = liveSave ~= nil and bprdInGame
  local inOverworld = fieldActive and isOverworldCb and not isBattleCb and not teachyTvActive and not helpActive
  local tid, sid, badges, bossProgressMask = 0, 0, 0, 0
  local hasPokeballs = nil
  local mapGroup, mapNum, posX, posY = 0, 0, 0, 0
  local partyCount = 0
  local partyHash = ""
  local battle = nil
  local battleKey = "none"

  if liveSave then
    tid = gr16(liveSave.sb2 + 0x0A) or 0
    sid = gr16(liveSave.sb2 + 0x0C) or 0
    badges = gr8(liveSave.sb1 + 0xFE4) or 0
    bossProgressMask = readBprdBossProgressMask(liveSave)
    if not teachyTvActive and not oldManTutorialActive then
      hasPokeballs = readBprdHasPokeballs(liveSave)
    end
    posX = grs16(liveSave.sb1 + 0x00) or 0
    posY = grs16(liveSave.sb1 + 0x02) or 0
    mapGroup = gr8(liveSave.sb1 + 0x04) or 0
    mapNum = gr8(liveSave.sb1 + 0x05) or 0

    if fieldActive then
      if not teachyTvActive then
        partyCount = gr8(BPRD_PLAYER_PARTY_COUNT) or 0
        if partyCount > 6 then
          partyCount = 0
        end
        partyHash = gHashRegion(BPRD_PLAYER_PARTY, BPRD_PARTY_BUFFER_SIZE)
      end
      battle = inspectBprdBattle(liveSave, cb1, cb2, inBattleBit, mapGroup, mapNum)
      if battle then
        local activeKey = battle.activeSlots and table.concat(battle.activeSlots, ",") or ""
        local eHash = gHashRegion(BPRD_ENEMY_PARTY, BPRD_PARTY_BUFFER_SIZE)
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
          eHash,
        }, ":")
      else
        bprdLatchedOutcome = 0
        bprdBattleOutcomeArmed = false
      end
    else
      bprdLatchedOutcome = 0
      bprdBattleOutcomeArmed = false
    end
  end

  flushPendingEdgePayloads()

  local sentinel = table.concat({
    liveSave and "1" or "0",
    fieldActive and "1" or "0",
    inOverworld and "1" or "0",
    teachyTvActive and "1" or "0",
    tostring(mapGroup),
    tostring(mapNum),
    tostring(tid),
    tostring(sid),
    tostring(badges),
    tostring(bossProgressMask),
    hasPokeballs == nil and "n" or (hasPokeballs and "1" or "0"),
    tostring(partyCount),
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

  if liveSave and fieldActive and not teachyTvActive and forcePcBaseline then
    sendBprdPcBoxesIfNeeded(liveSave, frame, true)
  end

  if reason then
    local partyBin = (liveSave and fieldActive and not teachyTvActive)
        and gReadBytes(BPRD_PLAYER_PARTY, BPRD_PARTY_BUFFER_SIZE)
      or nil
    local battleJson = "null"
    if battle then
      local enemyBin = gReadBytes(BPRD_ENEMY_PARTY, BPRD_PARTY_BUFFER_SIZE)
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
        .. jsonStrOrNull(enemyBin)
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

    seq = seq + 1
    local payload = '{"type":"ram_snapshot","profile":"bprd_rev0","epoch":'
      .. tostring(epoch)
      .. ',"seq":'
      .. tostring(seq)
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
      .. ',"partyCount":'
      .. tostring(partyCount)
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

  if liveSave and fieldActive and not teachyTvActive then
    local forcePc = battleJustEnded
      or overrideReason ~= nil
      or (edgeChanged and battle ~= nil and (battle.outcome % 128) == 7)
    sendBprdPcBoxesIfNeeded(liveSave, frame, forcePc)
  end
end

local function resolveCpudBagContext(actionLabel)
  local action = actionLabel or "editing the Bag"
  if memoryProfile ~= "cpud_rev0" then
    return nil, false, "Safe RAM writes are only supported for German Platinum (CPUD rev 0)."
  end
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

local ALLOWED_BAG_POCKETS = {
  [0x000] = { capacity = 165, maxQty = 999 }, -- Items
  [0x35C] = { capacity = 100, maxQty = 99 }, -- TMs & HMs
  [0x51C] = { capacity = 40, maxQty = 999 }, -- Medicine
  [0x5BC] = { capacity = 64, maxQty = 999 }, -- Berries
  [0x6BC] = { capacity = 15, maxQty = 999 }, -- Poké Balls
  [0x6F8] = { capacity = 30, maxQty = 999 }, -- Battle Items
}

local ALLOWED_BPRD_BAG_POCKETS = {
  [0x000] = { capacity = 42, maxQty = 999 }, -- Items
  [0x120] = { capacity = 13, maxQty = 999 }, -- Poké Balls
  [0x154] = { capacity = 58, maxQty = 999 }, -- TMs & HMs
  [0x23C] = { capacity = 43, maxQty = 999 }, -- Berries
}

local function resolveBprdBagContext(actionLabel)
  local action = actionLabel or "editing the Bag"
  if memoryProfile ~= "bprd_rev0" then
    return nil, false, "Safe RAM writes are only supported for German Platinum (CPUD rev 0) and German FireRed (BPRD rev 0)."
  end
  if not ensureGbaDomains() then
    return nil, false, "GBA RAM domains are not ready yet."
  end
  local saveLayout = validateBprdSaveData()
  if not saveLayout then
    return nil, false, "Load your save in BizHawk before " .. action .. "."
  end
  local cb1 = gr32(BPRD_MAIN_ADDR) or 0
  local cb2 = gr32(BPRD_MAIN_ADDR + 4) or 0
  local savedCb = gr32(BPRD_MAIN_ADDR + 8) or 0
  local inBattleByte = gr8(BPRD_MAIN_ADDR + 0x439) or 0
  local inBattleBit = math.floor(inBattleByte / 2) % 2 == 1
  local questLogState = gr8(BPRD_QUEST_LOG_STATE) or 0
  if questLogState == 2 or questLogState == 3 then
    -- Suppress replay SaveBlock1 contents during Quest Log flashback.
    return nil, false, "Finish the Quest Log recap before " .. action .. "."
  end
  local isBattleCb = inBattleBit
    or cb1 == BPRD_CB1_BATTLE_MAIN
    or cb2 == BPRD_CB2_BATTLE_MAIN
    or cb2 == BPRD_CB2_INIT_BATTLE
    or cb2 == BPRD_CB2_INIT_BATTLE_INT
    or cb2 == BPRD_CB2_HANDLE_START_BATTLE
  if isBprdTeachyTvActive(cb2, savedCb, isBattleCb) then
    return nil, false, "Finish the Teachy TV tutorial before " .. action .. "."
  end
  if isBprdOldManTutorialActive(isBattleCb) then
    return nil, false, "Finish the catching tutorial before " .. action .. "."
  end
  if isBprdHelpSystemActive() then
    return saveLayout, false, "Close the Help screen before " .. action .. "."
  end
  if isBattleCb then
    return saveLayout, false, "Finish the current battle before " .. action .. "."
  end
  if
    cb2 == BPRD_CB2_INIT_TITLE
    or cb2 == BPRD_CB2_TITLE_RUN
    or cb2 == BPRD_CB2_INIT_MAIN_MENU
    or cb2 == BPRD_CB2_MAIN_MENU
    or not bprdInGame
  then
    return saveLayout, false, "Enter the overworld before " .. action .. "."
  end
  if cb1 ~= BPRD_CB1_OVERWORLD or cb2 ~= BPRD_CB2_OVERWORLD then
    return saveLayout, false, "Close in-game menus, shops, or dialogues before " .. action .. "."
  end
  local controlsLocked = (gr8(BPRD_LOCK_FIELD_CONTROLS) or 1) ~= 0
  local globalCtxStatus = gr8(BPRD_SCRIPT_CTX_STATUS) or 0
  local globalCtxMode = gr8(BPRD_SCRIPT_CTX1_MODE) or 1
  local immCtxMode = gr8(BPRD_SCRIPT_CTX2_MODE) or 1
  local fadeActive = math.floor((gr8(BPRD_PALETTE_FADE_ACTIVE) or 0) / 128) % 2 == 1
  local fieldCb = gr32(BPRD_FIELD_CB) or 0
  local fieldCb2 = gr32(BPRD_FIELD_CB2) or 0
  local startMenuWin = gr8(BPRD_START_MENU_WIN_ID) or 0
  local bagOpen = (gr8(BPRD_BAG_MENU_OPEN) or 0) ~= 0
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
    or hasActiveBprdTask(BPRD_BLOCKING_BAG_TASKS)
  then
    return saveLayout, false, "Close in-game menus, shops, or dialogues before " .. action .. "."
  end
  return saveLayout, true, nil
end

local function readBagContextForActiveProfile()
  if memoryProfile == "cpud_rev0" then
    local saveLayout, canEdit, reason = resolveCpudBagContext()
    if not saveLayout then
      return nil, nil, nil, false, reason
    end
    local bagBin = readBytes(saveLayout.bag, 0x770)
    local bagHash = hashRegion(saveLayout.bag, 0x770)
    return bagBin, (bagHash ~= "" and bagHash or nil), nil, canEdit, reason
  elseif memoryProfile == "bprd_rev0" then
    local saveLayout, canEdit, reason = resolveBprdBagContext()
    if not saveLayout then
      return nil, nil, nil, false, reason
    end
    local bagBin = gReadBytes(saveLayout.bag, BPRD_BAG_BYTE_SIZE)
    local rawHash = gHashRegion(saveLayout.bag, BPRD_BAG_BYTE_SIZE)
    local bagHash = rawHash ~= "" and (rawHash .. "_" .. tostring(saveLayout.keyLo)) or nil
    return bagBin, bagHash, saveLayout.keyLo, canEdit, reason
  end
  return nil, nil, nil, false, "Bag editing is not supported for this ROM."
end

local function sendBagData(reqId, bagBin, bagHash, bagKey, canEdit, reason)
  local bagHashJson = bagHash and ('"' .. escapeJson(bagHash) .. '"') or "null"
  local bagKeyJson = bagKey ~= nil and tostring(bagKey) or "null"
  local reasonJson = reason and ('"' .. escapeJson(reason) .. '"') or "null"
  sendJson(
    '{"type":"bag_data","reqId":"'
      .. escapeJson(reqId)
      .. '","epoch":'
      .. tostring(epoch)
      .. ',"bagHash":'
      .. bagHashJson
      .. ',"bagKey":'
      .. bagKeyJson
      .. ',"canEdit":'
      .. (canEdit and "true" or "false")
      .. ',"reason":'
      .. reasonJson
      .. ',"bagB64":'
      .. jsonStrOrNull(bagBin)
      .. "}"
  )
end

local function sendBagError(reqId, message)
  sendJson(
    '{"type":"bag_error","reqId":"'
      .. escapeJson(reqId)
      .. '","message":"'
      .. escapeJson(message)
      .. '"}'
  )
end

local function handleWriteBag(payload)
  local sep1 = payload:find("|", 1, true)
  if not sep1 then
    return
  end
  local reqId = payload:sub(1, sep1 - 1)
  local sep2 = payload:find("|", sep1 + 1, true)
  local sep3 = sep2 and payload:find("|", sep2 + 1, true) or nil
  if not sep2 or not sep3 then
    sendBagError(reqId, "Malformed Bag write command.")
    return
  end
  local expectedEpoch = tonumber(payload:sub(sep1 + 1, sep2 - 1))
  local expectedBagHash = payload:sub(sep2 + 1, sep3 - 1)
  local rest = payload:sub(sep3 + 1)

  local isBprd = memoryProfile == "bprd_rev0"
  local saveLayout, canEdit, reason
  if isBprd then
    saveLayout, canEdit, reason = resolveBprdBagContext()
  else
    saveLayout, canEdit, reason = resolveCpudBagContext()
  end
  if not saveLayout or not canEdit then
    sendBagError(reqId, reason or "Cannot edit Bag right now.")
    return
  end

  if expectedEpoch == nil or expectedEpoch ~= epoch then
    sendBagError(reqId, "Savestate changed before Bag edit applied. Refresh and retry.")
    return
  end

  local currentBagHash
  if isBprd then
    local rawHash = gHashRegion(saveLayout.bag, BPRD_BAG_BYTE_SIZE)
    currentBagHash = rawHash ~= "" and (rawHash .. "_" .. tostring(saveLayout.keyLo)) or ""
  else
    currentBagHash = hashRegion(saveLayout.bag, 0x770)
  end
  if expectedBagHash == "" or currentBagHash == "" or currentBagHash ~= expectedBagHash then
    sendBagError(reqId, "Bag changed in-game before edit applied. Refresh and retry.")
    return
  end

  local allowedPockets = isBprd and ALLOWED_BPRD_BAG_POCKETS or ALLOWED_BAG_POCKETS
  local maxItemId = isBprd and 374 or 512

  local parsedPatches = {}
  for segment in (rest .. "|"):gmatch("([^|]*)|") do
    if segment ~= "" then
      local offStr, capStr, entriesStr = segment:match("^(%d+):(%d+):(.*)$")
      local offset = tonumber(offStr)
      local capacity = tonumber(capStr)
      local pocketRule = offset and allowedPockets[offset] or nil
      if not offset or not capacity or not pocketRule or pocketRule.capacity ~= capacity then
        sendBagError(reqId, "Rejected unsupported Bag pocket offset or capacity.")
        return
      end
      local slots = {}
      if entriesStr ~= "" then
        for pair in (entriesStr .. ";"):gmatch("([^;]*);") do
          if pair ~= "" then
            local idStr, qtyStr = pair:match("^(%d+),(%d+)$")
            local itemId = tonumber(idStr)
            local qty = tonumber(qtyStr)
            if not itemId or not qty or itemId < 1 or itemId > maxItemId or qty < 1 or qty > pocketRule.maxQty then
              sendBagError(reqId, "Rejected invalid item ID or quantity.")
              return
            end
            slots[#slots + 1] = { itemId = itemId, qty = qty }
          end
        end
      end
      if #slots > capacity then
        sendBagError(reqId, "Bag pocket patch exceeds pocket capacity.")
        return
      end
      parsedPatches[#parsedPatches + 1] = {
        offset = offset,
        capacity = capacity,
        slots = slots,
      }
    end
  end

  if #parsedPatches == 0 then
    local bagBin, bagHash, bagKey, okEdit, msg = readBagContextForActiveProfile()
    sendBagData(reqId, bagBin, bagHash, bagKey, okEdit, msg)
    return
  end

  for i = 1, #parsedPatches do
    local patch = parsedPatches[i]
    local pocketAddr = saveLayout.bag + patch.offset
    for slotIdx = 0, patch.capacity - 1 do
      local entry = patch.slots[slotIdx + 1]
      local itemId = entry and entry.itemId or 0
      local qty = entry and entry.qty or 0
      if isBprd then
        local encQty = bxor16(qty, saveLayout.keyLo)
        if not gw16(pocketAddr + slotIdx * 4, itemId) or not gw16(pocketAddr + slotIdx * 4 + 2, encQty) then
          sendBagError(reqId, "Failed writing Bag memory.")
          return
        end
      else
        if not w16(pocketAddr + slotIdx * 4, itemId) or not w16(pocketAddr + slotIdx * 4 + 2, qty) then
          sendBagError(reqId, "Failed writing Bag memory.")
          return
        end
      end
    end
  end

  if isBprd then
    pcall(pollBprdFrame, emu.framecount(), "edge")
  else
    pcall(pollCpudFrame, emu.framecount(), "edge")
  end
  local bagBin, bagHash, bagKey, okEdit, msg = readBagContextForActiveProfile()
  sendBagData(reqId, bagBin, bagHash, bagKey, okEdit, msg)
end

local function readOptionsContextForActiveProfile()
  if memoryProfile == "cpud_rev0" then
    local saveLayout, canEdit, reason = resolveCpudBagContext("updating Options")
    if not saveLayout then
      return nil, nil, false, reason
    end
    local optionsBin = readBytes(saveLayout.options, CPUD_OPTIONS_BYTE_SIZE)
    local optionsHash = hashRegion(saveLayout.options, CPUD_OPTIONS_BYTE_SIZE)
    return optionsBin, (optionsHash ~= "" and optionsHash or nil), canEdit, reason
  elseif memoryProfile == "bprd_rev0" then
    local saveLayout, canEdit, reason = resolveBprdBagContext("updating Options")
    if not saveLayout then
      return nil, nil, false, reason
    end
    local optionsBin = gReadBytes(saveLayout.options, BPRD_OPTIONS_BYTE_SIZE)
    local optionsHash = gHashRegion(saveLayout.options, BPRD_OPTIONS_BYTE_SIZE)
    return optionsBin, (optionsHash ~= "" and optionsHash or nil), canEdit, reason
  end
  return nil, nil, false, "Options updates are not supported for this ROM."
end

local function sendOptionsData(reqId, optionsBin, optionsHash, canEdit, reason)
  local optionsHashJson = optionsHash and ('"' .. escapeJson(optionsHash) .. '"') or "null"
  local reasonJson = reason and ('"' .. escapeJson(reason) .. '"') or "null"
  sendJson(
    '{"type":"options_data","reqId":"'
      .. escapeJson(reqId)
      .. '","epoch":'
      .. tostring(epoch)
      .. ',"optionsHash":'
      .. optionsHashJson
      .. ',"canEdit":'
      .. (canEdit and "true" or "false")
      .. ',"reason":'
      .. reasonJson
      .. ',"optionsB64":'
      .. jsonStrOrNull(optionsBin)
      .. "}"
  )
end

local function sendOptionsError(reqId, message)
  sendJson(
    '{"type":"options_error","reqId":"'
      .. escapeJson(reqId)
      .. '","message":"'
      .. escapeJson(message)
      .. '"}'
  )
end

local function handleWriteOptions(payload)
  local sep1 = payload:find("|", 1, true)
  if not sep1 then
    return
  end
  local reqId = payload:sub(1, sep1 - 1)
  local sep2 = payload:find("|", sep1 + 1, true)
  local sep3 = sep2 and payload:find("|", sep2 + 1, true) or nil
  if not sep2 or not sep3 then
    sendOptionsError(reqId, "Malformed Options write command.")
    return
  end
  local expectedEpoch = tonumber(payload:sub(sep1 + 1, sep2 - 1))
  local expectedOptionsHash = payload:sub(sep2 + 1, sep3 - 1)
  local rawStr = payload:sub(sep3 + 1)
  local newVal = rawStr:match("^%d+$") and tonumber(rawStr) or nil
  if newVal == nil or newVal < 0 or newVal > 0xFFFF then
    sendOptionsError(reqId, "Rejected invalid Options bitfield value.")
    return
  end

  local isBprd = memoryProfile == "bprd_rev0"
  local saveLayout, canEdit, reason
  if isBprd then
    saveLayout, canEdit, reason = resolveBprdBagContext("updating Options")
  else
    saveLayout, canEdit, reason = resolveCpudBagContext("updating Options")
  end
  if not saveLayout or not canEdit then
    sendOptionsError(reqId, reason or "Cannot update Options right now.")
    return
  end

  if expectedEpoch == nil or expectedEpoch ~= epoch then
    sendOptionsError(reqId, "Savestate changed before Options update applied.")
    return
  end

  local currentOptionsHash = isBprd
      and gHashRegion(saveLayout.options, BPRD_OPTIONS_BYTE_SIZE)
    or hashRegion(saveLayout.options, CPUD_OPTIONS_BYTE_SIZE)
  if expectedOptionsHash == "" or currentOptionsHash == "" or currentOptionsHash ~= expectedOptionsHash then
    sendOptionsError(reqId, "Options changed in-game before update applied.")
    return
  end

  local currentVal = isBprd and gr16(saveLayout.options) or r16(saveLayout.options)
  if currentVal == nil then
    sendOptionsError(reqId, "Failed reading current Options memory.")
    return
  end

  local allowedMask = isBprd and BPRD_BATTLE_STYLE_MASK or CPUD_BATTLE_STYLE_MASK
  local diff = bxor16(currentVal, newVal)
  if diff ~= 0 and diff ~= allowedMask then
    sendOptionsError(reqId, "Rejected Options write outside Battle Style bit.")
    return
  end

  if diff ~= 0 then
    local okWrite = isBprd and gw16(saveLayout.options, newVal) or w16(saveLayout.options, newVal)
    if not okWrite then
      sendOptionsError(reqId, "Failed writing Options memory.")
      return
    end
  end

  local optionsBin, optionsHash, okEdit, msg = readOptionsContextForActiveProfile()
  sendOptionsData(reqId, optionsBin, optionsHash, okEdit, msg)
end

local function handleCommand(raw)
  if not raw or raw == "" then
    return
  end
  local line = raw:gsub("^%s+", ""):gsub("%s+$", "")
  if line == "" then
    return
  end

  if line:sub(1, 5) == "SAVE:" then
    local target = line:sub(6)
    local ok, result = pcall(function()
      local saved = savestate.save(target)
      if saved == false then
        return false
      end
      client.saveram()
      return true
    end)
    if ok and result == true then
      sendJson(
        '{"type":"checkpoint_saved","path":"'
          .. escapeJson(target)
          .. '","frame":'
          .. tostring(emu.framecount())
          .. "}"
      )
    else
      local msg = ok and "BizHawk savestate.save returned false" or tostring(result)
      sendJson(
        '{"type":"checkpoint_failed","path":"'
          .. escapeJson(target)
          .. '","message":"'
          .. escapeJson(msg)
          .. '"}'
      )
    end
  elseif line:sub(1, 9) == "READ_BAG:" then
    local reqId = line:sub(10)
    local bagBin, bagHash, bagKey, canEdit, reason = readBagContextForActiveProfile()
    sendBagData(reqId, bagBin, bagHash, bagKey, canEdit, reason)
  elseif line:sub(1, 10) == "WRITE_BAG:" then
    handleWriteBag(line:sub(11))
  elseif line:sub(1, 13) == "READ_OPTIONS:" then
    local reqId = line:sub(14)
    local optionsBin, optionsHash, canEdit, reason = readOptionsContextForActiveProfile()
    sendOptionsData(reqId, optionsBin, optionsHash, canEdit, reason)
  elseif line:sub(1, 14) == "WRITE_OPTIONS:" then
    handleWriteOptions(line:sub(15))
  elseif line == "RESYNC" then
    resyncTrackingState()
  elseif line == "FLUSH" then
    pcall(function()
      client.saveram()
    end)
    sendJson('{"type":"flushed","frame":' .. tostring(emu.framecount()) .. "}")
  elseif line == "CLOSE" then
    pendingClose = true
    pcall(function()
      client.saveram()
    end)
    sendJson('{"type":"closing","frame":' .. tostring(emu.framecount()) .. "}")
    client.exit()
  end
end

event.onframeend(function()
  if pendingClose then
    return
  end

  local frame = emu.framecount()
  local jumpedBack = lastFrame ~= nil and frame < lastFrame
  if jumpedBack and not stateLoadPending then
    epoch = epoch + 1
    resetTrackingState()
  end
  local wasStateLoad = stateLoadPending
  stateLoadPending = false
  lastFrame = frame

  if not sentHello then
    sentHello = true
    sendJson(
      '{"type":"hello","system":"'
        .. escapeJson(emu.getsystemid())
        .. '","game":"'
        .. escapeJson(gameinfo.getromname())
        .. '","frame":'
        .. tostring(frame)
        .. "}"
    )
    lastHeartbeatFrame = frame
  elseif frame - lastHeartbeatFrame >= 60 or frame < lastHeartbeatFrame then
    lastHeartbeatFrame = frame
    sendJson('{"type":"heartbeat","frame":' .. tostring(frame) .. "}")
  end

  local justRestored = false
  if not restored and restorePath ~= nil and frame >= 2 then
    restored = true
    local ok, result = pcall(function()
      local didLoad = savestate.load(restorePath)
      if didLoad == false then
        return false
      end
      return true
    end)
    if ok and result == true then
      if not stateLoadPending then
        epoch = epoch + 1
        resetTrackingState()
      end
      stateLoadPending = false
      justRestored = true
      frame = emu.framecount()
      lastFrame = frame
      sendJson(
        '{"type":"checkpoint_loaded","path":"'
          .. escapeJson(restorePath)
          .. '","frame":'
          .. tostring(frame)
          .. "}"
      )
    else
      local msg = ok and "BizHawk savestate.load returned false (missing or incompatible checkpoint)" or tostring(result)
      sendJson(
        '{"type":"checkpoint_restore_failed","path":"'
          .. escapeJson(restorePath)
          .. '","message":"'
          .. escapeJson(msg)
          .. '"}'
      )
    end
  end

  if memoryProfile == "cpud_rev0" then
    local ok, err = pcall(
      pollCpudFrame,
      frame,
      (justRestored or wasStateLoad or jumpedBack) and "restore" or nil
    )
    if not ok then
      sendJson('{"type":"error","message":"CPUD RAM probe error: ' .. escapeJson(err) .. '"}')
    end
  elseif memoryProfile == "bprd_rev0" then
    local ok, err = pcall(
      pollBprdFrame,
      frame,
      (justRestored or wasStateLoad or jumpedBack) and "restore" or nil
    )
    if not ok then
      sendJson('{"type":"error","message":"BPRD RAM probe error: ' .. escapeJson(err) .. '"}')
    end
  end

  if frame % 10 == 0 then
    local ok, cmd = pcall(function()
      return comm.socketServerResponse()
    end)
    if ok and cmd and cmd ~= "" then
      for line in cmd:gmatch("[^\r\n]+") do
        handleCommand(line)
      end
    end
  end
end)
