// @vitest-environment jsdom
import { act, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TextSelection } from "prosemirror-state";

vi.mock("@tauri-apps/plugin-os", async () => (await import("./test/tauri-mocks")).os);
vi.mock("@tauri-apps/plugin-dialog", async () => (await import("./test/tauri-mocks")).dialog);
vi.mock("@tauri-apps/plugin-fs", async () => (await import("./test/tauri-mocks")).fs);
vi.mock("@tauri-apps/api/window", async () => (await import("./test/tauri-mocks")).windowApi);

import { dialog, fs, os, resetTauriMocks } from "./test/tauri-mocks";
import { installKeyboardShortcuts } from "./keyboard-shortcuts";
import { FindBar } from "./editor/FindBar";
import { tabManager } from "./editor/store";
import { createEditorView, parseMarkdown } from "./test/fixtures";

let cleanup: (() => void) | null = null;

function press(init: KeyboardEventInit) {
  const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  act(() => {
    window.dispatchEvent(event);
  });
  return event;
}

function activeTab(markdown = "plain text\n", from = 1, to = 6) {
  const doc = parseMarkdown(markdown);
  const tab = tabManager.createTab(doc, null);
  const mounted = createEditorView(doc);
  tab.setView(mounted.view);
  mounted.view.dispatch(mounted.view.state.tr.setSelection(TextSelection.create(mounted.view.state.doc, from, to)));
  return { tab, view: mounted.view };
}

beforeEach(() => {
  cleanup?.();
  resetTauriMocks();
  os.platform.mockReturnValue("windows");
  tabManager.documents.length = 0;
  tabManager.activeId = null;
  document.body.innerHTML = "";
  cleanup = installKeyboardShortcuts();
});

describe("Windows keyboard fallback", () => {
  it("runs the File menu actions", () => {
    press({ key: "n", code: "KeyN", ctrlKey: true });
    expect(tabManager.documents).toHaveLength(1);

    // Saving needs an editor attached to the tab; give the new tab a view.
    activeTab("text\n");
    press({ key: "s", code: "KeyS", ctrlKey: true });
    expect(dialog.save).toHaveBeenCalled();
  });

  it("runs a formatting fallback action", () => {
    const { view } = activeTab();
    const event = press({ key: "x", code: "KeyX", ctrlKey: true, shiftKey: true });

    expect(event.defaultPrevented).toBe(true);
    expect(view.state.doc.rangeHasMark(1, 6, view.state.schema.marks.strikethrough)).toBe(true);
  });

  it("opens the find bar", () => {
    activeTab();
    render(<FindBar />);
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "f", code: "KeyF", ctrlKey: true, bubbles: true, cancelable: true }));
    });
    expect(screen.getByPlaceholderText("Find")).toBeInTheDocument();
  });

  it("ignores a chord with no primary modifier", () => {
    const event = press({ key: "n", code: "KeyN" });
    expect(tabManager.documents).toHaveLength(0);
    expect(event.defaultPrevented).toBe(false);
  });

  it("treats Ctrl+Alt as AltGr, not a shortcut", () => {
    const { view } = activeTab();
    const event = press({ key: "e", code: "KeyE", ctrlKey: true, altKey: true });

    expect(event.defaultPrevented).toBe(false);
    expect(view.state.doc.rangeHasMark(1, 6, view.state.schema.marks.code)).toBe(false);
  });

  it("leaves unbound keys alone", () => {
    const event = press({ key: "p", code: "KeyP", ctrlKey: true });
    expect(event.defaultPrevented).toBe(false);
  });

  it("does not format while a modal owns focus", () => {
    const { view } = activeTab();
    const dialogElement = document.createElement("dialog");
    dialogElement.setAttribute("open", "");
    document.body.appendChild(dialogElement);

    const event = press({ key: "e", code: "KeyE", ctrlKey: true });

    expect(event.defaultPrevented).toBe(false);
    expect(view.state.doc.rangeHasMark(1, 6, view.state.schema.marks.code)).toBe(false);
  });

  it("does not format while focus is in a text input", () => {
    const { view } = activeTab();
    const input = document.createElement("input");
    document.body.appendChild(input);
    input.focus();

    const event = press({ key: "e", code: "KeyE", ctrlKey: true });

    expect(event.defaultPrevented).toBe(false);
    expect(view.state.doc.rangeHasMark(1, 6, view.state.schema.marks.code)).toBe(false);
  });

  it("does not format in source mode", () => {
    const { tab, view } = activeTab();
    tab.toggleSourceMode();

    const event = press({ key: "e", code: "KeyE", ctrlKey: true });

    expect(event.defaultPrevented).toBe(false);
    expect(view.state.doc.rangeHasMark(1, 6, view.state.schema.marks.code)).toBe(false);
  });

  it("does nothing on macOS", () => {
    cleanup?.();
    os.platform.mockReturnValue("macos");
    cleanup = installKeyboardShortcuts();

    press({ key: "n", code: "KeyN", ctrlKey: true });
    expect(tabManager.documents).toHaveLength(0);
  });

  it("removes its listener when cleaned up", () => {
    cleanup?.();
    press({ key: "n", code: "KeyN", ctrlKey: true });
    expect(tabManager.documents).toHaveLength(0);
  });

  it("writes the saved file through the mocked FS", async () => {
    dialog.save.mockResolvedValue("/tmp/kb.md");
    fs.writeTextFile.mockResolvedValue(undefined);
    activeTab("saved text\n");

    press({ key: "s", code: "KeyS", ctrlKey: true });
    await vi.waitFor(() => expect(fs.writeTextFile).toHaveBeenCalledWith("/tmp/kb.md", expect.any(String)));
  });
});
