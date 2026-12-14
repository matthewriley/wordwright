// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { EditorState } from "prosemirror-state";
import { findMatches, findReplacePlugin, findReplaceKey } from "./find-replace-plugin";
import { schema } from "./schema";
import { parseMarkdown } from "../test/fixtures";

function stateFor(markdown: string) {
  return EditorState.create({ doc: parseMarkdown(markdown), schema, plugins: [findReplacePlugin()] });
}

function search(state: EditorState, query: string, matchCase = false) {
  return state.apply(state.tr.setMeta(findReplaceKey, { query, matchCase }));
}

describe("findMatches", () => {
  it("finds a match spanning a mark boundary", () => {
    // "hello" bold directly followed by " world" plain is one continuous run
    // of visible text split across two text nodes.
    const doc = parseMarkdown("**hello** world\n");
    const matches = findMatches(doc, "hello world", false);
    expect(matches).toHaveLength(1);
    expect(doc.textBetween(matches[0].from, matches[0].to)).toBe("hello world");
  });

  it("does not match across a block boundary", () => {
    const doc = parseMarkdown("ab\n\ncd\n");
    expect(findMatches(doc, "abcd", false)).toEqual([]);
  });

  it("honours case sensitivity", () => {
    const doc = parseMarkdown("Alpha alpha ALPHA\n");
    expect(findMatches(doc, "alpha", false)).toHaveLength(3);
    expect(findMatches(doc, "alpha", true)).toHaveLength(1);
    expect(findMatches(doc, "ALPHA", true)).toHaveLength(1);
  });

  it("returns nothing for an empty query", () => {
    expect(findMatches(parseMarkdown("text\n"), "", false)).toEqual([]);
  });

  it("matches inside a code block (current behaviour)", () => {
    // There is no code-block guard in findMatches today. Pinned so a future
    // change to skip code is a deliberate, visible decision.
    const doc = parseMarkdown("```\nneedle\n```\n");
    expect(findMatches(doc, "needle", false)).toHaveLength(1);
  });
});

describe("findReplacePlugin", () => {
  it("scans on a query change and decorates every match", () => {
    const state = search(stateFor("one two one\n"), "one");
    const pluginState = findReplaceKey.getState(state)!;
    expect(pluginState.matches).toHaveLength(2);
    expect(pluginState.decorations.find().map((decoration) => decoration.from)).toEqual(
      pluginState.matches.map((match) => match.from),
    );
  });

  it("clears decorations when the query is emptied", () => {
    let state = search(stateFor("one two one\n"), "one");
    expect(findReplaceKey.getState(state)!.decorations.find()).not.toHaveLength(0);

    state = state.apply(state.tr.setMeta(findReplaceKey, { query: "", activeMatch: -1 }));
    expect(findReplaceKey.getState(state)!.decorations.find()).toHaveLength(0);
  });

  it("reuses the match list on a navigation-only transaction", () => {
    // The v1.0.2 regression: a transaction carrying only `activeMatch` must
    // move the highlight without re-scanning (and must not be discarded).
    const first = search(stateFor("one two one\n"), "one");
    const before = findReplaceKey.getState(first)!;

    const navigated = first.apply(first.tr.setMeta(findReplaceKey, { activeMatch: 1 }));
    const after = findReplaceKey.getState(navigated)!;

    expect(after.activeMatch).toBe(1);
    expect(after.matches).toBe(before.matches);
    const classes = after.decorations.find().map((decoration) => (decoration as unknown as { type: { attrs: { class?: string } } }).type.attrs.class);
    expect(classes).toEqual(["find-match", "find-match find-match-active"]);
  });

  it("re-scans after a document edit", () => {
    const first = search(stateFor("one two\n"), "one");
    const before = findReplaceKey.getState(first)!;

    const edited = first.apply(first.tr.insertText("one ", 1));
    const after = findReplaceKey.getState(edited)!;

    expect(after.matches).not.toBe(before.matches);
    expect(after.matches).toHaveLength(2);
  });

  it("wraps an out-of-range active index back to the first match", () => {
    const state = search(stateFor("one one one\n"), "one");
    const next = state.apply(state.tr.setMeta(findReplaceKey, { activeMatch: 99 }));
    expect(findReplaceKey.getState(next)!.activeMatch).toBe(0);
  });

  it("uses -1 as the active index when there are no matches", () => {
    const state = search(stateFor("nothing here\n"), "needle");
    expect(findReplaceKey.getState(state)!.activeMatch).toBe(-1);
  });
});
