import { useAtomValue } from "@effect/atom-react";
import type {
  EnvironmentId,
  ServerProvider,
  UsageLimitHistorySeries,
  UsageProviderKind,
} from "@t3tools/contracts";
import { normalizeProviderAccentColor } from "@t3tools/client-runtime/state/provider-instance-display";
import {
  addLocalDays,
  averageDailyUsage,
  dailyUsage,
  hourlyUsage,
  levelSlots,
  projectLimit,
  startOfLocalDay,
} from "@t3tools/shared/usageLimitHistory";
import { AsyncResult } from "effect/reactivity";
import { useGT } from "gt-react";
import { useState } from "react";

import { cn } from "../../lib/utils";
import { environmentPresentations } from "../../state/presentation";
import { serverEnvironment } from "../../state/server";
import { PROVIDER_PRESENTATION } from "./usageProviders";

const HISTORY_INPUT = { days: 14 } as const;
const SLOT_MINUTES = 30;
const DAY_COUNT = 7;

function providerColor(driver: ServerProvider["driver"], accent: string | undefined): string {
  const normalized = normalizeProviderAccentColor(accent);
  if (normalized) return normalized;
  const match = Object.values(PROVIDER_PRESENTATION).find((entry) => entry.driverKind === driver);
  return match?.color ?? "currentColor";
}

function formatPercent(value: number): string {
  return `${Math.round(value)}%`;
}

/** Usage-limit history panels for every selected environment, under the live limit bars. */
export function UsageLimitHistorySection({
  selectedEnvironmentIds,
  hiddenProviders,
  now,
  hour12,
}: {
  readonly selectedEnvironmentIds: ReadonlySet<EnvironmentId> | null;
  readonly hiddenProviders: ReadonlySet<UsageProviderKind>;
  readonly now: number;
  readonly hour12: boolean | undefined;
}) {
  const presentations = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);
  const hiddenDrivers = new Set<ServerProvider["driver"]>(
    [...hiddenProviders].map((provider) => PROVIDER_PRESENTATION[provider].driverKind),
  );
  const environments = [...presentations].filter(
    ([id, presentation]) =>
      (selectedEnvironmentIds === null || selectedEnvironmentIds.has(id)) &&
      presentation.connection.phase === "connected",
  );
  return (
    <div className="mt-6 flex flex-col gap-4">
      {environments.map(([environmentId, presentation]) => (
        <EnvironmentLimitHistory
          key={environmentId}
          environmentId={environmentId}
          environmentLabel={environments.length > 1 ? presentation.entry.target.label : null}
          providers={presentation.serverConfig?.providers ?? []}
          hiddenDrivers={hiddenDrivers}
          now={now}
          hour12={hour12}
        />
      ))}
    </div>
  );
}

function EnvironmentLimitHistory({
  environmentId,
  environmentLabel,
  providers,
  hiddenDrivers,
  now,
  hour12,
}: {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string | null;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly hiddenDrivers: ReadonlySet<ServerProvider["driver"]>;
  readonly now: number;
  readonly hour12: boolean | undefined;
}) {
  const result = useAtomValue(
    serverEnvironment.usageLimitHistory({ environmentId, input: HISTORY_INPUT }),
  );
  // Servers without this RPC, or without access, simply show no history.
  const history = AsyncResult.getOrElse(result, () => null);
  if (!history) return null;
  const byInstance = new Map<string, UsageLimitHistorySeries[]>();
  for (const series of history.series) {
    if (hiddenDrivers.has(series.driver) || series.points.length === 0) continue;
    const list = byInstance.get(series.instanceId) ?? [];
    list.push(series);
    byInstance.set(series.instanceId, list);
  }
  if (byInstance.size === 0) return null;
  return (
    <>
      {[...byInstance].map(([instanceId, seriesList]) => {
        const provider = providers.find((candidate) => candidate.instanceId === instanceId);
        const first = seriesList[0]!;
        const name = provider?.displayName ?? instanceId;
        return (
          <ProviderLimitHistory
            key={instanceId}
            title={environmentLabel ? `${name} · ${environmentLabel}` : name}
            color={providerColor(first.driver, provider?.accentColor)}
            seriesList={seriesList}
            now={now}
            hour12={hour12}
          />
        );
      })}
    </>
  );
}

const WINDOW_ORDER: Record<string, number> = { weekly: 0, session: 1, monthly: 2, other: 3 };

function ProviderLimitHistory({
  title,
  color,
  seriesList,
  now,
  hour12,
}: {
  readonly title: string;
  readonly color: string;
  readonly seriesList: ReadonlyArray<UsageLimitHistorySeries>;
  readonly now: number;
  readonly hour12: boolean | undefined;
}) {
  const gt = useGT();
  const sorted = [...seriesList].sort(
    (a, b) => (WINDOW_ORDER[a.windowKind] ?? 9) - (WINDOW_ORDER[b.windowKind] ?? 9),
  );
  const [windowId, setWindowId] = useState(sorted[0]!.windowId);
  const series = sorted.find((candidate) => candidate.windowId === windowId) ?? sorted[0]!;
  const today = startOfLocalDay(now);
  // Null follows today, so a page left open past midnight moves to the new day.
  const [pickedDay, setSelectedDay] = useState<number | null>(null);
  const selectedDay = pickedDay ?? today;
  const points = series.points;

  const week = dailyUsage(points, now, DAY_COUNT);
  const previousWeek = dailyUsage(points, addLocalDays(today, -DAY_COUNT), DAY_COUNT);
  const average = averageDailyUsage(week);
  const lastWeekAverage = averageDailyUsage(previousWeek);
  const selected = week.find((day) => day.dayStartMs === selectedDay) ?? week[week.length - 1]!;
  const projection = projectLimit(points, now);
  const dayLabel = (ms: number, style: "weekday" | "day") =>
    new Intl.DateTimeFormat(
      undefined,
      style === "day" ? { day: "numeric" } : { weekday: "narrow" },
    ).format(ms);
  const timeLabel = (ms: number) =>
    new Intl.DateTimeFormat(undefined, {
      weekday: "short",
      hour: "numeric",
      minute: "2-digit",
      ...(hour12 === undefined ? {} : { hour12 }),
    }).format(ms);

  return (
    <section className="rounded-2xl border border-border bg-card p-4">
      <header className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-medium">
          <span aria-hidden className="size-2.5 rounded-full" style={{ backgroundColor: color }} />
          {title}
        </h3>
        {sorted.length > 1 ? (
          <div className="flex gap-1" role="tablist">
            {sorted.map((candidate) => (
              <button
                key={candidate.windowId}
                type="button"
                role="tab"
                aria-selected={candidate.windowId === series.windowId}
                onClick={() => setWindowId(candidate.windowId)}
                className={cn(
                  "rounded-full px-2.5 py-0.5 text-xs",
                  candidate.windowId === series.windowId
                    ? "bg-accent text-accent-foreground"
                    : "text-muted-foreground hover:bg-accent/50",
                )}
              >
                {candidate.windowLabel}
              </button>
            ))}
          </div>
        ) : (
          <span className="text-xs text-muted-foreground">{series.windowLabel}</span>
        )}
      </header>

      <div className="mb-4 flex justify-between gap-1">
        {week.map((day) => (
          <button
            key={day.dayStartMs}
            type="button"
            onClick={() => setSelectedDay(day.dayStartMs)}
            className={cn(
              "flex size-9 items-center justify-center rounded-full text-sm tabular-nums",
              day.dayStartMs === selected.dayStartMs
                ? "bg-accent font-medium text-accent-foreground"
                : "text-muted-foreground hover:bg-accent/50",
            )}
          >
            {dayLabel(day.dayStartMs, "day")}
          </button>
        ))}
      </div>

      <PanelTitle>{gt("Limit level")}</PanelTitle>
      <LevelChart
        points={points}
        dayStartMs={selected.dayStartMs}
        projection={selected.dayStartMs === today ? projection : null}
        now={now}
        color={color}
      />
      {projection && projection.method !== "none" && selected.dayStartMs === today ? (
        <p className="mt-2 text-xs text-muted-foreground">
          {projection.runsOutAtMs !== null
            ? gt("At your usual pace, this limit runs out around {time}.", {
                time: timeLabel(projection.runsOutAtMs),
              })
            : projection.resetsAtMs !== null
              ? gt("At your usual pace, about {percent} used when it resets {time}.", {
                  percent: formatPercent(projection.percentAtEnd),
                  time: timeLabel(projection.resetsAtMs),
                })
              : gt("At your usual pace, about {percent} used in a day.", {
                  percent: formatPercent(projection.percentAtEnd),
                })}
        </p>
      ) : null}

      <div className="mt-5 flex items-baseline justify-between">
        <PanelTitle>{gt("Daily usage")}</PanelTitle>
        <span className="text-lg font-semibold tabular-nums">
          {formatPercent(selected.percent)}
        </span>
      </div>
      <DailyChart
        week={week}
        previousWeek={previousWeek}
        average={average}
        selectedDayStartMs={selected.dayStartMs}
        color={color}
        dayLabel={(ms) => dayLabel(ms, "weekday")}
      />
      <div className="mt-1 flex gap-4 text-xs text-muted-foreground">
        {average !== null ? (
          <span>{gt("Average: {percent}", { percent: formatPercent(average) })}</span>
        ) : null}
        {lastWeekAverage !== null ? (
          <span>
            {gt("Last week's average: {percent}", { percent: formatPercent(lastWeekAverage) })}
          </span>
        ) : null}
      </div>

      <PanelTitle className="mt-5">{gt("Hourly usage")}</PanelTitle>
      <HourlyChart values={hourlyUsage(points, selected.dayStartMs)} color={color} />
    </section>
  );
}

function PanelTitle({
  children,
  className,
}: {
  readonly children: React.ReactNode;
  readonly className?: string;
}) {
  return (
    <h4 className={cn("mb-2 text-xs font-medium text-muted-foreground", className)}>{children}</h4>
  );
}

const CHART_HEIGHT = 100;

function HourAxis() {
  return (
    <div className="mt-1 flex justify-between text-3xs text-muted-foreground tabular-nums">
      <span>0</span>
      <span>6</span>
      <span>12</span>
      <span>18</span>
      <span>24</span>
    </div>
  );
}

function LevelChart({
  points,
  dayStartMs,
  projection,
  now,
  color,
}: {
  readonly points: UsageLimitHistorySeries["points"];
  readonly dayStartMs: number;
  readonly projection: ReturnType<typeof projectLimit>;
  readonly now: number;
  readonly color: string;
}) {
  const gt = useGT();
  const slots = levelSlots(points, dayStartMs, SLOT_MINUTES);
  const slotMs = SLOT_MINUTES * 60 * 1000;
  const nowSlot = Math.floor((now - dayStartMs) / slotMs);
  // Projected level at the end of each remaining slot today.
  const projected = slots.map((_, index) => {
    if (!projection || index <= nowSlot) return null;
    const slotEnd = dayStartMs + (index + 1) * slotMs;
    let level: number | null = null;
    for (const point of projection.points) if (point.atMs <= slotEnd) level = point.usedPercent;
    return level;
  });
  const width = slots.length * 10;
  return (
    <div>
      <svg
        viewBox={`0 0 ${width} ${CHART_HEIGHT}`}
        preserveAspectRatio="none"
        className="h-28 w-full"
        role="img"
        aria-label={gt("Limit level")}
      >
        <line x1={0} x2={width} y1={0.5} y2={0.5} className="stroke-border" strokeDasharray="4 4" />
        {slots
          .map((value, slot) => ({ slot, value, startMs: dayStartMs + slot * slotMs }))
          .map(({ slot, value, startMs }) => {
            const shown = value ?? projected[slot];
            if (shown === null || shown === undefined) return null;
            const height = Math.max(1, (shown / 100) * CHART_HEIGHT);
            return (
              <rect
                key={startMs}
                x={slot * 10 + 1.5}
                width={7}
                y={CHART_HEIGHT - height}
                height={height}
                rx={2}
                fill={value === null ? "currentColor" : color}
                className={value === null ? "text-muted-foreground/30" : undefined}
              />
            );
          })}
      </svg>
      <HourAxis />
    </div>
  );
}

function DailyChart({
  week,
  previousWeek,
  average,
  selectedDayStartMs,
  color,
  dayLabel,
}: {
  readonly week: ReturnType<typeof dailyUsage>;
  readonly previousWeek: ReturnType<typeof dailyUsage>;
  readonly average: number | null;
  readonly selectedDayStartMs: number;
  readonly color: string;
  readonly dayLabel: (ms: number) => string;
}) {
  const gt = useGT();
  const max = Math.max(
    10,
    ...week.map((day) => day.percent),
    ...previousWeek.map((d) => d.percent),
  );
  const scale = (value: number) => (value / max) * CHART_HEIGHT;
  const width = week.length * 40;
  return (
    <div>
      <svg
        viewBox={`0 0 ${width} ${CHART_HEIGHT}`}
        preserveAspectRatio="none"
        className="h-28 w-full"
        role="img"
        aria-label={gt("Daily usage")}
      >
        {previousWeek.map((day, index) =>
          day.hasData ? (
            <rect
              key={`previous-${day.dayStartMs}`}
              x={index * 40 + 2}
              width={36}
              y={CHART_HEIGHT - scale(day.percent)}
              height={scale(day.percent)}
              className="fill-muted-foreground/15"
            />
          ) : null,
        )}
        {week.map((day, index) => {
          const height = Math.max(day.hasData ? 2 : 0, scale(day.percent));
          return (
            <rect
              key={day.dayStartMs}
              x={index * 40 + 12}
              width={16}
              y={CHART_HEIGHT - height}
              height={height}
              rx={6}
              fill={color}
              opacity={day.dayStartMs === selectedDayStartMs ? 1 : 0.7}
            />
          );
        })}
        {average !== null ? (
          <line
            x1={0}
            x2={width}
            y1={CHART_HEIGHT - scale(average)}
            y2={CHART_HEIGHT - scale(average)}
            className="stroke-muted-foreground"
            strokeDasharray="4 4"
            vectorEffect="non-scaling-stroke"
          />
        ) : null}
      </svg>
      <div className="mt-1 flex justify-around text-3xs text-muted-foreground uppercase">
        {week.map((day) => (
          <span key={day.dayStartMs}>{dayLabel(day.dayStartMs)}</span>
        ))}
      </div>
    </div>
  );
}

function HourlyChart({ values, color }: { readonly values: number[]; readonly color: string }) {
  const gt = useGT();
  const max = Math.max(5, ...values);
  const width = values.length * 10;
  return (
    <div>
      <svg
        viewBox={`0 0 ${width} ${CHART_HEIGHT}`}
        preserveAspectRatio="none"
        className="h-20 w-full"
        role="img"
        aria-label={gt("Hourly usage")}
      >
        {values
          .map((value, hour) => ({ hour, value }))
          .map(({ hour, value }) => {
            if (value <= 0) return null;
            const height = Math.max(2, (value / max) * CHART_HEIGHT);
            return (
              <rect
                key={hour}
                x={hour * 10 + 2.5}
                width={5}
                y={CHART_HEIGHT - height}
                height={height}
                rx={2}
                fill={color}
              />
            );
          })}
      </svg>
      <HourAxis />
    </div>
  );
}
