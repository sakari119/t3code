import type { Preferences } from "../../persistence/mobile-preferences";

export function localNotificationPreferences(preferences: Preferences) {
  const ongoing = preferences.liveActivitiesEnabled !== false;
  return {
    notifyWorking: preferences.notifyWorking ?? ongoing,
    notifyWaiting: preferences.notifyWaiting ?? ongoing,
    notifyInput: preferences.notifyInput !== false,
    notifyCompleted: preferences.notifyCompleted !== false,
    notifySubagents: preferences.notifySubagents === true,
  };
}
