// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TextSelection } from "prosemirror-state";

vi.mock("@tauri-apps/plugin-opener", async () => (await import("../test/tauri-mocks")).opener);

import { opener, resetTauriMocks } from "../test/tauri-mocks";
import { classifyHref, findHeadingPosition, followHintText, followLink, slugifyHeading } from "./link-targets";
import { createEditorView, parseMarkdown } from "../test/fixtures";

beforeEach(() => {
  resetTauriMocks();
});

describe("classifyHref", () => {
  it("recognises the schemes the opener plugin allows", () => {
    expect(classifyHref("https://example.com/a?b=1")).toEqual({ kind: "external", url: "https://example.com/a?b=1" });
    expect(classifyHref("HTTP://example.com")).toEqual({ kind: "external", url: "HTTP://example.com" });
    expect(classifyHref("mailto:someone@example.com")).toEqual({ kind: "external", url: "mailto:someone@example.com" });
    expect(classifyHref("tel:+15550100")).toEqual({ kind: "external", url: "tel:+15550100" });
  });

  it("treats fragments as heading anchors, including '#' alone", () => {
    expect(classifyHref("#My-Heading")).toEqual({ kind: "anchor", slug: "My-Heading" });
    expect(classifyHref("#100%25-done")).toEqual({ kind: "anchor", slug: "100%-done" });
    expect(classifyHref("#")).toEqual({ kind: "anchor", slug: "" });
  });

  it("leaves relative file links and other schemes unsupported", () => {
    for (const href of ["notes/other.md", "../draft.md#part-two", "file:///etc/passwd", "javascript:alert(1)", "", "   "]) {
      expect(classifyHref(href)).toEqual({ kind: "unsupported" });
    }
  });

  it("survives a malformed percent escape", () => {
    expect(classifyHref("#100%-done")).toEqual({ kind: "anchor", slug: "100%-done" });
  });
});

describe("heading slugs", () => {
  it("matches GitHub's anchor convention", () => {
    expect(slugifyHeading("Local models available through LiteLLM")).toBe("local-models-available-through-litellm");
    expect(slugifyHeading("qwen3.5-4b-onyx")).toBe("qwen35-4b-onyx");
    expect(slugifyHeading("Context and output — notes")).toBe("context-and-output--notes");
    expect(slugifyHeading("  Trimmed  ")).toBe("trimmed");
    // Letters outside ASCII survive, so non-English headings still resolve.
    expect(slugifyHeading("Über café")).toBe("über-café");
  });

  it("finds headings in document order with duplicate suffixes", () => {
    const doc = parseMarkdown("# Same\n\n## Same\n\n## Other\n");
    expect(findHeadingPosition(doc, "same")).toBe(0);
    // The second "Same" heading starts right after the first one.
    expect(findHeadingPosition(doc, "same-1")).toBe(parseMarkdown("# Same\n").firstChild!.nodeSize);
    expect(findHeadingPosition(doc, "other")).not.toBeNull();
    expect(findHeadingPosition(doc, "missing")).toBeNull();
  });
});

describe("followLink", () => {
  it("hands external URLs to the opener plugin", () => {
    const { view } = createEditorView("text\n");
    followLink(view, "https://example.com");
    expect(opener.openUrl).toHaveBeenCalledWith("https://example.com");
  });

  it("does not open unsupported or empty hrefs", () => {
    const { view } = createEditorView("text\n");
    followLink(view, "notes/other.md");
    followLink(view, "");
    expect(opener.openUrl).not.toHaveBeenCalled();
  });

  it("moves the caret to the heading an anchor names", () => {
    const { view } = createEditorView("# One\n\ntext\n\n## Two\n");
    const two = findHeadingPosition(view.state.doc, "two")!;

    followLink(view, "#two");

    expect(view.state.selection.from).toBe(two + 1);
    expect(view.state.selection.empty).toBe(true);
  });

  it("goes to the top for a bare '#'", () => {
    const { view } = createEditorView("# One\n\ntext\n");
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 1, 4)));

    followLink(view, "#");

    // TextSelection.near snaps to the first text position in the document.
    expect(view.state.selection.from).toBe(1);
  });

  it("leaves the selection alone when the anchor names nothing", () => {
    const { view } = createEditorView("# One\n\ntext\n");
    const before = view.state.selection.from;

    followLink(view, "#missing");

    expect(view.state.selection.from).toBe(before);
  });
});

describe("followHintText", () => {
  it("names the platform's modifier key", () => {
    expect(followHintText(true)).toBe("⌘+click to follow link");
    expect(followHintText(false)).toBe("Ctrl+click to follow link");
  });
});
