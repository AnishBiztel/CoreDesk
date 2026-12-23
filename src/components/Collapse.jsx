import { useEffect, useState } from "react";
import { useAnimatedPresence } from "../lib/useAnimatedPresence";

// Expandable section. Opens with the grid-template-rows 0fr -> 1fr technique
// plus a small fade and 4px drop; closes with a quick fade. Content only
// clips (overflow hidden) while it's moving, so focus rings and menus inside
// aren't cut off once it's open.
export default function Collapse({ open, children, className = "" }) {
  const { mounted, exiting } = useAnimatedPresence(open, "fade");
  const [animating, setAnimating] = useState(true);

  useEffect(() => {
    if (open) setAnimating(true);
  }, [open]);

  if (!mounted) return null;
  return (
    <div
      className={"collapse" + (animating ? " is-animating" : "") + (exiting ? " is-exiting" : "") + (className ? " " + className : "")}
      onAnimationEnd={(e) => {
        if (e.target === e.currentTarget && !exiting) setAnimating(false);
      }}
    >
      <div className="collapse-inner">{children}</div>
    </div>
  );
}

// Chevron that rotates 90° when its section opens. Pass the right-pointing icon.
export function Chevron({ open, icon: Icon, size = 15 }) {
  return <Icon size={size} className={"chev" + (open ? " is-open" : "")} />;
}
