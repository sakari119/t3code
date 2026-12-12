import type { EnvironmentId } from "@t3tools/contracts";
import { UsageDay } from "@t3tools/contracts";
import type { QuotaGraphHistory } from "@t3tools/shared/usageLimitHistory";
import {
  quotaActivityHours,
  rankQuotaActivity,
  estimateQuotaActivity,
} from "@t3tools/shared/usageQuotaAttribution";
import { formatTokens, formatUsd } from "@t3tools/shared/usageFormat";
import type { LimitPoolWindow } from "@t3tools/shared/usageLimits";
import { useGT, useLocale } from "gt-react";
import { useUsageDetailsView } from "../../state/usageDetails";
import { PROVIDER_ORDER, PROVIDER_PRESENTATION } from "./usageProviders";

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
  const hour = 3_600_000;
  const untilMs = Math.ceil((now + 1) / hour) * hour;
  const startMs = Math.floor(Math.max(sinceMs, untilMs - 30 * 86400000) / hour) * hour;
  const state = useUsageDetailsView(
    {
      sinceDay: UsageDay.make(new Date(startMs).toISOString().slice(0, 10)),
      untilDay: UsageDay.make(new Date(untilMs).toISOString().slice(0, 10)),
      sinceTime: new Date(startMs).toISOString(),
      untilTime: new Date(untilMs).toISOString(),
      timeZone: "UTC",
      resolution: "hour",
    },
    environmentIds,
  );
  const environments = state.environments.filter((entry) =>
    environmentIds.includes(entry.environmentId),
  );
  const driver = pool.members[0]?.account.driver;
  const provider = PROVIDER_ORDER.find((kind) => PROVIDER_PRESENTATION[kind].driverKind === driver);
  const activity = quotaActivityHours(environments, provider);
  const available = provider !== undefined && atMs >= startMs && atMs < untilMs;
  const current = activity.hours.get(atMs);
  const estimate = estimateQuotaActivity({
    hours: activity.hours,
    history,
    atMs,
    now,
    scopeEligible: scopeEligible && provider !== undefined,
    partial:
      activity.partial ||
      !available ||
      environmentIds.length === 0 ||
      environments.length !== environmentIds.length ||
      state.failed.some((id) => environmentIds.includes(id)),
  });
  const amount = (value: { tokens: number; costUsd: number; reportedCostUsd?: number }) =>
    `${formatTokens(value.tokens, locale)} · ${formatUsd(value.costUsd, locale)}${(value.reportedCostUsd ?? 0) > 0 ? ` · ${formatUsd(value.reportedCostUsd ?? 0, locale)} ${gt`reported`}` : ""}`;
  const estimateUnavailable =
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
    <div className="mt-2 space-y-2 border-t border-border pt-2">
      <div className="font-medium">{gt`Provider activity this hour`}</div>
      <div className="text-muted-foreground">
        {new Date(atMs).toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" })}
        {" – "}
        {new Date(atMs + hour).toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" })}
      </div>
      {environments.length === 0 || !available ? (
        <div>{state.loading ? gt`Loading usage…` : gt`Recorded usage unavailable.`}</div>
      ) : (
        <>
          <div>
            {gt`Recorded tokens and model-price cost`}:{" "}
            {amount(current?.total ?? { tokens: 0, costUsd: 0 })}
          </div>
          {[
            { label: gt`Projects`, rows: current?.projects },
            { label: gt`Chats`, rows: current?.chats },
          ].map(({ label, rows }) => (
            <div key={label}>
              <div className="font-medium">{label}</div>
              {rows && rows.size > 0 ? (
                rankQuotaActivity(rows)
                  .slice(0, 3)
                  .map((row) => (
                    <div key={row.key} className="flex gap-2">
                      <span className="min-w-0 flex-1 break-words">
                        {row.title}{" "}
                        <span className="text-muted-foreground">· {row.environment}</span>
                      </span>
                      <span className="shrink-0 tabular-nums">
                        {amount(row)}
                        {estimate.kind === "estimate"
                          ? ` · ~${(row.costUsd * estimate.quotaPerUsd).toFixed(1)}%`
                          : ""}
                      </span>
                    </div>
                  ))
              ) : (
                <div className="text-muted-foreground">{gt`No recorded activity.`}</div>
              )}
            </div>
          ))}
          <div>
            {gt`Unassigned recorded activity`}:{" "}
            {amount(current?.unassigned ?? { tokens: 0, costUsd: 0 })}
          </div>
          {(current?.total.unpricedTokens ?? 0) > 0 ? (
            <div>
              {gt`Unpriced tokens`}: {formatTokens(current?.total.unpricedTokens ?? 0, locale)}
            </div>
          ) : null}
        </>
      )}
      {estimate.kind === "estimate" ? (
        <div className="space-y-1 border-t border-border pt-2">
          <div className="font-medium">{gt`Experimental quota estimate`}</div>
          <div>
            {gt`Estimated recorded quota`}: ~{estimate.predicted.toFixed(1)}%
          </div>
          <div>
            {gt`Estimated untracked quota`}: ~{estimate.residual.toFixed(1)}% (
            {estimate.residualLow.toFixed(1)}–{estimate.residualHigh.toFixed(1)}%)
          </div>
          {estimate.overestimate > 0 ? (
            <div>{gt`The model exceeds observed quota by ${{ percent: estimate.overestimate.toFixed(1) }}%.`}</div>
          ) : null}
          <div className="text-muted-foreground">{gt`${{ rate: estimate.quotaPerUsd.toFixed(2) }}% quota per $1 model-price cost, from ${{ hours: estimate.samples }} earlier hours.`}</div>
          <div className="text-muted-foreground">{gt`Assumes calibration hours mostly contain tracked activity. The remainder can include missing logs, delayed readings, and model error.`}</div>
        </div>
      ) : (
        <div className="text-muted-foreground">{estimateUnavailable}</div>
      )}
    </div>
  );
}
