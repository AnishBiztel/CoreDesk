import { useEffect, useRef } from "react";
import { useAnimatedPresence } from "../lib/useAnimatedPresence";

// Slide-over drawer (master-detail pattern): houses ClientDetail's content
// without navigating away from whatever table/list the user clicked a row in.
// The close affordance lives in the content's own sticky header (passed
// onClose), not here, so it can sit next to the breadcrumb and the overflow
// menu exactly like Linear/Attio's record panels.
// Slides in from the right; on close it keeps the last content on screen for
// the short slide-out, then unmounts.
export default function ClientDrawer({ open, onClose, children }) {
  const { mounted, exiting } = useAnimatedPresence(open, "prompt");
  const last = useRef(children);
  if (open) last.current = children;

  useEffect(() => {
    if (!open) return;
    function onKey(e) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!mounted) return null;

  return (
    <div className={"drawer-overlay" + (exiting ? " is-exiting" : "")} onClick={exiting ? undefined : onClose}>
      <div className="drawer-panel" onClick={(e) => e.stopPropagation()}>
        {open ? children : last.current}
      </div>
    </div>
  );
}
