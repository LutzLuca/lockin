import { DatabaseSync } from "node:sqlite";
import { DEFAULT_SOUL_LINK_RULES } from "@lockin/domain";
import { describe, expect, it } from "vitest";
import {
  formatRoomCode,
  generateRoomCode,
  hashMemberToken,
  normalizeRoomCode,
  timingSafeEqualHex,
} from "./room-code.ts";
import { RoomEngine, type SqlBinding, type SqlStorageLike } from "./room-storage.ts";

function createNodeSqlAdapter(): SqlStorageLike {
  const db = new DatabaseSync(":memory:");
  let txDepth = 0;

  return {
    exec(query: string, ...bindings: readonly SqlBinding[]): readonly Record<string, unknown>[] {
      const stmt = db.prepare(query);
      const trimmed = query.trimStart().toUpperCase();
      if (trimmed.startsWith("SELECT")) {
        return stmt.all(...bindings);
      }
      stmt.run(...bindings);
      return [];
    },
    transactionSync<T>(fn: () => T): T {
      const isOuter = txDepth === 0;
      if (isOuter) {
        db.exec("BEGIN IMMEDIATE");
      }
      txDepth += 1;
      try {
        const result = fn();
        if (isOuter) {
          db.exec("COMMIT");
        }
        return result;
      } catch (err) {
        if (isOuter) {
          db.exec("ROLLBACK");
        }
        throw err;
      } finally {
        txDepth -= 1;
      }
    },
  };
}

describe("room-code helpers", () => {
  it("generates and normalizes Crockford Base32 room codes", () => {
    const code = generateRoomCode();
    expect(code).toMatch(
      /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{5}-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{5}$/,
    );
    const normalized = normalizeRoomCode(`  ${code.toLowerCase()}  `);
    expect(normalized).not.toBeNull();
    if (normalized) {
      expect(formatRoomCode(normalized)).toBe(code);
    }
    expect(normalizeRoomCode("INVALID-00O")).toBeNull();
    expect(normalizeRoomCode("SHORT")).toBeNull();
  });

  it("hashes tokens deterministically and compares constant-time", async () => {
    const h1 = await hashMemberToken("secret-token-1");
    const h2 = await hashMemberToken("secret-token-1");
    const h3 = await hashMemberToken("secret-token-2");
    expect(h1).toHaveLength(64);
    expect(timingSafeEqualHex(h1, h2)).toBe(true);
    expect(timingSafeEqualHex(h1, h3)).toBe(false);
  });
});

describe("RoomEngine SQLite state machine", () => {
  it("supports idempotent room creation, join retry, 404 on unknown room, and member cap", async () => {
    const engine = new RoomEngine(createNodeSqlAdapter());
    const tokenA = await hashMemberToken("tok-a");
    const tokenB = await hashMemberToken("tok-b");

    // Uninitialized room rejects join.
    const earlyJoin = engine.joinRoom({
      displayName: "Bob",
      memberId: "mem-b",
      tokenHash: tokenB,
      nowMs: 1000,
    });
    expect(earlyJoin.ok).toBe(false);
    if (!earlyJoin.ok) expect(earlyJoin.code).toBe("room_not_found");

    // Initialize room.
    const created = engine.initRoom({
      roomCode: "K7P9M-2XQ4V",
      requestId: "req-1",
      roomName: "Platinum Duo",
      displayName: "Alice",
      memberId: "mem-a",
      tokenHash: tokenA,
      boundAttemptId: "att-a1",
      nowMs: 1000,
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(created.created).toBe(true);
    expect(created.room.activeRunNumber).toBe(1);
    expect(created.room.rules).toEqual(DEFAULT_SOUL_LINK_RULES);
    expect(created.bindings).toHaveLength(1);

    // Retrying creation with the same requestId + member credentials is idempotent.
    const retryCreate = engine.initRoom({
      roomCode: "K7P9M-2XQ4V",
      requestId: "req-1",
      roomName: "Platinum Duo",
      displayName: "Alice",
      memberId: "mem-a",
      tokenHash: tokenA,
      nowMs: 1005,
    });
    expect(retryCreate.ok).toBe(true);
    if (retryCreate.ok) expect(retryCreate.created).toBe(false);

    // Collision with a different requestId fails with conflict.
    const collision = engine.initRoom({
      roomCode: "K7P9M-2XQ4V",
      requestId: "req-other",
      roomName: "Other",
      displayName: "Bob",
      memberId: "mem-b",
      tokenHash: tokenB,
      nowMs: 1010,
    });
    expect(collision.ok).toBe(false);
    if (!collision.ok) expect(collision.code).toBe("conflict");

    // Join and idempotent join retry.
    const joined = engine.joinRoom({
      displayName: "Bob",
      memberId: "mem-b",
      tokenHash: tokenB,
      boundAttemptId: "att-b1",
      nowMs: 1020,
    });
    expect(joined.ok).toBe(true);
    if (!joined.ok) return;
    expect(joined.appendedEntries).toHaveLength(2);

    const retryJoin = engine.joinRoom({
      displayName: "Bob",
      memberId: "mem-b",
      tokenHash: tokenB,
      nowMs: 1025,
    });
    expect(retryJoin.ok).toBe(true);
    if (retryJoin.ok) expect(retryJoin.appendedEntries).toHaveLength(0);

    // Wrong token for existing memberId fails with unauthorized.
    const wrongJoin = engine.joinRoom({
      displayName: "Bob",
      memberId: "mem-b",
      tokenHash: await hashMemberToken("wrong-token"),
      nowMs: 1030,
    });
    expect(wrongJoin.ok).toBe(false);
    if (!wrongJoin.ok) expect(wrongJoin.code).toBe("unauthorized");

    // Fill up to 8 members, then reject 9th.
    const extraIndices = [3, 4, 5, 6, 7, 8];
    const extraHashes = await Promise.all(extraIndices.map((i) => hashMemberToken(`tok-${i}`)));
    for (const [idx, i] of extraIndices.entries()) {
      const res = engine.joinRoom({
        displayName: `Player ${i}`,
        memberId: `mem-${i}`,
        tokenHash: extraHashes[idx] ?? "",
        nowMs: 1000 + i * 10,
      });
      expect(res.ok).toBe(true);
    }
    const ninth = engine.joinRoom({
      displayName: "Player 9",
      memberId: "mem-9",
      tokenHash: await hashMemberToken("tok-9"),
      nowMs: 1200,
    });
    expect(ninth.ok).toBe(false);
    if (!ninth.ok) expect(ninth.code).toBe("room_full");
  });

  it("enforces contiguous clientSeq, idempotent retries, conflict rejection, and atomic runs", async () => {
    const engine = new RoomEngine(createNodeSqlAdapter());
    const tokenA = await hashMemberToken("tok-a");
    const init = engine.initRoom({
      roomCode: "ABCDE-23456",
      requestId: "req-1",
      roomName: "Run Test",
      displayName: "Alice",
      memberId: "mem-a",
      tokenHash: tokenA,
      boundAttemptId: "att-a1",
      nowMs: 1000,
    });
    expect(init.ok).toBe(true);

    // Sequence gap rejected without partial commit.
    const gap = engine.pushEvents({
      memberId: "mem-a",
      runNumber: 1,
      attemptId: "att-a1",
      nowMs: 1100,
      events: [
        {
          entryId: "mem-a:ev-2",
          eventId: "ev-2",
          clientSeq: 2,
          source: "auto",
          epoch: 1,
          frame: 20,
          createdAtMs: 1050,
          observedServerSeq: 0,
          payload: {
            type: "challenge_started",
            trigger: "pokeballs_obtained",
            areaKey: "loc:16",
            areaName: "Route 201",
          },
        },
      ],
    });
    expect(gap.ok).toBe(false);
    if (!gap.ok) {
      expect(gap.code).toBe("sequence_gap");
      expect(gap.expectedClientSeq).toBe(1);
    }

    const ev1 = {
      entryId: "mem-a:ev-1",
      eventId: "ev-1",
      clientSeq: 1,
      source: "auto" as const,
      epoch: 1,
      frame: 10,
      createdAtMs: 1040,
      observedServerSeq: 2,
      payload: {
        type: "challenge_started" as const,
        trigger: "pokeballs_obtained" as const,
        areaKey: "loc:16",
        areaName: "Route 201",
      },
    };
    const push1 = engine.pushEvents({
      memberId: "mem-a",
      runNumber: 1,
      attemptId: "att-a1",
      nowMs: 1110,
      events: [ev1],
    });
    expect(push1.ok).toBe(true);
    if (!push1.ok) return;
    expect(push1.ackedClientSeq).toBe(1);
    expect(push1.newlyAppended).toHaveLength(1);
    const firstServerSeq = push1.results[0]?.serverSeq ?? 0;

    // Exact retry returns the original serverSeq and appends nothing new.
    const retry = engine.pushEvents({
      memberId: "mem-a",
      runNumber: 1,
      attemptId: "att-a1",
      nowMs: 1120,
      events: [ev1],
    });
    expect(retry.ok).toBe(true);
    if (retry.ok) {
      expect(retry.newlyAppended).toHaveLength(0);
      expect(retry.results[0]?.serverSeq).toBe(firstServerSeq);
    }

    // Reusing entryId with modified payload fails with conflict.
    const conflict = engine.pushEvents({
      memberId: "mem-a",
      runNumber: 1,
      attemptId: "att-a1",
      nowMs: 1130,
      events: [{ ...ev1, observedServerSeq: 99 }],
    });
    expect(conflict.ok).toBe(false);
    if (!conflict.ok) expect(conflict.code).toBe("conflict");

    // Duplicate entryId within one batch is rejected cleanly before writing.
    const dupBatch = engine.pushEvents({
      memberId: "mem-a",
      runNumber: 1,
      attemptId: "att-a1",
      nowMs: 1135,
      events: [
        { ...ev1, entryId: "ev-dup", clientSeq: 2 },
        { ...ev1, entryId: "ev-dup", clientSeq: 3 },
      ],
    });
    expect(dupBatch.ok).toBe(false);
    if (!dupBatch.ok) expect(dupBatch.code).toBe("conflict");

    // Reserved sys: prefix is rejected on client mutations.
    const reserved = engine.updateRules({
      entryId: "sys:join:spoof",
      memberId: "mem-a",
      rules: { sharedDupesClause: false, primaryTypeClause: true },
      nowMs: 1138,
    });
    expect(reserved.ok).toBe(false);
    if (!reserved.ok) expect(reserved.code).toBe("invalid_message");

    // Enabling starterRareCandies and levelCapRule is preserved when an older client omits them,
    // and can still be disabled explicitly.
    const enableCandies = engine.updateRules({
      entryId: "rules-candies-on",
      memberId: "mem-a",
      rules: {
        sharedDupesClause: true,
        primaryTypeClause: false,
        starterRareCandies: true,
        levelCapRule: { kind: "ace_plus_rest", aceCount: 1, aceOffset: 0, restOffset: -2 },
      },
      nowMs: 1140,
    });
    expect(enableCandies.ok).toBe(true);
    const legacyUpdate = engine.updateRules({
      entryId: "rules-legacy-update",
      memberId: "mem-a",
      rules: { sharedDupesClause: true, primaryTypeClause: true },
      nowMs: 1141,
    });
    expect(legacyUpdate.ok).toBe(true);
    if (legacyUpdate.ok && legacyUpdate.entry.payload.kind === "room_rules_updated") {
      expect(legacyUpdate.entry.payload.rules.starterRareCandies).toBe(true);
      expect(legacyUpdate.entry.payload.rules.levelCapRule).toEqual({
        kind: "ace_plus_rest",
        aceCount: 1,
        aceOffset: 0,
        restOffset: -2,
      });
    }
    const disableCandies = engine.updateRules({
      entryId: "rules-candies-off",
      memberId: "mem-a",
      rules: {
        sharedDupesClause: true,
        primaryTypeClause: false,
        starterRareCandies: false,
        levelCapRule: { kind: "none" },
      },
      nowMs: 1142,
    });
    expect(disableCandies.ok).toBe(true);
    if (disableCandies.ok && disableCandies.entry.payload.kind === "room_rules_updated") {
      expect(disableCandies.entry.payload.rules.starterRareCandies).toBe(false);
      expect(disableCandies.entry.payload.rules.levelCapRule).toEqual({ kind: "none" });
    }
    // Replaying an earlier legacy entryId after explicit Off stays idempotent and keeps Off.
    const replayLegacy = engine.updateRules({
      entryId: "rules-legacy-update",
      memberId: "mem-a",
      rules: { sharedDupesClause: true, primaryTypeClause: true },
      nowMs: 1143,
    });
    expect(replayLegacy.ok).toBe(true);
    if (replayLegacy.ok) {
      expect(replayLegacy.duplicate).toBe(true);
    }
    const afterReplay = engine.getSnapshot();
    expect(afterReplay?.room.rules.levelCapRule).toEqual({ kind: "none" });

    // Atomic startRun rejects stale expectedActiveRunNumber.
    const staleRun = engine.startRun({
      entryId: "run-stale",
      memberId: "mem-a",
      expectedActiveRunNumber: 2,
      boundAttemptId: null,
      nowMs: 1200,
    });
    expect(staleRun.ok).toBe(false);
    if (!staleRun.ok) {
      expect(staleRun.code).toBe("stale_run");
      expect(staleRun.currentActiveRunNumber).toBe(1);
    }

    // Starting Run #2 succeeds and prevents re-binding att-a1 to Run #2.
    const nextRun = engine.startRun({
      entryId: "run-2",
      memberId: "mem-a",
      expectedActiveRunNumber: 1,
      boundAttemptId: "att-a2",
      nowMs: 1210,
    });
    expect(nextRun.ok).toBe(true);
    if (nextRun.ok) {
      expect(nextRun.newRunNumber).toBe(2);
      expect(nextRun.entries).toHaveLength(2);
    }

    const crossRunBind = engine.bindAttempt({
      entryId: "bind-bad",
      memberId: "mem-a",
      runNumber: 2,
      attemptId: "att-a1",
      nowMs: 1220,
    });
    expect(crossRunBind.ok).toBe(false);
    if (!crossRunBind.ok) expect(crossRunBind.code).toBe("conflict");

    // Pagination respects maxRows and advances cursor cleanly.
    const page1 = engine.readLogPage(0, 2, 64 * 1024);
    expect(page1.entries).toHaveLength(2);
    expect(page1.hasMore).toBe(true);
    const page2 = engine.readLogPage(page1.nextSinceServerSeq, 10, 64 * 1024);
    expect(page2.hasMore).toBe(false);
    expect(page2.nextSinceServerSeq).toBe(page2.headServerSeq);

    // Leaving and rejoining with a fresh memberId + the same local attempt/eventId uploads cleanly when entryId is member-scoped!
    const left = engine.leaveRoom({ entryId: "leave-a", memberId: "mem-a", nowMs: 1300 });
    expect(left.ok).toBe(true);
    const rejoin = engine.joinRoom({
      displayName: "Alice",
      memberId: "mem-a2",
      tokenHash: await hashMemberToken("tok-a2"),
      boundAttemptId: "att-a1",
      nowMs: 1310,
    });
    expect(rejoin.ok).toBe(true);
    const repush = engine.pushEvents({
      memberId: "mem-a2",
      runNumber: 2,
      attemptId: "att-a1",
      nowMs: 1320,
      events: [{ ...ev1, entryId: "mem-a2:ev-1", eventId: "ev-1" }],
    });
    expect(repush.ok).toBe(true);
  });
});
