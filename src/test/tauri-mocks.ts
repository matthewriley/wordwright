// Hand-written test doubles for every `@tauri-apps` package the app imports
// (spec 012). A test file opts into one explicitly:
//
//   vi.mock("@tauri-apps/plugin-dialog", async () => {
//     const { dialog } = await import("../test/tauri-mocks");
//     return dialog;
//   });
//
// Per-file `vi.mock` (not a Vite alias) is the recorded Stage 1 decision:
// the contract suite in `src/contracts/` must import the real packages, and
// an alias would replace them too. Keeping the boundary in each test file
// also makes it obvious what is mocked.
//
// The spies are typed against the real modules' exported functions, so a
// changed signature fails to compile here rather than being swallowed by an
// untyped `vi.fn()`. Return values still have to be seeded by the test: the
// mock is about the call boundary, not about pretending to be the plugin.
import { vi } from "vitest";
import type * as apiApp from "@tauri-apps/api/app";
import type * as apiCore from "@tauri-apps/api/core";
import type * as apiEvent from "@tauri-apps/api/event";
import type * as pluginDialog from "@tauri-apps/plugin-dialog";
import type * as pluginFs from "@tauri-apps/plugin-fs";
import type * as pluginOpener from "@tauri-apps/plugin-opener";
import type * as pluginOs from "@tauri-apps/plugin-os";
import type * as pluginProcess from "@tauri-apps/plugin-process";
import type * as pluginUpdater from "@tauri-apps/plugin-updater";

export const dialog = {
  open: vi.fn<typeof pluginDialog.open>(),
  save: vi.fn<typeof pluginDialog.save>(),
  message: vi.fn<typeof pluginDialog.message>(),
  ask: vi.fn<typeof pluginDialog.ask>(),
};

export const fs = {
  readTextFile: vi.fn<typeof pluginFs.readTextFile>(),
  writeTextFile: vi.fn<typeof pluginFs.writeTextFile>(),
  // Spec 016: DOCX export writes bytes, not text.
  writeFile: vi.fn<typeof pluginFs.writeFile>(),
  // Spec 015. watchImmediate rather than watch: the app owns the debounce
  // (rule 5), so the plugin's own timer is not in the path. The function it
  // resolves to is the unwatch command, so there is no separate `unwatch`
  // export in this plugin version to mock.
  watchImmediate: vi.fn<typeof pluginFs.watchImmediate>(),
};

export const os = {
  platform: vi.fn<typeof pluginOs.platform>(() => "macos"),
};

export const opener = {
  openUrl: vi.fn<typeof pluginOpener.openUrl>(async () => {}),
  openPath: vi.fn<typeof pluginOpener.openPath>(async () => {}),
};

export const process = {
  relaunch: vi.fn<typeof pluginProcess.relaunch>(),
};

export const updater = {
  check: vi.fn<typeof pluginUpdater.check>(),
};

export const app = {
  getVersion: vi.fn<typeof apiApp.getVersion>(),
};

export const core = {
  invoke: vi.fn<typeof apiCore.invoke>(),
  isTauri: vi.fn<typeof apiCore.isTauri>(),
};

export const event = {
  listen: vi.fn<typeof apiEvent.listen>(),
};

/** The object `getCurrentWindow()` hands back — only the members the app uses. */
export const tauriWindow = {
  close: vi.fn(async () => {}),
  setTitle: vi.fn(async (_title: string) => {}),
  setTheme: vi.fn(async (_theme?: "light" | "dark" | null) => {}),
  onCloseRequested: vi.fn(async (_handler: (event: { preventDefault(): void }) => void | Promise<void>) => () => {}),
};

export const windowApi = {
  getCurrentWindow: vi.fn(() => tauriWindow),
};

export interface MockMenuRecord {
  kind: "menu" | "submenu";
  text?: string;
  items: unknown[];
  setAsAppMenu: ReturnType<typeof vi.fn>;
  setAsWindowMenu: ReturnType<typeof vi.fn>;
}

/** Every menu/submenu built through the mock, in creation order. */
export const menuRecords: MockMenuRecord[] = [];

function menuRecord(kind: "menu" | "submenu", text: string | undefined, items: unknown[]): MockMenuRecord {
  const record: MockMenuRecord = {
    kind,
    text,
    items,
    setAsAppMenu: vi.fn(async () => {}),
    setAsWindowMenu: vi.fn(async () => {}),
  };
  menuRecords.push(record);
  return record;
}

export const menuApi = {
  Menu: {
    new: vi.fn(async (options: { items: unknown[] }) => menuRecord("menu", undefined, options.items)),
  },
  Submenu: {
    new: vi.fn(async (options: { text: string; items: unknown[] }) => menuRecord("submenu", options.text, options.items)),
  },
};

/** Reset every double and re-seed the harmless defaults. Call in `beforeEach`. */
export function resetTauriMocks(): void {
  for (const group of [dialog, fs, os, opener, process, updater, app, core, event]) {
    for (const spy of Object.values(group)) spy.mockReset();
  }
  opener.openUrl.mockResolvedValue(undefined);
  opener.openPath.mockResolvedValue(undefined);
  // A watcher that arms successfully but never fires, unless a test seeds it.
  fs.watchImmediate.mockReset().mockResolvedValue(() => {});
  dialog.ask.mockReset().mockResolvedValue(false);
  tauriWindow.close.mockReset().mockResolvedValue(undefined);
  tauriWindow.setTitle.mockReset().mockResolvedValue(undefined);
  tauriWindow.setTheme.mockReset().mockResolvedValue(undefined);
  tauriWindow.onCloseRequested.mockReset().mockResolvedValue(() => {});
  windowApi.getCurrentWindow.mockReset().mockReturnValue(tauriWindow);

  menuApi.Menu.new.mockReset().mockImplementation(async (options: { items: unknown[] }) => menuRecord("menu", undefined, options.items));
  menuApi.Submenu.new.mockReset().mockImplementation(async (options: { text: string; items: unknown[] }) =>
    menuRecord("submenu", options.text, options.items),
  );
  menuRecords.length = 0;

  os.platform.mockReturnValue("macos");
  app.getVersion.mockResolvedValue("1.0.2");
  core.isTauri.mockReturnValue(true);
  core.invoke.mockResolvedValue([]);
  event.listen.mockResolvedValue(() => {});
  updater.check.mockResolvedValue(null);
}
