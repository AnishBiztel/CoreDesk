import { useState } from "react";
import { Search, Pencil, Trash2, Flag, X } from "../lib/icons";

// Saved chats: the list beside the Assistant, styled like the Clients list. Each chat appears once.
// Chats related to the open one (same clients or topic) are grouped first; hovering one offers
// "Add to this chat", which brings that conversation in so the thinking can continue here.

const DAY = 864e5;
const ORDER = ["Related", "Pinned", "Today", "Yesterday", "Previous 7 days", "Previous 30 days", "Older"];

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

export default function ChatSidebar({
  chats, activeId, search, onSearch, onOpen, onRename, onPin, onDelete,
  related, onBringIn, error, clientsById, busy, open, onClose,
}) {
  const [editing, setEditing] = useState(null); // { id, title }
  const now = Date.now();
  const relatedIds = new Set(search ? [] : (related || []).map((r) => r.id));
  const groups = {};
  if (relatedIds.size) groups.Related = related;
  (chats || []).forEach((c) => {
    if (!relatedIds.has(c.id)) (groups[groupOf(c, now)] ||= []).push(c);
  });

  // One client, and only when the title doesn't already name it.
  const clientOf = (c) => {
    const name = (c.client_ids || []).map((id) => clientsById[id]?.name).find(Boolean);
    return name && !(c.title || "").toLowerCase().includes(name.toLowerCase()) ? name : "";
  };

  function commitRename() {
    const t = (editing?.title || "").trim();
    if (t) onRename(editing.id, t);
    setEditing(null);
  }

  function row(c, isRelated) {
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
    const client = clientOf(c);
    return (
      <div className={"cs-item" + (c.id === activeId ? " is-active" : "")} key={c.id}>
        <button type="button" className="cs-open" disabled={busy} onClick={() => onOpen(c.id)} title={c.title}>
          <span className="cs-title">{c.title || "New chat"}</span>
          {client && <span className="cs-sub">{client}</span>}
        </button>
        <span className="cs-actions">
          {isRelated ? (
            <button type="button" className="cs-add" disabled={busy} onClick={() => onBringIn(c)}
              title="Bring this conversation into the open chat and continue from it">Add to this chat</button>
          ) : <>
            <button type="button" className={"icon-btn" + (c.pinned ? " is-on" : "")} aria-label={c.pinned ? "Unpin" : "Pin"} title={c.pinned ? "Unpin" : "Pin to top"} onClick={() => onPin(c)}><Flag size={13} /></button>
            <button type="button" className="icon-btn" aria-label="Rename" title="Rename" onClick={() => setEditing({ id: c.id, title: c.title })}><Pencil size={13} /></button>
            <button type="button" className="icon-btn danger" aria-label="Delete" title="Delete" onClick={() => onDelete(c)}><Trash2 size={13} /></button>
          </>}
        </span>
      </div>
    );
  }

  return (
    <aside className={"cs" + (open ? " is-open" : "")} aria-label="Saved chats">
      <div className="cs-top">
        <div className="sidebar-title">Chats</div>
        <button type="button" className="icon-btn cs-close" onClick={onClose} aria-label="Close chats"><X size={14} /></button>
      </div>
      <div className="search-box cs-search">
        <Search size={14} color="var(--muted-2)" />
        <input value={search} onChange={(e) => onSearch(e.target.value)} placeholder="Search chats" aria-label="Search chats" />
      </div>

      {error?.code === "no_table" && (
        <div className="cs-note">Chats stay in this browser until <span className="mono">supabase-chats.sql</span> is run in Supabase.</div>
      )}
      {error && error.code !== "no_table" && <div className="cs-note">Couldn't load chats: {error.message}</div>}

      <div className="cs-list">
        {search && chats && chats.length === 0 && <div className="cs-empty">No chats match “{search}”.</div>}
        {!search && chats && chats.length === 0 && !error && <div className="cs-empty">Your chats are saved here.</div>}
        {ORDER.filter((g) => groups[g]?.length).map((g) => (
          <div className="cs-group" key={g}>
            <div className="cs-head">{g === "Related" ? "Related to this chat" : g}</div>
            {groups[g].map((c) => row(c, g === "Related"))}
          </div>
        ))}
      </div>
    </aside>
  );
}
