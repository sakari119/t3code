import type { AppStateStatus } from "react-native";
import { expect, it } from "vite-plus/test";

import { waitForActiveApp } from "./transferActivity";

function activity() {
  const listeners = new Set<(state: AppStateStatus) => void>();
  return {
    currentState: "background" as AppStateStatus,
    listeners,
    addEventListener(_event: "change", listener: (state: AppStateStatus) => void) {
      listeners.add(listener);
      return { remove: () => listeners.delete(listener) };
    },
    change(state: AppStateStatus) {
      this.currentState = state;
      for (const listener of listeners) listener(state);
    },
  };
}

it("holds completed transfers until the activity returns, except for cancelled requests", async () => {
  const app = activity();
  const abort = new AbortController();
  const open = waitForActiveApp(app, abort.signal);
  const install = waitForActiveApp(app);
  app.change("inactive");
  expect(app.listeners.size).toBe(2);
  abort.abort();
  expect(await open).toBe(false);
  expect(app.listeners.size).toBe(1);
  app.change("active");
  expect(await install).toBe(true);
  expect(await waitForActiveApp(app)).toBe(true);
  expect(await waitForActiveApp(app, abort.signal)).toBe(false);
  expect(app.listeners.size).toBe(0);
});
