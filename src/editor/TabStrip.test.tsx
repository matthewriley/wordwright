// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { act } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../file-operations", () => ({ newTab: vi.fn(), requestCloseTab: vi.fn() }));

import { newTab, requestCloseTab } from "../file-operations";
import { TabStrip } from "./TabStrip";
import { tabManager } from "./store";
import { createEditorView, parseMarkdown } from "../test/fixtures";

const mockedNewTab = vi.mocked(newTab);
const mockedRequestCloseTab = vi.mocked(requestCloseTab);

beforeEach(() => {
  tabManager.documents.length = 0;
  tabManager.activeId = null;
  mockedNewTab.mockReset();
  mockedRequestCloseTab.mockReset();
});

describe("TabStrip", () => {
  it("renders each tab's title and marks the active one", () => {
    const first = tabManager.createTab(parseMarkdown(""), "/tmp/one.md");
    const second = tabManager.createTab(parseMarkdown(""), "/tmp/two.md");
    const { container } = render(<TabStrip />);

    expect(Array.from(container.querySelectorAll(".tab-name")).map((el) => el.textContent)).toEqual(["one.md", "two.md"]);
    const tabs = container.querySelectorAll(".tab");
    expect(tabs[0]).not.toHaveAttribute("data-tab");
    expect(tabs[1]).toHaveAttribute("data-tab", "true");

    tabManager.switchTab(first.id);
    expect(tabManager.activeId).toBe(first.id);
    expect(second.id).not.toBe(tabManager.activeId);
  });

  it("shows a dirty indicator once the document changes", () => {
    const tab = tabManager.createTab(parseMarkdown("# One\n"), "/tmp/one.md");
    const mounted = createEditorView(tab.initialDoc);
    tab.setView(mounted.view);
    const { container } = render(<TabStrip />);
    expect(container.querySelector(".tab-dirty-dot")).toBeNull();

    act(() => {
      mounted.view.dispatch(mounted.view.state.tr.insertText("x", 1));
      tab.notify();
    });
    expect(container.querySelector(".tab-dirty-dot")).not.toBeNull();
  });

  it("switches tabs when a tab is clicked", async () => {
    const user = userEvent.setup();
    const first = tabManager.createTab(parseMarkdown(""), "/tmp/one.md");
    tabManager.createTab(parseMarkdown(""), "/tmp/two.md");
    const { container } = render(<TabStrip />);

    await user.click(container.querySelectorAll(".tab")[0]);
    expect(tabManager.activeId).toBe(first.id);
  });

  // Clicking a tab leaves DOM focus on its <button>, so the document then
  // receives no keystrokes at all (typing and Ctrl+A both go nowhere).
  it("moves focus into the editor of the tab that was clicked", async () => {
    const user = userEvent.setup();
    const first = tabManager.createTab(parseMarkdown("one\n"), "/tmp/one.md");
    tabManager.createTab(parseMarkdown("two\n"), "/tmp/two.md");
    const firstMounted = createEditorView(first.initialDoc);
    first.setView(firstMounted.view);
    const { container } = render(<TabStrip />);

    await user.click(container.querySelectorAll(".tab")[0]);

    await vi.waitFor(() => expect(document.activeElement).toBe(firstMounted.view.dom));
  });

  it("routes the close affordance through the close flow", async () => {
    const user = userEvent.setup();
    const first = tabManager.createTab(parseMarkdown(""), "/tmp/one.md");
    const { container } = render(<TabStrip />);

    await user.click(container.querySelector(".tab-close")!);
    expect(mockedRequestCloseTab).toHaveBeenCalledWith(first.id);
  });

  it("calls newTab from the plus button", async () => {
    const user = userEvent.setup();
    render(<TabStrip />);
    await user.click(screen.getByTitle("New"));
    expect(mockedNewTab).toHaveBeenCalledTimes(1);
  });
});
