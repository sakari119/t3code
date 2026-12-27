import { describe, expect, it } from "vite-plus/test";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import {
  codexResetDetails,
  defaultUpdates,
  readResetHistory,
  recordResets,
  resetHistoryItems,
  resetNoticeList,
  needsResetSamples,
} from "./quotaResets.ts";

const issued = "2026-12-27T01:21:52Z";
const at = Date.parse(issued);
const reported = "2026-12-27T23:30:00Z";
const reset = Date.parse(reported);
const due = Date.parse("2026-12-28T00:00:00Z");
const url = "https://x.com/team/status/1234";
const signal = {
  at: issued,
  url,
  summary: "Codex reset tomorrow by 4pm PST.",
  score: { value: 83 },
};
const first = codexResetDetails(
  { updated_at: issued, context: { primary_post: signal } },
  at,
  defaultUpdates,
  true,
);
const saved = recordResets([], first, [], at);
const after = codexResetDetails(
  { updated_at: reported, last_reset_at: reported },
  reset,
  defaultUpdates,
  true,
);

describe("reset post history", () => {
  it("uses a context post even without a separate alert and keeps it across restarts", () => {
    expect(first?.watch?.score).toBe(83);
    expect(saved).toEqual([
      { posted: at, url, text: signal.summary, deadline: due, score: 83, reported: null },
    ]);
    expect(readResetHistory(JSON.stringify(saved))).toEqual(saved);
    expect(recordResets(saved, first, [], at)).toBe(saved);
    expect(readResetHistory("bad json")).toEqual([]);
  });
  it("keeps the first estimate and matches a later global reset only once", () => {
    const revised = codexResetDetails(
      {
        updated_at: issued,
        official_signal: { ...signal, summary: "Codex reset tomorrow by 5pm PST." },
      },
      at,
      defaultUpdates,
      true,
    );
    expect(recordResets(saved, revised, [], at)[0]?.deadline).toBe(due);
    const result = recordResets(saved, after, [], reset);
    expect(result[0]).toMatchObject({ reported: reset, deadline: due });
    expect(recordResets(result, after && { ...after, last: due }, [], due)).toBe(result);
    for (const last of [at - 1, due + 86400001]) {
      expect(recordResets(saved, after && { ...after, last }, [], last)).toBe(saved);
    }
    expect(
      resetHistoryItems(result, { estimate: "ETA", reported: "Reported", observed: "Observed" })[0]
        ?.text,
    ).toContain(signal.summary);
  });
  it("shows one recent notice and keeps older confirmations in history", () => {
    const history = recordResets(saved, after, [], reset);
    const input = {
      history,
      settings: defaultUpdates,
      forecast: after,
      now: reset,
      expanded: false,
      claude: false,
      info: "",
      labels: { estimate: "ETA", reported: "Reported", observed: "Observed" },
    };
    expect(needsResetSamples(saved, after, reset)).toBe(true);
    expect(resetNoticeList(input).items).toHaveLength(1);
    expect(resetNoticeList({ ...input, history: saved, forecast: first }).items).toHaveLength(0);
    const later = { ...input, now: reset + 86400000 };
    expect(resetNoticeList(later)).toMatchObject({ items: [], historyCount: 1 });
    expect(resetNoticeList({ ...later, expanded: true }).items[0]?.url).toBe(url);
  });
  it("removes corrections and ignores banked credits", () => {
    const corrected = codexResetDetails(
      { updated_at: issued, latest_alert: { url, corrected: true }, official_signal: signal },
      at,
      defaultUpdates,
      true,
    );
    expect(recordResets(saved, corrected, [], at)).toEqual([]);
    const credit = codexResetDetails(
      {
        updated_at: issued,
        reset_outlook: { display_signal: { ...signal, reset_type: "banked" } },
      },
      at,
      defaultUpdates,
      true,
    );
    expect(recordResets([], credit, [], at)).toEqual([]);
    const banked = codexResetDetails(
      {
        updated_at: issued,
        latest_alert: {
          kind: "watch",
          state: "active",
          url,
          source_at: issued,
          summary: signal.summary,
          score: 83,
        },
        reset_outlook: { display_signal: { ...signal, reset_type: "banked" } },
      },
      at,
      defaultUpdates,
      true,
    );
    expect(recordResets([], banked, [], at)).toEqual([]);
  });
  it("only records the interval for an early weekly refill with supporting samples", () => {
    const quarter = 900000;
    const sources = (previous: number) => [
      {
        host: "Laptop",
        history: {
          series: [
            {
              instanceId: ProviderInstanceId.make("codex"),
              driver: ProviderDriverKind.make("codex"),
              windowKind: "weekly" as const,
              windowId: "weekly",
              windowLabel: "Weekly",
              points: [
                [reset - quarter, 71, previous],
                [reset, 2, reset + 7 * 86400000],
              ] as const,
            },
          ],
        },
      },
    ];
    const matched = recordResets(saved, after, sources(reset + 86400000), reset + quarter);
    expect(matched[0]?.observed).toEqual({
      from: reset - quarter,
      to: reset + quarter,
      host: "Laptop",
    });
    expect(
      recordResets(saved, after, sources(reset), reset + quarter)[0]?.observed,
    ).toBeUndefined();
    expect(recordResets(matched, null, [], reset + quarter)).toBe(matched);
  });
});
