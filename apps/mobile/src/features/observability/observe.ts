// Standalone builds have no Expo project, so Expo Observe cannot initialize.
export const crashReportingAvailable = false;

export function setCrashReportsEnabled(_enabled: boolean): Promise<void> {
  return Promise.resolve();
}
