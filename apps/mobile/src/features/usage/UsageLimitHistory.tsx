import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, ServerProvider, UsageLimitHistorySeries } from "@t3tools/contracts";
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
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { Line, Rect, Svg } from "react-native-svg";

import { AppText as Text } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import { environmentPresentations } from "../../state/presentation";
import { serverEnvironment } from "../../state/server";
import { PROVIDER_LABEL, usageProviderKind, useProviderColors } from "./usageProviders";

const HISTORY_INPUT = { days: 14 } as const;
const SLOT_MINUTES = 30;
const DAY_COUNT = 7;
const CHART_HEIGHT = 100;
const WINDOW_ORDER: Record<string, number> = { weekly: 0, session: 1, monthly: 2, other: 3 };

function formatPercent(value: number): string {
  return `${Math.round(value)}%`;
}

/** Usage-limit history cards for the selected environments, under the live limits. */
export function UsageLimitHistorySection({
  now,
  selectedEnvironmentIds,
}: {
  readonly now: number;
  readonly selectedEnvironmentIds: ReadonlySet<EnvironmentId> | null;
}) {
  const presentations = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);
  const environments = [...presentations].filter(
    ([id, presentation]) =>
      (selectedEnvironmentIds === null || selectedEnvironmentIds.has(id)) &&
      presentation.connection.phase === "connected",
  );
  return (
    <View className="gap-6">
      {environments.map(([environmentId, presentation]) => (
        <EnvironmentLimitHistory
          key={environmentId}
          environmentId={environmentId}
          environmentLabel={environments.length > 1 ? presentation.entry.target.label : null}
          providers={presentation.serverConfig?.providers ?? []}
          now={now}
        />
      ))}
    </View>
  );
}

function EnvironmentLimitHistory({
  environmentId,
  environmentLabel,
  providers,
  now,
}: {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string | null;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly now: number;
}) {
  const colors = useProviderColors();
  const result = useAtomValue(
    serverEnvironment.usageLimitHistory({ environmentId, input: HISTORY_INPUT }),
  );
  // Servers without this RPC, or without access, simply show no history.
  const history = AsyncResult.getOrElse(result, () => null);
  if (!history) return null;
  const byInstance = new Map<string, UsageLimitHistorySeries[]>();
  for (const series of history.series) {
    if (series.points.length === 0) continue;
    const list = byInstance.get(series.instanceId) ?? [];
    list.push(series);
    byInstance.set(series.instanceId, list);
  }
  return (
    <>
      {[...byInstance].map(([instanceId, seriesList]) => {
        const provider = providers.find((candidate) => candidate.instanceId === instanceId);
        const kind = usageProviderKind(seriesList[0]!.driver);
        const name = provider?.displayName ?? (kind ? PROVIDER_LABEL[kind] : instanceId);
        const color =
          normalizeProviderAccentColor(provider?.accentColor) ?? (kind ? colors[kind] : "#8b8b8b");
        return (
          <ProviderLimitHistory
            key={instanceId}
            title={environmentLabel ? `${name} · ${environmentLabel}` : name}
            color={color}
            seriesList={seriesList}
            now={now}
          />
        );
      })}
    </>
  );
}

function ProviderLimitHistory({
  title,
  color,
  seriesList,
  now,
}: {
  readonly title: string;
  readonly color: string;
  readonly seriesList: ReadonlyArray<UsageLimitHistorySeries>;
  readonly now: number;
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
  const isToday = selected.dayStartMs === today;
  const timeLabel = (ms: number) =>
    new Intl.DateTimeFormat(undefined, {
      weekday: "short",
      hour: "numeric",
      minute: "2-digit",
    }).format(ms);

  return (
    <View className="gap-3 rounded-[24px] bg-grouped-card p-4">
      <View className="flex-row items-center justify-between gap-2">
        <View className="flex-row items-center gap-2">
          <View className="size-2.5 rounded-full" style={{ backgroundColor: color }} />
          <Text className="text-base font-t3-medium text-foreground">{title}</Text>
        </View>
        <View className="flex-row gap-1">
          {sorted.map((candidate) => (
            <Pressable
              key={candidate.windowId}
              accessibilityRole="tab"
              accessibilityState={{ selected: candidate.windowId === series.windowId }}
              onPress={() => setWindowId(candidate.windowId)}
              className={cn(
                "rounded-full px-2.5 py-0.5",
                candidate.windowId === series.windowId ? "bg-foreground/10" : null,
              )}
            >
              <Text className="text-xs text-foreground-muted">{candidate.windowLabel}</Text>
            </Pressable>
          ))}
        </View>
      </View>

      <View className="flex-row justify-between">
        {week.map((day) => (
          <Pressable
            key={day.dayStartMs}
            accessibilityRole="button"
            onPress={() => setSelectedDay(day.dayStartMs)}
            className={cn(
              "size-9 items-center justify-center rounded-full",
              day.dayStartMs === selected.dayStartMs ? "bg-foreground/10" : null,
            )}
          >
            <Text
              className={cn(
                "text-sm",
                day.dayStartMs === selected.dayStartMs
                  ? "font-t3-medium text-foreground"
                  : "text-foreground-muted",
              )}
            >
              {new Intl.DateTimeFormat(undefined, { day: "numeric" }).format(day.dayStartMs)}
            </Text>
          </Pressable>
        ))}
      </View>

      <Text className="text-sm text-foreground-muted">{gt("Limit level")}</Text>
      <LevelChart
        points={points}
        dayStartMs={selected.dayStartMs}
        projection={isToday ? projection : null}
        now={now}
        color={color}
        label={gt("Limit level")}
      />
      {projection && projection.method !== "none" && isToday ? (
        <Text className="text-xs text-foreground-muted">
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
        </Text>
      ) : null}

      <View className="mt-2 flex-row items-baseline justify-between">
        <Text className="text-sm text-foreground-muted">{gt("Daily usage")}</Text>
        <Text className="text-lg font-t3-medium text-foreground">
          {formatPercent(selected.percent)}
        </Text>
      </View>
      <DailyChart
        week={week}
        previousWeek={previousWeek}
        average={average}
        selectedDayStartMs={selected.dayStartMs}
        color={color}
        label={gt("Daily usage")}
      />
      <View className="flex-row flex-wrap gap-x-4">
        {average !== null ? (
          <Text className="text-xs text-foreground-muted">
            {gt("Average: {percent}", { percent: formatPercent(average) })}
          </Text>
        ) : null}
        {lastWeekAverage !== null ? (
          <Text className="text-xs text-foreground-muted">
            {gt("Last week's average: {percent}", { percent: formatPercent(lastWeekAverage) })}
          </Text>
        ) : null}
      </View>

      <Text className="mt-2 text-sm text-foreground-muted">{gt("Hourly usage")}</Text>
      <HourlyChart
        values={hourlyUsage(points, selected.dayStartMs)}
        color={color}
        label={gt("Hourly usage")}
      />
    </View>
  );
}

/** Measures its width so the SVG draws in real pixels, as the other usage charts do. */
function ChartFrame({
  height,
  label,
  children,
}: {
  readonly height: number;
  readonly label: string;
  readonly children: (width: number) => React.ReactNode;
}) {
  const [width, setWidth] = useState(0);
  return (
    <View
      accessible
      accessibilityLabel={label}
      style={{ height }}
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
    >
      {width > 0 ? children(width) : null}
    </View>
  );
}

function HourAxis() {
  return (
    <View className="flex-row justify-between">
      {["0", "6", "12", "18", "24"].map((hour) => (
        <Text key={hour} className="text-2xs text-foreground-muted">
          {hour}
        </Text>
      ))}
    </View>
  );
}

function LevelChart({
  points,
  dayStartMs,
  projection,
  now,
  color,
  label,
}: {
  readonly points: UsageLimitHistorySeries["points"];
  readonly dayStartMs: number;
  readonly projection: ReturnType<typeof projectLimit>;
  readonly now: number;
  readonly color: string;
  readonly label: string;
}) {
  const slots = levelSlots(points, dayStartMs, SLOT_MINUTES);
  const slotMs = SLOT_MINUTES * 60 * 1000;
  const nowSlot = Math.floor((now - dayStartMs) / slotMs);
  const bars = slots.map((value, slot) => {
    let projected: number | null = null;
    if (projection && slot > nowSlot) {
      const slotEnd = dayStartMs + (slot + 1) * slotMs;
      for (const point of projection.points)
        if (point.atMs <= slotEnd) projected = point.usedPercent;
    }
    return { startMs: dayStartMs + slot * slotMs, slot, value, projected };
  });
  return (
    <View className="gap-1">
      <ChartFrame height={112} label={label}>
        {(width) => {
          const step = width / bars.length;
          return (
            <Svg width={width} height={112}>
              {bars.map(({ startMs, slot, value, projected }) => {
                const shown = value ?? projected;
                if (shown === null) return null;
                const height = Math.max(1, (shown / 100) * 112);
                return (
                  <Rect
                    key={startMs}
                    x={slot * step + step * 0.15}
                    width={step * 0.7}
                    y={112 - height}
                    height={height}
                    rx={2}
                    fill={color}
                    opacity={value === null ? 0.25 : 1}
                  />
                );
              })}
            </Svg>
          );
        }}
      </ChartFrame>
      <HourAxis />
    </View>
  );
}

function DailyChart({
  week,
  previousWeek,
  average,
  selectedDayStartMs,
  color,
  label,
}: {
  readonly week: ReturnType<typeof dailyUsage>;
  readonly previousWeek: ReturnType<typeof dailyUsage>;
  readonly average: number | null;
  readonly selectedDayStartMs: number;
  readonly color: string;
  readonly label: string;
}) {
  const max = Math.max(
    10,
    ...week.map((day) => day.percent),
    ...previousWeek.map((d) => d.percent),
  );
  const scale = (value: number) => (value / max) * CHART_HEIGHT;
  return (
    <View className="gap-1">
      <ChartFrame height={CHART_HEIGHT} label={label}>
        {(width) => {
          const step = width / week.length;
          return (
            <Svg width={width} height={CHART_HEIGHT}>
              {previousWeek.map((day, position) =>
                day.hasData ? (
                  <Rect
                    key={`previous-${day.dayStartMs}`}
                    x={position * step + step * 0.08}
                    width={step * 0.84}
                    y={CHART_HEIGHT - scale(day.percent)}
                    height={scale(day.percent)}
                    fill={color}
                    opacity={0.12}
                  />
                ) : null,
              )}
              {week.map((day, position) => {
                const height = Math.max(day.hasData ? 2 : 0, scale(day.percent));
                return (
                  <Rect
                    key={day.dayStartMs}
                    x={position * step + step * 0.3}
                    width={step * 0.4}
                    y={CHART_HEIGHT - height}
                    height={height}
                    rx={6}
                    fill={color}
                    opacity={day.dayStartMs === selectedDayStartMs ? 1 : 0.7}
                  />
                );
              })}
              {average !== null ? (
                <Line
                  x1={0}
                  x2={width}
                  y1={CHART_HEIGHT - scale(average)}
                  y2={CHART_HEIGHT - scale(average)}
                  stroke={color}
                  strokeOpacity={0.6}
                  strokeDasharray="4 4"
                />
              ) : null}
            </Svg>
          );
        }}
      </ChartFrame>
      <View className="flex-row justify-around">
        {week.map((day) => (
          <Text key={day.dayStartMs} className="text-2xs text-foreground-muted">
            {new Intl.DateTimeFormat(undefined, { weekday: "narrow" }).format(day.dayStartMs)}
          </Text>
        ))}
      </View>
    </View>
  );
}

function HourlyChart({
  values,
  color,
  label,
}: {
  readonly values: number[];
  readonly color: string;
  readonly label: string;
}) {
  const max = Math.max(5, ...values);
  const bars = values.map((value, hour) => ({ hour, value }));
  return (
    <View className="gap-1">
      <ChartFrame height={80} label={label}>
        {(width) => {
          const step = width / bars.length;
          return (
            <Svg width={width} height={80}>
              {bars.map(({ hour, value }) => {
                if (value <= 0) return null;
                const height = Math.max(2, (value / max) * 80);
                return (
                  <Rect
                    key={hour}
                    x={hour * step + step * 0.25}
                    width={step * 0.5}
                    y={80 - height}
                    height={height}
                    rx={2}
                    fill={color}
                  />
                );
              })}
            </Svg>
          );
        }}
      </ChartFrame>
      <HourAxis />
    </View>
  );
}
