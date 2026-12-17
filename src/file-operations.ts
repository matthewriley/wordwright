import { open, save, ask, message } from "@tauri-apps/plugin-dialog";
import { readTextFile, writeTextFile } from "@tauri-apps/plugin-fs";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { schema } from "./editor/schema";
import { markdownParser } from "./editor/markdown-parser";
import { markdownSerializer } from "./editor/markdown-serializer";
import { focusActiveEditor, tabManager, type Document } from "./editor/store";
import { armWatcher, disarmWatcher, noteSelfWrite, reloadFromDisk, retargetWatcher } from "./editor/watch";
import { confirmDiscardChanges } from "./editor/ConfirmDiscardModal";

const MARKDOWN_FILTERS = [{ name: "Markdown", extensions: ["md", "markdown"] }];

function ensureMarkdownExtension(path: string): string {
  return /\.(md|markdown)$/i.test(path) ? path : `${path}.md`;
}

export function basename(path: string): string {
  return path.split(/[\\/]/).pop() || path;
}

async function reportError(action: string, error: unknown): Promise<void> {
  console.error(`${action} failed:`, error);
  await message(`${action} failed: ${error instanceof Error ? error.message : String(error)}`, {
    title: "Wordwright",
    kind: "error",
  });
}

// Always prompts for a location, per the File menu's distinct Save As
// item (the toolbar only has a single quick-save Save button). Takes an
// explicit tab rather than assuming "the active one" — closing a
// background tab needs to be able to save it without switching to it
// first.
export async function saveFileAs(doc: Document): Promise<boolean> {
  const view = doc.view;
  if (!view) return false;
  doc.flushSourceDraft();
  try {
    const path = await save({
      title: "Save As",
      filters: MARKDOWN_FILTERS,
      defaultPath: doc.filePath ?? doc.untitledName ?? "untitled.md",
    });
    if (!path) return false;
    const finalPath = ensureMarkdownExtension(path);
    // Serialized once and handed to both the write and the self-write note:
    // the watcher compares content, so the string recorded here has to be
    // the string that reached the disk, not a re-serialization.
    const text = markdownSerializer.serialize(view.state.doc);
    await writeTextFile(finalPath, text);
    noteSelfWrite(finalPath, text);
    doc.markSaved(finalPath, view.state.doc);
    // Spec 015 rule 12: the tab now follows the new path, not the old one.
    retargetWatcher(doc, finalPath, text);
    return true;
  } catch (error) {
    await reportError("Save", error);
    return false;
  }
}

// Falls through to Save As when there's no tracked file path yet
// (an untitled document being saved for the first time).
export async function saveFile(doc: Document): Promise<boolean> {
  const view = doc.view;
  if (!view) return false;
  if (!doc.filePath) return saveFileAs(doc);
  doc.flushSourceDraft();
  try {
    const text = markdownSerializer.serialize(view.state.doc);
    await writeTextFile(doc.filePath, text);
    // Recorded before markSaved so the watcher event this write provokes is
    // already recognized as ours (spec 015 rule 4).
    noteSelfWrite(doc.filePath, text);
    doc.markSaved(doc.filePath, view.state.doc);
    return true;
  } catch (error) {
    await reportError("Save", error);
    return false;
  }
}

// Shared by the dialog-driven openFile() below and os-file-open.ts (a path
// the OS handed us directly — double-clicked, "Open With", or a second
// launch's argv redirected into this instance). Opening a file always adds
// a new tab rather than replacing anything, so unlike the pre-tabs version
// of this function, there's no other tab's unsaved changes to protect here
// — nothing to dirty-check first.
export async function openFileByPath(path: string): Promise<void> {
  try {
    const content = await readTextFile(path);
    const doc = markdownParser.parse(content);
    if (!doc) return;

    const tab = tabManager.createTab(doc, path);
    // Spec 015: armed with the content we just read, so the first event is
    // compared against what the tab is actually showing.
    armWatcher(tab, path, content);
    // Deferred: the new tab has no EditorView yet (Editor.tsx mounts one on
    // render), so a synchronous tab.view?.focus() here was a no-op.
    focusActiveEditor();
  } catch (error) {
    await reportError("Open", error);
  }
}

export async function openFile(): Promise<void> {
  try {
    const path = await open({ filters: MARKDOWN_FILTERS, multiple: false });
    if (!path) return;
    await openFileByPath(path);
  } catch (error) {
    await reportError("Open", error);
  }
}

// What File > New and the tab strip's "+" button both call.
export function newTab(): void {
  tabManager.createTab(schema.topNodeType.createAndFill()!, null);
  focusActiveEditor();
}

// Spec 015 rule 13: File > Reload from Disk. Menu-only and no accelerator on
// purpose — Cmd+R belongs to the webview, and the Windows fallback listener
// would need a new case just to match macOS. Confirms only when there is
// unsaved work to discard; a clean tab reloads straight away.
export async function reloadActiveFromDisk(): Promise<void> {
  const doc = tabManager.activeDocument();
  if (!doc || !doc.filePath) return;
  if (doc.isDirty()) {
    const confirmed = await ask("Discard your unsaved changes and reload this file from disk?", {
      title: "Wordwright",
      kind: "warning",
    });
    if (!confirmed) return;
  }
  await reloadFromDisk(doc);
}

// Switches to the tab first (so any confirm prompt is visually clear about
// which document it's asking about), then runs the same dirty-check flow
// used for whole-window close, scoped to just this one tab. If closing it
// empties the tab list, closes the window too — per the last-tab-closes-
// the-window decision, which needs no extra logic here: it just flows
// into the already-multi-tab-aware onCloseRequested handler in App.tsx,
// which finds nothing left to prompt about.
export async function requestCloseTab(id: string): Promise<boolean> {
  const doc = tabManager.getDocument(id);
  if (!doc) return false;
  tabManager.switchTab(id);

  if (doc.isDirty()) {
    const choice = await confirmDiscardChanges();
    if (choice === "cancel") return false;
    if (choice === "save" && !(await saveFile(doc))) return false;
  }

  tabManager.closeTab(id);
  disarmWatcher(id);
  if (tabManager.documents.length === 0) {
    await getCurrentWindow().close();
  } else {
    // The close button that was clicked is gone from the DOM now, leaving
    // focus on <body>; hand it to whichever tab is active as a result.
    focusActiveEditor();
  }
  return true;
}
