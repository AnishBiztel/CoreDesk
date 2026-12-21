import { useMemo, useState } from "react";
import { downloadBlob } from "../lib/helpers";
import { AlertTriangle, Check, ChevronDown, Download } from "../lib/icons";

// Stage 2 — the Architect. Draws the system diagram from the components and connections the
// Assistant proposed (layout is done here, in code, so the same design always looks the same),
// and shows the server's engineering checks. Used by the Assistant card and the Solution tab.

const TYPES = {
  camera: ["Camera", 0], lighting: ["Lighting", 0], trigger_sensor: ["Trigger sensor", 0], encoder: ["Encoder", 0],
  network_switch: ["Network switch", 1], io_module: ["I/O module", 1], frame_grabber: ["Frame grabber", 1],
  edge_pc: ["Edge PC", 2], gpu_server: ["GPU server", 2], storage: ["Storage", 2], other: ["Other", 2],
  plc: ["PLC", 3], reject_mechanism: ["Reject mechanism", 3], hmi: ["HMI / display", 3], stack_light: ["Stack light", 3],
  mes: ["MES / traceability", 3], cloud: ["Cloud / dashboard", 3],
};
const COLUMNS = ["Capture", "Connect", "Process", "Act & report"];
const IMAGE_LINKS = new Set(["GigE", "5GigE", "10GigE", "USB3", "CoaXPress"]);
const SIGNAL_LINKS = new Set(["Digital I/O", "Profinet", "EtherNet/IP", "Modbus TCP", "OPC UA", "RS-232"]);
const linkKind = (l) => (IMAGE_LINKS.has(l) ? "img" : SIGNAL_LINKS.has(l) ? "sig" : l === "Power/PoE" ? "pwr" : "net");

const W = 178, H = 60, COL_GAP = 110, ROW_GAP = 26, TOP = 40, PAD = 18;

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const clip = (s, n) => (s && s.length > n ? s.slice(0, n - 1) + "…" : s || "");

/** Positions for every component: fixed columns, rows ordered to reduce crossings. */
function layout(arch) {
  const comps = arch?.components || [];
  const conns = arch?.connections || [];
  const colOf = (c) => (TYPES[c.type] || TYPES.other)[1];
  const used = [...new Set(comps.map(colOf))].sort();
  const cols = used.map((k) => comps.filter((c) => colOf(c) === k));
  const nbrs = {};
  conns.forEach((e) => { (nbrs[e.from] ||= []).push(e.to); (nbrs[e.to] ||= []).push(e.from); });
  const rowOf = {};
  cols.forEach((col) => col.forEach((c, i) => { rowOf[c.id] = i; }));
  // Two sweeps of the barycentre heuristic: sort each column by the average row of its neighbours.
  for (let pass = 0; pass < 2; pass++) {
    cols.forEach((col, ci) => {
      if (ci === 0 && pass === 0) return;
      const key = (c) => {
        const ns = (nbrs[c.id] || []).filter((n) => rowOf[n] !== undefined && !col.some((x) => x.id === n));
        return ns.length ? ns.reduce((s, n) => s + rowOf[n], 0) / ns.length : rowOf[c.id];
      };
      col.sort((a, b) => key(a) - key(b));
      col.forEach((c, i) => { rowOf[c.id] = i; });
    });
  }
  const tallest = Math.max(1, ...cols.map((c) => c.length));
  const height = TOP + PAD + tallest * H + (tallest - 1) * ROW_GAP + PAD;
  const loops = conns.some((e) => rowOf[e.from] !== undefined && rowOf[e.to] !== undefined &&
    cols.findIndex((c) => c.some((x) => x.id === e.from)) === cols.findIndex((c) => c.some((x) => x.id === e.to)));
  const width = PAD * 2 + cols.length * W + Math.max(0, cols.length - 1) * COL_GAP + (loops ? 120 : 0);
  const pos = {};
  cols.forEach((col, ci) => {
    const colH = col.length * H + (col.length - 1) * ROW_GAP;
    const y0 = TOP + PAD + (tallest * H + (tallest - 1) * ROW_GAP - colH) / 2;
    col.forEach((c, i) => { pos[c.id] = { x: PAD + ci * (W + COL_GAP), y: y0 + i * (H + ROW_GAP), col: ci, c }; });
  });
  return { pos, width: Math.max(width, 360), height, heads: used.map((k, ci) => ({ label: COLUMNS[k], x: PAD + ci * (W + COL_GAP) })) };
}

const EXPORT_STYLE = `
.ad-bg{fill:#fff}.ad-head{fill:#6b7280;font:600 11px system-ui,sans-serif;letter-spacing:.04em;text-transform:uppercase}
.ad-node{fill:#f8fafc;stroke:#cbd5e1}.ad-node.t-camera,.ad-node.t-lighting{fill:#eff6ff;stroke:#93c5fd}
.ad-node.t-edge_pc,.ad-node.t-gpu_server,.ad-node.t-cloud{fill:#f5f3ff;stroke:#c4b5fd}
.ad-node.t-plc,.ad-node.t-reject_mechanism,.ad-node.t-hmi,.ad-node.t-stack_light,.ad-node.t-mes{fill:#fffbeb;stroke:#fcd34d}
.ad-type{fill:#6b7280;font:500 10px system-ui,sans-serif}.ad-name{fill:#111827;font:600 12.5px system-ui,sans-serif}
.ad-model{fill:#4b5563;font:400 10.5px system-ui,sans-serif}.ad-qty{fill:#2563eb;font:700 11px system-ui,sans-serif}
.ad-edge{fill:none;stroke-width:1.6}.k-img{stroke:#2563eb}.k-sig{stroke:#d97706;stroke-dasharray:5 4}.k-net{stroke:#64748b}.k-pwr{stroke:#94a3b8;stroke-dasharray:2 3}
.ad-edge.hot{stroke:#dc2626;stroke-width:2.4}.ad-lbl-bg{fill:#fff;opacity:.92}.ad-lbl{fill:#374151;font:500 10px system-ui,sans-serif}.ad-lbl.hot{fill:#dc2626;font-weight:700}
.ah-img{fill:#2563eb}.ah-sig{fill:#d97706}.ah-net{fill:#64748b}.ah-pwr{fill:#94a3b8}.ah-hot{fill:#dc2626}`;

/** The diagram as an SVG string. standalone=true embeds light colours (for PNG/SVG download). */
export function diagramSvg(arch, checks, { standalone = false } = {}) {
  const { pos, width, height, heads } = layout(arch);
  const conns = arch?.connections || [];
  const traffic = checks?.traffic || {};
  const caps = { GigE: 110, "5GigE": 550, "10GigE": 1100, USB3: 380, CoaXPress: 1250, Ethernet: 110, "Wi-Fi": 30 };

  // Spread several connections on one side of a node so they don't share an endpoint.
  const ends = conns.map((e) => {
    const a = pos[e.from], b = pos[e.to];
    if (!a || !b) return null;
    const fwd = a.col < b.col || (a.col === b.col && a.y <= b.y);
    return { e, a, b, sideA: a.col === b.col ? "r" : fwd ? "r" : "l", sideB: a.col === b.col ? "r" : fwd ? "l" : "r" };
  });
  const slots = {};
  ends.forEach((d, i) => {
    if (!d) return;
    (slots[d.e.from + d.sideA] ||= []).push({ i, end: "a", y: d.b.y });
    (slots[d.e.to + d.sideB] ||= []).push({ i, end: "b", y: d.a.y });
  });
  const off = {};
  Object.values(slots).forEach((list) => {
    list.sort((p, q) => p.y - q.y);
    list.forEach((s, k) => { off[s.i + s.end] = (k + 1) * H / (list.length + 1); });
  });

  const edges = [], labels = [], boxes = [];
  const bez = (p0, p1, p2, p3, t) => (1 - t) ** 3 * p0 + 3 * (1 - t) ** 2 * t * p1 + 3 * (1 - t) * t ** 2 * p2 + t ** 3 * p3;
  ends.forEach((d, i) => {
    if (!d) return;
    const { e, a, b, sideA, sideB } = d;
    const x1 = sideA === "r" ? a.x + W : a.x, y1 = a.y + off[i + "a"];
    const x2 = sideB === "r" ? b.x + W : b.x, y2 = b.y + off[i + "b"];
    const kind = linkKind(e.link);
    const mbps = traffic[String(i)];
    const hot = mbps && caps[e.link] && mbps > caps[e.link] * 0.8;
    let path, mx, my;
    if (sideA === sideB) { // same column: loop out to the right
      const bulge = 46;
      path = `M${x1},${y1} C${x1 + bulge},${y1} ${x2 + bulge},${y2} ${x2},${y2}`;
      mx = Math.max(x1, x2) + 36 + 50;
      my = (y1 + y2) / 2;
    } else {
      const dx = Math.max(40, Math.abs(x2 - x1) / 2) * (sideA === "r" ? 1 : -1);
      path = `M${x1},${y1} C${x1 + dx},${y1} ${x2 - dx},${y2} ${x2},${y2}`;
      // Label in the gap right next to the source, where no box can sit under it.
      const gx = x1 + (sideA === "r" ? 1 : -1) * COL_GAP / 2;
      let lo = 0, hi = 1;
      for (let k = 0; k < 30; k++) {
        const t = (lo + hi) / 2;
        const x = bez(x1, x1 + dx, x2 - dx, x2, t);
        if ((sideA === "r") === (x < gx)) lo = t; else hi = t;
      }
      mx = gx;
      my = bez(y1, y1, y2, y2, (lo + hi) / 2);
    }
    const marker = hot ? "hot" : kind;
    edges.push(`<path class="ad-edge k-${kind}${hot ? " hot" : ""}" d="${path}" marker-end="url(#ah-${marker})"/>`);
    // Line 1: the link; line 2: what it carries (and how much).
    const lines = [e.link, clip([e.purpose, mbps ? `${Math.round(mbps)} MB/s` : ""].filter(Boolean).join(" · "), 22)].filter(Boolean);
    const tw = Math.max(...lines.map((l) => l.length)) * 5.4 + 8, th = lines.length * 12 + 3;
    for (let k = 0; k < 8 && boxes.some((b) => Math.abs(b.x - mx) < (b.w + tw) / 2 && Math.abs(b.y - my) < (b.h + th) / 2); k++) {
      my += (k % 2 ? -1 : 1) * (k + 1) * (th / 2 + 2); // nudge away from a label already there
    }
    boxes.push({ x: mx, y: my, w: tw, h: th });
    labels.push(`<rect class="ad-lbl-bg" x="${mx - tw / 2}" y="${my - th / 2}" width="${tw}" height="${th}" rx="3"/>` +
      lines.map((l, k) => `<text class="ad-lbl${hot ? " hot" : ""}" x="${mx}" y="${my - th / 2 + 11 + k * 12}" text-anchor="middle">${esc(l)}</text>`).join(""));
  });

  const nodes = Object.values(pos).map(({ x, y, c }) => {
    const qty = c.qty > 1 ? `<tspan class="ad-qty"> ×${c.qty}</tspan>` : "";
    return `<g><title>${esc([c.name, c.model, c.specs, c.why].filter(Boolean).join("\n"))}</title>` +
      `<rect class="ad-node t-${esc(c.type)}" x="${x}" y="${y}" width="${W}" height="${H}" rx="8"/>` +
      `<text class="ad-type" x="${x + 10}" y="${y + 15}">${esc((TYPES[c.type] || TYPES.other)[0])}${qty}</text>` +
      `<text class="ad-name" x="${x + 10}" y="${y + 33}">${esc(clip(c.name, 24))}</text>` +
      `<text class="ad-model" x="${x + 10}" y="${y + 49}">${esc(clip(c.model || c.specs || "", 30))}</text></g>`;
  });
  const arrow = (k) => `<marker id="ah-${k}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path class="ah-${k}" d="M0,0 L10,5 L0,10 z"/></marker>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" class="ad-svg" role="img" aria-label="${esc(arch?.title || "System architecture")}">` +
    (standalone ? `<style>${EXPORT_STYLE}</style><rect class="ad-bg" width="100%" height="100%"/>` : "") +
    `<defs>${["img", "sig", "net", "pwr", "hot"].map(arrow).join("")}</defs>` +
    heads.map((h) => `<text class="ad-head" x="${h.x}" y="${TOP - 10}">${esc(h.label)}</text>`).join("") +
    edges.join("") + nodes.join("") + labels.join("") + "</svg>";
}

export async function diagramPng(arch, checks) {
  const svg = diagramSvg(arch, checks, { standalone: true });
  const { width, height } = layout(arch);
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  try {
    const img = await new Promise((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error("Couldn't draw the diagram"));
      i.src = url;
    });
    const canvas = document.createElement("canvas");
    canvas.width = width * 2;
    canvas.height = height * 2;
    const ctx = canvas.getContext("2d");
    ctx.scale(2, 2);
    ctx.drawImage(img, 0, 0);
    return await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
  } finally {
    URL.revokeObjectURL(url);
  }
}

/* ---------------------------------------------------------------- view */

export function ArchitectureDiagram({ arch, checks }) {
  const svg = useMemo(() => diagramSvg(arch, checks), [arch, checks]);
  return (
    <div className="ad-diagram">
      <div className="ad-scroll" dangerouslySetInnerHTML={{ __html: svg }} />
      <div className="ad-legend">
        <span><i className="k-img" /> Images</span>
        <span><i className="k-sig" /> Signals / I/O</span>
        <span><i className="k-net" /> Network</span>
        <span><i className="k-hot" /> Over capacity</span>
      </div>
    </div>
  );
}

export function ArchChecks({ checks }) {
  if (!checks?.checks?.length) return null;
  return (
    <div className="ad-checks">
      {checks.checks.map((c, i) => (
        <div key={i} className={"ad-check " + (c.level === "warn" ? "is-warn" : "is-ok")}>
          {c.level === "warn" ? <AlertTriangle size={14} /> : <Check size={14} />} {c.text}
        </div>
      ))}
    </div>
  );
}

export function ArchitectureView({ arch, checks }) {
  const [showParts, setShowParts] = useState(false);
  if (!arch) return null;
  const list = (title, items, cls = "") => items?.length > 0 && (
    <div className="sf-field">
      <div className="sf-label">{title}</div>
      <div className="sf-value"><ul className={"sf-list " + cls}>{items.map((x, i) => <li key={i}>{x}</li>)}</ul></div>
    </div>
  );
  return (
    <div className="sf-spec">
      <div className="sf-spec-head">
        <span className="sf-app">Architecture</span>
        <span className="sf-title">{arch.title}</span>
      </div>
      <div className="sf-field"><div className="sf-label">Overview</div><div className="sf-value">{arch.overview}</div></div>
      <ArchitectureDiagram arch={arch} checks={checks} />
      <ArchChecks checks={checks} />
      {arch.data_flow?.length > 0 && (
        <div className="sf-field">
          <div className="sf-label">How it works</div>
          <div className="sf-value"><ol className="sf-list">{arch.data_flow.map((x, i) => <li key={i}>{x.replace(/^\d+[.)]\s*/, "")}</li>)}</ol></div>
        </div>
      )}
      <div className="sf-calc-wrap">
        <button type="button" className="sf-calc-toggle" onClick={() => setShowParts((s) => !s)} aria-expanded={showParts}>
          <ChevronDown size={14} style={{ transform: showParts ? "none" : "rotate(-90deg)" }} />
          Components ({(arch.components || []).length}) and connections ({(arch.connections || []).length})
        </button>
        {showParts && (
          <>
            <table className="sf-calc-table ad-table"><tbody>
              {(arch.components || []).map((c) => (
                <tr key={c.id}>
                  <td><b>{c.name}</b>{c.qty > 1 ? ` ×${c.qty}` : ""}<div className="ad-sub">{(TYPES[c.type] || TYPES.other)[0]}</div></td>
                  <td>{c.model}{c.specs ? <div className="ad-sub">{c.specs}</div> : null}</td>
                  <td className="sf-calc-formula">{c.why}</td>
                </tr>
              ))}
            </tbody></table>
            <table className="sf-calc-table ad-table"><tbody>
              {(arch.connections || []).map((e, i) => {
                const name = (id) => (arch.components || []).find((c) => c.id === id)?.name || id;
                return (
                  <tr key={i}>
                    <td>{name(e.from)} → {name(e.to)}</td>
                    <td>{e.link}</td>
                    <td className="sf-calc-formula">{e.purpose}{checks?.traffic?.[String(i)] ? ` · ~${Math.round(checks.traffic[String(i)])} MB/s` : ""}</td>
                  </tr>
                );
              })}
            </tbody></table>
          </>
        )}
      </div>
      {list("Assumptions", arch.assumptions)}
      {list("Risks", arch.risks)}
      {list("Open questions for the client", arch.open_questions, "sf-questions")}
    </div>
  );
}

export function DiagramDownloads({ arch, checks, name }) {
  const base = (name || arch?.title || "Architecture").replace(/[^\w\- ]+/g, "").trim() || "Architecture";
  return (
    <>
      <button type="button" className="btn btn-sm" onClick={async () => {
        const png = await diagramPng(arch, checks).catch(() => null);
        if (png) downloadBlob(png, base + ".png", "image/png");
      }}>
        <Download size={14} /> Diagram PNG
      </button>
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => downloadBlob(
        new Blob([diagramSvg(arch, checks, { standalone: true })], { type: "image/svg+xml" }), base + ".svg", "image/svg+xml")}>
        SVG
      </button>
    </>
  );
}

/* ---------------------------------------------------------------- export */

export function archToMarkdown(arch, checks, meta = "") {
  if (!arch) return "";
  const name = (id) => (arch.components || []).find((c) => c.id === id)?.name || id;
  const L = [`# ${arch.title}`, ""];
  if (meta) L.push(`_${meta}_`, "");
  L.push("## Overview", arch.overview || "", "");
  if (arch.data_flow?.length) L.push("## How it works", ...arch.data_flow.map((x, i) => `${i + 1}. ${x.replace(/^\d+[.)]\s*/, "")}`), "");
  L.push("## Components", "| Component | Type | Qty | Model / specs | Why |", "|---|---|---|---|---|");
  (arch.components || []).forEach((c) => L.push(`| ${c.name} | ${(TYPES[c.type] || TYPES.other)[0]} | ${c.qty || 1} | ${[c.model, c.specs].filter(Boolean).join(" — ")} | ${c.why || ""} |`));
  L.push("", "## Connections", "| From | To | Link | Purpose |", "|---|---|---|---|");
  (arch.connections || []).forEach((e, i) => L.push(`| ${name(e.from)} | ${name(e.to)} | ${e.link} | ${e.purpose || ""}${checks?.traffic?.[String(i)] ? ` (~${Math.round(checks.traffic[String(i)])} MB/s)` : ""} |`));
  L.push("");
  if (checks?.checks?.length) L.push("## Checks", ...checks.checks.map((c) => `- ${c.level === "warn" ? "⚠ " : "✓ "}${c.text}`), "");
  if (arch.assumptions?.length) L.push("## Assumptions", ...arch.assumptions.map((a) => `- ${a}`), "");
  if (arch.risks?.length) L.push("## Risks", ...arch.risks.map((a) => `- ${a}`), "");
  if (arch.open_questions?.length) L.push("## Open questions", ...arch.open_questions.map((a) => `- ${a}`), "");
  if (checks?.mermaid) L.push("## Diagram (Mermaid)", "Download the diagram picture (PNG) from CoreDesk. The same diagram as Mermaid text, for any Mermaid editor:", "", "```", checks.mermaid, "```", "");
  return L.join("\n");
}
