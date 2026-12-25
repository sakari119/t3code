import type { ServerProvider } from "@t3tools/contracts/server";
import type { UsageLimitSourceSnapshots } from "@t3tools/contracts/providerUsageLimits";
import type { UsageProviderKind } from "@t3tools/contracts/usage";
import type { buildUsageDetails } from "./usageDetails.ts";
import * as DateTime from "effect/DateTime";
import { mSource, msg, type M } from "gt-i18n";

export type UsageDetails = ReturnType<typeof buildUsageDetails>;
export type UsageDetailsAmount = UsageDetails["total"];
export type UsageDetailsMetric = "cost" | "tokens";
export type UsagePartKey = "input" | "cacheRead" | "cacheWrite" | "output" | "unallocated";

export function usageAgentTierLabel(depth: number | null, resolve: M = mSource): string {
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

export function usageGrayShade(depth: number | null): string {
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

export interface UsageBarPart {
  readonly key: string;
  readonly label: string;
  readonly value: number;
  readonly color: string;
  readonly opacity?: number;
}

export function mobileUsageMetric(
  details: UsageDetails,
  metric: UsageDetailsMetric,
  m: M,
  providerLabels: Record<UsageProviderKind, string>,
  providerColors: Record<UsageProviderKind, string>,
  mix: Record<Exclude<UsagePartKey, "unallocated"> | "other", string>,
) {
  const amountOf = (amount: UsageDetailsAmount) =>
    metric === "cost" ? amount.costUsd : amount.tokens;
  const labels = {
    input: m(msg("Input")),
    cacheRead: m(msg("Cache read")),
    cacheWrite: m(msg("Cache write")),
    output: m(msg("Output")),
    unallocated: m(msg("Unallocated")),
  };
  const colors = { ...mix, unallocated: mix.other };
  const typeParts = (amount: UsageDetailsAmount, color?: string) =>
    usageTypeParts(amount, metric).map((part) => ({
      ...part,
      label: labels[part.key],
      color: color ?? colors[part.key],
      opacity: color
        ? { input: 0.6, cacheRead: 0.3, cacheWrite: 0.72, output: 1, unallocated: 0.44 }[part.key]
        : 1,
    }));
  const parts = typeParts(details.total);
  const rows: { key: string; label: string; parts: UsageBarPart[] }[] = [
    { key: "total", label: m(msg("Total")), parts },
  ];
  for (const row of details.providers)
    rows.push({
      key: "provider:" + row.key,
      label: row.provider ? providerLabels[row.provider] : row.label,
      parts: typeParts(row.totals, row.provider ? providerColors[row.provider] : undefined),
    });
  if (details.agentTiers.some((tier) => tier.depth !== 0 && tier.totals.records > 0))
    rows.push({
      key: "agents",
      label: m(msg("Agents")),
      parts: details.agentTiers.map((tier) => ({
        key: String(tier.depth),
        label: usageAgentTierLabel(tier.depth, m),
        value: amountOf(tier.totals),
        color: usageGrayShade(tier.depth),
      })),
    });
  for (const group of [
    { key: "reasoning", label: m(msg("Reasoning")), items: details.reasoningEfforts },
    { key: "models", label: m(msg("Models")), items: details.models },
  ]) {
    if (group.items.length <= 1) continue;
    rows.push({
      key: group.key,
      label: group.label,
      parts: group.items.map((row, index) => ({
        key: row.key,
        label: row.label === "Unknown" ? m(msg("Unknown")) : row.label,
        value: amountOf(row.totals),
        color:
          group.key === "models" && "provider" in row && row.provider
            ? providerColors[row.provider]
            : usageGrayShade(index),
        opacity: group.key === "models" ? 1 - (index % 4) * 0.13 : 1,
      })),
    });
  }
  return {
    rows,
    total: amountOf(details.total),
    parts,
    cache: (parts[1]?.value ?? 0) + (parts[2]?.value ?? 0),
  };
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
