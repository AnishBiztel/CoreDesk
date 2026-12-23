import { useState } from "react";
import { Plus, Trash2, Mail, X } from "../../lib/icons";
import { uid } from "../../lib/helpers";
import { gmailComposeUrl } from "../../lib/agentApi";
import { useConfirm } from "../ConfirmDialog";
import { requestsOf, shortDate, personName, shippedEmail, emailIn, todayIso, clientLabel, contactName } from "../../lib/roadmap";

// What shipped and when, plus a quick way to tell the clients who asked.
export default function ChangelogPanel({
  items, releases, requests, clients, profiles, products, product, userEmail,
  onAddRelease, onDeleteRelease, onAssignRelease, onOpen,
}) {
  const [adding, setAdding] = useState(false);
  const [version, setVersion] = useState("");
  const [date, setDate] = useState(todayIso());
  const [summary, setSummary] = useState("");
  const [telling, setTelling] = useState(null); // release id whose email list is open
  const confirmDialog = useConfirm();

  const shipped = items.filter((i) => i.status === "Shipped");
  const unassigned = shipped.filter((i) => !i.release_id || !releases.some((r) => r.id === i.release_id));
  const client = (id) => clients.find((c) => c.id === id);
  const askedBy = (item) => [...new Set(requestsOf(item.id, requests).map((r) => r.client_id))].map((id) => clientLabel(client(id)));
  const signer = personName(userEmail, profiles);

  function submit(e) {
    e.preventDefault();
    if (!version.trim()) return;
    onAddRelease({ id: uid(), version: version.trim(), release_date: date || todayIso(), summary: summary.trim() });
    setVersion("");
    setSummary("");
    setAdding(false);
  }

  // One email per client: the features in this release they asked for.
  function emailsFor(release, inRelease) {
    const byClient = new Map();
    for (const item of inRelease) {
      for (const r of requestsOf(item.id, requests)) {
        if (!byClient.has(r.client_id)) byClient.set(r.client_id, []);
        const list = byClient.get(r.client_id);
        const title = item.title || "Untitled idea";
        if (!list.includes(title)) list.push(title);
      }
    }
    const productName = products.find((p) => p.id === release.product_id)?.name || product?.name || products[0]?.name || "";
    return [...byClient.entries()].map(([clientId, features]) => {
      const c = client(clientId);
      const to = emailIn(c?.contact);
      const greet = contactName(c?.contact) || (c?.name ? `${c.name} team` : "");
      const { subject, body } = shippedEmail({ clientName: greet, productName, features, signer });
      return { clientId, name: clientLabel(c), to, features, href: gmailComposeUrl({ to, subject, body }) };
    });
  }

  return (
    <div className="main-inner rm">
      <div className="page-header">
        <div>
          <h1 className="page-title">Changelog</h1>
          <div className="page-sub">{product ? `${product.name} · ` : ""}Every release and what was in it. Let the clients who asked know it's live.</div>
        </div>
        {!adding && (
          <button type="button" className="btn btn-primary" onClick={() => setAdding(true)}><Plus size={14} /> New release</button>
        )}
      </div>

      {adding && (
        <form className="rm-panel rm-release-form" onSubmit={submit}>
          <div className="rm-panel-head">
            <span className="rm-panel-title">New release</span>
            <button type="button" className="icon-btn" aria-label="Cancel" onClick={() => setAdding(false)}><X size={15} /></button>
          </div>
          <div className="rm-form-grid">
            <label className="rm-field">
              <span>Version or name</span>
              <input className="input" autoFocus value={version} onChange={(e) => setVersion(e.target.value)} placeholder="e.g. v2.4 or December update" />
            </label>
            <label className="rm-field">
              <span>Release date</span>
              <input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </label>
            <label className="rm-field rm-field-wide">
              <span>Summary (optional)</span>
              <textarea className="input" rows={2} value={summary} onChange={(e) => setSummary(e.target.value)} placeholder="One or two lines on what changed for clients" />
            </label>
          </div>
          <div className="rm-form-actions">
            <button type="button" className="btn" onClick={() => setAdding(false)}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={!version.trim()}>Add release</button>
          </div>
        </form>
      )}

      {unassigned.length > 0 && (
        <section className="rm-panel rm-unassigned">
          <div className="rm-panel-head">
            <span className="rm-panel-title">Shipped, not in a release yet</span>
            <span className="rm-sub">{unassigned.length}</span>
          </div>
          {unassigned.map((item) => {
            const names = askedBy(item);
            return (
              <div className="rm-line" key={item.id}>
                <button type="button" className="rm-line-title" onClick={() => onOpen(item.id)}>{item.title || "Untitled idea"}</button>
                <span className="rm-sub rm-line-sub">{names.length ? `Asked by ${names.join(", ")}` : ""}</span>
                {releases.length > 0 ? (
                  <select className="input rm-line-select" value="" aria-label="Add to a release" onChange={(e) => e.target.value && onAssignRelease(item.id, e.target.value)}>
                    <option value="">Add to a release…</option>
                    {releases.map((r) => <option key={r.id} value={r.id}>{r.version}</option>)}
                  </select>
                ) : (
                  <span className="rm-sub">Add a release first</span>
                )}
              </div>
            );
          })}
        </section>
      )}

      {releases.length === 0 ? (
        <div className="no-items rm-empty">No releases yet. When something ships, add a release and put it in.</div>
      ) : (
        <ol className="rm-timeline">
          {releases.map((r) => {
            const inRelease = shipped.filter((i) => i.release_id === r.id);
            const emails = emailsFor(r, inRelease);
            const open = telling === r.id;
            return (
              <li className="rm-release" key={r.id}>
                <div className="rm-release-date num">{shortDate(r.release_date) || "No date"}</div>
                <div className="rm-release-body">
                  <div className="rm-release-head">
                    <span className="rm-release-name">{r.version}</span>
                    <span className="rm-sub">{inRelease.length} item{inRelease.length === 1 ? "" : "s"}</span>
                    <span className="rm-spacer" />
                    {emails.length > 0 && (
                      <button type="button" className={"btn btn-sm" + (open ? " is-on" : "")} aria-expanded={open} onClick={() => setTelling(open ? null : r.id)}>
                        <Mail size={13} /> Tell clients ({emails.length})
                      </button>
                    )}
                    <button
                      type="button" className="icon-btn danger" aria-label={`Delete release ${r.version}`}
                      onClick={() => confirmDialog(`Delete release "${r.version}"? The items in it stay shipped.`).then((ok) => ok && onDeleteRelease(r.id))}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                  {r.summary && <p className="rm-release-summary">{r.summary}</p>}
                  {inRelease.length > 0 ? (
                    <ul className="rm-release-items">
                      {inRelease.map((i) => {
                        const names = askedBy(i);
                        return (
                          <li key={i.id}>
                            <button type="button" className="rm-line-title" onClick={() => onOpen(i.id)}>{i.title || "Untitled idea"}</button>
                            {names.length > 0 && <span className="rm-sub"> · asked by {names.join(", ")}</span>}
                          </li>
                        );
                      })}
                    </ul>
                  ) : (
                    <div className="rm-sub rm-release-none">Nothing in this release yet. Add shipped items from the list above.</div>
                  )}

                  {open && (
                    <div className="rm-tell">
                      <div className="rm-tell-head">Each email opens in Gmail, ready to check and send.</div>
                      {emails.map((m) => (
                        <div className="rm-tell-row" key={m.clientId}>
                          <div className="rm-tell-who">
                            <span className="rm-strong">{m.name}</span>
                            <span className="rm-sub">{m.to || "No email in the client's contact. Add the address in Gmail."}</span>
                          </div>
                          <span className="rm-sub rm-tell-what">{m.features.join(", ")}</span>
                          <a className="btn btn-sm" href={m.href} target="_blank" rel="noreferrer"><Mail size={13} /> Write email</a>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
