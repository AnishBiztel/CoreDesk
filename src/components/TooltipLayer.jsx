import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { DELAY } from "../lib/motion";

/**
 * One tooltip for the whole app. Any element with a title="" shows it after a
 * 300ms hover, fading in over 100ms with no movement. The native browser
 * tooltip is suppressed while hovering (the title is parked in data-cd-title
 * and put back on leave), so nothing in the components needs to change.
 */
export default function TooltipLayer() {
  const [tip, setTip] = useState(null); // { text, rect }
  const boxRef = useRef(null);
  const [pos, setPos] = useState(null);

  useEffect(() => {
    let current = null;
    let timer = null;

    function restore() {
      if (current && current.dataset.cdTitle !== undefined) {
        if (!current.hasAttribute("title")) current.setAttribute("title", current.dataset.cdTitle);
        delete current.dataset.cdTitle;
      }
      current = null;
    }
    function hide() {
      clearTimeout(timer);
      restore();
      setTip(null);
    }
    function onOver(e) {
      if (current && current.contains(e.target)) return;
      const el = e.target.closest?.("[title]");
      if (!el) return;
      const text = el.getAttribute("title");
      hide();
      if (!text || !text.trim() || el.tagName === "IFRAME") return;
      current = el;
      el.dataset.cdTitle = text;
      el.removeAttribute("title");
      timer = setTimeout(() => {
        if (current !== el || !el.isConnected) return;
        setTip({ text, rect: el.getBoundingClientRect() });
      }, DELAY.tooltip);
    }
    function onOut(e) {
      if (current && !current.contains(e.relatedTarget)) hide();
    }

    document.addEventListener("mouseover", onOver);
    document.addEventListener("mouseout", onOut);
    document.addEventListener("mousedown", hide, true);
    document.addEventListener("keydown", hide, true);
    window.addEventListener("scroll", hide, true);
    window.addEventListener("blur", hide);
    return () => {
      hide();
      document.removeEventListener("mouseover", onOver);
      document.removeEventListener("mouseout", onOut);
      document.removeEventListener("mousedown", hide, true);
      document.removeEventListener("keydown", hide, true);
      window.removeEventListener("scroll", hide, true);
      window.removeEventListener("blur", hide);
    };
  }, []);

  // Place below the element, centred; flip above if there's no room; keep inside the window.
  useLayoutEffect(() => {
    if (!tip || !boxRef.current) {
      setPos(null);
      return;
    }
    const box = boxRef.current.getBoundingClientRect();
    const gap = 6;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let left = tip.rect.left + tip.rect.width / 2 - box.width / 2;
    left = Math.max(8, Math.min(left, vw - box.width - 8));
    let top = tip.rect.bottom + gap;
    if (top + box.height > vh - 8) top = tip.rect.top - gap - box.height;
    setPos({ left, top });
  }, [tip]);

  if (!tip) return null;
  return (
    <div
      ref={boxRef}
      className="cd-tooltip"
      role="tooltip"
      style={pos ? { left: pos.left, top: pos.top } : { left: -9999, top: -9999, animation: "none" }}
    >
      {tip.text}
    </div>
  );
}
