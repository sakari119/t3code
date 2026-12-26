import { useAuth } from "@clerk/react";
import type { CloudAccountSource } from "@t3tools/client-runtime/relay";
import type { DesktopBridge } from "@t3tools/contracts/ipc";
import { createContext, useContext, useSyncExternalStore } from "react";

type BrowserCommand = NonNullable<DesktopBridge["connectBrowserAuth"]>;
interface State {
  readonly accountId: string | null | undefined;
  readonly pending: boolean;
  readonly failed: boolean;
}

export function createBrowserAccount(command: BrowserCommand) {
  let state: State = { accountId: undefined, pending: false, failed: false };
  let version = 0;
  const observers = new Set<() => void>();
  const subscribe = (observer: () => void) => {
    observers.add(observer);
    return () => {
      observers.delete(observer);
    };
  };
  const update = (next: State) => {
    state = next;
    for (const notify of observers) notify();
  };
  const run = async (action: "login" | "restore" | "logout" | "cancel") => {
    if (action === "login" && state.pending) return;
    const current = ++version;
    update({ ...state, pending: action === "login", failed: false });
    try {
      const session = await command(action);
      if (current === version)
        update({ accountId: session?.accountId ?? null, pending: false, failed: false });
    } catch {
      if (current === version)
        update({ accountId: state.accountId ?? null, pending: false, failed: true });
    }
  };
  const readToken = async () => {
    const accountId = state.accountId;
    if (!accountId) return null;
    const current = version;
    const session = await command("token");
    if (current !== version) return null;
    if (session?.accountId !== accountId) {
      update({ accountId: null, pending: false, failed: false });
      return null;
    }
    return session.accessToken ?? null;
  };
  const addListener: CloudAccountSource["addListener"] = (listener) => {
    const emit = () => {
      if (state.accountId !== undefined)
        listener({ user: state.accountId ? { id: state.accountId } : null });
    };
    emit();
    return subscribe(emit);
  };
  return { addListener, readToken, run, subscribe, snapshot: () => state };
}

export type BrowserAccount = ReturnType<typeof createBrowserAccount>;
export const BrowserAccountContext = createContext<BrowserAccount | null>(null);
const emptySubscribe = () => () => {};
const emptyState = () => null;
export function useBrowserAccount() {
  const source = useContext(BrowserAccountContext);
  const state = useSyncExternalStore<State | null>(
    source?.subscribe ?? emptySubscribe,
    source?.snapshot ?? emptyState,
    emptyState,
  );
  return source && state ? { ...state, run: source.run, readToken: source.readToken } : null;
}

export function useConnectAuth(options?: Parameters<typeof useAuth>[0]) {
  const clerk = useAuth(options);
  const browser = useBrowserAccount();
  if (!browser) return clerk;
  return {
    isLoaded: browser.accountId !== undefined,
    isSignedIn: browser.accountId === undefined ? undefined : !!browser.accountId,
    userId: browser.accountId,
    getToken: browser.readToken,
  };
}
