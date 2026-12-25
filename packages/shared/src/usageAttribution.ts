import { USAGE_CONTRACT_VERSION, type UsageProviderKind } from "@t3tools/contracts/usage";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  type UsageAttribution,
  type UsageAttributedBucket,
  type UsageSubject,
  usageSubjectKey,
} from "@t3tools/contracts/usageAttribution";
import {
  usageTokenCount,
  isCompatibleUsageContractVersion,
  selectUsageContributions,
} from "./usageMerge.ts";

export interface EnvironmentUsageAttribution {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly summary: UsageAttribution;
}

export interface AttributedUsageTotals {
  readonly tokens: number;
  readonly costUsd: number;
  readonly unpricedTokens: number;
  readonly records: number;
}

export interface UsageSubjectTotals {
  readonly key: string;
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly subject: UsageSubject;
  /** Kept, deduplicated buckets owned directly by this subject. */
  readonly buckets: readonly UsageAttributedBucket[];
  readonly direct: AttributedUsageTotals;
  readonly inclusive: AttributedUsageTotals;
  readonly linked: AttributedUsageTotals;
  readonly children: readonly string[];
  readonly missingChildren: number;
}

const zero = (): AttributedUsageTotals => ({
  tokens: 0,
  costUsd: 0,
  unpricedTokens: 0,
  records: 0,
});
const add = (a: AttributedUsageTotals, b: AttributedUsageTotals): AttributedUsageTotals => ({
  tokens: a.tokens + b.tokens,
  costUsd: a.costUsd + b.costUsd,
  unpricedTokens: a.unpricedTokens + b.unpricedTokens,
  records: a.records + b.records,
});
const bucketTotals = (bucket: UsageAttributedBucket): AttributedUsageTotals => ({
  tokens: usageTokenCount(bucket.totals),
  costUsd: bucket.costUsd,
  unpricedTokens: bucket.unpricedTokens ?? 0,
  records: bucket.records,
});
const scopedKey = (environmentId: EnvironmentId, key: string) =>
  JSON.stringify([environmentId, key]);

export function buildUsageAttribution(
  environments: readonly EnvironmentUsageAttribution[],
  hiddenProviders: ReadonlySet<UsageProviderKind> = new Set(),
) {
  const compatible = environments.filter((environment) =>
    isCompatibleUsageContractVersion(environment.summary.contractVersion, USAGE_CONTRACT_VERSION),
  );
  const incompatibleEnvironmentIds = environments
    .filter((environment) => !compatible.includes(environment))
    .map((environment) => environment.environmentId);
  const selected = compatible.map((environment) => ({
    ...environment,
    summary: {
      ...environment.summary,
      buckets: environment.summary.buckets.filter(
        (bucket) => !hiddenProviders.has(bucket.provider),
      ),
      sources: environment.summary.sources.filter(
        (source) => !hiddenProviders.has(source.fingerprint.provider),
      ),
    },
  }));
  const claims = selectUsageContributions(selected, USAGE_CONTRACT_VERSION);
  const kept = new Map(
    claims.contributions.map((contribution) => [contribution.environmentId, contribution.buckets]),
  );
  const subjects = new Map<string, UsageSubjectTotals>();
  const directBuckets = new Map<string, UsageAttributedBucket[]>();
  const edges = new Map<string, Set<string>>();
  const missing = new Map<string, number>();
  let unassigned = zero();
  let total = zero();
  for (const environment of selected) {
    for (const subject of environment.summary.subjects) {
      const key = scopedKey(environment.environmentId, usageSubjectKey(subject));
      const buckets: UsageAttributedBucket[] = [];
      directBuckets.set(key, buckets);
      subjects.set(key, {
        key,
        environmentId: environment.environmentId,
        environmentLabel: environment.label,
        subject,
        buckets,
        direct: zero(),
        inclusive: zero(),
        linked: zero(),
        children: [],
        missingChildren: 0,
      });
    }
    for (const bucket of environment.summary.buckets) {
      if (!kept.get(environment.environmentId)?.has(bucket)) continue;
      const amount = bucketTotals(bucket);
      total = add(total, amount);
      const key =
        bucket.ownership.kind === "assigned"
          ? scopedKey(environment.environmentId, bucket.ownership.subjectKey)
          : null;
      const subject = key === null ? undefined : subjects.get(key);
      if (subject === undefined) unassigned = add(unassigned, amount);
      else {
        directBuckets.get(subject.key)?.push(bucket);
        subjects.set(subject.key, {
          ...subject,
          direct: add(subject.direct, amount),
        });
      }
    }
  }
  for (const environment of selected)
    for (const link of environment.summary.links) {
      const parent = scopedKey(environment.environmentId, `thread:${link.parentThreadId}`);
      const child =
        link.child.kind === "local"
          ? scopedKey(environment.environmentId, link.child.subjectKey)
          : scopedKey(link.child.environmentId, `thread:${link.child.threadId}`);
      if (!subjects.has(child)) {
        missing.set(parent, (missing.get(parent) ?? 0) + 1);
        continue;
      }
      const children = edges.get(parent) ?? new Set();
      children.add(child);
      edges.set(parent, children);
    }
  for (const row of subjects.values()) {
    const seen = new Set<string>();
    const pending = [row.key];
    let inclusive = zero();
    let linked = zero();
    let missingChildren = 0;
    while (pending.length) {
      const key = pending.pop();
      if (key === undefined || seen.has(key)) continue;
      seen.add(key);
      const descendant = subjects.get(key);
      if (!descendant) continue;
      inclusive = add(inclusive, descendant.direct);
      if (
        descendant.environmentId !== row.environmentId ||
        descendant.subject.projectId !== row.subject.projectId
      )
        linked = add(linked, descendant.direct);
      missingChildren += missing.get(key) ?? 0;
      pending.push(...(edges.get(key) ?? []));
    }
    subjects.set(row.key, {
      ...row,
      inclusive,
      linked,
      children: [...(edges.get(row.key) ?? [])],
      missingChildren,
    });
  }
  const projects = selected.flatMap((environment) => {
    const titles = new Map(
      environment.summary.projects.map((project) => [project.id, project.title]),
    );
    const grouped = new Map<
      string,
      {
        key: string;
        title: string;
        environmentId: EnvironmentId;
        environmentLabel: string;
        totals: AttributedUsageTotals;
        subjects: UsageSubjectTotals[];
      }
    >();
    for (const row of subjects.values()) {
      if (row.environmentId !== environment.environmentId) continue;
      const key = scopedKey(row.environmentId, row.subject.projectId);
      const project = grouped.get(key) ?? {
        key,
        title: titles.get(row.subject.projectId) ?? row.subject.projectId,
        environmentId: row.environmentId,
        environmentLabel: environment.label,
        totals: zero(),
        subjects: [],
      };
      project.totals = add(project.totals, row.direct);
      project.subjects.push(row);
      grouped.set(key, project);
    }
    return [...grouped.values()].filter((project) =>
      project.subjects.some((row) => row.inclusive.records > 0),
    );
  });
  const assigned = {
    tokens: total.tokens - unassigned.tokens,
    costUsd: total.costUsd - unassigned.costUsd,
    unpricedTokens: total.unpricedTokens - unassigned.unpricedTokens,
    records: total.records - unassigned.records,
  };
  return {
    projects,
    subjects,
    total,
    assigned,
    unassigned,
    duplicateSources: claims.duplicates,
    incompatibleEnvironmentIds,
  };
}

export type UsageAttributionView = ReturnType<typeof buildUsageAttribution>;

export function usageProjectRoots(subjects: readonly UsageSubjectTotals[]) {
  const nested = new Set(subjects.flatMap((row) => row.children));
  const roots = subjects.filter((row) => !nested.has(row.key) && row.inclusive.records > 0);
  return roots.length ? roots : subjects.filter((row) => row.direct.records > 0);
}
