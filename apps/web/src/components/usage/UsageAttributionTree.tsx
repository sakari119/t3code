import { useAtomValue } from "@effect/atom-react";
import type { UsageSummaryInput } from "@t3tools/contracts";
import type { UsageProviderKind } from "@t3tools/contracts";
import { createUsageAttributionAtomFamily } from "@t3tools/client-runtime/state/usage";
import {
  buildUsageAttribution,
  type AttributedUsageTotals,
  type UsageSubjectTotals,
} from "@t3tools/shared/usageAttribution";
import { formatTokens, formatUsd } from "@t3tools/shared/usageFormat";
import { AsyncResult } from "effect/reactivity";
import { useGT, useLocale } from "gt-react";
import type { ReactNode } from "react";

import { serverEnvironment } from "../../state/server";
import { UsageDetailsDisclosure } from "./UsageDetailsDisclosure";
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
  const sort = (a: UsageSubjectTotals, b: UsageSubjectTotals) =>
    metric === "tokens"
      ? b.inclusive.tokens - a.inclusive.tokens
      : b.inclusive.costUsd - a.inclusive.costUsd;
  const projects = [...view.projects].sort((a, b) =>
    metric === "tokens" ? b.totals.tokens - a.totals.tokens : b.totals.costUsd - a.totals.costUsd,
  );
  const projectTitles = new Map(
    projects.flatMap((project) =>
      project.subjects.map((row) => [
        JSON.stringify([row.environmentId, row.subject.projectId]),
        project.title,
      ]),
    ),
  );
  const renderRow = (
    row: UsageSubjectTotals,
    ancestors: ReadonlySet<string>,
    linked = false,
  ): ReactNode => {
    if (ancestors.has(row.key)) return null;
    const path = new Set([...ancestors, row.key]);
    const children = row.children
      .flatMap((key) => {
        const child = view.subjects.get(key);
        return child && (child.inclusive.records > 0 || child.missingChildren > 0) ? [child] : [];
      })
      .sort(sort);
    const subagents = {
      tokens: row.inclusive.tokens - row.direct.tokens,
      costUsd: row.inclusive.costUsd - row.direct.costUsd,
      unpricedTokens: row.inclusive.unpricedTokens - row.direct.unpricedTokens,
      records: row.inclusive.records - row.direct.records,
    };
    return (
      <details key={row.key} className="border-t border-border/50">
        <summary className="cursor-pointer py-3 marker:text-muted-foreground">
          <span className="ml-1 inline-grid w-[calc(100%-1.5rem)] grid-cols-[minmax(0,1fr)_auto] items-baseline gap-3 sm:grid-cols-[minmax(0,1fr)_5rem_5rem_5rem]">
            <span className="min-w-0">
              <span className="block truncate text-foreground">
                {row.subject.title || gt`Untitled`}
              </span>
              {linked ? (
                <span className="text-xs text-muted-foreground">{gt`In ${{ project: projectTitles.get(JSON.stringify([row.environmentId, row.subject.projectId])) ?? row.subject.projectId }}`}</span>
              ) : null}
              {row.missingChildren > 0 ? (
                <span className="block text-xs text-warning">{gt`Some linked usage is unavailable.`}</span>
              ) : null}
            </span>
            <span className="hidden text-right text-muted-foreground tabular-nums sm:block">
              {format(row.direct)}
            </span>
            <span className="hidden text-right text-muted-foreground tabular-nums sm:block">
              {format(subagents)}
            </span>
            <span className="text-right font-medium text-foreground tabular-nums">
              {format(row.inclusive)}
              {row.inclusive.unpricedTokens > 0 ? " *" : ""}
            </span>
          </span>
        </summary>
        <div className="ml-4 border-l border-border pl-4">
          <UsageDetailsDisclosure view={view} selection={{ kind: "subject", key: row.key }} />
          <p className="pb-3 text-xs text-muted-foreground">{gt`Direct: ${{ direct: format(row.direct) }} · Subagents: ${{ subagents: format(subagents) }} · Total: ${{ total: format(row.inclusive) }}`}</p>
          {row.linked.records > 0 ? (
            <p className="pb-3 text-xs text-muted-foreground">{gt`Linked ${{ amount: format(row.linked) }}`}</p>
          ) : null}
          {children.map((child) =>
            renderRow(
              child,
              path,
              child.environmentId !== row.environmentId ||
                child.subject.projectId !== row.subject.projectId,
            ),
          )}
        </div>
      </details>
    );
  };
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
      <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-3 border-b border-border pb-2 text-xs text-muted-foreground sm:grid-cols-[minmax(0,1fr)_5rem_5rem_5rem]">
        <span>{gt`Project`}</span>
        <span className="hidden text-right sm:block">{gt`Direct`}</span>
        <span className="hidden text-right sm:block">{gt`Subagents`}</span>
        <span className="text-right">{gt`Total`}</span>
      </div>
      {projects.map((project) => {
        const owned = new Set(project.subjects.map((row) => row.key));
        const nested = new Set(
          project.subjects.flatMap((row) => row.children.filter((key) => owned.has(key))),
        );
        const roots = project.subjects
          .filter(
            (row) => !nested.has(row.key) && (row.inclusive.records > 0 || row.missingChildren > 0),
          )
          .sort(sort);
        return (
          <details key={project.key} open className="rounded-lg border border-border px-3">
            <summary className="cursor-pointer py-3 font-medium text-foreground">
              <span className="ml-1 inline-flex w-[calc(100%-1.5rem)] justify-between gap-3">
                <span>
                  {project.title}
                  <span className="ml-2 text-xs font-normal text-muted-foreground">
                    {project.environmentLabel}
                  </span>
                </span>
                <span className="tabular-nums">{format(project.totals)}</span>
              </span>
            </summary>
            {project.subjects[0] ? (
              <UsageDetailsDisclosure
                view={view}
                selection={{
                  kind: "project",
                  projects: [
                    {
                      environmentId: project.environmentId,
                      projectId: project.subjects[0].subject.projectId,
                    },
                  ],
                }}
              />
            ) : null}
            {(roots.length
              ? roots
              : project.subjects.filter((row) => row.direct.records > 0).sort(sort)
            ).map((row) => renderRow(row, new Set()))}
          </details>
        );
      })}
      {view.unassigned.records > 0 ? (
        <p className="flex justify-between gap-4">
          <span>{gt`Unassigned usage`}</span>
          <span className="tabular-nums">{format(view.unassigned)}</span>
        </p>
      ) : null}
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
