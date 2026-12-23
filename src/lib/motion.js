import { useEffect, useLayoutEffect, useRef, useState } from "react";

// JS mirror of the motion tokens in motion.css. Components read timings from
// here (never a literal number) so JS timers and CSS animations stay in step.
export const DURATION = {
  instant: 0,
  immediate: 50,
  quick: 100,
  fade: 150,
  prompt: 200,
  fill: 300,
  slow: 400,
  saved: 1000,
  flash: 1500,
  paused: 3200,
  toast: 4800,
};
export const DELAY = { tooltip: 300, loading: 300 };

// Reduced motion: the OS setting, or the toggle on the /motion demo page.
// Both end up as <html data-motion="reduce">, which motion.css reads.
const mq = typeof window !== "undefined" && window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;
let forced = null; // null = follow the OS; true/false = demo override

function apply() {
  if (typeof document === "undefined") return;
  const reduce = forced === null ? !!mq?.matches : forced;
  if (reduce) document.documentElement.dataset.motion = "reduce";
  else delete document.documentElement.dataset.motion;
}
apply();
mq?.addEventListener?.("change", apply);

export function setReducedMotion(value) {
  forced = value;
  apply();
}

export function prefersReducedMotion() {
  return typeof document !== "undefined" && document.documentElement.dataset.motion === "reduce";
}

// Time to wait before unmounting after an exit animation. 0 when motion is reduced.
export function exitMs(name = "prompt") {
  return prefersReducedMotion() ? 0 : DURATION[name] ?? DURATION.prompt;
}

/**
 * Sliding 3px underline for a tab row. Returns a ref for the container; the
 * active tab is found by its ".active" class. The bar is one ::after element
 * moved with translateX + scaleX, so nothing animates width.
 */
export function useTabIndicator() {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    function measure() {
      const active = el.querySelector(":scope > .active");
      if (!active) {
        el.style.setProperty("--tab-w", "0");
        return;
      }
      el.style.setProperty("--tab-x", active.offsetLeft + "px");
      el.style.setProperty("--tab-w", String(active.offsetWidth));
    }
    measure();
    // Turn the slide on only after the first placement, so it never sweeps in from the left edge.
    const raf = requestAnimationFrame(() => el.classList.add("is-ready"));
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    return () => {
      cancelAnimationFrame(raf);
      ro?.disconnect();
    };
  });
  return ref;
}

/**
 * Tracks a rendered list so rows can show what changed:
 *  - "new":      a key appears that the full list (universe) didn't have before
 *  - "changed":  the row's version (e.g. updatedAt) changed
 *  - "leaving":  a key left the full list; kept on screen briefly to fade out
 * Filtering or sorting (rows leaving `visible` but still in `universe`) never
 * flashes anything. The first render never flashes.
 *
 * Returns [{ item, key, motion }] to render, in `visible` order with leaving
 * rows kept at their old position.
 */
export function useListMotion(visible, { getKey = (x) => x.id, getVersion, universe } = {}) {
  const all = universe || visible;
  const prev = useRef(null); // Map key -> { v, item, index }
  const [marks, setMarks] = useState({});
  const [ghosts, setGhosts] = useState([]); // [{ item, key, index }]
  const timers = useRef([]);

  useLayoutEffect(() => {
    const before = prev.current;
    const now = new Map();
    all.forEach((it) => now.set(getKey(it), getVersion ? getVersion(it) : null));
    const visIndex = new Map(visible.map((it, i) => [getKey(it), i]));
    const prevVisible = before ? before.visible : new Map();
    prev.current = { versions: now, visible: new Map(visible.map((it, i) => [getKey(it), { item: it, index: i }])) };
    if (!before) return;

    const fresh = {};
    for (const [k, v] of now) {
      if (!before.versions.has(k)) fresh[k] = "new";
      else if (getVersion && before.versions.get(k) !== v) fresh[k] = "changed";
    }
    const gone = [];
    for (const [k, o] of prevVisible) {
      if (!now.has(k) && !visIndex.has(k)) gone.push({ item: o.item, key: k, index: o.index });
    }

    if (prefersReducedMotion()) return;
    if (Object.keys(fresh).length) {
      setMarks((m) => ({ ...m, ...fresh }));
      const t = setTimeout(() => {
        setMarks((m) => {
          const next = { ...m };
          for (const k of Object.keys(fresh)) if (next[k] === fresh[k]) delete next[k];
          return next;
        });
      }, DURATION.flash);
      timers.current.push(t);
    }
    if (gone.length) {
      setGhosts((g) => [...g, ...gone]);
      const t = setTimeout(() => setGhosts((g) => g.filter((x) => !gone.includes(x))), DURATION.fade);
      timers.current.push(t);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, all]);

  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  const rows = visible.map((item) => {
    const key = getKey(item);
    return { item, key, motion: marks[key] || null };
  });
  for (const g of [...ghosts].sort((a, b) => a.index - b.index)) {
    if (rows.some((r) => r.key === g.key)) continue;
    rows.splice(Math.min(g.index, rows.length), 0, { item: g.item, key: g.key, motion: "leaving" });
  }
  return rows;
}

// Class name for a row from useListMotion.
export function rowMotionClass(motion) {
  return motion === "new" ? " anim-row-new" : motion === "changed" ? " anim-flash" : motion === "leaving" ? " anim-row-leaving" : "";
}
