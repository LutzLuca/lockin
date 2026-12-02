import { randomUUID } from "node:crypto";
import type {
  DebugPokemonRecord,
  EditPartyPokemonInput,
  LiveGameState,
  LivePokemonEditorState,
  MemoryProfileId,
  PcBoxOccupancySummary,
  SetDebugPokemonIgnoredInput,
  SpawnPokemonInput,
  SpawnPokemonResult,
  UndoPokemonEditResult,
} from "@lockin/domain";
import {
  SUPPORTED_LIVE_GAMES_LABEL,
  getGamePokemonAdapter,
  type GamePokemonAdapter,
  type GameRomProfile,
} from "./game-profile.ts";
import {
  SafeRamError,
  applySafeRegionEdit,
  isSafeRamError,
  pcBoxRegionName,
  undoSafeRegionEdit,
  type SafeRamBytePatch,
  type SafeRamRegionClient,
  type SafeRamRegionName,
  type SafeRamRegionReadResult,
} from "./safe-ram.ts";
import type { DetectedEvent } from "./tracker/detector.ts";

const MAX_POKEMON_UNDO_ENTRIES = 20;

interface PokemonUndoEntry {
  readonly id: string;
  readonly region: SafeRamRegionName;
  readonly expectedEpoch: number;
  readonly expectedHash: string;
  readonly undoPatches: readonly SafeRamBytePatch[];
  readonly summary: string;
  readonly createdAtMs: number;
  readonly spawnedInstanceKey?: string;
  readonly spawnedDebugRecord?: DebugPokemonRecord;
}

export interface PokemonEditorDetectorHandle {
  addDebugIgnoredPokemon(record: DebugPokemonRecord): void;
  removeDebugIgnoredPokemon(instanceKey: string, remainingIdentityKeys: ReadonlySet<string>): void;
  clearPartyHpBaseline(): void;
  observe(state: LiveGameState): readonly DetectedEvent[];
}

export interface PokemonEditorSessionContext {
  readonly attemptId: string;
  readonly memoryProfile: MemoryProfileId | null;
  readonly connected: boolean;
  readonly ramClient: SafeRamRegionClient;
  readonly romProfile: GameRomProfile | null;
  readonly liveState: LiveGameState | null;
  readonly detector: PokemonEditorDetectorHandle | null;
}

export interface PokemonEditorDeps {
  readonly enqueueRamOp: <T>(fn: () => Promise<T>) => Promise<T>;
  readonly getSessionContext: () => PokemonEditorSessionContext | null;
  readonly upsertDebugPokemon: (attemptId: string, record: DebugPokemonRecord) => Promise<void>;
  readonly deleteDebugPokemon: (attemptId: string, instanceKey: string) => Promise<void>;
  readonly ignoreTrackedSpawnIfRecorded: (attemptId: string, instanceKey: string) => Promise<void>;
  readonly onDetectedEvents: (attemptId: string, events: readonly DetectedEvent[]) => void;
  readonly onDebugIgnoreChanged: () => void;
  readonly resolveAdapter?: (profile: MemoryProfileId | null) => GamePokemonAdapter | null;
  readonly now?: () => number;
  readonly createId?: () => string;
}

function createUnsupportedEditorState(disabledReason: string): LivePokemonEditorState {
  return {
    supported: false,
    canEdit: false,
    disabledReason,
    boxCount: 0,
    slotsPerBox: 30,
    party: [],
    boxes: [],
    speciesCatalog: [],
    moveCatalog: [],
    itemCatalog: [],
    pendingUndo: null,
    undoDepth: 0,
    debugPokemon: [],
  };
}

export class PokemonEditorController {
  readonly #deps: PokemonEditorDeps;
  readonly #resolveAdapter: (profile: MemoryProfileId | null) => GamePokemonAdapter | null;
  readonly #now: () => number;
  readonly #createId: () => string;
  #activeDebugPokemon: DebugPokemonRecord[] = [];
  #provisionalDebugIgnored: DebugPokemonRecord[] = [];
  readonly #activeDebugIgnoredKeys = new Set<string>();
  #pokemonUndoStack: PokemonUndoEntry[] = [];

  constructor(deps: PokemonEditorDeps) {
    this.#deps = deps;
    this.#resolveAdapter = deps.resolveAdapter ?? getGamePokemonAdapter;
    this.#now = deps.now ?? (() => Date.now());
    this.#createId = deps.createId ?? (() => randomUUID());
  }

  get debugIgnoredInstanceKeys(): ReadonlySet<string> {
    return this.#activeDebugIgnoredKeys;
  }

  prepareAttemptSession(savedDebugPokemon: readonly DebugPokemonRecord[]): void {
    this.#activeDebugPokemon = [...savedDebugPokemon];
    this.#provisionalDebugIgnored = [];
    this.#rebuildDebugIgnoredKeys();
    this.#pokemonUndoStack = [];
  }

  onSessionEnded(): void {
    this.#activeDebugPokemon = [];
    this.#provisionalDebugIgnored = [];
    this.#activeDebugIgnoredKeys.clear();
    this.#pokemonUndoStack = [];
  }

  onEpochRestored(epoch: number): void {
    this.#pruneUndoStackForEpoch(epoch);
  }

  #rebuildDebugIgnoredKeys(): void {
    this.#activeDebugIgnoredKeys.clear();
    for (const rec of this.#activeDebugPokemon) {
      this.#activeDebugIgnoredKeys.add(rec.instanceKey);
      this.#activeDebugIgnoredKeys.add(`${rec.identityKey}:shedinja`);
    }
    for (const rec of this.#provisionalDebugIgnored) {
      this.#activeDebugIgnoredKeys.add(rec.instanceKey);
      this.#activeDebugIgnoredKeys.add(`${rec.identityKey}:shedinja`);
    }
  }

  #remainingDebugIdentityKeys(): ReadonlySet<string> {
    const ids = new Set<string>();
    for (const rec of this.#activeDebugPokemon) ids.add(rec.identityKey);
    for (const rec of this.#provisionalDebugIgnored) ids.add(rec.identityKey);
    return ids;
  }

  #pruneUndoStackForEpoch(epoch: number): void {
    this.#pokemonUndoStack = this.#pokemonUndoStack.filter(
      (entry) => entry.expectedEpoch === epoch,
    );
  }

  #pushPokemonUndo(entry: PokemonUndoEntry): void {
    this.#pokemonUndoStack.push(entry);
    if (this.#pokemonUndoStack.length > MAX_POKEMON_UNDO_ENTRIES) {
      this.#pokemonUndoStack.splice(0, this.#pokemonUndoStack.length - MAX_POKEMON_UNDO_ENTRIES);
    }
  }

  #buildBoxOccupancySummaries(
    adapter: GamePokemonAdapter,
    liveState: LiveGameState | null,
  ): readonly PcBoxOccupancySummary[] {
    const occupiedByBox = Array.from({ length: adapter.boxCount }, () => new Set<number>());
    const boxNames = Array.from({ length: adapter.boxCount }, (_, i) => `BOX ${i + 1}`);
    const boxed = liveState?.boxedPokemon ?? [];
    for (const mon of boxed) {
      if (mon.box >= 0 && mon.box < adapter.boxCount) {
        occupiedByBox[mon.box]?.add(mon.slot);
        if (mon.boxName) {
          boxNames[mon.box] = mon.boxName;
        }
      }
    }
    return occupiedByBox.map((occupiedSet, boxIndex) => {
      const occupiedSlots = [...occupiedSet].toSorted((a, b) => a - b);
      let firstEmptySlot: number | null = null;
      for (let slot = 0; slot < adapter.slotsPerBox; slot++) {
        if (!occupiedSet.has(slot)) {
          firstEmptySlot = slot;
          break;
        }
      }
      return {
        boxIndex,
        name: boxNames[boxIndex] ?? `BOX ${boxIndex + 1}`,
        occupiedSlots,
        firstEmptySlot,
      };
    });
  }

  #buildLiveEditorState(
    adapter: GamePokemonAdapter,
    partyRead: SafeRamRegionReadResult,
    ctx: PokemonEditorSessionContext,
  ): LivePokemonEditorState {
    this.#pruneUndoStackForEpoch(partyRead.epoch);
    const profile = ctx.romProfile;
    const party = partyRead.bytes
      ? adapter.decodeEditableParty(
          partyRead.bytes,
          partyRead.auxKey,
          profile,
          this.#activeDebugIgnoredKeys,
        )
      : [];
    const topUndo = this.#pokemonUndoStack.at(-1) ?? null;
    return {
      supported: true,
      canEdit: partyRead.canEdit,
      disabledReason: partyRead.reason,
      boxCount: adapter.boxCount,
      slotsPerBox: adapter.slotsPerBox,
      party,
      boxes: this.#buildBoxOccupancySummaries(adapter, ctx.liveState),
      speciesCatalog: adapter.buildSpeciesCatalog(profile),
      moveCatalog: adapter.buildMoveCatalog(profile),
      itemCatalog: adapter.buildHeldItemCatalog(profile),
      pendingUndo: topUndo
        ? { id: topUndo.id, summary: topUndo.summary, createdAtMs: topUndo.createdAtMs }
        : null,
      undoDepth: this.#pokemonUndoStack.length,
      debugPokemon: [...this.#activeDebugPokemon],
    };
  }

  #requireConnectedContext(): {
    readonly ctx: PokemonEditorSessionContext;
    readonly adapter: GamePokemonAdapter;
  } {
    const ctx = this.#deps.getSessionContext();
    if (!ctx || !ctx.connected) {
      throw new Error("BizHawk session is not connected.");
    }
    const adapter = this.#resolveAdapter(ctx.memoryProfile);
    if (!adapter) {
      throw new Error(`Pokemon editing currently supports ${SUPPORTED_LIVE_GAMES_LABEL}.`);
    }
    return { ctx, adapter };
  }

  getLivePokemonEditor(): Promise<LivePokemonEditorState> {
    return this.#deps.enqueueRamOp(async () => {
      const ctx = this.#deps.getSessionContext();
      if (!ctx || !ctx.connected) {
        return createUnsupportedEditorState(
          "Connect to a live BizHawk session to spawn or edit Pokemon.",
        );
      }
      const adapter = this.#resolveAdapter(ctx.memoryProfile);
      if (!adapter) {
        return createUnsupportedEditorState(
          `Pokemon editing currently supports ${SUPPORTED_LIVE_GAMES_LABEL}.`,
        );
      }
      const partyRead = await ctx.ramClient.readRegion("party");
      return this.#buildLiveEditorState(adapter, partyRead, ctx);
    });
  }

  spawnPokemon(input: SpawnPokemonInput): Promise<SpawnPokemonResult> {
    return this.#deps.enqueueRamOp(async () => {
      const ctx = this.#deps.getSessionContext();
      if (!ctx || !ctx.connected) {
        throw new Error("BizHawk session is not connected.");
      }
      const adapter = this.#resolveAdapter(ctx.memoryProfile);
      if (!adapter) {
        throw new Error(`Pokemon spawning currently supports ${SUPPORTED_LIVE_GAMES_LABEL}.`);
      }
      if (
        input.boxIndex !== undefined &&
        input.boxIndex !== null &&
        input.boxIndex >= adapter.boxCount
      ) {
        throw new Error(
          `Box ${input.boxIndex + 1} does not exist in this game (max ${adapter.boxCount}).`,
        );
      }

      const trainerRead = await ctx.ramClient.readRegion("trainer");
      const fallbackTrainer = {
        otName: adapter.defaultTrainerName,
        otGender: 0 as const,
        tid: ctx.liveState?.trainer?.tid ?? 0,
        sid: ctx.liveState?.trainer?.sid ?? 0,
      };
      const trainer = trainerRead.bytes
        ? adapter.decodeTrainerInfo(trainerRead.bytes)
        : fallbackTrainer;

      const { bytes: monBytes, decoded } = adapter.encodeBoxedSpawn({
        input,
        trainer,
        profile: ctx.romProfile,
      });

      const ignoreInTracker = input.ignoreInTracker !== false;
      const debugRecord: DebugPokemonRecord = {
        instanceKey: decoded.instanceKey,
        identityKey: decoded.identityKey,
        speciesId: decoded.speciesId,
        speciesName: decoded.speciesName,
        displayName: decoded.displayName,
        createdAtMs: this.#now(),
      };

      const candidateBoxes: number[] = [];
      if (input.boxIndex !== undefined && input.boxIndex !== null) {
        candidateBoxes.push(input.boxIndex);
      } else {
        const summaries = this.#buildBoxOccupancySummaries(adapter, ctx.liveState);
        const startBox =
          ctx.liveState?.currentBox !== null &&
          ctx.liveState?.currentBox !== undefined &&
          ctx.liveState.currentBox >= 0 &&
          ctx.liveState.currentBox < adapter.boxCount
            ? ctx.liveState.currentBox
            : 0;
        const likelyOpen: number[] = [];
        const likelyFull: number[] = [];
        for (let i = 0; i < adapter.boxCount; i++) {
          const idx = (startBox + i) % adapter.boxCount;
          if (summaries[idx]?.firstEmptySlot !== null) {
            likelyOpen.push(idx);
          } else {
            likelyFull.push(idx);
          }
        }
        candidateBoxes.push(...likelyOpen, ...likelyFull);
      }

      // Pre-register debug ignore before the RAM write so the immediate postWrite PC delta never emits tracker events.
      const wasAlreadyIgnored = this.#activeDebugIgnoredKeys.has(debugRecord.instanceKey);
      if (ignoreInTracker && !wasAlreadyIgnored) {
        this.#provisionalDebugIgnored = [
          debugRecord,
          ...this.#provisionalDebugIgnored.filter((r) => r.instanceKey !== debugRecord.instanceKey),
        ];
        this.#rebuildDebugIgnoredKeys();
        ctx.detector?.addDebugIgnoredPokemon(debugRecord);
      }

      let writeConfirmed = false;
      try {
        const explicitTarget = input.boxIndex !== undefined && input.boxIndex !== null;

        const attemptSpawnInBox = async (
          candidatePos: number,
        ): Promise<{
          readonly boxIdx: number;
          readonly slotIdx: number;
          readonly applied: Awaited<ReturnType<typeof applySafeRegionEdit>>;
        } | null> => {
          const boxIdx = candidateBoxes[candidatePos];
          if (boxIdx === undefined) return null;
          const slotRef: { value: number | null } = { value: null };
          const res = await applySafeRegionEdit({
            client: ctx.ramClient,
            region: pcBoxRegionName(boxIdx),
            computePatches: ({ bytes }) => {
              slotRef.value = adapter.findEmptyPcSlot(
                bytes,
                explicitTarget ? input.slotIndex : null,
              );
              if (slotRef.value === null) {
                if (explicitTarget) {
                  throw new SafeRamError(
                    "pre_write_rejected",
                    input.slotIndex !== undefined && input.slotIndex !== null
                      ? `PC Box ${boxIdx + 1} Slot ${input.slotIndex + 1} is already occupied.`
                      : `PC Box ${boxIdx + 1} is full.`,
                  );
                }
                return [];
              }
              return adapter.buildPcSpawnPatch(bytes, slotRef.value, monBytes);
            },
          });
          if (res.changed && slotRef.value !== null) {
            return { boxIdx, slotIdx: slotRef.value, applied: res };
          }
          return attemptSpawnInBox(candidatePos + 1);
        };

        const spawnOutcome = await attemptSpawnInBox(0);
        const afterHash = spawnOutcome?.applied.after.regionHash ?? null;
        if (!spawnOutcome || !afterHash) {
          throw new SafeRamError(
            "pre_write_rejected",
            "All PC boxes are full. Free a PC box slot before spawning.",
          );
        }
        writeConfirmed = true;
        const { boxIdx: chosenBox, slotIdx: chosenSlot, applied } = spawnOutcome;

        // Record Undo and active in-memory debug ignore immediately after confirmed RAM write so
        // any downstream persistence error cannot strip Undo or tracker suppression.
        const summary = `Spawned ${decoded.displayName} (Lv.${input.level}) into Box ${chosenBox + 1} Slot ${chosenSlot + 1}`;
        this.#pushPokemonUndo({
          id: this.#createId(),
          region: pcBoxRegionName(chosenBox),
          expectedEpoch: applied.after.epoch,
          expectedHash: afterHash,
          undoPatches: applied.undoPatches,
          summary,
          createdAtMs: this.#now(),
          spawnedInstanceKey: decoded.instanceKey,
          ...(ignoreInTracker ? { spawnedDebugRecord: debugRecord } : {}),
        });

        if (ignoreInTracker) {
          this.#provisionalDebugIgnored = this.#provisionalDebugIgnored.filter(
            (r) => r.instanceKey !== debugRecord.instanceKey,
          );
          this.#activeDebugPokemon = [
            debugRecord,
            ...this.#activeDebugPokemon.filter((r) => r.instanceKey !== debugRecord.instanceKey),
          ];
          this.#rebuildDebugIgnoredKeys();
          await this.#deps.upsertDebugPokemon(ctx.attemptId, debugRecord);
        }

        const partyRead = await ctx.ramClient.readRegion("party");
        return {
          state: this.#buildLiveEditorState(adapter, partyRead, ctx),
          spawned: {
            boxIndex: chosenBox,
            slotIndex: chosenSlot,
            displayName: decoded.displayName,
            instanceKey: decoded.instanceKey,
          },
        };
      } catch (err) {
        // Only roll back provisional ignore when the error guarantees no RAM write occurred.
        const definitelyNotWritten =
          !writeConfirmed && isSafeRamError(err) && err.code !== "uncertain_write";
        if (ignoreInTracker && !wasAlreadyIgnored && definitelyNotWritten) {
          this.#provisionalDebugIgnored = this.#provisionalDebugIgnored.filter(
            (r) => r.instanceKey !== debugRecord.instanceKey,
          );
          this.#rebuildDebugIgnoredKeys();
          ctx.detector?.removeDebugIgnoredPokemon(
            debugRecord.instanceKey,
            this.#remainingDebugIdentityKeys(),
          );
        }
        throw err;
      }
    });
  }

  editPartyPokemon(input: EditPartyPokemonInput): Promise<LivePokemonEditorState> {
    return this.#deps.enqueueRamOp(async () => {
      const { ctx, adapter } = this.#requireConnectedContext();
      let summary = `Edited Party Slot ${input.slot + 1}`;
      const res = await applySafeRegionEdit({
        client: ctx.ramClient,
        region: "party",
        computePatches: ({ bytes, auxKey }) => {
          const patched = adapter.patchPartySlot({
            partyBytes: bytes,
            auxCount: auxKey,
            edit: input,
            profile: ctx.romProfile,
          });
          summary = patched.summary;
          return patched.patches;
        },
      });

      if (res.changed && res.after.regionHash) {
        this.#pushPokemonUndo({
          id: this.#createId(),
          region: "party",
          expectedEpoch: res.after.epoch,
          expectedHash: res.after.regionHash,
          undoPatches: res.undoPatches,
          summary,
          createdAtMs: this.#now(),
        });
      }

      return this.#buildLiveEditorState(adapter, res.after, ctx);
    });
  }

  undoLastPokemonEdit(): Promise<UndoPokemonEditResult> {
    return this.#deps.enqueueRamOp(async () => {
      const { ctx, adapter } = this.#requireConnectedContext();
      const top = this.#pokemonUndoStack.at(-1);
      if (!top) {
        throw new Error("No recent Pokemon edit is available to undo.");
      }

      if (top.region === "party") {
        // Clear cached party HP baseline before restoring pre-edit bytes so Undo Heal cannot fabricate a faint/wipe.
        ctx.detector?.clearPartyHpBaseline();
      }

      let afterRead: SafeRamRegionReadResult;
      try {
        afterRead = await undoSafeRegionEdit({
          client: ctx.ramClient,
          region: top.region,
          expectedEpoch: top.expectedEpoch,
          expectedHash: top.expectedHash,
          undoPatches: top.undoPatches,
        });
      } catch (err) {
        if (isSafeRamError(err) && err.code === "cas_conflict") {
          // Drop stale CAS entry so the user is not blocked behind an edit whose memory moved on.
          this.#pokemonUndoStack.pop();
          throw new SafeRamError(
            "cas_conflict",
            `Undo blocked to protect your current game state (${err.message}).`,
            { cause: err },
          );
        }
        throw err;
      }

      this.#pokemonUndoStack.pop();
      if (top.spawnedDebugRecord) {
        const key = top.spawnedDebugRecord.instanceKey;
        await this.#deps.deleteDebugPokemon(ctx.attemptId, key);
        this.#activeDebugPokemon = this.#activeDebugPokemon.filter((r) => r.instanceKey !== key);
        this.#provisionalDebugIgnored = this.#provisionalDebugIgnored.filter(
          (r) => r.instanceKey !== key,
        );
        this.#rebuildDebugIgnoredKeys();
        ctx.detector?.removeDebugIgnoredPokemon(key, this.#remainingDebugIdentityKeys());
      }

      if (top.spawnedInstanceKey) {
        await this.#deps.ignoreTrackedSpawnIfRecorded(ctx.attemptId, top.spawnedInstanceKey);
      }

      const partyRead =
        top.region === "party" ? afterRead : await ctx.ramClient.readRegion("party");
      return {
        state: this.#buildLiveEditorState(adapter, partyRead, ctx),
        undoneSummary: top.summary,
      };
    });
  }

  setDebugPokemonIgnored(input: SetDebugPokemonIgnoredInput): Promise<LivePokemonEditorState> {
    return this.#deps.enqueueRamOp(async () => {
      const { ctx, adapter } = this.#requireConnectedContext();
      if (!input.ignored) {
        await this.#deps.deleteDebugPokemon(ctx.attemptId, input.instanceKey);
        this.#activeDebugPokemon = this.#activeDebugPokemon.filter(
          (r) => r.instanceKey !== input.instanceKey,
        );
        this.#provisionalDebugIgnored = this.#provisionalDebugIgnored.filter(
          (r) => r.instanceKey !== input.instanceKey,
        );
        this.#rebuildDebugIgnoredKeys();
        ctx.detector?.removeDebugIgnoredPokemon(
          input.instanceKey,
          this.#remainingDebugIdentityKeys(),
        );

        if (ctx.detector && ctx.liveState) {
          this.#deps.onDetectedEvents(ctx.attemptId, ctx.detector.observe(ctx.liveState));
        }
      } else {
        const liveMon =
          ctx.liveState?.party.find((m) => m.instanceKey === input.instanceKey) ??
          ctx.liveState?.boxedPokemon.find((m) => m.instanceKey === input.instanceKey);
        if (!liveMon) {
          throw new Error("Pokemon not found in live party or PC boxes.");
        }
        const rec: DebugPokemonRecord = {
          instanceKey: liveMon.instanceKey,
          identityKey: liveMon.identityKey,
          speciesId: liveMon.speciesId,
          speciesName: liveMon.speciesName,
          displayName: liveMon.displayName,
          createdAtMs: this.#now(),
        };
        await this.#deps.upsertDebugPokemon(ctx.attemptId, rec);
        this.#activeDebugPokemon = [
          rec,
          ...this.#activeDebugPokemon.filter((r) => r.instanceKey !== rec.instanceKey),
        ];
        this.#rebuildDebugIgnoredKeys();
        ctx.detector?.addDebugIgnoredPokemon(rec);
      }

      this.#deps.onDebugIgnoreChanged();
      const partyRead = await ctx.ramClient.readRegion("party");
      return this.#buildLiveEditorState(adapter, partyRead, ctx);
    });
  }
}
