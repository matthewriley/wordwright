// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import type { Node as PMNode } from "prosemirror-model";
import { parseMarkdown } from "../test/fixtures";
import {
  proseMirrorSelectionToSource,
  sourceSelectionToProseMirror,
} from "./selection-mapping";

function findTextSelection(doc: PMNode, needle: string): { from: number; to: number } {
  let found: { from: number; to: number } | null = null;
  doc.descendants((node, pos) => {
    if (found) return false;
    if (!node.isText || !node.text) return true;
    const index = node.text.indexOf(needle);
    if (index === -1) return true;
    found = { from: pos + index, to: pos + index + needle.length };
    return false;
  });
  if (!found) throw new Error(`text "${needle}" not found`);
  return found;
}

describe("selection mapping", () => {
  it("maps a ProseMirror selection in a formatted paragraph to markdown offsets", () => {
    const markdown = "# Title\n\nSome **bold** text\n";
    const doc = parseMarkdown(markdown);
    const bold = findTextSelection(doc, "bold");

    const source = proseMirrorSelectionToSource(doc, markdown, bold);

    expect(source).toEqual({
      start: markdown.indexOf("bold"),
      end: markdown.indexOf("bold") + 4,
    });
  });

  it("maps the same source selection back to the exact ProseMirror range", () => {
    const markdown = "# Title\n\nSome **bold** text\n";
    const doc = parseMarkdown(markdown);
    const bold = findTextSelection(doc, "bold");

    const mapped = sourceSelectionToProseMirror(doc, markdown, {
      start: markdown.indexOf("bold"),
      end: markdown.indexOf("bold") + 4,
    });

    expect(mapped).toEqual(bold);
  });

  it("maps a caret inside a later paragraph on both sides", () => {
    const markdown = "# Title\n\nFirst paragraph.\n\nSecond paragraph.\n";
    const doc = parseMarkdown(markdown);
    const selection = findTextSelection(doc, "Second");
    const expectedOffset = markdown.indexOf("Second");
    const caret = { from: selection.from + 2, to: selection.from + 2 };

    const source = proseMirrorSelectionToSource(doc, markdown, caret);
    expect(source).toEqual({ start: expectedOffset + 2, end: expectedOffset + 2 });

    expect(sourceSelectionToProseMirror(doc, markdown, source)).toEqual(caret);
  });

  it("handles escaped punctuation in text nodes", () => {
    const markdown = "a\\*b and more\n";
    const doc = parseMarkdown(markdown);
    const selection = findTextSelection(doc, "*b");
    const starOffset = markdown.indexOf("*");

    const source = proseMirrorSelectionToSource(doc, markdown, selection);
    expect(source).toEqual({ start: starOffset, end: starOffset + 2 });
    expect(
      sourceSelectionToProseMirror(doc, markdown, { start: starOffset, end: starOffset + 2 }),
    ).toEqual(selection);

    // Selecting only the escaped character should not include its backslash.
    const plain = findTextSelection(doc, "a");
    expect(proseMirrorSelectionToSource(doc, markdown, plain)).toEqual({ start: 0, end: 1 });
  });

  it("maps selections in lists and blockquotes", () => {
    const markdown = "# Title\n\n- one\n- two\n\n> quoted text\n";
    const doc = parseMarkdown(markdown);
    const selection = findTextSelection(doc, "two");
    const expectedStart = markdown.indexOf("two");

    const source = proseMirrorSelectionToSource(doc, markdown, selection);
    expect(source).toEqual({ start: expectedStart, end: expectedStart + 3 });
    expect(sourceSelectionToProseMirror(doc, markdown, source)).toEqual(selection);
  });

  it("uses the edited source draft's offsets when mapping back", () => {
    const draft = "Intro\n\n**newly added** tail\n";
    const doc = parseMarkdown(draft);
    const range = { start: draft.indexOf("newly"), end: draft.indexOf("newly") + 5 };

    const mapped = sourceSelectionToProseMirror(doc, draft, range);

    expect(mapped).toEqual(findTextSelection(doc, "newly"));
  });
});
