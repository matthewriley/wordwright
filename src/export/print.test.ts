// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", async () => (await import("../test/tauri-mocks")).core);
vi.mock("@tauri-apps/plugin-os", async () => (await import("../test/tauri-mocks")).os);

import { core, resetTauriMocks } from "../test/tauri-mocks";
import { mountPrintSurface, printDocument, PRINT_SURFACE_ID, TEARDOWN_TIMEOUT_MS } from "./print";
import { tabManager, type Document } from "../editor/store";
import { createEditorView, parseMarkdown } from "../test/fixtures";

// The native panel itself cannot be exercised in jsdom; what is tested here
// is the surface it prints and the teardown contract around it (spec 016).

function activeTab(markdown: string, path: string | null = "/tmp/note.md"): Document {
  const doc = parseMarkdown(markdown);
  const tab = tabManager.createTab(doc, path);
  const mounted = createEditorView(doc);
  tab.setView(mounted.view);
  return tab;
}

beforeEach(() => {
  resetTauriMocks();
  core.invoke.mockResolvedValue(undefined);
  // Deterministic layout wait: the module awaits two frames, and jsdom's
  // requestAnimationFrame is timer-backed.
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
    cb(0);
    return 0;
  });
  document.title = "app title";
  tabManager.documents.length = 0;
  tabManager.activeId = null;
});

afterEach(() => {
  vi.unstubAllGlobals();
  document.getElementById(PRINT_SURFACE_ID)?.remove();
});

describe("print surface", () => {
  it("serializes the live document, including headings, tables and task items", () => {
    const tab = activeTab("# Title\n\n- [x] done\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n");
    const mounted = mountPrintSurface(tab);
    const html = mounted.surface.innerHTML;

    expect(html).toContain("<h1>Title</h1>");
    expect(html).toContain("data-task");
    expect(html).toContain("<table>");
    mounted.remove();
  });

  it("mounts outside #root so the app chrome cannot reach the page", () => {
    const root = document.createElement("div");
    root.id = "root";
    document.body.appendChild(root);

    const tab = activeTab("# Title\n");
    const mounted = mountPrintSurface(tab);

    expect(document.getElementById(PRINT_SURFACE_ID)?.parentElement).toBe(document.body);
    expect(root.contains(mounted.surface)).toBe(false);
    mounted.remove();
    root.remove();
  });

  it("exports unsaved edits, not the file on disk", () => {
    const tab = activeTab("# One\n");
    tab.view!.dispatch(tab.view!.state.tr.insertText("edited ", 1));

    const mounted = mountPrintSurface(tab);
    expect(mounted.surface.innerHTML).toContain("edited");
    mounted.remove();
  });
});

describe("printDocument", () => {
  it("sets the document title for the panel and restores it after printing", async () => {
    const tab = activeTab("# Title\n");
    const printed = printDocument(tab);

    await expect(printed).resolves.toBeUndefined();
    expect(core.invoke).toHaveBeenCalledWith("print_webview");
    // Still mounted: the panel may be detached, so teardown waits for
    // afterprint or the timeout (never for the invoke alone).
    expect(document.getElementById(PRINT_SURFACE_ID)).not.toBeNull();
    expect(document.title).toBe("note.md");

    document.dispatchEvent(new Event("afterprint"));

    expect(document.title).toBe("app title");
    expect(document.getElementById(PRINT_SURFACE_ID)).toBeNull();
  });

  it("tears the surface down on the timeout when afterprint never fires", async () => {
    // Only the teardown timer is faked: vitest's fake timers also replace
    // requestAnimationFrame, and the module awaits two frames before printing.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const tab = activeTab("# Title\n");
      await printDocument(tab);
      expect(document.getElementById(PRINT_SURFACE_ID)).not.toBeNull();

      vi.advanceTimersByTime(TEARDOWN_TIMEOUT_MS);

      expect(document.getElementById(PRINT_SURFACE_ID)).toBeNull();
      expect(document.title).toBe("app title");
    } finally {
      vi.useRealTimers();
    }
  });

  it("restores the title and removes the surface when the print command fails", async () => {
    core.invoke.mockRejectedValue(new Error("no print service"));
    const tab = activeTab("# Title\n");

    await expect(printDocument(tab)).rejects.toThrow("no print service");

    expect(document.title).toBe("app title");
    expect(document.getElementById(PRINT_SURFACE_ID)).toBeNull();
  });
});
