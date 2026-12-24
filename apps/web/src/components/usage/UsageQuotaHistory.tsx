import { useAtomValue } from "@effect/atom-react";
import { createQuotaHistoryAtomFamily } from "@t3tools/client-runtime/state/usage";
import {
  extraWeeklyReset,
  resetCreditExpiries,
  resetPace,
  comparisonRange,
} from "@t3tools/client-runtime/state/quotaResets";
import {
  quotaEmptySpans,
  quotaGraphDays,
  quotaGraphRange,
  quotaHistoryLines,
  quotaPoolHistory,
  smoothQuotaReading,
  quotaPoolTotals,
  quotaGraphSample,
} from "@t3tools/shared/usageLimitHistory";
import type { LimitPoolWindow } from "@t3tools/shared/usageLimits";
import { useGT } from "gt-react";
import { type ReactNode, use, useEffect, useId, useLayoutEffect, useState } from "react";
import { TicketIcon } from "lucide-react";
import { ResetForecast, ResetForecastContext } from "./ResetForecast";

import { serverEnvironment } from "../../state/server";
import { observeResize } from "../../lib/observeResize";
import { Button } from "../ui/button";
import { Switch } from "../ui/switch";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { UsageQuotaAttribution } from "./UsageQuotaAttribution";

const historyAtom = createQuotaHistoryAtomFamily(serverEnvironment);
type QuotaZoom = { from: number; to: number } | null;

export function useQuotaControls() {
  const [hours, setHours] = useState<1 | 3 | 6 | 12 | 24>(6);
  const [multiplier, setMultiplier] = useState(1);
  const [showPace, setShowPace] = useState(true);
  const [rangeDays, setRangeDays] = useState(7);
  const [zoom, setZoom] = useState<QuotaZoom>(null);
  return {
    hours,
    setHours,
    multiplier,
    setMultiplier,
    showPace,
    setShowPace,
    rangeDays,
    setRangeDays,
    zoom,
    setZoom,
  };
}

type Controls = ReturnType<typeof useQuotaControls>;

function ForecastSelect<Value extends number>({
  label,
  value,
  onChange,
  items,
}: {
  readonly label: string;
  readonly value: Value;
  readonly onChange: (value: Value) => void;
  readonly items: Array<{ value: Value; label: string }>;
}) {
  return (
    <Select
      items={items}
      value={value}
      onValueChange={(next) => {
        if (next !== null) onChange(next);
      }}
    >
      <SelectTrigger size="compact" aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectPopup>
        {items.map((item) => (
          <SelectItem key={item.value} value={item.value}>
            {item.label}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}

export function QuotaControls({
  controls,
  comparison = false,
}: {
  readonly controls: Controls;
  readonly comparison?: boolean;
}) {
  const gt = useGT();
  const {
    rangeDays,
    setRangeDays,
    hours,
    setHours,
    multiplier,
    setMultiplier,
    showPace,
    setShowPace,
    zoom,
    setZoom,
  } = controls;
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
      {comparison ? (
        <ForecastSelect
          label={gt`History`}
          value={rangeDays}
          onChange={(days) => {
            setRangeDays(days);
            setZoom(null);
          }}
          items={[1, 2, 3, 4, 5, 6, 7, 14, 30, 60, 90].map((value) => ({
            value,
            label: `${value}d`,
          }))}
        />
      ) : null}
      <span>{gt`Drain`}</span>
      <ForecastSelect
        label={gt`Drain`}
        value={hours}
        onChange={setHours}
        items={([1, 3, 6, 12, 24] as const).map((value) => ({ value, label: `${value}h` }))}
      />
      <ForecastSelect
        label={gt`Future usage`}
        value={multiplier}
        onChange={setMultiplier}
        items={[
          { value: 0, label: gt`Stop now` },
          { value: 0.5, label: gt`Half the rate` },
          { value: 1, label: gt`Same rate` },
          { value: 2, label: gt`Double the rate` },
        ]}
      />
      <label className="ms-auto flex items-center gap-2">
        {gt`Pace line`}
        <Switch
          size="sm"
          aria-label={gt`Pace line`}
          checked={showPace}
          onCheckedChange={setShowPace}
        />
      </label>
      {zoom ? (
        <Button size="xs" variant="ghost" onClick={() => setZoom(null)}>{gt`Reset zoom`}</Button>
      ) : null}
    </div>
  );
}

export function UsageQuotaHistory({
  pool,
  color,
  now,
  scopeEligible = false,
  comparison,
}: {
  readonly pool: LimitPoolWindow;
  readonly color: string;
  readonly now: number;
  readonly scopeEligible?: boolean;
  readonly comparison?: {
    readonly controls: Controls;
    readonly caption: ReactNode;
    readonly last: boolean;
  };
}) {
  const gt = useGT();
  const localControls = useQuotaControls();
  const { hours, multiplier, showPace, zoom, setZoom, rangeDays } =
    comparison?.controls ?? localControls;
  const [hoverAt, setHoverAt] = useState<number | null>(null);
  const [pinned, setPinned] = useState(false);
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const details = use(ResetForecastContext);
  const weeklyCodex = pool.kind === "weekly" && pool.members[0]?.account.driver === "codex";
  const estimate = extraWeeklyReset(pool, details?.estimate ?? null, now);
  const expiries = resetCreditExpiries(pool, now);
  const [drag, setDrag] = useState<{ start: number; end: number } | null>(null);
  const [plot, setPlot] = useState<SVGSVGElement | null>(null);
  const [plotWidth, setPlotWidth] = useState(700);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- an outside pointer press dismisses the pinned inspector
  useEffect(() => {
    if (!pinned || !container) return;
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Node && !container.contains(event.target)) {
        setPinned(false);
        setHoverAt(null);
      }
    };
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [pinned, container]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps SVG coordinates and text sizes in CSS pixels as the container resizes
  useLayoutEffect(() => {
    if (!plot) return;
    const measure = () =>
      setPlotWidth(Math.max(160, Math.round(plot.getBoundingClientRect().width)));
    measure();
    return observeResize(plot, measure);
  }, [plot]);
  const environmentIds = [
    ...new Set(
      pool.members.flatMap((member) =>
        member.account.environments.map((environment) => environment.environmentId),
      ),
    ),
  ].sort();
  const graphRange = comparison
    ? comparisonRange(now, rangeDays)
    : quotaGraphRange({
        kind: pool.kind,
        windows: pool.members.map((member) => member.window),
        now,
      });
  const { horizonMs, historyDays } = graphRange;
  const from = zoom?.from ?? graphRange.from;
  const to = zoom?.to ?? graphRange.to;
  const hourlyLabels = to - from <= 86400000;
  const histories = useAtomValue(
    historyAtom(JSON.stringify({ environmentIds, days: historyDays })),
  );
  const left = comparison ? 0 : 36;
  const right = comparison ? plotWidth : plotWidth - 20;
  const days = quotaGraphDays(from, to);
  const { capacity, used } = quotaPoolTotals(pool);
  const x = (at: number) => left + ((at - from) / (to - from)) * (right - left);
  const top = comparison ? 0 : 18;
  const height = comparison ? 84 : 160;
  const bottom = height + top;
  const plotHeight = comparison ? height : bottom + 38;
  const y = (used: number) => top + (Math.max(0, Math.min(capacity, used)) / capacity) * height;
  // Given emptyAt, the line skips stretches that stay empty; the hatch shows those instead.
  const path = (
    points: readonly { readonly atMs: number; readonly usedPercent: number }[],
    emptyAt = Infinity,
  ) =>
    points
      .map((point, index) => {
        const previous = points[index - 1];
        const move = !previous || (previous.usedPercent >= emptyAt && point.usedPercent >= emptyAt);
        return `${move ? "M" : "L"}${x(point.atMs).toFixed(1)},${y(point.usedPercent).toFixed(1)}`;
      })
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
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    }).format(at);
  const clipId = `quota-plot-${useId().replace(/:/g, "")}`;
  const gradientId = `${clipId}-fill`;
  const individualLines = quotaHistoryLines(pool, histories, now, {
    hours,
    multiplier,
    horizonMs,
    fromMs: Math.floor(Math.min(graphRange.from, now - 7 * 86400000) / 3600000) * 3600000,
  });
  const combined = quotaPoolHistory(individualLines, from, to);
  const scheduled = new Set(pool.resets.map(({ at }) => at).filter((at) => at > now));
  const automatic = new Set([
    ...combined.resets,
    ...scheduled,
    ...(combined.forecast?.resets ?? []),
  ]);
  const visible = (at: number) => at >= from && at <= to;
  const events = [
    ...[...automatic].filter(visible).map((at) => ({
      at,
      kind: at <= now ? "observed" : scheduled.has(at) ? "scheduled" : "projected",
      label:
        at <= now
          ? gt`Reset: ${{ time: time(at) }}`
          : scheduled.has(at)
            ? gt`Scheduled reset`
            : gt`Projected reset: ${{ time: time(at) }}`,
    })),
    ...expiries
      .filter(visible)
      .map((at) => ({ at, kind: "expiry", label: gt`Reset credit expires` })),
    ...(estimate && visible(estimate.at)
      ? [{ at: estimate.at, kind: "estimate", label: gt`Estimated reset` }]
      : []),
  ];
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
  const hovered = hoverAt === null ? null : quotaGraphSample(lines[0] ?? combined, hoverAt);
  const pointerTime = (svg: SVGSVGElement, clientX: number, clientY: number, clamp = false) => {
    const matrix = svg.getScreenCTM();
    if (!matrix) return null;
    const point = svg.createSVGPoint();
    point.x = clientX;
    point.y = clientY;
    const position = point.matrixTransform(matrix.inverse());
    if (
      !clamp &&
      (position.x < left || position.x > right || position.y < top || position.y > bottom)
    )
      return null;
    const fraction = (position.x - left) / (right - left);
    return from + Math.max(0, Math.min(1, fraction)) * (to - from);
  };
  return (
    <div
      className={
        comparison ? "min-w-0" : "min-w-0 space-y-3 border-t border-border/60 pt-4 md:col-span-2"
      }
    >
      {!comparison ? <QuotaControls controls={localControls} /> : null}
      <div
        ref={setContainer}
        className="relative"
        onPointerLeave={() => {
          if (!drag && !pinned) setHoverAt(null);
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            setPinned(false);
            setHoverAt(null);
          }
        }}
      >
        <svg
          onPointerMove={(event) => {
            const at = pointerTime(
              event.currentTarget,
              event.clientX,
              event.clientY,
              drag !== null,
            );
            if (!pinned) setHoverAt(at);
            if (drag && at !== null) setDrag({ ...drag, end: at });
          }}
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            const at = pointerTime(event.currentTarget, event.clientX, event.clientY);
            if (at === null) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            setPinned(false);
            setDrag({ start: at, end: at });
            setHoverAt(at);
          }}
          onPointerUp={(event) => {
            if (!drag) return;
            const end =
              pointerTime(event.currentTarget, event.clientX, event.clientY, true) ?? drag.end;
            if (Math.abs(x(end) - x(drag.start)) >= 8 && Math.abs(end - drag.start) >= 60000) {
              setZoom({ from: Math.min(drag.start, end), to: Math.max(drag.start, end) });
              setHoverAt(null);
              setPinned(false);
            } else {
              setHoverAt(end);
              setPinned(true);
            }
            setDrag(null);
            event.currentTarget.releasePointerCapture(event.pointerId);
          }}
          onPointerCancel={() => setDrag(null)}
          onDoubleClick={() => {
            setZoom(null);
            setHoverAt(null);
            setPinned(false);
          }}
          tabIndex={0}
          onFocus={() => setHoverAt(Math.max(from, Math.min(to, now)))}
          onBlur={() => {
            if (!pinned) setHoverAt(null);
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              setZoom(null);
              setHoverAt(null);
              setDrag(null);
              setPinned(false);
            }
            if (event.key === "Enter") {
              event.preventDefault();
              setPinned(!pinned);
            }
            if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
            event.preventDefault();
            setHoverAt(
              Math.max(
                from,
                Math.min(
                  to,
                  (hoverAt ?? from) + ((event.key === "ArrowRight" ? 1 : -1) * (to - from)) / 100,
                ),
              ),
            );
          }}
          ref={setPlot}
          role="img"
          aria-label={gt`Recorded quota and estimated future quota, from left to right`}
          aria-describedby={hovered && !drag ? `${clipId}-tooltip` : undefined}
          viewBox={`0 0 ${plotWidth} ${plotHeight}`}
          className={
            comparison
              ? "w-full touch-pan-y select-none overflow-hidden rounded-xl"
              : "w-full touch-pan-y select-none overflow-visible"
          }
          height={plotHeight}
        >
          <g aria-hidden="true" pointerEvents="none">
            {comparison ? (
              <rect width={plotWidth} height={height} fill={color} fillOpacity={0.07} />
            ) : null}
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
          {!comparison &&
            [0, capacity / 2, capacity].map((used) => (
              <g key={used}>
                <line
                  x1={36}
                  x2={plotWidth - 20}
                  y1={y(used)}
                  y2={y(used)}
                  stroke="var(--border)"
                />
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
          {now >= from && now <= to ? (
            <>
              <line
                x1={x(now)}
                x2={x(now)}
                y1={comparison ? 0 : 10}
                y2={bottom + 6}
                stroke="var(--muted-foreground)"
              />
              {comparison ? (
                <text
                  x={Math.max(43, x(now) - 6)}
                  y={Math.max(32, Math.min(height - 26, y(used) + 4))}
                  fill="var(--foreground)"
                  textAnchor="end"
                  fontSize={12}
                  fontWeight={600}
                  stroke="var(--background)"
                  strokeWidth={3}
                  paintOrder="stroke"
                >
                  {Math.round(100 - (used * 100) / capacity)}%
                </text>
              ) : (
                <text
                  x={x(now)}
                  y={8}
                  textAnchor="middle"
                  fill="var(--muted-foreground)"
                  fontSize={10}
                >{gt`Now`}</text>
              )}
            </>
          ) : null}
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
              <rect x={left} y={0} width={right - left} height={bottom + 18} />
            </clipPath>
            {/* The mobile graph hatches the same stretches the same way. */}
            <pattern id={`${clipId}-empty`} width={6} height={6} patternUnits="userSpaceOnUse">
              <path
                d="M-1 1L1 -1M0 6L6 0M5 7L7 5"
                stroke="var(--muted-foreground)"
                strokeWidth={1}
                opacity={0.3}
              />
            </pattern>
          </defs>
          <g clipPath={`url(#${clipId})`} aria-hidden="true" pointerEvents="none">
            {quotaEmptySpans(combined.forecast?.points ?? [], capacity).map((span) => (
              <rect
                key={span.startMs}
                x={x(span.startMs)}
                y={y(0)}
                width={x(span.endMs) - x(span.startMs)}
                height={y(capacity) - y(0)}
                fill={`url(#${clipId}-empty)`}
              />
            ))}
          </g>
          {showPace ? (
            <g
              clipPath={`url(#${clipId})`}
              fill="none"
              stroke="var(--foreground)"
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
          {lines.map(({ member, segments, forecast, name, index }) => (
            <g
              key={member.account.key}
              stroke={color}
              fill="none"
              strokeWidth={2}
              strokeLinejoin="round"
              opacity={Math.max(0.4, 1 - index * 0.13)}
              pointerEvents="none"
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
                {forecast ? (
                  <path d={path(forecast.points, capacity)} strokeDasharray="5 4" />
                ) : null}
              </g>
              {now >= from && now <= to ? (
                <circle cx={x(now)} cy={y(member.window.usedPercent)} r={3} fill={color} />
              ) : null}
            </g>
          ))}
          {showPace ? (
            <g clipPath={`url(#${clipId})`} fill="none" strokeWidth={1.6} pointerEvents="none">
              {events
                .filter(({ kind }) => kind === "estimate" || kind === "expiry")
                .map(({ at, kind }) => {
                  return (
                    <path
                      key={`${kind}:${at}`}
                      stroke={kind === "expiry" ? "var(--warning)" : "var(--info)"}
                      strokeDasharray={kind === "expiry" ? "2 3" : "5 4"}
                      d={path(resetPace(pool, now, to, at, kind === "expiry"))}
                    />
                  );
                })}
            </g>
          ) : null}
          {events.map(({ at, kind, label }) => (
            <g
              key={`${kind}:${at}`}
              transform={`translate(${x(at)},0)`}
              className={
                kind === "estimate" ? "text-info" : kind === "expiry" ? "text-warning" : undefined
              }
              color={kind === "estimate" || kind === "expiry" ? undefined : color}
              fill="currentColor"
            >
              <title>
                {label} · {new Date(at).toLocaleString()}
              </title>
              {kind !== "observed" && kind !== "projected" ? (
                <line
                  y1={top}
                  y2={bottom}
                  stroke="currentColor"
                  strokeWidth={1.5}
                  strokeDasharray={
                    kind === "estimate" ? "5 4" : kind === "expiry" ? "2 2" : undefined
                  }
                />
              ) : null}
              {kind === "expiry" ? (
                <TicketIcon
                  x={-9}
                  y={comparison ? 19 : 1}
                  width={18}
                  height={18}
                  fill="var(--background)"
                />
              ) : kind === "estimate" ? (
                <path d={`M0,${comparison ? bottom - 12 : bottom + 1} l5,5 -5,5 -5,-5 Z`} />
              ) : (
                <path
                  d={`M-4,${comparison ? bottom - 1 : bottom + 8} l4,-6 4,6 Z`}
                  fillOpacity={kind === "projected" ? 0.5 : 1}
                />
              )}
            </g>
          ))}
          {drag ? (
            <rect
              x={Math.min(x(drag.start), x(drag.end))}
              y={top}
              width={Math.abs(x(drag.end) - x(drag.start))}
              height={height}
              fill={color}
              opacity={0.15}
              pointerEvents="none"
            />
          ) : null}
          {hovered && !drag ? (
            <g pointerEvents="none" aria-hidden="true">
              <line
                x1={x(hovered.atMs)}
                x2={x(hovered.atMs)}
                y1={top}
                y2={bottom}
                stroke="var(--muted-foreground)"
                strokeDasharray="2 3"
              />
              {"usedPercent" in hovered ? (
                <circle
                  cx={x(hovered.atMs)}
                  cy={y(hovered.usedPercent)}
                  r={4}
                  fill={color}
                  stroke="var(--background)"
                  strokeWidth={2}
                />
              ) : null}
            </g>
          ) : null}
          {!comparison &&
            [...new Set([from, now, to])]
              .filter((at) => at >= from && at <= to)
              .map((at) => (
                <text
                  key={at}
                  x={x(at)}
                  y={bottom + 29}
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
        {comparison ? (
          <>
            {comparison.caption}
            {weeklyCodex && details ? (
              <div className="absolute bottom-0.5 right-1">
                <ResetForecast forecast={details} at={estimate?.at} now={now} />
              </div>
            ) : null}
          </>
        ) : null}
        {hovered && !drag && capacity > 0 ? (
          <div
            role="tooltip"
            id={`${clipId}-tooltip`}
            className={`z-50 max-h-[min(28rem,70vh)] overflow-y-auto rounded-md border bg-popover px-3 py-2 text-xs text-popover-foreground shadow-sm ${plotWidth < 560 ? "relative mt-2 w-full" : "absolute top-2 w-80 max-w-[calc(100%-1rem)]"} ${pinned ? "pointer-events-auto" : "pointer-events-none"}`}
            style={
              plotWidth < 560
                ? undefined
                : hovered.atMs > (from + to) / 2
                  ? { left: 8 }
                  : { right: 8 }
            }
          >
            <div className="flex items-center justify-between gap-2">
              <span>{new Date(hovered.atMs).toLocaleString()}</span>
              {pinned ? (
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={() => {
                    setPinned(false);
                    setHoverAt(null);
                  }}
                >{gt`Close`}</Button>
              ) : null}
            </div>
            <div>
              {hovered.kind === "forecast"
                ? gt`Forecast`
                : hovered.kind === "reading"
                  ? gt`Smoothed reading`
                  : gt`No readings`}
            </div>
            {"usedPercent" in hovered ? (
              <div>{gt`${{ percent: (capacity - hovered.usedPercent).toFixed(1) }}% remaining of ${{ capacity }}%`}</div>
            ) : null}
            {"drainPerHour" in hovered && hovered.drainPerHour !== null ? (
              <div>{gt`${{ rate: hovered.drainPerHour.toFixed(2) }}% per hour`}</div>
            ) : null}
            {events
              .filter(({ at }) => Math.abs(x(at) - x(hovered.atMs)) <= 5)
              .map(({ at, kind, label }) => (
                <div key={`${kind}:${at}`}>
                  {label} · {time(at)}
                </div>
              ))}
            {!comparison && hovered.atMs <= now ? (
              <UsageQuotaAttribution
                pool={pool}
                environmentIds={environmentIds}
                history={combined}
                atMs={Math.floor(hovered.atMs / 3600000) * 3600000}
                now={now}
                sinceMs={Math.min(graphRange.from, now - 7 * 86400000)}
                scopeEligible={scopeEligible}
              />
            ) : null}
          </div>
        ) : null}
      </div>
      {comparison?.last ? (
        <div className="relative mt-1 flex justify-between text-2xs text-muted-foreground">
          <span>{time(from)}</span>
          {x(now) > 80 && x(now) < plotWidth - 80 ? (
            <span className="absolute -translate-x-1/2" style={{ left: x(now) }}>{gt`Now`}</span>
          ) : null}
          <span>{time(to)}</span>
        </div>
      ) : null}
      {!comparison ? (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground tabular-nums empty:hidden">
          {[...scheduled].filter(visible).map((at) => (
            <span key={at}>
              <span aria-hidden style={{ color }}>
                ▲{" "}
              </span>
              {gt`Scheduled reset`} · {time(at)}
            </span>
          ))}
          {expiries.filter(visible).map((at) => (
            <span key={at} className="inline-flex items-center gap-1">
              <TicketIcon className="size-4 text-warning" /> {gt`Reset credit expires`} · {time(at)}
            </span>
          ))}
          {weeklyCodex && details ? (
            <ResetForecast forecast={details} at={estimate?.at} now={now} />
          ) : null}
        </div>
      ) : null}
      {!comparison ? (
        <>
          <p className="text-xs text-muted-foreground">{gt`Drag across the graph to zoom. Double-click to reset. Use arrow keys to inspect.`}</p>
          <p className="text-xs text-muted-foreground">{gt`Click to pin.`}</p>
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
        </>
      ) : null}
    </div>
  );
}
