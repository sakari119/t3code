import { useLayoutEffect, useState } from "react";
import { T, useGT, useLocale, useMessages } from "gt-react";
import { useUsageInterfaceOption } from "./usageInterface";
import type {
  UsageDetails,
  UsageDetailsAmount,
  UsageDetailsMetric,
  UsagePartKey,
} from "@t3tools/shared/usageDetailPresentation";
import {
  usageGrayShade,
  usageAgentTierLabel,
  usageLegendVariants,
  usageTypeParts,
} from "@t3tools/shared/usageDetailPresentation";
import { formatTokens, formatUsd } from "@t3tools/shared/usageFormat";
import { observeResize } from "../../lib/observeResize";
import { PROVIDER_PRESENTATION } from "./usageProviders";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { USAGE_TYPE_COLORS } from "./usageBreakdown";

interface BarPart {
  readonly key: string;
  readonly label: string;
  readonly value: number;
  readonly color: string;
  readonly opacity?: number;
  readonly bright?: boolean;
}

const TYPE_OPACITY: Record<UsagePartKey, number> = {
  input: 0.6,
  cacheRead: 0.3,
  cacheWrite: 0.72,
  output: 1,
  unallocated: 0.44,
};
const TYPE_COLOR: Record<UsagePartKey, string> = {
  ...USAGE_TYPE_COLORS,
  unallocated: USAGE_TYPE_COLORS.other,
};
const valueOf = (amount: UsageDetailsAmount, metric: UsageDetailsMetric) =>
  metric === "cost" ? amount.costUsd : amount.tokens;

function UsageTypeLegend({
  amount,
  metric,
}: {
  readonly amount: UsageDetailsAmount;
  readonly metric: UsageDetailsMetric;
}) {
  const gt = useGT();
  const locale = useLocale();
  const format = (value: number) =>
    metric === "cost" ? formatUsd(value, locale) : formatTokens(value, locale);
  const labels: Record<string, string> = {
    input: gt`Input`,
    cacheRead: gt`Cache R`,
    cacheWrite: gt`Cache W`,
    cache: gt`Cache`,
    cacheSplit: gt`Cache R/W`,
    output: gt`Out`,
    unallocated: gt`Unallocated`,
  };
  const variants = usageLegendVariants(usageTypeParts(amount, metric));
  const texts = [
    ...new Set(
      variants.map((parts) =>
        parts
          .map(
            (part) =>
              `${labels[part.key]} ${part.key === "cacheSplit" ? `${format(part.read ?? 0)}/${format(part.write ?? 0)}` : format(part.value)}`,
          )
          .join(" · "),
      ),
    ),
  ];
  const full = usageTypeParts(amount, metric)
    .filter((part) => part.value > 0)
    .map((part) => `${labels[part.key]} ${format(part.value)}`)
    .join(" · ");
  return <MeasuredUsageLegend key={texts.join("\n")} texts={texts} full={full} />;
}

function MeasuredUsageLegend({
  texts,
  full,
}: {
  readonly texts: readonly string[];
  readonly full: string;
}) {
  const [fit, setFit] = useState(0);
  const [element, setElement] = useState<HTMLDivElement | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measures legend text and observes DOM width to select fitting labels
  useLayoutEffect(() => {
    if (element === null) return;
    const measure = () => {
      const widths = [...element.querySelectorAll<HTMLElement>("[data-usage-legend-option]")].map(
        (option) => option.offsetWidth,
      );
      const next = widths.findIndex((width) => width <= element.clientWidth);
      setFit(next < 0 ? Math.max(0, widths.length - 1) : next);
    };
    measure();
    return observeResize(
      [element, ...element.querySelectorAll<HTMLElement>("[data-usage-legend-option]")],
      measure,
    );
  }, [element]);
  return (
    <SharedTooltipTrigger
      label={full}
      render={
        <div
          ref={setElement}
          className="relative min-w-0 overflow-hidden text-3xs leading-5 text-muted-foreground"
        />
      }
    >
      <span className="block truncate">{texts[Math.min(fit, Math.max(0, texts.length - 1))]}</span>
      <div
        aria-hidden
        className="pointer-events-none absolute top-0 left-0 grid justify-items-start opacity-0"
      >
        {texts.map((text) => (
          <span key={text} data-usage-legend-option className="w-max whitespace-nowrap">
            {text}
          </span>
        ))}
      </div>
    </SharedTooltipTrigger>
  );
}

function UsageSegmentBar({
  parts,
  metric,
  scaleTotal,
  label,
}: {
  readonly parts: readonly BarPart[];
  readonly metric: UsageDetailsMetric;
  readonly scaleTotal: number;
  readonly label: string;
}) {
  const gt = useGT();
  const locale = useLocale();
  const [selected, setSelected] = useState<string | null>(null);
  const total = parts.reduce((sum, part) => sum + part.value, 0);
  const format = (value: number) =>
    metric === "cost" ? formatUsd(value, locale) : formatTokens(value, locale);
  const message = (part: BarPart) =>
    gt`${{ segment: part.label }}: ${{ value: format(part.value) }} · Bar total ${{ total: format(total) }}`;
  return (
    <div className="min-w-0">
      <div
        className="flex h-2 min-w-0 gap-0.5 overflow-hidden rounded-full bg-muted-foreground/10"
        role="group"
        aria-label={label}
      >
        {parts
          .filter((part) => part.value > 0)
          .map((part) => (
            <SharedTooltipTrigger
              key={part.key}
              label={message(part)}
              render={
                <button
                  type="button"
                  aria-label={message(part)}
                  aria-pressed={selected === part.key}
                  onClick={() => setSelected(selected === part.key ? null : part.key)}
                  className={`h-full min-w-px cursor-pointer p-0 outline-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-inset ${part.bright ? "saturate-150 brightness-110" : ""}`}
                  style={{
                    width: `${scaleTotal > 0 ? (part.value / scaleTotal) * 100 : 0}%`,
                    backgroundColor: part.color,
                    opacity: part.opacity ?? 1,
                  }}
                />
              }
            />
          ))}
      </div>
      {parts
        .filter((part) => part.key === selected)
        .map((part) => (
          <p key={part.key} className="mt-1 text-3xs leading-4 text-muted-foreground" role="status">
            {message(part)}
          </p>
        ))}
    </div>
  );
}

function UsageBarRow({
  label,
  parts,
  metric,
  scaleTotal,
}: {
  readonly label: string;
  readonly parts: readonly BarPart[];
  readonly metric: UsageDetailsMetric;
  readonly scaleTotal: number;
}) {
  return (
    <div className="grid grid-cols-[4.5rem_minmax(0,1fr)] items-start gap-2 text-3xs">
      <SharedTooltipTrigger
        label={label}
        render={<span className="truncate leading-3 text-muted-foreground" />}
      >
        {label}
      </SharedTooltipTrigger>
      <div className="pt-0.5">
        <UsageSegmentBar label={label} parts={parts} metric={metric} scaleTotal={scaleTotal} />
      </div>
    </div>
  );
}

function UsageGroupRow({
  label,
  rows,
  metric,
  scaleTotal,
  colorByProvider = false,
  colors,
}: {
  readonly label: string;
  readonly rows: UsageDetails["providers"];
  readonly metric: UsageDetailsMetric;
  readonly scaleTotal: number;
  readonly colorByProvider?: boolean;
  readonly colors?: readonly string[];
}) {
  const gt = useGT();
  const parts = rows.map((row, index) => ({
    key: row.key,
    label: row.label === "Unknown" ? gt`Unknown` : row.label,
    value: valueOf(row.totals, metric),
    color:
      colors?.[index] ??
      (colorByProvider && row.provider
        ? PROVIDER_PRESENTATION[row.provider].color
        : usageGrayShade(index)),
    bright: colorByProvider,
    opacity: colorByProvider
      ? 1 -
        (rows.slice(0, index).filter((other) => other.provider === row.provider).length % 4) * 0.13
      : 1,
  }));
  return <UsageBarRow label={label} parts={parts} metric={metric} scaleTotal={scaleTotal} />;
}

function UsageMetricSection({
  details,
  metric,
}: {
  readonly details: UsageDetails;
  readonly metric: UsageDetailsMetric;
}) {
  const gt = useGT();
  const locale = useLocale();
  const amount = details.total;
  const showProviders = useUsageInterfaceOption("providerBreakdown");
  const showAgents = useUsageInterfaceOption("agentBreakdown");
  const showReasoning = useUsageInterfaceOption("reasoningBreakdown");
  const showModels = useUsageInterfaceOption("modelBreakdown");
  const m = useMessages();
  const total = valueOf(amount, metric);
  const labels: Record<UsagePartKey, string> = {
    input: gt`Input`,
    cacheRead: gt`Cache read`,
    cacheWrite: gt`Cache write`,
    output: gt`Output`,
    unallocated: gt`Unallocated`,
  };
  const typeParts = (totals: UsageDetailsAmount, color?: string): readonly BarPart[] =>
    usageTypeParts(totals, metric).map((part) => ({
      ...part,
      label: labels[part.key],
      color: color ?? TYPE_COLOR[part.key],
      opacity: color ? TYPE_OPACITY[part.key] : 1,
    }));
  const roles = details.agentTiers.map((tier) => ({
    key: String(tier.depth),
    label: usageAgentTierLabel(tier.depth, m),
    totals: tier.totals,
  }));
  return (
    <section
      className="min-w-0"
      aria-label={metric === "cost" ? gt`Cost breakdown` : gt`Token breakdown`}
    >
      <div className="text-xs text-muted-foreground">
        {metric === "cost" ? gt`Cost` : gt`Tokens`}{" "}
        <strong className="font-medium text-foreground tabular-nums">
          {metric === "cost"
            ? amount.costUsd === 0 && amount.unpricedTokens > 0
              ? gt`Unpriced`
              : formatUsd(total, locale)
            : formatTokens(total, locale)}
        </strong>
      </div>
      <UsageTypeLegend amount={amount} metric={metric} />
      <UsageBarRow label={gt`Total`} parts={typeParts(amount)} metric={metric} scaleTotal={total} />
      {showProviders
        ? details.providers.map((row) => (
            <UsageBarRow
              key={row.key}
              label={row.provider ? PROVIDER_PRESENTATION[row.provider].label : row.label}
              parts={typeParts(
                row.totals,
                row.provider ? PROVIDER_PRESENTATION[row.provider].color : undefined,
              )}
              metric={metric}
              scaleTotal={total}
            />
          ))
        : null}
      {showAgents &&
      details.agentTiers.some((tier) => tier.depth !== 0 && tier.totals.records > 0) ? (
        <UsageGroupRow
          label={gt`Agents`}
          rows={roles}
          metric={metric}
          scaleTotal={total}
          colors={details.agentTiers.map((tier) => usageGrayShade(tier.depth))}
        />
      ) : null}
      {showReasoning && details.reasoningEfforts.length > 1 ? (
        <UsageGroupRow
          label={gt`Reasoning`}
          rows={details.reasoningEfforts}
          metric={metric}
          scaleTotal={total}
        />
      ) : null}
      {showModels && details.models.length > 1 ? (
        <UsageGroupRow
          label={gt`Models`}
          rows={details.models}
          metric={metric}
          scaleTotal={total}
          colorByProvider
        />
      ) : null}
    </section>
  );
}

export function UsageDetailsBars({
  details,
  compact = false,
}: {
  readonly details: UsageDetails;
  readonly compact?: boolean;
}) {
  const gt = useGT();
  const locale = useLocale();
  const showCost = useUsageInterfaceOption("costBreakdown");
  const showTokens = useUsageInterfaceOption("tokenBreakdown");
  return (
    <div className="min-w-0" data-usage-details>
      {showCost ? <UsageMetricSection details={details} metric="cost" /> : null}
      {showCost && showTokens ? <div className="my-3 border-t border-border" /> : null}
      {showTokens ? <UsageMetricSection details={details} metric="tokens" /> : null}
      {details.total.tokenTypes.reasoningTokens > 0 && !compact ? (
        <p className="mt-2 text-3xs text-muted-foreground">{gt`${{ tokens: formatTokens(details.total.tokenTypes.reasoningTokens, locale) }} reasoning tokens included in output`}</p>
      ) : null}
      {details.total.unpricedTokens > 0 ? (
        <p className="mt-2 text-3xs text-warning">{gt`${{ tokens: formatTokens(details.total.unpricedTokens, locale) }} unpriced tokens`}</p>
      ) : null}
      {details.missingChildren > 0 ? (
        <p className="mt-2 text-3xs text-warning">
          <T>Some subagent usage is unavailable.</T>
        </p>
      ) : null}
    </div>
  );
}
