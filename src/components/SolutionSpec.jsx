import { useEffect, useMemo, useState } from "react";
import { listSolutionSections, markdownToWordBlob } from "../lib/agentApi";
import { downloadBlob } from "../lib/helpers";
import { AlertTriangle, ChevronDown, DocumentArrowDown, Sparkle } from "../lib/icons";
import { ArchitectureView, DiagramDownloads, archToMarkdown } from "./ArchitectureView";

// The Solution file: Problem spec now; Architecture, BOM and Quotes in later stages.
// Shared by the Assistant's "Lock spec" card and the client's Solution tab.

const fmtNum = (v) => (v === null || v === undefined || v === "" ? "" : String(v));
const size = (p) => [p.length_mm, p.width_mm, p.height_mm].filter(Boolean).join(" × ");

/* ---------------------------------------------------------------- calculator table */

export function CalcTable({ calc }) {
  if (!calc) return null;
  const groups = [];
  (calc.rows || []).forEach((r) => {
    let g = groups.find((x) => x.name === r.group);
    if (!g) groups.push((g = { name: r.group, rows: [] }));
    g.rows.push(r);
  });
  return (
    <div className="sf-calc">
      {calc.warnings?.length > 0 && (
        <div className="sf-warn">
          {calc.warnings.map((w, i) => <div key={i}><AlertTriangle size={14} /> {w}</div>)}
        </div>
      )}
      {groups.length > 0 && (
        <table className="sf-calc-table">
          <tbody>
            {groups.map((g) => [
              <tr key={g.name} className="sf-calc-group"><th colSpan={3}>{g.name}</th></tr>,
              ...g.rows.map((r, i) => (
                <tr key={g.name + i}>
                  <td className="sf-calc-label">{r.label}</td>
                  <td className="sf-calc-value">{fmtNum(r.value)}{r.unit ? <span className="sf-unit"> {r.unit}</span> : null}</td>
                  <td className="sf-calc-formula">{r.formula}</td>
                </tr>
              )),
            ])}
          </tbody>
        </table>
      )}
      {(calc.assumptions?.length > 0 || calc.missing?.length > 0) && (
        <div className="sf-notes">
          {calc.assumptions?.length > 0 && <div><b>Assumed:</b> {calc.assumptions.join(" ")}</div>}
          {calc.missing?.length > 0 && <div><b>Still needed for the rest:</b> {calc.missing.join(", ")}.</div>}
        </div>
      )}
      <div className="sf-calc-foot">Calculated in code (thin-lens approximations), not by the AI. Confirm with the vendor's lens calculator before ordering.</div>
    </div>
  );
}

/* ---------------------------------------------------------------- spec view */

function Field({ label, children }) {
  if (children === null || children === undefined || children === "" || (Array.isArray(children) && !children.length)) return null;
  return (
    <div className="sf-field">
      <div className="sf-label">{label}</div>
      <div className="sf-value">{children}</div>
    </div>
  );
}

export function SpecView({ spec, calc, calcOpen = false }) {
  const [showCalc, setShowCalc] = useState(calcOpen);
  if (!spec) return null;
  const line = spec.line || {};
  const lineBits = [
    line.motion && line.motion !== "unknown" ? `Part is ${line.motion}` : "",
    line.speed_mm_s ? `${line.speed_mm_s} mm/s` : "",
    line.parts_per_minute ? `${line.parts_per_minute} parts/min` : "",
    line.station || "",
  ].filter(Boolean);

  return (
    <div className="sf-spec">
      <div className="sf-spec-head">
        <span className="sf-app">{spec.application}</span>
        <span className="sf-title">{spec.title}</span>
      </div>
      <Field label="Problem">{spec.problem_statement}</Field>
      <Field label="Business impact">{spec.business_impact}</Field>
      {spec.parts?.length > 0 && (
        <Field label="Parts">
          <table className="sf-table"><tbody>
            {spec.parts.map((p, i) => (
              <tr key={i}>
                <td><b>{p.name}</b>{p.variants ? ` · ${p.variants} variants` : ""}</td>
                <td>{size(p) ? `${size(p)} mm` : <span className="sf-tbd">size TBD</span>}</td>
                <td>{[p.material, p.surface].filter(Boolean).join(", ")}</td>
              </tr>
            ))}
          </tbody></table>
        </Field>
      )}
      {spec.defects?.length > 0 && (
        <Field label="Defects to catch">
          <table className="sf-table"><tbody>
            {spec.defects.map((d, i) => (
              <tr key={i}>
                <td><b>{d.name}</b></td>
                <td>{d.min_size_mm ? `≥ ${d.min_size_mm} mm` : <span className="sf-tbd">size TBD</span>}</td>
                <td>{d.notes}</td>
              </tr>
            ))}
          </tbody></table>
        </Field>
      )}
      <Field label="Line">{lineBits.join(" · ")}</Field>
      <Field label="Environment">{spec.environment}</Field>
      <Field label="Integration">{spec.integration}</Field>
      {spec.success_criteria?.length > 0 && (
        <Field label="Success criteria">
          <ul className="sf-list">{spec.success_criteria.map((c, i) => <li key={i}><b>{c.metric}:</b> {c.target}</li>)}</ul>
        </Field>
      )}
      <Field label="Constraints">{spec.constraints}</Field>
      {spec.assumptions?.length > 0 && (
        <Field label="Assumptions"><ul className="sf-list">{spec.assumptions.map((a, i) => <li key={i}>{a}</li>)}</ul></Field>
      )}
      {spec.open_questions?.length > 0 && (
        <Field label="Open questions for the client">
          <ul className="sf-list sf-questions">{spec.open_questions.map((q, i) => <li key={i}>{q}</li>)}</ul>
        </Field>
      )}
      {calc?.rows?.length > 0 && (
        <div className="sf-calc-wrap">
          <button type="button" className="sf-calc-toggle" onClick={() => setShowCalc((s) => !s)} aria-expanded={showCalc}>
            <ChevronDown size={14} style={{ transform: showCalc ? "none" : "rotate(-90deg)" }} />
            Vision calculations
            {calc.summary?.camera && <span className="sf-calc-hint">{calc.summary.camera}{calc.summary.lens_mm ? ` · ${calc.summary.lens_mm} mm lens` : ""}{calc.summary.max_exposure_us ? ` · ≤ ${calc.summary.max_exposure_us} µs` : ""}</span>}
            {calc.warnings?.length > 0 && <span className="sf-calc-warncount"><AlertTriangle size={12} /> {calc.warnings.length}</span>}
          </button>
          {showCalc && <CalcTable calc={calc} />}
        </div>
      )}
    </div>
  );
}

/* ---------------------------------------------------------------- export */

export function specToMarkdown(spec, calc, meta = "") {
  if (!spec) return "";
  const L = [`# ${spec.title}`, ""];
  if (meta) L.push(`_${meta}_`, "");
  L.push(`**Application:** ${spec.application}`, "", "## Problem", spec.problem_statement || "", "");
  if (spec.business_impact) L.push("## Business impact", spec.business_impact, "");
  if (spec.parts?.length) {
    L.push("## Parts", "| Part | Size (mm) | Material / surface |", "|---|---|---|");
    spec.parts.forEach((p) => L.push(`| ${p.name}${p.variants ? ` (${p.variants} variants)` : ""} | ${size(p) || "TBD"} | ${[p.material, p.surface].filter(Boolean).join(", ")} |`));
    L.push("");
  }
  if (spec.defects?.length) {
    L.push("## Defects to catch", "| Defect | Smallest size | Notes |", "|---|---|---|");
    spec.defects.forEach((d) => L.push(`| ${d.name} | ${d.min_size_mm ? d.min_size_mm + " mm" : "TBD"} | ${d.notes || ""} |`));
    L.push("");
  }
  const line = spec.line || {};
  const lineBits = [line.motion && line.motion !== "unknown" ? `Part is ${line.motion}` : "", line.speed_mm_s ? `${line.speed_mm_s} mm/s` : "",
    line.parts_per_minute ? `${line.parts_per_minute} parts/min` : "", line.station || ""].filter(Boolean);
  if (lineBits.length) L.push("## Line", lineBits.join(" · "), "");
  [["Environment", spec.environment], ["Integration", spec.integration], ["Constraints", spec.constraints]]
    .forEach(([h, v]) => v && L.push(`## ${h}`, v, ""));
  if (spec.success_criteria?.length) L.push("## Success criteria", ...spec.success_criteria.map((c) => `- **${c.metric}:** ${c.target}`), "");
  if (spec.assumptions?.length) L.push("## Assumptions", ...spec.assumptions.map((a) => `- ${a}`), "");
  if (spec.open_questions?.length) L.push("## Open questions", ...spec.open_questions.map((q) => `- ${q}`), "");
  if (calc?.rows?.length) {
    L.push("## Vision calculations", "| Item | Value | How |", "|---|---|---|");
    calc.rows.forEach((r) => L.push(`| ${r.label} | ${fmtNum(r.value)}${r.unit ? " " + r.unit : ""} | ${r.formula || ""} |`));
    L.push("");
    if (calc.warnings?.length) L.push("**Warnings**", ...calc.warnings.map((w) => `- ${w}`), "");
  }
  return L.join("\n");
}

/* ---------------------------------------------------------------- client tab */

const SECTIONS = [
  { key: "problem", label: "Problem spec" },
  { key: "architecture", label: "Architecture" },
  { key: "bom", label: "BOM", later: true },
  { key: "quotes", label: "Quotes", later: true },
];

export default function SolutionPanel({ clientId, clientName, onAskAssistant }) {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState(null);
  const [tab, setTab] = useState("problem");
  const [version, setVersion] = useState(null);

  useEffect(() => {
    let live = true;
    setRows(null);
    setError(null);
    setVersion(null);
    listSolutionSections(clientId).then((r) => live && setRows(r)).catch((e) => live && setError(e));
    return () => { live = false; };
  }, [clientId]);

  const bySection = useMemo(() => {
    const out = {};
    (rows || []).forEach((r) => { (out[r.section] ||= []).push(r); });
    return out;
  }, [rows]);
  const list = bySection[tab] || [];
  const shown = list.find((r) => r.version === version) || list[0];

  if (error) {
    return (
      <div className="sf-empty">
        {error.code === "no_table"
          ? <>The Solution file isn't set up yet. In Supabase, open <b>SQL Editor</b>, paste in <code>supabase-solution.sql</code> and click <b>Run</b>.</>
          : <>Couldn't load the Solution file: {error.message}</>}
      </div>
    );
  }
  if (!rows) return <div className="sf-empty">Loading…</div>;

  const who = clientName || "this client";
  const isArch = tab === "architecture";
  const label = isArch ? "Architecture" : "Problem spec";
  const meta = shown ? `Version ${shown.version} · locked by ${shown.created_by_email || "—"} on ${new Date(shown.created_at).toLocaleDateString()}` : "";
  const title = shown?.data?.title || label;
  const fileBase = title.replace(/[^\w\- ]+/g, "").trim() || label;

  return (
    <div className="sf-panel">
      <div className="sf-steps" role="tablist">
        {SECTIONS.map((s) => {
          const latest = (bySection[s.key] || [])[0];
          return (
            <button key={s.key} type="button" role="tab" aria-selected={tab === s.key} disabled={s.later}
              className={"sf-step" + (latest ? " is-done" : "") + (s.later ? " is-later" : "") + (tab === s.key ? " is-active" : "")}
              onClick={() => { setTab(s.key); setVersion(null); }}>
              {s.label}{s.later ? " · coming" : latest ? ` · v${latest.version}` : ""}
            </button>
          );
        })}
      </div>

      {!shown ? (
        <div className="sf-empty">
          <div>No {label} locked yet.</div>
          <div className="sf-empty-sub">{isArch
            ? "The Assistant designs the system from the locked Problem spec — cameras, lighting, triggers, the AI computer and the OK/NG path — checks the bandwidth, and draws the diagram for you to lock."
            : "The Assistant drafts it from everything in CoreDesk, works out the camera and lens numbers, and you lock it."}</div>
          {isArch && !(bySection.problem || []).length && <div className="sf-empty-sub">Tip: lock the Problem spec first, so the design is checked against it.</div>}
          {onAskAssistant && (
            <button type="button" className="btn btn-primary btn-sm" onClick={() => onAskAssistant(isArch
              ? `Design the system architecture for ${who}`
              : `Write the problem spec for ${who}`)}>
              <Sparkle size={14} /> Ask the Assistant to {isArch ? "design it" : "draft it"}
            </button>
          )}
        </div>
      ) : (
        <>
          <div className="sf-bar">
            <span className="sf-meta">{meta}</span>
            {list.length > 1 && (
              <select className="input sf-version" value={shown.version} onChange={(e) => setVersion(Number(e.target.value))} aria-label="Version">
                {list.map((r) => <option key={r.id} value={r.version}>v{r.version} · {new Date(r.created_at).toLocaleDateString()}</option>)}
              </select>
            )}
            <button type="button" className="btn btn-sm" onClick={() => downloadBlob(
              markdownToWordBlob(title, isArch ? archToMarkdown(shown.data, shown.calc, meta) : specToMarkdown(shown.data, shown.calc, meta)),
              `${fileBase} v${shown.version}.doc`, "application/msword",
            )}>
              <DocumentArrowDown size={14} /> Download Word
            </button>
            {isArch && <DiagramDownloads arch={shown.data} checks={shown.calc} name={`${fileBase} v${shown.version}`} />}
            {onAskAssistant && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => onAskAssistant(`Update the ${label.toLowerCase()} for ${who}: `)}>
                <Sparkle size={14} /> Update with Assistant
              </button>
            )}
          </div>
          {shown.note && <div className="sf-note">{shown.note}</div>}
          {isArch ? <ArchitectureView arch={shown.data} checks={shown.calc} /> : <SpecView spec={shown.data} calc={shown.calc} />}
        </>
      )}
    </div>
  );
}
