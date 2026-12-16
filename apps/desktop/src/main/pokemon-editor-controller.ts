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
import { Effect } from "effect";
import {
  CapabilityUnsupportedError,
  PokemonEditError,
  SessionNotConnectedError,
  formatUnknownError,
} from "./errors.ts";
import {
  formatSupportedGamesForCapability,
  getGamePokemonAdapter,
  type GamePokemonAdapter,
  type GameRomProfile,
} from "./game-profile.ts";
import {
  SafeRamError,
  applySafeRegionEditEffect,
  isSafeRamError,
  pcBoxRegionName,
  undoSafeRegionEditEffect,
  type SafeRamBytePatch,
  type SafeRamRegionClient,
  type SafeRamRegionName,
  type SafeRamRegionReadResult,
  type SafeRegionEditResult,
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
    boxCount: number,
  ): readonly PcBoxOccupancySummary[] {
    const occupiedByBox = Array.from({ length: boxCount }, () => new Set<number>());
    const boxNames = Array.from({ length: boxCount }, (_, i) => `BOX ${i + 1}`);
    const boxed = liveState?.boxedPokemon ?? [];
    for (const mon of boxed) {
      if (mon.box >= 0 && mon.box < boxCount) {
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
    const boxCount = adapter.availableBoxCount?.(partyRead.auxKey) ?? adapter.boxCount;
    const topUndo = this.#pokemonUndoStack.at(-1) ?? null;
    return {
      supported: true,
      canEdit: partyRead.canEdit,
      disabledReason: partyRead.reason,
      boxCount,
      slotsPerBox: adapter.slotsPerBox,
      party,
      boxes: this.#buildBoxOccupancySummaries(adapter, ctx.liveState, boxCount),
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

  #requireConnectedContextEffect(actionLabel: "editing" | "spawning" = "editing"): Effect.Effect<
    {
      readonly ctx: PokemonEditorSessionContext;
      readonly adapter: GamePokemonAdapter;
    },
    SessionNotConnectedError | CapabilityUnsupportedError
  > {
    const ctx = this.#deps.getSessionContext();
    if (!ctx || !ctx.connected) {
      return Effect.fail(new SessionNotConnectedError());
    }
    const adapter = this.#resolveAdapter(ctx.memoryProfile);
    if (!adapter) {
      return Effect.fail(
        new CapabilityUnsupportedError({
          capability: "pokemonEditor",
          message: `Pokemon ${actionLabel} currently supports ${formatSupportedGamesForCapability("pokemonEditor")}.`,
        }),
      );
    }
    return Effect.succeed({ ctx, adapter });
  }

  #readRegionEffect(
    client: SafeRamRegionClient,
    region: SafeRamRegionName,
  ): Effect.Effect<SafeRamRegionReadResult, SafeRamError> {
    return Effect.tryPromise({
      try: () => client.readRegion(region),
      catch: (err) =>
        isSafeRamError(err)
          ? err
          : new SafeRamError("pre_write_rejected", formatUnknownError(err), { cause: err }),
    });
  }

  getLivePokemonEditor(): Promise<LivePokemonEditorState> {
    return this.#deps.enqueueRamOp(() =>
      Effect.runPromise(
        Effect.gen({ self: this }, function* () {
          const ctx = this.#deps.getSessionContext();
          if (!ctx || !ctx.connected) {
            return createUnsupportedEditorState(
              "Connect to a live BizHawk session to spawn or edit Pokemon.",
            );
          }
          const adapter = this.#resolveAdapter(ctx.memoryProfile);
          if (!adapter) {
            return createUnsupportedEditorState(
              `Pokemon editing currently supports ${formatSupportedGamesForCapability("pokemonEditor")}.`,
            );
          }
          const partyRead = yield* this.#readRegionEffect(ctx.ramClient, "party");
          return this.#buildLiveEditorState(adapter, partyRead, ctx);
        }),
      ),
    );
  }

  spawnPokemon(input: SpawnPokemonInput): Promise<SpawnPokemonResult> {
    return this.#deps.enqueueRamOp(() =>
      Effect.runPromise(
        Effect.gen({ self: this }, function* () {
          const { ctx, adapter } = yield* this.#requireConnectedContextEffect("spawning");
          if (input.speciesId > adapter.maxSpeciesId) {
            return yield* Effect.fail(
              new PokemonEditError({
                code: "out_of_range",
                message: `Species #${input.speciesId} is out of range for this game (max ${adapter.maxSpeciesId}).`,
              }),
            );
          }
          if (
            input.boxIndex !== undefined &&
            input.boxIndex !== null &&
            input.boxIndex >= adapter.boxCount
          ) {
            return yield* Effect.fail(
              new PokemonEditError({
                code: "out_of_range",
                message: `Box ${input.boxIndex + 1} does not exist in this game (max ${adapter.boxCount}).`,
              }),
            );
          }
          const trainerRead = yield* this.#readRegionEffect(ctx.ramClient, "trainer");
          const boxCount = adapter.availableBoxCount?.(trainerRead.auxKey) ?? adapter.boxCount;
          if (boxCount === 0) {
            return yield* Effect.fail(
              new SafeRamError(
                "uneditable",
                trainerRead.reason ?? "PC box availability is unknown.",
              ),
            );
          }
          if (
            input.boxIndex !== undefined &&
            input.boxIndex !== null &&
            input.boxIndex >= boxCount
          ) {
            return yield* Effect.fail(
              new PokemonEditError({
                code: "out_of_range",
                message: `Box ${input.boxIndex + 1} is locked (max ${boxCount}).`,
              }),
            );
          }
          const fallbackTrainer = {
            otName: adapter.defaultTrainerName,
            otGender: 0 as const,
            tid: ctx.liveState?.trainer?.tid ?? 0,
            sid: ctx.liveState?.trainer?.sid ?? 0,
          };
          const trainerBytes = trainerRead.bytes;
          const trainer = trainerBytes
            ? yield* Effect.try({
                try: () => adapter.decodeTrainerInfo(trainerBytes),
                catch: (cause) =>
                  new PokemonEditError({
                    code: "invalid_input",
                    message: formatUnknownError(cause),
                    cause,
                  }),
              })
            : fallbackTrainer;

          const { bytes: monBytes, decoded } = yield* Effect.try({
            try: () =>
              adapter.encodeBoxedSpawn({
                input,
                trainer,
                profile: ctx.romProfile,
              }),
            catch: (cause) =>
              new PokemonEditError({
                code: "invalid_input",
                message: formatUnknownError(cause),
                cause,
              }),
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
            const summaries = this.#buildBoxOccupancySummaries(adapter, ctx.liveState, boxCount);
            const startBox =
              ctx.liveState?.currentBox !== null &&
              ctx.liveState?.currentBox !== undefined &&
              ctx.liveState.currentBox >= 0 &&
              ctx.liveState.currentBox < boxCount
                ? ctx.liveState.currentBox
                : 0;
            const likelyOpen: number[] = [];
            const likelyFull: number[] = [];
            for (let i = 0; i < boxCount; i++) {
              const idx = (startBox + i) % boxCount;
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
              ...this.#provisionalDebugIgnored.filter(
                (r) => r.instanceKey !== debugRecord.instanceKey,
              ),
            ];
            this.#rebuildDebugIgnoredKeys();
            ctx.detector?.addDebugIgnoredPokemon(debugRecord);
          }

          let writeConfirmed = false;
          const explicitTarget = input.boxIndex !== undefined && input.boxIndex !== null;

          const spawnWriteEffect = Effect.gen({ self: this }, function* () {
            let spawnOutcome: {
              readonly boxIdx: number;
              readonly slotIdx: number;
              readonly applied: SafeRegionEditResult;
            } | null = null;

            for (const boxIdx of candidateBoxes) {
              const slotRef: { value: number | null } = { value: null };
              const res = yield* applySafeRegionEditEffect({
                client: ctx.ramClient,
                region: pcBoxRegionName(boxIdx),
                expectedEpoch: trainerRead.epoch,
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
                spawnOutcome = { boxIdx, slotIdx: slotRef.value, applied: res };
                break;
              }
            }

            const afterHash = spawnOutcome?.applied.after.regionHash ?? null;
            if (!spawnOutcome || !afterHash) {
              return yield* Effect.fail(
                new SafeRamError(
                  "pre_write_rejected",
                  "All PC boxes are full. Free a PC box slot before spawning.",
                ),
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
                ...this.#activeDebugPokemon.filter(
                  (r) => r.instanceKey !== debugRecord.instanceKey,
                ),
              ];
              this.#rebuildDebugIgnoredKeys();
              yield* Effect.tryPromise({
                try: () => this.#deps.upsertDebugPokemon(ctx.attemptId, debugRecord),
                catch: (cause) =>
                  new PokemonEditError({
                    code: "persistence_failed",
                    message: `Pokemon was spawned in RAM, but persisting debug tracking failed: ${formatUnknownError(cause)}`,
                    cause,
                  }),
              });
            }

            const partyRead = yield* this.#readRegionEffect(ctx.ramClient, "party");
            return {
              state: this.#buildLiveEditorState(adapter, partyRead, ctx),
              spawned: {
                boxIndex: chosenBox,
                slotIndex: chosenSlot,
                displayName: decoded.displayName,
                instanceKey: decoded.instanceKey,
              },
            };
          }).pipe(
            Effect.tapError((err) =>
              Effect.sync(() => {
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
              }),
            ),
          );

          return yield* spawnWriteEffect;
        }),
      ),
    );
  }

  editPartyPokemon(input: EditPartyPokemonInput): Promise<LivePokemonEditorState> {
    return this.#deps.enqueueRamOp(() =>
      Effect.runPromise(
        Effect.gen({ self: this }, function* () {
          const { ctx, adapter } = yield* this.#requireConnectedContextEffect();
          let summary = `Edited Party Slot ${input.slot + 1}`;
          const res = yield* applySafeRegionEditEffect({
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
        }),
      ),
    );
  }

  undoLastPokemonEdit(): Promise<UndoPokemonEditResult> {
    return this.#deps.enqueueRamOp(() =>
      Effect.runPromise(
        Effect.gen({ self: this }, function* () {
          const { ctx, adapter } = yield* this.#requireConnectedContextEffect();
          const top = this.#pokemonUndoStack.at(-1);
          if (!top) {
            return yield* Effect.fail(
              new PokemonEditError({
                code: "nothing_to_undo",
                message: "No recent Pokemon edit is available to undo.",
              }),
            );
          }

          if (top.region === "party") {
            // Clear cached party HP baseline before restoring pre-edit bytes so Undo Heal cannot fabricate a faint/wipe.
            ctx.detector?.clearPartyHpBaseline();
          }

          const afterRead = yield* undoSafeRegionEditEffect({
            client: ctx.ramClient,
            region: top.region,
            expectedEpoch: top.expectedEpoch,
            expectedHash: top.expectedHash,
            undoPatches: top.undoPatches,
          }).pipe(
            Effect.catchTag("SafeRamError", (err) => {
              if (err.code === "cas_conflict") {
                // Drop stale CAS entry so the user is not blocked behind an edit whose memory moved on.
                this.#pokemonUndoStack.pop();
                return Effect.fail(
                  new SafeRamError(
                    "cas_conflict",
                    `Undo blocked to protect your current game state (${err.message}).`,
                    { cause: err },
                  ),
                );
              }
              return Effect.fail(err);
            }),
          );

          this.#pokemonUndoStack.pop();
          if (top.spawnedDebugRecord) {
            const key = top.spawnedDebugRecord.instanceKey;
            yield* Effect.tryPromise({
              try: () => this.#deps.deleteDebugPokemon(ctx.attemptId, key),
              catch: (cause) =>
                new PokemonEditError({
                  code: "invalid_input",
                  message: formatUnknownError(cause),
                  cause,
                }),
            });
            this.#activeDebugPokemon = this.#activeDebugPokemon.filter(
              (r) => r.instanceKey !== key,
            );
            this.#provisionalDebugIgnored = this.#provisionalDebugIgnored.filter(
              (r) => r.instanceKey !== key,
            );
            this.#rebuildDebugIgnoredKeys();
            ctx.detector?.removeDebugIgnoredPokemon(key, this.#remainingDebugIdentityKeys());
          }

          if (top.spawnedInstanceKey) {
            const spawnedKey = top.spawnedInstanceKey;
            yield* Effect.tryPromise({
              try: () => this.#deps.ignoreTrackedSpawnIfRecorded(ctx.attemptId, spawnedKey),
              catch: (cause) =>
                new PokemonEditError({
                  code: "invalid_input",
                  message: formatUnknownError(cause),
                  cause,
                }),
            });
          }

          const partyRead =
            top.region === "party"
              ? afterRead
              : yield* this.#readRegionEffect(ctx.ramClient, "party");
          return {
            state: this.#buildLiveEditorState(adapter, partyRead, ctx),
            undoneSummary: top.summary,
          };
        }),
      ),
    );
  }

  setDebugPokemonIgnored(input: SetDebugPokemonIgnoredInput): Promise<LivePokemonEditorState> {
    return this.#deps.enqueueRamOp(() =>
      Effect.runPromise(
        Effect.gen({ self: this }, function* () {
          const { ctx, adapter } = yield* this.#requireConnectedContextEffect();
          if (!input.ignored) {
            yield* Effect.tryPromise({
              try: () => this.#deps.deleteDebugPokemon(ctx.attemptId, input.instanceKey),
              catch: (cause) =>
                new PokemonEditError({
                  code: "invalid_input",
                  message: formatUnknownError(cause),
                  cause,
                }),
            });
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
              return yield* Effect.fail(
                new PokemonEditError({
                  code: "invalid_input",
                  message: "Pokemon not found in live party or PC boxes.",
                }),
              );
            }
            const rec: DebugPokemonRecord = {
              instanceKey: liveMon.instanceKey,
              identityKey: liveMon.identityKey,
              speciesId: liveMon.speciesId,
              speciesName: liveMon.speciesName,
              displayName: liveMon.displayName,
              createdAtMs: this.#now(),
            };
            yield* Effect.tryPromise({
              try: () => this.#deps.upsertDebugPokemon(ctx.attemptId, rec),
              catch: (cause) =>
                new PokemonEditError({
                  code: "invalid_input",
                  message: formatUnknownError(cause),
                  cause,
                }),
            });
            this.#activeDebugPokemon = [
              rec,
              ...this.#activeDebugPokemon.filter((r) => r.instanceKey !== rec.instanceKey),
            ];
            this.#rebuildDebugIgnoredKeys();
            ctx.detector?.addDebugIgnoredPokemon(rec);
          }

          this.#deps.onDebugIgnoreChanged();
          const partyRead = yield* this.#readRegionEffect(ctx.ramClient, "party");
          return this.#buildLiveEditorState(adapter, partyRead, ctx);
        }),
      ),
    );
  }
}
