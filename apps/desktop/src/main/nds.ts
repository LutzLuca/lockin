export function parseNitroFiles(rom: Buffer): Map<string, Buffer> {
  if (rom.length < 0x50) {
    throw new Error("ROM buffer is too small for Nitro filesystem header.");
  }
  const fnt = rom.readUInt32LE(0x40);
  const fntSize = rom.readUInt32LE(0x44);
  const fat = rom.readUInt32LE(0x48);
  const fatSize = rom.readUInt32LE(0x4c);
  if (fnt + fntSize > rom.length || fat + fatSize > rom.length) {
    throw new Error("Invalid Nitro filesystem table bounds.");
  }

  const files = new Map<string, Buffer>();
  const visited = new Set<number>();

  const walkDir = (dirId: number, prefix: string): void => {
    if (visited.has(dirId) || visited.size > 1024) {
      throw new Error("Invalid or cyclic Nitro directory tree.");
    }
    visited.add(dirId);
    const entry = fnt + (dirId & 0x0fff) * 8;
    if (entry + 8 > fnt + fntSize) {
      throw new Error("Invalid Nitro directory entry index.");
    }
    let pos = fnt + rom.readUInt32LE(entry);
    let fileId = rom.readUInt16LE(entry + 4);
    while (pos < fnt + fntSize) {
      const len = rom[pos++] ?? 0;
      if (len === 0) return;
      const nameLen = len & 0x7f;
      const isDir = (len & 0x80) !== 0;
      if (nameLen === 0 || pos + nameLen + (isDir ? 2 : 0) > fnt + fntSize) {
        throw new Error("Invalid Nitro directory name entry.");
      }
      const name = rom.subarray(pos, pos + nameLen).toString("ascii");
      pos += nameLen;
      if (isDir) {
        const nextId = rom.readUInt16LE(pos);
        pos += 2;
        walkDir(nextId, `${prefix}${name}/`);
      } else {
        if (fileId * 8 + 8 > fatSize) {
          throw new Error("Invalid Nitro FAT file index.");
        }
        const start = rom.readUInt32LE(fat + fileId * 8);
        const end = rom.readUInt32LE(fat + fileId * 8 + 4);
        fileId++;
        if (end < start || end > rom.length) {
          throw new Error("Invalid Nitro FAT file extent.");
        }
        files.set(`${prefix}${name}`, rom.subarray(start, end));
      }
    }
    throw new Error("Unterminated Nitro directory.");
  };

  walkDir(0xf000, "");
  return files;
}

export function parseNarcMembers(data: Buffer): readonly Buffer[] {
  if (data.length < 16 || data.toString("ascii", 0, 4) !== "NARC") {
    throw new Error("Invalid NARC header.");
  }
  let pos = data.readUInt16LE(12);
  let offsets: [number, number][] = [];
  let body: Buffer | null = null;
  while (pos + 8 <= data.length) {
    const tag = data.toString("ascii", pos, pos + 4);
    const size = data.readUInt32LE(pos + 4);
    if (size < 8 || pos + size > data.length) {
      throw new Error("Invalid NARC chunk extent.");
    }
    if (tag === "BTAF") {
      const count = data.readUInt16LE(pos + 8);
      if (12 + count * 8 > size) {
        throw new Error("Invalid NARC BTAF table.");
      }
      offsets = Array.from({ length: count }, (_, i) => [
        data.readUInt32LE(pos + 12 + i * 8),
        data.readUInt32LE(pos + 16 + i * 8),
      ]);
    } else if (tag === "GMIF") {
      body = data.subarray(pos + 8, pos + size);
    }
    pos += size;
  }
  if (!body) {
    throw new Error("Missing NARC GMIF body.");
  }
  const gmif = body;
  return offsets.map(([start, end]) => {
    if (start > end || end > gmif.length) {
      throw new Error("Invalid NARC member extent.");
    }
    return gmif.subarray(start, end);
  });
}

const BLZ_RAW_MAX = 4 * 1024 * 1024;

function invertRange(buf: Uint8Array, start: number, len: number): void {
  let lo = start;
  let hi = start + len - 1;
  while (lo < hi) {
    const tmp = buf[lo] ?? 0;
    buf[lo] = buf[hi] ?? 0;
    buf[hi] = tmp;
    lo++;
    hi--;
  }
}

/** Decodes Nintendo DS Bottom-LZ (BLZ) compressed ARM9 binaries. Returns null if not BLZ-coded. */
export function decodeNdsBlz(data: Uint8Array): Buffer | null {
  const pakLen = data.length;
  if (pakLen < 8) return null;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const incLen = view.getUint32(pakLen - 4, true);
  if (incLen === 0 || incLen > BLZ_RAW_MAX) return null;
  const hdrLen = data[pakLen - 5] ?? 0;
  if (hdrLen < 8 || hdrLen > 0x0b || pakLen <= hdrLen) return null;
  const encLen = view.getUint32(pakLen - 8, true) & 0x00ffffff;
  if (encLen <= hdrLen || encLen > pakLen) return null;

  const decLen = pakLen - encLen;
  const compLen = encLen - hdrLen;
  const rawLen = decLen + encLen + incLen;
  if (rawLen > BLZ_RAW_MAX || rawLen < decLen) return null;

  const pak = new Uint8Array(pakLen);
  pak.set(data);
  invertRange(pak, decLen, compLen);

  const raw = Buffer.alloc(rawLen);
  raw.set(pak.subarray(0, decLen), 0);

  let pakPos = decLen;
  const pakEnd = decLen + compLen;
  let rawPos = decLen;
  let flags = 0;
  let mask = 0;

  while (rawPos < rawLen) {
    mask >>>= 1;
    if (mask === 0) {
      if (pakPos >= pakEnd) return null;
      flags = pak[pakPos++] ?? 0;
      mask = 0x80;
    }
    if ((flags & mask) === 0) {
      if (pakPos >= pakEnd) return null;
      raw[rawPos++] = pak[pakPos++] ?? 0;
    } else {
      if (pakPos + 1 >= pakEnd) return null;
      const hi = pak[pakPos++] ?? 0;
      const lo = pak[pakPos++] ?? 0;
      const token = (hi << 8) | lo;
      let copyLen = (token >>> 12) + 3;
      const dist = (token & 0x0fff) + 3;
      if (rawPos - dist < 0) return null;
      if (rawPos + copyLen > rawLen) {
        copyLen = rawLen - rawPos;
      }
      while (copyLen-- > 0) {
        raw[rawPos] = raw[rawPos - dist] ?? 0;
        rawPos++;
      }
    }
  }

  invertRange(raw, decLen, rawLen - decLen);
  return raw;
}
