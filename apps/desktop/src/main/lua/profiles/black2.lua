return function(host)
  local EMPTY_TASKS = string.rep("\0", 40)
  local REPEL_OFFSET = 0x21900 + 0x2D -- EncounterSave.repelSteps, immediately before the last used item.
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
    profileId = PROFILE_ID,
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
  local bagHash, ballStacks, domainReady, medicineHash, cachedHealing
  local battleBagHash, cachedBattleCount
  local lastInventoryFrame, lastInventoryClock
  local function reset()
    last, lastFrame, lastClock, validatedBase, pendingBattleReturn = nil, nil, nil, nil, false
    bagHash, ballStacks, medicineHash, cachedHealing = nil, nil, nil, nil
    battleBagHash, cachedBattleCount = nil, nil
    lastInventoryFrame, lastInventoryClock = nil, nil
    savedParty.reset()
    playerParty.reset()
    enemyParty.reset()
    pcDelta.reset()
  end

  local function resolveSave(data, forWrite)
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
    if forWrite or validatedBase ~= base then
      if not block(0, 0x3E0, 0) or not block(25, 0x9EC, 0x18400)
        or not block(27, 0xB0, 0x19400) or not block(55, 0x34, 0x21900) then return end
    end
    if validatedBase ~= base then
      if not block(45, 0x4E0, 0x1FF00) or not block(52, 0xF0, 0x21100) then return end
      for i = 1, 24 do
        if not block(i, 4080, 0x400 + (i - 1) * 4096) then return end
      end
      validatedBase = base
    end
    return base, desc
  end

  local function isIdleField(system, data)
    -- The field overlay also runs underneath menus, dialogues and scripted events.
    -- eventRunning stays set for the frame that releases the last event node.
    local status = word(data + 0x1B8)
    if word(system + 24) ~= 0 or byte(system + 0x35) ~= 0 or byte(data + 0x1C0) ~= 0
      or not valid(status, 20) or byte(status + 0x11) ~= 0 then return false end
    local manager, field = word(system + 8), word(system + 32)
    if not valid(manager, 24) or word(manager + 12) ~= 0 or word(manager + 16) ~= 0
      or not valid(field, 0x158) or word(field + 4) ~= system or word(field + 8) ~= data
      or word(system + 16) ~= FIELD_PROVIDER or word(system + 20) ~= field then return false end
    local proc = word(manager + 8)
    if not valid(proc, 32) or word(proc + 4) ~= 36 or word(word(proc) + 4) ~= FIELD_MAIN
      or word(proc + 8) ~= 2 or word(proc + 12) ~= 0 or word(proc + 16) ~= system
      or word(word(proc + 20)) ~= field or word(proc + 24) ~= 0 or word(proc + 28) ~= 0 then return false end
    -- The loaded map can span multiple zones on a seamless route transition.
    if word(field + 0xD0) ~= 1 or word(field + 0xD4) ~= 3 or half(data + 0x114) >= 615
      or half(field + 0xE0) >= 615 or word(field + 0x148) ~= 0
      or word(field + 0x150) ~= 0 or word(field + 0x154) ~= 0 then return false end
    local taskManager = word(field + 0x144)
    if not valid(taskManager, 12) or byte(taskManager) ~= 10 then return false end
    local tasks = word(taskManager + 4)
    return valid(tasks, 40) and bytes(tasks, 40) == EMPTY_TASKS
  end

  local function resolveSafeWriteContext(action)
    if not memory.usememorydomain("Main RAM") then return nil, false, "Main RAM is unavailable." end
    local system = word(GAME_SYSTEM_PTR)
    local data = valid(system, 0x38) and word(system + 28)
    local base, descriptors
    if valid(data, 0x1C4) then base, descriptors = resolveSave(data, true) end
    if not base then return nil, false, "Load your save before " .. action .. "." end
    local count = byte(base + 0x3DD)
    local layout = {
      base = base, descriptors = descriptors, options = base + 0x19400, repel = base + REPEL_OFFSET,
      boxCount = (count == 8 or count == 16 or count == 24) and count or 0,
    }
    if not isIdleField(system, data) then
      return layout, false, "Return to the overworld and close menus and dialogues before " .. action .. "."
    end
    layout.epoch = host.getEpoch()
    layout.repelHash = hash(layout.repel, 1)
    return layout, true
  end

  local function writeBytes(addr, bin)
    for i = 1, #bin do memory.write_u8(addr - RAM + i - 1, string.byte(bin, i)) end
    return bytes(addr, #bin) == bin
  end

  local function header(kind, frame)
    return '{"type":"' .. kind .. '","profile":"' .. PROFILE_ID .. '","epoch":' .. host.getEpoch()
      .. ',"seq":' .. host.nextSeq() .. ',"frame":' .. frame
  end

  local function readBalls(base)
    local addr = base + 0x18400
    local h = hash(addr, 310 * 4)
    if h == bagHash then return ballStacks end
    local items, stacks = bytes(addr, 310 * 4), {}
    for i = 1, #items, 4 do
      local a, b, q, r = string.byte(items, i, i + 3)
      local id = a + 256 * b
      if (q + r > 0) and ((id >= 1 and id <= 16) or (id >= 492 and id <= 500) or id == 576) then
        stacks[#stacks + 1] = items:sub(i, i + 3)
      end
    end
    bagHash, ballStacks = h, table.concat(stacks)
    return ballStacks
  end

  local encodeCatchContext = host.createCatchContextEncoder()
  local function readCatchContext(setup, flow, mon, pos, base)
    local dex = word(setup + 0x80)
    if not valid(mon, 0x156) or not valid(dex, 90) or word(dex) ~= 0xBEEFCAFE
      or word(setup + 0x78) ~= base + 0x18400 then return end
    -- Fly, Dive, Dig and Shadow Force temporarily prevent throwing a ball.
    if math.floor(byte(mon + 0x155) / 8) % 16 ~= 0 then return end
    local stacks = readBalls(base)
    if stacks == "" then return end
    -- Black 2's capture Pass Power slot stores its active ID and percentage separately.
    local power = byte(CAPTURE_POWER + 0xA) == 0x30 and 100 or half(CAPTURE_POWER + 0x24)
    local extra = ',"battler":' .. pos .. ',"pid":' .. word(word(mon))
      .. ',"types":' .. half(mon + 0xF8) .. ',"form":' .. byte(mon + 0x141)
      .. ',"power":' .. power .. ',"background":' .. word(setup + 8)
      .. ',"terrain":' .. word(setup + 12) .. ',"season":' .. byte(setup + 17)
      .. ',"hour":' .. byte(setup + 20)
    return encodeCatchContext(bytes(mon, 0x34), stacks, bytes(dex + 8, 82), word(flow + 16), nil, nil, extra)
  end

  local function healingItems(base, mask)
    local league = mask % 32
    if league == 0 or league >= 16 then return nil end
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

  -- Scripted bosses usually advance EventWork instead of setting trainer-defeated flags.
  -- Work IDs start at 0x4000. The flags follow 431 little-endian work values.
  local function progress(base)
    local events = bytes(base + 0x1FF00, 0x4E0)
    local function work(id) return host.readBinU16(events, 2 * (id - 0x4000)) end
    local function flag(id)
      return math.floor(events:byte(0x35F + math.floor(id / 8)) / 2 ^ (id % 8)) % 2 == 1
    end
    -- League entry resets 0x967..0x96A. Game clear implies all story and League victories.
    local mask = math.floor(host.readBinU16(events, 0x35E + 0x960 / 8) / 128) % 16
    if flag(0x960) then
      mask = 0xFFFDF -- League bits 0..4 and story bits 6..19.
    else
      local function cleared(bit, done)
        if done then mask = mask + math.floor(2 ^ bit) end
      end
      cleared(6, work(0x40A7) >= 1) -- Hugh, Floccesy Ranch
      cleared(7, work(0x40B6) >= 3) -- Colress, Route 4
      cleared(8, flag(0x2F8)) -- Charles, Route 5
      cleared(9, work(0x40C3) >= 3) -- Rood
      cleared(10, work(0x40CD) >= 1) -- Hugh, Undella
      cleared(11, work(0x40CE) >= 3) -- Zinzolin, Lacunosa
      local opelucid = work(0x40D8)
      cleared(12, opelucid >= 1) -- Zinzolin
      cleared(13, opelucid >= 2) -- Shadow Triad
      cleared(14, work(0x4100) >= 2) -- Zinzolin, Frigate tag battle
      local frigate = work(0x40F3)
      cleared(15, frigate >= 1) -- Zinzolin, last solo battle
      cleared(16, frigate >= 3) -- Colress
      cleared(17, work(0x4101) >= 2) -- Shadow Triad
      cleared(18, work(0x4072) >= 4) -- Ghetsis
      cleared(19, work(0x4124) >= 1) -- Hugh, Victory Road
    end
    return mask
  end

  local function battleClient(work, id)
    local client = word(work + 0x10 + id * 4)
    if valid(client, 0x1B0) and word(client) == work and byte(client + 0x1AE) == id then
      return client
    end
  end

  local function trainerItemsUsed(setup, work)
    local count = 0
    for id = 1, 3, 2 do
      local trainer = word(setup + 0x48 + id * 4)
      if id == 1 or trainer ~= 0 then
        local client = battleClient(work, id)
        if not client or not valid(trainer, 20) or byte(client + 0x1AF) ~= 1 then return nil end
        -- The AI clears a slot in its own copy when it selects an item.
        for i = 0, 6, 2 do
          local original, remaining = half(trainer + 12 + i), half(client + 0xF0 + i)
          if remaining ~= 0 and remaining ~= original then return nil end
          if original ~= 0 and remaining == 0 then count = count + 1 end
        end
      end
    end
    return count
  end

  local function playerBagCount(setup, work, data)
    local bag, client = word(setup + 0x78), battleClient(work, 0)
    if not client or bag ~= word(data + 0x190) then return nil end
    -- Selecting an item temporarily removes it. Ignore reservations until committed or cancelled.
    if word(client + 0x1A8) ~= 0 or half(client + 0x1AC) ~= 0 then return nil end
    local h = hash(bag, 0x998)
    if h == battleBagHash then return cachedBattleCount end
    local items = bytes(bag, 0x4D8) .. bytes(bag + 0x7D8, 0x1C0)
    local count = 0
    for i = 0, #items - 1, 4 do
      local id, qty = host.readBinU16(items, i), host.readBinU16(items, i + 2)
      if id > 0 and id <= 638 and qty <= 999 then count = count + qty end
    end
    battleBagHash, cachedBattleCount = h, count
    return count
  end

  local function battleMon(con, party, client, slot)
    if slot < 0 or slot >= 6 then return end
    local id = slot + (client == 1 and 12 or 0)
    local mon = word(con + 0x84 + 4 * id)
    -- The server can own a separate copy. Verify the source slot and PID against the setup.
    local src = word(con + 0x74 + client * 4)
    local original = party + 8 + slot * 220
    if valid(mon, 28) and byte(mon + 25) == id and valid(src, 0x534)
      and word(mon) == src + 8 + slot * 220 and word(word(mon)) == word(original)
      and half(mon + 16) <= half(mon + 14) and half(mon + 14) > 0 then
      return mon
    end
  end

  -- The server resolves a whole turn ahead and can clear a fainted position immediately.
  -- The player's client applies damage in presentation order and keeps the outgoing mon
  -- in its ordered BattleParty until replacement. Translate that order back to setup slots.
  local function readClientPositions(work, player, enemy, kind, slots, hp)
    if not valid(work, 0x430) then return end
    local client = battleClient(work, 0)
    local con = client and word(client + 4)
    if not valid(con, 0xE8) or word(con) ~= work or word(con + 0xE4) ~= 0 then return end
    local indices = { [0] = 0, [1] = 0 }
    for i = 0, 5 do
      local side = byte(work + 0x428 + i)
      if side == i % 2 and (side == 0 or kind == 1) then
        local party = con + 4 + side * 0x1C
        local index = indices[side]
        indices[side] = index + 1
        if index < byte(party + 24) then
          local mon = word(party + 4 * index)
          if valid(mon, 28) then
            local slot = byte(mon + 25) - side * 12
            if battleMon(con, side == 0 and player or enemy, side, slot) == mon then
              slots[i + 1], hp[i + 1] = slot, half(mon + 16)
            end
          end
        end
      end
    end
  end

  local function battleInfo(proc, overlay, callback, data, base)
    if not ((overlay == 167 and callback == BATTLE_MAIN)
      or (overlay == 166 and callback == BATTLE_RETURN)) then return end
    local param, work = word(proc + 16), word(proc + 20)
    if not valid(param, 8) then return end
    local setup = param
    if overlay == 166 then
      -- Black 2's return parameter stores GameData first, then the original BattleSetup.
      if word(param) ~= data then return end
      setup = word(param + 4)
    elseif not valid(work, 32) or word(work) ~= setup then return end
    if not valid(setup, 0xB0) or word(setup + 0x70) ~= data then return end
    local player, enemy = word(setup + 36), word(setup + 40)
    if not valid(player, 0x534) or not valid(enemy, 0x534) then return end
    local kind, style, zone = word(setup), word(setup + 4), half(setup + 18)
    if kind > 4 or zone >= 615 then return end
    local trainer = word(setup + 0x4C)
    local result = overlay == 166 and word(setup + 0xA8) or nil
    local hp, slots = {}, {}
    local catchContext, faintedWildSlot
    if overlay == 167 then readClientPositions(work, player, enemy, kind, slots, hp) end
    -- Wild targeting and catch odds must use the same server position and HP snapshot.
    local server = overlay == 167 and kind ~= 1 and word(work + 8) or 0
    if valid(server, 0x48) and word(server + 12) == work then
      local con, flow = word(server + 16), word(server + 0x44)
      if valid(con, 0xE4) and word(con) == work and valid(flow, 0x1AD0) then
        local target, position, living = nil, nil, 0
        for i = 0, 5 do
          local pos = flow + 0x1AB8 + 3 * i
          if byte(pos) == 1 and byte(pos + 1) == 1 then
            local slot = byte(pos + 2) - 12
            local mon = battleMon(con, enemy, 1, slot)
            if mon then
              slots[i + 1], hp[i + 1] = slot, half(mon + 16)
              if hp[i + 1] > 0 then
                target, position, living = mon, i, living + 1
              end
            end
          end
        end
        if kind == 0 and living == 1 and byte(setup + 0xAC) == 6 then
          -- The server removes the fainted foe from its position in the same step as the KO.
          -- Confirm zero HP in the party record before treating a missing position as a faint.
          if style == 1 and word(enemy + 4) == 2 then
            local other = 1 - slots[position + 1]
            local mon = battleMon(con, enemy, 1, other)
            if mon and half(mon + 16) == 0 then faintedWildSlot = other end
          end
          catchContext = readCatchContext(setup, flow, target, position, base)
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
    local used, bagCount
    if kind == 1 and overlay == 167 then
      used, bagCount = trainerItemsUsed(setup, work), playerBagCount(setup, work, data)
    end
    local fields = '{"setup":' .. setup .. ',"battleType":' .. kind .. ',"style":' .. style
      .. ',"flags":' .. word(setup + 0x9C) .. ',"zone":' .. zone .. ',"result":' .. json(result)
      .. ',"caughtSlot":' .. byte(setup + 0xAC) .. ',"trainerId":' .. json(kind == 1 and valid(trainer, 4) and word(trainer) or nil)
      .. ',"trainerItemsUsed":' .. json(used) .. ',"playerBagConsumableCount":' .. json(bagCount)
      .. ',"activeSlots":' .. active .. ',"hp":' .. health
      .. (faintedWildSlot and ',"faintedWildSlot":' .. faintedWildSlot or "") .. (catchContext or "")
    return fields, player, enemy
  end

  local function pollFrame(frame, override)
    if not domainReady then domainReady = memory.usememorydomain("Main RAM") end
    if not domainReady then return end
    host.flushPendingEdgePayloads()
    local system = word(GAME_SYSTEM_PTR)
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
    local field = base ~= nil and overlay == 36 and word(proc + 8) == 2 and callback == FIELD_MAIN
    local steps = base and byte(base + REPEL_OFFSET) or nil
    local repelActive = steps and steps > 0
    local id, badges, mask, party, hasBalls, battle, player, enemy, healing
    if base then
      zone = half(data + 0x114)
      if zone >= 615 then zone = nil end
      id, badges = word(base + 0x19414), byte(base + 0x21104)
      party = bytes(base + 0x18E00, 0x534)
      battle, player, enemy = battleInfo(proc, overlay, callback, data, base)
      if override or not last or last.base ~= base or last.zone ~= zone or last.field ~= field
        or last.badges ~= badges
        or (last.battle ~= nil) ~= (battle ~= nil)
        or host.isWallIntervalDue(lastInventoryClock, lastInventoryFrame, frame, 0.25, 30) then
        lastInventoryFrame, lastInventoryClock = frame, os.clock()
        mask = progress(base)
        readBalls(base)
      else
        mask = last.mask
      end
      healing = healingItems(base, mask)
      hasBalls = ballStacks ~= ""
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
      or last.repelActive ~= repelActive or last.id ~= id or last.badges ~= badges or last.mask ~= mask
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
      .. ',"repelSteps":' .. json(steps)
      .. ',"e4HealingItemCount":' .. json(healing)
      .. ',"hasPokeballs":' .. json(hasBalls) .. ',"partyB64":' .. savedParty.encodeJson(party)
      .. ',"battle":' .. battleJson .. '}'
    if reason == "heartbeat" then host.sendJson(payload) else host.enqueueEdgePayload(payload) end
    last = {
      base = base, zone = zone, field = field, id = id, badges = badges, mask = mask,
      repelActive = repelActive, hasBalls = hasBalls, healing = healing, savedVer = savedVer, battle = battle,
      playerVer = playerVer, enemyVer = enemyVer,
    }
    lastFrame, lastClock = frame, os.clock()
  end

  local read16, read32 = host.readBinU16, host.readBinU32
  local function validPk5(slot)
    if read16(slot, 4) ~= 0 then return false end
    local checksum = read16(slot, 6)
    local seed, sum = checksum, 0
    for i = 8, 134, 2 do
      seed = (seed * 0x41C64E6D + 0x6073) % 0x100000000
      sum = sum + host.bxor16(read16(slot, i), math.floor(seed / 65536))
    end
    return sum % 65536 == checksum
  end

  local function validateParty(_, patches, current)
    local patch, count = patches[1], read32(current, 4)
    if #patches ~= 1 or read32(current, 0) ~= 6 or count > 6 or #patch.bytes ~= 220
      or patch.offset < 8 or (patch.offset - 8) % 220 ~= 0 or patch.offset >= 8 + count * 220 then
      return false, "Expected one occupied Black 2 party slot."
    end
    local original = current:sub(patch.offset + 1, patch.offset + 220)
    if read32(original, 0) ~= read32(patch.bytes, 0) or not validPk5(original) or not validPk5(patch.bytes) then
      return false, "The party slot changed or is not safely encrypted."
    end
    return true
  end

  local pocketSizes = { [0] = 0x4D8, [0x624] = 0x1B4, [0x7D8] = 0xC0, [0x898] = 0x100 }
  local function validateBag(_, patches)
    -- Key Items and the Free Space bitset are never writable.
    for _, patch in ipairs(patches) do
      if pocketSizes[patch.offset] ~= #patch.bytes then return false, "Invalid Black 2 Bag pocket." end
      local limit = patch.offset == 0x624 and 1 or 999
      local seen = {}
      for i = 0, #patch.bytes - 1, 4 do
        local id, qty = read16(patch.bytes, i), read16(patch.bytes, i + 2)
        if id > 638 or (id == 0) ~= (qty == 0) or qty > limit or seen[id] then
          return false, "Invalid Black 2 item or quantity."
        end
        if id ~= 0 then seen[id] = true end
      end
    end
    return true
  end

  local function region(action, offset, size, validate, withBoxCount)
    return {
      actionLabel = action,
      size = size,
      read = function(layout)
        local addr = layout.base + offset
        local aux = withBoxCount and layout.boxCount or nil
        return bytes(addr, size), hash(addr, size), aux
      end,
      validateWrite = validate,
      write = function(layout, patches)
        for _, patch in ipairs(patches) do
          if not writeBytes(layout.base + offset + patch.offset, patch.bytes) then return false end
        end
        return true
      end,
      postWrite = function(frame) pollFrame(frame, "edge") end,
    }
  end

  local function boxRegion(index)
    -- Only the 30 stored records belong to the region. The save footer follows them.
    local offset = 0x400 + index * 0x1000
    return region("editing the PC", offset, 4080, function(layout, patches, current)
      if index >= layout.boxCount then return false, "This PC box is locked." end
      local p = layout.descriptors + (index + 1) * 12
      if word(p) ~= index + 1 or word(p + 4) ~= 4080 or word(p + 8) ~= offset then
        return false, "Invalid Black 2 PC box layout."
      end
      local patch = patches[1]
      if #patches ~= 1 or #patch.bytes ~= 136 or patch.offset % 136 ~= 0 then
        return false, "Expected one aligned Black 2 PC slot."
      end
      local original = current:sub(patch.offset + 1, patch.offset + 136)
      local emptyBefore, emptyAfter = host.isDsPcSlotEmpty(original), host.isDsPcSlotEmpty(patch.bytes)
      if emptyBefore == emptyAfter or not validPk5(emptyBefore and patch.bytes or original) then
        return false, "Expected a spawn into an empty PC slot or its undo."
      end
      return true
    end)
  end

  local regions = host.createDsUtilityRegions(bytes, hash, writeBytes, pollFrame)
  regions.trainer = region("reading trainer identity", 0x19404, 32, function()
    return false, "Trainer identity is read-only."
  end, true)
  regions.bag = region("editing the Bag", 0x18400, 0x9EC, validateBag)
  regions.party = region("editing the party", 0x18E00, 0x534, validateParty, true)
  for i = 0, 23 do regions["pc_box_" .. i] = boxRegion(i) end
  return {
    resolveSafeWriteContext = resolveSafeWriteContext,
    resolveRegion = function(name) return regions[name] end,
    repel = {
      readSteps = function()
        if validatedBase then return byte(validatedBase + REPEL_OFFSET) end
      end,
      writeSteps = function(layout, steps)
        -- Steady Repel runs locally, outside the desktop region-write command.
        if (steps ~= 0 and steps ~= 250) or layout.epoch ~= host.getEpoch()
          or not layout.repelHash or layout.repelHash == "" or hash(layout.repel, 1) ~= layout.repelHash then
          return false
        end
        return writeBytes(layout.repel, string.char(steps))
      end,
    },
    pollFrame = pollFrame,
    resetState = reset,
    resyncState = function()
      last = nil
      pcDelta.reset()
    end,
    errorPrefix = ERROR_PREFIX,
  }
end
