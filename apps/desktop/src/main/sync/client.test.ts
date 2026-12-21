import {
  DEFAULT_ROOM_SETUP,
  DEFAULT_RUN_RULES,
  SYNC_PROTOCOL_VERSION,
  type RoomLogEntry,
  type RoomSummary,
  type SyncConnectionState,
  type SyncServerMessage,
} from "@lockin/domain";
import { Schema } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SoulLinkRoomConnection, type RoomConnectionCallbacks } from "./client.ts";

const SentEntryIdSchema = Schema.fromJsonString(Schema.Struct({ entryId: Schema.String }));
const decodeSentEntryId = Schema.decodeUnknownSync(SentEntryIdSchema);

class FakeWebSocket {
  static readonly OPEN = 1;
  static readonly CLOSED = 3;
  static instances: FakeWebSocket[] = [];
  readonly url: string;
  readyState = 0;
  readonly sent: string[] = [];
  closedWith: { code?: number; reason?: string } | null = null;
  readonly #listeners = new Map<string, Set<(event: unknown) => void>>();

  constructor(url: string) {
    this.url = url;
    FakeWebSocket.instances.push(this);
  }

  addEventListener(type: string, fn: (event: unknown) => void): void {
    let set = this.#listeners.get(type);
    if (!set) {
      set = new Set();
      this.#listeners.set(type, set);
    }
    set.add(fn);
  }

  send(data: string): void {
    this.sent.push(data);
  }

  close(code?: number, reason?: string): void {
    this.readyState = 3;
    this.closedWith = {
      ...(code !== undefined ? { code } : {}),
      ...(reason !== undefined ? { reason } : {}),
    };
  }

  emitOpen(): void {
    this.readyState = 1;
    for (const fn of this.#listeners.get("open") ?? []) fn({});
  }

  emitMessage(msg: SyncServerMessage): void {
    const data = JSON.stringify(msg);
    for (const fn of this.#listeners.get("message") ?? []) fn({ data });
  }

  emitClose(code: number, reason = ""): void {
    this.readyState = 3;
    for (const fn of this.#listeners.get("close") ?? []) fn({ code, reason });
  }
}

const SAMPLE_ROOM: RoomSummary = {
  roomCode: "ABCD-EFGH",
  name: "Test Room",
  hostMemberId: "m1",
  phase: "active",
  setup: DEFAULT_ROOM_SETUP,
  rules: DEFAULT_RUN_RULES,
  activeRunNumber: 1,
  nextRunVotes: [],
  createdAtMs: 1000,
  updatedAtMs: 1000,
};

function makeLogEntry(serverSeq: number, entryId: string): RoomLogEntry {
  return {
    serverSeq,
    entryId,
    receivedAtMs: 1000 + serverSeq,
    payload: {
      kind: "room_rules_updated",
      updatedByMemberId: "m1",
      applyMode: "from_now",
      rules: DEFAULT_RUN_RULES,
    },
  };
}

function flushMicrotasks(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

function createHarness(overrides?: Partial<RoomConnectionCallbacks>) {
  vi.stubGlobal("WebSocket", FakeWebSocket);
  const states: { state: SyncConnectionState; error: string | null }[] = [];
  const appliedSeqs: number[] = [];
  let appliedServerSeq = 0;
  let catchUpFinishedCount = 0;

  const callbacks: RoomConnectionCallbacks = {
    getAppliedServerSeq: async () => appliedServerSeq,
    getLocalBindings: async () => [],
    readAttemptEventsAfterSeq: async () => [],
    onApplyWelcome: async ({ entries }) => {
      for (const e of entries) {
        appliedSeqs.push(e.serverSeq);
        appliedServerSeq = Math.max(appliedServerSeq, e.serverSeq);
      }
      return { appliedServerSeq, hasGap: false, localBindingUpdated: false };
    },
    onApplyRoomState: async () => undefined,
    onApplyLogEntries: async (entries) => {
      let hasGap = false;
      for (const e of entries) {
        if (e.serverSeq > appliedServerSeq + 1) {
          hasGap = true;
          continue;
        }
        if (e.serverSeq > appliedServerSeq) {
          appliedSeqs.push(e.serverSeq);
          appliedServerSeq = e.serverSeq;
        }
      }
      return { appliedServerSeq, hasGap, localBindingUpdated: false };
    },
    onCatchUpFinished: async () => {
      catchUpFinishedCount += 1;
    },
    onPushAck: async () => undefined,
    onPresenceSnapshot: () => undefined,
    onPresenceUpdate: () => undefined,
    onStateChange: (state, error) => {
      states.push({ state, error });
    },
    getLatestPresence: () => ({ telemetry: null, lobbyState: null }),
    ...overrides,
  };

  const conn = new SoulLinkRoomConnection({
    serverUrl: "https://sync.example.com",
    roomCode: "ABCD-EFGH",
    memberId: "m1",
    memberToken: "tok",
    callbacks,
  });
  return {
    conn,
    states,
    appliedSeqs,
    getCatchUpFinishedCount: () => catchUpFinishedCount,
  };
}

describe("SoulLinkRoomConnection", () => {
  afterEach(() => {
    FakeWebSocket.instances = [];
    vi.unstubAllGlobals();
  });

  it("buffers live log entries during paginated catch-up and drains them in order", async () => {
    const { conn, appliedSeqs, getCatchUpFinishedCount } = createHarness();
    conn.start();
    const ws = FakeWebSocket.instances[0];
    expect(ws).toBeDefined();
    if (!ws) return;

    ws.emitOpen();
    await flushMicrotasks();
    expect(ws.sent).toHaveLength(1);

    ws.emitMessage({
      type: "welcome",
      protocolVersion: SYNC_PROTOCOL_VERSION,
      room: SAMPLE_ROOM,
      members: [],
      bindings: [],
      presences: [],
      entries: [makeLogEntry(1, "e1")],
      headServerSeq: 2,
      hasMore: true,
      nextSinceServerSeq: 1,
    });
    ws.emitMessage({
      type: "log_entries",
      entries: [makeLogEntry(3, "e3")],
    });
    await flushMicrotasks();

    expect(ws.sent.some((raw) => raw.includes('"sync_pull"'))).toBe(true);
    expect(getCatchUpFinishedCount()).toBe(0);

    ws.emitMessage({
      type: "sync_page",
      entries: [makeLogEntry(2, "e2")],
      headServerSeq: 2,
      hasMore: false,
      nextSinceServerSeq: 2,
    });
    await flushMicrotasks();

    expect(appliedSeqs).toEqual([1, 2, 3]);
    expect(getCatchUpFinishedCount()).toBe(1);
    conn.dispose();
  });

  it("orders mutation_ack resolution strictly behind preceding inbound apply work", async () => {
    const gate = Promise.withResolvers<void>();
    const order: string[] = [];

    const { conn } = createHarness({
      onApplyRoomState: async () => {
        await gate.promise;
        order.push("room_state_applied");
      },
    });
    conn.start();
    const ws = FakeWebSocket.instances[0];
    if (!ws) return;

    ws.emitOpen();
    await flushMicrotasks();
    ws.emitMessage({
      type: "welcome",
      protocolVersion: SYNC_PROTOCOL_VERSION,
      room: SAMPLE_ROOM,
      members: [],
      bindings: [],
      presences: [],
      entries: [],
      headServerSeq: 0,
      hasMore: false,
      nextSinceServerSeq: 0,
    });
    await flushMicrotasks();

    const mutPromise = conn
      .mutate({ action: "bind_attempt", runNumber: 1, attemptId: "att-1" })
      .then((seq) => {
        order.push(`mutation_acked:${seq}`);
        return seq;
      });
    const sentMsg = decodeSentEntryId(ws.sent.at(-1) ?? "{}");

    ws.emitMessage({
      type: "room_state",
      room: SAMPLE_ROOM,
      members: [],
      bindings: [],
    });
    ws.emitMessage({
      type: "mutation_ack",
      entryId: sentMsg.entryId,
      serverSeq: 4,
    });
    await flushMicrotasks();
    expect(order).toEqual([]);

    gate.resolve();
    expect(await mutPromise).toBe(4);
    expect(order).toEqual(["room_state_applied", "mutation_acked:4"]);
    conn.dispose();
  });

  it("stops reconnecting on permanent server rejection close codes (4001-4004) and ignores stale sockets", async () => {
    const { conn, states } = createHarness();
    conn.start();
    const ws1 = FakeWebSocket.instances[0];
    if (!ws1) return;

    ws1.emitOpen();
    await flushMicrotasks();
    ws1.emitClose(4003, "Kicked from room");
    await flushMicrotasks();

    expect(states.at(-1)).toEqual({ state: "error", error: "Kicked from room" });
    expect(FakeWebSocket.instances).toHaveLength(1);

    ws1.emitMessage({
      type: "welcome",
      protocolVersion: SYNC_PROTOCOL_VERSION,
      room: SAMPLE_ROOM,
      members: [],
      bindings: [],
      presences: [],
      entries: [],
      headServerSeq: 0,
      hasMore: false,
      nextSinceServerSeq: 0,
    });
    await flushMicrotasks();
    expect(states.at(-1)?.state).toBe("error");
    conn.dispose();
  });

  it("triggers sync_pull on live sequence gap after catch-up", async () => {
    let catchUpStarted = 0;
    const { conn } = createHarness({
      onCatchUpStarted: () => {
        catchUpStarted += 1;
      },
    });
    conn.start();
    const ws = FakeWebSocket.instances[0];
    if (!ws) return;

    ws.emitOpen();
    await flushMicrotasks();
    ws.emitMessage({
      type: "welcome",
      protocolVersion: SYNC_PROTOCOL_VERSION,
      room: SAMPLE_ROOM,
      members: [],
      bindings: [],
      presences: [],
      entries: [makeLogEntry(1, "e1")],
      headServerSeq: 1,
      hasMore: false,
      nextSinceServerSeq: 1,
    });
    await flushMicrotasks();

    ws.emitMessage({
      type: "log_entries",
      entries: [makeLogEntry(4, "e4")],
    });
    await flushMicrotasks();

    expect(catchUpStarted).toBe(1);
    expect(ws.sent.at(-1)).toContain('"sync_pull"');
    expect(ws.sent.at(-1)).toContain('"sinceServerSeq":1');
    conn.dispose();
  });
});
