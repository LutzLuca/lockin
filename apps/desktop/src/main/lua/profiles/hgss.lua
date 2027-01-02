local BATTLE_TMPL_0 = 0x0203E3A9
local BATTLE_TMPL_1 = 0x0203E3AD
local BATTLE_TMPL_2 = 0x0203E3C1
local TASK_WILD = 0x02050C19
local TASK_SAFARI = 0x02050D1D
local TASK_ENCOUNTER = 0x02050739
local TASK_BATTLE_RUN = 0x02050661
local hgss = {}

local sizes = { [0] = 0x60, 0x30, 0x5B4, 0x7A0, 0x450, 0x84, [21] = 0x6C, [41] = 0x12300 }

function hgss.layout(host, save, pages)
  local previousEnd = 0
  local addresses = {}
  for id = 0, 41 do
    local entry = id * 16
    local size = host.readBinU32(pages, entry + 4)
    local offset = host.readBinU32(pages, entry + 8)
    if host.readBinU32(pages, entry) ~= id or host.readBinU16(pages, entry + 14) ~= (id == 41 and 1 or 0)
      or size < 4 or size % 4 ~= 0 or (sizes[id] and size ~= sizes[id])
      or offset % 4 ~= 0 or offset < previousEnd or offset + size > 0x23000
      or (id < 41 and offset ~= previousEnd) then
      return nil
    end
    addresses[id] = save + 0x10 + offset
    previousEnd = offset + size
  end
  return {
    save = save, options = addresses[1], party = addresses[2], bag = addresses[3],
    varsFlags = addresses[4], loc = addresses[5], records = addresses[16],
    repel = addresses[21] + 0x65, pc = addresses[41],
  }
end

function hgss.bossMask(varGe, flagSet)
  local function flag(id)
    return flagSet(0x2E0 + math.floor(id / 8), id % 8)
  end
  local function variable(id, value)
    return varGe((id - 0x4000) * 2, value)
  end
  local cleared = flag(0x964)
  local mask = cleared and 31 or 0
  if not cleared then
    for i = 0, 3 do
      if flag(0xE4 + i) then mask = mask + 2 ^ i end
    end
  end
  if variable(0x4075, 2) then mask = mask + 32 end
  if variable(0x40A6, 1) then mask = mask + 64 end
  if variable(0x40A0, 1) then mask = mask + 128 end
  if variable(0x40C5, 1) then mask = mask + 256 end
  if variable(0x40FC, 1) then mask = mask + 512 end
  if variable(0x4131, 1) then mask = mask + 1024 end
  return mask
end
