import { save, message } from "@tauri-apps/plugin-dialog";
import { writeFile } from "@tauri-apps/plugin-fs";
import { basename } from "../file-operations";
import type { Document } from "../editor/store";

// Spec 016's two menu actions. Both export the *live* document — an untitled
// tab and a tab with unsaved edits export exactly what is on screen — and
// neither touches savedDoc, the file path or the undo history (rule 3).
//
// The writers are imported dynamically on first use, so fflate and the OOXML
// builder stay out of the startup bundle (rule 12).

const DOCX_FILTERS = [{ name: "Word Document", extensions: ["docx"] }];

function ensureDocxExtension(path: string): string {
  return /\.docx$/i.test(path) ? path : `${path}.docx`;
}

/** The document's name without its markdown extension, for the dialog and dc:title. */
function documentName(tab: Document): string {
  const name = tab.filePath ? basename(tab.filePath) : tab.title;
  return name.replace(/\.(md|markdown)$/i, "");
}

async function reportError(action: string, error: unknown): Promise<void> {
  console.error(`${action} failed:`, error);
  await message(`${action} failed: ${error instanceof Error ? error.message : String(error)}`, {
    title: "Wordwright",
    kind: "error",
  });
}

/**
 * Export to PDF through the platform print panel. Resolves once the panel is
 * done; a cancelled panel is a silent no-op (rule 13).
 */
export async function exportToPdf(tab: Document): Promise<void> {
  if (!tab.view) return;
  try {
    const { printDocument } = await import("./print");
    await printDocument(tab);
  } catch (error) {
    await reportError("Export to PDF", error);
  }
}

/**
 * Export to DOCX: native save dialog, then the generated OOXML package.
 * A cancelled dialog writes nothing and changes nothing.
 */
export async function exportToDocx(tab: Document): Promise<void> {
  const view = tab.view;
  if (!view) return;

  const name = documentName(tab);
  try {
    const { buildDocx } = await import("./docx");
    const path = await save({
      title: "Export to DOCX",
      filters: DOCX_FILTERS,
      defaultPath: `${name}.docx`,
    });
    if (!path) return;

    // Built from view.state.doc, not from the file on disk (rule 2), and
    // built before the write so a failure leaves no partial file.
    const bytes = buildDocx(view.state.doc, name);
    await writeFile(ensureDocxExtension(path), bytes);
  } catch (error) {
    await reportError("Export to DOCX", error);
  }
}
