import { createContext, useCallback, useContext, useRef, useState } from "react";
import { AlertCircle, CheckCircle2, Info, X } from "../lib/icons";
import { DURATION, exitMs } from "../lib/motion";

const ToastContext = createContext(null);

let idCounter = 0;

// Toasts slide down at the top right. Success and info toasts leave on their
// own after ~4.8s; errors stay until closed. Hovering a toast pauses its timer.
export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const timers = useRef({}); // id -> { handle, remaining, startedAt }

  const dismiss = useCallback((id) => {
    setToasts((ts) => ts.map((t) => (t.id === id ? { ...t, leaving: true } : t)));
    clearTimeout(timers.current[id]?.handle);
    delete timers.current[id];
    setTimeout(() => {
      setToasts((ts) => ts.filter((t) => t.id !== id));
    }, exitMs("fade"));
  }, []);

  const startTimer = useCallback(
    (id, ms) => {
      timers.current[id] = { remaining: ms, startedAt: Date.now(), handle: setTimeout(() => dismiss(id), ms) };
    },
    [dismiss]
  );

  const pause = useCallback((id) => {
    const t = timers.current[id];
    if (!t || t.paused) return;
    clearTimeout(t.handle);
    t.remaining = Math.max(0, t.remaining - (Date.now() - t.startedAt));
    t.paused = true;
  }, []);

  const resume = useCallback(
    (id) => {
      const t = timers.current[id];
      if (!t || !t.paused) return;
      startTimer(id, t.remaining);
    },
    [startTimer]
  );

  const toast = useCallback(
    ({ type = "info", title, description, retry, duration = DURATION.toast }) => {
      const id = ++idCounter;
      setToasts((ts) => [...ts, { id, type, title, description, retry }]);
      if (duration) startTimer(id, duration);
      return id;
    },
    [startTimer]
  );

  const value = {
    toast,
    dismiss,
    // Errors stay until the user closes them.
    error: (title, description, retry) => toast({ type: "error", title, description, retry, duration: 0 }),
    success: (title, description) => toast({ type: "success", title, description }),
    info: (title, description) => toast({ type: "info", title, description }),
  };

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="toast-viewport" aria-live="polite">
        {toasts.map((t) => (
          <div
            className={"toast" + (t.leaving ? " leaving" : "")}
            key={t.id}
            role={t.type === "error" ? "alert" : "status"}
            onMouseEnter={() => pause(t.id)}
            onMouseLeave={() => resume(t.id)}
          >
            <span className={"toast-icon " + t.type}>
              {t.type === "error" ? <AlertCircle size={17} /> : t.type === "success" ? <CheckCircle2 size={17} /> : <Info size={17} />}
            </span>
            <div className="toast-body">
              <div className="toast-title">{t.title}</div>
              {t.description && <div className="toast-desc">{t.description}</div>}
              {t.retry && (
                <div className="toast-actions">
                  <button
                    className="btn btn-sm"
                    onClick={() => {
                      dismiss(t.id);
                      t.retry();
                    }}
                  >
                    Retry
                  </button>
                </div>
              )}
            </div>
            <button className="toast-close" aria-label="Close" onClick={() => dismiss(t.id)}>
              <X size={14} />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error("useToast must be used within a ToastProvider");
  return ctx;
}
