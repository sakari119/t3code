import * as Predicate from "effect/Predicate";

export function resetPostUrl(value: unknown) {
  return typeof value === "string" &&
    /^https:\/\/(?:www\.)?(?:x|twitter)\.com\/[a-zA-Z0-9_]+\/status\/\d+$/.test(value)
    ? value
    : null;
}

// The forecast repeats one signal in several places. A correction applies to every copy.
export function codexResetPost(data: unknown, now: number) {
  if (!Predicate.isObject(data)) return null;
  const last = Date.parse(String(data.last_reset_at));
  const latest = Predicate.isObject(data.latest_alert) ? data.latest_alert : null;
  const display = Predicate.isObject(data.reset_outlook) ? data.reset_outlook.display_signal : null;
  const primary = Predicate.isObject(data.context) ? data.context.primary_post : null;
  for (const item of [latest, data.official_signal, display, primary]) {
    if (!Predicate.isObject(item)) continue;
    const url = resetPostUrl(item.url);
    const author = url?.split("/")[3];
    const at = Date.parse(String(item.source_at ?? item.at));
    const text = item.quote || item.summary || item.text;
    if (
      !url ||
      !author ||
      typeof text !== "string" ||
      !text.trim() ||
      !(at <= now && at > now - 7 * 86400000) ||
      last >= at ||
      item.corrected === true ||
      item.kind === "reset" ||
      (item.state != null && item.state !== "active") ||
      (latest?.url === url && (latest.corrected === true || latest.state === "expired")) ||
      (item.reset_type != null && item.reset_type !== "global") ||
      (Predicate.isObject(display) &&
        display.url === url &&
        display.reset_type != null &&
        display.reset_type !== "global") ||
      (item.kind !== "watch" && item.kind !== "signal" && !/\b(?:reset|refill)s?\b/i.test(text))
    )
      continue;
    const value = Predicate.isObject(item.score) ? item.score.value : item.score;
    const score = typeof value === "number" && value >= 0 && value <= 100 ? value : null;
    return { author, at, url, text: text.trim().slice(0, 600), score };
  }
  return null;
}
