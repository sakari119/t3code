import { describe, expect, it } from "vite-plus/test";
import {
  codexResetDetails,
  defaultUpdates,
  activePromotion,
  claudePromotion,
  readUpdates,
  parseAccounts,
  providerNotices,
  updateOptions,
  postDeadline,
} from "./quotaResets.ts";

const now = Date.parse("2026-12-25T20:32:00Z");
const deadline = Date.parse("2026-12-25T21:00:00Z");
const watch = {
  kind: "watch",
  state: "active",
  score: 93,
  summary: "The reset is due before 1 PM Pacific time.",
  source_at: "2026-12-25T19:39:35Z",
  url: "https://x.com/thsottiaux/status/2136547424890200433",
  window: { target_kind: "deadline", target_at: "2026-12-25T21:00:00Z" },
};
const report = {
  updated_at: "2026-12-25T20:32:00Z",
  latest_alert: watch,
  reset_outlook: {
    scope: "global_or_new_banked",
    probabilities: { rounded_24h: 15, rounded_48h: 27 },
  },
};

describe("Codex reset alerts", () => {
  it("keeps the deadline score separate from the rolling probabilities", () => {
    expect(codexResetDetails(report, now)).toMatchObject({
      watch: { at: deadline, score: 93, expired: false, reference: { quote: watch.summary } },
      estimate: { at: deadline },
      chance24: 15,
      chance7d: null,
    });
  });

  it("keeps the alert for a day without forecasting a past reset", () => {
    expect(codexResetDetails(report, deadline)).toMatchObject({
      watch: { expired: true },
      estimate: null,
    });
    const expired = { ...report, latest_alert: { ...watch, state: "expired" } };
    expect(codexResetDetails(expired, deadline + 1)?.watch?.score).toBe(93);
    const tomorrow = deadline + 86400000;
    expect(
      codexResetDetails({ ...expired, updated_at: "2026-12-26T21:00:00Z" }, tomorrow),
    ).toBeNull();
  });

  it("hides withdrawn alerts and alerts that a real reset supersedes", () => {
    expect(
      codexResetDetails({ ...report, latest_alert: { ...watch, corrected: true } }, now),
    ).toBeNull();
    expect(codexResetDetails({ ...report, last_reset_at: report.updated_at }, now)).toBeNull();
  });

  it("requires both strict thresholds without a deadline", () => {
    const forecast = (day: number, week?: number) =>
      codexResetDetails(
        {
          updated_at: report.updated_at,
          last_reset_at: "2026-12-24T20:32:00Z",
          cadence: { recent_median_days: 2 },
          probabilities: { rounded_24h: day, rounded_48h: 98, rounded_7d: week },
        },
        now,
      );
    expect(forecast(93)).toBeNull();
    expect(forecast(90, 81)).toBeNull();
    expect(forecast(91, 80)).toBeNull();
    expect(forecast(91, 81)?.estimate?.at).toBe(now + 86400000);
  });
});

describe("configurable forecasts", () => {
  it("reads the deadline of a Pacific post written on the previous UTC date", () => {
    const source_at = "2026-12-27T01:21:52Z";
    const updated_at = "2026-12-27T04:00:00Z";
    const input = {
      updated_at,
      latest_alert: {
        ...watch,
        score: 83,
        window: null,
        summary: "Tomorrow we reset. Done by 4pm PST.",
        source_at,
      },
    };
    const current = Date.parse(updated_at);
    expect(codexResetDetails(input, current)?.watch).toMatchObject({
      at: Date.parse("2026-12-28T00:00:00Z"),
      score: 83,
    });
    expect(codexResetDetails(input, current, { ...defaultUpdates, confidence: 84 })).toBeNull();
    expect(codexResetDetails({ ...input, last_reset_at: updated_at }, current)).toBeNull();
    expect(postDeadline("Maybe tomorrow by 4pm PST?", current)).toBeNaN();
    expect(postDeadline("Today by 4pm PT", Date.parse("2026-07-01T13:00:00Z"))).toEqual(
      Date.parse("2026-07-01T23:00:00Z"),
    );
  });
  it("makes missing week data opt-in and distinguishes scores", () => {
    const input = {
      updated_at: report.updated_at,
      probabilities: { rounded_24h: 53 },
      cadence: { recent_median_days: 2 },
      last_reset_at: "2026-12-24T20:32:00Z",
    };
    const options = { ...defaultUpdates, day: 52, requireWeek: false };
    expect(codexResetDetails(input, now, options)?.score).toBe(53);
    expect(codexResetDetails(input, now, { ...options, requireWeek: true })).toBeNull();
    expect(codexResetDetails(input, now, { ...options, day: 53 })).toBeNull();
    expect(codexResetDetails(input, now, defaultUpdates, true)?.chance24).toBe(53);
    expect(readUpdates(JSON.stringify(options))).toEqual(options);
    expect(readUpdates("broken")).toEqual(defaultUpdates);
    expect(parseAccounts("@Name, name other")).toEqual(["name", "other"]);
    expect(parseAccounts("foo OR from:bar")).toBeNull();
  });
  it("uses only fresh model signals with source context and honors corrections", () => {
    const settings = {
      ...defaultUpdates,
      analyze: true,
      digest: {
        at: now,
        lastReset: null,
        issues: [],
        posts: [
          {
            author: "source",
            text: "Today.",
            at: now - 1000,
            url: watch.url,
            parent: "Codex reset",
          },
        ],
        prediction: { at: deadline, index: 0, score: 85 },
      },
    };
    expect(codexResetDetails(null, now, settings)?.watch).toMatchObject({
      model: true,
      score: 85,
      reference: { quote: "Codex reset\nToday." },
    });
    expect(codexResetDetails(report, now, settings)?.watch?.score).toBe(93);
    expect(
      codexResetDetails({ ...report, latest_alert: { ...watch, corrected: true } }, now, settings),
    ).toBeNull();
    expect(codexResetDetails(null, now, { ...settings, analyze: false })).toBeNull();
    expect(codexResetDetails(null, now, { ...settings, confidence: 86 })).toBeNull();
    expect(
      codexResetDetails(null, now, {
        ...settings,
        digest: { ...settings.digest, at: now - 86400000 },
      }),
    ).toBeNull();
  });
  it("stacks notices, keeps the reply on its alert and clears scans for changed sources", () => {
    const settings = {
      ...defaultUpdates,
      digest: {
        at: now,
        lastReset: null,
        issues: [],
        posts: [
          {
            author: "source",
            url: watch.url,
            text: "By 1pm",
            parent: "Reset today",
            at: now - 1000,
          },
          {
            author: "OpenAI",
            url: "https://openai.com/index/news",
            text: "Double limits",
            at: now - 2000,
          },
        ],
      },
    };
    expect(
      providerNotices(settings, now, true, "Eligible", watch.url).map((item) => item.url),
    ).toEqual([claudePromotion.url, "https://openai.com/index/news"]);
    expect(codexResetDetails(report, now, settings)?.watch?.reference?.quote).toBe(
      "Reset today\n\nBy 1pm",
    );
    expect(updateOptions(settings, { ...settings, accounts: "new" })).not.toHaveProperty("digest");
  });
  it("expires the Claude notice automatically", () => {
    expect(activePromotion(false, now)).toBe(false);
    expect(activePromotion(true, now)).toBe(true);
    expect(activePromotion(true, claudePromotion.until)).toBe(false);
  });
});
