// @vitest-environment jsdom
import { render } from "@testing-library/react";
import { act } from "react";
import { beforeEach, describe, expect, it } from "vitest";
import { StatusBar } from "./StatusBar";
import { tabManager } from "./store";
import { createEditorView, parseMarkdown } from "../test/fixtures";

beforeEach(() => {
  tabManager.documents.length = 0;
  tabManager.activeId = null;
});

describe("StatusBar", () => {
  it("counts words and characters in the active document", () => {
    const tab = tabManager.createTab(parseMarkdown("hello world\n"), null);
    const mounted = createEditorView(tab.initialDoc);
    tab.setView(mounted.view);

    const { container } = render(<StatusBar />);
    expect(container.textContent).toContain("2 words");
    expect(container.textContent).toContain("11 characters");
    expect(container.textContent).not.toContain("Markdown source");
  });

  it("singularises one word", () => {
    const tab = tabManager.createTab(parseMarkdown("word\n"), null);
    const mounted = createEditorView(tab.initialDoc);
    tab.setView(mounted.view);

    const { container } = render(<StatusBar />);
    expect(container.textContent).toContain("1 word");
  });

  it("shows the source-mode indicator and counts the draft", () => {
    const tab = tabManager.createTab(parseMarkdown("hello world\n"), null);
    const mounted = createEditorView(tab.initialDoc);
    tab.setView(mounted.view);
    act(() => tab.toggleSourceMode());

    const { container } = render(<StatusBar />);
    expect(container.textContent).toContain("Markdown source");
    expect(container.textContent).toContain("2 words");
  });

  it("renders zero counts with no open document", () => {
    const { container } = render(<StatusBar />);
    expect(container.textContent).toContain("0 words");
    expect(container.textContent).toContain("0 characters");
  });
});
