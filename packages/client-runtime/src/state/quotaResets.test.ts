import { describe, expect, it } from "vite-plus/test";
import { codexResetDetails } from "./quotaResets.ts";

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
