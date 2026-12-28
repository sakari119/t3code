import { expect, it } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import "~/index.css";
import { render } from "../../../test/render";
import { TokenActivity } from "./TokenActivity";
import { tokenCalendarDays } from "@t3tools/shared/tokenCalendar";

it("shows daily totals and moves by day or week from the keyboard", async () => {
  const cells = tokenCalendarDays({ sinceDay: "2026-08-10", untilDay: "2026-12-28" }, [
    { day: "2026-12-21", totalTokens: 813 },
    { day: "2026-12-22", totalTokens: 42 },
    { day: "2026-12-28", totalTokens: 1901 },
  ]);
  await using screen = await render(<TokenActivity cells={cells} />);
  const today = screen.getByRole("button", { name: /1,901 tokens/ });
  expect(today.element().tabIndex).toBe(0);
  await today.click();
  await userEvent.keyboard("{ArrowLeft}");
  await expect.element(screen.getByRole("button", { name: /813 tokens/ })).toHaveFocus();
  await expect.element(screen.getByText(/813 tokens/)).toBeVisible();
  await userEvent.keyboard("{ArrowDown}");
  await expect.element(screen.getByRole("button", { name: /42 tokens/ })).toHaveFocus();
  expect(screen.container.querySelectorAll('button[tabindex="0"]')).toHaveLength(1);
});
