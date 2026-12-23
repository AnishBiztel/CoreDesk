import { useState } from "react";
import ClientDrawer from "../ClientDrawer";
import DebouncedField from "../DebouncedField";
import { useConfirm } from "../ConfirmDialog";
import { X, Trash2, ChevronRight } from "../../lib/icons";
import { FEATURE_STATUSES } from "../../lib/constants";
import {
  LEVELS, VALUE_WORDS, EFFORT_WORDS, requestsOf, scoreParts, ideaScore, scoreTier, lakh, dealTotal, clientCount, shortDate, clientLabel,
} from "../../lib/roadmap";
import ClientPicker from "./ClientPicker";
import IdeaTags from "./IdeaTags";

const STAGE_LABEL = { Inbox: "Not planned yet", Now: "Now", Next: "Next", Later: "Later", Shipped: "Shipped" };

// The side panel for one idea: where it stands, who asked, and why it scores what it does.
export default function IdeaDrawer({ item, ...rest }) {
  return (
    <ClientDrawer open={!!item} onClose={rest.onClose}>
      {item && <IdeaPanel key={item.id} item={item} {...rest} />}
    </ClientDrawer>
  );
}

function IdeaPanel({
  item, requests, clients, profiles, products, ready, productId,
  onClose, onUpdate, onDelete, onAddRequest, onUpdateRequest, onRemoveRequest,
}) {
  const confirmDialog = useConfirm();
  const [adding, setAdding] = useState("");
  const reqs = requestsOf(item.id, requests);
  const parts = scoreParts(item, reqs);
  const score = ideaScore(item, reqs);
  const clientName = (id) => clientLabel(clients.find((c) => c.id === id));
  const set = (patch) => onUpdate(item.id, patch);
  const people = profiles.filter((p) => p.email).sort((a, b) => (a.full_name || a.email).localeCompare(b.full_name || b.email));

  function remove() {
    confirmDialog(`Delete "${item.title || "Untitled idea"}"? Its client links go too.`).then((ok) => ok && onDelete(item.id));
  }

  function money(v) {
    if (v === "" || v === null || v === undefined) return null;
    const n = Number(v);
    return Number.isFinite(n) ? Math.max(0, Math.round(n * 100) / 100) : null;
  }

  return (
    <div className="dp-panel rm-drawer">
      <header className="dp-sticky-header">
        <nav className="dp-breadcrumb" aria-label="Breadcrumb">
          <span>Roadmap</span>
          <ChevronRight size={13} className="dp-breadcrumb-sep" />
          <span className="dp-breadcrumb-current">{STAGE_LABEL[item.status] || item.status}</span>
        </nav>
        <div className="dp-header-actions">
          <button type="button" className="icon-btn danger" aria-label="Delete idea" title="Delete idea" onClick={remove}><Trash2 size={15} /></button>
          <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}><X size={16} /></button>
        </div>
      </header>

      <div className="dp-body">
        <DebouncedField
          className="rm-title-input" value={item.title} aria-label="Idea title" placeholder="Name this idea"
          onCommit={(v) => set({ title: v })}
        />
        <div className="rm-drawer-meta">
          <span>Added {shortDate(item.created_at)}</span>
          <IdeaTags item={item} clients={clients} />
        </div>

        {!ready && <p className="rm-note">Scores, client links, owners and promises aren't set up yet.</p>}

        <div className="rm-props">
          <div className="dp-prop-row">
            <span className="dp-prop-label">Stage</span>
            <select className="dp-prop-select" value={item.status} onChange={(e) => set({ status: e.target.value })}>
              {FEATURE_STATUSES.map((s) => <option key={s} value={s}>{STAGE_LABEL[s]}</option>)}
            </select>
          </div>
          {ready && (
            <>
              {products.length > 1 && (
                <div className="dp-prop-row">
                  <span className="dp-prop-label">Product</span>
                  <select className="dp-prop-select" value={item.product_id || ""} onChange={(e) => set({ product_id: e.target.value || null })}>
                    <option value="">No product</option>
                    {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select>
                </div>
              )}
              <div className="dp-prop-row">
                <span className="dp-prop-label">Owner</span>
                <select className="dp-prop-select" value={item.owner_email || ""} onChange={(e) => set({ owner_email: e.target.value })}>
                  <option value="">No owner</option>
                  {people.map((p) => <option key={p.id} value={p.email}>{p.full_name || p.email}</option>)}
                  {item.owner_email && !people.some((p) => p.email === item.owner_email) && <option value={item.owner_email}>{item.owner_email}</option>}
                </select>
              </div>
              <div className="dp-prop-row">
                <span className="dp-prop-label">Target date</span>
                <input className="dp-prop-input rm-date" type="date" value={item.target_date || ""} onChange={(e) => set({ target_date: e.target.value || null })} />
              </div>
              <div className="dp-prop-row">
                <span className="dp-prop-label">Promised to</span>
                <ClientPicker
                  className="dp-prop-select" placeholder="No promise" clients={clients} productId={item.product_id || productId}
                  value={item.promise_client_id || ""}
                  onChange={(v) => set(v ? { promise_client_id: v } : { promise_client_id: null, promise_date: null })}
                />
              </div>
              {item.promise_client_id && (
                <div className="dp-prop-row">
                  <span className="dp-prop-label">Promised by</span>
                  <input className="dp-prop-input rm-date" type="date" value={item.promise_date || ""} onChange={(e) => set({ promise_date: e.target.value || null })} />
                </div>
              )}
            </>
          )}
        </div>

        {ready && (
          <>
            <section className="rm-section">
              <div className="rm-score-head">
                <span className={"rm-score lg " + scoreTier(score)}>{score}</span>
                <div>
                  <div className="rm-strong">Score out of 100</div>
                  <div className="rm-sub">Higher means more clients helped for less work.</div>
                </div>
              </div>
              <div className="rm-bars">
                <Bar label="Value against effort" got={parts.work} max={60} />
                <Bar label={`Clients who asked (${clientCount(reqs)})`} got={parts.clients} max={30} />
                <Bar label={`Deal value (${lakh(dealTotal(reqs))})`} got={parts.deals} max={10} />
              </div>
            </section>

            <section className="rm-section rm-levels">
              <Level
                label="Value to clients" words={VALUE_WORDS} value={item.value_score}
                hint="How much it helps the clients who'd use it."
                onPick={(v) => set({ value_score: v })}
              />
              <Level
                label="Effort to build" words={EFFORT_WORDS} value={item.effort_score}
                hint="Roughly how long it takes the team."
                onPick={(v) => set({ effort_score: v })}
              />
            </section>

            <section className="rm-section">
              <div className="dp-section-label">Clients who asked</div>
              {reqs.length > 0 && (
                <table className="rm-req-table">
                  <thead>
                    <tr>
                      <th scope="col">Client</th>
                      <th scope="col" className="rm-num">Deal value (₹ lakh)</th>
                      <th scope="col">What they said</th>
                      <th scope="col"><span className="visually-hidden">Remove</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {reqs.map((r) => (
                      <tr key={r.id}>
                        <td className="rm-strong">{clientName(r.client_id)}</td>
                        <td className="rm-num">
                          <DebouncedField
                            className="input rm-money" type="number" min="0" step="0.5" inputMode="decimal" placeholder="0"
                            aria-label={`Deal value for ${clientName(r.client_id)}, in lakh`}
                            value={r.deal_value ?? ""} onCommit={(v) => onUpdateRequest(r.id, { deal_value: money(v) })}
                          />
                        </td>
                        <td>
                          <DebouncedField
                            className="input" placeholder="e.g. Needed before their pilot ends"
                            aria-label={`Note for ${clientName(r.client_id)}`}
                            value={r.note || ""} onCommit={(v) => onUpdateRequest(r.id, { note: v })}
                          />
                        </td>
                        <td>
                          <button type="button" className="icon-btn danger" aria-label={`Remove ${clientName(r.client_id)}`} onClick={() => onRemoveRequest(r.id)}>
                            <X size={14} />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <td className="rm-sub">{clientCount(reqs)} client{clientCount(reqs) === 1 ? "" : "s"}</td>
                      <td className="rm-num rm-strong num">{lakh(dealTotal(reqs))}</td>
                      <td colSpan={2} />
                    </tr>
                  </tfoot>
                </table>
              )}
              <ClientPicker
                className="input rm-req-add" placeholder={reqs.length ? "+ Add another client" : "+ Add a client who asked"}
                clients={clients} productId={item.product_id || productId} exclude={reqs.map((r) => r.client_id)}
                value={adding}
                onChange={(v) => { if (v) { onAddRequest(item.id, v); setAdding(""); } }}
                aria-label="Add a client who asked"
              />
            </section>
          </>
        )}

        <section className="rm-section">
          <div className="dp-section-label">What it is</div>
          <DebouncedField
            as="textarea" className="input rm-textarea" rows={4} value={item.description || ""}
            placeholder="The problem it solves and who it's for"
            aria-label="Description" onCommit={(v) => set({ description: v })}
          />
        </section>

        <section className="rm-section">
          <div className="dp-section-label">Notes</div>
          <DebouncedField
            as="textarea" className="input rm-textarea" rows={3} value={item.notes || ""}
            placeholder="Links, open questions, decisions"
            aria-label="Notes" onCommit={(v) => set({ notes: v })}
          />
        </section>
      </div>
    </div>
  );
}

function Bar({ label, got, max }) {
  return (
    <div className="rm-bar">
      <span className="rm-bar-label">{label}</span>
      <span className="rm-bar-track" aria-hidden="true"><span style={{ width: `${(got / max) * 100}%` }} /></span>
      <span className="rm-bar-num num">{Math.round(got)} / {max}</span>
    </div>
  );
}

function Level({ label, hint, words, value, onPick }) {
  return (
    <div className="rm-level">
      <div className="rm-level-head">
        <span className="dp-section-label">{label}</span>
        <span className="rm-sub">{value ? words[value] : "Not scored"}</span>
      </div>
      <div className="rm-seg" role="radiogroup" aria-label={label}>
        {LEVELS.map((n) => (
          <button
            key={n} type="button" role="radio" aria-checked={value === n} title={words[n]}
            className={"rm-seg-btn" + (value === n ? " on" : "")} onClick={() => onPick(n)}
          >
            {n}
          </button>
        ))}
      </div>
      <div className="rm-sub rm-level-hint">{hint}</div>
    </div>
  );
}
