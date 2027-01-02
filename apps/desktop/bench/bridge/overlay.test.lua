-- Run from the repository root with Lua 5.4. No emulator, files or live RAM are needed.
local frame, now, host, onFrame, onLoad = 0, 0
local width, height, padding, left, top = 240, 160, 0, 0, 0
local system, layout, inverted, rotation, gap = "GBA", "Hybrid", false, "Rotate0", 0
local commands, rects, texts, errors = {}, {}, {}, {}
local polls, clears, acks, resyncs, images = 0, 0, 0, 0, 0
os.clock = function() return now end
emu = { framecount = function() return frame end, getsystemid = function() return system end }
gameinfo = { getromname = function() return "test" end }
console = { log = function(msg) errors[#errors + 1] = msg end }
event = {
  onframeend = function(cb) onFrame = cb end,
  onloadstate = function(cb) onLoad = cb end,
  onexit = function() end,
}
comm = {
  socketServerSetTimeout = function() end,
  socketServerResponse = function() return table.remove(commands, 1) or "" end,
  socketServerSend = function(wire)
    if wire:find("overlay_ready") then acks = acks + 1 end
    return #wire + #tostring(#wire) + 1
  end,
}
client = {
  screenwidth = function() return width + padding + 2 * left end,
  screenheight = function() return height + 2 * top end,
  bufferwidth = function() return width end,
  bufferheight = function() return height end,
  transformPoint = function(x, y) return { x = x + left, y = y + top } end,
  SetClientExtraPadding = function(_, _, right) padding = right end,
}
nds = {
  getscreenlayout = function() return layout end,
  getscreeninvert = function() return inverted end,
  getscreenrotation = function() return rotation end,
  getscreengap = function() return gap end,
}
gui = {
  clearGraphics = function()
    rects, texts = {}, {}
    clears = clears + 1
  end,
  drawRectangle = function(x, y, w, h) rects[#rects + 1] = { x = x, y = y, w = w, h = h } end,
  drawText = function(_, y, text) texts[text] = y end,
  drawImage = function() images = images + 1 end,
}
local loadScript = dofile
dofile = function(path)
  if path:match("bridge%-config.lua$") then
    return { profileFile = "test-profile", overlayFile = "overlay.lua", spriteDir = "sprites" }
  elseif path:match("test%-profile$") then
    return function(h)
      host = h
      return {
        pollFrame = function() polls = polls + 1 end,
        resyncState = function() resyncs = resyncs + 1 end,
      }
    end
  end
  return loadScript(path)
end
loadScript("apps/desktop/src/main/lua/core.lua")
dofile = loadScript

local function advance(count)
  for _ = 1, count do
    frame = frame + 1
    now = now + 0.001
    onFrame()
  end
  assert(polls == frame and #errors == 0, errors[1])
end

local function publish(payload)
  commands = { "OVERLAY:" .. host.base64Encode(payload), "RESYNC" }
  local before = acks
  now = now + 1
  advance(1)
  assert(acks == before + 1 and resyncs == acks and #commands == 0)
end

local auto = "M\tauto\t1\t0\nH\tRoute 1"
publish("M\tauto\t1\t\nA\tdanger\tCheckpoint restore failed")
assert(texts["Checkpoint restore failed"])
publish("M\tsidebar\t1\t0\nH\tRoute 1\tWild open\tok\tCap 20\nB\ttrainer\tTrainer battle\tNo items\t\t\tmuted\t5\nE\tPikachu\t10\t\tA")
advance(1)
assert(texts["No items"], "tight sidebar dropped battle verdict")
publish(auto .. "\nB\ttrainer\tTrainer battle\t\t\t\tneutral\t3\nA\tdanger\tParty wiped")
advance(1)
assert(texts["Trainer battle"] and texts["Party wiped"] >= 74)
local initial = clears
advance(5000)
assert(clears == initial, "idle turbo repainted")

system, width, height = "NDS", 768, 384
local disabledHybrid = loadScript("apps/desktop/src/main/lua/overlay.lua")(host, { ndsHybridTopRight = false })
disabledHybrid.setPayload(host.base64Encode(auto))
disabledHybrid.tick(frame)
assert(rects[1].x == 6, "explicit Hybrid opt-out ignored")
disabledHybrid.cleanup()
advance(250)
local panel = rects[1]
assert(panel.x == 512 and panel.x + panel.w == 767 and panel.y + panel.h == 191, "incorrect inclusive Hybrid outline")
publish("M\tauto\t1\t0\nH\tRoute 2\tWild open\tok\tCap 88\tRed (Mt. Silver)\tneutral")
local hasCap = false
for label in pairs(texts) do
  if label:find("^Cap 88") then hasCap = true end
end
assert(texts["Route 2"] and texts["Wild open"] and hasCap, "Hybrid dropped HGSS route status or cap")
local party = string.rep("\nP\tWWWWWWWWWW\t100\t1\t40\t\tneutral\tpokemon/gen5/normal/25.png", 6)
publish(auto .. party)
for _, r in ipairs(rects) do
  assert(r.x >= 512 and r.x + r.w < 768 and r.y + r.h < 192, "party crossed hybrid bounds")
end
assert(images == 0 and not texts["WWWWWWWWWW"], "missing sprite fallback overflowed")
publish(auto .. "\nB\twild\tWild pair\tCatch\nE\tOne\t10\t\tA\t\tCatch\tok\nE\tTwo\t10\t\tF\t\tKO\tmuted")
assert(texts.Catch and texts.KO)
inverted = true
advance(250)
assert(rects[1].x == 6, "inverted layout covered")
inverted, rotation = false, "Rotate180"
advance(250)
assert(rects[1].x == 6, "rotated layout covered")
rotation, width, height, gap = "Rotate0", 1600, 816, 24
advance(250)
assert(rects[1].x == 1088 and rects[1].y + rects[1].h < 408)
layout, width, height, left = "Vertical", 256, 384, 200
advance(250)
assert(rects[1].x >= 456, "ignored actual game bounds")

publish("M\tsidebar\t1\t0\nH\tRoute 1")
advance(1)
assert(padding > 0)
publish("M\toff\t0")
assert(padding == 0 and #rects == 0)
publish(auto)
onLoad()
publish(auto)
assert(#rects == 0, "accepted pre-load epoch")
publish("M\tauto\t1\t1\nH\tRoute 2\nP\tMon\t5\t5\t10\t\tneutral\t../../outside.png")
assert(texts["Route 2"] and images == 0)
commands = { "OVERLAY:!\nCLOSE", "RESYNC" }
advance(100)
assert(resyncs == acks and texts["Route 2"])
publish(string.rep("x", 40000))
assert(texts["Route 2"])
print("Overlay bridge and layout checks passed")
