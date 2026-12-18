import * as Application from "expo-application";
import Constants from "expo-constants";
import { requireOptionalNativeModule } from "expo";
import { getMessages, msg } from "gt-react-native";
import { applyApkUpdate, type ApkInstaller } from "./apkInstaller";
import { DISTRIBUTION } from "@t3tools/shared/distribution";

import * as Dialog from "../../components/ui/Dialog";
import type { GithubApkUpdateOptions } from "./github-apk-updates.types";

const native = requireOptionalNativeModule<ApkInstaller>("T3NativeControls");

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
  inFlight = performCheck(options);
  try {
    await inFlight;
  } finally {
    inFlight = undefined;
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
    native,
    () =>
      new Promise<boolean>((resolve) =>
        Dialog.alert(
          m(msg("Update available")),
          m(msg("Download the new APK? Android will ask you to confirm installation.")),
          [
            { text: m(msg("Later")), style: "cancel", onPress: () => resolve(false) },
            { text: m(msg("Download")), onPress: () => resolve(true) },
          ],
          { cancelable: true, onDismiss: () => resolve(false) },
        ),
      ),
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
