// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { TextSelection } from "prosemirror-state";
import { closeLinkModal, LinkModal, openLinkModal } from "./LinkModal";
import { schema } from "./schema";
import { tabManager } from "./store";
import { createEditorView, parseMarkdown } from "../test/fixtures";

beforeEach(() => {
  closeLinkModal();
  tabManager.documents.length = 0;
  tabManager.activeId = null;
});

function setupTab(markdown = "hello world\n") {
  const doc = parseMarkdown(markdown);
  const tab = tabManager.createTab(doc, null);
  const mounted = createEditorView(doc);
  tab.setView(mounted.view);
  mounted.view.dispatch(mounted.view.state.tr.setSelection(TextSelection.create(mounted.view.state.doc, 1)));
  return { tab, view: mounted.view };
}

function openModal() {
  openLinkModal();
  render(<LinkModal />);
}

function form() {
  return screen.getByText("Insert").closest("form")!;
}

function dialogIsOpen(): boolean {
  return document.querySelector("dialog")?.hasAttribute("open") ?? false;
}

function linkAt(view: ReturnType<typeof setupTab>["view"], pos: number) {
  return schema.marks.link.isInSet(view.state.doc.resolve(pos).marks());
}

describe("LinkModal", () => {
  it("inserts a link for the typed URL", async () => {
    const user = userEvent.setup();
    const { view } = setupTab();
    openModal();

    const url = screen.getByLabelText("URL");
    await user.clear(url);
    await user.type(url, "https://example.com");
    await user.click(screen.getByText("Insert"));

    expect(linkAt(view, 2)?.attrs.href).toBe("https://example.com");
    expect(view.state.doc.textContent).toContain("https://example.com");
    expect(dialogIsOpen()).toBe(false);
  });

  it("keeps the URL as typed when no scheme is given (current behaviour)", () => {
    const { view } = setupTab();
    openModal();

    // Submitted directly: the <input type="url"> would reject a scheme-less
    // value before handleSubmit ran, and no normalization is implemented.
    fireEvent.change(screen.getByLabelText("URL"), { target: { value: "example.com" } });
    fireEvent.submit(form());

    expect(linkAt(view, 2)?.attrs.href).toBe("example.com");
  });

  it("adds a title when one is supplied", async () => {
    const user = userEvent.setup();
    const { view } = setupTab();
    openModal();

    const url = screen.getByLabelText("URL");
    await user.clear(url);
    await user.type(url, "https://example.com");
    await user.type(screen.getByLabelText("Title (optional)"), "Example");
    await user.click(screen.getByText("Insert"));

    expect(linkAt(view, 2)?.attrs.title).toBe("Example");
  });

  it("does nothing for an empty URL", () => {
    const { view } = setupTab();
    const before = view.state.doc;
    openModal();

    fireEvent.change(screen.getByLabelText("URL"), { target: { value: "" } });
    fireEvent.submit(form());

    expect(view.state.doc.eq(before)).toBe(true);
    expect(dialogIsOpen()).toBe(false);
  });

  it("cancels without a transaction", async () => {
    const user = userEvent.setup();
    const { view } = setupTab();
    const before = view.state;
    openModal();

    await user.click(screen.getByText("Cancel"));

    expect(view.state).toBe(before);
    expect(dialogIsOpen()).toBe(false);
  });

  it("does not open in source mode", () => {
    const { tab } = setupTab();
    tab.toggleSourceMode();
    openLinkModal();
    render(<LinkModal />);
    expect(dialogIsOpen()).toBe(false);
  });

  it("closes on Escape", () => {
    setupTab();
    openModal();
    fireEvent(screen.getByText("Insert link").closest("dialog")!, new Event("cancel"));
    expect(dialogIsOpen()).toBe(false);
  });
});
