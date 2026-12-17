import type { Mark } from "prosemirror-model";

// Spec 016's DOCX mapping: ProseMirror nodes and marks to
// WordprocessingML. Pure string building — no DOM, no Tauri — so it is
// testable in the node environment and cannot accidentally depend on the
// editor's rendered HTML. Every value that comes from the document goes
// through escapeXml: Word rejects a package outright when a raw control
// character slips in, rather than repairing it.

/**
 * Escapes text for XML and strips characters XML 1.0 forbids.
 *
 * Only tab, newline and carriage return survive from the C0 range; the rest
 * (and the C1 range) are dropped. `"` is escaped because attribute values
 * and w:t both flow through here.
 */
export function escapeXml(text: string): string {
  return text
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const FONT_BODY = "Calibri";
const FONT_CODE = "Consolas";

/** A `<w:r>` holding one text node, with tabs and newlines as Word elements. */
export function textRun(text: string, marks: readonly Mark[] = []): string {
  const properties = runProperties(marks);
  const pieces: string[] = [];
  for (const part of text.split(/(\t|\r\n|\r|\n)/)) {
    if (part === "") continue;
    if (part === "\t") pieces.push("<w:tab/>");
    else if (part === "\n" || part === "\r" || part === "\r\n") pieces.push("<w:br/>");
    else pieces.push(`<w:t xml:space="preserve">${escapeXml(part)}</w:t>`);
  }
  return `<w:r>${properties}${pieces.join("")}</w:r>`;
}

function runProperties(marks: readonly Mark[]): string {
  const names = new Set(marks.map((mark) => mark.type.name));
  const props: string[] = [];
  if (names.has("code")) props.push(`<w:rStyle w:val="InlineCode"/>`);
  if (names.has("strong")) props.push("<w:b/>");
  if (names.has("em")) props.push("<w:i/>");
  if (names.has("strikethrough")) props.push("<w:strike/>");
  if (names.has("link")) props.push(`<w:rStyle w:val="Hyperlink"/>`);
  return props.length ? `<w:rPr>${props.join("")}</w:rPr>` : "";
}

export interface ParagraphOptions {
  style?: string;
  /** Numbering instance (see docx.ts's numbering builder). */
  numId?: number;
  /** List nesting depth, 0-based. */
  ilvl?: number;
  /** Cell/paragraph alignment: "left" | "center" | "right". */
  alignment?: string | null;
  /** Left indent in twips, for nested blockquotes. */
  indentLeft?: number;
  /** Bottom border, for horizontal rules. */
  bottomBorder?: boolean;
}

export function paragraph(inline: string, options: ParagraphOptions = {}): string {
  const props: string[] = [];
  if (options.style) props.push(`<w:pStyle w:val="${options.style}"/>`);
  if (options.numId !== undefined) {
    props.push(
      `<w:numPr><w:ilvl w:val="${options.ilvl ?? 0}"/><w:numId w:val="${options.numId}"/></w:numPr>`,
    );
  }
  if (options.alignment) props.push(`<w:jc w:val="${options.alignment}"/>`);
  if (options.indentLeft) props.push(`<w:ind w:left="${options.indentLeft}"/>`);
  if (options.bottomBorder) {
    props.push(`<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="D1D9E0"/></w:pBdr>`);
  }
  const pPr = props.length ? `<w:pPr>${props.join("")}</w:pPr>` : "";
  return `<w:p>${pPr}${inline}</w:p>`;
}

export const BODY_FONT = FONT_BODY;
export const CODE_FONT = FONT_CODE;
