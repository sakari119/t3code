import { useState } from "react";
import { Text, View } from "nitro-ui-renderer";
import { msg } from "gt-i18n";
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
import { useFormattingLocale, useMessages } from "../../i18n/messages.ts";
import { Pressable } from "../../ui/Pressable.tsx";
import { useTheme } from "../../ui/theme.ts";
import { useProviderColors, useUsageMixColors } from "./usageColors.ts";
import { PROVIDER_LABEL } from "./usageProviders.ts";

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
  const m = useMessages();
  const locale = useFormattingLocale();
  const theme = useTheme();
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
    m(
      msg`${{ segment: part.label }}: ${{ value: format(part.value) }} · Bar total ${{ total: format(total) }}`,
    );
  return (
    <View layout={{ gap: 4, paddingTop: 8, paddingBottom: 8 }}>
      <View layout={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Text layout={{ width: 80 }} fontSize={10} color={theme.secondary} numberOfLines={1}>
          {label}
        </Text>
        <View
          layout={{ height: 8, flex: 1, flexDirection: "row", gap: 2, overflow: "hidden" }}
          style={{ background: theme.separator, cornerRadius: 4 }}
        >
          {[...groups].map(([key, group]) => (
            <View
              key={key}
              layout={{
                flex: group.reduce((sum, part) => sum + part.value, 0),
                height: 8,
                flexDirection: "row",
              }}
            >
              {group.map((part) => (
                <Pressable
                  key={part.key}
                  onPress={() => setSelected(selected === part.key ? null : part.key)}
                  layout={{ flex: part.value, height: 8 }}
                  style={{ background: part.color, opacity: part.opacity ?? 1 }}
                />
              ))}
            </View>
          ))}
          {scaleTotal > total ? <View layout={{ flex: scaleTotal - total }} /> : null}
        </View>
      </View>
      {parts
        .filter((part) => part.key === selected)
        .map((part) => (
          <Text key={part.key} fontSize={10} color={theme.secondary}>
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
  const m = useMessages();
  const locale = useFormattingLocale();
  const theme = useTheme();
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
    input: m(msg("Input")),
    cacheRead: m(msg("Cache read")),
    cacheWrite: m(msg("Cache write")),
    output: m(msg("Output")),
    unallocated: m(msg("Unallocated")),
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
      ? [{ key: "reasoning", label: m(msg("Reasoning")), rows: details.reasoningEfforts }]
      : []),
    ...(details.models.length > 1
      ? [{ key: "models", label: m(msg("Models")), rows: details.models }]
      : []),
  ];
  return (
    <View>
      <Text fontSize={12} fontWeight="semibold" color={theme.foreground}>
        {metric === "cost" ? m(msg("Cost")) : m(msg("Tokens"))}{" "}
        {metric === "cost" && total === 0 && details.total.unpricedTokens > 0
          ? m(msg("Unpriced"))
          : format(total)}
      </Text>
      <Text fontSize={10} color={theme.secondary} numberOfLines={1}>
        {m(
          msg`Input ${{ input: format(parts[0]?.value ?? 0) }} · Cache ${{ cache: format(cache) }} · Out ${{ output: format(parts[3]?.value ?? 0) }}`,
        )}
      </Text>
      <BarRow
        label={m(msg("Total"))}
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
          label={m(msg("Agents"))}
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
            label: row.label === "Unknown" ? m(msg("Unknown")) : row.label,
            value: amountOf(row.totals, metric),
            color:
              group.key === "models" && "provider" in row && row.provider
                ? providerColors[row.provider]
                : (groupColors[index % groupColors.length] ?? theme.foreground),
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
  const m = useMessages();
  const locale = useFormattingLocale();
  const theme = useTheme();
  return (
    <View layout={{ gap: 12, paddingTop: 12, paddingBottom: 12 }}>
      <MetricSection details={details} metric="cost" />
      <View layout={{ height: 1 }} style={{ background: theme.separator }} />
      <MetricSection details={details} metric="tokens" />
      {details.total.unpricedTokens > 0 ? (
        <Text fontSize={10} color={theme.secondary}>
          {m(
            msg`${{ tokens: formatTokens(details.total.unpricedTokens, locale) }} unpriced tokens`,
          )}
        </Text>
      ) : null}
      {details.total.tokenTypes.reasoningTokens > 0 ? (
        <Text fontSize={10} color={theme.secondary}>
          {m(
            msg`${{ tokens: formatTokens(details.total.tokenTypes.reasoningTokens, locale) }} reasoning tokens included in output`,
          )}
        </Text>
      ) : null}
    </View>
  );
}
