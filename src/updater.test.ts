// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/app", async () => (await import("./test/tauri-mocks")).app);
vi.mock("@tauri-apps/plugin-updater", async () => (await import("./test/tauri-mocks")).updater);
vi.mock("@tauri-apps/plugin-process", async () => (await import("./test/tauri-mocks")).process);

import { app, process, updater, resetTauriMocks } from "./test/tauri-mocks";
import {
  checkForUpdates,
  dismissUpdateDialog,
  downloadAndInstallUpdate,
  getUpdateDialogSnapshot,
  relaunchToApplyUpdate,
  useUpdateDialogSubscribe,
} from "./updater";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function fakeUpdate(version = "1.1.0") {
  return {
    version,
    currentVersion: "1.0.2",
    downloadAndInstall: vi.fn(async (_onEvent?: (event: unknown) => void) => {}),
    close: vi.fn(async () => {}),
  };
}

beforeEach(() => {
  resetTauriMocks();
  dismissUpdateDialog();
});

describe("update flow", () => {
  it("reports up-to-date when there is no update", async () => {
    updater.check.mockResolvedValue(null);
    app.getVersion.mockResolvedValue("1.0.2");

    await checkForUpdates(true);

    expect(getUpdateDialogSnapshot()).toEqual({ kind: "up-to-date", version: "1.0.2" });
  });

  it("offers an available update with both versions", async () => {
    updater.check.mockResolvedValue(fakeUpdate() as never);

    await checkForUpdates(true);

    expect(getUpdateDialogSnapshot()).toEqual({ kind: "available", version: "1.1.0", currentVersion: "1.0.2" });
  });

  it("stays hidden when the silent check finds nothing", async () => {
    updater.check.mockResolvedValue(null);
    await checkForUpdates(false);
    expect(getUpdateDialogSnapshot()).toEqual({ kind: "hidden" });
  });

  it("reports a check failure, but stays silent for the startup check", async () => {
    updater.check.mockRejectedValue(new Error("offline"));
    await checkForUpdates(true);
    expect(getUpdateDialogSnapshot()).toMatchObject({ kind: "error" });

    dismissUpdateDialog();
    updater.check.mockRejectedValue(new Error("offline"));
    await checkForUpdates(false);
    expect(getUpdateDialogSnapshot()).toEqual({ kind: "hidden" });
  });

  it("reports download progress and then readiness", async () => {
    const update = fakeUpdate();
    update.downloadAndInstall.mockImplementation(async (onEvent?: (event: unknown) => void) => {
      onEvent?.({ event: "Started", data: { contentLength: 10 } });
      onEvent?.({ event: "Progress", data: { chunkLength: 5 } });
      onEvent?.({ event: "Progress", data: { chunkLength: 5 } });
    });
    updater.check.mockResolvedValue(update as never);

    await checkForUpdates(true);
    const states: string[] = [];
    const unsubscribe = useUpdateDialogSubscribe(() => states.push(getUpdateDialogSnapshot().kind));
    await downloadAndInstallUpdate();
    unsubscribe();

    expect(states).toContain("downloading");
    expect(getUpdateDialogSnapshot()).toEqual({ kind: "ready", version: "1.1.0" });
  });

  it("reports a download failure and releases the resource", async () => {
    const update = fakeUpdate();
    update.downloadAndInstall.mockRejectedValue(new Error("no network"));
    updater.check.mockResolvedValue(update as never);

    await checkForUpdates(true);
    await downloadAndInstallUpdate();

    expect(getUpdateDialogSnapshot()).toMatchObject({ kind: "error" });
    expect(update.close).toHaveBeenCalledTimes(1);
  });

  it("relaunches on request", async () => {
    await relaunchToApplyUpdate();
    expect(process.relaunch).toHaveBeenCalledTimes(1);
  });

  it("ignores a second check while one is in flight", async () => {
    const gate = deferred<null>();
    updater.check.mockReturnValue(gate.promise as never);

    const first = checkForUpdates(true);
    const second = checkForUpdates(true);
    expect(updater.check).toHaveBeenCalledTimes(1);

    gate.resolve(null);
    await Promise.all([first, second]);
  });

  it("closes a pending update exactly once when dismissed", async () => {
    const update = fakeUpdate();
    updater.check.mockResolvedValue(update as never);
    await checkForUpdates(true);

    dismissUpdateDialog();
    dismissUpdateDialog();

    expect(update.close).toHaveBeenCalledTimes(1);
    expect(getUpdateDialogSnapshot()).toEqual({ kind: "hidden" });
  });
});
