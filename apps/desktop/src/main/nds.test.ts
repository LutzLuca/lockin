import { describe, expect, it } from "vitest";
import { decodeNdsBlz, parseNarcMembers, parseNitroFiles } from "./nds.ts";
import { buildNarc } from "./nds-test-fixtures.ts";

function buildMiniNdsRom(
  entries: readonly { readonly name: string; readonly data: Buffer }[],
): Buffer {
  // Single root directory (id 0xf000) in FNT + matching FAT entries.
  const fntOffset = 0x100;
  const subtableParts: Buffer[] = [];
  for (const e of entries) {
    const nameBytes = Buffer.from(e.name, "ascii");
    subtableParts.push(Buffer.from([nameBytes.length]), nameBytes);
  }
  subtableParts.push(Buffer.from([0]));
  const subtable = Buffer.concat(subtableParts);
  const fntHeader = Buffer.alloc(8);
  fntHeader.writeUInt32LE(8, 0); // subtable offset relative to FNT
  fntHeader.writeUInt16LE(0, 4); // first fileId
  fntHeader.writeUInt16LE(1, 6); // total dirs
  const fnt = Buffer.concat([fntHeader, subtable]);

  const fatOffset = fntOffset + fnt.length + ((4 - (fnt.length % 4)) % 4);
  const fat = Buffer.alloc(entries.length * 8);
  let dataPos = fatOffset + fat.length;
  const dataParts: Buffer[] = [];
  for (let i = 0; i < entries.length; i += 1) {
    const e = entries[i];
    if (!e) continue;
    fat.writeUInt32LE(dataPos, i * 8);
    fat.writeUInt32LE(dataPos + e.data.length, i * 8 + 4);
    dataPos += e.data.length;
    dataParts.push(e.data);
  }

  const rom = Buffer.alloc(dataPos);
  rom.writeUInt32LE(fntOffset, 0x40);
  rom.writeUInt32LE(fnt.length, 0x44);
  rom.writeUInt32LE(fatOffset, 0x48);
  rom.writeUInt32LE(fat.length, 0x4c);
  fnt.copy(rom, fntOffset);
  fat.copy(rom, fatOffset);
  let cursor = fatOffset + fat.length;
  for (const part of dataParts) {
    part.copy(rom, cursor);
    cursor += part.length;
  }
  return rom;
}

describe("nds binary parsers", () => {
  it("parses Nitro filesystem files from FNT/FAT", () => {
    const payloadA = Buffer.from([1, 2, 3, 4]);
    const payloadB = Buffer.from("lockin-nds", "ascii");
    const rom = buildMiniNdsRom([
      { name: "file1.bin", data: payloadA },
      { name: "root.txt", data: payloadB },
    ]);

    const files = parseNitroFiles(rom);
    expect(files.get("file1.bin")).toEqual(payloadA);
    expect(files.get("root.txt")).toEqual(payloadB);
  });

  it("rejects truncated or out-of-bounds Nitro headers and FAT extents", () => {
    expect(() => parseNitroFiles(Buffer.alloc(0x20))).toThrow(/too small/i);

    const badBounds = Buffer.alloc(0x80);
    badBounds.writeUInt32LE(0x60, 0x40);
    badBounds.writeUInt32LE(0x100, 0x44);
    expect(() => parseNitroFiles(badBounds)).toThrow(/table bounds/i);

    const rom = buildMiniNdsRom([{ name: "only.bin", data: Buffer.from([9, 8, 7]) }]);
    const fatOffset = rom.readUInt32LE(0x48);
    rom.writeUInt32LE(rom.length + 16, fatOffset + 4);
    expect(() => parseNitroFiles(rom)).toThrow(/FAT file extent/i);
  });

  it("parses NARC members and rejects invalid NARC headers or member extents", () => {
    const members = [Buffer.from([0xaa, 0xbb]), Buffer.alloc(0), Buffer.from([1, 2, 3, 4, 5])];
    const narc = buildNarc(members);
    expect(parseNarcMembers(narc)).toEqual(members);

    expect(() => parseNarcMembers(Buffer.from("NOPE012345678901"))).toThrow(/Invalid NARC header/i);

    const corrupted = Buffer.from(narc);
    const btafStart = corrupted.readUInt16LE(12);
    corrupted.writeUInt32LE(9999, btafStart + 16);
    expect(() => parseNarcMembers(corrupted)).toThrow(/member extent/i);
  });

  it("decodes valid BLZ-compressed buffers and returns null for non-BLZ input", () => {
    expect(decodeNdsBlz(new Uint8Array(4))).toBeNull();
    expect(decodeNdsBlz(new Uint8Array(32))).toBeNull();

    // 3 literals [0x41, 0x42, 0x43] + back-ref (len=18, dist=3) => 21 raw bytes from 6 compressed bytes.
    const hdrLen = 8;
    const decLen = 2;
    const stream = [0x10, 0x41, 0x42, 0x43, 0xf0, 0x00];
    const stored = stream.toReversed();
    const validEncLen = stored.length + hdrLen;
    const validIncLen = 21 - validEncLen;
    const buf = Buffer.alloc(decLen + validEncLen);
    buf[0] = 0xde;
    buf[1] = 0xad;
    Buffer.from(stored).copy(buf, decLen);
    buf.writeUInt32LE(validEncLen | (hdrLen << 24), buf.length - 8);
    buf.writeUInt32LE(validIncLen, buf.length - 4);

    const decoded = decodeNdsBlz(buf);
    expect(decoded).not.toBeNull();
    expect(decoded?.length).toBe(decLen + 21);
    expect(decoded?.[0]).toBe(0xde);
    expect(decoded?.[1]).toBe(0xad);
    expect(decoded?.subarray(2, 8)).toEqual(Buffer.from([0x43, 0x42, 0x41, 0x43, 0x42, 0x41]));
  });
});
