import { deflateRawSync } from "node:zlib";
import { MEMORY_PROFILE_IDS } from "@lockin/domain";
import { describe, expect, it } from "vitest";
import { BIZHAWK_BRIDGE_PROFILES } from "../../src/main/bizhawk.ts";
import { diffRecordedEvents, replayWireTrace, type RecordedBenchEvent } from "./replay.ts";
import { inspectBk2PlaybackBuffer, readBridgeProfileSource } from "./run.ts";
import {
  parseWireTraceNdjson,
  serializeWireTrace,
  type BenchTraceChunk,
  type BenchTraceHeader,
} from "./trace.ts";

function buildTestZip(
  entries: readonly { readonly name: string; readonly data: Buffer; readonly deflate?: boolean }[],
): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, "utf8");
    const method = entry.deflate ? 8 : 0;
    const payload = entry.deflate ? deflateRawSync(entry.data) : entry.data;
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(method, 8);
    lh.writeUInt32LE(payload.length, 18);
    lh.writeUInt32LE(entry.data.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    localParts.push(lh, nameBuf, payload);
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(method, 10);
    cd.writeUInt32LE(payload.length, 20);
    cd.writeUInt32LE(entry.data.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt32LE(offset, 42);
    centralParts.push(cd, nameBuf);
    offset += lh.length + nameBuf.length + payload.length;
  }
  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...localParts, centralBuf, eocd]);
}

function frameMsg(payload: Record<string, unknown>): Buffer {
  const line = `${JSON.stringify(payload)}\n`;
  return Buffer.from(`${Buffer.byteLength(line, "utf8")} ${line}`, "utf8");
}

describe("bridge benchmark utilities", () => {
  it.each(MEMORY_PROFILE_IDS)(
    "replays %s with the same Lua profile as the desktop",
    async (profile) => {
      expect(await readBridgeProfileSource(profile)).toBe(
        BIZHAWK_BRIDGE_PROFILES[profile].luaSource,
      );
    },
  );

  it("inspects .bk2 Input Log frames and SyncSettings via shared ZIP helpers", () => {
    const zip = buildTestZip([
      {
        name: "Input Log.txt",
        data: Buffer.from("LogKey:#A|\r\n[Input]\r\n|.|\r\n|A|\r\n[/Input]\r\n", "utf8"),
        deflate: true,
      },
      {
        name: "SyncSettings.json",
        data: Buffer.from(
          JSON.stringify({ o: { $type: "Core.NDS+Sync, Cores", UseRealBIOS: true } }),
          "utf8",
        ),
      },
    ]);
    const info = inspectBk2PlaybackBuffer(zip);
    expect(info.inputFrames).toBe(2);
    expect(info.syncSettings).toEqual({
      coreKey: "Core.NDS",
      syncSettings: { $type: "Core.NDS+Sync, Cores", UseRealBIOS: true },
    });
    expect(() => inspectBk2PlaybackBuffer(Buffer.alloc(10))).toThrow(/Input Log/);
  });

  it("replays chunked NDJSON traces and catches full-payload mismatches + frame drift", () => {
    const header: BenchTraceHeader = {
      kind: "header",
      version: 1,
      profile: "bprd_rev0",
      mode: "current",
      movieName: "fr-smoke",
      movieFrames: 120,
      romPath: null,
      startedAtMs: 1_700_000_000_000,
    };
    const combined = Buffer.concat([
      frameMsg({ type: "hello", system: "GBA", game: "FireRed DE", frame: 1 }),
      frameMsg({ type: "heartbeat", frame: 60 }),
      frameMsg({
        type: "ram_snapshot",
        profile: "bprd_rev0",
        epoch: 1,
        seq: 1,
        frame: 60,
        reason: "init",
        saveValid: true,
        fieldActive: true,
        inOverworld: true,
        trainer: { tid: 123, sid: 456, badges: 1, bossProgressMask: 0 },
        location: { mapGroup: 3, mapNum: 19, x: 5, y: 5 },
        hasPokeballs: true,
        e4HealingItemCount: null,
        repelSteps: 0,
        partyCount: 0,
        partyB64: null,
        battle: null,
      }),
    ]);
    const mid = Math.floor(combined.length / 2);
    const chunks: readonly BenchTraceChunk[] = [
      {
        kind: "chunk",
        elapsedNs: 1_000_000,
        dataB64: combined.subarray(0, mid).toString("base64"),
      },
      { kind: "chunk", elapsedNs: 2_000_000, dataB64: combined.subarray(mid).toString("base64") },
    ];
    const parsed = parseWireTraceNdjson(serializeWireTrace(header, chunks));
    const summary = replayWireTrace({
      profile: "bprd_rev0",
      chunks: parsed.chunks,
      romProfile: null,
      iterations: 2,
    });
    expect(summary.totalMessages).toBe(3);
    expect(summary.parserDrops).toBe(0);
    expect(summary.events.some((e) => e.payload.type === "badges_updated")).toBe(true);

    // Payload fields (shiny, link ID) and frame drift must be checked strictly.
    const badgePayload = {
      type: "badges_updated",
      badgeCount: 1,
      badgesMask: 1,
      areaKey: "frlg:loc:101",
      areaName: "ROUTE 1",
    } as const;
    const evA: RecordedBenchEvent = { frame: 100, payload: badgePayload };
    const shifted = diffRecordedEvents([evA], [{ ...evA, frame: 105 }]);
    expect(shifted.equal).toBe(true);
    expect(shifted.frameDrifts).toHaveLength(1);

    const mutated = diffRecordedEvents(
      [evA],
      [{ frame: 100, payload: { ...badgePayload, badgesMask: 3 } }],
    );
    expect(mutated.equal).toBe(false);
    expect(mutated.payloadDifferences).toHaveLength(1);
  });
});
