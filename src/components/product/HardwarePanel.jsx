import { useState, useMemo, useRef, lazy, Suspense } from "react";
import { Plus, Trash2, Download } from "../../lib/icons";
import { HARDWARE_STATUSES, HARDWARE_STATUS_COLORS } from "../../lib/constants";
import DebouncedField from "../DebouncedField";
import { exportToExcel } from "../../lib/excel";
import { useConfirm } from "../ConfirmDialog";

// The spreadsheet engine is large, so it loads only when the Sheets view opens.
const BomSheets = lazy(() => import("./BomSheets"));
const VIEW_KEY = "coredesk-bom-view";
const readView = () => { try { return localStorage.getItem(VIEW_KEY) === "list" ? "list" : "sheets"; } catch { return "sheets"; } };

// Price shown as "₹85,000"; click to type a plain number.
function PriceField({ value, onCommit }) {
  const [draft, setDraft] = useState(null); // null = not editing
  const cancelled = useRef(false);
  const amount = Number(value) || 0;
  if (draft === null) {
    return (
      <input className="input num bom-price" readOnly aria-label="Price" placeholder="₹0"
        value={amount ? "₹" + amount.toLocaleString("en-IN") : ""}
        onFocus={() => { cancelled.current = false; setDraft(amount ? String(amount) : ""); }} />
    );
  }
  return (
    <input className="input num bom-price" autoFocus inputMode="decimal" aria-label="Price" value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        const next = Number(String(draft).replace(/[^0-9.]/g, "")) || 0;
        setDraft(null);
        if (!cancelled.current && next !== amount) onCommit(next);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") { cancelled.current = true; e.currentTarget.blur(); }
      }} />
  );
}

export default function HardwarePanel({ items, features, clients, onAdd, onUpdate, onDelete }) {
  const [clientFilter, setClientFilter] = useState("all"); // "all" | "unassigned" | a client id
  const [view, setView] = useState(readView); // sheets | list
  function showView(v) {
    setView(v);
    try { localStorage.setItem(VIEW_KEY, v); } catch { /* storage blocked */ }
  }
  const confirmDialog = useConfirm();
  const tableRef = useRef(null);

  // A component added while one client is shown belongs to that client, so it
  // appears in the list straight away; the cursor goes to its name.
  function handleAdd() {
    const forClient = clientFilter !== "all" && clientFilter !== "unassigned" ? { client_id: clientFilter } : {};
    onAdd(forClient);
    setTimeout(() => tableRef.current?.querySelector("tbody tr input")?.focus(), 50);
  }

  function featureTitle(id) {
    return features.find((f) => f.id === id)?.title || "";
  }
  function clientName(id) {
    return clients.find((c) => c.id === id)?.name || "";
  }

  const filtered = useMemo(() => {
    if (clientFilter === "all") return items;
    if (clientFilter === "unassigned") return items.filter((h) => !h.client_id);
    return items.filter((h) => h.client_id === clientFilter);
  }, [items, clientFilter]);

  function handleExport() {
    exportToExcel(
      "coredesk-hardware-bom",
      "Hardware BOM",
      filtered.map((h) => ({
        "Component name": h.name,
        Model: h.model,
        Stock: h.stock_count,
        "Lead time": h.lead_time,
        Status: h.status,
        Price: h.price,
        "Supplier / vendor note": h.vendor_note,
        "Client / Project": clientName(h.client_id) || "Unassigned",
        "Linked feature": featureTitle(h.linked_feature_id),
      }))
    );
  }

  return (
    <div className="main-inner">
      <div className="page-header">
        <div>
          <h1 className="page-title">Hardware / BOM</h1>
          <div className="page-sub">{view === "sheets" ? "Works like Excel: type =SUM(...), =VLOOKUP(...) and more. Saves as you go." : "Click any cell to edit it."}</div>
        </div>
        {view === "list" && (
        <div className="page-actions">
          <select className="input" style={{ width: 180 }} value={clientFilter} onChange={(e) => setClientFilter(e.target.value)}>
            <option value="all">All clients</option>
            <option value="unassigned">Unassigned</option>
            {clients.map((c) => <option key={c.id} value={c.id}>{c.name || "Untitled client"}</option>)}
          </select>
          <button className="btn btn-sm" onClick={handleExport}><Download size={13} /> Download Excel</button>
          <button className="btn btn-primary btn-sm" onClick={handleAdd}><Plus size={13} /> Add component</button>
        </div>
        )}
      </div>

      <div className="tabs bom-views" role="tablist">
        <button role="tab" aria-selected={view === "sheets"} className={"tab-btn" + (view === "sheets" ? " active" : "")} onClick={() => showView("sheets")}>Sheets</button>
        <button role="tab" aria-selected={view === "list"} className={"tab-btn" + (view === "list" ? " active" : "")} onClick={() => showView("list")}>Parts list</button>
      </div>

      {view === "sheets" && (
        <Suspense fallback={<div className="no-items">Loading sheets…</div>}>
          <BomSheets clients={clients} />
        </Suspense>
      )}

      {view === "list" && filtered.length === 0 && <div className="no-items">{items.length === 0 ? "No hardware logged yet." : "No components for this filter."}</div>}

      {view === "list" && filtered.length > 0 && (
        <div className="card" style={{ overflowX: "auto" }}>
          <table className="data-table bom-table" ref={tableRef}>
            <thead>
              <tr>
                <th>Component name</th>
                <th>Model</th>
                <th>Stock</th>
                <th>Lead time</th>
                <th>Status</th>
                <th>Price</th>
                <th>Supplier / vendor note</th>
                <th>Client / Project</th>
                <th>Linked feature</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((h) => (
                <tr key={h.id} style={{ cursor: "default" }} onClick={(e) => e.stopPropagation()}>
                  <td style={{ minWidth: 220 }}>
                    <DebouncedField value={h.name} onCommit={(v) => onUpdate(h.id, { name: v })} />
                  </td>
                  <td style={{ minWidth: 130 }}>
                    <DebouncedField value={h.model} onCommit={(v) => onUpdate(h.id, { model: v })} />
                  </td>
                  <td>
                    <DebouncedField
                      value={h.stock_count}
                      type="number"
                      style={{ width: 70 }}
                      onCommit={(v) => onUpdate(h.id, { stock_count: Number(v) || 0 })}
                    />
                  </td>
                  <td style={{ minWidth: 110 }}>
                    <DebouncedField value={h.lead_time} onCommit={(v) => onUpdate(h.id, { lead_time: v })} />
                  </td>
                  <td style={{ minWidth: 160 }}>
                    <select
                      className="input status-pill-select"
                      style={{ "--status": HARDWARE_STATUS_COLORS[h.status] || "var(--muted-2)" }}
                      value={h.status || "In Stock"}
                      onChange={(e) => onUpdate(h.id, { status: e.target.value })}
                    >
                      {HARDWARE_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
                    </select>
                  </td>
                  <td>
                    <PriceField value={h.price} onCommit={(v) => onUpdate(h.id, { price: v })} />
                  </td>
                  <td style={{ minWidth: 180 }}>
                    <DebouncedField value={h.vendor_note} onCommit={(v) => onUpdate(h.id, { vendor_note: v })} />
                  </td>
                  <td style={{ minWidth: 150 }}>
                    <select className="input" value={h.client_id || ""} onChange={(e) => onUpdate(h.id, { client_id: e.target.value || null })}>
                      <option value="">— Unassigned —</option>
                      {clients.map((c) => <option key={c.id} value={c.id}>{c.name || "Untitled client"}</option>)}
                    </select>
                  </td>
                  <td style={{ minWidth: 150 }}>
                    <select className="input" value={h.linked_feature_id || ""} onChange={(e) => onUpdate(h.id, { linked_feature_id: e.target.value || null })}>
                      <option value="">— none —</option>
                      {features.map((f) => <option key={f.id} value={f.id}>{f.title || "Untitled"}</option>)}
                    </select>
                  </td>
                  <td>
                    <button
                      className="icon-btn danger"
                      aria-label={`Delete ${h.name || "component"}`}
                      title="Delete component"
                      onClick={() => confirmDialog(`Delete "${h.name || "this component"}"?`).then((ok) => ok && onDelete(h.id))}
                    >
                      <Trash2 size={14} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
