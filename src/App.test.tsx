// @vitest-environment jsdom
import { act, render, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/menu", async () => (await import("./test/tauri-mocks")).menuApi);
vi.mock("@tauri-apps/api/window", async () => (await import("./test/tauri-mocks")).windowApi);
vi.mock("@tauri-apps/api/app", async () => (await import("./test/tauri-mocks")).app);
vi.mock("@tauri-apps/api/core", async () => (await import("./test/tauri-mocks")).core);
vi.mock("@tauri-apps/api/event", async () => (await import("./test/tauri-mocks")).event);
vi.mock("@tauri-apps/plugin-os", async () => (await import("./test/tauri-mocks")).os);
vi.mock("@tauri-apps/plugin-dialog", async () => (await import("./test/tauri-mocks")).dialog);
vi.mock("@tauri-apps/plugin-fs", async () => (await import("./test/tauri-mocks")).fs);
vi.mock("@tauri-apps/plugin-updater", async () => (await import("./test/tauri-mocks")).updater);
vi.mock("@tauri-apps/plugin-process", async () => (await import("./test/tauri-mocks")).process);

import { core, fs, updater, resetTauriMocks } from "./test/tauri-mocks";
import App from "./App";
import { tabManager } from "./editor/store";
import { parseMarkdown } from "./test/fixtures";
import { dismissUpdateDialog } from "./updater";

beforeEach(() => {
  resetTauriMocks();
  dismissUpdateDialog();
  tabManager.documents.length = 0;
  tabManager.activeId = null;
});

describe("App", () => {
  it("renders under mocked Tauri and seeds one untitled tab", async () => {
    render(<App />);

    await waitFor(() => expect(tabManager.documents).toHaveLength(1));
    expect(tabManager.documents[0].filePath).toBeNull();
    expect(tabManager.documents[0].title).toBe("untitled-1.md");
  });

  it("drains a pending OS-opened file once instead of seeding a blank tab", async () => {
    core.invoke.mockResolvedValue(["/tmp/launched.md"]);
    fs.readTextFile.mockResolvedValue("# Launched\n");

    render(<App />);

    await waitFor(() => expect(tabManager.documents).toHaveLength(1));
    expect(tabManager.documents[0].filePath).toBe("/tmp/launched.md");
    expect(core.invoke).toHaveBeenCalledTimes(1);
    expect(core.invoke).toHaveBeenCalledWith("take_pending_files");
  });

  it("restores each tab's scroll position after switching", async () => {
    const { container } = render(<App />);
    await waitFor(() => expect(tabManager.documents).toHaveLength(1));
    const first = tabManager.documents[0];
    let second!: ReturnType<typeof tabManager.createTab>;
    act(() => {
      second = tabManager.createTab(parseMarkdown("# Second\n"), null);
    });
    const scroller = container.querySelector<HTMLElement>(".app-scroll")!;

    // One tab scrolled halfway, the other to the bottom.
    act(() => tabManager.switchTab(first.id));
    scroller.scrollTop = 500;
    act(() => tabManager.switchTab(second.id));
    scroller.scrollTop = 2000;

    act(() => tabManager.switchTab(first.id));
    expect(scroller.scrollTop).toBe(500);
    expect(second.scrollTop).toBe(2000);

    act(() => tabManager.switchTab(second.id));
    expect(scroller.scrollTop).toBe(2000);
    expect(first.scrollTop).toBe(500);
  });

  it("restores scroll position when toggling between source and rich views", async () => {
    const { container } = render(<App />);
    await waitFor(() => expect(tabManager.documents).toHaveLength(1));
    await waitFor(() => expect(tabManager.documents[0].view).not.toBeNull());
    const tab = tabManager.documents[0];
    const scroller = container.querySelector<HTMLElement>(".app-scroll")!;

    scroller.scrollTop = 2000;
    act(() => tab.toggleSourceMode());
    expect(scroller.scrollTop).toBe(2000);

    scroller.scrollTop = 700;
    act(() => tab.toggleSourceMode());
    expect(scroller.scrollTop).toBe(700);
  });

  it("does not start a second update check on re-render", async () => {
    const { rerender } = render(<App />);
    await waitFor(() => expect(updater.check).toHaveBeenCalledTimes(1));

    rerender(<App />);

    expect(updater.check).toHaveBeenCalledTimes(1);
  });
});
