export interface PokemonStatBlock {
  readonly hp: number;
  readonly atk: number;
  readonly def: number;
  readonly spa: number;
  readonly spd: number;
  readonly spe: number;
}

export type BaseStatTuple = readonly [
  hp: number,
  atk: number,
  def: number,
  spa: number,
  spd: number,
  spe: number,
];

export interface PokemonNatureInfo {
  readonly id: number;
  readonly name: string;
  readonly label: string;
  /** Stat index in [atk=0, def=1, spe=2, spa=3, spd=4], or null if neutral. */
  readonly increased: number | null;
  readonly decreased: number | null;
}

const NATURE_BASE_NAMES: readonly string[] = [
  "Hardy",
  "Lonely",
  "Brave",
  "Adamant",
  "Naughty",
  "Bold",
  "Docile",
  "Relaxed",
  "Impish",
  "Lax",
  "Timid",
  "Hasty",
  "Serious",
  "Jolly",
  "Naive",
  "Modest",
  "Mild",
  "Quiet",
  "Bashful",
  "Rash",
  "Calm",
  "Gentle",
  "Sassy",
  "Careful",
  "Quirky",
];

const NATURE_STAT_ABBR = ["Atk", "Def", "Spe", "SpA", "SpD"] as const;

export const POKEMON_NATURES: readonly PokemonNatureInfo[] = NATURE_BASE_NAMES.map((name, id) => {
  const inc = Math.floor(id / 5);
  const dec = id % 5;
  const neutral = inc === dec;
  return {
    id,
    name,
    label: neutral
      ? `${name} (Neutral)`
      : `${name} (+${NATURE_STAT_ABBR[inc]} / -${NATURE_STAT_ABBR[dec]})`,
    increased: neutral ? null : inc,
    decreased: neutral ? null : dec,
  };
});

export function getNatureInfo(natureId: number): PokemonNatureInfo {
  const normalized = ((Math.trunc(natureId) % 25) + 25) % 25;
  return (
    POKEMON_NATURES[normalized] ?? {
      id: 0,
      name: "Hardy",
      label: "Hardy (Neutral)",
      increased: null,
      decreased: null,
    }
  );
}

export function getNatureIdFromPid(pid: number): number {
  return (pid >>> 0) % 25;
}

export const SHEDINJA_SPECIES_ID = 292;
export const MAX_TOTAL_EVS = 510;
export const DEFAULT_FALLBACK_BASE_STATS: BaseStatTuple = [70, 70, 70, 70, 70, 70];
export const DEFAULT_FALLBACK_MOVE_PP = 15;

/**
 * Computes minimum total EXP required for a given level (1..100) under Gen III/IV growth curves:
 * 0=Medium Fast, 1=Erratic, 2=Fluctuating, 3=Medium Slow, 4=Fast, 5=Slow.
 * Note: Gen IV uses 0 EXP for level 1, while FireRed (Gen III) uses 1 EXP for level 1.
 */
export function expForLevel(growthRate: number, level: number): number {
  if (!Number.isInteger(level) || level < 1 || level > 100) {
    throw new Error(`Invalid Pokemon level: ${level}`);
  }
  if (level === 1) return 0;
  const n = level;
  const n3 = n * n * n;
  switch (growthRate) {
    case 0: // Medium Fast
      return n3;
    case 1: // Erratic
      if (n <= 50) return Math.floor((n3 * (100 - n)) / 50);
      if (n <= 68) return Math.floor((n3 * (150 - n)) / 100);
      if (n <= 98) return Math.floor((n3 * Math.floor((1911 - 10 * n) / 3)) / 500);
      return Math.floor((n3 * (160 - n)) / 100);
    case 2: // Fluctuating
      if (n <= 15) return Math.floor((n3 * (Math.floor((n + 1) / 3) + 24)) / 50);
      if (n <= 36) return Math.floor((n3 * (n + 14)) / 50);
      return Math.floor((n3 * (Math.floor(n / 2) + 32)) / 50);
    case 3: // Medium Slow
      return Math.floor((6 * n3) / 5) - 15 * n * n + 100 * n - 140;
    case 4: // Fast
      return Math.floor((4 * n3) / 5);
    case 5: // Slow
      return Math.floor((5 * n3) / 4);
    default:
      return n3;
  }
}

/** FireRed gExperienceTables stores 0 at index 0 and 1 at index 1 across all 6 growth curves. */
export function expForLevelGen3(growthRate: number, level: number): number {
  if (!Number.isInteger(level) || level < 1 || level > 100) {
    throw new Error(`Invalid Pokemon level: ${level}`);
  }
  return level === 1 ? 1 : expForLevel(growthRate, level);
}

export function levelForExp(growthRate: number, exp: number): number {
  const clamped = Math.max(0, Math.trunc(exp));
  let lo = 1;
  let hi = 100;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (expForLevel(growthRate, mid) <= clamped) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return lo;
}

export function validateIvSpread(ivs: PokemonStatBlock): void {
  const values = [ivs.hp, ivs.atk, ivs.def, ivs.spa, ivs.spd, ivs.spe];
  for (const v of values) {
    if (!Number.isInteger(v) || v < 0 || v > 31) {
      throw new Error(`IV values must be integers between 0 and 31 (got ${v}).`);
    }
  }
}

export function validateEvSpread(evs: PokemonStatBlock): void {
  const values = [evs.hp, evs.atk, evs.def, evs.spa, evs.spd, evs.spe];
  let sum = 0;
  for (const v of values) {
    if (!Number.isInteger(v) || v < 0 || v > 255) {
      throw new Error(`EV values must be integers between 0 and 255 (got ${v}).`);
    }
    sum += v;
  }
  if (sum > MAX_TOTAL_EVS) {
    throw new Error(`Total EVs cannot exceed ${MAX_TOTAL_EVS} (got ${sum}).`);
  }
}

export interface ActiveTrainerIdentity {
  readonly otName: string;
  readonly otGender: 0 | 1;
  readonly tid: number;
  readonly sid: number;
}

export function statSpreadEqual(a: PokemonStatBlock, b: PokemonStatBlock): boolean {
  return (
    a.hp === b.hp &&
    a.atk === b.atk &&
    a.def === b.def &&
    a.spa === b.spa &&
    a.spd === b.spd &&
    a.spe === b.spe
  );
}

function applyNatureModifier(raw: number, statAxisIndex: number, natureId: number): number {
  const inc = Math.floor(natureId / 5);
  const dec = natureId % 5;
  if (inc === dec) return raw;
  if (statAxisIndex === inc) return Math.floor((raw * 110) / 100);
  if (statAxisIndex === dec) return Math.floor((raw * 90) / 100);
  return raw;
}

export function calculatePokemonStats(params: {
  readonly speciesId: number;
  readonly baseStats: BaseStatTuple;
  readonly ivs: PokemonStatBlock;
  readonly evs: PokemonStatBlock;
  readonly level: number;
  readonly natureId: number;
}): {
  readonly maxHp: number;
  readonly atk: number;
  readonly def: number;
  readonly spa: number;
  readonly spd: number;
  readonly spe: number;
} {
  const { speciesId, baseStats, ivs, evs, level } = params;
  const nature = ((Math.trunc(params.natureId) % 25) + 25) % 25;
  const [baseHp, baseAtk, baseDef, baseSpa, baseSpd, baseSpe] = baseStats;

  const maxHp =
    speciesId === SHEDINJA_SPECIES_ID
      ? 1
      : Math.floor(((2 * baseHp + ivs.hp + Math.floor(evs.hp / 4)) * level) / 100) + level + 10;

  const calcOther = (base: number, iv: number, ev: number, axisIdx: number): number => {
    const raw = Math.floor(((2 * base + iv + Math.floor(ev / 4)) * level) / 100) + 5;
    return Math.max(1, applyNatureModifier(raw, axisIdx, nature));
  };

  return {
    maxHp: Math.max(1, maxHp),
    atk: calcOther(baseAtk, ivs.atk, evs.atk, 0),
    def: calcOther(baseDef, ivs.def, evs.def, 1),
    spe: calcOther(baseSpe, ivs.spe, evs.spe, 2),
    spa: calcOther(baseSpa, ivs.spa, evs.spa, 3),
    spd: calcOther(baseSpd, ivs.spd, evs.spd, 4),
  };
}

export function calculateMoveMaxPp(basePp: number, ppUps: number): number {
  const safeBase = Math.max(0, Math.trunc(basePp));
  const safeUps = Math.max(0, Math.min(3, Math.trunc(ppUps)));
  return safeBase + Math.floor((safeBase * 20 * safeUps) / 100);
}

/**
 * Generates a 32-bit Personality Value (PID) matching the requested nature, shiny state,
 * and optional Gen IV ability parity bit (pid & 1).
 */
export function generatePokemonPid(params: {
  readonly tid: number;
  readonly sid: number;
  readonly natureId: number;
  readonly shiny: boolean;
  readonly abilitySlot?: 0 | 1;
  readonly seed?: number;
}): number {
  const tid = params.tid & 0xffff;
  const sid = params.sid & 0xffff;
  const targetNature = ((Math.trunc(params.natureId) % 25) + 25) % 25;
  const startLo = (params.seed ?? Math.floor(Math.random() * 0x10000)) & 0xffff;
  const wantParity = params.abilitySlot;

  if (params.shiny) {
    const xorBase = (tid ^ sid) & 0xffff;
    for (let step = 0; step < 0x10000; step++) {
      const pidLo = (startLo + step) & 0xffff;
      if (wantParity !== undefined && (pidLo & 1) !== wantParity) continue;
      for (let shinyXor = 0; shinyXor < 8; shinyXor++) {
        const pidHi = (xorBase ^ pidLo ^ shinyXor) & 0xffff;
        const pid = ((pidHi << 16) | pidLo) >>> 0;
        if (pid !== 0 && pid % 25 === targetNature) {
          return pid;
        }
      }
    }
    throw new Error("Could not generate a shiny PID for the requested constraints.");
  }

  const startHi =
    (((params.seed ?? Math.floor(Math.random() * 0x100000000)) >>> 16) ^ 0x5a3c) & 0xffff;
  for (let step = 0; step < 0x10000; step++) {
    const pidLo = (startLo + step) & 0xffff;
    if (wantParity !== undefined && (pidLo & 1) !== wantParity) continue;
    for (let hiOff = 0; hiOff < 25; hiOff++) {
      const pidHi = (startHi + hiOff) & 0xffff;
      const pid = ((pidHi << 16) | pidLo) >>> 0;
      if (pid === 0) continue;
      if (pid % 25 === targetNature && (tid ^ sid ^ pidLo ^ pidHi) >= 8) {
        return pid;
      }
    }
  }
  throw new Error("Could not generate a non-shiny PID for the requested constraints.");
}
