import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
  prepare: vi.fn(),
  install: vi.fn(),
  alert: vi.fn(),
}));
vi.mock("expo", () => ({
  requireOptionalNativeModule: () => ({
    prepareApkUpdate: mocks.prepare,
    installApkUpdate: mocks.install,
  }),
}));
vi.mock("expo-application", () => ({
  applicationId: "com.sakari119.t3custom",
  nativeBuildVersion: "100",
}));
vi.mock("expo-constants", () => ({
  default: { expoConfig: { extra: { githubApkUpdates: true } } },
}));
vi.mock("../../components/ui/Dialog", () => ({ alert: mocks.alert }));
vi.mock("../../i18n/messages", () => ({ m: (message: unknown) => String(message) }));
import { checkGithubApkUpdate } from "./github-apk-updates.android";

const release = {
  applicationId: "com.sakari119.t3custom",
  version: "0.1.15-custom.202612101600",
  versionCode: 101,
  sha256: "a".repeat(64),
  size: 500,
  url: "https://github.com/sakari119/t3code/releases/download/v0.1.15-custom.202612101600/T3-Custom.apk",
};
const beforeInstall = vi.fn(async () => {});
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", mocks.fetch);
  mocks.fetch.mockResolvedValue({ ok: true, json: async () => release });
  mocks.prepare.mockResolvedValue("/cache/update.apk");
  mocks.install.mockResolvedValue(true);
  mocks.alert.mockImplementation((_title, _message, buttons) => buttons?.[1]?.onPress());
});

describe("GitHub APK updates", () => {
  it("saves pending writes before it opens the system installer", async () => {
    const state = vi.fn();
    await checkGithubApkUpdate({ immediate: true, beforeInstall, onStateChange: state });
    expect(mocks.prepare).toHaveBeenCalledWith(release.url, release.sha256, 101, 500);
    expect(beforeInstall.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.install.mock.invocationCallOrder[0]!,
    );
    expect(state.mock.calls.map(([value]) => value)).toEqual(["checking", "downloading", "ready"]);
  });
  it.each([
    { applicationId: "com.t3tools.t3code" },
    { versionCode: 101.5 },
    { versionCode: 2100000001 },
    { sha256: "invalid" },
    { size: 1073741825 },
    { size: -1 },
    { url: "https://github.com/other/repository/releases/download/v1/app.apk" },
    { url: "http://github.com/sakari119/t3code/releases/download/v1/app.apk" },
    { url: "https://github.com.evil.invalid/sakari119/t3code/releases/download/v1/app.apk" },
  ])("rejects invalid release metadata %j before download", async (patch) => {
    mocks.fetch.mockResolvedValue({ ok: true, json: async () => ({ ...release, ...patch }) });
    await expect(checkGithubApkUpdate({ immediate: true, beforeInstall })).rejects.toThrow();
    expect(mocks.prepare).not.toHaveBeenCalled();
    expect(mocks.install).not.toHaveBeenCalled();
  });
  it.each([99, 100])("does not downgrade or reinstall version %s", async (versionCode) => {
    mocks.fetch.mockResolvedValue({ ok: true, json: async () => ({ ...release, versionCode }) });
    const state = vi.fn();
    await checkGithubApkUpdate({ immediate: true, beforeInstall, onStateChange: state });
    expect(state).toHaveBeenLastCalledWith("current");
    expect(mocks.prepare).not.toHaveBeenCalled();
  });
  it("does not download when the user chooses Later", async () => {
    mocks.alert.mockImplementation((_title, _message, buttons) => buttons?.[0]?.onPress());
    await checkGithubApkUpdate({ immediate: true, beforeInstall });
    expect(mocks.prepare).not.toHaveBeenCalled();
  });
  it("does not install when pending writes fail", async () => {
    beforeInstall.mockRejectedValueOnce(new Error("save failed"));
    await expect(checkGithubApkUpdate({ immediate: true, beforeInstall })).rejects.toThrow(
      "save failed",
    );
    expect(mocks.install).not.toHaveBeenCalled();
  });
});
