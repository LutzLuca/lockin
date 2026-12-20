import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import {
  DEFAULT_RUN_RULES,
  MAX_PRESET_DECODED_BYTES,
  SyncClientMessageSchema,
} from "@lockin/domain";
import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import {
  formatRoomCode,
  generateRoomCode,
  hashMemberToken,
  normalizeRoomCode,
  timingSafeEqualHex,
  verifyPresetPayloadChecksum,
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

describe("RoomEngine state machine", () => {
  it("starts in lobby phase, supports idempotent create/join, enforces member cap, and closes when host leaves lobby", async () => {
    const engine = new RoomEngine(createNodeSqlAdapter());
    const tokenA = await hashMemberToken("tok-a");
    const tokenB = await hashMemberToken("tok-b");

    const earlyJoin = engine.joinRoom({
      displayName: "Bob",
      memberId: "mem-b",
      tokenHash: tokenB,
      nowMs: 1000,
    });
    expect(earlyJoin.ok).toBe(false);
    if (!earlyJoin.ok) expect(earlyJoin.code).toBe("room_not_found");

    const created = engine.initRoom({
      roomCode: "K7P9M-2XQ4V",
      requestId: "req-1",
      roomName: "Platinum Duo",
      displayName: "Alice",
      memberId: "mem-a",
      tokenHash: tokenA,
      nowMs: 1000,
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(created.created).toBe(true);
    expect(created.room.phase).toBe("lobby");
    expect(created.room.activeRunNumber).toBe(0);
    expect(created.room.setup.setupRevision).toBe(0);
    expect(created.room.setup.gameId).toBeNull();
    expect(created.room.rules).toEqual(DEFAULT_RUN_RULES);
    expect(created.bindings).toHaveLength(0);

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

    const joined = engine.joinRoom({
      displayName: "Bob",
      memberId: "mem-b",
      tokenHash: tokenB,
      nowMs: 1020,
    });
    expect(joined.ok).toBe(true);
    if (!joined.ok) return;
    expect(joined.appendedEntries).toHaveLength(1);

    const retryJoin = engine.joinRoom({
      displayName: "Bob",
      memberId: "mem-b",
      tokenHash: tokenB,
      nowMs: 1025,
    });
    expect(retryJoin.ok).toBe(true);
    if (retryJoin.ok) expect(retryJoin.appendedEntries).toHaveLength(0);

    const wrongJoin = engine.joinRoom({
      displayName: "Bob",
      memberId: "mem-b",
      tokenHash: await hashMemberToken("wrong-token"),
      nowMs: 1030,
    });
    expect(wrongJoin.ok).toBe(false);
    if (!wrongJoin.ok) expect(wrongJoin.code).toBe("unauthorized");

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

    // Host leaving in lobby closes the lobby.
    const hostLeave = engine.applyMutation({
      entryId: "host-close",
      memberId: "mem-a",
      mutation: { action: "leave_room" },
      nowMs: 1300,
    });
    expect(hostLeave.ok).toBe(true);
    if (!hostLeave.ok) return;
    expect(hostLeave.membershipEffect).toEqual({
      kind: "left",
      memberId: "mem-a",
      lobbyClosed: true,
    });
    expect(hostLeave.snapshot?.room.phase).toBe("closed");

    // Closed lobby rejects new joins.
    const postCloseJoin = engine.joinRoom({
      displayName: "Late",
      memberId: "mem-late",
      tokenHash: await hashMemberToken("tok-late"),
      nowMs: 1310,
    });
    expect(postCloseJoin.ok).toBe(false);
    if (!postCloseJoin.ok) expect(postCloseJoin.code).toBe("invalid_phase");
  });

  it("enforces lobby setup revisions, 32 KiB preset cap, promote gate, locked admissions, gameplay log, unanimous next-run voting, and kick", async () => {
    const engine = new RoomEngine(createNodeSqlAdapter());
    const tokenA = await hashMemberToken("tok-a");
    const tokenB = await hashMemberToken("tok-b");
    const tokenC = await hashMemberToken("tok-c");

    expect(
      engine.initRoom({
        roomCode: "ABCDE-23456",
        requestId: "req-1",
        roomName: "Run Test",
        displayName: "Alice",
        memberId: "mem-a",
        tokenHash: tokenA,
        nowMs: 1000,
      }).ok,
    ).toBe(true);
    expect(
      engine.joinRoom({
        displayName: "Bob",
        memberId: "mem-b",
        tokenHash: tokenB,
        nowMs: 1010,
      }).ok,
    ).toBe(true);

    // Gameplay mutations are rejected while in lobby.
    const earlyBind = engine.applyMutation({
      entryId: "early-bind",
      memberId: "mem-a",
      mutation: { action: "bind_attempt", runNumber: 1, attemptId: "att-a1" },
      nowMs: 1015,
    });
    expect(earlyBind.ok).toBe(false);
    if (!earlyBind.ok) expect(earlyBind.code).toBe("invalid_phase");

    // Non-host cannot update lobby setup.
    const nonHostSetup = engine.applyMutation({
      entryId: "setup-bob",
      memberId: "mem-b",
      mutation: {
        action: "update_setup",
        expectedSetupRevision: 0,
        gameId: "pokemon-platinum",
        gameLabel: "Pokémon Platinum (DE)",
        preferredRomSha256: "deadbeef",
        preset: null,
      },
      nowMs: 1020,
    });
    expect(nonHostSetup.ok).toBe(false);
    if (!nonHostSetup.ok) expect(nonHostSetup.code).toBe("forbidden");

    // Oversized preset (> 32 KiB decoded) is rejected.
    const oversizedBytes = Buffer.alloc(MAX_PRESET_DECODED_BYTES + 1, 0x41);
    const oversizedSha = createHash("sha256").update(oversizedBytes).digest("hex");
    const oversizedSetup = engine.applyMutation({
      entryId: "setup-big",
      memberId: "mem-a",
      mutation: {
        action: "update_setup",
        expectedSetupRevision: 0,
        gameId: "pokemon-platinum",
        gameLabel: "Pokémon Platinum (DE)",
        preferredRomSha256: "deadbeef",
        preset: {
          fileName: "huge.rnqs",
          sha256: oversizedSha,
          bytesBase64: oversizedBytes.toString("base64"),
        },
      },
      nowMs: 1025,
    });
    expect(oversizedSetup.ok).toBe(false);
    if (!oversizedSetup.ok) expect(oversizedSetup.code).toBe("payload_too_large");

    // Oversized opaque postOptions (> 4 KiB JSON) is rejected while valid postOptions pass through.
    const smallPresetBytes = Buffer.from("RNQS-POST-OPTS");
    const smallPresetSha = createHash("sha256").update(smallPresetBytes).digest("hex");
    const oversizedPostOpts = engine.applyMutation({
      entryId: "setup-big-post-opts",
      memberId: "mem-a",
      mutation: {
        action: "update_setup",
        expectedSetupRevision: 0,
        gameId: "pokemon-platinum",
        gameLabel: "Pokémon Platinum (DE)",
        preferredRomSha256: "deadbeef",
        preset: {
          fileName: "opts.rnqs",
          sha256: smallPresetSha,
          bytesBase64: smallPresetBytes.toString("base64"),
          postOptions: { blob: "x".repeat(5000) },
        },
      },
      verifiedPresetSha256: smallPresetSha,
      nowMs: 1026,
    });
    expect(oversizedPostOpts.ok).toBe(false);
    if (!oversizedPostOpts.ok) expect(oversizedPostOpts.code).toBe("payload_too_large");

    // Corrupt preset checksum is rejected before storing.
    const presetBytes = Buffer.from("RNQS-TEST-PRESET");
    const presetSha = createHash("sha256").update(presetBytes).digest("hex");
    const presetBase64 = presetBytes.toString("base64");
    const badCheck = await verifyPresetPayloadChecksum({
      fileName: "duo.rnqs",
      sha256: "0".repeat(64),
      bytesBase64: presetBase64,
    });
    expect(badCheck.ok).toBe(false);
    if (!badCheck.ok) expect(badCheck.code).toBe("invalid_message");

    // Valid host setup with preset updates room_meta without writing preset bytes to room_log.
    const goodCheck = await verifyPresetPayloadChecksum({
      fileName: "duo.rnqs",
      sha256: presetSha,
      bytesBase64: presetBase64,
    });
    expect(goodCheck.ok).toBe(true);
    const setupOk = engine.applyMutation({
      entryId: "setup-1",
      memberId: "mem-a",
      mutation: {
        action: "update_setup",
        expectedSetupRevision: 0,
        gameId: "pokemon-platinum",
        gameLabel: "Pokémon Platinum (DE)",
        preferredRomSha256: "sha-plat-de",
        preset: {
          fileName: "duo.rnqs",
          sha256: presetSha,
          bytesBase64: presetBase64,
          postOptions: { tmCompatByVanillaLearnset: true },
        },
        rules: { ...DEFAULT_RUN_RULES, primaryTypeClause: true },
      },
      verifiedPresetSha256: presetSha,
      nowMs: 1030,
    });
    expect(setupOk.ok).toBe(true);
    if (!setupOk.ok) return;
    expect(setupOk.snapshot?.room.setup.setupRevision).toBe(1);
    expect(setupOk.snapshot?.room.setup.preset?.fileName).toBe("duo.rnqs");
    expect(setupOk.snapshot?.room.setup.preset?.postOptions).toEqual({
      tmCompatByVanillaLearnset: true,
    });
    expect(setupOk.snapshot?.room.rules.primaryTypeClause).toBe(true);
    // Preset is never written to room_log (only member_joined entries exist so far).
    expect(engine.readLogPage(0).entries).toHaveLength(2);

    // Stale setup revision rejected.
    const staleSetup = engine.applyMutation({
      entryId: "setup-stale",
      memberId: "mem-a",
      mutation: {
        action: "update_setup",
        expectedSetupRevision: 0,
        gameId: "pokemon-platinum",
        gameLabel: "Pokémon Platinum (DE)",
        preferredRomSha256: null,
        preset: null,
      },
      nowMs: 1035,
    });
    expect(staleSetup.ok).toBe(false);
    if (!staleSetup.ok) {
      expect(staleSetup.code).toBe("stale_setup");
      expect(staleSetup.currentSetupRevision).toBe(1);
    }

    // Promote rejects when not all active members are verified ready.
    const unreadyPromote = engine.applyMutation({
      entryId: "promote-unready",
      memberId: "mem-a",
      mutation: { action: "promote_room", expectedSetupRevision: 1 },
      verifiedReadyMemberIds: ["mem-a"],
      nowMs: 1040,
    });
    expect(unreadyPromote.ok).toBe(false);
    if (!unreadyPromote.ok) expect(unreadyPromote.code).toBe("not_ready");

    // Promote succeeds when all active members are ready (and duplicate replay stays idempotent after active).
    const promoted = engine.applyMutation({
      entryId: "promote-1",
      memberId: "mem-a",
      mutation: { action: "promote_room", expectedSetupRevision: 1 },
      verifiedReadyMemberIds: ["mem-a", "mem-b"],
      nowMs: 1050,
    });
    expect(promoted.ok).toBe(true);
    if (!promoted.ok) return;
    expect(promoted.snapshot?.room.phase).toBe("active");
    expect(promoted.snapshot?.room.activeRunNumber).toBe(1);
    expect(promoted.entries.map((e) => e.payload.kind)).toEqual([
      "room_rules_updated",
      "run_started",
    ]);
    const promotedReplay = engine.applyMutation({
      entryId: "promote-1",
      memberId: "mem-a",
      mutation: { action: "promote_room", expectedSetupRevision: 1 },
      verifiedReadyMemberIds: ["mem-a", "mem-b"],
      nowMs: 1055,
    });
    expect(promotedReplay.ok).toBe(true);
    if (promotedReplay.ok) expect(promotedReplay.duplicate).toBe(true);

    // Admissions are locked after promotion.
    const lateJoin = engine.joinRoom({
      displayName: "Charlie",
      memberId: "mem-c",
      tokenHash: tokenC,
      nowMs: 1060,
    });
    expect(lateJoin.ok).toBe(false);
    if (!lateJoin.ok) expect(lateJoin.code).toBe("invalid_phase");

    // Bind attempt #1 and push contiguous events.
    const bindA1 = engine.applyMutation({
      entryId: "bind-a1",
      memberId: "mem-a",
      mutation: { action: "bind_attempt", runNumber: 1, attemptId: "att-a1" },
      nowMs: 1070,
    });
    expect(bindA1.ok).toBe(true);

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

    // Exact retry is idempotent.
    const retry = engine.pushEvents({
      memberId: "mem-a",
      runNumber: 1,
      attemptId: "att-a1",
      nowMs: 1120,
      events: [ev1],
    });
    expect(retry.ok).toBe(true);
    if (retry.ok) expect(retry.newlyAppended).toHaveLength(0);

    // Unanimous next-run voting: Alice votes -> waits for Bob; Alice unvotes -> empty; both vote -> Run #2!
    const voteA = engine.applyMutation({
      entryId: "vote-a-1",
      memberId: "mem-a",
      mutation: { action: "vote_next_run", expectedActiveRunNumber: 1, ready: true },
      nowMs: 1200,
    });
    expect(voteA.ok).toBe(true);
    if (!voteA.ok) return;
    expect(voteA.entries).toHaveLength(0);
    expect(voteA.snapshot?.room.nextRunVotes).toEqual(["mem-a"]);

    const unvoteA = engine.applyMutation({
      entryId: "vote-a-off",
      memberId: "mem-a",
      mutation: { action: "vote_next_run", expectedActiveRunNumber: 1, ready: false },
      nowMs: 1205,
    });
    expect(unvoteA.ok).toBe(true);
    if (unvoteA.ok) expect(unvoteA.snapshot?.room.nextRunVotes).toEqual([]);

    expect(
      engine.applyMutation({
        entryId: "vote-a-2",
        memberId: "mem-a",
        mutation: { action: "vote_next_run", expectedActiveRunNumber: 1, ready: true },
        nowMs: 1210,
      }).ok,
    ).toBe(true);

    // Reusing an existing room_log entryId (from bindAttempt) in voteNextRun must return conflict, never throw SQLite UNIQUE error.
    const crossTableCollision = engine.applyMutation({
      entryId: "bind-a1",
      memberId: "mem-b",
      mutation: { action: "vote_next_run", expectedActiveRunNumber: 1, ready: true },
      nowMs: 1215,
    });
    expect(crossTableCollision.ok).toBe(false);
    if (!crossTableCollision.ok) expect(crossTableCollision.code).toBe("conflict");

    const voteB = engine.applyMutation({
      entryId: "vote-b-1",
      memberId: "mem-b",
      mutation: { action: "vote_next_run", expectedActiveRunNumber: 1, ready: true },
      nowMs: 1220,
    });
    expect(voteB.ok).toBe(true);
    if (!voteB.ok) return;
    expect(voteB.snapshot?.room.activeRunNumber).toBe(2);
    expect(voteB.snapshot?.room.nextRunVotes).toEqual([]);
    expect(voteB.entries).toHaveLength(1);

    // Stale vote for Run #1 rejected.
    const staleVote = engine.applyMutation({
      entryId: "vote-stale",
      memberId: "mem-a",
      mutation: { action: "vote_next_run", expectedActiveRunNumber: 1, ready: true },
      nowMs: 1225,
    });
    expect(staleVote.ok).toBe(false);
    if (!staleVote.ok) {
      expect(staleVote.code).toBe("stale_run");
      expect(staleVote.currentActiveRunNumber).toBe(2);
    }

    // Cross-run bind rejected for already-bound attempt.
    const crossRunBind = engine.applyMutation({
      entryId: "bind-bad",
      memberId: "mem-a",
      mutation: { action: "bind_attempt", runNumber: 2, attemptId: "att-a1" },
      nowMs: 1230,
    });
    expect(crossRunBind.ok).toBe(false);
    if (!crossRunBind.ok) expect(crossRunBind.code).toBe("conflict");

    // Alice votes for Run #3, then kicks Bob -> Bob's token is revoked & Run #3 auto-advances for remaining active members.
    expect(
      engine.applyMutation({
        entryId: "vote-a-run3",
        memberId: "mem-a",
        mutation: { action: "vote_next_run", expectedActiveRunNumber: 2, ready: true },
        nowMs: 1240,
      }).ok,
    ).toBe(true);

    const nonHostKick = engine.applyMutation({
      entryId: "kick-bad",
      memberId: "mem-b",
      mutation: { action: "kick_member", targetMemberId: "mem-a" },
      nowMs: 1245,
    });
    expect(nonHostKick.ok).toBe(false);
    if (!nonHostKick.ok) expect(nonHostKick.code).toBe("forbidden");

    const kickBob = engine.applyMutation({
      entryId: "kick-bob",
      memberId: "mem-a",
      mutation: { action: "kick_member", targetMemberId: "mem-b" },
      nowMs: 1250,
    });
    expect(kickBob.ok).toBe(true);
    if (!kickBob.ok) return;
    expect(engine.authenticateMember("mem-b", tokenB)).toBeNull();
    expect(kickBob.snapshot?.room.activeRunNumber).toBe(3);
    expect(kickBob.snapshot?.room.nextRunVotes).toEqual([]);
  });

  it("preserves unknown future rule fields through schema decode, storage, and log replay", () => {
    const engine = new RoomEngine(createNodeSqlAdapter());
    const tokenA = "a".repeat(64);

    const decodeClientMsg = Schema.decodeUnknownSync(SyncClientMessageSchema);
    const created = engine.initRoom({
      roomCode: "FUT1-2345",
      requestId: "req-fut",
      roomName: "Future Rules Room",
      displayName: "Alice",
      memberId: "mem-a",
      tokenHash: tokenA,
      nowMs: 1000,
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    expect(
      engine.joinRoom({
        displayName: "Bob",
        memberId: "mem-b",
        tokenHash: "b".repeat(64),
        nowMs: 1002,
      }).ok,
    ).toBe(true);

    const setupOk = engine.applyMutation({
      entryId: "setup-fut",
      memberId: "mem-a",
      mutation: {
        action: "update_setup",
        expectedSetupRevision: 0,
        gameId: "platinum",
        gameLabel: "Pokémon Platinum (DE)",
        preferredRomSha256: null,
        preset: null,
      },
      nowMs: 1005,
    });
    expect(setupOk.ok).toBe(true);

    const promoted = engine.applyMutation({
      entryId: "promote-fut",
      memberId: "mem-a",
      mutation: { action: "promote_room", expectedSetupRevision: 1 },
      verifiedReadyMemberIds: ["mem-a", "mem-b"],
      nowMs: 1010,
    });
    expect(promoted.ok).toBe(true);

    const decodedMsg = decodeClientMsg({
      type: "mutate",
      entryId: "rules-fut-1",
      mutation: {
        action: "update_rules",
        applyMode: "retroactive",
        rules: {
          ...DEFAULT_RUN_RULES,
          futureRuleFlag: { enabled: true, maxTier: 3 },
        },
      },
    });
    expect(decodedMsg.type).toBe("mutate");
    if (decodedMsg.type !== "mutate") return;

    const updated = engine.applyMutation({
      entryId: decodedMsg.entryId,
      memberId: "mem-a",
      mutation: decodedMsg.mutation,
      nowMs: 1020,
    });
    expect(updated.ok).toBe(true);
    if (!updated.ok) return;

    const snapshot = engine.getSnapshot();
    expect(snapshot?.room.rules["futureRuleFlag"]).toEqual({ enabled: true, maxTier: 3 });

    const page = engine.readLogPage(0);
    const ruleEntry = page.entries.find((e) => e.entryId === "rules-fut-1");
    expect(ruleEntry?.payload.kind).toBe("room_rules_updated");
    if (ruleEntry?.payload.kind === "room_rules_updated") {
      expect(ruleEntry.payload.rules["futureRuleFlag"]).toEqual({ enabled: true, maxTier: 3 });
    }

    // Multibyte UTF-8 characters (3 bytes each) exceeding 16 KiB must be rejected even if .length <= 16384.
    const multibytePad = "é".repeat(9_000); // 9,000 UTF-16 units, 18,000 UTF-8 bytes
    expect(() =>
      decodeClientMsg({
        type: "mutate",
        entryId: "rules-too-large-utf8",
        mutation: {
          action: "update_rules",
          applyMode: "retroactive",
          rules: {
            ...DEFAULT_RUN_RULES,
            futurePadding: multibytePad,
          },
        },
      }),
    ).toThrow();
  });
});
