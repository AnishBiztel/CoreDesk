import { useState } from "react";
import { Download, Search } from "../lib/icons";
import { daysSince, isOverdue, toCSV, downloadBlob } from "../lib/helpers";
import { STAGES } from "../lib/constants";
import { useListMotion, rowMotionClass } from "../lib/motion";

function stageDuration(c) {
  return daysSince(c.stageEnteredAt);
}

export default function ClientsList({ filtered, allClients, products = [], onSelect, onAddClient, query, setQuery, stageFilter, setStageFilter }) {
  const [sortKey, setSortKey] = useState("updatedAt");
  const [sortDir, setSortDir] = useState("desc");
  // Added or edited rows (including realtime updates from teammates) flash, deleted rows fade out.
  // allClients is the unfiltered list, so searching or filtering never flashes anything.
  const rowMotion = useListMotion(sortedRows(), { getVersion: (c) => c.updatedAt || c.createdAt, universe: allClients });

  function sortedRows() {
    const rows = [...filtered];
    rows.sort((a, b) => {
      let av, bv;
      switch (sortKey) {
        case "name":
          av = a.name.toLowerCase();
          bv = b.name.toLowerCase();
          break;
        case "stage":
          av = a.churned ? "Churned" : a.stage;
          bv = b.churned ? "Churned" : b.stage;
          break;
        case "priority":
          av = a.priority;
          bv = b.priority;
          break;
        case "daysInStage":
          av = stageDuration(a) ?? -1;
          bv = stageDuration(b) ?? -1;
          break;
        case "nextActionDate":
          av = a.nextActionDate || "9999";
          bv = b.nextActionDate || "9999";
          break;
        default:
          av = a.updatedAt || "";
          bv = b.updatedAt || "";
      }
      if (av < bv) return sortDir === "asc" ? -1 : 1;
      if (av > bv) return sortDir === "asc" ? 1 : -1;
      return 0;
    });
    return rows;
  }

  function toggleSort(key) {
    if (sortKey === key) setSortDir(sortDir === "asc" ? "desc" : "asc");
    else {
      setSortKey(key);
      setSortDir("asc");
    }
  }

  const productsById = Object.fromEntries(products.map((p) => [p.id, p]));

  function exportCSV() {
    const csv = toCSV(filtered, [
      { label: "Name", value: (c) => c.name },
      { label: "Department", value: (c) => c.departmentName },
      { label: "Product", value: (c) => productsById[c.productId]?.name || "" },
      { label: "Account ID", value: (c) => c.accountCode },
      { label: "Contact", value: (c) => c.contact },
      { label: "Industry", value: (c) => c.industry },
      { label: "Stage", value: (c) => (c.churned ? "Churned" : c.stage) },
      { label: "Priority", value: (c) => c.priority },
      { label: "Next action", value: (c) => c.nextAction },
      { label: "Due", value: (c) => c.nextActionDate },
      { label: "Last contact", value: (c) => c.lastContact },
      { label: "Days in stage", value: (c) => stageDuration(c) ?? "" },
      { label: "Open issues", value: (c) => c.issues.filter((i) => !i.resolved).length },
      { label: "Specs", value: (c) => c.specs.length },
    ]);
    downloadBlob(csv, "coredesk-clients-" + new Date().toISOString().slice(0, 10) + ".csv", "text/csv");
  }

  return (
    <div className="main-inner">
      <nav className="breadcrumb" aria-label="Breadcrumb">
        <span>Home</span> <span className="breadcrumb-sep">/</span> <span className="breadcrumb-current">Clients</span>
      </nav>

      <div className="page-header">
        <div>
          <h1 className="page-title">Clients</h1>
        </div>
        <div className="page-actions">
          <button className="btn btn-sm" onClick={exportCSV}>
            <Download size={13} /> Export CSV
          </button>
        </div>
      </div>

      <div className="list-toolbar">
        <div className="list-toolbar-search">
          <Search size={14} color="var(--muted-2)" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        <div className="list-toolbar-chips">
          {["All", ...STAGES, "Churned"].map((s) => (
            <button key={s} className={"chip" + (stageFilter === s ? " active" : "")} onClick={() => setStageFilter(s)}>{s}</button>
          ))}
        </div>
      </div>

      <div className="card desktop-only" style={{ overflowX: "auto" }}>
        <table className="data-table">
          <thead>
            <tr>
              <th onClick={() => toggleSort("name")}>Client</th>
              <th>Department</th>
              {products.length > 0 && <th>Product</th>}
              <th onClick={() => toggleSort("stage")}>Stage</th>
              <th onClick={() => toggleSort("priority")}>Priority</th>
              <th onClick={() => toggleSort("daysInStage")}>Days in stage</th>
              <th onClick={() => toggleSort("nextActionDate")}>Next action / due</th>
              <th>Open issues</th>
            </tr>
          </thead>
          <tbody>
            {rowMotion.map(({ item: c, key, motion }) => {
              const dur = stageDuration(c);
              return (
                <tr key={key} className={rowMotionClass(motion).trim() || undefined} onClick={() => motion !== "leaving" && onSelect(c.id)}>
                  <td style={{ fontWeight: 600 }}>{c.name || "Untitled client"}</td>
                  <td style={{ color: "var(--muted)" }}>{c.departmentName || "—"}</td>
                  {products.length > 0 && (
                    <td>
                      {productsById[c.productId] ? (
                        <span className="product-tag">
                          <i className="product-dot" style={{ background: productsById[c.productId].color || "var(--muted-2)" }} />
                          {productsById[c.productId].name || "Untitled product"}
                        </span>
                      ) : <span style={{ color: "var(--muted-2)" }}>—</span>}
                    </td>
                  )}
                  <td>
                    <span className="stage-pill" data-stage={c.churned ? "Churned" : c.stage}>
                      {c.churned ? "Churned" : c.stage}
                    </span>
                  </td>
                  <td>{c.priority}</td>
                  <td>{dur !== null ? dur + "d" : "—"}</td>
                  <td>
                    {c.nextAction || <span style={{ color: "var(--muted-2)" }}>—</span>}
                    {c.nextActionDate && (
                      <span
                        className={"badge " + (isOverdue(c.nextActionDate) ? "badge-red" : "badge-muted")}
                        style={{ marginLeft: 8, fontFamily: "var(--font)" }}
                      >
                        {c.nextActionDate}
                      </span>
                    )}
                  </td>
                  <td>{c.issues.filter((i) => !i.resolved).length}</td>
                </tr>
              );
            })}
            {sortedRows().length === 0 && (
              <tr>
                <td colSpan={products.length > 0 ? 8 : 7} className="no-items">No clients match.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* ---------- Mobile: card list, same fields as the table above ---------- */}
      <div className="mobile-only client-card-list">
        {sortedRows().map((c) => {
          const dur = stageDuration(c);
          const openIssues = c.issues.filter((i) => !i.resolved).length;
          return (
            <button key={c.id} type="button" className="client-row-card" onClick={() => onSelect(c.id)}>
              <div className="client-row-card-top">
                <div className="client-row-card-name">{c.name || "Untitled client"}</div>
                <span className="stage-pill" data-stage={c.churned ? "Churned" : c.stage}>
                  {c.churned ? "Churned" : c.stage}
                </span>
              </div>
              {c.departmentName && <div className="client-row-card-dept">{c.departmentName}</div>}
              <div className="client-row-card-meta">
                <span>{c.priority} priority</span>
                {dur !== null && <span>{dur}d in stage</span>}
                {openIssues > 0 && <span>{openIssues} open issue{openIssues === 1 ? "" : "s"}</span>}
              </div>
              {c.nextAction && (
                <div className="client-row-card-next">
                  <span>{c.nextAction}</span>
                  {c.nextActionDate && (
                    <span className={"badge " + (isOverdue(c.nextActionDate) ? "badge-red" : "badge-muted")} style={{ fontFamily: "var(--font)" }}>
                      {c.nextActionDate}
                    </span>
                  )}
                </div>
              )}
            </button>
          );
        })}
        {sortedRows().length === 0 && <div className="no-items">No clients match.</div>}
      </div>
    </div>
  );
}
