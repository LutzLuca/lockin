import { spawn, type ChildProcess } from "node:child_process";
import { mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DEFAULT_RUN_RULES, type SoulLinkRoomSnapshot } from "@lockin/domain";
import { describe, expect, it } from "vitest";
import { LockinService } from "../service.ts";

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
      throw new Error(`wrangler dev exited early (${child.exitCode})`);
    }
    try {
      const res = await fetch(`${baseUrl}/health`);
      if (res.ok) return;
    } catch {
      // Starting up.
    }
    if (Date.now() >= deadline) {
      throw new Error(`Timed out waiting for local wrangler at ${baseUrl}`);
    }
    await new Promise((r) => setTimeout(r, 200));
    await poll();
  };
  await poll();
}

async function startLocalSyncWorker(
  persistDir: string,
  fixedPort?: number,
): Promise<{
  readonly port: number;
  readonly baseUrl: string;
  readonly stop: () => Promise<void>;
}> {
  const port = fixedPort ?? (await allocateFreePort());
  const inspectorPort = await allocateFreePort();
  const workerDir = resolve(import.meta.dirname, "..", "..", "..", "..", "sync-worker");
  const wranglerJs = resolve(workerDir, "node_modules", "wrangler", "bin", "wrangler.js");
  const child = spawn(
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
  const baseUrl = `http://127.0.0.1:${port}`;
  const stop = async (): Promise<void> => {
    if (child.exitCode !== null) return;
    child.kill();
    await new Promise<void>((res) => {
      const t = setTimeout(() => {
        try {
          child.kill("SIGKILL");
        } catch {
          // Ignore.
        }
        res();
      }, 4000);
      child.once("exit", () => {
        clearTimeout(t);
        res();
      });
    });
  };
  try {
    await waitForHealth(baseUrl, child);
  } catch (err) {
    await stop();
    throw err;
  }
  return { port, baseUrl, stop };
}

function makeFakePlatinumRom(): Buffer {
  const rom = Buffer.alloc(0x400, 0);
  rom.write("POKEMON PL", 0x00, "ascii");
  rom.write("CPUD", 0x0c, "ascii");
  rom.write("01", 0x10, "ascii");
  rom[0x1e] = 0;
  return rom;
}

async function waitForRoomCondition(
  service: LockinService,
  roomId: string,
  predicate: (snap: SoulLinkRoomSnapshot) => boolean,
  timeoutMs = 10_000,
): Promise<SoulLinkRoomSnapshot> {
  const current = service.listSyncRooms().find((r) => r.roomId === roomId);
  if (current && predicate(current)) return current;
  return new Promise<SoulLinkRoomSnapshot>((resolveSnap, reject) => {
    const timer = setTimeout(() => {
      unsub();
      reject(new Error(`Timed out waiting for Soul Link room ${roomId} state condition.`));
    }, timeoutMs);
    const unsub = service.subscribeSyncRooms((rooms) => {
      const match = rooms.find((r) => r.roomId === roomId);
      if (match && predicate(match)) {
        clearTimeout(timer);
        unsub();
        resolveSnap(match);
      }
    });
  });
}

describe("Two-player desktop LockinService Protocol v2 sync integration", () => {
  it("runs room-first lobby, ROM readiness gating, auto-provisioning, live sync, and unanimous next-run vote", async () => {
    const rootDir = await mkdtemp(join(tmpdir(), "lockin-2p-e2e-"));
    const persistDir = join(rootDir, "wrangler-state");
    const aliceDir = join(rootDir, "alice");
    const bobDir = join(rootDir, "bob");
    const fakeRomPath = join(rootDir, "platinum-de.nds");
    const bobRomPath = join(rootDir, "bob-platinum-de.nds");
    const bobMovedRomPath = join(rootDir, "bob-platinum-moved.nds");
    const fakeBizhawkPath = join(rootDir, "EmuHawk.exe");
    const platBytes = makeFakePlatinumRom();
    await writeFile(fakeRomPath, platBytes);
    await writeFile(bobRomPath, platBytes);
    await writeFile(fakeBizhawkPath, "dummy-emu");

    const worker = await startLocalSyncWorker(persistDir);
    const alice = new LockinService(aliceDir);
    const bob = new LockinService(bobDir);
    try {
      await Promise.all([alice.init(), bob.init()]);

      // Configure BizHawk tool path for both players; only Alice adds the ROM initially.
      const baseSettings = await alice.getSettings();
      await Promise.all([
        alice.saveSettings({ ...baseSettings, bizhawkPath: fakeBizhawkPath }),
        bob.saveSettings({ ...baseSettings, bizhawkPath: fakeBizhawkPath }),
      ]);
      const aliceRom = await alice.addRomToLibrary(fakeRomPath);

      // 1. Alice creates a blank Soul Link lobby (no challenge exists yet); Bob joins.
      const aliceRoom = await alice.createSyncRoom({
        roomName: "Platinum Duo",
        displayName: "Alice",
        serverUrl: worker.baseUrl,
      });
      expect(aliceRoom.phase).toBe("lobby");
      expect(aliceRoom.challengeId).toBeNull();

      const bobRoom = await bob.joinSyncRoom({
        roomCode: aliceRoom.roomCode,
        displayName: "Bob",
        serverUrl: worker.baseUrl,
      });
      expect(bobRoom.phase).toBe("lobby");
      expect(bobRoom.challengeId).toBeNull();

      await Promise.all([
        waitForRoomCondition(
          alice,
          aliceRoom.roomId,
          (s) => s.connectionState === "connected" && s.projected.members.length === 2,
        ),
        waitForRoomCondition(
          bob,
          bobRoom.roomId,
          (s) => s.connectionState === "connected" && s.projected.members.length === 2,
        ),
      ]);

      // 2. Alice selects Pokémon Platinum in lobby setup -> Alice is ready, Bob is missing_rom.
      await alice.updateRoomSetup({
        roomId: aliceRoom.roomId,
        expectedSetupRevision: 0,
        gameId: aliceRom.gameId,
        gameLabel: "Pokémon Platinum (DE)",
        preferredRomSha256: aliceRom.sha256,
      });

      await waitForRoomCondition(
        alice,
        aliceRoom.roomId,
        (s) =>
          s.setup.setupRevision === 1 &&
          s.projected.members.find((m) => m.isLocal)?.lobbyState?.readiness === "ready" &&
          s.projected.members.find((m) => !m.isLocal)?.lobbyState?.readiness === "missing_rom",
      );

      // Promote fails while Bob is missing the ROM.
      await expect(
        alice.promoteSyncRoom({ roomId: aliceRoom.roomId, expectedSetupRevision: 1 }),
      ).rejects.toThrow(/ready/i);

      // 3. Bob adds Platinum DE to his ROM Library -> Bob automatically becomes ready.
      await bob.addRomToLibrary(bobRomPath);
      await waitForRoomCondition(
        alice,
        aliceRoom.roomId,
        (s) =>
          s.projected.members.find((m) => !m.isLocal)?.lobbyState?.readiness === "ready" &&
          s.projected.members.find((m) => !m.isLocal)?.lobbyState?.readySetupRevision === 1,
      );

      // 4. Alice promotes the lobby -> Both desktops auto-provision Challenge + Attempt #1 and bind them!
      await alice.promoteSyncRoom({ roomId: aliceRoom.roomId, expectedSetupRevision: 1 });

      const [aliceActive, bobActive] = await Promise.all([
        waitForRoomCondition(
          alice,
          aliceRoom.roomId,
          (s) =>
            s.phase === "active" &&
            s.activeRunNumber === 1 &&
            s.challengeId !== null &&
            s.projected.members.every((m) => m.boundAttemptId !== null),
        ),
        waitForRoomCondition(
          bob,
          bobRoom.roomId,
          (s) =>
            s.phase === "active" &&
            s.activeRunNumber === 1 &&
            s.challengeId !== null &&
            s.projected.members.every((m) => m.boundAttemptId !== null),
        ),
      ]);

      const aliceAttempt1Id = aliceActive.projected.members.find((m) => m.isLocal)?.boundAttemptId;
      const bobAttempt1Id = bobActive.projected.members.find((m) => m.isLocal)?.boundAttemptId;
      expect(aliceAttempt1Id).toBeTruthy();
      expect(bobAttempt1Id).toBeTruthy();
      if (!aliceAttempt1Id || !bobAttempt1Id) return;

      // 5. Alice enables Nuzlocke rules manually -> pushes over WS -> Bob receives live.
      await alice.appendPlayerCorrection(aliceAttempt1Id, {
        type: "player_correction",
        action: "set_challenge_started",
        started: true,
      });

      const bobSeesAliceStarted = await waitForRoomCondition(
        bob,
        bobRoom.roomId,
        (s) =>
          s.projected.members.find((m) => m.displayName === "Alice")?.tracker?.challengeStarted ===
          true,
      );
      expect(bobSeesAliceStarted.projected.appliedServerSeq).toBeGreaterThan(0);

      // 6. Alice toggles Primary-Type Party Clause -> Bob receives updated rule in real time.
      await alice.updateSyncRules({
        roomId: aliceRoom.roomId,
        rules: { ...DEFAULT_RUN_RULES, sharedDupesClause: true, primaryTypeClause: true },
        applyMode: "from_now",
      });
      const bobSeesRule = await waitForRoomCondition(
        bob,
        bobRoom.roomId,
        (s) => s.projected.rules.primaryTypeClause,
      );
      expect(bobSeesRule.projected.rules.primaryTypeClause).toBe(true);

      // 7. Bob moves his ROM on disk and re-adds it to ROM Library; Run #2 must still provision cleanly!
      await rename(bobRomPath, bobMovedRomPath);
      await bob.addRomToLibrary(bobMovedRomPath);

      // Unanimous next-run vote: Alice votes -> still Run #1; Bob votes -> Run #2 auto-provisions!
      await alice.voteNextRun({
        roomId: aliceRoom.roomId,
        expectedActiveRunNumber: 1,
        ready: true,
      });
      const bobSeesVote = await waitForRoomCondition(
        bob,
        bobRoom.roomId,
        (s) => s.nextRunVotes.includes(aliceRoom.localMemberId) && s.activeRunNumber === 1,
      );
      expect(bobSeesVote.activeRunNumber).toBe(1);

      await bob.voteNextRun({
        roomId: bobRoom.roomId,
        expectedActiveRunNumber: 1,
        ready: true,
      });

      const [aliceRun2, bobRun2] = await Promise.all([
        waitForRoomCondition(
          alice,
          aliceRoom.roomId,
          (s) =>
            s.activeRunNumber === 2 &&
            s.projected.members.every(
              (m) =>
                m.boundAttemptId !== null &&
                m.boundAttemptId !== aliceAttempt1Id &&
                m.boundAttemptId !== bobAttempt1Id,
            ),
        ),
        waitForRoomCondition(
          bob,
          bobRoom.roomId,
          (s) =>
            s.activeRunNumber === 2 &&
            s.projected.members.every(
              (m) =>
                m.boundAttemptId !== null &&
                m.boundAttemptId !== aliceAttempt1Id &&
                m.boundAttemptId !== bobAttempt1Id,
            ),
        ),
      ]);
      expect(aliceRun2.nextRunVotes).toEqual([]);
      expect(bobRun2.nextRunVotes).toEqual([]);

      // Stale vote for Run #1 must be rejected.
      await expect(
        bob.voteNextRun({
          roomId: bobRoom.roomId,
          expectedActiveRunNumber: 1,
          ready: true,
        }),
      ).rejects.toThrow(/already #2/i);

      // 8. Appending a correction to Run #1's bound attempt after Run #2 starts still syncs.
      const seqBeforeCorrection = bobRun2.projected.appliedServerSeq;
      await alice.appendPlayerCorrection(aliceAttempt1Id, {
        type: "player_correction",
        action: "set_challenge_started",
        started: false,
      });
      const bobSeesRun1Correction = await waitForRoomCondition(
        bob,
        bobRoom.roomId,
        (s) => s.projected.appliedServerSeq > seqBeforeCorrection,
      );
      expect(bobSeesRun1Correction.activeRunNumber).toBe(2);
    } finally {
      await Promise.all([alice.dispose(), bob.dispose()]);
      await worker.stop();
      await rm(rootDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }, 45_000);

  it("syncs timeline_rewound across Soul Link peers and replays rewound state durably after sync-worker restart", async () => {
    const rootDir = await mkdtemp(join(tmpdir(), "lockin-2p-rewind-"));
    const persistDir = join(rootDir, "wrangler-state");
    const aliceDir = join(rootDir, "alice");
    const bobDir = join(rootDir, "bob");
    const fakeRomPath = join(rootDir, "platinum-de.nds");
    const fakeBizhawkPath = join(rootDir, "EmuHawk.exe");
    await writeFile(fakeRomPath, makeFakePlatinumRom());
    await writeFile(fakeBizhawkPath, "dummy-emu");

    let worker = await startLocalSyncWorker(persistDir);
    let alice = new LockinService(aliceDir);
    let bob = new LockinService(bobDir);
    try {
      await Promise.all([alice.init(), bob.init()]);
      const baseSettings = await alice.getSettings();
      await Promise.all([
        alice.saveSettings({ ...baseSettings, bizhawkPath: fakeBizhawkPath }),
        bob.saveSettings({ ...baseSettings, bizhawkPath: fakeBizhawkPath }),
      ]);
      const aliceRom = await alice.addRomToLibrary(fakeRomPath);
      await bob.addRomToLibrary(fakeRomPath);

      const aliceRoom = await alice.createSyncRoom({
        roomName: "Rewind Duo",
        displayName: "Alice",
        serverUrl: worker.baseUrl,
      });
      const bobRoom = await bob.joinSyncRoom({
        roomCode: aliceRoom.roomCode,
        displayName: "Bob",
        serverUrl: worker.baseUrl,
      });
      await Promise.all([
        waitForRoomCondition(
          alice,
          aliceRoom.roomId,
          (s) => s.connectionState === "connected" && s.projected.members.length === 2,
        ),
        waitForRoomCondition(
          bob,
          bobRoom.roomId,
          (s) => s.connectionState === "connected" && s.projected.members.length === 2,
        ),
      ]);

      await alice.updateRoomSetup({
        roomId: aliceRoom.roomId,
        expectedSetupRevision: 0,
        gameId: aliceRom.gameId,
        gameLabel: "Pokémon Platinum (DE)",
        preferredRomSha256: aliceRom.sha256,
      });
      await waitForRoomCondition(
        alice,
        aliceRoom.roomId,
        (s) =>
          s.setup.setupRevision === 1 &&
          s.projected.members.every((m) => m.lobbyState?.readiness === "ready"),
      );
      await alice.promoteSyncRoom({ roomId: aliceRoom.roomId, expectedSetupRevision: 1 });

      const [aliceActive] = await Promise.all([
        waitForRoomCondition(
          alice,
          aliceRoom.roomId,
          (s) =>
            s.phase === "active" &&
            s.activeRunNumber === 1 &&
            s.projected.members.every((m) => m.boundAttemptId !== null),
        ),
        waitForRoomCondition(
          bob,
          bobRoom.roomId,
          (s) =>
            s.phase === "active" &&
            s.activeRunNumber === 1 &&
            s.projected.members.every((m) => m.boundAttemptId !== null),
        ),
      ]);

      const aliceAttemptId = aliceActive.projected.members.find((m) => m.isLocal)?.boundAttemptId;
      expect(aliceAttemptId).toBeTruthy();
      if (!aliceAttemptId) return;

      // Alice records two events: seq 1 (challenge_started=true), then seq 2 (override_area_slot Route 201 failed).
      await alice.appendPlayerCorrection(aliceAttemptId, {
        type: "player_correction",
        action: "set_challenge_started",
        started: true,
      });
      await alice.appendPlayerCorrection(aliceAttemptId, {
        type: "player_correction",
        action: "override_area_slot",
        areaKey: "loc:16",
        encounterKind: "wild",
        status: "failed",
        reason: "missed encounter",
      });

      await waitForRoomCondition(bob, bobRoom.roomId, (s) => {
        const aliceView = s.projected.members.find((m) => m.displayName === "Alice")?.tracker;
        return (
          aliceView?.challengeStarted === true &&
          aliceView.areaSlots.find((slot) => slot.areaKey === "loc:16")?.status === "failed"
        );
      });

      // Now Alice creates a checkpoint row at seq 1 on disk and restores it -> appends timeline_rewound(targetSeq=1)!
      // Use direct checkpoint restoration via a fresh checkpoint saved before seq 2:
      // Simulate by opening SQLite via LockinService restart? Even cleaner: restore an older checkpoint anchored at seq 1!
      const cpPath = join(rootDir, "alice-cp1.state");
      await writeFile(cpPath, "fake-state-seq-1", "utf8");
      const sqliteMod = await import("@effect/sql-sqlite-node");
      const effectMod = await import("effect");
      const dbMod = await import("../db.ts");
      const seedLayer = dbMod.LockinDb.layer.pipe(
        effectMod.Layer.provide(
          sqliteMod.SqliteClient.layer({ filename: join(aliceDir, "lockin.sqlite") }),
        ),
        effectMod.Layer.orDie,
      );
      await effectMod.Effect.runPromise(
        effectMod.Effect.gen(function* () {
          const db = yield* dbMod.LockinDb;
          yield* db.recordAttemptCheckpoint({
            id: "cp-seq-1",
            attemptId: aliceAttemptId,
            kind: "manual",
            reason: "manual",
            label: "Before Route 201",
            filePath: cpPath,
            fileSizeBytes: 16,
            eventSeq: 1,
            createdAtMs: Date.now(),
          });
        }).pipe(effectMod.Effect.provide(seedLayer)),
      );

      await alice.restoreAttemptCheckpoint(aliceAttemptId, "cp-seq-1");

      // Bob receives timeline_rewound in real time: Alice's Route 201 failure disappears while challengeStarted remains true!
      await waitForRoomCondition(bob, bobRoom.roomId, (s) => {
        const aliceView = s.projected.members.find((m) => m.displayName === "Alice")?.tracker;
        return (
          aliceView?.challengeStarted === true &&
          aliceView.areaSlots.find((slot) => slot.areaKey === "loc:16") === undefined
        );
      });

      // Restart sync-worker on the same port and clear Bob's local room log cache so Bob MUST
      // replay the full room history (including timeline_rewound) from the restarted DO SQLite.
      const workerPort = worker.port;
      await Promise.all([alice.dispose(), bob.dispose()]);
      await worker.stop();

      const bobCacheLayer = sqliteMod.SqliteClient.layer({
        filename: join(bobDir, "lockin.sqlite"),
      }).pipe(effectMod.Layer.orDie);
      await effectMod.Effect.runPromise(
        effectMod.Effect.gen(function* () {
          const sql = yield* sqliteMod.SqliteClient.SqliteClient;
          yield* sql`DELETE FROM sync_room_log WHERE room_id = ${bobRoom.roomId}`;
          yield* sql`UPDATE sync_rooms SET applied_server_seq = 0 WHERE id = ${bobRoom.roomId}`;
        }).pipe(effectMod.Effect.provide(bobCacheLayer)),
      );

      worker = await startLocalSyncWorker(persistDir, workerPort);
      bob = new LockinService(bobDir);
      await bob.init();
      const bobReplayed = await waitForRoomCondition(bob, bobRoom.roomId, (s) => {
        const aliceView = s.projected.members.find((m) => m.displayName === "Alice")?.tracker;
        return (
          s.connectionState === "connected" &&
          aliceView?.challengeStarted === true &&
          aliceView.lastEventSeq === 1
        );
      });
      const replayedAlice = bobReplayed.projected.members.find(
        (m) => m.displayName === "Alice",
      )?.tracker;
      expect(replayedAlice?.challengeStarted).toBe(true);
      expect(replayedAlice?.areaSlots.find((slot) => slot.areaKey === "loc:16")).toBeUndefined();
      expect(replayedAlice?.lastEventSeq).toBe(1);

      alice = new LockinService(aliceDir);
      await alice.init();
      expect((await alice.getAttemptTrackerView(aliceAttemptId)).areaSlots).toEqual([]);
    } finally {
      await Promise.all([alice.dispose(), bob.dispose()]);
      await worker.stop();
      await rm(rootDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }, 45_000);
});
