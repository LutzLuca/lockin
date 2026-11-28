export const ROOM_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const ROOM_CODE_LENGTH = 10;
const ALLOWED_CHARS = new Set(ROOM_CODE_ALPHABET);

export function normalizeRoomCode(raw: string): string | null {
  const cleaned = raw
    .trim()
    .toUpperCase()
    .replaceAll(/[\s-]+/g, "");
  if (cleaned.length !== ROOM_CODE_LENGTH) return null;
  for (const ch of cleaned) {
    if (!ALLOWED_CHARS.has(ch)) return null;
  }
  return cleaned;
}

export function formatRoomCode(normalized: string): string {
  return `${normalized.slice(0, 5)}-${normalized.slice(5)}`;
}

export function formatRoomCodeFromRandomBytes(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
    out += ROOM_CODE_ALPHABET[(bytes[i] ?? 0) & 31] ?? "A";
  }
  return formatRoomCode(out);
}

export function formatCanonicalAreaKey(
  locationId: number | null,
  mapHeaderId: number | null,
  namespace?: string | null,
): string | null {
  const prefix = namespace ? `${namespace}:` : "";
  if (locationId !== null && locationId >= 0) return `${prefix}loc:${locationId}`;
  if (mapHeaderId !== null && mapHeaderId >= 0) return `${prefix}map:${mapHeaderId}`;
  return null;
}
