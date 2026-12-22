import { useEffect, useMemo, useState } from "react";
import { Check, Pencil, Plus, RotateCcw, Sparkle, Trash2, X } from "../lib/icons";
import { loadLearning, addLesson, updateLesson, suggestLessons, deleteLearningRow } from "../lib/agentApi";
import { useToast } from "./Toast";
import { useConfirm } from "./ConfirmDialog";

// Settings → Agent memory. The AI model never retrains; instead CoreDesk remembers what the team
// approved and corrected. Lessons (short rules) go into the Assistant's instructions on every task;
// approved work is looked up as examples before it drafts. Admins approve, edit and retire lessons.

const STAGES = ["General", "Requirements", "Approach", "Proposal", "POC", "Quote", "Vendors", "Emails"];
const KIND_LABEL = { problem: "Problem spec", architecture: "Architecture", document: "Document", email: "Email" };
const SOURCE_LABEL = { chat: "from chat", edits: "from edits", feedback: "from feedback", manual: "added by hand" };
const DAY = 864e5;
const pct = (x) => `${Math.round(x * 100)}%`;
const day = (iso) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short" }) : "");
const who = (email) => (email || "").split("@")[0];

function avgChange(rows, fromDays, toDays) {
  const now = Date.now();
  const xs = rows.filter((r) => {
    const age = now - new Date(r.created_at).getTime();
    return age >= toDays * DAY && age < fromDays * DAY && r.change_ratio != null;
  }).map((r) => r.change_ratio);
  return xs.length ? { avg: xs.reduce((a, b) => a + b, 0) / xs.length, n: xs.length } : null;
}

export default function AgentMemory({ isAdmin }) {
  const toast = useToast();
  const confirmDialog = useConfirm();
  const [mem, setMem] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState("");
  const [draft, setDraft] = useState({ text: "", stage: "General" });
  const [editing, setEditing] = useState(null); // { id, text, stage }
  const [stageFilter, setStageFilter] = useState("All");
  const [show, setShow] = useState({ retired: false, examples: false, feedback: false });

  const load = () => loadLearning().then((m) => { setMem(m); setError(null); }).catch((e) => { setError(e); setMem(null); });
  useEffect(() => { load(); }, []);

  const lessons = mem?.lessons || [];
  const waiting = lessons.filter((l) => l.status === "proposed");
  const active = lessons.filter((l) => l.status === "active");
  const retired = lessons.filter((l) => l.status === "retired");
  const shown = active.filter((l) => stageFilter === "All" || l.stage === stageFilter);
  const fb = mem?.feedback || [];
  const thirty = fb.filter((f) => Date.now() - new Date(f.created_at).getTime() < 30 * DAY);
  const up = thirty.filter((f) => f.rating > 0).length;
  const down = thirty.filter((f) => f.rating < 0).length;
  const toReview = (mem?.corrections || []).filter((c) => !c.reviewed).length
    + fb.filter((f) => f.rating < 0 && !f.reviewed && (f.comment || "").trim()).length;
  const edits = useMemo(() => ({ now: avgChange(mem?.corrections || [], 30, 0), before: avgChange(mem?.corrections || [], 60, 30) }), [mem]);

  async function run(label, fn, done) {
    setBusy(label);
    try {
      const r = await fn();
      if (done) done(r);
      await load();
    } catch (e) {
      toast.error("That didn't work", e.message);
    } finally {
      setBusy("");
    }
  }

  const add = () => run("add", () => addLesson({ text: draft.text, stage: draft.stage, source: "manual" }), (r) => {
    setDraft({ text: "", stage: draft.stage });
    toast.success?.(r.duplicate ? "Already remembered" : r.status === "active" ? "Lesson saved" : "Sent for approval",
      r.duplicate ? r.message : r.status === "active" ? "The Assistant follows it from its next answer." : "An admin approves it here.");
  });
  const approve = (l) => run(l.id, () => updateLesson(l.id, { status: "active", ...(editing?.id === l.id ? { text: editing.text, stage: editing.stage } : {}) }),
    () => setEditing(null));
  const saveEdit = () => run(editing.id, () => updateLesson(editing.id, { text: editing.text, stage: editing.stage }), () => setEditing(null));
  const setStatus = (l, status) => run(l.id, () => updateLesson(l.id, { status }));
  const remove = async (table, row, what) => {
    if (!(await confirmDialog(`Delete this ${what}? The Assistant will stop using it.`))) return;
    run(row.id, () => deleteLearningRow(table, row.id));
  };
  const review = () => run("suggest", () => suggestLessons(), (r) => toast.success?.(r.suggested ? `${r.suggested} lesson${r.suggested === 1 ? "" : "s"} suggested` : "Nothing new", r.message));

  function lessonRow(l, pending = false) {
    const isEditing = editing?.id === l.id;
    return (
      <div className={"am-lesson" + (pending ? " is-pending" : "")} key={l.id}>
        {isEditing ? (
          <div className="am-edit">
            <textarea className="input" rows={2} value={editing.text} onChange={(e) => setEditing({ ...editing, text: e.target.value })} aria-label="Lesson" />
            <select className="input" value={editing.stage} onChange={(e) => setEditing({ ...editing, stage: e.target.value })} aria-label="Applies to">
              {STAGES.map((s) => <option key={s}>{s}</option>)}
            </select>
          </div>
        ) : (
          <div className="am-text">
            <span className="am-stage">{l.stage}</span> {l.text}
            <div className="am-meta">
              {SOURCE_LABEL[l.source] || l.source} · {who(l.created_by_email)} · {day(l.created_at)}
              {!pending && ` · used ${l.uses || 0}×`}
              {l.why && <span title={l.why}> · why: {l.why.length > 90 ? l.why.slice(0, 90) + "…" : l.why}</span>}
            </div>
          </div>
        )}
        {isAdmin && (
          <div className="am-actions">
            {pending && <button type="button" className="btn btn-sm btn-primary" disabled={!!busy} onClick={() => approve(l)}><Check size={13} /> Approve</button>}
            {isEditing ? <>
              {!pending && <button type="button" className="btn btn-sm btn-primary" disabled={!!busy} onClick={saveEdit}>Save</button>}
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => setEditing(null)}>Cancel</button>
            </> : (
              <button type="button" className="icon-btn" aria-label="Edit" title="Edit" onClick={() => setEditing({ id: l.id, text: l.text, stage: l.stage })}><Pencil size={14} /></button>
            )}
            {!pending && !isEditing && <button type="button" className="icon-btn" aria-label="Retire" title="Retire (stop using, keep for the record)" onClick={() => setStatus(l, "retired")}><X size={14} /></button>}
            <button type="button" className="icon-btn danger" aria-label={pending ? "Reject" : "Delete"} title={pending ? "Reject" : "Delete"} onClick={() => remove("agent_lessons", l, "lesson")}><Trash2 size={14} /></button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="card settings-card am-card">
      <div className="settings-section-title"><Sparkle size={14} style={{ verticalAlign: -2, marginRight: 6 }} />Agent memory</div>
      <div className="settings-section-sub">
        How the Assistant gets better with use. When you lock a spec or architecture, save a document or open an email it drafted,
        that work is kept as an example to copy next time, and any edits you made first are noted. Lessons are short rules learned from
        your corrections; the Assistant follows the active ones in every task.
      </div>

      {error?.code === "no_table" ? (
        <div className="alert alert-error">
          The learning memory isn't set up yet. In Supabase, open <b>SQL Editor</b>, paste in <span className="mono">supabase-learning.sql</span> and click <b>Run</b>.
        </div>
      ) : error ? (
        <div className="alert alert-error">Couldn't load the memory: {error.message}</div>
      ) : null}
      {!mem && !error && <div className="no-items">Loading…</div>}

      {mem && <>
        <div className="am-stats">
          <div><b>{active.length}</b><span>active lessons</span></div>
          <div><b>{waiting.length}</b><span>waiting for approval</span></div>
          <div><b>{mem.examples.length}</b><span>approved examples</span></div>
          <div><b>👍 {up} · 👎 {down}</b><span>feedback, 30 days</span></div>
          <div title="How much of the Assistant's drafts people changed before approving. Lower is better.">
            <b>{edits.now ? pct(edits.now.avg) : "—"}</b>
            <span>
              edited before approval{edits.now ? ` (${edits.now.n})` : ""}
              {edits.now && edits.before && <> · {edits.now.avg <= edits.before.avg ? "down" : "up"} from {pct(edits.before.avg)}</>}
            </span>
          </div>
        </div>

        {isAdmin && (
          <div className="am-review">
            <span>{toReview ? `${toReview} recent edit${toReview === 1 ? "" : "s"} and 👎 comment${toReview === 1 ? "" : "s"} not reviewed yet.` : "No new edits or 👎 comments to learn from."}</span>
            <button type="button" className="btn btn-sm" disabled={!toReview || !!busy} onClick={review}>
              <Sparkle size={13} /> {busy === "suggest" ? "Reading…" : "Suggest lessons from them"}
            </button>
          </div>
        )}

        <div className="am-add">
          <textarea className="input" rows={2} value={draft.text} placeholder='Teach a rule, e.g. "Torque and air-test results come from the tool or PLC — never promise vision for them."'
            onChange={(e) => setDraft({ ...draft, text: e.target.value })} aria-label="New lesson" />
          <select className="input" value={draft.stage} onChange={(e) => setDraft({ ...draft, stage: e.target.value })} aria-label="Applies to">
            {STAGES.map((s) => <option key={s}>{s}</option>)}
          </select>
          <button type="button" className="btn btn-sm btn-primary" disabled={draft.text.trim().length < 5 || !!busy} onClick={add}>
            <Plus size={13} /> {isAdmin ? "Add lesson" : "Suggest"}
          </button>
        </div>

        {waiting.length > 0 && <>
          <div className="am-head">Waiting for approval{!isAdmin && " (an admin approves these)"}</div>
          {waiting.map((l) => lessonRow(l, true))}
        </>}

        <div className="am-head">
          Active lessons
          <select className="input am-filter" value={stageFilter} onChange={(e) => setStageFilter(e.target.value)} aria-label="Filter by stage">
            <option>All</option>
            {STAGES.map((s) => <option key={s}>{s}</option>)}
          </select>
        </div>
        {shown.length === 0 && <div className="no-items">{active.length ? "None for this stage." : "No lessons yet. Correct the Assistant in chat and it offers to save one, or add one above."}</div>}
        {shown.map((l) => lessonRow(l))}

        <div className="am-more">
          {retired.length > 0 && <button type="button" className="as-link" onClick={() => setShow({ ...show, retired: !show.retired })}>{show.retired ? "Hide" : "Show"} retired ({retired.length})</button>}
          <button type="button" className="as-link" onClick={() => setShow({ ...show, examples: !show.examples })}>{show.examples ? "Hide" : "Show"} approved examples ({mem.examples.length})</button>
          <button type="button" className="as-link" onClick={() => setShow({ ...show, feedback: !show.feedback })}>{show.feedback ? "Hide" : "Show"} recent 👎 comments ({fb.filter((f) => f.rating < 0 && f.comment).length})</button>
        </div>

        {show.retired && retired.map((l) => (
          <div className="am-lesson is-retired" key={l.id}>
            <div className="am-text"><span className="am-stage">{l.stage}</span> {l.text}</div>
            {isAdmin && <div className="am-actions"><button type="button" className="btn btn-sm" onClick={() => setStatus(l, "active")}><RotateCcw size={13} /> Use again</button></div>}
          </div>
        ))}

        {show.examples && (mem.examples.length ? mem.examples.map((e) => (
          <div className="am-lesson" key={e.id}>
            <div className="am-text">
              <span className="am-stage">{KIND_LABEL[e.kind] || e.kind}</span> {e.title}
              <div className="am-meta">approved by {who(e.created_by_email)} · {day(e.created_at)}</div>
            </div>
            {isAdmin && <div className="am-actions"><button type="button" className="icon-btn danger" aria-label="Delete example" title="Delete (bad example)" onClick={() => remove("agent_examples", e, "example")}><Trash2 size={14} /></button></div>}
          </div>
        )) : <div className="no-items">None yet — they're saved when you lock, save or send what the Assistant drafted.</div>)}

        {show.feedback && fb.filter((f) => f.rating < 0 && f.comment).map((f) => (
          <div className="am-lesson" key={f.id}>
            <div className="am-text">
              {f.comment}
              <div className="am-meta">on “{(f.question || "").slice(0, 100)}” · {who(f.created_by_email)} · {day(f.created_at)}{f.reviewed ? " · reviewed" : ""}</div>
            </div>
          </div>
        ))}
      </>}
    </div>
  );
}
