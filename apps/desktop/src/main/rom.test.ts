import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Exit } from "effect";
import { inspectRomFile, parseGbaHeader, parseNdsHeader } from "./rom.ts";

function buildGbaHeader(title: string, gameCode: string, makerCode: string, revision: number) {
  const buf = new Uint8Array(0xc0);
  for (let i = 0; i < title.length; i++) buf[0xa0 + i] = title.charCodeAt(i);
  for (let i = 0; i < gameCode.length; i++) buf[0xac + i] = gameCode.charCodeAt(i);
  for (let i = 0; i < makerCode.length; i++) buf[0xb0 + i] = makerCode.charCodeAt(i);
  buf[0xbc] = revision;
  let sum = 0;
  for (let i = 0xa0; i <= 0xbc; i++) sum += buf[i] ?? 0;
  buf[0xbd] = -(sum + 0x19) & 0xff;
  return buf;
}

function buildNdsHeader(title: string, gameCode: string, makerCode: string, revision: number) {
  const buf = new Uint8Array(0x160);
  for (let i = 0; i < title.length; i++) buf[i] = title.charCodeAt(i);
  for (let i = 0; i < gameCode.length; i++) buf[0x0c + i] = gameCode.charCodeAt(i);
  for (let i = 0; i < makerCode.length; i++) buf[0x10 + i] = makerCode.charCodeAt(i);
  buf[0x1e] = revision;
  return buf;
}

describe("ROM header parsing", () => {
  it("recognizes German FireRed (BPRD) and German Emerald (BPED) GBA headers", () => {
    const fireRed = parseGbaHeader(buildGbaHeader("POKEMON FIRE", "BPRD", "01", 0));
    expect(fireRed).toEqual({
      headerTitle: "POKEMON FIRE",
      gameCode: "BPRD",
      makerCode: "01",
      revision: 0,
      gameId: "firered",
      language: "de",
    });

    const emerald = parseGbaHeader(buildGbaHeader("POKEMON EMER", "BPED", "01", 0));
    expect(emerald?.gameId).toBe("emerald");
    expect(emerald?.language).toBe("de");
  });

  it("rejects GBA headers with an invalid complement checksum", () => {
    const bad = buildGbaHeader("POKEMON FIRE", "BPRD", "01", 0);
    bad[0xbd] = ((bad[0xbd] ?? 0) + 1) & 0xff;
    expect(parseGbaHeader(bad)).toBeNull();
  });

  it("recognizes German Platinum (CPUD) and distinguishes US (IREO) vs German (IRED) Black 2", () => {
    const platinum = parseNdsHeader(buildNdsHeader("POKEMON PL", "CPUD", "01", 0));
    expect(platinum).toEqual({
      headerTitle: "POKEMON PL",
      gameCode: "CPUD",
      makerCode: "01",
      revision: 0,
      gameId: "platinum",
      language: "de",
    });

    const b2Us = parseNdsHeader(buildNdsHeader("POKEMON B2", "IREO", "01", 0));
    expect(b2Us?.gameId).toBe("black2");
    expect(b2Us?.language).toBe("en");

    const b2De = parseNdsHeader(buildNdsHeader("POKEMON B2", "IRED", "01", 0));
    expect(b2De?.gameId).toBe("black2");
    expect(b2De?.language).toBe("de");
  });

  it.effect("rejects truncated NDS files smaller than 0x160 bytes", () =>
    Effect.gen(function* () {
      const dir = yield* Effect.tryPromise(() => mkdtemp(join(tmpdir(), "lockin-rom-trunc-")));
      try {
        const truncatedPath = join(dir, "truncated.nds");
        const header = buildNdsHeader("POKEMON PL", "CPUD", "01", 0).subarray(0, 0xd0);
        yield* Effect.tryPromise(() => writeFile(truncatedPath, header));
        const exit = yield* Effect.exit(inspectRomFile(truncatedPath));
        expect(Exit.isFailure(exit)).toBe(true);
      } finally {
        yield* Effect.tryPromise(() => rm(dir, { recursive: true, force: true }));
      }
    }),
  );
});
