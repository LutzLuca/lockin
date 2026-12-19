import {
  EMPTY_ROM_POST_PATCH_CAPABILITIES,
  EMPTY_SESSION_CAPABILITIES,
  MEMORY_PROFILE_IDS,
  MEMORY_PROFILE_META,
  formatMemoryProfileList,
  type BossMilestoneDefinition,
  type MemoryProfileId,
  type RomPostPatchCapabilities,
  type SessionCapabilities,
} from "@lockin/domain";
import { Effect } from "effect";
import {
  encodeOptionsU16Patch,
  type GameBagAdapter,
  type GameOptionsAdapter,
  type GamePokemonAdapter,
  type GameRepelAdapter,
  type GameRomPatchAdapter,
  type GameRomProfile,
  type LiveAssemblerTraceObserver,
  type LiveStateAssembler,
  type RomBossMilestoneSpec,
} from "./game-contracts.ts";
import {
  EmeraldLiveAssembler,
  FrlgLiveAssembler,
  GEN3_PC_BOX_COUNT,
  GEN3_PC_BOX_SLOTS,
} from "./gen3/decoder.ts";
import {
  BPED_REV0_LAYOUT,
  EMERALD_MAX_ITEM,
  loadEmeraldRomProfile,
  type EmeraldLayout,
  type EmeraldRomProfile,
} from "./gen3/emerald-profile.ts";
import {
  FRLG_MAX_ITEM,
  FRLG_MAX_MOVE,
  FRLG_MAX_NATIONAL_SPECIES,
  BPRD_REV0_LAYOUT,
  BPGD_REV0_LAYOUT,
  type FrlgLayout,
  loadFrlgRomProfile,
  type FrlgRomProfile,
} from "./gen3/frlg-profile.ts";
import {
  EMERALD_RARE_CANDY_ID,
  EMERALD_STARTER_RARE_CANDY_QTY,
  FRLG_RARE_CANDY_ID,
  FRLG_STARTER_RARE_CANDY_QTY,
  buildEmeraldItemCatalog,
  buildEmeraldQuickPresets,
  buildFrlgItemCatalog,
  buildFrlgQuickPresets,
  computeEmeraldBagPocketPatches,
  computeFrlgBagPocketPatches,
  decodeEmeraldBagPockets,
  decodeFrlgBagPockets,
  encodeEmeraldBagPocketPatches,
  encodeFrlgBagPocketPatches,
  readEmeraldItemQuantity,
  readFrlgItemQuantity,
} from "./gen3/items.ts";
import { decodeFrlgBattleStyle, patchFrlgBattleStyle } from "./gen3/options.ts";
import {
  buildEmeraldHeldItemCatalog,
  buildFrlgHeldItemCatalog,
  buildFrlgMoveCatalog,
  buildFrlgSpeciesCatalog,
  buildGen3PcSpawnPatch,
  decodeGen3EditablePartyPokemon,
  decodeGen3TrainerInfo,
  encodeGen3BoxedPokemon,
  findGen3EmptyPcSlot,
  patchGen3PartySlot,
} from "./gen3/pokemon-codec.ts";
import { EMERALD_BOSS_MILESTONES, FRLG_BOSS_MILESTONES } from "./gen3/progression.ts";
import {
  FRLG_MAX_REPEL_STEPS,
  decodeFrlgRepelSteps,
  encodeFrlgRepelStepsPatch,
} from "./gen3/repel.ts";
import {
  patchEmeraldAttackBasedTmCompat,
  patchFrlgAttackBasedTmCompat,
} from "./gen3/tm-compat-patcher.ts";
import {
  GEN4_PC_BOX_COUNT,
  GEN4_PC_BOX_SLOTS,
  PLATINUM_MAX_ITEM,
  PLATINUM_MAX_MOVE,
  PLATINUM_MAX_SPECIES,
  PlatinumLiveAssembler,
} from "./gen4/decoder.ts";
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
import { loadPlatinumRomProfile, type PlatinumRomProfile } from "./gen4/platinum-profile.ts";
import {
  buildGen4PcSpawnPatch,
  buildPlatinumHeldItemCatalog,
  buildPlatinumMoveCatalog,
  buildPlatinumSpeciesCatalog,
  decodeGen4EditablePartyPokemon,
  decodePlatinumTrainerInfo,
  encodeGen4BoxedPokemon,
  findGen4EmptyPcSlot,
  patchGen4PartySlot,
} from "./gen4/pokemon-codec.ts";
import { PLATINUM_BOSS_MILESTONES } from "./gen4/progression.ts";
import { PLATINUM_ROM_PATCH_ADAPTER } from "./gen4/tm-compat-patcher.ts";
import { isBlack2Profile, loadBlack2RomProfile } from "./gen5/black2-profile.ts";
import { Black2LiveAssembler } from "./gen5/decoder.ts";
import { BLACK2_BAG_ADAPTER } from "./gen5/items.ts";
import { BLACK2_POKEMON_ADAPTER } from "./gen5/pokemon-codec.ts";
import { BLACK2_BOSS_MILESTONES } from "./gen5/progression.ts";
import { BLACK2_ROM_PATCH_ADAPTER } from "./gen5/tm-compat-patcher.ts";
import { decodeDsBattleStyle, patchDsBattleStyle } from "./nds-options.ts";
import { DS_MAX_REPEL_STEPS, decodeDsRepelSteps, encodeDsRepelStepsPatch } from "./nds-repel.ts";
import { inspectRomHeader, type RomHeaderInfo } from "./rom.ts";

export {
  encodeOptionsU16Patch,
  type BagPatchSlot,
  type BagPocketPatch,
  type GameBagAdapter,
  type GameBattleStyle,
  type GameOptionsAdapter,
  type GamePokemonAdapter,
  type GameRepelAdapter,
  type GameRomPatchAdapter,
  type GameRomProfile,
  type LiveAssemblerTraceObserver,
  type LiveStateAssembler,
  type OptionsPatchResult,
  type RomBossMilestoneSpec,
  type TmCompatPatchOptions,
  type TmCompatPatchResult,
  type TmCompatPatchStats,
} from "./game-contracts.ts";
export {
  PROFILE_POLICIES,
  buildProfileKnownAreas,
  getAreaKeyNamespace,
  getAreaKeyPrefix,
  isE4GauntletActive,
  isHealingBerryItem,
  isTrackableLocationId,
  isTrackableLocationIdForPrefix,
  resolveProfileAreaName,
  type ProfilePolicy,
} from "./profile-policy.ts";

function isPlatinumProfile(profile: GameRomProfile | null): profile is PlatinumRomProfile {
  return profile !== null && profile.profileId === "cpud_rev0";
}

function isFrlgProfile(profile: GameRomProfile | null): profile is FrlgRomProfile {
  return (
    profile?.profileId === BPRD_REV0_LAYOUT.profileId ||
    profile?.profileId === BPGD_REV0_LAYOUT.profileId
  );
}

function frlgProfile(profile: GameRomProfile | null): FrlgRomProfile | null {
  return isFrlgProfile(profile) ? profile : null;
}

function isEmeraldProfile(profile: GameRomProfile | null): profile is EmeraldRomProfile {
  return profile?.profileId === BPED_REV0_LAYOUT.profileId;
}

function emeraldProfile(profile: GameRomProfile | null): EmeraldRomProfile | null {
  return isEmeraldProfile(profile) ? profile : null;
}

function requireBagKey(bagKey: number | null | undefined, label = "Gen III"): number {
  if (typeof bagKey !== "number" || !Number.isInteger(bagKey) || bagKey < 0 || bagKey > 0xffff) {
    throw new Error(`Missing or invalid ${label} Bag encryption key from BizHawk.`);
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

const FRLG_BAG_ADAPTER: GameBagAdapter = {
  rareCandyItemId: FRLG_RARE_CANDY_ID,
  starterRareCandyQty: FRLG_STARTER_RARE_CANDY_QTY,
  decodePockets: (bagBytes, profile, bagKey) =>
    decodeFrlgBagPockets(bagBytes, frlgProfile(profile), requireBagKey(bagKey, "FRLG")),
  buildCatalog: (profile) => buildFrlgItemCatalog(frlgProfile(profile)),
  buildQuickPresets: (profile) => buildFrlgQuickPresets(frlgProfile(profile)),
  readItemQuantity: (bagBytes, itemId, bagKey) =>
    readFrlgItemQuantity(bagBytes, itemId, requireBagKey(bagKey, "FRLG")),
  computeBytePatches: (bagBytes, edits, bagKey) => {
    const key = requireBagKey(bagKey, "FRLG");
    return encodeFrlgBagPocketPatches(computeFrlgBagPocketPatches(bagBytes, edits, key), key);
  },
};

const EMERALD_BAG_ADAPTER: GameBagAdapter = {
  rareCandyItemId: EMERALD_RARE_CANDY_ID,
  starterRareCandyQty: EMERALD_STARTER_RARE_CANDY_QTY,
  decodePockets: (bagBytes, profile, bagKey) =>
    decodeEmeraldBagPockets(bagBytes, emeraldProfile(profile), requireBagKey(bagKey, "Emerald")),
  buildCatalog: (profile) => buildEmeraldItemCatalog(emeraldProfile(profile)),
  buildQuickPresets: (profile) => buildEmeraldQuickPresets(emeraldProfile(profile)),
  readItemQuantity: (bagBytes, itemId, bagKey) =>
    readEmeraldItemQuantity(bagBytes, itemId, requireBagKey(bagKey, "Emerald")),
  computeBytePatches: (bagBytes, edits, bagKey) => {
    const key = requireBagKey(bagKey, "Emerald");
    return encodeEmeraldBagPocketPatches(computeEmeraldBagPocketPatches(bagBytes, edits, key), key);
  },
};

const DS_OPTIONS_ADAPTER: GameOptionsAdapter = {
  decodeBattleStyle: decodeDsBattleStyle,
  patchBattleStyle: patchDsBattleStyle,
  computeBattleStylePatches: (optionsBytes, style) => {
    const patch = patchDsBattleStyle(optionsBytes, style);
    return patch.changed ? [encodeOptionsU16Patch(patch.rawU16)] : [];
  },
};

const FRLG_OPTIONS_ADAPTER: GameOptionsAdapter = {
  decodeBattleStyle: decodeFrlgBattleStyle,
  patchBattleStyle: patchFrlgBattleStyle,
  computeBattleStylePatches: (optionsBytes, style) => {
    const patch = patchFrlgBattleStyle(optionsBytes, style);
    return patch.changed ? [encodeOptionsU16Patch(patch.rawU16)] : [];
  },
};

const DS_REPEL_ADAPTER: GameRepelAdapter = {
  maxRepelSteps: DS_MAX_REPEL_STEPS,
  decodeSteps: decodeDsRepelSteps,
  encodeStepsPatch: encodeDsRepelStepsPatch,
};

const FRLG_REPEL_ADAPTER: GameRepelAdapter = {
  maxRepelSteps: FRLG_MAX_REPEL_STEPS,
  decodeSteps: decodeFrlgRepelSteps,
  encodeStepsPatch: encodeFrlgRepelStepsPatch,
};

const PLATINUM_POKEMON_ADAPTER: GamePokemonAdapter = {
  boxCount: GEN4_PC_BOX_COUNT,
  slotsPerBox: GEN4_PC_BOX_SLOTS,
  maxSpeciesId: PLATINUM_MAX_SPECIES,
  maxMoveId: PLATINUM_MAX_MOVE,
  maxItemId: PLATINUM_MAX_ITEM,
  defaultTrainerName: "LUCIA",
  decodeTrainerInfo: decodePlatinumTrainerInfo,
  encodeBoxedSpawn: ({ input, trainer, profile }) =>
    encodeGen4BoxedPokemon({
      input,
      trainer,
      profile: isPlatinumProfile(profile) ? profile : null,
    }),
  findEmptyPcSlot: findGen4EmptyPcSlot,
  buildPcSpawnPatch: buildGen4PcSpawnPatch,
  decodeEditableParty: (partyBytes, _auxCount, profile, debugIgnoredKeys) =>
    decodeGen4EditablePartyPokemon(
      partyBytes,
      isPlatinumProfile(profile) ? profile : null,
      debugIgnoredKeys,
    ),
  patchPartySlot: ({ partyBytes, edit, profile }) =>
    patchGen4PartySlot({
      partyBytes,
      edit,
      profile: isPlatinumProfile(profile) ? profile : null,
    }),
  buildSpeciesCatalog: (profile) =>
    buildPlatinumSpeciesCatalog(isPlatinumProfile(profile) ? profile : null),
  buildMoveCatalog: (profile) =>
    buildPlatinumMoveCatalog(isPlatinumProfile(profile) ? profile : null),
  buildHeldItemCatalog: (profile) =>
    buildPlatinumHeldItemCatalog(isPlatinumProfile(profile) ? profile : null),
};

function frlgPokemonAdapter(layout: FrlgLayout): GamePokemonAdapter {
  return {
    boxCount: GEN3_PC_BOX_COUNT,
    slotsPerBox: GEN3_PC_BOX_SLOTS,
    maxSpeciesId: FRLG_MAX_NATIONAL_SPECIES,
    maxMoveId: FRLG_MAX_MOVE,
    maxItemId: FRLG_MAX_ITEM,
    defaultTrainerName: layout.defaultTrainerName,
    decodeTrainerInfo: (bytes) => decodeGen3TrainerInfo(bytes, layout.defaultTrainerName),
    encodeBoxedSpawn: ({ input, trainer, profile }) =>
      encodeGen3BoxedPokemon({
        originGame: layout.gameFreakVersion,
        defaultTrainerName: layout.defaultTrainerName,
        maxItemId: FRLG_MAX_ITEM,
        input,
        trainer,
        profile: frlgProfile(profile),
      }),
    findEmptyPcSlot: findGen3EmptyPcSlot,
    buildPcSpawnPatch: buildGen3PcSpawnPatch,
    decodeEditableParty: (partyBytes, auxCount, profile, debugIgnoredKeys) =>
      decodeGen3EditablePartyPokemon(
        partyBytes,
        auxCount ?? 0,
        frlgProfile(profile),
        debugIgnoredKeys,
      ),
    patchPartySlot: ({ partyBytes, auxCount, edit, profile }) =>
      patchGen3PartySlot({
        partyBytes,
        partyCount: auxCount ?? 0,
        edit,
        profile: frlgProfile(profile),
        maxItemId: FRLG_MAX_ITEM,
      }),
    buildSpeciesCatalog: (profile) => buildFrlgSpeciesCatalog(frlgProfile(profile)),
    buildMoveCatalog: (profile) => buildFrlgMoveCatalog(frlgProfile(profile)),
    buildHeldItemCatalog: (profile) => buildFrlgHeldItemCatalog(frlgProfile(profile)),
  };
}

function emeraldPokemonAdapter(layout: EmeraldLayout): GamePokemonAdapter {
  return {
    boxCount: GEN3_PC_BOX_COUNT,
    slotsPerBox: GEN3_PC_BOX_SLOTS,
    maxSpeciesId: FRLG_MAX_NATIONAL_SPECIES,
    maxMoveId: FRLG_MAX_MOVE,
    maxItemId: EMERALD_MAX_ITEM,
    defaultTrainerName: layout.defaultTrainerName,
    decodeTrainerInfo: (bytes) => decodeGen3TrainerInfo(bytes, layout.defaultTrainerName),
    encodeBoxedSpawn: ({ input, trainer, profile }) =>
      encodeGen3BoxedPokemon({
        originGame: layout.gameFreakVersion,
        defaultTrainerName: layout.defaultTrainerName,
        maxItemId: EMERALD_MAX_ITEM,
        input,
        trainer,
        profile: emeraldProfile(profile),
      }),
    findEmptyPcSlot: findGen3EmptyPcSlot,
    buildPcSpawnPatch: buildGen3PcSpawnPatch,
    decodeEditableParty: (partyBytes, auxCount, profile, debugIgnoredKeys) =>
      decodeGen3EditablePartyPokemon(
        partyBytes,
        auxCount ?? 0,
        emeraldProfile(profile),
        debugIgnoredKeys,
      ),
    patchPartySlot: ({ partyBytes, auxCount, edit, profile }) =>
      patchGen3PartySlot({
        partyBytes,
        partyCount: auxCount ?? 0,
        edit,
        profile: emeraldProfile(profile),
        maxItemId: EMERALD_MAX_ITEM,
      }),
    buildSpeciesCatalog: (profile) => buildFrlgSpeciesCatalog(emeraldProfile(profile)),
    buildMoveCatalog: (profile) => buildFrlgMoveCatalog(emeraldProfile(profile)),
    buildHeldItemCatalog: (profile) => buildEmeraldHeldItemCatalog(emeraldProfile(profile)),
  };
}

export interface GameProfileEntry {
  readonly load: (romPath: string) => Effect.Effect<GameRomProfile, unknown>;
  readonly create: (
    profile: GameRomProfile | null,
    observer: LiveAssemblerTraceObserver | null,
  ) => LiveStateAssembler;
  readonly bag: GameBagAdapter | null;
  readonly options: GameOptionsAdapter | null;
  readonly repel: GameRepelAdapter | null;
  readonly pokemon: GamePokemonAdapter | null;
  readonly romPatcher: GameRomPatchAdapter | null;
  readonly milestones: readonly RomBossMilestoneSpec[];
}

function frlgEntry<Id extends FrlgLayout["profileId"]>(
  layout: FrlgLayout & { readonly profileId: Id },
): GameProfileEntry & { readonly id: Id } {
  const id = layout.profileId;
  return {
    id,
    load: (path) => loadFrlgRomProfile(path, layout),
    create: (profile, observer) =>
      new FrlgLiveAssembler(id, profile?.profileId === id ? frlgProfile(profile) : null, observer),
    bag: FRLG_BAG_ADAPTER,
    options: FRLG_OPTIONS_ADAPTER,
    repel: FRLG_REPEL_ADAPTER,
    pokemon: frlgPokemonAdapter(layout),
    romPatcher: {
      patchAttackBasedTmCompat: (params) => patchFrlgAttackBasedTmCompat(layout, params),
    },
    milestones: FRLG_BOSS_MILESTONES,
  };
}

function emeraldEntry<Id extends EmeraldLayout["profileId"]>(
  layout: EmeraldLayout & { readonly profileId: Id },
): GameProfileEntry & { readonly id: Id } {
  const id = layout.profileId;
  return {
    id,
    load: (path) => loadEmeraldRomProfile(path, layout),
    create: (profile, observer) =>
      new EmeraldLiveAssembler(
        id,
        profile?.profileId === id ? emeraldProfile(profile) : null,
        observer,
      ),
    bag: EMERALD_BAG_ADAPTER,
    options: FRLG_OPTIONS_ADAPTER,
    repel: FRLG_REPEL_ADAPTER,
    pokemon: emeraldPokemonAdapter(layout),
    romPatcher: {
      patchAttackBasedTmCompat: (params) => patchEmeraldAttackBasedTmCompat(layout, params),
    },
    milestones: EMERALD_BOSS_MILESTONES,
  };
}

export const PROFILE_REGISTRY: {
  readonly [Id in MemoryProfileId]: GameProfileEntry & { readonly id: Id };
} = {
  ired_rev0: {
    id: "ired_rev0",
    load: loadBlack2RomProfile,
    create: (profile, observer) =>
      new Black2LiveAssembler(isBlack2Profile(profile) ? profile : null, observer),
    bag: BLACK2_BAG_ADAPTER,
    options: DS_OPTIONS_ADAPTER,
    repel: DS_REPEL_ADAPTER,
    pokemon: BLACK2_POKEMON_ADAPTER,
    romPatcher: BLACK2_ROM_PATCH_ADAPTER,
    milestones: BLACK2_BOSS_MILESTONES,
  },
  cpud_rev0: {
    id: "cpud_rev0",
    load: loadPlatinumRomProfile,
    create: (profile, observer) =>
      new PlatinumLiveAssembler(isPlatinumProfile(profile) ? profile : null, observer),
    bag: PLATINUM_BAG_ADAPTER,
    options: DS_OPTIONS_ADAPTER,
    repel: DS_REPEL_ADAPTER,
    pokemon: PLATINUM_POKEMON_ADAPTER,
    romPatcher: PLATINUM_ROM_PATCH_ADAPTER,
    milestones: PLATINUM_BOSS_MILESTONES,
  },
  bprd_rev0: frlgEntry(BPRD_REV0_LAYOUT),
  bpgd_rev0: frlgEntry(BPGD_REV0_LAYOUT),
  bped_rev0: emeraldEntry(BPED_REV0_LAYOUT),
};

export const SUPPORTED_LIVE_GAMES_LABEL = formatMemoryProfileList(MEMORY_PROFILE_IDS);

export function getSessionCapabilities(profileId: MemoryProfileId | null): SessionCapabilities {
  if (profileId === null) {
    return EMPTY_SESSION_CAPABILITIES;
  }
  const entry = PROFILE_REGISTRY[profileId];
  return {
    bagEditor: entry.bag !== null,
    pokemonEditor: entry.pokemon !== null,
    steadyRepel: entry.repel !== null,
    autoBattleStyle: entry.options !== null,
  };
}

export function getRomPostPatchCapabilities(
  profileId: MemoryProfileId | null,
): RomPostPatchCapabilities {
  if (profileId === null) {
    return EMPTY_ROM_POST_PATCH_CAPABILITIES;
  }
  return {
    attackBasedTmCompat: PROFILE_REGISTRY[profileId].romPatcher !== null,
  };
}

export function formatSupportedGamesForCapability(capability?: keyof SessionCapabilities): string {
  if (!capability) {
    return SUPPORTED_LIVE_GAMES_LABEL;
  }
  const matching = MEMORY_PROFILE_IDS.filter((id) => getSessionCapabilities(id)[capability]);
  return formatMemoryProfileList(matching);
}

export function detectMemoryProfile(header: RomHeaderInfo | null): MemoryProfileId | null {
  if (!header) return null;
  for (const id of MEMORY_PROFILE_IDS) {
    const meta = MEMORY_PROFILE_META[id];
    if (
      meta.system === header.system &&
      meta.gameCode === header.gameCode &&
      meta.revision === header.revision
    ) {
      return id;
    }
  }
  return null;
}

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
    if (!resolvedId) return null;
    return yield* PROFILE_REGISTRY[resolvedId]
      .load(romPath)
      .pipe(Effect.catch(() => Effect.succeed(null)));
  });
}

export function createLiveAssembler(
  profileId: MemoryProfileId,
  romProfile: GameRomProfile | null,
  traceObserver: LiveAssemblerTraceObserver | null = null,
): LiveStateAssembler {
  return PROFILE_REGISTRY[profileId].create(romProfile, traceObserver);
}

export function getGameBagAdapter(profileId: MemoryProfileId | null): GameBagAdapter | null {
  return profileId ? PROFILE_REGISTRY[profileId].bag : null;
}

export function getGameOptionsAdapter(
  profileId: MemoryProfileId | null,
): GameOptionsAdapter | null {
  return profileId ? PROFILE_REGISTRY[profileId].options : null;
}

export function getGameRepelAdapter(profileId: MemoryProfileId | null): GameRepelAdapter | null {
  return profileId ? PROFILE_REGISTRY[profileId].repel : null;
}

export function getGamePokemonAdapter(
  profileId: MemoryProfileId | null,
): GamePokemonAdapter | null {
  return profileId ? PROFILE_REGISTRY[profileId].pokemon : null;
}

export function getGameRomPatchAdapter(
  profileId: MemoryProfileId | null,
): GameRomPatchAdapter | null {
  return profileId ? PROFILE_REGISTRY[profileId].romPatcher : null;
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
  return profileId
    ? resolveMilestonesFromRom(PROFILE_REGISTRY[profileId].milestones, romProfile)
    : [];
}
