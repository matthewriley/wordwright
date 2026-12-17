import { DOMSerializer } from "prosemirror-model";
import { invoke } from "@tauri-apps/api/core";
import { schema } from "../editor/schema";
import type { Document } from "../editor/store";

// Spec 016's PDF path: serialize the live document into a print-only surface,
// ask the webview to print it, and tear the surface down once the panel is
// done. Nothing here writes a file — the panel's "Save as PDF" does.
//
// DOMSerializer does not run node views, so a task item comes out as
// <li data-task="1" data-checked="…"> with no checkbox element and no
// .task-item-content wrapper. export.css draws the glyph from the attribute.

export const PRINT_SURFACE_ID = "print-surface";

/**
 * How long the surface outlives `invoke` if `afterprint` never fires.
 *
 * On macOS `printOperation` runs the panel modally, so the command resolves
 * once it closes; on Windows `window.print()` blocks the same way. The timer
 * therefore only covers platforms where `afterprint` is unreliable, and it
 * starts after the panel, not before — tearing the DOM down while the panel
 * is open is how you get a blank PDF.
 */
export const TEARDOWN_TIMEOUT_MS = 2000;

function nextFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

export interface PrintSurface {
  surface: HTMLElement;
  remove(): void;
}

/** Builds and mounts the print surface. Exported for the tests. */
export function mountPrintSurface(doc: Document): PrintSurface {
  const view = doc.view;
  if (!view) throw new Error("This tab has no editor to export.");

  const surface = document.createElement("div");
  surface.id = PRINT_SURFACE_ID;

  // #doc is the styling contract (editor.css). The surface deliberately
  // reuses the id rather than duplicating the rules: export.css only
  // overrides what differs on paper.
  const docEl = document.createElement("div");
  docEl.id = "doc";
  const fragment = DOMSerializer.fromSchema(schema).serializeFragment(view.state.doc.content);
  docEl.appendChild(fragment);
  surface.appendChild(docEl);

  // Outside #root on purpose: @media print hides #root and shows this, so
  // the app chrome (toolbar, tabs, status bar) cannot reach the page.
  document.body.appendChild(surface);

  return {
    surface,
    remove() {
      surface.remove();
    },
  };
}

/**
 * Prints the live document through the native panel. Resolves once the panel
 * has closed (or the command failed); rejects on a print error so the caller
 * can report it.
 */
export async function printDocument(doc: Document): Promise<void> {
  const mounted = mountPrintSurface(doc);
  const previousTitle = document.title;
  // Drives the default filename in the panel's save step (rule 15).
  document.title = doc.title;

  let timer: ReturnType<typeof setTimeout> | null = null;
  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    if (timer !== null) clearTimeout(timer);
    document.removeEventListener("afterprint", cleanup);
    mounted.remove();
    document.title = previousTitle;
  };

  try {
    // Two frames: one to apply the stylesheet/layout, one to be sure the
    // browser has painted before the native snapshot.
    await nextFrame();
    await nextFrame();
    document.addEventListener("afterprint", cleanup);
    await invoke("print_webview");
    // afterprint is unreliable on macOS, so the surface also expires on its
    // own; whichever happens first wins, and cleanup is idempotent.
    timer = setTimeout(cleanup, TEARDOWN_TIMEOUT_MS);
  } catch (error) {
    cleanup();
    throw error;
  }
}
