import * as Application from "expo-application";
import Constants from "expo-constants";
import { requireOptionalNativeModule } from "expo";
import { getMessages, msg } from "gt-react-native";
import { applyApkUpdate, type ApkInstaller } from "./apkInstaller";
import { DISTRIBUTION } from "@t3tools/shared/distribution";

import * as Dialog from "../../components/ui/Dialog";
import { waitForTransferActivity, withFileTransfer } from "../../lib/fileTransfer";
import type { GithubApkUpdateOptions } from "./github-apk-updates.types";

type ProgressModule = ApkInstaller & {
  addListener(
    event: "onApkProgress",
    callback: (data: { percent: number }) => void,
  ): { remove(): void };
};
const native = requireOptionalNativeModule<ProgressModule>("T3NativeControls");

type State = Parameters<NonNullable<GithubApkUpdateOptions["onStateChange"]>>[0];
let snapshot = { state: "idle" as State, percent: 0, available: false };
const subscribers = new Set<() => void>();
export const apkProgress = {
  subscribe(listener: () => void) {
    subscribers.add(listener);
    return () => {
      subscribers.delete(listener);
    };
  },
  read: () => snapshot,
};
function report(state: State, percent = 0) {
  const available = state === "available" || (state !== "current" && snapshot.available);
  snapshot = { state, percent, available };
  for (const notify of subscribers) notify();
}

let inFlight: Promise<void> | undefined;

export function isGithubApkUpdateAvailable(): boolean {
  return (
    !!native &&
    Constants.expoConfig?.extra?.githubApkUpdates === true &&
    Application.applicationId === DISTRIBUTION.appId &&
    !__DEV__
  );
}

export async function checkGithubApkUpdate(options: GithubApkUpdateOptions): Promise<void> {
  if (inFlight) return inFlight;
  const progress = native?.addListener("onApkProgress", ({ percent }) => {
    if (snapshot.state === "downloading") report("downloading", percent);
  });
  inFlight = performCheck({
    ...options,
    onStateChange(state) {
      report(state);
      options.onStateChange?.(state);
    },
  });
  try {
    await inFlight;
  } finally {
    progress?.remove();
    inFlight = undefined;
    report("idle");
  }
}

async function performCheck(options: GithubApkUpdateOptions): Promise<void> {
  if (!native) return;
  const m = await getMessages();
  const state = options.onStateChange ?? (() => {});
  state("checking");
  const response = await fetch(DISTRIBUTION.androidUpdateUrl, {
    signal: AbortSignal.timeout(15000),
    cache: "no-store",
  });
  if (!response.ok) throw new Error(m(msg("Could not check for updates.")));
  const started = await applyApkUpdate(
    await response.json(),
    Number(Application.nativeBuildVersion),
    options,
    {
      prepareApkUpdate: (...args) => withFileTransfer(() => native.prepareApkUpdate(...args)),
      installApkUpdate: async (...args) => {
        await waitForTransferActivity();
        return native.installApkUpdate(...args);
      },
    },
    async () => {
      await waitForTransferActivity();
      return new Promise<boolean>((resolve) =>
        Dialog.alert(
          m(msg("Update available")),
          m(msg("Download the new APK? Android will ask you to confirm installation.")),
          [
            { text: m(msg("Later")), style: "cancel", onPress: () => resolve(false) },
            { text: m(msg("Download")), onPress: () => resolve(true) },
          ],
          { cancelable: true, onDismiss: () => resolve(false) },
        ),
      );
    },
  );
  if (started === "metadata") throw new Error(m(msg("The update metadata is not valid.")));
  if (started === "url") throw new Error(m(msg("The update URL is not valid.")));
  if (started === "version") throw new Error(m(msg("Could not read the installed version.")));
  if (started === false)
    Dialog.alert(
      m(msg("Allow app updates")),
      m(msg("Allow installs from this app, then return and check for updates again.")),
    );
}
