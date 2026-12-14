// @vitest-environment jsdom
// Dependency-contract test (spec 012) for every prosemirror-* package the app
// imports. Assert the exact API surface the app calls, not the library's
// internals.
import { describe, expect, it } from "vitest";
import { Fragment, Schema, type NodeSpec } from "prosemirror-model";
import { EditorState, Plugin, PluginKey, TextSelection } from "prosemirror-state";
import { Decoration, DecorationSet, EditorView } from "prosemirror-view";
import { toggleMark, baseKeymap, chainCommands } from "prosemirror-commands";
import { schema as basicSchema } from "prosemirror-schema-basic";
import { history, undo, redo } from "prosemirror-history";
import { keymap } from "prosemirror-keymap";
import { InputRule, inputRules, wrappingInputRule, textblockTypeInputRule } from "prosemirror-inputrules";
import { splitListItem, liftListItem, sinkListItem } from "prosemirror-schema-list";
import { tableEditing, columnResizing, addRowAfter } from "prosemirror-tables";
import { schema } from "../editor/schema";
import { parseMarkdown } from "../test/fixtures";

describe("prosemirror-model", () => {
  it("supports the NodeSpec/MarkSpec fields the app's schema sets", () => {
    const spec: NodeSpec = { content: "text*", attrs: { params: { default: "" } }, group: "block" };
    expect(spec.attrs).toBeDefined();
    expect(schema.nodes.code_block.spec.attrs).toHaveProperty("params");
    expect(schema.marks.link.spec.attrs).toHaveProperty("href");
  });

  it("provides doc.eq, Fragment, NodeType.createAndFill and textBetween", () => {
    const doc = parseMarkdown("hello\n");
    expect(doc.eq(doc)).toBe(true);
    expect(doc.eq(parseMarkdown("different\n"))).toBe(false);
    expect(doc.textBetween(0, doc.content.size, "\n\n", "")).toBe("hello");
    expect(Fragment.from(schema.text("x"))).toBeInstanceOf(Fragment);
    expect(schema.nodes.paragraph.createAndFill()).not.toBeNull();
  });

  it("constructs a schema from a spec", () => {
    const fresh = new Schema({ nodes: basicSchema.spec.nodes, marks: basicSchema.spec.marks });
    expect(fresh.nodes.paragraph).toBeDefined();
  });
});

describe("prosemirror-state", () => {
  it("creates states, selections and transactions with metadata", () => {
    const doc = parseMarkdown("hello world\n");
    const state = EditorState.create({ doc, schema });
    expect(state.tr.setMeta("k", { v: 1 }).getMeta("k")).toEqual({ v: 1 });
    const selection = TextSelection.create(doc, 1, 6);
    expect(selection.from).toBe(1);
    expect(state.apply(state.tr.setSelection(selection)).selection).toBe(selection);
  });

  it("runs keyed plugin state through init and apply", () => {
    const key = new PluginKey<number>("contract");
    const plugin = new Plugin<number>({
      key,
      state: { init: () => 0, apply: (tr, value) => value + (tr.getMeta("inc") as number | undefined ?? 0) },
    });
    let state = EditorState.create({ doc: parseMarkdown("x\n"), schema, plugins: [plugin] });
    expect(key.getState(state)).toBe(0);
    state = state.apply(state.tr.setMeta("inc", 2));
    expect(key.getState(state)).toBe(2);
  });
});

describe("prosemirror-view", () => {
  it("mounts and destroys an EditorView", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    let dispatched = 0;
    const view = new EditorView(
      { mount: container },
      {
        state: EditorState.create({ doc: parseMarkdown("mounted\n"), schema }),
        dispatchTransaction(tr) {
          dispatched++;
          view.updateState(view.state.apply(tr));
        },
      },
    );
    expect(view.dom.classList.contains("ProseMirror")).toBe(true);
    expect(container.textContent).toBe("mounted");
    view.dispatch(view.state.tr.insertText("x", 1));
    expect(dispatched).toBe(1);
    view.destroy();
    container.remove();
  });

  it("builds inline decorations and a DecorationSet", () => {
    const decoration = Decoration.inline(1, 3, { class: "x" });
    expect(decoration.from).toBe(1);
    const doc = parseMarkdown("abc\n");
    const set = DecorationSet.create(doc, [decoration]);
    expect(set.find()).toHaveLength(1);
  });
});

describe("prosemirror-tables / schema-list / commands / history / keymap / inputrules", () => {
  it("exposes the plugin factories and commands the app builds plugins from", () => {
    expect(typeof tableEditing).toBe("function");
    expect(typeof columnResizing).toBe("function");
    expect(typeof splitListItem).toBe("function");
    expect(typeof liftListItem).toBe("function");
    expect(typeof sinkListItem).toBe("function");
    expect(typeof toggleMark).toBe("function");
    expect(typeof chainCommands).toBe("function");
    expect(baseKeymap).toHaveProperty("Enter");
    expect(typeof history).toBe("function");
    expect(typeof undo).toBe("function");
    expect(typeof redo).toBe("function");
    expect(typeof keymap).toBe("function");
    expect(typeof inputRules).toBe("function");
    expect(typeof wrappingInputRule).toBe("function");
    expect(typeof textblockTypeInputRule).toBe("function");
    expect(typeof addRowAfter).toBe("function");
    expect(new InputRule(/x/, (state) => state.tr)).toBeInstanceOf(InputRule);
  });
});
