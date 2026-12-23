import { supabase } from "../supabaseClient";

// BOM sheets: Excel-style workbooks in Hardware / BOM (table from supabase-bom-sheets.sql).
// The list loads without the cells; one workbook's cells load when it's opened.

const LIST_COLUMNS = "id,title,client_id,updated_at,updated_by_email";

function wrap(error) {
  const msg = String(error?.message || "");
  const missing = error?.code === "42P01" || error?.code === "PGRST205" || (/bom_sheets/.test(msg) && /(not find|does not exist|schema cache)/i.test(msg));
  return Object.assign(new Error(missing ? "Sheets aren't set up yet." : msg || "Something went wrong."), { code: missing ? "no_table" : "db" });
}

async function myEmail() {
  const { data } = await supabase.auth.getSession();
  return data?.session?.user?.email || null;
}

export async function listBomSheets() {
  const { data, error } = await supabase.from("bom_sheets").select(LIST_COLUMNS).order("updated_at", { ascending: false });
  if (error) throw wrap(error);
  return data || [];
}

export async function loadBomSheet(id) {
  const { data, error } = await supabase.from("bom_sheets").select(LIST_COLUMNS + ",sheets").eq("id", id).maybeSingle();
  if (error) throw wrap(error);
  return data;
}

export async function createBomSheet({ title, client_id = null, sheets }) {
  const { data: auth } = await supabase.auth.getSession();
  const row = {
    id: crypto.randomUUID(),
    title: title || "Untitled sheet",
    client_id,
    sheets,
    created_by: auth?.session?.user?.id || null,
    updated_by_email: auth?.session?.user?.email || null,
    updated_at: new Date().toISOString(),
  };
  const { data, error } = await supabase.from("bom_sheets").insert(row).select(LIST_COLUMNS).single();
  if (error) throw wrap(error);
  return data;
}

// Saves only if nobody else saved since `expectedUpdatedAt`; returns the new row,
// or null when someone else's change got there first (nothing is overwritten).
export async function saveBomSheet(id, patch, expectedUpdatedAt) {
  const row = { ...patch, updated_at: new Date().toISOString(), updated_by_email: await myEmail() };
  let q = supabase.from("bom_sheets").update(row).eq("id", id);
  if (expectedUpdatedAt) q = q.eq("updated_at", expectedUpdatedAt);
  const { data, error } = await q.select(LIST_COLUMNS);
  if (error) throw wrap(error);
  return data && data.length ? data[0] : null;
}

export async function deleteBomSheet(id) {
  const { error } = await supabase.from("bom_sheets").delete().eq("id", id);
  if (error) throw wrap(error);
}
