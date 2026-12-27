export function makeFakeGbaRom(title: string, gameCode: string, revision = 0): Uint8Array {
  const buf = new Uint8Array(0x200);
  for (let i = 0; i < Math.min(12, title.length); i++) buf[0xa0 + i] = title.charCodeAt(i);
  for (let i = 0; i < 4; i++) buf[0xac + i] = gameCode.charCodeAt(i);
  buf[0xb0] = 0x30;
  buf[0xb1] = 0x31;
  buf[0xb2] = 0x96;
  buf[0xbc] = revision;
  let chk = 0;
  for (let i = 0xa0; i <= 0xbc; i++) {
    chk = (chk - (buf[i] ?? 0)) & 0xff;
  }
  buf[0xbd] = (chk - 0x19) & 0xff;
  return buf;
}

export function makeFakeNdsRom(title: string, gameCode: string, revision = 0): Uint8Array {
  const buf = new Uint8Array(0x200);
  for (let i = 0; i < Math.min(12, title.length); i++) buf[i] = title.charCodeAt(i);
  for (let i = 0; i < 4; i++) buf[0x0c + i] = gameCode.charCodeAt(i);
  buf[0x10] = 0x30;
  buf[0x11] = 0x31;
  buf[0x1e] = revision;
  return buf;
}
