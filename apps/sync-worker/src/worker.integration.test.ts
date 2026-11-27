import { spawn, type ChildProcess } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  RoomJoinResponseSchema,
  SyncServerMessageSchema,
  type SyncClientMessage,
  type SyncServerMessage,
} from "@lockin/domain";
import { Schema } from "effect";
import { describe, expect, it } from "vitest";

const decodeJoinResponse = Schema.decodeUnknownSync(RoomJoinResponseSchema);
const decodeServerMessage = Schema.decodeUnknownSync(SyncServerMessageSchema);

async function allocateFreePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const server = createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") {
        server.close();
        reject(new Error("Failed to allocate port"));
        return;
      }
      const { port } = addr;
      server.close((err) => (err ? reject(err) : resolvePort(port)));
    });
  });
}

async function waitForHealth(
  baseUrl: string,
  child: ChildProcess,
  timeoutMs = 20_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  const poll = async (): Promise<void> => {
    if (child.exitCode !== null) {
      throw new Error(`wrangler dev exited early with code ${child.exitCode}`);
    }
    try {
      const res = await fetch(`${baseUrl}/health`);
      if (res.ok) return;
    } catch {
      // Still starting.
    }
    if (Date.now() >= deadline) {
      throw new Error(`wrangler dev did not become healthy at ${baseUrl} within ${timeoutMs}ms`);
    }
    await new Promise((r) => setTimeout(r, 200));
    await poll();
  };
  await poll();
}

interface StartedWorker {
  readonly baseUrl: string;
  readonly wsBaseUrl: string;
  readonly stop: () => Promise<void>;
}

async function startLocalWrangler(persistDir: string): Promise<StartedWorker> {
  const port = await allocateFreePort();
  const inspectorPort = await allocateFreePort();
  const workerDir = resolve(import.meta.dirname, "..");
  const wranglerJs = resolve(workerDir, "node_modules", "wrangler", "bin", "wrangler.js");
  const child: ChildProcess = spawn(
    process.execPath,
    [
      wranglerJs,
      "dev",
      "--local",
      "--ip",
      "127.0.0.1",
      "--port",
      String(port),
      "--inspector-port",
      String(inspectorPort),
      "--persist-to",
      persistDir,
      "--show-interactive-dev-session=false",
    ],
    {
      cwd: workerDir,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    },
  );

  let logs = "";
  child.stdout?.on("data", (chunk: Buffer) => {
    logs += chunk.toString("utf8");
  });
  child.stderr?.on("data", (chunk: Buffer) => {
    logs += chunk.toString("utf8");
  });

  const baseUrl = `http://127.0.0.1:${port}`;
  const wsBaseUrl = `ws://127.0.0.1:${port}`;

  const stop = async (): Promise<void> => {
    if (child.exitCode !== null) return;
    child.kill();
    await new Promise<void>((resolveStop) => {
      const timer = setTimeout(() => {
        try {
          child.kill("SIGKILL");
        } catch {
          // Ignore.
        }
        resolveStop();
      }, 4000);
      child.once("exit", () => {
        clearTimeout(timer);
        resolveStop();
      });
    });
  };

  try {
    await waitForHealth(baseUrl, child);
  } catch (err) {
    await stop();
    throw new Error(`${err instanceof Error ? err.message : String(err)}\nLogs:\n${logs}`, {
      cause: err,
    });
  }

  return { baseUrl, wsBaseUrl, stop };
}

class TestPeerSocket {
  readonly #ws: WebSocket;
  readonly #queue: SyncServerMessage[] = [];
  readonly #waiters: ((msg: SyncServerMessage) => void)[] = [];
  readonly #closedPromise: Promise<number>;

  constructor(url: string) {
    this.#ws = new WebSocket(url);
    this.#ws.addEventListener("message", (event) => {
      const text = typeof event.data === "string" ? event.data : "";
      const decoded = decodeServerMessage(JSON.parse(text));
      const waiter = this.#waiters.shift();
      if (waiter) {
        waiter(decoded);
      } else {
        this.#queue.push(decoded);
      }
    });
    this.#closedPromise = new Promise<number>((resolveClose) => {
      this.#ws.addEventListener("close", (ev) => {
        resolveClose(ev.code);
      });
    });
  }

  async open(): Promise<void> {
    if (this.#ws.readyState === WebSocket.OPEN) return;
    await new Promise<void>((resolveOpen, reject) => {
      const onOpen = () => {
        cleanup();
        resolveOpen();
      };
      const onError = () => {
        cleanup();
        reject(new Error("WebSocket failed to open"));
      };
      const cleanup = () => {
        this.#ws.removeEventListener("open", onOpen);
        this.#ws.removeEventListener("error", onError);
      };
      this.#ws.addEventListener("open", onOpen);
      this.#ws.addEventListener("error", onError);
    });
  }

  send(msg: SyncClientMessage): void {
    this.#ws.send(JSON.stringify(msg));
  }

  async nextMessage(timeoutMs = 5000): Promise<SyncServerMessage> {
    const queued = this.#queue.shift();
    if (queued) return queued;
    return new Promise<SyncServerMessage>((resolveMsg, reject) => {
      const timer = setTimeout(() => {
        const idx = this.#waiters.indexOf(onMsg);
        if (idx >= 0) this.#waiters.splice(idx, 1);
        reject(new Error(`Timed out waiting for WebSocket message after ${timeoutMs}ms`));
      }, timeoutMs);
      const onMsg = (msg: SyncServerMessage) => {
        clearTimeout(timer);
        resolveMsg(msg);
      };
      this.#waiters.push(onMsg);
    });
  }

  async waitForClose(timeoutMs = 5000): Promise<number> {
    return Promise.race([
      this.#closedPromise,
      new Promise<number>((_res, reject) => {
        setTimeout(() => reject(new Error("Timed out waiting for socket close")), timeoutMs);
      }),
    ]);
  }

  close(): void {
    this.#ws.close();
  }
}

describe("Cloudflare Worker + Durable Object local integration", () => {
  it("syncs real-time events & presence across peers and replays durably after wrangler restart", async () => {
    const persistDir = await mkdtemp(join(tmpdir(), "lockin-sync-test-"));
    let worker = await startLocalWrangler(persistDir);
    try {
      // 1. Alice creates a room with client-generated credentials + roomCode.
      const createRes = await fetch(`${worker.baseUrl}/api/rooms`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          requestId: "req-create-1",
          roomName: "Local Duo",
          displayName: "Alice",
          memberId: "alice",
          memberToken: "alice-secret-token",
          boundAttemptId: "alice-att-1",
        }),
      });
      expect(createRes.status).toBe(201);
      const created = decodeJoinResponse(await createRes.json());
      const { roomCode } = created.room;

      // 2. Bob joins the room.
      const joinRes = await fetch(`${worker.baseUrl}/api/rooms/${roomCode}/join`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          displayName: "Bob",
          memberId: "bob",
          memberToken: "bob-secret-token",
          boundAttemptId: "bob-att-1",
        }),
      });
      expect(joinRes.status).toBe(200);
      const joined = decodeJoinResponse(await joinRes.json());
      expect(joined.members).toHaveLength(2);

      // 3. Unauthorized socket with bad token is rejected and closed with 4001.
      const badWs = new TestPeerSocket(`${worker.wsBaseUrl}/api/rooms/${roomCode}/ws`);
      await badWs.open();
      badWs.send({
        type: "hello",
        protocolVersion: 1,
        memberId: "bob",
        memberToken: "wrong-secret-token-1234",
        sinceServerSeq: 0,
      });
      const errMsg = await badWs.nextMessage();
      expect(errMsg.type).toBe("error");
      if (errMsg.type === "error") expect(errMsg.code).toBe("unauthorized");
      expect(await badWs.waitForClose()).toBe(4001);

      // 4. Both Alice and Bob connect and authenticate.
      const aliceWs = new TestPeerSocket(`${worker.wsBaseUrl}/api/rooms/${roomCode}/ws`);
      const bobWs = new TestPeerSocket(`${worker.wsBaseUrl}/api/rooms/${roomCode}/ws`);
      await Promise.all([aliceWs.open(), bobWs.open()]);

      aliceWs.send({
        type: "hello",
        protocolVersion: 1,
        memberId: "alice",
        memberToken: "alice-secret-token",
        sinceServerSeq: 0,
      });
      const aliceWelcome = await aliceWs.nextMessage();
      expect(aliceWelcome.type).toBe("welcome");

      bobWs.send({
        type: "hello",
        protocolVersion: 1,
        memberId: "bob",
        memberToken: "bob-secret-token",
        sinceServerSeq: 0,
      });
      const bobWelcome = await bobWs.nextMessage();
      expect(bobWelcome.type).toBe("welcome");
      // Alice receives Bob's online presence broadcast.
      const bobOnline = await aliceWs.nextMessage();
      expect(bobOnline.type).toBe("presence_broadcast");

      // 5. Alice pushes an attempt event -> Alice gets ack + log_entries, Bob gets real-time log_entries.
      aliceWs.send({
        type: "push_events",
        runNumber: 1,
        attemptId: "alice-att-1",
        events: [
          {
            entryId: "alice:alice-ev-1",
            eventId: "alice-ev-1",
            clientSeq: 1,
            source: "auto",
            epoch: 1,
            frame: 120,
            createdAtMs: 2000,
            observedServerSeq: 4,
            payload: {
              type: "challenge_started",
              trigger: "pokeballs_obtained",
              areaKey: "loc:16",
              areaName: "Route 201",
            },
          },
        ],
      });
      const ackOrLog1 = await aliceWs.nextMessage();
      const ackOrLog2 = await aliceWs.nextMessage();
      const types = [ackOrLog1.type, ackOrLog2.type].toSorted();
      expect(types).toEqual(["log_entries", "push_events_ack"]);

      const bobLog = await bobWs.nextMessage();
      expect(bobLog.type).toBe("log_entries");
      if (bobLog.type === "log_entries") {
        expect(bobLog.entries[0]?.entryId).toBe("alice:alice-ev-1");
      }

      // 6. Close sockets, stop wrangler dev, restart wrangler dev on the SAME persistDir!
      aliceWs.close();
      bobWs.close();
      await worker.stop();

      worker = await startLocalWrangler(persistDir);

      // 7. Reconnect Bob from cursor 0 and verify full durable replay from DO SQLite!
      const bobReconnected = new TestPeerSocket(`${worker.wsBaseUrl}/api/rooms/${roomCode}/ws`);
      await bobReconnected.open();
      bobReconnected.send({
        type: "hello",
        protocolVersion: 1,
        memberId: "bob",
        memberToken: "bob-secret-token",
        sinceServerSeq: 0,
      });
      const replayWelcome = await bobReconnected.nextMessage();
      expect(replayWelcome.type).toBe("welcome");
      if (replayWelcome.type === "welcome") {
        expect(replayWelcome.room.name).toBe("Local Duo");
        expect(replayWelcome.entries.some((e) => e.entryId === "alice:alice-ev-1")).toBe(true);
      }
      bobReconnected.close();
    } finally {
      await worker.stop();
      await rm(persistDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }, 45_000);
});
