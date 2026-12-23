import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig(({ mode }) => {
  const env = { ...loadEnv(mode, process.cwd(), "VITE_"), ...process.env };
  // Which build this is, shown on the "couldn't start" screen so a stale copy is easy to spot.
  const buildInfo = {
    time: new Date().toISOString(),
    env: process.env.VERCEL_ENV || mode,
    branch: process.env.VERCEL_GIT_COMMIT_REF || "",
    commit: (process.env.VERCEL_GIT_COMMIT_SHA || "").slice(0, 7),
  };
  const missing = ["VITE_SUPABASE_URL", "VITE_SUPABASE_ANON_KEY"].filter((k) => !env[k]);
  if (missing.length && mode === "production") {
    console.warn(`\n[CoreDesk] Building without ${missing.join(" and ")} (${buildInfo.env}). The app will show a setup message instead of starting.\n`);
  }

  return {
  define: { __BUILD_INFO__: JSON.stringify(buildInfo) },
  plugins: [
    react(),
    VitePWA({
      registerType: "autoUpdate",
      includeAssets: ["favicon.svg", "apple-touch-icon.png"],
      manifest: {
        name: "CoreDesk",
        short_name: "CoreDesk",
        description: "CoreDesk — client and deployment tracker for BIZTEL AI's client solutions workflow.",
        start_url: "/",
        scope: "/",
        display: "standalone",
        background_color: "#000000",
        theme_color: "#000000",
        orientation: "portrait-primary",
        icons: [
          { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
          { src: "/icon-256.png", sizes: "256x256", type: "image/png", purpose: "any" },
          { src: "/icon-384.png", sizes: "384x384", type: "image/png", purpose: "any" },
          { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
          { src: "/icon-maskable-192.png", sizes: "192x192", type: "image/png", purpose: "maskable" },
          { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
      workbox: {
        // App shell + static assets cached for fast/offline-ish loads;
        // Supabase API calls are left to the network (never cached) so data
        // is always fresh — this is an installable shell, not an offline-first app.
        globPatterns: ["**/*.{js,css,html,svg,png,ico}"],
        // The spreadsheet engine (Hardware / BOM -> Sheets) is ~2.8 MB: not part of the
        // install for everyone; it's cached the first time someone opens Sheets.
        globIgnores: ["**/BomSheets-*.js"],
        navigateFallbackDenylist: [/^\/supabase/],
        runtimeCaching: [
          {
            urlPattern: ({ url }) => /\/assets\/BomSheets-[^/]+\.js$/.test(url.pathname),
            handler: "CacheFirst",
            options: { cacheName: "coredesk-sheets", expiration: { maxEntries: 4 } },
          },
          {
            urlPattern: ({ url }) => url.hostname.endsWith("supabase.co"),
            handler: "NetworkOnly",
          },
        ],
      },
      devOptions: { enabled: false },
    }),
  ],
  };
});
