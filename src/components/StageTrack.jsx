import { useLayoutEffect, useRef, useState } from "react";
import { Check } from "../lib/icons";
import { DURATION, prefersReducedMotion } from "../lib/motion";

// Salesforce-style path: solid chevron segments, one per stage. Completed
// segments are filled green with a check, the current stage is filled
// accent-blue and bold, upcoming stages are flat neutral chips. Entirely
// muted and inert once the client is churned.
// When the stage moves forward, the newly completed chevrons fill with green
// left to right (300ms), the check fades in after, then the new current stage
// turns blue. One-time; never loops. Remount per client (key={client.id}) so
// switching records doesn't play it.
export default function StageTrack({ stages, currentIndex, churned, onSelect }) {
  const prev = useRef(currentIndex);
  const [fill, setFill] = useState(null); // { from, to }

  useLayoutEffect(() => {
    const was = prev.current;
    prev.current = currentIndex;
    if (churned || currentIndex <= was || prefersReducedMotion()) {
      setFill(null);
      return;
    }
    setFill({ from: was, to: currentIndex });
    const t = setTimeout(() => setFill(null), DURATION.fill + DURATION.prompt);
    return () => clearTimeout(t);
  }, [currentIndex, churned]);

  return (
    <div className="sf-path" role="tablist" aria-label="Pipeline stage">
      {stages.map((stage, i) => {
        const done = !churned && i < currentIndex;
        const current = !churned && i === currentIndex;
        const state = churned ? "muted" : done ? "done" : current ? "current" : "upcoming";
        const justDone = fill && done && i >= fill.from && i < fill.to;
        const justCurrent = fill && current;
        return (
          <button
            type="button"
            key={stage}
            className={"sf-path-item " + state + (justDone ? " just-done" : "") + (justCurrent ? " just-current" : "")}
            style={{ zIndex: stages.length - i }}
            onClick={() => !churned && onSelect(stage)}
            disabled={churned}
            aria-current={current ? "step" : undefined}
            aria-selected={current}
            role="tab"
          >
            {done && <Check size={12} className="sf-path-check" />}
            <span>{stage}</span>
          </button>
        );
      })}
    </div>
  );
}
