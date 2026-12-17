import { strToU8, zipSync } from "fflate";
import type { Node as PMNode } from "prosemirror-model";
import { escapeXml, paragraph, textRun } from "./ooxml";

// Spec 016's DOCX writer: a .docx is a ZIP of XML parts, and every part here
// is generated from the ProseMirror document — never from rendered HTML, and
// never through a converter. `fflate` is imported by this module, which is
// itself imported dynamically on first export, so nothing here is in the
// startup bundle (rule 12).

const W_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const R_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PACKAGE_RELS_NS = "http://schemas.openxmlformats.org/package/2006/relationships";
const CONTENT_TYPES_NS = "http://schemas.openxmlformats.org/package/2006/content-types";
const CORE_NS = "http://schemas.openxmlformats.org/package/2006/metadata/core-properties";
const DC_NS = "http://purl.org/dc/elements/1.1/";

const DECLARATION = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

/** Bullet abstract definition: nine levels, a plain bullet at each. */
function bulletAbstract(): string {
  const levels = Array.from({ length: 9 }, (_, level) => {
    const left = 720 * (level + 1);
    return (
      `<w:lvl w:ilvl="${level}"><w:start w:val="1"/><w:numFmt w:val="bullet"/>` +
      `<w:lvlText w:val="•"/><w:lvlJc w:val="left"/>` +
      `<w:pPr><w:ind w:left="${left}" w:hanging="360"/></w:pPr>` +
      `<w:rPr><w:rFonts w:ascii="Symbol" w:hAnsi="Symbol" w:hint="default"/></w:rPr></w:lvl>`
    );
  }).join("");
  return `<w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="hybridMultilevel"/>${levels}</w:abstractNum>`;
}

/** Decimal abstract definition: `1.`, `1.1`, `1.1.1`, … by level. */
function decimalAbstract(): string {
  const levels = Array.from({ length: 9 }, (_, level) => {
    const left = 720 * (level + 1);
    const text = Array.from({ length: level + 1 }, (_, i) => `%${i + 1}`).join(".");
    return (
      `<w:lvl w:ilvl="${level}"><w:start w:val="1"/><w:numFmt w:val="decimal"/>` +
      `<w:lvlText w:val="${text}."/><w:lvlJc w:val="left"/>` +
      `<w:pPr><w:ind w:left="${left}" w:hanging="360"/></w:pPr></w:lvl>`
    );
  }).join("");
  return `<w:abstractNum w:abstractNumId="1"><w:multiLevelType w:val="hybridMultilevel"/>${levels}</w:abstractNum>`;
}

// Without a settings part Word opens the document in Compatibility Mode
// (it has no compatibilityMode to read), which greys out newer features for
// no reason. defaultTabStop matches Word's own default.
const SETTINGS = `${DECLARATION}<w:settings xmlns:w="${W_NS}">` +
  `<w:defaultTabStop w:val="720"/>` +
  `<w:compat><w:compatSetting w:name="compatibilityMode" ` +
  `w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat>` +
  `</w:settings>`;

const STYLES = `${DECLARATION}<w:styles xmlns:w="${W_NS}">
<w:docDefaults>
<w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr></w:rPrDefault>
<w:pPrDefault><w:pPr><w:spacing w:after="160" w:line="259" w:lineRule="auto"/></w:pPr></w:pPrDefault>
</w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>
${[1, 2, 3, 4, 5, 6]
  .map(
    (level) =>
      `<w:style w:type="paragraph" w:styleId="Heading${level}"><w:name w:val="heading ${level}"/>` +
      `<w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/>` +
      `<w:pPr><w:keepNext/><w:spacing w:before="${360 - level * 40}" w:after="120"/>` +
      `<w:outlineLvl w:val="${level - 1}"/></w:pPr>` +
      `<w:rPr><w:b/><w:sz w:val="${36 - level * 2}"/></w:rPr></w:style>`,
  )
  .join("")}
<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:qFormat/>
<w:pPr><w:ind w:left="720"/><w:pBdr><w:left w:val="single" w:sz="18" w:space="8" w:color="D1D9E0"/></w:pBdr></w:pPr>
<w:rPr><w:i/><w:color w:val="59636E"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Code"><w:name w:val="Code"/><w:basedOn w:val="Normal"/>
<w:pPr><w:shd w:val="clear" w:color="auto" w:fill="F6F8FA"/><w:spacing w:after="0"/></w:pPr>
<w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/><w:sz w:val="20"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/><w:basedOn w:val="Normal"/>
<w:pPr><w:ind w:left="720"/></w:pPr></w:style>
<w:style w:type="paragraph" w:styleId="TableHeader"><w:name w:val="Table Header"/><w:basedOn w:val="Normal"/>
<w:pPr><w:spacing w:after="0"/></w:pPr><w:rPr><w:b/></w:rPr></w:style>
<w:style w:type="character" w:styleId="InlineCode"><w:name w:val="Inline Code"/>
<w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/><w:shd w:val="clear" w:color="auto" w:fill="F6F8FA"/></w:rPr></w:style>
<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/>
<w:rPr><w:color w:val="0969DA"/><w:u w:val="single"/></w:rPr></w:style>
</w:styles>`;

interface BlockOptions {
  /** How deep inside lists this block sits; drives `w:ilvl`. */
  listDepth?: number;
  /** How many blockquotes wrap it; drives the indent and the Quote style. */
  quoteDepth?: number;
  /**
   * The numbering instance of the enclosing ordered list. A nested ordered
   * list is part of the same instance — sharing the num is what makes Word
   * render 1., 2., 1.1. instead of restarting at 1. at the deeper level.
   */
  orderedNumId?: number;
}

class DocxBuilder {
  private readonly abstracts: string[] = [];
  private readonly nums: string[] = [];
  private readonly hyperlinkRels: string[] = [];
  private readonly linkIds = new Map<string, string>();
  private bulletNumId: number | null = null;
  private decimalAbstractId: number | null = null;
  private nextNumId = 1;

  build(doc: PMNode): Uint8Array {
    const body = this.blocks(doc, {});

    const hasNumbering = this.abstracts.length > 0;
    const documentXml =
      `${DECLARATION}<w:document xmlns:w="${W_NS}" xmlns:r="${R_NS}"><w:body>` +
      body +
      `</w:body></w:document>`;

    const contentTypes =
      `${DECLARATION}<Types xmlns="${CONTENT_TYPES_NS}">` +
      `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
      `<Default Extension="xml" ContentType="application/xml"/>` +
      `<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>` +
      `<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>` +
      `<Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/>` +
      (hasNumbering
        ? `<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>`
        : "") +
      `<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>` +
      `</Types>`;

    const packageRels =
      `${DECLARATION}<Relationships xmlns="${PACKAGE_RELS_NS}">` +
      `<Relationship Id="rIdDocument" Type="${R_NS}/officeDocument" Target="word/document.xml"/>` +
      `<Relationship Id="rIdCore" Type="${PACKAGE_RELS_NS.replace("/relationships", "/metadata/core-properties")}" Target="docProps/core.xml"/>` +
      `</Relationships>`;

    const documentRels =
      `${DECLARATION}<Relationships xmlns="${PACKAGE_RELS_NS}">` +
      `<Relationship Id="rIdSettings" Type="${R_NS}/settings" Target="settings.xml"/>` +
      (hasNumbering ? `<Relationship Id="rIdNumbering" Type="${R_NS}/numbering" Target="numbering.xml"/>` : "") +
      this.hyperlinkRels.join("") +
      `</Relationships>`;

    const files: Record<string, Uint8Array> = {
      "[Content_Types].xml": strToU8(contentTypes),
      "_rels/.rels": strToU8(packageRels),
      "word/document.xml": strToU8(documentXml),
      "word/styles.xml": strToU8(STYLES),
      "word/settings.xml": strToU8(SETTINGS),
      "word/_rels/document.xml.rels": strToU8(documentRels),
      "docProps/core.xml": strToU8(
        `${DECLARATION}<cp:coreProperties xmlns:cp="${CORE_NS}" xmlns:dc="${DC_NS}">` +
          `<dc:title>${escapeXml(this.title)}</dc:title></cp:coreProperties>`,
      ),
    };
    if (hasNumbering) {
      files["word/numbering.xml"] = strToU8(
        `${DECLARATION}<w:numbering xmlns:w="${W_NS}">` + this.abstracts.join("") + this.nums.join("") + `</w:numbering>`,
      );
    }
    return zipSync(files);
  }

  private title = "";

  setTitle(title: string): void {
    this.title = title;
  }

  private blocks(parent: PMNode, options: BlockOptions): string {
    let xml = "";
    parent.forEach((child) => {
      xml += this.block(child, options);
    });
    return xml;
  }

  private block(node: PMNode, options: BlockOptions): string {
    const quoteDepth = options.quoteDepth ?? 0;
    switch (node.type.name) {
      case "paragraph":
        return paragraph(this.inline(node), {
          style: quoteDepth > 0 ? "Quote" : undefined,
          indentLeft: quoteDepth > 0 ? quoteDepth * 360 : undefined,
        });
      case "heading":
        return paragraph(this.inline(node), { style: `Heading${node.attrs.level}` });
      case "blockquote":
        return this.blocks(node, { ...options, quoteDepth: quoteDepth + 1 });
      case "code_block":
        // One paragraph, hard breaks between lines, whitespace preserved.
        return paragraph(textRun(node.textContent), { style: "Code" });
      case "horizontal_rule":
        return paragraph("", { bottomBorder: true });
      case "bullet_list":
        return this.list(node, options, "bullet");
      case "ordered_list":
        return this.list(node, options, "ordered");
      case "task_list":
        return this.list(node, options, "task");
      case "table":
        return this.table(node);
      default:
        // Unknown block: keep its text rather than dropping content.
        return paragraph(this.inline(node));
    }
  }

  private list(list: PMNode, options: BlockOptions, kind: "bullet" | "ordered" | "task"): string {
    const depth = options.listDepth ?? 0;
    // Ordered lists get a numbering instance each, so a second list restarts
    // at 1 instead of continuing the first (the classic OOXML trap).
    const numId = kind === "ordered" ? (options.orderedNumId ?? this.orderedNum()) : this.bulletNum();

    let xml = "";
    list.forEach((item) => {
      const marker = kind === "task" ? (item.attrs.checked ? "☑ " : "☐ ") : "";
      let first = true;
      item.forEach((child) => {
        if (first && child.type.name === "paragraph") {
          xml += paragraph((marker ? textRun(marker) : "") + this.inline(child), { numId, ilvl: depth });
        } else {
          xml += this.block(child, {
            ...options,
            listDepth: depth + 1,
            orderedNumId: kind === "ordered" ? numId : options.orderedNumId,
          });
        }
        first = false;
      });
    });
    return xml;
  }

  private table(node: PMNode): string {
    const rows: string[] = [];
    let columns = 0;
    node.forEach((row) => {
      columns = Math.max(columns, row.childCount);
      const isHeader = row.firstChild?.type.name === "table_header";
      const cells: string[] = [];
      row.forEach((cell) => {
        const alignment = (cell.attrs.alignment as string | null) ?? null;
        cells.push(
          `<w:tc><w:tcPr><w:tcW w:w="0" w:type="auto"/></w:tcPr>` +
            paragraph(this.inline(cell), { alignment, style: isHeader ? "TableHeader" : undefined }) +
            `</w:tc>`,
        );
      });
      rows.push(`<w:tr>${isHeader ? "<w:trPr><w:tblHeader/></w:trPr>" : ""}${cells.join("")}</w:tr>`);
    });

    const borders = ["top", "left", "bottom", "right", "insideH", "insideV"]
      .map((side) => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="D1D9E0"/>`)
      .join("");
    const grid = Array.from({ length: columns }, () => `<w:gridCol/>`).join("");
    return (
      `<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/><w:tblBorders>${borders}</w:tblBorders></w:tblPr>` +
      `<w:tblGrid>${grid}</w:tblGrid>${rows.join("")}</w:tbl>`
    );
  }

  private inline(parent: PMNode): string {
    let xml = "";
    parent.forEach((child) => {
      if (child.isText) {
        const link = child.marks.find((mark) => mark.type.name === "link");
        const runs = textRun(child.text ?? "", child.marks);
        xml += link ? `<w:hyperlink r:id="${this.hyperlink(String(link.attrs.href))}">${runs}</w:hyperlink>` : runs;
      } else if (child.type.name === "hard_break") {
        xml += "<w:r><w:br/></w:r>";
      } else if (child.type.name === "image") {
        // v1 writes the alt text; media parts are out of scope (rule 8).
        xml += textRun(`[${String(child.attrs.alt ?? "image")}]`);
      }
    });
    return xml;
  }

  private bulletNum(): number {
    if (this.bulletNumId === null) {
      if (this.abstracts.length === 0) this.abstracts.push(bulletAbstract());
      this.bulletNumId = this.nextNumId++;
      this.nums.push(
        `<w:num w:numId="${this.bulletNumId}"><w:abstractNumId w:val="0"/></w:num>`,
      );
    }
    return this.bulletNumId;
  }

  private orderedNum(): number {
    if (this.decimalAbstractId === null) {
      this.decimalAbstractId = this.abstracts.length;
      this.abstracts.push(decimalAbstract());
    }
    const numId = this.nextNumId++;
    const overrides = Array.from(
      { length: 9 },
      (_, level) => `<w:lvlOverride w:ilvl="${level}"><w:startOverride w:val="1"/></w:lvlOverride>`,
    ).join("");
    this.nums.push(
      `<w:num w:numId="${numId}"><w:abstractNumId w:val="${this.decimalAbstractId}"/>${overrides}</w:num>`,
    );
    return numId;
  }

  private hyperlink(href: string): string {
    const existing = this.linkIds.get(href);
    if (existing) return existing;
    const id = `rIdLink${this.linkIds.size + 1}`;
    this.linkIds.set(href, id);
    this.hyperlinkRels.push(
      `<Relationship Id="${id}" Type="${R_NS}/hyperlink" Target="${escapeXml(href)}" TargetMode="External"/>`,
    );
    return id;
  }
}

/**
 * Builds a complete `.docx` for `doc`. Pure: no DOM, no Tauri, no file I/O.
 *
 * `title` lands in `docProps/core.xml` and nothing else is written about the
 * machine or the author.
 */
export function buildDocx(doc: PMNode, title: string): Uint8Array {
  const builder = new DocxBuilder();
  builder.setTitle(title);
  return builder.build(doc);
}
