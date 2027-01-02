import type { DecodedPartyPokemon, LiveBattleState } from "@lockin/domain";
import type { BizHawkGen4RamSnapshot } from "../bridge-contracts.ts";
import { resolveGen4ItemSpriteSlug } from "../item-sprites.ts";
import { BALL, dexCaught, gen34CatchOdds } from "../live/catch-odds.ts";
import { isHgssProfile, type Gen4RomProfile } from "./hgss-profile.ts";

type Context = NonNullable<NonNullable<BizHawkGen4RamSnapshot["battle"]>["catchContext"]>;

export function gen4CatchOdds(
  battle: LiveBattleState,
  profile: Gen4RomProfile,
  ctx: Context,
  party: readonly DecodedPartyPokemon[] = [],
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
  const playerSlot = battle.activeSlots?.[0];
  const player = party.find((p) => p.slot === playerSlot);
  const enemy = battle.enemies.find((p) => p.pid === mon.readUInt32LE(0x68));
  // Apricorn balls modify the species rate before applying HP and status.
  function specialRate(id: number) {
    if (!isHgssProfile(profile) || rate === undefined || rate < 1) return undefined;
    let adjusted = rate;
    switch (id) {
      case 492:
        if ((profile.speciesBaseStats[species]?.[5] ?? 0) >= 100) adjusted *= 4;
        break;
      case 493: {
        if (!player || battle.isDouble) return undefined;
        const level = mon.readUInt8(0x34);
        adjusted *=
          Math.floor(player.level / 4) > level
            ? 8
            : Math.floor(player.level / 2) > level
              ? 4
              : player.level > level
                ? 2
                : 1;
        break;
      }
      case 494:
        if (ctx.fishing === undefined) return undefined;
        if (ctx.fishing) adjusted *= 3;
        break;
      case 495: {
        const weight = profile.speciesWeights[species];
        if (weight === undefined || weight === 0) return undefined;
        // HGSS checks the rate instead of weight for the low-weight penalty.
        adjusted += weight >= 4096 ? 40 : weight >= 3072 ? 30 : weight >= 2048 ? 20 : -20;
        break;
      }
      case 496:
        if (!player || !enemy || !player.gender || !enemy.gender || battle.isDouble)
          return undefined;
        if (player.speciesId === species && player.gender !== enemy.gender) adjusted *= 8;
        break;
      case BALL.sport:
        return battle.kind === "contest" ? rate : undefined;
      case 497:
        break;
      case 498:
        if ([29, 30, 31, 32, 33, 34, 173, 35, 36, 174, 39, 40, 300, 301].includes(species))
          adjusted *= 4;
        break;
      default:
        return undefined;
    }
    return adjusted < 0 ? 1 : Math.min(255, adjusted);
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
      slots: isHgssProfile(profile) ? 24 : 15,
      specialRate,
      safariBalls: ctx.safariBalls,
      timerBonus: turns === undefined ? undefined : Math.min(40, turns + 10),
      firstTurn: turns === undefined ? undefined : turns === 0,
      water: terrain === undefined ? undefined : terrain === 7,
      dark: cave || night ? true : cave === false && night === false ? false : undefined,
      caught: dexCaught(ctx.dexB64, species, 64, 2),
    },
  );
}
