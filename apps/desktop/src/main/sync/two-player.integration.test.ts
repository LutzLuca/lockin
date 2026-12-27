import { createHash } from "node:crypto";
import { mkdtemp, rename, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  DEFAULT_RANDOMIZER_SETTINGS,
  DEFAULT_RUN_RULES,
  EMPTY_SESSION_CAPABILITIES,
  MEMORY_PROFILE_META,
  decodeEffectivePresetSettings,
  decodeRnqsFromBase64,
  formatRomEntryLabel,
  type LiveSessionStatus,
  type MemoryProfileId,
  type RandomizerSettings,
  type SoulLinkRoomSnapshot,
} from "@lockin/domain";
import { Effect } from "effect";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  removeDirWithRetries,
  startLocalWrangler,
  type StartedWranglerWorker,
} from "../../../../sync-worker/src/wrangler-test-helper.ts";
import { createIdleSessionStatus, type BizHawkLaunchOptions } from "../bizhawk.ts";
import { makeFakeGbaRom, makeFakeNdsRom } from "../rom-test-fixtures.ts";
import { SafeRamError } from "../safe-ram.ts";
import { LockinService, type BizHawkSessionLike } from "../service.ts";

// Both players should report the same Java availability regardless of the host.
vi.mock(import("../randomizer.ts"), async (importOriginal) => ({
  ...(await importOriginal()),
  detectJavaVersion: () => Effect.succeed("openjdk 21"),
}));

function makeRom(id: MemoryProfileId) {
  const { gameCode, system } = MEMORY_PROFILE_META[id];
  return system === "nds"
    ? makeFakeNdsRom("POKEMON PL", gameCode)
    : makeFakeGbaRom(gameCode === "BPGD" ? "POKEMON LEAF" : "POKEMON FIRE", gameCode);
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

async function waitForSessionAttempt(
  svc: LockinService,
  expectedAttemptId: string,
  timeoutMs = 15_000,
): Promise<LiveSessionStatus> {
  const initial = svc.getSessionStatus();
  if (initial.state === "connected" && initial.attemptId === expectedAttemptId) {
    return initial;
  }
  return new Promise((resolveStatus, rejectStatus) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      unsub();
      rejectStatus(
        new Error(
          `Timed out waiting for session on attempt ${expectedAttemptId}; last=${JSON.stringify(svc.getSessionStatus())}`,
        ),
      );
    }, timeoutMs);
    const unsub = svc.subscribeSession((status) => {
      if (settled) return;
      if (status.state === "connected" && status.attemptId === expectedAttemptId) {
        settled = true;
        clearTimeout(timer);
        unsub();
        resolveStatus(status);
      }
    });
  });
}

interface DeferredGate {
  readonly promise: Promise<void>;
  readonly release: () => void;
}

function createGate(): DeferredGate {
  let releaseFn: (() => void) | null = null;
  const promise = new Promise<void>((res) => {
    releaseFn = res;
  });
  return {
    promise,
    release: () => {
      releaseFn?.();
    },
  };
}

describe("Two-player desktop LockinService sync integration", () => {
  describe("with shared local sync worker", () => {
    let sharedWorkerDir = "";
    let sharedWorker: StartedWranglerWorker | null = null;

    function requireSharedWorker(): StartedWranglerWorker {
      if (!sharedWorker) {
        throw new Error("Shared local sync worker was not initialized");
      }
      return sharedWorker;
    }

    beforeAll(async () => {
      sharedWorkerDir = await mkdtemp(join(tmpdir(), "lockin-2p-shared-worker-"));
      sharedWorker = await startLocalWrangler(join(sharedWorkerDir, "wrangler-state"));
    }, 45_000);

    afterAll(async () => {
      await sharedWorker?.stop();
      sharedWorker = null;
      if (sharedWorkerDir !== "") {
        await removeDirWithRetries(sharedWorkerDir);
      }
    }, 20_000);

    it.each([
      ["cpud_rev0", "cpue_rev0"],
      ["cpue_rev0", "cpue_rev0"],
      ["bpre_rev0", "bprd_rev0"],
      ["bpgd_rev0", "bpre_rev0"],
    ] as const)("%s and %s sync lobbies and runs", runMixedLobby, 45_000);

    async function runMixedLobby(host: MemoryProfileId, guest: MemoryProfileId) {
      const worker = requireSharedWorker();
      const rootDir = await mkdtemp(join(tmpdir(), "lockin-2p-e2e-"));
      const aliceDir = join(rootDir, "alice");
      const bobDir = join(rootDir, "bob");
      const extension = MEMORY_PROFILE_META[host].system;
      const fakeRomPath = join(rootDir, `alice.${extension}`);
      const bobRomPath = join(rootDir, `bob.${extension}`);
      const bobMovedRomPath = join(rootDir, `bob-moved.${extension}`);
      const fakeBizhawkPath = join(rootDir, "EmuHawk.exe");
      await writeFile(fakeRomPath, makeRom(host));
      // The same CPUE build can have two different whole-ROM hashes.
      const alternateDump = host === guest;
      const guestBytes = makeRom(guest);
      if (alternateDump) guestBytes[0x1ff] = 1;
      await writeFile(bobRomPath, guestBytes);
      await writeFile(fakeBizhawkPath, "dummy-emu");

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
        const otherRomPath = join(rootDir, `additional.${extension}`);
        await writeFile(otherRomPath, makeRom(alternateDump ? "cpud_rev0" : guest));
        const otherRom = await alice.addRomToLibrary(otherRomPath);
        const aliceRom = await alice.addRomToLibrary(fakeRomPath);

        // 1. Alice creates a blank Soul Link lobby (no challenge exists yet); Bob joins.
        const aliceRoom = await alice.createSyncRoom({
          roomName: "Mixed Duo",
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

        // 2. Alice selects her ROM in lobby setup -> Alice is ready, Bob is missing_rom.
        await alice.updateRoomSetup({
          roomId: aliceRoom.roomId,
          expectedSetupRevision: 0,
          gameId: aliceRom.gameId,
          gameLabel: formatRomEntryLabel(aliceRom),
          preferredRomSha256: aliceRom.sha256,
        });

        const lobby = await waitForRoomCondition(
          alice,
          aliceRoom.roomId,
          (s) =>
            s.setup.setupRevision === 1 &&
            s.projected.members.find((m) => m.isLocal)?.lobbyState?.readiness === "ready" &&
            s.projected.members.find((m) => !m.isLocal)?.lobbyState?.readiness === "missing_rom",
        );
        const advertised = lobby.projected.members.find((m) => m.isLocal)?.lobbyState
          ?.availableGames;
        expect(advertised?.map((game) => game.sha256).toSorted()).toEqual(
          [aliceRom.sha256, otherRom.sha256].toSorted(),
        );

        // Promote fails while Bob is missing the ROM.
        await expect(
          alice.promoteSyncRoom({ roomId: aliceRoom.roomId, expectedSetupRevision: 1 }),
        ).rejects.toThrow(/ready/i);

        // 3. Bob can join with a different hash, even if a different language sorts first.
        if (alternateDump) await bob.addRomToLibrary(otherRomPath);
        const bobRom = await bob.addRomToLibrary(bobRomPath);
        expect(aliceRom.memoryProfile).toBe(host);
        expect(bobRom.memoryProfile).toBe(guest);
        expect(bobRom.sha256).not.toBe(aliceRom.sha256);
        await waitForRoomCondition(alice, aliceRoom.roomId, (s) => {
          const guestLobby = s.projected.members.find((m) => !m.isLocal)?.lobbyState;
          return (
            guestLobby?.readiness === "ready" &&
            guestLobby.matchedRomLabel === formatRomEntryLabel(bobRom) &&
            guestLobby.readySetupRevision === 1
          );
        });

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

        expect((await alice.listChallenges())[0]?.baseRomSha256).toBe(aliceRom.sha256);
        expect((await bob.listChallenges())[0]?.baseRomSha256).toBe(bobRom.sha256);
        const aliceAttempt1Id = aliceActive.projected.members.find(
          (m) => m.isLocal,
        )?.boundAttemptId;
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
            s.projected.members.find((m) => m.displayName === "Alice")?.tracker
              ?.challengeStarted === true,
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
        await removeDirWithRetries(rootDir);
      }
    }

    it("saves & closes the active Soul Link emulator and auto-launches the next run on unanimous vote without disrupting unrelated sessions", async () => {
      const worker = requireSharedWorker();
      const rootDir = await mkdtemp(join(tmpdir(), "lockin-sync-autoswitch-"));
      const aliceDir = join(rootDir, "alice");
      const bobDir = join(rootDir, "bob");
      const fakeBizhawk = join(rootDir, "EmuHawk.exe");
      const romPath = join(rootDir, "platinum-de.nds");

      await writeFile(fakeBizhawk, "fake-bizhawk", "utf8");
      await writeFile(romPath, makeRom("cpud_rev0"));

      interface RecordedSession {
        readonly attemptId: string;
        readonly challengeId: string;
        readonly closeCalls: boolean[];
        readonly session: BizHawkSessionLike;
      }

      const createRecorder = () => {
        const sessions: RecordedSession[] = [];
        const factory = (options: BizHawkLaunchOptions): BizHawkSessionLike => {
          const closeCalls: boolean[] = [];
          let status: LiveSessionStatus = {
            ...createIdleSessionStatus(),
            state: "launching",
            challengeId: options.challengeId,
            attemptId: options.attemptId,
            backend: "bizhawk",
            memoryProfile: options.memoryProfile ?? null,
            capabilities: options.capabilities ?? EMPTY_SESSION_CAPABILITIES,
            lastCheckpointPath: options.restoreCheckpointPath,
          };
          const stub: BizHawkSessionLike = {
            get status() {
              return status;
            },
            start: async () => {
              options.onStatusChange(status);
              status = {
                ...status,
                state: "connected",
                connectedAtMs: Date.now(),
                lastHeartbeatMs: Date.now(),
              };
              options.onStatusChange(status);
            },
            saveCheckpoint: async () => join(options.attemptDir, "checkpoints", "cp.state"),
            loadCheckpoint: async () => ({ frame: 100, atMs: Date.now() }),
            setSteadyRepel: async () => status.steadyRepel,
            isCheckpointBusy: () => false,
            requestResync: () => undefined,
            readRegion: async () => {
              throw new SafeRamError("pre_write_rejected", "Not used in stub session");
            },
            writeRegion: async () => {
              throw new SafeRamError("pre_write_rejected", "Not used in stub session");
            },
            close: async (saveBeforeClose = false) => {
              closeCalls.push(saveBeforeClose);
              status = createIdleSessionStatus();
              options.onStatusChange(status);
            },
          };
          sessions.push({
            attemptId: options.attemptId,
            challengeId: options.challengeId,
            closeCalls,
            session: stub,
          });
          return stub;
        };
        return { sessions, factory };
      };

      const aliceRec = createRecorder();
      const bobRec = createRecorder();
      const alice = new LockinService(aliceDir, { createBizHawkSession: aliceRec.factory });
      const bob = new LockinService(bobDir, { createBizHawkSession: bobRec.factory });

      try {
        await Promise.all([alice.init(), bob.init()]);
        const baseSettings = await alice.getSettings();
        await Promise.all([
          alice.saveSettings({ ...baseSettings, bizhawkPath: fakeBizhawk }),
          bob.saveSettings({ ...baseSettings, bizhawkPath: fakeBizhawk }),
        ]);
        const [aliceRom] = await Promise.all([
          alice.addRomToLibrary(romPath),
          bob.addRomToLibrary(romPath),
        ]);

        const aliceRoom = await alice.createSyncRoom({
          roomName: "Auto Switch Link",
          displayName: "Alice",
          serverUrl: worker.baseUrl,
          rules: DEFAULT_RUN_RULES,
        });
        const bobRoom = await bob.joinSyncRoom({
          roomCode: aliceRoom.roomCode,
          displayName: "Bob",
          serverUrl: worker.baseUrl,
        });

        await alice.updateRoomSetup({
          roomId: aliceRoom.roomId,
          expectedSetupRevision: aliceRoom.setup.setupRevision,
          gameId: "platinum",
          gameLabel: "Pokémon Platin (DE)",
          preferredRomSha256: aliceRom.sha256,
        });

        const readyLobby = await waitForRoomCondition(
          alice,
          aliceRoom.roomId,
          (s) =>
            s.projected.members.length === 2 &&
            s.projected.members.every((m) => m.lobbyState?.readiness === "ready"),
        );
        await alice.promoteSyncRoom({
          roomId: aliceRoom.roomId,
          expectedSetupRevision: readyLobby.setup.setupRevision,
        });

        const [aliceRun1, bobRun1] = await Promise.all([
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
        const aliceRun1AttemptId = aliceRun1.projected.members.find(
          (m) => m.isLocal,
        )?.boundAttemptId;
        const bobRun1AttemptId = bobRun1.projected.members.find((m) => m.isLocal)?.boundAttemptId;
        expect(aliceRun1AttemptId).toBeTruthy();
        expect(bobRun1AttemptId).toBeTruthy();
        if (!aliceRun1AttemptId || !bobRun1AttemptId) throw new Error("Missing Run #1 bindings");

        // Promoting lobby to Run #1 must NOT auto-launch BizHawk before players click Play.
        expect(aliceRec.sessions).toHaveLength(0);
        expect(bobRec.sessions).toHaveLength(0);

        // Both players launch Run #1.
        await Promise.all([
          alice.launchAttempt(aliceRun1AttemptId),
          bob.launchAttempt(bobRun1AttemptId),
        ]);
        expect(aliceRec.sessions).toHaveLength(1);
        expect(bobRec.sessions).toHaveLength(1);

        // Single vote does NOT close or switch either player's emulator.
        await alice.voteNextRun({
          roomId: aliceRoom.roomId,
          expectedActiveRunNumber: 1,
          ready: true,
        });
        await waitForRoomCondition(bob, bobRoom.roomId, (s) =>
          s.nextRunVotes.includes(aliceRoom.localMemberId),
        );
        expect(aliceRec.sessions[0]?.closeCalls).toEqual([]);
        expect(bobRec.sessions[0]?.closeCalls).toEqual([]);

        // Unanimous vote advances to Run #2 -> both players save & close Run #1 and auto-launch Run #2.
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
                  m.boundAttemptId !== aliceRun1AttemptId &&
                  m.boundAttemptId !== bobRun1AttemptId,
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
                  m.boundAttemptId !== aliceRun1AttemptId &&
                  m.boundAttemptId !== bobRun1AttemptId,
              ),
          ),
        ]);
        const aliceRun2AttemptId = aliceRun2.projected.members.find(
          (m) => m.isLocal,
        )?.boundAttemptId;
        const bobRun2AttemptId = bobRun2.projected.members.find((m) => m.isLocal)?.boundAttemptId;
        if (!aliceRun2AttemptId || !bobRun2AttemptId) throw new Error("Missing Run #2 bindings");

        await Promise.all([
          waitForSessionAttempt(alice, aliceRun2AttemptId),
          waitForSessionAttempt(bob, bobRun2AttemptId),
        ]);

        expect(aliceRec.sessions[0]?.closeCalls).toEqual([true]);
        expect(bobRec.sessions[0]?.closeCalls).toEqual([true]);
        expect(aliceRec.sessions[1]?.attemptId).toBe(aliceRun2AttemptId);
        expect(bobRec.sessions[1]?.attemptId).toBe(bobRun2AttemptId);

        // Bob closes his Soul Link session and starts an unrelated solo challenge.
        await bob.closeSession(false);
        const solo = await bob.createChallenge({
          name: "Bob Solo",
          mode: "solo",
          romPath,
          presetPath: null,
          randomizeFirstAttempt: false,
          rules: DEFAULT_RUN_RULES,
        });
        await bob.launchAttempt(solo.attempt.id);
        const bobSoloSession = bobRec.sessions.at(-1);
        expect(bobSoloSession?.attemptId).toBe(solo.attempt.id);

        // Advancing to Run #3 auto-switches Alice (on Run #2), but leaves Bob's solo session untouched.
        await alice.voteNextRun({
          roomId: aliceRoom.roomId,
          expectedActiveRunNumber: 2,
          ready: true,
        });
        await bob.voteNextRun({
          roomId: bobRoom.roomId,
          expectedActiveRunNumber: 2,
          ready: true,
        });

        const [aliceRun3] = await Promise.all([
          waitForRoomCondition(
            alice,
            aliceRoom.roomId,
            (s) =>
              s.activeRunNumber === 3 &&
              s.projected.members.every(
                (m) =>
                  m.boundAttemptId !== null &&
                  m.boundAttemptId !== aliceRun2AttemptId &&
                  m.boundAttemptId !== bobRun2AttemptId,
              ),
          ),
          waitForRoomCondition(
            bob,
            bobRoom.roomId,
            (s) =>
              s.activeRunNumber === 3 &&
              s.projected.members.every(
                (m) =>
                  m.boundAttemptId !== null &&
                  m.boundAttemptId !== aliceRun2AttemptId &&
                  m.boundAttemptId !== bobRun2AttemptId,
              ),
          ),
        ]);
        const aliceRun3AttemptId = aliceRun3.projected.members.find(
          (m) => m.isLocal,
        )?.boundAttemptId;
        if (!aliceRun3AttemptId) throw new Error("Missing Run #3 binding for Alice");

        await waitForSessionAttempt(alice, aliceRun3AttemptId);
        expect(aliceRec.sessions[1]?.closeCalls).toEqual([true]);
        expect(aliceRec.sessions[2]?.attemptId).toBe(aliceRun3AttemptId);

        // Bob's solo emulator was NOT closed or replaced.
        expect(bobSoloSession?.closeCalls).toEqual([]);
        expect(bob.getSessionStatus().attemptId).toBe(solo.attempt.id);
        expect(bobRec.sessions).toHaveLength(3);
      } finally {
        await Promise.all([alice.dispose(), bob.dispose()]);
        await removeDirWithRetries(rootDir);
      }
    }, 45_000);

    it("handles rapid double advances, manual close cancellation, disconnect deferral, and manual switch races", async () => {
      const worker = requireSharedWorker();
      const rootDir = await mkdtemp(join(tmpdir(), "lockin-sync-switch-races-"));
      const aliceDir = join(rootDir, "alice");
      const bobDir = join(rootDir, "bob");
      const fakeBizhawk = join(rootDir, "EmuHawk.exe");
      const romPath = join(rootDir, "platinum-de.nds");

      await writeFile(fakeBizhawk, "fake-bizhawk", "utf8");
      await writeFile(romPath, makeRom("cpud_rev0"));

      const openCloseGates: DeferredGate[] = [];
      const createTrackedCloseGate = (): DeferredGate => {
        const gate = createGate();
        openCloseGates.push(gate);
        return gate;
      };

      interface ControllableSession {
        readonly attemptId: string;
        readonly closeCalls: boolean[];
        closeGate: DeferredGate | null;
        closeStarted: DeferredGate;
        setConnectionState: (state: "connected" | "disconnected") => void;
      }

      const createControllableRecorder = () => {
        const sessions: ControllableSession[] = [];
        const factory = (options: BizHawkLaunchOptions): BizHawkSessionLike => {
          const closeCalls: boolean[] = [];
          const closeStarted = createGate();
          let status: LiveSessionStatus = {
            ...createIdleSessionStatus(),
            state: "launching",
            challengeId: options.challengeId,
            attemptId: options.attemptId,
            backend: "bizhawk",
            memoryProfile: options.memoryProfile ?? null,
            capabilities: options.capabilities ?? EMPTY_SESSION_CAPABILITIES,
            lastCheckpointPath: options.restoreCheckpointPath,
          };
          const record: ControllableSession = {
            attemptId: options.attemptId,
            closeCalls,
            closeGate: null,
            closeStarted,
            setConnectionState: (nextState) => {
              status = {
                ...status,
                state: nextState,
                connectedAtMs: nextState === "connected" ? Date.now() : status.connectedAtMs,
                lastHeartbeatMs: nextState === "connected" ? Date.now() : status.lastHeartbeatMs,
              };
              options.onStatusChange(status);
            },
          };
          const stub: BizHawkSessionLike = {
            get status() {
              return status;
            },
            start: async () => {
              options.onStatusChange(status);
              status = {
                ...status,
                state: "connected",
                connectedAtMs: Date.now(),
                lastHeartbeatMs: Date.now(),
              };
              options.onStatusChange(status);
            },
            saveCheckpoint: async () => join(options.attemptDir, "checkpoints", "cp.state"),
            loadCheckpoint: async () => ({ frame: 100, atMs: Date.now() }),
            setSteadyRepel: async () => status.steadyRepel,
            isCheckpointBusy: () => false,
            requestResync: () => undefined,
            readRegion: async () => {
              throw new SafeRamError("pre_write_rejected", "Not used in controllable stub");
            },
            writeRegion: async () => {
              throw new SafeRamError("pre_write_rejected", "Not used in controllable stub");
            },
            close: async (saveBeforeClose = false) => {
              closeCalls.push(saveBeforeClose);
              closeStarted.release();
              if (record.closeGate) {
                await record.closeGate.promise;
              }
              status = createIdleSessionStatus();
              options.onStatusChange(status);
            },
          };
          sessions.push(record);
          return stub;
        };
        return { sessions, factory };
      };

      const aliceRec = createControllableRecorder();
      const bobRec = createControllableRecorder();
      const alice = new LockinService(aliceDir, { createBizHawkSession: aliceRec.factory });
      const bob = new LockinService(bobDir, { createBizHawkSession: bobRec.factory });

      try {
        await Promise.all([alice.init(), bob.init()]);
        const baseSettings = await alice.getSettings();
        await Promise.all([
          alice.saveSettings({ ...baseSettings, bizhawkPath: fakeBizhawk }),
          bob.saveSettings({ ...baseSettings, bizhawkPath: fakeBizhawk }),
        ]);
        const [aliceRom] = await Promise.all([
          alice.addRomToLibrary(romPath),
          bob.addRomToLibrary(romPath),
        ]);

        const aliceRoom = await alice.createSyncRoom({
          roomName: "Switch Race Link",
          displayName: "Alice",
          serverUrl: worker.baseUrl,
          rules: DEFAULT_RUN_RULES,
        });
        const bobRoom = await bob.joinSyncRoom({
          roomCode: aliceRoom.roomCode,
          displayName: "Bob",
          serverUrl: worker.baseUrl,
        });
        await alice.updateRoomSetup({
          roomId: aliceRoom.roomId,
          expectedSetupRevision: aliceRoom.setup.setupRevision,
          gameId: "platinum",
          gameLabel: "Pokémon Platin (DE)",
          preferredRomSha256: aliceRom.sha256,
        });
        const readyLobby = await waitForRoomCondition(
          alice,
          aliceRoom.roomId,
          (s) =>
            s.projected.members.length === 2 &&
            s.projected.members.every((m) => m.lobbyState?.readiness === "ready"),
        );
        await alice.promoteSyncRoom({
          roomId: aliceRoom.roomId,
          expectedSetupRevision: readyLobby.setup.setupRevision,
        });

        const [aliceRun1, bobRun1] = await Promise.all([
          waitForRoomCondition(
            alice,
            aliceRoom.roomId,
            (s) =>
              s.activeRunNumber === 1 &&
              s.projected.members.every((m) => m.boundAttemptId !== null),
          ),
          waitForRoomCondition(
            bob,
            bobRoom.roomId,
            (s) =>
              s.activeRunNumber === 1 &&
              s.projected.members.every((m) => m.boundAttemptId !== null),
          ),
        ]);
        const aliceRun1Id = aliceRun1.projected.members.find((m) => m.isLocal)?.boundAttemptId;
        const bobRun1Id = bobRun1.projected.members.find((m) => m.isLocal)?.boundAttemptId;
        if (!aliceRun1Id || !bobRun1Id) throw new Error("Missing Run #1 bindings");

        await Promise.all([alice.launchAttempt(aliceRun1Id), bob.launchAttempt(bobRun1Id)]);
        const aliceSession1 = aliceRec.sessions[0];
        const bobSession1 = bobRec.sessions[0];
        if (!aliceSession1 || !bobSession1) throw new Error("Missing initial sessions");

        // 1. Rapid double advance (#1 -> #2 -> #3) while Alice's #1 close is held open,
        //    AND Bob cancels his pending auto-switch with an explicit manual closeSession(true).
        const aliceCloseGate = createTrackedCloseGate();
        const bobCloseGate = createTrackedCloseGate();
        aliceSession1.closeGate = aliceCloseGate;
        bobSession1.closeGate = bobCloseGate;

        await alice.voteNextRun({
          roomId: aliceRoom.roomId,
          expectedActiveRunNumber: 1,
          ready: true,
        });
        await bob.voteNextRun({ roomId: bobRoom.roomId, expectedActiveRunNumber: 1, ready: true });

        // Wait until both emulators enter save-and-close for #2.
        await Promise.all([aliceSession1.closeStarted.promise, bobSession1.closeStarted.promise]);

        // Bob explicitly clicks Save & Close while his auto-switch close is in flight -> cancels reopening!
        const bobManualClose = bob.closeSession(true);

        // Meanwhile, both players advance again from #2 to #3 BEFORE Alice's #1 close finishes!
        await alice.voteNextRun({
          roomId: aliceRoom.roomId,
          expectedActiveRunNumber: 2,
          ready: true,
        });
        await bob.voteNextRun({ roomId: bobRoom.roomId, expectedActiveRunNumber: 2, ready: true });

        const [aliceRun3, bobRun3] = await Promise.all([
          waitForRoomCondition(
            alice,
            aliceRoom.roomId,
            (s) =>
              s.activeRunNumber === 3 &&
              s.projected.members.every(
                (m) => m.boundAttemptId !== null && m.boundAttemptId !== aliceRun1Id,
              ),
          ),
          waitForRoomCondition(
            bob,
            bobRoom.roomId,
            (s) =>
              s.activeRunNumber === 3 &&
              s.projected.members.every(
                (m) => m.boundAttemptId !== null && m.boundAttemptId !== bobRun1Id,
              ),
          ),
        ]);
        const aliceRun3Id = aliceRun3.projected.members.find((m) => m.isLocal)?.boundAttemptId;
        const bobRun3Id = bobRun3.projected.members.find((m) => m.isLocal)?.boundAttemptId;
        if (!aliceRun3Id || !bobRun3Id) throw new Error("Missing Run #3 bindings");

        // Release both close gates.
        aliceCloseGate.release();
        bobCloseGate.release();
        await bobManualClose;

        // Alice lands directly on Run #3 (not left closed, and never launches stale Run #2!).
        await waitForSessionAttempt(alice, aliceRun3Id);
        expect(aliceRec.sessions.map((s) => s.attemptId)).toEqual([aliceRun1Id, aliceRun3Id]);
        expect(aliceSession1.closeCalls).toEqual([true]);

        // Bob stays closed because his explicit manual close cancelled the pending switch.
        expect(bob.getSessionStatus().state).toBe("idle");
        expect(bobRec.sessions).toHaveLength(1);
        expect(bobSession1.closeCalls).toEqual([true]);

        // 2. Disconnect deferral: Alice disconnects while room advances #3 -> #4.
        //    Auto-switch defers until Alice reconnects, then cleanly saves & launches #4.
        const aliceSession3 = aliceRec.sessions[1];
        if (!aliceSession3) throw new Error("Missing Alice Run #3 session");
        aliceSession3.setConnectionState("disconnected");

        await alice.voteNextRun({
          roomId: aliceRoom.roomId,
          expectedActiveRunNumber: 3,
          ready: true,
        });
        await bob.voteNextRun({ roomId: bobRoom.roomId, expectedActiveRunNumber: 3, ready: true });

        const aliceRun4 = await waitForRoomCondition(
          alice,
          aliceRoom.roomId,
          (s) =>
            s.activeRunNumber === 4 &&
            s.projected.members.every(
              (m) => m.boundAttemptId !== null && m.boundAttemptId !== aliceRun3Id,
            ),
        );
        const aliceRun4Id = aliceRun4.projected.members.find((m) => m.isLocal)?.boundAttemptId;
        if (!aliceRun4Id) throw new Error("Missing Run #4 binding for Alice");

        // Drain Alice's serialized room-run switch queue deterministically: any queued auto-switch
        // from Run #4 runs ahead of this call, and rejecting on disconnected preserves the deferral.
        await expect(alice.switchToActiveRoomRun(aliceRoom.roomId)).rejects.toThrow(
          /disconnected/i,
        );
        expect(aliceSession3.closeCalls).toEqual([]);
        expect(alice.getSessionStatus().attemptId).toBe(aliceRun3Id);

        // Reconnecting resumes the deferred switch cleanly.
        aliceSession3.setConnectionState("connected");
        await waitForSessionAttempt(alice, aliceRun4Id);
        expect(aliceSession3.closeCalls).toEqual([true]);

        // 3. Manual switch race: Bob opens archived Run #1 while room is on #4,
        //    clicks Switch to Active Run, and room advances #4 -> #5 during Bob's save-and-close.
        //    Bob must land on Run #5, NOT stale Run #4!
        await bob.launchAttempt(bobRun1Id);
        const bobArchivedSession = bobRec.sessions.at(-1);
        if (!bobArchivedSession) throw new Error("Missing Bob archived session");
        const bobSwitchCloseGate = createTrackedCloseGate();
        bobArchivedSession.closeGate = bobSwitchCloseGate;

        const bobSwitchPromise = bob.switchToActiveRoomRun(bobRoom.roomId);
        await bobArchivedSession.closeStarted.promise;

        await alice.voteNextRun({
          roomId: aliceRoom.roomId,
          expectedActiveRunNumber: 4,
          ready: true,
        });
        await bob.voteNextRun({ roomId: bobRoom.roomId, expectedActiveRunNumber: 4, ready: true });

        const bobRun5 = await waitForRoomCondition(
          bob,
          bobRoom.roomId,
          (s) =>
            s.activeRunNumber === 5 &&
            s.projected.members.every(
              (m) =>
                m.boundAttemptId !== null &&
                m.boundAttemptId !== bobRun1Id &&
                m.boundAttemptId !== bobRun3Id,
            ),
        );
        const bobRun5Id = bobRun5.projected.members.find((m) => m.isLocal)?.boundAttemptId;
        if (!bobRun5Id) throw new Error("Missing Run #5 binding for Bob");

        bobSwitchCloseGate.release();
        await bobSwitchPromise;
        await waitForSessionAttempt(bob, bobRun5Id);
        expect(bobRec.sessions.at(-1)?.attemptId).toBe(bobRun5Id);
      } finally {
        for (const gate of openCloseGates) {
          gate.release();
        }
        await Promise.all([alice.dispose(), bob.dispose()]);
        await removeDirWithRetries(rootDir);
      }
    }, 45_000);

    it("syncs structured randomizerSettings with verified SHA-256, rejects stale revisions, and clears cleanly", async () => {
      const worker = requireSharedWorker();
      const rootDir = await mkdtemp(join(tmpdir(), "lockin-2p-rando-"));
      const aliceDir = join(rootDir, "alice");
      const bobDir = join(rootDir, "bob");
      const alice = new LockinService(aliceDir);
      const bob = new LockinService(bobDir);

      try {
        await Promise.all([alice.init(), bob.init()]);
        const bizhawkStub = join(rootDir, "EmuHawk.exe");
        const jarStub = join(rootDir, "PokeRandoZX.jar");
        await writeFile(bizhawkStub, "stub");
        await writeFile(jarStub, "stub");

        const applyTools = async (svc: LockinService) => {
          const cur = await svc.getSettings();
          await svc.saveSettings({
            ...cur,
            bizhawkPath: bizhawkStub,
            randomizerJarPath: jarStub,
            syncServerUrl: worker.baseUrl,
          });
        };
        await Promise.all([applyTools(alice), applyTools(bob)]);

        const platRomBytes = makeRom("cpud_rev0");
        const aliceRomPath = join(rootDir, "alice-plat.nds");
        const bobRomPath = join(rootDir, "bob-plat.nds");
        await writeFile(aliceRomPath, platRomBytes);
        await writeFile(bobRomPath, platRomBytes);
        const [aliceRom] = await Promise.all([
          alice.addRomToLibrary(aliceRomPath),
          bob.addRomToLibrary(bobRomPath),
        ]);

        const aliceRoom = await alice.createSyncRoom({
          roomName: "Rando Lobby",
          displayName: "Alice",
          serverUrl: worker.baseUrl,
        });
        const bobRoom = await bob.joinSyncRoom({
          roomCode: aliceRoom.roomCode,
          displayName: "Bob",
          serverUrl: worker.baseUrl,
        });
        await waitForRoomCondition(
          bob,
          bobRoom.roomId,
          (s) => s.connectionState === "connected" && s.projected.members.length === 2,
        );

        // Select game (rev 0 -> 1).
        await alice.updateRoomSetup({
          roomId: aliceRoom.roomId,
          expectedSetupRevision: 0,
          gameId: aliceRom.gameId,
          gameLabel: "Pokémon Platinum (DE)",
          preferredRomSha256: aliceRom.sha256,
        });

        const structured: RandomizerSettings = {
          ...DEFAULT_RANDOMIZER_SETTINGS,
          wildPokemonMod: "area_mapping",
          wildPokemonRestrictionMod: "similar_strength",
          trainersMod: "type_themed_elite4_gyms",
          trainersLevelModified: true,
          trainersLevelModifier: 15,
          tmsMod: "random",
          tmsHmsCompatibilityMod: "vanilla_by_move",
          fullHMCompat: true,
        };

        // Apply structured randomizerSettings with Lockin post-options (rev 1 -> 2).
        await alice.updateRoomSetup({
          roomId: aliceRoom.roomId,
          expectedSetupRevision: 1,
          randomizerSettings: structured,
          randomizerPresetName: "Platinum Hardcore!!",
        });

        const bobWithPreset = await waitForRoomCondition(
          bob,
          bobRoom.roomId,
          (s) => s.setup.setupRevision === 2 && s.setup.preset !== null,
        );
        const receivedPreset = bobWithPreset.setup.preset;
        expect(receivedPreset?.fileName).toBe("Platinum-Hardcore.rnqs");
        const rawBytes = Buffer.from(receivedPreset?.bytesBase64 ?? "", "base64");
        expect(createHash("sha256").update(rawBytes).digest("hex")).toBe(receivedPreset?.sha256);
        // Underlying .rnqs encodes ZX "unchanged", while effective settings reconstruct "vanilla_by_move".
        expect(
          decodeRnqsFromBase64(receivedPreset?.bytesBase64 ?? "").settings.tmsHmsCompatibilityMod,
        ).toBe("unchanged");
        expect(receivedPreset?.postOptions).toEqual({ tmCompatByVanillaLearnset: true });
        if (receivedPreset) {
          expect(decodeEffectivePresetSettings(receivedPreset).settings).toEqual(structured);
        }

        // Metadata-only toggle off (identical .rnqs bytes, postOptions removed, rev 2 -> 3).
        const withoutPostOpt: RandomizerSettings = {
          ...structured,
          tmsHmsCompatibilityMod: "unchanged",
        };
        await alice.updateRoomSetup({
          roomId: aliceRoom.roomId,
          expectedSetupRevision: 2,
          randomizerSettings: withoutPostOpt,
          randomizerPresetName: "Platinum Hardcore!!",
        });
        const bobToggledOff = await waitForRoomCondition(
          bob,
          bobRoom.roomId,
          (s) => s.setup.setupRevision === 3 && s.setup.preset?.postOptions === undefined,
        );
        expect(bobToggledOff.setup.preset?.bytesBase64).toBe(receivedPreset?.bytesBase64);
        if (bobToggledOff.setup.preset) {
          expect(
            decodeEffectivePresetSettings(bobToggledOff.setup.preset).settings
              .tmsHmsCompatibilityMod,
          ).toBe("unchanged");
        }

        // Stale expectedSetupRevision is rejected by the Durable Object.
        await expect(
          alice.updateRoomSetup({
            roomId: aliceRoom.roomId,
            expectedSetupRevision: 1,
            randomizerSettings: null,
          }),
        ).rejects.toThrow();

        // Clear preset with current revision (rev 3 -> 4).
        await alice.updateRoomSetup({
          roomId: aliceRoom.roomId,
          expectedSetupRevision: 3,
          randomizerSettings: null,
        });

        await waitForRoomCondition(
          bob,
          bobRoom.roomId,
          (s) => s.setup.setupRevision === 4 && s.setup.preset === null,
        );
      } finally {
        await Promise.all([alice.dispose(), bob.dispose()]);
        await removeDirWithRetries(rootDir);
      }
    }, 45_000);
  });

  describe("with restartable local sync worker", () => {
    it("syncs timeline_rewound across Soul Link peers and replays rewound state durably after sync-worker restart", async () => {
      const rootDir = await mkdtemp(join(tmpdir(), "lockin-2p-rewind-"));
      const persistDir = join(rootDir, "wrangler-state");
      const aliceDir = join(rootDir, "alice");
      const bobDir = join(rootDir, "bob");
      const fakeRomPath = join(rootDir, "platinum-de.nds");
      const fakeBizhawkPath = join(rootDir, "EmuHawk.exe");
      await writeFile(fakeRomPath, makeRom("cpud_rev0"));
      await writeFile(fakeBizhawkPath, "dummy-emu");

      let worker = await startLocalWrangler(persistDir);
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

        // Restore an older checkpoint anchored at seq 1 -> appends timeline_rewound(targetSeq=1).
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

        // Bob receives timeline_rewound in real time: Alice's Route 201 failure disappears while challengeStarted remains true.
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
            yield* sql`DELETE FROM sync_room_log WHERE roomId = ${bobRoom.roomId}`;
            yield* sql`UPDATE sync_rooms SET appliedServerSeq = 0 WHERE id = ${bobRoom.roomId}`;
          }).pipe(effectMod.Effect.provide(bobCacheLayer)),
        );

        worker = await startLocalWrangler(persistDir, workerPort);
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
        await removeDirWithRetries(rootDir);
      }
    }, 45_000);
  });
});
