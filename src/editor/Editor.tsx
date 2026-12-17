import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { EditorState } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import type { Node as PMNode } from "prosemirror-model";
import { schema } from "./schema";
import { buildPlugins } from "./plugins";
import { TaskItemView } from "./task-item-view";
import { type Document, useSourceMode } from "./store";
import { openLinkModal } from "./LinkModal";
import { TableHoverChip } from "./TableHoverChip";
import { TableContextMenu } from "./TableContextMenu";
import { LinkHoverHint } from "./LinkHoverHint";
import { classifyHref, findHeadingPosition, followHintText, followLink } from "./link-targets";
import { platform } from "@tauri-apps/plugin-os";
import "../styles/editor.css";
import "prosemirror-tables/style/tables.css";

interface TableChipState {
  top: number;
  left: number;
  cellPos: number;
}

interface TableMenuState {
  top: number;
  left: number;
  cellPos: number;
}

export interface EditorProps {
  tab: Document;
  initialDoc: PMNode;
  active: boolean;
}

// Rendered once per open tab (key={tab.id} at the call site), so each gets
// its own mount-once effect and its own EditorView — all mounted
// simultaneously, hidden via CSS when not the active tab (see `active`
// below), the same pattern already used for source-mode hiding. This
// preserves each tab's live undo history/selection/scroll for free across
// switches, and avoids having to coherently swap node views/plugins on
// every switch. Named `tab`, not `document` — the latter would shadow the
// global `window.document`.
export function Editor({ tab, initialDoc, active }: EditorProps) {
  const mountRef = useRef<HTMLDivElement>(null);
  const sourceMode = useSourceMode();
  const [chip, setChip] = useState<TableChipState | null>(null);
  const [menu, setMenu] = useState<TableMenuState | null>(null);
  const [linkHint, setLinkHint] = useState<{ top: number; left: number } | null>(null);
  const hideChipTimeoutRef = useRef<number | null>(null);

  // The chip is a position:fixed DOM sibling of #doc, not a descendant, so
  // moving the mouse from the table onto the chip crosses out of #doc's
  // box first — an immediate hide-on-mouseleave would clear the chip
  // before the pointer ever reaches it. A short delay the chip itself can
  // cancel (by catching its own mouseenter) bridges that gap, the same
  // pattern tooltips/dropdown menus use.
  function cancelHideChip() {
    if (hideChipTimeoutRef.current !== null) {
      window.clearTimeout(hideChipTimeoutRef.current);
      hideChipTimeoutRef.current = null;
    }
  }
  function scheduleHideChip() {
    cancelHideChip();
    hideChipTimeoutRef.current = window.setTimeout(() => {
      setChip(null);
      hideChipTimeoutRef.current = null;
    }, 150);
  }

  useEffect(() => {
    if (!mountRef.current) return;

    const view = new EditorView(
      { mount: mountRef.current },
      {
        state: EditorState.create({ doc: initialDoc, schema, plugins: buildPlugins() }),
        nodeViews: {
          task_item: (node, editorView, getPos) => new TaskItemView(node, editorView, getPos),
        },
        // A raw keydown intercept, not a keymap command: opening the link
        // modal is a React-side effect, not a document transaction, so it
        // doesn't belong in plugins.ts's ProseMirror keymap.
        handleKeyDown(_view, event) {
          if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
            openLinkModal();
            return true;
          }
          return false;
        },
        dispatchTransaction(tr) {
          view.updateState(view.state.apply(tr));
          tab.notify();
        },
      },
    );
    tab.setView(view);

    // A DOM listener, not ProseMirror's handleClick prop: this only acts on
    // Cmd/Ctrl+click, and it needs the actual <a> element for the href (the
    // click position ProseMirror reports can land on the link's boundary).
    // Plain clicks keep their normal caret-placement behavior.
    function handleLinkClick(event: MouseEvent) {
      const anchor = (event.target as HTMLElement | null)?.closest?.("a");
      if (!anchor) return;
      // Never let the webview act on a link click itself: a link here is
      // editable content, and a stray navigation would replace the whole
      // app UI with the target page. The caret is placed on mousedown, so
      // this does not affect plain clicks.
      event.preventDefault();
      // The platform's own "primary" modifier only: on macOS Ctrl+click is
      // a secondary (context-menu) click, not a follow gesture, and the
      // hover hint names the key that actually works.
      const primaryModifier = platform() === "macos" ? event.metaKey : event.ctrlKey;
      if (!primaryModifier) return;

      const href = anchor.getAttribute("href");
      if (!href || classifyHref(href).kind === "unsupported") return;
      followLink(view, href);
    }
    view.dom.addEventListener("click", handleLinkClick);

    return () => {
      view.dom.removeEventListener("click", handleLinkClick);
      tab.setView(null);
      view.destroy();
      if (hideChipTimeoutRef.current !== null) window.clearTimeout(hideChipTimeoutRef.current);
    };
    // Mount once per Editor instance — a fresh instance (and thus a fresh
    // effect run) is guaranteed per open tab via key={tab.id} at the
    // call site, so this never needs to react to prop changes.
  }, []);

  // Shows the Cmd/Ctrl+click affordance while the pointer is over a link
  // that can actually be followed. Repositioned only when the link's box
  // moved, so moving within one link doesn't re-render per pixel.
  function updateLinkHint(target: HTMLElement) {
    function clear() {
      if (linkHint) setLinkHint(null);
    }

    const anchor = target.closest("a");
    const href = anchor?.getAttribute("href");
    if (!anchor || !href) return clear();
    const linkTarget = classifyHref(href);
    if (linkTarget.kind === "unsupported") return clear();

    const rect = anchor.getBoundingClientRect();
    // Normally above the link; below it near the top of the window, where
    // "above" would sit under the toolbar.
    const top = rect.top > 44 ? rect.top - 26 : rect.bottom + 6;
    const left = rect.left;
    if (linkHint && Math.abs(linkHint.top - top) <= 1 && Math.abs(linkHint.left - left) <= 1) return;

    // The hint promises a followable target, so a fragment that names no
    // heading in this document gets none. Only checked when showing or
    // repositioning, not on every pixel of movement within one link.
    if (linkTarget.kind === "anchor" && linkTarget.slug !== "") {
      const view = tab.view;
      if (!view || findHeadingPosition(view.state.doc, linkTarget.slug) === null) return clear();
    }
    setLinkHint({ top, left });
  }

  // Tracks the nearest hovered <table> ancestor, matching the design
  // export's approach exactly. Only updates state when the table's
  // position actually moved, so a chip re-render doesn't fire on every
  // pixel of mouse movement within the same table.
  function handleMouseMove(event: ReactMouseEvent<HTMLDivElement>) {
    updateLinkHint(event.target as HTMLElement);

    const view = tab.view;
    if (!view) return;
    const table = (event.target as HTMLElement).closest("table");
    if (!table) {
      if (chip) scheduleHideChip();
      return;
    }
    cancelHideChip();
    const cell = table.querySelector("td, th");
    if (!cell) return;
    const rect = table.getBoundingClientRect();
    const top = rect.top - 28;
    const left = rect.right - 70;
    if (chip && Math.abs(chip.top - top) <= 1 && Math.abs(chip.left - left) <= 1) return;
    setChip({ top, left, cellPos: view.posAtDOM(cell, 0) });
  }

  function handleContextMenu(event: ReactMouseEvent<HTMLDivElement>) {
    const view = tab.view;
    if (!view) return;
    const cell = (event.target as HTMLElement).closest("td, th");
    if (!cell) return;
    event.preventDefault();
    cancelHideChip();
    setChip(null);
    setMenu({ top: event.clientY, left: event.clientX, cellPos: view.posAtDOM(cell, 0) });
  }

  function openMenuFromChip() {
    if (!chip) return;
    cancelHideChip();
    setMenu({ top: chip.top + 28, left: chip.left, cellPos: chip.cellPos });
    setChip(null);
  }

  // A fixed-position hint would outlive both the pointer leaving the page
  // (wheel scrolling moves the link but fires no mousemove) and a switch to
  // another tab, so clear it from those two places as well.
  useEffect(() => {
    if (!active) setLinkHint(null);
  }, [active]);

  useEffect(() => {
    function clearLinkHint() {
      setLinkHint((current) => (current ? null : current));
    }
    window.addEventListener("scroll", clearLinkHint, true);
    return () => window.removeEventListener("scroll", clearLinkHint, true);
  }, []);

  const hidden = !active || sourceMode;

  return (
    <>
      <div
        id="doc"
        ref={mountRef}
        style={hidden ? { display: "none" } : undefined}
        onMouseMove={handleMouseMove}
        onMouseLeave={() => { if (chip) scheduleHideChip(); setLinkHint(null); }}
        onContextMenu={handleContextMenu}
      />
      {!hidden && linkHint && (
        <LinkHoverHint top={linkHint.top} left={linkHint.left} text={followHintText(platform() === "macos")} />
      )}
      {!hidden && chip && !menu && (
        <TableHoverChip top={chip.top} left={chip.left} onClick={openMenuFromChip} onMouseEnter={cancelHideChip} onMouseLeave={scheduleHideChip} />
      )}
      {!hidden && menu && (
        <TableContextMenu top={menu.top} left={menu.left} cellPos={menu.cellPos} onClose={() => setMenu(null)} />
      )}
    </>
  );
}
