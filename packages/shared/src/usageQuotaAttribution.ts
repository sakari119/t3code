import * as DateTime from "effect/DateTime";
import {
  USAGE_CONTRACT_VERSION,
  UsageDay,
  type EnvironmentId,
  type UsageAttributedBucket,
  type UsageProviderKind,
  usageSubjectKey,
} from "@t3tools/contracts";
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

/** Past hours calibrate a price-weighted proxy. The inspected hour never trains its own residual. */
export function estimateQuotaActivity({
  hours,
  history,
  atMs,
  now,
  scopeEligible,
  partial,
}: {
  readonly hours: ReadonlyMap<number, QuotaActivityHour>;
  readonly history: QuotaGraphHistory;
  readonly atMs: number;
  readonly now: number;
  readonly scopeEligible: boolean;
  readonly partial: boolean;
}) {
  const unavailable = (
    reason: "scope" | "partial" | "current" | "unpriced" | "history" | "unstable",
  ) => ({ kind: "unavailable" as const, reason });
  if (!scopeEligible) return unavailable("scope");
  if (partial) return unavailable("partial");
  if (atMs + HOUR > now) return unavailable("current");
  const hour = hours.get(atMs);
  if (hour && (hour.total.unpricedTokens > 0 || (hour.total.reportedCostUsd ?? 0) > 0))
    return unavailable("unpriced");
  const consumed = observedQuotaConsumption(history, atMs, atMs + HOUR);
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
  readonly sinceMs: number;
  readonly scopeEligible: boolean;
}

export function quotaInspectionWindow({ sinceMs, now }: QuotaInspection) {
  const untilMs = Math.ceil((now + 1) / HOUR) * HOUR;
  const startMs = Math.floor(Math.max(sinceMs, untilMs - 30 * 86400000) / HOUR) * HOUR;
  const sinceTime = DateTime.formatIso(DateTime.makeUnsafe(startMs));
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
  { environmentIds, history, atMs, now, scopeEligible }: QuotaInspection,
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
  const activity = quotaActivityHours(environments, provider);
  const available =
    provider !== undefined &&
    atMs >= window.startMs &&
    atMs < window.untilMs &&
    environments.length > 0;
  const estimate = estimateQuotaActivity({
    hours: activity.hours,
    history,
    atMs,
    now,
    scopeEligible: scopeEligible && provider !== undefined,
    partial:
      activity.partial ||
      !available ||
      environments.length !== environmentIds.length ||
      state.failed.some((id) => environmentIds.includes(id)),
  });
  return { available, current: activity.hours.get(atMs), estimate, until: atMs + HOUR };
}
