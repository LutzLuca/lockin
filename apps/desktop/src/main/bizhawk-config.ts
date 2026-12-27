import { readFile } from "node:fs/promises";
import { inflateRawSync } from "node:zlib";
import { MEMORY_PROFILE_META, type MemoryProfileId } from "@lockin/domain";
import { Option, Schema } from "effect";
import { HGSS_LAYOUTS, isHgssProfileId, type Gen4RomProfile } from "./gen4/hgss-profile.ts";

export function buildBridgeProfile(id: MemoryProfileId, ...parts: readonly string[]) {
  const code = MEMORY_PROFILE_META[id].gameCode;
  const errorPrefix = `${code} RAM probe error`;
  return {
    luaSource: `local PROFILE_ID = "${id}"\nlocal ERROR_PREFIX = "${errorPrefix}"\n${parts.join("\n")}`,
    errorPrefix,
    errorCode: `${code.toLowerCase()}_ram_probe_error`,
  };
}

export function buildGen4BridgeProfile(
  id: Gen4RomProfile["profileId"],
  layout: string,
  engine: string,
) {
  if (!isHgssProfileId(id)) return buildBridgeProfile(id, layout, "local hgss = nil", engine);
  const build = HGSS_LAYOUTS[id];
  const pointers = `local SAVE_PTR = ${build.saveDataPointer}
local FIELD_PTR = ${build.fieldSystemPointer}
local FIELD_MAIN_CB = ${build.fieldMain}`;
  return buildBridgeProfile(id, pointers, layout, engine);
}

const JsonObjectSchema = Schema.Record(Schema.String, Schema.Unknown);
const PathEntrySchema = Schema.Struct({
  Type: Schema.optional(Schema.String),
  Path: Schema.optional(Schema.String),
  System: Schema.optional(Schema.String),
});
const PathEntriesSectionSchema = Schema.Struct({
  Paths: Schema.Array(PathEntrySchema),
});
const CheckpointSyncEnvelopeSchema = Schema.Struct({
  o: JsonObjectSchema,
});

const JsonObjectFromString = Schema.fromJsonString(JsonObjectSchema);
export const decodeJsonObjectOption = Schema.decodeUnknownOption(JsonObjectFromString);
export const decodeJsonObjectEffect = Schema.decodeUnknownEffect(JsonObjectFromString);
export const decodeRecordOption = Schema.decodeUnknownOption(JsonObjectSchema);
const decodePathEntries = Schema.decodeUnknownOption(PathEntriesSectionSchema);
const decodeCheckpointSyncEnvelope = Schema.decodeUnknownOption(
  Schema.fromJsonString(CheckpointSyncEnvelopeSchema),
);

export type MutablePathEntry = {
  Type?: string;
  Path?: string;
  System?: string;
};

export interface PathOverrideSpec {
  readonly system: string;
  readonly type: string;
  readonly path: string;
}

export interface CheckpointCoreSyncSettings {
  readonly coreKey: string;
  readonly syncSettings: Record<string, unknown>;
}

export function clonePathEntries(source: Record<string, unknown>): MutablePathEntry[] {
  const decoded = decodePathEntries(source["PathEntries"]);
  if (Option.isNone(decoded)) return [];
  return decoded.value.Paths.map((p) => {
    const copy: MutablePathEntry = {};
    if (p.Type !== undefined) copy.Type = p.Type;
    if (p.Path !== undefined) copy.Path = p.Path;
    if (p.System !== undefined) copy.System = p.System;
    return copy;
  });
}

export function withPathEntries(
  source: Record<string, unknown>,
  paths: readonly MutablePathEntry[],
): Record<string, unknown> {
  const existingSection = source["PathEntries"];
  const baseSection =
    typeof existingSection === "object" &&
    existingSection !== null &&
    !Array.isArray(existingSection)
      ? existingSection
      : {};
  return {
    ...source,
    PathEntries: {
      ...baseSection,
      Paths: paths,
    },
  };
}

export function applyPathOverrides(
  source: Record<string, unknown>,
  overrides: readonly PathOverrideSpec[],
): {
  readonly config: Record<string, unknown>;
  readonly backups: readonly {
    readonly system: string;
    readonly type: string;
    readonly originalPath: string | null;
  }[];
} {
  const paths = clonePathEntries(source);
  const backups: {
    readonly system: string;
    readonly type: string;
    readonly originalPath: string | null;
  }[] = [];
  for (const ov of overrides) {
    const existing = paths.find((p) => p.System === ov.system && p.Type === ov.type);
    backups.push({
      system: ov.system,
      type: ov.type,
      originalPath: existing?.Path ?? null,
    });
    if (existing) {
      existing.Path = ov.path;
    } else {
      paths.push({ System: ov.system, Type: ov.type, Path: ov.path });
    }
  }
  return { config: withPathEntries(source, paths), backups };
}

export function extractZipEntryFromBuffer(zip: Buffer, entryName: string): Buffer | null {
  if (zip.length < 22) return null;
  const minEocdOffset = Math.max(0, zip.length - 65_557);
  let eocdOffset = -1;
  for (let i = zip.length - 22; i >= minEocdOffset; i--) {
    if (zip.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) return null;

  const cdSize = zip.readUInt32LE(eocdOffset + 12);
  const cdOffset = zip.readUInt32LE(eocdOffset + 16);
  const cdEnd = cdOffset + cdSize;
  if (cdEnd > zip.length) return null;

  let pos = cdOffset;
  while (pos + 46 <= cdEnd) {
    if (zip.readUInt32LE(pos) !== 0x02014b50) break;
    const method = zip.readUInt16LE(pos + 10);
    const compressedSize = zip.readUInt32LE(pos + 20);
    const nameLen = zip.readUInt16LE(pos + 28);
    const extraLen = zip.readUInt16LE(pos + 30);
    const commentLen = zip.readUInt16LE(pos + 32);
    const localHeaderOffset = zip.readUInt32LE(pos + 42);
    const entryEnd = pos + 46 + nameLen + extraLen + commentLen;
    if (entryEnd > cdEnd) break;

    const name = zip.subarray(pos + 46, pos + 46 + nameLen).toString("utf8");
    if (name === entryName) {
      if (localHeaderOffset + 30 > zip.length) return null;
      if (zip.readUInt32LE(localHeaderOffset) !== 0x04034b50) return null;
      const lhNameLen = zip.readUInt16LE(localHeaderOffset + 26);
      const lhExtraLen = zip.readUInt16LE(localHeaderOffset + 28);
      const dataStart = localHeaderOffset + 30 + lhNameLen + lhExtraLen;
      const dataEnd = dataStart + compressedSize;
      if (dataEnd > zip.length) return null;
      const raw = zip.subarray(dataStart, dataEnd);
      if (method === 0) return raw;
      if (method === 8) return inflateRawSync(raw);
      return null;
    }
    pos = entryEnd;
  }
  return null;
}

export function parseCoreSyncSettingsFromZipBuffer(zip: Buffer): CheckpointCoreSyncSettings | null {
  const entry = extractZipEntryFromBuffer(zip, "SyncSettings.json");
  if (!entry) return null;
  const decoded = decodeCheckpointSyncEnvelope(entry.toString("utf8"));
  if (Option.isNone(decoded)) return null;
  const obj = decoded.value.o;
  const typeField = obj["$type"];
  if (typeof typeField !== "string") return null;
  const plusIdx = typeField.indexOf("+");
  if (plusIdx <= 0) return null;
  const coreKey = typeField.slice(0, plusIdx).trim();
  if (coreKey.length === 0) return null;
  return { coreKey, syncSettings: { ...obj } };
}

/** Reads `SyncSettings.json` from a BizHawk `.state` or `.bk2` zip so sessions match saved core settings. */
export async function readCheckpointSyncSettings(
  archivePath: string,
): Promise<CheckpointCoreSyncSettings | null> {
  try {
    return parseCoreSyncSettingsFromZipBuffer(await readFile(archivePath));
  } catch {
    return null;
  }
}
