// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { undo } from "prosemirror-history";
import { TextSelection } from "prosemirror-state";
import type { Node as PMNode } from "prosemirror-model";
import { focusActiveEditor, tabManager, TabManager } from "./store";
import { markdownSerializer } from "./markdown-serializer";
import { createEditorView, parseMarkdown, MARKDOWN_SAMPLES } from "../test/fixtures";

// P0 (spec 012): the tab/document state machine that every other surface
// reads from. These tests use the class directly rather than the app
// singleton, so numbering and notification counters start clean per test.

function newManager() {
  return new TabManager();
}

function textSelectionFor(doc: PMNode, needle: string): { from: number; to: number } {
  const found: Array<{ from: number; to: number }> = [];
  doc.descendants((node, pos) => {
    if (node.isText && node.text) {
      const index = node.text.indexOf(needle);
      if (index !== -1) found.push({ from: pos + index, to: pos + index + needle.length });
    }
  });
  if (found.length === 0) throw new Error(`text "${needle}" not found`);
  return found[0];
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

describe("Tab scroll position", () => {
  it("captures the outgoing tab's scroll offset on switch", () => {
    const manager = newManager();
    const first = manager.createTab(parseMarkdown(""), null);
    const second = manager.createTab(parseMarkdown(""), null);
    const scroll = document.createElement("div");
    manager.scrollContainer = scroll;

    scroll.scrollTop = 480;
    manager.switchTab(first.id);
    expect(second.scrollTop).toBe(480);
    expect(first.scrollTop).toBe(0);

    scroll.scrollTop = 1600;
    manager.switchTab(second.id);
    expect(first.scrollTop).toBe(1600);
    expect(second.scrollTop).toBe(480);
  });

  it("captures the outgoing tab's offset when opening a new tab", () => {
    const manager = newManager();
    const first = manager.createTab(parseMarkdown(""), null);
    const scroll = document.createElement("div");
    manager.scrollContainer = scroll;

    scroll.scrollTop = 720;
    const second = manager.createTab(parseMarkdown(""), null);
    expect(first.scrollTop).toBe(720);
    expect(second.scrollTop).toBe(0);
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

  it("captures scroll position when toggling source mode", () => {
    const manager = newManager();
    const { tab } = tabWithView(manager, "# Title\n");
    const scroll = document.createElement("div");
    manager.scrollContainer = scroll;

    scroll.scrollTop = 940;
    tab.toggleSourceMode();
    expect(tab.scrollTop).toBe(940);

    scroll.scrollTop = 360;
    tab.toggleSourceMode();
    expect(tab.scrollTop).toBe(360);
  });

  it("maps a rich-view selection into source mode and back", () => {
    const manager = newManager();
    const markdown = "Some **bold** text\n";
    const { tab, mounted } = tabWithView(manager, markdown);
    const bold = textSelectionFor(mounted.view.state.doc, "bold");
    mounted.view.dispatch(
      mounted.view.state.tr.setSelection(TextSelection.create(mounted.view.state.doc, bold.from, bold.to)),
    );

    tab.toggleSourceMode();
    const draft = tab.getSourceDraft();
    expect(tab.getSourceSelection()).toEqual({
      start: draft.indexOf("bold"),
      end: draft.indexOf("bold") + 4,
    });

    // A different selection made in source mode maps back into the doc.
    tab.setSourceSelection(draft.indexOf("text"), draft.indexOf("text") + 4);
    tab.toggleSourceMode();
    const expected = textSelectionFor(mounted.view.state.doc, "text");
    expect([mounted.view.state.selection.from, mounted.view.state.selection.to]).toEqual([
      expected.from,
      expected.to,
    ]);
  });

  it("preserves a source-mode caret when toggling back to rich view", () => {
    const manager = newManager();
    const { tab, mounted } = tabWithView(manager, "# Title\n\nFirst paragraph.\n");
    tab.toggleSourceMode();
    const draft = tab.getSourceDraft();
    const caret = draft.indexOf("paragraph") + 3;
    tab.setSourceSelection(caret, caret);

    tab.toggleSourceMode();
    const expected = textSelectionFor(mounted.view.state.doc, "paragraph");
    expect(mounted.view.state.selection.empty).toBe(true);
    expect(mounted.view.state.selection.from).toBe(expected.from + 3);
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

describe("Document notifications", () => {  it("forwards nothing for a non-active document", () => {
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

// Spec 015: reloading a tab from its file. The watcher decides when; these
// tests pin what the document itself does with the new content.
describe("Document reloadFromDisk", () => {
  it("replaces the content and resets the baseline in one step", () => {
    const manager = newManager();
    const { tab } = tabWithView(manager, "# One\n");
    expect(tab.isDirty()).toBe(false);

    tab.reloadFromDisk(parseMarkdown("# Two\n"));

    expect(markdownSerializer.serialize(tab.view!.state.doc)).toBe("# Two");
    expect(tab.isDirty()).toBe(false);
    expect(tab.conflict).toBe("none");
  });

  it("keeps the undo history, so one undo restores the pre-reload doc", () => {
    const manager = newManager();
    const { tab, mounted } = tabWithView(manager, "# One\n");

    tab.reloadFromDisk(parseMarkdown("# Two\n"));
    undo(mounted.view.state, mounted.view.dispatch);

    expect(markdownSerializer.serialize(mounted.view.state.doc)).toBe("# One");
    // Back past the reload point, so the tab is dirty again — the same
    // undo-past-save semantics the dirty check already has.
    expect(tab.isDirty()).toBe(true);
  });

  it("keeps the selection when its offsets still resolve", () => {
    const manager = newManager();
    const { tab, mounted } = tabWithView(manager, "# One\n\nsecond paragraph\n");
    mounted.view.dispatch(mounted.view.state.tr.setSelection(TextSelection.create(mounted.view.state.doc, 10)));

    tab.reloadFromDisk(parseMarkdown("# Uno\n\nsecond paragraph\n"));

    expect(mounted.view.state.selection.from).toBe(10);
    expect(mounted.view.state.selection.empty).toBe(true);
  });

  it("clamps the selection into a shorter document", () => {
    const manager = newManager();
    const { tab, mounted } = tabWithView(manager, "# One\n\nsecond paragraph\n");
    mounted.view.dispatch(mounted.view.state.tr.setSelection(TextSelection.create(mounted.view.state.doc, 12)));

    expect(() => tab.reloadFromDisk(parseMarkdown("# A\n"))).not.toThrow();
    expect(mounted.view.state.selection.from).toBeLessThanOrEqual(mounted.view.state.doc.content.size);
  });

  it("refreshes both source-mode drafts", () => {
    const manager = newManager();
    const { tab } = tabWithView(manager, "# One\n");
    tab.toggleSourceMode();

    tab.reloadFromDisk(parseMarkdown("# Two\n"));

    expect(tab.getSourceDraft()).toContain("Two");
    expect(tab.sourceMode).toBe(true);
    expect(tab.isDirty()).toBe(false);
  });
});

describe("Document conflict state", () => {
  it("records a conflict in the tab snapshot and clears it again", () => {
    const manager = newManager();
    const { tab } = tabWithView(manager, "# One\n");

    tab.markConflict("changed", "This file changed on disk.");
    expect(tab.conflict).toBe("changed");
    expect(manager.getTabsSnapshot()).toContain("changed");

    tab.clearConflict();
    expect(tab.conflict).toBe("none");
    expect(tab.conflictMessage).toBe("");
  });

  it("reports a conflict for a background tab through the tabs channel only", () => {
    const manager = newManager();
    const doc = parseMarkdown("");
    const background = manager.createTab(doc, null);
    const active = manager.createTab(doc, null);

    let tabs = 0;
    let state = 0;
    let meta = 0;
    manager.subscribeTabs(() => tabs++);
    manager.subscribeState(() => state++);
    manager.subscribeMeta(() => meta++);

    background.notifyTabState();
    // The whole point of the separate channel: the strip updates, the
    // document channels keep their active-only rule.
    expect([tabs, state, meta]).toEqual([1, 0, 0]);

    background.notify();
    expect([tabs, state, meta]).toEqual([1, 0, 0]);

    active.notifyTabState();
    expect([tabs, state, meta]).toEqual([2, 0, 1]);
  });
});

// Runs against the app singleton, since that is what the tab strip and
// file-operations.ts call it on.
describe("focusActiveEditor", () => {  function cleanupSingleton() {
    tabManager.documents.length = 0;
    tabManager.activeId = null;
  }

  it("waits a frame before focusing, so a display:none view has been shown", async () => {
    const doc = parseMarkdown(MARKDOWN_SAMPLES.basic);
    const tab = tabManager.createTab(doc, null);
    const mounted = createEditorView(doc);
    tab.setView(mounted.view);
    const elsewhere = document.createElement("button");
    document.body.appendChild(elsewhere);
    elsewhere.focus();

    focusActiveEditor();
    // The tab that was just clicked still holds focus in this same tick —
    // focusing synchronously would be lost when React re-renders.
    expect(document.activeElement).toBe(elsewhere);

    await vi.waitFor(() => expect(document.activeElement).toBe(mounted.view.dom));
    cleanupSingleton();
  });

  it("does nothing when there is no active document", async () => {
    cleanupSingleton();
    const before = document.activeElement;

    focusActiveEditor();
    await new Promise((resolve) => requestAnimationFrame(resolve));

    expect(document.activeElement).toBe(before);
  });
});
