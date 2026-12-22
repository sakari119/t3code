import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { applyApkUpdate } from "./apkInstaller";

const installer = {
  prepareApkUpdate: vi.fn(async () => "/cache/update.apk"),
  installApkUpdate: vi.fn(async () => true),
};
const confirm = vi.fn(async () => true);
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
});
const check = (metadata: unknown = release, onStateChange = vi.fn()) =>
  applyApkUpdate(
    metadata,
    100,
    { immediate: true, beforeInstall, onStateChange },
    installer,
    confirm,
  );
describe("GitHub APK updates", () => {
  it("saves pending writes before it opens the system installer", async () => {
    const state = vi.fn();
    await check(release, state);
    expect(installer.prepareApkUpdate).toHaveBeenCalledWith(release.url, release.sha256, 101, 500);
    expect(beforeInstall.mock.invocationCallOrder[0]).toBeLessThan(
      installer.installApkUpdate.mock.invocationCallOrder[0]!,
    );
    expect(state.mock.calls.map(([value]) => value)).toEqual(["available", "downloading", "ready"]);
  });
  it.each([
    { applicationId: "com.t3tools.t3code" },
    { versionCode: 101.5 },
    { versionCode: 2100000001 },
    { sha256: "invalid" },
    { size: 1073741825 },
    { size: -1 },
    { url: "invalid" },
    { url: "https://github.com/other/repository/releases/download/v1/app.apk" },
    { url: "http://github.com/sakari119/t3code/releases/download/v1/app.apk" },
    { url: "https://github.com.evil.invalid/sakari119/t3code/releases/download/v1/app.apk" },
  ])("rejects invalid release metadata %j before download", async (patch) => {
    expect(await check({ ...release, ...patch })).toMatch(/^(metadata|url)$/);
    expect(installer.prepareApkUpdate).not.toHaveBeenCalled();
    expect(installer.installApkUpdate).not.toHaveBeenCalled();
  });
  it.each([99, 100])("does not downgrade or reinstall version %s", async (versionCode) => {
    const state = vi.fn();
    await check({ ...release, versionCode }, state);
    expect(state).toHaveBeenLastCalledWith("current");
    expect(installer.prepareApkUpdate).not.toHaveBeenCalled();
  });
  it("announces background updates without a dialog or download", async () => {
    const onStateChange = vi.fn();
    await applyApkUpdate(
      release,
      100,
      { immediate: false, beforeInstall, onStateChange },
      installer,
      confirm,
    );
    expect(onStateChange).toHaveBeenLastCalledWith("available");
    expect(confirm).not.toHaveBeenCalled();
    expect(installer.prepareApkUpdate).not.toHaveBeenCalled();
  });
  it("does not download when the user chooses Later", async () => {
    confirm.mockResolvedValueOnce(false);
    const state = vi.fn();
    await check(release, state);
    expect(state).toHaveBeenLastCalledWith("available");
    expect(installer.prepareApkUpdate).not.toHaveBeenCalled();
  });
  it("does not install when pending writes fail", async () => {
    beforeInstall.mockRejectedValueOnce(new Error("save failed"));
    await expect(check()).rejects.toThrow("save failed");
    expect(installer.installApkUpdate).not.toHaveBeenCalled();
  });
});
