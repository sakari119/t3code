import { useAtomValue } from "@effect/atom-react";
import { createUsageDetailsViewAtomFamily } from "@t3tools/client-runtime/state/usageDetails";
import {
  type QuotaInspection,
  quotaInspectionWindow,
  inspectQuotaActivity,
  rankQuotaActivity,
} from "@t3tools/shared/usageQuotaAttribution";
import { formatTokens, formatUsd } from "@t3tools/shared/usageFormat";
import { useGT, useLocale } from "gt-react-native";
import { View } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { serverEnvironment } from "../../state/server";
import { environmentSession } from "../../state/session";
import { environmentPresentations } from "../../state/presentation";
import { usageProviderKind } from "./usageProviders";

const usageView = createUsageDetailsViewAtomFamily({
  server: serverEnvironment,
  presentations: environmentPresentations,
  sessions: environmentSession,
});

export function UsageQuotaAttribution(props: QuotaInspection) {
  const { atMs, environmentIds, pool } = props;
  const gt = useGT();
  const locale = useLocale();
  const window = quotaInspectionWindow(props);
  const state = useAtomValue(usageView(JSON.stringify({ environmentIds, ...window.input })));
  const driver = pool.members[0]?.account.driver;
  const provider = driver ? usageProviderKind(driver) : null;
  const { available, current, estimate, until } = inspectQuotaActivity(
    props,
    window,
    state,
    provider ?? undefined,
  );
  const amount = (value: { tokens: number; costUsd: number; reportedCostUsd?: number }) =>
    `${formatTokens(value.tokens, locale)} · ${formatUsd(value.costUsd, locale)}${(value.reportedCostUsd ?? 0) > 0 ? ` · ${formatUsd(value.reportedCostUsd ?? 0, locale)} ${gt`reported`}` : ""}`;
  const unavailable =
    estimate.kind === "unavailable"
      ? {
          scope: gt`Account or model scope cannot be matched to recorded usage.`,
          partial: gt`Quota estimate unavailable: some usage data is missing.`,
          current: gt`Quota estimate available after this hour completes.`,
          unpriced: gt`Quota estimate unavailable: some usage has no model price.`,
          history: gt`Quota estimate needs eight earlier hours with complete readings and priced usage.`,
          unstable: gt`Quota conversion varies too much for a useful estimate.`,
        }[estimate.reason]
      : null;
  return (
    <View className="gap-2 border-t border-border pt-2">
      <Text className="text-xs font-t3-medium text-foreground">{gt`Provider activity this hour`}</Text>
      <Text className="text-xs text-foreground-muted">
        {new Date(atMs).toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" })}
        {" – "}
        {new Date(until).toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" })}
      </Text>
      {!available ? (
        <Text className="text-xs text-foreground-muted">
          {state.loading ? gt`Loading usage…` : gt`Recorded usage unavailable.`}
        </Text>
      ) : (
        <>
          <Text className="text-xs text-foreground">
            {gt`Recorded tokens and model-price cost`}:{" "}
            {amount(current?.total ?? { tokens: 0, costUsd: 0 })}
          </Text>
          {[
            { label: gt`Projects`, rows: current?.projects },
            { label: gt`Chats`, rows: current?.chats },
          ].map(({ label, rows }) => (
            <View key={label} className="gap-1">
              <Text className="text-xs font-t3-medium text-foreground">{label}</Text>
              {rows && rows.size > 0 ? (
                rankQuotaActivity(rows)
                  .slice(0, 3)
                  .map((row) => (
                    <View key={row.key} className="flex-row gap-2">
                      <Text className="min-w-0 flex-1 text-xs text-foreground" numberOfLines={1}>
                        {row.title}
                      </Text>
                      <Text className="text-xs text-foreground">
                        {amount(row)}
                        {estimate.kind === "estimate"
                          ? ` · ~${(row.costUsd * estimate.quotaPerUsd).toFixed(1)}%`
                          : ""}
                      </Text>
                    </View>
                  ))
              ) : (
                <Text className="text-xs text-foreground-muted">{gt`No recorded activity.`}</Text>
              )}
            </View>
          ))}
          <Text className="text-xs text-foreground">
            {gt`Unassigned recorded activity`}:{" "}
            {amount(current?.unassigned ?? { tokens: 0, costUsd: 0 })}
          </Text>
          {(current?.total.unpricedTokens ?? 0) > 0 ? (
            <Text className="text-xs text-foreground">
              {gt`Unpriced tokens`}: {formatTokens(current?.total.unpricedTokens ?? 0, locale)}
            </Text>
          ) : null}
        </>
      )}
      {estimate.kind === "estimate" ? (
        <View className="gap-1 border-t border-border pt-2">
          <Text className="text-xs font-t3-medium text-foreground">{gt`Experimental quota estimate`}</Text>
          <Text className="text-xs text-foreground">
            {gt`Estimated recorded quota`}: ~{estimate.predicted.toFixed(1)}%
          </Text>
          <Text className="text-xs text-foreground">
            {gt`Estimated untracked quota`}: ~{estimate.residual.toFixed(1)}% (
            {estimate.residualLow.toFixed(1)}–{estimate.residualHigh.toFixed(1)}%)
          </Text>
          {estimate.overestimate > 0 ? (
            <Text className="text-xs text-foreground">{gt`The model exceeds observed quota by ${{ percent: estimate.overestimate.toFixed(1) }}%.`}</Text>
          ) : null}
          <Text className="text-xs text-foreground-muted">{gt`${{ rate: estimate.quotaPerUsd.toFixed(2) }}% quota per $1 model-price cost, from ${{ hours: estimate.samples }} earlier hours.`}</Text>
          <Text className="text-xs text-foreground-muted">{gt`Assumes calibration hours mostly contain tracked activity. The remainder can include missing logs, delayed readings, and model error.`}</Text>
        </View>
      ) : (
        <Text className="text-xs text-foreground-muted">{unavailable}</Text>
      )}
    </View>
  );
}
