// Dependency-contract test (spec 012): exercise the exact markdown-it and
// prosemirror-markdown surface the app uses. Co-located tests prove module
// behaviour; this fails first and legibly if a major moves an API.
import { describe, expect, it } from "vitest";
import MarkdownIt from "markdown-it";
import { MarkdownParser, MarkdownSerializer } from "prosemirror-markdown";
import { schema } from "../editor/schema";
import { createTokenizer } from "../editor/markdown-it";
import { markdownParser } from "../editor/markdown-parser";
import { markdownSerializer } from "../editor/markdown-serializer";

describe("markdown-it surface", () => {
  it("constructs with a preset and options, and chains enable/use", () => {
    expect(typeof MarkdownIt).toBe("function");
    const md = new MarkdownIt("commonmark", { html: false });
    expect(md.enable(["table", "strikethrough"])).toBe(md);
    expect(md.use(() => {})).toBe(md);
  });

  it("returns tokens with the shape the parser reads", () => {
    const tokens = createTokenizer().parse("| Left | Right |\n| :--- | ---: |\n| a | b |\n", {});
    const header = tokens.find((token) => token.type === "th_open")!;
    expect(typeof header.type).toBe("string");
    expect(typeof header.tag).toBe("string");
    expect(typeof header.attrGet).toBe("function");
    expect(String(header.attrGet("style"))).toContain("text-align:left");
  });
});

describe("prosemirror-markdown surface", () => {
  it("exposes MarkdownParser and MarkdownSerializer constructors", () => {
    expect(markdownParser).toBeInstanceOf(MarkdownParser);
    expect(markdownSerializer).toBeInstanceOf(MarkdownSerializer);
    expect(typeof markdownParser.parse).toBe("function");
    expect(typeof markdownSerializer.serialize).toBe("function");
  });

  it("uses ParseSpec getAttrs and noCloseToken the way the app relies on them", () => {
    // fence -> getAttrs({ params }) + noCloseToken.
    const fenced = markdownParser.parse("```ts\nconst x = 1;\n```\n")!;
    expect(fenced.firstChild!.attrs.params).toBe("ts");

    // link -> getAttrs({ href, title }).
    const linked = markdownParser.parse("[x](https://example.com \"T\")\n")!;
    let href: string | null = null;
    linked.descendants((node) => {
      const mark = node.marks.find((candidate) => candidate.type === schema.marks.link);
      if (mark) href = mark.attrs.href;
    });
    expect(href).toBe("https://example.com");
  });

  it("serializes a schema document back to markdown", () => {
    const doc = markdownParser.parse("# One\n\n**bold**\n")!;
    expect(markdownSerializer.serialize(doc)).toContain("# One");
    expect(markdownSerializer.serialize(doc)).toContain("**bold**");
  });
});
