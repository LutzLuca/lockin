import type { LiveGameState, MemoryProfileId } from "@lockin/domain";
import { describe, expect, it } from "@effect/vitest";
import { AutoBattleStyleController } from "./battle-style-auto.ts";
import type { SafeRamRegionReadResult, SafeRamWriteParams } from "./safe-ram.ts";

function u16Buf(value: number): Buffer {
  const buf = Buffer.alloc(2);
  buf.writeUInt16LE(value, 0);
  return buf;
}

function makeLiveState(
  profile: MemoryProfileId,
  overrides: Partial<LiveGameState> = {},
): LiveGameState {
  return {
    profile,
    epoch: 1,
    seq: 1,
    frame: 600,
    updatedAtMs: 1_700_000_000_000,
    scene: "overworld",
    trainer: { tid: 12345, sid: 54321, badges: 0, badgeCount: 0, bossProgressMask: 0 },
    location: { mapHeaderId: 1, locationId: 1, name: "Home", settled: true },
    hasPokeballs: false,
    party: [],
    boxedCount: 0,
    currentBox: 0,
    boxedPokemon: [],
    battle: null,
    e4HealingItemCount: null,
    repelSteps: 0,
    warning: null,
    ...overrides,
  };
}

function createHarness() {
  const persisted = new Set<string>();
  const controller = new AutoBattleStyleController({
    hasPersisted: (id) => Promise.resolve(persisted.has(id)),
    markPersisted: (id) => {
      persisted.add(id);
      return Promise.resolve();
    },
    enqueueRamOp: (fn) => fn(),
  });
  return { persisted, controller };
}

describe("AutoBattleStyleController", () => {
  it.each([
    { profile: "bprd_rev0" as const, initial: 0x0102, expected: 0x0302 },
    { profile: "cpud_rev0" as const, initial: 0x0001, expected: 0x0041 },
  ])(
    "applies Set mode once on the first safe overworld frame for $profile without fighting later edits",
    async ({ profile, initial, expected }) => {
      const { persisted, controller } = createHarness();
      const attemptId = `att-${profile}`;
      let ramOptions = initial;
      let readCount = 0;
      const writes: SafeRamWriteParams[] = [];

      await controller.prepareAttemptSession({
        attemptId,
        defaultEnabled: true,
      });

      const runFrame = (state: LiveGameState, canEdit = true) =>
        controller.maybeApply({
          attemptId,
          state,
          profileId: profile,
          isSessionActive: () => true,
          ramClient: {
            readRegion: (region) => {
              readCount += 1;
              return Promise.resolve<SafeRamRegionReadResult>({
                region,
                epoch: 2,
                regionHash: `h_${ramOptions}`,
                auxKey: null,
                canEdit,
                reason: canEdit ? null : "Close menus first.",
                bytes: u16Buf(ramOptions),
              });
            },
            writeRegion: (params) => {
              writes.push(params);
              const patchBytes = params.patches[0]?.bytes;
              if (patchBytes && patchBytes.length === 2) {
                ramOptions = (patchBytes[0] ?? 0) | ((patchBytes[1] ?? 0) << 8);
              }
              return Promise.resolve<SafeRamRegionReadResult>({
                region: params.region,
                epoch: 2,
                regionHash: `h_${ramOptions}`,
                auxKey: null,
                canEdit: true,
                reason: null,
                bytes: u16Buf(ramOptions),
              });
            },
          },
        });

      // Title/boot frames do not trigger reads or writes.
      await runFrame(makeLiveState(profile, { scene: "title", trainer: null }));
      expect(readCount).toBe(0);
      expect(writes).toEqual([]);

      // First overworld frame while intro script/dialogue is still active -> defers cleanly.
      await runFrame(makeLiveState(profile), false);
      expect(readCount).toBe(1);
      expect(writes).toEqual([]);

      // Next safe overworld frame applies Set mode via CAS write.
      await runFrame(makeLiveState(profile), true);
      expect(readCount).toBe(2);
      expect(writes).toEqual([
        {
          region: "options",
          expectedEpoch: 2,
          expectedHash: `h_${initial}`,
          patches: [{ offset: 0, bytes: Uint8Array.from(u16Buf(expected)) }],
        },
      ]);
      expect(ramOptions).toBe(expected);

      // Player later switches back to Shift manually in-game; Lockin must NOT fight them.
      ramOptions = initial;
      await runFrame(makeLiveState(profile), true);
      expect(readCount).toBe(2);
      expect(writes).toHaveLength(1);
      expect(ramOptions).toBe(initial);

      // Checkpoint save persists the one-shot marker; relaunch never re-applies.
      await controller.onCheckpointSaved(attemptId, 1_700_000_010_000);
      expect(persisted.has(attemptId)).toBe(true);
      controller.onSessionEnded();

      await controller.prepareAttemptSession({
        attemptId,
        defaultEnabled: true,
      });
      await runFrame(makeLiveState(profile), true);
      expect(readCount).toBe(2);
      expect(writes).toHaveLength(1);
    },
  );

  it("does not burn the one-shot marker on Close Without Saving and retries after transient write errors", async () => {
    const { persisted, controller } = createHarness();
    const attemptId = "att-fresh";
    let failWriteOnce = true;
    let writeCalls = 0;

    await controller.prepareAttemptSession({
      attemptId,
      defaultEnabled: true,
    });
    const runFrame = () =>
      controller.maybeApply({
        attemptId,
        state: makeLiveState("cpud_rev0"),
        profileId: "cpud_rev0",
        isSessionActive: () => true,
        ramClient: {
          readRegion: (region) =>
            Promise.resolve({
              region,
              epoch: 1,
              regionHash: "abc",
              auxKey: null,
              canEdit: true,
              reason: null,
              bytes: u16Buf(0x0001),
            }),
          writeRegion: (params) => {
            writeCalls += 1;
            if (failWriteOnce) {
              failWriteOnce = false;
              return Promise.reject(new Error("Game memory changed before edit applied."));
            }
            return Promise.resolve({
              region: params.region,
              epoch: 1,
              regionHash: "def",
              auxKey: null,
              canEdit: true,
              reason: null,
              bytes: u16Buf(0x0041),
            });
          },
        },
      });

    // First attempt hits transient CAS mismatch -> retries on next frame.
    await runFrame();
    expect(writeCalls).toBe(1);
    await runFrame();
    expect(writeCalls).toBe(2);

    // Close Without Saving: marker is NOT persisted, so fresh relaunch applies Set again.
    controller.onSessionEnded();
    expect(persisted.has(attemptId)).toBe(false);

    await controller.prepareAttemptSession({
      attemptId,
      defaultEnabled: true,
    });
    await runFrame();
    expect(writeCalls).toBe(3);
  });

  it("recovers after early checkpoints or restores before Set mode was persisted, without fighting persisted runs", async () => {
    const { persisted, controller } = createHarness();
    const attemptId = "att-recover";
    let ramOptions = 0x0001;
    let writeCalls = 0;

    const runFrame = (canEdit = true) =>
      controller.maybeApply({
        attemptId,
        state: makeLiveState("cpud_rev0"),
        profileId: "cpud_rev0",
        isSessionActive: () => true,
        ramClient: {
          readRegion: (region) =>
            Promise.resolve({
              region,
              epoch: 1,
              regionHash: `h_${ramOptions}`,
              auxKey: null,
              canEdit,
              reason: canEdit ? null : "Close menus first.",
              bytes: u16Buf(ramOptions),
            }),
          writeRegion: (params) => {
            writeCalls += 1;
            const patchBytes = params.patches[0]?.bytes;
            if (patchBytes && patchBytes.length === 2) {
              ramOptions = (patchBytes[0] ?? 0) | ((patchBytes[1] ?? 0) << 8);
            }
            return Promise.resolve({
              region: params.region,
              epoch: 1,
              regionHash: `h_${ramOptions}`,
              auxKey: null,
              canEdit: true,
              reason: null,
              bytes: u16Buf(ramOptions),
            });
          },
        },
      });

    // Launch 1: checkpoint saved while intro/menu blocked RAM writes -> marker stays unpersisted.
    await controller.prepareAttemptSession({ attemptId, defaultEnabled: true });
    await runFrame(false);
    await controller.onCheckpointSaved(attemptId, 1_700_000_005_000);
    expect(persisted.has(attemptId)).toBe(false);
    expect(writeCalls).toBe(0);
    controller.onSessionEnded();

    // Launch 2 (even after an existing checkpoint): recovers and applies Set mode once.
    await controller.prepareAttemptSession({ attemptId, defaultEnabled: true });
    await runFrame(true);
    expect(writeCalls).toBe(1);
    expect(ramOptions).toBe(0x0041);

    // Restoring an earlier savestate before checkpoint persistence clears in-session marker and re-applies.
    ramOptions = 0x0001;
    controller.onEpochRestored(attemptId);
    await runFrame(true);
    expect(writeCalls).toBe(2);
    expect(ramOptions).toBe(0x0041);

    // Once saved in a checkpoint, restoring does NOT overwrite a later manual switch back to Shift.
    await controller.onCheckpointSaved(attemptId, 1_700_000_010_000);
    expect(persisted.has(attemptId)).toBe(true);
    ramOptions = 0x0001;
    controller.onEpochRestored(attemptId);
    await runFrame(true);
    expect(writeCalls).toBe(2);
    expect(ramOptions).toBe(0x0001);
  });

  it("never touches already-persisted runs, disabled settings, or runs already in Set mode", async () => {
    const { persisted, controller } = createHarness();
    let reads = 0;
    let writes = 0;

    const invoke = (attemptId: string, optionsValue: number) =>
      controller.maybeApply({
        attemptId,
        state: makeLiveState("bprd_rev0"),
        profileId: "bprd_rev0",
        isSessionActive: () => true,
        ramClient: {
          readRegion: (region) => {
            reads += 1;
            return Promise.resolve({
              region,
              epoch: 1,
              regionHash: "h",
              auxKey: null,
              canEdit: true,
              reason: null,
              bytes: u16Buf(optionsValue),
            });
          },
          writeRegion: (params) => {
            writes += 1;
            return Promise.resolve({
              region: params.region,
              epoch: 1,
              regionHash: "h2",
              auxKey: null,
              canEdit: true,
              reason: null,
              bytes: u16Buf(optionsValue),
            });
          },
        },
      });

    // Already persisted attempt -> untouched.
    persisted.add("att-persisted");
    await controller.prepareAttemptSession({
      attemptId: "att-persisted",
      defaultEnabled: true,
    });
    await invoke("att-persisted", 0x0000);
    expect(reads).toBe(0);
    expect(writes).toBe(0);

    // Setting disabled -> untouched.
    await controller.prepareAttemptSession({
      attemptId: "att-disabled",
      defaultEnabled: false,
    });
    await invoke("att-disabled", 0x0000);
    expect(reads).toBe(0);
    expect(writes).toBe(0);

    // Fresh run already in Set mode -> reads once, performs zero writes, stops polling.
    await controller.prepareAttemptSession({
      attemptId: "att-already-set",
      defaultEnabled: true,
    });
    await invoke("att-already-set", 0x0200);
    await invoke("att-already-set", 0x0200);
    expect(reads).toBe(1);
    expect(writes).toBe(0);
  });
});
