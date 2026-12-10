import type { AppUpdateCheckState } from "./app-updates";

export interface GithubApkUpdateOptions {
  readonly immediate: boolean;
  readonly beforeInstall: () => Promise<void>;
  readonly onStateChange?: (state: AppUpdateCheckState) => void;
}
