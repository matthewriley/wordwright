// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { act } from "react";
import { beforeEach, describe, expect, it } from "vitest";
import { FindBar, openFindBar } from "./FindBar";
import { findReplaceKey } from "./find-replace-plugin";
import { tabManager } from "./store";
import { createEditorView, parseMarkdown } from "../test/fixtures";

beforeEach(() => {
  tabManager.documents.length = 0;
  tabManager.activeId = null;
});

function setupTab(markdown: string) {
  const tab = tabManager.createTab(parseMarkdown(markdown), null);
  const mounted = createEditorView(tab.initialDoc, undefined, () => tab.notify());
  tab.setView(mounted.view);
  return { tab, view: mounted.view };
}

function openFind() {
  act(() => openFindBar());
}

function typeQuery(text: string) {
  fireEvent.change(screen.getByPlaceholderText("Find"), { target: { value: text } });
}

describe("FindBar", () => {
  it("typing updates the query and the match count", () => {
    setupTab("one two one\n");
    render(<FindBar />);
    openFind();
    typeQuery("one");

    expect(screen.getByText("1 of 2")).toBeInTheDocument();
    expect(tabManager.activeDocument()!.view!.state.doc).toBeDefined();
  });

  it("reports no results for a query with no matches", () => {
    setupTab("one two\n");
    render(<FindBar />);
    openFind();
    typeQuery("zzz");
    expect(screen.getByText("No results")).toBeInTheDocument();
  });

  it("cycles next and previous, wrapping at the ends", () => {
    setupTab("one two one\n");
    render(<FindBar />);
    openFind();
    typeQuery("one");
    expect(screen.getByText("1 of 2")).toBeInTheDocument();

    fireEvent.click(screen.getByTitle("Next match"));
    expect(screen.getByText("2 of 2")).toBeInTheDocument();

    fireEvent.click(screen.getByTitle("Next match"));
    expect(screen.getByText("1 of 2")).toBeInTheDocument();

    fireEvent.click(screen.getByTitle("Previous match"));
    expect(screen.getByText("2 of 2")).toBeInTheDocument();
  });

  it("wraps to the only match when there is exactly one", () => {
    setupTab("only one here\n");
    render(<FindBar />);
    openFind();
    typeQuery("one");
    expect(screen.getByText("1 of 1")).toBeInTheDocument();

    fireEvent.click(screen.getByTitle("Next match"));
    expect(screen.getByText("1 of 1")).toBeInTheDocument();
  });

  it("re-scans when the case toggle changes", () => {
    setupTab("One one ONE\n");
    render(<FindBar />);
    openFind();
    typeQuery("one");
    expect(screen.getByText("1 of 3")).toBeInTheDocument();

    fireEvent.click(screen.getByTitle("Match case"));
    expect(screen.getByText("1 of 1")).toBeInTheDocument();
  });

  it("closes and clears the query on Escape", () => {
    const { view } = setupTab("one two one\n");
    render(<FindBar />);
    openFind();
    typeQuery("one");
    expect(findReplaceKey.getState(view.state)!.matches).toHaveLength(2);

    fireEvent.keyDown(screen.getByPlaceholderText("Find"), { key: "Escape" });

    expect(screen.queryByPlaceholderText("Find")).toBeNull();
    expect(findReplaceKey.getState(view.state)!.matches).toHaveLength(0);
  });

  it("replaces the current match", () => {
    const { view } = setupTab("one two one\n");
    render(<FindBar />);
    openFind();
    typeQuery("one");
    fireEvent.change(screen.getByPlaceholderText("Replace"), { target: { value: "X" } });

    fireEvent.click(screen.getByText("Replace"));
    expect(view.state.doc.textContent).toBe("X two one");
  });

  it("replaces every match", () => {
    const { view } = setupTab("one two one\n");
    render(<FindBar />);
    openFind();
    typeQuery("one");
    fireEvent.change(screen.getByPlaceholderText("Replace"), { target: { value: "X" } });

    fireEvent.click(screen.getByText("Replace All"));
    expect(view.state.doc.textContent).toBe("X two X");
  });
});
