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
import { msg } from "gt-i18n";
import { useState, type ReactNode } from "react";
import { Text, View } from "nitro-ui-renderer";

import { useFormattingLocale, useMessages } from "../../i18n/messages.ts";
import { serverEnvironment } from "../../state/server.ts";
import type { EnvironmentUsageStatus } from "../../state/usage.ts";
import { Pressable } from "../../ui/Pressable.tsx";
import { buildUsageDetails } from "@t3tools/shared/usageDetails";
import { UsageDetailsBars } from "./UsageDetailsBars.tsx";
import { useTheme } from "../../ui/theme.ts";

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
  const theme = useTheme();
  const m = useMessages();
  const locale = useFormattingLocale();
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
  const format = (totals: AttributedUsageTotals) =>
    metric === "tokens"
      ? formatTokens(totals.tokens, locale)
      : totals.costUsd === 0 && totals.unpricedTokens > 0
        ? m(msg("Unpriced"))
        : formatUsd(totals.costUsd, locale);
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
    linked = false,
  ): ReactNode => {
    if (ancestors.has(row.key)) return null;
    const path = new Set([...ancestors, row.key]);
    return (
      <View key={row.key} layout={{ gap: 6, paddingTop: 8 }}>
        <Pressable
          onPress={() => toggle(row.key)}
          layout={{ minHeight: 44, flexDirection: "row", alignItems: "center", gap: 8 }}
        >
          <Text fontSize={14} color={theme.foreground} layout={{ flex: 1 }}>
            {expanded.has(row.key) ? "▾ " : "▸ "}
            {row.subject.title || m(msg("Untitled"))}
          </Text>
          <Text fontSize={14} color={theme.foreground}>
            {format(row.inclusive)}
          </Text>
        </Pressable>
        {linked ? (
          <Text fontSize={12} color={theme.secondary}>
            {m(msg("Other project"))}
          </Text>
        ) : null}
        {row.missingChildren > 0 ? (
          <Text fontSize={12} color={theme.secondary}>
            {m(msg("Some linked usage is unavailable."))}
          </Text>
        ) : null}
        {expanded.has(row.key) ? (
          <View layout={{ paddingLeft: 12, gap: 6 }}>
            <UsageDetailsBars
              details={buildUsageDetails(view, { kind: "subject", key: row.key })}
            />
            <Text fontSize={12} color={theme.secondary}>
              {m(
                msg`Direct: ${{ direct: format(row.direct) }} · Total: ${{ total: format(row.inclusive) }}`,
              )}
            </Text>
            {row.children.map((key) => {
              const child = view.subjects.get(key);
              return child
                ? renderRow(
                    child,
                    path,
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
    <View
      layout={{ padding: 16, gap: 12 }}
      style={{ background: theme.groupedCard, cornerRadius: 24 }}
    >
      <Text fontSize={17} fontWeight="semibold" color={theme.foreground}>
        {m(msg("Usage distribution"))}
      </Text>
      {responses
        .filter(
          ({ environmentId, result }) =>
            result._tag === "Failure" || view.incompatibleEnvironmentIds.includes(environmentId),
        )
        .map(({ environmentId, label }) => (
          <Text key={environmentId} fontSize={12} color={theme.secondary}>
            {m(msg`${{ environment: label }}: Thread usage unavailable.`)}
          </Text>
        ))}
      {responses.some(({ result }) => result.waiting) ? (
        <Text fontSize={12} color={theme.secondary}>
          {m(msg("Partial usage"))}
        </Text>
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
              onPress={() => toggle(project.key)}
              layout={{ minHeight: 48, flexDirection: "row", alignItems: "center", gap: 8 }}
            >
              <View layout={{ flex: 1, gap: 4 }}>
                <Text fontSize={15} fontWeight="semibold" color={theme.foreground}>
                  {expanded.has(project.key) ? "▾ " : "▸ "}
                  {project.title}
                </Text>
                <Text fontSize={12} color={theme.secondary}>
                  {project.environmentLabel}
                </Text>
              </View>
              <Text fontSize={15} color={theme.foreground}>
                {format(project.totals)}
              </Text>
            </Pressable>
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
            {expanded.has(project.key)
              ? (roots.length
                  ? roots
                  : project.subjects.filter((row) => row.direct.records > 0)
                ).map((row) => renderRow(row, new Set()))
              : null}
          </View>
        );
      })}
      {view.unassigned.records > 0 ? (
        <Text fontSize={14} color={theme.foreground}>
          {m(msg("Unassigned usage"))}
          {": "}
          {format(view.unassigned)}
        </Text>
      ) : null}
      {hasCoverage ? (
        <Text fontSize={12} color={theme.secondary}>
          {m(
            msg`Projects ${{ assigned: format(view.assigned) }} + Unassigned ${{ unassigned: format(view.unassigned) }} = Total ${{ total: format(view.total) }}`,
          )}
        </Text>
      ) : null}
    </View>
  );
}
