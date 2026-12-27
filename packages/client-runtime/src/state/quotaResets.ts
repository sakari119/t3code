// oxlint-disable effecttsgo/global-timers, effecttsgo/global-fetch -- React owns this request and cancels it when the graph closes.
import {
  displayLimitWindows,
  type LimitAccount,
  type LimitPool,
  type LimitPoolWindow,
} from "@t3tools/shared/usageLimits";
import { quotaGraphRange, sumQuotaSeries } from "@t3tools/shared/usageLimitHistory";
import { codexResetPost, resetPostUrl as post } from "@t3tools/shared/codexResetPost";
import * as Predicate from "effect/Predicate";

import {
  currentDigest,
  defaultUpdates,
  postDeadline,
  type UpdateSettings,
} from "./providerUpdates.ts";
export * from "./providerUpdates.ts";
export * from "./resetHistory.ts";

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
  settings: UpdateSettings,
) {
  const signal = data.official_signal;
  const latest = data.latest_alert;
  const withdrawn =
    Predicate.isObject(latest) &&
    latest.corrected === true &&
    Predicate.isObject(signal) &&
    latest.url === signal.url;
  if (
    !withdrawn &&
    Predicate.isObject(signal) &&
    time(signal.at) <= now &&
    !(time(data.last_reset_at) >= time(signal.at))
  ) {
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
  if (
    chance24 === null ||
    chance24 <= settings.day ||
    (settings.requireWeek && (chance7d === null || chance7d <= settings.week))
  )
    return null;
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
  return { at, url, cadence: true };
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
  const published = value.at ?? value.source_at;
  const at = typeof published === "number" ? published : time(published);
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
function resetWatch(data: Record<string, unknown>, now: number, settings: UpdateSettings) {
  const alert = data.latest_alert;
  const display = Predicate.isObject(data.reset_outlook) ? data.reset_outlook.display_signal : null;
  if (
    !Predicate.isObject(alert) ||
    alert.kind !== "watch" ||
    (alert.reset_type != null && alert.reset_type !== "global") ||
    (Predicate.isObject(display) &&
      display.url === alert.url &&
      display.reset_type != null &&
      display.reset_type !== "global") ||
    alert.corrected === true ||
    (alert.state !== "active" && alert.state !== "expired")
  )
    return null;
  const issued = typeof alert.source_at === "number" ? alert.source_at : time(alert.source_at);
  const explicit =
    Predicate.isObject(alert.window) && alert.window.target_kind === "deadline"
      ? time(alert.window.target_at ?? alert.window.end_at)
      : NaN;
  const at = Number.isFinite(explicit)
    ? explicit
    : alert.window == null && typeof alert.summary === "string"
      ? postDeadline(alert.summary, issued)
      : NaN;
  const score = percentage(alert.score);
  if (
    score === null ||
    (!Number.isFinite(explicit) && score < settings.confidence) ||
    !(issued <= now && issued < at && at > now - DAY) ||
    time(data.last_reset_at) >= issued
  )
    return null;
  if (alert.state === "expired" && at > now) return null;
  const reference = sourcePost(alert);
  const reply = currentDigest(settings, now)?.posts.find(
    (p) => p.url === reference?.url && p.parent,
  );
  return {
    at,
    score,
    expired: at <= now,
    reference:
      reference && reply ? { ...reference, quote: reply.parent + "\n\n" + reply.text } : reference,
    model: false,
  };
}

function modelWatch(data: Record<string, unknown>, now: number, settings: UpdateSettings) {
  const digest = currentDigest(settings, now);
  const prediction = digest?.prediction;
  if (
    !settings.analyze ||
    !digest ||
    !prediction ||
    prediction.at <= now ||
    prediction.score < settings.confidence
  )
    return null;
  const item = digest.posts[prediction.index];
  const latest = data.latest_alert;
  if (
    !item ||
    time(data.last_reset_at) >= item.at ||
    (digest.lastReset ?? 0) >= item.at ||
    (Predicate.isObject(latest) &&
      latest.url === item.url &&
      (latest.corrected === true || latest.state === "expired"))
  )
    return null;
  const reference = sourcePost({
    url: item.url,
    at: item.at,
    quote: item.text,
  });
  return reference
    ? {
        at: prediction.at,
        score: prediction.score,
        expired: false,
        reference: { ...reference, quote: [item.parent, item.text].filter(Boolean).join("\n") },
        model: true,
      }
    : null;
}

export function codexResetDetails(
  input: unknown,
  now: number,
  settings: UpdateSettings = defaultUpdates,
  includeStats = false,
) {
  const digest = currentDigest(settings, now);
  const data: Record<string, unknown> | null =
    freshForecast(input, now) ?? (digest?.prediction ? { updated_at: digest.at } : null);
  if (!data) return null;
  const outlook = Predicate.isObject(data.reset_outlook) ? data.reset_outlook : null;
  const combined =
    outlook?.scope === "global_or_new_banked" && Predicate.isObject(outlook.probabilities);
  const report = combined ? outlook : data;
  const probabilities = Predicate.isObject(report.probabilities) ? report.probabilities : null;
  const chance24 = percentage(probabilities?.rounded_24h ?? probabilities?.rounded_1d);
  const chance7d = percentage(probabilities?.rounded_7d ?? probabilities?.rounded_168h);
  const signal = codexResetPost(data, now);
  const alert = Predicate.isObject(data.latest_alert) ? data.latest_alert : null;
  const reported =
    resetWatch(data, now, settings) ??
    (signal && signal.url !== alert?.url
      ? resetWatch(
          {
            ...data,
            latest_alert: {
              kind: "watch",
              state: "active",
              url: signal.url,
              source_at: signal.at,
              summary: signal.text,
              score: signal.score,
            },
          },
          now,
          settings,
        )
      : null);
  const base = codexResetEstimate(data, now, chance24, chance7d, settings);
  const model = !base || "cadence" in base ? modelWatch(data, now, settings) : null;
  const watch = reported && !reported.expired ? reported : (model ?? reported);
  const estimate =
    watch && !watch.expired ? { at: watch.at, url: watch.reference?.url ?? null } : base;
  if (!estimate && !watch && !includeStats) return null;
  const score = watch && !watch.expired ? watch.score : base && "cadence" in base ? chance24 : null;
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
    signal,
    withdrawn: alert?.corrected === true ? post(alert.url) : null,
    score,
    watch,
    updated: typeof data.updated_at === "number" ? data.updated_at : time(data.updated_at),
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
