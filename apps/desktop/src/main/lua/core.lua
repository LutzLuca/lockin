-- Shared BizHawk bridge runtime. Reads runtime config from sibling bridge-config.lua
-- and loads only the active game's Lua profile module (bridge-profile.lua) when configured.

local config = {}
local scriptSource = debug.getinfo(1, "S").source
local scriptDir = scriptSource:match("^@(.+[\\/])") or ""
local configOk, loaded = pcall(dofile, scriptDir .. "bridge-config.lua")
if configOk and type(loaded) == "table" then
  config = loaded
end

local restorePath = config.restorePath
local profileFile = config.profileFile
local overlayFile = config.overlayFile
local restored = restorePath == nil
local restoreAttempted = false
local sentHello = false
local lastHeartbeatFrame = -100
local lastHeartbeatClock = nil
local lastCommandPollFrame = -100
local lastCommandPollClock = nil
local lastFrame = nil
local epoch = 0
local seq = 0
local pendingClose = false
local pendingEdgePayloads = {}
local stateLoadPending = false
local activeProfile = nil
local activeOverlay = nil
local overlayNeedsTick = false
local overlayAckPending = false
local profileLoadError = nil
local STEADY_REPEL_TARGET_STEPS = 250
local STEADY_REPEL_REFILL_THRESHOLD = 200
local steadyRepelEnabled = false
local pendingRepelClear = false
local steadyRepelPending = false
local steadyRepelReason = nil

-- Starting a movie reloads Lua in the same process. A successful startup restore
-- belongs to the launch, and a new script must not reuse the previous stream epoch.
local epochPath = config.epochFile and (scriptDir .. config.epochFile)
local function rememberEpoch()
  if not epochPath then return end
  local file = io.open(epochPath, "w")
  if file then
    file:write(tostring(epoch))
    file:close()
  end
end
if epochPath then
  local file = io.open(epochPath, "r")
  if file then
    local previous = file:read("*n")
    file:close()
    if previous then
      epoch = previous + 1
      restored = true
    end
  end
  if restored then rememberEpoch() end
end

comm.socketServerSetTimeout(1)

local B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
local b64Chars = {}
local b64Values = {}
for i = 1, 64 do
  local ch = B64:sub(i, i)
  b64Chars[i - 1] = ch
  b64Values[string.byte(ch)] = i - 1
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

local function base64Decode(b64)
  if type(b64) ~= "string" then
    return nil
  end
  local len = #b64
  if len == 0 then
    return ""
  end
  if (len % 4) ~= 0 then
    return nil
  end
  local out = {}
  local outIdx = 0
  local i = 1
  while i <= len do
    local b1 = string.byte(b64, i)
    local b2 = string.byte(b64, i + 1)
    local b3 = string.byte(b64, i + 2)
    local b4 = string.byte(b64, i + 3)
    local v1 = b64Values[b1]
    local v2 = b64Values[b2]
    if v1 == nil or v2 == nil then
      return nil
    end
    local pad3 = b3 == 61 -- '='
    local pad4 = b4 == 61 -- '='
    if (pad3 or pad4) and (i + 3) ~= len then
      return nil
    end
    if pad3 and not pad4 then
      return nil
    end
    local v3 = pad3 and 0 or b64Values[b3]
    local v4 = pad4 and 0 or b64Values[b4]
    if v3 == nil or v4 == nil then
      return nil
    end
    local n = v1 * 262144 + v2 * 4096 + v3 * 64 + v4
    local o1 = math.floor(n / 65536) % 256
    local o2 = math.floor(n / 256) % 256
    local o3 = n % 256
    outIdx = outIdx + 1
    if pad3 then
      out[outIdx] = string.char(o1)
    elseif pad4 then
      out[outIdx] = string.char(o1, o2)
    else
      out[outIdx] = string.char(o1, o2, o3)
    end
    i = i + 4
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

local function jsonStrOrNull(bin)
  if not bin then
    return "null"
  end
  return '"' .. base64Encode(bin) .. '"'
end

-- Cache the wire payload so unchanged wild battle frames never re-encode RAM.
local function createCatchContextEncoder()
  local previous, encoded
  return function(mon, balls, dex, turns, safariBalls, modifier, extra)
    if not mon then return nil end
    if previous and previous.mon == mon and previous.balls == balls and previous.dex == dex
      and previous.turns == turns and previous.safariBalls == safariBalls
      and previous.modifier == modifier and previous.extra == extra then
      return encoded
    end
    previous = { mon = mon, balls = balls, dex = dex, turns = turns, safariBalls = safariBalls,
      modifier = modifier, extra = extra }
    encoded = ',"catchContext":{"monB64":' .. jsonStrOrNull(mon)
      .. ',"ballsB64":' .. jsonStrOrNull(balls)
      .. ',"dexB64":' .. jsonStrOrNull(dex)
      .. ',"turns":' .. (turns or "null")
      .. ',"safariBalls":' .. (safariBalls or "null")
      .. ',"safariModifier":' .. (modifier or "null") .. extra .. "}"
    return encoded
  end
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

local function readBinU16(bin, offset0)
  local b1, b2 = string.byte(bin, offset0 + 1, offset0 + 2)
  return b1 + b2 * 256
end

local function readBinS16(bin, offset0)
  local v = readBinU16(bin, offset0)
  return v >= 32768 and (v - 65536) or v
end

local function readBinU32(bin, offset0)
  local b1, b2, b3, b4 = string.byte(bin, offset0 + 1, offset0 + 4)
  return b1 + b2 * 256 + b3 * 65536 + b4 * 16777216
end

local function readBinS32(bin, offset0)
  local v = readBinU32(bin, offset0)
  return v >= 2147483648 and (v - 4294967296) or v
end

local function isWallIntervalDue(lastClock, lastFrameNum, frame, minSec, maxFrames)
  if lastClock == nil or lastFrameNum == nil or frame < lastFrameNum then
    return true
  end
  local elapsed = os.clock() - lastClock
  if elapsed < 0 or elapsed >= minSec then
    return true
  end
  return (frame - lastFrameNum) >= maxFrames
end

local function createCachedPartyBuffer()
  local lastBin = nil
  local version = 0
  local cachedB64Bin = nil
  local cachedB64Json = "null"
  return {
    observe = function(bin)
      if bin ~= lastBin then
        lastBin = bin
        version = version + 1
      end
      return version
    end,
    encodeJson = function(bin)
      if bin == nil then
        return "null"
      end
      if bin == cachedB64Bin then
        return cachedB64Json
      end
      cachedB64Bin = bin
      cachedB64Json = '"' .. base64Encode(bin) .. '"'
      return cachedB64Json
    end,
    reset = function()
      lastBin = nil
      version = 0
      cachedB64Bin = nil
      cachedB64Json = "null"
    end,
  }
end

local function createPcDeltaTracker(spec)
  local lastCheckFrame = -100
  local lastCheckClock = nil
  local captureUntilFrame = nil
  local lastFollowUpFrame = -100
  local forceBaseline = true
  local lastPcAddr = nil
  local lastBoxHashes = {}
  local lastBoxNamesHash = nil
  local lastCurrentBox = nil
  local boxesOffset = spec.boxesOffset or 4
  local boxStride = spec.boxStride or spec.boxSize

  local function resetState()
    forceBaseline = true
    lastCheckFrame = -100
    lastCheckClock = nil
    captureUntilFrame = nil
    lastFollowUpFrame = -100
    lastPcAddr = nil
    lastBoxHashes = {}
    lastBoxNamesHash = nil
    lastCurrentBox = nil
  end

  return {
    needsBaseline = function()
      return forceBaseline
    end,
    armCaptureFollowUp = function(frame)
      -- Keep follow-up checks strictly inside the detector's 180-frame recent capture window.
      captureUntilFrame = frame + 175
      lastFollowUpFrame = frame
    end,
    reset = resetState,
    sendIfNeeded = function(pcAddr, frame, forceCheck)
      if lastPcAddr ~= nil and pcAddr ~= lastPcAddr then
        resetState()
      end
      if captureUntilFrame ~= nil then
        if frame < lastFollowUpFrame or frame > captureUntilFrame then
          captureUntilFrame = nil
        elseif frame == captureUntilFrame or (frame - lastFollowUpFrame) >= 15 then
          forceCheck = true
          lastFollowUpFrame = frame
          if frame >= captureUntilFrame then
            captureUntilFrame = nil
          end
        end
      end
      if
        not forceCheck
        and not forceBaseline
        and not isWallIntervalDue(lastCheckClock, lastCheckFrame, frame, 0.75, 300)
      then
        return false
      end
      lastCheckFrame = frame
      lastCheckClock = os.clock()

      local currentBox = spec.readCurrentBox(pcAddr) or 0
      if currentBox < 0 or currentBox >= spec.boxCount then
        return false
      end
      local namesHash = spec.hashRegion(pcAddr + spec.boxNamesOffset, spec.boxNamesSize)
      local newHashes = {}
      local changedBoxes = {}

      for box = 0, spec.boxCount - 1 do
        local h = spec.hashRegion(pcAddr + boxesOffset + box * boxStride, spec.boxSize)
        newHashes[box] = h
        if forceBaseline or lastBoxHashes[box] ~= h then
          changedBoxes[#changedBoxes + 1] = box
        end
      end

      local namesChanged = forceBaseline or namesHash ~= lastBoxNamesHash
      local curBoxChanged = forceBaseline or currentBox ~= lastCurrentBox
      if not forceBaseline and #changedBoxes == 0 and not namesChanged and not curBoxChanged then
        return false
      end

      local boxItems = {}
      for i = 1, #changedBoxes do
        local box = changedBoxes[i]
        local bin = spec.readBytes(pcAddr + boxesOffset + box * boxStride, spec.boxSize)
        if not bin then
          return false
        end
        boxItems[#boxItems + 1] = '{"index":' .. tostring(box) .. ',"dataB64":"' .. base64Encode(bin) .. '"}'
      end

      local boxNamesJson = "null"
      if namesChanged then
        local namesBin = spec.readBytes(pcAddr + spec.boxNamesOffset, spec.boxNamesSize)
        if not namesBin then
          return false
        end
        boxNamesJson = '"' .. base64Encode(namesBin) .. '"'
      end

      seq = seq + 1
      local payload = '{"type":"pc_boxes_delta","profile":"'
        .. spec.profileId
        .. '","epoch":'
        .. tostring(epoch)
        .. ',"seq":'
        .. tostring(seq)
        .. ',"frame":'
        .. tostring(frame)
        .. ',"full":'
        .. (forceBaseline and "true" or "false")
        .. ',"currentBox":'
        .. tostring(currentBox)
        .. ',"boxNamesB64":'
        .. boxNamesJson
        .. ',"boxes":['
        .. table.concat(boxItems, ",")
        .. "]}"

      if sendJson(payload) then
        forceBaseline = false
        lastPcAddr = pcAddr
        lastBoxHashes = newHashes
        lastBoxNamesHash = namesHash
        lastCurrentBox = currentBox
        return #changedBoxes > 0
      end
      return false
    end,
  }
end

-- Both DS games use bit 6 of a 16-bit options word and a one-byte Repel counter.
local function createDsUtilityRegions(readBytes, hashRegion, writeBytes, pollFrame)
  local function region(name, label, size)
    return {
      actionLabel = "updating " .. label,
      size = size,
      read = function(layout)
        local addr = layout[name]
        local h = hashRegion(addr, size)
        return readBytes(addr, size), (h ~= "" and h or nil), nil
      end,
      validateWrite = function(_, patches, current)
        if #patches ~= 1 or patches[1].offset ~= 0 or #patches[1].bytes ~= size then
          return false, "Rejected malformed " .. label .. " patch."
        end
        if name == "options" then
          local diff = bxor16(readBinU16(current, 0), readBinU16(patches[1].bytes, 0))
          if diff ~= 0 and diff ~= 0x0040 then
            return false, "Rejected Options write outside Battle Style bit."
          end
        end
        return true
      end,
      write = function(layout, patches)
        return writeBytes(layout[name], patches[1].bytes)
      end,
    }
  end
  local repel = region("repel", "Repel", 1)
  repel.postWrite = function(frame) pollFrame(frame, "edge") end
  return { options = region("options", "Options", 2), repel = repel }
end

local DS_ALL_ZERO_STORED_MON = string.rep("\0", 136)
-- Native PK4/PK5 empty PC slot (PID=0, flags=0, checksum=0, encrypted zero body).
local DS_NATIVE_EMPTY_PC_SLOT = (
  "000000000000000000007ee97152b031428ecce2c5afdb6733fc2cef5efcc5ca"
  .. "d6eb3d99bc7aa7cbd65d7891a6278d619216b8cf5d3780307c40fb481332e7fe"
  .. "a3df693d9e63291d8dea9662689297a3491c036eaa3189aac5d3eac3d982c6e0"
  .. "5c943b4e5f5a2824b3fbe1bf8e7b7f00c44048c8d1bfb6383b9023fb237d34be"
  .. "00da6a70c5df84ba"
):gsub("..", function(hex)
  return string.char(tonumber(hex, 16))
end)
local host = {
  isDsPcSlotEmpty = function(slot)
    return slot == DS_ALL_ZERO_STORED_MON or slot == DS_NATIVE_EMPTY_PC_SLOT
  end,
  createDsUtilityRegions = createDsUtilityRegions,
  base64Encode = base64Encode,
  base64Decode = base64Decode,
  bxor16 = bxor16,
  readBinU16 = readBinU16,
  readBinS16 = readBinS16,
  readBinU32 = readBinU32,
  readBinS32 = readBinS32,
  isWallIntervalDue = isWallIntervalDue,
  createCachedPartyBuffer = createCachedPartyBuffer,
  createCatchContextEncoder = createCatchContextEncoder,
  createPcDeltaTracker = createPcDeltaTracker,
  escapeJson = escapeJson,
  jsonStrOrNull = jsonStrOrNull,
  sendJson = sendJson,
  flushPendingEdgePayloads = flushPendingEdgePayloads,
  enqueueEdgePayload = enqueueEdgePayload,
  getEpoch = function()
    return epoch
  end,
  nextSeq = function()
    seq = seq + 1
    return seq
  end,
}

if type(profileFile) == "string" and profileFile ~= "" then
  local okLoad, factory = pcall(dofile, scriptDir .. profileFile)
  if okLoad and type(factory) == "function" then
    local okInit, profileObj = pcall(factory, host)
    if okInit and type(profileObj) == "table" then
      activeProfile = profileObj
    else
      profileLoadError = "Failed initializing bridge profile: " .. tostring(profileObj)
    end
  else
    profileLoadError = "Failed loading bridge profile: " .. tostring(factory)
  end
end

if activeProfile and type(overlayFile) == "string" and overlayFile ~= "" then
  local okLoad, factory = pcall(dofile, scriptDir .. overlayFile)
  if okLoad and type(factory) == "function" then
    local okInit, overlayObj = pcall(factory, host, {
      spriteDir = config.spriteDir,
    })
    if okInit and type(overlayObj) == "table" then
      activeOverlay = overlayObj
    else
      pcall(console.log, "[Lockin overlay] init failed: " .. tostring(overlayObj))
    end
  else
    pcall(console.log, "[Lockin overlay] load failed: " .. tostring(factory))
  end
end

pcall(function()
  event.onexit(function()
    if activeOverlay and activeOverlay.cleanup then
      pcall(activeOverlay.cleanup)
    end
  end)
end)

local function resetTrackingState()
  if restored then rememberEpoch() end
  if activeOverlay then
    pcall(activeOverlay.invalidate)
    overlayNeedsTick = true
  end
  pendingEdgePayloads = {}
  lastFrame = nil
  local notifyClearedPending = not steadyRepelEnabled and (pendingRepelClear or steadyRepelPending)
  pendingRepelClear = false
  if not steadyRepelEnabled then
    steadyRepelPending = false
    steadyRepelReason = nil
  end
  if activeProfile and activeProfile.resetState then
    activeProfile.resetState()
  end
  if notifyClearedPending then
    enqueueEdgePayload(
      '{"type":"steady_repel_state","reqId":null,"enabled":false,"applied":true,"pending":false,"repelSteps":null,"reason":null}'
    )
  end
end

local function resyncTrackingState()
  pendingEdgePayloads = {}
  if activeProfile and activeProfile.resyncState then
    activeProfile.resyncState()
  end
end

pcall(function()
  event.onloadstate(function()
    epoch = epoch + 1
    stateLoadPending = true
    resetTrackingState()
  end)
end)

local function sendRegionData(reqId, regionName, dataBin, regionHash, auxKey, canEdit, reason)
  local hashJson = regionHash and ('"' .. escapeJson(regionHash) .. '"') or "null"
  local auxKeyJson = auxKey ~= nil and tostring(auxKey) or "null"
  local reasonJson = reason and ('"' .. escapeJson(reason) .. '"') or "null"
  sendJson(
    '{"type":"region_data","reqId":"'
      .. escapeJson(reqId)
      .. '","region":"'
      .. escapeJson(regionName)
      .. '","epoch":'
      .. tostring(epoch)
      .. ',"regionHash":'
      .. hashJson
      .. ',"auxKey":'
      .. auxKeyJson
      .. ',"canEdit":'
      .. (canEdit and "true" or "false")
      .. ',"reason":'
      .. reasonJson
      .. ',"dataB64":'
      .. jsonStrOrNull(dataBin)
      .. "}"
  )
end

local function sendRegionError(reqId, regionName, message, code)
  sendJson(
    '{"type":"region_error","reqId":"'
      .. escapeJson(reqId)
      .. '","region":"'
      .. escapeJson(regionName or "")
      .. '","message":"'
      .. escapeJson(message)
      .. '","code":"'
      .. escapeJson(code)
      .. '"}'
  )
end

local function sendSteadyRepelState(reqId, applied, pending, repelSteps, reason)
  local reqIdJson = reqId ~= nil and ('"' .. escapeJson(reqId) .. '"') or "null"
  local stepsJson = repelSteps ~= nil and tostring(repelSteps) or "null"
  local reasonJson = reason ~= nil and ('"' .. escapeJson(reason) .. '"') or "null"
  local payload = '{"type":"steady_repel_state","reqId":'
    .. reqIdJson
    .. ',"enabled":'
    .. (steadyRepelEnabled and "true" or "false")
    .. ',"applied":'
    .. (applied and "true" or "false")
    .. ',"pending":'
    .. (pending and "true" or "false")
    .. ',"repelSteps":'
    .. stepsJson
    .. ',"reason":'
    .. reasonJson
    .. "}"
  if reqId ~= nil then
    sendJson(payload)
  else
    enqueueEdgePayload(payload)
  end
end

local function syncSteadyRepel(frame, fromCommand)
  if not steadyRepelEnabled and not pendingRepelClear then
    return true, false, nil, nil
  end
  if not activeProfile or not activeProfile.repel then
    steadyRepelEnabled = false
    pendingRepelClear = false
    steadyRepelPending = false
    steadyRepelReason = nil
    return false, false, nil, "Steady Repel is not supported for this ROM."
  end

  local curSteps = activeProfile.repel.readSteps()
  if steadyRepelEnabled then
    if curSteps ~= nil and curSteps >= STEADY_REPEL_REFILL_THRESHOLD then
      local wasPending = steadyRepelPending
      steadyRepelPending = false
      steadyRepelReason = nil
      if not fromCommand and wasPending then
        sendSteadyRepelState(nil, true, false, curSteps, nil)
      end
      return true, false, curSteps, nil
    end

    local saveLayout, canEdit, reason = activeProfile.resolveSafeWriteContext("updating Repel")
    if not saveLayout or not canEdit then
      local changed = (not steadyRepelPending) or (steadyRepelReason ~= reason)
      steadyRepelPending = true
      steadyRepelReason = reason
      if not fromCommand and changed then
        sendSteadyRepelState(nil, false, true, curSteps, reason)
      end
      return false, true, curSteps, reason
    end

    if not activeProfile.repel.writeSteps(saveLayout, STEADY_REPEL_TARGET_STEPS) then
      local errReason = "Failed writing Repel memory."
      local changed = (not steadyRepelPending) or (steadyRepelReason ~= errReason)
      steadyRepelPending = true
      steadyRepelReason = errReason
      if not fromCommand and changed then
        sendSteadyRepelState(nil, false, true, curSteps, errReason)
      end
      return false, true, curSteps, errReason
    end

    local wasPending = steadyRepelPending
    steadyRepelPending = false
    steadyRepelReason = nil
    if activeProfile.pollFrame and (fromCommand or curSteps == nil or curSteps == 0) then
      pcall(activeProfile.pollFrame, frame, "edge")
    end
    if not fromCommand and wasPending then
      sendSteadyRepelState(nil, true, false, STEADY_REPEL_TARGET_STEPS, nil)
    end
    return true, false, STEADY_REPEL_TARGET_STEPS, nil
  end

  if curSteps == 0 then
    local wasPending = steadyRepelPending
    pendingRepelClear = false
    steadyRepelPending = false
    steadyRepelReason = nil
    if not fromCommand and wasPending then
      sendSteadyRepelState(nil, true, false, 0, nil)
    end
    return true, false, 0, nil
  end

  local saveLayout, canEdit, reason = activeProfile.resolveSafeWriteContext("updating Repel")
  if not saveLayout or not canEdit then
    local changed = (not steadyRepelPending) or (steadyRepelReason ~= reason)
    steadyRepelPending = true
    steadyRepelReason = reason
    if not fromCommand and changed then
      sendSteadyRepelState(nil, false, true, curSteps, reason)
    end
    return false, true, curSteps, reason
  end

  if not activeProfile.repel.writeSteps(saveLayout, 0) then
    local errReason = "Failed clearing Repel memory."
    local changed = (not steadyRepelPending) or (steadyRepelReason ~= errReason)
    steadyRepelPending = true
    steadyRepelReason = errReason
    if not fromCommand and changed then
      sendSteadyRepelState(nil, false, true, curSteps, errReason)
    end
    return false, true, curSteps, errReason
  end

  local wasPending = steadyRepelPending
  pendingRepelClear = false
  steadyRepelPending = false
  steadyRepelReason = nil
  if activeProfile.pollFrame then
    pcall(activeProfile.pollFrame, frame, "edge")
  end
  if not fromCommand and wasPending then
    sendSteadyRepelState(nil, true, false, 0, nil)
  end
  return true, false, 0, nil
end

local function handleSetSteadyRepel(payload)
  local sep = payload:find("|", 1, true)
  if not sep then
    return
  end
  local reqId = payload:sub(1, sep - 1)
  local mode = payload:sub(sep + 1)
  if mode ~= "0" and mode ~= "1" then
    sendSteadyRepelState(reqId, false, false, nil, "Malformed steady repel command.")
    return
  end
  if not activeProfile or not activeProfile.repel then
    steadyRepelEnabled = false
    pendingRepelClear = false
    steadyRepelPending = false
    steadyRepelReason = nil
    sendSteadyRepelState(reqId, false, false, nil, "Steady Repel is not supported for this ROM.")
    return
  end
  steadyRepelEnabled = mode == "1"
  pendingRepelClear = mode == "0"
  steadyRepelPending = false
  steadyRepelReason = nil
  local applied, pending, steps, reason = syncSteadyRepel(emu.framecount(), true)
  sendSteadyRepelState(reqId, applied, pending, steps, reason)
end

local function resolveProfileRegion(regionName)
  if not activeProfile or not activeProfile.resolveRegion then
    return nil
  end
  return activeProfile.resolveRegion(regionName)
end

local function handleReadRegion(payload)
  local sep = payload:find("|", 1, true)
  if not sep then
    return
  end
  local reqId = payload:sub(1, sep - 1)
  local regionName = payload:sub(sep + 1)
  local region = resolveProfileRegion(regionName)
  if not region then
    sendRegionData(
      reqId,
      regionName,
      nil,
      nil,
      nil,
      false,
      "RAM region '" .. regionName .. "' is not supported for this ROM."
    )
    return
  end
  local saveLayout, canEdit, reason = activeProfile.resolveSafeWriteContext(region.actionLabel)
  if not saveLayout then
    sendRegionData(reqId, regionName, nil, nil, nil, false, reason)
    return
  end
  local dataBin, regionHash, auxKey = region.read(saveLayout)
  sendRegionData(reqId, regionName, dataBin, regionHash, auxKey, canEdit, reason)
end

local function handleWriteRegion(payload)
  local sep1 = payload:find("|", 1, true)
  if not sep1 then
    return
  end
  local reqId = payload:sub(1, sep1 - 1)
  local sep2 = payload:find("|", sep1 + 1, true)
  local sep3 = sep2 and payload:find("|", sep2 + 1, true) or nil
  local sep4 = sep3 and payload:find("|", sep3 + 1, true) or nil
  if not sep2 or not sep3 or not sep4 then
    sendRegionError(reqId, "", "Malformed region write command.", "pre_write_rejected")
    return
  end
  local regionName = payload:sub(sep1 + 1, sep2 - 1)
  local expectedEpoch = tonumber(payload:sub(sep2 + 1, sep3 - 1))
  local expectedHash = payload:sub(sep3 + 1, sep4 - 1)
  local rest = payload:sub(sep4 + 1)

  local region = resolveProfileRegion(regionName)
  if not region then
    sendRegionError(
      reqId,
      regionName,
      "RAM region '" .. regionName .. "' is not supported for this ROM.",
      "pre_write_rejected"
    )
    return
  end

  local saveLayout, canEdit, reason = activeProfile.resolveSafeWriteContext(region.actionLabel)
  if not saveLayout or not canEdit then
    sendRegionError(reqId, regionName, reason or ("Cannot edit " .. regionName .. " right now."), "uneditable")
    return
  end

  if expectedEpoch == nil or expectedEpoch ~= epoch then
    sendRegionError(reqId, regionName, "Savestate changed before edit applied. Refresh and retry.", "cas_conflict")
    return
  end

  local currentBin, currentHash, currentAuxKey = region.read(saveLayout)
  if
    expectedHash == ""
    or currentHash == nil
    or currentHash == ""
    or currentHash ~= expectedHash
    or currentBin == nil
    or #currentBin ~= region.size
  then
    sendRegionError(reqId, regionName, "Game memory changed before edit applied. Refresh and retry.", "cas_conflict")
    return
  end

  local patches = {}
  if rest ~= "" then
    for segment in (rest .. "|"):gmatch("([^|]*)|") do
      if segment == "" then
        sendRegionError(reqId, regionName, "Malformed empty patch segment.", "pre_write_rejected")
        return
      end
      local offStr, b64Str = segment:match("^(%d+):([A-Za-z0-9+/=]+)$")
      local offset = offStr and tonumber(offStr) or nil
      local bytes = b64Str and base64Decode(b64Str) or nil
      if not offset or not bytes or #bytes == 0 or offset < 0 or (offset + #bytes) > region.size then
        sendRegionError(reqId, regionName, "Rejected out-of-bounds or malformed region patch.", "pre_write_rejected")
        return
      end
      for i = 1, #patches do
        local prev = patches[i]
        if offset < (prev.offset + #prev.bytes) and prev.offset < (offset + #bytes) then
          sendRegionError(reqId, regionName, "Rejected overlapping region patches.", "pre_write_rejected")
          return
        end
      end
      patches[#patches + 1] = { offset = offset, bytes = bytes }
    end
  end

  if #patches == 0 then
    sendRegionData(reqId, regionName, currentBin, currentHash, currentAuxKey, canEdit, reason)
    return
  end

  if region.validateWrite then
    local okValid, validErr = region.validateWrite(saveLayout, patches, currentBin)
    if not okValid then
      sendRegionError(reqId, regionName, validErr or ("Rejected invalid " .. regionName .. " write."), "pre_write_rejected")
      return
    end
  end

  local okWrite, writeErr = region.write(saveLayout, patches)
  if not okWrite then
    sendRegionError(reqId, regionName, writeErr or ("Failed writing " .. regionName .. " memory."), "uncertain_write")
    return
  end

  if region.postWrite then
    pcall(region.postWrite, emu.framecount())
  end

  local freshLayout, freshCanEdit, freshReason = activeProfile.resolveSafeWriteContext(region.actionLabel)
  if not freshLayout then
    sendRegionError(reqId, regionName, freshReason or ("Failed verifying " .. regionName .. " write."), "uncertain_write")
    return
  end
  local nextBin, nextHash, nextAuxKey = region.read(freshLayout)
  if not nextBin or #nextBin ~= region.size then
    sendRegionError(reqId, regionName, "Failed reading back " .. regionName .. " memory after write.", "uncertain_write")
    return
  end
  for i = 1, #patches do
    local patch = patches[i]
    if nextBin:sub(patch.offset + 1, patch.offset + #patch.bytes) ~= patch.bytes then
      sendRegionError(reqId, regionName, "RAM write to " .. regionName .. " did not take effect.", "uncertain_write")
      return
    end
  end
  sendRegionData(reqId, regionName, nextBin, nextHash, nextAuxKey, freshCanEdit, freshReason)
end

local function parseTimedCheckpointArgs(argStr)
  local reqId, deadlineStr, target = argStr:match("^([^|]+)|(%d+)|(.+)$")
  if reqId and deadlineStr and target then
    return reqId, tonumber(deadlineStr), target
  end
  return nil, nil, nil
end

local function isDeadlineExpired(deadlineSec)
  local ok, nowSec = pcall(os.time)
  return ok and type(nowSec) == "number" and nowSec > deadlineSec
end

local function loadFailureMessage()
  local ok, mode = pcall(function() return movie.mode() end)
  if ok and (mode == "PLAY" or mode == "RECORD") then
    return "BizHawk rejected the checkpoint while a movie was active. Stop the movie and retry"
  end
  return "BizHawk savestate.load returned false (missing or incompatible checkpoint)"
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
    local reqId, deadlineSec, target = parseTimedCheckpointArgs(line:sub(6))
    if not reqId or not deadlineSec or not target then
      sendJson('{"type":"error","message":"Malformed SAVE command."}')
      return
    end
    if isDeadlineExpired(deadlineSec) then
      sendJson(
        '{"type":"checkpoint_failed","path":"'
          .. escapeJson(target)
          .. '","message":"Checkpoint save request expired before BizHawk executed it","reqId":"'
          .. escapeJson(reqId)
          .. '"}'
      )
      return
    end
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
          .. ',"reqId":"'
          .. escapeJson(reqId)
          .. '"}'
      )
    else
      local msg = ok and "BizHawk savestate.save returned false" or tostring(result)
      sendJson(
        '{"type":"checkpoint_failed","path":"'
          .. escapeJson(target)
          .. '","message":"'
          .. escapeJson(msg)
          .. '","reqId":"'
          .. escapeJson(reqId)
          .. '"}'
      )
    end
  elseif line:sub(1, 5) == "LOAD:" then
    local reqId, deadlineSec, target = parseTimedCheckpointArgs(line:sub(6))
    if not reqId or not deadlineSec or not target then
      sendJson('{"type":"error","message":"Malformed LOAD command."}')
      return
    end
    if isDeadlineExpired(deadlineSec) then
      sendJson(
        '{"type":"checkpoint_restore_failed","path":"'
          .. escapeJson(target)
          .. '","message":"Checkpoint load request expired before BizHawk executed it","reqId":"'
          .. escapeJson(reqId)
          .. '"}'
      )
      return
    end
    local ok, result = pcall(function()
      local didLoad = savestate.load(target)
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
      stateLoadPending = true
      local loadedFrame = emu.framecount()
      lastFrame = loadedFrame
      sendJson(
        '{"type":"checkpoint_loaded","path":"'
          .. escapeJson(target)
          .. '","frame":'
          .. tostring(loadedFrame)
          .. ',"reqId":"'
          .. escapeJson(reqId)
          .. '"}'
      )
    else
      local msg = ok and loadFailureMessage() or tostring(result)
      sendJson(
        '{"type":"checkpoint_restore_failed","path":"'
          .. escapeJson(target)
          .. '","message":"'
          .. escapeJson(msg)
          .. '","reqId":"'
          .. escapeJson(reqId)
          .. '"}'
      )
    end
  elseif line:sub(1, 12) == "READ_REGION:" then
    handleReadRegion(line:sub(13))
  elseif line:sub(1, 13) == "WRITE_REGION:" then
    handleWriteRegion(line:sub(14))
  elseif line:sub(1, 17) == "SET_STEADY_REPEL:" then
    handleSetSteadyRepel(line:sub(18))
  elseif line == "RESYNC" then
    resyncTrackingState()
  elseif line == "FLUSH" then
    pcall(function()
      client.saveram()
    end)
    sendJson('{"type":"flushed","frame":' .. tostring(emu.framecount()) .. "}")
  elseif line == "CLOSE" then
    pendingClose = true
    if activeOverlay and activeOverlay.cleanup then
      pcall(activeOverlay.cleanup)
    end
    pcall(function()
      client.saveram()
    end)
    sendJson('{"type":"closing","frame":' .. tostring(emu.framecount()) .. "}")
    client.exit()
  elseif line == "CLOSE_NO_SAVE" then
    pendingClose = true
    if activeOverlay and activeOverlay.cleanup then
      pcall(activeOverlay.cleanup)
    end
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
    if profileLoadError then
      sendJson('{"type":"error","message":"' .. escapeJson(profileLoadError) .. '"}')
    end
    lastHeartbeatFrame = frame
    lastHeartbeatClock = os.clock()
  elseif isWallIntervalDue(lastHeartbeatClock, lastHeartbeatFrame, frame, 1.0, 600) then
    lastHeartbeatFrame = frame
    lastHeartbeatClock = os.clock()
    sendJson('{"type":"heartbeat","frame":' .. tostring(frame) .. "}")
  end

  local justRestored = false
  if not restored and not restoreAttempted and frame >= 2 then
    restoreAttempted = true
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
      restored = true
      rememberEpoch()
      justRestored = true
      frame = emu.framecount()
      lastFrame = frame
      sendJson(
        '{"type":"checkpoint_loaded","path":"'
          .. escapeJson(restorePath)
          .. '","frame":'
          .. tostring(frame)
          .. ',"reqId":null}'
      )
    else
      local msg = ok and loadFailureMessage() or tostring(result)
      sendJson(
        '{"type":"checkpoint_restore_failed","path":"'
          .. escapeJson(restorePath)
          .. '","message":"'
          .. escapeJson(msg)
          .. '","reqId":null}'
      )
    end
  end

  if activeProfile and activeProfile.pollFrame then
    local ok, err = pcall(
      activeProfile.pollFrame,
      frame,
      (justRestored or wasStateLoad or jumpedBack) and "restore" or nil
    )
    if not ok then
      local prefix = activeProfile.errorPrefix or "RAM probe error"
      sendJson('{"type":"error","message":"' .. escapeJson(prefix) .. ": " .. escapeJson(err) .. '"}')
    end
  end

  if steadyRepelEnabled or pendingRepelClear then
    pcall(syncSteadyRepel, frame, false)
  end

  if isWallIntervalDue(lastCommandPollClock, lastCommandPollFrame, frame, 0.08, 120) then
    overlayNeedsTick = true
    lastCommandPollFrame = frame
    lastCommandPollClock = os.clock()
    local ok, cmd = pcall(comm.socketServerResponse)
    if ok and cmd and cmd:sub(1, 8) == "OVERLAY:" then
      -- A display update must not consume the poll reserved for a timed command.
      local overlay = cmd
      ok, cmd = pcall(comm.socketServerResponse)
      if ok and cmd and cmd ~= "" then handleCommand(cmd) end
      if not pendingClose and activeOverlay and #overlay <= 32768 then
        pcall(activeOverlay.setPayload, overlay:sub(9))
      end
      overlayAckPending = true
    elseif ok and cmd and cmd ~= "" then
      handleCommand(cmd)
    end
    if overlayAckPending then
      overlayAckPending = not sendJson('{"type":"overlay_ready"}')
    end
  end

  if not pendingClose and activeOverlay and overlayNeedsTick then
    local okTick, result = pcall(activeOverlay.tick, frame)
    overlayNeedsTick = okTick and result == true
    if not okTick then
      pcall(console.log, "[Lockin overlay] tick error: " .. tostring(result))
      if activeOverlay.cleanup then
        pcall(activeOverlay.cleanup)
      end
      activeOverlay = nil
    end
  end
end)
