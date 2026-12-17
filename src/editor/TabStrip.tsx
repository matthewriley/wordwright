import type { MouseEvent } from "react";
import { Plus, X } from "lucide-react";
import { focusActiveEditor, tabManager, useActiveTabId, useTabs, type ConflictKind } from "./store";
import { newTab, requestCloseTab } from "../file-operations";
import "../styles/tab-strip.css";

// Spec 015: the tab strip is the only place a background tab can say
// anything, so the conflict has to be legible here without switching to it.
function conflictTitle(kind: ConflictKind): string {
  switch (kind) {
    case "changed":
      return "Changed on disk — open the tab to reload or keep your version";
    case "removed":
      return "Deleted on disk — saving recreates it";
    case "error":
      return "Could not be read from disk";
    default:
      return "";
  }
}

export function TabStrip() {
  const tabs = useTabs();
  const activeTabId = useActiveTabId();

  function handleClose(event: MouseEvent, id: string) {
    event.stopPropagation();
    void requestCloseTab(id);
  }

  return (
    <div className="tab-strip">
      {tabs.map((tab) => (
        <button
          key={tab.id}
          type="button"
          className="tab"
          data-tab={tab.id === activeTabId ? "true" : undefined}
          data-conflict={tab.conflict === "none" ? undefined : tab.conflict}
          title={tab.conflict === "none" ? undefined : conflictTitle(tab.conflict)}
          onClick={() => {
            tabManager.switchTab(tab.id);
            // Also when this is already the active tab: the click still
            // moved focus onto this button.
            focusActiveEditor();
          }}
        >
          <span className="tab-name">{tab.title}</span>
          {tab.dirty && <span className="tab-dirty-dot">•</span>}
          {tab.conflict !== "none" && <span className="tab-conflict-dot">!</span>}
          <span className="tab-close" onClick={(event) => handleClose(event, tab.id)}>
            <X size={12} strokeWidth={2} />
          </span>
        </button>
      ))}
      <button type="button" className="tab-new" title="New" onClick={() => newTab()}>
        <Plus size={15} strokeWidth={1.75} />
      </button>
    </div>
  );
}
