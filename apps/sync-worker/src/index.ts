import { MAX_HTTP_BODY_BYTES, SYNC_PROTOCOL_VERSION } from "@lockin/domain";
import { Result, Schema } from "effect";
import { formatRoomCode, jsonResponse, normalizeRoomCode } from "./room-code.ts";
import { SoulLinkRoom } from "./room-do.ts";

const decodeUnknownJson = Schema.decodeUnknownResult(Schema.fromJsonString(Schema.Unknown));

export { SoulLinkRoom };

export interface SyncWorkerEnv {
  readonly SOUL_LINK_ROOM: DurableObjectNamespace<SoulLinkRoom>;
}

function resolveRoomCodeSegment(raw: string): string | null {
  try {
    return normalizeRoomCode(decodeURIComponent(raw));
  } catch {
    return null;
  }
}

async function readBoundedBodyText(
  request: Request,
): Promise<
  { readonly ok: true; readonly text: string } | { readonly ok: false; readonly response: Response }
> {
  const contentLength = request.headers.get("content-length");
  if (contentLength !== null) {
    const parsed = Number.parseInt(contentLength, 10);
    if (Number.isFinite(parsed) && parsed > MAX_HTTP_BODY_BYTES) {
      return {
        ok: false,
        response: jsonResponse(
          { code: "payload_too_large", message: "Request body exceeds maximum allowed size." },
          413,
        ),
      };
    }
  }
  const reader = request.body?.getReader();
  if (!reader) return { ok: true, text: "" };

  const chunks: Uint8Array[] = [];
  let total = 0;
  const readLoop = async (): Promise<
    | { readonly ok: true; readonly text: string }
    | { readonly ok: false; readonly response: Response }
  > => {
    const next = await reader.read();
    if (next.done) {
      const merged = new Uint8Array(total);
      let offset = 0;
      for (const chunk of chunks) {
        merged.set(chunk, offset);
        offset += chunk.byteLength;
      }
      return { ok: true, text: new TextDecoder().decode(merged) };
    }
    const chunk: unknown = next.value;
    if (!(chunk instanceof Uint8Array)) return readLoop();
    total += chunk.byteLength;
    if (total > MAX_HTTP_BODY_BYTES) {
      await reader.cancel().catch(() => undefined);
      return {
        ok: false,
        response: jsonResponse(
          { code: "payload_too_large", message: "Request body exceeds maximum allowed size." },
          413,
        ),
      };
    }
    chunks.push(chunk);
    return readLoop();
  };
  return readLoop();
}

function getRoomStub(env: SyncWorkerEnv, normalizedCode: string): DurableObjectStub<SoulLinkRoom> {
  return env.SOUL_LINK_ROOM.get(env.SOUL_LINK_ROOM.idFromName(normalizedCode));
}

const worker: ExportedHandler<SyncWorkerEnv> = {
  async fetch(request: Request, env: SyncWorkerEnv): Promise<Response> {
    const { pathname } = new URL(request.url);

    if (request.method === "GET" && pathname === "/health") {
      return jsonResponse({ ok: true, protocolVersion: SYNC_PROTOCOL_VERSION });
    }

    if (request.method === "POST" && pathname === "/api/rooms") {
      const bodyResult = await readBoundedBodyText(request);
      if (!bodyResult.ok) return bodyResult.response;
      const parsedBody = decodeUnknownJson(bodyResult.text);
      if (Result.isFailure(parsedBody)) {
        return jsonResponse({ code: "invalid_message", message: "Invalid JSON body." }, 400);
      }
      const raw = parsedBody.success;
      const requestedCode =
        typeof raw === "object" &&
        raw !== null &&
        "roomCode" in raw &&
        typeof raw.roomCode === "string"
          ? normalizeRoomCode(raw.roomCode)
          : null;
      if (!requestedCode) {
        return jsonResponse(
          { code: "invalid_message", message: "Missing or invalid roomCode format." },
          400,
        );
      }
      return getRoomStub(env, requestedCode).fetch(
        `https://room.internal/internal/create?roomCode=${encodeURIComponent(formatRoomCode(requestedCode))}`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: bodyResult.text,
        },
      );
    }

    const roomRoute = /^\/api\/rooms\/([^/]+)\/(join|ws)$/.exec(pathname);
    if (roomRoute) {
      const action = roomRoute[2];
      const normalized = resolveRoomCodeSegment(roomRoute[1] ?? "");
      if (!normalized) {
        return jsonResponse({ code: "room_not_found", message: "Invalid room code." }, 404);
      }
      const stub = getRoomStub(env, normalized);
      if (action === "join" && request.method === "POST") {
        const bodyResult = await readBoundedBodyText(request);
        if (!bodyResult.ok) return bodyResult.response;
        return stub.fetch(
          `https://room.internal/internal/join?roomCode=${encodeURIComponent(formatRoomCode(normalized))}`,
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: bodyResult.text,
          },
        );
      }
      if (action === "ws" && request.method === "GET") {
        return stub.fetch(
          new Request("https://room.internal/internal/ws", {
            method: "GET",
            headers: request.headers,
          }),
        );
      }
    }

    return jsonResponse({ code: "room_not_found", message: "Not found." }, 404);
  },
};

export default worker;
