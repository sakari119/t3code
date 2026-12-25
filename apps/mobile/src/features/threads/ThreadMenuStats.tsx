import { useAtomValue } from "@effect/atom-react";
import { percentOf, summarizeHostStorage } from "@t3tools/client-runtime/host-storage";
import { AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  HostPressureLevel,
  HostResourcesSnapshot,
} from "@t3tools/contracts/resourceTelemetry";
import type * as AsyncResult from "effect/reactivity/AsyncResult";
import { formatBytes } from "@t3tools/shared/formatBytes";
import { formatTokens, formatUsd } from "@t3tools/shared/usageFormat";
import { useGT, useLocale } from "gt-react-native";
import { Pressable, View } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { useAppActive } from "../../lib/appState";
import { useNowMinuteMs } from "../../lib/clock";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope, useEnvironmentScopeDenied } from "../../state/session";
import { savedHost } from "../../state/offline-usage";
import { SavedUsage } from "../usage/SavedUsage";
import { environmentPresentations } from "../../state/presentation";
import { useAllThreadUsage } from "../usage/usageDetailsView";

function Gauge({
  label,
  percent,
  value,
  pressure,
}: {
  readonly label: string;
  readonly percent: number | null;
  readonly value: string;
  readonly pressure: HostPressureLevel | undefined;
}) {
  return (
    <View className="gap-1">
      <View className="flex-row items-center justify-between gap-2">
        <Text numberOfLines={1} className="shrink text-xs text-foreground-muted">
          {label}
        </Text>
        <Text className="text-xs tabular-nums text-foreground">{value}</Text>
      </View>
      <View className="h-1 overflow-hidden rounded-full bg-subtle-strong">
        {percent !== null ? (
          <View
            style={{ width: `${percent}%` }}
            className={
              pressure === "severe"
                ? "h-full rounded-full bg-red-500"
                : pressure === "elevated"
                  ? "h-full rounded-full bg-amber-500"
                  : "h-full rounded-full bg-primary"
            }
          />
        ) : null}
      </View>
    </View>
  );
}

function MachineLoad({
  environmentId,
  offline,
}: {
  readonly environmentId: EnvironmentId;
  readonly offline: boolean;
}) {
  const gt = useGT();
  const result = useAtomValue<AsyncResult.AsyncResult<HostResourcesSnapshot | null, unknown>>(
    offline
      ? savedHost(environmentId)
      : serverEnvironment.liveHostResources({ environmentId, input: {} }),
  );
  const pressure = useAtomValue(serverEnvironment.configValueAtom(environmentId), (config) =>
    offline ? undefined : config?.hostPressure,
  );
  if (result._tag !== "Success" || !result.value)
    return (
      <Text className="text-xs text-foreground-muted">
        {result._tag === "Initial" ? gt`Loading…` : gt`Unavailable`}
      </Text>
    );
  const snapshot = result.value;
  const cpu = snapshot.cpuUtilization === null ? null : percentOf(snapshot.cpuUtilization);
  const used = snapshot.totalMemoryBytes - snapshot.availableMemoryBytes;
  const disk = summarizeHostStorage(snapshot)?.primary;
  return (
    <>
      {offline ? <SavedUsage at={snapshot.sampledAt} /> : null}
      <Gauge
        label={gt`CPU`}
        percent={cpu}
        value={cpu === null ? gt`Unavailable` : `${cpu}%`}
        pressure={pressure?.cpu}
      />
      <Gauge
        label={gt`Memory`}
        percent={snapshot.totalMemoryBytes > 0 ? percentOf(used / snapshot.totalMemoryBytes) : null}
        value={`${formatBytes(used)} / ${formatBytes(snapshot.totalMemoryBytes)}`}
        pressure={pressure?.memory}
      />
      {disk ? (
        <Gauge
          label={gt`Disk`}
          percent={disk.usedPercent}
          value={`${formatBytes(disk.usedBytes)} / ${formatBytes(disk.totalBytes)}`}
          pressure={pressure?.disk}
        />
      ) : null}
      {pressure && pressure.io !== "none" ? (
        <Text className="text-xs text-warning-foreground">{gt`Disk I/O waits`}</Text>
      ) : null}
    </>
  );
}

function ChatTotals({
  environmentId,
  threadId,
}: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}) {
  const gt = useGT();
  const locale = useLocale();
  const now = useNowMinuteMs();
  const { state, details } = useAllThreadUsage({ environmentId, threadId }, now);
  if (details.unavailable.length)
    return (
      <Text numberOfLines={1} className="text-xs text-foreground-muted">
        {state.loading ? gt`Loading usage…` : gt`Recorded usage unavailable.`}
      </Text>
    );
  return (
    <View className="gap-0.5">
      <Text numberOfLines={1} className="text-sm tabular-nums text-foreground">
        {formatTokens(details.total.tokens, locale)} {gt`Tokens`} ·{" "}
        {formatUsd(details.total.costUsd, locale)}
      </Text>
      <Text numberOfLines={1} className="text-2xs text-foreground-muted">
        {state.partial || details.missingChildren > 0
          ? gt`Partial usage`
          : gt`All recorded · API estimate`}
      </Text>
      {state.saved[0] ? <SavedUsage at={state.saved[0].summary.readAt} /> : null}
    </View>
  );
}

export function ThreadMenuStats({
  environmentId,
  threadId,
  onPress,
}: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const active = useAppActive();
  const canRead = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const denied = useEnvironmentScopeDenied(environmentId, AuthOrchestrationReadScope);
  const presentation = useAtomValue(environmentPresentations.presentationsAtom, (entries) =>
    entries.get(environmentId),
  );
  const connected = active && presentation?.connection.phase === "connected";
  const offline =
    active &&
    !connected &&
    presentation?.entry.enabled === true &&
    !presentation.connection.awaitingApproval &&
    !denied;
  return (
    <View className="border-b border-border-subtle px-4 pb-3">
      <Pressable
        accessibilityRole="button"
        onPress={onPress}
        className="min-h-11 flex-row items-center gap-2 py-2 active:opacity-60"
      >
        <View className="min-w-0 flex-1 gap-1">
          <Text className="text-sm font-t3-medium text-foreground">{gt`Chat usage`}</Text>
          {active ? (
            <ChatTotals environmentId={environmentId} threadId={threadId} />
          ) : (
            <Text className="text-xs text-foreground-muted">{gt`Unavailable`}</Text>
          )}
        </View>
        <SymbolView name="chevron.right" size={14} tintColorClassName="accent-chevron" />
      </Pressable>
      <View className="gap-2 border-t border-border-subtle pt-3">
        <View className="flex-row items-center justify-between gap-2">
          <Text className="text-sm font-t3-medium text-foreground">{gt`Machine load`}</Text>
          <Text numberOfLines={1} className="shrink text-xs text-foreground-muted">
            {presentation?.entry.target.label}
          </Text>
        </View>
        {(connected && canRead) || offline ? (
          <MachineLoad environmentId={environmentId} offline={offline} />
        ) : (
          <Text className="text-xs text-foreground-muted">{gt`Unavailable`}</Text>
        )}
      </View>
    </View>
  );
}
