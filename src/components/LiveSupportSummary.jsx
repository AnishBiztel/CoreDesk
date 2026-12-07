import { useEffect, useState } from "react";
import { supabase } from "../supabaseClient";
import { fetchSupportActions } from "../lib/liveSupportApi";
import { refreshWhenIdle } from "../lib/editGuard";
import { ColorIcon } from "../lib/icons";

const STATUS_ICON = { Open: "warning", "In Progress": "clock", Resolved: "checkmark_circle" };

// Compact "related list" of a live client's support actions for the Overview
// tab: newest first, unresolved on top, with a link into the full tab.
export default function LiveSupportSummary({ clientId, onViewAll, limit = 4 }) {
  const [actions, setActions] = useState(null);

  async function load() {
    try {
      setActions(await fetchSupportActions(clientId));
    } catch {
      setActions([]);
    }
  }

  useEffect(() => {
    load();
    const channel = supabase
      .channel("ls-summary-" + clientId)
      .on("postgres_changes", { event: "*", schema: "public", table: "live_support_actions" }, () => refreshWhenIdle(load))
      .subscribe();
    return () => supabase.removeChannel(channel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clientId]);

  const list = (actions || [])
    .slice()
    .sort((a, b) => (a.status === "Resolved") - (b.status === "Resolved"))
    .slice(0, limit);

  return (
    <div className="rec-related">
      <div className="rec-related-head">
        <ColorIcon name="headset" size={20} />
        <span className="rec-related-title">Live Support{actions ? ` (${actions.length})` : ""}</span>
        <button type="button" className="dp-link rec-related-link" onClick={onViewAll}>View all</button>
      </div>
      {actions === null && <div className="rec-related-empty">Loading…</div>}
      {actions && actions.length === 0 && (
        <div className="rec-related-empty">
          No support actions yet. <button type="button" className="dp-link" onClick={onViewAll}>Log one</button>
        </div>
      )}
      {list.map((a) => (
        <div key={a.id} className="rec-related-row">
          <ColorIcon name={STATUS_ICON[a.status] || "warning"} size={18} />
          <span className="rec-related-text">{a.title || "Untitled action"}</span>
          <span className="rec-status" data-status={a.status}>{a.status}</span>
          <span className="rec-related-owner">{a.owner_email ? a.owner_email.split("@")[0] : "—"}</span>
        </div>
      ))}
    </div>
  );
}
