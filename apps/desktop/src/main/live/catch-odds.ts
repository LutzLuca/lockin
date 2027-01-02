import type { LiveBallOdds, LiveBattleState, LiveCatchOdds } from "@lockin/domain";

export const BALL = {
  master: 1,
  ultra: 2,
  great: 3,
  safari: 5,
  net: 6,
  dive: 7,
  nest: 8,
  repeat: 9,
  timer: 10,
  dusk: 13,
  quick: 15,
  sport: 499,
} as const;

interface Target {
  readonly pid: number;
  readonly hp: number;
  readonly maxHp: number;
  readonly status: number;
  readonly level: number;
  readonly types: readonly number[];
  readonly species: number;
}

export function throwProbability(
  rate: number,
  bonusTenths: number,
  hp: number,
  maxHp: number,
  status: number,
): number {
  // Generations III and IV truncate after each division, including before applying HP and status.
  let a = Math.floor((Math.floor((rate * bonusTenths) / 10) * (3 * maxHp - 2 * hp)) / (3 * maxHp));
  if ((status & 0x27) !== 0) a *= 2;
  if ((status & 0xd8) !== 0) a = Math.floor((a * 15) / 10);
  if (a >= 255) return 1;
  if (a <= 0) return 0;
  const root = Math.floor(Math.sqrt(Math.floor(16711680 / a)));
  const threshold = Math.floor(1048560 / Math.floor(Math.sqrt(root)));
  return (threshold / 65536) ** 4;
}

export function dexCaught(bytes: string | null, species: number, stride: number, copies: number) {
  if (!bytes) return undefined;
  const dex = Buffer.from(bytes, "base64");
  if (dex.length !== stride * copies || species < 1 || species > stride * 8) return undefined;
  const offset = (species - 1) >> 3;
  const mask = 1 << ((species - 1) & 7);
  for (let i = 0; i < copies; i++) {
    if ((dex.readUInt8(i * stride + offset) & mask) === 0) return false;
  }
  return true;
}

interface Conditions {
  readonly timerBonus: number | undefined;
  readonly firstTurn?: boolean | undefined;
  readonly caught: boolean | undefined;
  readonly water: boolean | undefined;
  readonly dark?: boolean | undefined;
}

function bonus(id: number, target: Target, context: Conditions) {
  switch (id) {
    case BALL.ultra:
      return 20;
    case BALL.great:
    case BALL.safari:
    case BALL.sport:
      return 15;
    case BALL.net:
      if (target.types.some((t) => t > 17)) return undefined;
      return target.types.includes(6) || target.types.includes(11) ? 30 : 10;
    case BALL.dive:
      return context.water === undefined ? undefined : context.water ? 35 : 10;
    case BALL.nest:
      return Math.max(10, 40 - target.level);
    case BALL.repeat:
      return context.caught === undefined ? undefined : context.caught ? 30 : 10;
    case BALL.timer:
      return context.timerBonus;
    case BALL.dusk:
      return context.dark === undefined ? undefined : context.dark ? 35 : 10;
    case BALL.quick:
      return context.firstTurn === undefined ? undefined : context.firstTurn ? 40 : 10;
    default:
      return 10;
  }
}

interface Inventory {
  readonly items: readonly string[];
  readonly sprite: (id: number) => string | null;
  readonly pocket: string | null;
  readonly key: number;
  readonly slots: number | { readonly max: number };
  readonly safariBalls: number | null;
}

export function gen34CatchOdds(
  battle: LiveBattleState,
  target: Target,
  context: Conditions &
    Inventory & {
      readonly rate: number | undefined;
      readonly lastBall: number;
      readonly specialRate?: (id: number) => number | undefined;
    },
) {
  return catchOddsForBag(battle, target, context, (itemId) => {
    if (itemId > context.lastBall && !context.specialRate) return undefined;
    const multiplier = bonus(itemId, target, context);
    const rate = itemId > context.lastBall ? context.specialRate?.(itemId) : context.rate;
    if (multiplier === undefined || rate === undefined || rate < 1) return undefined;
    return throwProbability(rate, multiplier, target.hp, target.maxHp, target.status);
  });
}

export function catchOddsForBag(
  battle: LiveBattleState,
  target: Omit<Target, "status" | "types">,
  context: Inventory,
  chance: (id: number) => number | undefined,
): LiveCatchOdds | undefined {
  if (
    !battle.inLiveLoop ||
    battle.outcome !== "in_progress" ||
    !["wild", "static", "roaming", "safari", "contest"].includes(battle.kind)
  )
    return undefined;
  // The battler buffer can still describe the previous encounter during entry.
  const enemies = battle.enemies.filter((mon) => mon.hp > 0);
  const enemy = enemies[0];
  const { hp, maxHp, level } = target;
  if (
    enemies.length !== 1 ||
    !enemy ||
    !battle.activeEnemyIndices.includes(enemy.slot) ||
    enemy.pid !== target.pid ||
    enemy.speciesId !== target.species ||
    enemy.level !== level ||
    enemy.maxHp !== maxHp ||
    hp <= 0 ||
    hp > maxHp ||
    level < 1 ||
    level > 100
  )
    return undefined;

  const balls: LiveBallOdds[] = [];
  function add(itemId: number, quantity: number) {
    const name = context.items[itemId]?.trim();
    if (!name || quantity <= 0 || quantity > 999) return;
    const probability = itemId === BALL.master ? 1 : chance(itemId);
    if (probability === undefined) return;
    balls.push({ itemId, name, quantity, probability, spriteSlug: context.sprite(itemId) });
  }

  if (battle.kind === "contest") {
    if (context.safariBalls !== null && context.safariBalls <= 20)
      add(BALL.sport, context.safariBalls);
  } else if (battle.kind === "safari") {
    if (context.safariBalls !== null && context.safariBalls <= 30)
      add(BALL.safari, context.safariBalls);
  } else if (context.pocket) {
    const bytes = Buffer.from(context.pocket, "base64");
    if (
      typeof context.slots === "object"
        ? bytes.length % 4 !== 0 || bytes.length > context.slots.max * 4
        : bytes.length !== context.slots * 4
    )
      return undefined;
    for (let i = 0; i < bytes.length; i += 4) {
      const id = bytes.readUInt16LE(i);
      if (id > 0 && id !== BALL.safari) add(id, bytes.readUInt16LE(i + 2) ^ context.key);
    }
  }
  return balls.length ? { targetSlot: enemy.slot, balls } : undefined;
}
