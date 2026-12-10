import type { GithubApkUpdateOptions } from "./github-apk-updates.types";

export function isGithubApkUpdateAvailable(): boolean {
  return false;
}
export async function checkGithubApkUpdate(_options: GithubApkUpdateOptions): Promise<void> {}
