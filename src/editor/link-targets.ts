import { TextSelection } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import type { Node as PMNode } from "prosemirror-model";
import { openUrl } from "@tauri-apps/plugin-opener";

// What a `link` mark's href can point at. Two are followed, the rest are
// left as plain text: Wordwright edits markdown, so a relative file link is
// normal content, but following one would mean opening another document —
// deliberately out of scope for now (heading anchors and external URLs only).
export type LinkTarget =
  | { kind: "external"; url: string }
  | { kind: "anchor"; slug: string }
  | { kind: "unsupported" };

// Mirrors `opener:default`'s allow-list in src-tauri/capabilities/default.json
// (mailto:, tel:, http:, https: and nothing else) — openUrl rejects anything
// else at the plugin boundary, so this only decides whether the hint appears
// and the click is swallowed.
const EXTERNAL_SCHEMES = new Set(["http:", "https:", "mailto:", "tel:"]);

export function classifyHref(href: string): LinkTarget {
  const value = href.trim();
  if (!value) return { kind: "unsupported" };

  // "#" alone is a legitimate "back to the top" reference.
  if (value.startsWith("#")) return { kind: "anchor", slug: decodeFragment(value.slice(1)) };

  const scheme = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(value)?.[1];
  if (!scheme) return { kind: "unsupported" };
  const normalized = `${scheme.toLowerCase()}:`;
  return EXTERNAL_SCHEMES.has(normalized) ? { kind: "external", url: value } : { kind: "unsupported" };
}

// A malformed %-escape (a hand-typed fragment like "#100%-done") must not
// throw; fall back to the raw text, which simply won't match any heading.
function decodeFragment(fragment: string): string {
  try {
    return decodeURIComponent(fragment);
  } catch {
    return fragment;
  }
}

// GitHub's heading-anchor convention, which is what a hand-written
// `[text](#slug)` in a markdown file will have been written against:
// lowercase, drop everything that isn't a letter, digit, mark, space,
// hyphen or underscore, then turn whitespace into hyphens. Duplicate
// suffixes (-1, -2 …) are applied in document order by
// findHeadingPosition, not here.
export function slugifyHeading(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}_\s-]/gu, "")
    // One hyphen per whitespace character, not per run: GitHub keeps the
    // double gap a stripped em dash leaves behind ("a — b" -> "a--b"), so
    // collapsing runs here would miss anchors written against GitHub.
    .replace(/\s/g, "-");
}

/** Position of the heading a slug names, or null when nothing matches. */
export function findHeadingPosition(doc: PMNode, slug: string): number | null {
  const seen = new Map<string, number>();
  let match: number | null = null;

  doc.descendants((node, pos) => {
    if (match !== null) return false;
    if (node.type.name !== "heading") return true;

    const base = slugifyHeading(node.textContent);
    const index = seen.get(base) ?? 0;
    seen.set(base, index + 1);
    if ((index === 0 ? base : `${base}-${index}`) !== slug) return true;

    match = pos;
    return false;
  });

  return match;
}

/**
 * Follow a link from the editor: open an external URL in the system
 * browser/handler, or move the caret to the heading an anchor names.
 * Unsupported targets are a no-op — the caller decides whether to show an
 * affordance at all (see classifyHref).
 */
export function followLink(view: EditorView, href: string): void {
  const target = classifyHref(href);

  if (target.kind === "external") {
    // Fire-and-forget: the OS handoff is asynchronous and a missing
    // handler for the scheme must not throw into the click handler.
    void openUrl(target.url).catch((error) => {
      console.error("Could not open link:", error);
    });
    return;
  }

  if (target.kind !== "anchor") return;

  const { state } = view;
  // "" means "#" — the top of the document.
  const position = target.slug === "" ? 0 : findHeadingPosition(state.doc, target.slug);
  if (position === null) return;

  // node position -> inside the heading (for "#"), or the document start.
  const inside = target.slug === "" ? 0 : Math.min(position + 1, state.doc.content.size);
  view.dispatch(state.tr.setSelection(TextSelection.near(state.doc.resolve(inside))).scrollIntoView());
  view.focus();
}

/** Hover affordance text, matching each platform's modifier key. */
export function followHintText(isMacOS: boolean): string {
  return isMacOS ? "⌘+click to follow link" : "Ctrl+click to follow link";
}
