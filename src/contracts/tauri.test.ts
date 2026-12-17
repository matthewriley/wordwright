// @vitest-environment jsdom
// Dependency-contract test (spec 012) for every @tauri-apps package the app
// declares. This asserts the imported symbol still exists and is callable;
// the argument-shape half of the contract is asserted at each call site in
// file-operations.test.ts, menu.test.ts, updater.test.ts and os-file-open.test.ts
// (the typed mocks in `src/test/tauri-mocks.ts` fail to compile if a
// signature moves).
import { describe, expect, it } from "vitest";
import * as dialog from "@tauri-apps/plugin-dialog";
import * as fs from "@tauri-apps/plugin-fs";
import * as os from "@tauri-apps/plugin-os";
import * as process from "@tauri-apps/plugin-process";
import * as updater from "@tauri-apps/plugin-updater";
import * as opener from "@tauri-apps/plugin-opener";
import * as app from "@tauri-apps/api/app";
import * as windowApi from "@tauri-apps/api/window";
import * as menu from "@tauri-apps/api/menu";
import * as core from "@tauri-apps/api/core";
import * as event from "@tauri-apps/api/event";

function expectCallable(value: unknown, name: string) {
  expect(typeof value, name).toBe("function");
}

describe("@tauri-apps surface", () => {
  it("exposes the dialog, fs, os, process and updater symbols", () => {
    expectCallable(dialog.open, "dialog.open");
    expectCallable(dialog.save, "dialog.save");
    expectCallable(dialog.message, "dialog.message");
    expectCallable(fs.readTextFile, "fs.readTextFile");
    expectCallable(fs.writeTextFile, "fs.writeTextFile");
    // Spec 016: DOCX export writes a Uint8Array.
    expectCallable(fs.writeFile, "fs.writeFile");
    // Spec 015: the live-reload surface. The disposer watchImmediate
    // resolves to is what calls the unwatch command, so that is the whole
    // surface — this plugin version exports no standalone unwatch.
    expectCallable(fs.watchImmediate, "fs.watchImmediate");
    expectCallable(os.platform, "os.platform");
    expectCallable(process.relaunch, "process.relaunch");
    expectCallable(updater.check, "updater.check");
  });

  it("exposes the api symbols and menu constructors", () => {
    expectCallable(app.getVersion, "app.getVersion");
    expectCallable(windowApi.getCurrentWindow, "window.getCurrentWindow");
    expectCallable(core.invoke, "core.invoke");
    expectCallable(core.isTauri, "core.isTauri");
    expectCallable(event.listen, "event.listen");
    expectCallable(menu.Menu, "menu.Menu");
    expectCallable(menu.Submenu, "menu.Submenu");
    expect(menu.Menu.new).toBeTypeOf("function");
    expect(menu.Submenu.new).toBeTypeOf("function");
  });

  it("exposes the opener plugin that external links are opened through", () => {
    expectCallable(opener.openUrl, "opener.openUrl");
    expectCallable(opener.openPath, "opener.openPath");
  });
});
