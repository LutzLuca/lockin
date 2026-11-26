-- Reads optional runtime config from sibling bridge-config.lua.

local config = {}
local scriptSource = debug.getinfo(1, "S").source
local scriptDir = scriptSource:match("^@(.+[\\/])") or ""
local configOk, loaded = pcall(dofile, scriptDir .. "bridge-config.lua")
if configOk and type(loaded) == "table" then
  config = loaded
end

local restorePath = config.restorePath
local restored = false
local sentHello = false
local lastHeartbeatFrame = -100
local pendingClose = false

comm.socketServerSetTimeout(2)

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
  pcall(function()
    comm.socketServerSend(payload .. "\n")
  end)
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
  elseif frame - lastHeartbeatFrame >= 30 or frame < lastHeartbeatFrame then
    lastHeartbeatFrame = frame
    sendJson('{"type":"heartbeat","frame":' .. tostring(frame) .. "}")
  end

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
      sendJson(
        '{"type":"checkpoint_loaded","path":"'
          .. escapeJson(restorePath)
          .. '","frame":'
          .. tostring(emu.framecount())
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
