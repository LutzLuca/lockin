-- Space-adaptive Lockin in-game HUD renderer for BizHawk's native "client" surface.
-- Matches Lockin's warm charcoal palette, renders cached Pokemon PNG sprites, and adapts to
-- MelonDS Hybrid (replacing only the redundant top-right duplicate screen above the touchscreen),
-- pillarbox/letterbox margins, docked client sidebar, or a minimal translucent HUD.
-- Supports 2-player, 3-player, and 4+ player Soul Link associated partner sprites per party slot.
-- The bridge checks geometry on its existing command poll and redraws only on change.

return function(host, opts)
  local SURFACE = "client"
  local FONT = "Segoe UI"
  local SIDEBAR_PAD_W = 228
  local MIN_SIDEBAR_W = 176
  local MAX_SIDEBAR_W = 340
  local MIN_LETTERBOX_H = 30
  local spriteDir = type(opts) == "table" and type(opts.spriteDir) == "string" and opts.spriteDir or nil
  if spriteDir and spriteDir:sub(-1) ~= "/" and spriteDir:sub(-1) ~= "\\" then
    spriteDir = spriteDir .. "/"
  end
  -- An explicit opt-out takes precedence over live MelonDS settings.
  local allowHybrid = type(opts) ~= "table" or opts.ndsHybridTopRight ~= false

  -- Exact Lockin dark design tokens from apps/desktop/src/renderer/src/index.css
  local COLORS = {
    canvasBg = 0xFF19191B,
    cardBg = 0xF4222225,
    cardBgCompact = 0xDC19191B,
    surface2 = 0xFF2C2C30,
    border = 0xFF343439,
    borderSubtle = 0xFF28282C,
    borderStrong = 0xFF505057,
    divider = 0xFF2D2D32,
    linkVeil = 0x5819191B,
    trackBg = 0xFF2C2C30,
    fg = 0xFFF5F4F2,
    fgMuted = 0xFFBFBFC4,
    fgSubtle = 0xFF9C9CA5,
    hpOk = 0xFF66CF8E,
    hpWarn = 0xFFE0A33B,
    hpDanger = 0xFFE45668,
    tone = {
      ok = { fg = 0xFF89E8AC, accent = 0xFF66CF8E, bg = 0xFF15251C, border = 0xFF264D36 },
      warn = { fg = 0xFFFFD081, accent = 0xFFE0A33B, bg = 0xFF272014, border = 0xFF55421F },
      danger = { fg = 0xFFFF9EAE, accent = 0xFFE45668, bg = 0xFF2A161A, border = 0xFF5C2831 },
      shiny = { fg = 0xFFFAE3A7, accent = 0xFFE6B84C, bg = 0xFF272112, border = 0xFF59471B },
      info = { fg = 0xFF92C7FF, accent = 0xFF6CAFFD, bg = 0xFF141F2D, border = 0xFF284669 },
      muted = { fg = 0xFFBFBFC4, accent = 0xFF505057, bg = 0xFF2C2C30, border = 0xFF343439 },
      neutral = { fg = 0xFFF5F4F2, accent = 0xFF505057, bg = 0xFF2C2C30, border = 0xFF343439 },
    },
  }

  local state = nil
  local dirty = false
  local appliedPadRight = 0
  local lastGeometry = nil
  local lastGeomCheckClock = nil
  local lastGeomCheckFrame = -100
  local lastErrorClock = nil

  local function toneStyle(tone)
    return COLORS.tone[tone] or COLORS.tone.neutral
  end

  -- Segoe UI is proportional. Leave room for wide nicknames without splitting UTF-8.
  local function textUnits(str, budget)
    local units = 0
    for i = 1, #str do
      local b = string.byte(str, i)
      if b < 0x80 or b >= 0xC0 then
        local wide = b == 87 or b == 77 or b == 119 or b == 109 or b >= 0xE0
        units = units + (wide and 1.8 or (b >= 65 and b <= 90 and 1.2 or 1))
        if budget and units > budget then return units, i - 1 end
      end
    end
    return units, #str
  end

  local function estimateTextPx(str, charPx)
    return math.ceil(textUnits(str) * (charPx or 6.2))
  end

  local function truncate(str, maxPx, charPx)
    if not str or str == "" or maxPx <= 0 then return "" end
    local budget = maxPx / (charPx or 6.2)
    local units, last = textUnits(str, budget)
    if units <= budget then return str end
    if budget < 4 then return str:sub(1, last) end
    local _, cut = textUnits(str, budget - 2)
    return str:sub(1, cut) .. ".."
  end

  local function drawRect(x, y, w, h, border, fill)
    if w <= 0 or h <= 0 then
      return
    end
    gui.drawRectangle(math.floor(x), math.floor(y), math.floor(w), math.floor(h), border, fill, SURFACE)
  end

  local function drawLine(x1, y1, x2, y2, color)
    if gui.drawLine then
      gui.drawLine(math.floor(x1), math.floor(y1), math.floor(x2), math.floor(y2), color, SURFACE)
    end
  end

  local function drawText(x, y, text, color, size, style, halign, valign)
    if not text or text == "" then
      return
    end
    gui.drawText(
      math.floor(x),
      math.floor(y),
      text,
      color or COLORS.fg,
      nil,
      size or 12,
      FONT,
      style or "regular",
      halign or "left",
      valign or "top",
      SURFACE
    )
  end

  local images = {}
  local imageCount = 0

  local function releaseSprites()
    if imageCount > 0 then
      if gui.clearImageCache then pcall(gui.clearImageCache) end
      images = {}
      imageCount = 0
    end
  end

  local function spritePath(path)
    if not spriteDir or not path or #path > 40 then return "" end
    local variant, id = path:match("^pokemon/gen5/(%a+)/(%d+)%.png$")
    if (variant ~= "normal" and variant ~= "shiny") or #id > 4 then return "" end
    return path
  end

  local function drawSprite(path, x, y, w, h)
    if path == "" or w <= 0 or h <= 0 then return false end
    local fullPath = images[path]
    if fullPath == nil then
      if imageCount >= 96 then releaseSprites() end
      fullPath = spriteDir .. path
      -- BizHawk logs a missing file and returns success, so check once before caching.
      local file = io.open(fullPath, "rb")
      if file then file:close() else fullPath = false end
      images[path] = fullPath
      imageCount = imageCount + 1
    end
    if not fullPath then return false end
    local ok = pcall(gui.drawImage, fullPath, math.floor(x), math.floor(y), math.floor(w), math.floor(h), true, SURFACE)
    if not ok then images[path] = false end
    return ok
  end

  local function drawPill(x, y, text, tone, maxW, fontSize)
    if not text or text == "" or (maxW and maxW < 24) then
      return 0
    end
    local st = toneStyle(tone)
    local fs = fontSize or 11
    local charPx = fs * 0.58
    local clipped = truncate(text, math.max(18, (maxW or 160) - 14), charPx)
    if clipped == "" then
      return 0
    end
    local pillW = math.min(maxW or 160, estimateTextPx(clipped, charPx) + 14)
    local pillH = fs + 7
    drawRect(x, y, pillW, pillH, st.border, st.bg)
    drawText(x + 7, y + 2, clipped, st.fg, fs, "bold")
    return pillW
  end

  local function drawHpBar(x, y, w, h, hp, maxHp)
    if w <= 0 or h <= 0 then
      return
    end
    drawRect(x, y, w, h, COLORS.trackBg, COLORS.trackBg)
    if maxHp <= 0 or hp <= 0 then
      return
    end
    local ratio = math.max(0, math.min(1, hp / maxHp))
    local fillW = math.max(2, math.floor(w * ratio))
    local color = ratio <= 0.2 and COLORS.hpDanger or (ratio <= 0.5 and COLORS.hpWarn or COLORS.hpOk)
    drawRect(x, y, fillW, h, color, color)
  end

  local function drawCard(x, y, w, h, border, bg)
    drawRect(x, y, w, h, border or COLORS.border, bg or COLORS.cardBg)
  end

  local function splitTabs(line)
    local fields = {}
    local idx = 1
    local startPos = 1
    while true do
      local sep = line:find("\t", startPos, true)
      if not sep then
        fields[idx] = line:sub(startPos)
        break
      end
      fields[idx] = line:sub(startPos, sep - 1)
      idx = idx + 1
      startPos = sep + 1
    end
    return fields
  end

  local function parsePayload(b64)
    local raw = host.base64Decode(b64)
    if not raw or raw:sub(1, 2) ~= "M\t" then
      return nil
    end
    local parsed = {
      mode = "off",
      visible = false,
      area = "",
      areaStatus = "",
      areaStatusTone = "muted",
      capLabel = "",
      capDetail = "",
      capTone = "neutral",
      e4Label = "",
      e4Tone = "neutral",
      repelLabel = "",
      repelTone = "muted",
      battle = nil,
      alerts = {},
      party = {},
    }

    for line in (raw .. "\n"):gmatch("([^\n]*)\n") do
      if line ~= "" then
        local f = splitTabs(line)
        local tag = f[1]
        if tag == "M" then
          if parsed.hasMode or (f[2] ~= "auto" and f[2] ~= "sidebar" and f[2] ~= "off") then return nil end
          if f[3] ~= "0" and f[3] ~= "1" then return nil end
          if f[3] == "1" and tonumber(f[4]) ~= host.getEpoch() then
            if f[4] ~= "" then return nil end
            parsed.errorOnly = true
          end
          parsed.hasMode = true
          parsed.mode = f[2]
          parsed.visible = f[3] == "1"
        elseif parsed.errorOnly and tag ~= "A" then
          return nil
        elseif tag == "H" then
          parsed.area = f[2] or ""
          parsed.areaStatus = f[3] or ""
          parsed.areaStatusTone = f[4] or "muted"
          parsed.capLabel = f[5] or ""
          parsed.capDetail = f[6] or ""
          parsed.capTone = f[7] or "neutral"
          parsed.e4Label = f[8] or ""
          parsed.e4Tone = f[9] or "neutral"
          parsed.repelLabel = f[10] or ""
          parsed.repelTone = f[11] or "muted"
        elseif tag == "B" then
          parsed.battle = {
            kind = f[2] or "wild",
            title = f[3] or "Battle",
            verdictLabel = f[4] or "",
            verdictDetail = f[5] or "",
            verdictAttempts = f[6] or "",
            verdictTone = f[7] or "neutral",
            unseenCount = tonumber(f[8]) or 0,
            enemies = {},
          }
        elseif tag == "E" and parsed.battle then
          if #parsed.battle.enemies >= 12 then return nil end
          local flags = f[5] or ""
          parsed.battle.enemies[#parsed.battle.enemies + 1] = {
            label = f[2] or "",
            level = tonumber(f[3]) or 0,
            status = f[4] or "",
            isActive = flags:find("A", 1, true) ~= nil,
            isFainted = flags:find("F", 1, true) ~= nil,
            isShiny = flags:find("S", 1, true) ~= nil,
            spritePath = spritePath(f[6]),
            verdictLabel = f[7] or "",
            verdictTone = f[8] or "neutral",
            verdictDetail = f[9] or "",
            verdictAttempts = f[10] or "",
          }
        elseif tag == "A" then
          if #parsed.alerts >= 3 then return nil end
          parsed.alerts[#parsed.alerts + 1] = {
            tone = f[2] or "warn",
            text = f[3] or "",
          }
        elseif tag == "P" then
          if #parsed.party >= 6 then return nil end
          parsed.party[#parsed.party + 1] = {
            name = f[2] or "",
            level = tonumber(f[3]) or 0,
            hp = tonumber(f[4]) or 0,
            maxHp = tonumber(f[5]) or 0,
            status = f[6] or "",
            tone = f[7] or "neutral",
            spritePath = spritePath(f[8]),
            capWarn = f[9] or "",
            extraLinksCount = tonumber(f[10]) or 0,
            links = {},
          }
        elseif tag == "K" then
          local partyIdx = tonumber(f[2]) or 0
          local mon = parsed.party[partyIdx]
          if mon and #mon.links < 2 then
            mon.links[#mon.links + 1] = {
              partnerIndex = tonumber(f[3]) or 1,
              label = f[4] or "",
              hp = tonumber(f[5]) or -1,
              maxHp = tonumber(f[6]) or -1,
              state = f[7] or "empty",
              tone = f[8] or "muted",
              spritePath = spritePath(f[9]),
            }
          end
        end
      end
    end

    if parsed.errorOnly and #parsed.alerts == 0 then return nil end
    return parsed
  end

  local function applyExtraPadding(targetRight)
    if targetRight == appliedPadRight then
      return false
    end
    if not (client and client.SetClientExtraPadding) then
      return false
    end
    local ok = pcall(function()
      client.SetClientExtraPadding(0, 0, targetRight, 0)
    end)
    if ok then
      appliedPadRight = targetRight
      return true
    end
    return false
  end

  local function clearSurface()
    pcall(function()
      gui.clearGraphics(SURFACE)
    end)
  end

  local function logOverlayError(prefix, err)
    local now = os.clock()
    if lastErrorClock and (now - lastErrorClock) < 5 then
      return
    end
    lastErrorClock = now
    pcall(console.log, "[Lockin overlay] " .. prefix .. ": " .. tostring(err))
  end

  local function hybridScale(bufw, bufh)
    if not nds or nds.getscreenlayout() ~= "Hybrid" or nds.getscreeninvert() ~= false
      or nds.getscreenrotation() ~= "Rotate0" then return nil end
    -- MelonDS scales both the screens and the user-selected gap in the GL buffer.
    local gap = nds.getscreengap()
    local scale = bufh / (384 + gap)
    if scale < 1 or scale % 1 ~= 0 or bufw ~= 768 * scale + math.ceil(gap * scale * 4 / 3) then
      return nil
    end
    return scale
  end

  local function readGeometry()
    local sw = client.screenwidth() or 0
    local sh = client.screenheight() or 0
    if sw <= 0 or sh <= 0 then return nil end
    local bufw = client.bufferwidth() or 0
    local bufh = client.bufferheight() or 0
    if bufw <= 0 or bufh <= 0 then return nil end

    -- The client transform includes integer scaling, stretch and user padding.
    local gameLeft, gameTop = 0, 0
    local gameRight, gameBottom = math.max(1, sw - appliedPadRight), sh
    local okStart, origin = pcall(client.transformPoint, 0, 0)
    local okEnd, edge = pcall(client.transformPoint, bufw, bufh)
    local valid = okStart and okEnd and origin and edge and origin.x >= 0 and origin.y >= 0
      and edge.x > origin.x and edge.y > origin.y and edge.x <= sw and edge.y <= sh
    if valid then
      gameLeft, gameTop, gameRight, gameBottom = origin.x, origin.y, edge.x, edge.y
    end

    local hybridRect = nil
    if allowHybrid and valid and state.mode == "auto" and bufw >= 768 and bufh >= 384 and emu.getsystemid() == "NDS" then
      local ok, scale = pcall(hybridScale, bufw, bufh)
      if ok and scale then
        local qw = math.floor((gameRight - gameLeft) * 256 * scale / bufw)
        local qy = math.max(0, gameTop - 48)
        -- Stop above the midpoint even with a nonzero gap; the touchscreen is below it.
        local qh = math.floor((gameTop + gameBottom) / 2) - qy
        if qw >= 220 and qh >= 165 then
          hybridRect = { x = gameRight - qw, y = qy, w = qw, h = qh }
        end
      end
    end

    return {
      sw = sw,
      sh = sh,
      bufw = bufw,
      bufh = bufh,
      gameLeft = gameLeft,
      gameTop = gameTop,
      gameRight = gameRight,
      gameBottom = gameBottom,
      leftSpace = gameLeft,
      topSpace = gameTop,
      rightSpace = math.max(0, sw - gameRight),
      bottomSpace = math.max(0, sh - gameBottom),
      hybridRect = hybridRect,
    }
  end

  local function drawRecessedLinkTile(link, x, y, boxW, boxH)
    local stateKind = link and link.state or "empty"
    local isDead = stateKind == "dead"
    local isBroken = stateKind == "broken"
    local isGrace = stateKind == "grace"
    local isAlert = isDead or isBroken
    local border = isAlert and COLORS.tone.danger.border
      or (isGrace and COLORS.tone.warn.border or COLORS.borderSubtle)
    local bg = isAlert and COLORS.tone.danger.bg
      or (isGrace and COLORS.tone.warn.bg or COLORS.canvasBg)
    drawRect(x, y, boxW, boxH, border, bg)

    local hasBar = link and not isAlert and not isGrace and link.maxHp > 0 and boxH >= 19
    local sp = math.min(boxW + 4, boxH + (hasBar and -2 or 4))
    local spX = x + math.floor((boxW - sp) / 2)
    local spY = y + math.floor(((hasBar and (boxH - 3) or boxH) - sp) / 2)
    if link and drawSprite(link.spritePath, spX, spY, sp, sp) then
      -- Dim alive partner sprites slightly so they recede behind your hero mon.
      if not isAlert and not isGrace then
        drawRect(x + 1, y + 1, boxW - 2, boxH - 2, 0x00000000, COLORS.linkVeil)
      end
      if isDead then
        if boxH >= 28 then
          drawText(x + math.floor(boxW / 2), y + boxH - 12, "KO", COLORS.hpDanger, 8, "bold", "center")
        else
          -- High-contrast X overlay so KO is never color-only on compact GBA tiles.
          drawLine(x + 3, y + 3, x + boxW - 4, y + boxH - 4, COLORS.hpDanger)
          drawLine(x + boxW - 4, y + 3, x + 3, y + boxH - 4, COLORS.hpDanger)
        end
      elseif isBroken then
        if boxH >= 28 then
          drawText(x + math.floor(boxW / 2), y + boxH - 12, "BRK", COLORS.tone.danger.fg, 8, "bold", "center")
        else
          drawLine(x + 3, y + boxH - 4, x + boxW - 4, y + 3, COLORS.tone.danger.fg)
        end
      elseif isGrace then
        if boxH >= 28 then
          drawText(x + math.floor(boxW / 2), y + boxH - 12, "!", COLORS.tone.warn.fg, 9, "bold", "center")
        else
          drawText(x + boxW - 3, y, "!", COLORS.tone.warn.fg, 9, "bold", "right")
        end
      elseif hasBar then
        drawHpBar(x + 2, y + boxH - 3, boxW - 4, 2, link.hp, link.maxHp)
      end
    elseif isDead then
      drawText(x + math.floor(boxW / 2), y + math.floor(boxH / 2) - 6, "x", COLORS.hpDanger, 9, "bold", "center")
    elseif isBroken then
      drawText(x + math.floor(boxW / 2), y + math.floor(boxH / 2) - 6, "/", COLORS.tone.danger.fg, 9, "bold", "center")
    elseif isGrace then
      drawText(x + math.floor(boxW / 2), y + math.floor(boxH / 2) - 6, "!", COLORS.tone.warn.fg, 9, "bold", "center")
    elseif link and link.state == "alive" then
      drawText(x + math.floor(boxW / 2), y + math.floor(boxH / 2) - 6, truncate(link.label, 10, 5), COLORS.fgMuted, 8, "bold", "center")
      if hasBar then drawHpBar(x + 2, y + boxH - 3, boxW - 4, 2, link.hp, link.maxHp) end
    else
      drawText(x + math.floor(boxW / 2), y + math.floor(boxH / 2) - 6, "-", COLORS.fgSubtle, 9, "regular", "center")
    end
  end

  -- Compact 6-column party strip fallback for very tight vertical budgets (e.g. 768x384 Hybrid).
  local function renderCompactPartyStrip(s, cx, cy, cw, remH)
    local count = math.min(6, #s.party)
    if count == 0 or remH < 26 then
      return
    end
    local gap = 4
    local cellW = math.floor((cw - gap * (count - 1)) / count)
    if cellW < 20 then
      return
    end
    local cellH = math.min(48, remH)
    local spSize = math.min(cellW - 2, cellH - 6)
    for i = 1, count do
      local mon = s.party[i]
      local px = cx + (i - 1) * (cellW + gap)
      local mStyle = toneStyle(mon.tone)
      local cellBorder = (mon.tone == "danger" or mon.tone == "warn") and mStyle.border or COLORS.border
      local cellBg = mon.tone == "danger" and mStyle.bg or COLORS.cardBg
      drawCard(px, cy, cellW, cellH, cellBorder, cellBg)
      if spSize < 20 or not drawSprite(mon.spritePath, px + math.floor((cellW - spSize) / 2), cy + 1, spSize, spSize) then
        drawText(px + math.floor(cellW / 2), cy + 5, truncate(mon.name, cellW - 4, 5.2), COLORS.fg, 9, "bold", "center")
      end
      if mon.capWarn ~= "" then
        drawText(px + cellW - 2, cy + 1, "!", COLORS.hpDanger, 9, "bold", "right")
      end
      drawHpBar(px + 3, cy + cellH - 5, cellW - 6, 3, mon.hp, mon.maxHp)
    end
  end

  -- 3x2 party card grid for MelonDS Hybrid: YOUR mons dominate the foreground while any
  -- 2P/3P linked partner sprites sit smaller and softly dimmed in the background corner.
  local function renderHybridPartyGrid(s, cx, cy, cw, maxY, isLarge)
    local remH = maxY - cy
    local count = math.min(6, #s.party)
    if count == 0 or remH < 26 then
      return
    end

    local cols = cw >= 390 and 3 or 2
    local rows = math.ceil(count / cols)
    local gap = isLarge and 8 or 6
    local cellW = math.floor((cw - gap * (cols - 1)) / cols)
    local maxCardH = isLarge and 142 or 96
    local cellH = math.min(maxCardH, math.floor((remH - gap * (rows - 1)) / rows))
    if cellH < 56 then
      renderCompactPartyStrip(s, cx, cy, cw, remH)
      return
    end

    local padX = isLarge and 10 or 7
    local headerH = isLarge and 22 or 18
    local bodyH = cellH - headerH - 10

    for i = 1, count do
      local mon = s.party[i]
      local col = (i - 1) % cols
      local row = math.floor((i - 1) / cols)
      local px = cx + col * (cellW + gap)
      local py = cy + row * (cellH + gap)
      local mStyle = toneStyle(mon.tone)
      local cellBorder = (mon.tone == "danger" or mon.tone == "warn") and mStyle.border or COLORS.border
      local cellBg = mon.tone == "danger" and mStyle.bg or COLORS.cardBg

      drawCard(px, py, cellW, cellH, cellBorder, cellBg)

      local linkCount = math.min(2, #mon.links)

      -- 1. Background layer (drawn FIRST): smaller, softly dimmed linked partner sprites on right
      if linkCount > 0 then
        local tileGap = isLarge and 4 or 3
        local tileW = isLarge and math.min(40, math.floor((cellW * 0.48 - tileGap) / 2)) or math.min(30, math.floor((cellW * 0.46 - tileGap) / 2))
        local tileH = math.min(tileW + 4, bodyH - 4)
        if tileW >= 22 and tileH >= 22 then
          local groupW = linkCount * tileW + (linkCount - 1) * tileGap
          local startX = px + cellW - padX - groupW
          local tileY = py + cellH - 12 - tileH
          for pIdx = 1, linkCount do
            local link = mon.links[pIdx]
            drawRecessedLinkTile(link, startX + (pIdx - 1) * (tileW + tileGap), tileY, tileW, tileH)
          end
          if mon.extraLinksCount > 0 then
            drawText(px + cellW - padX, tileY - 11, "+" .. tostring(mon.extraLinksCount), COLORS.fgSubtle, 8, "bold", "right")
          end
        end
      end

      -- 2. Foreground hero layer (drawn ON TOP): YOUR Pokemon sprite big and at 100% brightness
      local heroSp = math.min(
        isLarge and 104 or 72,
        math.max(48, bodyH + 14)
      )
      if mon.spritePath ~= "" then
        local spX = linkCount > 0 and (px + (isLarge and -2 or -4)) or (px + math.floor((cellW - heroSp) / 2))
        local spY = py + headerH + math.floor((bodyH - heroSp) / 2) - 2
        drawSprite(mon.spritePath, spX, spY, heroSp, heroSp)
      end

      -- 3. Card header: your mon's name + level (with inline over-cap warning directly on the mon!)
      local nameColor = mon.tone == "neutral" and COLORS.fg or mStyle.fg
      local rightReserve = 36
      if mon.capWarn ~= "" then
        local badgeText = (mon.level > 0 and ("Lv." .. tostring(mon.level) .. " ") or "") .. mon.capWarn
        local bw = math.min(76, estimateTextPx(badgeText, 5.8) + 10)
        drawRect(px + cellW - padX - bw, py + (isLarge and 5 or 4), bw, isLarge and 16 or 14, COLORS.tone.danger.border, COLORS.tone.danger.bg)
        drawText(px + cellW - padX - 5, py + (isLarge and 6 or 5), badgeText, COLORS.tone.danger.fg, isLarge and 10 or 9, "bold", "right")
        rightReserve = bw + 6
      elseif mon.level > 0 then
        drawText(px + cellW - padX, py + (isLarge and 7 or 5), "Lv." .. tostring(mon.level), COLORS.fgSubtle, isLarge and 11 or 10, "regular", "right")
      end

      drawText(
        px + padX,
        py + (isLarge and 6 or 5),
        truncate(mon.name, cellW - padX * 2 - rightReserve, isLarge and 6.6 or 6.0),
        nameColor,
        isLarge and 12 or 11,
        "bold"
      )

      -- Optional status tag (PSN/BRN/SLP) tucked neatly under the level on the right
      if mon.status ~= "" then
        drawText(px + cellW - padX, py + headerH + 2, mon.status, COLORS.tone.warn.fg, isLarge and 10 or 9, "bold", "right")
      end

      -- 4. Your Pokemon's HP bar across the bottom of the card
      drawHpBar(px + padX, py + cellH - 9, cellW - padX * 2, 4, mon.hp, mon.maxHp)
    end
  end

  -- Dedicated dashboard for MelonDS Hybrid's redundant top-right quadrant (strictly above touchscreen!).
  local function renderHybridPanel(s, q)
    local isLarge = q.w >= 560 and q.h >= 420
    local pad = isLarge and 14 or 8
    local x = q.x
    local y = q.y
    local w = q.w
    local h = q.h

    -- BizHawk includes the far outline pixel, so stop just before the touchscreen.
    drawRect(x, y, w - 1, h - 1, COLORS.border, COLORS.canvasBg)

    local cx = x + pad
    local cy = y + pad
    local cw = w - pad * 2
    local maxY = y + h - pad

    -- Row 1: Location + Level Cap (reserve cap number first; drop detail before colliding with area!)
    local titleSize = isLarge and 18 or 14
    local capSize = isLarge and 13 or 11
    local titleCharPx = titleSize * 0.56
    local capCharPx = capSize * 0.58
    local areaText = s.area ~= "" and s.area or (#s.alerts > 0 and "Lockin Alert" or "Lockin")
    local capStr = ""
    if s.capLabel ~= "" then
      local fullCap = s.capDetail ~= "" and (s.capLabel .. "  ·  " .. s.capDetail) or s.capLabel
      local minTitleW = math.min(math.floor(cw * 0.52), math.max(88, estimateTextPx(areaText, titleCharPx)))
      if estimateTextPx(fullCap, capCharPx) + 12 <= cw - minTitleW then
        capStr = fullCap
      else
        capStr = s.capLabel
      end
    end
    local capW = capStr ~= "" and (estimateTextPx(capStr, capCharPx) + 10) or 0
    local titleMaxW = math.max(56, cw - capW - 6)
    drawText(cx, cy, truncate(areaText, titleMaxW, titleCharPx), COLORS.fg, titleSize, "bold")
    if capStr ~= "" then
      local capStyle = toneStyle(s.capTone)
      drawText(
        cx + cw,
        cy + (isLarge and 3 or 2),
        truncate(capStr, math.max(40, cw - 60), capCharPx),
        s.capTone == "neutral" and COLORS.fgMuted or capStyle.fg,
        capSize,
        s.capTone == "danger" and "bold" or "regular",
        "right"
      )
    end
    cy = cy + (isLarge and 26 or 20)

    -- Contextual status pill / E4 / Steady Repel (only rendered when at least one is active)
    local hasStatus = s.areaStatus ~= ""
    local rightTag = s.e4Label ~= "" and s.e4Label or s.repelLabel
    local rightTone = s.e4Label ~= "" and s.e4Tone or s.repelTone
    if hasStatus or rightTag ~= "" then
      local rightReserve = rightTag ~= "" and (estimateTextPx(rightTag, (isLarge and 12 or 11) * 0.58) + 12) or 0
      if hasStatus then
        drawPill(cx, cy, s.areaStatus, s.areaStatusTone, cw - rightReserve, isLarge and 12 or 11)
      end
      if rightTag ~= "" then
        drawText(cx + cw, cy + 3, rightTag, toneStyle(rightTone).fg, isLarge and 12 or 11, "bold", "right")
      end
      cy = cy + (isLarge and 27 or 22)
    else
      cy = cy + 4
    end

    -- Alerts strip (preserve (+N) count outside text truncation!)
    if #s.alerts > 0 and cy + 24 <= maxY then
      local al = s.alerts[1]
      local alStyle = toneStyle(al.tone)
      local extra = #s.alerts > 1 and ("+" .. tostring(#s.alerts - 1)) or ""
      local extraW = extra ~= "" and (estimateTextPx(extra, 6.4) + 10) or 0
      local alH = isLarge and 26 or 22
      drawCard(cx, cy, cw, alH, alStyle.border, alStyle.bg)
      drawText(cx + 9, cy + (isLarge and 5 or 3), truncate(al.text, cw - 18 - extraW, 6.4), alStyle.fg, isLarge and 12 or 11, "bold")
      if extra ~= "" then
        drawText(cx + cw - 8, cy + (isLarge and 5 or 3), extra, alStyle.fg, isLarge and 11 or 10, "bold", "right")
      end
      cy = cy + alH + (isLarge and 8 or 5)
    end

    -- Contextual Battle Card (only during battle)
    if s.battle and cy + 62 <= maxY then
      local b = s.battle
      local vStyle = toneStyle(b.verdictTone)
      local isWildDouble = b.kind == "wild" and #b.enemies >= 2
      local battleH = b.kind == "wild"
          and (isLarge and (isWildDouble and 88 or 84) or (isWildDouble and 68 or 66))
        or (isLarge and 92 or 72)
      if cy + battleH <= maxY then
        drawCard(cx, cy, cw, battleH, COLORS.border, COLORS.cardBg)

        if isWildDouble then
          -- Side-by-side cards for BOTH wild enemies with their own per-enemy verdicts!
          local colGap = 6
          local halfW = math.floor((cw - 16 - colGap) / 2)
          for idx = 1, 2 do
            local en = b.enemies[idx]
            local ex = cx + 8 + (idx - 1) * (halfW + colGap)
            if idx == 2 then
              drawRect(ex - 3, cy + 8, 1, battleH - 16, COLORS.divider, COLORS.divider)
            end
            local sp = isLarge and 62 or 48
            local tx = ex + 2
            if en.spritePath ~= "" then
              drawSprite(en.spritePath, ex - 2, cy + math.floor((battleH - sp) / 2), sp, sp)
              tx = ex + sp - 2
            end
            local tw = (ex + halfW) - tx
            local nameStr = en.label .. (en.level > 0 and (" Lv." .. tostring(en.level)) or "")
            local nameCol = en.isFainted and COLORS.fgSubtle or (en.isShiny and COLORS.tone.shiny.fg or COLORS.fg)
            drawText(tx, cy + (isLarge and 10 or 7), truncate(nameStr, tw, isLarge and 6.8 or 6.0), nameCol, isLarge and 13 or 11, "bold")
            local vLbl = en.verdictLabel ~= "" and en.verdictLabel or (en.isFainted and "KO" or "")
            if en.verdictAttempts ~= "" and vLbl ~= "" then
              vLbl = vLbl .. " " .. en.verdictAttempts
            end
            if vLbl ~= "" then
              drawPill(tx, cy + (isLarge and 32 or 25), vLbl, en.verdictTone, tw, isLarge and 11 or 10)
            end
            if en.verdictDetail ~= "" and isLarge then
              drawText(tx, cy + 58, truncate(en.verdictDetail, tw, 5.8), COLORS.fgSubtle, 10)
            end
          end
        elseif b.kind == "wild" then
          local en = b.enemies[1]
          local spriteSize = isLarge and 78 or 58
          local hasSprite = en and en.spritePath ~= ""
          local textX = cx + 12
          if hasSprite then
            drawSprite(en.spritePath, cx + 2, cy + math.floor((battleH - spriteSize) / 2), spriteSize, spriteSize)
            textX = cx + spriteSize + 4
          end
          local textW = (cx + cw - 12) - textX

          if en then
            local nameStr = en.label .. (en.level > 0 and ("  Lv." .. tostring(en.level)) or "")
            drawText(textX, cy + (isLarge and 12 or 8), truncate(nameStr, textW - (en.status ~= "" and 38 or 0), 7.6), en.isShiny and COLORS.tone.shiny.fg or COLORS.fg, isLarge and 15 or 13, "bold")
            if en.status ~= "" then
              drawText(cx + cw - 12, cy + (isLarge and 14 or 9), en.status, COLORS.tone.warn.fg, isLarge and 12 or 11, "bold", "right")
            end
          else
            drawText(textX, cy + 10, b.title, COLORS.fgMuted, 13, "bold")
          end

          if b.verdictLabel ~= "" then
            local vLabel = b.verdictAttempts ~= "" and (b.verdictLabel .. "  " .. b.verdictAttempts) or b.verdictLabel
            drawPill(textX, cy + (isLarge and 36 or 27), vLabel, b.verdictTone, textW, isLarge and 12 or 10)
          end
          if b.verdictDetail ~= "" then
            drawText(textX, cy + (isLarge and 61 or 48), truncate(b.verdictDetail, textW, 6.2), COLORS.fgSubtle, isLarge and 12 or 10)
          end
        else
          local pillW = b.verdictLabel ~= "" and math.min(150, estimateTextPx(b.verdictLabel, 6.5) + 18) or 0
          drawText(cx + 10, cy + 7, truncate(b.title, cw - pillW - 26, isLarge and 7.5 or 6.5), COLORS.fgMuted, isLarge and 13 or 11, "bold")
          if pillW > 0 then
            drawRect(cx + cw - pillW - 10, cy + 5, pillW, 20, vStyle.border, vStyle.bg)
            drawText(cx + cw - 18, cy + 7, b.verdictLabel, vStyle.fg, 11, "bold", "right")
          end

          local totalSlots = math.min(6, #b.enemies + b.unseenCount)
          if totalSlots > 0 then
            local gap = 6
            local slotW = math.min(isLarge and 82 or 62, math.floor((cw - 20 - gap * (totalSlots - 1)) / totalSlots))
            local slotH = battleH - 34
            local sx = cx + 10
            local sy = cy + 28
            for i = 1, math.min(totalSlots, #b.enemies) do
              local en = b.enemies[i]
              local slotBorder = en.isActive and COLORS.borderStrong or COLORS.border
              drawRect(sx, sy, slotW, slotH, slotBorder, COLORS.surface2)
              local sp = math.min(isLarge and 50 or 36, slotW)
              if not drawSprite(en.spritePath, sx + math.floor((slotW - sp) / 2), sy - 3, sp, sp) then
                drawText(sx + math.floor(slotW / 2), sy + 8, truncate(en.label, slotW - 6, 5.5), en.isFainted and COLORS.fgSubtle or COLORS.fg, 10, "bold", "center")
              end
              local foot = en.isFainted and "KO" or ("Lv." .. tostring(en.level))
              drawText(sx + math.floor(slotW / 2), sy + slotH - 13, foot, en.isFainted and COLORS.hpDanger or COLORS.fgMuted, 10, en.isActive and "bold" or "regular", "center")
              sx = sx + slotW + gap
            end
            for _ = 1, math.max(0, totalSlots - #b.enemies) do
              drawRect(sx, sy, slotW, slotH, COLORS.border, COLORS.canvasBg)
              drawText(sx + math.floor(slotW / 2), sy + math.floor(slotH / 2) - 8, "?", COLORS.fgSubtle, 14, "bold", "center")
              sx = sx + slotW + gap
            end
          end
        end

        cy = cy + battleH + (isLarge and 10 or 6)
      end
    end

    -- Party Section: unified 3x2 grid (hero mons in foreground, 2P/3P linked sprites recessed in background)
    renderHybridPartyGrid(s, cx, cy, cw, maxY, isLarge)
  end

  local function renderSidebar(s, x, yStart, w, maxY)
    local availH = maxY - yStart
    local isTall = availH >= 660
    local isTight = availH < 360
    local isWide = w >= 260
    local y = yStart
    local padX = isTall and 12 or 9
    local cardGap = isTall and 10 or (isTight and 4 or 6)
    local innerW = w - padX * 2

    -- Card 1: Area, contextual encounter status, level cap
    if s.area ~= "" or s.capLabel ~= "" or s.areaStatus ~= "" then
      local hasStatus = s.areaStatus ~= ""
      local hasCapRow = s.capLabel ~= "" or s.e4Label ~= "" or s.repelLabel ~= ""
      local splitCapDetail = not isTight
        and s.capLabel ~= ""
        and s.capDetail ~= ""
        and (isTall or (textUnits(s.capLabel) + textUnits(s.capDetail) > 18))
      local padY = isTall and 10 or (isTight and 5 or 7)
      local titleH = isTall and 26 or (isTight and 17 or 20)
      local statusH = isTall and 26 or 21
      local capRowH = isTall and 20 or 16
      local detailH = isTall and 17 or 15

      local cardH = padY * 2
      if s.area ~= "" then
        cardH = cardH + titleH
      end
      if hasStatus then
        cardH = cardH + statusH
      end
      if hasCapRow then
        cardH = cardH + capRowH
      end
      if splitCapDetail then
        cardH = cardH + detailH
      end

      if y + cardH <= maxY then
        drawCard(x, y, w, cardH, COLORS.border, COLORS.cardBg)
        local cy = y + padY

        if s.area ~= "" then
          local areaFs = isTall and (isWide and 18 or 16) or 13
          drawText(x + padX, cy, truncate(s.area, innerW, areaFs * 0.55), COLORS.fg, areaFs, "bold")
          cy = cy + titleH
        end

        if hasStatus then
          drawPill(x + padX, cy, s.areaStatus, s.areaStatusTone, innerW, isTall and 12 or 11)
          cy = cy + statusH
        end

        if hasCapRow then
          local rightTag = s.e4Label ~= "" and s.e4Label or s.repelLabel
          local rightTone = s.e4Label ~= "" and s.e4Tone or s.repelTone
          local rightFs = isTall and 11 or 10
          local rightW = rightTag ~= "" and (estimateTextPx(rightTag, rightFs * 0.6) + 8) or 0
          local capFs = isTall and 13 or 11
          if s.capLabel ~= "" then
            local capStr = (not splitCapDetail and not isTight and s.capDetail ~= "")
                and (s.capLabel .. "  ·  " .. s.capDetail)
              or s.capLabel
            local capStyle = toneStyle(s.capTone)
            drawText(
              x + padX,
              cy,
              truncate(capStr, innerW - rightW, capFs * 0.57),
              s.capTone == "neutral" and COLORS.fgMuted or capStyle.fg,
              capFs,
              (s.capTone == "danger" or splitCapDetail) and "bold" or "regular"
            )
          end
          if rightTag ~= "" then
            drawText(x + w - padX, cy + (isTall and 1 or 0), rightTag, toneStyle(rightTone).fg, rightFs, "bold", "right")
          end
          cy = cy + capRowH
          if splitCapDetail then
            local detFs = isTall and 11 or 10
            local detColor = s.capTone == "danger" and toneStyle("danger").fg or COLORS.fgSubtle
            drawText(x + padX, cy, truncate(s.capDetail, innerW, detFs * 0.56), detColor, detFs, s.capTone == "danger" and "bold" or "regular")
          end
        end

        y = y + cardH + cardGap
      end
    end

    -- Card 2: Alerts (always rendered before battle/party so critical warnings are never dropped!)
    if #s.alerts > 0 then
      local count = math.min(isTight and 2 or 3, #s.alerts)
      local lineH = isTall and 20 or 16
      local padY = isTall and 8 or 5
      local cardH = padY * 2 + count * lineH
      if y + cardH <= maxY then
        local lead = toneStyle(s.alerts[1].tone)
        drawCard(x, y, w, cardH, lead.border, lead.bg)
        local cy = y + padY
        local alFs = isTall and 12 or 11
        for i = 1, count do
          local al = s.alerts[i]
          drawText(x + padX, cy, truncate(al.text, innerW, alFs * 0.56), toneStyle(al.tone).fg, alFs, i == 1 and "bold" or "regular")
          cy = cy + lineH
        end
        y = y + cardH + cardGap
      end
    end

    -- Card 3: Contextual Battle (with double-wild support & active-first trainer ordering)
    if s.battle then
      local battleStart = y
      local b = s.battle
      local isWildDouble = b.kind == "wild" and #b.enemies >= 2
      if isWildDouble then
        local rowH = isTall and 46 or 34
        local cardH = (isTall and 14 or 10) + rowH * 2
        if y + cardH <= maxY then
          drawCard(x, y, w, cardH, COLORS.border, COLORS.cardBg)
          local cy = y + (isTall and 7 or 5)
          local sp = isTall and 42 or 32
          for idx = 1, 2 do
            local en = b.enemies[idx]
            if idx == 2 then
              drawRect(x + padX, cy - 2, innerW, 1, COLORS.divider, COLORS.divider)
            end
            local tx = x + padX
            if en.spritePath ~= "" then
              drawSprite(en.spritePath, x + 2, cy - 2, sp, sp)
              tx = x + sp + 2
            end
            local tw = (x + w - padX) - tx
            local nameStr = en.label .. (en.level > 0 and (" Lv." .. tostring(en.level)) or "")
            local nameCol = en.isFainted and COLORS.fgSubtle or (en.isShiny and COLORS.tone.shiny.fg or COLORS.fg)
            drawText(tx, cy, truncate(nameStr, tw, isTall and 6.8 or 6.0), nameCol, isTall and 12 or 11, "bold")
            local vLbl = en.verdictLabel ~= "" and en.verdictLabel or (en.isFainted and "KO" or "")
            if vLbl ~= "" then
              drawPill(tx, cy + (isTall and 18 or 14), vLbl, en.verdictTone, tw, isTall and 10 or 9)
            end
            cy = cy + rowH
          end
          y = y + cardH + cardGap
        end
      elseif b.kind == "wild" then
        local en = b.enemies[1]
        local hasDetail = not isTight and b.verdictDetail ~= ""
        local sp = isTall and 70 or (isTight and 40 or 52)
        local cardH = isTall and (hasDetail and 98 or 82) or (isTight and 48 or (hasDetail and 78 or 64))
        if y + cardH <= maxY then
          drawCard(x, y, w, cardH, COLORS.border, COLORS.cardBg)
          local tx = x + padX
          if en and en.spritePath ~= "" then
            drawSprite(en.spritePath, x + 2, y + math.floor((cardH - (hasDetail and 14 or 0) - sp) / 2), sp, sp)
            tx = x + sp + 2
          end
          local tw = (x + w - padX) - tx
          if en then
            local nameFs = isTall and 14 or 11
            local nameStr = en.label .. (en.level > 0 and (" Lv." .. tostring(en.level)) or "")
            drawText(tx, y + (isTall and 10 or 5), truncate(nameStr, tw - (en.status ~= "" and 32 or 0), nameFs * 0.56), en.isShiny and COLORS.tone.shiny.fg or COLORS.fg, nameFs, "bold")
            if en.status ~= "" then
              drawText(x + w - padX, y + (isTall and 12 or 6), en.status, COLORS.tone.warn.fg, isTall and 11 or 10, "bold", "right")
            end
          end
          if b.verdictLabel ~= "" then
            local vLabel = b.verdictAttempts ~= "" and (b.verdictLabel .. " " .. b.verdictAttempts) or b.verdictLabel
            drawPill(tx, y + (isTall and 34 or (isTight and 22 or 27)), vLabel, b.verdictTone, tw, isTall and 12 or 10)
          end
          if hasDetail then
            local detFs = isTall and 11 or 10
            drawText(x + padX, y + cardH - (isTall and 20 or 18), truncate(b.verdictDetail, innerW, detFs * 0.58), COLORS.fgSubtle, detFs)
          end
          y = y + cardH + cardGap
        end
      else
        local maxRows = isTight and 2 or 4
        local enemyRows = math.min(maxRows, #b.enemies)
        local hiddenEnemies = math.max(0, #b.enemies - enemyRows)
        local hiddenKo = 0
        for idx = enemyRows + 1, #b.enemies do
          if b.enemies[idx].isFainted then
            hiddenKo = hiddenKo + 1
          end
        end
        local footParts = {}
        if hiddenEnemies > 0 then
          if hiddenKo == hiddenEnemies then
            footParts[#footParts + 1] = tostring(hiddenKo) .. " KO"
          else
            footParts[#footParts + 1] = "+" .. tostring(hiddenEnemies) .. " more"
          end
        end
        if b.unseenCount > 0 then
          footParts[#footParts + 1] = "+" .. tostring(b.unseenCount) .. " unseen"
        end
        local footText = table.concat(footParts, "  ·  ")
        local hasFoot = footText ~= ""
        local rowStep = isTall and 30 or 22
        local headerStep = isTall and 22 or 17
        local pillStep = isTall and 26 or 21
        local footStep = isTall and 18 or 15
        local cardH = (isTall and 18 or 12) + headerStep + (b.verdictLabel ~= "" and pillStep or 0) + (enemyRows * rowStep) + (hasFoot and footStep or 0)
        if y + cardH <= maxY then
          drawCard(x, y, w, cardH, COLORS.border, COLORS.cardBg)
          local cy = y + (isTall and 9 or 6)
          drawText(x + padX, cy, b.title, COLORS.fgMuted, isTall and 12 or 11, "bold")
          cy = cy + headerStep
          if b.verdictLabel ~= "" then
            drawPill(x + padX, cy, b.verdictLabel, b.verdictTone, innerW, isTall and 12 or 10)
            cy = cy + pillStep
          end
          local spSize = isTall and 36 or 28
          local rowFs = isTall and 12 or 11
          for i = 1, enemyRows do
            local en = b.enemies[i]
            local rowX = x + padX
            if en.spritePath ~= "" then
              drawSprite(en.spritePath, rowX - 4, cy - 4, spSize, spSize)
              rowX = rowX + spSize - 2
            end
            local rightText = en.isFainted and "KO" or ("Lv." .. tostring(en.level))
            local textColor = en.isFainted and COLORS.fgSubtle or COLORS.fg
            drawText(rowX, cy + (isTall and 5 or 2), truncate(en.label, (x + w - padX - 36) - rowX, rowFs * 0.56), textColor, rowFs, en.isActive and "bold" or "regular")
            drawText(x + w - padX, cy + (isTall and 5 or 2), rightText, en.isFainted and COLORS.hpDanger or COLORS.fgSubtle, isTall and 11 or 10, "bold", "right")
            cy = cy + rowStep
          end
          if hasFoot then
            drawText(x + padX, cy + 2, truncate(footText, innerW, 5.8), COLORS.fgSubtle, isTall and 11 or 10)
          end
          y = y + cardH + cardGap
        end
      end
      if y == battleStart and y + 20 <= maxY then
        local summary = b.verdictLabel ~= "" and b.verdictLabel or b.title
        drawPill(x, y, summary, b.verdictTone, w, 11)
        y = y + 20 + cardGap
      end
    end

    -- Card 4: Party with hero sprites + smaller background linked partner tiles
    if #s.party > 0 then
      local count = math.min(6, #s.party)
      local hasAnySprite = false
      local maxLinks = 0
      for i = 1, count do
        if s.party[i].spritePath ~= "" then
          hasAnySprite = true
        end
        if #s.party[i].links > maxLinks then
          maxLinks = math.min(2, #s.party[i].links)
        end
      end

      -- Scale party rows generously in tall/fullscreen viewports while staying compact on small windows.
      local headerPad = isTall and 30 or 22
      local desiredRowH = isTall
          and (maxLinks > 0 and 74 or (hasAnySprite and 58 or 38))
        or (hasAnySprite and 32 or 24)
      local remForRows = (maxY - y) - headerPad
      local rowH = desiredRowH
      if count * rowH > remForRows then
        rowH = math.floor(remForRows / count)
      end

      if rowH < 20 then
        -- Tight vertical budget: fall back to compact 6-mon strip instead of dropping the party!
        renderCompactPartyStrip(s, x, y, w, maxY - y)
        return
      end

      local useTallRow = isTall and rowH >= 52
      local cardH = headerPad + count * rowH

      if y + cardH <= maxY then
        drawCard(x, y, w, cardH, COLORS.border, COLORS.cardBg)
        drawText(x + padX, y + (isTall and 8 or 5), maxLinks > 0 and "LINKED PARTY" or "PARTY", COLORS.fgSubtle, isTall and 11 or 10, "bold")
        local cy = y + (isTall and 28 or 20)

        if useTallRow then
          local spSize = math.min(isWide and 74 or 66, rowH + 6)
          local nameFs = isWide and 15 or 14
          local lvFs = isWide and 12 or 11
          local linkTileW = isWide and 28 or 24
          local linkTileH = maxLinks > 0 and math.min(rowH - 36, isWide and 28 or 24) or 0
          local linkGap = 4

          for i = 1, count do
            local mon = s.party[i]
            local mStyle = toneStyle(mon.tone)
            local nameColor = mon.tone == "neutral" and COLORS.fg or mStyle.fg

            if i > 1 then
              drawRect(x + padX, cy - 2, innerW, 1, COLORS.divider, COLORS.divider)
            end

            if mon.capWarn ~= "" or mon.tone == "danger" then
              drawRect(x + 1, cy - 1, w - 2, rowH - 2, 0x00000000, COLORS.tone.danger.bg)
              drawRect(x + 1, cy - 1, 3, rowH - 2, COLORS.hpDanger, COLORS.hpDanger)
            end

            -- Hero sprite big & 100% bright on the left
            local tx = x + padX
            if hasAnySprite then
              if mon.spritePath ~= "" then
                drawSprite(mon.spritePath, x + 2, cy + math.floor((rowH - spSize) / 2) - 2, spSize, spSize)
              end
              tx = x + spSize + 2
            end

            local contentRight = x + w - padX
            local tw = math.max(70, contentRight - tx)
            local topY = cy + (maxLinks > 0 and 6 or 10)

            -- Top line: mon name + level (or inline over-cap badge)
            local lvReserve = 38
            if mon.capWarn ~= "" then
              local capTag = (mon.level > 0 and ("Lv." .. tostring(mon.level) .. " ") or "") .. mon.capWarn
              local bw = math.min(78, estimateTextPx(capTag, 6.0) + 10)
              drawRect(contentRight - bw, topY - 1, bw, 17, COLORS.tone.danger.border, COLORS.tone.danger.bg)
              drawText(contentRight - 5, topY + 1, capTag, COLORS.tone.danger.fg, 10, "bold", "right")
              lvReserve = bw + 6
            elseif mon.level > 0 then
              drawText(contentRight, topY + 2, "Lv." .. tostring(mon.level), COLORS.fgSubtle, lvFs, "regular", "right")
            end

            drawText(tx, topY, truncate(mon.name, tw - lvReserve, nameFs * 0.56), nameColor, nameFs, "bold")

            -- HP bar right below name
            local hpY = topY + 22
            drawHpBar(tx, hpY, tw, 4, mon.hp, mon.maxHp)

            -- Bottom line: status on left + small softly dimmed linked partner tiles on right
            local footY = hpY + 8
            if mon.status ~= "" then
              drawText(tx, footY + 2, mon.status, COLORS.tone.warn.fg, 10, "bold")
            end
            if maxLinks > 0 and linkTileH >= 18 then
              local extraW = mon.extraLinksCount > 0 and 16 or 0
              local groupW = maxLinks * linkTileW + (maxLinks - 1) * linkGap + extraW
              local lx = contentRight - groupW
              for pIdx = 1, maxLinks do
                local link = nil
                for k = 1, #mon.links do
                  if mon.links[k].partnerIndex == pIdx then
                    link = mon.links[k]
                    break
                  end
                end
                drawRecessedLinkTile(link, lx + (pIdx - 1) * (linkTileW + linkGap), footY, linkTileW, linkTileH)
              end
              if mon.extraLinksCount > 0 then
                drawText(contentRight, footY + math.floor(linkTileH / 2) - 5, "+" .. tostring(mon.extraLinksCount), COLORS.fgSubtle, 9, "bold", "right")
              end
            end

            cy = cy + rowH
          end
        else
          local linkTileW = 19
          local linkGap = 3
          local tileH = math.min(19, rowH - 3)
          local compactSp = math.min(38, rowH + 6)
          for i = 1, count do
            local mon = s.party[i]
            local mStyle = toneStyle(mon.tone)
            local nameColor = mon.tone == "neutral" and COLORS.fg or mStyle.fg

            -- Subtle row highlight when this mon is over the level cap or dead
            if mon.capWarn ~= "" or mon.tone == "danger" then
              drawRect(x + 1, cy - 2, w - 2, rowH - 2, 0x00000000, COLORS.tone.danger.bg)
              drawRect(x + 1, cy - 2, 2, rowH - 2, COLORS.hpDanger, COLORS.hpDanger)
            end

            -- Draw linked partner tiles FIRST (smaller + softly dimmed in the background on the right)
            if maxLinks > 0 and tileH >= 16 then
              local groupW = maxLinks * linkTileW + (maxLinks - 1) * linkGap
              local lx = x + w - padX - groupW
              for pIdx = 1, maxLinks do
                local link = nil
                for k = 1, #mon.links do
                  if mon.links[k].partnerIndex == pIdx then
                    link = mon.links[k]
                    break
                  end
                end
                drawRecessedLinkTile(link, lx + (pIdx - 1) * (linkTileW + linkGap), cy + 1, linkTileW, tileH)
              end
            end

            -- Draw YOUR hero sprite LARGER and at 100% brightness
            local tx = x + padX
            if hasAnySprite and rowH >= 24 then
              if mon.spritePath ~= "" then
                drawSprite(mon.spritePath, x + 2, cy + math.floor((rowH - compactSp) / 2) - 2, compactSp, compactSp)
              end
              tx = x + compactSp + 2
            end

            local linkReserve = (maxLinks > 0 and tileH >= 16) and (maxLinks * linkTileW + (maxLinks - 1) * linkGap + 6) or 0
            if mon.extraLinksCount > 0 then
              drawText(x + w - padX - linkReserve, cy + 2, "+" .. tostring(mon.extraLinksCount), COLORS.fgSubtle, 9, "bold", "right")
              linkReserve = linkReserve + 16
            end
            local contentRight = x + w - padX - linkReserve
            local tw = contentRight - tx

            local lvReserve = 30
            if mon.capWarn ~= "" then
              local capTag = (mon.level > 0 and ("Lv." .. tostring(mon.level) .. " ") or "") .. mon.capWarn
              drawText(contentRight, cy + 1, capTag, COLORS.tone.danger.fg, 9, "bold", "right")
              lvReserve = estimateTextPx(capTag, 5.8) + 6
            elseif mon.level > 0 then
              drawText(contentRight, cy + 2, "Lv." .. tostring(mon.level), COLORS.fgSubtle, 10, "regular", "right")
            end

            if mon.status ~= "" and mon.capWarn == "" then
              drawText(contentRight - lvReserve, cy + 2, mon.status, COLORS.tone.warn.fg, 9, "bold", "right")
              lvReserve = lvReserve + 26
            end

            drawText(tx, cy + 1, truncate(mon.name, tw - lvReserve, 6.1), nameColor, 11, (mon.tone == "danger" or mon.capWarn ~= "") and "bold" or "regular")
            drawHpBar(tx, cy + math.min(18, rowH - 5), tw, 3, mon.hp, mon.maxHp)

            cy = cy + rowH
          end
        end
      end
    end
  end

  local function renderHorizontalBar(s, x, y, w, bg, showCenterContext)
    local h = 24
    drawRect(x, y, w, h, COLORS.border, bg)

    local padX = 9
    local charPx = 6.5

    -- Build right-hand parts, dropping milestone detail if horizontal budget is tight.
    local rightParts = {}
    if s.capLabel ~= "" then
      local fullCap = s.capDetail ~= "" and (s.capLabel .. " · " .. s.capDetail) or s.capLabel
      local capStr = (w >= 460 or s.capTone == "danger") and fullCap or s.capLabel
      rightParts[#rightParts + 1] = {
        text = capStr,
        color = s.capTone == "neutral" and COLORS.fgMuted or toneStyle(s.capTone).fg,
      }
    end
    if s.e4Label ~= "" then
      rightParts[#rightParts + 1] = { text = s.e4Label, color = toneStyle(s.e4Tone).fg }
    elseif s.repelLabel ~= "" and w >= 360 then
      rightParts[#rightParts + 1] = { text = s.repelLabel, color = toneStyle(s.repelTone).fg }
    end

    local maxRightBudget = math.floor(w * 0.44)
    local rx = x + w - padX
    local usedRight = 0
    for i = #rightParts, 1, -1 do
      local part = rightParts[i]
      local needed = estimateTextPx(part.text, charPx) + 12
      if usedRight + needed <= maxRightBudget or i == 1 then
        local clipped = truncate(part.text, math.max(36, maxRightBudget - usedRight), charPx)
        if clipped ~= "" then
          drawText(rx, y + 5, clipped, part.color, 11, "bold", "right")
          local step = estimateTextPx(clipped, charPx) + 12
          rx = rx - step
          usedRight = usedRight + step
        end
      end
    end

    local statusStyle = toneStyle(s.areaStatusTone)
    local leftText = s.area
    if s.areaStatus ~= "" then
      leftText = leftText ~= "" and (leftText .. " · " .. s.areaStatus) or s.areaStatus
    end

    -- Prioritize danger alerts (e.g. restore failed / wipe) ABOVE battle verdicts so critical
    -- failures are never hidden in letterbox mode!
    local centerText = ""
    local centerColor = COLORS.fg
    if showCenterContext then
      local hasDangerAlert = #s.alerts > 0 and s.alerts[1].tone == "danger"
      if hasDangerAlert then
        centerText = s.alerts[1].text
        centerColor = toneStyle("danger").fg
      elseif s.battle and s.battle.verdictLabel ~= "" then
        local b = s.battle
        centerText = b.verdictLabel
        if b.verdictAttempts ~= "" then
          centerText = centerText .. " " .. b.verdictAttempts
        end
        if b.kind == "trainer" and b.unseenCount > 0 then
          centerText = centerText .. " · +" .. tostring(b.unseenCount) .. " unseen"
        end
        centerColor = toneStyle(b.verdictTone).fg
      elseif #s.alerts > 0 then
        centerText = s.alerts[1].text
        centerColor = toneStyle(s.alerts[1].tone).fg
      end
    end

    local totalAvail = math.max(40, rx - (x + padX))
    if leftText == "" and centerText ~= "" then
      drawText(x + padX, y + 5, truncate(centerText, totalAvail, charPx), centerColor, 11, "bold")
    elseif centerText ~= "" and totalAvail < 200 and #s.alerts > 0 and s.alerts[1].tone == "danger" then
      drawText(x + padX, y + 5, truncate(centerText, totalAvail, charPx), centerColor, 11, "bold")
    elseif centerText ~= "" and totalAvail >= 200 then
      local leftMax = math.floor(totalAvail * 0.45)
      local centerMax = totalAvail - leftMax - 12
      drawText(x + padX, y + 5, truncate(leftText, leftMax, charPx), s.areaStatus ~= "" and statusStyle.fg or COLORS.fg, 11, "bold")
      drawText(x + padX + leftMax + 10, y + 5, truncate(centerText, centerMax, charPx), centerColor, 11, "bold")
    else
      drawText(x + padX, y + 5, truncate(leftText, totalAvail, charPx), s.areaStatus ~= "" and statusStyle.fg or COLORS.fg, 11, "bold")
    end
  end

  local function renderCompactHud(s, geom)
    local sw = geom.sw
    local margin = 6
    local barW = sw - margin * 2
    local cy = 4
    if s.area ~= "" or s.areaStatus ~= "" or s.capLabel ~= "" or s.e4Label ~= "" or s.repelLabel ~= "" then
      renderHorizontalBar(s, margin, 4, barW, COLORS.cardBgCompact, false)
      cy = 32
    end
    local battleChipW = 0
    local alertY = cy
    if s.battle then
      local b = s.battle
      local isSingleWild = b.kind == "wild" and #b.enemies == 1
      local en = b.enemies[1]
      local hasSprite = isSingleWild and en and en.spritePath ~= ""
      local chipW = math.min(barW, 220, math.max(150, math.floor(sw * 0.44)))
      battleChipW = chipW
      local chipX = sw - chipW - margin
      local vStyle = toneStyle(b.verdictTone)
      local hasDetail = b.verdictDetail ~= ""
      local hasUnseen = b.kind == "trainer" and b.unseenCount > 0
      local chipH = hasSprite and 48 or ((hasDetail or hasUnseen) and 42 or 28)
      if sw - chipW - margin * 3 < 96 then alertY = cy + chipH + 4 end
      drawCard(chipX, cy, chipW, chipH, vStyle.border, COLORS.cardBgCompact)
      local tx = chipX + 8
      if hasSprite then
        drawSprite(en.spritePath, chipX + 2, cy + 2, 44, 44)
        tx = chipX + 48
      end
      local tw = (chipX + chipW - 8) - tx
      local iy = cy + (hasSprite and 8 or 6)
      local verdictStr = b.verdictLabel ~= "" and b.verdictLabel or b.title
      if b.verdictAttempts ~= "" then verdictStr = verdictStr .. " " .. b.verdictAttempts end
      drawText(tx, iy, truncate(verdictStr, tw, 6.2), vStyle.fg, 11, "bold")
      iy = iy + 16
      if hasDetail then
        drawText(tx, iy, truncate(b.verdictDetail, tw, 5.9), COLORS.fgMuted, 10)
      elseif hasUnseen then
        local seenAlive = 0
        for i = 1, #b.enemies do
          if not b.enemies[i].isFainted then
            seenAlive = seenAlive + 1
          end
        end
        drawText(tx, iy, tostring(seenAlive) .. " seen · +" .. tostring(b.unseenCount) .. " unseen", COLORS.fgMuted, 10)
      end
    end

    if #s.alerts > 0 then
      local count = math.min(2, #s.alerts)
      local maxLeftW = battleChipW > 0 and alertY == cy and (sw - battleChipW - margin * 3) or barW
      local pillW = math.min(240, maxLeftW)
      if pillW >= 96 then
        local lead = toneStyle(s.alerts[1].tone)
        local pillH = 8 + count * 15
        drawCard(margin, alertY, pillW, pillH, lead.border, lead.bg)
        local ay = alertY + 4
        for i = 1, count do
          local al = s.alerts[i]
          drawText(margin + 8, ay, truncate(al.text, pillW - 14, 6.0), toneStyle(al.tone).fg, 10, "bold")
          ay = ay + 15
        end
      end
    end
  end

  local function renderNow()
    if not state or state.mode == "off" or not state.visible then
      applyExtraPadding(0)
      releaseSprites()
      if lastGeometry then clearSurface() end
      lastGeometry = nil
      dirty = false
      return
    end

    local shNow = client.screenheight() or 0
    local desiredPad = state.mode == "sidebar" and (shNow >= 720 and 280 or SIDEBAR_PAD_W) or 0
    if applyExtraPadding(desiredPad) then
      clearSurface()
      dirty = true
      lastGeometry = nil
      return
    end

    local geom = readGeometry()
    if not geom then
      if lastGeometry then clearSurface() end
      dirty = false
      lastGeometry = nil
      return
    end

    local prev = lastGeometry
    if not dirty and prev and prev.sw == geom.sw and prev.sh == geom.sh
      and prev.bufw == geom.bufw and prev.bufh == geom.bufh
      and prev.gameLeft == geom.gameLeft and prev.gameTop == geom.gameTop
      and prev.gameRight == geom.gameRight and prev.gameBottom == geom.gameBottom
      and (prev.hybridRect == nil) == (geom.hybridRect == nil) then
      return
    end

    dirty = false

    local okDraw, drawErr = pcall(function()
      gui.clearGraphics(SURFACE)

      local sidebarTop = math.max(6, math.min(geom.gameTop + 4, math.max(6, geom.sh - 460)))
      if state.mode == "sidebar" and geom.rightSpace >= MIN_SIDEBAR_W then
        local availW = geom.rightSpace - 12
        local w = math.min(MAX_SIDEBAR_W, availW)
        local x = math.min(geom.gameRight + 6, geom.sw - w - 6)
        renderSidebar(state, math.max(4, x), sidebarTop, w, geom.sh - 6)
      elseif geom.hybridRect then
        renderHybridPanel(state, geom.hybridRect)
      elseif geom.rightSpace >= MIN_SIDEBAR_W then
        local w = math.min(MAX_SIDEBAR_W, geom.rightSpace - 12)
        renderSidebar(state, geom.gameRight + 6, sidebarTop, w, geom.sh - 6)
      elseif geom.leftSpace >= MIN_SIDEBAR_W then
        local w = math.min(MAX_SIDEBAR_W, geom.leftSpace - 12)
        renderSidebar(state, 6, sidebarTop, w, geom.sh - 6)
      elseif geom.topSpace >= MIN_LETTERBOX_H then
        local barY = math.max(3, math.floor((geom.topSpace - 24) / 2))
        renderHorizontalBar(state, 8, barY, geom.sw - 16, COLORS.cardBg, true)
      elseif geom.bottomSpace >= MIN_LETTERBOX_H then
        local barY = geom.gameBottom + math.max(3, math.floor((geom.bottomSpace - 24) / 2))
        renderHorizontalBar(state, 8, barY, geom.sw - 16, COLORS.cardBg, true)
      else
        renderCompactHud(state, geom)
      end
    end)

    if okDraw then
      lastGeometry = geom
    else
      lastGeometry = nil
      clearSurface()
      logOverlayError("render failed", drawErr)
    end
  end

  return {
    setPayload = function(b64)
      local nextState = parsePayload(b64)
      if not nextState then
        return
      end
      state = nextState
      dirty = true
    end,
    invalidate = function()
      state = nil
      dirty = true
    end,
    tick = function(frame)
      if not dirty and (not state or state.mode == "off" or not state.visible) then return end
      if dirty or host.isWallIntervalDue(lastGeomCheckClock, lastGeomCheckFrame, frame, 0.2, 600) then
        lastGeomCheckClock = os.clock()
        lastGeomCheckFrame = frame
        renderNow()
        return dirty
      end
    end,
    cleanup = function()
      state = nil
      dirty = false
      lastGeometry = nil
      applyExtraPadding(0)
      releaseSprites()
      clearSurface()
    end,
  }
end
