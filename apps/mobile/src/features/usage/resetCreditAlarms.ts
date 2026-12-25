import { AuthProvidersManageScope } from "@t3tools/contracts/auth";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { collectLimitAccounts } from "@t3tools/shared/usageLimits";
import { requireOptionalNativeModule } from "expo";
import { Platform } from "react-native";
import { appAtomRegistry } from "../../state/atom-registry";
import { environmentPresentations } from "../../state/presentation";
import { serverEnvironment } from "../../state/server";
import { readEnvironmentScope } from "../../state/session";
import { dueForReset, RESET_LEAD_MS, resetTargets, type ResetTarget } from "./resetCreditSchedule";

interface ResetAlarmModule {
  resetAlarmAccess(): boolean;
  requestResetAlarmAccess(): void;
  resetAlarms(): Record<string, number>;
  enableResetAlarm(id: string, expiry: number): Promise<boolean>;
  removeResetAlarm(id: string, claim: boolean): Promise<boolean>;
}

export const alarms =
  Platform.OS === "android"
    ? requireOptionalNativeModule<ResetAlarmModule>("T3NativeControls")
    : null;

const listeners = new Set<() => void>();
export async function changeResetAlarm(target: ResetTarget, enabled: boolean): Promise<boolean> {
  if (!alarms) return false;
  try {
    if (!enabled) return await alarms.removeResetAlarm(target.id, false);
    if (!alarms.resetAlarmAccess()) {
      alarms.requestResetAlarmAccess();
      return true;
    }
    return await alarms.enableResetAlarm(target.id, target.expiry);
  } catch {
    return false;
  }
}
export function subscribeResetAlarms(callback: () => void) {
  listeners.add(callback);
  return () => {
    listeners.delete(callback);
  };
}
export function notifyResetAlarms() {
  for (const listener of listeners) listener();
}

const presentations = environmentPresentations.presentationsWithProvidersAtom;

function currentTargets(now: number) {
  const current = appAtomRegistry.get(presentations);
  return collectLimitAccounts(current).flatMap((account) =>
    resetTargets(account, now)
      .filter(
        (target) =>
          current.get(target.environmentId)?.connection.phase === "connected" &&
          readEnvironmentScope(target.environmentId, AuthProvidersManageScope),
      )
      .map((target) => ({ ...target, checkedAt: Date.parse(account.limits.checkedAt) })),
  );
}

async function redeem(target: ResetTarget) {
  if (!alarms || !(await alarms.removeResetAlarm(target.id, true))) return;
  notifyResetAlarms();
  if (
    !dueForReset(target.expiry, Date.now()) ||
    !readEnvironmentScope(target.environmentId, AuthProvidersManageScope)
  )
    return;
  const result = await runAtomCommand(
    appAtomRegistry,
    serverEnvironment.consumeResetCredit,
    { environmentId: target.environmentId, input: target.input },
    { reportFailure: false },
  );
  if (result._tag === "Failure") console.warn("T3 could not apply the scheduled reset.");
}

// A cold launch must wait for the environment connection and a fresh provider snapshot.
export async function runResetAlarms() {
  if (!alarms?.resetAlarms) return;
  const stop = appAtomRegistry.mount(presentations);
  try {
    const refreshed = new Set<string>();
    const deadline = Date.now() + 90_000;
    while (Date.now() < deadline) {
      const now = Date.now();
      const pending = alarms.resetAlarms();
      if (!Object.values(pending).some((expiry) => dueForReset(expiry, now))) return;
      for (const target of currentTargets(now)) {
        if (pending[target.id] !== target.expiry || !dueForReset(target.expiry, now)) continue;
        if (target.checkedAt >= target.expiry - RESET_LEAD_MS && target.checkedAt <= now + 60_000) {
          await redeem(target);
        } else if (!refreshed.has(target.environmentId)) {
          const result = await runAtomCommand(
            appAtomRegistry,
            serverEnvironment.refreshProviders,
            { environmentId: target.environmentId, input: { limitsOnly: true, fresh: true } },
            { reportFailure: false },
          );
          if (result._tag === "Success") refreshed.add(target.environmentId);
        }
      }
      await new Promise<void>((resolve) => setTimeout(resolve, 3000));
    }
  } finally {
    stop();
  }
}
