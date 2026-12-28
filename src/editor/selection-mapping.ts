import type { Node as PMNode } from "prosemirror-model";

// A selection expressed as character offsets into a markdown string (the
// source-mode textarea's selectionStart/selectionEnd).
export interface SourceSelection {
  start: number;
  end: number;
}

export interface ProseMirrorSelection {
  from: number;
  to: number;
}

// One text node's correspondence with its rendered markdown:
// - textStart/textEnd are ProseMirror positions for the node's text
// - mdStart/mdEnd delimit the span of markdown that rendered it
// - charStarts/charEnds locate each plain-text character in the markdown,
//   excluding any backslash the serializer inserted before it.
interface TextSegment {
  textStart: number;
  textEnd: number;
  mdStart: number;
  mdEnd: number;
  charStarts: number[];
  charEnds: number[];
}

interface MatchedText {
  start: number;
  end: number;
  // One matched substring per plain-text character (may include a leading
  // backslash escape, e.g. "\\*" for "*").
  groups: string[];
}

// Characters prosemirror-markdown escapes with a leading backslash. The
// serializer's own esc() escapes `* \ ~ [ ] _ (and some ` chars), and a
// few block-markers at the start of a line; allowing an optional backslash
// before any of them lets the matcher align text nodes with escaped
// markdown without needing to reproduce the exact escaping rules.
const MAY_BE_ESCAPED = new Set(["`", "*", "\\", "~", "[", "]", "_", "|", "+", "-", "#", ">", ".", "!"]);

function regexChar(ch: string): string {
  if (ch === "\n") return "\\n";
  if (ch === "\r") return "\\r";
  if (ch === "\t") return "\\t";
  return ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Finds `text` in `markdown` at or after `from`, tolerating the optional
// backslashes the serializer puts before punctuation. Each plain character
// gets its own capture group so escapes can be stripped accurately.
function findText(markdown: string, text: string, from: number): MatchedText | null {
  if (!text) return { start: from, end: from, groups: [] };
  let pattern = "";
  for (let i = 0; i < text.length; i++) {
    const escaped = regexChar(text[i]);
    pattern += MAY_BE_ESCAPED.has(text[i]) ? `(\\\\?${escaped})` : `(${escaped})`;
  }
  const match = new RegExp(pattern, "g");
  match.lastIndex = from;
  const result = match.exec(markdown);
  if (!result) return null;
  const groups: string[] = [];
  for (let i = 0; i < text.length; i++) groups.push(result[i + 1] ?? "");
  return { start: result.index, end: result.index + result[0].length, groups };
}

function positionsForGroups(start: number, groups: string[]): { starts: number[]; ends: number[]; end: number } {
  const starts: number[] = [];
  const ends: number[] = [];
  let pos = start;
  for (const group of groups) {
    const length = group.length || 1;
    // The actual plain character is the last code unit of the group; any
    // leading backslash is escape syntax, not part of the character.
    starts.push(pos + length - 1);
    pos += length;
    ends.push(pos);
  }
  return { starts, ends, end: pos };
}

function locateText(
  markdown: string,
  text: string,
  cursor: number,
): { mdStart: number; mdEnd: number; charStarts: number[]; charEnds: number[]; cursor: number } {
  const full = findText(markdown, text, cursor);
  if (full) {
    const positions = positionsForGroups(full.start, full.groups);
    return {
      mdStart: full.start,
      mdEnd: full.end,
      charStarts: positions.starts,
      charEnds: positions.ends,
      cursor: full.end,
    };
  }

  // The serializer can expel whitespace out of emphasis marks, so a text
  // node like " bold" is rendered as " **bold**". Match the trimmed text
  // and fold the surrounding whitespace onto its edges.
  const trimmed = text.trim();
  if (trimmed) {
    const inner = findText(markdown, trimmed, cursor);
    if (inner) {
      const innerPositions = positionsForGroups(inner.start, inner.groups);
      const leading = text.indexOf(trimmed);
      const trailing = text.length - leading - trimmed.length;
      const charStarts: number[] = [];
      const charEnds: number[] = [];
      for (let i = 0; i < leading; i++) {
        charStarts.push(inner.start);
        charEnds.push(inner.start);
      }
      charStarts.push(...innerPositions.starts);
      charEnds.push(...innerPositions.ends);
      for (let i = 0; i < trailing; i++) {
        charStarts.push(inner.end);
        charEnds.push(inner.end);
      }
      return {
        mdStart: inner.start,
        mdEnd: inner.end,
        charStarts,
        charEnds,
        cursor: inner.end,
      };
    }
  }

  // Unmatched content (rare): leave a zero-width anchor at the current
  // cursor so later text nodes can still align and positions clamp here.
  const charStarts = new Array<number>(text.length).fill(cursor);
  const charEnds = new Array<number>(text.length).fill(cursor);
  return { mdStart: cursor, mdEnd: cursor, charStarts, charEnds, cursor };
}

function buildSegments(doc: PMNode, markdown: string): TextSegment[] {
  const segments: TextSegment[] = [];
  let cursor = 0;
  doc.descendants((node, pos) => {
    if (!node.isText) return true;
    const text = node.text ?? "";
    if (!text) return false;
    const located = locateText(markdown, text, cursor);
    cursor = located.cursor;
    segments.push({
      textStart: pos,
      textEnd: pos + text.length,
      mdStart: located.mdStart,
      mdEnd: located.mdEnd,
      charStarts: located.charStarts,
      charEnds: located.charEnds,
    });
    return false;
  });
  return segments;
}

type BoundaryPreference = "next" | "previous";

function proseMirrorPosToSource(
  segments: TextSegment[],
  pos: number,
  markdownLength: number,
  preference: BoundaryPreference,
): number {
  if (segments.length === 0) return 0;

  // At a boundary between adjacent text nodes both segments are equally
  // valid positions. A selection start (or caret) belongs to the following
  // node — so selecting bold text starts after its opening `**` — while a
  // selection end belongs to the preceding node, before the closing `**`.
  for (const segment of segments) {
    const inside =
      preference === "next"
        ? pos >= segment.textStart && pos < segment.textEnd
        : pos > segment.textStart && pos <= segment.textEnd;
    if (!inside) continue;
    const plainIndex = pos - segment.textStart;
    if (plainIndex === 0) return segment.charStarts[0];
    if (plainIndex >= segment.charStarts.length) {
      return segment.charEnds[segment.charEnds.length - 1];
    }
    return preference === "next" ? segment.charStarts[plainIndex] : segment.charEnds[plainIndex - 1];
  }
  // Between blocks: anchor at the next text node, or the end of the last one.
  for (const segment of segments) {
    if (segment.textStart > pos) return segment.charStarts[0];
  }
  const last = segments[segments.length - 1];
  return Math.min(last.charEnds[last.charEnds.length - 1], markdownLength);
}

function markdownOffsetToPlainIndex(segment: TextSegment, offset: number): number {
  for (let i = 0; i < segment.charStarts.length; i++) {
    if (offset <= segment.charStarts[i]) return i;
  }
  return segment.charStarts.length;
}

function sourcePosToProseMirror(segments: TextSegment[], offset: number, doc: PMNode): number {
  if (segments.length === 0) return Math.min(1, doc.content.size);

  for (const segment of segments) {
    if (offset >= segment.mdStart && offset < segment.mdEnd) {
      return segment.textStart + markdownOffsetToPlainIndex(segment, offset);
    }
  }
  for (const segment of segments) {
    if (offset === segment.mdEnd) return segment.textEnd;
  }

  // Offset lands in syntax between text nodes (markers, blank lines).
  // Choose the nearest anchor so a caret in markup stays nearby.
  let previous: TextSegment | null = null;
  for (const segment of segments) {
    if (segment.mdEnd <= offset) previous = segment;
    if (segment.mdStart >= offset) {
      const nextPos = segment.textStart;
      if (!previous) return nextPos;
      const previousDistance = offset - previous.mdEnd;
      const nextDistance = segment.mdStart - offset;
      return nextDistance <= previousDistance ? nextPos : previous.textEnd;
    }
  }
  const last = previous ?? segments[segments.length - 1];
  return last.textEnd;
}

export function proseMirrorSelectionToSource(
  doc: PMNode,
  markdown: string,
  selection: ProseMirrorSelection,
): SourceSelection {
  const segments = buildSegments(doc, markdown);
  if (selection.from === selection.to) {
    const caret = proseMirrorPosToSource(segments, selection.from, markdown.length, "next");
    return { start: caret, end: caret };
  }
  const start = proseMirrorPosToSource(segments, selection.from, markdown.length, "next");
  const end = proseMirrorPosToSource(segments, selection.to, markdown.length, "previous");
  return { start: Math.min(start, end), end: Math.max(start, end) };
}

export function sourceSelectionToProseMirror(
  doc: PMNode,
  markdown: string,
  selection: SourceSelection,
): ProseMirrorSelection {
  const segments = buildSegments(doc, markdown);
  const clamp = (offset: number) => Math.max(0, Math.min(offset, markdown.length));
  const startOffset = clamp(Math.min(selection.start, selection.end));
  const endOffset = clamp(Math.max(selection.start, selection.end));
  const from = sourcePosToProseMirror(segments, startOffset, doc);
  const to = sourcePosToProseMirror(segments, endOffset, doc);
  return { from: Math.min(from, to), to: Math.max(from, to) };
}
