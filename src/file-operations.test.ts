// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/plugin-dialog", async () => (await import("./test/tauri-mocks")).dialog);
vi.mock("@tauri-apps/plugin-fs", async () => (await import("./test/tauri-mocks")).fs);
vi.mock("@tauri-apps/api/window", async () => (await import("./test/tauri-mocks")).windowApi);
// The discard prompt is UI; these tests drive its answer directly.
vi.mock("./editor/ConfirmDiscardModal", () => ({ confirmDiscardChanges: vi.fn() }));

import { dialog, fs, tauriWindow, resetTauriMocks } from "./test/tauri-mocks";
import { confirmDiscardChanges } from "./editor/ConfirmDiscardModal";
import { tabManager, type Document } from "./editor/store";
import { createEditorView, parseMarkdown } from "./test/fixtures";
import { openFile, openFileByPath, requestCloseTab, saveFile, saveFileAs } from "./file-operations";

const confirmDiscard = vi.mocked(confirmDiscardChanges);

function setupTab(markdown = "# Title\n"): { tab: Document; destroy(): void } {
  const doc = parseMarkdown(markdown);
  const tab = tabManager.createTab(doc, null);
  const mounted = createEditorView(doc);
  tab.setView(mounted.view);
  return { tab, destroy: mounted.destroy };
}

beforeEach(() => {
  resetTauriMocks();
  confirmDiscard.mockReset();
  tabManager.documents.length = 0;
  tabManager.activeId = null;
});

describe("saveFileAs", () => {
  it("appends .md when the chosen path has no markdown extension", async () => {
    dialog.save.mockResolvedValue("/tmp/note");
    const { tab } = setupTab();
    await expect(saveFileAs(tab)).resolves.toBe(true);
    expect(fs.writeTextFile).toHaveBeenCalledWith("/tmp/note.md", expect.stringContaining("# Title"));
    expect(tab.filePath).toBe("/tmp/note.md");
  });

  it("keeps .md and .markdown extensions case-insensitively", async () => {
    for (const path of ["/tmp/NOTE.MD", "/tmp/note.markdown", "/tmp/Note.Markdown"]) {
      resetTauriMocks();
      dialog.save.mockResolvedValue(path);
      const { tab } = setupTab();
      await saveFileAs(tab);
      expect(fs.writeTextFile).toHaveBeenCalledWith(path, expect.any(String));
    }
  });

  it("writes nothing and returns false when the dialog is cancelled", async () => {
    dialog.save.mockResolvedValue(null);
    const { tab } = setupTab();
    await expect(saveFileAs(tab)).resolves.toBe(false);
    expect(fs.writeTextFile).not.toHaveBeenCalled();
    expect(tab.filePath).toBeNull();
  });

  it("reports a write failure and leaves the tab dirty", async () => {
    dialog.save.mockResolvedValue("/tmp/note.md");
    fs.writeTextFile.mockRejectedValue(new Error("disk full"));
    const { tab } = setupTab();
    tab.view!.dispatch(tab.view!.state.tr.insertText("x", 1));

    await expect(saveFileAs(tab)).resolves.toBe(false);
    expect(dialog.message).toHaveBeenCalledWith(expect.stringContaining("Save failed"), {
      title: "Wordwright",
      kind: "error",
    });
    expect(tab.isDirty()).toBe(true);
  });
});

describe("saveFile", () => {
  it("delegates an untitled tab to Save As", async () => {
    dialog.save.mockResolvedValue("/tmp/first");
    const { tab } = setupTab();
    await expect(saveFile(tab)).resolves.toBe(true);
    expect(dialog.save).toHaveBeenCalled();
    expect(fs.writeTextFile).toHaveBeenCalledWith("/tmp/first.md", expect.any(String));
  });

  it("writes the serialized doc to the tracked path and marks it saved", async () => {
    const { tab } = setupTab("# Original\n");
    tab.markSaved("/tmp/tracked.md", tab.view!.state.doc);
    tab.view!.dispatch(tab.view!.state.tr.insertText("edited ", 1));
    expect(tab.isDirty()).toBe(true);

    await expect(saveFile(tab)).resolves.toBe(true);
    expect(fs.writeTextFile).toHaveBeenCalledWith("/tmp/tracked.md", expect.stringContaining("edited"));
    expect(tab.isDirty()).toBe(false);
  });
});

describe("opening files", () => {
  it("parses the file and creates a tab", async () => {
    dialog.open.mockResolvedValue("/tmp/welcome.md");
    fs.readTextFile.mockResolvedValue("# Opened\n");
    await openFile();

    expect(fs.readTextFile).toHaveBeenCalledWith("/tmp/welcome.md");
    expect(tabManager.documents).toHaveLength(1);
    expect(tabManager.documents[0].filePath).toBe("/tmp/welcome.md");
    expect(tabManager.documents[0].title).toBe("welcome.md");
  });

  it("reports a read failure and creates no tab", async () => {
    dialog.open.mockResolvedValue("/tmp/missing.md");
    fs.readTextFile.mockRejectedValue(new Error("nope"));
    await openFile();

    expect(tabManager.documents).toHaveLength(0);
    expect(dialog.message).toHaveBeenCalledWith(expect.stringContaining("Open failed"), {
      title: "Wordwright",
      kind: "error",
    });
  });

  it("opens a path handed over by the OS", async () => {
    fs.readTextFile.mockResolvedValue("by path\n");
    await openFileByPath("/tmp/by-path.md");
    expect(tabManager.documents.map((tab) => tab.filePath)).toEqual(["/tmp/by-path.md"]);
  });
});

describe("requestCloseTab", () => {
  it("closes a clean tab without prompting", async () => {
    const { tab } = setupTab();
    await expect(requestCloseTab(tab.id)).resolves.toBe(true);
    expect(confirmDiscard).not.toHaveBeenCalled();
    expect(tabManager.documents).toHaveLength(0);
    expect(tauriWindow.close).toHaveBeenCalledTimes(1);
  });

  it("keeps the tab when the user cancels", async () => {
    const { tab } = setupTab();
    tab.view!.dispatch(tab.view!.state.tr.insertText("x", 1));
    confirmDiscard.mockResolvedValue("cancel");

    await expect(requestCloseTab(tab.id)).resolves.toBe(false);
    expect(tabManager.documents).toHaveLength(1);
    expect(tauriWindow.close).not.toHaveBeenCalled();
  });

  it("closes without saving when the user discards", async () => {
    const { tab } = setupTab();
    tab.view!.dispatch(tab.view!.state.tr.insertText("x", 1));
    confirmDiscard.mockResolvedValue("dontSave");

    await expect(requestCloseTab(tab.id)).resolves.toBe(true);
    expect(fs.writeTextFile).not.toHaveBeenCalled();
    expect(tabManager.documents).toHaveLength(0);
  });

  it("saves before closing when the user chooses save", async () => {
    dialog.save.mockResolvedValue("/tmp/closing.md");
    const { tab } = setupTab();
    tab.view!.dispatch(tab.view!.state.tr.insertText("x", 1));
    confirmDiscard.mockResolvedValue("save");

    await expect(requestCloseTab(tab.id)).resolves.toBe(true);
    expect(fs.writeTextFile).toHaveBeenCalledWith("/tmp/closing.md", expect.any(String));
    expect(tabManager.documents).toHaveLength(0);
  });

  it("aborts the close when the save fails", async () => {
    dialog.save.mockResolvedValue("/tmp/closing.md");
    fs.writeTextFile.mockRejectedValue(new Error("read-only"));
    const { tab } = setupTab();
    tab.view!.dispatch(tab.view!.state.tr.insertText("x", 1));
    confirmDiscard.mockResolvedValue("save");

    await expect(requestCloseTab(tab.id)).resolves.toBe(false);
    expect(tabManager.documents).toHaveLength(1);
  });
});
