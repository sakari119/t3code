// @effect-diagnostics globalDate:off -- Usage panels group by calendar day and hour in the viewer's zone.
import type {
  EnvironmentId,
  ServerProvider,
  ServerProviderUsageWindow,
  UsageLimitHistory,
  UsageLimitHistorySeries,
} from "@t3tools/contracts";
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

export interface LimitProjection {
  readonly fromMs: number;
  readonly resetsAtMs: number | null;
  /** Expected percent at the reset time (capped at 100), or at the horizon without a reset. */
  readonly percentAtEnd: number;
  /** First time the projection reaches 100%, when that happens before the reset. */
  readonly runsOutAtMs: number | null;
  readonly points: ReadonlyArray<ProjectionPoint>;
  /** "profile" uses same-hour averages from past days; "recent" uses the last few hours' rate. */
  readonly method: "profile" | "recent" | "none";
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
/** Upper bound on projection steps (35 days of hours), so bad input cannot loop forever. */
const MAX_PROJECTION_STEPS = 35 * 24 + 2;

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
  const horizonMs = durationMs / 2;
  return {
    from: now - horizonMs,
    to: now + horizonMs,
    horizonMs,
    historyDays: Math.min(90, Math.max(14, Math.ceil(horizonMs / DAY_MS) + 1)),
    hourlyLabels: durationMs <= DAY_MS,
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

function localHourOf(ms: number): number {
  return new Date(ms).getHours();
}

/**
 * The next local hour boundary after `ms`, always later than `ms`. Snapping wall time with
 * setMinutes is ambiguous in the repeated hour when clocks go back, so this walks forward in
 * absolute time instead.
 */
function nextLocalHourBoundary(ms: number): number {
  const date = new Date(ms);
  const minutes = date.getMinutes() * 60_000 + date.getSeconds() * 1000 + date.getMilliseconds();
  return ms - minutes + HOUR_MS;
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

export interface DailyUsage {
  readonly dayStartMs: number;
  readonly percent: number;
  /** False when no reading covers this day, so the bar is unknown rather than zero. */
  readonly hasData: boolean;
}

function coveredDays(points: ReadonlyArray<LimitHistoryPoint>): Set<number> {
  const days = new Set<number>();
  for (const point of points) days.add(startOfLocalDay(point[0]));
  return days;
}

/** Usage per local day for `dayCount` days ending with the day containing `nowMs`. */
export function dailyUsage(
  points: ReadonlyArray<LimitHistoryPoint>,
  nowMs: number,
  dayCount: number,
): DailyUsage[] {
  const slices = consumptionSlices(points);
  const covered = coveredDays(points);
  const today = startOfLocalDay(nowMs);
  const days: DailyUsage[] = [];
  for (let offset = dayCount - 1; offset >= 0; offset -= 1) {
    const dayStartMs = addLocalDays(today, -offset);
    const dayEndMs = addLocalDays(dayStartMs, 1);
    days.push({
      dayStartMs,
      percent: consumptionBetween(slices, dayStartMs, dayEndMs),
      hasData: covered.has(dayStartMs),
    });
  }
  return days;
}

function averageOf(values: ReadonlyArray<number>): number | null {
  if (values.length === 0) return null;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

/** Average daily usage over days that have readings. */
export function averageDailyUsage(days: ReadonlyArray<DailyUsage>): number | null {
  return averageOf(days.filter((day) => day.hasData).map((day) => day.percent));
}

/** Usage per local hour of one day. */
export function hourlyUsage(
  points: ReadonlyArray<LimitHistoryPoint>,
  dayStartMs: number,
): number[] {
  return hourlyUsageFromSlices(consumptionSlices(points), dayStartMs);
}

function hourlyUsageFromSlices(
  slices: ReadonlyArray<ConsumptionSlice>,
  dayStartMs: number,
): number[] {
  // Indexed by wall-clock hour: a day with a clock change still has 24 bars, one of them empty
  // or holding the repeated hour twice.
  const hours = Array.from({ length: 24 }, () => 0);
  const dayEndMs = addLocalDays(dayStartMs, 1);
  for (let hourStart = dayStartMs; hourStart < dayEndMs;) {
    const hourEnd = Math.min(nextLocalHourBoundary(hourStart), dayEndMs);
    const hour = localHourOf(hourStart);
    hours[hour] = (hours[hour] ?? 0) + consumptionBetween(slices, hourStart, hourEnd);
    hourStart = hourEnd;
  }
  return hours;
}

/**
 * The latest level in each slot of one local day, or null for slots without a reading.
 * Slots after the last reading stay null so the chart can draw the projection there.
 */
export function levelSlots(
  points: ReadonlyArray<LimitHistoryPoint>,
  dayStartMs: number,
  slotMinutes = 30,
): Array<number | null> {
  const slotMs = slotMinutes * 60 * 1000;
  const dayEndMs = addLocalDays(dayStartMs, 1);
  const slots: Array<number | null> = Array.from(
    { length: Math.round((dayEndMs - dayStartMs) / slotMs) },
    () => null,
  );
  for (const point of points) {
    if (point[0] < dayStartMs || point[0] >= dayEndMs) continue;
    slots[Math.floor((point[0] - dayStartMs) / slotMs)] = point[1];
  }
  return slots;
}

/**
 * Average usage for each local hour of the day over the `lookbackDays` before `nowMs`,
 * counting only days with readings. Returns null with fewer than `minDays` such days.
 */
export function hourOfDayProfile(
  points: ReadonlyArray<LimitHistoryPoint>,
  nowMs: number,
  lookbackDays = 14,
  minDays = 2,
): number[] | null {
  const today = startOfLocalDay(nowMs);
  const fromMs = addLocalDays(today, -lookbackDays);
  const inRange = points.filter((point) => point[0] >= fromMs && point[0] < today);
  const days = coveredDays(inRange);
  if (days.size < minDays) return null;
  const slices = consumptionSlices(inRange);
  const totals = Array.from({ length: 24 }, () => 0);
  for (const dayStartMs of days) {
    const hours = hourlyUsageFromSlices(slices, dayStartMs);
    hours.forEach((value, hour) => {
      totals[hour] = (totals[hour] ?? 0) + value;
    });
  }
  return totals.map((total) => total / days.size);
}

/** Percent per hour over the last `hours` of readings, or null without enough data. */
function recentRatePerHour(
  points: ReadonlyArray<LimitHistoryPoint>,
  nowMs: number,
  hours = 6,
): number | null {
  const fromMs = nowMs - hours * HOUR_MS;
  const recent = points.filter((point) => point[0] >= fromMs && point[0] <= nowMs);
  if (recent.length < 2) return null;
  const span = recent[recent.length - 1]![0] - recent[0]![0];
  if (span < HOUR_MS) return null;
  const used = consumptionBetween(consumptionSlices(recent), fromMs, nowMs + 1);
  return (used / span) * HOUR_MS;
}

/** Continues the observed rate and repeats known window resets within a bounded horizon. */
export function forecastQuota(
  points: ReadonlyArray<LimitHistoryPoint>,
  nowMs: number,
  current: {
    readonly usedPercent: number;
    readonly resetsAtMs: number | null;
    readonly windowDurationMins?: number;
  },
  options: { readonly hours: 1 | 3 | 6; readonly multiplier: number; readonly horizonMs: number },
) {
  const rate = options.multiplier === 0 ? 0 : recentRatePerHour(points, nowMs, options.hours);
  if (rate === null) return null;
  const ratePerHour = rate * options.multiplier;
  const end = nowMs + Math.min(Math.max(0, options.horizonMs), 90 * DAY_MS);
  const duration = (current.windowDurationMins ?? 0) * 60_000;
  let reset = current.resetsAtMs !== null && current.resetsAtMs > nowMs ? current.resetsAtMs : null;
  let used = Math.max(0, Math.min(100, current.usedPercent));
  let cursor = nowMs;
  let emptyAtMs: number | null = used >= 100 ? nowMs : null;
  const forecast: ProjectionPoint[] = [{ atMs: cursor, usedPercent: used }];
  const resets: number[] = [];
  for (let step = 0; cursor < end && step < 90 * 48 + 100; step++) {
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
    }
  }
  return { ratePerHour, points: forecast, resets, emptyAtMs };
}

export function quotaHistoryLines(
  pool: LimitPoolWindow,
  sources: readonly {
    readonly environmentId: EnvironmentId;
    readonly providers: readonly ServerProvider[];
    readonly history: UsageLimitHistory | null;
  }[],
  now: number,
  options: { readonly hours: 1 | 3 | 6; readonly multiplier: number; readonly horizonMs: number },
) {
  return pool.members.map((member) => {
    let series: UsageLimitHistorySeries | undefined;
    for (const { environmentId, providers, history } of sources) {
      if (
        !member.account.environments.some(
          (environment) => environment.environmentId === environmentId,
        )
      )
        continue;
      const provider = providers.find(
        (provider) =>
          provider.driver === member.account.driver &&
          (member.account.key === `${environmentId}:${provider.instanceId}` ||
            (member.account.email !== undefined &&
              member.account.email.toLowerCase() === provider.auth.email?.toLowerCase())),
      );
      const candidate = history?.series.find(
        (entry) => entry.instanceId === provider?.instanceId && entry.windowId === member.window.id,
      );
      if (candidate && (candidate.points.at(-1)?.[0] ?? 0) > (series?.points.at(-1)?.[0] ?? 0))
        series = candidate;
    }
    const points = series?.points ?? [];
    const reset = member.window.resetsAt ? Date.parse(member.window.resetsAt) : Number.NaN;
    return {
      member,
      points,
      forecast: forecastQuota(
        points,
        now,
        {
          usedPercent: member.window.usedPercent,
          resetsAtMs: Number.isFinite(reset) ? reset : null,
          ...(member.window.windowDurationMins === undefined
            ? {}
            : { windowDurationMins: member.window.windowDurationMins }),
        },
        options,
      ),
    };
  });
}

/**
 * Projects the current window forward hour by hour until its reset (or `horizonMs` when the
 * reset is unknown), like a phone's battery estimate. The hour-of-day profile is preferred;
 * the recent rate is the fallback for new installs.
 */
export function projectLimit(
  points: ReadonlyArray<LimitHistoryPoint>,
  nowMs: number,
  options: { readonly horizonMs?: number; readonly lookbackDays?: number } = {},
): LimitProjection | null {
  const latest = points[points.length - 1];
  if (!latest) return null;
  const resetsAtMs = latest[2] !== null && latest[2] > nowMs ? latest[2] : null;
  const endMs = resetsAtMs ?? nowMs + (options.horizonMs ?? DAY_MS);
  const start = { atMs: nowMs, usedPercent: latest[1] };

  const profile = hourOfDayProfile(points, nowMs, options.lookbackDays);
  const recent = profile ? null : recentRatePerHour(points, nowMs);
  if (!profile && recent === null) {
    return {
      fromMs: nowMs,
      resetsAtMs,
      percentAtEnd: latest[1],
      runsOutAtMs: null,
      points: [start],
      method: "none",
    };
  }

  const projected: ProjectionPoint[] = [start];
  let level = latest[1];
  let runsOutAtMs: number | null = level >= 100 ? nowMs : null;
  let cursor = nowMs;
  for (
    let steps = 0;
    cursor < endMs && runsOutAtMs === null && steps < MAX_PROJECTION_STEPS;
    steps += 1
  ) {
    const stepEnd = Math.min(nextLocalHourBoundary(cursor), endMs);
    const fraction = (stepEnd - cursor) / HOUR_MS;
    const ratePerHour = profile ? (profile[localHourOf(cursor)] ?? 0) : recent!;
    const step = ratePerHour * fraction;
    if (level + step >= 100) {
      const reachMs = cursor + ((100 - level) / step) * (stepEnd - cursor);
      level = 100;
      runsOutAtMs = reachMs;
      projected.push({ atMs: reachMs, usedPercent: 100 });
      break;
    }
    level += step;
    cursor = stepEnd;
    projected.push({ atMs: cursor, usedPercent: level });
  }

  return {
    fromMs: nowMs,
    resetsAtMs,
    percentAtEnd: Math.min(100, level),
    runsOutAtMs,
    points: projected,
    method: profile ? "profile" : "recent",
  };
}
