import { describe, it, expect, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import { SidebarProvider } from "../ui/sidebar";
import { BrowserAccountContext, createBrowserAccount } from "../../cloud/browserAuth";
import { BrowserAuthDialog } from "./BrowserAuthDialog";
import { T3ConnectSidebarSignIn } from "./T3ConnectSidebarSignIn";
import "~/index.css";

describe("Settings T3 Connect", () => {
  it("offers browser sign-in and restores the button on sign-out", async () => {
    const login = Promise.withResolvers<{ accountId: string }>();
    const source = createBrowserAccount(async (action) =>
      action === "login" ? login.promise : null,
    );
    await source.run("restore");
    await using _screen = await render(
      <BrowserAccountContext.Provider value={source}>
        <SidebarProvider>
          <T3ConnectSidebarSignIn />
          <BrowserAuthDialog />
        </SidebarProvider>
      </BrowserAccountContext.Provider>,
    );
    const signIn = page.getByRole("button", { name: "Sign in to T3 Connect" });
    await userEvent.click(signIn);
    await expect
      .element(page.getByText("Finish sign-in in your browser. Then return to T3 Custom."))
      .toBeVisible();
    login.resolve({ accountId: "user" });
    await expect.element(signIn).not.toBeInTheDocument();
    await source.run("logout");
    await expect.element(signIn).toBeVisible();
  });
  it("can cancel a pending browser request from Settings", async () => {
    const login = Promise.withResolvers<{ accountId: string }>();
    const cancel = vi.fn();
    const source = createBrowserAccount(async (action) => {
      if (action === "login") return login.promise;
      if (action === "cancel") cancel();
      return null;
    });
    await source.run("restore");
    await using _screen = await render(
      <BrowserAccountContext.Provider value={source}>
        <SidebarProvider>
          <T3ConnectSidebarSignIn />
          <BrowserAuthDialog />
        </SidebarProvider>
      </BrowserAccountContext.Provider>,
    );
    await userEvent.click(page.getByRole("button", { name: "Sign in to T3 Connect" }));
    await userEvent.click(page.getByRole("button", { name: "Cancel" }));
    expect(cancel).toHaveBeenCalledOnce();
    login.resolve({ accountId: "late" });
    await expect.element(page.getByRole("button", { name: "Sign in to T3 Connect" })).toBeVisible();
  });
});
