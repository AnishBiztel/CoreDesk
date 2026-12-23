import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Workbook } from "@fortune-sheet/react";
import "@fortune-sheet/react/dist/index.css";
import { locale } from "@fortune-sheet/core";
import "../../lib/sheetFormulaFix"; // TRUE / FALSE in formulas
import { Plus, Trash2, Download, Upload, Pencil, Maximize, Minimize } from "../../lib/icons";
import { listBomSheets, loadBomSheet, createBomSheet, saveBomSheet, deleteBomSheet } from "../../lib/bomSheetsApi";
import { newTab, toStored, toWorkbook, toXlsx, fromXlsx } from "../../lib/sheetData";
import { useToast } from "../Toast";
import { useConfirm } from "../ConfirmDialog";

// Hardware / BOM -> Sheets: Excel-style workbooks (cells, formulas, tabs) that save as you type.
// Loaded only when this view opens, so the spreadsheet engine doesn't slow the rest of the app.

// Cells with no font chosen use the first font in this list: Arial (like Google Sheets), not
// Times New Roman. The font picker is left out of the toolbar, so the list isn't shown anywhere.
const en = locale({ lang: "en" });
if (en?.fontarray?.[0] === "Times New Roman") en.fontarray[0] = "Arial";

const LAST_KEY = "coredesk-bom-sheet";
const SAVE_AFTER_MS = 1200;
const MIN_GRID_HEIGHT = 360; // on short screens the page scrolls instead
const FULL_PAD = 12; // space around the sheet in full screen
const TOOLBAR = [
  "undo", "redo", "format-painter", "clear-format", "|",
  "currency-format", "percentage-format", "number-decrease", "number-increase", "format", "|",
  "font-size", "bold", "italic", "strike-through", "underline", "|",
  "font-color", "background", "border", "merge-cell", "|",
  "horizontal-align", "vertical-align", "text-wrap", "|",
  "freeze", "filter", "conditionFormat", "comment", "quick-formula", "search",
];

const readLast = () => { try { return localStorage.getItem(LAST_KEY); } catch { return null; } };
const writeLast = (id) => { try { localStorage.setItem(LAST_KEY, id); } catch { /* storage blocked */ } };

export default function BomSheets({ clients }) {
  const toast = useToast();
  const confirmDialog = useConfirm();
  const [list, setList] = useState(null);
  const [error, setError] = useState(null);
  const [active, setActive] = useState(null); // { id, title, client_id, updated_at, sheets }
  const [reloadKey, setReloadKey] = useState(0);
  const [status, setStatus] = useState("saved"); // saved | unsaved | saving | conflict | error
  const [title, setTitle] = useState("");
  const [naming, setNaming] = useState(false); // "New sheet" asks for a name first
  const [newName, setNewName] = useState("");
  const [full, setFull] = useState(false); // full screen: the sheet covers the whole screen
  const fileRef = useRef(null);
  const rootRef = useRef(null);
  const gridRef = useRef(null);
  // Save state lives in refs so a save started by a timer always sees the latest edit.
  const activeRef = useRef(null);
  const pending = useRef({}); // fields waiting to be saved: sheets / title / client_id
  const lastSaved = useRef("");
  const timer = useRef(null);
  const saving = useRef(null);

  const clientName = (id) => clients.find((c) => c.id === id)?.name || "";

  useEffect(() => {
    listBomSheets()
      .then((rows) => {
        setList(rows);
        const last = readLast();
        const pick = rows.find((r) => r.id === last) || rows[0];
        if (pick) open(pick.id);
      })
      .catch((e) => setError(e));
    return () => { clearTimeout(timer.current); flush(); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Save before the tab closes or the app goes to the background.
  useEffect(() => {
    const onHide = () => { if (document.visibilityState === "hidden") flush(); };
    const onUnload = (e) => {
      if (Object.keys(pending.current).length) { flush(); e.preventDefault(); e.returnValue = ""; }
    };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("beforeunload", onUnload);
    return () => { document.removeEventListener("visibilitychange", onHide); window.removeEventListener("beforeunload", onUnload); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // The sheet fills the page down to the bottom of the window (or of the screen, in full
  // screen), on any screen size.
  const hasSheet = !!active;
  useLayoutEffect(() => {
    const grid = gridRef.current;
    const main = grid?.closest(".main");
    if (!grid || !main) return undefined;
    let frame = 0;
    const fit = () => {
      let height;
      if (full) {
        height = Math.floor(window.innerHeight - grid.getBoundingClientRect().top - FULL_PAD);
      } else {
        const inner = grid.closest(".main-inner");
        const gap = inner ? parseFloat(getComputedStyle(inner).paddingBottom) || 0 : 0;
        const top = grid.getBoundingClientRect().top - main.getBoundingClientRect().top + main.scrollTop;
        height = Math.floor(main.clientHeight - top - gap);
      }
      height = Math.max(MIN_GRID_HEIGHT, height);
      if (Math.abs(height - grid.offsetHeight) < 2) return;
      grid.style.height = `${height}px`;
      // The sheet only redraws its grid when the window resizes, so tell it to.
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => window.dispatchEvent(new Event("resize")));
    };
    fit();
    const watcher = new ResizeObserver(fit); // window size, and the rows above the sheet wrapping
    watcher.observe(main);
    watcher.observe(grid.parentElement);
    window.addEventListener("resize", fit);
    return () => { watcher.disconnect(); window.removeEventListener("resize", fit); cancelAnimationFrame(frame); };
  }, [hasSheet, full]);

  // Full screen uses the browser's real full screen (hides the tabs and address bar too) when it
  // can, and otherwise just covers the app. Esc leaves it either way.
  useEffect(() => {
    const onChange = () => setFull(!!rootRef.current && document.fullscreenElement === rootRef.current);
    document.addEventListener("fullscreenchange", onChange);
    return () => {
      document.removeEventListener("fullscreenchange", onChange);
      if (rootRef.current && document.fullscreenElement === rootRef.current) document.exitFullscreen?.().catch(() => {});
    };
  }, []);
  useEffect(() => {
    if (!full || document.fullscreenElement) return undefined;
    const onKey = (e) => { if (e.key === "Escape" && !gridRef.current?.contains(document.activeElement)) setFull(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [full]);

  async function toggleFull() {
    if (full) {
      if (document.fullscreenElement) await document.exitFullscreen().catch(() => {});
      setFull(false);
      return;
    }
    const el = rootRef.current;
    if (el?.requestFullscreen && document.fullscreenEnabled) {
      try { await el.requestFullscreen(); return; } catch { /* not allowed here: cover the app instead */ }
    }
    setFull(true);
  }

  async function leaveFull() {
    if (document.fullscreenElement) await document.exitFullscreen().catch(() => {});
    setFull(false);
  }

  async function open(id) {
    await flush();
    try {
      const row = await loadBomSheet(id);
      if (!row) return;
      const sheets = toWorkbook(row.sheets);
      activeRef.current = { ...row, sheets };
      lastSaved.current = JSON.stringify(toStored(sheets));
      pending.current = {};
      setActive(activeRef.current);
      setTitle(row.title);
      setStatus("saved");
      setReloadKey((k) => k + 1);
      writeLast(id);
    } catch (e) {
      toast.error("Couldn't open the sheet", e.message);
    }
  }

  function queue(fields) {
    Object.assign(pending.current, fields);
    setStatus("unsaved");
    clearTimeout(timer.current);
    timer.current = setTimeout(flush, SAVE_AFTER_MS);
  }

  async function flush(force = false) {
    clearTimeout(timer.current);
    if (saving.current) await saving.current;
    const cur = activeRef.current;
    const patch = pending.current;
    if (!cur || !Object.keys(patch).length) return;
    pending.current = {};
    setStatus("saving");
    saving.current = (async () => {
      try {
        const row = await saveBomSheet(cur.id, patch, force ? null : cur.updated_at);
        if (!row) {
          pending.current = { ...patch, ...pending.current }; // keep the edits; let the user choose
          setStatus("conflict");
          return;
        }
        if (activeRef.current?.id === cur.id) activeRef.current = { ...activeRef.current, ...patch, updated_at: row.updated_at };
        if (patch.sheets) lastSaved.current = JSON.stringify(patch.sheets);
        setList((ls) => (ls || []).map((r) => (r.id === row.id ? row : r)).sort((a, b) => (a.updated_at < b.updated_at ? 1 : -1)));
        setStatus(Object.keys(pending.current).length ? "unsaved" : "saved");
      } catch (e) {
        pending.current = { ...patch, ...pending.current };
        setStatus("error");
        toast.error("Couldn't save the sheet", e.message, () => flush());
      } finally {
        saving.current = null;
      }
    })();
    await saving.current;
  }

  function onSheetChange(data) {
    const stored = toStored(data);
    const json = JSON.stringify(stored);
    if (json === lastSaved.current) return; // opening or selecting cells isn't an edit
    lastSaved.current = json;
    queue({ sheets: stored });
  }

  async function newSheet(fields) {
    await flush();
    try {
      const row = await createBomSheet(fields);
      setList((ls) => [row, ...(ls || [])]);
      await open(row.id);
      return row;
    } catch (e) {
      toast.error("Couldn't create the sheet", e.message);
      return null;
    }
  }

  function createNamed() {
    setNaming(false);
    newSheet({ title: newName.trim() || "Untitled sheet", sheets: [newTab()] });
  }

  async function upload(file) {
    if (!file) return;
    try {
      const XLSX = await import("xlsx");
      const wb = XLSX.read(await file.arrayBuffer(), { type: "array", cellFormula: true, cellStyles: true, cellNF: true });
      const sheets = fromXlsx(XLSX, wb);
      const row = await newSheet({ title: file.name.replace(/\.[^.]+$/, ""), sheets });
      if (row) toast.success(`${file.name} added`, `${sheets.length} tab${sheets.length === 1 ? "" : "s"}, formulas kept.`);
    } catch (e) {
      toast.error("Couldn't read that file", e.message || "Use an .xlsx, .xls, .ods or .csv file.");
    }
  }

  async function download() {
    const cur = activeRef.current;
    if (!cur) return;
    await flush();
    const XLSX = await import("xlsx");
    const stored = pending.current.sheets || activeRef.current?.sheets || cur.sheets;
    const name = (title || "BOM").replace(/[^a-z0-9-_ ]+/gi, "-").trim() || "BOM";
    XLSX.writeFile(toXlsx(XLSX, toStored(stored)), `${name}.xlsx`);
  }

  async function remove() {
    const cur = activeRef.current;
    if (!cur) return;
    await leaveFull(); // the confirm box can't show over the browser's full screen
    const ok = await confirmDialog(`Delete "${cur.title}"? This removes the sheet for everyone.`);
    if (!ok) return;
    clearTimeout(timer.current);
    pending.current = {};
    try {
      await deleteBomSheet(cur.id);
      const rest = (list || []).filter((r) => r.id !== cur.id);
      setList(rest);
      activeRef.current = null;
      setActive(null);
      if (rest[0]) open(rest[0].id);
    } catch (e) {
      toast.error("Couldn't delete the sheet", e.message);
    }
  }

  function renameDone() {
    const t = title.trim() || "Untitled sheet";
    setTitle(t);
    const cur = activeRef.current;
    if (!cur || t === cur.title) return;
    activeRef.current = { ...cur, title: t };
    setList((ls) => (ls || []).map((r) => (r.id === cur.id ? { ...r, title: t } : r)));
    queue({ title: t });
  }

  function setClient(clientId) {
    const cur = activeRef.current;
    if (!cur) return;
    const value = clientId || null;
    activeRef.current = { ...cur, client_id: value };
    setActive(activeRef.current);
    setList((ls) => (ls || []).map((r) => (r.id === cur.id ? { ...r, client_id: value } : r)));
    queue({ client_id: value });
  }

  // The sheet component takes its starting data once per opened sheet.
  const startData = useMemo(() => (active ? active.sheets : null), [reloadKey]); // eslint-disable-line react-hooks/exhaustive-deps

  if (error) {
    return <div className="no-items">{error.code === "no_table" ? "Sheets aren't set up yet." : `Couldn't load sheets: ${error.message}`}</div>;
  }
  if (list === null) return <div className="no-items">Loading sheets…</div>;

  const statusText = { saved: "Saved", unsaved: "Unsaved changes", saving: "Saving…", error: "Not saved", conflict: "" }[status];
  const others = list.filter((r) => r.id !== active?.id);

  return (
    <div className={"bs" + (full ? " is-full" : "")} ref={rootRef}>
      <input ref={fileRef} type="file" hidden accept=".xlsx,.xls,.ods,.csv" onChange={(e) => { upload(e.target.files?.[0]); e.target.value = ""; }} />

      <div className="bs-bar">
        {naming ? (
          <form className="bs-new" onSubmit={(e) => { e.preventDefault(); createNamed(); }}>
            <label className="bs-label" htmlFor="bs-new-name">Name the new sheet</label>
            <input id="bs-new-name" className="input bs-title" autoFocus placeholder="e.g. RoboArm BOM" value={newName}
              onChange={(e) => setNewName(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape") setNaming(false); }} />
            <button type="submit" className="btn btn-sm btn-primary">Create</button>
            <button type="button" className="btn btn-sm" onClick={() => setNaming(false)}>Cancel</button>
          </form>
        ) : (
          <>
            {others.length > 0 && (
              <select className="input bs-pick" aria-label="Open another sheet" value="" onChange={(e) => e.target.value && open(e.target.value)}>
                <option value="" disabled>Open another sheet ({others.length})</option>
                {others.map((r) => <option key={r.id} value={r.id}>{r.title}{r.client_id && clientName(r.client_id) ? ` · ${clientName(r.client_id)}` : ""}</option>)}
              </select>
            )}
            <button className="btn btn-sm" onClick={() => { setNewName(""); setNaming(true); }}><Plus size={13} /> New sheet</button>
            <button className="btn btn-sm" onClick={() => fileRef.current?.click()} title="Open an Excel or Google Sheets file as a new sheet"><Upload size={13} /> Upload Excel</button>
            {active && <button className="btn btn-sm" onClick={download}><Download size={13} /> Download Excel</button>}
            {active && (
              <button className="btn btn-sm" onClick={toggleFull} aria-pressed={full} title={full ? "Back to the page (Esc)" : "Show the sheet on the whole screen"}>
                {full ? <><Minimize size={13} /> Exit full screen</> : <><Maximize size={13} /> Full screen</>}
              </button>
            )}
          </>
        )}
      </div>

      {list.length === 0 && (
        <div className="bs-empty">
          <div className="bs-empty-title">No sheets yet</div>
          <div className="bs-empty-sub">Start a blank sheet, or upload an Excel file (or a Google Sheet downloaded as .xlsx). Formulas like =SUM and =VLOOKUP work.</div>
        </div>
      )}

      {active && (
        <>
          <div className="bs-meta">
            <label className="bs-label" htmlFor="bs-name">Sheet name</label>
            <span className="bs-name">
              <Pencil size={13} aria-hidden="true" />
              <input id="bs-name" className="input bs-title" value={title} title="Click to rename"
                onChange={(e) => setTitle(e.target.value)} onBlur={renameDone}
                onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); if (e.key === "Escape") { setTitle(activeRef.current?.title || ""); e.currentTarget.blur(); } }} />
            </span>
            <label className="bs-label" htmlFor="bs-client">Client</label>
            <select id="bs-client" className="input bs-client" value={active.client_id || ""} onChange={(e) => setClient(e.target.value)}>
              <option value="">No client</option>
              {clients.map((c) => <option key={c.id} value={c.id}>{c.name || "Untitled client"}</option>)}
            </select>
            <span className={"bs-status" + (status === "error" ? " is-bad" : "")} role="status">{statusText}</span>
            <button className="icon-btn danger" aria-label="Delete sheet" title="Delete sheet" onClick={remove}><Trash2 size={14} /></button>
          </div>

          {status === "conflict" && (
            <div className="bs-conflict" role="alert">
              Someone else saved this sheet while you were editing it.
              <button className="btn btn-sm" onClick={() => open(active.id)}>Load their version</button>
              <button className="btn btn-sm" onClick={() => flush(true)}>Keep mine</button>
            </div>
          )}

          <div className="bs-grid" ref={gridRef}>
            <Workbook
              key={`${active.id}-${reloadKey}`}
              data={startData}
              onChange={onSheetChange}
              lang="en"
              currency="₹"
              toolbarItems={TOOLBAR}
              showFormulaBar
              showSheetTabs
            />
          </div>
        </>
      )}
    </div>
  );
}
