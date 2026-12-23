import { useEffect, useMemo, useRef, useState } from "react";
import Collapse from "./Collapse";
import {
  askAgent, markdownToHtml, markdownToWordBlob, gmailComposeUrl, logAssistantAudit, lockSolutionSection, syncKnowledge, readAttachment,
  addLesson, saveExample, recordCorrection, sendFeedback,
  listChats, loadChat, saveChat, updateChat, deleteChat, relatedChats,
} from "../lib/agentApi";
import ChatSidebar from "./ChatSidebar";
import { useConfirm } from "./ConfirmDialog";
import { uploadFile, logActivity } from "../lib/api";
import { uid, downloadBlob } from "../lib/helpers";
import {
  Send, Sparkle, Copy, Mail, DocumentArrowDown, Check, X, ArrowUpRight, Plus, ColorIcon, ChevronDown, Cpu, FileText, Attach, History, PanelLeftExpand,
} from "../lib/icons";
import { useToast } from "./Toast";
import AssistantDashboard from "./AssistantDashboard";
import { SpecView, CalcTable, specToMarkdown } from "./SolutionSpec";
import { ArchitectureView, DiagramDownloads, archToMarkdown } from "./ArchitectureView";

// Starting points built from the team's own clients, so every name means something.
const GENERAL_SUGGESTIONS = [
  "Camera for a 300 × 200 mm part, 0.2 mm scratches, line at 15 m/min?",
  "Build a dashboard of client activity and updates for the last 30 days.",
  "Which clients have overdue next actions?",
];
const ACTIVE_STAGES = ["Discovery", "POC", "Contract"];
const PRIORITY_RANK = { High: 0, Medium: 1, Low: 2 };

function clientLabel(c) {
  return c.departmentName ? `${c.name} (${c.departmentName})` : c.name;
}

export function buildSuggestions(clients, today = new Date()) {
  const active = (clients || []).filter((c) => !c.churned && c.name);
  if (!active.length) return GENERAL_SUGGESTIONS;
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const out = [];
  const overdue = active.filter((c) => c.nextActionDate && new Date(c.nextActionDate + "T00:00:00") < start);
  if (overdue.length) {
    out.push(overdue.length === 1
      ? `${clientLabel(overdue[0])}'s next action is overdue. Draft a follow-up email.`
      : `List the ${overdue.length} overdue next actions and draft a follow-up for each.`);
  }
  const focus = active
    .filter((c) => ACTIVE_STAGES.includes(c.stage))
    .sort((a, b) => (PRIORITY_RANK[a.priority] ?? 1) - (PRIORITY_RANK[b.priority] ?? 1) || String(b.updatedAt).localeCompare(String(a.updatedAt)));
  if (focus[0]) out.push(`Summarise where we are with ${clientLabel(focus[0])} and suggest next steps.`);
  const needsSpec = focus.find((c) => c !== focus[0] && !(c.specs || []).length) || focus.find((c) => !(c.specs || []).length);
  if (needsSpec) out.push(`Write the problem spec for ${clientLabel(needsSpec)}, with camera and lens numbers.`);
  const monthAgo = start.getTime() - 30 * 86400000;
  const quiet = active.filter((c) => !c.lastContact || new Date(c.lastContact).getTime() < monthAgo);
  if (quiet.length) out.push(`Which clients haven't been contacted in 30 days? Draft check-in emails for each.`);
  for (const g of GENERAL_SUGGESTIONS) if (out.length < 4 && !out.includes(g)) out.push(g);
  return out.slice(0, 4);
}

const FIELD_LABELS = {
  next_action: "Next action", next_action_date: "Next action due", last_contact: "Last contact",
  summary: "Summary", contact: "Contact", industry: "Industry", priority: "Priority", stage: "Stage",
};
const FIELD_KEYS = {
  next_action: "nextAction", next_action_date: "nextActionDate", last_contact: "lastContact",
  summary: "overview", contact: "contact", industry: "industry", priority: "priority", stage: "stage",
};
const STAGES = ["Lead", "Discovery", "POC", "Contract", "Deployed", "Live Support"];
const LESSON_STAGES = ["General", "Requirements", "Approach", "Proposal", "POC", "Quote", "Vendors", "Emails"];
const clone = (v) => JSON.parse(JSON.stringify(v ?? {}));

function storageKey(email) {
  return "cd.assistant." + (email || "me");
}

function chatKey(email) {
  return "cd.assistant.chat." + (email || "me");
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// A chat's title: the first question, shortened.
function autoTitle(messages) {
  const first = messages.find((m) => m.role === "user" && !m.context)?.text || messages.find((m) => m.role === "user")?.text || "";
  const line = first.replace(/^\[Attached file: ([^\]—]+)[^\]]*\]\s*/, "$1: ").replace(/\s+/g, " ").trim();
  return line.length > 60 ? line.slice(0, 57).replace(/\s+\S*$/, "") + "…" : line || "New chat";
}

// Which clients a chat is about: clients on its cards and sources, and clients named in the questions.
function chatClients(messages, clients) {
  const ids = new Set();
  messages.forEach((m) => {
    (m.proposals || []).forEach((p) => p.args?.client_id && ids.add(p.args.client_id));
    (m.sources || []).forEach((s) => s.client_id && ids.add(s.client_id));
    if (m.role === "user") {
      const t = (m.text || "").toLowerCase();
      (clients || []).forEach((c) => { if (c.name && c.name.length >= 3 && t.includes(c.name.toLowerCase())) ids.add(c.id); });
    }
  });
  return [...ids].filter((x) => UUID_RE.test(String(x))).slice(0, 20);
}

// Plain text of an earlier chat, to bring into this one.
function chatAsContext(row) {
  const lines = (row.messages || []).filter((m) => !m.error && (m.text || "").trim()).slice(-14)
    .map((m) => `${m.role === "user" ? "Me" : "Assistant"}: ${historyText(m).slice(0, 1500)}`);
  let text = lines.join("\n\n");
  if (text.length > 9000) text = "…" + text.slice(-9000);
  const when = new Date(row.updated_at).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
  return `[Brought in from an earlier chat: "${row.title}" · ${when}]\n${text}\n[End of the earlier chat]`;
}

function firstName(email) {
  const n = (email || "").split("@")[0].split(/[._-]/)[0];
  return n ? n[0].toUpperCase() + n.slice(1) : "there";
}

// What the model should remember about the cards it produced earlier.
const CHAT_ONLY = "__chat"; // attach a file to this conversation without saving it to a client
const CHATS_HIDDEN_KEY = "coredesk-chats-hidden"; // "1" when the user hid the chats list on a wide screen
function chatsHiddenSaved() {
  try { return localStorage.getItem(CHATS_HIDDEN_KEY) === "1"; } catch { return false; }
}
function saveChatsHidden(hidden) {
  try {
    if (hidden) localStorage.setItem(CHATS_HIDDEN_KEY, "1");
    else localStorage.removeItem(CHATS_HIDDEN_KEY);
  } catch { /* storage blocked: the choice lasts for this visit only */ }
}

function historyText(m) {
  if (m.role === "user" && m.fileText) {
    const [first, ...rest] = (m.text || "").split("\n");
    return `${first}\n--- file content ---\n${m.fileText}\n--- end of file ---\n${rest.join("\n")}`;
  }
  if (m.role !== "assistant" || !m.proposals?.length) return m.text || "";
  const notes = m.proposals.map((p) => {
    if (p.type === "dashboard") return `dashboard "${p.args.title}" — shown`;
    if (p.type === "calculation") return `vision calculation table — shown (${JSON.stringify(p.data?.summary || {})})`;
    if (p.type === "architecture") {
      const warns = (p.calc?.checks || []).filter((c) => c.level === "warn").map((c) => c.text);
      return `architecture "${p.args.title}"${p.client_name ? ` for ${p.client_name}` : ""} — ${p.state === "done" ? `locked as v${p.version}` : p.state === "dismissed" ? "dismissed" : "awaiting Lock architecture"}` +
        ` (${(p.args.components || []).length} components${warns.length ? `; warnings: ${warns.join(" | ")}` : ""})`;
    }
    if (p.type === "propose_lesson") {
      return `lesson "${p.args.text}" — ${p.state === "done" ? (p.saved === "active" ? "saved and active" : "saved, waiting for an admin") : p.state === "dismissed" ? "dismissed by the user" : "awaiting Save"}`;
    }
    if (p.type === "problem_spec") {
      return `problem spec "${p.args.title}"${p.client_name ? ` for ${p.client_name}` : ""} — ${p.state === "done" ? `locked as v${p.version}` : p.state === "dismissed" ? "dismissed" : "awaiting Lock spec"}`;
    }
    const what = p.type === "draft_email" ? `email to ${p.args.recipient_name} ("${p.args.subject}")`
      : p.type === "write_document" ? `${p.args.kind || "document"} "${p.args.title}"`
      : p.type.replace("_", " ") + (p.client_name ? ` for ${p.client_name}` : "");
    const state = p.state === "done" ? "approved" : p.state === "dismissed" ? "dismissed" : "awaiting approval";
    return `${what} — ${state}`;
  });
  return `${m.text || ""}\n[Prepared: ${notes.join("; ")}]`;
}

export default function AssistantPage({ session, userEmail, clients, updateClient, onOpenClient, initialInput, onInitialInputUsed }) {
  const toast = useToast();
  const [messages, setMessages] = useState(() => {
    try { return JSON.parse(localStorage.getItem(storageKey(userEmail)) || "[]"); } catch { return []; }
  });
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState({ status: "", steps: [], since: 0 });
  const scrollRef = useRef(null);
  const inputRef = useRef(null);
  const fileRef = useRef(null);
  const [attach, setAttach] = useState(null); // { file, clientId } waiting to go out with the next message
  const confirmDialog = useConfirm();
  // Saved chats: the open chat's id and name, the list on the left, and chats related to this one.
  const [chatId, setChatId] = useState(() => {
    const saved = localStorage.getItem(chatKey(userEmail));
    return saved && UUID_RE.test(saved) ? saved : uid();
  });
  const [meta, setMeta] = useState({ title: "", titleLocked: false });
  const [chats, setChats] = useState(null);
  const [chatsError, setChatsError] = useState(null);
  const [search, setSearch] = useState("");
  const [related, setRelated] = useState([]);
  // The chats list: open on wide screens unless the user hid it (remembered in this browser);
  // on narrow screens it slides over the chat and closes after picking one.
  const [sideOpen, setSideOpen] = useState(() =>
    typeof window === "undefined" || (window.innerWidth > 1100 && !chatsHiddenSaved()));
  function showChats(open) {
    setSideOpen(open);
    if (window.innerWidth > 1100) saveChatsHidden(!open);
  }
  const saveTimer = useRef(null);
  const loadedRef = useRef(null); // the messages of a chat just opened: no need to save them back
  const clientsById = useMemo(() => Object.fromEntries((clients || []).map((c) => [c.id, c])), [clients]);
  const suggestions = useMemo(() => buildSuggestions(clients), [clients]);

  useEffect(() => {
    try { localStorage.setItem(storageKey(userEmail), JSON.stringify(messages.slice(-40))); } catch { /* storage full or blocked */ }
  }, [messages, userEmail]);

  useEffect(() => { try { localStorage.setItem(chatKey(userEmail), chatId); } catch { /* blocked */ } }, [chatId, userEmail]);

  // The chat list (searched on the server after a short pause while typing).
  const refreshChats = (q = search) => listChats(q).then((rows) => { setChats(rows); setChatsError(null); })
    .catch((e) => { setChatsError(e); setChats([]); });
  useEffect(() => {
    const t = setTimeout(() => refreshChats(search), search ? 300 : 0);
    return () => clearTimeout(t);
  }, [search]); // eslint-disable-line react-hooks/exhaustive-deps

  // Save the open chat a moment after it changes (not while the Assistant is still answering).
  useEffect(() => {
    if (busy || !messages.length || chatsError?.code === "no_table" || messages === loadedRef.current) return;
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(async () => {
      const title = meta.titleLocked ? meta.title : autoTitle(messages);
      const row = {
        id: chatId, client_ids: chatClients(messages, clients), messages: messages.slice(-300),
        message_count: messages.filter((m) => !m.context).length,
        search_text: messages.map((m) => m.text || "").join("\n").slice(0, 60000),
        ...(meta.titleLocked ? {} : { title }),
      };
      try {
        const saved = await saveChat(row);
        setChats((cs) => {
          const others = (cs || []).filter((c) => c.id !== chatId);
          const prev = (cs || []).find((c) => c.id === chatId);
          const item = { ...(prev || {}), id: chatId, title, client_ids: row.client_ids, message_count: row.message_count, updated_at: saved.updated_at, pinned: prev?.pinned || false };
          return search ? cs : [item, ...others].sort((a, b) => (b.pinned - a.pinned) || (b.updated_at > a.updated_at ? 1 : -1));
        });
        if (row.message_count >= 2) relatedChats(chatId).then(setRelated).catch(() => {});
      } catch (e) {
        if (e.code === "no_table") setChatsError(e);
        else console.warn("[chats] not saved:", e.message);
      }
    }, 900);
    return () => clearTimeout(saveTimer.current);
  }, [messages, busy, chatId, meta]); // eslint-disable-line react-hooks/exhaustive-deps

  function newChat() {
    if (busy) return;
    setChatId(uid());
    setMessages([]);
    setMeta({ title: "", titleLocked: false });
    setRelated([]);
    setAttach(null);
    if (window.innerWidth <= 1100) setSideOpen(false);
    setTimeout(() => inputRef.current?.focus(), 0);
  }

  async function openChat(id) {
    if (busy || id === chatId) return;
    try {
      const row = await loadChat(id);
      setChatId(row.id);
      loadedRef.current = row.messages || [];
      setMessages(loadedRef.current);
      setMeta({ title: row.title, titleLocked: !!row.title_locked });
      setRelated([]);
      relatedChats(row.id).then(setRelated).catch(() => {});
      if (window.innerWidth <= 1100) setSideOpen(false);
    } catch (e) {
      toast.error("Couldn't open the chat", e.message);
    }
  }

  async function renameChat(id, title) {
    try {
      await updateChat(id, { title, title_locked: true });
      setChats((cs) => (cs || []).map((c) => (c.id === id ? { ...c, title, title_locked: true } : c)));
      if (id === chatId) setMeta({ title, titleLocked: true });
    } catch (e) { toast.error("Couldn't rename it", e.message); }
  }

  async function pinChat(c) {
    try {
      await updateChat(c.id, { pinned: !c.pinned });
      refreshChats();
    } catch (e) { toast.error("Couldn't pin it", e.message); }
  }

  async function removeChat(c) {
    if (!(await confirmDialog(`Delete the chat "${c.title}"? This can't be undone.`))) return;
    try {
      await deleteChat(c.id);
      setChats((cs) => (cs || []).filter((x) => x.id !== c.id));
      setRelated((rs) => rs.filter((x) => x.id !== c.id));
      if (c.id === chatId) newChat();
    } catch (e) { toast.error("Couldn't delete it", e.message); }
  }

  // Continue an earlier discussion here: its conversation becomes context for the next question.
  async function bringIn(r) {
    try {
      const row = await loadChat(r.id);
      setMessages((ms) => [...ms, { id: uid(), role: "user", context: true, contextTitle: row.title, contextCount: row.message_count, text: chatAsContext(row) }]);
      setRelated((rs) => rs.filter((x) => x.id !== r.id));
      toast.success?.("Brought in", `"${row.title}" is now part of this chat. Ask your next question.`);
      setTimeout(() => inputRef.current?.focus(), 0);
    } catch (e) {
      toast.error("Couldn't bring it in", e.message);
    }
  }

  // Arriving from a client's Solution tab: put their request in the box, ready to send or edit.
  useEffect(() => {
    if (!initialInput) return;
    setInput(initialInput);
    onInitialInputUsed?.();
    setTimeout(() => inputRef.current?.focus(), 0);
  }, [initialInput]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [messages, busy]);

  function pickFile(file) {
    if (!file) return;
    if (file.size > 15 * 1024 * 1024) { toast.error("File too large", "Files over 15 MB can't be read."); return; }
    // Guess the client from the message box or the last client the chat opened; the user can change it.
    const typed = input.toLowerCase();
    const guess = (clients || []).find((c) => c.name && typed.includes(c.name.toLowerCase()));
    setAttach({ file, clientId: guess?.id || CHAT_ONLY });
    setTimeout(() => inputRef.current?.focus(), 0);
  }

  async function send(text) {
    let q = (text ?? input).trim();
    if (busy || (!q && !attach)) return;
    let fileText = null;
    if (attach?.clientId === CHAT_ONLY) {
      setBusy(true);
      setProgress({ status: `Reading ${attach.file.name}…`, steps: [], since: Date.now() });
      try {
        const r = await readAttachment(attach.file);
        fileText = r.text + (r.truncated ? "\n[File continues — only the first part is included.]" : "");
      } catch (e) {
        setBusy(false);
        toast.error("Couldn't read the file", e.message);
        return;
      }
      setBusy(false);
      q = `[Attached file: ${attach.file.name} — just this chat]\n${q || "Summarise this file."}`;
      setAttach(null);
    } else if (attach) {
      if (!attach.clientId) { toast.error("Choose a client", "Pick which client this file belongs to."); return; }
      const c = clientsById[attach.clientId];
      const label = (c?.name || "client") + (c?.department_name ? ` · ${c.department_name}` : "");
      setBusy(true);
      setProgress({ status: `Uploading ${attach.file.name}…`, steps: [], since: Date.now() });
      try {
        await uploadFile(attach.clientId, attach.file);
        logActivity(attach.clientId, userEmail, "file_uploaded", `attached a file (${attach.file.name})`).catch(() => {});
        syncKnowledge({ clientId: attach.clientId }).catch(() => {}); // index it for later searches
      } catch (e) {
        setBusy(false);
        toast.error("Upload failed", e.message || String(e));
        return;
      }
      setBusy(false);
      q = `[Attached file: ${attach.file.name} — client: ${label}]\n${q || "Summarise this file."}`;
      setAttach(null);
    }
    const userMsg = { id: uid(), role: "user", text: q, ...(fileText ? { fileText } : {}) };
    const next = [...messages, userMsg];
    setMessages(next);
    setInput("");
    setBusy(true);
    setProgress({ status: "", steps: [], since: Date.now() });
    try {
      const history = next.filter((m) => !m.error).map((m) => ({ role: m.role, text: historyText(m) }));
      const res = await askAgent(history, (ev) => setProgress((p) => (
        ev.type === "step" ? { ...p, steps: [...p.steps, ev.label] } : { ...p, status: ev.label || p.status }
      )), chatId);
      setMessages((ms) => [...ms, {
        id: uid(), role: "assistant", text: res.reply || "", steps: res.steps || [],
        proposals: (res.proposals || []).map((p) => ({ ...p, id: uid(), state: "pending", original: clone(p.args) })),
        sources: res.sources || [], lookedAt: res.looked_at || 0, mode: res.mode, model: res.model, ms: res.timing?.total_ms,
      }]);
    } catch (e) {
      setMessages((ms) => [...ms, { id: uid(), role: "assistant", error: true, code: e.code, text: e.message }]);
    } finally {
      setBusy(false);
      inputRef.current?.focus();
    }
  }

  function setProposal(msgId, propId, patch) {
    setMessages((ms) => ms.map((m) => (m.id !== msgId ? m : {
      ...m, proposals: m.proposals.map((p) => (p.id === propId ? { ...p, ...patch } : p)),
    })));
  }

  // ---------- applying approved actions (all through the normal client update path) ----------
  function apply(msg, p) {
    const a = p.args || {};
    if (p.type === "propose_lesson") return saveLesson(msg, p);
    const c = clientsById[a.client_id];
    if (!c && p.type !== "draft_email" && p.type !== "write_document") {
      toast.error("Client not found", "It may have been deleted or renamed.");
      return;
    }
    if (p.type === "update_client") {
      const patch = {};
      Object.keys(FIELD_KEYS).forEach((k) => {
        if (a[k] === undefined || a[k] === null || a[k] === "") return;
        if (k === "stage" && !STAGES.includes(a[k])) return;
        patch[FIELD_KEYS[k]] = a[k];
      });
      if (!Object.keys(patch).length) return toast.error("Nothing to change");
      updateClient(c.id, patch, { action: "assistant_update", detail: "updated " + Object.keys(patch).map((k) => FIELD_LABELS[Object.keys(FIELD_KEYS).find((x) => FIELD_KEYS[x] === k)]).join(", ") + " via Assistant" });
    } else if (p.type === "update_gathering") {
      const gathering = [...(c.gathering || [])];
      (a.answers || []).forEach(({ question, answer }) => {
        const i = gathering.findIndex((g) => (g.question || "").trim().toLowerCase() === (question || "").trim().toLowerCase());
        const now = new Date().toISOString();
        if (i >= 0) gathering[i] = { ...gathering[i], answer, updatedAt: now };
        else gathering.push({ id: uid(), question, answer, updatedAt: now });
      });
      updateClient(c.id, { gathering }, { action: "assistant_update", detail: `updated ${a.answers?.length || 0} gathering answer(s) via Assistant` });
    } else if (p.type === "add_issue") {
      const text = (a.text || "").trim();
      if (!text) return;
      updateClient(c.id, { issues: [{ id: uid(), text, resolved: false, createdAt: new Date().toISOString() }, ...(c.issues || [])] },
        { action: "issue_added", detail: `logged an issue via Assistant: "${text.slice(0, 60)}"` });
    }
    setProposal(msg.id, p.id, { state: "done" });
    logAssistantAudit({ action: p.type, clientId: c.id, input: a, result: "applied" });
    toast.success?.("Done", p.client_name ? `Updated ${p.client_name}` : undefined);
  }

  async function saveLesson(msg, p) {
    const a = p.args || {};
    setProposal(msg.id, p.id, { locking: true });
    try {
      const r = await addLesson({ text: a.text, stage: a.stage, client_id: clientsById[a.client_id] ? a.client_id : null, why: a.why, source: "chat" });
      setProposal(msg.id, p.id, { state: "done", locking: false, saved: r.duplicate ? r.lesson?.status : r.status });
      logAssistantAudit({ action: "propose_lesson", clientId: a.client_id || null, input: { text: a.text, stage: a.stage }, result: r.duplicate ? "already saved" : r.status });
      if (r.duplicate) toast.success?.("Already remembered", r.message);
      else toast.success?.(r.status === "active" ? "Lesson saved" : "Lesson sent for approval",
        r.status === "active" ? "The Assistant will follow it from now on." : "An admin approves it in Settings → Agent memory.");
    } catch (e) {
      setProposal(msg.id, p.id, { locking: false });
      toast.error("Couldn't save the lesson", e.message);
    }
  }

  // What the user asked for between a card's first draft and this one — the "why" behind their corrections.
  function chatBetween(firstMsgId, lastMsgId) {
    const i = messages.findIndex((m) => m.id === firstMsgId);
    const j = messages.findIndex((m) => m.id === lastMsgId);
    if (i < 0 || j <= i) return "";
    return messages.slice(i + 1, j).filter((m) => m.role === "user").map((m) => "- " + (m.text || "").slice(0, 400)).join("\n");
  }

  // Approved work becomes an example for next time; anything the user changed first becomes a correction.
  function learnFromApproval(msg, p, { kind, title, text, before, ref, content }) {
    if (p.learned) return;
    setProposal(msg.id, p.id, { learned: true });
    const clientId = clientsById[p.args?.client_id] ? p.args.client_id : null;
    saveExample({ kind, client_id: clientId, ref: ref || `chat:${p.id}`, title, text, content });
    if (before != null) recordCorrection({ kind, clientId, title, before, after: text, chatNotes: "" });
  }

  function emailOpened(msg, p) {
    setProposal(msg.id, p.id, { state: "done" });
    logAssistantAudit({ action: "draft_email", clientId: p.args?.client_id, input: p.args, result: "opened in Gmail" });
    const asText = (x) => `Subject: ${x?.subject || ""}\n\n${x?.body || ""}`;
    learnFromApproval(msg, p, { kind: "email", title: `${p.args?.recipient_type || ""} email: ${p.args?.subject || ""}`.trim(),
      text: `To: ${p.args?.recipient_name || ""}\n${asText(p.args)}`, before: `To: ${p.original?.recipient_name || ""}\n${asText(p.original)}` });
  }

  function docApproved(msg, p) {
    const a = p.args || {};
    learnFromApproval(msg, p, { kind: "document", title: `${a.kind || "Document"}: ${a.title || ""}`, text: a.markdown || "",
      before: p.original?.markdown ?? null, content: { kind: a.kind } });
  }

  async function saveDocToFiles(msg, p) {
    const a = p.args || {};
    const c = clientsById[a.client_id];
    if (!c) return;
    const name = `${(a.title || "Document").replace(/[^\w\- ]+/g, "").trim() || "Document"}.doc`;
    try {
      await uploadFile(c.id, new File([markdownToWordBlob(a.title, a.markdown)], name, { type: "application/msword" }));
      logActivity(c.id, userEmail, "file_uploaded", `saved ${a.kind || "document"} "${a.title}" from Assistant`);
      setProposal(msg.id, p.id, { state: "done" });
      docApproved(msg, p);
      logAssistantAudit({ action: "write_document", clientId: c.id, input: { title: a.title, kind: a.kind }, result: `saved to Files as ${name}` });
      toast.success?.("Saved to Files", p.client_name || undefined);
    } catch (e) {
      toast.error("Couldn't save the file", e.message);
    }
  }

  // Lock: saves the Problem spec / Architecture as a new version of the client's Solution file.
  async function lockSpec(msg, p) {
    const a = p.args || {};
    const c = clientsById[a.client_id];
    if (!c) return toast.error("Client not found", "It may have been deleted or renamed.");
    const isArch = p.type === "architecture";
    const label = isArch ? "Architecture" : "Problem spec";
    setProposal(msg.id, p.id, { locking: true });
    try {
      const row = await lockSolutionSection({ clientId: c.id, section: isArch ? "architecture" : "problem", data: a, calc: p.calc });
      setProposal(msg.id, p.id, { state: "done", locking: false, version: row.version });
      logActivity(c.id, userEmail, "solution_locked", `locked ${label} v${row.version} "${a.title}" via Assistant`);
      logAssistantAudit({ action: isArch ? "lock_architecture" : "lock_problem_spec", clientId: c.id, input: { title: a.title, version: row.version }, result: `locked v${row.version}` });
      toast.success?.(`${label} locked · v${row.version}`, p.client_name || undefined);
      syncKnowledge({ clientId: c.id }).catch(() => {});
      // Learning memory: the locked version is approved work. If it was redrafted in this chat after
      // the user's corrections, the first draft vs. this one is a correction worth learning from.
      const toText = (args, calc) => (isArch ? archToMarkdown(args, calc, "") : specToMarkdown(args, calc, ""));
      const text = toText(a, p.calc);
      saveExample({ kind: isArch ? "architecture" : "problem", client_id: c.id, ref: `solution:${row.id || `${c.id}:${row.version}`}`,
        title: `${label} · ${a.title || ""}`, text, content: { version: row.version } });
      const first = messages.flatMap((m) => (m.proposals || []).map((x) => ({ m, x })))
        .find(({ x }) => x.type === p.type && x.args?.client_id === c.id);
      if (first && first.x.id !== p.id) {
        recordCorrection({ kind: isArch ? "architecture" : "problem", clientId: c.id, title: `${label} · ${a.title || ""}`,
          before: toText(first.x.original || first.x.args, first.x.calc), after: text, chatNotes: chatBetween(first.m.id, msg.id) });
      }
    } catch (e) {
      setProposal(msg.id, p.id, { locking: false });
      toast.error(`Couldn't lock the ${label.toLowerCase()}`, e.message);
    }
  }

  const empty = messages.length === 0;

  return (
    <div className={"as-shell" + (sideOpen ? " side-open" : "")}>
    <ChatSidebar
      chats={chats} activeId={chatId} search={search} onSearch={setSearch}
      onOpen={openChat} onNew={newChat} onRename={renameChat} onPin={pinChat} onDelete={removeChat}
      related={related} onBringIn={bringIn} error={chatsError} clientsById={clientsById} busy={busy}
      open={sideOpen} onClose={() => showChats(false)}
    />
    {sideOpen && <div className="cs-backdrop" onClick={() => setSideOpen(false)} />}
    <div className="as-page">
      <div className="as-head">
        <div className="as-head-title">
          {!sideOpen && (
            <button type="button" className="btn btn-ghost btn-sm as-chats-btn" onClick={() => showChats(true)} aria-label="Show chats" title="Show chats">
              <PanelLeftExpand size={18} />
            </button>
          )}
          <ColorIcon name="bot" size={26} />
          <div>
            <h1 className="page-title" style={{ fontSize: 20 }}>Assistant</h1>
            <div className="page-sub">Looks things up in CoreDesk, drafts emails and PRDs. Nothing changes or gets sent until you approve.</div>
            <KnowledgeStatus />
          </div>
        </div>
        {!empty && (
          <button type="button" className="btn btn-sm" onClick={newChat} disabled={busy} title="Start a new chat (this one stays saved)">
            <Plus size={14} /> New chat
          </button>
        )}
      </div>

      <div className="as-scroll" ref={scrollRef}>
        {empty && (
          <div className="as-empty">
            <div className="as-empty-title">Hi {firstName(userEmail)}, what should we work on?</div>
            <div className="as-suggestions">
              {suggestions.map((s) => (
                <button key={s} type="button" className="as-suggestion" onClick={() => send(s)}>
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((m) => (
          <div key={m.id} className={"as-msg " + (m.role === "user" ? "as-user" : "as-bot")}>
            {m.role === "user" && m.context ? (
              <div className="as-context" title={m.text.slice(0, 600)}>
                <History size={13} /> Brought in from an earlier chat: <b>{m.contextTitle}</b>
                {m.contextCount ? <span> · {m.contextCount} messages</span> : null}
                <button type="button" className="as-link" onClick={() => setMessages((ms) => ms.filter((x) => x.id !== m.id))}>Remove</button>
              </div>
            ) : m.role === "user" ? (
              <div className="as-bubble">{m.text}</div>
            ) : m.error ? (
              <div className="as-error">
                <b>{m.code === "no_ai_key" ? "The assistant isn't set up yet" : "Couldn't get an answer"}</b>
                <div>{m.text}</div>
              </div>
            ) : (
              <div className="as-answer">
                {(m.steps?.length > 0 || m.mode === "reasoning") && (
                  <div className="as-steps">
                    {m.mode === "reasoning" && <span className="as-step as-step-think"><Sparkle size={12} /> Deep reasoning</span>}
                    {m.steps?.map((s, i) => <span key={i} className="as-step"><Check size={12} /> {s.label}</span>)}
                  </div>
                )}
                {m.text && <CitedAnswer text={m.text} sources={m.sources} lookedAt={m.lookedAt} clientsById={clientsById} onOpenClient={onOpenClient} />}
                <div className="as-meta">
                  {m.ms > 0 && <span className="as-time">Answered in {(m.ms / 1000).toFixed(1)}s</span>}
                  <AnswerFeedback m={m} question={[...messages.slice(0, messages.indexOf(m))].reverse().find((x) => x.role === "user" && !x.context)?.text}
                    onRated={(patch) => setMessages((ms) => ms.map((x) => (x.id === m.id ? { ...x, ...patch } : x)))} />
                </div>
                {m.proposals?.map((p) => p.type === "dashboard" ? (
                  <AssistantDashboard
                    key={p.id}
                    p={p}
                    clients={clients}
                    onOpenClient={onOpenClient}
                    onDismiss={() => setProposal(m.id, p.id, { state: "dismissed" })}
                  />
                ) : (
                  <ProposalCard
                    key={p.id}
                    p={p}
                    client={clientsById[p.args?.client_id]}
                    onOpenClient={onOpenClient}
                    onChange={(args) => setProposal(m.id, p.id, { args: { ...p.args, ...args } })}
                    onApply={() => apply(m, p)}
                    onDismiss={() => setProposal(m.id, p.id, { state: "dismissed" })}
                    onMarkDone={() => emailOpened(m, p)}
                    onSaveDoc={() => saveDocToFiles(m, p)}
                    onDocDownloaded={() => docApproved(m, p)}
                    onLock={() => lockSpec(m, p)}
                  />
                ))}
              </div>
            )}
          </div>
        ))}

        {busy && (
          <div className="as-msg as-bot">
            <div className="as-answer">
              {progress.steps.length > 0 && (
                <div className="as-steps">
                  {progress.steps.map((s, i) => <span key={i} className="as-step"><Check size={12} /> {s}</span>)}
                </div>
              )}
              <div className="as-thinking"><span /><span /><span /> {progress.status || "Working on it…"} <Elapsed since={progress.since} /></div>
            </div>
          </div>
        )}
      </div>

      {attach && (
        <div className="as-attach">
          <FileText size={15} />
          <span className="as-attach-name" title={attach.file.name}>{attach.file.name}</span>
          <label>
            Save to
            <select className="input" value={attach.clientId} onChange={(e) => setAttach((a) => ({ ...a, clientId: e.target.value }))}>
              <option value={CHAT_ONLY}>No client — just this chat</option>
              {[...(clients || [])].sort((a, b) => (a.name || "").localeCompare(b.name || "")).map((c) => (
                <option key={c.id} value={c.id}>{c.name || "Untitled"}{c.department_name ? ` · ${c.department_name}` : ""}</option>
              ))}
            </select>
          </label>
          <button type="button" className="btn btn-ghost" onClick={() => setAttach(null)} aria-label="Remove file"><X size={14} /></button>
        </div>
      )}
      <form className="as-composer" onSubmit={(e) => { e.preventDefault(); send(); }}>
        <input ref={fileRef} type="file" hidden onChange={(e) => { pickFile(e.target.files?.[0]); e.target.value = ""; }} />
        <button type="button" className="btn as-attach-btn" onClick={() => fileRef.current?.click()} disabled={busy}
          aria-label="Attach a file" title="Attach a file (PDF, Word, Excel, PowerPoint, photo)">
          <Attach size={18} />
        </button>
        <textarea
          ref={inputRef}
          rows={1}
          value={input}
          aria-label="Message the assistant"
          placeholder={attach ? "What should I do with this file? (Enter = summarise)" : "Ask about a client, or tell me what to draft…"}
          onChange={(e) => setInput(e.target.value)}
          onPaste={(e) => { const f = e.clipboardData?.files?.[0]; if (f) { e.preventDefault(); pickFile(f); } }}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }}
        />
        <button type="submit" className="btn btn-primary" disabled={busy || (!input.trim() && !attach)} aria-label="Send">
          <Send size={16} />
        </button>
      </form>
    </div>
    </div>
  );
}

/* ---------------------------------------------------------------- knowledge base status */

const KB_KEY = "cd.kb.status";
const KB_EVERY_MS = 10 * 60 * 1000; // refresh at most every 10 minutes when the page opens

function ago(iso) {
  if (!iso) return "";
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
}

// Keeps the knowledge base fresh: when the Assistant opens, new or changed files and notes are read in the background.
function KnowledgeStatus() {
  const [st, setSt] = useState(() => { try { return JSON.parse(localStorage.getItem(KB_KEY) || "null"); } catch { return null; } });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);

  async function run(retryErrors = false) {
    setBusy(true);
    setErr(null);
    try {
      const res = await syncKnowledge({ retryErrors, onProgress: (p) => setSt((s) => ({ ...s, progress: p.indexed, remaining: p.remaining })) });
      const next = { totals: res.totals, at: new Date().toISOString() };
      setSt(next);
      localStorage.setItem(KB_KEY, JSON.stringify(next));
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (!st?.at || Date.now() - new Date(st.at).getTime() > KB_EVERY_MS) run();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  if (err?.code === "no_backend" || err?.code === "network") return null; // local preview without the API
  if (err?.code === "no_table") return null; // knowledge base not set up yet: the Assistant works without it
  if (err) {
    return (
      <div className="as-kb as-kb-warn">
        Knowledge base: {err.message}
        <button type="button" className="as-link" onClick={() => run()}>Try again</button>
      </div>
    );
  }
  const t = st?.totals;
  const errors = t?.errors || [];
  return (
    <div className="as-kb">
      {busy
        ? <>Knowledge base: reading new files and notes…{st?.progress ? ` ${st.progress} done` : ""}{st?.remaining ? `, ${st.remaining} to go` : ""}</>
        : t ? <>Knowledge base: {t.files} file{t.files === 1 ? "" : "s"}{t.pdfs ? ` (${t.pdfs} PDF${t.pdfs === 1 ? "" : "s"})` : ""}, client notes{t.library ? ` and ${t.library} library document${t.library === 1 ? "" : "s"}` : ""} · updated {ago(st.at)}</>
          : <>Knowledge base: not read yet</>}
      {!busy && errors.length > 0 && (
        <span className="as-kb-err" title={errors.map((e) => `${e.title}: ${e.error}`).join("\n")}> · {errors.length} couldn't be read</span>
      )}
      {!busy && <button type="button" className="as-link" onClick={() => run(errors.length > 0)}>Update now</button>}
    </div>
  );
}

// Seconds since the question was sent, ticking while the agent works.
function Elapsed({ since }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const s = Math.max(0, Math.floor((now - since) / 1000));
  return s >= 2 ? <span className="as-elapsed">{s}s</span> : null;
}

/* ---------------------------------------------------------------- citations */

// [S3] / [S1, S4] in the answer become numbered chips; clicking one opens the
// Sources panel on that source. "(general knowledge)" gets a muted label so
// facts from CoreDesk and facts from the model's own knowledge look different.
function citeHtml(html, sources) {
  const num = Object.fromEntries((sources || []).map((s, i) => [s.id, i + 1]));
  return html
    .replace(/\s?\[(S\d+(?:\s*,\s*S\d+)*)\]/g, (_, ids) => {
      const chips = ids.split(",").map((x) => x.trim()).filter((x) => num[x])
        .map((x) => `<button type="button" class="as-cite" data-src="${x}" title="Show source ${num[x]}">${num[x]}</button>`);
      return chips.length ? `<span class="as-cites">${chips.join("")}</span>` : "";
    })
    .replace(/\((general knowledge)\)/gi, '<span class="as-prov" title="Not from CoreDesk data — from general industry knowledge">general knowledge</span>');
}

function CitedAnswer({ text, sources, lookedAt, clientsById, onOpenClient }) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(null);
  const listRef = useRef(null);
  const html = useMemo(() => citeHtml(markdownToHtml(text), sources), [text, sources]);

  function onClick(e) {
    const chip = e.target.closest?.(".as-cite");
    if (!chip) return;
    setOpen(true);
    setActive(chip.dataset.src);
    setTimeout(() => listRef.current?.querySelector(`[data-src="${chip.dataset.src}"]`)?.scrollIntoView({ block: "nearest", behavior: "smooth" }), 0);
  }

  return (
    <>
      <div className="as-md" onClick={onClick} dangerouslySetInnerHTML={{ __html: html }} />
      {sources?.length > 0 && (
        <div className="as-sources">
          <button type="button" className="as-sources-toggle" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
            <ChevronDown size={14} className={"chev-src" + (open ? " is-open" : "")} />
            Sources · {sources.length} cited{lookedAt > sources.length ? ` of ${lookedAt} looked at` : ""}
          </button>
          <Collapse open={open}>
            <ol className="as-sources-list" ref={listRef}>
              {sources.map((s, i) => {
                const client = s.client_id && clientsById[s.client_id];
                return (
                  <li key={s.id} data-src={s.id} className={active === s.id ? "is-active" : ""}>
                    <span className="as-src-num">{i + 1}</span>
                    <div className="as-src-body">
                      <div className="as-src-head">
                        <span className="as-src-kind">{s.kind}</span>
                        <span className="as-src-title">{s.title}</span>
                        {client && (
                          <button type="button" className="as-src-open" onClick={() => onOpenClient?.(client.id)}>
                            Open client <ArrowUpRight size={11} />
                          </button>
                        )}
                      </div>
                      {s.snippet && <div className="as-src-snippet">{s.snippet}</div>}
                    </div>
                  </li>
                );
              })}
            </ol>
          </Collapse>
        </div>
      )}
    </>
  );
}

/* ---------------------------------------------------------------- cards */

function ClientChip({ client, name, onOpenClient }) {
  if (!client && !name) return null;
  return (
    <button type="button" className="as-chip" onClick={() => client && onOpenClient?.(client.id)} disabled={!client}>
      {name || client?.name} {client && <ArrowUpRight size={12} />}
    </button>
  );
}

// 👍 / 👎 under each answer. A 👎 asks what was wrong — that comment is what lessons get learned from.
function AnswerFeedback({ m, question, onRated }) {
  const toast = useToast();
  const [asking, setAsking] = useState(false);
  const [comment, setComment] = useState("");
  const [sending, setSending] = useState(false);
  if (!m.text) return null;

  async function send(rating, why = "") {
    setSending(true);
    try {
      await sendFeedback({ rating, comment: why, question, answer: m.text, model: m.model });
      onRated({ rated: rating });
      setAsking(false);
      if (rating < 0) toast.success?.("Thanks — noted", why ? "An admin can turn this into a lesson in Settings → Agent memory." : undefined);
    } catch (e) {
      toast.error("Couldn't send feedback", e.message);
    } finally {
      setSending(false);
    }
  }

  if (m.rated) return <span className="as-fb-done">{m.rated > 0 ? "👍 Thanks" : "👎 Noted"}</span>;
  return (
    <span className="as-fb">
      {!asking && <>
        <button type="button" className="as-fb-btn" title="Good answer" aria-label="Good answer" disabled={sending} onClick={() => send(1)}>👍</button>
        <button type="button" className="as-fb-btn" title="Something was wrong" aria-label="Something was wrong" disabled={sending} onClick={() => setAsking(true)}>👎</button>
      </>}
      {asking && (
        <form className="as-fb-ask" onSubmit={(e) => { e.preventDefault(); send(-1, comment.trim()); }}>
          <input className="input" autoFocus value={comment} onChange={(e) => setComment(e.target.value)}
            placeholder="What was wrong or missing? (helps it learn)" aria-label="What was wrong" />
          <button type="submit" className="btn btn-sm btn-primary" disabled={sending}>Send</button>
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => setAsking(false)}>Cancel</button>
        </form>
      )}
    </span>
  );
}

function CardShell({ title, icon, p, client, onOpenClient, children, actions }) {
  return (
    <div className={"as-card" + (p.state !== "pending" ? " is-" + p.state : "")}>
      <div className="as-card-head">
        <span className="as-card-icon">{icon}</span>
        <span className="as-card-title">{title}</span>
        <ClientChip client={client} name={p.client_name} onOpenClient={onOpenClient} />
        {p.state === "done" && <span className="as-badge as-badge-done">Done</span>}
        {p.state === "dismissed" && <span className="as-badge">Dismissed</span>}
      </div>
      <div className="as-card-body">{children}</div>
      {p.state === "pending" && actions && <div className="as-card-actions">{actions}</div>}
    </div>
  );
}

function ProposalCard({ p, client, onOpenClient, onChange, onApply, onDismiss, onMarkDone, onSaveDoc, onDocDownloaded, onLock }) {
  const a = p.args || {};
  const toast = useToast();
  const [docView, setDocView] = useState("preview");

  if (p.type === "calculation") {
    const s = p.data?.summary || {};
    return (
      <CardShell p={p} client={client} onOpenClient={onOpenClient} icon={<Cpu size={16} />}
        title={"Vision calculation" + (s.camera ? ` · ${s.camera}` : "")}
        actions={<button type="button" className="btn btn-ghost btn-sm" onClick={onDismiss}>Hide</button>}>
        <CalcTable calc={p.data} />
      </CardShell>
    );
  }

  if (p.type === "architecture") {
    const fileBase = (a.title || "Architecture").replace(/[^\w\- ]+/g, "").trim() || "Architecture";
    return (
      <CardShell p={p} client={client} onOpenClient={onOpenClient} icon={<Cpu size={16} />}
        title={`Architecture${p.state === "done" ? ` · locked v${p.version}` : " · draft"}`}
        actions={<>
          <button type="button" className="btn btn-primary btn-sm" onClick={onLock} disabled={p.locking || !client}
            title={client ? "Save as a new locked version of this client's Solution file" : "Client not found"}>
            <Check size={14} /> {p.locking ? "Locking…" : "Lock architecture"}
          </button>
          <button type="button" className="btn btn-sm" onClick={() => downloadBlob(markdownToWordBlob(a.title, archToMarkdown(a, p.calc, "Draft — not locked")), fileBase + ".doc", "application/msword")}>
            <DocumentArrowDown size={14} /> Word
          </button>
          <DiagramDownloads arch={a} checks={p.calc} />
          <button type="button" className="btn btn-ghost btn-sm" onClick={onDismiss}>Dismiss</button>
        </>}>
        {p.state === "pending" && <div className="as-reason">Check the diagram and the warnings, then lock it. To change something, tell the Assistant (e.g. "use USB3 cameras" or "add a reject pusher") and it redraws.</div>}
        {p.state === "done" && client && (
          <div className="as-reason">
            Saved to the client's Solution file.{" "}
            <button type="button" className="as-link" onClick={() => onOpenClient?.(client.id, "solution")}>Open the Solution tab <ArrowUpRight size={11} /></button>
          </div>
        )}
        <ArchitectureView arch={a} checks={p.calc} />
      </CardShell>
    );
  }

  if (p.type === "problem_spec") {
    const fileBase = (a.title || "Problem spec").replace(/[^\w\- ]+/g, "").trim() || "Problem spec";
    return (
      <CardShell p={p} client={client} onOpenClient={onOpenClient} icon={<FileText size={16} />}
        title={`Problem spec${p.state === "done" ? ` · locked v${p.version}` : " · draft"}`}
        actions={<>
          <button type="button" className="btn btn-primary btn-sm" onClick={onLock} disabled={p.locking || !client}
            title={client ? "Save as a new locked version of this client's Solution file" : "Client not found"}>
            <Check size={14} /> {p.locking ? "Locking…" : "Lock spec"}
          </button>
          <button type="button" className="btn btn-sm" onClick={() => downloadBlob(markdownToWordBlob(a.title, specToMarkdown(a, p.calc, "Draft — not locked")), fileBase + ".doc", "application/msword")}>
            <DocumentArrowDown size={14} /> Download Word
          </button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onDismiss}>Dismiss</button>
        </>}>
        {p.state === "pending" && <div className="as-reason">Check it, then lock it. To change something, tell the Assistant (e.g. "the line runs at 20 m/min") and it redrafts.</div>}
        {p.state === "done" && client && (
          <div className="as-reason">
            Saved to the client's Solution file.{" "}
            <button type="button" className="as-link" onClick={() => onOpenClient?.(client.id, "solution")}>Open the Solution tab <ArrowUpRight size={11} /></button>
          </div>
        )}
        <SpecView spec={a} calc={p.calc} />
      </CardShell>
    );
  }

  if (p.type === "propose_lesson") {
    return (
      <CardShell p={p} client={client} onOpenClient={onOpenClient} icon={<Sparkle size={16} />}
        title={p.state === "done" ? (p.saved === "active" ? "Lesson saved" : "Lesson waiting for admin approval") : "Remember this for next time?"}
        actions={<>
          <button type="button" className="btn btn-primary btn-sm" onClick={onApply} disabled={p.locking || !(a.text || "").trim()}>
            <Check size={14} /> {p.locking ? "Saving…" : "Save lesson"}
          </button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onDismiss}>Not a rule</button>
        </>}>
        {p.state === "pending" && <div className="as-reason">The Assistant will follow this in all future work. Edit it so it's right; save only general rules, not one-off facts.</div>}
        {a.why && <div className="as-reason">Learned from: {a.why}</div>}
        <textarea className="input" rows={2} value={a.text || ""} disabled={p.state !== "pending"} onChange={(e) => onChange({ text: e.target.value })} aria-label="Lesson" />
        <label className="as-field"><span>Applies to</span>
          <select className="input" value={a.stage || "General"} disabled={p.state !== "pending"} onChange={(e) => onChange({ stage: e.target.value })}>
            {LESSON_STAGES.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </label>
      </CardShell>
    );
  }

  if (p.type === "draft_email") {
    const url = gmailComposeUrl({ to: a.to_email || "", subject: a.subject || "", body: a.body || "" });
    return (
      <CardShell p={p} client={client} onOpenClient={onOpenClient} icon={<Mail size={16} />}
        title={`Email to ${a.recipient_name || "recipient"}${a.recipient_type ? ` · ${a.recipient_type}` : ""}`}
        actions={<>
          <a className="btn btn-primary btn-sm" href={url} target="_blank" rel="noopener noreferrer" onClick={onMarkDone}><Mail size={14} /> Open in Gmail</a>
          <button type="button" className="btn btn-sm" onClick={() => { navigator.clipboard?.writeText(`Subject: ${a.subject}\n\n${a.body}`); toast.success?.("Copied"); }}><Copy size={14} /> Copy</button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onDismiss}>Dismiss</button>
        </>}>
        <label className="as-field"><span>To</span><input className="input" value={a.to_email || ""} onChange={(e) => onChange({ to_email: e.target.value })} /></label>
        <label className="as-field"><span>Subject</span><input className="input" value={a.subject || ""} onChange={(e) => onChange({ subject: e.target.value })} /></label>
        <textarea className="input as-email-body" value={a.body || ""} rows={Math.min(18, Math.max(6, (a.body || "").split("\n").length + 1))} onChange={(e) => onChange({ body: e.target.value })} aria-label="Email body" />
      </CardShell>
    );
  }

  if (p.type === "update_client") {
    const rows = Object.keys(FIELD_LABELS).filter((k) => a[k] !== undefined && a[k] !== null && a[k] !== "");
    return (
      <CardShell p={p} client={client} onOpenClient={onOpenClient} icon={<Sparkle size={16} />} title="Update client"
        actions={<>
          <button type="button" className="btn btn-primary btn-sm" onClick={onApply}><Check size={14} /> Approve</button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onDismiss}>Dismiss</button>
        </>}>
        {a.reason && <div className="as-reason">{a.reason}</div>}
        <table className="as-diff"><tbody>
          {rows.map((k) => (
            <tr key={k}>
              <th>{FIELD_LABELS[k]}</th>
              <td className="as-old">{client ? String(client[FIELD_KEYS[k]] || "—") : ""}</td>
              <td className="as-new">{String(a[k])}</td>
            </tr>
          ))}
        </tbody></table>
      </CardShell>
    );
  }

  if (p.type === "update_gathering") {
    return (
      <CardShell p={p} client={client} onOpenClient={onOpenClient} icon={<Sparkle size={16} />} title={`Gathering answers (${a.answers?.length || 0})`}
        actions={<>
          <button type="button" className="btn btn-primary btn-sm" onClick={onApply}><Check size={14} /> Approve</button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onDismiss}>Dismiss</button>
        </>}>
        {(a.answers || []).map((x, i) => (
          <div key={i} className="as-qa"><div className="as-q">{x.question}</div><div className="as-a">{x.answer}</div></div>
        ))}
      </CardShell>
    );
  }

  if (p.type === "add_issue") {
    return (
      <CardShell p={p} client={client} onOpenClient={onOpenClient} icon={<X size={16} />} title="Log an issue"
        actions={<>
          <button type="button" className="btn btn-primary btn-sm" onClick={onApply}><Check size={14} /> Approve</button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onDismiss}>Dismiss</button>
        </>}>
        <textarea className="input" rows={2} value={a.text || ""} onChange={(e) => onChange({ text: e.target.value })} aria-label="Issue" />
      </CardShell>
    );
  }

  if (p.type === "write_document") {
    const fileBase = (a.title || "Document").replace(/[^\w\- ]+/g, "").trim() || "Document";
    return (
      <CardShell p={p} client={client} onOpenClient={onOpenClient} icon={<DocumentArrowDown size={16} />} title={`${a.kind || "Document"}: ${a.title || ""}`}
        actions={<>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => { downloadBlob(markdownToWordBlob(a.title, a.markdown), fileBase + ".doc", "application/msword"); onDocDownloaded?.(); }}><DocumentArrowDown size={14} /> Download Word</button>
          <button type="button" className="btn btn-sm" onClick={() => downloadBlob(a.markdown || "", fileBase + ".md", "text/markdown")}>Download .md</button>
          {client && <button type="button" className="btn btn-sm" onClick={onSaveDoc}>Save to client Files</button>}
          <button type="button" className="btn btn-ghost btn-sm" onClick={onDismiss}>Dismiss</button>
        </>}>
        <div className="as-doc-tabs">
          <button type="button" className={docView === "preview" ? "active" : ""} onClick={() => setDocView("preview")}>Preview</button>
          <button type="button" className={docView === "edit" ? "active" : ""} onClick={() => setDocView("edit")}>Edit</button>
        </div>
        {docView === "preview"
          ? <div className="as-doc as-md" dangerouslySetInnerHTML={{ __html: markdownToHtml(a.markdown) }} />
          : <textarea className="input as-doc-edit" value={a.markdown || ""} onChange={(e) => onChange({ markdown: e.target.value })} aria-label="Document Markdown" />}
      </CardShell>
    );
  }

  return null;
}
