import { useState } from "react";
import { Pressable, View } from "react-native";
import { useGT, useLocale, useMessages } from "gt-react-native";
import type {
  UsageDetails,
  UsageDetailsAmount,
  UsageDetailsMetric,
  UsagePartKey,
} from "@t3tools/shared/usageDetailPresentation";
import {
  usageAgentTierColor,
  usageAgentTierLabel,
  usageTypeParts,
} from "@t3tools/shared/usageDetailPresentation";
import { formatTokens, formatUsd } from "@t3tools/shared/usageFormat";
import { AppText as Text } from "../../components/ui/AppText";
import { PROVIDER_LABEL, useProviderColors, useUsageMixColors } from "./usageProviders";

interface Part {
  readonly key: string;
  readonly label: string;
  readonly value: number;
  readonly color: string;
  readonly opacity?: number;
  readonly group?: string;
  readonly typeTotal?: number;
}
const amountOf = (amount: UsageDetailsAmount, metric: UsageDetailsMetric) =>
  metric === "cost" ? amount.costUsd : amount.tokens;

function BarRow({
  label,
  parts,
  metric,
  scaleTotal,
}: {
  readonly label: string;
  readonly parts: readonly Part[];
  readonly metric: UsageDetailsMetric;
  readonly scaleTotal: number;
}) {
  const gt = useGT();
  const locale = useLocale();
  const [selected, setSelected] = useState<string | null>(null);
  const total = parts.reduce((sum, part) => sum + part.value, 0);
  const groups = new Map<string, Part[]>();
  for (const part of parts.filter((part) => part.value > 0)) {
    const key = part.group ?? part.key;
    const group = groups.get(key);
    if (group) group.push(part);
    else groups.set(key, [part]);
  }
  const format = (value: number) =>
    metric === "cost" ? formatUsd(value, locale) : formatTokens(value, locale);
  const message = (part: Part) =>
    gt`${{ segment: part.label }}: ${{ value: format(part.value) }} · Bar total ${{ total: format(total) }}`;
  return (
    <View className="gap-1 py-2">
      <View className="flex-row items-center gap-2">
        <Text className="w-20 text-[10px] text-foreground-muted" numberOfLines={1}>
          {label}
        </Text>
        <View className="h-2 flex-1 flex-row gap-0.5 overflow-hidden rounded-full bg-foreground/10">
          {[...groups].map(([key, group]) => {
            const groupTotal = group.reduce((sum, part) => sum + part.value, 0);
            return (
              <View
                key={key}
                className="h-2 flex-row"
                style={{
                  width: `${scaleTotal > 0 ? (groupTotal / scaleTotal) * 100 : 0}%`,
                  flexShrink: 1,
                }}
              >
                {group.map((part) => (
                  <Pressable
                    key={part.key}
                    accessibilityRole="button"
                    accessibilityLabel={message(part)}
                    accessibilityState={{ selected: selected === part.key }}
                    onPress={() => setSelected(selected === part.key ? null : part.key)}
                    style={{
                      width: `${(part.value / groupTotal) * 100}%`,
                      minWidth: 1,
                      flexShrink: 1,
                      height: 8,
                      backgroundColor: part.color,
                      opacity: part.opacity ?? 1,
                    }}
                  />
                ))}
              </View>
            );
          })}
        </View>
      </View>
      {parts
        .filter((part) => part.key === selected)
        .map((part) => (
          <Text
            key={part.key}
            accessibilityLiveRegion="polite"
            className="text-[10px] text-foreground-muted"
          >
            {message(part)}
          </Text>
        ))}
    </View>
  );
}

function MetricSection({
  details,
  metric,
}: {
  readonly details: UsageDetails;
  readonly metric: UsageDetailsMetric;
}) {
  const gt = useGT();
  const locale = useLocale();
  const m = useMessages();
  const providerColors = useProviderColors();
  const mix = useUsageMixColors();
  const groupColors = [
    providerColors.codex,
    providerColors.claude,
    providerColors.opencode,
    providerColors.pi,
    providerColors.antigravity,
    providerColors.muse,
  ];
  const colors = { ...mix, unallocated: mix.other };
  const labels: Record<UsagePartKey, string> = {
    input: gt`Input`,
    cacheRead: gt`Cache read`,
    cacheWrite: gt`Cache write`,
    output: gt`Output`,
    unallocated: gt`Unallocated`,
  };
  const total = amountOf(details.total, metric);
  const format = (value: number) =>
    metric === "cost" ? formatUsd(value, locale) : formatTokens(value, locale);
  const typeParts = (amount: UsageDetailsAmount, color?: string): readonly Part[] =>
    usageTypeParts(amount, metric).map((part) => ({
      ...part,
      label: labels[part.key],
      color: color ?? colors[part.key],
      opacity: color
        ? { input: 0.6, cacheRead: 0.3, cacheWrite: 0.72, output: 1, unallocated: 0.44 }[part.key]
        : 1,
    }));
  const parts = usageTypeParts(details.total, metric);
  const cache = (parts[1]?.value ?? 0) + (parts[2]?.value ?? 0);
  const groups = [
    ...(details.reasoningEfforts.length > 1
      ? [{ key: "reasoning", label: gt`Reasoning`, rows: details.reasoningEfforts }]
      : []),
    ...(details.models.length > 1
      ? [{ key: "models", label: gt`Models`, rows: details.models }]
      : []),
  ];
  return (
    <View>
      <Text className="text-xs font-t3-medium text-foreground">
        {metric === "cost" ? gt`Cost` : gt`Tokens`}{" "}
        {metric === "cost" && total === 0 && details.total.unpricedTokens > 0
          ? gt`Unpriced`
          : format(total)}
      </Text>
      <Text
        className="pt-1 text-[10px] text-foreground-muted"
        numberOfLines={1}
      >{gt`Input ${{ input: format(parts[0]?.value ?? 0) }} · Cache ${{ cache: format(cache) }} · Out ${{ output: format(parts[3]?.value ?? 0) }}`}</Text>
      <BarRow
        label={gt`Total`}
        parts={typeParts(details.total)}
        metric={metric}
        scaleTotal={total}
      />
      {details.providers.map((row) => (
        <BarRow
          key={row.key}
          label={row.provider ? PROVIDER_LABEL[row.provider] : row.label}
          parts={typeParts(row.totals, row.provider ? providerColors[row.provider] : undefined)}
          metric={metric}
          scaleTotal={total}
        />
      ))}
      {details.agentTiers.some((tier) => tier.depth !== 0 && tier.totals.records > 0) ? (
        <BarRow
          label={gt`Agents`}
          parts={details.agentTiers.map((tier) => ({
            key: String(tier.depth),
            label: usageAgentTierLabel(tier.depth, m),
            value: amountOf(tier.totals, metric),
            color: usageAgentTierColor(tier.depth),
          }))}
          metric={metric}
          scaleTotal={total}
        />
      ) : null}
      {groups.map((group) => (
        <BarRow
          key={group.key}
          label={group.label}
          parts={group.rows.map((row, index) => ({
            key: row.key,
            label: row.label === "Unknown" ? gt`Unknown` : row.label,
            value: amountOf(row.totals, metric),
            color:
              group.key === "models" && "provider" in row && row.provider
                ? providerColors[row.provider]
                : (groupColors[index % groupColors.length] ?? providerColors.codex),
            opacity: group.key === "models" ? 1 - (index % 4) * 0.13 : 1,
          }))}
          metric={metric}
          scaleTotal={total}
        />
      ))}
    </View>
  );
}

export function UsageDetailsBars({ details }: { readonly details: UsageDetails }) {
  const gt = useGT();
  const locale = useLocale();
  return (
    <View className="gap-3 py-3">
      <MetricSection details={details} metric="cost" />
      <View className="h-px bg-border" />
      <MetricSection details={details} metric="tokens" />
      {details.total.unpricedTokens > 0 ? (
        <Text className="text-[10px] text-foreground-muted">{gt`${{ tokens: formatTokens(details.total.unpricedTokens, locale) }} unpriced tokens`}</Text>
      ) : null}
      {details.total.tokenTypes.reasoningTokens > 0 ? (
        <Text className="text-[10px] text-foreground-muted">{gt`${{ tokens: formatTokens(details.total.tokenTypes.reasoningTokens, locale) }} reasoning tokens included in output`}</Text>
      ) : null}
    </View>
  );
}
