import { useAtomValue } from "@effect/atom-react";
import { createQuotaHistoryAtomFamily } from "@t3tools/client-runtime/state/usage";
import {
  quotaGraphDays,
  quotaGraphRange,
  quotaHistoryLines,
  quotaPoolHistory,
  smoothQuotaReading,
  quotaPoolTotals,
} from "@t3tools/shared/usageLimitHistory";
import type { LimitPoolWindow } from "@t3tools/shared/usageLimits";
import { useGT } from "gt-react";
import { useId, useLayoutEffect, useState } from "react";

import { serverEnvironment } from "../../state/server";
import { observeResize } from "../../lib/observeResize";
import { Button } from "../ui/button";
import { Toggle } from "../ui/toggle";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";

const historyAtom = createQuotaHistoryAtomFamily(serverEnvironment);

export function UsageQuotaHistory({
  pool,
  color,
  now,
}: {
  readonly pool: LimitPoolWindow;
  readonly color: string;
  readonly now: number;
}) {
  const gt = useGT();
  const [hours, setHours] = useState<1 | 3 | 6 | 12 | 24>(6);
  const [multiplier, setMultiplier] = useState(1);
  const [showPace, setShowPace] = useState(true);
  const [hoverAt, setHoverAt] = useState<number | null>(null);
  const [plot, setPlot] = useState<SVGSVGElement | null>(null);
  const [plotWidth, setPlotWidth] = useState(700);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps SVG coordinates and text sizes in CSS pixels as the container resizes
  useLayoutEffect(() => {
    if (!plot) return;
    const measure = () =>
      setPlotWidth(Math.max(160, Math.round(plot.getBoundingClientRect().width)));
    measure();
    return observeResize(plot, measure);
  }, [plot]);
  const scenarios = [
    { value: 1, label: gt`Same rate` },
    { value: 0.5, label: gt`Half the rate` },
    { value: 2, label: gt`Double the rate` },
    { value: 0, label: gt`Stop now` },
  ];
  const environmentIds = [
    ...new Set(
      pool.members.flatMap((member) =>
        member.account.environments.map((environment) => environment.environmentId),
      ),
    ),
  ].sort();
  const { from, to, horizonMs, historyDays, hourlyLabels } = quotaGraphRange({
    kind: pool.kind,
    windows: pool.members.map((member) => member.window),
    now,
  });
  const histories = useAtomValue(
    historyAtom(JSON.stringify({ environmentIds, days: historyDays })),
  );
  const left = 36;
  const right = plotWidth - 20;
  const days = quotaGraphDays(from, to);
  const { capacity, used } = quotaPoolTotals(pool);
  const x = (at: number) => left + ((at - from) / (to - from)) * (right - left);
  const y = (used: number) => 18 + (Math.max(0, Math.min(capacity, used)) / capacity) * 160;
  const path = (points: readonly { readonly atMs: number; readonly usedPercent: number }[]) =>
    points
      .map(
        (point, index) =>
          `${index === 0 ? "M" : "L"}${x(point.atMs).toFixed(1)},${y(point.usedPercent).toFixed(1)}`,
      )
      .join(" ");
  const area = (points: Parameters<typeof path>[0]) => {
    const first = points[0];
    const last = points.at(-1);
    if (!first || !last) return "";
    return `${path(points)} L${x(last.atMs).toFixed(1)},${y(capacity)} L${x(first.atMs).toFixed(1)},${y(capacity)} Z`;
  };
  const time = (at: number) =>
    new Intl.DateTimeFormat(undefined, {
      weekday: "short",
      hour: "numeric",
      minute: "2-digit",
    }).format(at);
  const clipId = `quota-plot-${useId().replace(/:/g, "")}`;
  const gradientId = `${clipId}-fill`;
  const individualLines = quotaHistoryLines(pool, histories, now, {
    hours,
    multiplier,
    horizonMs,
    fromMs: from,
  });
  const combined = quotaPoolHistory(individualLines, from, to);
  const lines = pool.members.slice(0, 1).map((member) => ({
    ...combined,
    segments: combined.segments.map((segment) =>
      segment.kind === "reading"
        ? { ...segment, points: smoothQuotaReading(segment.points) }
        : segment,
    ),

    member: { ...member, window: { ...member.window, usedPercent: used } },
    index: 0,
    name:
      pool.members.length > 1
        ? gt`Total`
        : (member.account.displayName ?? member.account.email ?? gt`Account ${{ number: 1 }}`),
  }));
  const hovered =
    hoverAt === null
      ? undefined
      : combined.segments
          .flatMap(({ kind, points }) =>
            kind === "reading" &&
            hoverAt >= (points[0]?.atMs ?? Infinity) &&
            hoverAt <= (points.at(-1)?.atMs ?? -Infinity)
              ? points.map((point, index) => ({ point, previous: points[index - 1] }))
              : [],
          )
          .reduce<
            | {
                point: { atMs: number; usedPercent: number };
                previous: { atMs: number; usedPercent: number } | undefined;
              }
            | undefined
          >(
            (best, sample) =>
              !best || Math.abs(sample.point.atMs - hoverAt) < Math.abs(best.point.atMs - hoverAt)
                ? sample
                : best,
            undefined,
          );
  const rate =
    hovered?.previous &&
    hovered.point.atMs > hovered.previous.atMs &&
    hovered.point.usedPercent >= hovered.previous.usedPercent
      ? ((hovered.point.usedPercent - hovered.previous.usedPercent) / capacity) *
        (360000000 / (hovered.point.atMs - hovered.previous.atMs))
      : null;
  return (
    <div className="min-w-0 space-y-3 border-t border-border/60 pt-4 md:col-span-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="sr-only">{gt`Remaining quota over time`}</h3>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-muted-foreground">{gt`Drain`}</span>
          {([1, 3, 6, 12, 24] as const).map((value) => (
            <Button
              key={value}
              variant={hours === value ? "secondary" : "ghost"}
              size="xs"
              aria-pressed={hours === value}
              onClick={() => setHours(value)}
            >
              {value}h
            </Button>
          ))}
          <div className="flex items-center gap-2 text-muted-foreground">
            <span className="whitespace-nowrap">{gt`Future usage`}</span>
            <Select
              items={scenarios}
              value={multiplier}
              onValueChange={(value) => {
                if (value !== null) setMultiplier(value);
              }}
            >
              <SelectTrigger size="compact" aria-label={gt`Future usage`}>
                <SelectValue />
              </SelectTrigger>
              <SelectPopup>
                {scenarios.map((scenario) => (
                  <SelectItem key={scenario.value} value={scenario.value}>
                    {scenario.label}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </div>
          <Toggle
            size="compact"
            pressed={showPace}
            onPressedChange={setShowPace}
            aria-label={gt`Pace line`}
          >
            {gt`Pace line`}
          </Toggle>
        </div>
      </div>
      <div className="relative">
        <svg
          onPointerMove={(event) => {
            const bounds = event.currentTarget.getBoundingClientRect();
            const fraction =
              (((event.clientX - bounds.left) * plotWidth) / bounds.width - left) / (right - left);
            setHoverAt(fraction >= 0 && fraction <= 1 ? from + fraction * (to - from) : null);
          }}
          onPointerLeave={() => setHoverAt(null)}
          ref={setPlot}
          role="img"
          aria-label={gt`Recorded quota and estimated future quota, from left to right`}
          viewBox={`0 0 ${plotWidth} 216`}
          className="h-56 w-full overflow-visible"
        >
          <g aria-hidden="true" pointerEvents="none">
            {days.map((day) => (
              <g key={day.startMs}>
                {day.weekend ? (
                  <rect
                    x={x(Math.max(from, day.startMs))}
                    y={y(0)}
                    width={x(Math.min(to, day.endMs)) - x(Math.max(from, day.startMs))}
                    height={y(capacity) - y(0)}
                    fill="var(--muted-foreground)"
                    fillOpacity={0.07}
                  />
                ) : null}
                {day.startMs >= from ? (
                  <line
                    x1={x(day.startMs)}
                    x2={x(day.startMs)}
                    y1={y(0)}
                    y2={y(capacity)}
                    stroke="var(--border)"
                    strokeOpacity={0.55}
                  />
                ) : null}
              </g>
            ))}
          </g>
          {[0, capacity / 2, capacity].map((used) => (
            <g key={used}>
              <line x1={36} x2={plotWidth - 20} y1={y(used)} y2={y(used)} stroke="var(--border)" />
              <text
                x={30}
                y={y(used) + 4}
                textAnchor="end"
                fill="var(--muted-foreground)"
                fontSize={10}
              >
                {capacity - used}%
              </text>
            </g>
          ))}
          <line x1={x(now)} x2={x(now)} y1={10} y2={184} stroke="var(--muted-foreground)" />
          <text
            x={x(now)}
            y={8}
            textAnchor="middle"
            fill="var(--muted-foreground)"
            fontSize={10}
          >{gt`Now`}</text>
          <defs>
            <linearGradient
              id={gradientId}
              x1={0}
              x2={0}
              y1={y(0)}
              y2={y(capacity)}
              gradientUnits="userSpaceOnUse"
            >
              <stop offset="0%" stopColor={color} stopOpacity={0.28} />
              <stop offset="100%" stopColor={color} stopOpacity={0.015} />
            </linearGradient>
            <clipPath id={clipId}>
              <rect x={left} y={0} width={right - left} height={196} />
            </clipPath>
          </defs>
          {showPace ? (
            <g
              clipPath={`url(#${clipId})`}
              fill="none"
              stroke="var(--color-zinc-25)"
              strokeOpacity={0.22}
              strokeWidth={1}
              pointerEvents="none"
              aria-hidden="true"
            >
              {lines.map(({ member, pace }) => (
                <path key={member.account.key} d={path(pace)} />
              ))}
            </g>
          ) : null}
          {lines.map(({ member, segments, resets, forecast, name, index }) => (
            <g
              key={member.account.key}
              stroke={color}
              fill="none"
              strokeWidth={2}
              strokeLinejoin="round"
              opacity={Math.max(0.4, 1 - index * 0.13)}
            >
              <title>{name}</title>
              <g clipPath={`url(#${clipId})`}>
                <g fill={`url(#${gradientId})`} stroke="none" pointerEvents="none">
                  {segments.map((segment) => (
                    <path
                      key={`fill:${segment.kind}:${segment.points[0]!.atMs}`}
                      d={area(segment.points)}
                    />
                  ))}
                  {forecast ? <path d={area(forecast.points)} opacity={0.5} /> : null}
                </g>
                {segments.map((segment) =>
                  segment.kind === "gap" ? (
                    <path
                      key={`gap:${segment.points[0]!.atMs}`}
                      d={path(segment.points)}
                      strokeWidth={1.5}
                      strokeDasharray="1 4"
                      strokeLinecap="round"
                      opacity={0.6}
                    >
                      <title>{gt`No readings`}</title>
                    </path>
                  ) : segment.points.length === 1 ? (
                    <circle
                      key={`reading:${segment.points[0]!.atMs}`}
                      cx={x(segment.points[0]!.atMs)}
                      cy={y(segment.points[0]!.usedPercent)}
                      r={1.5}
                      fill={color}
                      stroke="none"
                    />
                  ) : (
                    <path key={`reading:${segment.points[0]!.atMs}`} d={path(segment.points)} />
                  ),
                )}
                {forecast ? <path d={path(forecast.points)} strokeDasharray="5 4" /> : null}
              </g>
              <circle cx={x(now)} cy={y(member.window.usedPercent)} r={3} fill={color} />
              {[...resets, ...(forecast?.resets ?? [])]
                .filter((at) => at >= from && at <= to)
                .map((at) => (
                  <path key={at} d={`M${x(at) - 3},185 l3,-5 l3,5 Z`} fill={color} stroke="none">
                    <title>
                      {at > now
                        ? gt`Projected reset: ${{ time: time(at) }}`
                        : gt`Reset: ${{ time: time(at) }}`}
                    </title>
                  </path>
                ))}
            </g>
          ))}
          {[from, now, to].map((at) => (
            <text
              key={at}
              x={x(at)}
              y={207}
              textAnchor={at === from ? "start" : at === to ? "end" : "middle"}
              fill="var(--muted-foreground)"
              fontSize={10}
            >
              {new Intl.DateTimeFormat(
                undefined,
                hourlyLabels
                  ? { hour: "numeric", minute: "2-digit" }
                  : { month: "short", day: "numeric" },
              ).format(at)}
            </text>
          ))}
        </svg>
        {hovered && capacity > 0 ? (
          <div
            role="tooltip"
            className="pointer-events-none absolute end-2 top-2 rounded-md border bg-popover px-3 py-2 text-xs text-popover-foreground shadow-sm"
          >
            <div>{time(hovered.point.atMs)}</div>
            <div>{gt`${{ percent: ((100 * hovered.point.usedPercent) / capacity).toFixed(1) }}% used`}</div>
            {rate !== null ? <div>{gt`${{ rate: rate.toFixed(2) }}% per hour`}</div> : null}
          </div>
        ) : null}
      </div>
      <div className="flex flex-wrap gap-x-5 gap-y-2 text-xs text-muted-foreground">
        {lines.map(({ member, forecast, name }) => (
          <span key={member.account.key}>
            {name}
            {forecast && forecast.drainPerHour !== null
              ? gt` · Drain ${{ rate: forecast.drainPerHour.toFixed(1) }}%/h`
              : gt` · More history needed`}
            {forecast && forecast.pacePerHour !== null
              ? gt` · Window average ${{ rate: forecast.pacePerHour.toFixed(1) }}%/h`
              : null}
            {forecast && forecast.emptyAtMs !== null
              ? gt` · Empty ${{ time: time(forecast.emptyAtMs) }}`
              : null}
          </span>
        ))}
      </div>
    </div>
  );
}
