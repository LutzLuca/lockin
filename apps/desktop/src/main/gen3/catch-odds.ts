import type { LiveBattleState } from "@lockin/domain";
import type { Gen3CatchContext } from "../bridge-contracts.ts";
import { resolveGen3ItemSpriteSlug } from "../item-sprites.ts";
import { dexCaught, gen34CatchOdds } from "../live/catch-odds.ts";
import type { Gen3RomProfile } from "./rom-profile.ts";

export type Gen3CatchOddsAdapter = typeof frlgCatchOdds;

export const GEN3_CATCH_ODDS = {
  bprd_rev0: frlgCatchOdds,
  bpre_rev0: frlgCatchOdds,
  bpgd_rev0: frlgCatchOdds,
  bped_rev0: emeraldCatchOdds,
  bpee_rev0: emeraldCatchOdds,
};

function frlgCatchOdds(battle: LiveBattleState, profile: Gen3RomProfile, ctx: Gen3CatchContext) {
  return gen3CatchOdds(battle, profile, ctx, 13, false);
}

function emeraldCatchOdds(battle: LiveBattleState, profile: Gen3RomProfile, ctx: Gen3CatchContext) {
  return gen3CatchOdds(
    battle,
    profile,
    ctx,
    16,
    ctx.mapType === null ? undefined : ctx.mapType === 5,
  );
}

function gen3CatchOdds(
  battle: LiveBattleState,
  profile: Gen3RomProfile,
  ctx: Gen3CatchContext,
  slots: number,
  water: boolean | undefined,
) {
  const mon = Buffer.from(ctx.monB64, "base64");
  if (
    mon.length !== 0x50 ||
    ctx.battler !== 1 ||
    ctx.keyLo < 0 ||
    ctx.keyLo > 0xffff ||
    battle.isDouble ||
    battle.activeSlots?.[1] !== battle.enemies[0]?.slot
  )
    return undefined;
  const species = profile.internalToNationalSpecies[mon.readUInt16LE(0)];
  if (species === undefined || species === 0) return undefined;
  let rate = profile.speciesCatchRates[species];
  if (battle.kind === "safari") {
    const factor = ctx.safariModifier;
    if (factor === null || factor < 0 || factor > 20) return undefined;
    rate = Math.floor((factor * 1275) / 100);
  }

  return gen34CatchOdds(
    battle,
    {
      species,
      pid: mon.readUInt32LE(0x48),
      types: [mon.readUInt8(0x21), mon.readUInt8(0x22)],
      hp: mon.readUInt16LE(0x28),
      level: mon.readUInt8(0x2a),
      maxHp: mon.readUInt16LE(0x2c),
      status: mon.readUInt32LE(0x4c),
    },
    {
      rate,
      items: profile.items,
      sprite: resolveGen3ItemSpriteSlug,
      pocket: ctx.ballsB64,
      key: ctx.keyLo,
      lastBall: 12,
      slots,
      safariBalls: ctx.safariBalls,
      water,
      // Gen III stores the Timer Ball multiplier in a byte before capping it.
      timerBonus:
        ctx.turns === null || ctx.turns < 0 || ctx.turns > 255
          ? undefined
          : Math.min(40, (ctx.turns + 10) & 255),
      caught: dexCaught(ctx.dexB64, species, 49, 4),
    },
  );
}
