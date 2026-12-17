import { readTextFile as pluginReadTextFile, watchImmediate as pluginWatchImmediate } from "@tauri-apps/plugin-fs";
import type { Node as PMNode } from "prosemirror-model";
import { markdownParser } from "./markdown-parser";
import type { Document } from "./store";

// Spec 015: live reload when a tab's file changes on disk.
//
// One watcher per *path*, shared by every tab open on it — the spec's
// "one watcher per open file-backed tab" would mean two OS watches (and two
// reloads) for the same file when the same path is opened twice, which
// `openFileByPath` still allows. Disposal is still per tab: the watch is
// dropped when the last tab on that path closes.
//
// Everything the module needs from the outside (the fs plugin, the parser,
// the modal check, the debounce) is a constructor argument so the tests can
// drive it with fake timers and no real filesystem. The plugin's own
// debounced `watch` is deliberately not used: its timer is internal and
// untestable here, and rule 5 wants exactly one read per burst.

/** Rule 5's debounce. One save is one reload; bursts collapse. */
export const DEBOUNCE_MS = 250;

export interface WatchDeps {
  watch: typeof pluginWatchImmediate;
  readTextFile: typeof pluginReadTextFile;
  parse: (markdown: string) => PMNode | null;
  /** True while a modal owns the interaction — no reload then (rule 13/open question 4). */
  isBlocked: () => boolean;
  debounceMs: number;
}

interface Entry {
  path: string;
  /** Every tab currently open on this path, by id. */
  tabs: Map<string, Document>;
  unwatch: (() => void) | null;
  pending: ReturnType<typeof setTimeout> | null;
  /** A not-found read has already been retried once (rule 6). */
  retried: boolean;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// The plugin surfaces the OS error text, which differs per platform
// ("No such file or directory", "os error 2", "ENOENT"). Nothing here
// depends on the exact wording beyond the not-found case.
function isNotFound(error: unknown): boolean {
  return /not found|no such file|os error 2\b|ENOENT/i.test(messageOf(error));
}

export class FileWatcher {
  /** Keyed by path, not by tab — see the note at the top of the file. */
  private readonly entries = new Map<string, Entry>();
  private readonly pathByTab = new Map<string, string>();
  /** The content this app last saw or wrote for a path (rules 4 and 5). */
  private readonly lastKnown = new Map<string, string>();

  constructor(private readonly deps: WatchDeps) {}

  /** Starts watching `path` for `tab`, seeded with the content just read. */
  arm(tab: Document, path: string, content: string): void {
    const previous = this.pathByTab.get(tab.id);
    if (previous !== undefined && previous !== path) this.disarm(tab.id);

    this.lastKnown.set(path, content);
    this.pathByTab.set(tab.id, path);

    const existing = this.entries.get(path);
    if (existing) {
      existing.tabs.set(tab.id, tab);
      return;
    }

    const entry: Entry = { path, tabs: new Map([[tab.id, tab]]), unwatch: null, pending: null, retried: false };
    this.entries.set(path, entry);
    void this.startWatching(entry);
  }

  disarm(tabId: string): void {
    const path = this.pathByTab.get(tabId);
    if (path === undefined) return;
    this.pathByTab.delete(tabId);

    const entry = this.entries.get(path);
    if (!entry) return;
    entry.tabs.delete(tabId);
    if (entry.tabs.size === 0) this.dispose(entry);
  }

  /** Save As: the tab follows the file it now owns (rule 12). */
  retarget(tab: Document, path: string, content: string): void {
    if (this.pathByTab.get(tab.id) === path) {
      this.lastKnown.set(path, content);
      return;
    }
    this.disarm(tab.id);
    this.arm(tab, path, content);
  }

  /**
   * Records the exact text a save just wrote, so the event it provokes reads
   * as a no-op. Content, not a time window (rule 4): a slow write cannot be
   * mistaken for an external edit, and an external edit that happens to
   * match what we wrote is not a conflict by definition.
   */
  noteSelfWrite(path: string, content: string): void {
    this.lastKnown.set(path, content);
  }

  /**
   * Rule 13: the manual path. Reads and applies regardless of dirty state —
   * the caller is responsible for confirming when the tab has unsaved edits.
   */
  async reload(tab: Document): Promise<boolean> {
    const path = tab.filePath;
    if (!path) return false;

    try {
      const content = await this.deps.readTextFile(path);
      const parsed = this.deps.parse(content);
      if (!parsed) {
        tab.markConflict("error", "The file's content could not be read as Markdown.");
        return false;
      }
      this.lastKnown.set(path, content);
      tab.reloadFromDisk(parsed);
      return true;
    } catch (error) {
      if (isNotFound(error)) {
        tab.markConflict("removed", "This file was deleted on disk. Saving will recreate it.");
      } else {
        tab.markConflict("error", `Could not read this file: ${messageOf(error)}`);
      }
      return false;
    }
  }

  private async startWatching(entry: Entry): Promise<void> {
    try {
      const unwatch = await this.deps.watch(entry.path, () => this.onEvent(entry.path));
      // The tab may have closed, or the file been retargeted, while the
      // watch was still being set up — dispose rather than leak it.
      if (this.entries.get(entry.path) === entry) entry.unwatch = unwatch;
      else unwatch();
    } catch (error) {
      // Rule 14: degrade silently. Saving keeps working and File > Reload
      // from Disk is still there; only the automatic path is lost.
      console.warn(`Live reload disabled for ${entry.path}:`, error);
    }
  }

  private onEvent(path: string): void {
    const entry = this.entries.get(path);
    if (!entry) return;
    if (entry.pending !== null) clearTimeout(entry.pending);
    entry.pending = setTimeout(() => {
      entry.pending = null;
      void this.flush(entry);
    }, this.deps.debounceMs);
  }

  private async flush(entry: Entry): Promise<void> {
    // The entry can be disposed while the read is in flight.
    if (this.entries.get(entry.path) !== entry) return;

    let content: string;
    try {
      content = await this.deps.readTextFile(entry.path);
    } catch (error) {
      if (!isNotFound(error)) {
        this.markAll(entry, "error", `Could not read this file: ${messageOf(error)}`);
        return;
      }
      // Rule 6: an atomic replace can surface as a momentary miss. Give it
      // one more debounce tick before calling the file deleted.
      if (!entry.retried) {
        entry.retried = true;
        this.onEvent(entry.path);
        return;
      }
      this.markAll(entry, "removed", "This file was deleted on disk. Saving will recreate it.");
      return;
    }

    entry.retried = false;
    // Rules 4 and 5: compare content, never the event kind or a time window.
    if (this.lastKnown.get(entry.path) === content) return;
    this.lastKnown.set(entry.path, content);

    const parsed = this.deps.parse(content);
    if (!parsed) {
      // Rule 8: never blank the buffer for content we cannot parse.
      this.markAll(entry, "error", "The file's content could not be read as Markdown.");
      return;
    }

    for (const tab of entry.tabs.values()) this.apply(tab, parsed);
  }

  private apply(tab: Document, parsed: PMNode): void {
    // Rule 1: unsaved work is never replaced.
    if (tab.isDirty()) {
      tab.markConflict("changed", "This file changed on disk while you had unsaved edits.");
      return;
    }
    if (this.deps.isBlocked()) {
      tab.markConflict("changed", "This file changed on disk. Reload when the dialog closes.");
      return;
    }
    tab.reloadFromDisk(parsed);
  }

  private markAll(entry: Entry, kind: "removed" | "error", message: string): void {
    for (const tab of entry.tabs.values()) tab.markConflict(kind, message);
  }

  private dispose(entry: Entry): void {
    if (entry.pending !== null) clearTimeout(entry.pending);
    entry.pending = null;
    entry.unwatch?.();
    entry.unwatch = null;
    this.entries.delete(entry.path);
  }
}

const defaultDeps: WatchDeps = {
  watch: pluginWatchImmediate,
  readTextFile: pluginReadTextFile,
  parse: (markdown) => markdownParser.parse(markdown),
  // Rule 13's guard: never swap content out from under an open modal.
  isBlocked: () => typeof document !== "undefined" && document.querySelector("dialog[open]") !== null,
  debounceMs: DEBOUNCE_MS,
};

/** The app's watcher. Tests build their own FileWatcher with injected deps. */
export const fileWatcher = new FileWatcher(defaultDeps);

export const armWatcher = (tab: Document, path: string, content: string): void => fileWatcher.arm(tab, path, content);
export const disarmWatcher = (tabId: string): void => fileWatcher.disarm(tabId);
export const retargetWatcher = (tab: Document, path: string, content: string): void =>
  fileWatcher.retarget(tab, path, content);
export const noteSelfWrite = (path: string, content: string): void => fileWatcher.noteSelfWrite(path, content);
export const reloadFromDisk = (tab: Document): Promise<boolean> => fileWatcher.reload(tab);
