import { supabase } from "../supabaseClient";
import { uid } from "./helpers";

/* ---------- feature items (Idea Inbox + Roadmap) ---------- */

// extra: fields that only exist once supabase-roadmap.sql has run (product, scores, owner…).
export function emptyFeature(extra = {}) {
  const now = new Date().toISOString();
  return {
    ...extra,
    id: uid(),
    title: "",
    description: "",
    priority: "Medium",
    status: "Inbox",
    notes: "",
    release_id: null,
    created_at: now,
    updated_at: now,
  };
}

export async function fetchFeatures() {
  const { data, error } = await supabase.from("feature_items").select("*").order("created_at", { ascending: false });
  if (error) throw error;
  return data;
}

export async function insertFeature(item, userId) {
  const { error } = await supabase.from("feature_items").insert({ ...item, created_by: userId || null });
  if (error) throw error;
}

export async function updateFeature(id, patch) {
  const { error } = await supabase
    .from("feature_items")
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq("id", id);
  if (error) throw error;
}

export async function deleteFeature(id) {
  const { error } = await supabase.from("feature_items").delete().eq("id", id);
  if (error) throw error;
}

/* ---------- feature requests: which clients asked for an idea ---------- */

function noTable(err) {
  const msg = String(err?.message || "");
  return err?.code === "42P01" || err?.code === "PGRST205" || (/feature_requests/.test(msg) && /(not find|does not exist|schema cache)/i.test(msg));
}

// null when supabase-roadmap.sql hasn't been run yet (no table), so the page can work without it.
export async function fetchFeatureRequests() {
  const { data, error } = await supabase.from("feature_requests").select("*").order("created_at", { ascending: true });
  if (error) {
    if (noTable(error)) return null;
    throw error;
  }
  return data || [];
}

export async function insertFeatureRequest(row, userId) {
  const { error } = await supabase.from("feature_requests").insert({ ...row, created_by: userId || null });
  if (error) throw error;
}

export async function updateFeatureRequest(id, patch) {
  const { error } = await supabase.from("feature_requests").update(patch).eq("id", id);
  if (error) throw error;
}

export async function deleteFeatureRequest(id) {
  const { error } = await supabase.from("feature_requests").delete().eq("id", id);
  if (error) throw error;
}

/* ---------- releases (Changelog) ---------- */

export async function fetchReleases() {
  const { data, error } = await supabase.from("releases").select("*").order("release_date", { ascending: false });
  if (error) throw error;
  return data;
}

export async function insertRelease(release) {
  const { error } = await supabase.from("releases").insert(release);
  if (error) throw error;
}

export async function updateRelease(id, patch) {
  const { error } = await supabase.from("releases").update(patch).eq("id", id);
  if (error) throw error;
}

export async function deleteRelease(id) {
  const { error } = await supabase.from("releases").delete().eq("id", id);
  if (error) throw error;
}

/* ---------- hardware / BOM ---------- */

export function emptyHardware() {
  const now = new Date().toISOString();
  return {
    id: uid(),
    name: "",
    model: "",
    stock_count: 0,
    vendor_note: "",
    lead_time: "",
    status: "In Stock",
    price: 0,
    linked_feature_id: null,
    client_id: null,
    created_at: now,
    updated_at: now,
  };
}

export async function fetchHardware() {
  const { data, error } = await supabase.from("hardware_items").select("*").order("created_at", { ascending: false });
  if (error) throw error;
  return data;
}

export async function insertHardware(item, userId) {
  const { error } = await supabase.from("hardware_items").insert({ ...item, created_by: userId || null });
  if (error) throw error;
}

export async function updateHardware(id, patch) {
  const { error } = await supabase
    .from("hardware_items")
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq("id", id);
  if (error) throw error;
}

export async function deleteHardware(id) {
  const { error } = await supabase.from("hardware_items").delete().eq("id", id);
  if (error) throw error;
}
