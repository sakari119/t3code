import { enumerateDays, makeWindow } from "@t3tools/shared/usageFormat";
import type { DailyTotals } from "@t3tools/shared/usageMerge";

export const CALENDAR_WEEKS = 21;

export function tokenCalendarWindow(now: Date) {
  const daysThisWeek = ((now.getDay() + 6) % 7) + 1;
  return makeWindow((CALENDAR_WEEKS - 1) * 7 + daysThisWeek, now);
}

export function tokenCalendarDays(
  window: { readonly sinceDay: string; readonly untilDay: string },
  daily: readonly Pick<DailyTotals, "day" | "totalTokens">[],
) {
  const totals = new Map(daily.map((entry) => [entry.day, entry.totalTokens]));
  const days = enumerateDays(window.sinceDay, window.untilDay);
  const peak = Math.max(1, ...days.map((day) => totals.get(day) ?? 0));
  return days.map((day) => {
    const tokens = totals.get(day) ?? 0;
    // Square root scaling keeps low-use days visible next to a large run.
    const intensity = Math.sqrt(tokens / peak);
    return { day, tokens, intensity };
  });
}
