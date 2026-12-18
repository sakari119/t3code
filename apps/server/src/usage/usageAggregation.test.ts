import { describe, expect, it } from "@effect/vitest";

import {
  preAggregateFileRecords,
  resolveModelAliases,
  UsageAggregator,
} from "./usageAggregation.ts";
import {
  NodeId,
  ProjectId,
  ThreadId,
  type UsageBucket,
  type UsageSubject,
} from "@t3tools/contracts";
import { makeUsageOwnership } from "./usageOwnership.ts";
import type { RateTable } from "./usagePricing.ts";
import type { UsageRecord } from "@t3tools/provider-core/server/usage";

const rates: RateTable = new Map([
  [
    "claude-fable-5",
    {
      inputCostPerToken: 1e-5,
      outputCostPerToken: 5e-5,
      cacheReadCostPerToken: 1e-6,
      cacheCreationCostPerToken: 1.25e-5,
      cacheCreation1hCostPerToken: 2e-5,
      fast: {
        inputCostPerToken: 2e-5,
        outputCostPerToken: 1e-4,
        cacheReadCostPerToken: 2e-6,
        cacheCreationCostPerToken: 2.5e-5,
        cacheCreation1hCostPerToken: 4e-5,
      },
      ultrafast: null,
      contextTiers: [],
    },
  ],
]);

function record(overrides: Partial<UsageRecord> = {}): UsageRecord {
  return {
    provider: "claude",
    timestampMs: Date.parse("2026-08-07T04:05:13.944Z"),
    model: "claude-fable-5",
    sessionId: "session-a",
    totals: {
      uncachedInputTokens: 100,
      cachedInputTokens: 1000,
      cacheCreationTokens: 10,
      outputTokens: 50,
      reasoningTokens: 0,
    },
    reportedCostUsd: null,
    speed: "standard",
    dedupeKey: null,
    ...overrides,
  };
}

function aggregate(
  records: readonly UsageRecord[],
  timeZone = "UTC",
  resolution: "day" | "hour" = "day",
) {
  const hourlyBounds =
    resolution === "hour"
      ? {
          sinceTimeMs: Date.parse("2026-08-06T04:37:00.000Z"),
          untilTimeMs: Date.parse("2026-08-07T04:37:00.000Z"),
        }
      : {};
  const aggregator = new UsageAggregator({
    timeZone,
    sinceDay: "2026-08-01",
    untilDay: "2026-08-31",
    resolution,
    ...hourlyBounds,
    rates,
  });
  for (const item of records) aggregator.add(item);
  return aggregator.finish();
}

describe("session usage ownership", () => {
  const parent: UsageSubject = {
    kind: "thread",
    id: ThreadId.make("parent"),
    projectId: ProjectId.make("one"),
    title: "Parent",
  };
  const child: UsageSubject = {
    kind: "thread",
    id: ThreadId.make("child"),
    projectId: ProjectId.make("two"),
    title: "Child",
  };
  const native: UsageSubject = {
    kind: "subagent",
    id: NodeId.make("native"),
    threadId: parent.id,
    projectId: parent.projectId,
    title: "Native",
  };
  const options = { timeZone: "UTC", sinceDay: "2026-08-01", untilDay: "2026-08-31", rates };

  it("partitions native agents and keeps canonical deduplication and pricing", () => {
    const global = new UsageAggregator(options);
    const grouped = new UsageAggregator({ ...options, groupBySession: true });
    const inputs = [
      { item: record({ dedupeKey: "main" }), path: "/sessions/parent.jsonl" },
      {
        item: record({ dedupeKey: "agent" }),
        path: "/sessions/parent/subagents/agent-worker.jsonl",
      },
      {
        item: record({
          dedupeKey: "agent",
          totals: { ...record().totals, outputTokens: 90, reasoningTokens: 40 },
        }),
        path: "/sessions/fork/subagents/agent-worker.jsonl",
      },
      {
        item: record({ sessionId: "child-session", reportedCostUsd: 2 }),
        path: "/sessions/child.jsonl",
      },
    ];
    for (const { item, path } of inputs) {
      global.add(item, "/sessions", path);
      grouped.add(item, "/sessions", path);
    }
    const expected = global.finish();
    const actual = grouped.finish();
    expect(actual.duplicatesDropped).toBe(expected.duplicatesDropped);
    const sum = (buckets: readonly UsageBucket[]) =>
      buckets.reduce(
        (total, bucket) => ({
          cost: total.cost + bucket.costUsd,
          output: total.output + bucket.totals.outputTokens,
          records: total.records + bucket.records,
        }),
        { cost: 0, output: 0, records: 0 },
      );
    expect(sum(actual.buckets)).toEqual(sum(expected.buckets));
    expect(
      actual.buckets.reduce((total, bucket) => total + (bucket.providerReportedCostUsd ?? 0), 0),
    ).toBe(2);
    expect(actual.buckets).toHaveLength(3);
    const ownership = makeUsageOwnership([
      { provider: "claude", nativeId: "session-a", subject: parent },
      {
        provider: "claude",
        nativeId: "worker",
        nativeSubagent: true,
        parentSessionIds: ["session-a"],
        subject: native,
      },
      { provider: "claude", nativeId: "child-session", subject: child },
    ]);
    expect(actual.buckets.map(ownership.resolve)).toEqual([
      { kind: "assigned", subjectKey: "thread:parent" },
      { kind: "assigned", subjectKey: "subagent:native" },
      { kind: "assigned", subjectKey: "thread:child" },
    ]);
  });

  it("leaves ambiguous sessions and unknown native agents unassigned", () => {
    const grouped = new UsageAggregator({ ...options, groupBySession: true });
    grouped.add(record(), "/sessions", "C:\\sessions\\parent\\subagents\\agent-unknown.jsonl");
    grouped.add(record(), "/sessions", "/sessions/parent.jsonl");
    const ownership = makeUsageOwnership([
      { provider: "claude", nativeId: "session-a", subject: parent },
      { provider: "claude", nativeId: "session-a", subject: child },
    ]);
    expect(grouped.finish().buckets.map(ownership.resolve)).toEqual([
      { kind: "unassigned", reason: "noMatch" },
      { kind: "unassigned", reason: "ambiguous" },
    ]);
  });
});

describe("UsageAggregator", () => {
  it("keeps model and historical effort switches in separate detailed buckets", () => {
    const records = [
      record({ reasoningEffort: "high" }),
      record({
        model: "claude-opus-5-5",
        reasoningEffort: "low",
        timestampMs: Date.parse("2026-08-07T05:05:13Z"),
      }),
    ];
    const rollup = preAggregateFileRecords(records, { timeZone: "UTC", rates });
    const aggregator = new UsageAggregator({
      timeZone: "UTC",
      sinceDay: "2026-08-01",
      untilDay: "2026-08-31",
      rates,
    });
    rollup.buckets.forEach((bucket) => aggregator.addPreAggregated(bucket));

    expect(rollup.buckets.map((bucket) => bucket.reasoningEffort).sort()).toEqual(["high", "low"]);
    expect(
      aggregator
        .finish()
        .buckets.map((bucket) => bucket.reasoningEffort)
        .sort(),
    ).toEqual(["high", "low"]);
  });

  it("splits a bucket's cost by category and speed", () => {
    const [bucket] = aggregate([record(), record({ speed: "fast" })]).buckets;

    expect(bucket).toMatchObject({
      costUsd: expect.closeTo(0.016875),
      categoryCostUsd: {
        input: expect.closeTo(0.003),
        cacheRead: expect.closeTo(0.003),
        cacheWrite: expect.closeTo(0.000375),
        output: expect.closeTo(0.0075),
      },
      fastCostUsd: expect.closeTo(0.01125),
      speedPremiumUsd: expect.closeTo(0.005625),
    });
    expect(bucket).not.toHaveProperty("ultrafastCostUsd");
  });

  it("merges partial copies of a key by channel maximum in the first copy's bucket", () => {
    const zeroTotals = {
      uncachedInputTokens: 0,
      cachedInputTokens: 0,
      cacheCreationTokens: 0,
      outputTokens: 0,
      reasoningTokens: 0,
    };
    const partial = record({
      dedupeKey: "msg_1:",
      speed: "fast",
      reportedCostUsd: 1,
      totals: { ...record().totals, cachedInputTokens: 1200, outputTokens: 3, reasoningTokens: 5 },
    });
    const complete = record({
      dedupeKey: "msg_1:",
      model: "claude-fable-5[1m]",
      timestampMs: Date.parse("2026-08-08T12:00:00Z"),
      sessionId: "session-fork",
      reportedCostUsd: 2,
      totals: {
        uncachedInputTokens: 2,
        cachedInputTokens: 1000,
        cacheCreationTokens: 40,
        outputTokens: 264,
        reasoningTokens: 135,
      },
    });
    const zero = { ...partial, totals: zeroTotals, reportedCostUsd: null };
    const merged = {
      reportedCostUsd: 2,
      totals: { ...complete.totals, uncachedInputTokens: 100, cachedInputTokens: 1200 },
    };

    for (const copies of [
      [zero, partial, complete, complete],
      [complete, partial, zero, zero],
    ]) {
      const aggregator = new UsageAggregator({
        timeZone: "UTC",
        sinceDay: "2026-08-01",
        untilDay: "2026-08-31",
        rates,
      });
      copies.forEach((copy, index) => aggregator.add(copy, `${index}.jsonl`));
      const result = aggregator.finish();
      const expected = aggregate([{ ...copies[0]!, ...merged }]).buckets[0];

      expect(result.duplicatesDropped).toBe(3);
      expect(result.buckets).toEqual([{ ...expected, sourcePath: "0.jsonl" }]);
    }
  });

  it("buckets by the day in the requested time zone", () => {
    const utc = aggregate([record()], "UTC");
    const losAngeles = aggregate([record()], "America/Los_Angeles");

    expect(utc.buckets[0]?.day).toBe("2026-08-07");
    expect(losAngeles.buckets[0]?.day).toBe("2026-08-06");
  });

  it("splits an hourly request into fixed buckets anchored to its exact start", () => {
    const result = aggregate(
      [
        record({ timestampMs: Date.parse("2026-08-07T02:40:13.944Z") }),
        record({ timestampMs: Date.parse("2026-08-07T03:40:13.944Z") }),
      ],
      "America/Los_Angeles",
      "hour",
    );

    expect(result.buckets.map((bucket) => [bucket.day, bucket.hourStart])).toEqual([
      ["2026-08-06", "2026-08-07T02:37:00.000Z"],
      ["2026-08-06", "2026-08-07T03:37:00.000Z"],
    ]);
  });

  it("keeps exact reset boundaries while grouping a weekly span by day", () => {
    const sinceTimeMs = Date.parse("2026-08-01T12:30:00Z");
    const untilTimeMs = Date.parse("2026-08-08T12:30:00Z");
    const aggregator = new UsageAggregator({
      timeZone: "UTC",
      sinceDay: "2026-08-01",
      untilDay: "2026-08-08",
      resolution: "day",
      sinceTimeMs,
      untilTimeMs,
      rates,
    });
    for (const timestampMs of [sinceTimeMs - 1, sinceTimeMs, untilTimeMs - 1, untilTimeMs])
      aggregator.add(record({ timestampMs }));
    const result = aggregator.finish();
    expect(result.buckets.reduce((sum, bucket) => sum + bucket.records, 0)).toBe(2);
    expect(result.buckets.map((bucket) => bucket.hourStart)).toEqual([undefined, undefined]);
  });

  it("counts tokens but not cost for a model with no rate", () => {
    const result = aggregate([record({ model: "kimi-k3" })]);

    expect(result.buckets[0]?.costUsd).toBe(0);
    expect(result.buckets[0]?.costSource).toBe("unpriced");
    expect(result.buckets[0]?.unpricedRecords).toBe(1);
    expect(result.buckets[0]?.totals.outputTokens).toBe(50);
  });

  it("folds a mapped model into its target and prices it there", () => {
    const aggregator = new UsageAggregator({
      timeZone: "UTC",
      sinceDay: "2026-08-01",
      untilDay: "2026-08-31",
      rates,
      modelAliases: resolveModelAliases({ "example-preview": "claude-fable-5" }),
      rateModel: () => "claude-fable",
    });
    aggregator.add(record());
    aggregator.add(record({ model: "example-preview", rateModel: "example-preview-high" }));
    const result = aggregator.finish();

    expect(result.buckets).toHaveLength(1);
    expect(result.buckets[0]?.model).toBe("claude-fable-5");
    expect(result.buckets[0]?.records).toBe(2);
    expect(result.buckets[0]?.costUsd).toBeCloseTo(0.00925, 9);
    expect(result.buckets[0]?.unpricedRecords).toBe(0);
  });

  it("keeps sessions when a file switches model and then returns", () => {
    const rows = [
      record(),
      record({ sessionId: "s2" }),
      record({ model: "other" }),
      record({ sessionId: "s3" }),
    ];
    const { buckets } = preAggregateFileRecords(rows, { rates, timeZone: "UTC" });
    expect(buckets.map((b) => [b.model, b.records, b.sessionIds])).toEqual([
      ["claude-fable-5", 3, ["session-a", "s2", "s3"]],
      ["other", 1, ["session-a"]],
    ]);
  });
});
