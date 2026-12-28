import { describe, expect, it } from "vite-plus/test";
import { tokenCalendarDays, tokenCalendarWindow } from "@t3tools/shared/tokenCalendar";
import { usageInterfaceDefault } from "./usageInterfaceOptions";

describe("token activity", () => {
  it("starts each column on Monday and ends on the local day", () => {
    const monday = tokenCalendarWindow(new Date(2026, 11, 28, 0, 1));
    const sunday = tokenCalendarWindow(new Date(2027, 0, 3, 23, 59));
    expect(monday.sinceDay).toBe(sunday.sinceDay);
    expect(monday.untilDay).toBe("2026-12-28");
    expect(sunday.untilDay).toBe("2027-01-03");
    expect(tokenCalendarDays(monday, [])).toHaveLength(141);
    expect(tokenCalendarDays(sunday, [])).toHaveLength(147);
  });
  it("leaves missing days empty and scales only to the peak in view", () => {
    const window = { sinceDay: "2024-02-28", untilDay: "2024-03-01" };
    expect(
      tokenCalendarDays(window, [
        { day: "2024-02-27", totalTokens: 1000 },
        { day: "2024-02-28", totalTokens: 1 },
        { day: "2024-03-01", totalTokens: 4 },
      ]),
    ).toEqual([
      { day: "2024-02-28", tokens: 1, intensity: 0.5 },
      { day: "2024-02-29", tokens: 0, intensity: 0 },
      { day: "2024-03-01", tokens: 4, intensity: 1 },
    ]);
  });
  it("keeps the existing graph style as the default", () => {
    expect(usageInterfaceDefault("pixelGraphs")).toBe(false);
    expect(usageInterfaceDefault("searchTokenGrid")).toBe(true);
    expect(usageInterfaceDefault("homeWidgets")).toBe(true);
  });
});
