-- German Black 2, IRED rev 0. Read-only, including during field scripts and transitions.
return function(host)
  local RAM = 0x02000000
  local function valid(p, size)
    return p and p >= RAM and p % 4 == 0 and p + size <= 0x02400000
  end
  local function word(p)
    if valid(p, 4) then return memory.read_u32_le(p - RAM) end
    return 0
  end
  local function half(p) return memory.read_u16_le(p - RAM) end
  local function byte(p) return memory.read_u8(p - RAM) end
  local function bytes(p, n) return memory.read_bytes_as_binary_string(p - RAM, n) end
  local function hash(p, n) return memory.hash_region(p - RAM, n) end
  local function json(value)
    if value == nil then return "null" end
    return tostring(value)
  end

  local pcDelta = host.createPcDeltaTracker({
    profileId = "ired_rev0",
    boxCount = 24,
    boxesOffset = 0x400,
    boxStride = 4096,
    boxSize = 4080, -- Exclude each block's serialization footer.
    boxNamesOffset = 4,
    boxNamesSize = 960,
    readCurrentBox = word,
    hashRegion = hash,
    readBytes = bytes,
  })
  local savedParty = host.createCachedPartyBuffer()
  local playerParty = host.createCachedPartyBuffer()
  local enemyParty = host.createCachedPartyBuffer()
  local last, lastFrame, lastClock, validatedBase, pendingBattleReturn
  local bagHash, cachedBalls, domainReady, medicineHash, cachedHealing
  local lastBagFrame, lastBagClock
  local function reset()
    last, lastFrame, lastClock, validatedBase, pendingBattleReturn = nil, nil, nil, nil, false
    bagHash, cachedBalls, medicineHash, cachedHealing = nil, nil, nil, nil
    lastBagFrame, lastBagClock = nil, nil
    savedParty.reset()
    playerParty.reset()
    enemyParty.reset()
    pcDelta.reset()
  end

  local function resolveSave(data)
    local control = word(data)
    if not valid(control, 20) then return end
    local save = word(control + 16)
    if not valid(save, 56) or word(save) ~= 0 or word(save + 4) ~= 0x26000
      or word(save + 8) ~= 0x26000 or word(save + 12) ~= 0x31053527 then return end
    local t, size, base = word(save + 44), word(save + 48), word(save + 52)
    if not valid(t, 24) or word(t + 4) ~= 73 or size < 0x25860 or size > 0x26000
      or not valid(base, size) then return end
    local desc = word(t + 20)
    if not valid(desc, 73 * 12) then return end
    local function block(id, len, offset)
      local p = desc + id * 12
      return word(p) == id and word(p + 4) == len and word(p + 8) == offset
    end
    if not block(26, 0x534, 0x18E00) or word(data + 0x194) ~= base + 0x18E00
      or word(data + 0x190) ~= base + 0x18400 or word(data + 0x198) ~= base + 0x19400
      or word(data + 0x1AC) ~= base + 0x1FF00 then return end
    if validatedBase ~= base then
      if not block(0, 0x3E0, 0) or not block(25, 0x9EC, 0x18400)
        or not block(27, 0xB0, 0x19400) or not block(45, 0x4E0, 0x1FF00)
        or not block(52, 0xF0, 0x21100) then return end
      for i = 1, 24 do
        if not block(i, 4080, 0x400 + (i - 1) * 4096) then return end
      end
      validatedBase = base
    end
    return base
  end

  local function header(kind, frame)
    return '{"type":"' .. kind .. '","profile":"ired_rev0","epoch":' .. host.getEpoch()
      .. ',"seq":' .. host.nextSeq() .. ',"frame":' .. frame
  end

  local function balls(base)
    local items = bytes(base + 0x18400, 310 * 4)
    for i = 1, #items, 4 do
      local a, b, q, r = string.byte(items, i, i + 3)
      local id = a + 256 * b
      if (q + r > 0) and ((id >= 1 and id <= 16) or (id >= 492 and id <= 500) or id == 576) then return true end
    end
    return false
  end

  local function healingItems(base, mask)
    if mask == 0 or mask >= 16 then return nil end
    -- Medicine and Berries are adjacent, immediately before the Free Space bitset.
    local start, length = base + 0x18400 + 0x7D8, (48 + 64) * 4
    local h = hash(start, length)
    if h == medicineHash then return cachedHealing end
    local items, count = bytes(start, length), 0
    for i = 1, length, 4 do
      local a, b, q, r = string.byte(items, i, i + 3)
      local id, qty = a + 256 * b, q + 256 * r
      if qty <= 999 and ((id >= 17 and id <= 44) or id == 54 or id == 134 or id == 591 or (id >= 149 and id <= 163)) then
        count = count + qty
      end
    end
    medicineHash, cachedHealing = h, count
    return count
  end

  local function progress(base)
    -- League entry resets 0x967..0x96A. Game clear (0x960) implies all five victories.
    local flags = half(base + 0x1FF00 + 0x35E + 0x960 / 8)
    if flags % 2 == 1 then return 31 end
    return math.floor(flags / 128) % 16
  end

  local function battleInfo(proc, overlay, callback, data)
    if not ((overlay == 167 and callback == 0x02199B49)
      or (overlay == 166 and callback == 0x0219CE35)) then return end
    local param, work = word(proc + 16), word(proc + 20)
    if not valid(param, 8) then return end
    local setup = param
    if overlay == 166 then
      -- IRED's return parameter stores GameData first, then the original BattleSetup.
      if word(param) ~= data then return end
      setup = word(param + 4)
    elseif not valid(work, 24) or word(work) ~= setup then return end
    if not valid(setup, 0xB0) or word(setup + 0x70) ~= data then return end
    local player, enemy = word(setup + 36), word(setup + 40)
    if not valid(player, 0x534) or not valid(enemy, 0x534) then return end
    local kind, style, zone = word(setup), word(setup + 4), half(setup + 18)
    if kind > 4 or zone >= 615 then return end
    local trainer = word(setup + 0x4C)
    local result = overlay == 166 and word(setup + 0xA8) or nil
    local hp, slots = {}, {}
    local server = overlay == 167 and word(work + 8) or 0
    if valid(server, 0x48) and word(server + 12) == work then
      local con, flow = word(server + 16), word(server + 0x44)
      if valid(con, 0xE4) and word(con) == work and valid(flow, 0x1AD0) then
        for i = 0, 5 do
          local pos = flow + 0x1AB8 + 3 * i
          local client, id = byte(pos + 1), byte(pos + 2)
          local slot = id - (client == 1 and 12 or 0)
          if byte(pos) == 1 and client < 2 and slot >= 0 and slot < 6 then
            local mon = word(con + 0x84 + 4 * id)
            local party = client == 0 and player or enemy
            -- The server can own a separate copy. Verify the source slot and PID against the setup.
            local src = word(con + 0x74 + client * 4)
            local original = party + 8 + slot * 220
            if valid(mon, 28) and byte(mon + 25) == id and valid(src, 0x534)
              and word(mon) == src + 8 + slot * 220 and word(word(mon)) == word(original)
              and half(mon + 16) <= half(mon + 14) and half(mon + 14) > 0 then
              slots[i + 1], hp[i + 1] = slot, half(mon + 16)
            end
          end
        end
      end
    end
    local active, health = "null", "[]"
    local n = 0
    for i = 1, 6 do
      if slots[i] then n = i else slots[i], hp[i] = 6, -1 end
    end
    if n > 0 then
      if n % 2 == 1 then n = n + 1 end
      active = "[" .. table.concat(slots, ",", 1, n) .. "]"
      health = "[" .. table.concat(hp, ",", 1, n) .. "]"
    end
    local fields = '{"setup":' .. setup .. ',"battleType":' .. kind .. ',"style":' .. style
      .. ',"flags":' .. word(setup + 0x9C) .. ',"zone":' .. zone .. ',"result":' .. json(result)
      .. ',"caughtSlot":' .. byte(setup + 0xAC) .. ',"trainerId":' .. json(kind == 1 and valid(trainer, 4) and word(trainer) or nil)
      .. ',"activeSlots":' .. active .. ',"hp":' .. health
    return fields, player, enemy
  end

  local function pollFrame(frame, override)
    if not domainReady then domainReady = memory.usememorydomain("Main RAM") end
    if not domainReady then return end
    host.flushPendingEdgePayloads()
    local system = word(0x02141034)
    local data, base, overlay, callback, event, zone, proc
    if valid(system, 36) then
      data = word(system + 28)
      if valid(data, 0x1C4) then base = resolveSave(data) end
      local manager = word(system + 8)
      if valid(manager, 24) then proc = word(manager + 8) end
      if valid(proc, 32) then
        overlay, callback = word(proc + 4), word(word(proc) + 4)
      end
      local node = word(system + 24)
      if valid(node, 20) and word(node + 16) == system then event = word(node + 4) end
    end
    local field = base ~= nil and overlay == 36 and word(proc + 8) == 2 and callback == 0x0217F615
    local id, badges, mask, party, hasBalls, battle, player, enemy, healing
    if base then
      zone = half(data + 0x114)
      if zone >= 615 then zone = nil end
      id, badges, mask = word(base + 0x19414), byte(base + 0x21104), progress(base)
      healing = healingItems(base, mask)
      party = bytes(base + 0x18E00, 0x534)
      battle, player, enemy = battleInfo(proc, overlay, callback, data)
      if override or not last or last.base ~= base or last.zone ~= zone or last.field ~= field
        or (last.battle ~= nil) ~= (battle ~= nil)
        or host.isWallIntervalDue(lastBagClock, lastBagFrame, frame, 0.25, 30) then
        lastBagFrame, lastBagClock = frame, os.clock()
        local itemsHash = hash(base + 0x18400, 310 * 4)
        if itemsHash ~= bagHash then
          cachedBalls, bagHash = balls(base), itemsHash
        end
      end
      hasBalls = cachedBalls
      if battle then
        pendingBattleReturn = true
        player, enemy = bytes(player, 0x534), bytes(enemy, 0x534)
      elseif field then
        -- A full-party catch can reach storage after the return overlay disappears.
        if pendingBattleReturn then pcDelta.armCaptureFollowUp(frame) end
        pcDelta.sendIfNeeded(base, frame, pendingBattleReturn or override ~= nil)
        pendingBattleReturn = false
      end
    elseif validatedBase then
      validatedBase = nil
      pcDelta.reset()
    end
    local savedVer = savedParty.observe(party)
    local playerVer, enemyVer = playerParty.observe(player), enemyParty.observe(enemy)
    local changed = not last or last.base ~= base or last.zone ~= zone or last.field ~= field
      or last.id ~= id or last.badges ~= badges or last.mask ~= mask
      or last.hasBalls ~= hasBalls or last.healing ~= healing or last.savedVer ~= savedVer
      or last.battle ~= battle or last.playerVer ~= playerVer or last.enemyVer ~= enemyVer
    local reason = override or (not last and "init") or (changed and "edge")
      or (host.isWallIntervalDue(lastClock, lastFrame, frame, 3.0, 900) and "heartbeat")
    if not reason then return end
    local trainer = "null"
    if base then
      trainer = '{"tid":' .. (id % 65536) .. ',"sid":' .. math.floor(id / 65536)
        .. ',"badges":' .. badges .. ',"bossProgressMask":' .. mask .. '}'
    end
    local battleJson = "null"
    if battle then
      battleJson = battle .. ',"playerPartyB64":' .. playerParty.encodeJson(player)
        .. ',"enemyPartyB64":' .. enemyParty.encodeJson(enemy) .. '}'
    end
    local payload = header("ram_snapshot", frame) .. ',"reason":"' .. reason .. '","saveValid":' .. tostring(base ~= nil)
      .. ',"fieldActive":' .. tostring(field) .. ',"overlay":' .. json(overlay) .. ',"callback":' .. json(callback)
      .. ',"event":' .. json(event) .. ',"zone":' .. json(zone) .. ',"trainer":' .. trainer
      .. ',"e4HealingItemCount":' .. json(healing)
      .. ',"hasPokeballs":' .. json(hasBalls) .. ',"partyB64":' .. savedParty.encodeJson(party)
      .. ',"battle":' .. battleJson .. '}'
    if reason == "heartbeat" then host.sendJson(payload) else host.enqueueEdgePayload(payload) end
    last = {
      base = base, zone = zone, field = field, id = id, badges = badges, mask = mask,
      hasBalls = hasBalls, healing = healing, savedVer = savedVer, battle = battle,
      playerVer = playerVer, enemyVer = enemyVer,
    }
    lastFrame, lastClock = frame, os.clock()
  end

  return {
    pollFrame = pollFrame,
    resetState = reset,
    resyncState = function()
      last = nil
      pcDelta.reset()
    end,
    errorPrefix = "IRED RAM probe error",
  }
end
