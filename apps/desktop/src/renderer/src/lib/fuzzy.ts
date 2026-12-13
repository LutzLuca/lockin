export function fuzzyScore(query: string, target: string): number {
  const q = query.trim().toLowerCase();
  if (!q) return 1;
  const t = target.toLowerCase();
  if (t === q) return 1000;
  if (t.startsWith(q)) return 800 - (t.length - q.length);

  const substrIdx = t.indexOf(q);
  if (substrIdx >= 0) {
    const prev = t[substrIdx - 1];
    const isBoundary = prev === " " || prev === "-" || prev === "_" || prev === "/" || prev === "(";
    return (isBoundary ? 650 : 500) - substrIdx * 2 - (t.length - q.length) * 0.25;
  }

  let qi = 0;
  let score = 0;
  let streak = 0;
  let firstMatch = -1;

  for (let ti = 0; ti < t.length && qi < q.length; ti += 1) {
    if (t[ti] === q[qi]) {
      if (firstMatch < 0) firstMatch = ti;
      streak += 1;
      const prev = t[ti - 1];
      const isBoundary =
        ti === 0 || prev === " " || prev === "-" || prev === "_" || prev === "/" || prev === "(";
      score += 12 + streak * 6 + (isBoundary ? 18 : 0);
      qi += 1;
    } else {
      streak = 0;
    }
  }

  if (qi < q.length) return -1;
  return score - firstMatch * 0.5 - (t.length - q.length) * 0.2;
}

export function fuzzyFilter<T>(
  items: readonly T[],
  query: string,
  getText: (item: T) => string | readonly string[],
  limit?: number,
): readonly T[] {
  const trimmed = query.trim();
  if (!trimmed) {
    return limit !== undefined ? items.slice(0, limit) : items;
  }

  const scored: { readonly item: T; readonly score: number; readonly index: number }[] = [];
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    if (item === undefined) continue;
    const names = getText(item);
    const score =
      typeof names === "string"
        ? fuzzyScore(trimmed, names)
        : Math.max(...names.map((name) => fuzzyScore(trimmed, name)));
    if (score >= 0) {
      scored.push({ item, score, index: i });
    }
  }

  scored.sort((a, b) => (b.score !== a.score ? b.score - a.score : a.index - b.index));
  const result = scored.map((entry) => entry.item);
  return limit !== undefined ? result.slice(0, limit) : result;
}
