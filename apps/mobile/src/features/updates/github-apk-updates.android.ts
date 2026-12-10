import * as Application from "expo-application";
import Constants from "expo-constants";
import { requireOptionalNativeModule } from "expo";
import { msg } from "gt-react-native";
import { Schema } from "effect";
import { DISTRIBUTION } from "@t3tools/shared/distribution";

import * as Dialog from "../../components/ui/Dialog";
import { m } from "../../i18n/messages";
import type { GithubApkUpdateOptions } from "./github-apk-updates.types";

const native = requireOptionalNativeModule<{
  prepareApkUpdate(url: string, sha256: string, versionCode: number, size: number): Promise<string>;
  installApkUpdate(path: string, sha256: string, versionCode: number): Promise<boolean>;
}>("T3NativeControls");

const Release = Schema.Struct({
  applicationId: Schema.Literal(DISTRIBUTION.appId),
  version: Schema.String,
  versionCode: Schema.Number,
  sha256: Schema.String,
  size: Schema.Number,
  url: Schema.String,
});
const decodeRelease = Schema.decodeUnknownSync(Release);
let inFlight: Promise<void> | undefined;
let promptedVersion: number | undefined;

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
  const state = options.onStateChange ?? (() => {});
  state("checking");
  const response = await fetch(DISTRIBUTION.androidUpdateUrl, {
    signal: AbortSignal.timeout(15000),
    cache: "no-store",
  });
  if (!response.ok) throw new Error(m(msg("Could not check for updates.")));
  const release = decodeRelease(await response.json());
  if (
    !Number.isSafeInteger(release.versionCode) ||
    release.versionCode < 1 ||
    release.versionCode > 2100000000 ||
    !Number.isSafeInteger(release.size) ||
    release.size < 1 ||
    release.size > 1073741824 ||
    !/^[a-f0-9]{64}$/.test(release.sha256)
  )
    throw new Error(m(msg("The update metadata is not valid.")));
  const url = new URL(release.url);
  if (
    url.origin !== "https://github.com" ||
    !url.pathname.startsWith(`/${DISTRIBUTION.repository}/releases/download/`) ||
    !url.pathname.endsWith(".apk") ||
    url.username ||
    url.password
  )
    throw new Error(m(msg("The update URL is not valid.")));
  const installed = Number(Application.nativeBuildVersion);
  if (!Number.isSafeInteger(installed))
    throw new Error(m(msg("Could not read the installed version.")));
  if (release.versionCode <= installed) {
    state("current");
    return;
  }
  if (!options.immediate && promptedVersion === release.versionCode) {
    state("idle");
    return;
  }
  promptedVersion = release.versionCode;
  const accepted = await new Promise<boolean>((resolve) =>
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
  if (!accepted) {
    state("idle");
    return;
  }
  state("downloading");
  const path = await native.prepareApkUpdate(
    release.url,
    release.sha256,
    release.versionCode,
    release.size,
  );
  await options.beforeInstall();
  const started = await native.installApkUpdate(path, release.sha256, release.versionCode);
  state("ready");
  if (!started)
    Dialog.alert(
      m(msg("Allow app updates")),
      m(msg("Allow installs from this app, then return and check for updates again.")),
    );
}
