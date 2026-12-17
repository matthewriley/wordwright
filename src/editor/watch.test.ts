// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EditorView } from "prosemirror-view";
import type { Node as PMNode } from "prosemirror-model";
import { FileWatcher, type WatchDeps } from "./watch";
import { TabManager } from "./store";
import { markdownParser } from "./markdown-parser";
import { markdownSerializer } from "./markdown-serializer";
import { createEditorView, parseMarkdown } from "../test/fixtures";

// Spec 015's watcher, driven with fake timers and injected fs functions —
// nothing here touches a real file or a real OS watcher. The plugin's
// debounced `watch` is not used by the app (it owns the 250 ms timer), so
// the mock hands back the callback the module would have registered.

const PATH = "/tmp/note.md";

let mounted: { destroy(): void }[] = [];

function makeTab(manager: TabManager, markdown: string, path = PATH) {
  const doc = parseMarkdown(markdown);
  const tab = manager.createTab(doc, path);
  const view = createEditorView(doc);
  tab.setView(view.view);
  mounted.push(view);
  return tab;
}

function serialize(tab: { view: EditorView | null }): string {
  return markdownSerializer.serialize(tab.view!.state.doc);
}

function setup(overrides: Partial<WatchDeps> = {}) {
  const callbacks = new Map<string, () => void>();
  const unwatch = vi.fn();
  const watch = vi.fn(async (paths: string | string[] | URL | URL[], cb: (event: never) => void) => {
    callbacks.set(String(paths), cb as unknown as () => void);
    return unwatch;
  });
  const readTextFile = vi.fn<(path: string) => Promise<string>>();
  const deps: WatchDeps = {
    watch: watch as unknown as WatchDeps["watch"],
    readTextFile: readTextFile as unknown as WatchDeps["readTextFile"],
    parse: (markdown: string): PMNode | null => markdownParser.parse(markdown),
    isBlocked: () => false,
    debounceMs: 250,
    ...overrides,
  };
  const watcher = new FileWatcher(deps);
  const fire = (path = PATH) => callbacks.get(path)?.();
  return { watcher, watch, readTextFile, unwatch, fire, deps };
}

/** One debounce window plus the microtasks the async flush needs. */
const tick = (ms = 250) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  vi.useFakeTimers();
  mounted = [];
});

afterEach(() => {
  for (const view of mounted) view.destroy();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("FileWatcher reload", () => {
  it("reloads a clean tab once per coalesced burst", async () => {
    const { watcher, readTextFile, fire } = setup();
    const tab = makeTab(new TabManager(), "# One\n");
    watcher.arm(tab, PATH, "# One\n");
    readTextFile.mockResolvedValue("# Two\n");

    for (let i = 0; i < 10; i++) fire();
    await tick();

    expect(readTextFile).toHaveBeenCalledTimes(1);
    expect(serialize(tab)).toContain("Two");
    expect(tab.isDirty()).toBe(false);
    expect(tab.conflict).toBe("none");
  });

  it("marks a dirty tab conflicted and leaves its document alone", async () => {
    const { watcher, readTextFile, fire } = setup();
    const tab = makeTab(new TabManager(), "# One\n");
    tab.view!.dispatch(tab.view!.state.tr.insertText("edit ", 1));
    const before = serialize(tab);
    watcher.arm(tab, PATH, "# One\n");

    readTextFile.mockResolvedValue("# Two\n");
    fire();
    await tick();

    expect(tab.conflict).toBe("changed");
    expect(tab.conflictMessage).toContain("unsaved edits");
    expect(serialize(tab)).toBe(before);
    expect(tab.isDirty()).toBe(true);
  });

  it("ignores a self-write by content, not by timing", async () => {
    const { watcher, readTextFile, fire } = setup();
    const tab = makeTab(new TabManager(), "# One\n");
    watcher.arm(tab, PATH, "# One\n");

    watcher.noteSelfWrite(PATH, "# Two\n");
    readTextFile.mockResolvedValue("# Two\n");
    fire();
    await tick();

    expect(readTextFile).toHaveBeenCalledTimes(1);
    expect(serialize(tab)).toContain("One");
    expect(tab.conflict).toBe("none");
  });

  it("does not treat a differing external write as a self-write", async () => {
    const { watcher, readTextFile, fire } = setup();
    const tab = makeTab(new TabManager(), "# One\n");
    watcher.arm(tab, PATH, "# One\n");

    watcher.noteSelfWrite(PATH, "# Two\n");
    readTextFile.mockResolvedValue("# Three\n");
    fire();
    await tick();

    expect(serialize(tab)).toContain("Three");
  });

  it("marks a deleted file removed and keeps the content", async () => {
    const { watcher, readTextFile, fire } = setup();
    const tab = makeTab(new TabManager(), "# One\n");
    watcher.arm(tab, PATH, "# One\n");

    readTextFile.mockRejectedValue(new Error("No such file or directory (os error 2)"));
    fire();
    await tick();
    // One retry window first: an atomic replace can look like a miss.
    expect(tab.conflict).toBe("none");

    await tick();
    expect(tab.conflict).toBe("removed");
    expect(serialize(tab)).toContain("One");
  });

  it("marks a read error and keeps the content", async () => {
    const { watcher, readTextFile, fire } = setup();
    const tab = makeTab(new TabManager(), "# One\n");
    watcher.arm(tab, PATH, "# One\n");

    readTextFile.mockRejectedValue(new Error("permission denied"));
    fire();
    await tick();

    expect(tab.conflict).toBe("error");
    expect(tab.conflictMessage).toContain("permission denied");
    expect(serialize(tab)).toContain("One");
  });

  it("never blanks the document for content it cannot parse", async () => {
    const { watcher, readTextFile, fire } = setup({ parse: () => null });
    const tab = makeTab(new TabManager(), "# One\n");
    watcher.arm(tab, PATH, "# One\n");

    readTextFile.mockResolvedValue("whatever");
    fire();
    await tick();

    expect(tab.conflict).toBe("error");
    expect(serialize(tab)).toContain("One");
  });

  it("refreshes both source-mode drafts", async () => {
    const { watcher, readTextFile, fire } = setup();
    const tab = makeTab(new TabManager(), "# One\n");
    tab.toggleSourceMode();
    expect(tab.isDirty()).toBe(false);
    watcher.arm(tab, PATH, "# One\n");

    readTextFile.mockResolvedValue("# Two\n");
    fire();
    await tick();

    expect(tab.getSourceDraft()).toContain("Two");
    expect(tab.isDirty()).toBe(false);
    expect(tab.sourceMode).toBe(true);
  });

  it("does not reload while a modal is open, but marks the tab", async () => {
    const { watcher, readTextFile, fire } = setup({ isBlocked: () => true });
    const tab = makeTab(new TabManager(), "# One\n");
    watcher.arm(tab, PATH, "# One\n");

    readTextFile.mockResolvedValue("# Two\n");
    fire();
    await tick();

    expect(tab.conflict).toBe("changed");
    expect(serialize(tab)).toContain("One");
  });
});

describe("FileWatcher lifecycle", () => {
  it("retargets from the old path to the new one", async () => {
    const { watcher, readTextFile, unwatch, fire } = setup();
    const tab = makeTab(new TabManager(), "# One\n");
    watcher.arm(tab, "/tmp/old.md", "# One\n");
    await tick(0);

    watcher.retarget(tab, "/tmp/new.md", "# One\n");
    expect(unwatch).toHaveBeenCalledTimes(1);

    readTextFile.mockResolvedValue("# From new\n");
    fire("/tmp/old.md");
    await tick();
    expect(readTextFile).not.toHaveBeenCalled();

    fire("/tmp/new.md");
    await tick();
    expect(serialize(tab)).toContain("From new");
  });

  it("stops watching when the tab is disarmed", async () => {
    const { watcher, readTextFile, unwatch, fire } = setup();
    const tab = makeTab(new TabManager(), "# One\n");
    watcher.arm(tab, PATH, "# One\n");
    await tick(0);

    watcher.disarm(tab.id);
    expect(unwatch).toHaveBeenCalledTimes(1);

    fire();
    await tick();
    expect(readTextFile).not.toHaveBeenCalled();
  });

  it("drops a pending debounce timer on close", async () => {
    const { watcher, readTextFile, fire } = setup();
    const tab = makeTab(new TabManager(), "# One\n");
    watcher.arm(tab, PATH, "# One\n");
    await tick(0);

    fire();
    watcher.disarm(tab.id);
    await tick(1000);

    expect(readTextFile).not.toHaveBeenCalled();
  });

  it("keeps the tab usable when watch() throws", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { watcher, watch } = setup();
    watch.mockRejectedValue(new Error("watch not allowed"));
    const tab = makeTab(new TabManager(), "# One\n");

    expect(() => watcher.arm(tab, PATH, "# One\n")).not.toThrow();
    await tick(0);

    expect(tab.conflict).toBe("none");
    expect(warn).toHaveBeenCalled();
  });

  it("shares one watcher between two tabs on the same path", async () => {
    const { watcher, watch, readTextFile, fire } = setup();
    const manager = new TabManager();
    const first = makeTab(manager, "# One\n");
    const second = makeTab(manager, "# One\n");
    watcher.arm(first, PATH, "# One\n");
    watcher.arm(second, PATH, "# One\n");
    await tick(0);

    expect(watch).toHaveBeenCalledTimes(1);

    readTextFile.mockResolvedValue("# Two\n");
    fire();
    await tick();
    expect(serialize(first)).toContain("Two");
    expect(serialize(second)).toContain("Two");
  });
});

describe("FileWatcher manual reload", () => {
  it("reloads a dirty tab when the user asked for it", async () => {
    const { watcher, readTextFile } = setup();
    const tab = makeTab(new TabManager(), "# One\n");
    tab.view!.dispatch(tab.view!.state.tr.insertText("edit ", 1));
    expect(tab.isDirty()).toBe(true);

    readTextFile.mockResolvedValue("# Two\n");
    await expect(watcher.reload(tab)).resolves.toBe(true);

    expect(serialize(tab)).toContain("Two");
    expect(tab.isDirty()).toBe(false);
    expect(tab.conflict).toBe("none");
  });

  it("reports a missing file as a removed conflict", async () => {
    const { watcher, readTextFile } = setup();
    const tab = makeTab(new TabManager(), "# One\n");
    readTextFile.mockRejectedValue(new Error("ENOENT"));

    await expect(watcher.reload(tab)).resolves.toBe(false);
    expect(tab.conflict).toBe("removed");
  });

  it("does nothing for an untitled tab", async () => {
    const { watcher, readTextFile } = setup();
    const doc = parseMarkdown("# One\n");
    const tab = new TabManager().createTab(doc, null);

    await expect(watcher.reload(tab)).resolves.toBe(false);
    expect(readTextFile).not.toHaveBeenCalled();
  });
});
