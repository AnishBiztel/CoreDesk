import { supabase } from "../supabaseClient";

// POST to /api/agent with the user's token. If the token has expired (401) — e.g. the app sat idle —
// refresh the session once and try again, so the user isn't asked to sign in for nothing.
async function agentFetch(payload, extraHeaders = {}) {
  const send = (token) => fetch("/api/agent", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token || ""}`, ...extraHeaders },
    body: JSON.stringify(payload),
  });
  const { data } = await supabase.auth.getSession();
  let res = await send(data?.session?.access_token);
  if (res.status === 401) {
    const { data: fresh } = await supabase.auth.refreshSession();
    if (fresh?.session?.access_token) res = await send(fresh.session.access_token);
  }
  return res;
}

// Talks to the Python agent at /api/agent (a Vercel function).
// The user's Supabase session token goes along so the agent reads data as them.
// onProgress(event) gets live updates while the agent works ({type: "status"|"step", label}).
export async function askAgent(messages, onProgress) {
  let res;
  try {
    res = await agentFetch({ messages }, { Accept: "application/x-ndjson, application/json" });
  } catch {
    throw Object.assign(new Error("Can't reach the assistant. Check your internet connection."), { code: "network" });
  }
  if (res.ok && (res.headers.get("Content-Type") || "").includes("application/x-ndjson") && res.body) {
    return readStream(res.body, onProgress);
  }
  let body = null;
  try { body = await res.json(); } catch { /* non-JSON (e.g. local dev without the API) */ }
  if (!res.ok || !body) {
    const err = new Error(body?.message || (res.status === 404
      ? "The assistant backend isn't deployed here. It runs on the live Vercel site."
      : "The assistant couldn't answer. Try again."));
    err.code = body?.error || String(res.status);
    throw err;
  }
  return body; // { reply, proposals, steps }
}

// Newline-delimited JSON: progress events, then one "final" (or "error") line.
async function readStream(stream, onProgress) {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  let final = null;
  const handle = (line) => {
    if (!line.trim()) return;
    let ev;
    try { ev = JSON.parse(line); } catch { return; }
    if (ev.type === "final") final = ev;
    else if (ev.type === "error") throw Object.assign(new Error(ev.message || "The assistant couldn't answer. Try again."), { code: ev.error || "error" });
    else onProgress?.(ev);
  };
  for (;;) {
    let chunk;
    try { chunk = await reader.read(); } catch {
      throw Object.assign(new Error("The connection dropped while the assistant was working. Try again."), { code: "network" });
    }
    if (chunk.done) break;
    buf += decoder.decode(chunk.value, { stream: true });
    let i;
    while ((i = buf.indexOf("\n")) >= 0) { handle(buf.slice(0, i)); buf = buf.slice(i + 1); }
  }
  handle(buf);
  if (!final) throw Object.assign(new Error("The assistant stopped before finishing. Try again."), { code: "incomplete" });
  return final; // { reply, proposals, steps, sources, timing, … }
}

// Audit trail for actions approved from Assistant cards (table: assistant_audit,
// created by supabase-assistant.sql). Best-effort — never blocks the action itself.
export async function logAssistantAudit({ action, clientId, input, result }) {
  try {
    const { data } = await supabase.auth.getUser();
    const user = data?.user;
    const { error } = await supabase.from("assistant_audit").insert({
      user_id: user?.id,
      user_email: user?.email || "",
      action,
      client_id: clientId || null,
      input: input || {},
      result: result || "ok",
    });
    if (error) console.warn("assistant audit log failed", error.message);
  } catch (e) {
    console.warn("assistant audit log failed", e);
  }
}

/* ---------- tiny, safe Markdown → HTML (escape first, then format) ---------- */

function esc(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function inline(s) {
  return esc(s)
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*])\*(?!\s)(.+?)\*(?!\*)/g, "$1<em>$2</em>")
    .replace(/`([^`]+)`/g, "<code>$1</code>");
}

export function markdownToHtml(md) {
  const lines = String(md || "").replace(/\r/g, "").split("\n");
  const out = [];
  let list = null; // "ul" | "ol"
  let table = null;
  const closeList = () => { if (list) { out.push(`</${list}>`); list = null; } };
  const closeTable = () => {
    if (!table) return;
    const [head, ...rows] = table.filter((r) => !/^\s*\|?\s*:?-{2,}/.test(r));
    const cells = (r) => r.replace(/^\s*\||\|\s*$/g, "").split("|").map((c) => c.trim());
    out.push("<table><thead><tr>" + cells(head).map((c) => `<th>${inline(c)}</th>`).join("") + "</tr></thead><tbody>" +
      rows.map((r) => "<tr>" + cells(r).map((c) => `<td>${inline(c)}</td>`).join("") + "</tr>").join("") + "</tbody></table>");
    table = null;
  };
  let code = null; // lines inside a ``` block
  for (const raw of lines) {
    const line = raw.trimEnd();
    if (/^\s*```/.test(line)) {
      if (code) { out.push(`<pre>${code.map(esc).join("\n")}</pre>`); code = null; } else { closeList(); closeTable(); code = []; }
      continue;
    }
    if (code) { code.push(raw); continue; }
    if (/^\s*\|.*\|\s*$/.test(line)) { closeList(); (table = table || []).push(line); continue; }
    closeTable();
    let m;
    if ((m = line.match(/^(#{1,4})\s+(.*)$/))) { closeList(); out.push(`<h${m[1].length}>${inline(m[2])}</h${m[1].length}>`); continue; }
    if ((m = line.match(/^\s*[-*•]\s+(.*)$/))) { if (list !== "ul") { closeList(); out.push("<ul>"); list = "ul"; } out.push(`<li>${inline(m[1])}</li>`); continue; }
    if ((m = line.match(/^\s*\d+[.)]\s+(.*)$/))) { if (list !== "ol") { closeList(); out.push("<ol>"); list = "ol"; } out.push(`<li>${inline(m[1])}</li>`); continue; }
    if (/^\s*(---|\*\*\*)\s*$/.test(line)) { closeList(); out.push("<hr>"); continue; }
    closeList();
    if (line.trim()) out.push(`<p>${inline(line)}</p>`);
  }
  if (code) out.push(`<pre>${code.map(esc).join("\n")}</pre>`);
  closeList();
  closeTable();
  return out.join("\n");
}

// A Word-openable .doc from Markdown (Word reads this HTML natively).
export function markdownToWordBlob(title, md) {
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(title)}</title>
<style>body{font-family:Calibri,Arial,sans-serif;font-size:11pt;line-height:1.4}h1{font-size:20pt}h2{font-size:15pt;margin-top:18pt}h3{font-size:12.5pt}
table{border-collapse:collapse}td,th{border:1px solid #999;padding:4pt 6pt;vertical-align:top}th{background:#eee}pre{font-family:Consolas,monospace;font-size:9pt;background:#f4f4f4;padding:6pt;white-space:pre-wrap}</style></head>
<body>${markdownToHtml(md)}</body></html>`;
  return new Blob(["\ufeff", html], { type: "application/msword" });
}

export function gmailComposeUrl({ to = "", subject = "", body = "" }) {
  const q = new URLSearchParams({ view: "cm", fs: "1", to, su: subject, body });
  return "https://mail.google.com/mail/?" + q.toString();
}

// ---------- Solution file (Stage 1: Problem spec) ----------
// Each lock saves a new version; the database numbers it (1, 2, 3…).
export async function lockSolutionSection({ clientId, section, data, calc, note }) {
  const { data: auth } = await supabase.auth.getUser();
  const user = auth?.user;
  const { data: row, error } = await supabase.from("solution_sections").insert({
    client_id: clientId,
    section,
    status: "locked",
    data: data || {},
    calc: calc || {},
    note: note || "",
    created_by: user?.id,
    created_by_email: user?.email || "",
  }).select("id, version, created_at").single();
  if (error) {
    const missing = /solution_sections|relation|schema cache/i.test(error.message || "");
    throw Object.assign(new Error(missing
      ? "The Solution file table isn't set up yet. Run supabase-solution.sql in Supabase → SQL Editor."
      : error.message), { code: missing ? "no_table" : "db" });
  }
  return row;
}

export async function listSolutionSections(clientId) {
  const { data, error } = await supabase.from("solution_sections")
    .select("id, section, version, status, data, calc, note, created_by_email, created_at")
    .eq("client_id", clientId)
    .order("version", { ascending: false });
  if (error) {
    const missing = /solution_sections|relation|schema cache/i.test(error.message || "");
    throw Object.assign(new Error(missing ? "The Solution file table isn't set up yet." : error.message), { code: missing ? "no_table" : "db" });
  }
  return data || [];
}

// ---------- Files attached to the chat only (not saved to a client) ----------
export async function readAttachment(file) {
  if (file.size > 3 * 1024 * 1024) {
    throw new Error("Files attached to this chat only must be under 3 MB. Save it to a client instead for bigger files.");
  }
  const dataUrl = await new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(new Error("Couldn't open the file."));
    r.readAsDataURL(file);
  });
  let res, body = null;
  try {
    res = await agentFetch({ action: "read_attachment", name: file.name, data: String(dataUrl).split(",")[1] || "" });
    body = await res.json();
  } catch {
    throw new Error("Couldn't reach the Assistant to read the file.");
  }
  if (!res.ok || body?.error) throw new Error(body?.message || "Couldn't read the file.");
  return body; // { name, text, truncated }
}

// ---------- Knowledge base (Stage 3) ----------
// Reads new or changed files and notes into the Assistant's knowledge base (chunks + embeddings in Supabase).
// The server works in time-boxed rounds; we keep calling until it says done.
let syncRunning = null;
export function syncKnowledge({ clientId, library, retryErrors, onProgress } = {}) {
  if (syncRunning && !clientId && !library) return syncRunning; // one full sync at a time
  const run = (async () => {
    let total = { indexed: 0, removed: 0, failed: [] };
    for (let round = 0; round < 25; round++) {
      let res, body = null;
      try {
        res = await agentFetch({ action: "sync_knowledge", client_id: clientId || null, library: !!library, retry_errors: !!retryErrors });
        body = await res.json();
      } catch {
        throw Object.assign(new Error("The knowledge base can't be reached here."), { code: res?.status === 404 ? "no_backend" : "network" });
      }
      if (!res.ok || body?.error) throw Object.assign(new Error(body?.message || "Knowledge base update failed"), { code: body?.error || "failed" });
      total = { ...body, indexed: total.indexed + body.indexed, removed: total.removed + body.removed, failed: [...total.failed, ...(body.failed || [])] };
      onProgress?.(total);
      if (body.done) return total;
      if (body.rate_limited) await new Promise((r) => setTimeout(r, 30000));
    }
    return total;
  })();
  if (!clientId && !library) {
    syncRunning = run;
    run.finally(() => { syncRunning = null; });
  }
  return run;
}

// ---------- Team library (Settings → Knowledge library) ----------
// Reference documents for the whole team, read into the Assistant's knowledge base. Admins add / remove.
export const LIBRARY_BUCKET = "knowledge-library";

export async function listLibrary() {
  const [{ data: files, error }, { data: indexed }] = await Promise.all([
    supabase.storage.from(LIBRARY_BUCKET).list("", { limit: 1000, sortBy: { column: "created_at", order: "desc" } }),
    supabase.from("knowledge_sources").select("ref, status, chunks, error, indexed_at").eq("kind", "Library"),
  ]);
  if (error) {
    const missing = /not found|bucket/i.test(error.message || "");
    throw Object.assign(new Error(missing ? "The library isn't set up yet." : error.message), { code: missing ? "no_bucket" : "storage" });
  }
  const byRef = Object.fromEntries((indexed || []).map((r) => [r.ref, r]));
  return (files || []).filter((f) => f.id && !f.name.startsWith(".")).map((f) => ({
    path: f.name,
    name: f.name.replace(/^\d{10,}-/, ""),
    size: f.metadata?.size || 0,
    uploaded: f.created_at,
    index: byRef[`lib:${f.name}`] || null,
  }));
}

export async function uploadToLibrary(file) {
  const path = `${Date.now()}-${file.name.replace(/[\\/]/g, "_")}`;
  const { error } = await supabase.storage.from(LIBRARY_BUCKET).upload(path, file);
  if (error) {
    const denied = /row-level security|not authorized|unauthorized|403/i.test(error.message || "");
    throw new Error(denied ? "Only admins can add to the library." : error.message);
  }
  return path;
}

export async function removeFromLibrary(path) {
  const { error } = await supabase.storage.from(LIBRARY_BUCKET).remove([path]);
  if (error) throw error;
}
