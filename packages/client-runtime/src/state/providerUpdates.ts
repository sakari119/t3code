import type { LimitPresentations } from "@t3tools/shared/usageLimits";
import { ProviderUpdates } from "@t3tools/contracts/usageLimitHistory";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const threshold = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 }));
export const UpdateSettings = Schema.Struct({
  day: threshold,
  week: threshold,
  requireWeek: Schema.Boolean,
  confidence: threshold,
  accounts: Schema.String,
  analyze: Schema.Boolean,
  host: Schema.optional(Schema.String),
  digest: Schema.optional(ProviderUpdates),
});
export type UpdateSettings = typeof UpdateSettings.Type;
export const defaultUpdates: UpdateSettings = {
  day: 90,
  week: 80,
  requireWeek: true,
  confidence: 80,
  accounts: "",
  analyze: false,
};
const decode = Schema.decodeUnknownOption(Schema.fromJsonString(UpdateSettings));
export function readUpdates(raw?: string) {
  return raw ? Option.getOrElse(decode(raw), () => defaultUpdates) : defaultUpdates;
}

export function parseAccounts(input: string) {
  const names = [
    ...new Set(
      input
        .toLowerCase()
        .split(/[\s,]+/)
        .filter(Boolean)
        .map((value) => value.replace(/^@/, "")),
    ),
  ];
  return names.length <= 5 && names.every((name) => /^[a-z0-9_]{1,15}$/.test(name)) ? names : null;
}

export function currentDigest(settings: UpdateSettings, now: number) {
  const digest = settings.digest;
  return digest && digest.at <= now + 300000 && digest.at > now - 86400000 ? digest : undefined;
}

export function newsPosts(settings: UpdateSettings, now: number, alertUrl?: string) {
  return (
    currentDigest(settings, now)?.posts.filter(
      (post) =>
        post.url !== alertUrl &&
        /^https:\/\/(?:x\.com\/\w+\/status\/\d+$|openai\.com\/|www\.anthropic\.com\/news\/)/.test(
          post.url,
        ),
    ) ?? []
  );
}

export const claudePromotion = {
  from: Date.parse("2026-12-21T19:00:00Z"),
  until: Date.parse("2027-01-04T00:00:00Z"),
  url: "https://support.claude.com/en/articles/19096155-holiday-2026-usage-promotion",
};

export function activePromotion(claude: boolean, now: number) {
  return claude && now >= claudePromotion.from && now < claudePromotion.until;
}

// Interpret relative days at publication in the author's zone, even across midnight UTC.
export function postDeadline(text: string, issued: number) {
  if (
    !Number.isFinite(issued) ||
    /\b(?:cancel\w*|delayed|not|might|maybe|hopefully|instead|correction)\b|\?/i.test(text)
  )
    return NaN;
  const matches = [
    ...text.matchAll(
      /\b(?:by|before|at)\s+(\d{1,2})(?::([0-5]\d))?\s*(am|pm)\s*(PST|PDT|PT|Pacific(?: time)?|UTC)\b/gi,
    ),
  ];
  const days = text.match(/\b(?:today|tomorrow)\b/gi);
  const match = matches[0];
  if (
    !match ||
    matches.length !== 1 ||
    days?.length !== 1 ||
    !(Number(match[1]) >= 1 && Number(match[1]) <= 12)
  )
    return NaN;
  const zone = match[4]?.toUpperCase();
  const hour = 3600000;
  const clock =
    ((Number(match[1]) % 12) + (match[3]?.toLowerCase() === "pm" ? 12 : 0)) * hour +
    Number(match[2] ?? 0) * 60000;
  const day = 24 * hour;
  const offset = (at: number) => {
    if (zone === "UTC") return 0;
    if (zone === "PST") return 8;
    if (zone === "PDT") return 7;
    const local = new Intl.DateTimeFormat("en-US", {
      timeZone: "America/Los_Angeles",
      hour: "2-digit",
      hourCycle: "h23",
    }).format(at);
    return (Math.floor(at / hour) - Number(local) + 24) % 24;
  };
  const target =
    Math.floor((issued - offset(issued) * hour) / day) * day +
    (days[0]?.toLowerCase() === "tomorrow" ? day : 0) +
    clock;
  const at = target + offset(target + 8 * hour) * hour;
  return at > issued && at - offset(at) * hour === target ? at : NaN;
}

export function scanTarget(hosts: LimitPresentations, settings: UpdateSettings) {
  const entries = [...hosts];
  return (
    entries.find(([id]) => id === settings.host) ??
    entries.find(([, host]) => host.serverConfig) ??
    entries[0]
  );
}

export function updateOptions(settings: UpdateSettings, value: UpdateSettings) {
  if (
    value.accounts === settings.accounts &&
    value.analyze === settings.analyze &&
    value.host === settings.host
  )
    return value;
  const { digest: _, ...options } = value;
  return options;
}

export function localUpdateTime(at: number) {
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(at);
}

export function providerNotices(
  settings: UpdateSettings,
  now: number,
  claude: boolean,
  info: string,
  alertUrl?: string,
) {
  const posts = newsPosts(settings, now, alertUrl);
  const local = localUpdateTime;
  return [
    ...(activePromotion(claude, now)
      ? [
          {
            headline: "Claude · 2× · " + local(claudePromotion.until),
            url: claudePromotion.url,
            text: info + " " + local(claudePromotion.until),
          },
        ]
      : []),
    ...posts.map((p) => ({
      headline: p.author + " · " + (p.headline ?? p.text.match(/^[^.!?]+[.!?]?/)?.[0] ?? p.text),
      url: p.url,
      text: [p.at ? local(p.at) : null, p.parent, p.text].filter(Boolean).join("\n\n"),
    })),
  ];
}
