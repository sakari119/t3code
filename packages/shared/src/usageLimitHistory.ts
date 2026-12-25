// oxlint-disable effecttsgo/global-date -- Usage panels group by calendar day and hour in the viewer's zone.
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ServerProvider } from "@t3tools/contracts/server";
import type { ServerProviderUsageWindow } from "@t3tools/contracts/providerUsageLimits";
import type {
  UsageLimitHistory,
  UsageLimitHistorySeries,
} from "@t3tools/contracts/usageLimitHistory";
import type { LimitPoolWindow } from "./usageLimits.ts";
/**
 * Pure math for usage-limit history panels (web and mobile).
 *
 * Input points are `[atMs, usedPercent, resetsAtMs | null]`, sorted ascending, one per
 * history bucket. "Consumption" is percentage points of the window used, so a day's
 * consumption reads like a phone's daily battery use.
 */

export type LimitHistoryPoint = readonly [
  atMs: number,
  usedPercent: number,
  resetsAtMs: number | null,
];

export interface ConsumptionSlice {
  readonly startMs: number;
  readonly endMs: number;
  readonly percent: number;
}

export interface ProjectionPoint {
  readonly atMs: number;
  readonly usedPercent: number;
}

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
/** A reset time moving forward by more than this means the window rolled over. */
const RESET_SHIFT_MS = 30 * 60 * 1000;
/** Readings this far apart are too stale to spread usage across. */
const MAX_SPREAD_MS = DAY_MS;
/** Ignore small downward probe noise instead of treating it as a reset. */
const DROP_NOISE_PERCENT = 1;
/** A drop to this level or below, with no reset time to go by, starts a new window. */
const ROLLOVER_FLOOR_PERCENT = 5;

export function quotaGraphRange({
  kind,
  windows,
  now,
}: {
  readonly kind: ServerProviderUsageWindow["kind"];
  readonly windows: readonly Pick<ServerProviderUsageWindow, "windowDurationMins">[];
  readonly now: number;
}) {
  const reportedMinutes = Math.max(
    0,
    ...windows.map((window) => {
      const duration = window.windowDurationMins ?? 0;
      return Number.isFinite(duration) && duration > 0 ? duration : 0;
    }),
  );
  const fallback =
    kind === "weekly"
      ? 7 * DAY_MS
      : kind === "monthly"
        ? 30 * DAY_MS
        : kind === "session"
          ? 5 * HOUR_MS
          : DAY_MS;
  const durationMs = reportedMinutes > 0 ? reportedMinutes * 60_000 : fallback;
  const horizonMs = durationMs;
  return {
    from: now - horizonMs,
    to: now + horizonMs,
    horizonMs,
    historyDays: Math.min(90, Math.max(14, Math.ceil(horizonMs / DAY_MS) + 1)),
    hourlyLabels: 2 * horizonMs <= DAY_MS,
  };
}

export function startOfLocalDay(ms: number): number {
  const date = new Date(ms);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

export function addLocalDays(dayStartMs: number, days: number): number {
  const date = new Date(dayStartMs);
  date.setDate(date.getDate() + days);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

export function quotaGraphDays(fromMs: number, toMs: number) {
  const days: { startMs: number; endMs: number; weekend: boolean }[] = [];
  for (let startMs = startOfLocalDay(fromMs); startMs < toMs;) {
    const endMs = addLocalDays(startMs, 1);
    const weekday = new Date(startMs).getDay();
    days.push({ startMs, endMs, weekend: weekday === 0 || weekday === 6 });
    startMs = endMs;
  }
  return days;
}

/** Forecast stretches with nothing left, from the first empty point until a reset refills it. */
export function quotaEmptySpans(points: readonly ProjectionPoint[], capacity: number) {
  const spans: { startMs: number; endMs: number }[] = [];
  let startMs: number | null = null;
  for (const point of points) {
    if (point.usedPercent >= capacity) startMs ??= point.atMs;
    else if (startMs !== null) {
      spans.push({ startMs, endMs: point.atMs });
      startMs = null;
    }
  }
  const endMs = points.at(-1)?.atMs;
  if (startMs !== null && endMs !== undefined) spans.push({ startMs, endMs });
  return spans;
}

export function quotaPacePoints(
  window: Pick<ServerProviderUsageWindow, "resetsAt" | "windowDurationMins">,
  fromMs: number,
  toMs: number,
  observedResets: readonly number[] = [],
): ProjectionPoint[] {
  if (toMs <= fromMs) return [];
  const duration = (window.windowDurationMins ?? 0) * 60_000;
  const reset = window.resetsAt ? Date.parse(window.resetsAt) : Number.NaN;
  const anchors = [...new Set(observedResets.filter(Number.isFinite))].sort((a, b) => a - b);
  if (Number.isFinite(reset) && reset > (anchors.at(-1) ?? -Infinity)) anchors.push(reset);
  const first = anchors[0];
  const last = anchors.at(-1);
  if (first === undefined || last === undefined) return [];

  // Extend the schedule only outside the known intervals. Early resets change their lengths.
  const boundaries: number[] = [];
  if (duration > 0 && first > fromMs) {
    const start = first + Math.floor((fromMs - first) / duration) * duration;
    for (let at = start; at < first && at < toMs + duration; at += duration) boundaries.push(at);
  }
  boundaries.push(...anchors);
  if (duration > 0 && last < toMs) {
    for (let at = last + duration; at < toMs + duration; at += duration) boundaries.push(at);
  }
  const points: ProjectionPoint[] = [];
  for (let i = 1; i < boundaries.length; i++) {
    const start = boundaries[i - 1]!;
    const end = boundaries[i]!;
    if (end <= fromMs || start >= toMs) continue;
    if (!points.length) {
      const atMs = Math.max(start, fromMs);
      points.push({ atMs, usedPercent: ((atMs - start) / (end - start)) * 100 });
    }
    if (end > toMs) {
      points.push({ atMs: toMs, usedPercent: ((toMs - start) / (end - start)) * 100 });
      break;
    }
    points.push({ atMs: end, usedPercent: 100 }, { atMs: end, usedPercent: 0 });
  }
  return points;
}

export function sumQuotaSeries(series: readonly (readonly ProjectionPoint[])[]): ProjectionPoint[] {
  if (series.length === 0 || series.some((points) => points.length === 0)) return [];
  const from = Math.max(...series.map((points) => points[0]!.atMs));
  const to = Math.min(...series.map((points) => points.at(-1)!.atMs));
  if (from > to) return [];
  const times = [
    ...new Set([from, to, ...series.flatMap((points) => points.map((point) => point.atMs))]),
  ]
    .filter((at) => at >= from && at <= to)
    .sort((a, b) => a - b);
  const sample = (points: readonly ProjectionPoint[], at: number, after: boolean) => {
    let low = 0;
    let high = points.length;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (points[middle]!.atMs < at) low = middle + 1;
      else high = middle;
    }
    const next = points[low]!;
    if (next.atMs === at) {
      if (after) while (low + 1 < points.length && points[low + 1]!.atMs === at) low += 1;
      return points[low]!.usedPercent;
    }
    const previous = points[low - 1]!;
    return (
      previous.usedPercent +
      ((next.usedPercent - previous.usedPercent) * (at - previous.atMs)) /
        (next.atMs - previous.atMs)
    );
  };
  return times.flatMap((atMs) => {
    const before = series.reduce((total, points) => total + sample(points, atMs, false), 0);
    const after = series.reduce((total, points) => total + sample(points, atMs, true), 0);
    return before === after
      ? [{ atMs, usedPercent: after }]
      : [
          { atMs, usedPercent: before },
          { atMs, usedPercent: after },
        ];
  });
}

export function quotaPoolTotals(pool: LimitPoolWindow) {
  const capacity = pool.members.length * 100;
  const used = pool.members.reduce(
    (sum, member) => sum + Math.max(0, Math.min(100, member.window.usedPercent)),
    0,
  );
  return { capacity, used, remaining: Math.round(capacity - used) };
}

export type QuotaGraphHistory = Pick<
  ReturnType<typeof quotaPoolHistory>,
  "segments" | "resets" | "forecast"
> & {
  readonly members?: readonly Pick<
    ReturnType<typeof quotaPoolHistory>,
    "segments" | "resets" | "forecast"
  >[];
};

export function quotaGraphSample(history: QuotaGraphHistory, atMs: number) {
  const interpolate = (points: readonly ProjectionPoint[], kind: "reading" | "forecast") => {
    if (atMs < (points[0]?.atMs ?? Infinity) || atMs > (points.at(-1)?.atMs ?? -Infinity))
      return null;
    const index = points.findLastIndex((point) => point.atMs <= atMs);
    const before = points[index];
    if (!before) return null;
    const after = points[index + 1];
    const previous = after ? before : points[index - 1];
    const next = after ?? before;
    const duration = previous ? next.atMs - previous.atMs : 0;
    const drainPerHour =
      previous && duration > 0 && next.usedPercent >= previous.usedPercent
        ? ((next.usedPercent - previous.usedPercent) * HOUR_MS) / duration
        : null;
    return {
      kind,
      atMs,
      usedPercent:
        after && after.atMs > before.atMs
          ? before.usedPercent +
            ((after.usedPercent - before.usedPercent) * (atMs - before.atMs)) /
              (after.atMs - before.atMs)
          : before.usedPercent,
      drainPerHour,
    };
  };
  for (const segment of [...history.segments].reverse()) {
    if (segment.kind !== "reading") continue;
    const reading = interpolate(segment.points, "reading");
    if (reading) return reading;
  }
  if (history.forecast) {
    const forecast = interpolate(history.forecast.points, "forecast");
    if (forecast) return forecast;
  }
  const gap = history.segments.some(
    (segment) =>
      segment.kind === "gap" &&
      atMs > (segment.points[0]?.atMs ?? Infinity) &&
      atMs < (segment.points.at(-1)?.atMs ?? -Infinity),
  );
  return { kind: gap ? ("gap" as const) : ("missing" as const), atMs };
}

/** Calibration uses complete observed intervals. Gaps and resets cannot count as consumption. */
export function observedQuotaConsumption(
  history: QuotaGraphHistory,
  startMs: number,
  endMs: number,
): number | null {
  if (history.members && history.members.length > 0) {
    let consumed = 0;
    for (const member of history.members) {
      const amount = observedQuotaConsumption(member, startMs, endMs);
      if (amount === null) return null;
      consumed += amount;
    }
    return consumed;
  }
  if (endMs <= startMs || history.resets.some((reset) => reset > startMs && reset <= endMs))
    return null;
  if (
    history.segments.some(
      (segment) =>
        segment.kind === "gap" &&
        (segment.points[0]?.atMs ?? Infinity) < endMs &&
        (segment.points.at(-1)?.atMs ?? -Infinity) > startMs,
    )
  )
    return null;
  const start = quotaGraphSample(history, startMs);
  const end = quotaGraphSample(history, endMs);
  if (start.kind !== "reading" || end.kind !== "reading" || end.usedPercent < start.usedPercent)
    return null;
  return end.usedPercent - start.usedPercent;
}

export function quotaPoolHistory(
  lines: ReturnType<typeof quotaHistoryLines>,
  from: number,
  to: number,
) {
  const single = lines[0];
  if (lines.length === 1 && single)
    return {
      members: lines,
      segments: single.segments,
      resets: single.resets,
      forecast: single.forecast,
      pace: quotaPacePoints(single.member.window, from, to, single.paceResets),
    };
  const points = sumQuotaSeries(
    lines.map((line) => line.segments.flatMap((segment) => segment.points)),
  );
  const segments: { kind: "reading" | "gap"; points: ProjectionPoint[] }[] = [];
  for (let index = 1; index < points.length; index += 1) {
    const previous = points[index - 1]!;
    const next = points[index]!;
    const midpoint = (previous.atMs + next.atMs) / 2;
    const kind =
      previous.atMs !== next.atMs &&
      lines.some((line) =>
        line.segments.some(
          (segment) =>
            segment.kind === "gap" &&
            segment.points[0]!.atMs < midpoint &&
            segment.points.at(-1)!.atMs > midpoint,
        ),
      )
        ? "gap"
        : "reading";
    const last = segments.at(-1);
    if (last?.kind === kind) last.points.push(next);
    else segments.push({ kind, points: [previous, next] });
  }
  if (segments.length === 0 && points.length > 0) segments.push({ kind: "reading", points });
  const forecasts = lines.map((line) => line.forecast);
  const forecastPoints = sumQuotaSeries(forecasts.map((forecast) => forecast?.points ?? []));
  const sumRate = (key: "drainPerHour" | "pacePerHour") =>
    forecasts.every((forecast) => forecast?.[key] != null)
      ? forecasts.reduce((sum, forecast) => sum + (forecast?.[key] ?? 0), 0)
      : null;
  const capacity = lines.length * 100;
  return {
    members: lines,
    segments,
    resets: [...new Set(lines.flatMap((line) => line.resets))].sort((a, b) => a - b),
    pace: sumQuotaSeries(
      lines.map((line) => quotaPacePoints(line.member.window, from, to, line.paceResets)),
    ),
    forecast:
      forecastPoints.length === 0
        ? null
        : {
            points: forecastPoints,
            resets: [...new Set(forecasts.flatMap((forecast) => forecast?.resets ?? []))].sort(
              (a, b) => a - b,
            ),
            drainPerHour: sumRate("drainPerHour"),
            pacePerHour: sumRate("pacePerHour"),
            emptyAtMs: forecastPoints.find((point) => point.usedPercent >= capacity)?.atMs ?? null,
          },
  };
}

/**
 * When `next` belongs to a later window than `previous`, the time that window began (the old
 * reset time when known); otherwise null.
 */
function rolloverStart(previous: LimitHistoryPoint, next: LimitHistoryPoint): number | null {
  const before = previous[2];
  const after = next[2];
  // The reset time moved forward: a new window.
  if (before !== null && after !== null && after - before > RESET_SHIFT_MS) {
    return Math.max(previous[0], Math.min(before, next[0]));
  }
  // The reading crossed a reset time that was still ahead of the previous reading.
  if (before !== null && previous[0] < before && next[0] >= before) return before;
  // Without reset times, only a large drop means a new window; small dips are probe noise.
  const drop = previous[1] - next[1];
  if (
    drop > DROP_NOISE_PERCENT &&
    (next[1] <= ROLLOVER_FLOOR_PERCENT || next[1] < previous[1] / 2)
  ) {
    return previous[0];
  }
  return null;
}

/**
 * Usage between consecutive readings. After a rollover, the new reading counts in full,
 * since the window started from zero. Usage across a gap is spread evenly over the gap.
 */
export function consumptionSlices(points: ReadonlyArray<LimitHistoryPoint>): ConsumptionSlice[] {
  const slices: ConsumptionSlice[] = [];
  for (let index = 1; index < points.length; index += 1) {
    const previous = points[index - 1]!;
    const next = points[index]!;
    const windowStart = rolloverStart(previous, next);
    const percent = windowStart !== null ? next[1] : Math.max(0, next[1] - previous[1]);
    if (percent <= 0) continue;
    // A new window's usage can only fall after it began.
    const from = windowStart ?? previous[0];
    const gap = next[0] - from;
    const startMs = gap > 0 && gap <= MAX_SPREAD_MS ? from : next[0] - 1;
    slices.push({ startMs, endMs: next[0], percent });
  }
  return slices;
}

/** Adds each slice's share that overlaps [from, to). */
function overlapShare(slice: ConsumptionSlice, fromMs: number, toMs: number): number {
  const span = slice.endMs - slice.startMs;
  if (span <= 0) return slice.endMs >= fromMs && slice.endMs < toMs ? slice.percent : 0;
  const overlap = Math.min(slice.endMs, toMs) - Math.max(slice.startMs, fromMs);
  return overlap > 0 ? (slice.percent * overlap) / span : 0;
}

function consumptionBetween(
  slices: ReadonlyArray<ConsumptionSlice>,
  fromMs: number,
  toMs: number,
): number {
  let total = 0;
  for (const slice of slices) total += overlapShare(slice, fromMs, toMs);
  return total;
}

/** Readings further apart than this draw as a gap instead of a recorded line. */
const QUOTA_GAP_MS = HOUR_MS;

interface QuotaReading {
  readonly atMs: number;
  readonly usedPercent: number;
  readonly resetsAtMs: number | null;
}

/** History with the live reading appended when it is newer than the last recorded bucket. */
function withCurrentReading(
  points: ReadonlyArray<LimitHistoryPoint>,
  current: QuotaReading,
): LimitHistoryPoint[] {
  const latest = points.at(-1);
  return latest === undefined || current.atMs > latest[0]
    ? [...points, [current.atMs, current.usedPercent, current.resetsAtMs]]
    : [...points];
}

interface QuotaHistorySegment {
  /** "reading" joins readings close enough to trust; "gap" bridges time without readings. */
  readonly kind: "reading" | "gap";
  readonly points: ReadonlyArray<ProjectionPoint>;
}

/**
 * Lines for recorded history from `fromMs` on. Readings more than an hour apart are joined by a
 * gap line, so sparse history stays visible without implying what happened in between. A new
 * window drops to zero at its reset time.
 */
export function quotaHistorySegments(
  points: ReadonlyArray<LimitHistoryPoint>,
  fromMs: number,
): { readonly segments: QuotaHistorySegment[]; readonly resets: number[] } {
  const firstShown = Math.max(
    0,
    points.findLastIndex((point) => point[0] <= fromMs),
  );
  const shown = points.slice(firstShown);
  const segments: { kind: QuotaHistorySegment["kind"]; points: ProjectionPoint[] }[] = [];
  const resets: number[] = [];
  const add = (kind: QuotaHistorySegment["kind"], from: ProjectionPoint, to: ProjectionPoint) => {
    const last = segments.at(-1);
    if (last?.kind === kind && last.points.at(-1)?.atMs === from.atMs) last.points.push(to);
    else segments.push({ kind, points: [from, to] });
  };
  const link = (from: ProjectionPoint, to: ProjectionPoint) =>
    add(to.atMs - from.atMs > QUOTA_GAP_MS ? "gap" : "reading", from, to);
  for (let index = 1; index < shown.length; index += 1) {
    const previous = shown[index - 1]!;
    const next = shown[index]!;
    const from = { atMs: previous[0], usedPercent: previous[1] };
    const to = { atMs: next[0], usedPercent: next[1] };
    const resetAt = rolloverStart(previous, next);
    if (resetAt === null) {
      link(from, to);
      continue;
    }
    const beforeReset = { atMs: resetAt, usedPercent: previous[1] };
    const afterReset = { atMs: resetAt, usedPercent: 0 };
    if (resetAt > from.atMs) link(from, beforeReset);
    add("reading", beforeReset, afterReset);
    if (to.atMs > resetAt) link(afterReset, to);
    resets.push(resetAt);
  }
  if (segments.length === 0 && shown.length > 0) {
    const only = { atMs: shown[0]![0], usedPercent: shown[0]![1] };
    segments.push({ kind: "reading", points: [only] });
  }
  return { segments, resets: resets.filter((at) => at >= fromMs) };
}

/**
 * Percent per hour over the last `hours`, from the last reading at or before that span began.
 * Null when readings do not cover at least half the span, or a gap is too long to spread usage
 * across, so an idle or offline stretch is never mistaken for a measured rate.
 */
export function quotaDrainPerHour(
  points: ReadonlyArray<LimitHistoryPoint>,
  nowMs: number,
  hours: number,
): number | null {
  const startMs = nowMs - hours * HOUR_MS;
  const anchor = points.findLastIndex((point) => point[0] <= startMs);
  const relevant = points.slice(Math.max(0, anchor)).filter((point) => point[0] <= nowMs);
  if (relevant.length < 2) return null;
  for (let index = 1; index < relevant.length; index += 1) {
    if (relevant[index]![0] - relevant[index - 1]![0] > MAX_SPREAD_MS) return null;
  }
  const coveredFrom = Math.max(startMs, relevant[0]![0]);
  const span = nowMs - coveredFrom;
  if (span <= 0 || span < (hours * HOUR_MS) / 2) return null;
  const used = consumptionBetween(consumptionSlices(relevant), coveredFrom, nowMs + 1);
  return (used / span) * HOUR_MS;
}

/**
 * Average percent per hour so far in the current window, from the provider's own reading and
 * reset clock. Null until a tenth of the window has passed, when one burst would dominate it.
 */
function quotaWindowPacePerHour(
  current: QuotaReading,
  windowDurationMins: number | undefined,
  nowMs: number,
): number | null {
  const durationMs = (windowDurationMins ?? 0) * 60_000;
  if (current.resetsAtMs === null || durationMs <= 0) return null;
  const elapsed = nowMs - (current.resetsAtMs - durationMs);
  if (elapsed < Math.max(durationMs / 10, 15 * 60_000) || elapsed > durationMs) return null;
  return (Math.max(0, Math.min(100, current.usedPercent)) / elapsed) * HOUR_MS;
}

/**
 * Projects the current window to its reset with the recent drain (or the window's average when
 * recent readings are missing), then later windows with the window's average. Without a window
 * length the next reset is unknown, so the projection ends at the first reset.
 */
export function forecastQuota(
  points: ReadonlyArray<LimitHistoryPoint>,
  nowMs: number,
  current: QuotaReading & { readonly windowDurationMins?: number },
  options: {
    readonly hours: 1 | 3 | 6 | 12 | 24;
    readonly multiplier: number;
    readonly horizonMs: number;
  },
) {
  const drainPerHour = quotaDrainPerHour(points, nowMs, options.hours);
  const pacePerHour = quotaWindowPacePerHour(current, current.windowDurationMins, nowMs);
  const stopped = options.multiplier === 0;
  const untilReset = stopped ? 0 : (drainPerHour ?? pacePerHour);
  if (untilReset === null) return null;
  const afterReset = stopped ? 0 : pacePerHour;
  const end = nowMs + Math.min(Math.max(0, options.horizonMs), 90 * DAY_MS);
  const duration = (current.windowDurationMins ?? 0) * 60_000;
  let reset = current.resetsAtMs !== null && current.resetsAtMs > nowMs ? current.resetsAtMs : null;
  let ratePerHour: number | null = untilReset * options.multiplier;
  let used = Math.max(0, Math.min(100, current.usedPercent));
  let cursor = nowMs;
  let emptyAtMs: number | null = used >= 100 ? nowMs : null;
  const forecast: ProjectionPoint[] = [{ atMs: cursor, usedPercent: used }];
  const resets: number[] = [];
  for (let step = 0; cursor < end && ratePerHour !== null && step < 90 * 48 + 100; step++) {
    const next = Math.min(cursor + HOUR_MS / 2, reset ?? end, end);
    if (ratePerHour > 0 && used < 100 && emptyAtMs === null) {
      const empty = cursor + ((100 - used) / ratePerHour) * HOUR_MS;
      if (empty <= next) emptyAtMs = empty;
    }
    used = Math.min(100, used + (ratePerHour * (next - cursor)) / HOUR_MS);
    forecast.push({ atMs: next, usedPercent: used });
    cursor = next;
    if (reset !== null && cursor === reset) {
      used = 0;
      forecast.push({ atMs: cursor, usedPercent: 0 });
      resets.push(cursor);
      reset = duration > 0 ? reset + duration : null;
      // Without the window's average (or its length), the next window is unknown: end the line.
      ratePerHour = afterReset === null ? null : afterReset * options.multiplier;
    }
  }
  return { drainPerHour, pacePerHour, points: forecast, resets, emptyAtMs };
}

export function quotaHistoryLines(
  pool: LimitPoolWindow,
  sources: readonly {
    readonly environmentId: EnvironmentId;
    readonly providers: readonly ServerProvider[];
    readonly history: UsageLimitHistory | null;
  }[],
  now: number,
  options: {
    readonly hours: 1 | 3 | 6 | 12 | 24;
    readonly multiplier: number;
    readonly horizonMs: number;
    readonly fromMs: number;
  },
) {
  return pool.members.map((member) => {
    const email = member.account.email?.toLowerCase();
    let series: UsageLimitHistorySeries | undefined;
    for (const { environmentId, providers, history } of sources) {
      if (
        !member.account.environments.some(
          (environment) => environment.environmentId === environmentId,
        )
      )
        continue;
      // Every matching instance counts: one machine can sign in to an account more than once.
      const instances = new Set(
        providers
          .filter(
            (provider) =>
              provider.driver === member.account.driver &&
              (member.account.key === `${environmentId}:${provider.instanceId}` ||
                (email !== undefined && email === provider.auth.email?.toLowerCase())),
          )
          .map((provider) => provider.instanceId),
      );
      for (const candidate of history?.series ?? []) {
        if (!instances.has(candidate.instanceId) || candidate.windowId !== member.window.id) {
          continue;
        }
        if ((candidate.points.at(-1)?.[0] ?? 0) > (series?.points.at(-1)?.[0] ?? 0)) {
          series = candidate;
        }
      }
    }
    const reset = member.window.resetsAt ? Date.parse(member.window.resetsAt) : Number.NaN;
    const checkedAt = Date.parse(member.account.limits.checkedAt);
    const current = {
      // The live reading is newer than the last 15-minute bucket, so it ends the history.
      atMs: Number.isFinite(checkedAt) ? Math.min(checkedAt, now) : now,
      usedPercent: member.window.usedPercent,
      resetsAtMs: Number.isFinite(reset) ? reset : null,
    };
    const points = withCurrentReading(series?.points ?? [], current);
    const history = quotaHistorySegments(points, options.fromMs);
    let priorReset: number | null = null;
    for (
      let i = points.findLastIndex((point) => point[0] <= options.fromMs);
      i > 0 && priorReset === null;
      i--
    ) {
      priorReset = rolloverStart(points[i - 1]!, points[i]!);
    }
    return {
      member,
      ...history,
      paceResets: priorReset === null ? history.resets : [priorReset, ...history.resets],
      forecast: forecastQuota(
        points,
        now,
        {
          ...current,
          ...(member.window.windowDurationMins === undefined
            ? {}
            : { windowDurationMins: member.window.windowDurationMins }),
        },
        options,
      ),
    };
  });
}

export function smoothQuotaReading(points: readonly ProjectionPoint[]): readonly ProjectionPoint[] {
  const halfHour = 30 * 60 * 1000;
  const smoothed: ProjectionPoint[] = [];
  let cursor = 0;
  for (const [index, point] of points.entries()) {
    const previous = points[index - 1];
    const next = points[index + 1];
    if (!previous || !next || previous.atMs === point.atMs || next.atMs === point.atMs) {
      smoothed.push(point);
      continue;
    }
    while (cursor < index && points[cursor]!.atMs < point.atMs - halfHour) cursor++;
    let sum = point.usedPercent;
    let count = 1;
    for (let i = index - 1; i >= cursor; i--) {
      const sample = points[i]!;
      if (sample.atMs === points[i + 1]?.atMs) break;
      sum += sample.usedPercent;
      count++;
    }
    for (let i = index + 1; i < points.length; i++) {
      const sample = points[i]!;
      if (sample.atMs - point.atMs > halfHour || sample.atMs === points[i - 1]?.atMs) break;
      sum += sample.usedPercent;
      count++;
    }
    smoothed.push({ ...point, usedPercent: sum / count });
  }
  return smoothed;
}
