import type { DebugPokemonRecord, EditablePartyPokemon, LiveGameState } from "@lockin/domain";
import { describe, expect, it } from "vitest";
import type { GamePokemonAdapter } from "./game-profile.ts";
import {
  PokemonEditorController,
  type PokemonEditorDetectorHandle,
  type PokemonEditorSessionContext,
} from "./pokemon-editor-controller.ts";
import {
  SafeRamError,
  isSafeRamError,
  type SafeRamRegionClient,
  type SafeRamRegionName,
  type SafeRamRegionReadResult,
  type SafeRamWriteParams,
} from "./safe-ram.ts";
import type { DetectedEvent } from "./tracker/detector.ts";

function makeFakeAdapter(): GamePokemonAdapter {
  let spawnCounter = 0;
  return {
    boxCount: 2,
    slotsPerBox: 2,
    maxSpeciesId: 493,
    maxMoveId: 467,
    maxItemId: 467,
    defaultTrainerName: "TEST",
    decodeTrainerInfo: () => ({ otName: "TEST", otGender: 0, tid: 123, sid: 456 }),
    encodeBoxedSpawn: ({ input }) => {
      spawnCounter += 1;
      const pid = 0x1000 + spawnCounter;
      const bytes = Uint8Array.from([input.speciesId & 0xff, input.level & 0xff, pid & 0xff, 0x77]);
      const identityKey = `${pid.toString(16).padStart(8, "0")}:00010002`;
      return {
        bytes,
        decoded: {
          pid,
          otId: 0x00010002,
          identityKey,
          instanceKey: `${identityKey}:std`,
          speciesId: input.speciesId,
          speciesName: `Spec#${input.speciesId}`,
          nickname: `Spec#${input.speciesId}`,
          displayName: `Spec#${input.speciesId}`,
          isEgg: false,
          isNicknamed: false,
          isShiny: false,
          gender: "male",
          form: 0,
          heldItemId: 0,
          heldItemName: null,
          abilityId: 1,
          abilityName: "Ability",
          metLocationId: 0,
          metLocationName: "Unknown",
          eggLocationId: 0,
          eggLocationName: null,
          metLevel: input.level,
          originGameId: 12,
        },
      };
    },
    findEmptyPcSlot: (boxBytes, preferredSlot) => {
      if (preferredSlot !== undefined && preferredSlot !== null) {
        return boxBytes[preferredSlot * 4] === 0 ? preferredSlot : null;
      }
      for (let slot = 0; slot < 2; slot++) {
        if (boxBytes[slot * 4] === 0) return slot;
      }
      return null;
    },
    buildPcSpawnPatch: (boxBytes, slotIndex, monBytes) => {
      const offset = slotIndex * 4;
      if (boxBytes[offset] !== 0) {
        throw new Error(`PC Box slot ${slotIndex + 1} is already occupied.`);
      }
      return [{ offset, bytes: monBytes }];
    },
    decodeEditableParty: (
      partyBytes,
      _aux,
      _profile,
      debugIgnoredKeys,
    ): readonly EditablePartyPokemon[] => {
      const hp = partyBytes[0] ?? 0;
      const maxHp = partyBytes[1] ?? 100;
      return [
        {
          slot: 0,
          instanceKey: "aaaa0001:00010002:std",
          speciesId: 25,
          speciesName: "Pikachu",
          displayName: "Pikachu",
          nickname: "Pikachu",
          isEgg: false,
          isShiny: false,
          natureId: 0,
          natureName: "Robust",
          level: 10,
          exp: 1000,
          abilityId: 9,
          abilityName: "Statik",
          heldItemId: 0,
          heldItemName: null,
          statusRaw: 0,
          statusConditions: [],
          stats: { hp, maxHp, atk: 20, def: 15, spe: 30, spa: 20, spd: 15 },
          ivs: { hp: 15, atk: 15, def: 15, spa: 15, spd: 15, spe: 15 },
          evs: { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 },
          moves: [],
          isDebugIgnored: debugIgnoredKeys.has("aaaa0001:00010002:std"),
        },
      ];
    },
    patchPartySlot: ({ partyBytes, edit }) => {
      if (edit.expectedInstanceKey !== "aaaa0001:00010002:std") {
        throw new Error("Party slot 1 changed in-game before edit applied.");
      }
      const maxHp = partyBytes[1] ?? 100;
      const next = Uint8Array.from(partyBytes);
      if (edit.heal) {
        next[0] = maxHp;
      }
      return {
        patches: [{ offset: 0, bytes: next.subarray(0, 1) }],
        summary: "Edited Pikachu (Slot 1: healed)",
      };
    },
    buildSpeciesCatalog: () => [],
    buildMoveCatalog: () => [],
    buildHeldItemCatalog: () => [],
  };
}

function createHarness(options?: {
  readonly lockedBoxes?: boolean;
  readonly restoreAfterTrainer?: boolean;
  readonly writeInterceptor?: (
    params: SafeRamWriteParams,
  ) => Promise<SafeRamRegionReadResult> | null;
  readonly upsertDebugPokemon?: (attemptId: string, record: DebugPokemonRecord) => Promise<void>;
}) {
  let epoch = 7;
  const regions = new Map<SafeRamRegionName, Buffer>([
    ["trainer", Buffer.from([1, 2, 3, 4])],
    ["party", Buffer.from([0, 100, 10, 0])], // Slot 0 fainted at 0/100 HP
    ["pc_box_0", Buffer.alloc(8, 0)],
    ["pc_box_1", Buffer.alloc(8, 0)],
  ]);
  const callLog: string[] = [];
  const dbIgnored = new Map<string, DebugPokemonRecord>();
  const detectorIgnored = new Set<string>();
  const ignoredTrackedSpawns: string[] = [];
  const emittedEvents: DetectedEvent[] = [];
  let debugIgnoreChangedCount = 0;

  const hashFor = (region: SafeRamRegionName): string =>
    `h_${region}_${(regions.get(region) ?? Buffer.alloc(0)).toString("hex")}`;

  const ramClient: SafeRamRegionClient = {
    readRegion: (region) => {
      callLog.push(`read:${region}`);
      if (options?.restoreAfterTrainer && region.startsWith("pc_box_")) epoch++;
      const buf = regions.get(region) ?? Buffer.alloc(8, 0);
      return Promise.resolve({
        region,
        epoch,
        regionHash: hashFor(region),
        auxKey: 1,
        canEdit: true,
        reason: null,
        bytes: Buffer.from(buf),
      });
    },
    writeRegion: async (params) => {
      callLog.push(`write:${params.region}`);
      const intercepted = options?.writeInterceptor?.(params);
      if (intercepted) {
        return intercepted;
      }
      if (params.expectedEpoch !== epoch) {
        throw new SafeRamError("cas_conflict", "Savestate changed before edit applied.");
      }
      const curHash = hashFor(params.region);
      if (params.expectedHash !== curHash) {
        throw new SafeRamError("cas_conflict", "Game memory changed before edit applied.");
      }
      const next = Buffer.from(regions.get(params.region) ?? Buffer.alloc(8, 0));
      for (const patch of params.patches) {
        next.set(patch.bytes, patch.offset);
      }
      regions.set(params.region, next);
      return {
        region: params.region,
        epoch,
        regionHash: hashFor(params.region),
        auxKey: 1,
        canEdit: true,
        reason: null,
        bytes: Buffer.from(next),
      };
    },
  };

  const detector: PokemonEditorDetectorHandle = {
    addDebugIgnoredPokemon: (rec) => {
      callLog.push(`detector:add:${rec.instanceKey}`);
      detectorIgnored.add(rec.instanceKey);
    },
    removeDebugIgnoredPokemon: (key) => {
      callLog.push(`detector:remove:${key}`);
      detectorIgnored.delete(key);
    },
    clearPartyHpBaseline: () => {
      callLog.push("detector:clearPartyHpBaseline");
    },
    observe: () => {
      callLog.push("detector:observe");
      return [];
    },
  };

  const liveState: LiveGameState = {
    profile: "cpud_rev0",
    epoch: 7,
    seq: 1,
    frame: 100,
    updatedAtMs: 1_700_000_000_000,
    scene: "overworld",
    trainer: { tid: 123, sid: 456, badges: 0, badgeCount: 0, bossProgressMask: 0 },
    location: null,
    hasPokeballs: true,
    party: [],
    boxedCount: 0,
    currentBox: 0,
    boxedPokemon: [],
    battle: null,
    e4HealingItemCount: null,
    repelSteps: 0,
    warning: null,
  };

  let connected = true;
  const ctx = (): PokemonEditorSessionContext | null =>
    connected
      ? {
          attemptId: "att-1",
          memoryProfile: "cpud_rev0",
          connected: true,
          ramClient,
          romProfile: null,
          liveState,
          detector,
        }
      : null;

  let seq = 0;
  const controller = new PokemonEditorController({
    enqueueRamOp: (fn) => fn(),
    getSessionContext: ctx,
    upsertDebugPokemon:
      options?.upsertDebugPokemon ??
      ((_attemptId, rec) => {
        dbIgnored.set(rec.instanceKey, rec);
        return Promise.resolve();
      }),
    deleteDebugPokemon: (_attemptId, key) => {
      dbIgnored.delete(key);
      return Promise.resolve();
    },
    ignoreTrackedSpawnIfRecorded: (_attemptId, key) => {
      ignoredTrackedSpawns.push(key);
      return Promise.resolve();
    },
    onDetectedEvents: (_attemptId, evs) => {
      emittedEvents.push(...evs);
    },
    onDebugIgnoreChanged: () => {
      debugIgnoreChangedCount += 1;
    },
    resolveAdapter: () =>
      options?.lockedBoxes
        ? { ...makeFakeAdapter(), availableBoxCount: () => 1 }
        : makeFakeAdapter(),
    now: () => 1_700_000_000_000,
    createId: () => `undo_${++seq}`,
  });

  return {
    controller,
    regions,
    callLog,
    dbIgnored,
    detectorIgnored,
    ignoredTrackedSpawns,
    emittedEvents,
    getDebugIgnoreChangedCount: () => debugIgnoreChangedCount,
    setEpoch: (next: number) => {
      epoch = next;
    },
    setConnected: (next: boolean) => {
      connected = next;
    },
  };
}

describe("PokemonEditorController", () => {
  it("spawns into an empty PC slot, tracks debug-ignore (+shedinja key), and cleanly restores bytes on Undo", async () => {
    const h = createHarness();
    const res = await h.controller.spawnPokemon({ speciesId: 25, level: 12 });

    expect(res.spawned.boxIndex).toBe(0);
    expect(res.spawned.slotIndex).toBe(0);
    expect(res.state.undoDepth).toBe(1);
    expect(h.regions.get("pc_box_0")?.subarray(0, 4)).toEqual(Buffer.from([25, 12, 0x01, 0x77]));

    const instanceKey = res.spawned.instanceKey;
    const identityKey = instanceKey.replace(/:std$/, "");
    expect(h.controller.debugIgnoredInstanceKeys.has(instanceKey)).toBe(true);
    expect(h.controller.debugIgnoredInstanceKeys.has(`${identityKey}:shedinja`)).toBe(true);
    expect(h.dbIgnored.has(instanceKey)).toBe(true);
    expect(h.detectorIgnored.has(instanceKey)).toBe(true);

    // Undo restores exact original zero bytes and cleans DB + detector ignore
    const undone = await h.controller.undoLastPokemonEdit();
    expect(undone.state.undoDepth).toBe(0);
    expect(h.regions.get("pc_box_0")).toEqual(Buffer.alloc(8, 0));
    expect(h.dbIgnored.has(instanceKey)).toBe(false);
    expect(h.detectorIgnored.has(instanceKey)).toBe(false);
    expect(h.controller.debugIgnoredInstanceKeys.size).toBe(0);
    expect(h.ignoredTrackedSpawns).toEqual([instanceKey]);
  });

  it("keeps provisional debug-ignore on uncertain_write (timeout/disconnect) and rolls it back on definite pre-write rejection", async () => {
    const uncertainHarness = createHarness({
      writeInterceptor: () =>
        Promise.reject(new SafeRamError("uncertain_write", "PC Box 1 write timed out")),
    });
    await expect(
      uncertainHarness.controller.spawnPokemon({ speciesId: 25, level: 5 }),
    ).rejects.toThrow(/timed out/);
    expect(uncertainHarness.detectorIgnored.size).toBe(1);
    expect(uncertainHarness.controller.debugIgnoredInstanceKeys.size).toBe(2); // std + shedinja

    const rejectedHarness = createHarness({
      writeInterceptor: () =>
        Promise.reject(new SafeRamError("uneditable", "Close the menu before editing.")),
    });
    await expect(
      rejectedHarness.controller.spawnPokemon({ speciesId: 25, level: 5 }),
    ).rejects.toThrow(/Close the menu/);
    expect(rejectedHarness.detectorIgnored.size).toBe(0);
    expect(rejectedHarness.controller.debugIgnoredInstanceKeys.size).toBe(0);
  });

  it("preserves Undo entry and in-memory debug-ignore if SQLite fails after a confirmed RAM write", async () => {
    const h = createHarness({
      upsertDebugPokemon: () => Promise.reject(new Error("SQLITE_BUSY")),
    });

    await expect(h.controller.spawnPokemon({ speciesId: 6, level: 36 })).rejects.toThrow(
      /SQLITE_BUSY/,
    );
    expect(h.regions.get("pc_box_0")?.[0]).toBe(6);
    expect(h.detectorIgnored.size).toBe(1);
    const state = await h.controller.getLivePokemonEditor();
    expect(state.undoDepth).toBe(1);
    expect(state.debugPokemon).toHaveLength(1);

    // Undo still works to clean up the RAM write
    const undone = await h.controller.undoLastPokemonEdit();
    expect(undone.state.undoDepth).toBe(0);
    expect(h.regions.get("pc_box_0")).toEqual(Buffer.alloc(8, 0));
  });

  it("clears detector party HP baseline before writing party Undo Heal and enforces expectedInstanceKey", async () => {
    const h = createHarness();

    await expect(
      h.controller.editPartyPokemon({
        slot: 0,
        expectedInstanceKey: "wrong:key:std",
        heal: true,
      }),
    ).rejects.toThrow(/changed in-game/);

    const edited = await h.controller.editPartyPokemon({
      slot: 0,
      expectedInstanceKey: "aaaa0001:00010002:std",
      heal: true,
    });
    expect(edited.party[0]?.stats.hp).toBe(100);
    expect(edited.undoDepth).toBe(1);

    h.callLog.length = 0;
    const undone = await h.controller.undoLastPokemonEdit();
    expect(undone.state.party[0]?.stats.hp).toBe(0);

    const clearIdx = h.callLog.indexOf("detector:clearPartyHpBaseline");
    const writeIdx = h.callLog.indexOf("write:party");
    expect(clearIdx).toBeGreaterThanOrEqual(0);
    expect(writeIdx).toBeGreaterThan(clearIdx);
  });

  it("drops stale Undo entry on cas_conflict, preserves it on transient uneditable, and resets cleanly on epoch/session changes", async () => {
    let blockWithUneditable = false;
    const h = createHarness({
      writeInterceptor: (params) => {
        if (blockWithUneditable && params.region === "party") {
          return Promise.reject(new SafeRamError("uneditable", "Finish battle first."));
        }
        return null;
      },
    });

    await h.controller.editPartyPokemon({
      slot: 0,
      expectedInstanceKey: "aaaa0001:00010002:std",
      heal: true,
    });

    // Transient uneditable keeps the Undo entry so the user can retry once safe
    blockWithUneditable = true;
    await expect(h.controller.undoLastPokemonEdit()).rejects.toThrow(/Finish battle/);
    expect((await h.controller.getLivePokemonEditor()).undoDepth).toBe(1);
    blockWithUneditable = false;

    // External RAM mutation causes cas_conflict, which pops the stale entry
    h.regions.set("party", Buffer.from([50, 100, 10, 0]));
    const casErr = await h.controller.undoLastPokemonEdit().catch((err: unknown) => err);
    expect(isSafeRamError(casErr) && casErr.code).toBe("cas_conflict");
    expect((await h.controller.getLivePokemonEditor()).undoDepth).toBe(0);

    // Epoch restore prunes Undo entries from the old epoch, and onSessionEnded clears everything
    await h.controller.spawnPokemon({ speciesId: 1, level: 5 });
    expect((await h.controller.getLivePokemonEditor()).undoDepth).toBe(1);
    h.setEpoch(8);
    h.controller.onEpochRestored(8);
    expect((await h.controller.getLivePokemonEditor()).undoDepth).toBe(0);

    await h.controller.spawnPokemon({ speciesId: 4, level: 5 });
    expect(h.controller.debugIgnoredInstanceKeys.size).toBeGreaterThan(0);
    h.controller.onSessionEnded();
    expect(h.controller.debugIgnoredInstanceKeys.size).toBe(0);
  });

  it("re-observes liveState and notifies listeners when un-ignoring a debug Pokemon", async () => {
    const h = createHarness();
    const spawned = await h.controller.spawnPokemon({ speciesId: 133, level: 10 });
    h.callLog.length = 0;

    const next = await h.controller.setDebugPokemonIgnored({
      instanceKey: spawned.spawned.instanceKey,
      ignored: false,
    });
    expect(next.debugPokemon).toHaveLength(0);
    expect(h.callLog).toContain("detector:observe");
    expect(h.getDebugIgnoreChangedCount()).toBe(1);
  });

  it("only lists and targets unlocked boxes and rejects a restore after reading the trainer", async () => {
    const h = createHarness({ lockedBoxes: true });
    expect((await h.controller.getLivePokemonEditor()).boxes).toHaveLength(1);
    await expect(
      h.controller.spawnPokemon({ speciesId: 25, level: 5, boxIndex: 1 }),
    ).rejects.toThrow(/locked/i);
    h.regions.set("pc_box_0", Buffer.alloc(8, 1));
    await expect(h.controller.spawnPokemon({ speciesId: 25, level: 5 })).rejects.toThrow(/full/i);
    expect(h.callLog).not.toContain("read:pc_box_1");
    const restored = createHarness({ restoreAfterTrainer: true });
    await expect(restored.controller.spawnPokemon({ speciesId: 25, level: 5 })).rejects.toThrow(
      /Savestate changed/,
    );
    expect(restored.callLog).not.toContain("write:pc_box_0");
  });

  it("rejects out-of-range speciesId and boxIndex before any RAM read or write", async () => {
    const h = createHarness();
    await expect(h.controller.spawnPokemon({ speciesId: 494, level: 5 })).rejects.toThrow(
      /out of range/i,
    );
    await expect(
      h.controller.spawnPokemon({ speciesId: 25, level: 5, boxIndex: 2 }),
    ).rejects.toThrow(/does not exist/i);
    expect(h.callLog).toEqual([]);
  });
});
