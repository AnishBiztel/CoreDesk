import { useState } from "react";
import { Plus, Search, Pencil, Trash2, Flag, ArrowRouting, X } from "../lib/icons";

// Saved chats: the list on the left of the Assistant. Grouped by day, searchable, pin / rename / delete,
// and "Related to this chat" — earlier chats on the same clients or topic, which can be opened or
// brought into the current chat to continue the thinking.

const DAY = 864e5;

function groupOf(c, now) {
  if (c.pinned) return "Pinned";
  const t = new Date(c.updated_at).getTime();
  const startToday = new Date(new Date(now).toDateString()).getTime();
  if (t >= startToday) return "Today";
  if (t >= startToday - DAY) return "Yesterday";
  if (t >= startToday - 7 * DAY) return "Previous 7 days";
  if (t >= startToday - 30 * DAY) return "Previous 30 days";
  return "Older";
}
const ORDER = ["Pinned", "Today", "Yesterday", "Previous 7 days", "Previous 30 days", "Older"];
const shortDate = (iso) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short" });

export default function ChatSidebar({
  chats, activeId, search, onSearch, onOpen, onNew, onRename, onPin, onDelete,
  related, onBringIn, error, clientsById, busy, open, onClose,
}) {
  const [editing, setEditing] = useState(null); // { id, title }
  const now = Date.now();
  const groups = {};
  (chats || []).forEach((c) => { (groups[groupOf(c, now)] ||= []).push(c); });
  const clientNames = (ids) => (ids || []).map((id) => clientsById[id]?.name).filter(Boolean).slice(0, 2).join(", ");

  function commitRename() {
    const t = (editing?.title || "").trim();
    if (t) onRename(editing.id, t);
    setEditing(null);
  }

  function item(c) {
    const active = c.id === activeId;
    if (editing?.id === c.id) {
      return (
        <div className="cs-item is-editing" key={c.id}>
          <input className="input" autoFocus value={editing.title} aria-label="Chat name"
            onChange={(e) => setEditing({ ...editing, title: e.target.value })}
            onKeyDown={(e) => { if (e.key === "Enter") commitRename(); if (e.key === "Escape") setEditing(null); }}
            onBlur={commitRename} />
        </div>
      );
    }
    const who = clientNames(c.client_ids);
    return (
      <div className={"cs-item" + (active ? " is-active" : "")} key={c.id}>
        <button type="button" className="cs-open" disabled={busy} onClick={() => onOpen(c.id)} title={c.title}>
          <span className="cs-title">{c.title || "New chat"}</span>
          {who && <span className="cs-sub">{who}</span>}
        </button>
        <span className="cs-actions">
          <button type="button" className={"icon-btn" + (c.pinned ? " is-on" : "")} aria-label={c.pinned ? "Unpin" : "Pin"} title={c.pinned ? "Unpin" : "Pin to top"} onClick={() => onPin(c)}><Flag size={13} /></button>
          <button type="button" className="icon-btn" aria-label="Rename" title="Rename" onClick={() => setEditing({ id: c.id, title: c.title })}><Pencil size={13} /></button>
          <button type="button" className="icon-btn danger" aria-label="Delete" title="Delete" onClick={() => onDelete(c)}><Trash2 size={13} /></button>
        </span>
      </div>
    );
  }

  return (
    <aside className={"cs" + (open ? " is-open" : "")} aria-label="Saved chats">
      <div className="cs-top">
        <button type="button" className="btn btn-sm btn-primary cs-new" onClick={onNew} disabled={busy}><Plus size={14} /> New chat</button>
        <button type="button" className="btn btn-ghost btn-sm cs-close" onClick={onClose} aria-label="Close chats"><X size={14} /></button>
      </div>
      <label className="cs-search">
        <Search size={14} />
        <input className="input" value={search} onChange={(e) => onSearch(e.target.value)} placeholder="Search chats" aria-label="Search chats" />
      </label>

      {error?.code === "no_table" && (
        <div className="cs-note">
          Chats are only kept in this browser until saved chats are set up: run <span className="mono">supabase-chats.sql</span> in Supabase → SQL Editor.
        </div>
      )}
      {error && error.code !== "no_table" && <div className="cs-note">Couldn't load chats: {error.message}</div>}

      <div className="cs-list">
        {!search && related?.length > 0 && (
          <div className="cs-group cs-related">
            <div className="cs-head"><ArrowRouting size={12} /> Related to this chat</div>
            {related.map((r) => (
              <div className="cs-item" key={r.id}>
                <button type="button" className="cs-open" disabled={busy} onClick={() => onOpen(r.id)} title={`Open "${r.title}"`}>
                  <span className="cs-title">{r.title}</span>
                  <span className="cs-sub">{[clientNames(r.client_ids), shortDate(r.updated_at)].filter(Boolean).join(" · ")}</span>
                </button>
                <button type="button" className="btn btn-sm cs-bring" disabled={busy} onClick={() => onBringIn(r)}
                  title="Add that conversation to this chat, so you can continue the thinking here">Bring in</button>
              </div>
            ))}
          </div>
        )}

        {search && chats && chats.length === 0 && <div className="cs-empty">No chats match “{search}”.</div>}
        {!search && chats && chats.length === 0 && !error && <div className="cs-empty">Your chats will be saved here.</div>}
        {ORDER.filter((g) => groups[g]).map((g) => (
          <div className="cs-group" key={g}>
            <div className="cs-head">{g}</div>
            {groups[g].map(item)}
          </div>
        ))}
      </div>
    </aside>
  );
}
