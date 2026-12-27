import { describe, expect, it } from "vite-plus/test";
import { anthropicPosts, openAiPosts, xPosts, xSearch } from "./providerPosts.ts";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { observedReset, parseAnalysis } from "./ProviderUpdates.ts";

const now = Date.parse("2026-12-27T02:00:00Z");
const tweet = {
  author_id: "1",
  id: "123",
  text: "Tomorrow at 4pm PST.",
  created_at: "2026-12-27T01:00:00Z",
  referenced_tweets: [{ type: "replied_to", id: "122" }],
};
const response = {
  meta: { result_count: 3 },
  data: [
    tweet,
    { ...tweet, author_id: "2" },
    { ...tweet, text: "Movie time", referenced_tweets: [] },
  ],
  includes: {
    users: [
      { id: "1", username: "ReleaseTeam" },
      { id: "2", username: "Other" },
    ],
    tweets: [{ id: "122", author_id: "1", text: "Codex reset is coming." }],
  },
};
const posts = xPosts(response, ["releaseteam"], now);
const digest = { at: now, posts, issues: [], lastReset: null };
const analysis = {
  headlines: ["Codex refill"],
  index: 0,
  deadline: "2026-12-28T00:00:00Z",
  confidence: 89,
};

describe("provider updates", () => {
  it("uses only recent drops with a new weekly reset time", () => {
    const series = {
      driver: ProviderDriverKind.make("codex"),
      instanceId: ProviderInstanceId.make("codex"),
      windowLabel: "Weekly",
      windowKind: "weekly" as const,
      windowId: "weekly",
      points: [
        [now - 900000, 72, now],
        [now, 2, now + 604800000],
      ] as const,
    };
    expect(observedReset({ series: [series] })).toBe(now);
    expect(
      observedReset({
        series: [
          {
            ...series,
            points: [
              [now - 900000, 72, now],
              [now, 2, now],
            ],
          },
        ],
      }),
    ).toBeNull();
    expect(
      observedReset({
        series: [
          {
            ...series,
            points: [
              [now - 8000000, 72, now],
              [now, 2, now + 604800000],
            ],
          },
        ],
      }),
    ).toBeNull();
    expect(parseAnalysis(JSON.stringify(analysis), digest, now)).not.toHaveProperty("prediction");
  });
  it("retains the parent with an authorized reply and omits unrelated posts", () => {
    expect(posts).toHaveLength(1);
    expect(posts[0]?.parent).toContain("Codex reset");
    expect(posts[0]?.url).toBe("https://x.com/ReleaseTeam/status/123");
    expect(new URL(xSearch(["a", "b"])).searchParams.get("query")).toBe(
      "(from:a OR from:b) -is:retweet",
    );
    expect(() => xPosts({ errors: [{}] }, ["a"], now)).toThrow();
  });
  it("keeps source attribution and rejects unsupported model deadlines", () => {
    const read = (input: unknown, source = digest) => parseAnalysis(JSON.stringify(input), source);
    expect(read(analysis)).toMatchObject({
      posts: [{ headline: "Codex refill", url: posts[0]?.url }],
      prediction: { score: 89, at: Date.parse(analysis.deadline) },
    });
    for (const change of [
      { index: 1 },
      { confidence: 110 },
      { deadline: "2026-12-26T00:00:00Z" },
      { deadline: "2027-02-02T00:00:00Z" },
    ]) {
      expect(read({ ...analysis, ...change })).not.toHaveProperty("prediction");
    }
    expect(
      parseAnalysis(JSON.stringify(analysis), { ...digest, lastReset: now }),
    ).not.toHaveProperty("prediction");
    expect(
      parseAnalysis(JSON.stringify(analysis), {
        ...digest,
        posts: posts.map((p) => ({ ...p, text: "When will Codex reset?" })),
      }),
    ).not.toHaveProperty("prediction");
  });
  it("extracts relevant blog items from the provider domains only", () => {
    const xml =
      "<item><title><![CDATA[Codex usage limits]]></title><link>https://openai.com/index/update</link><pubDate>Sat, 26 Dec 2026 00:00:00 GMT</pubDate></item>";
    expect(openAiPosts(xml, now)).toHaveLength(1);
    expect(openAiPosts(xml.replace("openai.com", "other.com"), now)).toEqual([]);
    expect(
      anthropicPosts(
        '<a href="/news/holiday"><h3>Double usage</h3></a><a href="/news/holiday">Holiday terms</a><a href="/news/other">Other</a>',
      ),
    ).toMatchObject([{ text: "Double usage Holiday terms" }]);
  });
});
