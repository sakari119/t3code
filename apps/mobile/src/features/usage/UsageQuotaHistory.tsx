import { useAtomValue } from "@effect/atom-react";
import { createQuotaHistoryAtomFamily } from "@t3tools/client-runtime/state/usage";
import {
  quotaGraphDays,
  quotaGraphRange,
  quotaHistoryLines,
  quotaPoolHistory,
  smoothQuotaReading,
  quotaPoolTotals,
  quotaGraphSample,
} from "@t3tools/shared/usageLimitHistory";
import type { LimitPoolWindow } from "@t3tools/shared/usageLimits";
import { msg, part, plural, useGT, useMessages } from "gt-react-native";
import { useId, useRef, useState } from "react";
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
import { SymbolView } from "../../components/ui/AppSymbol";
import { Menu } from "../../components/ui/Menu";
import { ThemedSwitch } from "../../components/ui/ThemedSwitch";
import { serverEnvironment } from "../../state/server";
import { Button } from "../../components/ui/Button";
import { UsageQuotaAttribution } from "./UsageQuotaAttribution";

const historyAtom = createQuotaHistoryAtomFamily(serverEnvironment);

function ForecastMenu<Value extends number>({
  label,
  selected,
  options,
  onSelect,
}: {
  readonly label: string;
  readonly selected: Value;
  readonly options: ReadonlyArray<{ readonly value: Value; readonly label: string }>;
  readonly onSelect: (value: Value) => void;
}) {
  const gt = useGT();
  const value = options.find((option) => option.value === selected)?.label ?? "";
  return (
    <Menu
      accessibilityRole="button"
      accessibilityLabel={gt`${{ label }}, ${{ value }}`}
      actions={options.map((option) => ({
        id: String(option.value),
        title: option.label,
        state: option.value === selected ? "on" : undefined,
      }))}
      onPressAction={({ nativeEvent }) => {
        const option = options.find((item) => String(item.value) === nativeEvent.event);
        if (option) onSelect(option.value);
      }}
    >
      <View className="min-h-12 flex-row items-center gap-2 py-1">
        <Text className="shrink text-sm text-foreground-muted">{label}</Text>
        <Text className="flex-1 text-right text-sm font-medium text-foreground">{value}</Text>
        <SymbolView
          name="chevron.down"
          size={14}
          tintColorClassName="accent-chevron"
          type="monochrome"
        />
      </View>
    </Menu>
  );
}

export function UsageQuotaHistory({
  pool,
  color,
  now,
  scopeEligible = false,
}: {
  readonly pool: LimitPoolWindow;
  readonly color: string;
  readonly now: number;
  readonly scopeEligible?: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const [width, setWidth] = useState(0);
  const [hours, setHours] = useState<1 | 3 | 6 | 12 | 24>(6);
  const [multiplier, setMultiplier] = useState(1);
  const [showPace, setShowPace] = useState(true);
  const [zoom, setZoom] = useState<{ from: number; to: number } | null>(null);
  const [inspectAt, setInspectAt] = useState<number | null>(null);
  const [drag, setDrag] = useState<{ start: number; end: number } | null>(null);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const environmentIds = [
    ...new Set(
      pool.members.flatMap((member) =>
        member.account.environments.map((environment) => environment.environmentId),
      ),
    ),
  ].sort();
  const graphRange = quotaGraphRange({
    kind: pool.kind,
    windows: pool.members.map((member) => member.window),
    now,
  });
  const { horizonMs, historyDays } = graphRange;
  const from = zoom?.from ?? graphRange.from;
  const to = zoom?.to ?? graphRange.to;
  const hourlyLabels = to - from <= 86400000;
  const atX = (position: number) =>
    from + Math.max(0, Math.min(1, position / Math.max(1, width))) * (to - from);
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
    fromMs: Math.floor(Math.min(graphRange.from, now - 7 * 86400000) / 3600000) * 3600000,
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
  const inspected = inspectAt === null ? null : quotaGraphSample(lines[0] ?? combined, inspectAt);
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
    <View className="gap-2 border-t border-border pt-1">
      <View>
        <ForecastMenu
          label={gt`Drain`}
          selected={hours}
          onSelect={setHours}
          options={([1, 3, 6, 12, 24] as const).map((count) => ({
            value: count,
            label: m(
              msg`${plural(
                { count },
                { one: part`${{ count }} hour`, other: part`${{ count }} hours` },
              )}`,
            ),
          }))}
        />
        <ForecastMenu
          label={gt`Future usage`}
          selected={multiplier}
          onSelect={setMultiplier}
          options={[
            { value: 0, label: gt`Stop now` },
            { value: 0.5, label: gt`Half the rate` },
            { value: 1, label: gt`Same rate` },
            { value: 2, label: gt`Double the rate` },
          ]}
        />
        <View className="min-h-12 flex-row items-center justify-between gap-2">
          <Text className="shrink text-sm text-foreground-muted">{gt`Pace line`}</Text>
          <ThemedSwitch
            value={showPace}
            onValueChange={setShowPace}
            accessibilityLabel={gt`Pace line`}
          />
        </View>
      </View>
      <View className="gap-1">
        <View className="flex-row justify-between">
          <Text className="text-2xs text-foreground-muted">{capacity}%</Text>
          <Text className="text-2xs text-foreground-muted">
            {now >= from && now <= to ? gt`Now` : gt`History`}
          </Text>
          <Text className="text-2xs text-foreground-muted">{gt`Forecast`}</Text>
        </View>
        <View
          onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
          onTouchStart={(event) => {
            touch.current = { x: event.nativeEvent.locationX, y: event.nativeEvent.locationY };
          }}
          onMoveShouldSetResponder={(event) => {
            const start = touch.current;
            return (
              start !== null &&
              Math.abs(event.nativeEvent.locationX - start.x) > 8 &&
              Math.abs(event.nativeEvent.locationX - start.x) >
                Math.abs(event.nativeEvent.locationY - start.y)
            );
          }}
          onResponderGrant={(event) => {
            const start = atX(touch.current?.x ?? event.nativeEvent.locationX);
            setDrag({ start, end: atX(event.nativeEvent.locationX) });
            setInspectAt(null);
          }}
          onResponderMove={(event) => {
            if (drag) setDrag({ ...drag, end: atX(event.nativeEvent.locationX) });
          }}
          onResponderRelease={(event) => {
            if (drag) {
              const end = atX(event.nativeEvent.locationX);
              if (Math.abs(x(end) - x(drag.start)) >= 8 && Math.abs(end - drag.start) >= 60000)
                setZoom({ from: Math.min(end, drag.start), to: Math.max(end, drag.start) });
            }
            setDrag(null);
            touch.current = null;
          }}
          onResponderTerminate={() => {
            setDrag(null);
            touch.current = null;
          }}
          onResponderTerminationRequest={() => false}
          onTouchEnd={(event) => {
            const start = touch.current;
            if (
              !drag &&
              start &&
              Math.abs(event.nativeEvent.locationX - start.x) < 8 &&
              Math.abs(event.nativeEvent.locationY - start.y) < 8
            )
              setInspectAt(atX(event.nativeEvent.locationX));
          }}
          style={{ height: 180 }}
          accessibilityRole="adjustable"
          accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
          onAccessibilityAction={(event) =>
            setInspectAt(
              Math.max(
                from,
                Math.min(
                  to,
                  (inspectAt ?? from) +
                    ((event.nativeEvent.actionName === "increment" ? 1 : -1) * (to - from)) / 100,
                ),
              ),
            )
          }
          accessibilityLabel={gt`Recorded quota and estimated future quota, from left to right`}
        >
          {width > 0 ? (
            <Svg width={width} height={180} accessible={false} pointerEvents="none">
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
                  {now >= from && now <= to ? (
                    <Circle cx={x(now)} cy={y(member.window.usedPercent)} r={3} fill={color} />
                  ) : null}
                </G>
              ))}
              {drag ? (
                <Rect
                  x={Math.min(x(drag.start), x(drag.end))}
                  y={8}
                  width={Math.abs(x(drag.end) - x(drag.start))}
                  height={154}
                  fill={color}
                  opacity={0.15}
                />
              ) : null}
              {inspected ? (
                <G pointerEvents="none">
                  <Line
                    x1={x(inspected.atMs)}
                    x2={x(inspected.atMs)}
                    y1={8}
                    y2={162}
                    stroke={color}
                    strokeDasharray="2 3"
                  />
                  {"usedPercent" in inspected ? (
                    <Circle
                      cx={x(inspected.atMs)}
                      cy={y(inspected.usedPercent)}
                      r={4}
                      fill={color}
                    />
                  ) : null}
                </G>
              ) : null}
            </Svg>
          ) : null}
        </View>
        <View className="flex-row justify-between">
          <Text className="text-2xs text-foreground-muted">0%</Text>
          <Text className="text-2xs text-foreground-muted">{axisTime(from)}</Text>
          <Text className="text-2xs text-foreground-muted">{axisTime(to)}</Text>
        </View>
      </View>
      <Text className="text-xs text-foreground-muted">{gt`Tap to inspect. Drag horizontally to zoom.`}</Text>
      {zoom ? (
        <Button
          size="compact"
          tone="text"
          label={gt`Reset zoom`}
          onPress={() => {
            setZoom(null);
            setInspectAt(null);
          }}
        />
      ) : null}
      {inspected ? (
        <View className="gap-2 rounded-xl border border-border p-3">
          <Text className="text-xs text-foreground">
            {new Date(inspected.atMs).toLocaleString()}
          </Text>
          <Text className="text-xs text-foreground">
            {inspected.kind === "forecast"
              ? gt`Forecast`
              : inspected.kind === "reading"
                ? gt`Smoothed reading`
                : gt`No readings`}
          </Text>
          {"usedPercent" in inspected ? (
            <Text className="text-xs text-foreground">{gt`${{ percent: (capacity - inspected.usedPercent).toFixed(1) }}% remaining of ${{ capacity }}%`}</Text>
          ) : null}
          {"drainPerHour" in inspected && inspected.drainPerHour !== null ? (
            <Text className="text-xs text-foreground">{gt`${{ rate: inspected.drainPerHour.toFixed(2) }}% per hour`}</Text>
          ) : null}
          {inspected.atMs <= now ? (
            <UsageQuotaAttribution
              pool={pool}
              environmentIds={environmentIds}
              history={combined}
              atMs={Math.floor(inspected.atMs / 3600000) * 3600000}
              now={now}
              sinceMs={Math.min(graphRange.from, now - 7 * 86400000)}
              scopeEligible={scopeEligible}
            />
          ) : null}
          <Button size="compact" tone="text" label={gt`Close`} onPress={() => setInspectAt(null)} />
        </View>
      ) : null}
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
