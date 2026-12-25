import type { AppStateStatus } from "react-native";

interface ActivitySource {
  readonly currentState: string | null | undefined;
  addEventListener(event: "change", listener: (state: AppStateStatus) => void): { remove(): void };
}

/** A completed download must not open an Android activity over another app. */
export function waitForActiveApp(source: ActivitySource, signal?: AbortSignal): Promise<boolean> {
  if (signal?.aborted) return Promise.resolve(false);
  if (source.currentState === "active") return Promise.resolve(true);
  return new Promise((resolve) => {
    const finish = () => {
      subscription.remove();
      signal?.removeEventListener("abort", finish);
      resolve(!signal?.aborted);
    };
    const subscription = source.addEventListener("change", (state) => {
      if (state === "active") finish();
    });
    signal?.addEventListener("abort", finish, { once: true });
    if (signal?.aborted || source.currentState === "active") finish();
  });
}
