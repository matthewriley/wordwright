import "../styles/link-hint.css";

export interface LinkHoverHintProps {
  top: number;
  left: number;
  text: string;
}

// A pointer-events:none label pinned near the hovered link while the pointer
// is over a target Ctrl/Cmd+click can follow. Not a native `title` tooltip:
// those wait ~a second, ignore the app's theme, and can't be positioned.
export function LinkHoverHint({ top, left, text }: LinkHoverHintProps) {
  return (
    <div className="link-hover-hint" style={{ top, left }} role="tooltip">
      {text}
    </div>
  );
}
