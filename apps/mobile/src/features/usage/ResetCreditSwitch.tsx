import { AuthProvidersManageScope } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useState, useSyncExternalStore } from "react";
import { View } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { ThemedSwitch } from "../../components/ui/ThemedSwitch";
import { useAppActive } from "../../lib/appState";
import { useEnvironmentScope } from "../../state/session";
import { alarms, notifyResetAlarms, subscribeResetAlarms } from "./resetCreditAlarms";
import { RESET_LEAD_MS, type ResetTarget } from "./resetCreditSchedule";

export function ResetCreditSwitch({
  target,
  name,
  card = false,
}: {
  readonly target: ResetTarget;
  readonly name: string;
  readonly card?: boolean;
}) {
  const gt = useGT();
  const permitted = useEnvironmentScope(target.environmentId, AuthProvidersManageScope);
  const active = useAppActive();
  const [busy, setBusy] = useState(false);
  const enabled = useSyncExternalStore(
    subscribeResetAlarms,
    () => alarms?.resetAlarms?.()[target.id] === target.expiry,
  );
  if (!alarms?.resetAlarms || (!permitted && !enabled)) return null;
  const title = gt`Use one reset 5 minutes before expiry`;
  const access = active && alarms.resetAlarmAccess();
  const toggle = async (value: boolean) => {
    if (busy || !alarms) return;
    setBusy(true);
    try {
      if (value && !alarms.resetAlarmAccess()) {
        alarms.requestResetAlarmAccess();
        return;
      }
      const ok = value
        ? await alarms.enableResetAlarm(target.id, target.expiry)
        : await alarms.removeResetAlarm(target.id, false);
      if (!ok) Dialog.alert(title, gt`Could not change the reset alarm.`);
    } catch {
      Dialog.alert(title, gt`Could not change the reset alarm.`);
    } finally {
      notifyResetAlarms();
      setBusy(false);
    }
  };
  const label = [name, target.label].filter(Boolean).join(" · ");
  return (
    <View
      className={
        card
          ? "flex-row items-center gap-3 rounded-[24px] bg-grouped-card px-4 py-3"
          : "flex-row items-center gap-3"
      }
    >
      <View className="min-w-0 flex-1 gap-1">
        <Text className="text-sm font-t3-medium text-foreground">{title}</Text>
        <Text className="text-xs text-foreground-muted">
          {label} ·{" "}
          {new Date(target.expiry - RESET_LEAD_MS).toLocaleString(undefined, {
            month: "short",
            day: "numeric",
            hour: "numeric",
            minute: "2-digit",
          })}
        </Text>
        <Text className="text-xs text-foreground-muted">
          {access
            ? gt`This credit only. T3 needs a connection at reset time.`
            : gt`Allow alarms in Android settings, then enable this switch.`}
        </Text>
      </View>
      <ThemedSwitch
        value={enabled}
        disabled={busy}
        accessibilityLabel={`${label}, ${title}`}
        onValueChange={(value) => void toggle(value)}
      />
    </View>
  );
}
