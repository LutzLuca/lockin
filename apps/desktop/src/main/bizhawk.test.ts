import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Exit, Option, Schema } from "effect";
import {
  BizHawkFrameParser,
  parseBizHawkBridgeLine,
  prepareAttemptBizHawkConfig,
  syncBackBizHawkPreferences,
} from "./bizhawk.ts";
import { LockinService } from "./service.ts";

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

describe("BizHawk bridge schema, wire framing & preference persistence", () => {
  it("validates exact UTF-8 byte-length prefixes and decodes restore/checkpoint failure messages", () => {
    const helloPayload = '{"type":"hello","system":"NDS","game":"game","frame":12}';
    const hello = parseBizHawkBridgeLine(
      `${Buffer.byteLength(helloPayload, "utf8")} ${helloPayload}`,
    );
    expect(Option.isSome(hello)).toBe(true);
    if (Option.isSome(hello)) {
      expect(hello.value).toEqual({ type: "hello", system: "NDS", game: "game", frame: 12 });
    }

    expect(Option.isNone(parseBizHawkBridgeLine(`999 ${helloPayload}`))).toBe(true);

    const restoreFailPayload =
      '{"type":"checkpoint_restore_failed","path":"C:/cp.state","message":"missing"}';
    const restoreFail = parseBizHawkBridgeLine(
      `${Buffer.byteLength(restoreFailPayload, "utf8") + 1} ${restoreFailPayload}`,
    );
    expect(Option.isSome(restoreFail)).toBe(true);
    if (Option.isSome(restoreFail)) {
      expect(restoreFail.value.type).toBe("checkpoint_restore_failed");
    }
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
      trainer: { tid: 14295, sid: 16651, badges: 0 },
      location: { mapHeaderId: 411, warpId: 0, x: 111, z: 870, facing: 1 },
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
          const edited = yield* Schema.decodeUnknownEffect(TestBizHawkConfigSchema)(editedRaw);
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
          const prefsCfg = yield* Schema.decodeUnknownEffect(TestBizHawkConfigSchema)(prefsRaw);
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
          const secondCfg = yield* Schema.decodeUnknownEffect(TestBizHawkConfigSchema)(secondRaw);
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
    "forces melonDS Software 3D renderer (0) when preferences contain OpenGL 3D renderer (1/2)",
    () =>
      Effect.gen(function* () {
        const root = yield* Effect.tryPromise(() => mkdtemp(join(tmpdir(), "lockin-bh-nds3d-")));
        try {
          const bizhawkDir = join(root, "bizhawk");
          const dataDir = join(root, "data");
          const attemptDir = join(dataDir, "attempt-nds");
          yield* Effect.tryPromise(() => mkdir(bizhawkDir, { recursive: true }));

          const fakeExe = join(bizhawkDir, "EmuHawk.exe");
          yield* Effect.tryPromise(() => writeFile(fakeExe, "", "utf8"));
          const ndsKey = "BizHawk.Emulation.Cores.Consoles.Nintendo.NDS.NDS";
          yield* Effect.tryPromise(() =>
            writeFile(
              join(bizhawkDir, "config.ini"),
              JSON.stringify({
                CoreSyncSettings: {
                  [ndsKey]: {
                    $type:
                      "BizHawk.Emulation.Cores.Consoles.Nintendo.NDS.NDS+NDSSyncSettings, BizHawk.Emulation.Cores",
                    ThreeDeeRenderer: 2,
                    GLScaleFactor: 3,
                    ThreadedRendering: true,
                  },
                },
              }),
              "utf8",
            ),
          );

          const snap = yield* prepareAttemptBizHawkConfig(fakeExe, dataDir, attemptDir, false);
          const raw = yield* Effect.tryPromise(() => readFile(snap.attemptConfigPath, "utf8"));
          const parsed = yield* Schema.decodeUnknownEffect(TestBizHawkConfigSchema)(raw);
          const ndsSync = parsed.CoreSyncSettings?.[ndsKey];
          expect(ndsSync?.ThreeDeeRenderer).toBe(0);
          expect(ndsSync?.GLScaleFactor).toBe(1);
          expect(ndsSync?.ThreadedRendering).toBe(true);
          // Newtonsoft.Json requires $type to remain the first key in the serialized object.
          expect(raw.indexOf('"$type"')).toBeLessThan(raw.indexOf('"ThreeDeeRenderer"'));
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
        }),
      ).rejects.toThrow(/PokeRandoZX\.jar/i);
      expect(await svc.listChallenges()).toHaveLength(0);

      const { attempt } = await svc.createChallenge({
        name: "Clean GBA",
        mode: "solo",
        romPath,
        presetPath: null,
        randomizeFirstAttempt: false,
      });
      await svc.saveSettings({
        bizhawkPath: join(dataDir, "missing-EmuHawk.exe"),
        randomizerJarPath: null,
        javaPath: "java",
      });

      await expect(svc.launchAttempt(attempt.id)).rejects.toThrow(/not found/i);
      await expect(svc.launchAttempt(attempt.id)).rejects.toThrow(/not found/i);
    } finally {
      await svc.dispose();
      await rm(dataDir, { recursive: true, force: true });
    }
  });
});
