import { UsageDay, type UsageProviderKind, type UsageSummaryInput } from "@t3tools/contracts/usage";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ServerProviderUsageWindow } from "@t3tools/contracts/providerUsageLimits";
import {
  buildUsageAttribution,
  type EnvironmentUsageAttribution,
} from "@t3tools/shared/usageAttribution";
import { buildUsageDetails } from "@t3tools/shared/usageDetails";

export function activeLimitInput(
  window: ServerProviderUsageWindow,
  now: number,
): UsageSummaryInput | null {
  const end = window.resetsAt ? Date.parse(window.resetsAt) : NaN;
  const start = end - (window.windowDurationMins ?? 0) * 60_000;
  if (!Number.isFinite(start) || start > now || end <= now) return null;
  const sinceTime = new Date(start).toISOString();
  const untilTime = new Date(end).toISOString();
  return {
    sinceTime,
    untilTime,
    timeZone: "UTC",
    resolution: "day",
    sinceDay: UsageDay.make(sinceTime.slice(0, 10)),
    untilDay: UsageDay.make(untilTime.slice(0, 10)),
  };
}

export function threadLimitUsage(
  environments: readonly EnvironmentUsageAttribution[],
  environmentId: EnvironmentId,
  threadId: ThreadId,
  provider: UsageProviderKind,
  window: ServerProviderUsageWindow,
) {
  const view = buildUsageAttribution(
    environments
      .filter((entry) => entry.environmentId === environmentId)
      .map((entry) => ({
        ...entry,
        summary: {
          ...entry.summary,
          buckets: entry.summary.buckets.filter(
            (bucket) =>
              bucket.provider === provider &&
              (!window.modelIds?.length || window.modelIds.includes(bucket.model)) &&
              (!window.providerIds?.length ||
                window.providerIds.includes(bucket.model.split("/")[0] ?? "")),
          ),
        },
      })),
  );
  const details = buildUsageDetails(view, { kind: "thread", environmentId, threadId });
  const share = view.total.tokens > 0 ? details.total.tokens / view.total.tokens : null;
  return { details, share };
}
