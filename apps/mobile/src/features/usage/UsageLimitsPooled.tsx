import { ProviderNotices, useUpdates } from "./ProviderNotices";
import { usageLimitsShowUsedAtom } from "../../state/preferences";
import { SavedUsage } from "./SavedUsage";
import { quotaPoolTotals } from "@t3tools/shared/usageLimitHistory";
import { useAtomValue } from "@effect/atom-react";
import { useIsFocused, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { providerClients } from "@t3tools/client-runtime/provider-clients";
import { normalizeProviderAccentColor } from "@t3tools/client-runtime/state/provider-instance-display";
import {
  collectHttpQuotaSources,
  collectLimitAccounts,
  collectLimitPools,
  displayLimitWindows,
  paceRemainingPercent,
  remainingPercent,
  type LimitAccount,
  type LimitPoolWindow,
  type LimitPool,
} from "@t3tools/shared/usageLimits";
import {
  formatDuration,
  collectExternalUsageLinks,
  collectLimitNotices,
  cursorUsageWindowDetails,
} from "@t3tools/shared/usageLimitsCopy";
import { msg, T, useGT, useMessages, Var, plural, part } from "gt-react-native";
import { createContext, type ReactNode, use, useId, useState, useEffect } from "react";
import { Pressable, View } from "react-native";
import { useNowMinuteMs } from "../../lib/clock";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { Sheet } from "../../components/ui/Sheet";
import { ClipPath, Defs, G, Path, Pattern, Rect, Svg } from "react-native-svg";
import { useResolveClassNames } from "uniwind";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { ProviderIcon } from "../../components/ProviderIcon";
import type { MessageResolver } from "../../i18n/messages";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { environmentPresentations } from "../../state/presentation";
import { NativeWorkspaceTabActivityContext } from "../../native/v5-workspace-context";
import { useAtomValueWhileVisible } from "../home/home-route-visibility";
import { ResetCreditSwitch } from "./ResetCreditSwitch";
import { resetTargets } from "./resetCreditSchedule";
import { refillLabel, ResetCredits, resetLabels } from "./UsageLimitsSection";
import { usageProviderKind, useProviderColors } from "./usageProviders";
import { Menu } from "../../components/ui/Menu";
import {
  codexResetDetails,
  comparablePools,
  extraWeeklyReset,
  requestResetForecast,
  resetCreditExpiries,
  resetSource,
} from "@t3tools/client-runtime/state/quotaResets";
import {
  graphTextShadow,
  estimateBlue,
  creditColor,
  GraphToggle,
  useQuotaPlot,
  UsageQuotaHistory,
} from "./UsageQuotaHistory";

const PACE_LABEL = {
  ahead: msg("Ahead of pace"),
  on: msg("On pace"),
  under: msg("Under pace"),
} as const;

function accountName(account: LimitAccount, resolve: MessageResolver) {
  if (account.displayName) return account.displayName;
  if (!account.email) return providerClients.get(account.driver)?.label ?? account.driver;
  return (
    emailInitials(account.email) || resolve(msg({ context: "fallback account name" })`Account`)
  );
}

function emailInitials(email: string) {
  const [local = "", domain = ""] = email.split("@");
  return `${local[0] ?? ""}${domain[0] ?? ""}`.toUpperCase();
}

function accountHue(email: string) {
  let hash = 0;
  for (let index = 0; index < email.length; index += 1) {
    hash = (hash * 31 + email.charCodeAt(index)) | 0;
  }
  return Math.abs(hash) % 360;
}

// Same hashed hue as the web account chip, so an account keeps its color across clients.
function AccountChip({ email }: { readonly email: string }) {
  const hue = accountHue(email);
  return (
    <View
      className="size-5 items-center justify-center rounded-full"
      style={{ backgroundColor: `hsl(${hue}, 45%, 82%)` }}
    >
      <Text className="text-[9px] font-t3-bold" style={{ color: `hsl(${hue}, 45%, 28%)` }}>
        {emailInitials(email)}
      </Text>
    </View>
  );
}

// Same gap-and-tick as the Limits rows; labeled pooled bars use edge notches to stay off text.
function PaceGap({
  timeLeft,
  children,
  notched = false,
}: {
  readonly timeLeft: number | null;
  readonly children: ReactNode;
  readonly notched?: boolean;
}) {
  const [width, setWidth] = useState(0);
  const tickX =
    timeLeft === null || width < 6
      ? null
      : Math.min(Math.max((width * timeLeft) / 100, 3), width - 3);
  return (
    <View
      pointerEvents="none"
      className="absolute inset-0"
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
    >
      {tickX === null || notched
        ? children
        : (
            [
              [0, tickX - 3],
              [tickX + 3, width],
            ] as const
          ).map(([start, end]) => (
            <View
              key={start}
              className="absolute top-0 bottom-0 overflow-hidden"
              style={{ left: start, width: end - start }}
            >
              <View className="absolute top-0 bottom-0" style={{ left: -start, width }}>
                {children}
              </View>
            </View>
          ))}
      {tickX !== null && notched ? (
        (["top", "bottom"] as const).map((edge) => (
          <View
            key={edge}
            className={
              edge === "top"
                ? "absolute top-0 h-1.5 w-1.5 items-center rounded-b-[2px] bg-grouped-card py-px"
                : "absolute bottom-0 h-1.5 w-1.5 items-center rounded-t-[2px] bg-grouped-card py-px"
            }
            style={{ left: tickX - 3 }}
          >
            <View className="w-0.5 flex-1 rounded-full bg-foreground" />
          </View>
        ))
      ) : tickX !== null ? (
        <View
          className="absolute top-0.5 bottom-0.5 w-0.5 rounded-full bg-foreground"
          style={{ left: tickX - 1 }}
        />
      ) : null}
    </View>
  );
}

function AccountSegment({
  remaining,
  color,
  refillPercent,
}: {
  readonly remaining: number;
  readonly color: string;
  readonly refillPercent: number;
}) {
  const patternId = useId().replace(/:/g, "");
  const { color: mutedColor } = useResolveClassNames("text-foreground-muted");
  const [size, setSize] = useState({ width: 0, height: 0 });
  const used = (size.width * (100 - remaining)) / 100;
  const refill = Math.min(used, (size.width * refillPercent) / 100);
  return (
    <View
      pointerEvents="none"
      className="absolute inset-0"
      onLayout={(event) => {
        const { width, height } = event.nativeEvent.layout;
        setSize((previous) =>
          previous.width === width && previous.height === height ? previous : { width, height },
        );
      }}
    >
      {size.width > 0 && size.height > 0 ? (
        // Numeric canvas dimensions clear Android SVG geometry cached before a segment resized.
        // The shapes are numeric too: iOS resolves percentages against the canvas size it first drew.
        <Svg width={size.width} height={size.height} accessible={false}>
          <Defs>
            <ClipPath id={`${patternId}used`}>
              <Rect x={30} width={Math.max(0, size.width - 30)} height={size.height} />
            </ClipPath>
            <Pattern id={`${patternId}u`} width={6} height={6} patternUnits="userSpaceOnUse">
              <Path
                d="M-1 1L1 -1M0 6L6 0M5 7L7 5"
                stroke={typeof mutedColor === "string" ? mutedColor : color}
                strokeWidth={1}
                opacity={0.3}
              />
            </Pattern>
            <Pattern id={`${patternId}r`} width={6} height={6} patternUnits="userSpaceOnUse">
              <Path d="M-1 1L1 -1M0 6L6 0M5 7L7 5" stroke={color} strokeWidth={1} opacity={0.22} />
            </Pattern>
          </Defs>
          {/* Used quota is a hatched, unfilled track on the left; what is left fills from the right. */}
          <G clipPath={`url(#${patternId}used)`}>
            {used > 0 ? (
              <Rect width={used} height={size.height} fill={`url(#${patternId}u)`} />
            ) : null}
            {refill > 0 ? (
              <Rect
                x={used - refill}
                width={refill}
                height={size.height}
                fill={`url(#${patternId}r)`}
              />
            ) : null}
          </G>
          <Rect
            x={used}
            width={size.width - used}
            height={size.height}
            fill={color}
            opacity={0.35}
          />
        </Svg>
      ) : null}
    </View>
  );
}

function CreditCountdown({
  pool,
  now,
  inGraph = false,
}: {
  readonly pool: LimitPoolWindow;
  readonly now: number;
  readonly inGraph?: boolean;
}) {
  const m = useMessages();
  const gt = useGT();
  const expiry = resetCreditExpiries(pool, now)[0];
  if (!expiry || expiry - now > 30 * 86_400_000) return null;
  const duration = formatDuration(expiry - now, m);
  return (
    <View
      accessible
      accessibilityLabel={`${gt`Reset credits`}, ${duration}`}
      className="flex-row items-center gap-1"
    >
      <SymbolView name="ticket" size={15} tintColor={creditColor} />
      <Text
        numberOfLines={1}
        className="shrink text-xs font-t3-medium tabular-nums"
        style={{
          ...(inGraph ? graphTextShadow : {}),
          color: creditColor,
          lineHeight: 16,
          includeFontPadding: false,
        }}
      >
        {duration}
      </Text>
    </View>
  );
}

function PoolWindowCard({
  driver,
  pool,
  color,
  now,
  environmentIds,
  label,
  description,
  wide,
  scopeEligible,
}: {
  readonly driver: LimitPool["driver"];
  readonly pool: LimitPoolWindow;
  readonly color: string;
  readonly now: number;
  readonly environmentIds: readonly string[] | null;
  readonly label?: string | null;
  readonly description?: string;
  readonly wide: boolean;
  readonly scopeEligible: boolean;
}) {
  const showUsed = useAtomValue(usageLimitsShowUsedAtom) === true;
  const totals = quotaPoolTotals(pool);
  const navigation = useNavigation();
  const gt = useGT();
  const m = useMessages();
  const [barWidth, setBarWidth] = useState(0);
  // Each segment needs room for its account, percent and reset to label itself.
  const segmentWidth = barWidth / Math.max(pool.columns.length, 1);
  const stacked = !wide || segmentWidth < 220;
  const nextRefill = pool.resets.find((reset) => reset.at > now && reset.restoresPercent > 0);
  const expiry = resetCreditExpiries(pool, now)[0];
  const compactRefill = expiry !== undefined && expiry - now <= 30 * 86400000 && barWidth < 324;
  const openAccount = (account: LimitAccount) =>
    navigation.navigate("SettingsUsageAccount", {
      accountKey: account.key,
      windowId: pool.id,
      windowKind: pool.kind,
      environmentIds,
    });
  const provider = providerClients.get(driver)?.label ?? driver;
  const title = label === null ? provider : `${provider} ${label ?? pool.label}`;
  const plot = useQuotaPlot([{ pool, color, label: title, scopeEligible }], now);
  const drain = plot.lines[0]?.forecast?.drainPerHour;
  const summary = (
    <>
      <View className="flex-row items-center justify-end gap-2">
        <ProviderIcon provider={driver} size={18} />
        <Text numberOfLines={1} className="min-w-0 flex-1 text-sm font-t3-medium text-foreground">
          {title}
        </Text>
        <View className="-my-2">
          <GraphToggle expanded={plot.expanded} onPress={plot.toggle} label={title} />
        </View>
      </View>
      <View className="flex-row items-center justify-between gap-1">
        <View className="shrink flex-row items-center gap-1">
          <Text
            numberOfLines={1}
            className="text-3xl font-t3-bold tabular-nums text-foreground"
            style={{ lineHeight: 34, includeFontPadding: false }}
          >
            {showUsed ? Math.round(totals.used) : totals.remaining}%
          </Text>
          <View className="shrink">
            {drain != null ? (
              <Text
                accessibilityLabel={gt`${{ rate: drain.toFixed(1) }}% per hour`}
                numberOfLines={1}
                className="text-xs tabular-nums text-foreground-muted"
                style={metricLine}
              >{`↓ ${drain.toFixed(1)}%/h`}</Text>
            ) : null}
            <Text numberOfLines={1} className="text-xs text-foreground-muted" style={metricLine}>
              {showUsed ? (
                <T context="consumed usage percentage">used</T>
              ) : (
                <T context="remaining usage percentage">left</T>
              )}
            </Text>
          </View>
        </View>
        <View className="min-w-0 shrink items-end">
          {pool.pace ? (
            <Text
              numberOfLines={1}
              style={metricLine}
              className="text-right text-xs text-foreground-tertiary"
            >
              {m(PACE_LABEL[pool.pace])}
            </Text>
          ) : null}
          <View className="flex-row items-center justify-end gap-1.5">
            <CreditCountdown pool={pool} now={now} />
            {nextRefill ? (
              <Text
                className="shrink text-right text-xs font-t3-medium tabular-nums text-foreground"
                numberOfLines={1}
                style={metricLine}
              >
                {compactRefill
                  ? `↻ ${formatDuration(nextRefill.at - now, m)}`
                  : refillLabel(
                      nextRefill.member.window,
                      now,
                      Math.round(nextRefill.member.refillPercent),
                      m,
                    )}
              </Text>
            ) : null}
          </View>
        </View>
      </View>
      {totals.capacity > 100 ? (
        <Text className="text-xs text-foreground-muted">{gt`of ${{ capacity: totals.capacity }}%`}</Text>
      ) : null}
      {description ? <Text className="text-xs text-foreground-muted">{description}</Text> : null}
    </>
  );
  const bar = (
    <View
      className={stacked ? "gap-1" : "flex-row gap-1"}
      onLayout={(event) => setBarWidth(event.nativeEvent.layout.width)}
    >
      {pool.columns.map((member, index) => {
        if (!member.window)
          return (
            <View
              key={member.account.key}
              className={`${wide ? "h-9" : "h-7"} min-w-0 ${stacked ? "" : "flex-1"}`}
            />
          );
        const { account, window } = member;
        const timeLeft = paceRemainingPercent(window, now);
        const credits = account.limits.resetCredits?.availableCount ?? 0;
        const segmentColor = normalizeProviderAccentColor(account.accentColor) ?? color;
        const reset = resetLabels(window, now, m);
        const resetsIn = reset?.full;
        return (
          <Pressable
            key={account.key}
            accessibilityRole="button"
            accessibilityLabel={
              resetsIn && credits
                ? gt`Segment ${{ index: index + 1 }}, ${{ account: accountName(account, m) }}, ${{ remaining: remainingPercent(window) }}% left, ${{ resetsIn }}, ${plural(
                    { credits },
                    {
                      one: part`${{ credits }} reset credit banked`,
                      other: part`${{ credits }} reset credits banked`,
                    },
                  )}`
                : resetsIn
                  ? gt`Segment ${{ index: index + 1 }}, ${{ account: accountName(account, m) }}, ${{ remaining: remainingPercent(window) }}% left, ${{ resetsIn }}`
                  : credits
                    ? gt`Segment ${{ index: index + 1 }}, ${{ account: accountName(account, m) }}, ${{ remaining: remainingPercent(window) }}% left, ${plural(
                        { credits },
                        {
                          one: part`${{ credits }} reset credit banked`,
                          other: part`${{ credits }} reset credits banked`,
                        },
                      )}`
                    : gt`Segment ${{ index: index + 1 }}, ${{ account: accountName(account, m) }}, ${{ remaining: remainingPercent(window) }}% left`
            }
            accessibilityHint={gt`Show account details`}
            onPress={() => openAccount(account)}
            className={`${wide ? "h-9" : "h-7"} min-w-0 rounded-md ${stacked ? "" : "flex-1"}`}
          >
            <PaceGap timeLeft={timeLeft === null ? null : 100 - timeLeft} notched>
              <View className="absolute inset-0 rounded-md bg-subtle" />
              <View className="absolute inset-0 overflow-hidden rounded-md">
                <AccountSegment
                  remaining={remainingPercent(window)}
                  color={normalizeProviderAccentColor(account.accentColor) ?? color}
                  refillPercent={window.resetsAt ? member.refillPercent : 0}
                />
              </View>
            </PaceGap>
            <View
              pointerEvents="none"
              className="absolute inset-0 flex-row items-center gap-1.5 overflow-hidden rounded-md px-2"
            >
              <View className="relative size-5 items-center justify-center overflow-hidden rounded-md bg-subtle-strong">
                <View
                  pointerEvents="none"
                  className="absolute inset-0"
                  style={{ backgroundColor: segmentColor, opacity: 0.35 }}
                />
                <Text className="text-xs font-t3-medium tabular-nums text-foreground">
                  {index + 1}
                </Text>
              </View>
              {account.email ? <AccountChip email={account.email} /> : null}
              <Text
                numberOfLines={1}
                className="min-w-0 flex-1 text-sm font-t3-medium text-foreground"
              >
                {accountName(account, m)}
              </Text>
              <Text className="text-sm font-t3-medium tabular-nums text-foreground">
                {showUsed ? 100 - remainingPercent(window) : remainingPercent(window)}%
              </Text>
              <View className="flex-row items-center gap-1">
                {resetsIn ? (
                  <>
                    <SymbolView
                      name="arrow.clockwise"
                      size={12}
                      tintColorClassName="accent-foreground-muted"
                    />
                    <Text className="text-xs tabular-nums text-foreground-muted">
                      {reset?.compact}
                    </Text>
                  </>
                ) : null}
                {credits ? (
                  <>
                    {resetsIn ? <Text className="text-xs text-foreground-tertiary">·</Text> : null}
                    <SymbolView name="ticket" size={13} tintColorClassName="accent-icon" />
                    <Text className="text-xs font-t3-medium tabular-nums text-foreground">
                      {credits}
                    </Text>
                  </>
                ) : null}
              </View>
            </View>
          </Pressable>
        );
      })}
    </View>
  );
  return (
    <View className="gap-1 rounded-[24px] border-continuous bg-grouped-card px-4 py-2.5">
      {summary}
      {bar}
      {plot.expanded ? <ProviderPlot plot={plot} /> : null}
    </View>
  );
}

const ForecastContext = createContext<ReturnType<typeof codexResetDetails> | undefined>(undefined);

function useExtraReset(enabled: boolean, now: number) {
  const focused = useIsFocused();
  const [settings] = useUpdates();
  const [result, setResult] = useState<{ slot: number; data: unknown } | null>(null);
  const slot = Math.floor(now / 300000);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Refresh the public forecast while Usage is visible.
  useEffect(() => {
    if (!enabled || !focused) return;
    return requestResetForecast(
      (data) => setResult({ slot, data }),
      "T3Custom/1.0 (+https://github.com/sakari119/t3code)",
    );
  }, [enabled, focused, slot]);
  return enabled
    ? codexResetDetails(result && slot - result.slot <= 2 ? result.data : null, now, settings, true)
    : null;
}

const metricLine = { lineHeight: 16, includeFontPadding: false };

function ProviderComparison({
  pools,
  now,
}: {
  readonly pools: readonly LimitPool[];
  readonly now: number;
}) {
  const gt = useGT();
  const colors = useProviderColors();
  const [selection, setSelection] = useState<Record<string, string>>({});
  const series = pools.map(({ driver, windows, accounts }, index) => {
    const pool =
      windows.find((window) => `${window.kind}:${window.id}` === selection[driver]) ??
      windows.find((window) => window.kind === "weekly") ??
      windows[0]!;
    const label = providerClients.get(driver)?.label ?? String(driver);
    const kind = usageProviderKind(driver);
    const color = kind ? colors[kind] : `hsl(${(index * 137 + 35) % 360}, 65%, 54%)`;
    return {
      pool,
      label,
      color,
      scopeEligible:
        pool.members.length === accounts.length &&
        pool.members.every(({ window }) => !window.modelIds?.length && !window.providerIds?.length),
    };
  });
  const plot = useQuotaPlot(series, now, true);
  return (
    <View className="gap-1 rounded-[24px] border-continuous bg-grouped-card px-4 py-2">
      <View className="flex-row items-center justify-between -my-1">
        <Text className="text-base font-t3-medium text-foreground">{gt`All providers`}</Text>
        <GraphToggle expanded={plot.expanded} onPress={plot.toggle} label={gt`All providers`} />
      </View>
      {plot.expanded ? (
        <ProviderPlot
          plot={plot}
          comparison={{
            pools,
            select: (driver, id) => setSelection((prev) => ({ ...prev, [driver]: id })),
          }}
        />
      ) : null}
    </View>
  );
}

function ProviderPlot({
  plot,
  comparison,
}: {
  readonly plot: ReturnType<typeof useQuotaPlot>;
  readonly comparison?: {
    readonly pools: readonly LimitPool[];
    readonly select: (driver: string, id: string) => void;
  };
}) {
  const gt = useGT();
  const m = useMessages();
  const { lines, now } = plot;
  const series = lines.map((line) => ({ ...line, driver: line.pool.members[0]!.account.driver }));
  const codex = series.findIndex(
    ({ driver, pool }) => driver === "codex" && pool.kind === "weekly",
  );
  const [openForecast, setOpenForecast] = useState<ResetForecast | null>(null);
  const shared = use(ForecastContext);
  const standalone = useExtraReset(shared === undefined && plot.expanded && codex >= 0, now);
  const details = shared ?? standalone;
  const weekly = series[codex]?.pool;
  const estimate = weekly ? extraWeeklyReset(weekly, details?.estimate ?? null, now) : null;
  const captions = series.map(({ driver, pool, label, color }, index) => {
    const windows = comparison?.pools[index]?.windows;
    const next = pool.resets.find((reset) => reset.at > now);
    const reset = next ? resetLabels(next.member.window, now, m) : null;
    const forecast = index === codex && details && estimate ? { details, at: estimate.at } : null;
    const windowPosition = forecast ? { right: 4 } : { left: 4 };
    return (
      <View key={driver} pointerEvents="box-none" className="flex-1">
        <View
          pointerEvents="none"
          className="absolute top-0 inset-x-1 flex-row items-start gap-1.5"
        >
          <View className="min-w-0 flex-1 flex-row items-center gap-1">
            {comparison ? (
              <>
                <ProviderIcon provider={driver} size={14} />
                <Text
                  numberOfLines={1}
                  className="shrink text-xs font-t3-medium"
                  style={{ ...graphTextShadow, color }}
                >
                  {label}
                </Text>
              </>
            ) : null}
          </View>
          <View className="items-end gap-0.5">
            {reset ? (
              <View
                accessible
                accessibilityLabel={reset.full}
                className="shrink flex-row items-center justify-end gap-1"
              >
                <SymbolView
                  name="arrow.clockwise"
                  size={15}
                  tintColorClassName="accent-foreground"
                  type="monochrome"
                />
                <Text
                  numberOfLines={1}
                  className="shrink text-xs font-t3-medium tabular-nums text-foreground"
                  style={graphTextShadow}
                >
                  {reset.compact}
                </Text>
              </View>
            ) : null}
            <CreditCountdown pool={pool} now={now} inGraph />
          </View>
        </View>
        {forecast ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Estimated reset`}
            onPress={() => setOpenForecast(forecast)}
            className="absolute bottom-0 left-1 h-11 max-w-[58%] justify-end"
          >
            <View className="h-5 flex-row items-center gap-0.5">
              <Text
                style={{ ...graphTextShadow, color: estimateBlue }}
                className="text-xs font-t3-medium"
              >{gt`Est.`}</Text>
              <SymbolView
                name="arrow.clockwise"
                size={15}
                tintColor={estimateBlue}
                type="monochrome"
              />
              <Text
                numberOfLines={1}
                className="shrink text-xs font-t3-medium tabular-nums"
                style={{ ...graphTextShadow, color: estimateBlue }}
              >
                {new Intl.DateTimeFormat(undefined, {
                  weekday: "short",
                  hour: "numeric",
                  minute: "2-digit",
                }).format(forecast.at)}
                {forecast.details.score !== null ? " " + forecast.details.score + "%" : null}
              </Text>
              <SymbolView
                name="questionmark.circle.fill"
                size={12}
                tintColor={estimateBlue}
                type="monochrome"
              />
            </View>
          </Pressable>
        ) : null}
        {!windows ? null : windows.length === 1 ? (
          <View
            pointerEvents="none"
            className="absolute bottom-0 h-5 max-w-[40%] justify-center"
            style={windowPosition}
          >
            <Text
              numberOfLines={1}
              className="shrink text-xs text-foreground-muted"
              style={graphTextShadow}
            >
              {pool.label}
            </Text>
          </View>
        ) : (
          <Menu
            accessibilityRole="button"
            accessibilityLabel={`${label}, ${pool.label}`}
            style={{ position: "absolute", bottom: 0, ...windowPosition, maxWidth: "40%" }}
            actions={windows.map((window) => ({
              id: `${window.kind}:${window.id}`,
              title: window.label,
              state: window === pool ? "on" : undefined,
            }))}
            onPressAction={({ nativeEvent }) => {
              comparison?.select(driver, nativeEvent.event);
            }}
          >
            <View className="h-10 justify-end">
              <View className="h-5 flex-row items-center gap-1">
                <Text
                  numberOfLines={1}
                  className="shrink text-xs text-foreground-muted"
                  style={graphTextShadow}
                >
                  {pool.label}
                </Text>
                <SymbolView
                  name="chevron.down"
                  size={10}
                  tintColorClassName="accent-chevron"
                  type="monochrome"
                />
              </View>
            </View>
          </Menu>
        )}
      </View>
    );
  });
  return (
    <>
      <UsageQuotaHistory
        key={JSON.stringify(series.map(({ driver, pool }) => [driver, pool.kind, pool.id]))}
        plot={plot}
        captions={captions}
        compact={comparison !== undefined}
        extraReset={estimate ? { index: codex, at: estimate.at } : null}
      />
      {openForecast ? (
        <Sheet title={gt`Estimated reset`} onClose={() => setOpenForecast(null)}>
          <ScrollView
            contentInsetAdjustmentBehavior="automatic"
            contentContainerClassName="gap-4 px-5 pt-2 pb-8"
          >
            <ResetDetails {...openForecast} />
          </ScrollView>
        </Sheet>
      ) : null}
    </>
  );
}

type ResetForecast = {
  readonly details: NonNullable<ReturnType<typeof codexResetDetails>>;
  readonly at: number;
};

function ResetDetails({ details, at }: ResetForecast) {
  const gt = useGT();
  const { reference, peak, chance24, chance48, chance7d, watch } = details;
  const local = new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  });
  return (
    <>
      {watch ? (
        <Text className="text-base font-t3-medium text-foreground">
          {watch.expired ? gt`Expired alert` : gt`Reset alert`} · {watch.score}% ·{" "}
          {local.format(watch.at)}
        </Text>
      ) : null}
      {watch?.at !== at ? (
        <Text className="text-base font-t3-medium text-foreground">{local.format(at)}</Text>
      ) : null}
      {chance24 !== null || chance48 !== null || chance7d !== null ? (
        <View className="gap-2">
          <Text className="text-sm text-foreground-muted">
            {details.combined
              ? gt`Chance of a global reset or a new reset credit`
              : gt`Chance of a global reset`}
          </Text>
          <View className="flex-row gap-3">
            {(
              [
                ["24h", chance24],
                ["48h", chance48],
                ["7d", chance7d],
              ] as const
            ).map(([period, chance]) =>
              chance !== null ? (
                <View key={period} className="flex-1 rounded-2xl bg-grouped-card px-3 py-3">
                  <Text className="text-xs text-foreground-muted">{period}</Text>
                  <Text className="text-2xl font-t3-medium tabular-nums text-foreground">{`${chance}%`}</Text>
                </View>
              ) : null,
            )}
          </View>
        </View>
      ) : null}
      {details.last ? (
        <Text className="text-xs text-foreground-muted">
          {gt`Last global reset`} · {local.format(details.last)}
        </Text>
      ) : null}
      {peak ? (
        <View className="gap-1">
          <Text className="text-xs text-foreground-muted">{gt`Historical peak`}</Text>
          <Text className="text-sm text-foreground">
            {local.format(peak.from)} – {local.format(peak.to)}
          </Text>
        </View>
      ) : null}
      {reference ? (
        <Pressable
          accessibilityRole="link"
          onPress={() => void tryOpenExternalUrl(reference.url)}
          className="gap-1 rounded-xl border border-border p-3"
        >
          <View className="flex-row items-center justify-between">
            <Text className="text-sm font-t3-medium text-foreground">@{reference.author}</Text>
            <SymbolView name="arrow.up.right" size={15} tintColorClassName="accent-icon" />
          </View>
          {reference.at !== null ? (
            <Text className="text-xs text-foreground-muted">{local.format(reference.at)}</Text>
          ) : null}
          {reference.quote ? (
            <Text className="text-sm text-foreground">{reference.quote}</Text>
          ) : null}
        </Pressable>
      ) : null}
      <Pressable
        accessibilityRole="link"
        onPress={() => void tryOpenExternalUrl(resetSource)}
        className="min-h-[44px] flex-row items-center gap-1 self-start"
      >
        <Text className="text-sm text-foreground-muted underline">codex-reset.com</Text>
        <SymbolView name="arrow.up.right" size={15} tintColorClassName="accent-icon" />
      </Pressable>
    </>
  );
}

function ResetAlert({ details }: { readonly details: ResetForecast["details"] }) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const watch = details.watch;
  if (!watch) return null;
  const local = new Intl.DateTimeFormat(undefined, {
    weekday: "short",
    hour: "numeric",
    minute: "2-digit",
  });
  return (
    <>
      <Pressable
        accessibilityRole="button"
        onPress={() => setOpen(true)}
        className="min-h-12 flex-row items-center gap-2 rounded-2xl bg-grouped-card px-4 py-2"
      >
        <ProviderIcon provider="codex" size={16} />
        <Text className="flex-1 text-sm font-t3-medium text-foreground">
          {watch.model ? gt`Model estimate` : gt`Codex reset alert`} · {watch.score}%
        </Text>
        <Text className="text-xs text-foreground-muted">
          {watch.expired ? gt`Expired` : gt`By`} {local.format(watch.at)}
        </Text>
        <SymbolView name="questionmark.circle.fill" size={15} tintColorClassName="accent-icon" />
      </Pressable>
      {open ? (
        <Sheet title={gt`Codex reset alert`} onClose={() => setOpen(false)}>
          <ScrollView
            contentInsetAdjustmentBehavior="automatic"
            contentContainerClassName="gap-4 px-5 pt-2 pb-8"
          >
            <ResetDetails details={details} at={watch.at} />
          </ScrollView>
        </Sheet>
      ) : null}
    </>
  );
}

export function UsageLimitsSection({
  now,
  failedLabels,
  selectedEnvironmentIds,
  wide = false,
}: {
  readonly now: number;
  readonly failedLabels: readonly string[];
  readonly selectedEnvironmentIds: ReadonlySet<EnvironmentId> | null;
  readonly wide?: boolean;
}) {
  const showUsed = useAtomValue(usageLimitsShowUsedAtom) === true;
  const presentations = useAtomValueWhileVisible(
    environmentPresentations.presentationsWithProvidersAtom,
    use(NativeWorkspaceTabActivityContext)?.active ?? true,
  );
  const selected =
    selectedEnvironmentIds === null
      ? presentations
      : new Map([...presentations].filter(([id]) => selectedEnvironmentIds.has(id)));
  const accounts = collectLimitAccounts(selected);
  const pools = collectLimitPools(accounts, now);
  const comparable = comparablePools(pools);
  const [settings, save] = useUpdates();
  const forecast = useExtraReset(
    pools.some((pool) => pool.driver === "codex"),
    now,
  );
  const quotaSources = collectHttpQuotaSources(selected);
  const m = useMessages();
  const notices = collectLimitNotices(selected, m);
  const externalLinks = collectExternalUsageLinks(selected, m);
  const colors = useProviderColors();
  const gt = useGT();
  return (
    <View className="gap-3">
      {[...selected].map(([id, { connection, entry, serverConfig }]) => {
        if (connection.phase === "connected" || !serverConfig) return null;
        const at = Math.max(
          ...serverConfig.providers.map((p) => Date.parse(p.usageLimits?.checkedAt ?? "") || 0),
          ...(serverConfig.usageLimitSources ?? []).map((s) => Date.parse(s.checkedAt) || 0),
        );
        return at > 0 ? <SavedUsage key={id} at={at} label={entry.target.label} /> : null;
      })}
      {pools.length === 0 &&
      notices.length === 0 &&
      failedLabels.length === 0 &&
      externalLinks.length === 0 &&
      quotaSources.length === 0 ? (
        <Text className="py-12 text-center text-base text-foreground-muted">
          {selected.size === 0
            ? gt`Select an environment to see limits.`
            : gt`No provider on the selected environments reports subscription limits.`}
        </Text>
      ) : null}
      {quotaSources.map((source) => (
        <View key={source.key} className="gap-3 rounded-[24px] bg-grouped-card p-4">
          <Text className="text-base font-t3-medium text-foreground">{source.label}</Text>
          {source.quotaAccounts?.map((account) => (
            <View key={account.id} className="gap-1">
              <Text className="text-sm font-t3-medium text-foreground">{account.label}</Text>
              {account.windows.map((window) => {
                const reset = resetLabels(window, now, m);
                return (
                  <View key={window.id} className="flex-row justify-between gap-3">
                    <Text className="shrink text-sm text-foreground-muted">{window.label}</Text>
                    <Text className="text-sm text-foreground-muted">
                      {showUsed
                        ? gt`${{ used: 100 - remainingPercent(window) }}% used`
                        : gt`${{ remaining: remainingPercent(window) }}% left`}
                      {reset ? ` · ${reset.compact}` : ""}
                    </Text>
                  </View>
                );
              })}
            </View>
          ))}
        </View>
      ))}
      <ForecastContext value={forecast}>
        {forecast?.watch ? <ResetAlert details={forecast} /> : null}
        <ProviderNotices
          settings={settings}
          save={save}
          hosts={selected}
          now={now}
          claude={pools.some((pool) => pool.driver === "claudeAgent")}
          forecast={forecast}
        />
        {comparable.length > 1 ? <ProviderComparison pools={comparable} now={now} /> : null}
        {pools.length > 0 ? (
          <View className="gap-2">
            {pools.flatMap((pool) =>
              displayLimitWindows(pool).map((window) => {
                const details =
                  pool.driver === "cursor"
                    ? cursorUsageWindowDetails(window.id, pool, m)
                    : undefined;
                return (
                  <PoolWindowCard
                    key={`${pool.driver}:${window.kind}:${window.id}`}
                    driver={pool.driver}
                    pool={window}
                    color={colors[usageProviderKind(pool.driver) ?? "codex"]}
                    now={now}
                    environmentIds={
                      selectedEnvironmentIds === null ? null : [...selectedEnvironmentIds]
                    }
                    label={details?.label}
                    description={details?.description}
                    wide={wide}
                    scopeEligible={
                      window.members.length === pool.accounts.length &&
                      window.members.every(
                        ({ window }) => !window.modelIds?.length && !window.providerIds?.length,
                      )
                    }
                  />
                );
              }),
            )}
          </View>
        ) : null}
        {accounts.flatMap((account) =>
          resetTargets(account, now).map((target) => (
            <ResetCreditSwitch
              key={target.id}
              target={target}
              name={accountName(account, m)}
              card
            />
          )),
        )}
      </ForecastContext>
      {externalLinks.map((link) => (
        <View key={link.url} className="gap-3 rounded-xl border border-border-subtle p-4">
          <Text className="text-base font-t3-medium text-foreground">{link.label}</Text>
          <Text className="text-xs text-foreground-muted">{link.accounts.join(", ")}</Text>
          {link.message ? (
            <Text className="text-sm text-foreground-muted">{link.message}</Text>
          ) : null}
          <Pressable
            accessibilityRole="link"
            className="min-h-11 justify-center"
            onPress={() => void tryOpenExternalUrl(link.url)}
          >
            <Text className="text-sm font-t3-medium text-primary">
              <T>Manage usage</T>
            </Text>
          </Pressable>
        </View>
      ))}
      {notices.length > 0 || failedLabels.length > 0 ? (
        <View
          accessible
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
          className="flex-row items-start gap-2 rounded-xl border border-warning-border bg-warning px-3.5 py-3"
        >
          <SymbolView
            name="exclamationmark.triangle"
            size={16}
            tintColorClassName="accent-warning-foreground"
          />
          <View className="min-w-0 flex-1 gap-0.5">
            {notices.map((notice) => (
              <Text key={notice} className="text-sm font-t3-medium text-warning-foreground">
                {notice}
              </Text>
            ))}
            {failedLabels.length > 0 ? (
              <Text className="text-sm font-t3-medium text-warning-foreground">
                <T>
                  <Var>{failedLabels.join(", ")}</Var> could not refresh limits. Showing the last
                  known values.
                </T>
              </Text>
            ) : null}
          </View>
        </View>
      ) : null}
    </View>
  );
}

function AccountGraph({ pool, now, color }: { pool: LimitPoolWindow; now: number; color: string }) {
  const driver = pool.members[0]!.account.driver;
  const plot = useQuotaPlot(
    [{ pool, color, label: `${providerClients.get(driver)?.label ?? driver} ${pool.label}` }],
    now,
    true,
  );
  return <ProviderPlot plot={plot} />;
}

type AccountScreenProps = StaticScreenProps<{
  accountKey: string;
  windowId: string;
  windowKind: LimitPoolWindow["kind"];
  environmentIds: readonly string[] | null;
}>;

export function UsageLimitAccountScreen({ route }: AccountScreenProps) {
  const showUsed = useAtomValue(usageLimitsShowUsedAtom) === true;
  const insets = useSafeAreaInsets();
  const presentations = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);
  const { accountKey, windowId, windowKind, environmentIds } = route.params;
  const now = useNowMinuteMs();
  const selectedIds =
    environmentIds === null ? null : new Set(environmentIds.map((id) => EnvironmentId.make(id)));
  const selected =
    selectedIds === null
      ? presentations
      : new Map([...presentations].filter(([id]) => selectedIds.has(id)));
  const accounts = collectLimitAccounts(selected);
  const account = accounts.find((candidate) => candidate.key === accountKey);
  const colors = useProviderColors();
  const findWindow = (candidate: LimitPoolWindow) =>
    candidate.id === windowId && candidate.kind === windowKind;
  const pool = collectLimitPools(accounts, now)
    .find((candidate) => candidate.driver === account?.driver)
    ?.windows.find(findWindow);
  const single = account
    ? collectLimitPools([account], now)[0]?.windows.find(findWindow)
    : undefined;
  const window = single?.members[0]?.window;
  const evenPace = window ? paceRemainingPercent(window, now) : null;
  const reset = pool?.resets.find((candidate) => candidate.member.account.key === accountKey);
  const m = useMessages();
  const [revealed, setRevealed] = useState(false);
  const gt = useGT();
  return (
    <SettingsScreen title={gt({ context: "screen title" })`Account`}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-5 p-5"
        contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
      >
        {!account || !single || !window ? (
          <Text className="text-base text-foreground-muted">
            <T>This account is no longer reporting limits on the selected environments.</T>
          </Text>
        ) : (
          <>
            {account.redeem &&
            selected.get(account.redeem.environmentId)?.connection.phase !== "connected" ? (
              <SavedUsage at={account.limits.checkedAt} />
            ) : null}
            <View className="gap-2">
              <View className="flex-row items-center gap-2">
                <ProviderIcon provider={account.driver} size={24} />
                <Text className="flex-1 text-xl font-t3-bold text-foreground">
                  {account.displayName ??
                    providerClients.get(account.driver)?.label ??
                    account.driver}
                </Text>
              </View>
              {account.email ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={revealed ? gt`Hide account email` : gt`Reveal account email`}
                  onPress={() => setRevealed((value) => !value)}
                  className="min-h-[44px] justify-center"
                >
                  <Text className="text-sm text-foreground-muted">
                    {revealed ? account.email : "••••••@••••••"}
                  </Text>
                </Pressable>
              ) : null}
              {account.plan ? (
                <Text selectable className="text-sm text-foreground-muted">
                  {account.plan}
                </Text>
              ) : null}
            </View>
            <View className="gap-3 rounded-[24px] border-continuous bg-grouped-card p-4">
              <Text className="text-sm font-t3-medium text-foreground">{window.label}</Text>
              <Text className="text-3xl font-t3-bold tabular-nums text-foreground">
                {showUsed ? (
                  <T>
                    <Var>{100 - remainingPercent(window)}</Var>% used
                  </T>
                ) : (
                  <T>
                    <Var>{remainingPercent(window)}</Var>% left
                  </T>
                )}
              </Text>
              {window.resetsAt ? (
                <Text selectable className="text-sm text-foreground-muted">
                  <T>
                    Resets{" "}
                    <Var>
                      {new Date(window.resetsAt).toLocaleString(undefined, {
                        dateStyle: "medium",
                        timeStyle: "short",
                      })}
                    </Var>
                  </T>
                </Text>
              ) : null}
              {evenPace !== null ? (
                <Text className="text-sm text-foreground-muted">
                  <T>
                    Even pace: <Var>{evenPace}</Var>% left by now
                  </T>
                </Text>
              ) : null}
              {reset && reset.restoresPercent > 0 ? (
                <Text className="text-sm text-foreground-muted">
                  <T>
                    Restores <Var>{reset.restoresPercent}</Var>% of the pool
                  </T>
                </Text>
              ) : null}
              <AccountGraph
                key={JSON.stringify([accountKey, windowKind, windowId])}
                pool={single}
                color={
                  normalizeProviderAccentColor(account.accentColor) ??
                  colors[usageProviderKind(account.driver) ?? "codex"]
                }
                now={now}
              />
            </View>
            <View className="gap-2 rounded-[24px] border-continuous bg-grouped-card p-4">
              <Text className="text-sm font-t3-medium text-foreground">
                {account.environments.length
                  ? gt({ context: "heading for environments signed in to the account" })`Signed in`
                  : gt({ context: "heading for where account limits come from" })`Source`}
              </Text>
              {account.environments.length ? (
                account.environments.map((environment) => (
                  <Text key={environment.environmentId} className="text-sm text-foreground-muted">
                    {environment.label}
                  </Text>
                ))
              ) : (
                <Text className="text-sm text-foreground-muted">{account.sourceLabel}</Text>
              )}
            </View>
            {account.redeem && account.limits.resetCredits ? (
              <View className="gap-3 rounded-[24px] border-continuous bg-grouped-card p-4">
                <Text className="text-sm font-t3-medium text-foreground">
                  <T>Reset credits</T>
                </Text>
                <ResetCredits
                  key={account.key}
                  environmentId={account.redeem.environmentId}
                  input={account.redeem.input}
                  credits={account.limits.resetCredits}
                  now={now}
                />
                {resetTargets(account, now).map((target) => (
                  <ResetCreditSwitch
                    key={target.id}
                    target={target}
                    name={accountName(account, m)}
                  />
                ))}
              </View>
            ) : null}
          </>
        )}
      </ScrollView>
    </SettingsScreen>
  );
}
