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
export async function askAgent(messages, onProgress, chatId) {
  let res;
  try {
    res = await agentFetch({ messages, chat_id: chatId || null }, { Accept: "application/x-ndjson, application/json" });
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

// ---------- Learning memory (supabase-learning.sql) ----------
// The AI model doesn't retrain; CoreDesk remembers approved work, corrections, feedback and lessons,
// and the Assistant reads the relevant ones before each task.

async function learnCall(op, body = {}) {
  let res, out = null;
  try {
    res = await agentFetch({ action: "learn", op, ...body });
    out = await res.json();
  } catch {
    throw Object.assign(new Error("Couldn't reach the Assistant."), { code: "network" });
  }
  if (!res.ok || out?.error) throw Object.assign(new Error(out?.message || "That didn't work. Try again."), { code: out?.error || String(res.status) });
  return out;
}

export const addLesson = (lesson) => learnCall("add_lesson", lesson);
export const updateLesson = (id, patch) => learnCall("update_lesson", { id, ...patch });
export const suggestLessons = () => learnCall("suggest_lessons");
// Best-effort: approving work must never fail because the memory is busy or not set up.
export const saveExample = (ex) => learnCall("add_example", ex).catch((e) => { console.warn("[learning] example not saved:", e.message); });

// Share of words changed between the draft and what was approved: 0 = untouched, 1 = rewritten.
export function changeRatio(before, after) {
  const words = (s) => String(s || "").toLowerCase().split(/\W+/).filter(Boolean);
  const a = words(before), b = words(after);
  if (!a.length && !b.length) return 0;
  const count = new Map();
  a.forEach((w) => count.set(w, (count.get(w) || 0) + 1));
  let common = 0;
  b.forEach((w) => { const n = count.get(w) || 0; if (n) { common++; count.set(w, n - 1); } });
  return Math.round((1 - (2 * common) / (a.length + b.length)) * 1000) / 1000;
}

async function me() {
  const { data } = await supabase.auth.getUser();
  return data?.user || null;
}

export async function recordCorrection({ kind, clientId, title, before, after, chatNotes }) {
  const ratio = changeRatio(before, after);
  if (ratio < 0.01) return null; // approved as drafted
  try {
    const user = await me();
    const { error } = await supabase.from("agent_corrections").insert({
      kind, client_id: clientId || null, title: (title || "").slice(0, 200),
      before_text: String(before || "").slice(0, 20000), after_text: String(after || "").slice(0, 20000),
      chat_notes: String(chatNotes || "").slice(0, 4000), change_ratio: ratio,
      created_by: user?.id, created_by_email: user?.email || "",
    });
    if (error) console.warn("[learning] correction not saved:", error.message);
  } catch (e) { console.warn("[learning] correction not saved:", e.message); }
  return ratio;
}

export async function sendFeedback({ rating, comment, question, answer, model }) {
  const user = await me();
  const { error } = await supabase.from("agent_feedback").insert({
    rating, comment: (comment || "").slice(0, 2000), question: (question || "").slice(0, 4000),
    answer: (answer || "").slice(0, 8000), model: model || "", created_by: user?.id, created_by_email: user?.email || "",
  });
  if (error) {
    const missing = /does not exist|schema cache|not find/i.test(error.message || "");
    throw new Error(missing ? "Feedback isn't set up yet — an admin needs to run supabase-learning.sql." : error.message);
  }
}

// Everything the Settings → Agent memory card shows.
export async function loadLearning() {
  const since = (days) => new Date(Date.now() - days * 864e5).toISOString();
  const [lessons, examples, feedback, corrections] = await Promise.all([
    supabase.from("agent_lessons").select("id, text, stage, client_id, status, source, why, uses, last_used_at, created_by_email, approved_by_email, created_at").order("created_at", { ascending: false }).limit(500),
    supabase.from("agent_examples").select("id, kind, client_id, title, created_by_email, created_at").order("created_at", { ascending: false }).limit(200),
    supabase.from("agent_feedback").select("id, rating, comment, question, reviewed, created_by_email, created_at").gte("created_at", since(60)).order("created_at", { ascending: false }).limit(500),
    supabase.from("agent_corrections").select("id, kind, title, change_ratio, reviewed, created_at").gte("created_at", since(60)).order("created_at", { ascending: false }).limit(500),
  ]);
  const err = lessons.error || examples.error || feedback.error || corrections.error;
  if (err) {
    const missing = /does not exist|schema cache|not find/i.test(err.message || "");
    throw Object.assign(new Error(missing ? "The learning memory isn't set up yet." : err.message), { code: missing ? "no_table" : "db" });
  }
  return { lessons: lessons.data || [], examples: examples.data || [], feedback: feedback.data || [], corrections: corrections.data || [] };
}

export async function deleteLearningRow(table, id) {
  const { error } = await supabase.from(table).delete().eq("id", id);
  if (error) throw error;
}

// ---------- Saved chats (supabase-chats.sql) ----------
// Every conversation is saved to Supabase: on every device, searchable, reopenable, with related chats.
// Each person sees only their own chats.

const CHAT_LIST_COLS = "id, title, title_locked, client_ids, pinned, message_count, updated_at";

function chatError(error) {
  const missing = /agent_chats|does not exist|schema cache|not find/i.test(error?.message || "");
  return Object.assign(new Error(missing ? "Saved chats aren't set up yet." : error?.message || "Couldn't load chats"), { code: missing ? "no_table" : "db" });
}

export async function listChats(search = "") {
  let q = supabase.from("agent_chats").select(CHAT_LIST_COLS);
  const { data: auth } = await supabase.auth.getUser();
  if (auth?.user?.id) q = q.eq("user_id", auth.user.id); // admins can read everyone's; the list shows your own
  if (search.trim()) q = q.textSearch("fts", search.trim(), { type: "websearch", config: "english" });
  const { data, error } = await q.order("pinned", { ascending: false }).order("updated_at", { ascending: false }).limit(300);
  if (error) throw chatError(error);
  return data || [];
}

export async function loadChat(id) {
  const { data, error } = await supabase.from("agent_chats").select("*").eq("id", id).single();
  if (error) throw chatError(error);
  return data;
}

export async function saveChat(chat) {
  const { data: auth } = await supabase.auth.getUser();
  const row = { ...chat, user_email: auth?.user?.email || "", updated_at: new Date().toISOString() };
  const { error } = await supabase.from("agent_chats").upsert(row, { onConflict: "id" });
  if (error) throw chatError(error);
  return row;
}

export async function updateChat(id, patch) {
  const { error } = await supabase.from("agent_chats").update(patch).eq("id", id);
  if (error) throw chatError(error);
}

export async function deleteChat(id) {
  const { error } = await supabase.from("agent_chats").delete().eq("id", id);
  if (error) throw chatError(error);
}

export async function relatedChats(id) {
  const { data, error } = await supabase.rpc("related_chats", { target: id, match_count: 5 });
  if (error) throw chatError(error);
  return data || [];
}
