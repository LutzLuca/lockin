import {
  formatRoomCodeFromRandomBytes,
  MAX_POST_OPTIONS_JSON_BYTES,
  MAX_PRESET_DECODED_BYTES,
  ROOM_CODE_LENGTH,
  type RoomPresetPayload,
} from "@lockin/domain";

export { formatRoomCode, normalizeRoomCode } from "@lockin/domain";

const BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;
const SHA256_HEX_PATTERN = /^[0-9a-f]{64}$/i;
const textEncoder = new TextEncoder();

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

export function generateRoomCode(): string {
  const bytes = new Uint8Array(ROOM_CODE_LENGTH);
  crypto.getRandomValues(bytes);
  return formatRoomCodeFromRandomBytes(bytes);
}

async function sha256HexBytes(data: Uint8Array): Promise<string> {
  const copy = new Uint8Array(data.byteLength);
  copy.set(data);
  const digest = await crypto.subtle.digest("SHA-256", copy);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

export function hashMemberToken(token: string): Promise<string> {
  return sha256HexBytes(textEncoder.encode(token));
}

export function validatePresetShape(preset: RoomPresetPayload):
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly code: "invalid_message" | "payload_too_large";
      readonly message: string;
    } {
  const b64 = preset.bytesBase64;
  if (b64.length === 0 || b64.length % 4 !== 0 || !BASE64_PATTERN.test(b64)) {
    return { ok: false, code: "invalid_message", message: "Preset payload is not valid base64." };
  }
  if (!SHA256_HEX_PATTERN.test(preset.sha256)) {
    return { ok: false, code: "invalid_message", message: "Preset SHA-256 must be 64 hex chars." };
  }
  const padding = b64.endsWith("==") ? 2 : b64.endsWith("=") ? 1 : 0;
  const decodedBytes = (b64.length / 4) * 3 - padding;
  if (decodedBytes <= 0) {
    return { ok: false, code: "invalid_message", message: "Preset payload must not be empty." };
  }
  if (decodedBytes > MAX_PRESET_DECODED_BYTES) {
    return {
      ok: false,
      code: "payload_too_large",
      message: `Preset exceeds maximum size of ${MAX_PRESET_DECODED_BYTES} bytes.`,
    };
  }
  if (
    preset.postOptions !== undefined &&
    textEncoder.encode(JSON.stringify(preset.postOptions)).byteLength > MAX_POST_OPTIONS_JSON_BYTES
  ) {
    return {
      ok: false,
      code: "payload_too_large",
      message: `Preset post-options exceed maximum size of ${MAX_POST_OPTIONS_JSON_BYTES} bytes.`,
    };
  }
  return { ok: true };
}

export async function verifyPresetPayloadChecksum(preset: RoomPresetPayload): Promise<
  | { readonly ok: true; readonly sha256: string }
  | {
      readonly ok: false;
      readonly code: "invalid_message" | "payload_too_large";
      readonly message: string;
    }
> {
  const shape = validatePresetShape(preset);
  if (!shape.ok) return shape;
  let binary: string;
  try {
    binary = atob(preset.bytesBase64);
  } catch {
    return {
      ok: false,
      code: "invalid_message",
      message: "Preset payload failed base64 decoding.",
    };
  }
  const bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
  if (bytes.byteLength > MAX_PRESET_DECODED_BYTES) {
    return {
      ok: false,
      code: "payload_too_large",
      message: `Preset exceeds maximum size of ${MAX_PRESET_DECODED_BYTES} bytes.`,
    };
  }
  const actualSha = await sha256HexBytes(bytes);
  if (!timingSafeEqualHex(actualSha, preset.sha256.toLowerCase())) {
    return {
      ok: false,
      code: "invalid_message",
      message: "Preset SHA-256 checksum does not match payload bytes.",
    };
  }
  return { ok: true, sha256: actualSha };
}

export function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}
