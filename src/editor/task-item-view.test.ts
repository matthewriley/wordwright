// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { EditorState } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { undo } from "prosemirror-history";
import { schema } from "./schema";
import { TaskItemView } from "./task-item-view";
import { buildPlugins } from "./plugins";
import { MARKDOWN_SAMPLES, parseMarkdown } from "../test/fixtures";

function mount(markdown: string) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  let view!: EditorView;
  view = new EditorView(
    { mount: container },
    {
      state: EditorState.create({ doc: parseMarkdown(markdown), schema, plugins: buildPlugins() }),
      nodeViews: {
        task_item: (node, nodeView, getPos) => new TaskItemView(node, nodeView, getPos),
      },
      dispatchTransaction(tr) {
        view.updateState(view.state.apply(tr));
      },
    },
  );
  return {
    view,
    container,
    checkboxes: () => Array.from(container.querySelectorAll<HTMLInputElement>("input[type=checkbox]")),
    taskItems() {
      const items: { node: import("prosemirror-model").Node; pos: number }[] = [];
      view.state.doc.descendants((node, pos) => {
        if (node.type.name === "task_item") items.push({ node, pos });
        return true;
      });
      return items;
    },
    destroy() {
      view.destroy();
      container.remove();
    },
  };
}

describe("TaskItemView", () => {
  it("renders a checkbox reflecting each item's checked state", () => {
    const mounted = mount(MARKDOWN_SAMPLES.tasks);
    const [first, second] = mounted.checkboxes();
    expect(first.checked).toBe(true);
    expect(second.checked).toBe(false);
    mounted.destroy();
  });

  it("flips only the clicked item's attribute", () => {
    const mounted = mount(MARKDOWN_SAMPLES.tasks);
    const before = mounted.view.state.doc;
    const second = mounted.checkboxes()[1];

    second.click();

    const items = mounted.taskItems();
    expect(items.map(({ node }) => node.attrs.checked)).toEqual([true, true]);
    // Everything else — text, item count — is untouched.
    expect(mounted.view.state.doc.textContent).toBe(before.textContent);
    expect(items).toHaveLength(2);
    mounted.destroy();
  });

  it("reflects an external (undo) change back into the checkbox", () => {
    const mounted = mount(MARKDOWN_SAMPLES.tasks);
    const checkbox = mounted.checkboxes()[0];
    expect(checkbox.checked).toBe(true);

    mounted.view.dispatch(mounted.view.state.tr.setNodeMarkup(mounted.taskItems()[0].pos, undefined, { checked: false }));
    expect(checkbox.checked).toBe(false);

    undo(mounted.view.state, mounted.view.dispatch, mounted.view);
    expect(checkbox.checked).toBe(true);
    mounted.destroy();
  });
});
