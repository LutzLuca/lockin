export const GEN3_TERMINATOR = 0xff;

export const gen3Characters: Readonly<Record<number, string>> = {
  0x00: " ",
  0x01: "À",
  0x02: "Á",
  0x03: "Â",
  0x04: "Ç",
  0x05: "È",
  0x06: "É",
  0x07: "Ê",
  0x08: "Ë",
  0x09: "Ì",
  0x0b: "Î",
  0x0c: "Ï",
  0x0d: "Ò",
  0x0e: "Ó",
  0x0f: "Ô",
  0x10: "Œ",
  0x11: "Ù",
  0x12: "Ú",
  0x13: "Û",
  0x14: "Ñ",
  0x15: "ß",
  0x16: "à",
  0x17: "á",
  0x19: "ç",
  0x1a: "è",
  0x1b: "é",
  0x1c: "ê",
  0x1d: "ë",
  0x1e: "ì",
  0x20: "î",
  0x21: "ï",
  0x22: "ò",
  0x23: "ó",
  0x24: "ô",
  0x25: "œ",
  0x26: "ù",
  0x27: "ú",
  0x28: "û",
  0x29: "ñ",
  0x2a: "º",
  0x2b: "ª",
  0x2c: "ᵉʳ",
  0x2d: "&",
  0x2e: "+",
  0x34: "Lv",
  0x35: "=",
  0x36: ";",
  0x51: "¿",
  0x52: "¡",
  0x53: "PK",
  0x54: "MN",
  0x55: "PO",
  0x56: "Ké",
  0x57: "BL",
  0x58: "OC",
  0x59: "K",
  0x5a: "Í",
  0x5b: "%",
  0x5c: "(",
  0x5d: ")",
  0x68: "â",
  0x6f: "í",
  0x79: "↑",
  0x7a: "↓",
  0x7b: "←",
  0x7c: "→",
  0x84: "ᵉ",
  0x85: "<",
  0x86: ">",
  0xa0: "ʳᵉ",
  ...Object.fromEntries(Array.from("0123456789", (character, index) => [0xa1 + index, character])),
  0xab: "!",
  0xac: "?",
  0xad: ".",
  0xae: "-",
  0xaf: "·",
  0xb0: "…",
  0xb1: "“",
  0xb2: "”",
  0xb3: "‘",
  0xb4: "’",
  0xb5: "♂",
  0xb6: "♀",
  0xb7: "¥",
  0xb8: ",",
  0xb9: "×",
  0xba: "/",
  ...Object.fromEntries(
    Array.from("ABCDEFGHIJKLMNOPQRSTUVWXYZ", (character, index) => [0xbb + index, character]),
  ),
  ...Object.fromEntries(
    Array.from("abcdefghijklmnopqrstuvwxyz", (character, index) => [0xd5 + index, character]),
  ),
  0xef: "▶",
  0xf0: ":",
  0xf1: "Ä",
  0xf2: "Ö",
  0xf3: "Ü",
  0xf4: "ä",
  0xf5: "ö",
  0xf6: "ü",
};

const JAPANESE_KANA =
  "あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほまみむめもやゆよらりるれろわをんぁぃぅぇぉゃゅょがぎぐげござじずぜぞだぢづでどばびぶべぼぱぴぷぺぽっ" +
  "アイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワヲンァィゥェォャュョガギグゲゴザジズゼゾダヂヅデドバビブベボパピプペポッ";

export const gen3JapaneseCharacters: Readonly<Record<number, string>> = {
  ...gen3Characters,
  0x00: " ",
  ...Object.fromEntries(Array.from(JAPANESE_KANA, (character, index) => [0x01 + index, character])),
};

const characterBytes = new Map<string, number>([
  ...Object.entries(gen3Characters).map(([byte, character]) => [character, Number(byte)] as const),
  ['"', 0xb1],
  ["'", 0xb4],
  ["$", 0xb7],
]);

const extendedControlParameters = [
  0, 1, 1, 1, 3, 1, 1, 0, 1, 0, 0, 2, 1, 1, 1, 0, 2, 1, 1, 1, 1, 0, 0, 0, 0,
];

export function decodeGen3String(
  bytes: Uint8Array,
  languageId?: number,
): {
  readonly text: string;
  readonly hasUnknown: boolean;
} {
  // Gen III eggs on every regional ROM store the Japanese nickname タマゴ (0x60 0x6F 0x8B) with languageId=1.
  const table = languageId === 1 ? gen3JapaneseCharacters : gen3Characters;
  let text = "";
  let hasUnknown = false;
  for (const byte of bytes) {
    if (byte === GEN3_TERMINATOR) break;
    const character = byte === 0xfe ? " " : table[byte];
    if (character === undefined) hasUnknown = true;
    text += character ?? "?";
  }
  return { text: text.trimEnd(), hasUnknown };
}

export function decodeGen3RomText(bytes: Uint8Array): string {
  let text = "";
  for (let i = 0; i < bytes.length; i++) {
    const byte = bytes[i];
    if (byte === undefined || byte === GEN3_TERMINATOR) break;
    if (byte === 0xfc) {
      const command = bytes[i + 1];
      if (command === undefined || command === GEN3_TERMINATOR) break;
      i += 1 + (extendedControlParameters[command] ?? 0);
    } else if (byte === 0xfd) {
      if (bytes[i + 1] === GEN3_TERMINATOR) break;
      i += 1;
    } else {
      text += byte === 0xfe || byte === 0xfa || byte === 0xfb ? " " : (gen3Characters[byte] ?? "?");
    }
  }
  return text.trim();
}

export function encodeGen3String(
  text: string,
  maxLen: number,
  requireTerminator = true,
): Uint8Array {
  const bytes = new Uint8Array(maxLen).fill(GEN3_TERMINATOR);
  const limit = requireTerminator ? Math.max(0, bytes.length - 1) : bytes.length;
  let index = 0;
  for (const character of text) {
    if (index >= limit) break;
    bytes[index++] = characterBytes.get(character) ?? 0xac;
  }
  return bytes;
}
