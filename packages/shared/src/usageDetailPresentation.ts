import type {
  ServerProvider,
  UsageLimitSourceSnapshots,
  UsageProviderKind,
} from "@t3tools/contracts";
import type { buildUsageDetails } from "./usageDetails.ts";
import * as DateTime from "effect/DateTime";
import { mFallback, msg, type M } from "gt-i18n";

export type UsageDetails = ReturnType<typeof buildUsageDetails>;
export type UsageDetailsAmount = UsageDetails["total"];
export type UsageDetailsMetric = "cost" | "tokens";
export type UsagePartKey = "input" | "cacheRead" | "cacheWrite" | "output" | "unallocated";

export function usageAgentTierLabel(depth: number | null, resolve: M = mFallback): string {
  switch (depth) {
    case null:
      return resolve(msg("Unknown tier"));
    case 0:
      return resolve(msg("Primary"));
    case 1:
      return resolve(msg("Subagent"));
    case 2:
      return resolve(msg("Tertiary"));
    case 3:
      return resolve(msg("Quaternary"));
    default:
      return resolve(msg`Tier ${{ tier: depth + 1 }}`);
  }
}

export function usageAgentTierColor(depth: number | null): string {
  const shade = depth === null ? 115 : Math.round(80 + 175 * 0.65 ** depth);
  return `#${shade.toString(16).padStart(2, "0").repeat(3)}`;
}
export interface UsagePart {
  readonly key: UsagePartKey;
  readonly value: number;
}

export function usageTypeParts(
  amount: UsageDetailsAmount,
  metric: UsageDetailsMetric,
): readonly UsagePart[] {
  const types = amount.tokenTypes;
  const values =
    metric === "cost"
      ? { ...amount.categoryCostUsd, unallocated: amount.unallocatedCostUsd }
      : {
          input: types.uncachedInputTokens,
          cacheRead: types.cachedInputTokens,
          cacheWrite: types.cacheCreationTokens,
          output: types.outputTokens,
          unallocated: 0,
        };
  return (["input", "cacheRead", "cacheWrite", "output", "unallocated"] as const).map((key) => ({
    key,
    value: values[key],
  }));
}

export interface UsageLegendPart {
  readonly key: string;
  readonly value: number;
  readonly read?: number;
  readonly write?: number;
}

/** First join cache reads and writes, then hide the smallest values. The bar keeps every segment. */
export function usageLegendVariants(
  parts: readonly UsagePart[],
): readonly (readonly UsageLegendPart[])[] {
  const full = parts.filter((part) => part.value > 0);
  const cacheRead = parts.find((part) => part.key === "cacheRead")?.value ?? 0;
  const cacheWrite = parts.find((part) => part.key === "cacheWrite")?.value ?? 0;
  const merged: UsageLegendPart[] = full.filter(
    (part) => part.key !== "cacheRead" && part.key !== "cacheWrite",
  );
  if (cacheRead + cacheWrite > 0)
    merged.splice(1, 0, {
      key: "cache",
      value: cacheRead + cacheWrite,
      read: cacheRead,
      write: cacheWrite,
    });
  const split = merged.map((part) =>
    part.key === "cache" ? { ...part, key: "cacheSplit" } : part,
  );
  const variants: (readonly UsageLegendPart[])[] = [
    split,
    merged.map((part) => ({ key: part.key, value: part.value })),
  ];
  let remaining = merged;
  while (remaining.length > 1) {
    const smallest = remaining.reduce((a, b) => (a.value <= b.value ? a : b));
    remaining = remaining.filter((part) => part !== smallest);
    variants.push(remaining);
  }
  return variants;
}

const PROVIDER_BY_DRIVER: Readonly<Record<string, UsageProviderKind | undefined>> = {
  claudeAgent: "claude",
  codex: "codex",
  grok: "grok",
  cursor: "cursor",
  opencode: "opencode",
  antigravity: "antigravity",
  pi: "pi",
  muse: "muse",
};

export interface UsageResetWindow {
  readonly key: string;
  readonly provider: UsageProviderKind;
  readonly label: string;
  readonly start: string;
  readonly end: string;
  readonly modelIds: readonly string[];
}

/** These are provider time spans. Transcript records do not identify the subscription account. */
export function usageResetWindows(
  providers: readonly ServerProvider[],
  sources: UsageLimitSourceSnapshots,
  now: number,
): readonly UsageResetWindow[] {
  const limits = [
    ...providers
      .filter((provider) => provider.enabled)
      .map((provider) => ({ driver: provider.driver, limits: provider.usageLimits })),
    ...sources.flatMap((source) =>
      source.accounts.map((account) => ({ driver: account.driver, limits: account.usageLimits })),
    ),
  ];
  const windows = new Map<string, UsageResetWindow>();
  for (const entry of limits) {
    const provider = PROVIDER_BY_DRIVER[entry.driver];
    if (
      provider === undefined ||
      !entry.limits ||
      entry.limits.unavailable ||
      entry.limits.needsUsageAccess
    )
      continue;
    for (const window of entry.limits.windows) {
      const end = window.resetsAt ? Date.parse(window.resetsAt) : NaN;
      const duration = (window.windowDurationMins ?? 0) * 60_000;
      const start = end - duration;
      if (!Number.isFinite(end) || duration <= 0 || start > now || end <= now) continue;
      const modelIds = [...(window.modelIds ?? [])].sort();
      const key = JSON.stringify([provider, window.kind, start, end, modelIds]);
      windows.set(key, {
        key,
        provider,
        label: window.label,
        start: DateTime.formatIso(DateTime.makeUnsafe(start)),
        end: DateTime.formatIso(DateTime.makeUnsafe(end)),
        modelIds,
      });
    }
  }
  return [...windows.values()].sort(
    (a, b) => a.provider.localeCompare(b.provider) || a.start.localeCompare(b.start),
  );
}
