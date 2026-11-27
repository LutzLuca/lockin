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

local lastSentinel = nil
local lastInBattle = false
local latchedBattleDto = nil
local latchedBattleLiveResult = nil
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
  pendingEdgePayloads = {}
  lastFrame = nil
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
  local p2Size = r32(pages + 2 * 16 + 4)
  local p2Off = r32(pages + 2 * 16 + 8)
  local p3Size = r32(pages + 3 * 16 + 4)
  local p3Off = r32(pages + 3 * 16 + 8)
  local p6Size = r32(pages + 6 * 16 + 4)
  local p6Off = r32(pages + 6 * 16 + 8)
  local p20Size = r32(pages + 20 * 16 + 4)
  local p20Off = r32(pages + 20 * 16 + 8)
  local p37Size = r32(pages + 37 * 16 + 4)
  local p37Off = r32(pages + 37 * 16 + 8)
  local p37Block = r16(pages + 37 * 16 + 14)

  if
    p2Size ~= PARTY_PAGE_SIZE
    or p3Size == nil
    or p3Size < 0x770
    or p6Size ~= 0xA8
    or p20Size ~= 0x1C4
    or p37Size ~= 0x121D0
    or p37Block ~= 1
  then
    return nil
  end
  if
    p2Off == nil
    or p3Off == nil
    or p6Off == nil
    or p20Off == nil
    or p37Off == nil
    or (p2Off + p2Size) > SAVE_BODY_SIZE
    or (p3Off + p3Size) > SAVE_BODY_SIZE
    or (p6Off + p6Size) > SAVE_BODY_SIZE
    or (p20Off + p20Size) > SAVE_BODY_SIZE
    or (p37Off + p37Size) > SAVE_BODY_SIZE
  then
    return nil
  end

  local partyAddr = saveAddr + 0x14 + p2Off
  local bagAddr = saveAddr + 0x14 + p3Off
  local locAddr = saveAddr + 0x14 + p6Off
  local recordsAddr = saveAddr + 0x14 + p20Off
  local pcAddr = saveAddr + 0x14 + p37Off
  if
    not isRamPtr(partyAddr, PARTY_STRUCT_SIZE)
    or not isRamPtr(bagAddr, 0x770)
    or not isRamPtr(locAddr, 0xA8)
    or not isRamPtr(recordsAddr, 0x1C4)
    or not isRamPtr(pcAddr, 0x121D0)
  then
    return nil
  end

  return {
    save = saveAddr,
    party = partyAddr,
    bag = bagAddr,
    loc = locAddr,
    records = recordsAddr,
    pc = pcAddr,
  }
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
  local tid, sid, badges = 0, 0, 0
  local hasPokeballs = false
  local mapHeaderId, warpId, posX, posZ, facing = 0, 0, 0, 0, 0
  local partyHash = ""
  local battle = nil
  local battleKey = "none"

  if saveLayout then
    tid = r16(saveLayout.save + 0x8C) or 0
    sid = r16(saveLayout.save + 0x8E) or 0
    badges = r8(saveLayout.save + 0x96) or 0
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
      and ('{"tid":' .. tostring(tid) .. ',"sid":' .. tostring(sid) .. ',"badges":' .. tostring(badges) .. "}")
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

local function resolveCpudBagContext()
  if memoryProfile ~= "cpud_rev0" then
    return nil, false, "Bag editing is only supported for German Platinum (CPUD rev 0)."
  end
  if not ensureMainRam() then
    return nil, false, "Main RAM domain is not ready yet."
  end
  local saveAddr = r32(CPUD_SAVE_PTR)
  local fieldAddr = r32(CPUD_FIELD_PTR)
  local topApp = r32(CPUD_TOP_APP_PTR)
  local saveLayout = validateSaveData(saveAddr)
  if not saveLayout then
    return nil, false, "Load your save in BizHawk before editing the Bag."
  end
  local fieldActive = isRamPtr(topApp, 0x24)
    and isRamPtr(fieldAddr, 0xC4)
    and r32(topApp + 4) == CPUD_FIELD_MAIN_CB
    and r32(topApp + 0x1C) == fieldAddr
    and r32(fieldAddr + 0x0C) == saveAddr
  if not fieldActive then
    return saveLayout, false, "Enter the overworld before editing the Bag."
  end
  local battle = inspectBattle(saveLayout, fieldAddr)
  if battle ~= nil then
    return saveLayout, false, "Finish the current battle before editing the Bag."
  end
  local runningFieldMap = r32(fieldAddr + 0x68) or 0
  local mgr = r32(fieldAddr)
  local task = r32(fieldAddr + 0x10) or 0
  if not isRamPtr(mgr, 0x10) then
    return saveLayout, false, "Wait until the overworld finishes loading before editing the Bag."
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
    return saveLayout, false, "Close in-game menus, shops, or dialogues before editing the Bag."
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

local function sendBagData(reqId, saveLayout, canEdit, reason)
  local bagBin = saveLayout and readBytes(saveLayout.bag, 0x770) or nil
  local bagHash = saveLayout and hashRegion(saveLayout.bag, 0x770) or ""
  local bagHashJson = (saveLayout and bagHash ~= "") and ('"' .. escapeJson(bagHash) .. '"') or "null"
  local reasonJson = reason and ('"' .. escapeJson(reason) .. '"') or "null"
  sendJson(
    '{"type":"bag_data","reqId":"'
      .. escapeJson(reqId)
      .. '","epoch":'
      .. tostring(epoch)
      .. ',"bagHash":'
      .. bagHashJson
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

  local saveLayout, canEdit, reason = resolveCpudBagContext()
  if not saveLayout or not canEdit then
    sendBagError(reqId, reason or "Cannot edit Bag right now.")
    return
  end

  if expectedEpoch == nil or expectedEpoch ~= epoch then
    sendBagError(reqId, "Savestate changed before Bag edit applied. Refresh and retry.")
    return
  end
  local currentBagHash = hashRegion(saveLayout.bag, 0x770)
  if expectedBagHash == "" or currentBagHash == "" or currentBagHash ~= expectedBagHash then
    sendBagError(reqId, "Bag changed in-game before edit applied. Refresh and retry.")
    return
  end

  local parsedPatches = {}
  for segment in (rest .. "|"):gmatch("([^|]*)|") do
    if segment ~= "" then
      local offStr, capStr, entriesStr = segment:match("^(%d+):(%d+):(.*)$")
      local offset = tonumber(offStr)
      local capacity = tonumber(capStr)
      local pocketRule = offset and ALLOWED_BAG_POCKETS[offset] or nil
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
            if not itemId or not qty or itemId < 1 or itemId > 512 or qty < 1 or qty > pocketRule.maxQty then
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
    sendBagData(reqId, saveLayout, true, nil)
    return
  end

  for i = 1, #parsedPatches do
    local patch = parsedPatches[i]
    local pocketAddr = saveLayout.bag + patch.offset
    for slotIdx = 0, patch.capacity - 1 do
      local entry = patch.slots[slotIdx + 1]
      local itemId = entry and entry.itemId or 0
      local qty = entry and entry.qty or 0
      if not w16(pocketAddr + slotIdx * 4, itemId) or not w16(pocketAddr + slotIdx * 4 + 2, qty) then
        sendBagError(reqId, "Failed writing Bag memory.")
        return
      end
    end
  end

  pcall(pollCpudFrame, emu.framecount(), "edge")
  sendBagData(reqId, saveLayout, true, nil)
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
    local saveLayout, canEdit, reason = resolveCpudBagContext()
    sendBagData(reqId, saveLayout, canEdit, reason)
  elseif line:sub(1, 10) == "WRITE_BAG:" then
    handleWriteBag(line:sub(11))
  elseif line == "RESYNC" then
    resetTrackingState()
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
