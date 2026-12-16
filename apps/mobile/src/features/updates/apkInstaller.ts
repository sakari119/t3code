import { Schema } from "effect";
import { DISTRIBUTION } from "@t3tools/shared/distribution";
import type { GithubApkUpdateOptions } from "./github-apk-updates.types";

export interface ApkInstaller {
  prepareApkUpdate(url: string, sha256: string, versionCode: number, size: number): Promise<string>;
  installApkUpdate(path: string, sha256: string, versionCode: number): Promise<boolean>;
}

const Release = Schema.Struct({
  applicationId: Schema.Literal(DISTRIBUTION.appId),
  version: Schema.String,
  versionCode: Schema.Number,
  sha256: Schema.String,
  size: Schema.Number,
  url: Schema.String,
});
const decodeRelease = Schema.decodeUnknownOption(Release);
let promptedVersion: number | undefined;

export async function applyApkUpdate(
  metadata: unknown,
  installed: number,
  options: GithubApkUpdateOptions,
  native: ApkInstaller,
  confirm: () => Promise<boolean>,
) {
  const state = options.onStateChange ?? (() => {});
  const decoded = decodeRelease(metadata);
  if (decoded._tag === "None") return "metadata" as const;
  const release = decoded.value;
  if (
    !Number.isSafeInteger(release.versionCode) ||
    release.versionCode < 1 ||
    release.versionCode > 2100000000 ||
    !Number.isSafeInteger(release.size) ||
    release.size < 1 ||
    release.size > 1073741824 ||
    !/^[a-f0-9]{64}$/.test(release.sha256)
  )
    return "metadata" as const;
  let url: URL;
  try {
    url = new URL(release.url);
  } catch {
    return "url" as const;
  }
  if (
    url.origin !== "https://github.com" ||
    !url.pathname.startsWith(`/${DISTRIBUTION.repository}/releases/download/`) ||
    !url.pathname.endsWith(".apk") ||
    url.username ||
    url.password
  )
    return "url" as const;
  if (!Number.isSafeInteger(installed)) return "version" as const;
  if (release.versionCode <= installed) {
    state("current");
    return;
  }
  if (!options.immediate && promptedVersion === release.versionCode) {
    state("idle");
    return;
  }
  promptedVersion = release.versionCode;
  const accepted = await confirm();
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
  return started;
}
