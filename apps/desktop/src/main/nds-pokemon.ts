// Logical block (A, B, C, D) -> physical block index for selector = ((pid >>> 13) & 31) % 24.
export const DS_BLOCK_POSITIONS: readonly (readonly [number, number, number, number])[] = [
  [0, 1, 2, 3],
  [0, 1, 3, 2],
  [0, 2, 1, 3],
  [0, 3, 1, 2],
  [0, 2, 3, 1],
  [0, 3, 2, 1],
  [1, 0, 2, 3],
  [1, 0, 3, 2],
  [2, 0, 1, 3],
  [3, 0, 1, 2],
  [2, 0, 3, 1],
  [3, 0, 2, 1],
  [1, 2, 0, 3],
  [1, 3, 0, 2],
  [2, 1, 0, 3],
  [3, 1, 0, 2],
  [2, 3, 0, 1],
  [3, 2, 0, 1],
  [1, 2, 3, 0],
  [1, 3, 2, 0],
  [2, 1, 3, 0],
  [3, 1, 2, 0],
  [2, 3, 1, 0],
  [3, 2, 1, 0],
];

export function cryptDsPokemon(data: Uint8Array, seed: number): Uint8Array {
  if (data.length % 2 !== 0) {
    throw new Error("Encrypted DS Pokemon data must contain whole 16-bit words.");
  }
  const out = new Uint8Array(data.length);
  const inView = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const outView = new DataView(out.buffer, out.byteOffset, out.byteLength);
  let state = seed >>> 0;
  for (let i = 0; i < data.length; i += 2) {
    state = (Math.imul(state, 0x41c64e6d) + 0x6073) >>> 0;
    outView.setUint16(i, inView.getUint16(i, true) ^ (state >>> 16), true);
  }
  return out;
}

export function dsPokemonChecksum(plain: Uint8Array): number {
  const view = new DataView(plain.buffer, plain.byteOffset, plain.byteLength);
  let sum = 0;
  for (let i = 0; i + 1 < plain.length; i += 2) {
    sum = (sum + view.getUint16(i, true)) & 0xffff;
  }
  return sum;
}

export function isDsShiny(pid: number, otId: number): boolean {
  const tid = otId & 0xffff;
  const sid = (otId >>> 16) & 0xffff;
  const pidLo = pid & 0xffff;
  const pidHi = (pid >>> 16) & 0xffff;
  return (tid ^ sid ^ pidLo ^ pidHi) < 8;
}
