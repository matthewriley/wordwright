import { describe, it, expect } from "vitest";
import { EditorState, TextSelection } from "prosemirror-state";
import type { Command } from "prosemirror-state";
import type { Node as PMNode } from "prosemirror-model";
import { sinkListItem } from "prosemirror-schema-list";
import { schema } from "./schema";
import { decreaseIndent, increaseIndent, toggleBlockType, toggleList, toggleWrap } from "./commands";
import { markdownParser } from "./markdown-parser";
import { markdownSerializer } from "./markdown-serializer";

// Toggle semantics of the block-level toolbar buttons — and, since spec 008
// routes the block shortcuts at the same commands, Shift/Ctrl+1-3,
// Ctrl+Shift+7/8/9, Ctrl+Shift+. and Ctrl+Shift+E. A second application must
// reverse the first, which is the promise the pressed-state affordance on
// those buttons makes.

const paragraph = (text: string) => schema.nodes.paragraph.create(null, text ? schema.text(text) : null);

function doc(...children: PMNode[]): PMNode {
  return schema.nodes.doc.create(null, children);
}

/** Cursor at the start of the first block's text, inside every wrapper. */
function cursorIn(node: PMNode, position: number): EditorState {
  return EditorState.create({ doc: node, selection: TextSelection.create(node, position) });
}

function apply(state: EditorState, command: Command): EditorState {
  let next = state;
  command(state, (transaction) => {
    next = state.apply(transaction);
  });
  return next;
}

const heading = (level: number, text: string) =>
  schema.nodes.heading.create({ level }, schema.text(text));

describe("toggleBlockType", () => {
  it("turns a paragraph into a heading and back", () => {
    const on = apply(cursorIn(doc(paragraph("text")), 2), toggleBlockType(schema.nodes.heading, { level: 1 }));
    expect(on.doc.firstChild!.type.name).toBe("heading");

    const off = apply(on, toggleBlockType(schema.nodes.heading, { level: 1 }));
    expect(off.doc.firstChild!.type.name).toBe("paragraph");
  });

  it("keeps the level when switching heading levels", () => {
    const state = cursorIn(doc(heading(1, "text")), 2);
    const next = apply(state, toggleBlockType(schema.nodes.heading, { level: 2 }));
    expect(next.doc.firstChild!.type.name).toBe("heading");
    expect(next.doc.firstChild!.attrs.level).toBe(2);
  });

  it("turns a paragraph into a code block and back", () => {
    const on = apply(cursorIn(doc(paragraph("text")), 2), toggleBlockType(schema.nodes.code_block));
    expect(on.doc.firstChild!.type.name).toBe("code_block");

    const off = apply(on, toggleBlockType(schema.nodes.code_block));
    expect(off.doc.firstChild!.type.name).toBe("paragraph");
  });
});

describe("toggleList", () => {
  // task lists contain task_item, not list_item — passing the wrong type
  // makes liftListItem a no-op rather than unwrapping.
  const listTypes = [
    ["bullet_list", "list_item"],
    ["ordered_list", "list_item"],
    ["task_list", "task_item"],
  ] as const;

  it.each(listTypes)("wraps and unwraps a %s", (listType, itemType) => {
    const command = () => toggleList(schema.nodes[listType], schema.nodes[itemType]);

    const on = apply(cursorIn(doc(paragraph("text")), 2), command());
    expect(on.doc.firstChild!.type.name).toBe(listType);

    const off = apply(on, command());
    expect(off.doc.firstChild!.type.name).toBe("paragraph");
  });
});

describe("toggleWrap", () => {
  it("wraps a paragraph in a blockquote and unwraps it again", () => {
    const on = apply(cursorIn(doc(paragraph("text")), 2), toggleWrap(schema.nodes.blockquote));
    expect(on.doc.firstChild!.type.name).toBe("blockquote");

    const off = apply(on, toggleWrap(schema.nodes.blockquote));
    expect(off.doc.firstChild!.type.name).toBe("paragraph");
  });

  it("wraps once instead of nesting (#regression)", () => {
    // blockActive only inspects the immediate parent, which for a blockquote
    // is the paragraph inside it — so the old immediate-parent check never
    // saw an existing blockquote and wrapped again on every press.
    const on = apply(cursorIn(doc(paragraph("text")), 2), toggleWrap(schema.nodes.blockquote));
    expect(on.doc.firstChild!.type.name).toBe("blockquote");
    expect(on.doc.firstChild!.firstChild!.type.name).toBe("paragraph");
  });
});

// Spec 014. Lists are built by parsing markdown rather than by hand: the
// shapes under test (nested task lists, ordered lists, mixed nesting) are
// exactly what the parser produces, and positions come from the text instead
// of counting node sizes.
function parse(markdown: string): PMNode {
  return markdownParser.parse(markdown)!;
}

function posOf(document: PMNode, text: string): number {
  let found = -1;
  document.descendants((node, pos) => {
    if (found < 0 && node.isText && node.text!.includes(text)) found = pos + node.text!.indexOf(text);
  });
  if (found < 0) throw new Error(`text not found: ${text}`);
  return found;
}

/** Caret at the first character of `text`. */
function caret(document: PMNode, text: string): EditorState {
  return EditorState.create({ doc: document, selection: TextSelection.create(document, posOf(document, text)) });
}

/** Selection from the first character of `from` to the end of `to`. */
function select(document: PMNode, from: string, to: string): EditorState {
  const start = posOf(document, from);
  const end = posOf(document, to) + to.length;
  return EditorState.create({ doc: document, selection: TextSelection.create(document, start, end) });
}

function markdown(state: EditorState): string {
  return markdownSerializer.serialize(state.doc);
}

describe("increaseIndent", () => {
  it("sinks a single item under the item above it", () => {
    const next = apply(caret(parse("- one\n- two\n"), "two"), increaseIndent);
    expect(markdown(next)).toBe("- one\n  - two");
  });

  it("sinks a multi-item selection as one block and round-trips back", () => {
    const before = "- one\n- two\n- three\n- four\n- five";
    const document = parse(before);

    const indented = apply(select(document, "two", "four"), increaseIndent);
    expect(markdown(indented)).toBe("- one\n  - two\n  - three\n  - four\n- five");

    // The selection survives the transaction, so Shift-Tab acts on the same
    // three items and restores the original shape exactly.
    const restored = apply(indented, decreaseIndent);
    expect(markdown(restored)).toBe(before);
  });

  it("reaches a third level after two presses", () => {
    const once = apply(select(parse("- one\n- two\n- three\n"), "two", "three"), increaseIndent);
    expect(markdown(once)).toBe("- one\n  - two\n  - three");

    const twice = apply(caret(once.doc, "three"), increaseIndent);
    expect(markdown(twice)).toBe("- one\n  - two\n    - three");
  });

  it("does nothing on the first item of a list", () => {
    const state = caret(parse("- one\n- two\n"), "one");
    expect(increaseIndent(state, undefined)).toBe(false);
    expect(increaseIndent(state, () => {})).toBe(false);
  });

  it("does nothing outside a list", () => {
    const state = cursorIn(doc(paragraph("plain text")), 3);
    expect(increaseIndent(state, undefined)).toBe(false);
    expect(decreaseIndent(state, undefined)).toBe(false);
  });

  it("sinks task items within a task list", () => {
    const next = apply(caret(parse("- [ ] a\n- [x] b\n"), "b"), increaseIndent);
    expect(markdown(next)).toBe("- [ ] a\n  - [x] b");
  });

  it("keeps each list kind to itself", () => {
    // The chain tries task_item then list_item, and each command refuses the
    // other item type — so a task item is never sunk under a list item (the
    // schema has no such node). Asserted at the command level because the
    // per-type refusal is what the chain's correctness rests on.
    const tasks = caret(parse("- [ ] a\n- [ ] b\n"), "b");
    expect(sinkListItem(schema.nodes.list_item)(tasks, undefined)).toBe(false);
    expect(sinkListItem(schema.nodes.task_item)(tasks, undefined)).toBe(true);
    expect(increaseIndent(tasks, undefined)).toBe(true);

    const bullets = caret(parse("- a\n- b\n"), "b");
    expect(sinkListItem(schema.nodes.task_item)(bullets, undefined)).toBe(false);
    expect(increaseIndent(bullets, undefined)).toBe(true);
  });
});

describe("decreaseIndent", () => {
  it("de-lists a top-level item into paragraphs", () => {
    const next = apply(caret(parse("- one\n- two\n"), "one"), decreaseIndent);
    expect(markdown(next)).toBe("one\n\n- two");
    expect(next.doc.firstChild!.type.name).toBe("paragraph");
  });

  it("lifts a nested item one level", () => {
    const next = apply(caret(parse("- one\n  - a\n  - b\n"), "b"), decreaseIndent);
    expect(markdown(next)).toBe("- one\n  - a\n- b");
  });

  it("re-parents following siblings under a lifted item", () => {
    // prosemirror-schema-list's documented shape: items after the lifted one
    // attach to it as children, keeping their depth.
    const next = apply(caret(parse("- one\n  - a\n  - b\n  - c\n"), "b"), decreaseIndent);
    expect(markdown(next)).toBe("- one\n  - a\n- b\n  - c");
  });

  it("lifts task items back out of a nested task list", () => {
    const nested = apply(caret(parse("- [ ] a\n- [ ] b\n"), "b"), increaseIndent);
    expect(markdown(nested)).toBe("- [ ] a\n  - [ ] b");

    const lifted = apply(caret(nested.doc, "b"), decreaseIndent);
    expect(markdown(lifted)).toBe("- [ ] a\n- [ ] b");
  });
});
