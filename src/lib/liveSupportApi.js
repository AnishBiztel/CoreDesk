import { supabase } from "../supabaseClient";
import { uid } from "./helpers";

export const SUPPORT_STATUSES = ["Open", "In Progress", "Resolved"];
const TABLE = "live_support_actions";

// True when the live_support_actions table hasn't been created yet
// (supabase-live-support.sql not run).
export function isMissingSupportTable(err) {
  if (!err) return false;
  const msg = String(err.message || "");
  return err.code === "42P01" || err.code === "PGRST205" || (/live_support_actions/.test(msg) && /(not find|does not exist|schema cache)/i.test(msg));
}

export function emptyAction(clientId, title, ownerEmail, userEmail) {
  const now = new Date().toISOString();
  return {
    id: uid(),
    client_id: clientId,
    title: title.trim(),
    status: "Open",
    owner_email: ownerEmail || "",
    created_by_email: userEmail || "",
    created_at: now,
    updated_at: now,
    resolved_at: null,
  };
}

// clientId optional — omit to fetch actions for every client.
export async function fetchSupportActions(clientId) {
  let q = supabase.from(TABLE).select("*").order("created_at", { ascending: false });
  if (clientId) q = q.eq("client_id", clientId);
  const { data, error } = await q;
  if (error) throw error;
  return data || [];
}

export async function insertSupportAction(action, userId) {
  const { error } = await supabase.from(TABLE).insert({ ...action, created_by: userId || null });
  if (error) throw error;
}

export async function updateSupportAction(id, patch) {
  const { error } = await supabase
    .from(TABLE)
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq("id", id);
  if (error) throw error;
}

export async function deleteSupportAction(id) {
  const { error } = await supabase.from(TABLE).delete().eq("id", id);
  if (error) throw error;
}

// Every live-support event (added / status / owner / deleted) from the shared
// activity log, for the given clients, newest first.
export async function fetchSupportLog(clientIds) {
  if (!clientIds || clientIds.length === 0) return [];
  const { data, error } = await supabase
    .from("client_activity")
    .select("*")
    .in("client_id", clientIds)
    .like("action", "support_action%")
    .order("created_at", { ascending: false })
    .limit(300);
  if (error) throw error;
  return data || [];
}
