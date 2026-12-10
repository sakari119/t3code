import { useAtomValue } from "@effect/atom-react";
import type { UsageSummaryInput } from "@t3tools/contracts";
import type { UsageProviderKind } from "@t3tools/contracts";
import { createUsageAttributionAtomFamily } from "@t3tools/client-runtime/state/usage";
import {
  buildUsageAttribution,
  type AttributedUsageTotals,
} from "@t3tools/shared/usageAttribution";
import { formatTokens, formatUsd } from "@t3tools/shared/usageFormat";
import { AsyncResult } from "effect/reactivity";
import { useGT, useLocale } from "gt-react";

import { serverEnvironment } from "../../state/server";
import { UsageProjectTable } from "./UsageProjectTable";
import type { EnvironmentUsageStatus } from "../../state/usage";

const attributionAtom = createUsageAttributionAtomFamily(serverEnvironment);

export function UsageAttributionTree({
  input,
  environments,
  metric,
  hiddenProviders,
}: {
  readonly input: UsageSummaryInput;
  readonly environments: readonly EnvironmentUsageStatus[];
  readonly metric: "cost" | "tokens";
  readonly hiddenProviders: ReadonlySet<UsageProviderKind>;
}) {
  const gt = useGT();
  const locale = useLocale();
  const responses = useAtomValue(
    attributionAtom(
      JSON.stringify({
        input,
        environments: environments
          .filter((environment) => environment.canReadDiagnostics && environment.isConnected)
          .map(({ environmentId, label }) => ({ environmentId, label })),
      }),
    ),
  );
  const ready = responses.flatMap(({ environmentId, label, result }) => {
    const summary = AsyncResult.getOrElse(result, () => null);
    return summary ? [{ environmentId, label, summary }] : [];
  });
  const view = buildUsageAttribution(ready, hiddenProviders);
  const hasCoverage = ready.length > view.incompatibleEnvironmentIds.length;
  const format = (totals: AttributedUsageTotals) =>
    metric === "tokens"
      ? formatTokens(totals.tokens, locale)
      : totals.costUsd === 0 && totals.unpricedTokens > 0
        ? gt`Unpriced`
        : formatUsd(totals.costUsd, locale);
  return (
    <div className="space-y-4 text-sm">
      {responses
        .filter(
          ({ environmentId, result }) =>
            result._tag === "Failure" || view.incompatibleEnvironmentIds.includes(environmentId),
        )
        .map(({ environmentId, label }) => (
          <p
            key={environmentId}
            className="text-xs text-warning"
          >{gt`${{ environment: label }}: Thread usage unavailable.`}</p>
        ))}
      {responses.some(({ result }) => result.waiting) ||
      ready.some(({ summary }) =>
        summary.sources.some(
          (source) =>
            source.refreshing || source.status === "partial" || source.status === "failed",
        ),
      ) ? (
        <p className="text-xs text-muted-foreground">{gt`Partial usage`}</p>
      ) : null}
      <UsageProjectTable view={view} metric={metric} />
      {hasCoverage &&
      view.total.records === 0 &&
      !responses.some(({ result }) => result.waiting) ? (
        <p className="text-muted-foreground">{gt`No attributed activity in this window.`}</p>
      ) : null}
      {hasCoverage ? (
        <p className="border-t border-border pt-3 text-xs text-muted-foreground">{gt`Projects ${{ assigned: format(view.assigned) }} + Unassigned ${{ unassigned: format(view.unassigned) }} = Total ${{ total: format(view.total) }}`}</p>
      ) : null}
      {view.duplicateSources.length > 0 ? (
        <p className="text-xs text-muted-foreground">{gt`Shared transcript sources count once.`}</p>
      ) : null}
      {view.total.unpricedTokens > 0 ? (
        <p className="text-xs text-muted-foreground">{gt`* Unpriced tokens excluded.`}</p>
      ) : null}
    </div>
  );
}
