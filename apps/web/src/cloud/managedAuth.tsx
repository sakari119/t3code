import { normalizeSecureRelayUrl } from "@t3tools/shared/relayUrl";
import { useClerk } from "@clerk/react";
import {
  createCloudAccountService,
  ManagedRelay,
  setManagedRelaySession,
} from "@t3tools/client-runtime/relay";
import {
  reportAtomCommandResult,
  runAtomCommand,
  settleAsyncResult,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import * as Effect from "effect/Effect";
import { BrowserAccountContext, createBrowserAccount, type BrowserAccount } from "./browserAuth";
import { useEffect, useState, type ReactNode } from "react";

import { environmentCatalog } from "../connection/catalog";
import { runtime } from "../lib/runtime";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { resolveCloudPublicConfig, resolveRelayClerkTokenOptions } from "./publicConfig";

export function deactivateManagedRelayAuthentication(): void {
  setManagedRelaySession(appAtomRegistry, null);
}

export function activateManagedRelayAuthentication(
  accountId: string,
  readClerkToken: () => Promise<string | null>,
): void {
  setManagedRelaySession(appAtomRegistry, {
    accountId,
    readClerkToken,
  });
}

type ClerkInstance = ReturnType<typeof useClerk>;

function clerkTokenReader(clerk: ClerkInstance): () => Promise<string | null> {
  return async () =>
    clerk.session ? await clerk.session.getToken(resolveRelayClerkTokenOptions()) : null;
}

// A failed route removal fails the switch, so the next account never activates over the old routes.
async function cleanUpManagedRelayAccount(): Promise<void> {
  const [removal, tokenReset] = await Promise.all([
    runAtomCommand(appAtomRegistry, environmentCatalog.removeRelayEnvironments, undefined, {
      reportFailure: false,
      reportDefect: false,
    }),
    settleAsyncResult(() =>
      runtime.runPromiseExit(
        ManagedRelay.ManagedRelayClient.pipe(Effect.flatMap((client) => client.resetTokenCache)),
      ),
    ),
  ]);
  reportAtomCommandResult(tokenReset, { label: "cloud account cleanup" });
  if (removal._tag !== "Success") throw squashAtomCommandFailure(removal);
}

const managedRelayAccountService = createCloudAccountService<ClerkInstance | BrowserAccount>({
  deactivate: deactivateManagedRelayAuthentication,
  detach: deactivateManagedRelayAuthentication,
  cleanUp: cleanUpManagedRelayAccount,
  activate: ({ source, accountId }) =>
    activateManagedRelayAuthentication(
      accountId,
      "readToken" in source ? source.readToken : clerkTokenReader(source),
    ),
});

export function ManagedRelayAuthProvider({ children }: { readonly children: ReactNode }) {
  const clerk = useClerk();
  const [browser] = useState(() => {
    const bridge = window.desktopBridge;
    const bundled = bridge?.connectConfig;
    if (!bridge?.connectBrowserAuth || !bundled) return null;
    const active = resolveCloudPublicConfig();
    if (
      bundled.clerkPublishableKey !== active.clerkPublishableKey ||
      bundled.clerkJwtTemplate !== active.clerkJwtTemplate ||
      !active.relayUrl ||
      normalizeSecureRelayUrl(bundled.relayUrl) !== active.relayUrl
    )
      return null;
    return createBrowserAccount(bridge.connectBrowserAuth);
  });
  const fallback = clerk.status === "error" ? browser : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Attach one account source for the active sign-in method.
  useEffect(() => {
    const detach = managedRelayAccountService.attach(fallback ?? clerk);
    if (fallback) void fallback.run("restore");
    return detach;
  }, [clerk, fallback]);
  return (
    <BrowserAccountContext.Provider value={fallback}>{children}</BrowserAccountContext.Provider>
  );
}
