import { useAtomValue } from "@effect/atom-react";
import { createUsageAttributionAtomFamily } from "@t3tools/client-runtime/state/usage";
import type { UsageSummaryInput } from "@t3tools/contracts";
import {
  buildUsageAttribution,
  type AttributedUsageTotals,
  type UsageSubjectTotals,
} from "@t3tools/shared/usageAttribution";
import { formatTokens, formatUsd } from "@t3tools/shared/usageFormat";
import { AsyncResult } from "effect/reactivity";
import { useGT, useLocale } from "gt-react-native";
import { useState, type ReactNode } from "react";
import { Pressable, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { serverEnvironment } from "../../state/server";
import { buildUsageDetails } from "@t3tools/shared/usageDetails";
import { UsageDetailsBars } from "./UsageDetailsBars";
import type { EnvironmentUsageStatus } from "../../state/usage";

const attributionAtom = createUsageAttributionAtomFamily(serverEnvironment);

export function UsageAttributionTree({
  input,
  environments,
  metric,
}: {
  readonly input: UsageSummaryInput;
  readonly environments: readonly EnvironmentUsageStatus[];
  readonly metric: "cost" | "tokens";
}) {
  const gt = useGT();
  const locale = useLocale();
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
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
  const view = buildUsageAttribution(ready);
  const hasCoverage = ready.length > view.incompatibleEnvironmentIds.length;
  const cost = (totals: AttributedUsageTotals) =>
    totals.costUsd === 0 && totals.unpricedTokens > 0
      ? gt`Unpriced`
      : formatUsd(totals.costUsd, locale);
  const format = (totals: AttributedUsageTotals) =>
    metric === "tokens" ? formatTokens(totals.tokens, locale) : cost(totals);
  const amount = (totals: AttributedUsageTotals) =>
    metric === "tokens" ? totals.tokens : totals.costUsd;
  const toggle = (key: string) =>
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  const renderRow = (
    row: UsageSubjectTotals,
    ancestors: ReadonlySet<string>,
    parentTotal: number,
    linked = false,
  ): ReactNode => {
    if (ancestors.has(row.key)) return null;
    const path = new Set([...ancestors, row.key]);
    const contribution = amount(row.inclusive) - (ancestors.size ? 0 : amount(row.linked));
    const share =
      parentTotal > 0 ? Math.min(100, Math.max(0, (100 * contribution) / parentTotal)) : null;
    const subagents = {
      tokens: row.inclusive.tokens - row.direct.tokens,
      costUsd: row.inclusive.costUsd - row.direct.costUsd,
      unpricedTokens: row.inclusive.unpricedTokens - row.direct.unpricedTokens,
      records: row.inclusive.records - row.direct.records,
    };
    return (
      <View key={row.key} className="border-t border-border py-2">
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: expanded.has(row.key) }}
          onPress={() => toggle(row.key)}
          className="min-h-11 flex-row items-center gap-3"
        >
          <Text className="min-w-0 flex-1 text-sm text-foreground">
            {expanded.has(row.key) ? "▾ " : "▸ "}
            {row.subject.title || gt`Untitled`}
          </Text>
          <View className="items-end">
            <Text className="text-sm font-t3-medium tabular-nums text-foreground">
              {format(row.inclusive)}
              {metric === "cost" && row.inclusive.unpricedTokens > 0 ? " *" : ""}
            </Text>
            <Text className="text-xs tabular-nums text-foreground-muted">
              {metric === "tokens"
                ? cost(row.inclusive)
                : formatTokens(row.inclusive.tokens, locale)}
              {metric === "tokens" && row.inclusive.unpricedTokens > 0 ? " *" : ""}
            </Text>
          </View>
        </Pressable>
        {share !== null ? (
          <View className="my-1 h-1 overflow-hidden rounded-full bg-border">
            <View
              className="h-full rounded-full bg-foreground-muted"
              style={{ width: `${share}%` }}
            />
          </View>
        ) : null}
        {linked ? <Text className="text-xs text-foreground-muted">{gt`Other project`}</Text> : null}
        {row.missingChildren > 0 ? (
          <Text className="text-xs text-foreground-muted">{gt`Some linked usage is unavailable.`}</Text>
        ) : null}
        {expanded.has(row.key) ? (
          <View className="ml-3 gap-2 border-l border-border pl-3">
            <UsageDetailsBars
              details={buildUsageDetails(view, { kind: "subject", key: row.key })}
            />
            <Text className="text-xs text-foreground-muted">{gt`Direct: ${{ direct: format(row.direct) }} · Subagents: ${{ subagents: format(subagents) }} · Total: ${{ total: format(row.inclusive) }}`}</Text>
            {row.children.map((key) => {
              const child = view.subjects.get(key);
              return child
                ? renderRow(
                    child,
                    path,
                    amount(row.inclusive),
                    child.environmentId !== row.environmentId ||
                      child.subject.projectId !== row.subject.projectId,
                  )
                : null;
            })}
          </View>
        ) : null}
      </View>
    );
  };
  return (
    <View className="gap-3 rounded-[24px] border-continuous bg-grouped-card p-4">
      <Text className="text-base font-t3-semibold text-foreground">{gt`Usage distribution`}</Text>
      {responses
        .filter(
          ({ environmentId, result }) =>
            result._tag === "Failure" || view.incompatibleEnvironmentIds.includes(environmentId),
        )
        .map(({ environmentId, label }) => (
          <Text
            key={environmentId}
            className="text-xs text-foreground-muted"
          >{gt`${{ environment: label }}: Thread usage unavailable.`}</Text>
        ))}
      {responses.some(({ result }) => result.waiting) ? (
        <Text className="text-xs text-foreground-muted">{gt`Partial usage`}</Text>
      ) : null}
      {view.projects.map((project) => {
        const own = new Set(project.subjects.map((row) => row.key));
        const nested = new Set(
          project.subjects.flatMap((row) => row.children.filter((key) => own.has(key))),
        );
        const roots = project.subjects.filter(
          (row) => !nested.has(row.key) && row.inclusive.records > 0,
        );
        return (
          <View key={project.key}>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: expanded.has(project.key) }}
              onPress={() => toggle(project.key)}
              className="min-h-12 flex-row items-center gap-3"
            >
              <View className="min-w-0 flex-1">
                <Text className="text-sm font-t3-semibold text-foreground">
                  {expanded.has(project.key) ? "▾ " : "▸ "}
                  {project.title}
                </Text>
                <Text className="text-xs text-foreground-muted">{project.environmentLabel}</Text>
              </View>
              <Text className="text-sm font-t3-semibold tabular-nums text-foreground">
                {format(project.totals)}
              </Text>
            </Pressable>
            {expanded.has(project.key)
              ? (roots.length
                  ? roots
                  : project.subjects.filter((row) => row.direct.records > 0)
                ).map((row) => renderRow(row, new Set(), amount(project.totals)))
              : null}
            {expanded.has(project.key) && project.subjects[0] ? (
              <UsageDetailsBars
                details={buildUsageDetails(view, {
                  kind: "project",
                  projects: [
                    {
                      environmentId: project.environmentId,
                      projectId: project.subjects[0].subject.projectId,
                    },
                  ],
                })}
              />
            ) : null}
          </View>
        );
      })}
      {view.unassigned.records > 0 ? (
        <Text className="text-sm text-foreground">
          {gt`Unassigned usage`}
          {": "}
          {format(view.unassigned)}
        </Text>
      ) : null}
      {hasCoverage ? (
        <Text className="text-xs text-foreground-muted">{gt`Projects ${{ assigned: format(view.assigned) }} + Unassigned ${{ unassigned: format(view.unassigned) }} = Total ${{ total: format(view.total) }}`}</Text>
      ) : null}
      {view.total.unpricedTokens > 0 ? (
        <Text className="text-xs text-foreground-muted">{gt`* Unpriced tokens excluded.`}</Text>
      ) : null}
    </View>
  );
}
