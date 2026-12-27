import type { GameRomPatchAdapter } from "../game-contracts.ts";
import { parseNitroFiles, parseNarcMembers } from "../nds.ts";
import { computeTmHmBitmaskBytes, decodeVanillaLearnsetSets } from "../tm-compat-core.ts";
import { black2MachineMoves, readBlack2Arm9, type Black2Layout } from "./black2-profile.ts";
import { GEN5_VANILLA_LEARNSETS } from "./vanilla-learnsets.ts";

const TM_COUNT = 95;
const HM_COUNT = 6;
const MASK_OFFSET = 40;
const MASK_BYTES = 13;
const UNIVERSAL_TM_SPECIES = new Set(GEN5_VANILLA_LEARNSETS.universalTmSpecies);

function archive(files: ReadonlyMap<string, Buffer>, path: string) {
  const data = files.get(path);
  if (!data) throw new Error(`Missing Black 2 archive ${path}.`);
  return parseNarcMembers(data);
}

function personalRecords(files: ReadonlyMap<string, Buffer>) {
  const records = archive(files, "a/0/1/6");
  // Record 709 is a separate lookup table. Never patch it or the reserved slots.
  if (records.length !== 710) throw new Error("Unexpected Black 2 personal archive size.");
  let end = 0;
  for (const [i, record] of records.entries()) {
    if ((i < 709 && record.length !== 76) || record.byteOffset < end)
      throw new Error(`Invalid or overlapping Black 2 personal record ${i}.`);
    end = record.byteOffset + record.length;
  }
  return records;
}

export function black2LevelUpMoves(data: Buffer | undefined) {
  if (!data || data.length % 4 !== 0) throw new Error("Invalid Black 2 level-up learnset.");
  const moves = new Set<number>();
  for (let offset = 0; offset < data.length; offset += 4) {
    const move = data.readUInt16LE(offset);
    const level = data.readUInt16LE(offset + 2);
    if (move === 0xffff && level === 0xffff) return moves;
    if (move < 1 || move > 559 || level > 100) throw new Error("Invalid Black 2 level-up move.");
    moves.add(move);
  }
  throw new Error("Unterminated Black 2 level-up learnset.");
}

export function patchBlack2AttackBasedTmCompat(
  layout: Black2Layout,
  {
    baseRom,
    randomizedRom,
    options,
  }: Parameters<GameRomPatchAdapter["patchAttackBasedTmCompat"]>[0],
) {
  readBlack2Arm9(baseRom, layout);
  const machines = black2MachineMoves(readBlack2Arm9(randomizedRom, layout));
  if (machines.length !== TM_COUNT + HM_COUNT) throw new Error("Missing Black 2 TM/HM table.");
  // Personal bits are in TM order, but ARM9 places HMs between TM92 and TM93.
  const randomizedTmMoves = [...machines.slice(0, 92), ...machines.slice(98)];
  const original = personalRecords(parseNitroFiles(baseRom));
  const patchedRom = Buffer.from(randomizedRom);
  const files = parseNitroFiles(patchedRom);
  const records = personalRecords(files);
  const levelUps = options.includeRandomizedLevelUpSanity ? archive(files, "a/0/1/8") : null;
  const learnsets = decodeVanillaLearnsetSets(GEN5_VANILLA_LEARNSETS);
  let tmBitsSet = 0;
  for (const [index, vanillaMoves] of learnsets) {
    const base = original[index];
    const record = records[index];
    if (!base || !record) throw new Error(`Missing Black 2 personal record ${index}.`);
    const result = computeTmHmBitmaskBytes({
      existingBytes: record.subarray(MASK_OFFSET, MASK_OFFSET + MASK_BYTES),
      vanillaBytes: base.subarray(MASK_OFFSET, MASK_OFFSET + MASK_BYTES),
      tmCount: TM_COUNT,
      hmCount: HM_COUNT,
      randomizedTmMoves,
      vanillaMoves,
      randomizedLevelUpMoves: levelUps ? black2LevelUpMoves(levelUps[index]) : undefined,
      isUniversalTmLearner: UNIVERSAL_TM_SPECIES.has(index),
      fullHMCompat: options.fullHMCompat,
    });
    record.set(result.bytes, MASK_OFFSET);
    tmBitsSet += result.tmBitsSet;
  }
  return {
    patchedRom,
    stats: { speciesPatched: learnsets.size, tmCount: TM_COUNT, hmCount: HM_COUNT, tmBitsSet },
  };
}
