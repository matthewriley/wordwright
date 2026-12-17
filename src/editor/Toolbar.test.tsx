// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { act } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TextSelection } from "prosemirror-state";

vi.mock("@tauri-apps/plugin-os", async () => (await import("../test/tauri-mocks")).os);
vi.mock("@tauri-apps/plugin-dialog", async () => (await import("../test/tauri-mocks")).dialog);
vi.mock("@tauri-apps/plugin-fs", async () => (await import("../test/tauri-mocks")).fs);
vi.mock("@tauri-apps/api/window", async () => (await import("../test/tauri-mocks")).windowApi);

import { resetTauriMocks } from "../test/tauri-mocks";
import { Toolbar } from "./Toolbar";
import { tabManager, type Document } from "./store";
import { createEditorView, parseMarkdown } from "../test/fixtures";

function activeTab(markdown: string, selection?: { from: number; to: number }): Document {
  const doc = parseMarkdown(markdown);
  const tab = tabManager.createTab(doc, null);
  const mounted = createEditorView(doc);
  tab.setView(mounted.view);
  if (selection) {
    mounted.view.dispatch(mounted.view.state.tr.setSelection(TextSelection.create(mounted.view.state.doc, selection.from, selection.to)));
  } else {
    mounted.view.dispatch(mounted.view.state.tr.setSelection(TextSelection.create(mounted.view.state.doc, 2)));
  }
  return tab;
}

/** Selection over the first occurrence of `text`, so tests need no positions. */
function selectText(markdown: string, text: string): { from: number; to: number } {
  let from = -1;
  parseMarkdown(markdown).descendants((node, pos) => {
    if (from < 0 && node.isText && node.text!.includes(text)) from = pos + node.text!.indexOf(text);
  });
  return { from, to: from + text.length };
}

beforeEach(() => {
  resetTauriMocks();
  tabManager.documents.length = 0;
  tabManager.activeId = null;
});

describe("Toolbar", () => {
  it("shows the pressed state for a mark at the selection", () => {
    activeTab("Some **bold** text\n", { from: 7, to: 11 });
    render(<Toolbar />);
    expect(screen.getByTitle("Bold (⌘B)")).toHaveAttribute("data-on", "true");
    expect(screen.getByTitle("Italic (⌘I)")).not.toHaveAttribute("data-on");
  });

  it("shows the pressed state for lists, blockquote, headings and code", () => {
    activeTab("- [x] task\n");
    const { unmount } = render(<Toolbar />);
    expect(screen.getByTitle("Task List (⇧⌘9)")).toHaveAttribute("data-on", "true");
    unmount();

    act(() => {
      tabManager.documents.length = 0;
      tabManager.activeId = null;
    });
    activeTab("> quoted\n");
    const blockquote = render(<Toolbar />);
    expect(screen.getByTitle("Blockquote (⇧⌘.)")).toHaveAttribute("data-on", "true");
    blockquote.unmount();

    tabManager.documents.length = 0;
    tabManager.activeId = null;
    activeTab("# Heading\n");
    const heading = render(<Toolbar />);
    expect(screen.getByRole("combobox")).toHaveValue("h1");
    heading.unmount();

    tabManager.documents.length = 0;
    tabManager.activeId = null;
    activeTab("```\ncode\n```\n");
    // The code-block button is pressed only inside the fence.
    const code = render(<Toolbar />);
    expect(screen.getByTitle("Code Block (⇧⌘E)")).toHaveAttribute("data-on", "true");
    code.unmount();
  });

  it("dispatches the command when a button is clicked", async () => {
    const user = userEvent.setup();
    const tab = activeTab("plain text\n", { from: 1, to: 6 });
    render(<Toolbar />);

    await user.click(screen.getByTitle("Bold (⌘B)"));

    const marks = tab.view!.state.doc.rangeHasMark(1, 6, tab.view!.state.schema.marks.strong);
    expect(marks).toBe(true);
  });

  it("wraps the paragraph in a bullet list", async () => {
    const user = userEvent.setup();
    const tab = activeTab("plain text\n");
    render(<Toolbar />);

    await user.click(screen.getByTitle("Bullet List (⇧⌘8)"));

    expect(tab.view!.state.doc.firstChild!.type.name).toBe("bullet_list");
  });

  // Spec 014: the indent pair sits immediately after the three list toggles,
  // and each button runs the same command as its key binding.
  it("places the indent pair right after the list toggles", () => {
    activeTab("plain\n");
    render(<Toolbar />);

    const increase = screen.getByTitle("Increase Indent (Tab)");
    const decrease = screen.getByTitle("Decrease Indent (Shift+Tab)");
    expect(increase.previousElementSibling).toBe(screen.getByTitle("Task List (⇧⌘9)"));
    expect(decrease.previousElementSibling).toBe(increase);
  });

  it("indents the selected items from the toolbar button", async () => {
    const user = userEvent.setup();
    const markdown = "- one\n- two\n";
    const tab = activeTab(markdown, selectText(markdown, "two"));
    render(<Toolbar />);

    await user.click(screen.getByTitle("Increase Indent (Tab)"));

    // Same shape the Tab key produces (commands.test.ts pins the markdown):
    // one outer item, with the sunk item nested inside it.
    const list = tab.view!.state.doc.firstChild!;
    expect(list.type.name).toBe("bullet_list");
    expect(list.childCount).toBe(1);
    expect(list.firstChild!.lastChild!.type.name).toBe("bullet_list");
  });

  it("lifts a nested item from the toolbar button", async () => {
    const user = userEvent.setup();
    const markdown = "- one\n  - a\n  - b\n";
    const tab = activeTab(markdown, selectText(markdown, "b"));
    render(<Toolbar />);

    await user.click(screen.getByTitle("Decrease Indent (Shift+Tab)"));

    expect(tab.view!.state.doc.firstChild!.childCount).toBe(2);
    expect(tab.view!.state.doc.firstChild!.child(1).textContent).toBe("b");
  });

  it("names each action's shortcut in its tooltip", () => {
    activeTab("plain\n");
    render(<Toolbar />);
    expect(screen.getByTitle("Strikethrough (⇧⌘X)")).toBeInTheDocument();
    expect(screen.getByTitle("Inline Code (⌘E)")).toBeInTheDocument();
    expect(screen.getByTitle("Link… (⌘K)")).toBeInTheDocument();
  });

  it("disables formatting buttons in source mode", () => {
    const tab = activeTab("plain\n");
    act(() => tab.toggleSourceMode());
    render(<Toolbar />);
    expect(screen.getByTitle("Bold (⌘B)")).toBeDisabled();
    expect(screen.getByTitle("Bullet List (⇧⌘8)")).toBeDisabled();
    expect(screen.getByTitle("Increase Indent (Tab)")).toBeDisabled();
    expect(screen.getByTitle("Decrease Indent (Shift+Tab)")).toBeDisabled();
  });

  it("renders an svg for every icon it uses", () => {
    activeTab("plain\n");
    const { container } = render(<Toolbar />);
    const iconButtons = container.querySelectorAll(".toolbar-button svg");
    expect(iconButtons.length).toBeGreaterThan(10);
  });
});
