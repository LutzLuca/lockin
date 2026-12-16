import type {
  BagItemEdit,
  BagPocketId,
  BagPocketState,
  BossMilestoneDefinition,
  DecodedPokemonSummary,
  EditPartyPokemonInput,
  EditablePartyPokemon,
  ItemCatalogEntry,
  LiveGameState,
  MemoryProfileId,
  PokemonCatalogItem,
  PokemonCatalogMove,
  PokemonCatalogSpecies,
  QuickItemPreset,
  SpawnPokemonInput,
} from "@lockin/domain";
import type { BizHawkPcBoxesDelta, BizHawkRamSnapshot } from "./bridge-contracts.ts";
import type { PcTraceDecision, RamTraceDecision } from "./debug-trace.ts";
import type { ActiveTrainerIdentity } from "./pokemon-math.ts";
import type { FormPersonalIndexResolver } from "./pokemon-types.ts";
import type { SafeRamBytePatch } from "./safe-ram.ts";

export interface RomBossMilestoneSpec extends BossMilestoneDefinition {
  readonly trainerIds: readonly number[];
}

export interface GameRomProfile {
  readonly profileId: MemoryProfileId;
  readonly gameCode: string;
  readonly revision: number;
  readonly speciesNames: readonly string[];
  readonly abilities: readonly string[];
  readonly items: readonly string[];
  readonly moves: readonly string[];
  readonly movePps: readonly number[];
  readonly tmHmMoves: readonly number[];
  readonly locations: readonly string[];
  readonly resolveFormPersonalIndex?: FormPersonalIndexResolver;
  readonly speciesPrimaryTypes: readonly number[];
  readonly speciesBaseStats: readonly (readonly [number, number, number, number, number, number])[];
  readonly speciesGrowthRates: readonly number[];
  readonly speciesAbilities: readonly (readonly [number, number])[];
  readonly speciesGenderRatios: readonly number[];
  readonly speciesBaseFriendship: readonly number[];
  readonly trainerMaxLevels: readonly number[];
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
  ): {
    readonly state: LiveGameState | null;
    readonly needsResync: boolean;
    readonly ignored?: boolean;
  };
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

export interface GameRepelAdapter {
  readonly maxRepelSteps: number;
  decodeSteps(repelBytes: Uint8Array): number;
  encodeStepsPatch(steps: number): SafeRamBytePatch;
}

export interface GamePokemonAdapter {
  readonly boxCount: number;
  // Some games unlock PC boxes in batches. Their party and trainer reads supply the current limit.
  availableBoxCount?(auxKey: number | null): number;
  readonly slotsPerBox: number;
  readonly maxSpeciesId: number;
  readonly maxMoveId: number;
  readonly maxItemId: number;
  readonly defaultTrainerName: string;
  decodeTrainerInfo(bytes: Uint8Array): ActiveTrainerIdentity;
  encodeBoxedSpawn(params: {
    readonly input: SpawnPokemonInput;
    readonly trainer: ActiveTrainerIdentity;
    readonly profile: GameRomProfile | null;
  }): { readonly bytes: Uint8Array; readonly decoded: DecodedPokemonSummary };
  findEmptyPcSlot(boxBytes: Uint8Array, preferredSlot?: number | null): number | null;
  buildPcSpawnPatch(
    boxBytes: Uint8Array,
    slotIndex: number,
    monBytes: Uint8Array,
  ): readonly SafeRamBytePatch[];
  decodeEditableParty(
    partyBytes: Uint8Array,
    auxCount: number | null,
    profile: GameRomProfile | null,
    debugIgnoredKeys: ReadonlySet<string>,
  ): readonly EditablePartyPokemon[];
  patchPartySlot(params: {
    readonly partyBytes: Uint8Array;
    readonly auxCount: number | null;
    readonly edit: EditPartyPokemonInput;
    readonly profile: GameRomProfile | null;
  }): { readonly patches: readonly SafeRamBytePatch[]; readonly summary: string };
  buildSpeciesCatalog(profile: GameRomProfile | null): readonly PokemonCatalogSpecies[];
  buildMoveCatalog(profile: GameRomProfile | null): readonly PokemonCatalogMove[];
  buildHeldItemCatalog(profile: GameRomProfile | null): readonly PokemonCatalogItem[];
}

export interface TmCompatPatchOptions {
  readonly fullHMCompat: boolean;
  readonly includeRandomizedLevelUpSanity: boolean;
}

export interface TmCompatPatchStats {
  readonly speciesPatched: number;
  readonly tmCount: number;
  readonly hmCount: number;
  readonly tmBitsSet: number;
}

export interface TmCompatPatchResult {
  readonly patchedRom: Buffer;
  readonly stats: TmCompatPatchStats;
}

export interface GameRomPatchAdapter {
  patchAttackBasedTmCompat(params: {
    readonly baseRom: Buffer;
    readonly randomizedRom: Buffer;
    readonly options: TmCompatPatchOptions;
  }): TmCompatPatchResult;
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
