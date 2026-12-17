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
