import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { useAnimatedPresence } from "../lib/useAnimatedPresence";

const ConfirmContext = createContext(null);

export function ConfirmProvider({ children }) {
  const [state, setState] = useState(null); // { title, description, danger, confirmLabel }
  const [open, setOpen] = useState(false);
  const resolver = useRef(null);
  const trigger = useRef(null); // element that had focus before the dialog opened
  const confirmBtn = useRef(null);
  const { mounted, exiting } = useAnimatedPresence(open, "prompt");

  const confirm = useCallback((description, opts = {}) => {
    return new Promise((resolve) => {
      resolver.current = resolve;
      trigger.current = document.activeElement;
      setState({ title: opts.title || "Are you sure?", description, danger: opts.danger !== false, confirmLabel: opts.confirmLabel || "Delete" });
      setOpen(true);
    });
  }, []);

  function close(result) {
    if (!open) return;
    resolver.current?.(result);
    resolver.current = null;
    setOpen(false);
  }

  // Focus moves into the dialog when it opens and back to the trigger after it has left.
  useEffect(() => {
    if (open) confirmBtn.current?.focus();
  }, [open]);
  useEffect(() => {
    if (!mounted && trigger.current) {
      if (trigger.current.isConnected) trigger.current.focus?.();
      trigger.current = null;
    }
  }, [mounted]);

  useEffect(() => {
    if (!open) return;
    function onKey(e) {
      if (e.key === "Escape") close(false);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      {mounted && state && (
        <div className={"modal-overlay" + (exiting ? " is-exiting" : "")} onClick={() => close(false)}>
          <div className="modal-card" role="alertdialog" aria-modal="true" aria-labelledby="cd-confirm-title" onClick={(e) => e.stopPropagation()}>
            <div className="modal-title" id="cd-confirm-title">{state.title}</div>
            <div className="modal-body">{state.description}</div>
            <div className="modal-actions">
              <button className="btn btn-sm" onClick={() => close(false)}>
                Cancel
              </button>
              <button ref={confirmBtn} className={"btn btn-sm" + (state.danger ? " btn-danger" : " btn-primary")} onClick={() => close(true)}>
                {state.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}
    </ConfirmContext.Provider>
  );
}

// Returns a function: await confirmFn(description, options) -> boolean
export function useConfirm() {
  const ctx = useContext(ConfirmContext);
  if (!ctx) throw new Error("useConfirm must be used within a ConfirmProvider");
  return ctx;
}
