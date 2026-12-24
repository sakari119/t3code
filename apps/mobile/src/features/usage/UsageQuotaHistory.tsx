import { useAtomValue } from "@effect/atom-react";
import { createQuotaHistoryAtomFamily } from "@t3tools/client-runtime/state/usage";
import {
  comparisonRange,
  resetCreditExpiries,
  resetPace,
} from "@t3tools/client-runtime/state/quotaResets";
import {
  quotaHistoryLines,
  quotaPoolHistory,
  smoothQuotaReading,
  quotaPoolTotals,
  quotaEmptySpans,
  quotaGraphDays,
  quotaGraphSample,
} from "@t3tools/shared/usageLimitHistory";
import type { LimitPoolWindow } from "@t3tools/shared/usageLimits";
import { msg, part, plural, useGT, useMessages } from "gt-react-native";
import { type ReactNode, useId, useRef, useState } from "react";
import { Pressable, View } from "react-native";
import {
  Circle,
  ClipPath,
  Defs,
  G,
  Line,
  LinearGradient,
  Path,
  Pattern,
  Rect,
  Stop,
  Svg,
} from "react-native-svg";
import { useResolveClassNames } from "uniwind";

import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { Menu } from "../../components/ui/Menu";
import { ThemedSwitch } from "../../components/ui/ThemedSwitch";
import { usageLimitsShowUsedAtom } from "../../state/preferences";
import { serverEnvironment } from "../../state/server";
import { Button } from "../../components/ui/Button";
import { UsageQuotaAttribution } from "./UsageQuotaAttribution";

const DAY_MS = 86_400_000;
const LANE_HEIGHT = 72;
export const graphTextShadow = {
  textShadowColor: "rgba(0,0,0,0.95)",
  textShadowOffset: { width: 0, height: 1 },
  textShadowRadius: 3,
};
export const estimateBlue = "#59adff";
export const creditColor = "#f4c542";
const ticketSize = 16;
const historyAtom = createQuotaHistoryAtomFamily(serverEnvironment);

function ForecastMenu<Value extends number>({
  label,
  selected,
  compact,
  options,
  onSelect,
}: {
  readonly label: string;
  readonly selected: Value;
  readonly compact: string;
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
      <View className="min-h-11 flex-row items-center justify-center gap-1 px-2">
        <Text numberOfLines={1} className="text-sm font-medium tabular-nums text-foreground">
          {compact}
        </Text>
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

interface QuotaSeries {
  readonly pool: LimitPoolWindow;
  readonly color: string;
  readonly label: string;
}

export function GraphToggle({
  expanded,
  onPress,
  label,
}: {
  readonly expanded: boolean;
  readonly onPress: () => void;
  readonly label: string;
}) {
  const gt = useGT();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded }}
      accessibilityLabel={`${label}, ${expanded ? gt`Show less` : gt`Show more`}`}
      className="size-11 items-center justify-center -mr-2"
      onPress={onPress}
    >
      <SymbolView
        name={expanded ? "chevron.up" : "chevron.down"}
        size={16}
        tintColorClassName="accent-chevron"
        type="monochrome"
      />
    </Pressable>
  );
}

export function useQuotaPlot(
  series: readonly QuotaSeries[],
  now: number,
  initiallyExpanded = false,
) {
  const [rangeDays, setRangeDays] = useState(7);
  const [hours, setHours] = useState<1 | 3 | 6 | 12 | 24>(6);
  const [multiplier, setMultiplier] = useState(1);
  const [showPace, setShowPace] = useState(true);
  const [expanded, setExpanded] = useState(initiallyExpanded);
  const toggle = () => setExpanded((value) => !value);
  const comparing = series.length > 1;
  const sources = comparing && !expanded ? [] : series;
  const environmentIds = [
    ...new Set(
      sources.flatMap(({ pool }) =>
        pool.members.flatMap((member) =>
          member.account.environments.map((environment) => environment.environmentId),
        ),
      ),
    ),
  ].sort();
  const graphRange = comparisonRange(now, rangeDays);
  const { horizonMs, historyDays } = graphRange;
  const histories = useAtomValue(
    historyAtom(JSON.stringify({ environmentIds, days: historyDays })),
  );
  const lines = sources.map(({ pool, color, label }) => {
    const { capacity, used } = quotaPoolTotals(pool);
    const members = quotaHistoryLines(pool, histories, now, {
      hours,
      multiplier,
      horizonMs,
      fromMs: Math.floor(Math.min(graphRange.from, now - 7 * DAY_MS) / 3600000) * 3600000,
    });
    const combined = quotaPoolHistory(members, graphRange.from, graphRange.to);
    const scale = comparing ? 100 / capacity : 1;
    return {
      ...combined,
      pool,
      color,
      label,
      capacity,
      used,
      scale,
      segments: expanded
        ? combined.segments.map((segment) =>
            segment.kind === "reading"
              ? { ...segment, points: smoothQuotaReading(segment.points) }
              : segment,
          )
        : combined.segments,
    };
  });
  return {
    now,
    expanded,
    toggle,
    lines,
    comparing,
    environmentIds,
    graphRange,
    rangeDays,
    setRangeDays,
    hours,
    setHours,
    multiplier,
    setMultiplier,
    showPace,
    setShowPace,
  };
}

export function UsageQuotaHistory({
  plot,
  scopeEligible,
  captions,
  extraReset,
}: {
  readonly plot: ReturnType<typeof useQuotaPlot>;
  readonly scopeEligible?: boolean;
  readonly extraReset?: { readonly index: number; readonly at: number } | null;
  readonly captions?: readonly ((timerInset: number, timerGap: number) => ReactNode)[];
}) {
  const gt = useGT();
  const m = useMessages();
  const { color: hatchColor } = useResolveClassNames("text-foreground-muted");
  const showUsed = useAtomValue(usageLimitsShowUsedAtom) === true;
  const {
    now,
    lines,
    comparing,
    environmentIds,
    graphRange,
    rangeDays,
    setRangeDays,
    hours,
    setHours,
    multiplier,
    setMultiplier,
    showPace,
    setShowPace,
  } = plot;
  const [width, setWidth] = useState(0);
  const [zoom, setZoom] = useState<{ from: number; to: number } | null>(null);
  const [inspectAt, setInspectAt] = useState<number | null>(null);
  const [drag, setDrag] = useState<{ start: number; end: number } | null>(null);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const clipId = `quota-plot-${useId().replace(/:/g, "")}`;
  const first = lines[0];
  if (!first) return null;
  const capacity = comparing ? 100 : first.capacity;
  const height = comparing ? LANE_HEIGHT : 180;
  const top = comparing ? 0 : 8;
  const ticketTop = top + 2;
  const bottom = comparing ? height : 162;
  const from = zoom?.from ?? graphRange.from;
  const to = zoom?.to ?? graphRange.to;
  const hourlyLabels = to - from <= DAY_MS;
  const atX = (position: number) =>
    from + Math.max(0, Math.min(1, position / Math.max(1, width))) * (to - from);
  const x = (at: number) => ((at - from) / (to - from)) * width;
  const y = (used: number) =>
    top + (Math.max(0, Math.min(capacity, used)) / capacity) * (bottom - top);
  const samples =
    inspectAt === null
      ? []
      : lines.map((line) => ({ line, sample: quotaGraphSample(line, inspectAt) }));
  const days = quotaGraphDays(from, to);
  // Given emptyAt, the line skips stretches that stay empty; the hatch shows those instead.
  const path = (
    points: readonly { readonly atMs: number; readonly usedPercent: number }[],
    scale = 1,
    { emptyAt = Infinity, splitResets = false }: { emptyAt?: number; splitResets?: boolean } = {},
  ) =>
    points
      .map((point, index) => {
        const previous = points[index - 1];
        // Each reset marker draws its own vertical line. Start a new slope after the jump.
        const move =
          !previous ||
          (splitResets && previous.atMs === point.atMs) ||
          (previous.usedPercent >= emptyAt && point.usedPercent >= emptyAt);
        return `${move ? "M" : "L"}${x(point.atMs).toFixed(1)},${y(point.usedPercent * scale).toFixed(1)}`;
      })
      .join(" ");
  const area = (points: Parameters<typeof path>[0], scale = 1) => {
    const first = points[0];
    const last = points.at(-1);
    if (!first || !last) return "";
    return `${path(points, scale)} L${x(last.atMs).toFixed(1)},${y(capacity)} L${x(first.atMs).toFixed(1)},${y(capacity)} Z`;
  };
  const axisTime = (at: number) =>
    new Intl.DateTimeFormat(
      undefined,
      hourlyLabels ? { hour: "numeric", minute: "2-digit" } : { month: "short", day: "numeric" },
    ).format(at);
  const description = gt`Recorded quota and estimated future quota, from left to right`;
  const selectedTime =
    comparing && inspectAt !== null
      ? new Intl.DateTimeFormat(undefined, {
          month: "short",
          day: "numeric",
          hour: "numeric",
          minute: "2-digit",
        }).format(inspectAt)
      : null;
  const renderPlot = (line: (typeof lines)[number], index: number) => {
    const { segments, resets, forecast, pace, scale, used, color } = line;
    const id = `${clipId}-${index}`;
    const sample = samples[index]?.sample;
    const nowY = y(used * scale);
    const nowShown = now >= from && now <= to;
    const resetAt = extraReset?.index === index ? extraReset.at : null;
    const tickets = resetCreditExpiries(line.pool, now)
      .filter((at) => at >= from && at <= to)
      .map((at) => ({
        at,
        left: Math.max(0, Math.min(width - ticketSize, x(at) - ticketSize / 2)),
      }));
    // Leave the ticket at its exact time. Move the clocks around it.
    const nearTimer = tickets.find(({ left }) => left + ticketSize > width - 80);
    const timerInset = nearTimer ? width - nearTimer.left : 4;
    const creditEdge = width - timerInset - 80;
    const nearCredit = tickets.find(
      ({ left }) => left < creditEdge && left + ticketSize > creditEdge - 76,
    );
    const timerGap = nearCredit ? creditEdge - nearCredit.left : 0;
    const point = sample ? ("usedPercent" in sample ? sample.usedPercent : null) : used;
    const percent = point === null ? null : showUsed ? point * scale : 100 - point * scale;
    const value = percent === null ? "–" : `${percent.toFixed(sample ? 1 : 0)}%`;
    const markerX = x(inspectAt ?? now);
    const markerY = point === null ? height / 2 : y(point * scale);
    const percentTop = Math.max(22, Math.min(height - 40, markerY - 10));
    return (
      <>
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
            ) {
              const position = event.nativeEvent.locationX;
              setInspectAt(
                comparing && inspectAt !== null && Math.abs(position - markerX) < 8
                  ? null
                  : atX(position),
              );
            }
          }}
          style={{ height }}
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
          accessibilityLabel={comparing ? `${line.label}, ${description}` : description}
          accessibilityValue={
            selectedTime
              ? { text: `${selectedTime}, ${percent === null ? gt`No readings` : value}` }
              : undefined
          }
        >
          {width > 0 ? (
            <Svg width={width} height={height} accessible={false} pointerEvents="none">
              <Defs>
                <LinearGradient
                  id={`${id}-fill`}
                  x1={0}
                  x2={0}
                  y1={y(0)}
                  y2={y(capacity)}
                  gradientUnits="userSpaceOnUse"
                >
                  <Stop offset="0%" stopColor={color} stopOpacity={0.28} />
                  <Stop offset="100%" stopColor={color} stopOpacity={0.015} />
                </LinearGradient>
                <ClipPath id={`${id}-clip`}>
                  <Rect
                    x={0}
                    y={0}
                    width={width}
                    height={comparing ? height : 170}
                    rx={comparing ? 10 : 0}
                  />
                </ClipPath>
                {/* The account bars hatch used quota the same way. */}
                <Pattern id={`${id}-empty`} width={6} height={6} patternUnits="userSpaceOnUse">
                  <Path
                    d="M-1 1L1 -1M0 6L6 0M5 7L7 5"
                    stroke={typeof hatchColor === "string" ? hatchColor : color}
                    strokeWidth={1}
                    opacity={0.3}
                  />
                </Pattern>
              </Defs>
              <G clipPath={`url(#${id}-clip)`} pointerEvents="none">
                {comparing ? (
                  <Rect width={width} height={height} fill={color} fillOpacity={0.06} />
                ) : null}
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
                {comparing
                  ? null
                  : [0, capacity / 2, capacity].map((level) => (
                      <Line
                        key={level}
                        x1={0}
                        x2={width}
                        y1={y(level)}
                        y2={y(level)}
                        stroke={color}
                        opacity={0.15}
                      />
                    ))}
                {quotaEmptySpans(forecast?.points ?? [], line.capacity).map((span) => (
                  <Rect
                    key={span.startMs}
                    x={x(span.startMs)}
                    y={y(0)}
                    width={x(span.endMs) - x(span.startMs)}
                    height={y(capacity) - y(0)}
                    fill={`url(#${id}-empty)`}
                  />
                ))}
                <Line
                  x1={x(now)}
                  x2={x(now)}
                  y1={0}
                  y2={comparing ? bottom : 170}
                  stroke={color}
                  opacity={0.5}
                />
                <G fill={`url(#${id}-fill)`} stroke="none">
                  {segments.map((segment) => (
                    <Path
                      key={`${segment.kind}:${segment.points[0]!.atMs}`}
                      d={area(segment.points, scale)}
                    />
                  ))}
                  {forecast ? <Path d={area(forecast.points, scale)} opacity={0.5} /> : null}
                </G>
                {showPace ? (
                  <Path
                    d={path(pace, scale)}
                    fill="none"
                    stroke={color}
                    strokeOpacity={0.55}
                    strokeWidth={1.5}
                  />
                ) : null}
                {segments.map((segment) =>
                  segment.kind === "gap" ? (
                    <Path
                      key={`gap:${segment.points[0]!.atMs}`}
                      d={path(segment.points, scale)}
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
                      cy={y(segment.points[0]!.usedPercent * scale)}
                      r={1.5}
                      fill={color}
                    />
                  ) : (
                    <Path
                      key={`reading:${segment.points[0]!.atMs}`}
                      d={path(segment.points, scale)}
                      stroke={color}
                      strokeWidth={2}
                      strokeLinejoin="round"
                      fill="none"
                    />
                  ),
                )}
                {forecast ? (
                  <Path
                    d={path(forecast.points, scale, { emptyAt: line.capacity })}
                    stroke={color}
                    strokeWidth={2}
                    strokeDasharray="5 4"
                    fill="none"
                  />
                ) : null}
                {tickets.map(({ at }) => (
                  <G key={at}>
                    {showPace ? (
                      <Path
                        d={path(resetPace(line.pool, now, to, at, true), scale, {
                          splitResets: true,
                        })}
                        stroke={creditColor}
                        strokeWidth={1.7}
                        strokeDasharray="2 3"
                        fill="none"
                      />
                    ) : null}
                    <Line
                      x1={x(at)}
                      x2={x(at)}
                      y1={ticketTop + ticketSize}
                      y2={bottom}
                      stroke={creditColor}
                      strokeWidth={1.5}
                      strokeDasharray="2 2"
                    />
                  </G>
                ))}
                {resetAt !== null && resetAt <= to ? (
                  <G>
                    {resetAt >= from ? (
                      <Line
                        x1={x(resetAt)}
                        x2={x(resetAt)}
                        y1={top}
                        y2={bottom}
                        stroke={estimateBlue}
                        strokeWidth={1.5}
                        strokeDasharray="1 3"
                      />
                    ) : null}
                    {showPace ? (
                      <Path
                        d={path(resetPace(line.pool, now, to, resetAt, false), scale, {
                          splitResets: true,
                        })}
                        stroke={estimateBlue}
                        strokeWidth={1.7}
                        strokeDasharray="4 3"
                        fill="none"
                      />
                    ) : null}
                  </G>
                ) : null}
              </G>
              {comparing
                ? null
                : [...resets, ...(forecast?.resets ?? [])]
                    .filter((at) => at >= from && at <= to)
                    .map((at) => (
                      <Path key={at} d={`M${x(at) - 3},174 l3,-5 l3,5 Z`} fill={color} />
                    ))}
              {nowShown ? <Circle cx={x(now)} cy={nowY} r={3} fill={color} /> : null}
              {drag ? (
                <Rect
                  x={Math.min(x(drag.start), x(drag.end))}
                  y={top}
                  width={Math.abs(x(drag.end) - x(drag.start))}
                  height={bottom - top}
                  fill={color}
                  opacity={0.15}
                />
              ) : null}
              {inspectAt !== null ? (
                <G pointerEvents="none">
                  <Line
                    x1={x(inspectAt)}
                    x2={x(inspectAt)}
                    y1={top}
                    y2={bottom}
                    stroke={color}
                    strokeDasharray="2 3"
                  />
                  {sample && "usedPercent" in sample ? (
                    <Circle
                      cx={x(sample.atMs)}
                      cy={y(sample.usedPercent * scale)}
                      r={4}
                      fill={color}
                    />
                  ) : null}
                </G>
              ) : null}
            </Svg>
          ) : null}
          {width > 0
            ? tickets.map(({ at, left }) => (
                <View
                  key={at}
                  pointerEvents="none"
                  className="absolute rounded bg-grouped-card"
                  style={{ top: ticketTop, left }}
                >
                  <SymbolView name="ticket" size={ticketSize} tintColor={creditColor} />
                </View>
              ))
            : null}
        </View>
        {comparing && (nowShown || sample) && width > 0 ? (
          <View
            pointerEvents="none"
            className={sample ? "absolute rounded-md bg-grouped-card/90 px-1.5 py-0.5" : "absolute"}
            style={{
              top: percentTop,
              ...(markerX < 78 ? { left: markerX + 7 } : { right: width - markerX + 7 }),
            }}
          >
            <Text
              style={graphTextShadow}
              className="text-xs font-t3-medium tabular-nums text-foreground"
            >
              {value}
            </Text>
          </View>
        ) : null}
        {comparing ? (
          <View pointerEvents="box-none" className="absolute inset-x-1 inset-y-1">
            {captions?.[index]?.(timerInset, timerGap)}
          </View>
        ) : null}
      </>
    );
  };
  return (
    <View className="gap-2 border-t border-border pt-1">
      <View className="flex-row items-center justify-between gap-1">
        <ForecastMenu
          label={gt`History`}
          compact={gt`${{ count: rangeDays }}d`}
          selected={rangeDays}
          onSelect={(value) => {
            setRangeDays(value);
            setZoom(null);
            setInspectAt(null);
            setDrag(null);
          }}
          options={[1, 2, 3, 4, 5, 6, 7, 14, 30, 60, 90].map((count) => ({
            value: count,
            label: gt`${plural(
              { count },
              { one: part`${{ count }} day`, other: part`${{ count }} days` },
            )}`,
          }))}
        />
        <ForecastMenu
          label={gt`Drain`}
          compact={gt`${{ hours }}h`}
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
          compact={`${multiplier}×`}
          selected={multiplier}
          onSelect={setMultiplier}
          options={[
            { value: 0, label: gt`Stop now` },
            { value: 0.5, label: gt`Half the rate` },
            { value: 1, label: gt`Same rate` },
            { value: 2, label: gt`Double the rate` },
          ]}
        />
        <ThemedSwitch
          value={showPace}
          onValueChange={setShowPace}
          accessibilityLabel={gt`Pace line`}
        />
      </View>
      <View className="gap-1">
        {comparing ? (
          <View className="gap-2">
            {lines.map((line, index) => (
              <View key={line.pool.members[0]!.account.key}>{renderPlot(line, index)}</View>
            ))}
          </View>
        ) : (
          <>
            <View className="flex-row justify-between">
              <Text className="text-2xs text-foreground-muted">{capacity}%</Text>
              {now >= from && now <= to ? (
                <Text
                  numberOfLines={1}
                  className="absolute w-16 text-center text-2xs text-foreground-muted"
                  style={{ left: Math.max(36, Math.min(width - 64, x(now) - 32)) }}
                >
                  {gt`Now`}
                </Text>
              ) : null}
              {to < now || x(now) < width - 110 ? (
                <Text className="text-2xs text-foreground-muted">
                  {to < now ? gt`History` : gt`Forecast`}
                </Text>
              ) : null}
            </View>
            {renderPlot(first, 0)}
          </>
        )}
        <View className="flex-row items-center justify-between">
          <Text className="text-2xs text-foreground-muted">{axisTime(from)}</Text>
          {selectedTime ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Close`}
              hitSlop={8}
              className="shrink flex-row items-center gap-1 rounded-md bg-subtle-strong px-2 py-1"
              onPress={() => setInspectAt(null)}
            >
              <Text
                numberOfLines={1}
                className="shrink text-2xs font-t3-medium tabular-nums text-foreground"
              >
                {selectedTime}
              </Text>
              <SymbolView name="xmark" size={12} tintColorClassName="accent-icon" />
            </Pressable>
          ) : comparing && x(now) > 72 && x(now) < width - 72 ? (
            <Text
              numberOfLines={1}
              className="absolute w-16 text-center text-2xs text-foreground-muted"
              style={{ left: x(now) - 32 }}
            >
              {gt`Now`}
            </Text>
          ) : null}
          <Text className="text-2xs text-foreground-muted">{axisTime(to)}</Text>
        </View>
      </View>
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
      {!comparing && inspectAt !== null ? (
        <View className="gap-2 rounded-xl border border-border p-3">
          <Text className="text-xs text-foreground">{new Date(inspectAt).toLocaleString()}</Text>
          {samples.map(({ line, sample }) => (
            <View key={line.pool.members[0]!.account.key} className="gap-0.5">
              <Text className="text-xs text-foreground">
                {sample.kind === "forecast"
                  ? gt`Forecast`
                  : sample.kind === "reading"
                    ? gt`Smoothed reading`
                    : gt`No readings`}
              </Text>
              {"usedPercent" in sample ? (
                <Text className="text-xs text-foreground">{gt`${{ percent: (capacity - sample.usedPercent * line.scale).toFixed(1) }}% remaining of ${{ capacity }}%`}</Text>
              ) : null}
              {"drainPerHour" in sample && sample.drainPerHour !== null ? (
                <Text className="text-xs text-foreground">{gt`${{ rate: (sample.drainPerHour * line.scale).toFixed(2) }}% per hour`}</Text>
              ) : null}
            </View>
          ))}
          {scopeEligible !== undefined && inspectAt <= now ? (
            <UsageQuotaAttribution
              pool={first.pool}
              environmentIds={environmentIds}
              history={first}
              atMs={Math.floor(inspectAt / 3600000) * 3600000}
              now={now}
              sinceMs={Math.min(graphRange.from, now - 7 * DAY_MS)}
              scopeEligible={scopeEligible}
            />
          ) : null}
          <Button size="compact" tone="text" label={gt`Close`} onPress={() => setInspectAt(null)} />
        </View>
      ) : null}
    </View>
  );
}
