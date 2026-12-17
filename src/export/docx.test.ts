import { describe, expect, it } from "vitest";
import { strFromU8, unzipSync } from "fflate";
import { buildDocx } from "./docx";
import { markdownParser } from "../editor/markdown-parser";

// Spec 016's DOCX writer. Assertions are targeted XML substrings, not whole
// package snapshots — those break on every harmless ordering change.

function build(markdown: string, title = "Document") {
  const doc = markdownParser.parse(markdown)!;
  const files = unzipSync(buildDocx(doc, title));
  const read = (name: string) => {
    const part = files[name];
    if (!part) throw new Error(`missing part: ${name}`);
    return strFromU8(part);
  };
  return {
    files,
    document: read("word/document.xml"),
    styles: read("word/styles.xml"),
    contentTypes: read("[Content_Types].xml"),
    core: read("docProps/core.xml"),
    rels: read("word/_rels/document.xml.rels"),
    numbering: files["word/numbering.xml"] ? read("word/numbering.xml") : null,
  };
}

describe("docx package", () => {
  it("contains every required part", () => {
    const pkg = build("# Title\n");
    for (const name of [
      "[Content_Types].xml",
      "_rels/.rels",
      "word/document.xml",
      "word/styles.xml",
      "word/settings.xml",
      "word/_rels/document.xml.rels",
      "docProps/core.xml",
    ]) {
      expect(pkg.files[name], name).toBeDefined();
    }
  });

  it("asks Word for modern compatibility instead of Compatibility Mode", () => {
    const pkg = build("# Title\n");
    expect(strFromU8(pkg.files["word/settings.xml"])).toContain('w:name="compatibilityMode"');
    expect(strFromU8(pkg.files["word/settings.xml"])).toContain('w:val="15"');
    expect(pkg.contentTypes).toContain("/word/settings.xml");
    expect(pkg.rels).toContain("settings.xml");
  });

  it("declares the parts it writes in [Content_Types].xml", () => {
    const pkg = build("- item\n");
    expect(pkg.contentTypes).toContain("/word/document.xml");
    expect(pkg.contentTypes).toContain("/word/styles.xml");
    expect(pkg.contentTypes).toContain("/docProps/core.xml");
    // Numbering is only declared when lists exist.
    expect(pkg.contentTypes).toContain("/word/numbering.xml");
  });

  it("omits numbering entirely when there are no lists", () => {
    const pkg = build("plain paragraph\n");
    expect(pkg.numbering).toBeNull();
    expect(pkg.contentTypes).not.toContain("/word/numbering.xml");
    expect(pkg.rels).not.toContain("numbering.xml");
  });
});

describe("docx mapping", () => {
  it("maps heading levels to Word's built-in heading styles", () => {
    const pkg = build("# One\n\n## Two\n\n###### Six\n");
    expect(pkg.document).toContain('<w:pStyle w:val="Heading1"/>');
    expect(pkg.document).toContain('<w:pStyle w:val="Heading2"/>');
    expect(pkg.document).toContain('<w:pStyle w:val="Heading6"/>');
    // Lowercase w:name is what links the style to Word's built-in heading,
    // which is what keeps the navigation pane and TOC working.
    expect(pkg.styles).toContain('<w:name w:val="heading 1"/>');
    expect(pkg.styles).toContain('<w:name w:val="heading 6"/>');
    expect(pkg.styles).toContain('<w:outlineLvl w:val="0"/>');
  });

  it("writes emphasis, strikethrough and inline code as run properties", () => {
    const pkg = build("**bold** *italic* ~~gone~~ `code`\n");
    expect(pkg.document).toContain("<w:b/>");
    expect(pkg.document).toContain("<w:i/>");
    expect(pkg.document).toContain("<w:strike/>");
    expect(pkg.document).toContain('<w:rStyle w:val="InlineCode"/>');
  });

  it("restarts numbering per ordered list instance", () => {
    // A paragraph between them, or CommonMark reads one loose list.
    const pkg = build("1. one\n2. two\n\nbetween\n\n1. again\n2. again\n");
    const nums = pkg.numbering!.match(/<w:num w:numId="/g) ?? [];
    // One numbering instance per list, plus the shared abstract definition.
    expect(nums).toHaveLength(2);
    expect(pkg.numbering).toContain("<w:startOverride w:val=\"1\"/>");
    expect(pkg.numbering).toContain('<w:numFmt w:val="decimal"/>');
  });

  it("shares one bullet definition across bullet lists", () => {
    const pkg = build("- one\n- two\n\nbetween\n\n- three\n");
    expect((pkg.numbering!.match(/<w:num w:numId="/g) ?? [])).toHaveLength(1);
    expect(pkg.numbering).toContain('<w:numFmt w:val="bullet"/>');
  });

  it("keeps a nested ordered list on its parent's numbering instance", () => {
    const pkg = build("1. one\n2. two\n   1. nested\n");
    // One instance for the whole tree: sharing it is what makes Word show
    // 1.1. at the deeper level rather than restarting at 1.
    expect((pkg.numbering!.match(/<w:num w:numId="/g) ?? [])).toHaveLength(1);
    expect(pkg.document).toContain('<w:ilvl w:val="1"/>');
  });

  it("sets the list level from nesting depth", () => {
    const pkg = build("- one\n  - nested\n");
    expect(pkg.document).toContain('<w:ilvl w:val="0"/>');
    expect(pkg.document).toContain('<w:ilvl w:val="1"/>');
  });

  it("prefixes task items with an empty or ticked box", () => {
    const pkg = build("- [ ] open\n- [x] done\n");
    expect(pkg.document).toContain("☐ ");
    expect(pkg.document).toContain("☑ ");
  });

  it("gives a table a bold repeating header row and cell alignment", () => {
    const pkg = build("| Left | Right |\n| :--- | ---: |\n| a | b |\n");
    expect(pkg.document).toContain("<w:tbl>");
    expect(pkg.document).toContain("<w:tblHeader/>");
    expect(pkg.document).toContain('<w:pStyle w:val="TableHeader"/>');
    expect(pkg.styles).toContain('<w:style w:type="paragraph" w:styleId="TableHeader">');
    expect(pkg.document).toContain('<w:jc w:val="left"/>');
    expect(pkg.document).toContain('<w:jc w:val="right"/>');
  });

  it("turns a link into an external relationship", () => {
    const pkg = build("[Wordwright](https://example.com/a?b=1&c=2)\n");
    expect(pkg.document).toContain("<w:hyperlink r:id=");
    expect(pkg.rels).toContain('TargetMode="External"');
    expect(pkg.rels).toContain("https://example.com/a?b=1&amp;c=2");
    expect(pkg.document).toContain('<w:rStyle w:val="Hyperlink"/>');
  });

  it("keeps code block line breaks and whitespace", () => {
    const pkg = build("```\nline one\n\tindented\n```\n");
    expect(pkg.document).toContain('<w:pStyle w:val="Code"/>');
    expect(pkg.document).toContain("<w:br/>");
    expect(pkg.document).toContain("<w:tab/>");
    expect(pkg.document).toContain('xml:space="preserve"');
  });

  it("writes blockquotes with the Quote style and an indent", () => {
    const pkg = build("> quoted\n");
    expect(pkg.document).toContain('<w:pStyle w:val="Quote"/>');
    expect(pkg.document).toContain('<w:ind w:left="360"/>');
  });

  it("writes an image as its alt text", () => {
    const pkg = build("![a diagram](image.png)\n");
    expect(pkg.document).toContain("[a diagram]");
  });
});

describe("docx escaping and metadata", () => {
  it("escapes markup characters and strips control characters", () => {
    const pkg = build("a & b < c > d \"quoted\" \u0007bell\n");
    expect(pkg.document).toContain("a &amp; b &lt; c &gt; d &quot;quoted&quot;");
    // XML 1.0 forbids BEL; Word rejects the package rather than repairing it.
    expect(pkg.document).not.toContain("\u0007");
  });

  it("writes the document title and nothing about the machine", () => {
    const pkg = build("# Title\n", "My Document");
    expect(pkg.core).toContain("<dc:title>My Document</dc:title>");
    expect(pkg.core).not.toContain("dc:creator");
    expect(pkg.core).not.toContain("dc:lastModifiedBy");
    expect(pkg.core.toLowerCase()).not.toContain("wordwright");
  });
});
