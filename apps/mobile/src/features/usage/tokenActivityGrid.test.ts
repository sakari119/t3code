import { tokenCalendarDays, tokenCalendarWindow } from "@t3tools/shared/tokenCalendar";
import { expect, it } from "vite-plus/test";
import { tokenActivityGrid } from "./tokenActivityGrid";

const window = tokenCalendarWindow(new Date(2026, 11, 30, 12));

it("puts Monday at the top and stops at the current weekday", () => {
  const cells = tokenActivityGrid(
    tokenCalendarDays(window, [{ day: "2026-12-30", totalTokens: 100 }]),
    false,
  );
  expect(cells).toHaveLength(143);
  expect(cells[139]).toMatchObject({ column: 19, row: 6, day: "2026-12-27" });
  expect(cells[140]).toMatchObject({ column: 20, row: 0, day: "2026-12-28" });
  expect(cells.at(-1)).toMatchObject({ column: 20, row: 2, day: "2026-12-30" });
});

it("fades toward the title and the bottom edge and dims bright cells in light mode", () => {
  const days = tokenCalendarDays(window, [
    { day: "2026-12-21", totalTokens: 100 },
    { day: "2026-12-22", totalTokens: 1 },
    { day: "2026-12-27", totalTokens: 100 },
  ]);
  const dark = tokenActivityGrid(days, false);
  const light = tokenActivityGrid(days, true);
  expect(dark[0]!.opacity).toBe(0);
  expect(dark[133]!.opacity).toBeGreaterThan(dark[139]!.opacity);
  expect(dark[133]!.opacity).toBeGreaterThan(dark[134]!.opacity);
  expect(dark[133]!.opacity).toBeGreaterThan(light[133]!.opacity);
  expect(dark[133]!.fill).not.toBe(light[133]!.fill);
});

it("leaves the header clear when no source reports tokens", () => {
  expect(tokenActivityGrid(tokenCalendarDays(window, []), false)).toEqual([]);
});
