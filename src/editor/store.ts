import { useSyncExternalStore } from "react";
import { Selection, TextSelection, type Command, type EditorState } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import type { Node as PMNode } from "prosemirror-model";
import { schema } from "./schema";
import { markdownParser } from "./markdown-parser";
import { markdownSerializer } from "./markdown-serializer";
import {
  proseMirrorSelectionToSource,
  sourceSelectionToProseMirror,
  type SourceSelection,
} from "./selection-mapping";

// Spec 015. "changed" is an external edit against unsaved work, "removed" is
// a file that disappeared, "error" is a read/parse failure — the three ways a
// tab can be out of step with its file without the user having done anything.
export type ConflictKind = "none" | "changed" | "removed" | "error";

// One open tab. Everything here is per-document — confirmed during
// Milestone 7 planning that nothing in the pre-tabs single-document store
// was legitimately app-wide. Notifications go up to the owning TabManager
// rather than firing local listener sets directly, since a document's
// changes only matter to subscribers while it's the *active* tab.
export class Document {
  readonly id: string;
  // The content this tab was created with — read once by Editor.tsx's
  // mount-once effect to seed its EditorView. Never mutated afterward;
  // the live doc lives in view.state from that point on.
  readonly initialDoc: PMNode;
  view: EditorView | null = null;
  filePath: string | null;
  sourceMode = false;
  // Offset of the shared .app-scroll container the last time this tab was
  // active. All tabs render into one scroll element, so its offset belongs
  // to the tab rather than the window; App.tsx restores it on tab switches
  // and TabManager captures the outgoing tab's offset before switching.
  scrollTop = 0;
  untitledName: string | null;
  conflict: ConflictKind = "none";
  conflictMessage = "";
  private savedDoc: PMNode | null = null;
  private sourceDraft = "";
  private sourceDraftBaseline = "";
  // Selection in the source textarea, kept as markdown character offsets so
  // it survives the textarea being unmounted in rich mode. Entering source
  // mode seeds it from the ProseMirror selection; leaving maps it back onto
  // the parsed document.
  private sourceSelection: SourceSelection | null = null;

  constructor(
    private readonly manager: TabManager,
    id: string,
    initialDoc: PMNode,
    filePath: string | null,
    untitledName: string | null,
  ) {
    this.id = id;
    this.initialDoc = initialDoc;
    this.filePath = filePath;
    this.untitledName = untitledName;
  }

  get title(): string {
    if (this.filePath) return this.filePath.split(/[\\/]/).pop() || this.filePath;
    return this.untitledName ?? "untitled.md";
  }

  setView(view: EditorView | null): void {
    this.view = view;
    if (view) this.savedDoc = view.state.doc;
    this.notify();
  }

  // Called after a successful open/save so dirty-tracking has a fresh
  // baseline to compare against.
  markSaved(filePath: string, doc: PMNode): void {
    this.filePath = filePath;
    this.savedDoc = doc;
    this.notifyMeta();
  }

  // Spec 015. Conflict state is per tab and survives tab switches, so it
  // lives here rather than in the watcher: the watcher decides *when* a tab
  // is out of step with its file, the document records what the user sees.
  markConflict(kind: ConflictKind, message: string): void {
    if (this.conflict === kind && this.conflictMessage === message) return;
    this.conflict = kind;
    this.conflictMessage = message;
    this.notifyTabState();
  }

  clearConflict(): void {
    if (this.conflict === "none") return;
    this.conflict = "none";
    this.conflictMessage = "";
    this.notifyTabState();
  }

  // Replaces the whole document in one transaction, keeping the view, the
  // plugins and the undo history — the same shape commitDraftToDoc() uses.
  // One Cmd+Z therefore restores the pre-reload content, and the baseline is
  // reset so the tab reads as clean against what is now on disk.
  reloadFromDisk(next: PMNode): void {
    if (!this.view) return;
    const { state } = this.view;
    const { from, to } = state.selection;
    const tr = state.tr.replaceWith(0, state.doc.content.size, next.content);

    // The replacement maps every old position onto the step boundary, which
    // would collapse the caret to the top of the document. Clamp the old
    // offsets into the new doc instead, so an edit elsewhere leaves the
    // caret where it was; fall back to the end when the offset no longer
    // lands inside a textblock.
    const limit = tr.doc.content.size;
    const clamp = (pos: number) => Math.max(0, Math.min(pos, limit));
    try {
      tr.setSelection(TextSelection.create(tr.doc, clamp(from), clamp(to)));
    } catch {
      tr.setSelection(Selection.atEnd(tr.doc));
    }

    this.view.dispatch(tr);
    this.savedDoc = this.view.state.doc;

    // Source mode holds its own text; refresh both sides or the next
    // toggle-out would parse the stale draft back over the new content.
    if (this.sourceMode) {
      this.sourceDraft = markdownSerializer.serialize(this.view.state.doc);
      this.sourceDraftBaseline = this.sourceDraft;
      this.notifySource();
    }

    this.conflict = "none";
    this.conflictMessage = "";
    this.notifyTabState();
  }

  isDirty(): boolean {
    if (!this.view || !this.savedDoc) return false;
    // An in-progress source-mode edit never touches view.state.doc until
    // the user toggles back out, so it has to be checked separately —
    // otherwise editing only in source mode and then quitting would
    // silently discard those edits.
    if (this.sourceMode && this.sourceDraft !== this.sourceDraftBaseline) return true;
    // Structural equality, not a docChanged flag — undoing back past the
    // save point correctly reads as clean again.
    return !this.savedDoc.eq(this.view.state.doc);
  }

  // Serializes the doc into sourceDraft (entering) or parses sourceDraft
  // back into the doc via a normal transaction (leaving/flushing) — a
  // transaction, not a fresh EditorState, so undo history survives the
  // round trip, and so switching away to another tab and back leaves this
  // tab's source-mode edit exactly where it was left (unlike the design
  // export, which resets its page-global source flag on every switch).
  toggleSourceMode(): void {
    if (!this.view) return;
    // Capture the shared .app-scroll offset before the DOM swaps between
    // the ProseMirror mount and the source textarea; App.tsx restores it
    // for the new layout once React has committed.
    this.manager.captureActiveScroll();
    if (this.sourceMode) {
      this.commitDraftToDoc();
      this.sourceMode = false;
    } else {
      this.sourceDraft = markdownSerializer.serialize(this.view.state.doc);
      this.sourceDraftBaseline = this.sourceDraft;
      const { from, to } = this.view.state.selection;
      this.sourceSelection = proseMirrorSelectionToSource(this.view.state.doc, this.sourceDraft, { from, to });
      this.sourceMode = true;
    }
    this.notifySource();
  }

  setSourceDraft(text: string): void {
    this.sourceDraft = text;
    this.notifySource();
  }

  getSourceDraft(): string {
    return this.sourceDraft;
  }

  getSourceSelection(): SourceSelection | null {
    return this.sourceSelection;
  }

  setSourceSelection(start: number, end: number): void {
    const length = this.sourceDraft.length;
    const clampedStart = Math.max(0, Math.min(start, length));
    const clampedEnd = Math.max(0, Math.min(end, length));
    this.sourceSelection = {
      start: Math.min(clampedStart, clampedEnd),
      end: Math.max(clampedStart, clampedEnd),
    };
  }

  // Called before any operation that reads view.state.doc from outside the
  // component tree (save, closing this tab) so an in-progress source-mode
  // edit is never silently left out.
  flushSourceDraft(): void {
    if (!this.sourceMode) return;
    this.commitDraftToDoc();
  }

  private commitDraftToDoc(): void {
    if (!this.view) return;
    const doc = markdownParser.parse(this.sourceDraft) ?? schema.topNodeType.createAndFill()!;
    const { state } = this.view;
    const tr = state.tr.replaceWith(0, state.doc.content.size, doc.content);

    if (this.sourceSelection) {
      const mapped = sourceSelectionToProseMirror(tr.doc, this.sourceDraft, this.sourceSelection);
      try {
        tr.setSelection(TextSelection.create(tr.doc, mapped.from, mapped.to));
      } catch {
        tr.setSelection(Selection.near(tr.doc.resolve(Math.min(mapped.from, tr.doc.content.size))));
      }
    }

    this.view.dispatch(tr);
    this.sourceDraftBaseline = this.sourceDraft;
  }

  notify(): void {
    this.manager.onDocumentNotify(this.id);
  }

  notifyMeta(): void {
    this.manager.onDocumentNotifyMeta(this.id);
  }

  notifySource(): void {
    this.manager.onDocumentNotifySource(this.id);
  }

  // Spec 015: unlike notify(), this must reach the tab strip even for a
  // background tab — a conflict badge on a tab nobody is looking at is the
  // whole point. onTabStateChanged keeps the active-only rule for the
  // document channels themselves.
  notifyTabState(): void {
    this.manager.onTabStateChanged(this.id);
  }
}

// Owns the ordered list of open tabs and which one is active. A plain
// singleton, not React Context — lets Toolbar/menu/StatusBar/etc. read the
// active tab's live state without prop-drilling through whatever owns the
// per-tab Editor components. Forwards a document's own notifications to
// subscribers only while that document is the active tab; a tab switch
// itself fires all four channels, since state/meta/source/tabs all
// legitimately change together when the active tab changes identity.
export class TabManager {
  documents: Document[] = [];
  activeId: string | null = null;
  // The shared .app-scroll element, registered by App.tsx. Capturing its
  // scrollTop here (before activeId changes) is what makes per-tab scroll
  // restoration possible: reusing the single container directly means a
  // switch from a long document scrolled to the bottom to a shorter one
  // clamps the offset, so switching back loses the long document's place.
  scrollContainer: HTMLElement | null = null;
  private nextUntitledIndex = 1;
  private tabsListeners = new Set<() => void>();
  private stateListeners = new Set<() => void>();
  private metaListeners = new Set<() => void>();
  private sourceListeners = new Set<() => void>();

  activeDocument(): Document | null {
    return this.documents.find((doc) => doc.id === this.activeId) ?? null;
  }

  getDocument(id: string): Document | undefined {
    return this.documents.find((doc) => doc.id === id);
  }

  captureActiveScroll(): void {
    const active = this.activeDocument();
    if (active && this.scrollContainer) active.scrollTop = this.scrollContainer.scrollTop;
  }

  createTab(doc: PMNode, filePath: string | null): Document {
    this.captureActiveScroll();
    const untitledName = filePath ? null : `untitled-${this.nextUntitledIndex++}.md`;
    const tab = new Document(this, crypto.randomUUID(), doc, filePath, untitledName);
    this.documents.push(tab);
    this.activeId = tab.id;
    this.notifyAll();
    return tab;
  }

  switchTab(id: string): void {
    if (id === this.activeId || !this.getDocument(id)) return;
    this.captureActiveScroll();
    this.activeId = id;
    this.notifyAll();
  }

  // Synchronous — the dirty-check/confirm/save flow around closing a tab
  // lives in file-operations.ts, matching the existing separation between
  // this store's synchronous state and file-operations.ts's async I/O and
  // prompts.
  closeTab(id: string): void {
    const index = this.documents.findIndex((doc) => doc.id === id);
    if (index === -1) return;
    this.documents.splice(index, 1);
    if (this.activeId === id) {
      const next = this.documents[index] ?? this.documents[index - 1] ?? null;
      this.activeId = next?.id ?? null;
    }
    this.notifyAll();
  }

  onDocumentNotify(id: string): void {
    if (id !== this.activeId) return;
    this.stateListeners.forEach((listener) => listener());
    // The tab strip's snapshot includes each tab's dirty flag, so a document
    // edit has to wake its listeners too — otherwise the dirty dot only
    // appears on the next tab-level change (open/switch/close).
    this.tabsListeners.forEach((listener) => listener());
    this.onDocumentNotifyMeta(id);
  }

  onDocumentNotifyMeta(id: string): void {
    if (id !== this.activeId) return;
    this.metaListeners.forEach((listener) => listener());
  }

  onDocumentNotifySource(id: string): void {
    if (id !== this.activeId) return;
    this.sourceListeners.forEach((listener) => listener());
  }

  // Spec 015. Fires the tabs channel for *any* tab, so a background tab's
  // dirty/conflict badge updates when its file changes on disk. Deliberately
  // not folded into onDocumentNotify: that one's active-only rule exists so
  // keystrokes in one tab don't re-render the others, and a reload has no
  // such cost.
  onTabStateChanged(id: string): void {
    this.tabsListeners.forEach((listener) => listener());
    if (id !== this.activeId) return;
    this.metaListeners.forEach((listener) => listener());
  }

  private notifyAll(): void {
    this.tabsListeners.forEach((listener) => listener());
    this.stateListeners.forEach((listener) => listener());
    this.metaListeners.forEach((listener) => listener());
    this.sourceListeners.forEach((listener) => listener());
  }

  subscribeTabs = (listener: () => void): (() => void) => {
    this.tabsListeners.add(listener);
    return () => this.tabsListeners.delete(listener);
  };

  subscribeState = (listener: () => void): (() => void) => {
    this.stateListeners.add(listener);
    return () => this.stateListeners.delete(listener);
  };

  subscribeMeta = (listener: () => void): (() => void) => {
    this.metaListeners.add(listener);
    return () => this.metaListeners.delete(listener);
  };

  subscribeSource = (listener: () => void): (() => void) => {
    this.sourceListeners.add(listener);
    return () => this.sourceListeners.delete(listener);
  };

  getStateSnapshot = (): EditorState | null => this.activeDocument()?.view?.state ?? null;

  // A cheap string snapshot: useSyncExternalStore needs a value that's
  // reference-stable when nothing meaningful changed, so components don't
  // re-render on every keystroke just because isDirty() was recomputed.
  getMetaSnapshot = (): string => {
    const doc = this.activeDocument();
    return doc ? `${doc.filePath ?? ""}:${doc.isDirty()}` : "";
  };

  // Two separate primitive snapshots, not one object — an object literal
  // would break useSyncExternalStore's referential-stability requirement.
  getSourceModeSnapshot = (): boolean => this.activeDocument()?.sourceMode ?? false;
  getSourceDraftSnapshot = (): string => this.activeDocument()?.getSourceDraft() ?? "";

  // Same "cheap stable string sentinel" trick as getMetaSnapshot — the
  // real tab list returned by useTabs() is re-derived fresh each render,
  // this snapshot's only job is telling useSyncExternalStore when to
  // bother re-rendering at all. Conflict is part of it so a background
  // tab's badge (spec 015) updates without a tab switch.
  getTabsSnapshot = (): string =>
    this.documents
      .map((doc) => `${doc.id}:${doc.title}:${doc.isDirty()}:${doc.conflict}`)
      .join("|") +
    "#" +
    (this.activeId ?? "");

  getConflictSnapshot = (): string => {
    const doc = this.activeDocument();
    return doc ? `${doc.conflict}:${doc.conflictMessage}` : "";
  };
}

export const tabManager = new TabManager();

export function useEditorState(): EditorState | null {
  return useSyncExternalStore(tabManager.subscribeState, tabManager.getStateSnapshot);
}

export interface DocumentMeta {
  filePath: string | null;
  isDirty: boolean;
}

export function useDocumentMeta(): DocumentMeta {
  useSyncExternalStore(tabManager.subscribeMeta, tabManager.getMetaSnapshot);
  const doc = tabManager.activeDocument();
  return { filePath: doc?.filePath ?? null, isDirty: doc?.isDirty() ?? false };
}

// Spec 015: the active tab's out-of-step-with-disk state, for the banner and
// the tab strip. Shares the meta channel with useDocumentMeta — a conflict
// change on the active tab fires it, and a tab switch fires everything.
export function useDocumentConflict(): { kind: ConflictKind; message: string } {
  useSyncExternalStore(tabManager.subscribeMeta, tabManager.getConflictSnapshot);
  const doc = tabManager.activeDocument();
  return { kind: doc?.conflict ?? "none", message: doc?.conflictMessage ?? "" };
}

export function useSourceMode(): boolean {
  return useSyncExternalStore(tabManager.subscribeSource, tabManager.getSourceModeSnapshot);
}

export function useSourceDraft(): string {
  return useSyncExternalStore(tabManager.subscribeSource, tabManager.getSourceDraftSnapshot);
}

export interface TabSummary {
  id: string;
  title: string;
  dirty: boolean;
  conflict: ConflictKind;
}

export function useTabs(): TabSummary[] {
  useSyncExternalStore(tabManager.subscribeTabs, tabManager.getTabsSnapshot);
  return tabManager.documents.map((doc) => ({
    id: doc.id,
    title: doc.title,
    dirty: doc.isDirty(),
    conflict: doc.conflict,
  }));
}

export function useActiveTabId(): string | null {
  useSyncExternalStore(tabManager.subscribeTabs, tabManager.getTabsSnapshot);
  return tabManager.activeId;
}

// Shared by Toolbar and the native menu — dispatches a ProseMirror command
// against the active tab's live view and returns focus to the editor
// afterward.
export function run(command: Command): void {
  const view = tabManager.activeDocument()?.view;
  if (!view) return;
  command(view.state, view.dispatch, view);
  view.focus();
}

// Clicking the tab strip moves DOM focus onto a <button> (WebView2 focuses
// buttons on click; WKWebView doesn't, which is why the symptom is
// Windows-only), and that button — not the document — then receives every
// keystroke: typing goes nowhere and Ctrl+A selects the whole window instead
// of the text. Returning focus to the active document fixes both. Deferred by
// one frame on purpose: every tab's EditorView stays mounted for the tab's
// lifetime, but an inactive one is display:none, so the view for the tab
// that just became active cannot accept focus until React has re-rendered
// and un-hidden it. In source mode the textarea is the equivalent surface.
export function focusActiveEditor(): void {
  requestAnimationFrame(() => {
    const activeDocument = tabManager.activeDocument();
    if (!activeDocument) return;
    // A modal owns the interaction; the frame delay is long enough for one
    // to have opened, and focus belongs in the dialog, not behind it.
    if (document.querySelector("dialog[open]")) return;

    if (activeDocument.sourceMode) {
      document.querySelector<HTMLTextAreaElement>(".source-view")?.focus();
      return;
    }
    activeDocument.view?.focus();
  });
}

// For the table context menu: a right-click doesn't reliably move the text
// selection first (browser behavior here is inconsistent), but the
// prosemirror-tables row/column commands act on state.selection — so this
// deterministically places the cursor in the target cell first, then runs
// the command against the resulting fresh state, rather than trusting
// whatever the selection happened to be when the menu was opened.
export function runAtCell(cellPos: number, command: Command): void {
  const view = tabManager.activeDocument()?.view;
  if (!view) return;
  const tr = view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(cellPos)));
  view.dispatch(tr);
  command(view.state, view.dispatch, view);
  view.focus();
}
