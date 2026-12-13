import { MAX_HTTP_BODY_BYTES, SYNC_PROTOCOL_VERSION } from "@lockin/domain";
import { Result, Schema } from "effect";
import { formatRoomCode, generateRoomCode, normalizeRoomCode } from "./room-code.ts";
import { SoulLinkRoom } from "./room-do.ts";

const decodeUnknownJson = Schema.decodeUnknownResult(Schema.fromJsonString(Schema.Unknown));

export { SoulLinkRoom };

export interface SyncWorkerEnv {
  readonly SOUL_LINK_ROOM: DurableObjectNamespace<SoulLinkRoom>;
}

const MAX_CREATE_COLLISION_RETRIES = 5;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

function safeDecodePathSegment(raw: string): string | null {
  try {
    return decodeURIComponent(raw);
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
  if (!reader) {
    return { ok: true, text: "" };
  }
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
    if (!(chunk instanceof Uint8Array)) {
      return readLoop();
    }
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
  const id = env.SOUL_LINK_ROOM.idFromName(normalizedCode);
  return env.SOUL_LINK_ROOM.get(id);
}

async function createRoomWithRetry(
  env: SyncWorkerEnv,
  bodyText: string,
  attemptsLeft: number,
): Promise<Response> {
  if (attemptsLeft <= 0) {
    return jsonResponse(
      { code: "internal_error", message: "Failed to allocate a unique room code." },
      503,
    );
  }
  const formattedCode = generateRoomCode();
  const normalizedCode = normalizeRoomCode(formattedCode);
  if (!normalizedCode) {
    return createRoomWithRetry(env, bodyText, attemptsLeft - 1);
  }
  const stub = getRoomStub(env, normalizedCode);
  const res = await stub.fetch(
    `https://room.internal/internal/create?roomCode=${encodeURIComponent(formattedCode)}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: bodyText,
    },
  );
  if (res.status === 409) {
    return createRoomWithRetry(env, bodyText, attemptsLeft - 1);
  }
  return res;
}

const worker: ExportedHandler<SyncWorkerEnv> = {
  async fetch(request: Request, env: SyncWorkerEnv): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;

    if (request.method === "GET" && pathname === "/health") {
      return jsonResponse({ ok: true, protocolVersion: SYNC_PROTOCOL_VERSION });
    }

    if (request.method === "POST" && pathname === "/api/rooms") {
      const bodyResult = await readBoundedBodyText(request);
      if (!bodyResult.ok) return bodyResult.response;
      const bodyText = bodyResult.text;
      let requestedCode: string | null = null;
      const parsedBody = decodeUnknownJson(bodyText);
      if (Result.isFailure(parsedBody)) {
        return jsonResponse({ code: "invalid_message", message: "Invalid JSON body." }, 400);
      }
      const raw = parsedBody.success;
      if (
        typeof raw === "object" &&
        raw !== null &&
        "roomCode" in raw &&
        typeof raw.roomCode === "string"
      ) {
        requestedCode = normalizeRoomCode(raw.roomCode);
        if (!requestedCode) {
          return jsonResponse(
            { code: "invalid_message", message: "Invalid requested roomCode format." },
            400,
          );
        }
      }

      if (requestedCode) {
        const formatted = formatRoomCode(requestedCode);
        const stub = getRoomStub(env, requestedCode);
        return stub.fetch(
          `https://room.internal/internal/create?roomCode=${encodeURIComponent(formatted)}`,
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: bodyText,
          },
        );
      }

      return createRoomWithRetry(env, bodyText, MAX_CREATE_COLLISION_RETRIES);
    }

    const joinMatch = /^\/api\/rooms\/([^/]+)\/join$/.exec(pathname);
    if (request.method === "POST" && joinMatch) {
      const rawCode = safeDecodePathSegment(joinMatch[1] ?? "");
      const normalized = rawCode ? normalizeRoomCode(rawCode) : null;
      if (!normalized) {
        return jsonResponse({ code: "room_not_found", message: "Invalid room code." }, 404);
      }
      const bodyResult = await readBoundedBodyText(request);
      if (!bodyResult.ok) return bodyResult.response;
      const stub = getRoomStub(env, normalized);
      return stub.fetch(
        `https://room.internal/internal/join?roomCode=${encodeURIComponent(formatRoomCode(normalized))}`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: bodyResult.text,
        },
      );
    }

    const wsMatch = /^\/api\/rooms\/([^/]+)\/ws$/.exec(pathname);
    if (request.method === "GET" && wsMatch) {
      const rawCode = safeDecodePathSegment(wsMatch[1] ?? "");
      const normalized = rawCode ? normalizeRoomCode(rawCode) : null;
      if (!normalized) {
        return jsonResponse({ code: "room_not_found", message: "Invalid room code." }, 404);
      }
      const stub = getRoomStub(env, normalized);
      return stub.fetch(
        new Request("https://room.internal/internal/ws", {
          method: "GET",
          headers: request.headers,
        }),
      );
    }

    return jsonResponse({ code: "room_not_found", message: "Not found." }, 404);
  },
};

export default worker;
