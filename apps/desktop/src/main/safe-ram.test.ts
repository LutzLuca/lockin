import { describe, expect, it } from "vitest";
import {
  applySafeRegionEdit,
  buildUndoPatches,
  serializeRegionReadCommand,
  serializeRegionWriteCommand,
  type SafeRamRegionClient,
  type SafeRamRegionReadResult,
  type SafeRamWriteParams,
} from "./safe-ram.ts";

describe("safe-ram region serialization, undo patches, and edit pipeline", () => {
  it("serializes READ_REGION and WRITE_REGION commands and rejects malformed or overlapping patches", () => {
    expect(serializeRegionReadCommand("reg_1", "bag")).toBe("READ_REGION:reg_1|bag");

    const cmd = serializeRegionWriteCommand("reg_2", {
      region: "options",
      expectedEpoch: 3,
      expectedHash: "deadbeef_45c1",
      patches: [{ offset: 0, bytes: Uint8Array.from([0x41, 0x00]) }],
    });
    expect(cmd).toBe("WRITE_REGION:reg_2|options|3|deadbeef_45c1|0:QQA=");

    const multiCmd = serializeRegionWriteCommand("reg_3", {
      region: "bag",
      expectedEpoch: 1,
      expectedHash: "hash1",
      patches: [
        { offset: 0, bytes: Uint8Array.from([1, 2, 3, 4]) },
        { offset: 8, bytes: Uint8Array.from([5, 6]) },
      ],
    });
    expect(multiCmd).toBe("WRITE_REGION:reg_3|bag|1|hash1|0:AQIDBA==|8:BQY=");

    expect(() =>
      serializeRegionWriteCommand("reg_4", {
        region: "bag",
        expectedEpoch: -1,
        expectedHash: "hash1",
        patches: [],
      }),
    ).toThrow();

    expect(() =>
      serializeRegionWriteCommand("reg_5", {
        region: "bag",
        expectedEpoch: 1,
        expectedHash: "hash1",
        patches: [
          { offset: 4, bytes: Uint8Array.from([1, 2, 3, 4]) },
          { offset: 6, bytes: Uint8Array.from([5, 6]) },
        ],
      }),
    ).toThrow(/Overlapping/);

    expect(() =>
      serializeRegionWriteCommand("reg_6", {
        region: "bag",
        expectedEpoch: 1,
        expectedHash: "hash1",
        patches: [{ offset: 0, bytes: new Uint8Array(0) }],
      }),
    ).toThrow(/empty/);
  });

  it("extracts exact byte-level undo patches and executes read->patch->CAS write via applySafeRegionEdit", async () => {
    const original = Buffer.from([0x01, 0x00, 0x10, 0x20, 0x30, 0x40]);
    const written: SafeRamWriteParams[] = [];
    const afterBuf = Buffer.from([0x41, 0x00, 0x10, 0x20, 0x30, 0x40]);

    const client: SafeRamRegionClient = {
      readRegion: () =>
        Promise.resolve({
          region: "options",
          epoch: 5,
          regionHash: "h_orig",
          auxKey: null,
          canEdit: true,
          reason: null,
          bytes: original,
        }),
      writeRegion: (params) => {
        written.push(params);
        return Promise.resolve({
          region: "options",
          epoch: 5,
          regionHash: "h_next",
          auxKey: null,
          canEdit: true,
          reason: null,
          bytes: afterBuf,
        });
      },
    };

    const res = await applySafeRegionEdit({
      client,
      region: "options",
      computePatches: () => [{ offset: 0, bytes: Uint8Array.from([0x41, 0x00]) }],
    });

    expect(res.changed).toBe(true);
    expect(written).toHaveLength(1);
    expect(written[0]?.expectedEpoch).toBe(5);
    expect(written[0]?.expectedHash).toBe("h_orig");
    expect(res.after.regionHash).toBe("h_next");
    expect(res.undoPatches).toEqual([{ offset: 0, bytes: Uint8Array.from([0x01, 0x00]) }]);

    expect(() =>
      buildUndoPatches(original, [{ offset: 5, bytes: Uint8Array.from([1, 2]) }]),
    ).toThrow(/exceeds region buffer size/);
  });

  it("skips writes on no-op patches and respects throwIfUneditable=false", async () => {
    let writeCount = 0;
    const lockedRead: SafeRamRegionReadResult = {
      region: "bag",
      epoch: 2,
      regionHash: null,
      auxKey: null,
      canEdit: false,
      reason: "Finish the current battle first.",
      bytes: null,
    };
    const client: SafeRamRegionClient = {
      readRegion: () => Promise.resolve(lockedRead),
      writeRegion: () => {
        writeCount += 1;
        return Promise.resolve(lockedRead);
      },
    };

    await expect(
      applySafeRegionEdit({
        client,
        region: "bag",
        computePatches: () => [{ offset: 0, bytes: Uint8Array.from([1]) }],
      }),
    ).rejects.toThrow("Finish the current battle first.");

    const soft = await applySafeRegionEdit({
      client,
      region: "bag",
      computePatches: () => [{ offset: 0, bytes: Uint8Array.from([1]) }],
      throwIfUneditable: false,
    });
    expect(soft.changed).toBe(false);
    expect(writeCount).toBe(0);
  });

  it("rejects silent unapplied writes and protects undo snapshots from in-place buffer mutations", async () => {
    const initial = Buffer.from([0x01, 0x00]);
    const silentRejectClient: SafeRamRegionClient = {
      readRegion: () =>
        Promise.resolve({
          region: "options",
          epoch: 1,
          regionHash: "h1",
          auxKey: null,
          canEdit: true,
          reason: null,
          bytes: Buffer.from(initial),
        }),
      writeRegion: () =>
        Promise.resolve({
          region: "options",
          epoch: 1,
          regionHash: "h1",
          auxKey: null,
          canEdit: true,
          reason: null,
          bytes: Buffer.from([0x01, 0x00]),
        }),
    };

    await expect(
      applySafeRegionEdit({
        client: silentRejectClient,
        region: "options",
        computePatches: () => [{ offset: 0, bytes: Uint8Array.from([0x41, 0x00]) }],
      }),
    ).rejects.toThrow(/did not take effect/);

    const appliedClient: SafeRamRegionClient = {
      readRegion: () =>
        Promise.resolve({
          region: "options",
          epoch: 1,
          regionHash: "h1",
          auxKey: null,
          canEdit: true,
          reason: null,
          bytes: Buffer.from([0x01, 0x00]),
        }),
      writeRegion: () =>
        Promise.resolve({
          region: "options",
          epoch: 1,
          regionHash: "h2",
          auxKey: null,
          canEdit: true,
          reason: null,
          bytes: Buffer.from([0x41, 0x00]),
        }),
    };

    const res = await applySafeRegionEdit({
      client: appliedClient,
      region: "options",
      computePatches: ({ bytes }) => {
        bytes[0] = 0x41;
        return [{ offset: 0, bytes: bytes.subarray(0, 2) }];
      },
    });
    expect(res.before.bytes).toEqual(Buffer.from([0x01, 0x00]));
    expect(res.undoPatches).toEqual([{ offset: 0, bytes: Uint8Array.from([0x01, 0x00]) }]);
  });
});
