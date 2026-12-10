import { supabase } from "../supabaseClient";

// Company products (e.g. "AI Supervisor (Vision)"). Each carries its own
// requirement-gathering questions and go-to-deployment steps, used as the
// templates for new client projects of that product.

export function isMissingProductsTable(err) {
  if (!err) return false;
  const msg = String(err.message || "");
  return err.code === "42P01" || err.code === "PGRST205" || (/products/.test(msg) && /(not find|does not exist|schema cache)/i.test(msg));
}

export async function fetchProducts() {
  const { data, error } = await supabase.from("products").select("*").order("sort").order("created_at");
  if (error) throw error;
  return data || [];
}

export async function insertProduct(product) {
  const { data, error } = await supabase.from("products").insert(product).select().single();
  if (error) throw error;
  return data;
}

export async function updateProduct(id, patch) {
  const { error } = await supabase.from("products").update(patch).eq("id", id);
  if (error) throw error;
}

export async function deleteProduct(id) {
  const { error } = await supabase.from("products").delete().eq("id", id);
  if (error) throw error;
}

// Templates for a product, falling back to the workspace-wide defaults when
// the product has none of its own yet.
export function templatesForProduct(product, fallback) {
  const gq = product?.gathering_questions;
  const gs = product?.gtd_steps;
  return {
    gatheringQuestions: gq && gq.length ? gq : fallback?.gatheringQuestions,
    gtdSteps: gs && gs.length ? gs : fallback?.gtdSteps,
  };
}
