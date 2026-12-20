import { isObject } from "effect/Predicate";

export const resetSource = "https://codex-reset.com/";
const DAY = 86_400_000;

function time(value: unknown) {
  return typeof value === "string" ? Date.parse(value) : NaN;
}

function post(value: unknown) {
  return typeof value === "string" &&
    /^https:\/\/(?:www\.)?(?:x|twitter)\.com\/[a-zA-Z0-9_]+\/status\/\d+$/.test(value)
    ? value
    : null;
}

export function codexResetEstimate(data: unknown, now: number) {
  if (!isObject(data)) return null;
  const updated = time(data.updated_at);
  if (!Number.isFinite(updated) || updated < now - 3600000 || updated > now + 300000) return null;
  const signal = data.official_signal;
  if (isObject(signal) && isObject(signal.window)) {
    const at = time(signal.window.end_at);
    const url = post(signal.url);
    if (
      at > now &&
      time(signal.at) <= now &&
      typeof signal.window.label === "string" &&
      signal.window.label.trim() &&
      !/timing unspecified/i.test(signal.window.label)
    ) {
      return { at, url };
    }
  }
  if (!isObject(data.cadence)) return null;
  const days = data.cadence.recent_median_days;
  const last = time(data.last_reset_at);
  if (!(last <= now) || typeof days !== "number" || !(days > 0 && days <= 7)) return null;
  const at = last + days * DAY;
  if (at <= now) return null;
  const alert = data.latest_alert;
  const url =
    isObject(alert) &&
    alert.kind === "reset" &&
    alert.state === "confirmed" &&
    (time(alert.observed_at) === last || time(alert.source_at) === last)
      ? post(alert.url)
      : null;
  return { at, url };
}
