import React, { Suspense, lazy } from "react";
import ReactDOM from "react-dom/client";
import { registerSW } from "virtual:pwa-register";

// Motion gallery: /motion locally, or ?motion on any preview URL. Never on the
// production site, and loaded as its own chunk so the app doesn't carry it.
const PRODUCTION_HOST = "coredesk-biztel.vercel.app";
const wantsMotion = window.location.pathname === "/motion" || new URLSearchParams(window.location.search).has("motion");
const showMotion = wantsMotion && (import.meta.env.DEV || window.location.hostname !== PRODUCTION_HOST);
const MotionDemo = lazy(() => import("./components/MotionDemo.jsx"));
// The app is imported only when it is shown, so the gallery runs without Supabase settings.
const App = lazy(() => import("./App.jsx"));

const missingSupabase = !import.meta.env.VITE_SUPABASE_URL || !import.meta.env.VITE_SUPABASE_ANON_KEY;

// If CoreDesk can't start, say why instead of leaving a blank screen.
class StartupError extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }
  static getDerivedStateFromError(error) {
    return { error };
  }
  render() {
    if (!this.state.error) return this.props.children;
    const box = { maxWidth: 560, margin: "12vh auto", padding: "24px 26px", borderRadius: 8, border: "1px solid #27272A", background: "#0A0A0A", color: "#fff", font: "14px/1.55 system-ui, -apple-system, 'Segoe UI', sans-serif" };
    return (
      <div style={box} role="alert">
        <div style={{ fontSize: 17, fontWeight: 700, marginBottom: 8 }}>CoreDesk couldn't start</div>
        {missingSupabase ? (
          <>
            <p style={{ margin: "0 0 10px", color: "#D4D4D8" }}>
              This copy of CoreDesk was built without its Supabase settings, so it can't connect to your data.
            </p>
            <ol style={{ margin: "0 0 12px", paddingLeft: 20, color: "#D4D4D8" }}>
              <li>In Vercel, open the CoreDesk project → Settings → Environment Variables.</li>
              <li>For <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_ANON_KEY</code>, tick <b>Preview</b> (not just Production) and save.</li>
              <li>Redeploy this deployment (Deployments → ⋯ → Redeploy).</li>
            </ol>
          </>
        ) : (
          <p style={{ margin: "0 0 12px", color: "#D4D4D8" }}>
            Something went wrong while loading. Reloading usually fixes it. If it keeps happening, send this message to whoever looks after CoreDesk:
            <br />
            <code style={{ color: "#FCA5A5" }}>{String(this.state.error?.message || this.state.error).slice(0, 300)}</code>
          </p>
        )}
        <button onClick={() => window.location.reload()} style={{ padding: "7px 14px", borderRadius: 4, border: "1px solid #3F3F46", background: "#18181B", color: "#fff", cursor: "pointer", font: "inherit" }}>
          Reload
        </button>
      </div>
    );
  }
}

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <StartupError>
      {showMotion ? (
        <Suspense fallback={null}>
          <MotionDemo />
        </Suspense>
      ) : (
        <Suspense fallback={null}>
          <App />
        </Suspense>
      )}
    </StartupError>
  </React.StrictMode>
);

// Installable app shell — updates itself silently in the background on each
// visit; no "new version available" prompt needed for an internal tool.
registerSW({ immediate: true });
