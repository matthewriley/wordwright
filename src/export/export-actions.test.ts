// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { strFromU8, unzipSync } from "fflate";

vi.mock("@tauri-apps/plugin-dialog", async () => (await import("../test/tauri-mocks")).dialog);
vi.mock("@tauri-apps/plugin-fs", async () => (await import("../test/tauri-mocks")).fs);
vi.mock("@tauri-apps/plugin-os", async () => (await import("../test/tauri-mocks")).os);
// The print module is exercised by print.test.ts; here only the wiring.
vi.mock("./print", () => ({ printDocument: vi.fn(async () => {}) }));

import { dialog, fs, resetTauriMocks } from "../test/tauri-mocks";
import { exportToDocx, exportToPdf } from "./export-actions";
import { tabManager, type Document } from "../editor/store";
import { createEditorView, parseMarkdown } from "../test/fixtures";
import { printDocument } from "./print";

// Spec 016's menu actions: the dialog, the bytes written, and the promise
// that nothing about the tab changes.

function activeTab(markdown: string, path: string | null = "/tmp/note.md"): Document {
  const doc = parseMarkdown(markdown);
  const tab = tabManager.createTab(doc, path);
  const mounted = createEditorView(doc);
  tab.setView(mounted.view);
  return tab;
}

function writtenDocumentXml(): string {
  const bytes = vi.mocked(fs.writeFile).mock.calls[0][1] as Uint8Array;
  return strFromU8(unzipSync(bytes)["word/document.xml"]);
}

beforeEach(() => {
  resetTauriMocks();
  vi.mocked(printDocument).mockClear();
  tabManager.documents.length = 0;
  tabManager.activeId = null;
});

describe("exportToDocx", () => {
  it("offers only the docx filter and defaults to the document's name", async () => {
    dialog.save.mockResolvedValue("/tmp/note.docx");
    activeTab("# Title\n");

    await exportToDocx(tabManager.documents[0]);

    expect(dialog.save).toHaveBeenCalledWith(
      expect.objectContaining({
        filters: [{ name: "Word Document", extensions: ["docx"] }],
        defaultPath: "note.docx",
      }),
    );
  });

  it("appends .docx when the chosen path lacks it, case-insensitively", async () => {
    for (const [chosen, expected] of [
      ["/tmp/report", "/tmp/report.docx"],
      ["/tmp/report.DOCX", "/tmp/report.DOCX"],
    ] as const) {
      resetTauriMocks();
      dialog.save.mockResolvedValue(chosen);
      activeTab("# Title\n");

      await exportToDocx(tabManager.documents[0]);

      expect(fs.writeFile).toHaveBeenCalledWith(expected, expect.any(Uint8Array));
      tabManager.documents.length = 0;
    }
  });

  it("writes a zip of OOXML parts", async () => {
    dialog.save.mockResolvedValue("/tmp/note.docx");
    activeTab("# Title\n");

    await exportToDocx(tabManager.documents[0]);

    const bytes = vi.mocked(fs.writeFile).mock.calls[0][1] as Uint8Array;
    expect(bytes).toBeInstanceOf(Uint8Array);
    expect(Object.keys(unzipSync(bytes))).toContain("word/document.xml");
    expect(writtenDocumentXml()).toContain("Title");
  });

  it("writes nothing and leaves the tab alone when the dialog is cancelled", async () => {
    dialog.save.mockResolvedValue(null);
    const tab = activeTab("# Title\n");
    const before = tab.view!.state.doc;

    await exportToDocx(tab);

    expect(fs.writeFile).not.toHaveBeenCalled();
    expect(tab.view!.state.doc).toBe(before);
    expect(tab.isDirty()).toBe(false);
    expect(tab.filePath).toBe("/tmp/note.md");
  });

  it("exports unsaved edits from a dirty tab", async () => {
    dialog.save.mockResolvedValue("/tmp/note.docx");
    const tab = activeTab("# One\n");
    tab.view!.dispatch(tab.view!.state.tr.insertText("edited ", 1));
    expect(tab.isDirty()).toBe(true);

    await exportToDocx(tab);

    expect(writtenDocumentXml()).toContain("edited");
    // Export is read-only: still dirty, still the same path (rule 3).
    expect(tab.isDirty()).toBe(true);
    expect(tab.filePath).toBe("/tmp/note.md");
  });

  it("exports an untitled tab without a path", async () => {
    dialog.save.mockResolvedValue("/tmp/untitled-1.docx");
    const tab = activeTab("# Draft\n", null);

    await exportToDocx(tab);

    expect(dialog.save).toHaveBeenCalledWith(expect.objectContaining({ defaultPath: "untitled-1.docx" }));
    expect(fs.writeFile).toHaveBeenCalled();
    expect(tab.filePath).toBeNull();
  });

  it("reports a write failure through the error dialog", async () => {
    dialog.save.mockResolvedValue("/tmp/note.docx");
    fs.writeFile.mockRejectedValue(new Error("disk full"));
    const tab = activeTab("# Title\n");

    await exportToDocx(tab);

    expect(dialog.message).toHaveBeenCalledWith(expect.stringContaining("Export to DOCX failed"), {
      title: "Wordwright",
      kind: "error",
    });
  });
});

describe("exportToPdf", () => {
  it("prints the active tab through the print module", async () => {
    const tab = activeTab("# Title\n");

    await exportToPdf(tab);

    expect(printDocument).toHaveBeenCalledWith(tab);
  });

  it("reports a print failure through the error dialog", async () => {
    vi.mocked(printDocument).mockRejectedValueOnce(new Error("no panel"));
    const tab = activeTab("# Title\n");

    await exportToPdf(tab);

    expect(dialog.message).toHaveBeenCalledWith(expect.stringContaining("Export to PDF failed"), {
      title: "Wordwright",
      kind: "error",
    });
  });

  it("does nothing for a tab with no editor", async () => {
    const doc = parseMarkdown("# Title\n");
    const tab = tabManager.createTab(doc, null); // no view attached

    await exportToPdf(tab);
    await exportToDocx(tab);

    expect(printDocument).not.toHaveBeenCalled();
    expect(dialog.save).not.toHaveBeenCalled();
  });
});
