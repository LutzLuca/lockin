import { createHash } from "node:crypto";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  DEFAULT_RUN_RULES,
  RoomJoinResponseSchema,
  SYNC_PROTOCOL_VERSION,
  SyncServerMessageSchema,
  type SyncClientMessage,
  type SyncServerMessage,
} from "@lockin/domain";
import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import { removeDirWithRetries, startLocalWrangler } from "./wrangler-test-helper.ts";

const decodeJoinResponse = Schema.decodeUnknownSync(RoomJoinResponseSchema);
const decodeServerMessage = Schema.decodeUnknownSync(SyncServerMessageSchema);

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

  async waitFor(
    predicate: (msg: SyncServerMessage) => boolean,
    timeoutMs = 5000,
  ): Promise<SyncServerMessage> {
    const deadline = Date.now() + timeoutMs;
    const poll = async (): Promise<SyncServerMessage> => {
      const remaining = Math.max(100, deadline - Date.now());
      const msg = await this.nextMessage(remaining);
      if (predicate(msg)) return msg;
      if (Date.now() >= deadline) {
        throw new Error("Timed out waiting for matching WebSocket message");
      }
      return poll();
    };
    return poll();
  }

  async waitForClose(timeoutMs = 5000): Promise<number> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        this.#closedPromise,
        new Promise<number>((_res, reject) => {
          timer = setTimeout(
            () => reject(new Error("Timed out waiting for socket close")),
            timeoutMs,
          );
        }),
      ]);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }

  close(): void {
    this.#ws.close();
  }
}

describe("Cloudflare Worker + Durable Object local integration", () => {
  it("runs room-first lobby, kick, promote gate, event sync, unanimous next-run vote, and durable replay after restart", async () => {
    const persistDir = await mkdtemp(join(tmpdir(), "lockin-sync-test-"));
    let worker = await startLocalWrangler(persistDir);
    try {
      // 0. Mismatched protocolVersion gets explicit 426 protocol_mismatch error.
      const mismatchRes = await fetch(`${worker.baseUrl}/api/rooms`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          protocolVersion: SYNC_PROTOCOL_VERSION + 99,
          requestId: "req-mismatch",
          roomCode: "ABCDE-FGHJK",
          roomName: "Local Duo",
          displayName: "Alice",
          memberId: "alice",
          memberToken: "alice-secret-token",
          rules: DEFAULT_RUN_RULES,
        }),
      });
      expect(mismatchRes.status).toBe(426);

      // 1. Alice creates a blank lobby.
      const createRes = await fetch(`${worker.baseUrl}/api/rooms`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          protocolVersion: SYNC_PROTOCOL_VERSION,
          requestId: "req-create-1",
          roomCode: "ABCDE-FGHJK",
          roomName: "Local Duo",
          displayName: "Alice",
          memberId: "alice",
          memberToken: "alice-secret-token",
          rules: DEFAULT_RUN_RULES,
        }),
      });
      expect(createRes.status).toBe(201);
      const created = decodeJoinResponse(await createRes.json());
      expect(created.room.phase).toBe("lobby");
      expect(created.room.activeRunNumber).toBe(0);
      const { roomCode } = created.room;

      // 2. Bob and Charlie join the lobby.
      const joinBobRes = await fetch(`${worker.baseUrl}/api/rooms/${roomCode}/join`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          protocolVersion: SYNC_PROTOCOL_VERSION,
          displayName: "Bob",
          memberId: "bob",
          memberToken: "bob-secret-token",
        }),
      });
      expect(joinBobRes.status).toBe(200);
      const joinCharlieRes = await fetch(`${worker.baseUrl}/api/rooms/${roomCode}/join`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          protocolVersion: SYNC_PROTOCOL_VERSION,
          displayName: "Charlie",
          memberId: "charlie",
          memberToken: "charlie-secret-token",
        }),
      });
      expect(joinCharlieRes.status).toBe(200);

      // 3. Unauthorized socket with bad token is rejected and closed with 4001.
      const badWs = new TestPeerSocket(`${worker.wsBaseUrl}/api/rooms/${roomCode}/ws`);
      await badWs.open();
      badWs.send({
        type: "hello",
        protocolVersion: SYNC_PROTOCOL_VERSION,
        memberId: "bob",
        memberToken: "wrong-secret-token-1234",
        sinceServerSeq: 0,
      });
      const errMsg = await badWs.nextMessage();
      expect(errMsg.type).toBe("error");
      if (errMsg.type === "error") expect(errMsg.code).toBe("unauthorized");
      expect(await badWs.waitForClose()).toBe(4001);

      // 4. Alice, Bob, and Charlie connect.
      const aliceWs = new TestPeerSocket(`${worker.wsBaseUrl}/api/rooms/${roomCode}/ws`);
      const bobWs = new TestPeerSocket(`${worker.wsBaseUrl}/api/rooms/${roomCode}/ws`);
      const charlieWs = new TestPeerSocket(`${worker.wsBaseUrl}/api/rooms/${roomCode}/ws`);
      await Promise.all([aliceWs.open(), bobWs.open(), charlieWs.open()]);

      aliceWs.send({
        type: "hello",
        protocolVersion: SYNC_PROTOCOL_VERSION,
        memberId: "alice",
        memberToken: "alice-secret-token",
        sinceServerSeq: 0,
      });
      expect((await aliceWs.nextMessage()).type).toBe("welcome");

      bobWs.send({
        type: "hello",
        protocolVersion: SYNC_PROTOCOL_VERSION,
        memberId: "bob",
        memberToken: "bob-secret-token",
        sinceServerSeq: 0,
      });
      expect((await bobWs.nextMessage()).type).toBe("welcome");

      charlieWs.send({
        type: "hello",
        protocolVersion: SYNC_PROTOCOL_VERSION,
        memberId: "charlie",
        memberToken: "charlie-secret-token",
        sinceServerSeq: 0,
      });
      expect((await charlieWs.nextMessage()).type).toBe("welcome");

      // 5. Alice kicks Charlie -> Charlie receives error and closes with 4003 immediately.
      aliceWs.send({
        type: "mutate",
        entryId: "kick-charlie",
        mutation: { action: "kick_member", targetMemberId: "charlie" },
      });
      expect(await charlieWs.waitForClose()).toBe(4003);
      await aliceWs.waitFor((m) => m.type === "mutation_ack" && m.entryId === "kick-charlie");

      // 6. Corrupt preset checksum is rejected; valid preset succeeds.
      const presetBytes = Buffer.from("RNQS-V2-PRESET");
      const presetSha = createHash("sha256").update(presetBytes).digest("hex");
      const presetBase64 = presetBytes.toString("base64");
      aliceWs.send({
        type: "mutate",
        entryId: "setup-bad-preset",
        mutation: {
          action: "update_setup",
          expectedSetupRevision: 0,
          gameId: "pokemon-platinum",
          gameLabel: "Pokémon Platinum (DE)",
          preferredRomSha256: "sha-plat",
          preset: {
            fileName: "duo.rnqs",
            sha256: "0".repeat(64),
            bytesBase64: presetBase64,
          },
        },
      });
      const badPresetErr = await aliceWs.waitFor(
        (m) => m.type === "error" && m.entryId === "setup-bad-preset",
      );
      expect(badPresetErr.type).toBe("error");
      if (badPresetErr.type === "error") expect(badPresetErr.code).toBe("invalid_message");

      aliceWs.send({
        type: "mutate",
        entryId: "setup-1",
        mutation: {
          action: "update_setup",
          expectedSetupRevision: 0,
          gameId: "pokemon-platinum",
          gameLabel: "Pokémon Platinum (DE)",
          preferredRomSha256: "sha-plat",
          preset: {
            fileName: "duo.rnqs",
            sha256: presetSha,
            bytesBase64: presetBase64,
          },
        },
      });
      const bobState = await bobWs.waitFor(
        (m) => m.type === "room_state" && m.room.setup.setupRevision === 1,
      );
      expect(bobState.type).toBe("room_state");

      // 7. Promote fails before both players report ready for setupRevision 1.
      aliceWs.send({
        type: "mutate",
        entryId: "promote-early",
        mutation: { action: "promote_room", expectedSetupRevision: 1 },
      });
      const earlyPromoteErr = await aliceWs.waitFor(
        (m) => m.type === "error" && m.entryId === "promote-early",
      );
      expect(earlyPromoteErr.type).toBe("error");
      if (earlyPromoteErr.type === "error") expect(earlyPromoteErr.code).toBe("not_ready");

      // 8. Both Alice and Bob report ready for setupRevision 1, then Alice promotes!
      const readyState = {
        availableGames: [
          { gameId: "pokemon-platinum", gameLabel: "Pokémon Platinum (DE)", sha256: "sha-plat" },
        ],
        readySetupRevision: 1,
        readiness: "ready" as const,
        matchedRomLabel: "Pokémon Platinum (DE)",
        missingToolsReason: null,
      };
      aliceWs.send({ type: "presence_update", telemetry: null, lobbyState: readyState });
      bobWs.send({ type: "presence_update", telemetry: null, lobbyState: readyState });
      // Wait for Alice to see Bob's ready presence (proves DO has processed Bob's message).
      await aliceWs.waitFor(
        (m) =>
          m.type === "presence_broadcast" &&
          m.presence.memberId === "bob" &&
          m.presence.lobbyState?.readiness === "ready",
      );

      aliceWs.send({
        type: "mutate",
        entryId: "promote-ok",
        mutation: { action: "promote_room", expectedSetupRevision: 1 },
      });
      const bobPromoted = await bobWs.waitFor(
        (m) => m.type === "room_state" && m.room.phase === "active" && m.room.activeRunNumber === 1,
      );
      expect(bobPromoted.type).toBe("room_state");
      await aliceWs.waitFor((m) => m.type === "mutation_ack" && m.entryId === "promote-ok");

      // 9. New player cannot join after room is active.
      const lateJoinRes = await fetch(`${worker.baseUrl}/api/rooms/${roomCode}/join`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          protocolVersion: SYNC_PROTOCOL_VERSION,
          displayName: "Dana",
          memberId: "dana",
          memberToken: "dana-secret-token",
        }),
      });
      expect(lateJoinRes.status).toBe(409);

      // 10. Alice binds Run #1 attempt and pushes an event -> Bob receives it.
      aliceWs.send({
        type: "mutate",
        entryId: "bind-alice-1",
        mutation: { action: "bind_attempt", runNumber: 1, attemptId: "alice-att-1" },
      });
      await aliceWs.waitFor((m) => m.type === "mutation_ack" && m.entryId === "bind-alice-1");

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
      await aliceWs.waitFor((m) => m.type === "push_events_ack");
      const bobEventLog = await bobWs.waitFor(
        (m) => m.type === "log_entries" && m.entries.some((e) => e.entryId === "alice:alice-ev-1"),
      );
      expect(bobEventLog.type).toBe("log_entries");

      // 11. Unanimous next-run vote advances to Run #2.
      aliceWs.send({
        type: "mutate",
        entryId: "vote-a",
        mutation: { action: "vote_next_run", expectedActiveRunNumber: 1, ready: true },
      });
      await bobWs.waitFor((m) => m.type === "room_state" && m.room.nextRunVotes.includes("alice"));

      bobWs.send({
        type: "mutate",
        entryId: "vote-b",
        mutation: { action: "vote_next_run", expectedActiveRunNumber: 1, ready: true },
      });
      await aliceWs.waitFor((m) => m.type === "room_state" && m.room.activeRunNumber === 2);

      // 12. Restart wrangler dev on the SAME persistDir and verify durable replay!
      aliceWs.close();
      bobWs.close();
      await worker.stop();

      worker = await startLocalWrangler(persistDir);

      const bobReconnected = new TestPeerSocket(`${worker.wsBaseUrl}/api/rooms/${roomCode}/ws`);
      await bobReconnected.open();
      bobReconnected.send({
        type: "hello",
        protocolVersion: SYNC_PROTOCOL_VERSION,
        memberId: "bob",
        memberToken: "bob-secret-token",
        sinceServerSeq: 0,
      });
      const replayWelcome = await bobReconnected.nextMessage();
      expect(replayWelcome.type).toBe("welcome");
      if (replayWelcome.type === "welcome") {
        expect(replayWelcome.room.name).toBe("Local Duo");
        expect(replayWelcome.room.phase).toBe("active");
        expect(replayWelcome.room.activeRunNumber).toBe(2);
        expect(replayWelcome.room.setup.preset?.fileName).toBe("duo.rnqs");
        expect(replayWelcome.entries.some((e) => e.entryId === "alice:alice-ev-1")).toBe(true);
      }
      bobReconnected.close();
    } finally {
      await worker.stop();
      await removeDirWithRetries(persistDir);
    }
  }, 45_000);
});
