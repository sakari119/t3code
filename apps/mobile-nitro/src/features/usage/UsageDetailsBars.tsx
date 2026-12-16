import { useState } from "react";
import { Text, View } from "nitro-ui-renderer";
import { msg } from "gt-i18n";
import {
  mobileUsageMetric,
  type UsageBarPart as Part,
  type UsageDetails,
  type UsageDetailsMetric,
} from "@t3tools/shared/usageDetailPresentation";
import { formatTokens, formatUsd } from "@t3tools/shared/usageFormat";
import { useFormattingLocale, useMessages } from "../../i18n/messages.ts";
import { Pressable } from "../../ui/Pressable.tsx";
import { useTheme } from "../../ui/theme.ts";
import { useProviderColors, useUsageMixColors } from "./usageColors.ts";
import { PROVIDER_LABEL } from "./usageProviders.ts";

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
  const format = (value: number) =>
    metric === "cost" ? formatUsd(value, locale) : formatTokens(value, locale);
  const message = (part: Part) =>
    m(
      msg`${{ segment: part.label }}: ${{ value: format(part.value) }} · Bar total ${{ total: format(total) }}`,
    );
  return (
    <View layout={{ gap: 4 }}>
      <View layout={{ height: 12, flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Text
          layout={{ width: 80 }}
          fontSize={10}
          lineHeight={12}
          color={theme.secondary}
          numberOfLines={1}
        >
          {label}
        </Text>
        <View
          layout={{ height: 8, flex: 1, flexDirection: "row", overflow: "hidden" }}
          style={{ background: theme.separator, cornerRadius: 4 }}
        >
          {parts
            .filter((part) => part.value > 0)
            .map((part) => (
              <Pressable
                key={part.key}
                onPress={() => setSelected(selected === part.key ? null : part.key)}
                layout={{ flex: part.value, height: 8 }}
                style={{ background: part.color, opacity: part.opacity ?? 1 }}
              />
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
