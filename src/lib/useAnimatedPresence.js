import { useEffect, useState } from "react";
import { exitMs } from "./motion";

/**
 * Keeps an element mounted long enough to play its exit animation.
 *
 *   const { mounted, exiting } = useAnimatedPresence(open, "prompt");
 *   if (!mounted) return null;
 *   return <div className={"menu" + (exiting ? " is-exiting" : "")}>…</div>;
 *
 * `exit` names a motion token (quick | fade | prompt | slow). While exiting,
 * give the element pointer-events: none (the .is-exiting styles do) so the
 * user can click straight through it. With reduced motion it unmounts at once.
 */
export function useAnimatedPresence(open, exit = "prompt") {
  const [mounted, setMounted] = useState(!!open);

  useEffect(() => {
    if (open) {
      setMounted(true);
      return;
    }
    if (!mounted) return;
    const ms = exitMs(exit);
    if (ms === 0) {
      setMounted(false);
      return;
    }
    const t = setTimeout(() => setMounted(false), ms);
    return () => clearTimeout(t);
  }, [open, mounted, exit]);

  return { mounted: mounted || !!open, exiting: mounted && !open };
}

export default useAnimatedPresence;
