// BOM sheets: converting between the spreadsheet on screen (Fortune-sheet), what's saved in
// the database, and real .xlsx files. Pure functions — the xlsx library is passed in, so it
// only loads when someone uploads or downloads.

const DROP_ON_SAVE = ["data", "luckysheet_select_save", "luckysheet_selection_range", "images"];
const PX_PER_CHAR = 7; // Excel column widths are in characters

export function newTab(name = "Sheet1", order = 0) {
  return { name, id: crypto.randomUUID(), order, status: order === 0 ? 1 : 0, celldata: [], config: {}, row: 100, column: 26 };
}

// A cell grid -> only the filled-in cells ({ r, c, v }).
export function gridToCells(grid) {
  const out = [];
  (grid || []).forEach((row, r) => (row || []).forEach((cell, c) => { if (cell != null) out.push({ r, c, v: cell }); }));
  return out;
}

// The workbook as the sheet component reports it -> what we save.
export function toStored(sheets) {
  return (sheets || []).map((s, i) => {
    const out = { ...s, order: s.order ?? i };
    if (Array.isArray(s.data)) out.celldata = gridToCells(s.data);
    DROP_ON_SAVE.forEach((k) => delete out[k]);
    return out;
  });
}

// Saved workbook -> what the sheet component opens (each tab gets an id and an order).
export function toWorkbook(stored) {
  const tabs = Array.isArray(stored) && stored.length ? stored : [newTab()];
  return tabs.map((s, i) => {
    const id = s.id || crypto.randomUUID();
    const celldata = s.celldata || [];
    return {
      ...s, id, order: s.order ?? i, celldata, config: s.config || {},
      // Every formula cell must be on the calc chain, or it won't update when the cells it uses change
      // (the sheet only adds formulas typed in this session; saved and uploaded ones are added here).
      calcChain: celldata.filter((d) => d.v?.f).map(({ r, c }) => ({ r, c, id })),
      luckysheet_select_save: [{ row: [0, 0], column: [0, 0], row_focus: 0, column_focus: 0 }], // start on A1
    };
  });
}

function cellText(cell) {
  // Typed numbers can be kept as text ("40000") with a number type; Excel needs real numbers to add them up.
  if (typeof cell.v === "string" && cell.ct?.t === "n" && cell.v.trim() !== "" && Number.isFinite(Number(cell.v))) return Number(cell.v);
  if (cell.v != null) return cell.v;
  const parts = cell.ct?.s; // text with mixed formatting
  return Array.isArray(parts) ? parts.map((p) => p.v ?? "").join("") : null;
}

function safeTabName(name, used) {
  let base = String(name || "Sheet").replace(/[[\]:*?/\\]/g, " ").trim().slice(0, 31) || "Sheet";
  let n = base, i = 2;
  while (used.has(n.toLowerCase())) n = `${base.slice(0, 27)} (${i++})`;
  used.add(n.toLowerCase());
  return n;
}

// Saved workbook -> an xlsx workbook with real formulas, column widths and merged cells.
export function toXlsx(XLSX, stored) {
  const wb = XLSX.utils.book_new();
  const used = new Set();
  [...(stored || [])].sort((a, b) => (a.order ?? 0) - (b.order ?? 0)).forEach((s) => {
    const ws = {};
    let maxR = 0, maxC = 0;
    (s.celldata || []).forEach(({ r, c, v: cell }) => {
      if (!cell) return;
      const value = cellText(cell);
      const out = {};
      if (cell.f) {
        out.f = String(cell.f).replace(/^=/, "");
        if (typeof value === "number") { out.t = "n"; out.v = value; }
        else if (typeof value === "boolean") { out.t = "b"; out.v = value; }
        else { out.t = "s"; out.v = value == null ? "" : String(value); }
      } else if (value == null || value === "") {
        return; // formatting only
      } else if (typeof value === "number") { out.t = "n"; out.v = value; }
      else if (typeof value === "boolean") { out.t = "b"; out.v = value; }
      else { out.t = "s"; out.v = String(value); }
      const fmt = cell.ct?.fa;
      if (fmt && fmt !== "General" && out.t === "n") out.z = fmt;
      ws[XLSX.utils.encode_cell({ r, c })] = out;
      maxR = Math.max(maxR, r); maxC = Math.max(maxC, c);
    });
    ws["!ref"] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: maxR, c: maxC } });
    const cfg = s.config || {};
    if (cfg.merge) ws["!merges"] = Object.values(cfg.merge).map((m) => ({ s: { r: m.r, c: m.c }, e: { r: m.r + (m.rs || 1) - 1, c: m.c + (m.cs || 1) - 1 } }));
    if (cfg.columnlen) {
      ws["!cols"] = [];
      Object.entries(cfg.columnlen).forEach(([c, px]) => { ws["!cols"][Number(c)] = { wch: Math.max(1, Math.round(px / PX_PER_CHAR)) }; });
    }
    if (cfg.rowlen) {
      ws["!rows"] = [];
      Object.entries(cfg.rowlen).forEach(([r, px]) => { ws["!rows"][Number(r)] = { hpx: px }; });
    }
    XLSX.utils.book_append_sheet(wb, ws, safeTabName(s.name, used));
  });
  if (!wb.SheetNames.length) XLSX.utils.book_append_sheet(wb, { "!ref": "A1" }, "Sheet1");
  return wb;
}

// An xlsx workbook (from Excel or a Google Sheets download) -> saved workbook format.
export function fromXlsx(XLSX, wb) {
  return wb.SheetNames.map((name, order) => {
    const ws = wb.Sheets[name];
    const celldata = [];
    let maxR = 0, maxC = 0;
    Object.keys(ws).forEach((addr) => {
      if (addr[0] === "!") return;
      const { r, c } = XLSX.utils.decode_cell(addr);
      const x = ws[addr];
      const cell = {};
      if (x.t === "e") cell.v = x.w || "#ERROR";
      else if (x.v instanceof Date) cell.v = x.w || x.v.toISOString().slice(0, 10);
      else if (x.v != null) cell.v = x.v;
      cell.m = x.w != null ? String(x.w) : cell.v != null ? String(cell.v) : "";
      if (x.f) cell.f = "=" + x.f;
      cell.ct = { fa: x.z && x.z !== "General" ? String(x.z) : "General", t: typeof cell.v === "number" ? "n" : typeof cell.v === "boolean" ? "b" : "g" };
      if (cell.v == null && !cell.f) return;
      celldata.push({ r, c, v: cell });
      maxR = Math.max(maxR, r); maxC = Math.max(maxC, c);
    });
    const config = {};
    (ws["!merges"] || []).forEach((m) => {
      const rs = m.e.r - m.s.r + 1, cs = m.e.c - m.s.c + 1;
      (config.merge ||= {})[`${m.s.r}_${m.s.c}`] = { r: m.s.r, c: m.s.c, rs, cs };
      for (let r = m.s.r; r <= m.e.r; r++) {
        for (let c = m.s.c; c <= m.e.c; c++) {
          let entry = celldata.find((d) => d.r === r && d.c === c);
          if (!entry) { entry = { r, c, v: {} }; celldata.push(entry); }
          entry.v.mc = r === m.s.r && c === m.s.c ? { r, c, rs, cs } : { r: m.s.r, c: m.s.c };
        }
      }
    });
    (ws["!cols"] || []).forEach((col, c) => {
      if (!col) return;
      const px = col.wch ? col.wch * PX_PER_CHAR : col.wpx || (col.width ? col.width * PX_PER_CHAR : 0);
      if (px) (config.columnlen ||= {})[c] = Math.round(px);
    });
    (ws["!rows"] || []).forEach((row, r) => {
      if (row?.hpx) (config.rowlen ||= {})[r] = Math.round(row.hpx);
    });
    return {
      name, id: crypto.randomUUID(), order, status: order === 0 ? 1 : 0, celldata, config,
      row: Math.max(100, maxR + 21), column: Math.max(26, maxC + 6),
    };
  });
}
