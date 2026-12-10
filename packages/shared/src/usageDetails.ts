import type {
  EnvironmentId,
  ProjectId,
  ThreadId,
  UsageAttributedBucket,
  UsageCategoryCost,
  UsageProviderKind,
  UsageTokenTotals,
} from "@t3tools/contracts";
import type { UsageAttributionView, UsageSubjectTotals } from "./usageAttribution.ts";

export type UsageDetailsSelection =
  | { readonly kind: "thread"; readonly environmentId: EnvironmentId; readonly threadId: ThreadId }
  | {
      readonly kind: "project";
      readonly projects: readonly {
        readonly environmentId: EnvironmentId;
        readonly projectId: ProjectId;
      }[];
    }
  | { readonly kind: "subject"; readonly key: string };

export interface UsageDetailsTotals {
  readonly tokenTypes: UsageTokenTotals;
  readonly tokens: number;
  readonly costUsd: number;
  readonly categoryCostUsd: UsageCategoryCost;
  readonly unallocatedCostUsd: number;
  readonly unpricedTokens: number;
  readonly records: number;
}

export interface UsageDetailsRow {
  readonly key: string;
  readonly label: string;
  readonly provider?: UsageProviderKind;
  readonly totals: UsageDetailsTotals;
}

export interface UsageDetailsAgentTier {
  readonly depth: number | null;
  readonly totals: UsageDetailsTotals;
}

export type UsageDetailsUnavailable =
  | {
      readonly kind: "thread";
      readonly environmentId: EnvironmentId;
      readonly id: ThreadId;
      readonly reason: "missing" | "incompatibleEnvironment";
    }
  | {
      readonly kind: "project";
      readonly environmentId: EnvironmentId;
      readonly id: ProjectId;
      readonly reason: "missing" | "incompatibleEnvironment";
    }
  | { readonly kind: "subject"; readonly key: string; readonly reason: "missing" };

export interface UsageDetails {
  readonly total: UsageDetailsTotals;
  readonly main: UsageDetailsTotals;
  readonly subagents: UsageDetailsTotals;
  readonly providers: readonly UsageDetailsRow[];
  readonly models: readonly UsageDetailsRow[];
  readonly reasoningEfforts: readonly UsageDetailsRow[];
  readonly agents: readonly UsageDetailsRow[];
  readonly agentTiers: readonly UsageDetailsAgentTier[];
  readonly missingChildren: number;
  readonly unavailable: readonly UsageDetailsUnavailable[];
}

const zeroTokens = (): UsageTokenTotals => ({
  uncachedInputTokens: 0,
  cachedInputTokens: 0,
  cacheCreationTokens: 0,
  outputTokens: 0,
  reasoningTokens: 0,
});

const zeroCategoryCost = (): UsageCategoryCost => ({
  input: 0,
  cacheRead: 0,
  cacheWrite: 0,
  output: 0,
});

const zero = (): MutableTotals => ({
  tokenTypes: zeroTokens(),
  tokens: 0,
  costUsd: 0,
  categoryCostUsd: zeroCategoryCost(),
  unallocatedCostUsd: 0,
  unpricedTokens: 0,
  records: 0,
});

interface MutableTotals {
  tokenTypes: { -readonly [K in keyof UsageTokenTotals]: number };
  tokens: number;
  costUsd: number;
  categoryCostUsd: { -readonly [K in keyof UsageCategoryCost]: number };
  unallocatedCostUsd: number;
  unpricedTokens: number;
  records: number;
}

function totalTokens(totals: UsageTokenTotals): number {
  return (
    totals.uncachedInputTokens +
    totals.cachedInputTokens +
    totals.cacheCreationTokens +
    totals.outputTokens
  );
}

function addBucket(target: MutableTotals, bucket: UsageAttributedBucket): void {
  const source = bucket.totals;
  target.tokenTypes.uncachedInputTokens += source.uncachedInputTokens;
  target.tokenTypes.cachedInputTokens += source.cachedInputTokens;
  target.tokenTypes.cacheCreationTokens += source.cacheCreationTokens;
  target.tokenTypes.outputTokens += source.outputTokens;
  target.tokenTypes.reasoningTokens += source.reasoningTokens;
  target.tokens += totalTokens(source);
  target.costUsd += bucket.costUsd;
  target.unpricedTokens += bucket.unpricedTokens ?? 0;
  target.records += bucket.records;

  const category = bucket.categoryCostUsd;
  if (category === undefined) {
    target.unallocatedCostUsd += bucket.costUsd;
    return;
  }
  const allocated = category.input + category.cacheRead + category.cacheWrite + category.output;
  // Four category values each round to six decimal places on the server.
  if (allocated - bucket.costUsd > 0.000002) {
    target.unallocatedCostUsd += bucket.costUsd;
    return;
  }
  const roundingScale = allocated > bucket.costUsd ? bucket.costUsd / allocated : 1;
  target.categoryCostUsd.input += category.input * roundingScale;
  target.categoryCostUsd.cacheRead += category.cacheRead * roundingScale;
  target.categoryCostUsd.cacheWrite += category.cacheWrite * roundingScale;
  target.categoryCostUsd.output += category.output * roundingScale;
  target.unallocatedCostUsd += Math.max(0, bucket.costUsd - allocated);
}

function freezeTotals(totals: MutableTotals): UsageDetailsTotals {
  return {
    ...totals,
    tokenTypes: { ...totals.tokenTypes },
    categoryCostUsd: { ...totals.categoryCostUsd },
  };
}

function groupRows(
  buckets: readonly UsageAttributedBucket[],
  keyFor: (bucket: UsageAttributedBucket) => string,
  labelFor: (bucket: UsageAttributedBucket) => string,
  withProvider = false,
): readonly UsageDetailsRow[] {
  const grouped = new Map<
    string,
    { label: string; provider?: UsageProviderKind; totals: MutableTotals }
  >();
  for (const bucket of buckets) {
    const key = keyFor(bucket);
    const entry = grouped.get(key) ?? {
      label: labelFor(bucket),
      ...(withProvider ? { provider: bucket.provider } : {}),
      totals: zero(),
    };
    addBucket(entry.totals, bucket);
    grouped.set(key, entry);
  }
  return [...grouped].map(([key, row]) => ({ key, ...row, totals: freezeTotals(row.totals) }));
}

function projectKey(environmentId: EnvironmentId, projectId: ProjectId): string {
  return JSON.stringify([environmentId, projectId]);
}

function collectThreadSubjects(
  view: UsageAttributionView,
  rootKey: string,
): readonly UsageSubjectTotals[] {
  const selected: UsageSubjectTotals[] = [];
  const seen = new Set<string>();
  const pending = [rootKey];
  while (pending.length > 0) {
    const key = pending.pop();
    if (key === undefined || seen.has(key)) continue;
    seen.add(key);
    const subject = view.subjects.get(key);
    if (subject === undefined) continue;
    selected.push(subject);
    pending.push(...subject.children);
  }
  return selected;
}

function collectBuckets(subjects: readonly UsageSubjectTotals[]): readonly UsageAttributedBucket[] {
  return subjects.flatMap((subject) => subject.buckets);
}

function agentDepths(
  view: UsageAttributionView,
  roots: readonly string[],
): ReadonlyMap<string, number> {
  const depths = new Map(roots.map((key) => [key, 0]));
  const pending = [...roots];
  for (let index = 0; index < pending.length; index++) {
    const key = pending[index];
    if (key === undefined) continue;
    const depth = depths.get(key);
    if (depth === undefined) continue;
    for (const child of view.subjects.get(key)?.children ?? []) {
      if (depths.has(child) || !view.subjects.has(child)) continue;
      depths.set(child, depth + 1);
      pending.push(child);
    }
  }
  return depths;
}

function unavailable(
  view: UsageAttributionView,
  selection:
    | {
        readonly kind: "thread";
        readonly environmentId: EnvironmentId;
        readonly threadId: ThreadId;
      }
    | {
        readonly kind: "project";
        readonly environmentId: EnvironmentId;
        readonly projectId: ProjectId;
      },
): Extract<UsageDetailsUnavailable, { readonly kind: typeof selection.kind }> {
  const reason = view.incompatibleEnvironmentIds.includes(selection.environmentId)
    ? "incompatibleEnvironment"
    : "missing";
  if (selection.kind === "thread")
    return {
      kind: "thread",
      environmentId: selection.environmentId,
      id: selection.threadId,
      reason,
    };
  return {
    kind: "project",
    environmentId: selection.environmentId,
    id: selection.projectId,
    reason,
  };
}

export function buildUsageDetails(
  view: UsageAttributionView,
  selection: UsageDetailsSelection,
): UsageDetails {
  let subjects: readonly UsageSubjectTotals[] = [];
  let buckets: readonly UsageAttributedBucket[] = [];
  const unavailableRows: UsageDetailsUnavailable[] = [];
  let missingChildren = 0;
  let rootSubject: UsageSubjectTotals | undefined;
  const descendantKeys = new Set<string>();

  if (selection.kind === "thread") {
    const rootKey = JSON.stringify([selection.environmentId, `thread:${selection.threadId}`]);
    subjects = collectThreadSubjects(view, rootKey);
    rootSubject = subjects[0];
    if (rootSubject === undefined) unavailableRows.push(unavailable(view, selection));
    else {
      buckets = collectBuckets(subjects);
      for (const subject of subjects)
        if (subject.key !== rootSubject.key) descendantKeys.add(subject.key);
      missingChildren = rootSubject.missingChildren;
    }
  } else if (selection.kind === "project") {
    const selectedProjects = new Set<string>();
    const foundProjects = new Set<string>();
    const selectedSubjects: UsageSubjectTotals[] = [];
    const incompatibleProjects = new Set<EnvironmentId>();
    for (const project of selection.projects) {
      const key = projectKey(project.environmentId, project.projectId);
      if (selectedProjects.has(key)) continue;
      selectedProjects.add(key);
      if (view.incompatibleEnvironmentIds.includes(project.environmentId)) {
        incompatibleProjects.add(project.environmentId);
        continue;
      }
    }
    for (const subject of view.subjects.values()) {
      const key = projectKey(subject.environmentId, subject.subject.projectId);
      if (selectedProjects.has(key) && !incompatibleProjects.has(subject.environmentId)) {
        foundProjects.add(key);
        selectedSubjects.push(subject);
      }
    }
    for (const project of selection.projects) {
      const key = projectKey(project.environmentId, project.projectId);
      if (!selectedProjects.has(key)) continue;
      selectedProjects.delete(key);
      if (incompatibleProjects.has(project.environmentId))
        unavailableRows.push(unavailable(view, { kind: "project", ...project }));
      else if (!foundProjects.has(key))
        unavailableRows.push(unavailable(view, { kind: "project", ...project }));
    }
    subjects = selectedSubjects;
    buckets = collectBuckets(subjects);
    missingChildren = 0;
    for (const parent of view.subjects.values())
      for (const child of parent.children) descendantKeys.add(child);
  } else {
    const subject = view.subjects.get(selection.key);
    if (subject === undefined) {
      unavailableRows.push({ kind: "subject", key: selection.key, reason: "missing" });
    } else {
      subjects = collectThreadSubjects(view, selection.key);
      for (const descendant of subjects)
        if (descendant.key !== subject.key) descendantKeys.add(descendant.key);
      buckets = collectBuckets(subjects);
      missingChildren = subject.missingChildren;
    }
  }

  const total = zero();
  for (const bucket of buckets) addBucket(total, bucket);
  const main = zero();
  const subagents = zero();
  const roots =
    selection.kind === "project"
      ? [...view.subjects.values()]
          .filter(
            (subject) => subject.subject.kind === "thread" && !descendantKeys.has(subject.key),
          )
          .map((subject) => subject.key)
      : subjects.slice(0, 1).map((subject) => subject.key);
  const depths = agentDepths(view, roots);
  const tiers = new Map<number | null, MutableTotals>();
  for (const subject of subjects) {
    const group = descendantKeys.has(subject.key) ? subagents : main;
    const depth = depths.get(subject.key) ?? null;
    const tier = tiers.get(depth) ?? zero();
    for (const bucket of subject.buckets) {
      addBucket(group, bucket);
      addBucket(tier, bucket);
    }
    tiers.set(depth, tier);
  }

  return {
    total: freezeTotals(total),
    main: freezeTotals(main),
    subagents: freezeTotals(subagents),
    agentTiers: [...tiers]
      .sort(([a], [b]) => (a ?? Infinity) - (b ?? Infinity))
      .map(([depth, totals]) => ({ depth, totals: freezeTotals(totals) })),
    providers: groupRows(
      buckets,
      (bucket) => bucket.provider,
      (bucket) => bucket.provider,
      true,
    ),
    models: groupRows(
      buckets,
      (bucket) => JSON.stringify([bucket.provider, bucket.model]),
      (bucket) => bucket.model,
      true,
    ),
    reasoningEfforts: groupRows(
      buckets,
      (bucket) => bucket.reasoningEffort ?? "Unknown",
      (bucket) => bucket.reasoningEffort ?? "Unknown",
    ),
    agents: subjects
      .filter((subject) => descendantKeys.has(subject.key))
      .map((subject) => ({
        key: subject.key,
        label: subject.subject.title || "Subagent",
        totals: freezeTotals(
          subject.buckets.reduce((sum, bucket) => {
            addBucket(sum, bucket);
            return sum;
          }, zero()),
        ),
      })),
    missingChildren,
    unavailable: unavailableRows,
  };
}
