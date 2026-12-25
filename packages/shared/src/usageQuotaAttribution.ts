import * as DateTime from "effect/DateTime";
import { USAGE_CONTRACT_VERSION, UsageDay, type UsageProviderKind } from "@t3tools/contracts/usage";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { type UsageAttributedBucket, usageSubjectKey } from "@t3tools/contracts/usageAttribution";
import type { LimitPoolWindow } from "./usageLimits.ts";
import type { EnvironmentUsageAttribution } from "./usageAttribution.ts";
import {
  usageTokenCount,
  selectUsageContributions,
  isCompatibleUsageContractVersion,
} from "./usageMerge.ts";
import { observedQuotaConsumption, type QuotaGraphHistory } from "./usageLimitHistory.ts";

const HOUR = 3_600_000;
const LOOKBACK = 7 * 24 * HOUR;

export interface QuotaActivityAmount {
  tokens: number;
  costUsd: number;
  unpricedTokens: number;
  reportedCostUsd?: number;
}

export interface QuotaActivityRow extends QuotaActivityAmount {
  readonly key: string;
  readonly title: string;
  readonly environment: string;
}

export interface QuotaActivityHour {
  readonly atMs: number;
  readonly total: QuotaActivityAmount;
  readonly unassigned: QuotaActivityAmount;
  readonly projects: Map<string, QuotaActivityRow>;
  readonly chats: Map<string, QuotaActivityRow>;
}

const empty = (): QuotaActivityAmount => ({ tokens: 0, costUsd: 0, unpricedTokens: 0 });
const add = (target: QuotaActivityAmount, amount: QuotaActivityAmount) => {
  target.tokens += amount.tokens;
  target.costUsd += amount.costUsd;
  target.unpricedTokens += amount.unpricedTokens;
  target.reportedCostUsd = (target.reportedCostUsd ?? 0) + (amount.reportedCostUsd ?? 0);
};
const amountOf = (bucket: UsageAttributedBucket): QuotaActivityAmount => {
  const tokens = usageTokenCount(bucket.totals);
  const reportedCostUsd =
    bucket.providerReportedCostUsd ??
    (bucket.costSource === "providerReported" ? bucket.costUsd : 0);
  return {
    tokens,
    costUsd: Math.max(0, bucket.costUsd - reportedCostUsd),
    reportedCostUsd,
    unpricedTokens:
      bucket.unpricedTokens ??
      (bucket.records > 0 ? (tokens * bucket.unpricedRecords) / bucket.records : 0),
  };
};

/** Direct records count once. Delegation totals cannot charge both a parent and its worker. */
export function quotaActivityHours(
  environments: readonly EnvironmentUsageAttribution[],
  provider: UsageProviderKind | undefined,
  modelIds?: readonly string[],
) {
  const claims = selectUsageContributions(environments, USAGE_CONTRACT_VERSION);
  const kept = new Map(claims.contributions.map((entry) => [entry.environmentId, entry.buckets]));
  const hours = new Map<number, QuotaActivityHour>();
  let partial = false;
  for (const environment of environments) {
    const { summary } = environment;
    if (!isCompatibleUsageContractVersion(summary.contractVersion, USAGE_CONTRACT_VERSION)) {
      partial = true;
      continue;
    }
    if (
      summary.modelFilter?.include !== undefined ||
      (summary.modelFilter?.exclude?.length ?? 0) > 0 ||
      summary.accessRequests?.length ||
      summary.sources.some(
        (source) =>
          source.fingerprint.provider === provider && (source.status !== "ok" || source.refreshing),
      )
    )
      partial = true;
    const subjects = new Map(
      summary.subjects.map((subject) => [usageSubjectKey(subject), subject]),
    );
    const projects = new Map(summary.projects.map((project) => [project.id, project.title]));
    for (const bucket of summary.buckets) {
      if (
        bucket.provider !== provider ||
        !kept.get(environment.environmentId)?.has(bucket) ||
        (modelIds && !modelIds.includes(bucket.model))
      )
        continue;
      const atMs = bucket.hourStart === undefined ? NaN : Date.parse(bucket.hourStart);
      if (!Number.isFinite(atMs)) {
        partial = true;
        continue;
      }
      const hour = hours.get(atMs) ?? {
        atMs,
        total: empty(),
        unassigned: empty(),
        projects: new Map<string, QuotaActivityRow>(),
        chats: new Map<string, QuotaActivityRow>(),
      };
      hours.set(atMs, hour);
      const amount = amountOf(bucket);
      add(hour.total, amount);
      const subject =
        bucket.ownership.kind === "assigned"
          ? subjects.get(bucket.ownership.subjectKey)
          : undefined;
      if (!subject) {
        add(hour.unassigned, amount);
        continue;
      }
      const projectKey = JSON.stringify([environment.environmentId, subject.projectId]);
      const project = hour.projects.get(projectKey) ?? {
        key: projectKey,
        title: projects.get(subject.projectId) ?? subject.projectId,
        environment: environment.label,
        ...empty(),
      };
      add(project, amount);
      hour.projects.set(projectKey, project);
      const threadId = subject.kind === "thread" ? subject.id : subject.threadId;
      const thread = subjects.get(`thread:${threadId}`);
      const chatKey = JSON.stringify([environment.environmentId, threadId]);
      const chat = hour.chats.get(chatKey) ?? {
        key: chatKey,
        title: thread?.title ?? subject.title,
        environment: environment.label,
        ...empty(),
      };
      add(chat, amount);
      hour.chats.set(chatKey, chat);
    }
  }
  return { hours, partial, duplicateSources: claims.duplicates.length };
}

export function rankQuotaActivity(rows: ReadonlyMap<string, QuotaActivityRow>) {
  return [...rows.values()].sort(
    (a, b) =>
      b.costUsd + (b.reportedCostUsd ?? 0) - a.costUsd - (a.reportedCostUsd ?? 0) ||
      b.tokens - a.tokens ||
      a.key.localeCompare(b.key),
  );
}

export const quotaWindowHours = [1, 3, 6, 12, 24] as const;

export function quotaActivityRange(
  hours: ReadonlyMap<number, QuotaActivityHour>,
  start: number,
  until: number,
) {
  const result: QuotaActivityHour = {
    atMs: start,
    total: empty(),
    unassigned: empty(),
    projects: new Map(),
    chats: new Map(),
  };
  for (const [time, hour] of hours) {
    if (time < start || time >= until) continue;
    add(result.total, hour.total);
    add(result.unassigned, hour.unassigned);
    for (const group of ["chats", "projects"] as const) {
      for (const [key, row] of hour[group]) {
        const existing = result[group].get(key);
        if (existing) add(existing, row);
        else result[group].set(key, { ...row });
      }
    }
  }
  return result;
}

/** Only hours before the selected interval can calibrate its quota estimate. */
export function estimateQuotaActivity({
  hours,
  history,
  atMs,
  current = hours.get(atMs),
  until = atMs + HOUR,
  now,
  scopeEligible,
  partial,
}: {
  readonly hours: ReadonlyMap<number, QuotaActivityHour>;
  readonly history: QuotaGraphHistory;
  readonly atMs: number;
  readonly current?: QuotaActivityHour;
  readonly until?: number;
  readonly now: number;
  readonly scopeEligible: boolean;
  readonly partial: boolean;
}) {
  const unavailable = (
    reason: "scope" | "partial" | "current" | "unpriced" | "history" | "unstable",
  ) => ({ kind: "unavailable" as const, reason });
  if (!scopeEligible) return unavailable("scope");
  if (partial) return unavailable("partial");
  if (until > now) return unavailable("current");
  const hour = current;
  if (hour && (hour.total.unpricedTokens > 0 || (hour.total.reportedCostUsd ?? 0) > 0))
    return unavailable("unpriced");
  const consumed = observedQuotaConsumption(history, atMs, until);
  if (consumed === null) return unavailable("history");
  const samples = [...hours.values()]
    .flatMap((candidate) => {
      if (
        candidate.atMs >= atMs ||
        candidate.atMs < atMs - LOOKBACK ||
        candidate.total.costUsd <= 0 ||
        candidate.total.unpricedTokens > 0 ||
        (candidate.total.reportedCostUsd ?? 0) > 0
      )
        return [];
      const delta = observedQuotaConsumption(history, candidate.atMs, candidate.atMs + HOUR);
      return delta !== null && delta >= 0.1 ? [delta / candidate.total.costUsd] : [];
    })
    .sort((a, b) => a - b);
  if (samples.length < 8) return unavailable("history");
  const quantile = (fraction: number) => samples[Math.floor((samples.length - 1) * fraction)]!;
  const low = quantile(0.1);
  const rate = quantile(0.25);
  const high = quantile(0.75);
  if (high > low * 2) return unavailable("unstable");
  const recordedCost = hour?.total.costUsd ?? 0;
  const predicted = recordedCost * rate;
  return {
    kind: "estimate" as const,
    samples: samples.length,
    quotaPerUsd: rate,
    consumed,
    predicted,
    residual: Math.max(0, consumed - predicted),
    residualLow: Math.max(0, consumed - recordedCost * high),
    residualHigh: Math.max(0, consumed - recordedCost * low),
    overestimate: Math.max(0, predicted - consumed),
  };
}

export interface QuotaInspection {
  readonly pool: LimitPoolWindow;
  readonly environmentIds: readonly EnvironmentId[];
  readonly history: QuotaGraphHistory;
  readonly atMs: number;
  readonly now: number;
  readonly scopeEligible: boolean;
}

export function quotaInspectionWindow(
  { atMs }: Pick<QuotaInspection, "atMs">,
  hours: (typeof quotaWindowHours)[number] = 1,
) {
  const untilMs = (Math.floor(atMs / HOUR) + 1) * HOUR;
  const startMs = untilMs - hours * HOUR;
  // Reuse one hourly query when the user changes the window.
  const queryFrom = untilMs - 24 * HOUR - LOOKBACK;
  const sinceTime = DateTime.formatIso(DateTime.makeUnsafe(queryFrom));
  const untilTime = DateTime.formatIso(DateTime.makeUnsafe(untilMs));
  return {
    startMs,
    untilMs,
    input: {
      sinceDay: UsageDay.make(sinceTime.slice(0, 10)),
      untilDay: UsageDay.make(untilTime.slice(0, 10)),
      sinceTime,
      untilTime,
      timeZone: "UTC",
      resolution: "hour" as const,
    },
  };
}

export function inspectQuotaActivity(
  { environmentIds, history, pool, now, scopeEligible }: QuotaInspection,
  window: ReturnType<typeof quotaInspectionWindow>,
  state: {
    readonly environments: readonly EnvironmentUsageAttribution[];
    readonly failed: readonly EnvironmentId[];
  },
  provider: UsageProviderKind | undefined,
) {
  const environments = state.environments.filter((entry) =>
    environmentIds.includes(entry.environmentId),
  );
  const modelIds = pool.members.every(({ window }) => window.modelIds?.length)
    ? pool.members.flatMap(({ window }) => window.modelIds ?? [])
    : undefined;
  const activity = quotaActivityHours(environments, provider, modelIds);
  const { startMs: atMs, untilMs: until } = window;
  const current = quotaActivityRange(activity.hours, atMs, until);
  const available = provider !== undefined && atMs <= now && environments.length > 0;
  const estimate = estimateQuotaActivity({
    hours: activity.hours,
    history,
    atMs,
    current,
    until,
    now,
    scopeEligible: scopeEligible && provider !== undefined,
    partial:
      activity.partial ||
      !available ||
      environments.length !== environmentIds.length ||
      state.failed.some((id) => environmentIds.includes(id)),
  });
  return { available, current, estimate, until };
}
