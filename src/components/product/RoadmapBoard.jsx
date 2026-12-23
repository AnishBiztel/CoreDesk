import { useState } from "react";
import { ROADMAP_COLUMNS, FEATURE_STATUS_COLORS } from "../../lib/constants";
import { AlertTriangle, ChevronRight } from "../../lib/icons";
import {
  rankIdeas, isLate, isPastTarget, lakh, dealTotal, clientCount, shortDate, personName, initials, scoreTier, todayIso, clientLabel,
} from "../../lib/roadmap";
import IdeaTags from "./IdeaTags";

const COLUMN_HINT = {
  Now: "Being built",
  Next: "Starts after Now",
  Later: "Agreed, not scheduled",
};

// Now / Next / Later. Drag a card to move it; click it to open the idea.
export default function RoadmapBoard({ items, requests, clients, profiles, product, onUpdate, onOpen, onShowChangelog }) {
  const [dragId, setDragId] = useState(null);
  const [overCol, setOverCol] = useState(null);
  const today = todayIso();

  const ranked = rankIdeas(items, requests);
  const inbox = ranked.filter((r) => r.item.status === "Inbox");
  const shipped = items.filter((i) => i.status === "Shipped");
  const late = items.filter((i) => isLate(i, today)).sort((a, b) => a.promise_date.localeCompare(b.promise_date));
  const nameOf = (id) => (id ? clientLabel(clients.find((c) => c.id === id)) : "a client");

  function drop(col) {
    const item = items.find((i) => i.id === dragId);
    if (item && item.status !== col) onUpdate(item.id, { status: col });
    setDragId(null);
    setOverCol(null);
  }

  return (
    <div className="main-inner rm">
      <div className="page-header">
        <div>
          <h1 className="page-title">Roadmap</h1>
          <div className="page-sub">{product ? `${product.name} · ` : ""}What we're building now, next and later. Drag a card to move it.</div>
        </div>
      </div>

      {late.length > 0 && (
        <div className="rm-banner" role="status">
          <AlertTriangle size={15} />
          <span>
            {late.length === 1 ? (
              <><strong>{late[0].title || "Untitled idea"}</strong> was promised to {nameOf(late[0].promise_client_id)} for {shortDate(late[0].promise_date)} and isn't shipped.</>
            ) : (
              <><strong>{late.length} promises are late.</strong> The oldest: {late[0].title || "Untitled idea"}, due {shortDate(late[0].promise_date)}.</>
            )}
          </span>
          <button type="button" className="btn btn-sm" onClick={() => onOpen(late[0].id)}>Open</button>
        </div>
      )}

      <div className="rm-board">
        {ROADMAP_COLUMNS.map((col) => {
          const cards = ranked.filter((r) => r.item.status === col);
          return (
            <section
              key={col}
              className={"rm-col" + (overCol === col && dragId ? " is-over" : "")}
              aria-label={col}
              onDragOver={(e) => { if (dragId) { e.preventDefault(); setOverCol(col); } }}
              onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOverCol(null); }}
              onDrop={(e) => { e.preventDefault(); drop(col); }}
            >
              <header className="rm-col-head">
                <span className="rm-col-dot" style={{ background: FEATURE_STATUS_COLORS[col] }} aria-hidden="true" />
                <span className="rm-col-name">{col}</span>
                <span className="rm-col-count num">{cards.length}</span>
                <span className="rm-col-hint">{COLUMN_HINT[col]}</span>
              </header>

              <div className="rm-cards">
                {cards.length === 0 && <div className="rm-col-empty">Nothing here yet</div>}
                {cards.map(({ item, reqs, score }) => {
                  const owner = personName(item.owner_email, profiles);
                  const pastDue = isPastTarget(item, today);
                  const n = clientCount(reqs);
                  return (
                    <div
                      key={item.id}
                      className={"rm-card" + (dragId === item.id ? " is-dragging" : "")}
                      role="button"
                      tabIndex={0}
                      draggable
                      onDragStart={(e) => { setDragId(item.id); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", item.id); }}
                      onDragEnd={() => { setDragId(null); setOverCol(null); }}
                      onClick={() => onOpen(item.id)}
                      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onOpen(item.id); } }}
                    >
                      <div className="rm-card-top">
                        <span className="rm-card-title">{item.title || "Untitled idea"}</span>
                        <span className={"rm-score sm " + scoreTier(score)} title="Score out of 100">{score}</span>
                      </div>
                      <div className="rm-card-meta">
                        {n ? <span>{n} client{n === 1 ? "" : "s"}</span> : <span className="rm-sub">No client yet</span>}
                        {dealTotal(reqs) > 0 && <span className="num">{lakh(dealTotal(reqs))}</span>}
                      </div>
                      <IdeaTags item={item} clients={clients} today={today} />
                      {(owner || item.target_date) && (
                        <div className="rm-card-foot">
                          {owner ? (
                            <span className="rm-owner" title={owner}><span className="rm-avatar" aria-hidden="true">{initials(owner)}</span>{owner}</span>
                          ) : <span />}
                          {item.target_date && (
                            <span className={"rm-due" + (pastDue ? " late" : "")}>{pastDue ? "Was due " : "Due "}{shortDate(item.target_date)}</span>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {inbox.length > 0 && (
                <select
                  className="input rm-col-add" value="" aria-label={`Move an idea to ${col}`}
                  onChange={(e) => e.target.value && onUpdate(e.target.value, { status: col })}
                >
                  <option value="">+ Move an idea here…</option>
                  {inbox.map(({ item, score }) => (
                    <option key={item.id} value={item.id}>{item.title || "Untitled idea"} · {score}</option>
                  ))}
                </select>
              )}
            </section>
          );
        })}
      </div>

      <button type="button" className="rm-shipped-link" onClick={onShowChangelog}>
        <span className="rm-col-dot" style={{ background: FEATURE_STATUS_COLORS.Shipped }} aria-hidden="true" />
        {shipped.length} shipped · see the Changelog <ChevronRight size={13} />
      </button>
    </div>
  );
}
