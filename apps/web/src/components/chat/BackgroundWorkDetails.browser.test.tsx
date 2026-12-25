import "~/index.css";
import { EnvironmentId, NodeId, ThreadId, TurnItemId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { CommandOutputView } from "@t3tools/client-runtime/state/command-output";
import { EMPTY_TERMINAL_OUTPUT } from "@t3tools/shared/terminalOutput";
import * as DateTime from "effect/DateTime";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
vi.mock(import("./CommandOutputPanel"), () => ({
  useCommandOutputStreaming: () => true,
  CommandOutputPanel: () => <div>Command output stream</div>,
}));
const commandOutput = (text: string) =>
  Atom.make(
    AsyncResult.success<CommandOutputView, never>({
      output: { ...EMPTY_TERMINAL_OUTPUT, text },
      running: true,
    }),
  );
let commandOutputAtom = commandOutput("");
vi.mock(import("../../state/orchestration"), async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    orchestrationEnvironment: {
      ...actual.orchestrationEnvironment,
      v2: { ...actual.orchestrationEnvironment.v2, commandOutput: () => commandOutputAtom },
    },
  };
});

import { act, fakeTimers, render } from "../../../test/render";
import { backgroundWorkNowItems, useRecentCommands } from "./ThreadActivityBanners";
import { ThreadNow } from "./ThreadNow";

it("keeps the command row through short gaps and drops it immediately on thread change", async () => {
  function Dock({ command, id = "a" }: { command?: string; id?: string }) {
    const tasks = command
      ? [{ taskId: command, kind: "command" as const, description: command, command }]
      : [];
    const recentCommands = useRecentCommands(id, tasks);
    return (
      <ThreadNow
        attention={null}
        goal={null}
        work={
          backgroundWorkNowItems({
            environmentId: EnvironmentId.make("test"),
            threadId: ThreadId.make(id),
            locale: undefined,
            tasks,
            recentCommands,
            turnItems: [],
            stopDisabled: false,
            stopping: false,
            onStop: async () => undefined,
            onOpenThread: () => undefined,
          }).background
        }
      />
    );
  }
  await using screen = await render(<Dock command="first" />);
  using _timers = fakeTimers();
  const dock = () => screen.container.querySelector("[data-background-work-dock]");
  const original = dock();
  expect(original).not.toBeNull();
  const height = screen.container.getBoundingClientRect().height;
  await screen.rerender(<Dock />);
  expect(dock()).toBe(original);
  expect(screen.container.getBoundingClientRect().height).toBe(height);
  expect(dock()?.querySelector("button")?.disabled).toBe(true);
  await act(() => {
    vi.advanceTimersByTime(1_500);
  });
  await screen.rerender(<Dock command="second" />);
  expect(dock()?.textContent).toContain("second");
  expect(dock()?.textContent).not.toContain("first");
  await screen.rerender(<Dock />);
  await act(() => {
    vi.advanceTimersByTime(1_999);
  });
  expect(dock()).toBe(original);
  await act(() => {
    vi.advanceTimersByTime(1);
  });
  expect(dock()).toBeNull();
  await screen.rerender(<Dock command="third" />);
  await screen.rerender(<Dock id="b" />);
  expect(dock()).toBeNull();
});

it("offers to open a subagent running in a linked environment", async () => {
  const remoteItemId = TurnItemId.make("subagent-item-1");
  await using screen = await render(
    <ThreadNow
      attention={null}
      goal={null}
      work={
        backgroundWorkNowItems({
          environmentId: EnvironmentId.make("mac"),
          threadId: ThreadId.make("parent"),
          locale: undefined,
          tasks: [
            {
              taskId: "remote-task",
              itemId: remoteItemId,
              kind: "subagent",
              description: "Implement Anzen",
            },
          ],
          turnItems: [
            {
              id: remoteItemId,
              threadId: ThreadId.make("parent"),
              runId: null,
              nodeId: null,
              providerThreadId: null,
              providerTurnId: null,
              nativeItemRef: null,
              parentItemId: null,
              ordinal: 1,
              status: "running",
              title: "Implement Anzen",
              startedAt: null,
              completedAt: null,
              updatedAt: DateTime.makeUnsafe("2026-11-09T00:00:00Z"),
              type: "subagent",
              subagentId: NodeId.make("subagent-1"),
              origin: "app_owned",
              driver: ProviderDriverKind.make("remote"),
              providerInstanceId: ProviderInstanceId.make("remote"),
              childThreadId: null,
              remoteChild: {
                environmentId: EnvironmentId.make("boat"),
                threadId: ThreadId.make("remote-child"),
                label: "Boat",
              },
              prompt: "",
              result: null,
            },
          ],
          stopDisabled: false,
          stopping: false,
          onStop: async () => undefined,
          onOpenThread: () => undefined,
        }).background
      }
    />,
  );
  await expect
    .element(screen.getByRole("button", { name: "Implement Anzen", exact: true }))
    .toBeVisible();
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
});

it("keeps the command tile interactive at wide and narrow widths", async () => {
  const view = (width: number) => (
    <div style={{ width }}>
      <ThreadNow
        attention={null}
        goal={null}
        work={
          backgroundWorkNowItems({
            environmentId: EnvironmentId.make("test"),
            threadId: ThreadId.make("thread"),
            locale: undefined,
            tasks: [
              {
                taskId: "shell-task",
                itemId: TurnItemId.make("shell-item"),
                kind: "command",
                description: "sleep 600 && echo done",
                command: "sleep 600 && echo done",
                awaited: true,
              },
            ],
            // A running command whose output can stream, as OpenCode reports a background shell.
            turnItems: [
              {
                id: TurnItemId.make("shell-item"),
                threadId: ThreadId.make("thread"),
                runId: null,
                nodeId: null,
                providerThreadId: null,
                providerTurnId: null,
                nativeItemRef: null,
                parentItemId: null,
                ordinal: 1,
                status: "running",
                title: null,
                startedAt: null,
                completedAt: null,
                updatedAt: DateTime.makeUnsafe("2026-11-09T00:00:00Z"),
                type: "command_execution",
                input: "sleep 600 && echo done",
              },
            ],
            stopDisabled: false,
            stopping: false,
            onStop: async () => undefined,
            onOpenThread: () => undefined,
          }).background
        }
      />
    </div>
  );
  await using screen = await render(view(600));
  await expect.element(page.getByText("Commands", { exact: true })).toBeVisible();
  await expect
    .element(page.getByRole("button", { name: "Double-click to stop", exact: true }))
    .toBeVisible();
  await screen.getByRole("button", { name: "sleep 600 && echo done", exact: true }).click();
  await expect.element(page.getByText("Command output stream")).toBeVisible();
  await page.getByRole("button", { name: "Close", exact: true }).click();

  await screen.rerender(view(160));
  await screen.getByRole("button", { name: "sleep 600 && echo done", exact: true }).click();
  await expect.element(page.getByRole("dialog").getByText("sleep 600 && echo done")).toBeVisible();
  await expect.element(page.getByText("Command output stream")).toBeVisible();
});

it("keeps the ticking timer out of the alert that says a task waits on you", async () => {
  await using _screen = await render(
    <ThreadNow
      work={null}
      goal={null}
      attention={
        backgroundWorkNowItems({
          environmentId: EnvironmentId.make("test"),
          threadId: ThreadId.make("thread"),
          locale: "en",
          tasks: [
            {
              taskId: "sign-in",
              itemId: TurnItemId.make("sign-in-item"),
              kind: "command",
              description: "Wait for sign-in",
              awaited: true,
              needsUserAction: true,
            },
          ],
          turnItems: [
            {
              id: TurnItemId.make("sign-in-item"),
              threadId: ThreadId.make("thread"),
              runId: null,
              nodeId: null,
              providerThreadId: null,
              providerTurnId: null,
              nativeItemRef: {
                driver: ProviderDriverKind.make("claudeAgent"),
                nativeId: "sign-in",
                strength: "strong",
              },
              parentItemId: null,
              ordinal: 1,
              status: "running",
              title: null,
              startedAt: DateTime.makeUnsafe("2026-11-09T00:00:00Z"),
              completedAt: null,
              updatedAt: DateTime.makeUnsafe("2026-11-09T00:00:00Z"),
              type: "command_execution",
              input: "wait-for-sign-in",
            },
          ],
          stopDisabled: false,
          stopping: false,
          onStop: async () => undefined,
          onOpenThread: () => undefined,
        }).userAction
      }
    />,
  );
  await expect
    .element(page.getByRole("alert").getByText("Waiting on you", { exact: false }))
    .toBeVisible();
  const timer = page.getByText(/^\d.*[dhms]$/);
  await expect.element(timer).toBeVisible();
  // Every tick inside an alert is announced again.
  expect(timer.element().closest("[aria-live], [role]")?.getAttribute("role")).not.toBe("alert");
});
