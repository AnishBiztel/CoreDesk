import { useEffect, useMemo, useRef, useState } from "react";
import { askAgent, markdownToHtml, markdownToWordBlob, gmailComposeUrl } from "../lib/agentApi";
import { uploadFile, logActivity } from "../lib/api";
import { uid, downloadBlob } from "../lib/helpers";
import {
  Send, Sparkle, Copy, Mail, DocumentArrowDown, Check, X, ArrowUpRight, Plus, ColorIcon,
} from "../lib/icons";
import { useToast } from "./Toast";
import AssistantDashboard from "./AssistantDashboard";

const SUGGESTIONS = [
  "Build a dashboard of client activity and updates for the last 30 days.",
  "Which clients haven't been contacted in 30 days? Draft check-in emails for each.",
  "Summarise where we are with Stellantis and suggest next steps.",
  "Write a PRD for Ather based on everything in CoreDesk.",
  "Ask our camera vendor for a quote on 4 more units.",
  "Which clients have overdue next actions?",
];

const FIELD_LABELS = {
  next_action: "Next action", next_action_date: "Next action due", last_contact: "Last contact",
  summary: "Summary", contact: "Contact", industry: "Industry", priority: "Priority", stage: "Stage",
};
const FIELD_KEYS = {
  next_action: "nextAction", next_action_date: "nextActionDate", last_contact: "lastContact",
  summary: "overview", contact: "contact", industry: "industry", priority: "priority", stage: "stage",
};
const STAGES = ["Lead", "Discovery", "POC", "Contract", "Deployed", "Live Support"];

function storageKey(email) {
  return "cd.assistant." + (email || "me");
}

function firstName(email) {
  const n = (email || "").split("@")[0].split(/[._-]/)[0];
  return n ? n[0].toUpperCase() + n.slice(1) : "there";
}

// What the model should remember about the cards it produced earlier.
function historyText(m) {
  if (m.role !== "assistant" || !m.proposals?.length) return m.text || "";
  const notes = m.proposals.map((p) => {
    if (p.type === "dashboard") return `dashboard "${p.args.title}" — shown`;
    const what = p.type === "draft_email" ? `email to ${p.args.recipient_name} ("${p.args.subject}")`
      : p.type === "write_document" ? `${p.args.kind || "document"} "${p.args.title}"`
      : p.type.replace("_", " ") + (p.client_name ? ` for ${p.client_name}` : "");
    const state = p.state === "done" ? "approved" : p.state === "dismissed" ? "dismissed" : "awaiting approval";
    return `${what} — ${state}`;
  });
  return `${m.text || ""}\n[Prepared: ${notes.join("; ")}]`;
}

export default function AssistantPage({ session, userEmail, clients, updateClient, onOpenClient }) {
  const toast = useToast();
  const [messages, setMessages] = useState(() => {
    try { return JSON.parse(localStorage.getItem(storageKey(userEmail)) || "[]"); } catch { return []; }
  });
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const scrollRef = useRef(null);
  const inputRef = useRef(null);
  const clientsById = useMemo(() => Object.fromEntries((clients || []).map((c) => [c.id, c])), [clients]);

  useEffect(() => {
    try { localStorage.setItem(storageKey(userEmail), JSON.stringify(messages.slice(-40))); } catch { /* storage full or blocked */ }
  }, [messages, userEmail]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [messages, busy]);

  async function send(text) {
    const q = (text ?? input).trim();
    if (!q || busy) return;
    const userMsg = { id: uid(), role: "user", text: q };
    const next = [...messages, userMsg];
    setMessages(next);
    setInput("");
    setBusy(true);
    try {
      const history = next.filter((m) => !m.error).map((m) => ({ role: m.role, text: historyText(m) }));
      const res = await askAgent(history);
      setMessages((ms) => [...ms, {
        id: uid(), role: "assistant", text: res.reply || "", steps: res.steps || [],
        proposals: (res.proposals || []).map((p) => ({ ...p, id: uid(), state: "pending" })),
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
    toast.success?.("Done", p.client_name ? `Updated ${p.client_name}` : undefined);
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
      toast.success?.("Saved to Files", p.client_name || undefined);
    } catch (e) {
      toast.error("Couldn't save the file", e.message);
    }
  }

  const empty = messages.length === 0;

  return (
    <div className="as-page">
      <div className="as-head">
        <div className="as-head-title">
          <ColorIcon name="bot" size={26} />
          <div>
            <h1 className="page-title" style={{ fontSize: 20 }}>Assistant</h1>
            <div className="page-sub">Looks things up in CoreDesk, drafts emails and PRDs. Nothing changes or gets sent until you approve.</div>
          </div>
        </div>
        {!empty && (
          <button type="button" className="btn btn-sm" onClick={() => setMessages([])}>
            <Plus size={14} /> New chat
          </button>
        )}
      </div>

      <div className="as-scroll" ref={scrollRef}>
        {empty && (
          <div className="as-empty">
            <div className="as-empty-title">Hi {firstName(userEmail)}, what should we work on?</div>
            <div className="as-suggestions">
              {SUGGESTIONS.map((s) => (
                <button key={s} type="button" className="as-suggestion" onClick={() => send(s)}>
                  <Sparkle size={14} /> {s}
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((m) => (
          <div key={m.id} className={"as-msg " + (m.role === "user" ? "as-user" : "as-bot")}>
            {m.role === "user" ? (
              <div className="as-bubble">{m.text}</div>
            ) : m.error ? (
              <div className="as-error">
                <b>{m.code === "no_ai_key" ? "The assistant isn't set up yet" : "Couldn't get an answer"}</b>
                <div>{m.text}</div>
              </div>
            ) : (
              <div className="as-answer">
                {m.steps?.length > 0 && (
                  <div className="as-steps">
                    {m.steps.map((s, i) => <span key={i} className="as-step"><Check size={12} /> {s.label}</span>)}
                  </div>
                )}
                {m.text && <div className="as-md" dangerouslySetInnerHTML={{ __html: markdownToHtml(m.text) }} />}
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
                    onMarkDone={() => setProposal(m.id, p.id, { state: "done" })}
                    onSaveDoc={() => saveDocToFiles(m, p)}
                  />
                ))}
              </div>
            )}
          </div>
        ))}

        {busy && (
          <div className="as-msg as-bot">
            <div className="as-thinking"><span /><span /><span /> Working on it…</div>
          </div>
        )}
      </div>

      <form className="as-composer" onSubmit={(e) => { e.preventDefault(); send(); }}>
        <textarea
          ref={inputRef}
          rows={1}
          value={input}
          aria-label="Message the assistant"
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }}
        />
        <button type="submit" className="btn btn-primary" disabled={busy || !input.trim()} aria-label="Send">
          <Send size={16} />
        </button>
      </form>
    </div>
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

function ProposalCard({ p, client, onOpenClient, onChange, onApply, onDismiss, onMarkDone, onSaveDoc }) {
  const a = p.args || {};
  const toast = useToast();
  const [docView, setDocView] = useState("preview");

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
          <button type="button" className="btn btn-primary btn-sm" onClick={() => downloadBlob(markdownToWordBlob(a.title, a.markdown), fileBase + ".doc", "application/msword")}><DocumentArrowDown size={14} /> Download Word</button>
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
