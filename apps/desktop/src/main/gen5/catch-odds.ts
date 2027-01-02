import type { LiveBattleState } from "@lockin/domain";
import type { BizHawkBlack2RamSnapshot } from "../bridge-contracts.ts";
import { resolveGen5ItemSpriteSlug } from "../item-sprites.ts";
import { BALL, catchOddsForBag } from "../live/catch-odds.ts";
import type { Black2RomProfile } from "./black2-profile.ts";
import { BLACK2_BALL_ITEM_IDS } from "./items.ts";

type Context = NonNullable<NonNullable<BizHawkBlack2RamSnapshot["battle"]>["catchContext"]>;
const ONE = 4096;
// Caught-count tiers also set the critical capture multiplier, in steps of 0.5.
const GRASS = [1229, 2048, 2867, 3277, 3686, ONE] as const;
// Morning begins and night starts at these hours in spring through winter.
const NIGHT = [
  [5, 20],
  [4, 21],
  [6, 20],
  [7, 19],
] as const;

function dexTier(dex: Buffer) {
  // Only bit zero in the last byte belongs to a species (#649).
  let count = dex.readUInt8(81) & 1;
  for (let i = 0; i < 81; i++) {
    for (let bits = dex.readUInt8(i); bits; bits &= bits - 1) count++;
  }
  if (count > 600) return 5;
  if (count > 450) return 4;
  if (count > 300) return 3;
  if (count > 150) return 2;
  if (count > 30) return 1;
  return 0;
}

function isDark({ background, season, hour }: Context) {
  if (background === 4 || background === 5) return true;
  if (background === 9 || background > 10) return false;
  const hours = NIGHT[season];
  if (hours === undefined || hour < 0 || hour > 23) return undefined;
  return hour < hours[0] || hour >= hours[1];
}

function ballBonus(id: number, ctx: Context, flags: number, level: number, caught: boolean) {
  const turns = ctx.turns;
  switch (id) {
    case BALL.great:
      return 1.5 * ONE;
    case BALL.ultra:
      return 2 * ONE;
    case BALL.net: {
      const types = [ctx.types & 255, ctx.types >> 8];
      return types.some((type) => type === 10 || type === 6) ? 3 * ONE : ONE;
    }
    case BALL.dive:
      return (flags & 1) !== 0 || ctx.terrain === 6 ? 3.5 * ONE : ONE;
    case BALL.nest:
      return level < 30 ? Math.floor(((41 - level) * ONE) / 10) : ONE;
    case BALL.repeat:
      return caught ? 3 * ONE : ONE;
    case BALL.timer:
      return turns === null || turns < 0 ? undefined : Math.min(ONE + turns * 1229, 4 * ONE);
    case BALL.dusk: {
      const dark = isDark(ctx);
      return dark === undefined ? undefined : dark ? 3.5 * ONE : ONE;
    }
    case BALL.quick:
      return turns === null || turns < 0 ? undefined : turns === 0 ? 5 * ONE : ONE;
    default:
      // Imported Apricorn, Sport, Park and Dream Balls have no special multiplier in this battle engine.
      return BLACK2_BALL_ITEM_IDS.has(id) ? ONE : undefined;
  }
}

// Nitro's FX_Mul, FX_Div and FX_Sqrt round to 12 fractional bits. The HP and Pass Power divisions truncate.
function multiply(left: number, right: number) {
  return Math.round((left * right) / ONE);
}

function shakeProbability(rate: number, tier: number) {
  if (rate >= 255 * ONE) return 1;
  if (rate <= 0) return 0;
  const critical = Math.floor(multiply(rate, (tier * ONE) / 2) / (6 * ONE)) / 256;
  const ratio = Math.round((255 * ONE * ONE) / rate);
  const root = Math.round(Math.sqrt(Math.round(Math.sqrt(ratio * ONE)) * ONE));
  const shake = Math.floor(Math.round((65536 * ONE * ONE) / root) / ONE) / 65536;
  return critical * shake + (1 - critical) * shake ** 3;
}

export function black2CatchOdds(
  battle: LiveBattleState,
  profile: Black2RomProfile,
  ctx: Context,
  flags: number,
) {
  // Full boxes or the story battle where Ghetsis disables balls.
  if ((flags & 0x10040) !== 0 || !ctx.dexB64 || ctx.power <= 0 || ctx.power > 255) return undefined;
  if (ctx.battler !== 1 && !(battle.isDouble && ctx.battler === 3)) return undefined;
  const slot = battle.activeSlots?.[ctx.battler];
  if (slot === undefined || slot >= 6) return undefined;
  const mon = Buffer.from(ctx.monB64, "base64");
  const dex = Buffer.from(ctx.dexB64, "base64");
  if (mon.length !== 0x34 || dex.length !== 82 || mon.readUInt8(25) !== 12 + slot) return undefined;
  const species = mon.readUInt16LE(12);
  if (species < 1 || species > 649) return undefined;
  const index = profile.resolveFormPersonalIndex
    ? profile.resolveFormPersonalIndex(species, ctx.form)
    : species;
  const rate = index === null ? undefined : profile.speciesCatchRates[index];
  const tier = dexTier(dex);
  const caught = (dex.readUInt8((species - 1) >> 3) & (1 << ((species - 1) & 7))) !== 0;
  const hp = mon.readUInt16LE(16);
  const maxHp = mon.readUInt16LE(14);
  const level = mon.readUInt8(24);
  let status = 0;
  for (let i = 1; i <= 5; i++) {
    if ((mon.readUInt8(0x1c + i * 4) & 7) !== 0) {
      status = i;
      break;
    }
  }
  const grass = (flags & 32) !== 0 ? GRASS[tier] : ONE;
  const statusBonus = status === 0 ? ONE : status === 2 || status === 3 ? 2.5 * ONE : 1.5 * ONE;
  return catchOddsForBag(
    battle,
    { species, pid: ctx.pid, hp, maxHp, level },
    {
      items: profile.items,
      sprite: resolveGen5ItemSpriteSlug,
      pocket: ctx.ballsB64,
      key: 0,
      slots: { max: BLACK2_BALL_ITEM_IDS.size },
      safariBalls: null,
    },
    (id) => {
      const bonus = ballBonus(id, ctx, flags, level, caught);
      if (rate === undefined || rate <= 0 || bonus === undefined) return undefined;
      const base = (3 * maxHp - 2 * hp) * grass * rate;
      const adjusted = Math.floor((multiply(base, bonus) >>> 0) / (3 * maxHp));
      return shakeProbability(
        Math.floor((multiply(adjusted, statusBonus) * ctx.power) / 100),
        tier,
      );
    },
  );
}
