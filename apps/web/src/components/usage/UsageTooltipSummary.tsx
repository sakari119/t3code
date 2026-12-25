import { useAtomValue } from "@effect/atom-react";
import { UsageDay, type UsageSummaryInput, type UsageProviderKind } from "@t3tools/contracts/usage";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { buildUsageAttribution } from "@t3tools/shared/usageAttribution";
import { buildUsageDetails, type UsageDetailsSelection } from "@t3tools/shared/usageDetails";
import { usageResetWindows, type UsageResetWindow } from "@t3tools/shared/usageDetailPresentation";
import { formatTokens, formatUsd } from "@t3tools/shared/usageFormat";
import { T, useGT, useLocale } from "gt-react";
import { useNowMinute } from "../../hooks/useNowMinute";
import { serverEnvironment } from "../../state/server";
import { useUsageDetails, useUsageDetailsView } from "../../state/usageDetails";
import { PROVIDER_ORDER, PROVIDER_PRESENTATION } from "./usageProviders";
import { useUsageInterfaceOption } from "./usageInterface";

function ResetWindowSummary({
  window,
  selection,
}: {
  readonly window: UsageResetWindow;
  readonly selection: UsageDetailsSelection;
}) {
  const gt = useGT();
  const locale = useLocale();
  const input: UsageSummaryInput = {
    sinceDay: UsageDay.make(window.start.slice(0, 10)),
    untilDay: UsageDay.make(window.end.slice(0, 10)),
    sinceTime: window.start,
    untilTime: window.end,
    timeZone: "UTC",
    resolution: "day",
    ...(window.modelIds.length > 0
      ? {
          modelFilter: {
            include: window.modelIds.map((model) => ({ provider: window.provider, model })),
          },
        }
      : {}),
  };
  const state = useUsageDetailsView(input);
  const view = buildUsageAttribution(
    state.environments,
    new Set(PROVIDER_ORDER.filter((provider) => provider !== window.provider)),
  );
  const details = buildUsageDetails(view, selection);
  const unavailable = details.unavailable.length > 0;
  const label = `${PROVIDER_PRESENTATION[window.provider].label} · ${window.label}`;
  return (
    <div className="space-y-0.5">
      <div className="text-3xs text-muted-foreground">{label}</div>
      <div className="text-xs text-foreground/80">
        {state.loading && details.total.records === 0
          ? gt`Loading…`
          : unavailable
            ? gt`Unavailable`
            : gt`${{ tokens: formatTokens(details.total.tokens, locale) }} tokens · ${{ cost: formatUsd(details.total.costUsd, locale) }}`}
      </div>
      <div className="text-3xs text-muted-foreground">{gt`Since ${{ date: new Date(window.start).toLocaleString(locale, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) }}`}</div>
    </div>
  );
}

function ResetEnvironmentSummary({
  environmentId,
  selection,
  activeProviders,
}: {
  readonly environmentId: EnvironmentId;
  readonly selection: UsageDetailsSelection;
  readonly activeProviders: ReadonlySet<UsageProviderKind>;
}) {
  const config = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const nowMinute = useNowMinute();
  const windows = usageResetWindows(
    config?.providers ?? [],
    config?.usageLimitSources ?? [],
    Date.parse(`${nowMinute}:00Z`),
  ).filter((window) => activeProviders.has(window.provider));
  return (
    <div className="space-y-2">
      {windows.length > 0 ? (
        windows.map((window) => (
          <ResetWindowSummary key={window.key} window={window} selection={selection} />
        ))
      ) : (
        <span className="text-3xs text-muted-foreground">
          <T>Reset window unavailable</T>
        </span>
      )}
    </div>
  );
}

/** Mounted only while the shared hover card is open. */
export function UsageTooltipSummary({ selection }: { readonly selection: UsageDetailsSelection }) {
  const enabled = useUsageInterfaceOption(
    selection.kind === "project" ? "projectTooltips" : "chatTooltips",
  );
  return enabled ? <UsageTooltipContent selection={selection} /> : null;
}

function UsageTooltipContent({ selection }: { readonly selection: UsageDetailsSelection }) {
  const gt = useGT();
  const locale = useLocale();
  const state = useUsageDetails(selection);
  const amount = state.details.total;
  const unavailable = state.details.unavailable.length > 0;
  const activeProviders = new Set(
    state.details.providers.flatMap((row) => (row.provider ? [row.provider] : [])),
  );
  const roots =
    selection.kind === "thread"
      ? [{ environmentId: selection.environmentId, selection }]
      : selection.kind === "project"
        ? [...new Set(selection.projects.map((project) => project.environmentId))].map(
            (environmentId) => ({
              environmentId,
              selection: {
                kind: "project" as const,
                projects: selection.projects.filter(
                  (project) => project.environmentId === environmentId,
                ),
              },
            }),
          )
        : [];
  return (
    <div className="mt-1 max-h-80 space-y-2 overflow-y-auto border-t border-border/60 pt-2">
      <div className="flex flex-wrap justify-between gap-2 text-xs text-foreground/80">
        {state.loading && unavailable ? (
          gt`Loading usage…`
        ) : unavailable ? (
          gt`Usage unavailable`
        ) : (
          <>
            <span>{gt`${{ tokens: formatTokens(amount.tokens, locale) }} tokens`}</span>
            <span>
              {amount.costUsd === 0 && amount.unpricedTokens > 0
                ? gt`Unpriced`
                : formatUsd(amount.costUsd, locale)}
            </span>
          </>
        )}
      </div>
      <div className="text-3xs text-muted-foreground">
        {selection.kind === "project"
          ? gt`All recorded usage · Own project`
          : gt`All recorded usage · Includes subagents`}
      </div>
      {state.details.missingChildren > 0 || state.partial ? (
        <div className="text-3xs text-warning">
          <T>Some usage is unavailable.</T>
        </div>
      ) : null}
      {unavailable
        ? null
        : roots.map((root) => (
            <ResetEnvironmentSummary
              key={root.environmentId}
              environmentId={root.environmentId}
              selection={root.selection}
              activeProviders={activeProviders}
            />
          ))}
      <p className="text-3xs text-muted-foreground">
        {selection.kind === "project"
          ? gt`Project usage within each provider window. Quota share unavailable.`
          : gt`Chat usage within each provider window. Quota share unavailable.`}
      </p>
    </div>
  );
}
