import { useAtomValue } from "@effect/atom-react";
import { createUsageDetailsViewAtomFamily } from "@t3tools/client-runtime/state/usageDetails";
import { UsageDay, type EnvironmentId } from "@t3tools/contracts";
import type { QuotaGraphHistory } from "@t3tools/shared/usageLimitHistory";
import type { LimitPoolWindow } from "@t3tools/shared/usageLimits";
import {
  quotaActivityHours,
  rankQuotaActivity,
  estimateQuotaActivity,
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

export function UsageQuotaAttribution({
  pool,
  environmentIds,
  history,
  atMs,
  now,
  sinceMs,
  scopeEligible,
}: {
  readonly pool: LimitPoolWindow;
  readonly environmentIds: readonly EnvironmentId[];
  readonly history: QuotaGraphHistory;
  readonly atMs: number;
  readonly now: number;
  readonly sinceMs: number;
  readonly scopeEligible: boolean;
}) {
  const gt = useGT();
  const locale = useLocale();
  const hour = 3600000;
  const untilMs = Math.ceil((now + 1) / hour) * hour;
  const startMs = Math.floor(Math.max(sinceMs, untilMs - 30 * 86400000) / hour) * hour;
  const state = useAtomValue(
    usageView(
      JSON.stringify({
        environmentIds,
        sinceDay: UsageDay.make(new Date(startMs).toISOString().slice(0, 10)),
        untilDay: UsageDay.make(new Date(untilMs).toISOString().slice(0, 10)),
        sinceTime: new Date(startMs).toISOString(),
        untilTime: new Date(untilMs).toISOString(),
        timeZone: "UTC",
        resolution: "hour",
      }),
    ),
  );
  const environments = state.environments.filter((entry) =>
    environmentIds.includes(entry.environmentId),
  );
  const driver = pool.members[0]?.account.driver;
  const provider = driver ? usageProviderKind(driver) : null;
  const activity = quotaActivityHours(environments, provider ?? undefined);
  const available = provider !== null && atMs >= startMs && atMs < untilMs;
  const current = activity.hours.get(atMs);
  const estimate = estimateQuotaActivity({
    hours: activity.hours,
    history,
    atMs,
    now,
    scopeEligible: scopeEligible && provider !== null,
    partial:
      activity.partial ||
      !available ||
      environmentIds.length === 0 ||
      environments.length !== environmentIds.length ||
      state.failed.some((id) => environmentIds.includes(id)),
  });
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
        {new Date(atMs + hour).toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" })}
      </Text>
      {environments.length === 0 || !available ? (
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
