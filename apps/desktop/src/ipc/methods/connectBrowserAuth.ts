import * as Context from "effect/Context";
import * as Clock from "effect/Clock";
import * as Electron from "electron";
import { storage } from "@clerk/electron/storage";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { createConnectBrowserAuth, type BrowserAuthConfig } from "../../app/ConnectBrowserAuth.ts";
import * as DesktopEnvironment from "../../app/DesktopEnvironment.ts";
import * as ElectronShell from "../../electron/ElectronShell.ts";
import * as ElectronWindow from "../../electron/ElectronWindow.ts";
import * as DesktopIpc from "../DesktopIpc.ts";
import * as IpcChannels from "../channels.ts";

declare const __T3_CONNECT_BROWSER_AUTH__: BrowserAuthConfig | null;

class ConnectBrowserAuthError extends Schema.TaggedError<ConnectBrowserAuthError>()(
  "ConnectBrowserAuthError",
  {},
) {
  override get message() {
    return "T3 Connect could not complete browser sign-in.";
  }
}

let auth: ReturnType<typeof createConnectBrowserAuth> | undefined;

export const connectBrowserAuth = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.CONNECT_BROWSER_AUTH_CHANNEL,
  payload: Schema.Literals(["login", "restore", "token", "logout", "cancel"]),
  result: Schema.NullOr(
    Schema.Struct({ accountId: Schema.String, accessToken: Schema.optionalKey(Schema.String) }),
  ),
  handler: Effect.fn("desktop.ipc.connectBrowserAuth")(function* (action) {
    const config =
      typeof __T3_CONNECT_BROWSER_AUTH__ === "undefined" ? null : __T3_CONNECT_BROWSER_AUTH__;
    if (!config) return yield* new ConnectBrowserAuthError();
    const environment = yield* DesktopEnvironment.DesktopEnvironment;
    const shell = yield* ElectronShell.ElectronShell;
    const windows = yield* ElectronWindow.ElectronWindow;
    const clock = yield* Clock.Clock;
    const runPromise = Effect.runPromiseWith(Context.make(ElectronShell.ElectronShell, shell));
    const result = yield* Effect.tryPromise({
      try: async () => {
        auth ??= createConnectBrowserAuth(
          config,
          storage({ path: environment.stateDir, name: "connect-browser" }),
          () => clock.currentTimeMillisUnsafe(),
          (url, init) => Electron.net.fetch(url, init),
          async (url) => {
            if (!(await runPromise(shell.openExternal(url)))) throw new ConnectBrowserAuthError();
          },
        );
        return auth(action);
      },
      catch: () => new ConnectBrowserAuthError(),
    });
    if (action === "login") {
      const window = yield* windows.currentMainOrFirst;
      if (Option.isSome(window)) yield* windows.reveal(window.value);
    }
    return result;
  }),
});
