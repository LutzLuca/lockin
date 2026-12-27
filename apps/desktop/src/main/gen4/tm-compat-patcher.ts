import type { HgssProfileId } from "@lockin/domain";
import { readHgssArm9, extractHgssMachines } from "./hgss-profile.ts";
import type { TmCompatPatchOptions, TmCompatPatchResult } from "../game-contracts.ts";
import { parseNitroFiles, parseNarcMembers } from "../nds.ts";
import { computeTmHmBitmaskBytes, decodeVanillaLearnsetSets } from "../tm-compat-core.ts";
import { PLATINUM_MAX_MOVE, PLATINUM_MAX_SPECIES } from "./decoder.ts";
import {
  PLATINUM_ALT_FORM_PERSONAL_INDICES,
  PLATINUM_HM_COUNT,
  PLATINUM_TM_COUNT,
  PlatinumProfileError,
  assertPlatinumRom,
  CPUD_REV0_LAYOUT,
  type PlatinumLayout,
  extractPlatinumTmHmMoves,
  readPlatinumArm9Binary,
} from "./platinum-profile.ts";
import { GEN4_VANILLA_LEARNSETS } from "./vanilla-learnsets.ts";

const PERSONAL_RECORD_BYTES = 44;
const PERSONAL_TM_HM_OFFSET = 0x1c;
const PERSONAL_TM_HM_BYTES = 16;
const MAX_LEARNSET_ENTRIES = 256;
const UNIVERSAL_TM_SPECIES = new Set<number>(GEN4_VANILLA_LEARNSETS.universalTmSpecies);

const PLAYABLE_PERSONAL_INDICES: readonly number[] = [
  ...Array.from({ length: PLATINUM_MAX_SPECIES }, (_, i) => i + 1),
  ...PLATINUM_ALT_FORM_PERSONAL_INDICES,
];
const PLAYABLE_PERSONAL_INDEX_SET = new Set<number>(PLAYABLE_PERSONAL_INDICES);
const REQUIRED_PERSONAL_COUNT =
  (PLAYABLE_PERSONAL_INDICES[PLAYABLE_PERSONAL_INDICES.length - 1] ?? PLATINUM_MAX_SPECIES) + 1;

function assertValidPersonalArchive(
  members: readonly Buffer[],
  personalPath: string,
  label: string,
): void {
  const name = personalPath.split("/").at(-1);
  if (members.length < REQUIRED_PERSONAL_COUNT) {
    throw new PlatinumProfileError({
      message: `Incomplete ${personalPath} in ${label} (expected at least ${REQUIRED_PERSONAL_COUNT} entries, got ${members.length}).`,
    });
  }
  const ranges: { readonly start: number; readonly end: number; readonly index: number }[] = [];
  for (let i = 0; i < members.length; i++) {
    const member = members[i];
    if (!member) continue;
    if (PLAYABLE_PERSONAL_INDEX_SET.has(i) && member.length !== PERSONAL_RECORD_BYTES) {
      throw new PlatinumProfileError({
        message: `Unexpected ${name} record size in ${label} at index ${i} (expected ${PERSONAL_RECORD_BYTES}, got ${member.length}).`,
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
  const sorted = ranges.toSorted((a, b) => a.start - b.start);
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1];
    const curr = sorted[i];
    if (prev && curr && curr.start < prev.end) {
      throw new PlatinumProfileError({
        message: `Overlapping ${name} member extents in ${label} between indices ${prev.index} and ${curr.index}.`,
      });
    }
  }
}

function parseGen4LevelUpMember(
  data: Buffer,
  index: number,
  game: string,
  levelPath: string,
): ReadonlySet<number> {
  if (data.length < 2) {
    throw new PlatinumProfileError({
      message: `Empty or truncated ${game} level-up learnset in ${levelPath} at index ${index}.`,
    });
  }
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
    message: `Unterminated ${game} level-up learnset in ${levelPath} at index ${index}.`,
  });
}

export function patchGen4AttackBasedTmCompat(
  params: {
    readonly baseRom: Buffer;
    readonly randomizedRom: Buffer;
    readonly options: TmCompatPatchOptions;
  },
  layout: PlatinumLayout | HgssProfileId = CPUD_REV0_LAYOUT,
): TmCompatPatchResult {
  const { baseRom, randomizedRom, options } = params;
  const hgss = typeof layout === "string";
  const game = hgss ? "HGSS" : "Platinum";
  const personalPath = hgss ? "a/0/0/2" : "poketool/personal/pl_personal.narc";
  const levelPath = hgss ? "a/0/3/3" : "poketool/personal/wotbl.narc";
  let randomizedTmHmMoves: readonly number[];
  if (hgss) {
    readHgssArm9(baseRom, layout);
    randomizedTmHmMoves = extractHgssMachines(readHgssArm9(randomizedRom, layout));
  } else {
    assertPlatinumRom(baseRom, layout, "base ROM");
    assertPlatinumRom(randomizedRom, layout, "randomized ROM");
    randomizedTmHmMoves = extractPlatinumTmHmMoves(readPlatinumArm9Binary(randomizedRom).arm);
  }
  if (randomizedTmHmMoves.length < PLATINUM_TM_COUNT) {
    throw new PlatinumProfileError({
      message: `Could not extract randomized TM/HM move table from ${game} ARM9 binary.`,
    });
  }

  const baseFiles = parseNitroFiles(baseRom);
  const basePersonalNarc = baseFiles.get(personalPath);
  if (!basePersonalNarc) {
    throw new PlatinumProfileError({
      message: `Missing ${personalPath} in base ${game} ROM.`,
    });
  }
  const basePersonalMembers = parseNarcMembers(basePersonalNarc);
  assertValidPersonalArchive(basePersonalMembers, personalPath, `base ${game} ROM`);

  const patchedRom = Buffer.from(randomizedRom);
  const patchedFiles = parseNitroFiles(patchedRom);
  const patchedPersonalNarc = patchedFiles.get(personalPath);
  if (!patchedPersonalNarc) {
    throw new PlatinumProfileError({
      message: `Missing ${personalPath} in randomized ${game} ROM.`,
    });
  }
  const patchedPersonalMembers = parseNarcMembers(patchedPersonalNarc);
  assertValidPersonalArchive(patchedPersonalMembers, personalPath, `randomized ${game} ROM`);

  let randomizedWotblMembers: readonly Buffer[] | null = null;
  if (options.includeRandomizedLevelUpSanity) {
    const wotblNarc = patchedFiles.get(levelPath);
    if (!wotblNarc) {
      throw new PlatinumProfileError({
        message: `Missing ${levelPath} in randomized ${game} ROM.`,
      });
    }
    randomizedWotblMembers = parseNarcMembers(wotblNarc);
    if (randomizedWotblMembers.length < REQUIRED_PERSONAL_COUNT) {
      throw new PlatinumProfileError({
        message: `Incomplete ${levelPath} in randomized ${game} ROM (expected at least ${REQUIRED_PERSONAL_COUNT} entries, got ${randomizedWotblMembers.length}).`,
      });
    }
  }

  const vanillaSets = decodeVanillaLearnsetSets(GEN4_VANILLA_LEARNSETS);
  let tmBitsSet = 0;

  for (const index of PLAYABLE_PERSONAL_INDICES) {
    const baseMember = basePersonalMembers[index];
    const patchedMember = patchedPersonalMembers[index];
    if (
      !baseMember ||
      !patchedMember ||
      baseMember.length !== PERSONAL_RECORD_BYTES ||
      patchedMember.length !== PERSONAL_RECORD_BYTES
    ) {
      throw new PlatinumProfileError({
        message: `Invalid ${personalPath} entry at index ${index}.`,
      });
    }

    let randomizedLevelUpMoves: ReadonlySet<number> | undefined;
    if (randomizedWotblMembers) {
      const wotblMember = randomizedWotblMembers[index];
      if (!wotblMember) {
        throw new PlatinumProfileError({
          message: `Missing ${levelPath} entry at index ${index}.`,
        });
      }
      randomizedLevelUpMoves = parseGen4LevelUpMember(wotblMember, index, game, levelPath);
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
    tmBitsSet += result.tmBitsSet;
  }

  return {
    patchedRom,
    stats: {
      speciesPatched: PLAYABLE_PERSONAL_INDICES.length,
      tmCount: PLATINUM_TM_COUNT,
      hmCount: PLATINUM_HM_COUNT,
      tmBitsSet,
    },
  };
}
