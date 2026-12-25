import { useState } from "react";
import { Sheet } from "../../components/ui/Sheet";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { useAtomValue } from "@effect/atom-react";
import { SymbolView } from "../../components/ui/AppSymbol";
import { usageView } from "./usageDetailsView";
import { SavedUsage } from "./SavedUsage";
import {
  type QuotaInspection,
  quotaWindowHours,
  quotaInspectionWindow,
  inspectQuotaActivity,
  rankQuotaActivity,
} from "@t3tools/shared/usageQuotaAttribution";
import { formatTokens, formatUsd } from "@t3tools/shared/usageFormat";
import { useGT, useLocale } from "gt-react-native";
import { Pressable, View } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { usageProviderKind } from "./usageProviders";

function useInspection(props: QuotaInspection, hours: (typeof quotaWindowHours)[number]) {
  const window = quotaInspectionWindow(props, hours);
  const state = useAtomValue(
    usageView(JSON.stringify({ environmentIds: props.environmentIds, ...window.input })),
  );
  const driver = props.pool.members[0]?.account.driver;
  const provider = driver ? usageProviderKind(driver) : null;
  return { window, state, ...inspectQuotaActivity(props, window, state, provider ?? undefined) };
}

function SelectedChat({ inspection }: { readonly inspection: QuotaInspection }) {
  const gt = useGT();
  const locale = useLocale();
  const { current, state, available } = useInspection(inspection, 1);
  const top = rankQuotaActivity(current.chats)[0];
  if (!available || !top)
    return (
      <Text numberOfLines={1} className="text-xs text-foreground-muted">
        {state.loading
          ? gt`Loading usage…`
          : available
            ? current.unassigned.tokens > 0
              ? gt`Unassigned recorded activity`
              : gt`No recorded activity.`
            : gt`Recorded usage unavailable.`}
      </Text>
    );
  return (
    <View className="flex-row items-center gap-2">
      <Text numberOfLines={1} className="min-w-0 flex-1 text-xs text-foreground">
        {top.title || gt`Untitled`}
      </Text>
      {current.chats.size > 1 ? (
        <Text className="text-xs font-t3-medium text-foreground">+{current.chats.size - 1}</Text>
      ) : null}
      <Text className="text-xs tabular-nums text-foreground-muted">
        {formatTokens(top.tokens, locale)} {gt`Tokens`} · {formatUsd(top.costUsd, locale)}
      </Text>
    </View>
  );
}

export function GraphChatUsage({
  inspection,
  onPress,
}: {
  readonly inspection: QuotaInspection | null;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const locale = useLocale();
  const selected = inspection !== null && inspection.atMs <= inspection.now;
  const window = selected ? quotaInspectionWindow(inspection) : null;
  const time = (at: number) =>
    new Date(at).toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      className="h-14 flex-row items-center gap-2 rounded-xl bg-subtle px-3 active:opacity-60"
    >
      <SymbolView name="chart.bar.xaxis" size={16} tintColorClassName="accent-icon" />
      <View className="min-w-0 flex-1 gap-0.5">
        <View className="flex-row items-center justify-between gap-1">
          <Text
            numberOfLines={1}
            className="shrink text-xs font-t3-medium text-foreground"
          >{gt`Chat usage`}</Text>
          {window ? (
            <Text className="text-2xs tabular-nums text-foreground-muted">
              {time(window.startMs)} – {time(window.untilMs)}
            </Text>
          ) : null}
        </View>
        {selected ? (
          <SelectedChat inspection={inspection} />
        ) : (
          <Text numberOfLines={1} className="text-xs text-foreground-muted">
            {inspection ? gt`Recorded usage unavailable.` : gt`Tap the graph to select an hour.`}
          </Text>
        )}
      </View>
      <SymbolView name="chevron.right" size={12} tintColorClassName="accent-chevron" />
    </Pressable>
  );
}

export function UsageQuotaAttribution(
  props: QuotaInspection & { readonly title: string; readonly onClose: () => void },
) {
  const [hours, setHours] = useState<(typeof quotaWindowHours)[number]>(1);
  const gt = useGT();
  const locale = useLocale();
  const { window, state, available, current, estimate, until } = useInspection(props, hours);
  const time = (at: number) =>
    new Date(at).toLocaleString(locale, {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });
  const amount = (value: { tokens: number; costUsd: number; reportedCostUsd?: number }) =>
    `${formatTokens(value.tokens, locale)} · ${formatUsd(value.costUsd, locale)}${(value.reportedCostUsd ?? 0) > 0 ? ` · ${formatUsd(value.reportedCostUsd ?? 0, locale)} ${gt`reported`}` : ""}`;
  const unavailable =
    estimate.kind === "unavailable"
      ? {
          scope: gt`Account or model scope cannot be matched to recorded usage.`,
          partial: gt`Quota estimate unavailable: some usage data is missing.`,
          current: gt`Quota estimate available after this hour completes.`,
          unpriced: gt`Quota estimate unavailable: some usage has no model price.`,
          history: gt`Quota estimate needs eight earlier hours with complete readings and priced usage.`,
          unstable: gt`Quota conversion varies too much for a useful estimate.`,
        }[estimate.reason]
      : null;
  return (
    <Sheet title={props.title} onClose={props.onClose}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-3 px-5 pt-2 pb-8"
      >
        {state.saved.map(({ environmentId, label, summary }) => (
          <SavedUsage key={environmentId} at={summary.readAt} label={label} />
        ))}
        <View className="flex-row gap-1">
          {quotaWindowHours.map((value) => (
            <Pressable
              key={value}
              accessibilityRole="button"
              accessibilityState={{ selected: hours === value }}
              onPress={() => setHours(value)}
              className={`h-11 flex-1 items-center justify-center rounded-xl ${hours === value ? "bg-subtle-strong" : "bg-subtle"}`}
            >
              <Text className="text-sm font-t3-medium text-foreground">{gt`${{ hours: value }}h`}</Text>
            </Pressable>
          ))}
        </View>
        <View className="gap-2">
          <Text className="text-sm font-t3-medium text-foreground">
            {hours === 1 ? gt`Provider activity this hour` : gt`Usage`}
          </Text>
          <Text className="text-xs text-foreground-muted">
            {time(window.startMs)} – {time(until)}
          </Text>
          {state.partial ||
          state.failed.length > 0 ||
          (available && state.environments.length < props.environmentIds.length) ? (
            <Text className="text-xs text-foreground-muted">{gt`Partial usage`}</Text>
          ) : null}
          {!available ? (
            <Text className="text-xs text-foreground-muted">
              {state.loading ? gt`Loading usage…` : gt`Recorded usage unavailable.`}
            </Text>
          ) : (
            <>
              <Text className="text-xs text-foreground">
                {gt`Recorded tokens and model-price cost`}: {amount(current.total)}
              </Text>
              {[
                { label: gt`Chats`, rows: current.chats },
                { label: gt`Projects`, rows: current.projects },
              ].map(({ label, rows }) => (
                <View key={label} className="gap-1">
                  <Text className="text-xs font-t3-medium text-foreground">{label}</Text>
                  {rows.size > 0 ? (
                    rankQuotaActivity(rows).map((row) => (
                      <View key={row.key} className="gap-0.5 py-1">
                        <Text className="text-sm font-t3-medium text-foreground">{row.title}</Text>
                        <Text className="text-xs text-foreground-muted">
                          {row.environment} · {amount(row)} · {gt`Tokens`}{" "}
                          {current.total.tokens
                            ? ((row.tokens / current.total.tokens) * 100).toFixed(1)
                            : 0}
                          %
                          {estimate.kind === "estimate"
                            ? ` · ~${(row.costUsd * estimate.quotaPerUsd).toFixed(1)}%`
                            : ""}
                        </Text>
                      </View>
                    ))
                  ) : (
                    <Text className="text-xs text-foreground-muted">{gt`No recorded activity.`}</Text>
                  )}
                </View>
              ))}
              <Text className="text-xs text-foreground">
                {gt`Unassigned recorded activity`}: {amount(current.unassigned)}
              </Text>
              {current.total.unpricedTokens > 0 ? (
                <Text className="text-xs text-foreground">
                  {gt`Unpriced tokens`}: {formatTokens(current.total.unpricedTokens, locale)}
                </Text>
              ) : null}
            </>
          )}
          {estimate.kind === "estimate" ? (
            <View className="gap-1 border-t border-border pt-2">
              <Text className="text-xs font-t3-medium text-foreground">{gt`Experimental quota estimate`}</Text>
              <Text className="text-xs text-foreground">
                {gt`Estimated recorded quota`}: ~{estimate.predicted.toFixed(1)}%
              </Text>
              <Text className="text-xs text-foreground">
                {gt`Estimated untracked quota`}: ~{estimate.residual.toFixed(1)}% (
                {estimate.residualLow.toFixed(1)}–{estimate.residualHigh.toFixed(1)}%)
              </Text>
              {estimate.overestimate > 0 ? (
                <Text className="text-xs text-foreground">{gt`The model exceeds observed quota by ${{ percent: estimate.overestimate.toFixed(1) }}%.`}</Text>
              ) : null}
              <Text className="text-xs text-foreground-muted">{gt`${{ rate: estimate.quotaPerUsd.toFixed(2) }}% quota per $1 model-price cost, from ${{ hours: estimate.samples }} earlier hours.`}</Text>
              <Text className="text-xs text-foreground-muted">{gt`Assumes calibration hours mostly contain tracked activity. The remainder can include missing logs, delayed readings, and model error.`}</Text>
            </View>
          ) : (
            <Text className="text-xs text-foreground-muted">{unavailable}</Text>
          )}
        </View>
      </ScrollView>
    </Sheet>
  );
}
