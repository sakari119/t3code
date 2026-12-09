import { useAtomValue } from "@effect/atom-react";
import { createQuotaHistoryAtomFamily } from "@t3tools/client-runtime/state/usage";
import { quotaGraphRange, quotaHistoryLines } from "@t3tools/shared/usageLimitHistory";
import type { LimitPoolWindow } from "@t3tools/shared/usageLimits";
import { useGT } from "gt-react";
import { useLayoutEffect, useState } from "react";

import { serverEnvironment } from "../../state/server";
import { observeResize } from "../../lib/observeResize";
import { Button } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";

const HOUR = 60 * 60 * 1000;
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
  const [hours, setHours] = useState<1 | 3 | 6>(6);
  const [multiplier, setMultiplier] = useState(1);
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
  const x = (at: number) => 36 + ((at - from) / (to - from)) * (plotWidth - 56);
  const y = (used: number) => 18 + (Math.max(0, Math.min(100, used)) / 100) * 160;
  const time = (at: number) =>
    new Intl.DateTimeFormat(undefined, {
      weekday: "short",
      hour: "numeric",
      minute: "2-digit",
    }).format(at);
  const lines = quotaHistoryLines(pool, histories, now, {
    hours,
    multiplier,
    horizonMs,
  }).map(({ member, points, forecast }, index) => {
    let previous: number | null = null;
    const path = points
      .filter((point) => point[0] >= from && point[0] <= now)
      .map(([at, used]) => {
        const command = previous === null || at - previous > HOUR ? "M" : "L";
        previous = at;
        return `${command}${x(at).toFixed(1)},${y(used).toFixed(1)}`;
      })
      .join(" ");
    return {
      member,
      forecast,
      path,
      index,
      name:
        member.account.displayName ?? member.account.email ?? gt`Account ${{ number: index + 1 }}`,
    };
  });
  return (
    <div className="min-w-0 space-y-3 border-t border-border/60 pt-4 md:col-span-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="sr-only">{gt`Remaining quota over time`}</h3>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-muted-foreground">{gt`Drain`}</span>
          {([1, 3, 6] as const).map((value) => (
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
        </div>
      </div>
      <svg
        ref={setPlot}
        role="img"
        aria-label={gt`Recorded quota and estimated future quota, from left to right`}
        viewBox={`0 0 ${plotWidth} 216`}
        className="h-56 w-full overflow-visible"
      >
        {[0, 50, 100].map((used) => (
          <g key={used}>
            <line x1={36} x2={plotWidth - 20} y1={y(used)} y2={y(used)} stroke="var(--border)" />
            <text
              x={30}
              y={y(used) + 4}
              textAnchor="end"
              fill="var(--muted-foreground)"
              fontSize={10}
            >
              {100 - used}%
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
        {lines.map(({ member, path, forecast, name, index }) => (
          <g
            key={member.account.key}
            stroke={color}
            fill="none"
            strokeWidth={2}
            opacity={Math.max(0.4, 1 - index * 0.13)}
          >
            <title>{name}</title>
            <path d={path} />
            {forecast ? (
              <path
                d={forecast.points
                  .map(
                    (point, index) =>
                      `${index === 0 ? "M" : "L"}${x(point.atMs).toFixed(1)},${y(point.usedPercent).toFixed(1)}`,
                  )
                  .join(" ")}
                strokeDasharray="5 5"
              />
            ) : null}
            <circle cx={x(now)} cy={y(member.window.usedPercent)} r={3} fill={color} />
            {forecast?.resets.map((at) => (
              <path key={at} d={`M${x(at) - 3},185 l3,-5 l3,5 Z`} fill={color} stroke="none">
                <title>{gt`Projected reset: ${{ time: time(at) }}`}</title>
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
      <div className="flex flex-wrap gap-x-5 gap-y-2 text-xs text-muted-foreground">
        {lines.map(({ member, forecast, name }) => (
          <span key={member.account.key}>
            {name}
            {forecast
              ? gt` · ${{ rate: forecast.ratePerHour.toFixed(1) }}%/h${{ empty: forecast.emptyAtMs === null ? "" : gt` · Empty ${{ time: time(forecast.emptyAtMs) }}` }}`
              : gt` · More history needed`}
          </span>
        ))}
      </div>
    </div>
  );
}
