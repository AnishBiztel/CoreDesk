import { useState } from "react";
import { Download, LayoutGrid, Table2, ArrowUpRight, AlertTriangle } from "../lib/icons";

// Analytics card the Assistant shows for create_dashboard. All numbers come from
// the server (api/agent.py → build_dashboard); this file only draws them.

function fmtDay(iso) {
  const d = new Date(iso + (iso.length === 10 ? "T00:00:00" : ""));
  return d.toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

function ago(iso) {
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  return `${days}d ago`;
}

function Kpi({ label, value, sub, tone }) {
  return (
    <div className={"ad-kpi" + (tone ? " ad-kpi-" + tone : "")}>
      <div className="ad-kpi-label">{label}</div>
      <div className="ad-kpi-value">{value}</div>
      {sub && <div className="ad-kpi-sub">{sub}</div>}
    </div>
  );
}

function Trend({ now, prev }) {
  if (!prev && !now) return "no change";
  if (!prev) return "new this period";
  const pct = Math.round(((now - prev) / prev) * 100);
  return pct === 0 ? "same as previous period" : `${pct > 0 ? "▲" : "▼"} ${Math.abs(pct)}% vs previous period`;
}

// Column chart of updates over time, with a hover tooltip per column.
function Timeline({ buckets, step }) {
  const [hover, setHover] = useState(null);
  const max = Math.max(1, ...buckets.map((b) => b.count));
  const W = 600, H = 140, pad = 22;
  const bw = (W - pad) / buckets.length;
  const ticks = [0, Math.ceil(max / 2), max].filter((v, i, a) => a.indexOf(v) === i);
  const labelEvery = Math.ceil(buckets.length / 6);
  return (
    <div className="ad-timeline">
      <svg viewBox={`0 0 ${W} ${H + 18}`} role="img" aria-label="Updates over time" preserveAspectRatio="none">
        {ticks.map((t) => {
          const y = H - (t / max) * (H - 8);
          return (
            <g key={t}>
              <line x1={pad} x2={W} y1={y} y2={y} className="ad-grid" />
              <text x={pad - 6} y={y + 3} className="ad-axis" textAnchor="end">{t}</text>
            </g>
          );
        })}
        {buckets.map((b, i) => {
          const h = (b.count / max) * (H - 8);
          const x = pad + i * bw;
          return (
            <g key={b.start} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
              <rect x={x} y={0} width={bw} height={H} fill="transparent" />
              {b.count > 0 && (
                <path className={"ad-col" + (hover === i ? " is-hover" : "")}
                  d={roundedTop(x + Math.min(1, bw * 0.1), H - h, Math.max(1, bw - Math.max(2, bw * 0.2)), h)} />
              )}
              {i % labelEvery === 0 && <text x={x + bw / 2} y={H + 14} className="ad-axis" textAnchor="middle">{fmtDay(b.start)}</text>}
            </g>
          );
        })}
      </svg>
      {hover !== null && (
        <div className="ad-tip" style={{ left: `${((pad + (hover + 0.5) * bw) / W) * 100}%` }}>
          <b>{buckets[hover].count}</b> update{buckets[hover].count === 1 ? "" : "s"}
          <span>{step === 1 ? fmtDay(buckets[hover].start) : `week of ${fmtDay(buckets[hover].start)}`}</span>
        </div>
      )}
    </div>
  );
}

function roundedTop(x, y, w, h) {
  const r = Math.min(4, w / 2, h);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

// Horizontal bars: label · bar · value. Values are text, the bar carries magnitude.
function Bars({ rows, onClick, empty = "Nothing in this period." }) {
  if (!rows?.length) return <div className="ad-empty">{empty}</div>;
  const max = Math.max(1, ...rows.map((r) => r.count));
  return (
    <div className="ad-bars">
      {rows.map((r) => (
        <div key={r.label} className={"ad-bar-row" + (onClick ? " is-link" : "")} title={`${r.label}: ${r.count}`}
          onClick={onClick ? () => onClick(r.label) : undefined}>
          <span className="ad-bar-label">{r.label}</span>
          <span className="ad-bar-track"><span style={{ transform: `scaleX(${max ? r.count / max : 0})` }} /></span>
          <span className="ad-bar-value">{r.count}</span>
        </div>
      ))}
    </div>
  );
}

async function downloadExcel(d) {
  const XLSX = await import("xlsx");
  const wb = XLSX.utils.book_new();
  const k = d.kpis;
  const add = (name, rows) => XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows.length ? rows : [{}]), name);
  add("Summary", [
    { Metric: "Period", Value: `${d.from} to ${d.to}` },
    { Metric: "Clients in scope", Value: d.client_count },
    { Metric: "Updates", Value: k.updates },
    { Metric: "Updates (previous period)", Value: k.updates_prev },
    { Metric: "Active clients", Value: k.active_clients },
    { Metric: "Quiet clients", Value: k.quiet_clients },
    { Metric: "Stage changes", Value: k.stage_changes },
    { Metric: "Open issues", Value: k.open_issues },
    { Metric: "Live support open", Value: k.support_open },
    { Metric: "Live support resolved", Value: k.support_resolved },
    { Metric: "Overdue next actions", Value: k.overdue_actions },
  ]);
  add("By client", d.by_client.map((r) => ({ Client: r.label, Updates: r.count })));
  add("By type", d.by_type.map((r) => ({ Type: r.label, Updates: r.count })));
  add("By person", d.by_person.map((r) => ({ Person: r.label, Updates: r.count })));
  add("Timeline", d.timeline.map((b) => ({ From: b.start, Updates: b.count })));
  add("Quiet clients", d.quiet.map((q) => ({ Client: q.client, Stage: q.stage, "Last update": q.last_update || "never", "Days since contact": q.days_since_contact ?? "" })));
  add("Overdue", d.overdue.map((o) => ({ Client: o.client, "Next action": o.next_action, Due: o.due })));
  add("Recent updates", d.recent.map((r) => ({ When: r.at.slice(0, 16).replace("T", " "), Client: r.client, Who: r.who, Type: r.kind, Detail: r.detail })));
  XLSX.writeFile(wb, `${(d.title || "dashboard").replace(/[^a-z0-9-_]+/gi, "-")}.xlsx`);
}

export default function AssistantDashboard({ p, clients, onOpenClient, onDismiss }) {
  const d = p.data;
  const [view, setView] = useState("charts");
  if (!d) return null;
  const k = d.kpis;
  const byLabel = (label) => (clients || []).find((c) => (c.name + (c.departmentName ? ` · ${c.departmentName}` : "")) === label || c.name === label);
  const openByLabel = onOpenClient ? (label) => { const c = byLabel(label); if (c) onOpenClient(c.id); } : undefined;

  return (
    <div className={"as-card ad-card" + (p.state === "dismissed" ? " is-dismissed" : "")}>
      <div className="as-card-head">
        <span className="as-card-icon"><LayoutGrid size={16} /></span>
        <span className="as-card-title">{d.title}</span>
        <span className="ad-period">{fmtDay(d.from)} – {fmtDay(d.to)} · {d.client_count} client{d.client_count === 1 ? "" : "s"}</span>
        <div className="ad-head-actions">
          <div className="as-doc-tabs">
            <button type="button" className={view === "charts" ? "active" : ""} onClick={() => setView("charts")}>Charts</button>
            <button type="button" className={view === "table" ? "active" : ""} onClick={() => setView("table")}><Table2 size={12} /> Updates</button>
          </div>
        </div>
      </div>

      <div className="as-card-body">
        <div className="ad-kpis">
          <Kpi label="Updates" value={k.updates} sub={<Trend now={k.updates} prev={k.updates_prev} />} />
          <Kpi label="Active clients" value={k.active_clients} sub={`${k.quiet_clients} quiet`} />
          <Kpi label="Stage changes" value={k.stage_changes} />
          <Kpi label="Open issues" value={k.open_issues} />
          <Kpi label="Live support" value={k.support_open} sub={`open · ${k.support_resolved} resolved`} />
          <Kpi label="Overdue actions" value={k.overdue_actions} tone={k.overdue_actions ? "warn" : ""} />
        </div>

        {view === "charts" ? (
          <>
            <section className="ad-panel">
              <h4>Updates over time</h4>
              <Timeline buckets={d.timeline} step={d.bucket_days} />
            </section>
            <div className="ad-grid-2">
              <section className="ad-panel"><h4>Most active clients</h4><Bars rows={d.by_client} onClick={openByLabel} /></section>
              <section className="ad-panel"><h4>What changed</h4><Bars rows={d.by_type} /></section>
              <section className="ad-panel"><h4>Who made updates</h4><Bars rows={d.by_person} /></section>
              <section className="ad-panel"><h4>Clients by stage</h4><Bars rows={d.stages} empty="No clients." /></section>
            </div>
            {(d.quiet.length > 0 || d.overdue.length > 0) && (
              <div className="ad-grid-2">
                {d.quiet.length > 0 && (
                  <section className="ad-panel">
                    <h4>Gone quiet <span className="ad-count">{k.quiet_clients}</span></h4>
                    <ul className="ad-list">
                      {d.quiet.map((q) => (
                        <li key={q.client}>
                          <button type="button" className="ad-link" onClick={() => openByLabel?.(q.client)}>{q.client} <ArrowUpRight size={11} /></button>
                          <span>{q.stage} · {q.last_update ? `last update ${fmtDay(q.last_update)}` : "no updates logged"}</span>
                        </li>
                      ))}
                    </ul>
                  </section>
                )}
                {d.overdue.length > 0 && (
                  <section className="ad-panel">
                    <h4><AlertTriangle size={13} /> Overdue next actions <span className="ad-count">{k.overdue_actions}</span></h4>
                    <ul className="ad-list">
                      {d.overdue.map((o) => (
                        <li key={o.client + o.due}>
                          <button type="button" className="ad-link" onClick={() => openByLabel?.(o.client)}>{o.client} <ArrowUpRight size={11} /></button>
                          <span>{o.next_action || "—"} · due {fmtDay(o.due)}</span>
                        </li>
                      ))}
                    </ul>
                  </section>
                )}
              </div>
            )}
          </>
        ) : (
          <section className="ad-panel">
            <h4>Latest updates</h4>
            {d.recent.length ? (
              <div className="ad-table-wrap">
                <table className="ad-table">
                  <thead><tr><th>When</th><th>Client</th><th>Who</th><th>Type</th><th>Update</th></tr></thead>
                  <tbody>
                    {d.recent.map((r, i) => (
                      <tr key={i}>
                        <td title={new Date(r.at).toLocaleString()}>{ago(r.at)}</td>
                        <td>{r.client}</td><td>{r.who}</td><td>{r.kind}</td><td>{r.detail}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <div className="ad-empty">No updates in this period.</div>}
          </section>
        )}
      </div>

      {p.state !== "dismissed" && (
        <div className="as-card-actions">
          <button type="button" className="btn btn-sm" onClick={() => downloadExcel(d)}><Download size={14} /> Download Excel</button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onDismiss}>Hide</button>
        </div>
      )}
    </div>
  );
}
