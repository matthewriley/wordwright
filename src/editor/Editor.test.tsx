// @vitest-environment jsdom
import { act, render } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { Editor } from "./Editor";
import { tabManager, type Document } from "./store";
import { parseMarkdown } from "../test/fixtures";

// P0 (spec 012): the Editor's mount-once lifecycle. Everything below it —
// popovers, table chips — is DOM/layout limited and covered by the VM smoke
// test instead.

function setupTab(): Document {
  const doc = parseMarkdown("# Mounted\n");
  return tabManager.createTab(doc, null);
}

beforeEach(() => {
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
