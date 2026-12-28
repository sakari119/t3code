import { CALENDAR_WEEKS, type tokenCalendarDays } from "@t3tools/shared/tokenCalendar";

type Days = ReturnType<typeof tokenCalendarDays>;

export function tokenActivityGrid(days: Days, light: boolean) {
  if (!days.some((day) => day.tokens > 0)) return [];
  return days.map(({ day, intensity }, index) => {
    const column = Math.floor(index / 7);
    const row = index % 7;
    const x = column / (CALENDAR_WEEKS - 1);
    const fade =
      Math.min(x / 0.84, 1 - Math.max(0, x - 0.84) * 2) * (1 - Math.max(0, row - 3) * 0.26);
    // Keep the brightest cells blue on a light background.
    const white = intensity ** 2 * (light ? 0.18 : 0.96);
    return {
      day,
      column,
      row,
      fill: intensity
        ? `rgb(${Math.round(22 + 233 * white)}, ${Math.round(99 + 156 * white)}, 255)`
        : "#214473",
      opacity: fade * (light ? 0.32 : 0.54) * (intensity ? 0.47 + intensity * 0.53 : 0.26),
    };
  });
}
