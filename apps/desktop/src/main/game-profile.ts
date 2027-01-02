import {
  EMPTY_ROM_POST_PATCH_CAPABILITIES,
  EMPTY_SESSION_CAPABILITIES,
  MEMORY_PROFILE_IDS,
  MEMORY_PROFILE_META,
  formatMemoryProfileList,
  type BossMilestoneDefinition,
  type MemoryProfileId,
  type HgssProfileId,
  type RomPostPatchCapabilities,
  type SessionCapabilities,
} from "@lockin/domain";
import { Effect } from "effect";
import {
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
import { GEN3_CATCH_ODDS, type Gen3CatchOddsAdapter } from "./gen3/catch-odds.ts";
import {
  EmeraldLiveAssembler,
  FrlgLiveAssembler,
  GEN3_PC_BOX_COUNT,
  GEN3_PC_BOX_SLOTS,
} from "./gen3/decoder.ts";
import {
  BPED_REV0_LAYOUT,
  BPEE_REV0_LAYOUT,
  isEmeraldProfile,
  EMERALD_MAX_ITEM,
  loadEmeraldRomProfile,
  type EmeraldLayout,
  type EmeraldRomProfile,
} from "./gen3/emerald-profile.ts";
import {
  BPGD_REV0_LAYOUT,
  BPRD_REV0_LAYOUT,
  BPRE_REV0_LAYOUT,
  isFrlgProfile,
  FRLG_MAX_ITEM,
  loadFrlgRomProfile,
  type FrlgLayout,
  type FrlgRomProfile,
} from "./gen3/frlg-profile.ts";
import { EMERALD_BAG_ADAPTER, FRLG_BAG_ADAPTER } from "./gen3/items.ts";
import { FRLG_OPTIONS_ADAPTER } from "./gen3/options.ts";
import {
  buildGen3HeldItemCatalog,
  buildGen3MoveCatalog,
  buildGen3PcSpawnPatch,
  buildGen3SpeciesCatalog,
  decodeGen3EditablePartyPokemon,
  decodeGen3TrainerInfo,
  encodeGen3BoxedPokemon,
  findGen3EmptyPcSlot,
  patchGen3PartySlot,
} from "./gen3/pokemon-codec.ts";
import { EMERALD_BOSS_MILESTONES, FRLG_BOSS_MILESTONES } from "./gen3/progression.ts";
import { FRLG_REPEL_ADAPTER } from "./gen3/repel.ts";
import { GEN3_MAX_MOVE, GEN3_MAX_NATIONAL_SPECIES } from "./gen3/rom-profile.ts";
import {
  patchEmeraldAttackBasedTmCompat,
  patchFrlgAttackBasedTmCompat,
} from "./gen3/tm-compat-patcher.ts";
import { gen4CatchOdds } from "./gen4/catch-odds.ts";
import { Gen4LiveAssembler } from "./gen4/decoder.ts";
import { PLATINUM_BAG_ADAPTER } from "./gen4/items.ts";
import { isHgssProfile, loadHgssRomProfile } from "./gen4/hgss-profile.ts";
import {
  loadPlatinumRomProfile,
  CPUD_REV0_LAYOUT,
  CPUE_REV0_LAYOUT,
  type PlatinumLayout,
  isPlatinumProfile,
} from "./gen4/platinum-profile.ts";
import { gen4PokemonAdapter } from "./gen4/pokemon-codec.ts";
import { HGSS_BOSS_MILESTONES, PLATINUM_BOSS_MILESTONES } from "./gen4/progression.ts";
import { patchGen4AttackBasedTmCompat } from "./gen4/tm-compat-patcher.ts";
import {
  isBlack2Profile,
  loadBlack2RomProfile,
  IRED_REV0_LAYOUT,
  IREO_REV0_LAYOUT,
  type Black2Layout,
} from "./gen5/black2-profile.ts";
import { black2CatchOdds } from "./gen5/catch-odds.ts";
import { Black2LiveAssembler } from "./gen5/decoder.ts";
import { BLACK2_BAG_ADAPTER } from "./gen5/items.ts";
import { black2PokemonAdapter } from "./gen5/pokemon-codec.ts";
import { BLACK2_BOSS_MILESTONES } from "./gen5/progression.ts";
import { patchBlack2AttackBasedTmCompat } from "./gen5/tm-compat-patcher.ts";
import { DS_OPTIONS_ADAPTER } from "./nds-options.ts";
import { DS_REPEL_ADAPTER } from "./nds-repel.ts";
import { inspectRomHeader, type RomHeaderInfo } from "./rom.ts";

export {
  encodeOptionsU16Patch,
  type GameBagAdapter,
  type GameOptionsAdapter,
  type GamePokemonAdapter,
  type GameRepelAdapter,
  type GameRomPatchAdapter,
  type GameRomProfile,
  type LiveAssemblerTraceObserver,
  type LiveStateAssembler,
} from "./game-contracts.ts";
export {
  PROFILE_POLICIES,
  buildProfileKnownAreas,
  getAreaKeyNamespace,
  isE4GauntletActive,
  isHealingBerryItem,
  isTrackableLocationId,
  isTrackableLocationIdForPrefix,
  resolveProfileAreaName,
} from "./profile-policy.ts";

function frlgProfile(profile: GameRomProfile | null): FrlgRomProfile | null {
  return isFrlgProfile(profile) ? profile : null;
}

function emeraldProfile(profile: GameRomProfile | null): EmeraldRomProfile | null {
  return isEmeraldProfile(profile) ? profile : null;
}

function gen3PokemonAdapter(layout: FrlgLayout | EmeraldLayout): GamePokemonAdapter {
  const emerald = layout.gameFreakVersion === 3;
  const getProfile = (profile: GameRomProfile | null) => {
    if (profile?.profileId !== layout.profileId) return null;
    return emerald ? emeraldProfile(profile) : frlgProfile(profile);
  };
  const maxItemId = emerald ? EMERALD_MAX_ITEM : FRLG_MAX_ITEM;
  return {
    boxCount: GEN3_PC_BOX_COUNT,
    slotsPerBox: GEN3_PC_BOX_SLOTS,
    maxSpeciesId: GEN3_MAX_NATIONAL_SPECIES,
    maxMoveId: GEN3_MAX_MOVE,
    maxItemId,
    defaultTrainerName: layout.defaultTrainerName,
    decodeTrainerInfo: (bytes) => decodeGen3TrainerInfo(bytes, layout),
    encodeBoxedSpawn: ({ input, trainer, profile }) =>
      encodeGen3BoxedPokemon({
        layout,
        input,
        trainer,
        profile: getProfile(profile),
      }),
    findEmptyPcSlot: findGen3EmptyPcSlot,
    buildPcSpawnPatch: buildGen3PcSpawnPatch,
    decodeEditableParty: (partyBytes, auxCount, profile, debugIgnoredKeys) =>
      decodeGen3EditablePartyPokemon(
        partyBytes,
        auxCount ?? 0,
        getProfile(profile),
        debugIgnoredKeys,
        layout.profileId,
      ),
    patchPartySlot: ({ partyBytes, auxCount, edit, profile }) =>
      patchGen3PartySlot({
        partyBytes,
        partyCount: auxCount ?? 0,
        edit,
        profile: getProfile(profile),
        profileId: layout.profileId,
      }),
    buildSpeciesCatalog: (profile) => buildGen3SpeciesCatalog(getProfile(profile)),
    buildMoveCatalog: (profile) => buildGen3MoveCatalog(getProfile(profile)),
    buildHeldItemCatalog: (profile) => buildGen3HeldItemCatalog(getProfile(profile), maxItemId),
  };
}

export interface GameProfileEntry {
  readonly load: (romPath: string) => Effect.Effect<GameRomProfile, unknown>;
  readonly create: (
    profile: GameRomProfile | null,
    observer: LiveAssemblerTraceObserver | null,
  ) => LiveStateAssembler;
  readonly catchOdds: Gen3CatchOddsAdapter | typeof gen4CatchOdds | typeof black2CatchOdds | null;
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
    catchOdds: GEN3_CATCH_ODDS[id],
    load: (path) => loadFrlgRomProfile(path, layout),
    create: (profile, observer) =>
      new FrlgLiveAssembler(id, profile?.profileId === id ? frlgProfile(profile) : null, observer),
    bag: FRLG_BAG_ADAPTER,
    options: FRLG_OPTIONS_ADAPTER,
    repel: FRLG_REPEL_ADAPTER,
    pokemon: gen3PokemonAdapter(layout),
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
    catchOdds: GEN3_CATCH_ODDS[id],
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
    pokemon: gen3PokemonAdapter(layout),
    romPatcher: {
      patchAttackBasedTmCompat: (params) => patchEmeraldAttackBasedTmCompat(layout, params),
    },
    milestones: EMERALD_BOSS_MILESTONES,
  };
}

function hgssEntry<Id extends HgssProfileId>(id: Id): GameProfileEntry & { readonly id: Id } {
  return {
    id,
    load: (path) => loadHgssRomProfile(path, id),
    create: (profile, observer) =>
      new Gen4LiveAssembler(id, isHgssProfile(profile) ? profile : null, observer),
    catchOdds: gen4CatchOdds,
    romPatcher: { patchAttackBasedTmCompat: (params) => patchGen4AttackBasedTmCompat(params, id) },
    milestones: HGSS_BOSS_MILESTONES,
    // Keep writes unavailable until idle, CAS and Save/Continue have been traced per build.
    bag: null,
    options: null,
    repel: null,
    pokemon: null,
  };
}

function platinumEntry<Id extends PlatinumLayout["profileId"]>(
  layout: PlatinumLayout & { readonly profileId: Id },
): GameProfileEntry & { readonly id: Id } {
  const id = layout.profileId;
  return {
    id,
    catchOdds: gen4CatchOdds,
    load: (path) => loadPlatinumRomProfile(path, layout),
    create: (profile, observer) =>
      new Gen4LiveAssembler(id, isPlatinumProfile(profile) ? profile : null, observer),
    bag: PLATINUM_BAG_ADAPTER,
    options: DS_OPTIONS_ADAPTER,
    repel: DS_REPEL_ADAPTER,
    pokemon: gen4PokemonAdapter(id),
    romPatcher: {
      patchAttackBasedTmCompat: (params) => patchGen4AttackBasedTmCompat(params, layout),
    },
    milestones: PLATINUM_BOSS_MILESTONES,
  };
}

function black2Entry<Id extends Black2Layout["profileId"]>(
  layout: Black2Layout & { readonly profileId: Id },
): GameProfileEntry & { readonly id: Id } {
  const id = layout.profileId;
  return {
    id,
    catchOdds: black2CatchOdds,
    load: (path) => loadBlack2RomProfile(path, layout),
    create: (profile, observer) =>
      new Black2LiveAssembler(
        id,
        isBlack2Profile(profile) && profile.profileId === id ? profile : null,
        observer,
      ),
    bag: BLACK2_BAG_ADAPTER,
    options: DS_OPTIONS_ADAPTER,
    repel: DS_REPEL_ADAPTER,
    pokemon: black2PokemonAdapter(layout),
    romPatcher: {
      patchAttackBasedTmCompat: (params) => patchBlack2AttackBasedTmCompat(layout, params),
    },
    milestones: BLACK2_BOSS_MILESTONES,
  };
}

export const PROFILE_REGISTRY: {
  readonly [Id in MemoryProfileId]: GameProfileEntry & { readonly id: Id };
} = {
  ired_rev0: black2Entry(IRED_REV0_LAYOUT),
  ireo_rev0: black2Entry(IREO_REV0_LAYOUT),
  ipke_rev0: hgssEntry("ipke_rev0"),
  ipkd_rev0: hgssEntry("ipkd_rev0"),
  ipge_rev0: hgssEntry("ipge_rev0"),
  ipgd_rev0: hgssEntry("ipgd_rev0"),
  cpud_rev0: platinumEntry(CPUD_REV0_LAYOUT),
  cpue_rev0: platinumEntry(CPUE_REV0_LAYOUT),
  bpre_rev0: frlgEntry(BPRE_REV0_LAYOUT),
  bprd_rev0: frlgEntry(BPRD_REV0_LAYOUT),
  bpgd_rev0: frlgEntry(BPGD_REV0_LAYOUT),
  bped_rev0: emeraldEntry(BPED_REV0_LAYOUT),
  bpee_rev0: emeraldEntry(BPEE_REV0_LAYOUT),
};

export const SUPPORTED_LIVE_GAMES_LABEL = formatMemoryProfileList(MEMORY_PROFILE_IDS);

export function getSessionCapabilities(profileId: MemoryProfileId | null): SessionCapabilities {
  if (profileId === null) return EMPTY_SESSION_CAPABILITIES;
  const entry = PROFILE_REGISTRY[profileId];
  return {
    bagEditor: entry.bag !== null,
    pokemonEditor: entry.pokemon !== null,
    steadyRepel: entry.repel !== null,
    autoBattleStyle: entry.options !== null,
    catchOdds: entry.catchOdds !== null,
  };
}

export function getRomPostPatchCapabilities(
  profileId: MemoryProfileId | null,
): RomPostPatchCapabilities {
  if (profileId === null) return EMPTY_ROM_POST_PATCH_CAPABILITIES;
  return { attackBasedTmCompat: PROFILE_REGISTRY[profileId].romPatcher !== null };
}

export function formatSupportedGamesForCapability(capability?: keyof SessionCapabilities): string {
  if (!capability) return SUPPORTED_LIVE_GAMES_LABEL;
  return formatMemoryProfileList(
    MEMORY_PROFILE_IDS.filter((id) => getSessionCapabilities(id)[capability]),
  );
}

export function detectMemoryProfile(header: RomHeaderInfo | null): MemoryProfileId | null {
  if (!header) return null;
  return (
    MEMORY_PROFILE_IDS.find((id) => {
      const meta = MEMORY_PROFILE_META[id];
      return (
        meta.system === header.system &&
        meta.gameCode === header.gameCode &&
        meta.revision === header.revision
      );
    }) ?? null
  );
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
            yield* inspectRomHeader(romPath).pipe(Effect.orElseSucceed(() => null)),
          );
    if (!resolvedId) return null;
    return yield* PROFILE_REGISTRY[resolvedId].load(romPath).pipe(Effect.orElseSucceed(() => null));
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
