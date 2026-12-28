// @vitest-environment jsdom
import { fireEvent, render } from "@testing-library/react";
import { act } from "react";
import { beforeEach, describe, expect, it } from "vitest";
import { SourceView } from "./SourceView";
import { tabManager } from "./store";
import { createEditorView, parseMarkdown } from "../test/fixtures";

beforeEach(() => {
  tabManager.documents.length = 0;
  tabManager.activeId = null;
});

function setupTab(markdown = "# Title\n") {
  const tab = tabManager.createTab(parseMarkdown(markdown), null);
  const mounted = createEditorView(tab.initialDoc);
  tab.setView(mounted.view);
  return tab;
}

describe("SourceView", () => {
  it("renders nothing outside source mode", () => {
    setupTab();
    const { container } = render(<SourceView />);
    expect(container.querySelector("textarea")).toBeNull();
  });

  it("renders the serialized draft in source mode", () => {
    const tab = setupTab("# Title\n");
    act(() => tab.toggleSourceMode());
    const { container } = render(<SourceView />);

    const textarea = container.querySelector("textarea")!;
    expect(textarea.value).toBe(tab.getSourceDraft());
    expect(textarea.value).toContain("# Title");
  });

  it("writes edits back into the active document's draft", () => {
    const tab = setupTab();
    act(() => tab.toggleSourceMode());
    const { container } = render(<SourceView />);

    fireEvent.change(container.querySelector("textarea")!, { target: { value: "# Rewritten\n" } });
    expect(tab.getSourceDraft()).toBe("# Rewritten\n");
    expect(tab.isDirty()).toBe(true);
  });

  it("restores the document's source selection when it mounts", () => {
    const tab = setupTab("# Title\n\nSecond paragraph\n");
    act(() => tab.toggleSourceMode());
    tab.setSourceSelection(9, 15);
    const { container } = render(<SourceView />);

    const textarea = container.querySelector("textarea")!;
    expect(textarea.selectionStart).toBe(9);
    expect(textarea.selectionEnd).toBe(15);
  });

  it("remembers textarea selection changes in the document", () => {
    const tab = setupTab("# Title\n\nSecond paragraph\n");
    act(() => tab.toggleSourceMode());
    const { container } = render(<SourceView />);
    const textarea = container.querySelector("textarea")!;

    textarea.setSelectionRange(2, 7);
    fireEvent.select(textarea);

    expect(tab.getSourceSelection()).toEqual({ start: 2, end: 7 });
  });
});
