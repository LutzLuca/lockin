import { spawn, type ChildProcess } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { SoulLinkRoomSnapshot } from "@lockin/domain";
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

async function startLocalSyncWorker(persistDir: string): Promise<{
  readonly baseUrl: string;
  readonly stop: () => Promise<void>;
}> {
  const port = await allocateFreePort();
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
  return { baseUrl, stop };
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
  timeoutMs = 8000,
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

describe("Two-player desktop LockinService sync integration", () => {
  it("syncs two independent LockinService instances end-to-end against local wrangler dev", async () => {
    const rootDir = await mkdtemp(join(tmpdir(), "lockin-2p-e2e-"));
    const persistDir = join(rootDir, "wrangler-state");
    const aliceDir = join(rootDir, "alice");
    const bobDir = join(rootDir, "bob");
    const fakeRomPath = join(rootDir, "platinum-de.nds");
    await writeFile(fakeRomPath, makeFakePlatinumRom());

    const worker = await startLocalSyncWorker(persistDir);
    const alice = new LockinService(aliceDir);
    const bob = new LockinService(bobDir);
    try {
      await Promise.all([alice.init(), bob.init()]);

      const [aliceCh, bobCh] = await Promise.all([
        alice.createChallenge({
          name: "Platinum Duo",
          mode: "soul_link",
          romPath: fakeRomPath,
          presetPath: null,
          randomizeFirstAttempt: false,
        }),
        bob.createChallenge({
          name: "Platinum Duo",
          mode: "soul_link",
          romPath: fakeRomPath,
          presetPath: null,
          randomizeFirstAttempt: false,
        }),
      ]);

      // Alice creates room; Bob joins by room code.
      const aliceRoom = await alice.createSyncRoom({
        challengeId: aliceCh.challenge.id,
        roomName: "Platinum Duo",
        displayName: "Alice",
        boundAttemptId: aliceCh.attempt.id,
        serverUrl: worker.baseUrl,
      });
      const bobRoom = await bob.joinSyncRoom({
        challengeId: bobCh.challenge.id,
        roomCode: aliceRoom.roomCode,
        displayName: "Bob",
        boundAttemptId: bobCh.attempt.id,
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

      // Alice enables Nuzlocke rules manually (generates local event -> pushes over WS -> Bob receives).
      await alice.appendPlayerCorrection(aliceCh.attempt.id, {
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

      // Alice toggles Primary-Type Party Clause -> Bob receives updated rule in real time.
      await alice.updateSyncRules({
        roomId: aliceRoom.roomId,
        rules: { sharedDupesClause: true, primaryTypeClause: true },
      });
      const bobSeesRule = await waitForRoomCondition(
        bob,
        bobRoom.roomId,
        (s) => s.projected.rules.primaryTypeClause,
      );
      expect(bobSeesRule.projected.rules.primaryTypeClause).toBe(true);

      // Bob writes a local event, leaves, and rejoins the same room with the SAME local attempt.
      // Uploads must resume cleanly without member/entryId collision!
      await bob.appendPlayerCorrection(bobCh.attempt.id, {
        type: "player_correction",
        action: "set_challenge_started",
        started: true,
      });
      await waitForRoomCondition(
        alice,
        aliceRoom.roomId,
        (s) =>
          s.projected.members.find((m) => m.memberId === bobRoom.localMemberId)?.tracker
            ?.challengeStarted === true,
      );

      await bob.leaveSyncRoom(bobRoom.roomId);
      const bobRejoined = await bob.joinSyncRoom({
        challengeId: bobCh.challenge.id,
        roomCode: aliceRoom.roomCode,
        displayName: "Bob",
        boundAttemptId: bobCh.attempt.id,
        serverUrl: worker.baseUrl,
      });
      const aliceSeesRejoined = await waitForRoomCondition(alice, aliceRoom.roomId, (s) =>
        s.projected.members.some(
          (m) =>
            m.memberId === bobRejoined.localMemberId &&
            m.leftAtMs === null &&
            m.tracker?.challengeStarted === true,
        ),
      );
      expect(aliceSeesRejoined.projected.appliedServerSeq).toBeGreaterThan(
        bobSeesRule.projected.appliedServerSeq,
      );

      // Alice starts Run #2; Bob clicking with a stale expectedActiveRunNumber (1) MUST be rejected.
      await alice.startSyncRun({
        roomId: aliceRoom.roomId,
        expectedActiveRunNumber: 1,
        boundAttemptId: null,
      });
      await waitForRoomCondition(bob, bobRejoined.roomId, (s) => s.activeRunNumber === 2);
      await expect(
        bob.startSyncRun({
          roomId: bobRejoined.roomId,
          expectedActiveRunNumber: 1,
          boundAttemptId: null,
        }),
      ).rejects.toThrow(/already #2/i);

      // Appending a correction to Run #1's bound attempt after Run #2 starts must still wake the outbox and sync.
      await alice.appendPlayerCorrection(aliceCh.attempt.id, {
        type: "player_correction",
        action: "set_challenge_started",
        started: false,
      });
      const bobSeesRun1Correction = await waitForRoomCondition(
        bob,
        bobRejoined.roomId,
        (s) => s.projected.appliedServerSeq > aliceSeesRejoined.projected.appliedServerSeq + 1,
      );
      expect(bobSeesRun1Correction.activeRunNumber).toBe(2);
    } finally {
      await Promise.all([alice.dispose(), bob.dispose()]);
      await worker.stop();
      await rm(rootDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }, 45_000);
});
