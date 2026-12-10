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
import { useGT } from "gt-react-native";
import { useId, useState } from "react";
import { View } from "react-native";
import {
  Circle,
  ClipPath,
  Defs,
  G,
  Line,
  LinearGradient,
  Path,
  Rect,
  Stop,
  Svg,
} from "react-native-svg";

import { AppText as Text } from "../../components/ui/AppText";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { ThemedSwitch } from "../../components/ui/ThemedSwitch";
import { serverEnvironment } from "../../state/server";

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
  const [width, setWidth] = useState(0);
  const [hours, setHours] = useState<1 | 3 | 6 | 12 | 24>(6);
  const [multiplier, setMultiplier] = useState(1);
  const [showPace, setShowPace] = useState(true);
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
  const { capacity, used } = quotaPoolTotals(pool);
  const x = (at: number) => ((at - from) / (to - from)) * width;
  const y = (used: number) => 8 + (Math.max(0, Math.min(capacity, used)) / capacity) * 154;
  const days = quotaGraphDays(from, to);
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
  }));
  const clipId = `quota-plot-${useId().replace(/:/g, "")}`;
  const gradientId = `${clipId}-fill`;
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
  const axisTime = (at: number) =>
    new Intl.DateTimeFormat(
      undefined,
      hourlyLabels ? { hour: "numeric", minute: "2-digit" } : { month: "short", day: "numeric" },
    ).format(at);
  return (
    <View className="gap-3 border-t border-border pt-4">
      <View className="flex-row items-center justify-between gap-3">
        <Text className="text-xs text-foreground-muted">{gt`Drain`}</Text>
        <SegmentedControl
          selected={hours}
          onSelect={setHours}
          options={([1, 3, 6, 12, 24] as const).map((value) => ({ value, label: `${value}h` }))}
        />
      </View>
      <Text className="text-xs text-foreground-muted">{gt`Future usage`}</Text>
      <SegmentedControl
        selected={multiplier}
        onSelect={setMultiplier}
        options={[
          { value: 0, label: gt`Stop now` },
          { value: 0.5, label: gt`Half the rate` },
          { value: 1, label: gt`Same rate` },
          { value: 2, label: gt`Double the rate` },
        ]}
      />
      <View className="gap-1">
        <View className="flex-row items-center justify-between">
          <Text className="text-xs text-foreground-muted">{gt`Pace line`}</Text>
          <ThemedSwitch
            value={showPace}
            onValueChange={setShowPace}
            accessibilityLabel={gt`Pace line`}
          />
        </View>
        <View className="flex-row justify-between">
          <Text className="text-2xs text-foreground-muted">{capacity}%</Text>
          <Text className="text-2xs text-foreground-muted">{gt`Now`}</Text>
          <Text className="text-2xs text-foreground-muted">{gt`Forecast`}</Text>
        </View>
        <View
          onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
          style={{ height: 180 }}
          accessibilityRole="image"
          accessibilityLabel={gt`Recorded quota and estimated future quota, from left to right`}
        >
          {width > 0 ? (
            <Svg width={width} height={180} accessible={false}>
              <G pointerEvents="none">
                {days.map((day) => (
                  <G key={day.startMs}>
                    {day.weekend ? (
                      <Rect
                        x={x(Math.max(from, day.startMs))}
                        y={y(0)}
                        width={x(Math.min(to, day.endMs)) - x(Math.max(from, day.startMs))}
                        height={y(capacity) - y(0)}
                        fill={color}
                        fillOpacity={0.055}
                      />
                    ) : null}
                    {day.startMs >= from ? (
                      <Line
                        x1={x(day.startMs)}
                        x2={x(day.startMs)}
                        y1={y(0)}
                        y2={y(capacity)}
                        stroke={color}
                        opacity={0.1}
                      />
                    ) : null}
                  </G>
                ))}
              </G>
              {[0, capacity / 2, capacity].map((used) => (
                <Line
                  key={used}
                  x1={0}
                  x2={width}
                  y1={y(used)}
                  y2={y(used)}
                  stroke={color}
                  opacity={0.15}
                />
              ))}
              <Line x1={x(now)} x2={x(now)} y1={0} y2={170} stroke={color} opacity={0.5} />
              <Defs>
                <LinearGradient
                  id={gradientId}
                  x1={0}
                  x2={0}
                  y1={y(0)}
                  y2={y(capacity)}
                  gradientUnits="userSpaceOnUse"
                >
                  <Stop offset="0%" stopColor={color} stopOpacity={0.28} />
                  <Stop offset="100%" stopColor={color} stopOpacity={0.015} />
                </LinearGradient>
                <ClipPath id={clipId}>
                  <Rect x={0} y={0} width={width} height={170} />
                </ClipPath>
              </Defs>
              {showPace ? (
                <G
                  clipPath={`url(#${clipId})`}
                  fill="none"
                  stroke="white"
                  strokeOpacity={0.22}
                  strokeWidth={1}
                  pointerEvents="none"
                >
                  {lines.map(({ member, pace }) => (
                    <Path key={member.account.key} d={path(pace)} />
                  ))}
                </G>
              ) : null}
              {lines.map(({ member, segments, resets, forecast }, index) => (
                <G key={member.account.key} opacity={Math.max(0.4, 1 - index * 0.13)}>
                  <G clipPath={`url(#${clipId})`}>
                    <G fill={`url(#${gradientId})`} stroke="none" pointerEvents="none">
                      {segments.map((segment) => (
                        <Path
                          key={`fill:${segment.kind}:${segment.points[0]!.atMs}`}
                          d={area(segment.points)}
                        />
                      ))}
                      {forecast ? <Path d={area(forecast.points)} opacity={0.5} /> : null}
                    </G>
                    {segments.map((segment) =>
                      segment.kind === "gap" ? (
                        <Path
                          key={`gap:${segment.points[0]!.atMs}`}
                          d={path(segment.points)}
                          stroke={color}
                          strokeWidth={1.5}
                          strokeDasharray="1 4"
                          strokeLinecap="round"
                          opacity={0.6}
                          fill="none"
                        />
                      ) : segment.points.length === 1 ? (
                        <Circle
                          key={`reading:${segment.points[0]!.atMs}`}
                          cx={x(segment.points[0]!.atMs)}
                          cy={y(segment.points[0]!.usedPercent)}
                          r={1.5}
                          fill={color}
                        />
                      ) : (
                        <Path
                          key={`reading:${segment.points[0]!.atMs}`}
                          d={path(segment.points)}
                          stroke={color}
                          strokeWidth={2}
                          strokeLinejoin="round"
                          fill="none"
                        />
                      ),
                    )}
                    {forecast ? (
                      <Path
                        d={path(forecast.points)}
                        stroke={color}
                        strokeWidth={2}
                        strokeDasharray="5 4"
                        fill="none"
                      />
                    ) : null}
                  </G>
                  {[...resets, ...(forecast?.resets ?? [])]
                    .filter((at) => at >= from && at <= to)
                    .map((at) => (
                      <Path key={at} d={`M${x(at) - 3},174 l3,-5 l3,5 Z`} fill={color} />
                    ))}
                  <Circle cx={x(now)} cy={y(member.window.usedPercent)} r={3} fill={color} />
                </G>
              ))}
            </Svg>
          ) : null}
        </View>
        <View className="flex-row justify-between">
          <Text className="text-2xs text-foreground-muted">0%</Text>
          <Text className="text-2xs text-foreground-muted">{axisTime(from)}</Text>
          <Text className="text-2xs text-foreground-muted">{axisTime(to)}</Text>
        </View>
      </View>
      {lines.map(({ member, forecast }, index) => (
        <Text key={member.account.key} className="text-xs text-foreground-muted">
          {pool.members.length > 1
            ? gt`Total`
            : (member.account.displayName ??
              member.account.email ??
              gt`Account ${{ number: index + 1 }}`)}
          {forecast && forecast.drainPerHour !== null
            ? gt` · Drain ${{ rate: forecast.drainPerHour.toFixed(1) }}%/h`
            : gt` · More history needed`}
          {forecast && forecast.pacePerHour !== null
            ? gt` · Window average ${{ rate: forecast.pacePerHour.toFixed(1) }}%/h`
            : null}
          {forecast && forecast.emptyAtMs !== null
            ? gt` · Empty ${{ time: time(forecast.emptyAtMs) }}`
            : null}
        </Text>
      ))}
    </View>
  );
}
