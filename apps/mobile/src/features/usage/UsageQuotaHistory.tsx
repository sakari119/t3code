import { useAtomValue } from "@effect/atom-react";
import { createQuotaHistoryAtomFamily } from "@t3tools/client-runtime/state/usage";
import { quotaGraphRange, quotaHistoryLines } from "@t3tools/shared/usageLimitHistory";
import type { LimitPoolWindow } from "@t3tools/shared/usageLimits";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";
import { Circle, G, Line, Path, Svg } from "react-native-svg";

import { AppText as Text } from "../../components/ui/AppText";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { serverEnvironment } from "../../state/server";

const historyAtom = createQuotaHistoryAtomFamily(serverEnvironment);
const HOUR = 60 * 60 * 1000;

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
  const [hours, setHours] = useState<1 | 3 | 6>(6);
  const [multiplier, setMultiplier] = useState(1);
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
  const x = (at: number) => ((at - from) / (to - from)) * width;
  const y = (used: number) => 8 + (Math.max(0, Math.min(100, used)) / 100) * 154;
  const lines = quotaHistoryLines(pool, histories, now, { hours, multiplier, horizonMs });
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
          options={([1, 3, 6] as const).map((value) => ({ value, label: `${value}h` }))}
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
        <View className="flex-row justify-between">
          <Text className="text-2xs text-foreground-muted">100%</Text>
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
              {[0, 50, 100].map((used) => (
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
              {lines.map(({ member, points, forecast }, index) => {
                let previous: number | null = null;
                const path = points
                  .filter((point) => point[0] >= from && point[0] <= now)
                  .map(([at, used]) => {
                    const command = previous === null || at - previous > HOUR ? "M" : "L";
                    previous = at;
                    return `${command}${x(at).toFixed(1)},${y(used).toFixed(1)}`;
                  })
                  .join(" ");
                return (
                  <G key={member.account.key} opacity={Math.max(0.4, 1 - index * 0.13)}>
                    <Path d={path} stroke={color} strokeWidth={2} fill="none" />
                    {forecast ? (
                      <Path
                        d={forecast.points
                          .map(
                            (point, index) =>
                              `${index === 0 ? "M" : "L"}${x(point.atMs).toFixed(1)},${y(point.usedPercent).toFixed(1)}`,
                          )
                          .join(" ")}
                        stroke={color}
                        strokeWidth={2}
                        strokeDasharray="5 5"
                        fill="none"
                      />
                    ) : null}
                    {forecast?.resets.map((at) => (
                      <Path key={at} d={`M${x(at) - 3},174 l3,-5 l3,5 Z`} fill={color} />
                    ))}
                    <Circle cx={x(now)} cy={y(member.window.usedPercent)} r={3} fill={color} />
                  </G>
                );
              })}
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
          {member.account.displayName ??
            member.account.email ??
            gt`Account ${{ number: index + 1 }}`}
          {forecast
            ? gt` · ${{ rate: forecast.ratePerHour.toFixed(1) }}%/h${{ empty: forecast.emptyAtMs === null ? "" : gt` · Empty ${{ time: time(forecast.emptyAtMs) }}` }}`
            : gt` · More history needed`}
        </Text>
      ))}
    </View>
  );
}
