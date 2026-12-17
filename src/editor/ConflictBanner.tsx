import { tabManager, useDocumentConflict } from "./store";
import { reloadFromDisk } from "./watch";
import "../styles/conflict-banner.css";

// Spec 015. A banner, not a dialog: an external save can land while the user
// is typing, and a modal in that moment would steal the keyboard. It sits
// above the scrolling pane (App.tsx), so it cannot scroll away from the
// document it is about.
//
// "removed" gets no Reload button — there is nothing to reload. The message
// says saving recreates the file, and Keep My Version dismisses.
export function ConflictBanner() {
  const { kind, message } = useDocumentConflict();
  const doc = tabManager.activeDocument();
  if (kind === "none" || !doc) return null;

  return (
    <div className="conflict-banner" data-conflict={kind} role="status">
      <span className="conflict-banner-text">{message}</span>
      <div className="conflict-banner-actions">
        {kind !== "removed" && (
          <button type="button" className="conflict-banner-button" onClick={() => void reloadFromDisk(doc)}>
            Reload from Disk
          </button>
        )}
        <button type="button" className="conflict-banner-button" data-secondary="true" onClick={() => doc.clearConflict()}>
          Keep My Version
        </button>
      </div>
    </div>
  );
}
