import type { LiveBattleState } from "@lockin/domain";
import type { BizHawkPlatinumRamSnapshot } from "../bridge-contracts.ts";
import { resolveGen4ItemSpriteSlug } from "../item-sprites.ts";
import { dexCaught, gen34CatchOdds } from "../live/catch-odds.ts";
import type { PlatinumRomProfile } from "./platinum-profile.ts";

type Context = NonNullable<NonNullable<BizHawkPlatinumRamSnapshot["battle"]>["catchContext"]>;

export function platinumCatchOdds(
  battle: LiveBattleState,
  profile: PlatinumRomProfile,
  ctx: Context,
) {
  const mon = Buffer.from(ctx.monB64, "base64");
  if (mon.length !== 0x7c || (ctx.battler !== 1 && !(battle.isDouble && ctx.battler === 3)))
    return undefined;
  const slot = battle.activeSlots?.[ctx.battler];
  if (slot === undefined || slot >= 6) return undefined;
  const species = mon.readUInt16LE(0);
  let rate = profile.speciesCatchRates[species];
  if (battle.kind === "safari") {
    const stage = ctx.safariModifier;
    if (rate === undefined || rate <= 0 || stage === null || stage < 0 || stage > 12)
      return undefined;
    rate = stage < 6 ? Math.floor((rate * 2) / (8 - stage)) : Math.floor((rate * (stage - 4)) / 2);
  }
  const turns =
    ctx.turns !== null && ctx.turns >= 0 && ctx.turns <= 0x7fffffff ? ctx.turns : undefined;
  const terrain =
    ctx.terrain !== null && ctx.terrain >= 0 && ctx.terrain <= 24 ? ctx.terrain : undefined;
  const night = ctx.time !== null && ctx.time >= 0 && ctx.time <= 4 ? ctx.time >= 3 : undefined;
  const cave = terrain === undefined ? undefined : terrain === 5;
  const types = [mon.readUInt8(0x24), mon.readUInt8(0x25)];
  // Multitype overrides the stored types according to the held plate.
  if (species === 493 && mon.readUInt8(0x27) === 121) {
    const plate = mon.readUInt16LE(0x78) - 298;
    types.fill([10, 11, 13, 12, 15, 1, 3, 4, 2, 14, 6, 5, 7, 16, 17, 8][plate] ?? 0);
  }
  return gen34CatchOdds(
    battle,
    {
      species,
      pid: mon.readUInt32LE(0x68),
      types,
      level: mon.readUInt8(0x34),
      hp: mon.readInt32LE(0x4c),
      maxHp: mon.readInt32LE(0x50),
      status: mon.readUInt32LE(0x6c),
    },
    {
      rate,
      items: profile.items,
      sprite: resolveGen4ItemSpriteSlug,
      pocket: ctx.ballsB64,
      key: 0,
      lastBall: 15,
      slots: 15,
      safariBalls: ctx.safariBalls,
      timerBonus: turns === undefined ? undefined : Math.min(40, turns + 10),
      firstTurn: turns === undefined ? undefined : turns === 0,
      water: terrain === undefined ? undefined : terrain === 7,
      dark: cave || night ? true : cave === false && night === false ? false : undefined,
      caught: dexCaught(ctx.dexB64, species, 64, 2),
    },
  );
}
