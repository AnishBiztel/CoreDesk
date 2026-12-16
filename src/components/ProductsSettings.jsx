import { useEffect, useState } from "react";
import { Plus, Trash2 } from "../lib/icons";
import { fetchProducts, insertProduct, updateProduct, deleteProduct } from "../lib/productsApi";
import { useToast } from "./Toast";
import { useConfirm } from "./ConfirmDialog";

const PRODUCT_COLORS = ["#2563EB", "#059669", "#7C3AED", "#D97706", "#DB2777", "#0891B2", "#475569"];

// Admin settings for company products: add / rename / recolour / remove, and
// each product's own requirement-gathering questions and go-to-deployment
// steps (the templates new client projects of that product start with).
export default function ProductsSettings({ products: initial, fallbackGathering, fallbackGtd }) {
  const toast = useToast();
  const confirm = useConfirm();
  const [products, setProducts] = useState(initial);
  const [selId, setSelId] = useState(initial[0]?.id || "");
  const [gathering, setGathering] = useState([]);
  const [gtdSteps, setGtdSteps] = useState([]);
  const [usingDefaults, setUsingDefaults] = useState(false);
  const [saving, setSaving] = useState(false);

  const sel = products.find((p) => p.id === selId) || null;

  // Load the selected product's templates into the editor.
  useEffect(() => {
    if (!sel) return;
    const gq = sel.gathering_questions || [];
    const gs = (sel.gtd_steps || []).map((s) => s.label);
    setUsingDefaults(!gq.length && !gs.length);
    setGathering(gq.length ? gq : fallbackGathering);
    setGtdSteps(gs.length ? gs : fallbackGtd);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selId]);

  async function reload() {
    try { setProducts(await fetchProducts()); } catch { /* keep current */ }
  }

  async function addProduct() {
    try {
      const p = await insertProduct({
        name: "New product",
        color: PRODUCT_COLORS[products.length % PRODUCT_COLORS.length],
        sort: products.length,
        gathering_questions: [],
        gtd_steps: [],
      });
      setProducts((ps) => [...ps, p]);
      setSelId(p.id);
    } catch (e) {
      toast.error("Couldn't add product", e.message);
    }
  }

  async function patch(id, change) {
    setProducts((ps) => ps.map((p) => (p.id === id ? { ...p, ...change } : p)));
    try {
      await updateProduct(id, change);
    } catch (e) {
      toast.error("Couldn't save product", e.message);
      reload();
    }
  }

  async function remove(p) {
    if (products.length <= 1) {
      toast.error("Keep at least one product", "Add another product before removing this one.");
      return;
    }
    const ok = await confirm(`Remove "${p.name || "Untitled product"}"? Its client projects stay, with no product set.`);
    if (!ok) return;
    try {
      await deleteProduct(p.id);
      const rest = products.filter((x) => x.id !== p.id);
      setProducts(rest);
      if (selId === p.id) setSelId(rest[0]?.id || "");
    } catch (e) {
      toast.error("Couldn't remove product", e.message);
    }
  }

  async function saveTemplates() {
    if (!sel) return;
    setSaving(true);
    const change = {
      gathering_questions: gathering.filter((q) => q.trim()),
      gtd_steps: gtdSteps.filter((s) => s.trim()).map((label, i) => ({ id: "step" + i, label })),
    };
    try {
      await updateProduct(sel.id, change);
      setProducts((ps) => ps.map((p) => (p.id === sel.id ? { ...p, ...change } : p)));
      setUsingDefaults(false);
      toast.success?.("Templates saved", `New ${sel.name || "product"} projects will use these.`);
    } catch (e) {
      toast.error("Couldn't save templates", e.message, saveTemplates);
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <div className="card settings-card">
        <div className="settings-section-title">Products</div>
        <div className="settings-help">Every client project belongs to a product. Use the Product switcher in the sidebar to view one product at a time.</div>
        {products.map((p) => (
          <div className="template-row product-row" key={p.id}>
            <input
              type="color"
              className="product-color"
              value={p.color || "#2563EB"}
              onChange={(e) => patch(p.id, { color: e.target.value })}
              aria-label={`Colour for ${p.name || "product"}`}
            />
            <input
              className="input"
              defaultValue={p.name}
              aria-label="Product name"
              onBlur={(e) => { const v = e.target.value.trim(); if (v !== p.name) patch(p.id, { name: v }); }}
              onKeyDown={(e) => { if (e.key === "Enter") e.target.blur(); }}
            />
            <button className="icon-btn danger" onClick={() => remove(p)} aria-label={`Remove ${p.name || "product"}`}><Trash2 size={14} /></button>
          </div>
        ))}
        <button className="btn btn-ghost btn-dashed" style={{ width: "100%", justifyContent: "center" }} onClick={addProduct}>
          <Plus size={13} /> Add product
        </button>
      </div>

      {sel && (
        <div className="card settings-card settings-span">
          <div className="settings-section-title">Templates for new projects</div>
          <div className="template-product-pick">
            <label className="field-label" htmlFor="tpl-product">Product</label>
            <select id="tpl-product" className="input" value={selId} onChange={(e) => setSelId(e.target.value)}>
              {products.map((p) => <option key={p.id} value={p.id}>{p.name || "Untitled product"}</option>)}
            </select>
          </div>
          {usingDefaults && (
            <div className="settings-help">This product has no templates yet, so the shared defaults are shown. Edit and save to give it its own.</div>
          )}

          <div className="tpl-cols">
          <div>
          <div className="field-label" style={{ marginTop: 14 }}>Requirement-gathering questions</div>
          {gathering.map((q, i) => (
            <div className="template-row" key={"g" + i}>
              <input className="input" value={q} aria-label={`Question ${i + 1}`} onChange={(e) => setGathering((g) => g.map((x, xi) => (xi === i ? e.target.value : x)))} />
              <button className="icon-btn danger" onClick={() => setGathering((g) => g.filter((_, xi) => xi !== i))} aria-label="Remove question"><Trash2 size={14} /></button>
            </div>
          ))}
          <button className="btn btn-ghost btn-dashed" style={{ width: "100%", justifyContent: "center" }} onClick={() => setGathering((g) => [...g, ""])}><Plus size={13} /> Add question</button>

          </div>
          <div>
          <div className="field-label" style={{ marginTop: 14 }}>Go-to-deployment steps</div>
          {gtdSteps.map((s, i) => (
            <div className="template-row" key={"s" + i}>
              <input className="input" value={s} aria-label={`Step ${i + 1}`} onChange={(e) => setGtdSteps((arr) => arr.map((x, xi) => (xi === i ? e.target.value : x)))} />
              <button className="icon-btn danger" onClick={() => setGtdSteps((arr) => arr.filter((_, xi) => xi !== i))} aria-label="Remove step"><Trash2 size={14} /></button>
            </div>
          ))}
          <button className="btn btn-ghost btn-dashed" style={{ width: "100%", justifyContent: "center" }} onClick={() => setGtdSteps((arr) => [...arr, ""])}><Plus size={13} /> Add step</button>

          </div>
          </div>

          <button className="btn btn-primary" style={{ marginTop: 14 }} onClick={saveTemplates} disabled={saving}>
            {saving ? "Saving…" : `Save ${sel.name || "product"} templates`}
          </button>
        </div>
      )}
    </>
  );
}
