import type {
  AreaChoice,
  BagItemEdit,
  BagPocketId,
  BagPocketState,
  BossMilestoneDefinition,
  ItemCatalogEntry,
  LiveGameState,
  MemoryProfileId,
  QuickItemPreset,
} from "@lockin/domain";
import { Effect } from "effect";
import type { BizHawkPcBoxesDelta, BizHawkRamSnapshot } from "./bizhawk.ts";
import type { PcTraceDecision, RamTraceDecision } from "./debug-trace.ts";
import { FireRedLiveAssembler } from "./gen3/decoder.ts";
import { loadFireRedRomProfile, type FireRedRomProfile } from "./gen3/firered-profile.ts";
import {
  FIRERED_RARE_CANDY_ID,
  FIRERED_STARTER_RARE_CANDY_QTY,
  buildFireRedItemCatalog,
  buildFireRedQuickPresets,
  computeFireRedBagPocketPatches,
  decodeFireRedBagPockets,
  encodeFireRedBagPocketPatches,
  readFireRedItemQuantity,
} from "./gen3/items.ts";
import { decodeFireRedBattleStyle, patchFireRedBattleStyle } from "./gen3/options.ts";
import { FIRERED_BOSS_MILESTONES, type RomBossMilestoneSpec } from "./gen3/progression.ts";
import { PlatinumLiveAssembler } from "./gen4/decoder.ts";
import {
  PLATINUM_RARE_CANDY_ID,
  PLATINUM_STARTER_RARE_CANDY_QTY,
  buildPlatinumItemCatalog,
  buildPlatinumQuickPresets,
  computePlatinumBagPocketPatches,
  decodePlatinumBagPockets,
  encodePlatinumBagPocketPatches,
  readPlatinumItemQuantity,
} from "./gen4/items.ts";
import { decodePlatinumBattleStyle, patchPlatinumBattleStyle } from "./gen4/options.ts";
import { loadPlatinumRomProfile, type PlatinumRomProfile } from "./gen4/platinum-profile.ts";
import { PLATINUM_BOSS_MILESTONES } from "./gen4/progression.ts";
import { inspectRomHeader, type RomHeaderInfo } from "./rom.ts";
import type { SafeRamBytePatch } from "./safe-ram.ts";

export interface GameRomProfile {
  readonly profileId?: MemoryProfileId;
  readonly gameCode: string;
  readonly revision: number;
  readonly speciesNames: readonly string[];
  readonly abilities: readonly string[];
  readonly items: readonly string[];
  readonly moves: readonly string[];
  readonly tmHmMoves: readonly number[];
  readonly locations: readonly string[];
  readonly speciesPrimaryTypes: readonly number[];
  readonly trainerMaxLevels?: readonly number[];
}

export interface LiveAssemblerTraceObserver {
  readonly onRamDecision?: (
    snapshot: BizHawkRamSnapshot,
    decision: RamTraceDecision,
    atMs: number,
  ) => void;
  readonly onPcDecision?: (
    delta: BizHawkPcBoxesDelta,
    decision: PcTraceDecision,
    atMs: number,
  ) => void;
}

export interface LiveStateAssembler {
  readonly state: LiveGameState | null;
  applyRamSnapshot(snap: BizHawkRamSnapshot, nowMs?: number): LiveGameState | null;
  applyPcBoxesDelta(
    delta: BizHawkPcBoxesDelta,
    nowMs?: number,
  ): { readonly state: LiveGameState | null; readonly needsResync: boolean };
}

export interface BagPatchSlot {
  readonly itemId: number;
  readonly quantity: number;
}

export interface BagPocketPatch {
  readonly pocketId: BagPocketId;
  readonly offset: number;
  readonly capacity: number;
  readonly slots: readonly BagPatchSlot[];
}

export interface GameBagAdapter {
  readonly rareCandyItemId: number;
  readonly starterRareCandyQty: number;
  decodePockets(
    bagBytes: Uint8Array,
    profile: GameRomProfile | null,
    bagKey?: number | null,
  ): readonly BagPocketState[];
  buildCatalog(profile: GameRomProfile | null): readonly ItemCatalogEntry[];
  buildQuickPresets(profile: GameRomProfile | null): readonly QuickItemPreset[];
  readItemQuantity(bagBytes: Uint8Array, itemId: number, bagKey?: number | null): number;
  computeBytePatches(
    bagBytes: Uint8Array,
    edits: readonly BagItemEdit[],
    bagKey?: number | null,
  ): readonly SafeRamBytePatch[];
}

export type GameBattleStyle = "shift" | "set";

export interface OptionsPatchResult {
  readonly rawU16: number;
  readonly changed: boolean;
}

export interface GameOptionsAdapter {
  decodeBattleStyle(optionsBytes: Uint8Array): GameBattleStyle;
  patchBattleStyle(optionsBytes: Uint8Array, style: GameBattleStyle): OptionsPatchResult;
  computeBattleStylePatches(
    optionsBytes: Uint8Array,
    style: GameBattleStyle,
  ): readonly SafeRamBytePatch[];
}

export function encodeOptionsU16Patch(rawU16: number): SafeRamBytePatch {
  if (!Number.isInteger(rawU16) || rawU16 < 0 || rawU16 > 0xffff) {
    throw new Error(`Invalid options u16 value: ${rawU16}`);
  }
  return {
    offset: 0,
    bytes: Uint8Array.from([rawU16 & 0xff, (rawU16 >>> 8) & 0xff]),
  };
}

export const SUPPORTED_LIVE_GAMES_LABEL =
  "German Platinum (CPUD rev 0) and German FireRed (BPRD rev 0)";

export function detectMemoryProfile(header: RomHeaderInfo | null): MemoryProfileId | null {
  if (!header) return null;
  if (header.system === "nds" && header.gameCode === "CPUD" && header.revision === 0) {
    return "cpud_rev0";
  }
  if (header.system === "gba" && header.gameCode === "BPRD" && header.revision === 0) {
    return "bprd_rev0";
  }
  return null;
}

export function getAreaKeyNamespace(profileId?: MemoryProfileId | null): string | null {
  return profileId === "bprd_rev0" ? "frlg" : null;
}

export function isE4GauntletActive(
  profileId?: MemoryProfileId | null,
  bossProgressMask?: number | null,
): boolean {
  if (typeof bossProgressMask !== "number" || bossProgressMask <= 0) return false;
  if (profileId === "bprd_rev0") {
    // Lorelei (bit 7) defeated and Champion/Game Clear (bit 11) not yet set.
    return ((bossProgressMask >>> 7) & 1) === 1 && ((bossProgressMask >>> 11) & 1) === 0;
  }
  if (profileId === "cpud_rev0") {
    // Aaron (bit 14) defeated and Champion Cynthia/Game Clear (bit 18) not yet set.
    return ((bossProgressMask >>> 14) & 1) === 1 && ((bossProgressMask >>> 18) & 1) === 0;
  }
  return false;
}

export function isTrackableLocationId(
  locationId: number,
  profileId?: MemoryProfileId | null,
): boolean {
  if (profileId === "bprd_rev0") {
    return locationId >= 0x58 && locationId <= 0xc4;
  }
  return locationId > 0 && locationId < 2000;
}

export function resolveProfileAreaName(
  profile: GameRomProfile | null,
  areaKey: string,
): string | null {
  if (!profile) return null;
  const ns = getAreaKeyNamespace(profile.profileId);
  const expectedPrefix = ns ? `${ns}:loc:` : "loc:";
  if (!areaKey.startsWith(expectedPrefix)) return null;
  const locId = Number.parseInt(areaKey.slice(expectedPrefix.length), 10);
  if (!Number.isInteger(locId) || locId < 0) return null;
  const label = profile.locations[locId];
  return label && label.length > 0 ? label : null;
}

export function buildProfileKnownAreas(profile: GameRomProfile | null): readonly AreaChoice[] {
  if (!profile) return [];
  const ns = getAreaKeyNamespace(profile.profileId);
  const prefix = ns ? `${ns}:loc:` : "loc:";
  const areas: AreaChoice[] = [];
  for (let locId = 1; locId < profile.locations.length; locId++) {
    const label = profile.locations[locId]?.trim();
    if (!label || label === "-") continue;
    areas.push({ areaKey: `${prefix}${locId}`, areaName: label });
  }
  return areas;
}

function isPlatinumProfile(profile: GameRomProfile | null): profile is PlatinumRomProfile {
  return profile !== null && profile.gameCode === "CPUD";
}

function isFireRedProfile(profile: GameRomProfile | null): profile is FireRedRomProfile {
  return profile !== null && profile.gameCode === "BPRD";
}

function requireBagKey(bagKey: number | null | undefined): number {
  if (typeof bagKey !== "number" || !Number.isInteger(bagKey) || bagKey < 0 || bagKey > 0xffff) {
    throw new Error("Missing or invalid FireRed Bag encryption key from BizHawk.");
  }
  return bagKey;
}

const PLATINUM_BAG_ADAPTER: GameBagAdapter = {
  rareCandyItemId: PLATINUM_RARE_CANDY_ID,
  starterRareCandyQty: PLATINUM_STARTER_RARE_CANDY_QTY,
  decodePockets: (bagBytes, profile) =>
    decodePlatinumBagPockets(bagBytes, isPlatinumProfile(profile) ? profile : null),
  buildCatalog: (profile) => buildPlatinumItemCatalog(isPlatinumProfile(profile) ? profile : null),
  buildQuickPresets: (profile) =>
    buildPlatinumQuickPresets(isPlatinumProfile(profile) ? profile : null),
  readItemQuantity: (bagBytes, itemId) => readPlatinumItemQuantity(bagBytes, itemId),
  computeBytePatches: (bagBytes, edits) =>
    encodePlatinumBagPocketPatches(computePlatinumBagPocketPatches(bagBytes, edits)),
};

const FIRERED_BAG_ADAPTER: GameBagAdapter = {
  rareCandyItemId: FIRERED_RARE_CANDY_ID,
  starterRareCandyQty: FIRERED_STARTER_RARE_CANDY_QTY,
  decodePockets: (bagBytes, profile, bagKey) =>
    decodeFireRedBagPockets(
      bagBytes,
      isFireRedProfile(profile) ? profile : null,
      requireBagKey(bagKey),
    ),
  buildCatalog: (profile) => buildFireRedItemCatalog(isFireRedProfile(profile) ? profile : null),
  buildQuickPresets: (profile) =>
    buildFireRedQuickPresets(isFireRedProfile(profile) ? profile : null),
  readItemQuantity: (bagBytes, itemId, bagKey) =>
    readFireRedItemQuantity(bagBytes, itemId, requireBagKey(bagKey)),
  computeBytePatches: (bagBytes, edits, bagKey) => {
    const key = requireBagKey(bagKey);
    return encodeFireRedBagPocketPatches(computeFireRedBagPocketPatches(bagBytes, edits, key), key);
  },
};

export function loadGameRomProfile(
  romPath: string,
  profileId?: MemoryProfileId | null,
): Effect.Effect<GameRomProfile | null> {
  return Effect.gen(function* () {
    const resolvedId =
      profileId !== undefined
        ? profileId
        : detectMemoryProfile(
            yield* inspectRomHeader(romPath).pipe(Effect.catch(() => Effect.succeed(null))),
          );
    if (resolvedId === "cpud_rev0") {
      return yield* loadPlatinumRomProfile(romPath).pipe(Effect.catch(() => Effect.succeed(null)));
    }
    if (resolvedId === "bprd_rev0") {
      return yield* loadFireRedRomProfile(romPath).pipe(Effect.catch(() => Effect.succeed(null)));
    }
    return null;
  });
}

export function createLiveAssembler(
  profileId: MemoryProfileId,
  romProfile: GameRomProfile | null,
  traceObserver: LiveAssemblerTraceObserver | null = null,
): LiveStateAssembler {
  return profileId === "cpud_rev0"
    ? new PlatinumLiveAssembler(isPlatinumProfile(romProfile) ? romProfile : null, traceObserver)
    : new FireRedLiveAssembler(isFireRedProfile(romProfile) ? romProfile : null, traceObserver);
}

const PLATINUM_OPTIONS_ADAPTER: GameOptionsAdapter = {
  decodeBattleStyle: decodePlatinumBattleStyle,
  patchBattleStyle: patchPlatinumBattleStyle,
  computeBattleStylePatches: (optionsBytes, style) => {
    const patch = patchPlatinumBattleStyle(optionsBytes, style);
    return patch.changed ? [encodeOptionsU16Patch(patch.rawU16)] : [];
  },
};

const FIRERED_OPTIONS_ADAPTER: GameOptionsAdapter = {
  decodeBattleStyle: decodeFireRedBattleStyle,
  patchBattleStyle: patchFireRedBattleStyle,
  computeBattleStylePatches: (optionsBytes, style) => {
    const patch = patchFireRedBattleStyle(optionsBytes, style);
    return patch.changed ? [encodeOptionsU16Patch(patch.rawU16)] : [];
  },
};

export function getGameBagAdapter(profileId: MemoryProfileId | null): GameBagAdapter | null {
  if (profileId === "cpud_rev0") return PLATINUM_BAG_ADAPTER;
  if (profileId === "bprd_rev0") return FIRERED_BAG_ADAPTER;
  return null;
}

export function getGameOptionsAdapter(
  profileId: MemoryProfileId | null,
): GameOptionsAdapter | null {
  if (profileId === "cpud_rev0") return PLATINUM_OPTIONS_ADAPTER;
  if (profileId === "bprd_rev0") return FIRERED_OPTIONS_ADAPTER;
  return null;
}

function resolveMilestonesFromRom(
  specs: readonly RomBossMilestoneSpec[],
  romProfile: GameRomProfile | null,
): readonly BossMilestoneDefinition[] {
  const levels = romProfile?.trainerMaxLevels;
  if (!levels || levels.length === 0) return specs;
  return specs.map((spec) => {
    let romMax = 0;
    for (const trainerId of spec.trainerIds) {
      const lv = levels[trainerId] ?? 0;
      if (lv > romMax) romMax = lv;
    }
    return romMax > 0 && romMax !== spec.aceLevel ? { ...spec, aceLevel: romMax } : spec;
  });
}

export function getGameBossMilestones(
  profileId: MemoryProfileId | null,
  romProfile: GameRomProfile | null = null,
): readonly BossMilestoneDefinition[] {
  if (profileId === "cpud_rev0") {
    return resolveMilestonesFromRom(PLATINUM_BOSS_MILESTONES, romProfile);
  }
  if (profileId === "bprd_rev0") {
    return resolveMilestonesFromRom(FIRERED_BOSS_MILESTONES, romProfile);
  }
  return [];
}
