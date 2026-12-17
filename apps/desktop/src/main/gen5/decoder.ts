import type {
  BattleKind,
  BattleOutcome,
  DecodedPartyPokemon,
  LiveBattleState,
  LiveGameState,
} from "@lockin/domain";
import type {
  BizHawkIredRamSnapshot,
  BizHawkPcBoxesDelta,
  BizHawkRamSnapshot,
} from "../bridge-contracts.ts";
import type { LiveAssemblerTraceObserver, LiveStateAssembler } from "../game-contracts.ts";
import { countSetBits8, type DecodeDiagnostic } from "../live/diagnostics.ts";
import { PcBoxCache, mergePcBoxesIntoLiveState } from "../live/pc-box-cache.ts";
import { BattleItemCounter } from "../live/battle-items.ts";
import { SnapshotStreamGuard } from "../live/stream-guard.ts";
import { decodeGen5String, type Black2RomProfile } from "./black2-profile.ts";
import { BOX_COUNT, decodeGen5Box, decodeGen5Party } from "./pokemon.ts";
import { pendingBlack2Victory } from "./progression.ts";

type Battle = NonNullable<BizHawkIredRamSnapshot["battle"]>;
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
    // Setup parties keep their opening HP even after a battler leaves its position.
    const hp = b.hp[pos] ?? previous?.find((other) => other.instanceKey === mon.instanceKey)?.hp;
    return hp !== undefined && hp >= 0 && hp <= mon.maxHp ? { ...mon, hp } : mon;
  });
}

export class Black2LiveAssembler implements LiveStateAssembler {
  readonly #profile: Black2RomProfile | null;
  readonly #trace: LiveAssemblerTraceObserver | null;
  readonly #items = new BattleItemCounter();
  readonly #stream = new SnapshotStreamGuard();
  readonly #pc: PcBoxCache;
  #state: LiveGameState | null = null;

  constructor(profile: Black2RomProfile | null, trace: LiveAssemblerTraceObserver | null = null) {
    this.#profile = profile;
    this.#trace = trace;
    this.#pc = new PcBoxCache({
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
        const mons = decodeGen5Box(bytes, box, name, profile);
        if (!mons) report?.({ source: "pc_box", box, reason: "bad_fields" });
        return mons;
      },
    });
  }

  get state() {
    return this.#state;
  }

  #accept(stream: "ram" | "pc", epoch: number, seq: number) {
    const decision = this.#stream.accept(stream, epoch, seq);
    if (decision.epochChanged) {
      this.#state = null;
      this.#pc.reset();
    }
    return decision.outcome;
  }

  applyPcBoxesDelta(delta: BizHawkPcBoxesDelta, now = Date.now()) {
    if (delta.profile !== "ired_rev0")
      return { state: this.#state, needsResync: false, ignored: true };
    const outcome = this.#accept("pc", delta.epoch, delta.seq);
    const diagnostics: DecodeDiagnostic[] = [];
    const result =
      outcome === "accepted"
        ? this.#pc.applyDelta(delta, {
            collectBoxIndices: this.#trace !== null,
            onDiagnostic: this.#trace ? (diag) => diagnostics.push(diag) : undefined,
          })
        : null;
    if (result && this.#state) {
      this.#state = mergePcBoxesIntoLiveState(this.#state, delta, this.#pc, result, now);
    }
    const needsResync = result?.needsResync ?? false;
    this.#trace?.onPcDecision?.(
      delta,
      {
        outcome,
        needsResync,
        appliedBoxes: result?.appliedBoxes ?? [],
        retainedBoxes: result?.retainedBoxes ?? [],
        diagnostics,
      },
      now,
    );
    return { state: this.#state, needsResync, ignored: outcome !== "accepted" };
  }

  #location(zone: number, settled: boolean) {
    const locationId = this.#profile?.zoneLocations[zone] ?? null;
    const name = locationId === null ? null : this.#profile?.locations[locationId];
    return { mapHeaderId: zone, locationId, name: name || `Zone #${zone}`, settled };
  }

  #battle(b: Battle, diagnostics: DecodeDiagnostic[]): LiveBattleState {
    const previous = this.#state?.battle?.dtoAddr === b.setup ? this.#state.battle : null;
    if (!previous) this.#items.reset();
    const kind = battleKind(b);
    const decoded = decodeGen5Party(Buffer.from(b.enemyPartyB64, "base64"), this.#profile, true);
    if (!decoded) diagnostics.push({ source: "battle_enemy", reason: "bad_fields" });
    const enemies = withLiveHp(decoded ?? previous?.enemies ?? [], b, 1, previous?.enemies);
    const location = this.#location(b.zone, true);
    // The caught slot is committed before the return overlay. It survives the nickname screen.
    const caught = b.battleType === 0 && b.caughtSlot >= 0 && b.caughtSlot < enemies.length;
    const result = b.result ?? (caught ? 5 : 7);
    const activeSlots = (b.activeSlots ?? previous?.activeSlots)?.slice() ?? null;
    // Black 2 clears a trainer's position one frame after a KO, before the next send-out.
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
    return {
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
  }

  applyRamSnapshot(snap: BizHawkRamSnapshot, now = Date.now()) {
    if (snap.profile !== "ired_rev0") return this.#state;
    const outcome = this.#accept("ram", snap.epoch, snap.seq);
    const diagnostics: DecodeDiagnostic[] = [];
    let usedBattleParty = false,
      retainedSavedParty = false;
    if (outcome === "accepted") {
      const saved =
        snap.saveValid && snap.partyB64
          ? decodeGen5Party(Buffer.from(snap.partyB64, "base64"), this.#profile)
          : null;
      if (snap.saveValid && !saved) {
        diagnostics.push({ source: "save_party", reason: "bad_fields" });
        retainedSavedParty = true;
      }
      let party = saved ?? (snap.saveValid ? (this.#state?.party ?? []) : []);
      const b = snap.battle;
      // Keep the owned battle across the short gap between overlays 167 and 166.
      const battle = b
        ? this.#battle(b, diagnostics)
        : snap.saveValid && !snap.fieldActive
          ? (this.#state?.battle ?? null)
          : null;
      if (battle && !b && this.#state) party = this.#state.party;
      if (b) {
        const previousParty =
          this.#state?.battle?.dtoAddr === b.setup ? this.#state.party : undefined;
        const players = decodeGen5Party(
          Buffer.from(b.playerPartyB64, "base64"),
          this.#profile,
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
      const inGame = snap.fieldActive || this.#state?.scene === "overworld";
      const scene = !snap.saveValid
        ? "booting"
        : battle
          ? "battle"
          : inGame
            ? "overworld"
            : "title";
      const location = snap.zone === null ? null : this.#location(snap.zone, snap.fieldActive);
      const pendingMilestoneId =
        scene === "overworld" && snap.trainer
          ? pendingBlack2Victory(this.#state, snap.trainer)
          : null;
      const boxedPokemon = this.#state?.boxedPokemon ?? this.#pc.flatten();
      this.#state = {
        profile: snap.profile,
        epoch: snap.epoch,
        seq: snap.seq,
        frame: snap.frame,
        updatedAtMs: now,
        scene,
        trainer: snap.trainer
          ? {
              ...snap.trainer,
              badgeCount: countSetBits8(snap.trainer.badges),
              ...(pendingMilestoneId && { pendingMilestoneId }),
            }
          : null,
        location:
          !snap.fieldActive && scene === "overworld" && this.#state?.location
            ? { ...this.#state.location, settled: false }
            : location,
        hasPokeballs: snap.hasPokeballs,
        party,
        currentBox: this.#pc.currentBox,
        boxedCount: boxedPokemon.length,
        boxedPokemon,
        partyUnsettled: retainedSavedParty,
        pcUnsettled: this.#pc.hasUnsettledState,
        battle,
        e4HealingItemCount: battle ? null : snap.e4HealingItemCount,
        repelSteps: snap.repelSteps,
        warning: retainedSavedParty ? "Waiting for a valid Black 2 party snapshot." : null,
      };
    }
    this.#trace?.onRamDecision?.(
      snap,
      {
        outcome,
        scene: this.#state?.scene ?? null,
        usedBattleParty,
        retainedSavedParty,
        effectiveBattleOutcomeCode: this.#state?.battle?.rawOutcomeCode ?? null,
        diagnostics,
      },
      now,
    );
    return this.#state;
  }
}
