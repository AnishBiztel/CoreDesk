// Screenshots of every main page with sample data, in dark and light mode.
// Nothing connects to Supabase: tools/screens/mock_supa.js stands in for the database.
//
//   npm run screens               -> screens-out/<timestamp>/
//   npm run screens -- before     -> screens-out/before/   (name the run to compare later)
//
// Needs Microsoft Edge or Google Chrome. Set BROWSER_PATH if it isn't found.
import { build, preview } from "vite";
import react from "@vitejs/plugin-react";
import { spawn, spawnSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
const runName = process.argv[2] || new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
const OUT = path.join(ROOT, "screens-out", runName);
const DIST = path.join(os.tmpdir(), "coredesk-screens-dist");

const PAGES = [
  ["Overview", "1-overview"],
  ["Clients", "2-clients"],
  ["Assistant", "3-assistant"],
  ["Live Support", "4-live-support"],
  ["Roadmap", "5-roadmap"],
  ["Schedule", "6-schedule"],
  ["Hardware / BOM", "7-hardware"],
];

function findBrowser() {
  const candidates = [
    process.env.BROWSER_PATH,
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium-browser",
    "/usr/bin/chromium",
  ].filter(Boolean);
  const found = candidates.find((p) => fs.existsSync(p));
  if (!found) throw new Error("No Edge or Chrome found. Set BROWSER_PATH to the browser's program file.");
  return found;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  console.log("Building CoreDesk with sample data…");
  await build({
    root: ROOT,
    configFile: false,
    logLevel: "warn",
    plugins: [react()],
    resolve: {
      alias: [
        { find: /^.*\/supabaseClient(\.js)?$/, replacement: path.join(HERE, "mock_supa.js") },
        { find: "virtual:pwa-register", replacement: path.join(HERE, "pwa_stub.js") },
      ],
    },
    define: {
      __BUILD_INFO__: JSON.stringify({ time: new Date().toISOString(), env: "screens" }),
      "import.meta.env.VITE_SUPABASE_URL": JSON.stringify("https://example.supabase.co"),
      "import.meta.env.VITE_SUPABASE_ANON_KEY": JSON.stringify("sample"),
    },
    build: { outDir: DIST, emptyOutDir: true },
  });

  const server = await preview({ root: ROOT, configFile: false, logLevel: "warn", build: { outDir: DIST }, preview: { port: 0, host: "127.0.0.1" } });
  const appUrl = server.resolvedUrls.local[0];
  const debugPort = 9300 + Math.floor(Math.random() * 500);
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "coredesk-screens-profile-"));
  const browser = spawn(findBrowser(), ["--headless=new", `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profile}`, "--no-first-run", "--hide-scrollbars", "about:blank"], { stdio: "ignore" });

  let ws;
  const pending = new Map();
  const errors = [];
  let id = 0;
  const send = (method, params = {}) => new Promise((resolve) => { const i = ++id; pending.set(i, resolve); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (expression) => {
    const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  const shot = async (name) => {
    const r = await send("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(path.join(OUT, name + ".png"), Buffer.from(r.data, "base64"));
  };
  const clickNav = (label) => ev(`(() => { const b = [...document.querySelectorAll('.navrail-items button')].find((x) => x.textContent.trim() === ${JSON.stringify(label)}); if (!b) throw new Error('Menu item not found: ${label}'); b.click(); return true; })()`);

  try {
    let wsUrl;
    for (let i = 0; i < 60 && !wsUrl; i++) {
      try { wsUrl = (await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json()).find((t) => t.type === "page")?.webSocketDebuggerUrl; } catch { /* browser still starting */ }
      if (!wsUrl) await sleep(250);
    }
    if (!wsUrl) throw new Error("The browser did not start.");
    ws = new WebSocket(wsUrl);
    await new Promise((r) => (ws.onopen = r));
    ws.onmessage = (m) => {
      const d = JSON.parse(m.data);
      if (d.id && pending.has(d.id)) { pending.get(d.id)(d.result); pending.delete(d.id); }
      else if (d.method === "Runtime.exceptionThrown") errors.push(d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text);
    };
    await send("Runtime.enable");
    await send("Page.enable");
    await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    fs.mkdirSync(OUT, { recursive: true });

    for (const mode of ["dark", "light"]) {
      await send("Page.navigate", { url: appUrl });
      await sleep(1500);
      await ev(`localStorage.setItem("coredesk-theme", "${mode}"); true`);
      await send("Page.reload");
      await sleep(2500);
      for (const [label, file] of PAGES) {
        await clickNav(label);
        await sleep(1000);
        await shot(`${mode}-${file}`);
      }
      await clickNav("Clients");
      await sleep(600);
      await ev(`(() => { const r = document.querySelector('.data-table tbody tr'); if (!r) throw new Error('No client rows'); r.click(); return true; })()`);
      await sleep(1000);
      await shot(`${mode}-8-client-panel`);
      await ev(`document.querySelector('.dp-panel [aria-label="Close"]')?.click(); true`);
      await sleep(500);
      await ev(`(() => { const b = document.querySelector('.navrail-footer'); if (!b) throw new Error('Settings button not found'); b.click(); return true; })()`);
      await sleep(1000);
      await shot(`${mode}-9-settings`);
      await ev(`document.querySelector('.member-row')?.scrollIntoView({ block: 'center' }); true`);
      await sleep(400);
      await shot(`${mode}-10-settings-team`);
    }
    console.log(`Saved ${PAGES.length * 2 + 6} screenshots to ${path.relative(ROOT, OUT)}`);
    if (errors.length) {
      console.log("Page errors:\n" + errors.map((e) => "  " + e.split("\n")[0]).join("\n"));
      process.exitCode = 1;
    }
  } finally {
    ws?.close();
    // Ask the browser to shut down cleanly (this ends all its helper processes), then make sure.
    try {
      const { webSocketDebuggerUrl } = await (await fetch(`http://127.0.0.1:${debugPort}/json/version`)).json();
      const control = new WebSocket(webSocketDebuggerUrl);
      await new Promise((r, j) => { control.onopen = r; control.onerror = j; });
      control.send(JSON.stringify({ id: 1, method: "Browser.close" }));
      await sleep(1500);
    } catch { /* already closed */ }
    // Edge and Chrome start helper processes; stop the whole group, not just the first one.
    if (process.platform === "win32") spawnSync("taskkill", ["/PID", String(browser.pid), "/T", "/F"], { stdio: "ignore" });
    else browser.kill();
    await new Promise((r) => server.httpServer.close(r));
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch { /* the browser may still hold it for a moment */ }
  }
}

main().catch((e) => { console.error(e.message); process.exit(1); });
