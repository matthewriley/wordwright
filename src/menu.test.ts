// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/menu", async () => (await import("./test/tauri-mocks")).menuApi);
vi.mock("@tauri-apps/api/window", async () => (await import("./test/tauri-mocks")).windowApi);
vi.mock("@tauri-apps/api/app", async () => (await import("./test/tauri-mocks")).app);
vi.mock("@tauri-apps/plugin-os", async () => (await import("./test/tauri-mocks")).os);
vi.mock("@tauri-apps/plugin-dialog", async () => (await import("./test/tauri-mocks")).dialog);
vi.mock("@tauri-apps/plugin-fs", async () => (await import("./test/tauri-mocks")).fs);
vi.mock("@tauri-apps/plugin-updater", async () => (await import("./test/tauri-mocks")).updater);
vi.mock("@tauri-apps/plugin-process", async () => (await import("./test/tauri-mocks")).process);

import { menuRecords, os, resetTauriMocks } from "./test/tauri-mocks";
import { buildAppMenu } from "./menu";
import { FORMAT_SHORTCUTS } from "./editor/format-shortcuts";
import { tabManager } from "./editor/store";
import { createEditorView, parseMarkdown } from "./test/fixtures";
import { TextSelection } from "prosemirror-state";

interface MenuItemLike {
  id?: string;
  text?: string;
  accelerator?: string;
  action?: () => void;
}

function submenu(text: string) {
  return menuRecords.find((record) => record.kind === "submenu" && record.text === text);
}

function item(submenuText: string, id: string): MenuItemLike {
  const record = submenu(submenuText);
  expect(record, `missing ${submenuText} submenu`).toBeDefined();
  const found = (record!.items as MenuItemLike[]).find((candidate) => candidate.id === id);
  expect(found, `missing ${id} in ${submenuText}`).toBeDefined();
  return found!;
}

function resetTabs() {
  tabManager.documents.length = 0;
  tabManager.activeId = null;
}

function activeTab(markdown: string, from = 1, to = 6) {
  const doc = parseMarkdown(markdown);
  const tab = tabManager.createTab(doc, null);
  const mounted = createEditorView(doc);
  tab.setView(mounted.view);
  mounted.view.dispatch(mounted.view.state.tr.setSelection(TextSelection.create(mounted.view.state.doc, from, to)));
  return { tab, view: mounted.view };
}

describe("buildAppMenu", () => {
  it("gives every formatting action the shortcut table's accelerator", async () => {
    resetTauriMocks();
    resetTabs();
    await buildAppMenu();

    for (const shortcut of FORMAT_SHORTCUTS) {
      const formatItem = item("Format", `format-${shortcut.id}`);
      expect(formatItem.accelerator, shortcut.id).toBe(shortcut.accelerator);
    }
    // The Format menu's item order follows the table (separators aside).
    const formatIds = (submenu("Format")!.items as MenuItemLike[])
      .filter((candidate) => candidate.id?.startsWith("format-"))
      .map((candidate) => candidate.id!.replace("format-", ""));
    expect(formatIds).toEqual(FORMAT_SHORTCUTS.map((shortcut) => shortcut.id));
  });

  it("has the File menu's accelerators and the Edit/View entries", async () => {
    resetTauriMocks();
    resetTabs();
    await buildAppMenu();

    expect(item("File", "new").accelerator).toBe("CmdOrCtrl+N");
    expect(item("File", "open").accelerator).toBe("CmdOrCtrl+O");
    expect(item("File", "save").accelerator).toBe("CmdOrCtrl+S");
    expect(item("File", "save-as").accelerator).toBe("CmdOrCtrl+Shift+S");
    expect(item("Edit", "find").accelerator).toBe("CmdOrCtrl+F");
    expect(item("View", "source").accelerator).toBe("CmdOrCtrl+/");
  });

  it("builds the macOS app menu with Preferences before File", async () => {
    resetTauriMocks();
    resetTabs();
    os.platform.mockReturnValue("macos");
    await buildAppMenu();

    const topLevel = menuRecords.find((record) => record.kind === "menu")!;
    expect((topLevel.items as { text?: string }[])[0].text).toBe("Wordwright");
    expect(item("Wordwright", "preferences").accelerator).toBe("CmdOrCtrl+,");
  });

  it("puts Preferences in View on Windows, with no app menu", async () => {
    resetTauriMocks();
    resetTabs();
    os.platform.mockReturnValue("windows");
    await buildAppMenu();

    expect(menuRecords.find((record) => record.text === "Wordwright")).toBeUndefined();
    expect(item("View", "preferences").accelerator).toBe("CmdOrCtrl+,");
    expect(item("Help", "check-for-updates")).toBeDefined();
  });

  it("runs the same command as the toolbar for a formatting action", async () => {
    resetTauriMocks();
    resetTabs();
    await buildAppMenu();
    const { view } = activeTab("plain text\n", 1, 6);

    item("Format", "format-bold").action!();

    expect(view.state.doc.rangeHasMark(1, 6, view.state.schema.marks.strong)).toBe(true);
  });

  it("creates a tab from File > New", async () => {
    resetTauriMocks();
    resetTabs();
    await buildAppMenu();

    item("File", "new").action!();
    expect(tabManager.documents).toHaveLength(1);
  });

  it("toggles source mode from View > Source", async () => {
    resetTauriMocks();
    resetTabs();
    await buildAppMenu();
    const { tab } = activeTab("text\n");

    item("View", "source").action!();
    expect(tab.sourceMode).toBe(true);
  });
});
