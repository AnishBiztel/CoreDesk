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

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    {showMotion ? (
      <Suspense fallback={null}>
        <MotionDemo />
      </Suspense>
    ) : (
      <Suspense fallback={null}>
        <App />
      </Suspense>
    )}
  </React.StrictMode>
);

// Installable app shell — updates itself silently in the background on each
// visit; no "new version available" prompt needed for an internal tool.
registerSW({ immediate: true });
