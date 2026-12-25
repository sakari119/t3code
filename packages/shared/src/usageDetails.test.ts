import { EnvironmentId, NodeId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { USAGE_CONTRACT_VERSION, type UsageDay } from "@t3tools/contracts/usage";
import type { UsageAttribution, UsageAttributedBucket } from "@t3tools/contracts/usageAttribution";
import { describe, expect, it } from "vite-plus/test";
import { buildUsageAttribution } from "./usageAttribution.ts";
import { buildUsageDetails } from "./usageDetails.ts";

function attribution(
  environmentId: string,
  records: readonly {
    readonly threadId: string;
    readonly projectId: string;
    readonly provider: UsageAttributedBucket["provider"];
    readonly model: string;
    readonly reasoningEffort?: string;
    readonly costUsd: number;
    readonly inputTokens: number;
    readonly outputTokens: number;
    readonly reasoningTokens: number;
    readonly categoryCostUsd?: UsageAttributedBucket["categoryCostUsd"];
  }[],
  links: UsageAttribution["links"] = [],
): UsageAttribution {
  return {
    contractVersion: USAGE_CONTRACT_VERSION,
    readAt: "2026-12-01T00:00:00.000Z",
    timeZone: "UTC",
    sinceDay: "2026-12-01" as UsageDay,
    untilDay: "2026-12-31" as UsageDay,
    buckets: records.map((record) => ({
      day: "2026-12-01" as UsageDay,
      provider: record.provider,
      model: record.model,
      ...(record.reasoningEffort === undefined ? {} : { reasoningEffort: record.reasoningEffort }),
      totals: {
        uncachedInputTokens: record.inputTokens,
        cachedInputTokens: 0,
        cacheCreationTokens: 0,
        outputTokens: record.outputTokens,
        reasoningTokens: record.reasoningTokens,
      },
      costUsd: record.costUsd,
      ...(record.categoryCostUsd === undefined ? {} : { categoryCostUsd: record.categoryCostUsd }),
      cacheSavingsUsd: 0,
      costSource: "modelPriced",
      records: 1,
      unpricedRecords: 0,
      sessions: 1,
      ownership: { kind: "assigned", subjectKey: `thread:${record.threadId}` },
    })),
    sources: [...new Set(records.map((record) => record.provider))].map((provider) => ({
      fingerprint: {
        hostId: environmentId,
        provider,
        resolvedHomePath: `/${environmentId}/${provider}`,
        volumeId: `volume-${environmentId}-${provider}`,
      },
      status: "ok",
      scannedFiles: 1,
      skippedFiles: 0,
      malformedRecords: 0,
      distinctSessions: 1,
      message: null,
    })),
    pricing: { status: "fresh", source: "test", fetchedAt: null, knownModels: 2 },
    scanDurationMs: 1,
    subjects: records.map((record) => ({
      kind: "thread",
      id: ThreadId.make(record.threadId),
      projectId: ProjectId.make(record.projectId),
      title: record.threadId,
    })),
    projects: [...new Set(records.map((record) => record.projectId))].map((id) => ({
      id: ProjectId.make(id),
      title: id,
    })),
    links,
  };
}

describe("buildUsageDetails", () => {
  it("keeps category costs when six-place rounding exceeds the unrounded total", () => {
    const environmentId = EnvironmentId.make("rounding");
    const summary = attribution("rounding", [
      {
        threadId: "tiny",
        projectId: "project",
        provider: "codex",
        model: "gpt-6-sol",
        costUsd: 0.0000006,
        inputTokens: 1,
        outputTokens: 0,
        reasoningTokens: 0,
        categoryCostUsd: { input: 0.000001, cacheRead: 0, cacheWrite: 0, output: 0 },
      },
    ]);
    const view = buildUsageAttribution([{ environmentId, label: "Rounding", summary }]);
    const details = buildUsageDetails(view, {
      kind: "thread",
      environmentId,
      threadId: ThreadId.make("tiny"),
    });
    expect(details.total.categoryCostUsd.input).toBeCloseTo(details.total.costUsd, 12);
    expect(details.total.unallocatedCostUsd).toBe(0);
  });
  it("counts remote descendants once through cycles and separates provider, model, and effort", () => {
    const parentEnvironment = EnvironmentId.make("local");
    const childEnvironment = EnvironmentId.make("remote");
    const parentUsage = attribution(
      "local",
      [
        {
          threadId: "parent",
          projectId: "project-a",
          provider: "codex",
          model: "gpt-6-sol",
          reasoningEffort: "high",
          costUsd: 5,
          inputTokens: 1,
          outputTokens: 20,
          reasoningTokens: 4,
        },
      ],
      [
        {
          parentThreadId: ThreadId.make("parent"),
          child: {
            kind: "remote",
            environmentId: childEnvironment,
            threadId: ThreadId.make("child"),
          },
        },
      ],
    );
    const parentBucket = parentUsage.buckets[0]!;
    const parent: UsageAttribution = {
      ...parentUsage,
      buckets: [
        ...parentUsage.buckets,
        {
          ...parentBucket,
          totals: { ...parentBucket.totals, outputTokens: 5, reasoningTokens: 1 },
          costUsd: 2,
          ownership: { kind: "assigned", subjectKey: "subagent:native" },
        },
      ],
      subjects: [
        ...parentUsage.subjects,
        {
          kind: "subagent",
          id: NodeId.make("native"),
          threadId: ThreadId.make("parent"),
          projectId: ProjectId.make("project-a"),
          title: "Native agent",
        },
      ],
      links: [
        ...parentUsage.links,
        {
          parentThreadId: ThreadId.make("parent"),
          child: { kind: "local", subjectKey: "subagent:native" },
        },
      ],
    };
    const child = attribution(
      "remote",
      [
        {
          threadId: "child",
          projectId: "project-b",
          provider: "claude",
          model: "claude-sonnet",
          costUsd: 3,
          inputTokens: 2,
          outputTokens: 10,
          reasoningTokens: 2,
          categoryCostUsd: { input: 1, cacheRead: 0, cacheWrite: 0, output: 2 },
        },
      ],
      [
        {
          parentThreadId: ThreadId.make("child"),
          child: {
            kind: "remote",
            environmentId: parentEnvironment,
            threadId: ThreadId.make("parent"),
          },
        },
      ],
    );
    const view = buildUsageAttribution([
      { environmentId: parentEnvironment, label: "Local", summary: parent },
      { environmentId: childEnvironment, label: "Remote", summary: child },
    ]);
    const details = buildUsageDetails(view, {
      kind: "thread",
      environmentId: parentEnvironment,
      threadId: ThreadId.make("parent"),
    });

    expect(details.total.costUsd).toBe(10);
    expect(details.main.costUsd).toBe(5);
    expect(details.subagents.costUsd).toBe(5);
    expect(details.main.costUsd + details.subagents.costUsd).toBe(details.total.costUsd);
    expect(details.agentTiers.map((tier) => [tier.depth, tier.totals.costUsd])).toEqual([
      [0, 5],
      [1, 5],
    ]);
    expect(details.total.tokens).toBe(39);
    expect(details.total.tokenTypes.reasoningTokens).toBe(7);
    expect(details.providers.map((row) => row.key).sort()).toEqual(["claude", "codex"]);
    expect(details.models).toHaveLength(2);
    expect(details.reasoningEfforts.map((row) => row.key).sort()).toEqual(["Unknown", "high"]);
    expect(details.agents.map((row) => row.label).sort()).toEqual(["Native agent", "child"]);
    expect(details.missingChildren).toBe(0);
    expect(details.total.unallocatedCostUsd).toBe(7);
    expect(details.total.categoryCostUsd.output).toBe(2);
    const parentKey = [...view.subjects.values()].find(
      (subject) => subject.subject.id === "parent",
    )!.key;
    const subjectDetails = buildUsageDetails(view, { kind: "subject", key: parentKey });
    expect(subjectDetails.total.costUsd).toBe(10);
    expect(subjectDetails.subagents.costUsd).toBe(5);
    const remoteProject = buildUsageDetails(view, {
      kind: "project",
      projects: [{ environmentId: childEnvironment, projectId: ProjectId.make("project-b") }],
    });
    expect(remoteProject.main.costUsd).toBe(0);
    expect(remoteProject.subagents.costUsd).toBe(3);
    expect(remoteProject.agentTiers.map((tier) => [tier.depth, tier.totals.costUsd])).toEqual([
      [null, 3],
    ]);
  });

  it("groups nested agents by depth while project totals keep their own direct records", () => {
    const environmentId = EnvironmentId.make("tiers");
    const summary = attribution(
      "tiers",
      ["primary", "secondary", "tertiary", "quaternary"].map((threadId, depth) => ({
        threadId,
        projectId: depth === 0 || depth === 3 ? "project-a" : "project-b",
        provider: "codex",
        model: "gpt-6-sol",
        costUsd: 4 - depth,
        inputTokens: 40 - depth * 10,
        outputTokens: 0,
        reasoningTokens: 0,
      })),
      [
        {
          parentThreadId: ThreadId.make("primary"),
          child: { kind: "local", subjectKey: "thread:secondary" },
        },
        {
          parentThreadId: ThreadId.make("secondary"),
          child: { kind: "local", subjectKey: "thread:tertiary" },
        },
        {
          parentThreadId: ThreadId.make("tertiary"),
          child: { kind: "local", subjectKey: "thread:quaternary" },
        },
      ],
    );
    const view = buildUsageAttribution([{ environmentId, label: "Tiers", summary }]);
    const details = buildUsageDetails(view, {
      kind: "thread",
      environmentId,
      threadId: ThreadId.make("primary"),
    });
    expect(
      details.agentTiers.map((tier) => [tier.depth, tier.totals.costUsd, tier.totals.tokens]),
    ).toEqual([
      [0, 4, 40],
      [1, 3, 30],
      [2, 2, 20],
      [3, 1, 10],
    ]);
    expect(details.agentTiers.reduce((sum, tier) => sum + tier.totals.costUsd, 0)).toBe(
      details.total.costUsd,
    );
    expect(details.agentTiers.reduce((sum, tier) => sum + tier.totals.tokens, 0)).toBe(
      details.total.tokens,
    );
    const project = buildUsageDetails(view, {
      kind: "project",
      projects: [{ environmentId, projectId: ProjectId.make("project-a") }],
    });
    expect(project.agentTiers.map((tier) => [tier.depth, tier.totals.costUsd])).toEqual([
      [0, 4],
      [3, 1],
    ]);
    const child = buildUsageDetails(view, {
      kind: "thread",
      environmentId,
      threadId: ThreadId.make("secondary"),
    });
    expect(child.agentTiers.map((tier) => [tier.depth, tier.totals.costUsd])).toEqual([
      [0, 3],
      [1, 2],
      [2, 1],
    ]);
  });

  it("sums selected projects directly and reports unavailable projects", () => {
    const environmentId = EnvironmentId.make("one");
    const summary = attribution("one", [
      {
        threadId: "thread-1",
        projectId: "project-1",
        provider: "codex",
        model: "gpt-6-sol",
        reasoningEffort: "low",
        costUsd: 2,
        inputTokens: 4,
        outputTokens: 3,
        reasoningTokens: 1,
        categoryCostUsd: { input: 2, cacheRead: 0, cacheWrite: 0, output: 1 },
      },
    ]);
    const unsupportedEnvironment = EnvironmentId.make("unsupported");
    const view = buildUsageAttribution([
      { environmentId, label: "One", summary },
      {
        environmentId: unsupportedEnvironment,
        label: "Unsupported",
        summary: { ...attribution("unsupported", []), contractVersion: USAGE_CONTRACT_VERSION + 1 },
      },
    ]);
    const details = buildUsageDetails(view, {
      kind: "project",
      projects: [
        { environmentId, projectId: ProjectId.make("project-1") },
        { environmentId, projectId: ProjectId.make("missing") },
        { environmentId: unsupportedEnvironment, projectId: ProjectId.make("project-2") },
      ],
    });

    expect(details.total.costUsd).toBe(2);
    expect(details.unavailable).toEqual([
      { kind: "project", environmentId, id: ProjectId.make("missing"), reason: "missing" },
      {
        kind: "project",
        environmentId: unsupportedEnvironment,
        id: ProjectId.make("project-2"),
        reason: "incompatibleEnvironment",
      },
    ]);
    expect(details.total.categoryCostUsd).toEqual({
      input: 0,
      cacheRead: 0,
      cacheWrite: 0,
      output: 0,
    });
    expect(details.total.unallocatedCostUsd).toBe(2);
  });
});
