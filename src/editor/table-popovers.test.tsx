// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRef } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TableGridPicker } from "./TableGridPicker";
import { TableContextMenu } from "./TableContextMenu";
import { TableHoverChip } from "./TableHoverChip";
import { useClampedPosition } from "./use-clamped-position";
import { tabManager } from "./store";
import { createEditorView, MARKDOWN_SAMPLES, parseMarkdown } from "../test/fixtures";

beforeEach(() => {
  tabManager.documents.length = 0;
  tabManager.activeId = null;
});

function activeTableTab() {
  const doc = parseMarkdown(MARKDOWN_SAMPLES.table);
  const tab = tabManager.createTab(doc, null);
  const mounted = createEditorView(doc);
  tab.setView(mounted.view);
  return { tab, view: mounted.view };
}

function firstCellPos(doc: import("prosemirror-model").Node): number {
  // TableMap offsets are relative to the table's content start and are keyed
  // by the cell node's own position (what Editor's posAtDOM(cell, 0) gives).
  let pos = -1;
  doc.descendants((node, nodePos) => {
    if (pos === -1 && (node.type.name === "table_cell" || node.type.name === "table_header")) {
      pos = nodePos;
      return false;
    }
    return true;
  });
  return pos;
}

function countRows(doc: import("prosemirror-model").Node): number {
  let rows = 0;
  doc.descendants((node) => {
    if (node.type.name === "table_row") rows++;
    return true;
  });
  return rows;
}

describe("useClampedPosition", () => {
  it("keeps a desired position inside the viewport", () => {
    function Probe() {
      const ref = useRef<HTMLDivElement>(null);
      const position = useClampedPosition(ref, { top: 5000, left: 5000 });
      return <div ref={ref} data-testid="probe" style={{ position: "fixed", top: position.top, left: position.left }} />;
    }
    render(<Probe />);

    const style = screen.getByTestId("probe").style;
    const top = Number.parseFloat(style.top);
    const left = Number.parseFloat(style.left);
    expect(top).toBeGreaterThanOrEqual(8);
    expect(top).toBeLessThanOrEqual(window.innerHeight);
    expect(left).toBeGreaterThanOrEqual(8);
    expect(left).toBeLessThanOrEqual(window.innerWidth);
  });
});

describe("TableGridPicker", () => {
  it("inserts the table size the user selects", async () => {
    const user = userEvent.setup();
    const { view } = activeTableTab();
    const before = countRows(view.state.doc);

    const { container } = render(<TableGridPicker />);
    await user.click(screen.getByTitle("Table"));

    const cells = container.querySelectorAll(".table-grid-cell");
    // Cell index (row 3, column 2): (3 - 1) * 8 + (2 - 1) = 17.
    await user.click(cells[17]);

    const tables: import("prosemirror-model").Node[] = [];
    view.state.doc.descendants((node) => {
      if (node.type.name === "table") tables.push(node);
    });
    // The new table lands at the cursor, so identify it by its width rather
    // than by document position.
    const inserted = tables.find((table) => table.firstChild?.childCount === 2)!;
    expect(inserted.childCount).toBe(3);
    expect(inserted.firstChild!.childCount).toBe(2);
    expect(countRows(view.state.doc)).toBeGreaterThan(before - 1);
  });

  it("closes on a click outside and on Escape", async () => {
    const user = userEvent.setup();
    activeTableTab();
    const { container } = render(<TableGridPicker />);

    await user.click(screen.getByTitle("Table"));
    expect(container.querySelector(".table-popover")).not.toBeNull();

    await user.click(document.body);
    expect(container.querySelector(".table-popover")).toBeNull();

    await user.click(screen.getByTitle("Table"));
    expect(container.querySelector(".table-popover")).not.toBeNull();
    await user.keyboard("{Escape}");
    expect(container.querySelector(".table-popover")).toBeNull();
  });
});

describe("TableContextMenu", () => {
  it("acts on the clicked cell: inserts a row below", async () => {
    const user = userEvent.setup();
    const { view } = activeTableTab();
    const cellPos = firstCellPos(view.state.doc);
    const onClose = vi.fn();
    const before = countRows(view.state.doc);

    render(<TableContextMenu top={0} left={0} cellPos={cellPos} onClose={onClose} />);
    await user.click(screen.getByText("Insert row below"));

    expect(countRows(view.state.doc)).toBe(before + 1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("aligns the clicked column", async () => {
    const user = userEvent.setup();
    const { view } = activeTableTab();
    const cellPos = firstCellPos(view.state.doc);

    render(<TableContextMenu top={0} left={0} cellPos={cellPos} onClose={vi.fn()} />);
    await user.click(screen.getByText("Align center"));

    let aligned = false;
    view.state.doc.descendants((node) => {
      if (node.attrs.alignment === "center") aligned = true;
    });
    expect(aligned).toBe(true);
  });
});

describe("TableHoverChip", () => {
  it("reports clicks and hover transitions", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    const onMouseEnter = vi.fn();
    const onMouseLeave = vi.fn();
    render(<TableHoverChip top={10} left={20} onClick={onClick} onMouseEnter={onMouseEnter} onMouseLeave={onMouseLeave} />);

    const chip = screen.getByRole("button", { name: /Table/ });
    await user.hover(chip);
    await user.unhover(chip);
    await user.click(chip);

    expect(onMouseEnter).toHaveBeenCalled();
    expect(onMouseLeave).toHaveBeenCalled();
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});
