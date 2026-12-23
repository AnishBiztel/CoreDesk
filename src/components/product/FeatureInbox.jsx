import { useMemo, useState } from "react";
import { Plus } from "../../lib/icons";
import { FEATURE_STATUS_COLORS } from "../../lib/constants";
import {
  rankIdeas, isQuickWin, isPromised, isLate, lakh, shortDate, dealTotal, clientCount, scoreTier, todayIso, clientLabel,
} from "../../lib/roadmap";
import ClientPicker from "./ClientPicker";
import IdeaTags from "./IdeaTags";

const FILTERS = [
  { id: "all", label: "All", basic: true },
  { id: "inbox", label: "Not planned yet", basic: true, test: (i) => i.status === "Inbox" },
  { id: "quick", label: "Quick wins", test: (i) => isQuickWin(i) },
  { id: "promised", label: "Promised to a client", test: (i) => isPromised(i) },
  { id: "noclient", label: "No client yet", test: (i, reqs) => reqs.length === 0 },
];

// Every idea that hasn't shipped, ranked by score, with the numbers a product head decides on.
export default function FeatureInbox({ items, requests, clients, ready, product, onAdd, onOpen }) {
  const [title, setTitle] = useState("");
  const [clientId, setClientId] = useState("");
  const [filter, setFilter] = useState("all");
  const today = todayIso();

  const open = useMemo(() => items.filter((i) => i.status !== "Shipped"), [items]);
  // Before setup there are no scores, so the list is newest first.
  const ranked = useMemo(
    () => (ready ? rankIdeas(open, requests) : rankIdeas(open, []).sort((a, b) => String(b.item.created_at).localeCompare(String(a.item.created_at)))),
    [open, requests, ready],
  );
  const nameOf = (id) => clientLabel(clients.find((c) => c.id === id));
  const filters = ready ? FILTERS : FILTERS.filter((f) => f.basic);

  const openIds = new Set(open.map((i) => i.id));
  const openReqs = requests.filter((r) => openIds.has(r.feature_id));
  const weekAgo = Date.now() - 7 * 864e5;
  const newThisWeek = open.filter((i) => new Date(i.created_at).getTime() > weekAgo).length;
  const promised = open.filter((i) => isPromised(i));
  const late = promised.filter((i) => isLate(i, today));
  const nextDue = promised.filter((i) => !isLate(i, today)).sort((a, b) => a.promise_date.localeCompare(b.promise_date))[0];

  const counts = Object.fromEntries(filters.map((f) => [f.id, f.test ? ranked.filter((r) => f.test(r.item, r.reqs)).length : ranked.length]));
  const active = filters.find((f) => f.id === filter);
  const rows = active?.test ? ranked.filter((r) => active.test(r.item, r.reqs)) : ranked;

  function submit(e) {
    e.preventDefault();
    if (!title.trim()) return;
    onAdd(title.trim(), clientId || null);
    setTitle("");
    setClientId("");
  }

  return (
    <div className="main-inner rm">
      <div className="page-header">
        <div>
          <h1 className="page-title">Idea inbox</h1>
          <div className="page-sub">{product ? `${product.name} · ` : ""}{ready ? "Every idea, ranked. The top ones help the most clients for the least work." : "Every idea that hasn't shipped, newest first."}</div>
        </div>
      </div>

      {!ready && <p className="rm-note">Scores, client links, owners and promises aren't set up yet.</p>}

      {ready && (
      <div className="kpi-row">
        <div className="kpi-card kpi-card-neutral">
          <div className="kpi-num num">{open.length}</div>
          <div className="kpi-label">Ideas · {newThisWeek} new this week</div>
        </div>
        <div className="kpi-card kpi-card-neutral">
          <div className="kpi-num num">{lakh(dealTotal(openReqs)) === "—" ? "₹ 0" : lakh(dealTotal(openReqs))}</div>
          <div className="kpi-label">Deals waiting on these ideas · {clientCount(openReqs)} client{clientCount(openReqs) === 1 ? "" : "s"}</div>
        </div>
        <div className="kpi-card kpi-card-neutral">
          <div className="kpi-num num">{promised.length}</div>
          <div className="kpi-label">Promised to clients{nextDue ? ` · next due ${shortDate(nextDue.promise_date)}` : ""}</div>
        </div>
        <div className={"kpi-card " + (late.length ? "kpi-card-red rm-kpi-late" : "kpi-card-neutral")}>
          <div className="kpi-num num">{late.length}</div>
          <div className="kpi-label">Late promise{late.length === 1 ? "" : "s"}{late[0] ? ` · ${late[0].title || "Untitled idea"}` : ""}</div>
        </div>
      </div>
      )}

      <form className="rm-add" onSubmit={submit}>
        <input
          aria-label="New idea" className="input rm-add-title" value={title} onChange={(e) => setTitle(e.target.value)}
          placeholder="Add an idea, e.g. Email the supervisor when a camera goes offline"
        />
        {ready && (
          <ClientPicker
            className="input rm-add-client" aria-label="Asked by" placeholder="Asked by (optional)"
            clients={clients} productId={product?.id} value={clientId} onChange={setClientId}
          />
        )}
        <button className="btn btn-primary" type="submit" disabled={!title.trim()}><Plus size={14} /> Add idea</button>
      </form>

      <div className="rm-toolbar">
        <div className="list-toolbar-chips" role="group" aria-label="Show">
          {filters.map((f) => (
            <button key={f.id} type="button" className={"chip" + (filter === f.id ? " active" : "")} aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>
              {f.label} · {counts[f.id]}
            </button>
          ))}
        </div>
        {ready && <span className="rm-hint">Score = value against effort, plus how many clients asked and the deal size</span>}
      </div>

      {rows.length === 0 ? (
        <div className="no-items rm-empty">{open.length ? "No ideas match this filter." : "No ideas yet. Add the first one above."}</div>
      ) : (
        <div className="rm-table-wrap">
          <table className={"data-table rm-table" + (ready ? "" : " is-basic")}>
            <thead>
              <tr>
                <th scope="col" style={ready ? { width: "34%" } : undefined}>Idea</th>
                {ready && (
                  <>
                    <th scope="col" style={{ width: "22%" }}>Asked by</th>
                    <th scope="col" className="rm-num">Deal value</th>
                    <th scope="col" className="rm-center">Value</th>
                    <th scope="col" className="rm-center">Effort</th>
                    <th scope="col" className="rm-center" title="Out of 100: value against effort, clients who asked, deal size">Score</th>
                  </>
                )}
                <th scope="col">Stage</th>
                {!ready && <th scope="col">Added</th>}
              </tr>
            </thead>
            <tbody>
              {rows.map(({ item, reqs, score }) => {
                const names = [...new Set(reqs.map((r) => r.client_id))].map(nameOf);
                return (
                  <tr key={item.id} onClick={() => onOpen(item.id)}>
                    <td>
                      <div className="rm-idea">
                        <button type="button" className="rm-idea-title" onClick={(e) => { e.stopPropagation(); onOpen(item.id); }}>
                          {item.title || "Untitled idea"}
                        </button>
                        <IdeaTags item={item} clients={clients} today={today} />
                      </div>
                    </td>
                    {ready && (
                      <>
                        <td>
                          {names.length ? (
                            <div className="rm-asked" title={names.join(", ")}>
                              <div className="rm-strong">{names.length} client{names.length === 1 ? "" : "s"}</div>
                              <div className="rm-sub">{names.join(", ")}</div>
                            </div>
                          ) : (
                            <span className="rm-sub">No client yet</span>
                          )}
                        </td>
                        <td className="rm-num num">{lakh(dealTotal(reqs))}</td>
                        <td className="rm-center num">{item.value_score || "—"}</td>
                        <td className="rm-center num">{item.effort_score || "—"}</td>
                        <td className="rm-center"><span className={"rm-score " + scoreTier(score)}>{score}</span></td>
                      </>
                    )}
                    <td>
                      <span className="rm-stage"><i style={{ background: FEATURE_STATUS_COLORS[item.status] }} aria-hidden="true" />{item.status === "Inbox" ? "Not planned" : item.status}</span>
                    </td>
                    {!ready && <td className="rm-sub">{shortDate(item.created_at)}</td>}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
