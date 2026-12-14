import { describe, expect, it } from "vitest";
import { createTokenizer } from "./markdown-it";
import { findNode, findNodePositions, parseMarkdown } from "../test/fixtures";

// P0 (spec 012): the tokenizer configuration and the hand-rolled task-list
// rule are the two places where a markdown-it or prosemirror-markdown major
// can change parser behaviour without breaking compilation.

describe("createTokenizer", () => {
  it("keeps raw HTML as text (html: false)", () => {
    const doc = parseMarkdown("<span>raw</span>\n");
    expect(doc.textContent).toContain("<span>raw</span>");
    expect(findNode(doc, "html_block")).toBeUndefined();
  });

  it("enables tables and strikethrough on top of the commonmark preset", () => {
    const tokens = createTokenizer().parse("| A |\n| --- |\n| 1 |\n", {});
    expect(tokens.some((token) => token.type === "table_open")).toBe(true);

    const doc = parseMarkdown("~~gone~~\n");
    let struck = false;
    doc.descendants((node) => {
      if (node.marks.some((mark) => mark.type.name === "strikethrough")) struck = true;
    });
    expect(struck).toBe(true);
  });
});

describe("task list parsing", () => {
  it("parses [ ], [x] and [X]", () => {
    const doc = parseMarkdown("- [ ] a\n- [x] b\n- [X] c\n");
    const checked: boolean[] = [];
    doc.descendants((node) => {
      if (node.type.name === "task_item") checked.push(node.attrs.checked);
    });
    expect(checked).toEqual([false, true, true]);
  });

  it("parses nested task lists independently", () => {
    const doc = parseMarkdown("- [ ] parent\n  - [x] child\n");
    const items: { checked: boolean; text: string }[] = [];
    doc.descendants((node) => {
      if (node.type.name === "task_item") items.push({ checked: node.attrs.checked, text: node.textContent });
    });
    expect(items.map((item) => item.checked)).toEqual([false, true]);
    expect(items[0].text.startsWith("parent")).toBe(true);
    expect(items[1].text).toBe("child");
    expect(findNodePositions(doc, "task_list")).toHaveLength(2);
  });

  it("accepts multiple blocks inside one item", () => {
    const doc = parseMarkdown("- [x] first\n\n    second paragraph\n");
    const item = findNode(doc, "task_item")!;
    expect(item).toBeDefined();
    expect(item.attrs.checked).toBe(true);
    expect(item.childCount).toBeGreaterThanOrEqual(2);
    expect(item.textContent).toContain("second paragraph");
  });

  it("leaves a list alone when any item is missing a marker", () => {
    const doc = parseMarkdown("- [x] done\n- plain item\n");
    expect(findNode(doc, "task_list")).toBeUndefined();
    expect(findNode(doc, "bullet_list")).toBeDefined();
  });
});

describe("malformed input", () => {
  it("does not throw on a table without a delimiter row", () => {
    expect(() => parseMarkdown("| a | b\n")).not.toThrow();
    expect(findNode(parseMarkdown("| a | b\n"), "table")).toBeUndefined();
  });

  it("does not throw on an unclosed fence", () => {
    expect(() => parseMarkdown("```ts\nconst x = 1;\n")).not.toThrow();
    expect(findNode(parseMarkdown("```ts\nconst x = 1;\n"), "code_block")).toBeDefined();
  });

  it("does not throw on a malformed checkbox", () => {
    const doc = parseMarkdown("- [maybe] text\n");
    expect(findNode(doc, "task_list")).toBeUndefined();
    expect(doc.textContent).toContain("[maybe] text");
  });
});
