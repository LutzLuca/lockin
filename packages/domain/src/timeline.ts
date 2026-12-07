import type { AttemptEventRecord } from "./core.ts";

export interface ResolvedAttemptTimeline {
  readonly effectiveEvents: readonly AttemptEventRecord[];
  readonly activeTipSeq: number;
  readonly lastRewind: AttemptEventRecord | null;
}

interface TimelineGraph {
  readonly parentBySeq: ReadonlyMap<number, number>;
  readonly eventBySeq: ReadonlyMap<number, AttemptEventRecord>;
  readonly canonicalSeqBySeq: ReadonlyMap<number, number>;
  readonly activeTipSeq: number;
  readonly lastRewind: AttemptEventRecord | null;
}

function ensureSortedBySeq(events: readonly AttemptEventRecord[]): readonly AttemptEventRecord[] {
  for (let i = 1; i < events.length; i += 1) {
    const prev = events[i - 1];
    const curr = events[i];
    if (prev && curr && curr.seq < prev.seq) {
      return events.toSorted((a, b) => a.seq - b.seq);
    }
  }
  return events;
}

function walkAncestry(
  startSeq: number,
  parentBySeq: ReadonlyMap<number, number>,
  eventBySeq: ReadonlyMap<number, AttemptEventRecord>,
): AttemptEventRecord[] {
  const reversed: AttemptEventRecord[] = [];
  let cursor = startSeq;
  let guard = eventBySeq.size + 1;
  while (cursor > 0 && guard > 0) {
    guard -= 1;
    const ev = eventBySeq.get(cursor);
    if (ev) {
      reversed.push(ev);
    }
    const parent = parentBySeq.get(cursor);
    if (parent === undefined || parent >= cursor) {
      break;
    }
    cursor = parent;
  }
  reversed.reverse();
  return reversed;
}

function walkDownToSeq(
  startSeq: number,
  maxSeq: number,
  parentBySeq: ReadonlyMap<number, number>,
  limit: number,
): number {
  let cursor = startSeq;
  let guard = limit + 1;
  while (cursor > maxSeq && guard > 0) {
    guard -= 1;
    const parent = parentBySeq.get(cursor);
    if (parent === undefined || parent >= cursor) {
      return 0;
    }
    cursor = parent;
  }
  return cursor;
}

function hasAnyRewindEvent(events: readonly AttemptEventRecord[]): boolean {
  for (const ev of events) {
    if (ev.payload.type === "timeline_rewound") {
      return true;
    }
  }
  return false;
}

export function isValidRewindTargetSeq(
  events: readonly AttemptEventRecord[],
  targetSeq: number,
): boolean {
  if (!Number.isInteger(targetSeq) || targetSeq < 0) {
    return false;
  }
  if (targetSeq === 0) {
    return true;
  }
  for (const ev of events) {
    if (ev.seq === targetSeq) {
      return true;
    }
  }
  return false;
}

function buildTimelineGraph(events: readonly AttemptEventRecord[]): TimelineGraph {
  const ordered = ensureSortedBySeq(events);
  const parentBySeq = new Map<number, number>();
  const eventBySeq = new Map<number, AttemptEventRecord>();
  const canonicalSeqBySeq = new Map<number, number>([[0, 0]]);
  let tipSeq = 0;
  let lastRewind: AttemptEventRecord | null = null;

  for (const record of ordered) {
    if (record.payload.type === "timeline_rewound") {
      const target = record.payload.targetSeq;
      if (target === 0) {
        tipSeq = 0;
        lastRewind = record;
      } else if (Number.isInteger(target) && target > 0 && target < record.seq) {
        const mapped = canonicalSeqBySeq.get(target);
        if (mapped !== undefined) {
          tipSeq = mapped;
          lastRewind = record;
        }
      }
      canonicalSeqBySeq.set(record.seq, tipSeq);
      continue;
    }

    parentBySeq.set(record.seq, tipSeq);
    eventBySeq.set(record.seq, record);
    tipSeq = record.seq;
    canonicalSeqBySeq.set(record.seq, tipSeq);
  }

  return {
    parentBySeq,
    eventBySeq,
    canonicalSeqBySeq,
    activeTipSeq: tipSeq,
    lastRewind,
  };
}

export function resolveAttemptTimeline(
  events: readonly AttemptEventRecord[],
): ResolvedAttemptTimeline {
  if (!hasAnyRewindEvent(events)) {
    const ordered = ensureSortedBySeq(events);
    return {
      effectiveEvents: ordered,
      activeTipSeq: ordered.at(-1)?.seq ?? 0,
      lastRewind: null,
    };
  }
  const graph = buildTimelineGraph(events);
  return {
    effectiveEvents: walkAncestry(graph.activeTipSeq, graph.parentBySeq, graph.eventBySeq),
    activeTipSeq: graph.activeTipSeq,
    lastRewind: graph.lastRewind,
  };
}

export function resolveAttemptTimelineAtSeq(
  events: readonly AttemptEventRecord[],
  targetSeq: number,
): ResolvedAttemptTimeline {
  const graph = buildTimelineGraph(events);
  let resolvedTip: number;
  if (!Number.isInteger(targetSeq) || targetSeq <= 0) {
    resolvedTip = 0;
  } else {
    const mapped = graph.canonicalSeqBySeq.get(targetSeq);
    resolvedTip =
      mapped !== undefined
        ? mapped
        : walkDownToSeq(graph.activeTipSeq, targetSeq, graph.parentBySeq, graph.eventBySeq.size);
  }
  return {
    effectiveEvents: walkAncestry(resolvedTip, graph.parentBySeq, graph.eventBySeq),
    activeTipSeq: resolvedTip,
    lastRewind: graph.lastRewind,
  };
}

export function resolveEffectiveAttemptEvents(
  events: readonly AttemptEventRecord[],
): readonly AttemptEventRecord[] {
  return resolveAttemptTimeline(events).effectiveEvents;
}

export function countDiscardedEventsOnRewind(
  events: readonly AttemptEventRecord[],
  targetSeq: number,
): number {
  const current = resolveAttemptTimeline(events);
  const target = resolveAttemptTimelineAtSeq(events, targetSeq);
  if (current.activeTipSeq === target.activeTipSeq) {
    return 0;
  }
  const targetSeqSet = new Set(target.effectiveEvents.map((e) => e.seq));
  let discarded = 0;
  for (const ev of current.effectiveEvents) {
    if (!targetSeqSet.has(ev.seq)) {
      discarded += 1;
    }
  }
  return discarded;
}
