// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/app", async () => (await import("../test/tauri-mocks")).app);
vi.mock("@tauri-apps/plugin-updater", async () => (await import("../test/tauri-mocks")).updater);
vi.mock("@tauri-apps/plugin-process", async () => (await import("../test/tauri-mocks")).process);
vi.mock("@tauri-apps/plugin-os", async () => (await import("../test/tauri-mocks")).os);

import { app, updater, resetTauriMocks } from "../test/tauri-mocks";
import { UpdateDialog } from "./UpdateDialog";
import { checkForUpdates, dismissUpdateDialog, getUpdateDialogSnapshot } from "../updater";

function fakeUpdate(version = "1.1.0") {
  return {
    version,
    currentVersion: "1.0.2",
    downloadAndInstall: vi.fn(async () => {}),
    close: vi.fn(async () => {}),
  };
}

beforeEach(() => {
  resetTauriMocks();
  dismissUpdateDialog();
});

describe("UpdateDialog", () => {
  it("renders nothing while hidden", () => {
    render(<UpdateDialog />);
    expect(screen.queryByText("Update Available")).toBeNull();
  });

  it("shows the available version and both choices", async () => {
    updater.check.mockResolvedValue(fakeUpdate() as never);
    await checkForUpdates(true);
    render(<UpdateDialog />);

    expect(screen.getByText("Update Available")).toBeInTheDocument();
    expect(screen.getByText(/1\.1\.0 is available — you have 1\.0\.2/)).toBeInTheDocument();
    expect(screen.getByText("Download and Install")).toBeInTheDocument();
    expect(screen.getByText("Later")).toBeInTheDocument();
  });

  it("dismisses from the available state without installing", async () => {
    const user = userEvent.setup();
    const update = fakeUpdate();
    updater.check.mockResolvedValue(update as never);
    await checkForUpdates(true);
    render(<UpdateDialog />);

    await user.click(screen.getByText("Later"));

    expect(getUpdateDialogSnapshot()).toEqual({ kind: "hidden" });
    expect(update.downloadAndInstall).not.toHaveBeenCalled();
    expect(update.close).toHaveBeenCalledTimes(1);
  });

  it("offers a restart on macOS once the update is ready", async () => {
    const update = fakeUpdate();
    updater.check.mockResolvedValue(update as never);
    await checkForUpdates(true);
    const { rerender } = render(<UpdateDialog />);

    await updateReady(update);
    rerender(<UpdateDialog />);

    expect(screen.getByText("Update Ready")).toBeInTheDocument();
    expect(screen.getByText("Restart Now")).toBeInTheDocument();
  });

  it("shows the failure message with a Done button", async () => {
    updater.check.mockRejectedValue(new Error("offline"));
    await checkForUpdates(true);
    render(<UpdateDialog />);

    expect(screen.getByText("Update Failed")).toBeInTheDocument();
    expect(screen.getByText(/Couldn’t check for updates/)).toBeInTheDocument();
    expect(screen.getByText("Done")).toBeInTheDocument();
  });

  it("shows the version when already up to date", async () => {
    updater.check.mockResolvedValue(null);
    app.getVersion.mockResolvedValue("1.0.2");
    await checkForUpdates(true);
    render(<UpdateDialog />);

    expect(screen.getByText("Up to Date")).toBeInTheDocument();
    expect(screen.getByText(/1\.0\.2 is up to date/)).toBeInTheDocument();
  });
});

async function updateReady(update: ReturnType<typeof fakeUpdate>) {
  const { downloadAndInstallUpdate } = await import("../updater");
  await downloadAndInstallUpdate();
  expect(update.downloadAndInstall).toHaveBeenCalledTimes(1);
}
