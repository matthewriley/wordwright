// Shared fixtures and helpers for the DOM/component layers (spec 012).
// No timers or sleeps: ProseMirror dispatches synchronously, so
// `waitForState` only yields microtasks for the handful of flows where a
// promise callback (a mocked Tauri call, a React effect) settles the state.
import { EditorState, type Plugin } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import type { Node as PMNode } from "prosemirror-model";
import { schema } from "../editor/schema";
import { buildPlugins } from "../editor/plugins";
import { markdownParser } from "../editor/markdown-parser";

export const MARKDOWN_SAMPLES = {
  basic: "# Title\n\nSome **bold** and *italic* text with a [link](https://example.com).\n",
  lists: "- one\n- two\n\n1. first\n2. second\n",
  tasks: "- [x] done\n- [ ] not done\n",
  table: "| Left | Center | Right |\n| :--- | :---: | ---: |\n| a | b | c |\n",
  code: "```ts\nconst x = 1;\n```\n",
  quote: "> quoted text\n",
  mixed: [
    "# Title",
    "",
    "Some **bold** text.",
    "",
    "- [x] done task",
    "- [ ] open task",
    "",
    "| A | B |",
    "| --- | --- |",
    "| 1 | 2 |",
    "",
  ].join("\n"),
} as const;

export function parseMarkdown(markdown: string): PMNode {
  return markdownParser.parse(markdown) ?? schema.topNodeType.createAndFill()!;
}

export interface MountedEditor {
  view: EditorView;
  container: HTMLElement;
  destroy(): void;
}

/**
 * Build an EditorView in a detached jsdom container. `plugins` defaults to
 * the app's full set; a test that only cares about one plugin can pass a
 * narrower list.
 */
export function createEditorView(markdownOrDoc: string | PMNode = "", plugins?: Plugin[], onTransaction?: () => void): MountedEditor {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const doc = typeof markdownOrDoc === "string" ? parseMarkdown(markdownOrDoc) : markdownOrDoc;
  let view!: EditorView;
  view = new EditorView(
    { mount: container },
    {
      state: EditorState.create({ doc, schema, plugins: plugins ?? buildPlugins() }),
      dispatchTransaction(transaction) {
        view.updateState(view.state.apply(transaction));
        onTransaction?.();
      },
    },
  );
  return {
    view,
    container,
    destroy() {
      view.destroy();
      container.remove();
    },
  };
}

/**
 * Poll `view.state` across microtasks until `predicate` holds. Throws with
 * the given label rather than hanging, so a broken flow fails legibly.
 */
export async function waitForState(
  view: EditorView,
  predicate: (state: EditorState) => boolean,
  label = "editor state",
): Promise<EditorState> {
  for (let attempt = 0; attempt < 200; attempt++) {
    if (predicate(view.state)) return view.state;
    await Promise.resolve();
  }
  throw new Error(`timed out waiting for ${label}`);
}

/** Find the single node of `typeName` in a doc, failing if there isn't exactly one. */
export function findNode(doc: PMNode, typeName: string): PMNode | undefined {
  let found: PMNode | undefined;
  doc.descendants((node) => {
    if (found) return false;
    if (node.type.name === typeName) {
      found = node;
      return false;
    }
    return true;
  });
  return found;
}

/** Positions of every node of `typeName` in document order. */
export function findNodePositions(doc: PMNode, typeName: string): number[] {
  const positions: number[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name === typeName) positions.push(pos);
    return true;
  });
  return positions;
}
