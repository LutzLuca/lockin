import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateRawSync } from "node:zlib";
import { DEFAULT_RUN_RULES, DEFAULT_SYNC_SERVER_URL } from "@lockin/domain";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Exit, Schema } from "effect";
import { vi } from "vitest";
import {
  BizHawkFrameParser,
  OverlayOutbox,
  prepareAttemptBizHawkConfig,
  readCheckpointSyncSettings,
  syncBackBizHawkPreferences,
} from "./bizhawk.ts";
import { LockinService } from "./service.ts";

// Service startup probes Java for the Soul Link lobby, even for solo attempts.
vi.mock(import("./randomizer.ts"), async (importOriginal) => ({
  ...(await importOriginal()),
  detectJavaVersion: () => Effect.succeed(null),
}));

const TestBizHawkConfigSchema = Schema.fromJsonString(
  Schema.Struct({
    SoundEnabled: Schema.optional(Schema.Boolean),
    RunLuaDuringTurbo: Schema.optional(Schema.Boolean),
    HotkeyBindings: Schema.optional(Schema.Record(Schema.String, Schema.String)),
    RecentRoms: Schema.optional(Schema.Unknown),
    PathEntries: Schema.optional(
      Schema.Struct({
        Paths: Schema.Array(
          Schema.Struct({
            System: Schema.optional(Schema.String),
            Type: Schema.optional(Schema.String),
            Path: Schema.optional(Schema.String),
          }),
        ),
      }),
    ),
    CoreSyncSettings: Schema.optional(
      Schema.Record(
        Schema.String,
        Schema.Struct({
          $type: Schema.optional(Schema.String),
          ThreeDeeRenderer: Schema.optional(Schema.Number),
          GLScaleFactor: Schema.optional(Schema.Number),
          ThreadedRendering: Schema.optional(Schema.Boolean),
        }),
      ),
    ),
  }),
);
const decodeTestBizHawkConfig = Schema.decodeEffect(TestBizHawkConfigSchema);

function makeTestZip(entryName: string, content: Buffer, deflate: boolean): Buffer {
  const nameBuf = Buffer.from(entryName, "utf8");
  const payload = deflate ? deflateRawSync(content) : content;
  const method = deflate ? 8 : 0;
  const local = Buffer.alloc(30 + nameBuf.length);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(method, 8);
  local.writeUInt32LE(payload.length, 18);
  local.writeUInt32LE(content.length, 22);
  local.writeUInt16LE(nameBuf.length, 26);
  nameBuf.copy(local, 30);

  const cd = Buffer.alloc(46 + nameBuf.length);
  cd.writeUInt32LE(0x02014b50, 0);
  cd.writeUInt16LE(20, 4);
  cd.writeUInt16LE(20, 6);
  cd.writeUInt16LE(method, 10);
  cd.writeUInt32LE(payload.length, 20);
  cd.writeUInt32LE(content.length, 24);
  cd.writeUInt16LE(nameBuf.length, 28);
  cd.writeUInt32LE(0, 42);
  nameBuf.copy(cd, 46);

  const cdOffset = local.length + payload.length;
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(cdOffset, 16);
  return Buffer.concat([local, payload, cd, eocd]);
}

function frameMessage(json: string): Buffer {
  const wire = `${json}\n`;
  return Buffer.from(`${Buffer.byteLength(wire, "utf8")} ${wire}`, "utf8");
}

function parseSingleMessage(json: string) {
  const parser = new BizHawkFrameParser();
  return parser.push(frameMessage(json));
}

describe("BizHawk bridge schema, wire framing & preference persistence", () => {
  it("coalesces overlay frames until Lua is ready, then replays once after reconnect", () => {
    const queue = new OverlayOutbox();
    queue.latest = "first";
    expect(queue.take()).toBeNull();
    queue.ready();
    expect(queue.take()).toBe("first");
    for (let hp = 100; hp > 0; hp--) {
      queue.latest = `hp=${hp}`;
      expect(queue.take()).toBeNull();
    }
    const ack = parseSingleMessage('{"type":"overlay_ready"}');
    expect(ack.messages).toEqual([{ type: "overlay_ready" }]);
    queue.ready();
    expect(queue.take()).toBe("hp=1");
    queue.ready();
    expect(queue.take()).toBeNull();
    queue.reset();
    expect(queue.take()).toBeNull();
    queue.ready();
    expect(queue.take()).toBe("hp=1");
    expect(queue.take()).toBeNull();
  });

  it("validates exact UTF-8 byte-length prefixes and decodes restore/checkpoint failure messages", () => {
    const helloPayload = '{"type":"hello","system":"NDS","game":"game","frame":12}';
    const hello = parseSingleMessage(helloPayload);
    expect(hello.protocolError).toBeNull();
    expect(hello.messages).toEqual([{ type: "hello", system: "NDS", game: "game", frame: 12 }]);

    const badLenParser = new BizHawkFrameParser();
    const badLen = badLenParser.push(Buffer.from(`999 ${helloPayload}\n`, "utf8"));
    expect(badLen.messages).toHaveLength(0);

    const rawJsonParser = new BizHawkFrameParser();
    const rawJson = rawJsonParser.push(Buffer.from(`${helloPayload}\n`, "utf8"));
    expect(rawJson.messages).toHaveLength(0);
    expect(rawJson.droppedFrames).toBe(1);

    const restoreFail = parseSingleMessage(
      '{"type":"checkpoint_restore_failed","path":"C:/cp.state","message":"missing","reqId":null}',
    );
    expect(restoreFail.messages).toEqual([
      {
        type: "checkpoint_restore_failed",
        path: "C:/cp.state",
        message: "missing",
        reqId: null,
      },
    ]);

    const timedLoadFail = parseSingleMessage(
      '{"type":"checkpoint_restore_failed","path":"C:/cp.state","message":"expired","reqId":"load_2"}',
    );
    expect(timedLoadFail.messages).toEqual([
      {
        type: "checkpoint_restore_failed",
        path: "C:/cp.state",
        message: "expired",
        reqId: "load_2",
      },
    ]);

    const optionsData = parseSingleMessage(
      '{"type":"region_data","reqId":"reg_1","region":"options","epoch":2,"regionHash":"abcd","auxKey":null,"canEdit":true,"reason":null,"dataB64":"AQA="}',
    );
    expect(optionsData.messages).toEqual([
      {
        type: "region_data",
        reqId: "reg_1",
        region: "options",
        epoch: 2,
        regionHash: "abcd",
        auxKey: null,
        canEdit: true,
        reason: null,
        dataB64: "AQA=",
      },
    ]);

    const steadyRepel = parseSingleMessage(
      '{"type":"steady_repel_state","reqId":"repel_1","enabled":true,"applied":true,"pending":false,"repelSteps":250,"reason":null}',
    );
    expect(steadyRepel.messages).toEqual([
      {
        type: "steady_repel_state",
        reqId: "repel_1",
        enabled: true,
        applied: true,
        pending: false,
        repelSteps: 250,
        reason: null,
      },
    ]);

    const regionErrWithCode = parseSingleMessage(
      '{"type":"region_error","reqId":"reg_2","region":"pc_box_0","message":"Game memory changed","code":"cas_conflict"}',
    );
    expect(regionErrWithCode.messages).toEqual([
      {
        type: "region_error",
        reqId: "reg_2",
        region: "pc_box_0",
        message: "Game memory changed",
        code: "cas_conflict",
      },
    ]);

    const optionsErr = parseSingleMessage(
      '{"type":"region_error","reqId":"reg_2","region":"options","message":"Rejected Options write outside Battle Style bit.","code":"pre_write_rejected"}',
    );
    expect(optionsErr.messages).toEqual([
      {
        type: "region_error",
        reqId: "reg_2",
        region: "options",
        message: "Rejected Options write outside Battle Style bit.",
        code: "pre_write_rejected",
      },
    ]);
  });

  it("incrementally decodes split, coalesced, UTF-8, and RAM snapshot length-prefixed frames", () => {
    const parser = new BizHawkFrameParser();
    const snapJson = JSON.stringify({
      type: "ram_snapshot",
      profile: "cpud_rev0",
      epoch: 1,
      seq: 2,
      frame: 120,
      reason: "edge",
      saveValid: true,
      fieldActive: true,
      runningFieldMap: 1,
      trainer: { tid: 14295, sid: 16651, badges: 0, bossProgressMask: 0 },
      location: { mapHeaderId: 411, warpId: 0, x: 111, z: 870, facing: 1 },
      hasPokeballs: true,
      e4HealingItemCount: null,
      repelSteps: 0,
      partyB64: "AAAA",
      battle: null,
    });
    const deltaJson = JSON.stringify({
      type: "pc_boxes_delta",
      profile: "cpud_rev0",
      epoch: 1,
      seq: 3,
      frame: 120,
      full: false,
      currentBox: 0,
      boxNamesB64: null,
      boxes: [{ index: 0, dataB64: "AQID" }],
    });
    const frame1 = Buffer.from(`${Buffer.byteLength(snapJson, "utf8") + 1} ${snapJson}\n`, "utf8");
    const frame2 = Buffer.from(
      `${Buffer.byteLength(deltaJson, "utf8") + 1} ${deltaJson}\n`,
      "utf8",
    );
    const combined = Buffer.concat([frame1, frame2]);

    const part1 = parser.push(combined.subarray(0, 45));
    expect(part1.messages).toHaveLength(0);
    expect(part1.overflow).toBe(false);
    expect(part1.protocolError).toBeNull();

    const part2 = parser.push(combined.subarray(45));
    expect(part2.overflow).toBe(false);
    expect(part2.protocolError).toBeNull();
    expect(part2.messages).toHaveLength(2);
    expect(part2.messages[0]?.type).toBe("ram_snapshot");
    expect(part2.messages[1]?.type).toBe("pc_boxes_delta");

    const huge = parser.push(Buffer.from('999999 {"type":"heartbeat","frame":1}\n', "utf8"));
    expect(huge.overflow).toBe(true);

    // Three coalesced ~100 KiB baselines (>256 KiB combined) must drain without overflow.
    const bigBox = "A".repeat(5440);
    const bigDelta = JSON.stringify({
      type: "pc_boxes_delta",
      profile: "cpud_rev0",
      epoch: 1,
      seq: 1,
      frame: 10,
      full: true,
      currentBox: 0,
      boxNamesB64: null,
      boxes: Array.from({ length: 18 }, (_, index) => ({ index, dataB64: bigBox })),
    });
    const bigFrame = Buffer.from(
      `${Buffer.byteLength(bigDelta, "utf8") + 1} ${bigDelta}\n`,
      "utf8",
    );
    const burst = parser.push(Buffer.concat([bigFrame, bigFrame, bigFrame]));
    expect(burst.overflow).toBe(false);
    expect(burst.protocolError).toBeNull();
    expect(burst.messages).toHaveLength(3);

    // Corrupted length-prefixed payload must surface a protocol error so RESYNC is requested.
    const bad = parser.push(Buffer.from("12 {not-json!!}\n", "utf8"));
    expect(bad.protocolError).not.toBeNull();

    expect(
      parseSingleMessage(snapJson.replace("cpud_rev0", "cpue_rev0")).messages[0],
    ).toMatchObject({
      type: "ram_snapshot",
      profile: "cpue_rev0",
    });

    // FRLG snapshots and encrypted Bag responses share a wire format.
    const bprdSnap = JSON.stringify({
      type: "ram_snapshot",
      profile: "bprd_rev0",
      epoch: 2,
      seq: 1,
      frame: 240,
      reason: "init",
      saveValid: true,
      fieldActive: true,
      inOverworld: true,
      trainer: { tid: 23371, sid: 2117, badges: 255, bossProgressMask: 0 },
      location: { mapGroup: 3, mapNum: 0, x: 5, y: 4 },
      hasPokeballs: true,
      e4HealingItemCount: null,
      repelSteps: 0,
      partyCount: 1,
      partyB64: "AAAA",
      battle: null,
    });
    expect(
      parseSingleMessage(bprdSnap.replace("bprd_rev0", "bpre_rev0")).messages[0],
    ).toMatchObject({
      type: "ram_snapshot",
      profile: "bpre_rev0",
    });
    const bprdBag = JSON.stringify({
      type: "region_data",
      reqId: "reg_1",
      region: "bag",
      epoch: 2,
      regionHash: "abc_17857",
      auxKey: 0x45c1,
      canEdit: true,
      reason: null,
      dataB64: "AAAA",
    });
    const bprdCombined = Buffer.concat([
      Buffer.from(`${Buffer.byteLength(bprdSnap, "utf8") + 1} ${bprdSnap}\n`, "utf8"),
      Buffer.from(`${Buffer.byteLength(bprdBag, "utf8") + 1} ${bprdBag}\n`, "utf8"),
    ]);
    const bprdParsed = parser.push(bprdCombined);
    expect(bprdParsed.overflow).toBe(false);
    expect(bprdParsed.protocolError).toBeNull();
    expect(bprdParsed.messages).toHaveLength(2);
    expect(bprdParsed.messages[0]).toMatchObject({ type: "ram_snapshot", profile: "bprd_rev0" });
    expect(bprdParsed.messages[1]).toMatchObject({
      type: "region_data",
      region: "bag",
      auxKey: 0x45c1,
    });
  });

  it.effect(
    "preserves custom Save RAM paths, omitted SoundEnabled, and hotkeys while stripping attempt RecentRoms",
    () =>
      Effect.gen(function* () {
        const root = yield* Effect.tryPromise(() => mkdtemp(join(tmpdir(), "lockin-bh-prefs-")));
        try {
          const bizhawkDir = join(root, "bizhawk");
          const dataDir = join(root, "data");
          const attempt1Dir = join(dataDir, "attempt-1");
          const attempt2Dir = join(dataDir, "attempt-2");
          yield* Effect.tryPromise(() => mkdir(bizhawkDir, { recursive: true }));

          const fakeExe = join(bizhawkDir, "EmuHawk.exe");
          yield* Effect.tryPromise(() => writeFile(fakeExe, "", "utf8"));
          yield* Effect.tryPromise(() =>
            writeFile(
              join(bizhawkDir, "config.ini"),
              JSON.stringify({
                HotkeyBindings: { "Fast Forward": "Tab" },
                PathEntries: {
                  Paths: [{ System: "NDS", Type: "Save RAM", Path: "D:/CustomSaves" }],
                },
              }),
              "utf8",
            ),
          );

          const snap1 = yield* prepareAttemptBizHawkConfig(fakeExe, dataDir, attempt1Dir, true);

          const editedRaw = yield* Effect.tryPromise(() =>
            readFile(snap1.attemptConfigPath, "utf8"),
          );
          const edited = yield* decodeTestBizHawkConfig(editedRaw);
          expect(edited.RunLuaDuringTurbo).toBe(true);
          yield* Effect.tryPromise(() =>
            writeFile(
              snap1.attemptConfigPath,
              JSON.stringify({
                ...edited,
                HotkeyBindings: { "Fast Forward": "Shift+Tab" },
                RecentRoms: ["C:/attempt-1/game.nds"],
              }),
              "utf8",
            ),
          );

          yield* syncBackBizHawkPreferences(snap1);

          const prefsRaw = yield* Effect.tryPromise(() => readFile(snap1.prefsPath, "utf8"));
          const prefsCfg = yield* decodeTestBizHawkConfig(prefsRaw);
          expect(prefsCfg.HotkeyBindings?.["Fast Forward"]).toBe("Shift+Tab");
          expect(prefsCfg.SoundEnabled).toBeUndefined();
          expect(prefsCfg.RunLuaDuringTurbo).toBeUndefined();
          expect(prefsCfg.RecentRoms).toBeUndefined();
          const restoredPath = prefsCfg.PathEntries?.Paths.find(
            (p) => p.System === "NDS" && p.Type === "Save RAM",
          );
          expect(restoredPath?.Path).toBe("D:/CustomSaves");

          const snap2 = yield* prepareAttemptBizHawkConfig(fakeExe, dataDir, attempt2Dir, false);
          const secondRaw = yield* Effect.tryPromise(() =>
            readFile(snap2.attemptConfigPath, "utf8"),
          );
          const secondCfg = yield* decodeTestBizHawkConfig(secondRaw);
          expect(secondCfg.HotkeyBindings?.["Fast Forward"]).toBe("Shift+Tab");
          const att2Save = secondCfg.PathEntries?.Paths.find(
            (p) => p.System === "NDS" && p.Type === "Save RAM",
          );
          expect(att2Save?.Path).toBe(join(attempt2Dir, "saves"));
        } finally {
          yield* Effect.tryPromise(() => rm(root, { recursive: true, force: true }));
        }
      }),
  );

  it.effect(
    "preserves user renderer preferences on fresh launch and aligns per-checkpoint SyncSettings without clobbering global prefs",
    () =>
      Effect.gen(function* () {
        const root = yield* Effect.tryPromise(() => mkdtemp(join(tmpdir(), "lockin-bh-sync-")));
        try {
          const bizhawkDir = join(root, "bizhawk");
          const dataDir = join(root, "data");
          const attempt1Dir = join(dataDir, "attempt-1");
          const attempt2Dir = join(dataDir, "attempt-2");
          yield* Effect.tryPromise(() => mkdir(bizhawkDir, { recursive: true }));

          const fakeExe = join(bizhawkDir, "EmuHawk.exe");
          yield* Effect.tryPromise(() => writeFile(fakeExe, "", "utf8"));
          const ndsKey = "BizHawk.Emulation.Cores.Consoles.Nintendo.NDS.NDS";
          const ndsType =
            "BizHawk.Emulation.Cores.Consoles.Nintendo.NDS.NDS+NDSSyncSettings, BizHawk.Emulation.Cores";
          yield* Effect.tryPromise(() =>
            writeFile(
              join(bizhawkDir, "config.ini"),
              JSON.stringify({
                CoreSyncSettings: {
                  [ndsKey]: {
                    $type: ndsType,
                    ThreeDeeRenderer: 2,
                    GLScaleFactor: 3,
                    ThreadedRendering: true,
                  },
                },
              }),
              "utf8",
            ),
          );

          // Fresh launch preserves the user's chosen OpenGL renderer settings untouched.
          const freshSnap = yield* prepareAttemptBizHawkConfig(
            fakeExe,
            dataDir,
            attempt1Dir,
            false,
          );
          const freshRaw = yield* Effect.tryPromise(() =>
            readFile(freshSnap.attemptConfigPath, "utf8"),
          );
          const freshCfg = yield* decodeTestBizHawkConfig(freshRaw);
          expect(freshCfg.CoreSyncSettings?.[ndsKey]?.ThreeDeeRenderer).toBe(2);
          expect(freshCfg.CoreSyncSettings?.[ndsKey]?.GLScaleFactor).toBe(3);

          // Restoring a checkpoint saved with Software 3D (0) aligns attempt config to the state.
          const cpPath = join(root, "software.state");
          const stateSyncJson = JSON.stringify({
            o: {
              $type: ndsType,
              ThreeDeeRenderer: 0,
              GLScaleFactor: 1,
              ThreadedRendering: true,
            },
          });
          yield* Effect.tryPromise(() =>
            writeFile(
              cpPath,
              makeTestZip("SyncSettings.json", Buffer.from(stateSyncJson, "utf8"), true),
            ),
          );
          const parsedSync = yield* Effect.promise(() => readCheckpointSyncSettings(cpPath));
          expect(parsedSync?.coreKey).toBe(ndsKey);

          const restoreSnap = yield* prepareAttemptBizHawkConfig(
            fakeExe,
            dataDir,
            attempt2Dir,
            false,
            cpPath,
          );
          const restoreRaw = yield* Effect.tryPromise(() =>
            readFile(restoreSnap.attemptConfigPath, "utf8"),
          );
          const restoreCfg = yield* decodeTestBizHawkConfig(restoreRaw);
          expect(restoreCfg.CoreSyncSettings?.[ndsKey]?.ThreeDeeRenderer).toBe(0);
          expect(restoreCfg.CoreSyncSettings?.[ndsKey]?.GLScaleFactor).toBe(1);
          // Newtonsoft.Json requires $type to remain the first key in the serialized object.
          expect(restoreRaw.indexOf('"$type"')).toBeLessThan(
            restoreRaw.indexOf('"ThreeDeeRenderer"'),
          );

          // Exiting without changing sync settings restores global ThreeDeeRenderer: 2 in prefs.
          yield* syncBackBizHawkPreferences(restoreSnap);
          const prefsRaw = yield* Effect.tryPromise(() => readFile(restoreSnap.prefsPath, "utf8"));
          const prefsCfg = yield* decodeTestBizHawkConfig(prefsRaw);
          expect(prefsCfg.CoreSyncSettings?.[ndsKey]?.ThreeDeeRenderer).toBe(2);
          expect(prefsCfg.CoreSyncSettings?.[ndsKey]?.GLScaleFactor).toBe(3);
        } finally {
          yield* Effect.tryPromise(() => rm(root, { recursive: true, force: true }));
        }
      }),
  );

  it.effect("fails explicitly instead of wiping a corrupted bizhawk-preferences.ini", () =>
    Effect.gen(function* () {
      const root = yield* Effect.tryPromise(() => mkdtemp(join(tmpdir(), "lockin-bh-corrupt-")));
      try {
        const bizhawkDir = join(root, "bizhawk");
        const dataDir = join(root, "data");
        yield* Effect.tryPromise(() => mkdir(bizhawkDir, { recursive: true }));
        yield* Effect.tryPromise(() => mkdir(dataDir, { recursive: true }));
        const fakeExe = join(bizhawkDir, "EmuHawk.exe");
        yield* Effect.tryPromise(() => writeFile(fakeExe, "", "utf8"));
        yield* Effect.tryPromise(() =>
          writeFile(join(dataDir, "bizhawk-preferences.ini"), "{ invalid json", "utf8"),
        );

        const exit = yield* Effect.exit(
          prepareAttemptBizHawkConfig(fakeExe, dataDir, join(dataDir, "att-1"), false),
        );
        expect(Exit.isFailure(exit)).toBe(true);
      } finally {
        yield* Effect.tryPromise(() => rm(root, { recursive: true, force: true }));
      }
    }),
  );

  it("leaves zero partial DB rows on failed challenge creation and releases session lock on failed launch", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "lockin-svc-guard-"));
    const svc = new LockinService(dataDir);
    try {
      await svc.init();
      const romPath = join(dataDir, "clean.gba");
      const romBytes = new Uint8Array(0xc0);
      const title = "POKEMON FIRE";
      const code = "BPRD";
      for (let i = 0; i < title.length; i++) romBytes[0xa0 + i] = title.charCodeAt(i);
      for (let i = 0; i < code.length; i++) romBytes[0xac + i] = code.charCodeAt(i);
      romBytes[0xb0] = "0".charCodeAt(0);
      romBytes[0xb1] = "1".charCodeAt(0);
      let sum = 0;
      for (let i = 0xa0; i <= 0xbc; i++) sum += romBytes[i] ?? 0;
      romBytes[0xbd] = -(sum + 0x19) & 0xff;
      await writeFile(romPath, romBytes);

      await expect(
        svc.createChallenge({
          name: "Should Roll Back",
          mode: "solo",
          romPath,
          presetPath: join(dataDir, "missing.rnqs"),
          randomizeFirstAttempt: true,
          rules: DEFAULT_RUN_RULES,
        }),
      ).rejects.toThrow(/PokeRandoZX\.jar/i);
      expect(await svc.listChallenges()).toHaveLength(0);

      const { attempt } = await svc.createChallenge({
        name: "Clean GBA",
        mode: "solo",
        romPath,
        presetPath: null,
        randomizeFirstAttempt: false,
        rules: DEFAULT_RUN_RULES,
      });
      await svc.saveSettings({
        bizhawkPath: join(dataDir, "missing-EmuHawk.exe"),
        randomizerJarPath: null,
        javaPath: "java",
        syncServerUrl: DEFAULT_SYNC_SERVER_URL,
        hideUnseenTrainerPokemon: true,
        showStatusEffects: false,
        showAbilitiesAndItems: false,
        spriteStyle: "gen5-animated",
        overlayMode: "auto",
        autoCheckpointEnabled: true,
        autoCheckpointIntervalMinutes: 5,
        autoCheckpointOnMilestones: true,
        autoCheckpointMaxCount: 5,
      });

      await expect(svc.launchAttempt(attempt.id)).rejects.toThrow(/not found/i);
      await expect(svc.launchAttempt(attempt.id)).rejects.toThrow(/not found/i);
    } finally {
      await svc.dispose();
      await rm(dataDir, { recursive: true, force: true });
    }
  });
});
