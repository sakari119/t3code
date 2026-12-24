import { useState } from "react";
import { Dialog, DialogPopup, DialogHeader, DialogTitle, DialogPanel } from "../ui/dialog";
import {
  type QuotaInspection,
  quotaWindowHours,
  quotaInspectionWindow,
  inspectQuotaActivity,
  rankQuotaActivity,
} from "@t3tools/shared/usageQuotaAttribution";
import { formatTokens, formatUsd } from "@t3tools/shared/usageFormat";
import { useGT, useLocale } from "gt-react";
import { useUsageDetailsView } from "../../state/usageDetails";
import { PROVIDER_ORDER, PROVIDER_PRESENTATION } from "./usageProviders";

export function UsageQuotaAttribution(
  props: QuotaInspection & { readonly title: string; readonly onClose: () => void },
) {
  const [hours, setHours] = useState<(typeof quotaWindowHours)[number]>(1);
  const { environmentIds, pool } = props;
  const gt = useGT();
  const locale = useLocale();
  const window = quotaInspectionWindow(props, hours);
  const time = (at: number) =>
    new Date(at).toLocaleString(locale, {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });
  const state = useUsageDetailsView(window.input, environmentIds);
  const driver = pool.members[0]?.account.driver;
  const provider = PROVIDER_ORDER.find((kind) => PROVIDER_PRESENTATION[kind].driverKind === driver);
  const { available, current, estimate, until } = inspectQuotaActivity(
    props,
    window,
    state,
    provider ?? undefined,
  );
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
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
    >
      <DialogPopup className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{props.title}</DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <div className="space-y-3 text-sm">
            <div className="flex gap-1">
              {quotaWindowHours.map((value) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={hours === value}
                  className="flex-1 rounded-md border py-1 hover:bg-muted aria-pressed:bg-accent"
                  onClick={() => setHours(value)}
                >{gt`${{ hours: value }}h`}</button>
              ))}
            </div>
            <div className="space-y-2">
              <div className="font-medium">
                {hours === 1 ? gt`Provider activity this hour` : gt`Usage`}
              </div>
              <div className="text-muted-foreground">
                {time(window.startMs)} – {time(until)}
              </div>
              {!available ? (
                <div>{state.loading ? gt`Loading usage…` : gt`Recorded usage unavailable.`}</div>
              ) : (
                <>
                  <div>
                    {gt`Recorded tokens and model-price cost`}: {amount(current.total)}
                  </div>
                  {[
                    { label: gt`Chats`, rows: current.chats },
                    { label: gt`Projects`, rows: current.projects },
                  ].map(({ label, rows }) => (
                    <div key={label}>
                      <div className="font-medium">{label}</div>
                      {rows.size > 0 ? (
                        rankQuotaActivity(rows).map((row) => (
                          <div key={row.key} className="flex gap-2">
                            <span className="min-w-0 flex-1 break-words">
                              {row.title}{" "}
                              <span className="text-muted-foreground">· {row.environment}</span>
                            </span>
                            <span className="max-w-[60%] text-right tabular-nums">
                              {amount(row)} · {gt`Tokens`}{" "}
                              {current.total.tokens
                                ? ((row.tokens / current.total.tokens) * 100).toFixed(1)
                                : 0}
                              %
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
                    {gt`Unassigned recorded activity`}: {amount(current.unassigned)}
                  </div>
                  {current.total.unpricedTokens > 0 ? (
                    <div>
                      {gt`Unpriced tokens`}: {formatTokens(current.total.unpricedTokens, locale)}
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
          </div>
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}
