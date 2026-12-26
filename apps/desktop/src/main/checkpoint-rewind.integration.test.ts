import { mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SqliteClient } from "@effect/sql-sqlite-node";
import {
  DEFAULT_RUN_RULES,
  DEFAULT_SYNC_SERVER_URL,
  EMPTY_SESSION_CAPABILITIES,
  type CheckpointKind,
  type LiveSessionStatus,
  type SteadyRepelStatus,
} from "@lockin/domain";
import { Effect, Layer } from "effect";
import { describe, expect, it, vi } from "vitest";
import {
  createIdleSessionStatus,
  type BizHawkFrlgRamSnapshot,
  type BizHawkLaunchOptions,
  type CheckpointSaveOptions,
} from "./bizhawk.ts";
import { LockinDb } from "./db.ts";
import { encodeGen3String } from "./gen3/charmap.ts";
import {
  GEN3_PARTY_BUFFER_SIZE,
  GEN3_PARTY_MON_SIZE,
  GEN3_SUBSTRUCT_POSITIONS,
  gen3Checksum,
  gen3Crypt,
} from "./gen3/decoder.ts";
import { SafeRamError, type SafeRamRegionReadResult } from "./safe-ram.ts";
import { LockinService, type BizHawkSessionLike } from "./service.ts";

// Service startup probes Java for the Soul Link lobby, even for solo attempts.
vi.mock(import("./randomizer.ts"), async (importOriginal) => ({
  ...(await importOriginal()),
  detectJavaVersion: () => Effect.succeed(null),
}));

function makeFakeFireRedRom(): Buffer {
  const rom = Buffer.alloc(0xc0, 0);
  rom.write("POKEMON FIRE", 0xa0, "ascii");
  rom.write("BPRD", 0xac, "ascii");
  rom.write("01", 0xb0, "ascii");
  let sum = 0;
  for (let i = 0xa0; i <= 0xbc; i += 1) {
    sum += rom[i] ?? 0;
  }
  rom[0xbd] = -(sum + 0x19) & 0xff;
  return rom;
}

function buildGen3PartyMon(opts: {
  readonly pid: number;
  readonly otId?: number;
  readonly speciesId: number;
  readonly nickname: string;
  readonly level?: number;
  readonly hp?: number;
  readonly maxHp?: number;
}): Uint8Array {
  const raw = new Uint8Array(GEN3_PARTY_MON_SIZE);
  const view = new DataView(raw.buffer);
  const otId = opts.otId ?? 0x00010002;
  view.setUint32(0x00, opts.pid >>> 0, true);
  view.setUint32(0x04, otId >>> 0, true);
  raw.set(encodeGen3String(opts.nickname, 10), 0x08);
  raw[0x12] = 5;
  raw[0x13] = 0x02;
  raw.set(encodeGen3String("ROT", 7), 0x14);

  const blockG = new Uint8Array(12);
  new DataView(blockG.buffer).setUint16(0, opts.speciesId, true);
  new DataView(blockG.buffer).setUint32(4, 500, true);
  const blockA = new Uint8Array(12);
  new DataView(blockA.buffer).setUint16(0, 1, true);
  const blockE = new Uint8Array(12);
  const blockM = new Uint8Array(12);
  blockM[1] = 0x65;
  new DataView(blockM.buffer).setUint16(2, (4 << 7) | 5, true);

  const selector = (opts.pid >>> 0) % 24;
  const pos = GEN3_SUBSTRUCT_POSITIONS[selector] ?? [0, 1, 2, 3];
  const plain = new Uint8Array(48);
  plain.set(blockG, pos[0] * 12);
  plain.set(blockA, pos[1] * 12);
  plain.set(blockE, pos[2] * 12);
  plain.set(blockM, pos[3] * 12);

  view.setUint16(0x1c, gen3Checksum(plain), true);
  raw.set(gen3Crypt(plain, opts.pid, otId), 0x20);
  raw[0x54] = opts.level ?? 5;
  view.setUint16(0x56, opts.hp ?? 20, true);
  view.setUint16(0x58, opts.maxHp ?? 20, true);
  return raw;
}

function encodePartyBuffer(mons: readonly Uint8Array[]): string {
  const buf = new Uint8Array(GEN3_PARTY_BUFFER_SIZE);
  for (let i = 0; i < mons.length && i < 6; i += 1) {
    const mon = mons[i];
    if (mon) buf.set(mon, i * GEN3_PARTY_MON_SIZE);
  }
  return Buffer.from(buf).toString("base64");
}

function makeBprdSnapshot(opts: {
  readonly epoch: number;
  readonly seq: number;
  readonly frame: number;
  readonly reason?: "init" | "edge" | "heartbeat" | "restore";
  readonly badges?: number;
  readonly hasPokeballs?: boolean;
  readonly party?: readonly Uint8Array[];
  readonly battle?: BizHawkFrlgRamSnapshot["battle"];
}): BizHawkFrlgRamSnapshot {
  const party = opts.party ?? [];
  return {
    type: "ram_snapshot",
    profile: "bprd_rev0",
    epoch: opts.epoch,
    seq: opts.seq,
    frame: opts.frame,
    reason: opts.reason ?? "edge",
    saveValid: true,
    fieldActive: true,
    inOverworld: !opts.battle,
    trainer: {
      tid: 12345,
      sid: 54321,
      badges: opts.badges ?? 0,
      bossProgressMask: 0,
    },
    location: {
      mapGroup: 3,
      mapNum: 19,
      x: 5,
      y: 5,
    },
    hasPokeballs: opts.hasPokeballs ?? false,
    e4HealingItemCount: null,
    repelSteps: 0,
    partyCount: party.length,
    partyB64: encodePartyBuffer(party),
    battle: opts.battle ?? null,
  };
}

class FakeBizHawkSession implements BizHawkSessionLike {
  readonly options: BizHawkLaunchOptions;
  status: LiveSessionStatus;
  #frame = 100;
  #saveSeq = 0;
  postRestoreSnapshotOnNextLoad: BizHawkFrlgRamSnapshot | null = null;
  postSaveSnapshotDuringStat: BizHawkFrlgRamSnapshot | null = null;
  saveFinalizationGate: Promise<void> | null = null;
  onSaveFinalizationQueued: (() => void) | null = null;
  failNextLoadWithTimeout = false;
  loadedCheckpointPaths: string[] = [];

  constructor(options: BizHawkLaunchOptions) {
    this.options = options;
    this.status = {
      ...createIdleSessionStatus(),
      state: "launching",
      challengeId: options.challengeId,
      attemptId: options.attemptId,
      backend: "bizhawk",
      memoryProfile: options.memoryProfile ?? null,
      capabilities: options.capabilities ?? EMPTY_SESSION_CAPABILITIES,
      lastCheckpointPath: options.restoreCheckpointPath,
    };
  }

  async start(): Promise<void> {
    this.status = {
      ...this.status,
      state: "connected",
      frameCount: this.#frame,
      connectedAtMs: Date.now(),
      lastHeartbeatMs: Date.now(),
    };
    this.options.onStatusChange(this.status);
  }

  pushRamSnapshot(snapshot: BizHawkFrlgRamSnapshot): void {
    this.#frame = snapshot.frame;
    this.status = { ...this.status, frameCount: snapshot.frame, lastHeartbeatMs: Date.now() };
    this.options.onRamSnapshot?.(snapshot);
  }

  simulateAltF4(crashed = false): void {
    this.status = {
      ...createIdleSessionStatus(),
      state: crashed ? "error" : "idle",
      errorMessage: crashed ? "BizHawk exited unexpectedly (0xC0000005)." : null,
    };
    this.options.onStatusChange(this.status);
  }

  async saveCheckpoint(options?: CheckpointSaveOptions): Promise<string> {
    const kind = options?.kind ?? "manual";
    const reason = options?.reason ?? "manual";
    const label = options?.label ?? "Manual";
    const checkpointsDir = join(this.options.attemptDir, "checkpoints");
    await mkdir(checkpointsDir, { recursive: true });
    const seq = ++this.#saveSeq;
    const targetPath = join(checkpointsDir, `cp-${Date.now()}-${seq}.state`).replaceAll("\\", "/");
    await writeFile(targetPath, `fake-state-${seq}`, "utf8");

    // Synchronously capture eventSeq fence BEFORE any subsequent snapshots arrive (matching BizHawkSession).
    const eventSeqPromise = this.options.captureCheckpointEventSeq
      ? this.options.captureCheckpointEventSeq()
      : Promise.resolve(0);

    // Optionally simulate a frame+1 snapshot arriving right after checkpoint_saved while stat() is pending.
    if (this.postSaveSnapshotDuringStat) {
      const stray = this.postSaveSnapshotDuringStat;
      this.postSaveSnapshotDuringStat = null;
      this.pushRamSnapshot(stray);
    }

    const gate = this.saveFinalizationGate;
    this.saveFinalizationGate = null;
    const finalize = (async () => {
      if (gate) {
        await gate;
      }
      const eventSeq = await eventSeqPromise;
      const atMs = Date.now();
      await this.options.onCheckpointSaved({
        checkpointPath: targetPath,
        sizeBytes: 64,
        atMs,
        frame: this.#frame,
        kind,
        reason,
        label,
        eventSeq,
      });
      this.status = {
        ...this.status,
        lastCheckpointPath: targetPath,
        lastCheckpointAtMs: atMs,
        lastCheckpointKind: kind,
        lastCheckpointLabel: label,
      };
      this.options.onStatusChange(this.status);
    })();
    this.options.onCheckpointSaveQueued?.(finalize);
    const onQueued = this.onSaveFinalizationQueued;
    this.onSaveFinalizationQueued = null;
    onQueued?.();
    await finalize;
    return targetPath;
  }

  async loadCheckpoint(
    checkpointPath: string,
    metadata?: {
      readonly kind?: CheckpointKind | null;
      readonly label?: string | null;
      readonly createdAtMs?: number | null;
      readonly onLoadedSync?: () => void;
    },
  ): Promise<{ readonly frame: number; readonly atMs: number }> {
    this.loadedCheckpointPaths.push(checkpointPath);
    if (this.failNextLoadWithTimeout) {
      this.failNextLoadWithTimeout = false;
      this.status = {
        ...this.status,
        restoreFailed: true,
        errorMessage: "Checkpoint load timed out waiting for BizHawk.",
      };
      this.options.onStatusChange(this.status);
      throw new Error("Checkpoint load timed out waiting for BizHawk.");
    }
    const atMs = Date.now();
    this.status = {
      ...this.status,
      lastCheckpointPath: checkpointPath,
      lastCheckpointAtMs: metadata?.createdAtMs ?? atMs,
      lastCheckpointKind: metadata?.kind ?? null,
      lastCheckpointLabel: metadata?.label ?? null,
    };
    this.options.onStatusChange(this.status);
    metadata?.onLoadedSync?.();
    // Simulate TCP coalescing: post-restore snapshot arriving in the same chunk as checkpoint_loaded.
    if (this.postRestoreSnapshotOnNextLoad) {
      const snap = this.postRestoreSnapshotOnNextLoad;
      this.postRestoreSnapshotOnNextLoad = null;
      this.pushRamSnapshot(snap);
    }
    return { frame: this.#frame, atMs };
  }

  async close(saveBeforeClose = false): Promise<void> {
    if (saveBeforeClose) {
      await this.saveCheckpoint({ kind: "manual", reason: "close", label: "Save & Close" });
    }
    this.status = createIdleSessionStatus();
    this.options.onStatusChange(this.status);
  }

  async readRegion(): Promise<SafeRamRegionReadResult> {
    throw new SafeRamError("pre_write_rejected", "Not used in fake session");
  }

  async writeRegion(): Promise<SafeRamRegionReadResult> {
    throw new SafeRamError("pre_write_rejected", "Not used in fake session");
  }

  async setSteadyRepel(): Promise<SteadyRepelStatus> {
    return { enabled: false, pending: false, reason: null };
  }

  isCheckpointBusy(): boolean {
    return false;
  }

  requestResync(): void {
    // No-op in fake session.
  }
}

describe("LockinService checkpoint ↔ attempt_events rewind synchronization", () => {
  it("rewinds to seq 0 on Alt+F4 when no checkpoint exists, and re-detects cleanly on relaunch", async () => {
    const rootDir = await mkdtemp(join(tmpdir(), "lockin-rw-zero-"));
    const sessions: FakeBizHawkSession[] = [];
    const svc = new LockinService(rootDir, {
      createBizHawkSession: (opts) => {
        const s = new FakeBizHawkSession(opts);
        sessions.push(s);
        return s;
      },
    });
    try {
      await svc.init();
      const romPath = join(rootDir, "firered.gba");
      const fakeExe = join(rootDir, "EmuHawk.exe");
      await writeFile(romPath, makeFakeFireRedRom());
      await writeFile(fakeExe, "dummy");
      await svc.saveSettings({
        ...(await svc.getSettings()),
        bizhawkPath: fakeExe,
        syncServerUrl: DEFAULT_SYNC_SERVER_URL,
      });

      const { attempt } = await svc.createChallenge({
        name: "Solo FireRed",
        mode: "solo",
        romPath,
        presetPath: null,
        randomizeFirstAttempt: false,
        rules: DEFAULT_RUN_RULES,
      });

      await svc.launchAttempt(attempt.id);
      const s1 = sessions.at(-1);
      expect(s1).toBeDefined();
      if (!s1) return;

      const starter = buildGen3PartyMon({ pid: 0x11223344, speciesId: 4, nickname: "GLUMANDA" });
      s1.pushRamSnapshot(
        makeBprdSnapshot({
          epoch: 1,
          seq: 1,
          frame: 120,
          hasPokeballs: true,
          badges: 0x01,
          party: [starter],
        }),
      );

      // Verify events recorded before Alt+F4.
      const beforeExit = await svc.getAttemptTrackerView(attempt.id);
      expect(beforeExit.challengeStarted).toBe(true);
      expect(beforeExit.badgesReached).toBe(1);
      expect(beforeExit.pokemon).toHaveLength(1);

      // Player hits Alt+F4 without saving any checkpoint!
      s1.simulateAltF4(false);

      // Tracker, challenge summary, and session status notice all reflect rewound seq=0!
      const afterExit = await svc.getAttemptTrackerView(attempt.id);
      expect(afterExit.eventCount).toBe(0);
      expect(afterExit.lastEventSeq).toBe(0);
      expect(afterExit.challengeStarted).toBe(false);
      expect(afterExit.badgesReached).toBeNull();
      expect(afterExit.pokemon).toEqual([]);

      const challengesAfterExit = await svc.listChallenges();
      expect(challengesAfterExit[0]?.attempts[0]?.summary).toMatchObject({
        badgesReached: null,
        caughtCount: 0,
        directDeaths: 0,
      });
      expect(svc.getSessionStatus().lastRewind).toMatchObject({
        attemptId: attempt.id,
        reason: "unsaved_exit",
        targetSeq: 0,
        discardedEventCount: 3,
      });

      // Relaunching loads no checkpoint and cleanly re-detects events without duplicating rewind markers.
      const rawCountBeforeLaunch = (await svc.listAttemptEvents(attempt.id)).length;
      await svc.launchAttempt(attempt.id);
      const s2 = sessions.at(-1);
      expect(s2?.options.restoreCheckpointPath).toBeNull();
      expect((await svc.listAttemptEvents(attempt.id)).length).toBe(rawCountBeforeLaunch);

      s2?.pushRamSnapshot(
        makeBprdSnapshot({
          epoch: 1,
          seq: 1,
          frame: 200,
          hasPokeballs: true,
          party: [starter],
        }),
      );
      const relaunchedView = await svc.getAttemptTrackerView(attempt.id);
      expect(relaunchedView.challengeStarted).toBe(true);
      expect(relaunchedView.pokemon).toHaveLength(1);
      await svc.closeSession(true);
    } finally {
      await svc.dispose();
      await rm(rootDir, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it("fences checkpoint event_seq, flags rewindsPastWipe, handles live restore with coalesced snapshots, branch switching, Close Without Saving, and startup crash recovery", async () => {
    const rootDir = await mkdtemp(join(tmpdir(), "lockin-rw-full-"));
    const sessions: FakeBizHawkSession[] = [];
    const makeService = () =>
      new LockinService(rootDir, {
        createBizHawkSession: (opts) => {
          const s = new FakeBizHawkSession(opts);
          sessions.push(s);
          return s;
        },
      });
    let svc = makeService();
    try {
      await svc.init();
      const romPath = join(rootDir, "firered.gba");
      const fakeExe = join(rootDir, "EmuHawk.exe");
      await writeFile(romPath, makeFakeFireRedRom());
      await writeFile(fakeExe, "dummy");
      await svc.saveSettings({
        ...(await svc.getSettings()),
        bizhawkPath: fakeExe,
        syncServerUrl: DEFAULT_SYNC_SERVER_URL,
      });

      const { attempt } = await svc.createChallenge({
        name: "Full Rewind Flow",
        mode: "solo",
        romPath,
        presetPath: null,
        randomizeFirstAttempt: false,
        rules: DEFAULT_RUN_RULES,
      });

      // Offline player correction before first launch must persist across launch & Alt+F4.
      await svc.appendPlayerCorrection(attempt.id, {
        type: "player_correction",
        action: "set_e4_items_used",
        count: 2,
      });

      await svc.launchAttempt(attempt.id);
      const s1 = sessions.at(-1);
      if (!s1) return;

      const starterAlive = buildGen3PartyMon({
        pid: 0x10101010,
        speciesId: 4,
        nickname: "CHARMANDER",
        hp: 20,
        maxHp: 20,
      });
      const starterFainted = buildGen3PartyMon({
        pid: 0x10101010,
        speciesId: 4,
        nickname: "CHARMANDER",
        hp: 0,
        maxHp: 20,
      });
      const pidgey = buildGen3PartyMon({
        pid: 0x20202020,
        speciesId: 16,
        nickname: "PIDGEY",
        hp: 15,
        maxHp: 15,
      });

      // Reach starter + Poké Balls, then save Checkpoint C1 (while a stray Badge 1 snapshot arrives during stat!).
      s1.pushRamSnapshot(
        makeBprdSnapshot({
          epoch: 1,
          seq: 1,
          frame: 100,
          hasPokeballs: true,
          badges: 0,
          party: [starterAlive],
        }),
      );
      s1.postSaveSnapshotDuringStat = makeBprdSnapshot({
        epoch: 1,
        seq: 2,
        frame: 101,
        hasPokeballs: true,
        badges: 0x01,
        party: [starterAlive],
      });
      await svc.saveCheckpoint();

      const cpsAfterC1 = await svc.listAttemptCheckpoints(attempt.id);
      expect(cpsAfterC1).toHaveLength(1);
      const cp1 = cpsAfterC1[0];
      expect(cp1).toBeDefined();
      if (!cp1) return;
      // Checkpoint fence MUST exclude the frame-101 Badge 1 snapshot that arrived after checkpoint_saved!
      const viewNow = await svc.getAttemptTrackerView(attempt.id);
      expect(viewNow.badgesReached).toBe(1);
      expect(cp1.eventSeq).toBeLessThan(viewNow.lastEventSeq);

      // Now progress to a party wipe (starter faints 20 -> 0 HP)!
      s1.pushRamSnapshot(
        makeBprdSnapshot({
          epoch: 1,
          seq: 3,
          frame: 200,
          hasPokeballs: true,
          badges: 0x01,
          party: [starterFainted],
        }),
      );
      const wipedView = await svc.getAttemptTrackerView(attempt.id);
      expect(wipedView.wipes).toHaveLength(1);
      expect(wipedView.wipes[0]?.enforced).toBe(true);
      expect(wipedView.pokemon[0]?.status).toBe("dead");

      // Checkpoint C1 precedes the enforced wipe -> rewindsPastWipe MUST be true!
      const cpsWhileWiped = await svc.listAttemptCheckpoints(attempt.id);
      expect(cpsWhileWiped.find((c) => c.id === cp1.id)?.rewindsPastWipe).toBe(true);

      // Save C2 at wiped state (Branch A) so we can test branch switching later.
      await svc.saveCheckpoint();
      const cpsWithC2 = await svc.listAttemptCheckpoints(attempt.id);
      const cp2 = cpsWithC2.find((c) => c.id !== cp1.id);
      expect(cp2).toBeDefined();
      if (!cp2) return;
      expect(cp2.rewindsPastWipe).toBe(false);

      // Unconfirmed restore past an enforced wipe is rejected by backend; confirmed restore succeeds!
      await expect(svc.restoreAttemptCheckpoint(attempt.id, cp1.id)).rejects.toThrow(
        /enforced party wipe/i,
      );

      // LIVE RESTORE C1 with a coalesced post-restore snapshot arriving synchronously inside loadCheckpoint!
      s1.postRestoreSnapshotOnNextLoad = makeBprdSnapshot({
        epoch: 2,
        seq: 1,
        frame: 100,
        reason: "restore",
        hasPokeballs: true,
        badges: 0,
        party: [starterAlive],
      });
      await svc.restoreAttemptCheckpoint(attempt.id, cp1.id, { confirmWipeRollback: true });

      const afterLiveRestore = await svc.getAttemptTrackerView(attempt.id);
      expect(afterLiveRestore.wipes).toEqual([]);
      expect(afterLiveRestore.badgesReached).toBe(0);
      expect(afterLiveRestore.pokemon[0]?.status).toBe("alive");
      expect(afterLiveRestore.e4ItemsUsed).toBe(2); // Offline correction before launch preserved!

      // On the restored branch (Branch B), catch Pidgey + earn Badge 1 (proving detector was rebuilt cleanly!).
      s1.pushRamSnapshot(
        makeBprdSnapshot({
          epoch: 2,
          seq: 2,
          frame: 150,
          hasPokeballs: true,
          badges: 0x01,
          party: [starterAlive, pidgey],
        }),
      );
      const branchBView = await svc.getAttemptTrackerView(attempt.id);
      expect(branchBView.pokemon).toHaveLength(2);
      expect(branchBView.badgesReached).toBe(1);

      // Close Without Saving discards Branch B (Pidgey + Badge 1) and snaps back to C1!
      await svc.closeSession(false);
      const afterDiscardClose = await svc.getAttemptTrackerView(attempt.id);
      expect(afterDiscardClose.pokemon).toHaveLength(1);
      expect(afterDiscardClose.badgesReached).toBeNull();
      expect(afterDiscardClose.e4ItemsUsed).toBe(2);

      // Offline forward restore to C2 brings Branch A (wipe + Badge 1) back cleanly!
      await svc.restoreAttemptCheckpoint(attempt.id, cp2.id);
      const restoredC2 = await svc.getAttemptTrackerView(attempt.id);
      expect(restoredC2.wipes).toHaveLength(1);
      expect(restoredC2.badgesReached).toBe(1);

      // Offline restore back to C1 requires wipe rollback confirmation too, and removes the wipe!
      await expect(svc.restoreAttemptCheckpoint(attempt.id, cp1.id)).rejects.toThrow(
        /enforced party wipe/i,
      );
      await svc.restoreAttemptCheckpoint(attempt.id, cp1.id, { confirmWipeRollback: true });
      const restoredC1Again = await svc.getAttemptTrackerView(attempt.id);
      expect(restoredC1Again.wipes).toEqual([]);
      expect(restoredC1Again.badgesReached).toBeNull();

      // Simulate Save & Close preserving new progress with zero rewind.
      await svc.launchAttempt(attempt.id);
      const s2 = sessions.at(-1);
      if (!s2) return;
      s2.pushRamSnapshot(
        makeBprdSnapshot({
          epoch: 1,
          seq: 1,
          frame: 100,
          reason: "restore",
          hasPokeballs: true,
          badges: 0,
          party: [starterAlive],
        }),
      );
      s2.pushRamSnapshot(
        makeBprdSnapshot({
          epoch: 1,
          seq: 2,
          frame: 150,
          hasPokeballs: true,
          badges: 0x03,
          party: [starterAlive, pidgey],
        }),
      );
      const rewindBeforeSaveClose = svc.getSessionStatus().lastRewind?.id ?? null;
      await svc.closeSession(true);
      expect(svc.getSessionStatus().lastRewind?.id ?? null).toBe(rewindBeforeSaveClose);
      const afterSaveClose = await svc.getAttemptTrackerView(attempt.id);
      expect(afterSaveClose.pokemon).toHaveLength(2);
      expect(afterSaveClose.badgesReached).toBe(2);

      // Simulate hard Lockin crash: append an uncheckpointed event during a live session, then restart LockinService!
      await svc.launchAttempt(attempt.id);
      const s3 = sessions.at(-1);
      if (!s3) return;
      s3.pushRamSnapshot(
        makeBprdSnapshot({
          epoch: 1,
          seq: 1,
          frame: 150,
          reason: "restore",
          hasPokeballs: true,
          badges: 0x03,
          party: [starterAlive, pidgey],
        }),
      );
      s3.pushRamSnapshot(
        makeBprdSnapshot({
          epoch: 1,
          seq: 2,
          frame: 220,
          hasPokeballs: true,
          badges: 0x07,
          party: [starterAlive, pidgey],
        }),
      );
      expect((await svc.getAttemptTrackerView(attempt.id)).badgesReached).toBe(3);
      // Wait for event write, then dispose (which closes unsaved) and verify a fresh LockinService.init() sees Badge 2.
      await svc.dispose();

      svc = makeService();
      await svc.init();
      const afterRestart = await svc.getAttemptTrackerView(attempt.id);
      expect(afterRestart.badgesReached).toBe(2);
      expect(afterRestart.pokemon).toHaveLength(2);
    } finally {
      await svc.dispose();
      await rm(rootDir, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it("handles queued live-correction Alt+F4, slow save finalization before exit, uncertain live restore lockdown, missing checkpoints + uncheckpointed SaveRAM, offline delete wipe gate, and true ungraceful startup crash recovery", async () => {
    const rootDir = await mkdtemp(join(tmpdir(), "lockin-rewind-races-"));
    const dataDir = join(rootDir, "data");
    const romPath = join(rootDir, "firered-de.gba");
    const fakeExe = join(rootDir, "EmuHawk.exe");
    await writeFile(romPath, makeFakeFireRedRom());
    await writeFile(fakeExe, "dummy-emu");

    const sessions: FakeBizHawkSession[] = [];
    const makeService = () =>
      new LockinService(dataDir, {
        createBizHawkSession: (opts) => {
          const fake = new FakeBizHawkSession(opts);
          sessions.push(fake);
          return fake;
        },
      });

    let svc = makeService();
    try {
      await svc.init();
      await svc.saveSettings({
        bizhawkPath: fakeExe,
        randomizerJarPath: null,
        javaPath: "java",
        syncServerUrl: DEFAULT_SYNC_SERVER_URL,
        hideUnseenTrainerPokemon: true,
        showStatusEffects: false,
        showAbilitiesAndItems: false,
        spriteStyle: "gen5-animated",
        overlayMode: "auto",
        autoCheckpointEnabled: false,
        autoCheckpointIntervalMinutes: 5,
        autoCheckpointOnMilestones: false,
        autoCheckpointMaxCount: 10,
      });
      const { attempt } = await svc.createChallenge({
        name: "Race Suite",
        mode: "solo",
        romPath,
        presetPath: null,
        randomizeFirstAttempt: false,
        rules: DEFAULT_RUN_RULES,
      });

      const starterAlive = buildGen3PartyMon({
        pid: 0x55667788,
        speciesId: 1,
        nickname: "BISA",
        level: 5,
        hp: 20,
        maxHp: 20,
      });
      const starterFainted = buildGen3PartyMon({
        pid: 0x55667788,
        speciesId: 1,
        nickname: "BISA",
        level: 5,
        hp: 0,
        maxHp: 20,
      });

      // 1. Live queued correction + immediate Alt+F4 + uncheckpointed SaveRAM cleanup.
      await svc.launchAttempt(attempt.id);
      const s1 = sessions.at(-1);
      if (!s1) return;
      await mkdir(join(attempt.attemptDir, "saves"), { recursive: true });
      const straySaveRam = join(attempt.attemptDir, "saves", "firered.SaveRAM");
      await writeFile(straySaveRam, "in-game-save-bytes", "utf8");

      s1.pushRamSnapshot(
        makeBprdSnapshot({
          epoch: 1,
          seq: 1,
          frame: 50,
          hasPokeballs: true,
          badges: 0x01,
          party: [starterAlive],
        }),
      );
      // Submit player correction while live, then IMMEDIATELY hit Alt+F4 before the queued write runs!
      const liveCorrPromise = svc.appendPlayerCorrection(attempt.id, {
        type: "player_correction",
        action: "set_e4_items_used",
        count: 3,
      });
      s1.simulateAltF4();
      await liveCorrPromise;

      const afterQueuedCorrAltF4 = await svc.getAttemptTrackerView(attempt.id);
      expect(afterQueuedCorrAltF4.badgesReached).toBeNull();
      expect(afterQueuedCorrAltF4.e4ItemsUsed).toBe(0);
      expect(afterQueuedCorrAltF4.eventCount).toBe(0);
      // Uncheckpointed SaveRAM was also cleared so next launch matches seq=0 cleanly!
      expect(await stat(straySaveRam).catch(() => null)).toBeNull();

      // 2. Acknowledged checkpoint_saved with delayed DB commit + immediate Alt+F4.
      await svc.launchAttempt(attempt.id);
      const s2 = sessions.at(-1);
      if (!s2) return;
      s2.pushRamSnapshot(
        makeBprdSnapshot({
          epoch: 1,
          seq: 1,
          frame: 50,
          hasPokeballs: true,
          badges: 0x01,
          party: [starterAlive],
        }),
      );
      await svc.saveCheckpoint(); // C1 at Badge 1

      s2.pushRamSnapshot(
        makeBprdSnapshot({
          epoch: 1,
          seq: 2,
          frame: 100,
          hasPokeballs: true,
          badges: 0x03,
          party: [starterAlive],
        }),
      );
      const saveGate = Promise.withResolvers<void>();
      const saveQueued = Promise.withResolvers<void>();
      s2.saveFinalizationGate = saveGate.promise;
      s2.onSaveFinalizationQueued = () => saveQueued.resolve();
      const saveC2Promise = svc.saveCheckpoint();
      // Wait deterministically until checkpoint_saved + onCheckpointSaveQueued have run, then Alt+F4 BEFORE DB commits C2.
      await saveQueued.promise;
      s2.simulateAltF4();
      await Promise.resolve();
      saveGate.resolve();
      await saveC2Promise;

      const afterSlowSaveExit = await svc.getAttemptTrackerView(attempt.id);
      expect(afterSlowSaveExit.badgesReached).toBe(2);
      const cpsAfterSlowSave = await svc.listAttemptCheckpoints(attempt.id);
      expect(cpsAfterSlowSave).toHaveLength(2);
      const cp1 = cpsAfterSlowSave.find((c) => !c.isLatest);
      const cp2 = cpsAfterSlowSave.find((c) => c.isLatest);
      expect(cp1).toBeDefined();
      expect(cp2).toBeDefined();
      if (!cp1 || !cp2) return;

      // 3. Uncertain live load timeout locks down tracking & saving until clean restore.
      await svc.launchAttempt(attempt.id);
      const s3 = sessions.at(-1);
      if (!s3) return;
      s3.pushRamSnapshot(
        makeBprdSnapshot({
          epoch: 1,
          seq: 1,
          frame: 100,
          reason: "restore",
          hasPokeballs: true,
          badges: 0x03,
          party: [starterAlive],
        }),
      );
      s3.failNextLoadWithTimeout = true;
      await expect(svc.restoreAttemptCheckpoint(attempt.id, cp1.id)).rejects.toThrow(/timed out/i);
      expect(svc.getSessionStatus().restoreFailed).toBe(true);
      await expect(svc.saveCheckpoint()).rejects.toThrow(/out of sync/i);
      await expect(svc.closeSession(true)).rejects.toThrow(/out of sync/i);

      // Snapshots while desynced MUST NOT advance tracker (Badge 3 ignored while locked down).
      s3.pushRamSnapshot(
        makeBprdSnapshot({
          epoch: 1,
          seq: 2,
          frame: 150,
          hasPokeballs: true,
          badges: 0x07,
          party: [starterAlive],
        }),
      );
      expect((await svc.getAttemptTrackerView(attempt.id)).badgesReached).toBe(2);

      // Retrying restore cleanly recovers and unlocks tracking & saving!
      await svc.restoreAttemptCheckpoint(attempt.id, cp1.id);
      expect(svc.getSessionStatus().restoreFailed).toBe(false);
      expect((await svc.getAttemptTrackerView(attempt.id)).badgesReached).toBe(1);

      // Wipe and save C3 so we can test offline delete wipe-rollback confirmation gate!
      s3.pushRamSnapshot(
        makeBprdSnapshot({
          epoch: 2,
          seq: 1,
          frame: 120,
          reason: "restore",
          hasPokeballs: true,
          badges: 0x01,
          party: [starterAlive],
        }),
      );
      s3.pushRamSnapshot(
        makeBprdSnapshot({
          epoch: 2,
          seq: 2,
          frame: 160,
          hasPokeballs: true,
          badges: 0x01,
          party: [starterFainted],
        }),
      );
      await svc.closeSession(true); // Saves C3 with enforced wipe!

      // 4. Offline delete of latest checkpoint past wipe requires confirmation.
      const cpsWithWipe = await svc.listAttemptCheckpoints(attempt.id);
      const cpWipe = cpsWithWipe.find((c) => c.isLatest);
      expect(cpWipe?.deleteRewindsPastWipe).toBe(true);
      if (!cpWipe) return;
      await expect(svc.deleteAttemptCheckpoint(attempt.id, cpWipe.id)).rejects.toThrow(
        /enforced party wipe/i,
      );
      // File MUST still exist on disk because confirmation failed before rm().
      expect(await stat(cpWipe.filePath)).toBeTruthy();

      await svc.deleteAttemptCheckpoint(attempt.id, cpWipe.id, { confirmWipeRollback: true });
      expect((await svc.getAttemptTrackerView(attempt.id)).wipes).toEqual([]);

      // 5. Offline correction during restore of active checkpoint is preserved.
      const activeCpBeforeCorr = (await svc.listAttemptCheckpoints(attempt.id)).find(
        (c) => c.isLatest,
      );
      expect(activeCpBeforeCorr).toBeDefined();
      if (!activeCpBeforeCorr) return;
      await svc.appendPlayerCorrection(attempt.id, {
        type: "player_correction",
        action: "set_e4_items_used",
        count: 4,
      });
      const restoredSame = await svc.restoreAttemptCheckpoint(attempt.id, activeCpBeforeCorr.id);
      expect((await svc.getAttemptTrackerView(attempt.id)).e4ItemsUsed).toBe(4);
      const activeAfterSame = (await svc.listAttemptCheckpoints(attempt.id)).find(
        (c) => c.isLatest,
      );
      expect(activeAfterSame?.eventSeq).toBe(restoredSame.eventSeq);

      // 6. True ungraceful crash startup recovery + missing latest checkpoint file fallback.
      // Delete the latest checkpoint file externally on disk AND inject an uncheckpointed future event directly into SQLite
      // (simulating hard SIGKILL where dispose() never ran).
      expect(activeAfterSame).toBeDefined();
      if (!activeAfterSame) return;
      await svc.dispose();
      await rm(activeAfterSame.filePath, { force: true });

      const directLayer = LockinDb.layer.pipe(
        Layer.provide(SqliteClient.layer({ filename: join(dataDir, "lockin.sqlite") })),
        Layer.orDie,
      );
      await Effect.runPromise(
        Effect.gen(function* () {
          const db = yield* LockinDb;
          yield* db.appendAttemptEvents(attempt.id, [
            {
              id: "ev-phantom-crash",
              source: "auto",
              epoch: 9,
              frame: 999,
              observedServerSeq: 0,
              observedRoomKey: null,
              createdAtMs: Date.now(),
              payload: {
                type: "badges_updated",
                badgeCount: 5,
                badgesMask: 0x1f,
                areaKey: null,
                areaName: null,
              },
            },
          ]);
        }).pipe(Effect.provide(directLayer)),
      );

      svc = makeService();
      await svc.init();
      const eventsAfterStartup = await svc.listAttemptEvents(attempt.id);
      const lastEvent = eventsAfterStartup.at(-1);
      expect(lastEvent?.payload.type).toBe("timeline_rewound");
      if (lastEvent?.payload.type === "timeline_rewound") {
        expect(lastEvent.payload.reason).toBe("launch_reconcile");
        expect(lastEvent.payload.targetSeq).toBe(cp1.eventSeq);
      }
      const viewAfterCrashRecovery = await svc.getAttemptTrackerView(attempt.id);
      expect(viewAfterCrashRecovery.badgesReached).toBe(1);
    } finally {
      await svc.dispose();
      await rm(rootDir, { recursive: true, force: true }).catch(() => undefined);
    }
  });
});
