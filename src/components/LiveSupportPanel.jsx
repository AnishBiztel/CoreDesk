import { useState, useEffect, useMemo } from "react";
import { Plus, Trash2, ArrowUpRight } from "../lib/icons";
import { supabase } from "../supabaseClient";
import {
  SUPPORT_STATUSES, emptyAction, fetchSupportActions, insertSupportAction,
  updateSupportAction, deleteSupportAction, isMissingSupportTable, fetchSupportLog,
} from "../lib/liveSupportApi";
import { ColorIcon, activityIconName } from "../lib/icons";
import { fetchAllProfiles, logActivity } from "../lib/api";
import { timeAgo, daysSince } from "../lib/helpers";
import { refreshWhenIdle, beginEdit, endEdit } from "../lib/editGuard";
import { useToast } from "./Toast";
import { useConfirm } from "./ConfirmDialog";

// Details box: keeps typing local and saves ONCE when you finish — on leaving
// the box or pressing Enter (Shift+Enter for a new line) — so a single edit
// writes a single save and a single log entry. Escape cancels the edit.
function DetailsField({ value, onSave }) {
  const [draft, setDraft] = useState(value || "");
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) setDraft(value || "");
  }, [value, focused]);

  function finish() {
    setFocused(false);
    endEdit();
    if ((draft || "").trim() !== (value || "").trim()) onSave(draft.trim());
  }

  return (
    <textarea
      rows={1}
      className="ls-details"
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onFocus={() => { setFocused(true); beginEdit(); }}
      onBlur={finish}
      onKeyDown={(e) => {
        if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); e.target.blur(); }
        if (e.key === "Escape") { setDraft(value || ""); e.stopPropagation(); setTimeout(() => e.target.blur(), 0); }
      }}
      aria-label="Details"
    />
  );
}

function clientLabel(c) {
  if (!c) return "Unknown client";
  return (c.name || "Untitled client") + (c.departmentName ? " · " + c.departmentName : "");
}

function ownerName(email) {
  return email ? email.split("@")[0] : "Unassigned";
}

/**
 * Live Support action log.
 * - With `fixedClientId`: shows/logs actions for that one client (client drawer tab).
 * - Without it: shows actions across every client in `clients` (Live Support page),
 *   with a client picker on the add row and per-client filter chips.
 */
export default function LiveSupportPanel({ clients, fixedClientId, userEmail, userId, isAdmin, onOpenClient }) {
  const toast = useToast();
  const confirm = useConfirm();
  const pageMode = !fixedClientId;

  const [actions, setActions] = useState(null);
  const [missing, setMissing] = useState(false);
  const [owners, setOwners] = useState([]);
  const [statusFilter, setStatusFilter] = useState("All");
  const [log, setLog] = useState(null); // Active | All | Open | In Progress | Resolved
  const [clientFilter, setClientFilter] = useState("all");

  const [title, setTitle] = useState("");
  const [owner, setOwner] = useState(userEmail || "");
  const [newClientId, setNewClientId] = useState(fixedClientId || "");

  const clientsById = useMemo(() => Object.fromEntries(clients.map((c) => [c.id, c])), [clients]);
  const clientIdsKey = clients.map((c) => c.id).sort().join(",");

  async function loadLog() {
    try {
      setLog(await fetchSupportLog(clients.map((c) => c.id)));
    } catch {
      setLog([]);
    }
  }

  async function load() {
    try {
      setActions(await fetchSupportActions(fixedClientId));
      setMissing(false);
    } catch (e) {
      if (isMissingSupportTable(e)) setMissing(true);
      setActions([]);
    }
  }

  useEffect(() => {
    loadLog();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clientIdsKey]);

  useEffect(() => {
    load();
    fetchAllProfiles().then(setOwners).catch(() => setOwners([]));
    const channel = supabase
      .channel("live-support-" + (fixedClientId || "all"))
      .on("postgres_changes", { event: "*", schema: "public", table: "live_support_actions" }, () => refreshWhenIdle(load))
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "client_activity" }, (payload) => {
        if (String(payload.new?.action || "").startsWith("support_action")) refreshWhenIdle(loadLog);
      })
      .subscribe();
    return () => supabase.removeChannel(channel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fixedClientId]);

  // On the page, only show actions for clients that are currently live.
  const scoped = useMemo(() => {
    const list = actions || [];
    return pageMode ? list.filter((a) => clientsById[a.client_id]) : list;
  }, [actions, pageMode, clientsById]);

  const visible = useMemo(() => {
    return scoped
      .filter((a) => clientFilter === "all" || a.client_id === clientFilter)
      .filter((a) => {
        if (statusFilter === "All") return true;
        if (statusFilter === "Active") return a.status !== "Resolved";
        return a.status === statusFilter;
      });
  }, [scoped, clientFilter, statusFilter]);

  const counts = useMemo(() => {
    const base = scoped.filter((a) => clientFilter === "all" || a.client_id === clientFilter);
    const out = { All: base.length, Active: 0 };
    SUPPORT_STATUSES.forEach((s) => { out[s] = 0; });
    base.forEach((a) => {
      out[a.status] = (out[a.status] || 0) + 1;
      if (a.status !== "Resolved") out.Active += 1;
    });
    return out;
  }, [scoped, clientFilter]);

  const openByClient = useMemo(() => {
    const m = {};
    scoped.forEach((a) => {
      if (a.status !== "Resolved") m[a.client_id] = (m[a.client_id] || 0) + 1;
    });
    return m;
  }, [scoped]);

  const ownerOptions = useMemo(() => {
    const emails = new Set(owners.map((p) => p.email).filter(Boolean));
    if (userEmail) emails.add(userEmail);
    return [...emails].sort();
  }, [owners, userEmail]);

  async function addAction() {
    const clientId = fixedClientId || newClientId;
    if (!title.trim()) return;
    if (!clientId) {
      toast.error("Pick a client", "Choose which live client this action is for.");
      return;
    }
    const a = emptyAction(clientId, title, owner, userEmail);
    setActions((xs) => [a, ...(xs || [])]);
    setTitle("");
    try {
      await insertSupportAction(a, userId);
      await logActivity(clientId, userEmail, "support_action_added", `logged a live support action: "${a.title.slice(0, 60)}"`);
      loadLog();
    } catch (e) {
      toast.error("Couldn't save action", e.message);
      load();
    }
  }

  async function patchAction(a, patch, activityDetail) {
    setActions((xs) => xs.map((x) => (x.id === a.id ? { ...x, ...patch, updated_at: new Date().toISOString() } : x)));
    try {
      await updateSupportAction(a.id, patch);
      if (activityDetail) {
        await logActivity(a.client_id, userEmail, "support_action_updated", activityDetail);
        loadLog();
      }
    } catch (e) {
      toast.error("Couldn't update action", e.message);
      load();
    }
  }

  function changeStatus(a, status) {
    if (status === a.status) return;
    patchAction(
      a,
      { status, resolved_at: status === "Resolved" ? new Date().toISOString() : null },
      `set live support action "${a.title.slice(0, 50)}" to ${status}`
    );
  }

  function changeDetails(a, details) {
    if ((details || "") === (a.details || "")) return;
    patchAction(a, { details }, `updated details on live support action "${a.title.slice(0, 50)}"`);
  }

  function changeOwner(a, owner_email) {
    if (owner_email === a.owner_email) return;
    patchAction(a, { owner_email }, `assigned live support action "${a.title.slice(0, 50)}" to ${ownerName(owner_email)}`);
  }

  async function removeAction(a) {
    const ok = await confirm("Delete this support action? This can't be undone.");
    if (!ok) return;
    setActions((xs) => xs.filter((x) => x.id !== a.id));
    try {
      await deleteSupportAction(a.id);
      await logActivity(a.client_id, userEmail, "support_action_deleted", `deleted live support action "${a.title.slice(0, 50)}"`);
      loadLog();
    } catch (e) {
      toast.error("Couldn't delete action", e.message);
      load();
    }
  }

  if (missing) {
    return (
      <div className="ls-setup">
        <div className="ls-setup-title">Live Support storage isn't set up yet</div>
        <div className="ls-setup-sub">
          Run <code>supabase-live-support.sql</code> in the Supabase SQL editor once, then reload.
        </div>
      </div>
    );
  }

  const statusChips = ["All", "Active", ...SUPPORT_STATUSES];
  const visibleLog = (log || []).filter((e) => clientFilter === "all" || e.client_id === clientFilter);

  return (
    <div className="ls-panel">
      {/* ---------- add row ---------- */}
      <div className="ls-add">
        {pageMode && (
          <select className="input ls-add-client" value={newClientId} onChange={(e) => setNewClientId(e.target.value)}>
            <option value="">Choose client…</option>
            {clients.map((c) => <option key={c.id} value={c.id}>{clientLabel(c)}</option>)}
          </select>
        )}
        <input
          className="input ls-add-title"
          placeholder="Log what happened, e.g. Camera 2 restarted and re-calibrated"
          aria-label="Support action"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") addAction(); }}
        />
        <select className="input ls-add-owner" value={owner} onChange={(e) => setOwner(e.target.value)}>
          <option value="">Unassigned</option>
          {ownerOptions.map((em) => <option key={em} value={em}>{ownerName(em)}</option>)}
        </select>
        <button className="btn btn-sm btn-primary" onClick={addAction} disabled={!title.trim()}>
          <Plus size={13} /> Add
        </button>
      </div>

      {/* ---------- filters ---------- */}
      {pageMode && clients.length > 0 && (
        <div className="list-toolbar-chips ls-chips">
          <button className={"chip" + (clientFilter === "all" ? " active" : "")} onClick={() => setClientFilter("all")}>
            All clients
          </button>
          {clients.map((c) => (
            <button key={c.id} className={"chip" + (clientFilter === c.id ? " active" : "")} onClick={() => setClientFilter(c.id)}>
              {clientLabel(c)}
              {openByClient[c.id] ? <span className="ls-chip-count has-open">{openByClient[c.id]}</span> : null}
            </button>
          ))}
        </div>
      )}
      <div className="list-toolbar-chips ls-chips">
        {statusChips.map((s) => (
          <button key={s} className={"chip" + (statusFilter === s ? " active" : "")} onClick={() => setStatusFilter(s)}>
            {s === "Active" ? "Not resolved" : s} {counts[s] ? <span className="ls-chip-count">{counts[s]}</span> : null}
          </button>
        ))}
      </div>

      {/* ---------- list ---------- */}
      {actions === null ? (
        <div className="no-items">Loading…</div>
      ) : visible.length === 0 ? (
        <div className="no-items">
          {scoped.length === 0 ? "No support actions logged yet." : "Nothing here — all caught up."}
        </div>
      ) : (
        <div className="ls-list">
          {visible.map((a) => {
            const c = clientsById[a.client_id];
            const openDays = a.status !== "Resolved" ? daysSince(a.created_at) : null;
            const canDelete = isAdmin || a.created_by_email === userEmail;
            return (
              <div key={a.id} className={"ls-row" + (a.status === "Resolved" ? " resolved" : "")}>
                <select
                  className="ls-status"
                  data-status={a.status}
                  value={a.status}
                  onChange={(e) => changeStatus(a, e.target.value)}
                  aria-label="Status"
                >
                  {SUPPORT_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
                </select>

                <div className="ls-row-main">
                  <div className="ls-row-title">{a.title || "Untitled action"}</div>
                  <DetailsField value={a.details || ""} onSave={(v) => changeDetails(a, v)} />
                  <div className="ls-row-meta">
                    {pageMode && (
                      <button type="button" className="ls-client-link" onClick={() => onOpenClient && onOpenClient(a.client_id)}>
                        {clientLabel(c)} <ArrowUpRight size={11} />
                      </button>
                    )}
                    <span>Logged {timeAgo(a.created_at)} by {ownerName(a.created_by_email)}</span>
                    {a.owner_email && <span>· Owner {ownerName(a.owner_email)}</span>}
                    {a.status === "Resolved" && a.resolved_at && <span>· Resolved {timeAgo(a.resolved_at)}</span>}
                    {a.updated_at && a.updated_at !== a.created_at && <span>· Updated {timeAgo(a.updated_at)}</span>}
                    {openDays !== null && openDays >= 3 && (
                      <span className="badge badge-red" style={{ fontFamily: "var(--font)" }}>Open {openDays}d</span>
                    )}
                  </div>
                </div>

                <select
                  className="input ls-owner"
                  value={a.owner_email || ""}
                  onChange={(e) => changeOwner(a, e.target.value)}
                  aria-label="Owner"
                >
                  <option value="">Unassigned</option>
                  {[...new Set([...ownerOptions, a.owner_email].filter(Boolean))].map((em) => (
                    <option key={em} value={em}>{ownerName(em)}</option>
                  ))}
                </select>

                {canDelete && (
                  <button className="icon-btn danger ls-del" onClick={() => removeAction(a)} aria-label="Delete action">
                    <Trash2 size={13} />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* ---------- full log ---------- */}
      <div className="ls-log">
        <div className="ls-log-head">
          <span className="section-title" style={{ marginBottom: 0 }}>Support log</span>
          <span className="ls-chip-count">{visibleLog.length}</span>
        </div>
        {log === null ? (
          <div className="no-items">Loading…</div>
        ) : visibleLog.length === 0 ? (
          <div className="no-items">No support activity yet.</div>
        ) : (
          <div className="ls-log-list">
            {visibleLog.map((e) => (
              <div key={e.id} className="ls-log-row">
                <span className="activity-icon"><ColorIcon name={activityIconName(e.action)} size={16} /></span>
                <span className="ls-log-time" title={new Date(e.created_at).toLocaleString()}>
                  {new Date(e.created_at).toLocaleString(undefined, { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}
                </span>
                <div className="ls-log-body">
                  {pageMode && <span className="ls-log-client">{clientLabel(clientsById[e.client_id])}</span>}
                  <span><b>{ownerName(e.user_email)}</b> {e.detail}</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
