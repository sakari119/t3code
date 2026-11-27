import { describe, expect, it } from "vite-plus/test";

import { parseLimitLogLine } from "./usageLimitLogBackfill.ts";

const claudeLine = `[2026-11-27T12:15:12.396Z] NTIVE: ${JSON.stringify({
  provider: "claudeAgent",
  protocol: "claude-agent-sdk.query",
  kind: "protocol",
  providerSessionId: "provider-session:provider-instance:claudeAgent:thread:abc:def",
  event: {
    direction: "incoming",
    stage: "decoded",
    payload: {
      type: "rate_limit_event",
      rate_limit_info: {
        status: "allowed",
        resetsAt: 1795856400,
        rateLimitType: "seven_day",
        unifiedWindows: {
          seven_day: { utilization: 0.54, resetsAt: 1795856400, status: "allowed" },
          five_hour: { utilization: 0.1, resetsAt: 1795790000, status: "allowed" },
        },
      },
    },
  },
})}`;

const codexLine = `[2026-11-16T03:17:43.085Z] NTIVE: ${JSON.stringify({
  provider: "codex",
  protocol: "codex.app-server",
  kind: "protocol",
  providerSessionId: "provider-session:provider-instance:codex:shared",
  event: {
    direction: "incoming",
    stage: "decoded",
    payload: {
      method: "account/rateLimits/updated",
      params: {
        rateLimits: {
          limitId: "codex",
          primary: { usedPercent: 49, windowDurationMins: 10080, resetsAt: 1794989584 },
          secondary: null,
          planType: "prolite",
        },
      },
    },
  },
})}`;

describe("parseLimitLogLine", () => {
  it("reads every Claude unified window and scales utilization to percent", () => {
    const samples = parseLimitLogLine(claudeLine);
    expect(samples.map((sample) => [sample.window.id, sample.window.usedPercent])).toEqual([
      ["seven_day", 54],
      ["five_hour", 10],
    ]);
    expect(samples[0]).toMatchObject({
      instanceId: "claudeAgent",
      driver: "claudeAgent",
      observedAtMs: Date.parse("2026-11-27T12:15:12.396Z"),
      window: { kind: "weekly", resetsAt: "2026-11-28T09:00:00.000Z" },
    });
  });

  it("reads Codex windows with their reported duration", () => {
    const samples = parseLimitLogLine(codexLine);
    expect(samples).toHaveLength(1);
    expect(samples[0]).toMatchObject({
      instanceId: "codex",
      driver: "codex",
      window: { id: "primary", kind: "weekly", usedPercent: 49, windowDurationMins: 10080 },
    });
  });

  it("skips unrelated and malformed lines", () => {
    expect(parseLimitLogLine("[2026-11-27T12:15:12.396Z] CANON: {}")).toEqual([]);
    expect(parseLimitLogLine("[bad] NTIVE: rate_limit_event {")).toEqual([]);
    expect(
      parseLimitLogLine(
        `[2026-11-27T12:15:12.396Z] NTIVE: {"provider":"claudeAgent","event":{"payload":{"type":"user","text":"rate_limit_event"}}}`,
      ),
    ).toEqual([]);
  });
});
