import { RegistryContext } from "@effect/atom-react";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import { expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import {
  deriveProviderInstanceEntries,
  resolveProviderInstanceInitials,
} from "~/providerInstances";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { UsageLimitsPooled } from "./UsageLimitsPooled";

const now = Date.parse("2026-01-01T00:00:00.000Z");

function claude(instanceId: string, usedPercent: number, resetsAt: string): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(instanceId),
    driver: ProviderDriverKind.make("claudeAgent"),
    displayName: "Claude",
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated", email: `${instanceId}@example.com` },
    checkedAt: "2026-01-01T00:00:00.000Z",
    models: [],
    slashCommands: [],
    skills: [],
    usageLimits: {
      checkedAt: "2026-01-01T00:00:00.000Z",
      windows: [
        {
          id: "seven_day",
          kind: "weekly",
          label: "Weekly",
          usedPercent,
          resetsAt,
          windowDurationMins: 7 * 24 * 60,
        },
      ],
    },
  };
}

function renderProviders(providers: ServerProvider[]) {
  return render(
    <RegistryContext.Provider value={appAtomRegistry}>
      <UsageLimitsPooled
        now={now}
        presentations={
          new Map([
            [
              EnvironmentId.make("primary"),
              { entry: { target: { label: "Local" } }, serverConfig: { providers } },
            ],
          ])
        }
      />
    </RegistryContext.Provider>,
  );
}

it("keeps forecast controls on one row and provider windows selectable on the graph", async () => {
  const provider = claude("claudeAgent", 40, "2026-01-07T00:00:00.000Z");
  const providers: ServerProvider[] = [
    {
      ...provider,
      usageLimits: {
        ...provider.usageLimits!,
        windows: [
          ...provider.usageLimits!.windows,
          {
            id: "five_hour",
            kind: "session",
            label: "Session",
            usedPercent: 20,
            resetsAt: "2026-01-01T05:00:00.000Z",
            windowDurationMins: 300,
          },
        ],
      },
    },
    {
      ...provider,
      driver: ProviderDriverKind.make("antigravity"),
      instanceId: ProviderInstanceId.make("antigravity"),
      displayName: "Antigravity",
    },
  ];
  await using screen = await renderProviders(providers);
  const history = screen.getByRole("combobox", { name: "History" }).first();
  const drain = screen.getByRole("combobox", { name: "Drain" }).first();
  const rate = screen.getByRole("combobox", { name: "Future usage" }).first();
  const pace = screen.getByRole("switch", { name: "Pace line" }).first();
  const windowPicker = screen.getByRole("combobox", { name: "Claude" });
  await expect.element(rate).toHaveTextContent("1×");
  await expect.element(windowPicker).toHaveTextContent("Weekly");
  for (const width of [320, 960]) {
    screen.container.style.width = `${width}px`;
    const rects = [history, drain, rate, pace].map((control) =>
      control.element().getBoundingClientRect(),
    );
    const centers = rects.map((rect) => rect.y + rect.height / 2);
    expect(Math.max(...centers) - Math.min(...centers)).toBeLessThan(1);
    const bounds = screen.container.getBoundingClientRect();
    expect(bounds.right - rects[3]!.right).toBeLessThan(24);
    if (width === 960) {
      expect(bounds.right - rects[0]!.left).toBeLessThan(260);
    } else {
      expect(rects[0]!.left - bounds.left).toBeLessThan(24);
    }
  }
  expect(getComputedStyle(windowPicker.element()).borderWidth).toBe("0px");
  expect(getComputedStyle(windowPicker.element()).backgroundColor).toBe("rgba(0, 0, 0, 0)");
  await rate.click();
  await page.getByRole("option", { name: "Half the rate" }).click();
  await expect.element(rate).toHaveTextContent("0.5×");
  await windowPicker.click();
  await page.getByRole("option", { name: "Session" }).click();
  await expect.element(windowPicker).toHaveTextContent("Session");
});

it.each([
  ["default account resets first", "2026-01-03T00:00:00.000Z", "2026-01-07T00:00:00.000Z"],
  ["second account resets first", "2026-01-07T00:00:00.000Z", "2026-01-03T00:00:00.000Z"],
])("popover badges match the model picker when the %s", async (_, defaultReset, secondReset) => {
  const providers = [
    claude("claudeAgent", 88, defaultReset),
    claude("claudeAgent_2", 0, secondReset),
  ];
  const entries = deriveProviderInstanceEntries(providers);
  const [defaultBadge, secondBadge] = entries.map((entry) =>
    resolveProviderInstanceInitials(entry, entries),
  );
  expect(defaultBadge).not.toBe(secondBadge);

  await using screen = await renderProviders(providers);

  const popoverBadge = async (segment: RegExp, left: string) => {
    // The first popover can cover the center of the next account bar.
    await screen
      .getByRole("button", { name: segment })
      .first()
      .hover({ position: { x: 8, y: 8 } });
    // The outgoing segment's panel stays mounted while the shared popover moves.
    const panel = () => page.getByRole("dialog").query()?.querySelector("[data-current]");
    await expect.poll(() => panel()?.textContent).toContain(left);
    return panel()?.querySelector("[aria-hidden]:not(svg)")?.textContent;
  };
  expect({
    default: await popoverBadge(/12% left/, "12%"),
    second: await popoverBadge(/100% left/, "100%"),
  }).toEqual({ default: defaultBadge, second: secondBadge });
});
