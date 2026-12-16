import { describe, expect, it } from "vitest";
import {
  SafeRamError,
  applySafeRegionEdit,
  buildUndoPatches,
  formatSafeRamRegionLabel,
  isSafeRamError,
  pcBoxRegionName,
  serializeRegionReadCommand,
  serializeRegionWriteCommand,
  serializeSetSteadyRepelCommand,
  undoSafeRegionEdit,
  type SafeRamRegionClient,
  type SafeRamRegionReadResult,
  type SafeRamWriteParams,
} from "./safe-ram.ts";

describe("safe-ram region serialization, undo patches, and edit pipeline", () => {
  it("serializes READ_REGION and WRITE_REGION commands and rejects malformed or overlapping patches", () => {
    expect(serializeRegionReadCommand("reg_1", "bag")).toBe("READ_REGION:reg_1|bag");
    expect(serializeRegionReadCommand("reg_repel", "repel")).toBe("READ_REGION:reg_repel|repel");
    expect(formatSafeRamRegionLabel("repel")).toBe("Repel");
    expect(serializeSetSteadyRepelCommand("repel_1", true)).toBe("SET_STEADY_REPEL:repel_1|1");
    expect(serializeSetSteadyRepelCommand("repel_2", false)).toBe("SET_STEADY_REPEL:repel_2|0");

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

  it("supports party/pc_box region names and executes CAS-guarded undoSafeRegionEdit", async () => {
    expect(pcBoxRegionName(0)).toBe("pc_box_0");
    expect(pcBoxRegionName(17)).toBe("pc_box_17");
    expect(() => pcBoxRegionName(-1)).toThrow(/Invalid PC box/);
    expect(pcBoxRegionName(23)).toBe("pc_box_23");
    expect(() => pcBoxRegionName(24)).toThrow(/Invalid PC box/);

    let ram = Buffer.from([0x00, 0x00, 0x00, 0x00]);
    let epoch = 4;
    let hash = "h_initial";
    const client: SafeRamRegionClient = {
      readRegion: (region) =>
        Promise.resolve({
          region,
          epoch,
          regionHash: hash,
          auxKey: null,
          canEdit: true,
          reason: null,
          bytes: Buffer.from(ram),
        }),
      writeRegion: (params) => {
        if (params.expectedEpoch !== epoch) {
          return Promise.reject(new Error("Savestate changed before edit applied."));
        }
        if (params.expectedHash !== hash) {
          return Promise.reject(new Error("Game memory changed before edit applied."));
        }
        const next = Buffer.from(ram);
        for (const p of params.patches) {
          next.set(p.bytes, p.offset);
        }
        ram = next;
        hash = `h_${ram.toString("hex")}`;
        return Promise.resolve({
          region: params.region,
          epoch,
          regionHash: hash,
          auxKey: null,
          canEdit: true,
          reason: null,
          bytes: Buffer.from(ram),
        });
      },
    };

    const editRes = await applySafeRegionEdit({
      client,
      region: "pc_box_0",
      computePatches: () => [{ offset: 1, bytes: Uint8Array.from([0xaa, 0xbb]) }],
    });
    expect(ram).toEqual(Buffer.from([0x00, 0xaa, 0xbb, 0x00]));
    expect(editRes.after.regionHash).toBe("h_00aabb00");

    // Undo succeeds when epoch and post-edit hash still match
    const undoRes = await undoSafeRegionEdit({
      client,
      region: "pc_box_0",
      expectedEpoch: editRes.after.epoch,
      expectedHash: editRes.after.regionHash ?? "",
      undoPatches: editRes.undoPatches,
    });
    expect(ram).toEqual(Buffer.from([0x00, 0x00, 0x00, 0x00]));
    expect(undoRes.regionHash).toBe("h_00000000");

    // Re-applying undo fails CAS because hash changed
    await expect(
      undoSafeRegionEdit({
        client,
        region: "pc_box_0",
        expectedEpoch: editRes.after.epoch,
        expectedHash: editRes.after.regionHash ?? "",
        undoPatches: editRes.undoPatches,
      }),
    ).rejects.toThrow(/Game memory changed/);

    // Epoch jump (savestate load) also blocks undo
    const editRes2 = await applySafeRegionEdit({
      client,
      region: "party",
      computePatches: () => [{ offset: 0, bytes: Uint8Array.from([0x11]) }],
    });
    epoch = 5;
    await expect(
      undoSafeRegionEdit({
        client,
        region: "party",
        expectedEpoch: editRes2.after.epoch,
        expectedHash: editRes2.after.regionHash ?? "",
        undoPatches: editRes2.undoPatches,
      }),
    ).rejects.toThrow(/Savestate changed/);
  });

  it("formats human-readable region labels and emits typed SafeRamError codes", async () => {
    expect(formatSafeRamRegionLabel("bag")).toBe("Bag");
    expect(formatSafeRamRegionLabel("options")).toBe("Options");
    expect(formatSafeRamRegionLabel("trainer")).toBe("Trainer");
    expect(formatSafeRamRegionLabel("party")).toBe("Party");
    expect(formatSafeRamRegionLabel("pc_box_0")).toBe("PC Box 1");
    expect(formatSafeRamRegionLabel("pc_box_17")).toBe("PC Box 18");

    const lockedClient: SafeRamRegionClient = {
      readRegion: (region) =>
        Promise.resolve({
          region,
          epoch: 1,
          regionHash: null,
          auxKey: null,
          canEdit: false,
          reason: "Close menu first.",
          bytes: null,
        }),
      writeRegion: () => Promise.reject(new Error("should not write")),
    };
    const uneditableErr = await applySafeRegionEdit({
      client: lockedClient,
      region: "party",
      computePatches: () => [{ offset: 0, bytes: Uint8Array.from([1]) }],
    }).catch((err: unknown) => err);
    expect(isSafeRamError(uneditableErr) && uneditableErr.code).toBe("uneditable");

    const computeThrowsClient: SafeRamRegionClient = {
      readRegion: (region) =>
        Promise.resolve({
          region,
          epoch: 1,
          regionHash: "h1",
          auxKey: null,
          canEdit: true,
          reason: null,
          bytes: Buffer.from([1, 2, 3, 4]),
        }),
      writeRegion: () => Promise.reject(new Error("should not write")),
    };
    const preWriteErr = await applySafeRegionEdit({
      client: computeThrowsClient,
      region: "pc_box_0",
      computePatches: () => {
        throw new Error("Slot occupied");
      },
    }).catch((err: unknown) => err);
    expect(isSafeRamError(preWriteErr) && preWriteErr.code).toBe("pre_write_rejected");

    const verifyFailClient: SafeRamRegionClient = {
      readRegion: (region) =>
        Promise.resolve({
          region,
          epoch: 1,
          regionHash: "h1",
          auxKey: null,
          canEdit: true,
          reason: null,
          bytes: Buffer.from([0x01, 0x00]),
        }),
      writeRegion: (params) =>
        Promise.resolve({
          region: params.region,
          epoch: 1,
          regionHash: "h1",
          auxKey: null,
          canEdit: true,
          reason: null,
          bytes: Buffer.from([0x01, 0x00]),
        }),
    };
    const uncertainErr = await applySafeRegionEdit({
      client: verifyFailClient,
      region: "party",
      computePatches: () => [{ offset: 0, bytes: Uint8Array.from([0xff]) }],
    }).catch((err: unknown) => err);
    expect(uncertainErr instanceof SafeRamError && uncertainErr.code).toBe("uncertain_write");

    const missingHashClient: SafeRamRegionClient = {
      readRegion: (region) =>
        Promise.resolve({
          region,
          epoch: 1,
          regionHash: "h1",
          auxKey: null,
          canEdit: true,
          reason: null,
          bytes: Buffer.from([0x01, 0x00]),
        }),
      writeRegion: (params) =>
        Promise.resolve({
          region: params.region,
          epoch: 1,
          regionHash: null,
          auxKey: null,
          canEdit: true,
          reason: null,
          bytes: Buffer.from([0xff, 0x00]),
        }),
    };
    const missingHashErr = await applySafeRegionEdit({
      client: missingHashClient,
      region: "pc_box_0",
      computePatches: () => [{ offset: 0, bytes: Uint8Array.from([0xff]) }],
    }).catch((err: unknown) => err);
    expect(missingHashErr instanceof SafeRamError && missingHashErr.code).toBe("uncertain_write");
  });
});
