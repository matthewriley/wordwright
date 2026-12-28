import { useLayoutEffect, useRef } from "react";
import { tabManager, useActiveTabId, useSourceDraft, useSourceMode } from "./store";
import "../styles/source-view.css";

// Sits alongside Editor's ProseMirror mount inside .app-page, mutually
// exclusive with it. A controlled textarea (not an uncontrolled ref) so
// the status bar's live word count can read the same store field.
export function SourceView() {
  const sourceMode = useSourceMode();
  const draft = useSourceDraft();
  const activeTabId = useActiveTabId();
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // A <textarea> scrolls internally by default, which — unlike #doc, a
  // plain block that grows with its content — puts its scrollbar on the
  // textarea's own (900px-wide, centered) box instead of the page-wide
  // .app-scroll region. Growing the textarea to fit its content lets
  // .app-scroll handle all scrolling in both modes, keeping the scrollbar
  // flush with the window edge either way.
  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [draft, sourceMode]);

  // Restore the per-tab source selection on entering source mode or
  // switching to a tab that is already in it. Runs before App's scroll
  // restoration (children's layout effects run first), so focusing the
  // textarea cannot leave .app-scroll at the top.
  useLayoutEffect(() => {
    if (!sourceMode) return;
    const el = textareaRef.current;
    const tab = tabManager.activeDocument();
    if (!el || !tab) return;
    el.focus({ preventScroll: true });
    const selection = tab.getSourceSelection();
    if (selection) {
      const start = Math.max(0, Math.min(selection.start, el.value.length));
      const end = Math.max(start, Math.min(selection.end, el.value.length));
      el.setSelectionRange(start, end);
    }
  }, [sourceMode, activeTabId]);

  function rememberSelection(el: HTMLTextAreaElement) {
    tabManager.activeDocument()?.setSourceSelection(el.selectionStart, el.selectionEnd);
  }

  if (!sourceMode) return null;

  return (
    <textarea
      ref={textareaRef}
      className="source-view"
      spellCheck={false}
      autoFocus
      value={draft}
      onChange={(e) => {
        tabManager.activeDocument()?.setSourceDraft(e.target.value);
        rememberSelection(e.target);
      }}
      onSelect={(e) => rememberSelection(e.currentTarget)}
      onKeyUp={(e) => rememberSelection(e.currentTarget)}
      onMouseUp={(e) => rememberSelection(e.currentTarget)}
      onBlur={(e) => rememberSelection(e.currentTarget)}
    />
  );
}
