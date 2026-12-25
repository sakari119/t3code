// oxlint-disable effecttsgo/global-timers, effecttsgo/global-fetch -- React owns this request and cancels it when the graph closes.
import {
  displayLimitWindows,
  type LimitAccount,
  type LimitPool,
  type LimitPoolWindow,
} from "@t3tools/shared/usageLimits";
import { quotaGraphRange, sumQuotaSeries } from "@t3tools/shared/usageLimitHistory";
import * as Predicate from "effect/Predicate";

export const resetSource = "https://codex-reset.com/";
const DAY = 86_400_000;

export function requestResetForecast(onResult: (data: unknown) => void, userAgent?: string) {
  const request = new AbortController();
  const timeout = setTimeout(() => request.abort(), 8000);
  void fetch(resetSource + "api/forecast", {
    signal: request.signal,
    credentials: "omit",
    referrerPolicy: "no-referrer",
    headers: { Accept: "application/json", ...(userAgent ? { "User-Agent": userAgent } : {}) },
  })
    .then(async (response) => {
      if (!response.ok) return;
      const data: unknown = await response.json();
      if (!request.signal.aborted) onResult(data);
    })
    .catch(() => undefined)
    .finally(() => clearTimeout(timeout));
  return () => {
    clearTimeout(timeout);
    request.abort();
  };
}

function time(value: unknown) {
  return typeof value === "string" ? Date.parse(value) : NaN;
}

function post(value: unknown) {
  return typeof value === "string" &&
    /^https:\/\/(?:www\.)?(?:x|twitter)\.com\/[a-zA-Z0-9_]+\/status\/\d+$/.test(value)
    ? value
    : null;
}

function freshForecast(data: unknown, now: number) {
  if (!Predicate.isObject(data)) return null;
  const updated = time(data.updated_at);
  if (!Number.isFinite(updated) || updated < now - 3600000 || updated > now + 300000) return null;
  return data;
}

function codexResetEstimate(
  data: Record<string, unknown>,
  now: number,
  chance24: number | null,
  chance7d: number | null,
) {
  const signal = data.official_signal;
  if (Predicate.isObject(signal) && time(signal.at) <= now) {
    const at = time(signal.reset_at);
    if (at > now) return { at, url: post(signal.url) };
    if (Predicate.isObject(signal.window)) {
      const end = time(signal.window.end_at);
      const label = signal.window.label;
      if (
        end > now &&
        typeof label === "string" &&
        label.trim() &&
        !/timing unspecified/i.test(label)
      ) {
        return { at: end, url: post(signal.url) };
      }
    }
  }
  // Only a provider time can bypass the probability thresholds. A 48-hour forecast is not a week.
  if (chance24 === null || chance24 <= 90 || chance7d === null || chance7d <= 80) return null;
  if (!Predicate.isObject(data.cadence)) return null;
  const days = data.cadence.recent_median_days;
  const last = time(data.last_reset_at);
  if (!(last <= now) || typeof days !== "number" || !(days > 0 && days <= 7)) return null;
  const at = last + days * DAY;
  if (at <= now) return null;
  const alert = data.latest_alert;
  const url =
    Predicate.isObject(alert) &&
    alert.kind === "reset" &&
    alert.state === "confirmed" &&
    (time(alert.observed_at) === last || time(alert.source_at) === last)
      ? post(alert.url)
      : null;
  return { at, url };
}

type ResetEstimate = ReturnType<typeof codexResetEstimate>;

function percentage(value: unknown) {
  return typeof value === "number" && value >= 0 && value <= 100 ? value : null;
}

function sourcePost(value: unknown) {
  if (!Predicate.isObject(value)) return null;
  const url = post(value.url);
  if (!url) return null;
  const text = value.quote ?? value.summary;
  const quote = typeof text === "string" ? text.trim().slice(0, 600) : "";
  const at = time(value.at ?? value.source_at);
  return {
    url,
    quote,
    author: new URL(url).pathname.split("/")[1],
    at: Number.isFinite(at) ? at : null,
  };
}

function historicalPeak(value: unknown, now: number) {
  if (!Predicate.isObject(value) || value.timezone !== "UTC") return null;
  const start = value.start_hour;
  const end = value.end_hour;
  if (typeof start !== "number" || !Number.isInteger(start) || start < 0 || start >= 24)
    return null;
  if (typeof end !== "number" || !Number.isInteger(end) || end < 0 || end > 24 || start === end)
    return null;
  const hour = DAY / 24;
  const duration = ((end - start + 24) % 24) * hour;
  if (!duration) return null;
  const today = Math.floor(now / DAY) * DAY + start * hour;
  const from =
    today - DAY + duration > now ? today - DAY : today + duration <= now ? today + DAY : today;
  return { from, to: from + duration };
}

// A watch has its own score and deadline. Neither value is a rolling forecast.
function resetWatch(data: Record<string, unknown>, now: number) {
  const alert = data.latest_alert;
  if (
    !Predicate.isObject(alert) ||
    alert.kind !== "watch" ||
    alert.corrected === true ||
    (alert.state !== "active" && alert.state !== "expired") ||
    !Predicate.isObject(alert.window) ||
    alert.window.target_kind !== "deadline"
  )
    return null;
  const at = time(alert.window.target_at ?? alert.window.end_at);
  const issued = time(alert.source_at);
  const score = percentage(alert.score);
  if (
    score === null ||
    !(issued <= now && issued < at && at > now - DAY) ||
    time(data.last_reset_at) >= issued
  )
    return null;
  if (alert.state === "expired" && at > now) return null;
  return { at, score, expired: at <= now, reference: sourcePost(alert) };
}

export function codexResetDetails(input: unknown, now: number) {
  const data = freshForecast(input, now);
  if (!data) return null;
  const outlook = Predicate.isObject(data.reset_outlook) ? data.reset_outlook : null;
  const combined =
    outlook?.scope === "global_or_new_banked" && Predicate.isObject(outlook.probabilities);
  const report = combined ? outlook : data;
  const probabilities = Predicate.isObject(report.probabilities) ? report.probabilities : null;
  const chance24 = percentage(probabilities?.rounded_24h ?? probabilities?.rounded_1d);
  const chance7d = percentage(probabilities?.rounded_7d ?? probabilities?.rounded_168h);
  const watch = resetWatch(data, now);
  const estimate =
    watch && !watch.expired
      ? { at: watch.at, url: watch.reference?.url ?? null }
      : codexResetEstimate(data, now, chance24, chance7d);
  if (!estimate && !watch) return null;
  const tease = Predicate.isObject(report.tease_signal) ? report.tease_signal.post : null;
  const context = Predicate.isObject(data.context) ? data.context.primary_post : null;
  const reference =
    watch?.reference ??
    [
      data.official_signal,
      report.display_signal,
      tease,
      context,
      data.latest_hint,
      data.latest_alert,
    ]
      .map(sourcePost)
      .find((item) => item !== null);
  const last = time(data.last_reset_at);
  return {
    combined,
    watch,
    updated: time(data.updated_at),
    last: last <= now ? last : null,
    chance24,
    chance7d,
    chance48: percentage(probabilities?.rounded_48h),
    peak: historicalPeak(report.time_window, now),
    reference,
    estimate,
  };
}

export function comparablePools(pools: readonly LimitPool[]) {
  return pools
    .map((pool) => ({
      ...pool,
      windows: displayLimitWindows(pool).filter((window) => window.members.length > 0),
    }))
    .filter((pool) => pool.windows.length > 0);
}

export function comparisonRange(now: number, rangeDays: number) {
  const horizonMs = Math.min(rangeDays, 7) * DAY;
  return {
    from: now - rangeDays * DAY,
    to: now + horizonMs,
    horizonMs,
    historyDays: Math.min(90, Math.max(14, rangeDays + 1)),
  };
}

export function extraWeeklyReset(pool: LimitPoolWindow, candidate: ResetEstimate, now: number) {
  if (!candidate || candidate.at <= now || pool.kind !== "weekly") return null;
  if (pool.members[0]?.account.driver !== "codex") return null;
  return pool.resets.some(({ at }) => at > now && at <= candidate.at) ? null : candidate;
}

function accountExpiries(account: LimitAccount, now: number) {
  const credits = account.limits.resetCredits;
  if (!credits?.availableCount) return [];
  const dates = [time(credits.nextExpiresAt)];
  for (const option of credits.options ?? []) {
    if (option.availableCount > 0) dates.push(time(option.expiresAt));
  }
  return dates.filter((at) => at > now);
}

/** A credit can expire unused. Keep these events separate from automatic refills. */
export function resetCreditExpiries(pool: LimitPoolWindow, now: number): number[] {
  const expiries = new Set(pool.members.flatMap(({ account }) => accountExpiries(account, now)));
  return [...expiries].sort((a, b) => a - b);
}

/** Show the pace if the user redeems each expiring credit. Other accounts keep their own schedule. */
export function resetPace(
  pool: LimitPoolWindow,
  now: number,
  to: number,
  at: number,
  credit: boolean,
) {
  return sumQuotaSeries(
    pool.members.map(({ account, window }) => {
      const duration = quotaGraphRange({ kind: pool.kind, windows: [window], now }).horizonMs;
      const scheduled = time(window.resetsAt);
      const reset = !credit || accountExpiries(account, now).includes(at) ? at : null;
      let next = scheduled > now ? scheduled : reset;
      const points = [{ atMs: now, usedPercent: window.usedPercent }];
      if (next === null) return [...points, { atMs: to, usedPercent: window.usedPercent }];
      for (let step = 0; step < 256; step++) {
        if (reset !== null && points.at(-1)!.atMs < reset) next = Math.min(next, reset);
        points.push({ atMs: next, usedPercent: 100 }, { atMs: next, usedPercent: 0 });
        if (next >= to) break;
        next += duration;
      }
      return points;
    }),
  );
}
