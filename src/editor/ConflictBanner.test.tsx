// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { act } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/plugin-os", async () => (await import("../test/tauri-mocks")).os);
// The banner only has to call it; watch.test.ts covers what it does.
vi.mock("./watch", () => ({ reloadFromDisk: vi.fn(async () => true) }));

import { resetTauriMocks } from "../test/tauri-mocks";
import { ConflictBanner } from "./ConflictBanner";
import { tabManager } from "./store";
import { markdownSerializer } from "./markdown-serializer";
import { createEditorView, parseMarkdown } from "../test/fixtures";
import { reloadFromDisk } from "./watch";

function activeTab(markdown = "# One\n") {
  const doc = parseMarkdown(markdown);
  const tab = tabManager.createTab(doc, "/tmp/note.md");
  const mounted = createEditorView(doc);
  tab.setView(mounted.view);
  return tab;
}

beforeEach(() => {
  resetTauriMocks();
  vi.mocked(reloadFromDisk).mockClear();
  tabManager.documents.length = 0;
  tabManager.activeId = null;
});

describe("ConflictBanner", () => {
  it("renders nothing while the tab is in step with its file", () => {
    activeTab();
    const { container } = render(<ConflictBanner />);
    expect(container).toBeEmptyDOMElement();
  });

  it("shows the message and both actions when the file changed", () => {
    const tab = activeTab();
    act(() => tab.markConflict("changed", "This file changed on disk while you had unsaved edits."));
    render(<ConflictBanner />);

    expect(screen.getByRole("status")).toHaveTextContent("changed on disk");
    expect(screen.getByRole("button", { name: "Reload from Disk" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Keep My Version" })).toBeInTheDocument();
  });

  it("reloads the active tab from Reload from Disk", async () => {
    const user = userEvent.setup();
    const tab = activeTab();
    act(() => tab.markConflict("changed", "changed"));
    render(<ConflictBanner />);

    await user.click(screen.getByRole("button", { name: "Reload from Disk" }));

    expect(reloadFromDisk).toHaveBeenCalledWith(tab);
  });

  it("clears the conflict without touching the buffer on Keep My Version", async () => {
    const user = userEvent.setup();
    const tab = activeTab("# One\n");
    act(() => tab.markConflict("changed", "changed"));
    render(<ConflictBanner />);

    await user.click(screen.getByRole("button", { name: "Keep My Version" }));

    expect(tab.conflict).toBe("none");
    expect(screen.queryByRole("status")).toBeNull();
    expect(markdownSerializer.serialize(tab.view!.state.doc)).toContain("One");
  });

  it("offers no Reload when the file is gone", () => {
    const tab = activeTab();
    act(() => tab.markConflict("removed", "This file was deleted on disk. Saving will recreate it."));
    render(<ConflictBanner />);

    expect(screen.queryByRole("button", { name: "Reload from Disk" })).toBeNull();
    expect(screen.getByRole("button", { name: "Keep My Version" })).toBeInTheDocument();
  });

  it("shows the read error for an unreadable file", () => {
    const tab = activeTab();
    act(() => tab.markConflict("error", "Could not read this file: permission denied"));
    render(<ConflictBanner />);

    expect(screen.getByRole("status")).toHaveTextContent("permission denied");
  });
});
