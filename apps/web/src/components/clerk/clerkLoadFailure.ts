import { useBrowserAccount } from "../../cloud/browserAuth";
import { useClerk } from "@clerk/react";

export function useClerkLoadFailed() {
  const browser = useBrowserAccount();
  return useClerk().status === "error" && !browser;
}

export function retryClerkLoad() {
  // Clerk caches its failed script load for the life of the page and never
  // retries, so a reload is the only recovery.
  window.location.reload();
}
