import { describe, it, expect, vi } from "vite-plus/test";
import { createBrowserAccount } from "./browserAuth";

describe("desktop T3 Connect account", () => {
  it("uses the browser account for the relay and stops token access on sign-out", async () => {
    const source = createBrowserAccount(async (action) =>
      action === "login"
        ? { accountId: "laptop" }
        : action === "token"
          ? { accountId: "laptop", accessToken: "token" }
          : null,
    );
    const events = vi.fn();
    const detach = source.addListener(events);
    await source.run("restore");
    expect(source.snapshot().accountId).toBeNull();
    await source.run("login");
    expect(events).toHaveBeenLastCalledWith({ user: { id: "laptop" } });
    expect(await source.readToken()).toBe("token");
    await source.run("logout");
    expect(events).toHaveBeenLastCalledWith({ user: null });
    expect(await source.readToken()).toBeNull();
    detach();
  });
  it("discards a late sign-in after cancellation", async () => {
    const login = Promise.withResolvers<{ accountId: string }>();
    const source = createBrowserAccount(async (action) =>
      action === "login" ? login.promise : null,
    );
    const attempt = source.run("login");
    expect(source.snapshot().pending).toBe(true);
    await source.run("cancel");
    login.resolve({ accountId: "late" });
    await attempt;
    expect(source.snapshot()).toEqual({ accountId: null, pending: false, failed: false });
  });
});
