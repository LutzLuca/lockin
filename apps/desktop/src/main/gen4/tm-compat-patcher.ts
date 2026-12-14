import type {
  GameRomPatchAdapter,
  TmCompatPatchOptions,
  TmCompatPatchResult,
} from "../game-contracts.ts";
import { computeTmHmBitmaskBytes, decodeVanillaLearnsetSets } from "../tm-compat-core.ts";
import { PLATINUM_MAX_MOVE, PLATINUM_MAX_SPECIES } from "./decoder.ts";
import {
  PlatinumProfileError,
  extractPlatinumTmHmMoves,
  parseNarcMembers,
  parseNitroFiles,
} from "./platinum-profile.ts";
import { GEN4_VANILLA_LEARNSETS } from "./vanilla-learnsets.ts";

export const PLATINUM_TM_COUNT = 92;
export const PLATINUM_HM_COUNT = 8;
const PERSONAL_RECORD_BYTES = 44;
const PERSONAL_TM_HM_OFFSET = 0x1c;
const PERSONAL_TM_HM_BYTES = 16;
const ALT_FORM_START_INDEX = 496;
const ALT_FORM_END_INDEX = 507;
const MAX_LEARNSET_ENTRIES = 256;
const UNIVERSAL_TM_SPECIES = new Set<number>(GEN4_VANILLA_LEARNSETS.universalTmSpecies);

function assertCpudRev0Rom(rom: Buffer, label: string): void {
  if (rom.length < 0x200 || rom.toString("ascii", 12, 16) !== "CPUD" || rom[0x1e] !== 0) {
    throw new PlatinumProfileError({
      message: `Expected German Pokemon Platinum (CPUD rev 0) NDS header for ${label}.`,
    });
  }
}

function readArm9Binary(rom: Buffer): Buffer {
  const armOffset = rom.readUInt32LE(0x20);
  const armSize = rom.readUInt32LE(0x2c);
  if (armOffset + armSize > rom.length) {
    throw new PlatinumProfileError({
      message: "Invalid ARM9 binary extent in Platinum ROM.",
    });
  }
  return rom.subarray(armOffset, armOffset + armSize);
}

function isPlayablePersonalIndex(index: number): boolean {
  return (
    (index >= 1 && index <= PLATINUM_MAX_SPECIES) ||
    (index >= ALT_FORM_START_INDEX && index <= ALT_FORM_END_INDEX)
  );
}

function assertNonOverlappingPersonalMembers(members: readonly Buffer[]): void {
  const ranges: { readonly start: number; readonly end: number; readonly index: number }[] = [];
  for (let i = 0; i < members.length; i++) {
    const member = members[i];
    if (!member) continue;
    if (isPlayablePersonalIndex(i) && member.length !== PERSONAL_RECORD_BYTES) {
      throw new PlatinumProfileError({
        message: `Unexpected pl_personal.narc record size at index ${i} (expected ${PERSONAL_RECORD_BYTES}, got ${member.length}).`,
      });
    }
    if (member.length > 0) {
      ranges.push({
        start: member.byteOffset,
        end: member.byteOffset + member.byteLength,
        index: i,
      });
    }
  }
  ranges.sort((a, b) => a.start - b.start);
  for (let i = 1; i < ranges.length; i++) {
    const prev = ranges[i - 1];
    const curr = ranges[i];
    if (prev && curr && curr.start < prev.end) {
      throw new PlatinumProfileError({
        message: `Overlapping pl_personal.narc member extents between indices ${prev.index} and ${curr.index}.`,
      });
    }
  }
}

function parseGen4LevelUpMember(data: Buffer, index: number): ReadonlySet<number> {
  const moves = new Set<number>();
  let count = 0;
  for (let pos = 0; pos + 2 <= data.length && count < MAX_LEARNSET_ENTRIES; pos += 2) {
    const word = data.readUInt16LE(pos);
    if (word === 0xffff) {
      return moves;
    }
    const moveId = word & 0x01ff;
    if (moveId >= 1 && moveId <= PLATINUM_MAX_MOVE) {
      moves.add(moveId);
    }
    count++;
  }
  throw new PlatinumProfileError({
    message: `Unterminated Platinum level-up learnset in wotbl.narc at index ${index}.`,
  });
}

export function patchPlatinumAttackBasedTmCompat(params: {
  readonly baseRom: Buffer;
  readonly randomizedRom: Buffer;
  readonly options: TmCompatPatchOptions;
}): TmCompatPatchResult {
  const { baseRom, randomizedRom, options } = params;
  assertCpudRev0Rom(baseRom, "base ROM");
  assertCpudRev0Rom(randomizedRom, "randomized ROM");

  const randomizedTmHmMoves = extractPlatinumTmHmMoves(readArm9Binary(randomizedRom));
  if (randomizedTmHmMoves.length < PLATINUM_TM_COUNT) {
    throw new PlatinumProfileError({
      message: "Could not extract randomized TM/HM move table from Platinum ARM9 binary.",
    });
  }

  const baseFiles = parseNitroFiles(baseRom);
  const basePersonalNarc = baseFiles.get("poketool/personal/pl_personal.narc");
  if (!basePersonalNarc) {
    throw new PlatinumProfileError({
      message: "Missing poketool/personal/pl_personal.narc in base Platinum ROM.",
    });
  }
  const basePersonalMembers = parseNarcMembers(basePersonalNarc);

  const patchedRom = Buffer.from(randomizedRom);
  const patchedFiles = parseNitroFiles(patchedRom);
  const patchedPersonalNarc = patchedFiles.get("poketool/personal/pl_personal.narc");
  if (!patchedPersonalNarc) {
    throw new PlatinumProfileError({
      message: "Missing poketool/personal/pl_personal.narc in randomized Platinum ROM.",
    });
  }
  const patchedPersonalMembers = parseNarcMembers(patchedPersonalNarc);

  if (
    basePersonalMembers.length <= PLATINUM_MAX_SPECIES ||
    patchedPersonalMembers.length <= PLATINUM_MAX_SPECIES
  ) {
    throw new PlatinumProfileError({
      message: "Incomplete poketool/personal/pl_personal.narc member count.",
    });
  }
  assertNonOverlappingPersonalMembers(patchedPersonalMembers);

  let randomizedWotblMembers: readonly Buffer[] | null = null;
  if (options.includeRandomizedLevelUpSanity) {
    const wotblNarc = patchedFiles.get("poketool/personal/wotbl.narc");
    if (!wotblNarc) {
      throw new PlatinumProfileError({
        message: "Missing poketool/personal/wotbl.narc in randomized Platinum ROM.",
      });
    }
    randomizedWotblMembers = parseNarcMembers(wotblNarc);
  }

  const vanillaSets = decodeVanillaLearnsetSets(GEN4_VANILLA_LEARNSETS);
  const maxIndex = Math.min(basePersonalMembers.length, patchedPersonalMembers.length);

  let speciesPatched = 0;
  let tmBitsSet = 0;

  for (let index = 1; index < maxIndex; index++) {
    if (!isPlayablePersonalIndex(index)) continue;

    const baseMember = basePersonalMembers[index];
    const patchedMember = patchedPersonalMembers[index];
    if (
      !baseMember ||
      !patchedMember ||
      baseMember.length !== PERSONAL_RECORD_BYTES ||
      patchedMember.length !== PERSONAL_RECORD_BYTES
    ) {
      throw new PlatinumProfileError({
        message: `Invalid pl_personal.narc entry at index ${index}.`,
      });
    }

    let randomizedLevelUpMoves: ReadonlySet<number> | undefined;
    if (randomizedWotblMembers) {
      const wotblMember = randomizedWotblMembers[index];
      if (wotblMember && wotblMember.length >= 2) {
        randomizedLevelUpMoves = parseGen4LevelUpMember(wotblMember, index);
      }
    }

    const result = computeTmHmBitmaskBytes({
      existingBytes: patchedMember.subarray(
        PERSONAL_TM_HM_OFFSET,
        PERSONAL_TM_HM_OFFSET + PERSONAL_TM_HM_BYTES,
      ),
      vanillaBytes: baseMember.subarray(
        PERSONAL_TM_HM_OFFSET,
        PERSONAL_TM_HM_OFFSET + PERSONAL_TM_HM_BYTES,
      ),
      tmCount: PLATINUM_TM_COUNT,
      hmCount: PLATINUM_HM_COUNT,
      randomizedTmMoves: randomizedTmHmMoves,
      vanillaMoves: vanillaSets.get(index),
      randomizedLevelUpMoves,
      isUniversalTmLearner: UNIVERSAL_TM_SPECIES.has(index),
      fullHMCompat: options.fullHMCompat,
    });

    patchedMember.set(result.bytes, PERSONAL_TM_HM_OFFSET);
    speciesPatched++;
    tmBitsSet += result.tmBitsSet;
  }

  return {
    patchedRom,
    stats: {
      speciesPatched,
      tmCount: PLATINUM_TM_COUNT,
      hmCount: PLATINUM_HM_COUNT,
      tmBitsSet,
    },
  };
}

export const PLATINUM_ROM_PATCH_ADAPTER: GameRomPatchAdapter = {
  patchAttackBasedTmCompat: patchPlatinumAttackBasedTmCompat,
};
