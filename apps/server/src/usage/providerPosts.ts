import type { ProviderPost } from "@t3tools/contracts/usageLimitHistory";
import * as Predicate from "effect/Predicate";

const relevant =
  /\b(?:resets?|resetting|refills?|quotas?|(?:rate|usage|weekly|session|double[ds]?|higher|increased?|new|2x) limits?|limits? (?:increase|boost|reset)|(?:2x|double) usage|usage (?:credits?|boost|promotion)|outage|degraded|pricing|introducing (?:openai )?(?:claude|codex|gpt))\b/i;
const day = 86_400_000;

function clean(value: string) {
  return value
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<[^>]*>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#x27;|&#39;|&apos;/gi, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 600);
}

export function openAiPosts(xml: string, now: number): ProviderPost[] {
  if (!xml.includes("<item>")) throw new Error("Missing news feed.");
  return xml
    .split("<item>")
    .slice(1, 101)
    .flatMap((item) => {
      const url = item.match(/<link>(https:\/\/openai\.com\/[^<]+)<\/link>/)?.[1];
      const at = Date.parse(item.match(/<pubDate>([^<]+)/)?.[1] ?? "");
      const text = clean(
        (item.match(/<title>(.*?)<\/title>/s)?.[1] ?? "") +
          " " +
          (item.match(/<description>(.*?)<\/description>/s)?.[1] ?? ""),
      );
      return url && at <= now && at > now - 30 * day && relevant.test(text)
        ? [{ author: "OpenAI", url, at, text }]
        : [];
    })
    .slice(0, 3);
}

export function anthropicPosts(html: string): ProviderPost[] {
  const articles = new Map<string, Set<string>>();
  for (const [, path, body] of html.matchAll(/<a [^>]*href="(\/news\/[\w-]+)"[^>]*>(.*?)<\/a>/gs)) {
    if (!path || !body) continue;
    const parts = articles.get(path) ?? new Set<string>();
    parts.add(clean(body));
    articles.set(path, parts);
  }
  if (!articles.size) throw new Error("Missing news links.");
  return [...articles]
    .flatMap(([path, parts]) => {
      const text = [...parts].join(" ").trim().slice(0, 600);
      return relevant.test(text)
        ? [{ author: "Anthropic", url: "https://www.anthropic.com" + path, at: 0, text }]
        : [];
    })
    .slice(0, 3);
}

export function forecastPost(data: unknown, now: number) {
  const alert = Predicate.isObject(data) ? data.latest_alert : null;
  if (
    !Predicate.isObject(alert) ||
    alert.corrected === true ||
    alert.state !== "active" ||
    alert.kind !== "watch"
  )
    return [];
  const url = typeof alert.url === "string" ? alert.url : "";
  const author = url.match(/^https:\/\/x\.com\/(\w+)\/status\/\d+$/)?.[1];
  const at = Date.parse(String(alert.source_at));
  if (Predicate.isObject(data) && Date.parse(String(data.last_reset_at)) >= at) return [];
  if (!author || !(at <= now && at > now - 7 * day) || typeof alert.summary !== "string") return [];
  return [{ author, at, url, text: alert.summary.slice(0, 600) }];
}

function objects(value: unknown) {
  return Array.isArray(value) ? value.filter(Predicate.isObject) : [];
}

export function xPosts(data: unknown, accounts: readonly string[], now: number): ProviderPost[] {
  if (!Predicate.isObject(data) || !Predicate.isObject(data.meta))
    throw new Error("X did not return a complete result.");
  if (data.meta.result_count === 0) return [];
  if (!Predicate.isObject(data.includes) || !Array.isArray(data.includes.users))
    throw new Error("Missing X authors.");
  const users = new Map(objects(data.includes.users).map((u) => [u.id, String(u.username)]));
  const parents = new Map(objects(data.includes.tweets).map((t) => [t.id, t]));
  const names = new Set(accounts.map((a) => a.toLowerCase()));
  return objects(data.data)
    .flatMap((item) => {
      const author = users.get(item.author_id);
      const at = Date.parse(String(item.created_at));
      if (
        !author ||
        !names.has(author.toLowerCase()) ||
        !/^\d+$/.test(String(item.id)) ||
        !(at <= now && at > now - 7 * day) ||
        typeof item.text !== "string"
      )
        return [];
      const reply = objects(item.referenced_tweets).find(
        (t) => t.type === "replied_to" || t.type === "quoted",
      );
      const parent = reply ? parents.get(reply.id) : undefined;
      const context =
        typeof parent?.text === "string"
          ? "@" +
            (users.get(parent.author_id) ?? "?") +
            " · " +
            String(parent.created_at ?? "") +
            " · " +
            parent.text.slice(0, 500)
          : "";
      const text = item.text.slice(0, 600);
      if (!relevant.test(text + " " + context)) return [];
      return [
        {
          author,
          at,
          url: "https://x.com/" + author + "/status/" + String(item.id),
          text,
          ...(context ? { parent: context } : {}),
        },
      ];
    })
    .slice(0, 8);
}

export function xSearch(accounts: readonly string[]) {
  const url = new URL("https://api.x.com/2/tweets/search/recent");
  url.searchParams.set(
    "query",
    "(" + accounts.map((a) => "from:" + a).join(" OR ") + ") -is:retweet",
  );
  url.searchParams.set("tweet.fields", "created_at,author_id,referenced_tweets");
  url.searchParams.set(
    "expansions",
    "author_id,referenced_tweets.id,referenced_tweets.id.author_id",
  );
  url.searchParams.set("user.fields", "username");
  url.searchParams.set("max_results", "25");
  return url.href;
}
