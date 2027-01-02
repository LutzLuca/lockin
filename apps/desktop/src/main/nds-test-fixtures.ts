export function buildNarc(members: readonly Buffer[]): Buffer {
  const btafSize = 12 + members.length * 8;
  const btntSize = 16;
  let bodyLen = 0;
  const offsets: [number, number][] = [];
  for (const m of members) {
    offsets.push([bodyLen, bodyLen + m.length]);
    bodyLen += m.length;
  }
  const gmifSize = 8 + bodyLen;
  const totalSize = 16 + btafSize + btntSize + gmifSize;

  const out = Buffer.alloc(totalSize);
  out.write("NARC", 0, "ascii");
  out.writeUInt16LE(0xfffe, 4);
  out.writeUInt16LE(0x0100, 6);
  out.writeUInt32LE(totalSize, 8);
  out.writeUInt16LE(16, 12);
  out.writeUInt16LE(3, 14);

  let pos = 16;
  out.write("BTAF", pos, "ascii");
  out.writeUInt32LE(btafSize, pos + 4);
  out.writeUInt16LE(members.length, pos + 8);
  for (let i = 0; i < offsets.length; i++) {
    const [start, end] = offsets[i] ?? [0, 0];
    out.writeUInt32LE(start, pos + 12 + i * 8);
    out.writeUInt32LE(end, pos + 16 + i * 8);
  }
  pos += btafSize;

  out.write("BTNT", pos, "ascii");
  out.writeUInt32LE(btntSize, pos + 4);
  pos += btntSize;

  out.write("GMIF", pos, "ascii");
  out.writeUInt32LE(gmifSize, pos + 4);
  let bodyPos = pos + 8;
  for (const m of members) {
    m.copy(out, bodyPos);
    bodyPos += m.length;
  }
  return out;
}

export function buildMiniNdsRom(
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
