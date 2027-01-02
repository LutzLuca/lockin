import type {
  BattleKind,
  BattleOutcome,
  DecodedPartyPokemon,
  LiveBattleState,
  LiveGameState,
} from "@lockin/domain";
import type {
  BizHawkBlack2RamSnapshot,
  BizHawkPcBoxesDelta,
  BizHawkRamSnapshot,
} from "../bridge-contracts.ts";
import type { LiveAssemblerTraceObserver, LiveStateAssembler } from "../game-contracts.ts";
import { LiveAssemblerShell } from "../live/assembler.ts";
import { BattleItemCounter } from "../live/battle-items.ts";
import type { DecodeDiagnostic } from "../live/diagnostics.ts";
import { assembleLiveTrainer } from "../live/trainer.ts";
import { decodeGen5String, type Black2RomProfile } from "./black2-profile.ts";
import { black2CatchOdds } from "./catch-odds.ts";
import { BOX_COUNT, decodeGen5Box, decodeGen5Party } from "./pokemon.ts";
import { BLACK2_BOSS_MILESTONES } from "./progression.ts";

type Battle = NonNullable<BizHawkBlack2RamSnapshot["battle"]>;
const EMPTY_SLOT = 6;
const results: readonly BattleOutcome[] = [
  "lose",
  "win",
  "draw",
  "fled",
  "enemy_fled",
  "captured",
  "unknown",
  "in_progress",
];

function battleKind(b: Battle): BattleKind {
  if (b.battleType === 4) return "tutorial";
  if (b.battleType === 1) return "trainer";
  if (b.battleType !== 0) return "unsupported";
  if (b.flags & 8) return "roaming";
  if (b.flags & (4 | 0x8000)) return "static";
  return "wild";
}

function withLiveHp(
  party: readonly DecodedPartyPokemon[],
  b: Battle,
  side: number,
  previous: readonly DecodedPartyPokemon[] | undefined,
) {
  return party.map((mon) => {
    const pos = b.activeSlots?.findIndex((slot, i) => i % 2 === side && slot === mon.slot) ?? -1;
    if (
      pos < 0 &&
      side === 1 &&
      b.battleType === 0 &&
      b.style === 1 &&
      b.faintedWildSlot === mon.slot
    )
      return { ...mon, hp: 0 };
    // Setup parties keep their opening HP even after a battler leaves its position.
    const hp = b.hp[pos] ?? previous?.find((other) => other.instanceKey === mon.instanceKey)?.hp;
    return hp !== undefined && hp >= 0 && hp <= mon.maxHp ? { ...mon, hp } : mon;
  });
}

export class Black2LiveAssembler implements LiveStateAssembler {
  readonly #profileId: Black2RomProfile["profileId"];
  readonly #profile: Black2RomProfile | null;
  readonly #items = new BattleItemCounter();
  readonly #shell: LiveAssemblerShell;

  constructor(
    profileId: Black2RomProfile["profileId"],
    profile: Black2RomProfile | null,
    trace: LiveAssemblerTraceObserver | null = null,
  ) {
    this.#profileId = profileId;
    this.#profile = profile;
    this.#shell = new LiveAssemblerShell({
      profileId,
      traceObserver: trace,
      onEpochReset: () => {
        this.#items.reset();
      },
      pcBoxOptions: {
        boxCount: BOX_COUNT,
        requireCompleteBaseline: true,
        resyncOnBadBoxNames: true,
        decodeBoxNames: (bytes, report) => {
          if (bytes.length !== BOX_COUNT * 40) {
            report?.({ source: "pc_box_names", reason: "bad_length" });
            return null;
          }
          return Array.from(
            { length: BOX_COUNT },
            (_, i) => decodeGen5String(bytes.subarray(i * 40, i * 40 + 40)) || `BOX ${i + 1}`,
          );
        },
        decodeBox: (bytes, box, name, report) => {
          const mons = decodeGen5Box(bytes, box, name, profile ?? profileId);
          if (!mons) report?.({ source: "pc_box", box, reason: "bad_fields" });
          return mons;
        },
      },
    });
  }

  get state() {
    return this.#shell.state;
  }

  applyPcBoxesDelta(delta: BizHawkPcBoxesDelta, now = Date.now()) {
    return this.#shell.applyPcBoxesDelta(delta, now);
  }

  #location(zone: number, settled: boolean) {
    const locationId = this.#profile?.zoneLocations[zone] ?? null;
    const name = locationId === null ? null : this.#profile?.locations[locationId];
    return { mapHeaderId: zone, locationId, name: name || `Zone #${zone}`, settled };
  }

  #battle(b: Battle, diagnostics: DecodeDiagnostic[]): LiveBattleState {
    const prevState = this.#shell.state;
    const previous = prevState?.battle?.dtoAddr === b.setup ? prevState.battle : null;
    if (!previous) this.#items.reset();
    const kind = battleKind(b);
    const decoded = decodeGen5Party(
      Buffer.from(b.enemyPartyB64, "base64"),
      this.#profile ?? this.#profileId,
      true,
    );
    if (!decoded) diagnostics.push({ source: "battle_enemy", reason: "bad_fields" });
    const enemies = withLiveHp(decoded ?? previous?.enemies ?? [], b, 1, previous?.enemies);
    const location = this.#location(b.zone, true);
    // The caught slot is committed before the return overlay. It survives the nickname screen.
    const caught = b.battleType === 0 && b.caughtSlot >= 0 && b.caughtSlot < enemies.length;
    const result = b.result ?? (caught ? 5 : 7);
    const activeSlots = (b.activeSlots ?? previous?.activeSlots)?.slice() ?? null;
    // Keep a defeated trainer mon visible through gaps before the next send-out.
    if (b.battleType === 1 && activeSlots && previous?.activeSlots) {
      for (let i = 1; i < previous.activeSlots.length; i += 2) {
        const last = previous.activeSlots[i];
        if (last === undefined || enemies[last]?.hp !== 0) continue;
        while (activeSlots.length <= i) activeSlots.push(EMPTY_SLOT);
        if (activeSlots[i] === EMPTY_SLOT) activeSlots[i] = last;
      }
    }
    const active =
      activeSlots?.filter((v, i) => i % 2 === 1 && v < enemies.length) ??
      previous?.activeEnemyIndices ??
      (enemies.length ? [0] : []);
    const battle: LiveBattleState = {
      dtoAddr: b.setup,
      kind,
      ...this.#items.observe(kind, b),
      isDouble: b.style === 1,
      isPartner: false,
      inLiveLoop: b.result === null,
      battleType: b.battleType,
      outcome: results[result] ?? "unknown",
      rawOutcomeCode: result,
      mapHeaderId: b.zone,
      locationId: location.locationId,
      locationName: location.name,
      caughtBattlerIdx: caught ? b.caughtSlot * 2 + 1 : 0,
      activeSlots,
      enemies,
      activeEnemyIndices: active,
      seenEnemyIndices: [...new Set([...(previous?.seenEnemyIndices ?? []), ...active])],
      trainerId: b.trainerId,
    };
    const odds =
      decoded && this.#profile && b.catchContext
        ? black2CatchOdds(battle, this.#profile, b.catchContext, b.flags)
        : undefined;
    return odds ? { ...battle, catchOdds: odds } : battle;
  }

  applyRamSnapshot(snap: BizHawkRamSnapshot, now = Date.now()) {
    if (snap.profile !== this.#profileId) return this.#shell.state;
    if (!this.#shell.acceptRamSnapshot(snap, now).accepted) return this.#shell.state;

    const prevState = this.#shell.state;
    const diagnostics: DecodeDiagnostic[] = [];
    let usedBattleParty = false;
    let retainedSavedParty = false;
    const saved =
      snap.saveValid && snap.partyB64
        ? decodeGen5Party(Buffer.from(snap.partyB64, "base64"), this.#profile ?? this.#profileId)
        : null;
    if (snap.saveValid && !saved) {
      diagnostics.push({ source: "save_party", reason: "bad_fields" });
      retainedSavedParty = true;
    }
    let party = saved ?? (snap.saveValid ? (prevState?.party ?? []) : []);
    const b = snap.battle;
    // Keep the owned battle across the short gap between overlays 167 and 166.
    const battle = b
      ? this.#battle(b, diagnostics)
      : snap.saveValid && !snap.fieldActive
        ? (prevState?.battle ?? null)
        : null;
    if (battle && !b && prevState) party = prevState.party;
    if (b) {
      const previousParty = prevState?.battle?.dtoAddr === b.setup ? prevState.party : undefined;
      const players = decodeGen5Party(
        Buffer.from(b.playerPartyB64, "base64"),
        this.#profile ?? this.#profileId,
        true,
      );
      if (!players) diagnostics.push({ source: "battle_player", reason: "bad_fields" });
      // The saved party can still have pre-battle HP during a torn battle read.
      const live = players ? withLiveHp(players, b, 0, previousParty) : previousParty;
      if (live) {
        party = party.map((mon) => {
          const match = live.find((other) => other.instanceKey === mon.instanceKey);
          return match ? { ...match, slot: mon.slot } : mon;
        });
        usedBattleParty = players !== null;
      }
    }
    // The field overlay is unloaded during menus, starter selection and warps.
    const inGame = snap.fieldActive || prevState?.scene === "overworld";
    const scene = !snap.saveValid ? "booting" : battle ? "battle" : inGame ? "overworld" : "title";
    let location = snap.zone === null ? null : this.#location(snap.zone, snap.fieldActive);
    if (!snap.fieldActive && scene === "overworld" && prevState?.location) {
      location =
        prevState.location.mapHeaderId === snap.zone
          ? prevState.location
          : { ...prevState.location, settled: false };
    }
    // A Rare Candy can leave the PK5 checksum stale for one frame. Keep the confirmed
    // party visible to both players while the detector still treats this read as unsettled.
    const transientMenuRead =
      !snap.fieldActive &&
      scene === "overworld" &&
      prevState?.partyUnsettled === false &&
      prevState.party.length > 0 &&
      prevState.warning === null;
    const boxedPokemon = prevState?.boxedPokemon ?? this.#shell.pcBoxes.flatten();
    const state: LiveGameState = {
      profile: snap.profile,
      epoch: snap.epoch,
      seq: snap.seq,
      frame: snap.frame,
      updatedAtMs: now,
      scene,
      trainer: assembleLiveTrainer(snap, scene, prevState, BLACK2_BOSS_MILESTONES),
      location,
      hasPokeballs: snap.hasPokeballs,
      party,
      currentBox: this.#shell.pcBoxes.currentBox,
      boxedCount: boxedPokemon.length,
      boxedPokemon,
      partyUnsettled: retainedSavedParty,
      pcUnsettled: this.#shell.pcBoxes.hasUnsettledState,
      battle,
      e4HealingItemCount: battle ? null : snap.e4HealingItemCount,
      repelSteps: snap.repelSteps,
      warning:
        retainedSavedParty && !transientMenuRead
          ? "Waiting for a valid Black 2 party snapshot."
          : null,
    };
    return this.#shell.commitRamState(snap, state, now, {
      usedBattleParty,
      retainedSavedParty,
      diagnostics,
    });
  }
}
