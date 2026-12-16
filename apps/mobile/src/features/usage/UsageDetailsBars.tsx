import { useState } from "react";
import { Pressable, View } from "react-native";
import { useGT, useLocale, useMessages } from "gt-react-native";
import {
  mobileUsageMetric,
  type UsageBarPart as Part,
  type UsageDetails,
  type UsageDetailsMetric,
} from "@t3tools/shared/usageDetailPresentation";
import { formatTokens, formatUsd } from "@t3tools/shared/usageFormat";
import { AppText as Text } from "../../components/ui/AppText";
import { PROVIDER_LABEL, useProviderColors, useUsageMixColors } from "./usageProviders";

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
  const format = (value: number) =>
    metric === "cost" ? formatUsd(value, locale) : formatTokens(value, locale);
  const message = (part: Part) =>
    gt`${{ segment: part.label }}: ${{ value: format(part.value) }} · Bar total ${{ total: format(total) }}`;
  return (
    <View className="gap-1">
      <View className="flex-row items-center gap-2">
        <Text className="w-20 text-[10px] leading-3 text-foreground-muted" numberOfLines={1}>
          {label}
        </Text>
        <View className="h-2 flex-1 flex-row overflow-hidden rounded-full bg-foreground/10">
          {parts
            .filter((part) => part.value > 0)
            .map((part) => (
              <Pressable
                key={part.key}
                accessibilityRole="button"
                accessibilityLabel={message(part)}
                accessibilityState={{ selected: selected === part.key }}
                onPress={() => setSelected(selected === part.key ? null : part.key)}
                style={{
                  width: `${scaleTotal > 0 ? (part.value / scaleTotal) * 100 : 0}%`,
                  minWidth: 1,
                  flexShrink: 1,
                  height: 8,
                  backgroundColor: part.color,
                  opacity: part.opacity ?? 1,
                }}
              />
            ))}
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
  const { rows, total, parts, cache } = mobileUsageMetric(
    details,
    metric,
    m,
    PROVIDER_LABEL,
    providerColors,
    mix,
  );
  const format = (value: number) =>
    metric === "cost" ? formatUsd(value, locale) : formatTokens(value, locale);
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
      {rows.map((row) => (
        <BarRow
          key={row.key}
          label={row.label}
          parts={row.parts}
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
