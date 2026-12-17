// @vitest-environment jsdom
import { act, fireEvent, render } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/plugin-os", async () => (await import("../test/tauri-mocks")).os);
vi.mock("@tauri-apps/plugin-opener", async () => (await import("../test/tauri-mocks")).opener);

import { opener, os, resetTauriMocks } from "../test/tauri-mocks";
import { Editor } from "./Editor";
import { tabManager, type Document } from "./store";
import { findHeadingPosition } from "./link-targets";
import { parseMarkdown } from "../test/fixtures";

// P0 (spec 012): the Editor's mount-once lifecycle. Everything below it —
// popovers, table chips — is DOM/layout limited and covered by the VM smoke
// test instead.

function setupTab(markdown = "# Mounted\n"): Document {
  const doc = parseMarkdown(markdown);
  return tabManager.createTab(doc, null);
}

beforeEach(() => {
  resetTauriMocks();
  tabManager.documents.length = 0;
  tabManager.activeId = null;
});

describe("Editor", () => {
  it("attaches an EditorView to its container", () => {
    const tab = setupTab();
    const { container, unmount } = render(<Editor tab={tab} initialDoc={tab.initialDoc} active />);

    expect(tab.view).not.toBeNull();
    expect(container.querySelector(".ProseMirror")).not.toBeNull();
    expect(container.querySelector("#doc")!.textContent).toContain("Mounted");
    unmount();
  });

  it("destroys the view and clears the tab reference on unmount", () => {
    const tab = setupTab();
    const { container, unmount } = render(<Editor tab={tab} initialDoc={tab.initialDoc} active />);
    const view = tab.view!;

    unmount();

    expect(tab.view).toBeNull();
    expect(container.querySelector(".ProseMirror")).toBeNull();
    // A destroyed view no longer has a parent DOM node.
    expect(view.dom.parentNode).toBeNull();
  });

  it("hides, without unmounting, an inactive tab", () => {
    const tab = setupTab();
    const { container, unmount } = render(<Editor tab={tab} initialDoc={tab.initialDoc} active={false} />);

    const mount = container.querySelector<HTMLElement>("#doc")!;
    expect(mount.style.display).toBe("none");
    expect(tab.view).not.toBeNull();
    expect(container.querySelector(".ProseMirror")).not.toBeNull();
    unmount();
  });

  it("opens an external link on the platform's primary modifier and ignores other clicks", () => {
    const tab = setupTab("[example](https://example.com)\n");
    const { container, unmount } = render(<Editor tab={tab} initialDoc={tab.initialDoc} active />);
    const anchor = container.querySelector("a")!;

    fireEvent.click(anchor);
    // Ctrl+click on macOS is a context-menu click, not a follow gesture.
    fireEvent.click(anchor, { ctrlKey: true });
    expect(opener.openUrl).not.toHaveBeenCalled();

    fireEvent.click(anchor, { metaKey: true });
    expect(opener.openUrl).toHaveBeenCalledWith("https://example.com");
    unmount();
  });

  it("accepts Ctrl+click on Windows", () => {
    os.platform.mockReturnValue("windows");
    const tab = setupTab("[example](https://example.com)\n");
    const { container, unmount } = render(<Editor tab={tab} initialDoc={tab.initialDoc} active />);

    fireEvent.click(container.querySelector("a")!, { metaKey: true });
    expect(opener.openUrl).not.toHaveBeenCalled();

    fireEvent.click(container.querySelector("a")!, { ctrlKey: true });
    expect(opener.openUrl).toHaveBeenCalledWith("https://example.com");
    unmount();
  });

  it("does not follow a relative file link", () => {
    const tab = setupTab("[other](notes/other.md)\n");
    const { container, unmount } = render(<Editor tab={tab} initialDoc={tab.initialDoc} active />);

    fireEvent.click(container.querySelector("a")!, { metaKey: true });

    expect(opener.openUrl).not.toHaveBeenCalled();
    unmount();
  });

  it("moves the caret to a heading on Cmd/Ctrl+click of an anchor link", () => {
    const tab = setupTab("[jump](#two)\n\n## Two\n");
    const { container, unmount } = render(<Editor tab={tab} initialDoc={tab.initialDoc} active />);
    const target = findHeadingPosition(tab.view!.state.doc, "two")!;

    fireEvent.click(container.querySelector("a")!, { metaKey: true });

    expect(tab.view!.state.selection.from).toBe(target + 1);
    unmount();
  });

  it("shows a Cmd/Ctrl+click hint only over followable links", () => {
    const tab = setupTab("[example](https://example.com), [jump](#two), [other](notes/other.md), [gone](#nope)\n\n## Two\n");
    const { container, unmount } = render(<Editor tab={tab} initialDoc={tab.initialDoc} active />);
    const [external, anchor, relative, broken] = Array.from(container.querySelectorAll("a"));

    fireEvent.mouseMove(external);
    expect(container.querySelector(".link-hover-hint")?.textContent).toBe("⌘+click to follow link");

    fireEvent.mouseMove(anchor);
    expect(container.querySelector(".link-hover-hint")?.textContent).toBe("⌘+click to follow link");

    fireEvent.mouseMove(relative);
    expect(container.querySelector(".link-hover-hint")).toBeNull();

    // Over the document itself first, so the broken anchor starts from no
    // hint and has to be evaluated rather than skipped as "same position".
    fireEvent.mouseMove(container.querySelector("#doc")!);
    fireEvent.mouseMove(broken);
    expect(container.querySelector(".link-hover-hint")).toBeNull();
    unmount();
  });

  it("hides the editor in source mode and restores it on the way back", () => {
    const tab = setupTab();
    const { container, unmount } = render(<Editor tab={tab} initialDoc={tab.initialDoc} active />);
    const mount = container.querySelector<HTMLElement>("#doc")!;
    expect(mount.style.display).toBe("");

    act(() => tab.toggleSourceMode());
    expect(tab.sourceMode).toBe(true);
    expect(mount.style.display).toBe("none");

    act(() => tab.toggleSourceMode());
    expect(tab.sourceMode).toBe(false);
    expect(mount.style.display).toBe("");
    unmount();
  });
});
