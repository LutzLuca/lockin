import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Exit, Option, Schema } from "effect";
import {
  parseBizHawkBridgeLine,
  prepareAttemptBizHawkConfig,
  syncBackBizHawkPreferences,
} from "./bizhawk.ts";
import { LockinService } from "./service.ts";

const TestBizHawkConfigSchema = Schema.fromJsonString(
  Schema.Struct({
    SoundEnabled: Schema.optional(Schema.Boolean),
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
