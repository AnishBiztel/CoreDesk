import { useEffect, useRef, useState } from "react";
import { supabase } from "../supabaseClient";
import { Download, FileText, Trash2, Upload } from "../lib/icons";
import { listLibrary, uploadToLibrary, removeFromLibrary, syncKnowledge, LIBRARY_BUCKET } from "../lib/agentApi";
import { useToast } from "./Toast";
import { useConfirm } from "./ConfirmDialog";

// Settings → Knowledge library: the team's reference documents (formula sheets, camera / lens
// catalogs, dimension tables, standards, past designs). Not tied to any client. Everything here is
// read into the Assistant's knowledge base, and the Assistant checks it first when designing.
// Everyone can see the list; only admins can add or remove.

const MAX_MB = 15;
const fmtSize = (b) => (b >= 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`);

function status(f, reading) {
  const ix = f.index;
  if (!ix) return reading ? { cls: "is-busy", text: "Reading…" } : { cls: "is-wait", text: "Waiting to be read" };
  if (ix.status === "error") return { cls: "is-error", text: `Couldn't read: ${ix.error || "unknown error"}` };
  if (ix.status === "empty") return { cls: "is-wait", text: "No text found" };
  return { cls: "is-ok", text: `Read · ${ix.chunks} part${ix.chunks === 1 ? "" : "s"}` };
}

export default function KnowledgeLibrary({ isAdmin }) {
  const toast = useToast();
  const confirmDialog = useConfirm();
  const inputRef = useRef(null);
  const [files, setFiles] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState("");      // "Uploading 2 of 5…" while uploading
  const [reading, setReading] = useState(false);
  const [dragging, setDragging] = useState(false);

  const load = () => listLibrary().then((f) => { setFiles(f); setError(null); }).catch((e) => { setError(e); setFiles([]); });
  useEffect(() => { load(); }, []);

  async function read() {
    setReading(true);
    try {
      const r = await syncKnowledge({ library: true, onProgress: () => load() });
      if (r?.failed?.length) toast.error(`${r.failed.length} document(s) couldn't be read`, r.failed[0].error);
    } catch (e) {
      toast.error("Couldn't update the knowledge base", e.message);
    } finally {
      setReading(false);
      load();
    }
  }

  async function add(list) {
    const picked = [...(list || [])];
    const tooBig = picked.filter((f) => f.size > MAX_MB * 1e6);
    if (tooBig.length) toast.error("Too large to read", `${tooBig.map((f) => f.name).join(", ")} — the limit is ${MAX_MB} MB. Split big catalogs into parts.`);
    const ok = picked.filter((f) => f.size <= MAX_MB * 1e6);
    if (!ok.length) return;
    let done = 0;
    try {
      for (const f of ok) {
        setBusy(`Uploading ${done + 1} of ${ok.length}…`);
        await uploadToLibrary(f);
        done++;
      }
      toast.success?.(`Added ${done} document${done === 1 ? "" : "s"}`, "The Assistant is reading them now.");
    } catch (e) {
      toast.error("Upload failed", e.message);
    } finally {
      setBusy("");
      await load();
      if (done) read();
    }
  }

  async function remove(f) {
    if (!(await confirmDialog(`Remove "${f.name}" from the library? The Assistant will forget it.`))) return;
    try {
      await removeFromLibrary(f.path);
      await load();
      read();
    } catch (e) {
      toast.error("Couldn't remove it", e.message);
    }
  }

  async function open(f) {
    const { data, error: err } = await supabase.storage.from(LIBRARY_BUCKET).createSignedUrl(f.path, 600);
    if (err) return toast.error("Couldn't open it", err.message);
    window.open(data.signedUrl, "_blank");
  }

  const readCount = (files || []).filter((f) => f.index?.status === "ok").length;

  return (
    <div className="card settings-card kl-card">
      <div className="settings-section-title"><FileText size={14} style={{ verticalAlign: -2, marginRight: 6 }} />Knowledge library</div>
      <div className="settings-section-sub">
        Your team's reference documents — formula sheets, camera and lens catalogs, dimension tables, standards, past designs.
        The Assistant reads everything here and checks it first when it designs a solution. PDF, Word, Excel (formulas kept),
        PowerPoint, CSV, text and photos; up to {MAX_MB} MB each.
      </div>

      {error?.code === "no_bucket" ? (
        <div className="alert alert-error">
          The library isn't set up yet. In Supabase, open <b>SQL Editor</b>, paste in <span className="mono">supabase-library.sql</span> and click <b>Run</b>.
        </div>
      ) : error ? (
        <div className="alert alert-error">Couldn't load the library: {error.message}</div>
      ) : null}

      {isAdmin && !error && (
        <div
          className={"dropzone" + (dragging ? " dragging" : "")}
          onClick={() => !busy && inputRef.current.click()}
          onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => { e.preventDefault(); setDragging(false); add(e.dataTransfer.files); }}
        >
          <Upload size={18} style={{ marginBottom: 6 }} />
          <div>{busy || "Drag documents here, or click to browse"}</div>
          <input ref={inputRef} type="file" multiple style={{ display: "none" }} onChange={(e) => { add(e.target.files); e.target.value = ""; }} />
        </div>
      )}
      {!isAdmin && <div className="kl-note">Only admins can add or remove documents.</div>}

      {files && files.length > 0 && (
        <div className="kl-summary">
          {readCount} of {files.length} read by the Assistant
          {reading && <span className="kl-reading"> · reading new documents…</span>}
          {!reading && readCount < files.length && <button type="button" className="as-link" onClick={read}>Read now</button>}
        </div>
      )}
      {files === null && <div className="no-items">Loading…</div>}
      {files && files.length === 0 && !error && <div className="no-items">Nothing in the library yet.</div>}
      {(files || []).map((f) => {
        const st = status(f, reading);
        return (
          <div className="file-row" key={f.path}>
            <FileText size={16} color="var(--muted)" />
            <div className="file-name">
              {f.name}
              <div className={"kl-status " + st.cls}>{st.text}</div>
            </div>
            <div className="file-meta">{fmtSize(f.size)}</div>
            <button className="icon-btn" aria-label="Open" onClick={() => open(f)}><Download size={14} /></button>
            {isAdmin && <button className="icon-btn danger" aria-label="Remove" onClick={() => remove(f)}><Trash2 size={14} /></button>}
          </div>
        );
      })}
    </div>
  );
}
