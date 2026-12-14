// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { undo } from "prosemirror-history";
import { TabManager } from "./store";
import { markdownSerializer } from "./markdown-serializer";
import { createEditorView, parseMarkdown, MARKDOWN_SAMPLES } from "../test/fixtures";

// P0 (spec 012): the tab/document state machine that every other surface
// reads from. These tests use the class directly rather than the app
// singleton, so numbering and notification counters start clean per test.

function newManager() {
  return new TabManager();
}

function tabWithView(manager: TabManager, markdown: string) {
  const doc = parseMarkdown(markdown);
  const tab = manager.createTab(doc, null);
  const mounted = createEditorView(doc);
  tab.setView(mounted.view);
  return { tab, mounted };
}

describe("TabManager tabs", () => {
  it("numbers untitled tabs in order and never reuses a number", () => {
    const manager = newManager();
    const doc = parseMarkdown("");

    const first = manager.createTab(doc, null);
    const second = manager.createTab(doc, null);
    expect(first.title).toBe("untitled-1.md");
    expect(second.title).toBe("untitled-2.md");

    manager.closeTab(first.id);
    const third = manager.createTab(doc, null);
    expect(third.title).toBe("untitled-3.md");
  });

  it("titles a file-backed tab with its basename", () => {
    const manager = newManager();
    const tab = manager.createTab(parseMarkdown(""), "/tmp/notes/plan.md");
    expect(tab.title).toBe("plan.md");
    expect(tab.untitledName).toBeNull();
  });

  it("makes a new tab active", () => {
    const manager = newManager();
    const doc = parseMarkdown("");
    const first = manager.createTab(doc, null);
    expect(manager.activeId).toBe(first.id);

    const second = manager.createTab(doc, null);
    expect(manager.activeId).toBe(second.id);
  });

  it("ignores a switch to the active tab or an unknown id", () => {
    const manager = newManager();
    const doc = parseMarkdown("");
    const first = manager.createTab(doc, null);
    const second = manager.createTab(doc, null);

    let notifications = 0;
    manager.subscribeTabs(() => notifications++);

    manager.switchTab(second.id);
    manager.switchTab("does-not-exist");
    expect(notifications).toBe(0);
    expect(manager.activeId).toBe(second.id);

    manager.switchTab(first.id);
    expect(notifications).toBe(1);
    expect(manager.activeId).toBe(first.id);
  });

  it("selects the next tab when the active middle tab closes", () => {
    const manager = newManager();
    const doc = parseMarkdown("");
    const a = manager.createTab(doc, null);
    const b = manager.createTab(doc, null);
    const c = manager.createTab(doc, null);
    manager.switchTab(b.id);

    manager.closeTab(b.id);
    expect(manager.activeId).toBe(c.id);
    expect(a.id).not.toBe(manager.activeId);
  });

  it("selects the previous tab when the active last tab closes", () => {
    const manager = newManager();
    const doc = parseMarkdown("");
    const a = manager.createTab(doc, null);
    const b = manager.createTab(doc, null);
    manager.switchTab(b.id);

    manager.closeTab(b.id);
    expect(manager.activeId).toBe(a.id);
  });

  it("leaves no active tab after closing the only tab", () => {
    const manager = newManager();
    const tab = manager.createTab(parseMarkdown(""), null);
    manager.closeTab(tab.id);
    expect(manager.activeId).toBeNull();
    expect(manager.documents).toHaveLength(0);
  });
});

describe("Document dirty tracking", () => {
  it("is clean on open, dirty after an edit, clean again after undoing past the save point", () => {
    const manager = newManager();
    const { tab, mounted } = tabWithView(manager, MARKDOWN_SAMPLES.basic);

    expect(tab.isDirty()).toBe(false);

    mounted.view.dispatch(mounted.view.state.tr.insertText("x", 1));
    expect(tab.isDirty()).toBe(true);

    // Undoing back to the saved document is clean — structural equality,
    // not a "has changed since load" flag.
    undo(mounted.view.state, mounted.view.dispatch, mounted.view);
    expect(tab.isDirty()).toBe(false);
  });

  it("markSaved resets the dirty baseline", () => {
    const manager = newManager();
    const { tab, mounted } = tabWithView(manager, MARKDOWN_SAMPLES.basic);

    mounted.view.dispatch(mounted.view.state.tr.insertText("x", 1));
    expect(tab.isDirty()).toBe(true);

    tab.markSaved("/tmp/saved.md", mounted.view.state.doc);
    expect(tab.isDirty()).toBe(false);
    expect(tab.filePath).toBe("/tmp/saved.md");

    mounted.view.dispatch(mounted.view.state.tr.insertText("y", 1));
    expect(tab.isDirty()).toBe(true);
  });

  it("is clean with no view at all", () => {
    const manager = newManager();
    const tab = manager.createTab(parseMarkdown(""), null);
    expect(tab.isDirty()).toBe(false);
  });
});

describe("Document source mode", () => {
  it("serializes the document on entry", () => {
    const manager = newManager();
    const { tab, mounted } = tabWithView(manager, MARKDOWN_SAMPLES.basic);

    tab.toggleSourceMode();
    expect(tab.sourceMode).toBe(true);
    expect(tab.getSourceDraft()).toBe(markdownSerializer.serialize(mounted.view.state.doc));
  });

  it("goes dirty when the draft diverges and commits through a transaction", () => {
    const manager = newManager();
    const { tab, mounted } = tabWithView(manager, MARKDOWN_SAMPLES.basic);
    const originalDoc = mounted.view.state.doc;

    tab.toggleSourceMode();
    tab.setSourceDraft(`${tab.getSourceDraft()}\n\nNew paragraph.\n`);
    expect(tab.isDirty()).toBe(true);

    tab.toggleSourceMode();
    expect(tab.sourceMode).toBe(false);
    expect(mounted.view.state.doc.textContent).toContain("New paragraph.");

    // The draft was parsed back via a transaction, so the history plugin
    // saw it and undo returns to the pre-commit document.
    undo(mounted.view.state, mounted.view.dispatch, mounted.view);
    expect(mounted.view.state.doc.eq(originalDoc)).toBe(true);
  });

  it("flushSourceDraft commits before a save or close reads the doc", () => {
    const manager = newManager();
    const { tab, mounted } = tabWithView(manager, MARKDOWN_SAMPLES.basic);

    tab.toggleSourceMode();
    tab.setSourceDraft("# Replaced\n");
    tab.flushSourceDraft();

    expect(mounted.view.state.doc.textContent).toContain("Replaced");
    expect(tab.isDirty()).toBe(true);
  });

  it("keeps a draft across a tab switch and back", () => {
    const manager = newManager();
    const first = tabWithView(manager, MARKDOWN_SAMPLES.basic);
    const second = tabWithView(manager, MARKDOWN_SAMPLES.lists);

    first.tab.toggleSourceMode();
    first.tab.setSourceDraft("half-typed draft");

    manager.switchTab(second.tab.id);
    manager.switchTab(first.tab.id);

    expect(first.tab.sourceMode).toBe(true);
    expect(first.tab.getSourceDraft()).toBe("half-typed draft");
  });
});

describe("Document notifications", () => {
  it("forwards nothing for a non-active document", () => {
    const manager = newManager();
    const doc = parseMarkdown("");
    const a = manager.createTab(doc, null);
    const b = manager.createTab(doc, null);

    let state = 0;
    let meta = 0;
    let source = 0;
    manager.subscribeState(() => state++);
    manager.subscribeMeta(() => meta++);
    manager.subscribeSource(() => source++);

    a.notify();
    a.notifyMeta();
    a.notifySource();
    expect([state, meta, source]).toEqual([0, 0, 0]);

    b.notify();
    b.notifyMeta();
    b.notifySource();
    // notify() fires both the state and the meta channel — the document
    // changed, so its metadata (dirty flag) is recomputed too.
    expect([state, meta, source]).toEqual([1, 2, 1]);
  });

  it("builds a snapshot that changes when a tab gains a dirty marker", () => {
    const manager = newManager();
    const { tab, mounted } = tabWithView(manager, MARKDOWN_SAMPLES.basic);
    const clean = manager.getTabsSnapshot();

    mounted.view.dispatch(mounted.view.state.tr.insertText("x", 1));
    tab.notify();
    expect(manager.getTabsSnapshot()).not.toBe(clean);
  });
});
