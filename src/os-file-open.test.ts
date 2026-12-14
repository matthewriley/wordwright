// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./file-operations", () => ({ openFileByPath: vi.fn() }));
vi.mock("@tauri-apps/api/core", async () => (await import("./test/tauri-mocks")).core);
vi.mock("@tauri-apps/api/event", async () => (await import("./test/tauri-mocks")).event);

import { core, event, resetTauriMocks } from "./test/tauri-mocks";
import { openFileByPath } from "./file-operations";
import { checkLaunchFiles, installOsFileOpenListener } from "./os-file-open";

const openByPath = vi.mocked(openFileByPath);

beforeEach(() => {
  resetTauriMocks();
  openByPath.mockReset();
});

describe("checkLaunchFiles", () => {
  it("drains the pending queue and opens each path in order", async () => {
    core.invoke.mockResolvedValue(["/tmp/a.md", "/tmp/b.md"]);

    await expect(checkLaunchFiles()).resolves.toBe(true);

    expect(core.invoke).toHaveBeenCalledWith("take_pending_files");
    expect(openByPath.mock.calls.map(([path]) => path)).toEqual(["/tmp/a.md", "/tmp/b.md"]);
  });

  it("returns false when nothing is queued", async () => {
    core.invoke.mockResolvedValue([]);
    await expect(checkLaunchFiles()).resolves.toBe(false);
    expect(openByPath).not.toHaveBeenCalled();
  });

  it("opens a repeated path once per queue entry (no dedup today)", async () => {
    core.invoke.mockResolvedValue(["/tmp/same.md", "/tmp/same.md"]);
    await checkLaunchFiles();
    expect(openByPath).toHaveBeenCalledTimes(2);
  });
});

describe("installOsFileOpenListener", () => {
  it("opens files delivered after startup and unlistens on cleanup", async () => {
    let handler: ((event: { payload: string }) => void) | undefined;
    const unlisten = vi.fn();
    event.listen.mockImplementation(async (_name: string, callback: unknown) => {
      handler = callback as (event: { payload: string }) => void;
      return unlisten;
    });

    const cleanup = installOsFileOpenListener();
    expect(event.listen).toHaveBeenCalledWith("open-file", expect.any(Function));

    handler!({ payload: "/tmp/later.md" });
    expect(openByPath).toHaveBeenCalledWith("/tmp/later.md");

    cleanup();
    await Promise.resolve();
    expect(unlisten).toHaveBeenCalledTimes(1);
  });
});
