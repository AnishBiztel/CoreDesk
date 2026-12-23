import { useState } from "react";
import "../styles.css";
import "../motion.css";
import "./MotionDemo.css";
import { ThemeProvider } from "../lib/ThemeContext";
import { FontProvider } from "../lib/FontContext";
import { ToastProvider, useToast } from "./Toast";
import { ConfirmProvider, useConfirm } from "./ConfirmDialog";
import TooltipLayer from "./TooltipLayer";
import ThemeToggle from "./ThemeToggle";
import OverflowMenu from "./OverflowMenu";
import StageTrack from "./StageTrack";
import ClientDrawer from "./ClientDrawer";
import Collapse, { Chevron } from "./Collapse";
import DebouncedField from "./DebouncedField";
import { SkeletonLine, SkeletonBlock } from "./Skeleton";
import { ChevronRight, Check, Pencil, Trash2, Plus, X } from "../lib/icons";
import { STAGES } from "../lib/constants";
import { useTabIndicator, useListMotion, rowMotionClass, setReducedMotion, prefersReducedMotion, DELAY } from "../lib/motion";

// Dev-only gallery of every animation in the motion system, side by side.
// Open with ?motion on any non-production URL (or /motion when running locally).

const NAMES = ["Ather Energy", "Stellantis", "Tata Motors", "Bosch", "Ola Electric", "Mahindra", "TVS Motor", "Hero MotoCorp"];
let rowId = 3;

function Card({ title, note, children }) {
  return (
    <section className="card md-card">
      <div className="md-card-head">
        <div className="section-title" style={{ margin: 0 }}>{title}</div>
        {note && <div className="md-note">{note}</div>}
      </div>
      {children}
    </section>
  );
}

function Demo() {
  const toast = useToast();
  const confirm = useConfirm();
  const [reduced, setReduced] = useState(prefersReducedMotion());
  const [loading, setLoading] = useState(false);
  const [showError, setShowError] = useState(false);
  const [tab, setTab] = useState("overview");
  const tabsRef = useTabIndicator();
  const [stage, setStage] = useState(0);
  const [drawer, setDrawer] = useState(false);
  const [openRow, setOpenRow] = useState("a");
  const [rows, setRows] = useState([
    { id: 1, name: "Ather Energy", stage: "POC", v: 1 },
    { id: 2, name: "Stellantis", stage: "Proposal", v: 1 },
    { id: 3, name: "Bosch", stage: "Requirements", v: 1 },
  ]);
  const rowMotion = useListMotion(rows, { getVersion: (r) => r.v });
  const [load, setLoad] = useState(null); // null | "fast" | "slow"
  const [steps, setSteps] = useState(["Read the client record"]);
  const [msgs, setMsgs] = useState([{ id: 1, text: "Summarise where Ather is." }]);
  const [pct, setPct] = useState(40);

  function toggleReduced() {
    const next = !reduced;
    setReduced(next);
    setReducedMotion(next);
  }

  function startLoad(kind) {
    setLoad(kind);
    setTimeout(() => setLoad(null), kind === "fast" ? DELAY.loading - 100 : 2000);
  }

  return (
    <div className="md-page">
      <header className="md-head">
        <div>
          <h1 className="md-title">Motion system</h1>
          <div className="md-note">Every animation in CoreDesk Layout2, side by side. Hover, click and toggle to see each one.</div>
        </div>
        <div className="md-head-actions">
          <label className="md-switch">
            <input type="checkbox" checked={reduced} onChange={toggleReduced} /> Reduced motion
          </label>
          <ThemeToggle />
        </div>
      </header>

      <div className="md-grid">
        <Card title="Buttons" note="Hover: colour only. Press: darker. Loading: spinner, same width.">
          <div className="md-row">
            <button className="btn">Default</button>
            <button className="btn btn-primary">Primary</button>
            <button className="btn btn-ghost">Ghost</button>
            <button
              className={"btn btn-primary" + (loading ? " is-loading" : "")}
              onClick={() => {
                setLoading(true);
                setTimeout(() => setLoading(false), 1500);
              }}
            >
              <Check size={14} /> Save changes
            </button>
          </div>
        </Card>

        <Card title="Inputs" note="Focus ring fades in. Errors drop 4px. Saved fields flash green.">
          <label className="field-label">Client name</label>
          <input className="input" placeholder="Click to focus" />
          {showError && <div className="field-error md-error">Client name is required.</div>}
          <div className="md-row" style={{ marginTop: 10 }}>
            <button className="btn btn-sm" onClick={() => setShowError((v) => !v)}>{showError ? "Hide error" : "Show error"}</button>
          </div>
          <label className="field-label" style={{ marginTop: 12 }}>Inline edit (type, then pause)</label>
          <DebouncedField value="Ather Energy" onCommit={() => {}} />
        </Card>

        <Card title="Dropdown and tooltip" note="Menu drops 4px in, fades out faster. Tooltips wait 300ms.">
          <div className="md-row">
            <OverflowMenu
              items={[
                { label: "Duplicate", onClick: () => toast.success("Duplicated") },
                { label: "Export", onClick: () => toast.info("Exported") },
                { label: "Delete", danger: true, onClick: () => toast.error("Deleted", "Errors stay until you close them.") },
              ]}
            />
            <button className="btn btn-sm" title="Saves the record and notifies the owner">Hover me</button>
            <button className="icon-btn" title="Edit"><Pencil size={15} /></button>
            <button className="icon-btn" title="Delete"><Trash2 size={15} /></button>
          </div>
        </Card>

        <Card title="Tabs" note="The 3px bar slides; content cross-fades.">
          <div className="dp-tabs tab-track" ref={tabsRef}>
            {["overview", "specs", "solution", "files"].map((t) => (
              <button key={t} className={"dp-tab" + (tab === t ? " active" : "")} onClick={() => setTab(t)}>
                {t[0].toUpperCase() + t.slice(1)}
              </button>
            ))}
          </div>
          <div key={tab} className="anim-fade md-tab-body">Content for <b>{tab}</b>.</div>
        </Card>

        <Card title="Stage path" note="Completed stage fills green left to right, check fades in, next stage turns blue.">
          <StageTrack stages={STAGES} currentIndex={stage} churned={false} onSelect={(s) => setStage(STAGES.indexOf(s))} />
          <div className="md-row" style={{ marginTop: 12 }}>
            <button className="btn btn-sm btn-primary" disabled={stage >= STAGES.length - 1} onClick={() => setStage((s) => s + 1)}>Complete stage</button>
            <button className="btn btn-sm" onClick={() => setStage(0)}>Reset</button>
          </div>
        </Card>

        <Card title="Modal and side panel" note="Modal rises 16px over 400ms; panel slides from the right. Both leave in 200ms.">
          <div className="md-row">
            <button className="btn" onClick={() => confirm("This removes the client and its files.", { title: "Delete client?" }).then((ok) => ok && toast.success("Client deleted"))}>
              Open modal
            </button>
            <button className="btn" onClick={() => setDrawer(true)}>Open side panel</button>
          </div>
        </Card>

        <Card title="Toasts" note="Slide down at the top right. Success leaves after ~4.8s; hover pauses it. Errors stay.">
          <div className="md-row">
            <button className="btn btn-sm" onClick={() => toast.success("Client saved", "Ather Energy moved to POC")}>Success</button>
            <button className="btn btn-sm" onClick={() => toast.info("Sync finished")}>Info</button>
            <button className="btn btn-sm" onClick={() => toast.error("Couldn't save", "Check your connection and try again.")}>Error</button>
          </div>
        </Card>

        <Card title="Accordion" note="Chevron turns 90°; content opens with grid rows 0fr → 1fr.">
          {[
            { id: "a", title: "Problem statement", body: "Detect missing screws on the battery casing before it leaves the line." },
            { id: "b", title: "Technical constraints", body: "Line speed 12 parts a minute; existing PLC is Siemens S7-1200." },
          ].map((it) => (
            <div className="spec-card" key={it.id}>
              <div className="spec-card-head" onClick={() => setOpenRow(openRow === it.id ? null : it.id)}>
                <div className="spec-card-title">
                  <Chevron open={openRow === it.id} icon={ChevronRight} />
                  <span>{it.title}</span>
                </div>
              </div>
              <Collapse open={openRow === it.id}>
                <div className="spec-body">{it.body}</div>
              </Collapse>
            </div>
          ))}
        </Card>

        <Card title="Table rows" note="New and edited rows flash a pale tint; deleted rows fade out; live updates slide in from the top.">
          <div className="md-row" style={{ marginBottom: 10 }}>
            <button className="btn btn-sm" onClick={() => setRows((r) => [...r, { id: ++rowId, name: NAMES[rowId % NAMES.length], stage: "Requirements", v: 1 }])}>
              <Plus size={13} /> Add row
            </button>
            <button className="btn btn-sm" disabled={!rows.length} onClick={() => setRows((r) => r.map((x, i) => (i === 0 ? { ...x, stage: x.stage === "POC" ? "Contract" : "POC", v: x.v + 1 } : x)))}>
              Edit first
            </button>
            <button className="btn btn-sm" disabled={!rows.length} onClick={() => setRows((r) => r.slice(0, -1))}>Delete last</button>
            <button className="btn btn-sm" onClick={() => setRows((r) => [{ id: ++rowId, name: NAMES[rowId % NAMES.length] + " (teammate)", stage: "Proposal", v: 1 }, ...r])}>
              Live update
            </button>
          </div>
          <table className="data-table">
            <thead>
              <tr><th>Client</th><th>Stage</th></tr>
            </thead>
            <tbody>
              {rowMotion.map(({ item, key, motion }) => (
                <tr key={key} className={rowMotionClass(motion).trim() || undefined}>
                  <td style={{ fontWeight: 600 }}>{item.name}</td>
                  <td><span className="stage-pill" data-stage={item.stage}>{item.stage}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>

        <Card title="Loading" note="Skeletons shimmer in the content's shape. Loads under 300ms show nothing.">
          <div className="md-row" style={{ marginBottom: 12 }}>
            <button className="btn btn-sm" onClick={() => startLoad("fast")}>Fast load (200ms)</button>
            <button className="btn btn-sm" onClick={() => startLoad("slow")}>Slow load (2s)</button>
          </div>
          <div className="md-load-box">
            {load ? (
              <>
                <SkeletonLine width="55%" height={14} />
                <SkeletonBlock height={44} />
                <SkeletonLine width="80%" />
              </>
            ) : (
              <div className="md-note">Loaded content appears here.</div>
            )}
          </div>
          <div className="gtd-progress-bar" style={{ marginTop: 14 }}>
            <div className="gtd-progress-fill" style={{ transform: `scaleX(${pct / 100})` }} />
          </div>
          <div className="md-row" style={{ marginTop: 8 }}>
            <button className="btn btn-sm" onClick={() => setPct((p) => (p >= 100 ? 10 : p + 30))}>Advance progress</button>
          </div>
        </Card>

        <Card title="Assistant chat" note="Messages rise 8px; steps slide in one by one; three-dot pulse.">
          <div className="md-chat">
            {msgs.map((m) => (
              <div key={m.id} className="as-msg as-user"><div className="as-bubble">{m.text}</div></div>
            ))}
            <div className="as-msg as-bot">
              <div className="as-answer">
                <div className="as-steps">
                  {steps.map((s, i) => <span key={i} className="as-step"><Check size={12} /> {s}</span>)}
                </div>
                <div className="as-thinking"><span /><span /><span /> Thinking…</div>
              </div>
            </div>
          </div>
          <div className="md-row" style={{ marginTop: 10 }}>
            <button className="btn btn-sm" onClick={() => setSteps((s) => [...s, ["Searched the knowledge library", "Found 3 past emails", "Checked the stage history"][s.length % 3]])}>Add step</button>
            <button className="btn btn-sm" onClick={() => setMsgs((m) => [...m, { id: m.length + 1, text: "And what's the next action?" }])}>Add message</button>
            <button className="btn btn-sm btn-ghost" onClick={() => { setSteps([]); setMsgs([]); }}>Clear</button>
          </div>
        </Card>
      </div>

      <ClientDrawer open={drawer} onClose={() => setDrawer(false)}>
        <div className="md-drawer">
          <div className="md-drawer-head">
            <b>Ather Energy</b>
            <button className="icon-btn" aria-label="Close" onClick={() => setDrawer(false)}><X size={16} /></button>
          </div>
          <p className="md-note">A client record opened from a list slides in from the right over 400ms and leaves in 200ms. Press Esc or click outside to close.</p>
        </div>
      </ClientDrawer>
    </div>
  );
}

export default function MotionDemo() {
  return (
    <ThemeProvider>
      <FontProvider>
        <ToastProvider>
          <ConfirmProvider>
            <Demo />
            <TooltipLayer />
          </ConfirmProvider>
        </ToastProvider>
      </FontProvider>
    </ThemeProvider>
  );
}
