import { useState, useEffect, useMemo } from "react";
import { Inbox, Trello, History } from "../../lib/icons";
import { supabase } from "../../supabaseClient";
import {
  fetchFeatures, insertFeature, updateFeature, deleteFeature, emptyFeature,
  fetchFeatureRequests, insertFeatureRequest, updateFeatureRequest, deleteFeatureRequest,
  fetchReleases, insertRelease, deleteRelease,
  fetchHardware, insertHardware, updateHardware, deleteHardware, emptyHardware,
} from "../../lib/productApi";
import { fetchClients, fetchAllProfiles } from "../../lib/api";
import { uid } from "../../lib/helpers";
import { useTabIndicator } from "../../lib/motion";
import FeatureInbox from "./FeatureInbox";
import RoadmapBoard from "./RoadmapBoard";
import ChangelogPanel from "./ChangelogPanel";
import HardwarePanel from "./HardwarePanel";
import IdeaDrawer from "./IdeaDrawer";
import { refreshWhenIdle } from "../../lib/editGuard";
import { useToast } from "../Toast";
import { SkeletonLine, SkeletonBlock } from "../Skeleton";

export default function ProductWorkspace({ session, initialTab, products = [], productFilter = "all" }) {
  const [tab, setTab] = useState(initialTab || "inbox"); // inbox | roadmap | changelog | hardware
  const tabsRef = useTabIndicator();
  const [features, setFeatures] = useState(null);
  const [releases, setReleases] = useState(null);
  const [hardware, setHardware] = useState(null);
  const [clients, setClients] = useState(null);
  const [requests, setRequests] = useState([]); // which clients asked for which idea
  const [ready, setReady] = useState(false); // supabase-roadmap.sql has run (products, scores, owners…)
  const [profiles, setProfiles] = useState([]);
  const [openId, setOpenId] = useState(null); // the idea shown in the side panel
  const userId = session?.user?.id;
  const userEmail = session?.user?.email || "";
  const toast = useToast();

  async function loadAll() {
    try {
      const [f, r, h, c, q, p] = await Promise.all([
        fetchFeatures(), fetchReleases(), fetchHardware(), fetchClients(),
        fetchFeatureRequests().catch(() => []), fetchAllProfiles().catch(() => []),
      ]);
      setFeatures(f);
      setReleases(r);
      setHardware(h);
      setClients(c);
      setReady(q !== null);
      setRequests(q || []);
      setProfiles(p);
    } catch (e) {
      console.warn("product workspace load failed", e);
      setFeatures((f) => f ?? []);
      setReleases((r) => r ?? []);
      setHardware((h) => h ?? []);
      setClients((c) => c ?? []);
    }
  }

  useEffect(() => {
    loadAll();
    const channel = supabase
      .channel("product-workspace-changes")
      .on("postgres_changes", { event: "*", schema: "public", table: "feature_items" }, () => refreshWhenIdle(loadAll))
      .on("postgres_changes", { event: "*", schema: "public", table: "releases" }, () => refreshWhenIdle(loadAll))
      .on("postgres_changes", { event: "*", schema: "public", table: "feature_requests" }, () => refreshWhenIdle(loadAll))
      .on("postgres_changes", { event: "*", schema: "public", table: "hardware_items" }, () => refreshWhenIdle(loadAll))
      .on("postgres_changes", { event: "*", schema: "public", table: "clients" }, () => refreshWhenIdle(loadAll))
      .subscribe();
    return () => supabase.removeChannel(channel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Each product has its own roadmap. Rows without a product (made before products) show everywhere.
  const productId = ready && productFilter !== "all" ? productFilter : null;
  const product = products.find((p) => p.id === (productId || products[0]?.id)) || null;
  const scoped = useMemo(() => {
    const inProduct = (row) => !productId || !row.product_id || row.product_id === productId;
    return {
      features: (features || []).filter(inProduct),
      releases: (releases || []).filter(inProduct),
    };
  }, [features, releases, productId]);

  if (features === null || releases === null || hardware === null || clients === null) {
    return (
      <div className="main-inner">
        <SkeletonLine width={200} height={16} style={{ marginBottom: 22 }} />
        <SkeletonBlock height={44} style={{ marginBottom: 14 }} />
        <SkeletonBlock height={90} style={{ marginBottom: 10 }} />
        <SkeletonBlock height={90} />
      </div>
    );
  }

  // New ideas and releases go to the product being viewed, else the first product.
  const newProductId = productFilter !== "all" ? productFilter : products[0]?.id || null;
  const extras = () => (ready ? { product_id: newProductId, owner_email: "" } : {});

  async function addFeature(title, clientId) {
    const item = { ...emptyFeature(extras()), title };
    setFeatures((fs) => [item, ...fs]);
    try {
      await insertFeature(item, userId);
      if (clientId && ready) await addRequest(item.id, clientId);
    } catch (e) {
      toast.error("Couldn't save idea", e.message, () => addFeature(title, clientId));
      loadAll();
    }
  }

  async function addRequest(featureId, clientId, fields = {}) {
    if (requests.some((r) => r.feature_id === featureId && r.client_id === clientId)) return;
    const row = { id: uid(), feature_id: featureId, client_id: clientId, deal_value: null, note: "", created_at: new Date().toISOString(), ...fields };
    setRequests((rs) => [...rs, row]);
    try {
      await insertFeatureRequest(row, userId);
    } catch (e) {
      toast.error("Couldn't link the client", e.message);
      loadAll();
    }
  }

  async function patchRequest(id, patch) {
    setRequests((rs) => rs.map((r) => (r.id === id ? { ...r, ...patch } : r)));
    try {
      await updateFeatureRequest(id, patch);
    } catch (e) {
      toast.error("Couldn't save changes", e.message, () => patchRequest(id, patch));
      loadAll();
    }
  }

  async function removeRequest(id) {
    setRequests((rs) => rs.filter((r) => r.id !== id));
    try {
      await deleteFeatureRequest(id);
    } catch (e) {
      toast.error("Couldn't remove the client", e.message);
      loadAll();
    }
  }

  async function patchFeature(id, patch) {
    setFeatures((fs) => fs.map((f) => (f.id === id ? { ...f, ...patch } : f)));
    try {
      await updateFeature(id, patch);
    } catch (e) {
      toast.error("Couldn't save changes", e.message, () => patchFeature(id, patch));
      loadAll();
    }
  }

  async function removeFeature(id) {
    if (openId === id) setOpenId(null);
    setFeatures((fs) => fs.filter((f) => f.id !== id));
    setRequests((rs) => rs.filter((r) => r.feature_id !== id));
    try {
      await deleteFeature(id);
    } catch (e) {
      toast.error("Couldn't delete", e.message, () => removeFeature(id));
      loadAll();
    }
  }

  async function addRelease(fields) {
    const release = { ...fields, ...(ready ? { product_id: newProductId } : {}) };
    setReleases((rs) => [release, ...rs]);
    try {
      await insertRelease(release);
      toast.success("Release added", release.version);
    } catch (e) {
      toast.error("Couldn't save release", e.message, () => addRelease(release));
      loadAll();
    }
  }

  async function removeRelease(id) {
    setReleases((rs) => rs.filter((r) => r.id !== id));
    try {
      await deleteRelease(id);
    } catch (e) {
      toast.error("Couldn't delete release", e.message, () => removeRelease(id));
      loadAll();
    }
  }

  function assignRelease(featureId, releaseId) {
    patchFeature(featureId, { release_id: releaseId });
  }

  async function addHardware(defaults = {}) {
    const item = { ...emptyHardware(), ...defaults };
    setHardware((hs) => [item, ...hs]);
    try {
      await insertHardware(item, userId);
    } catch (e) {
      toast.error("Couldn't add component", e.message, () => addHardware(defaults));
      loadAll();
    }
  }

  async function patchHardware(id, patch) {
    setHardware((hs) => hs.map((h) => (h.id === id ? { ...h, ...patch } : h)));
    try {
      await updateHardware(id, patch);
    } catch (e) {
      toast.error("Couldn't save changes", e.message, () => patchHardware(id, patch));
      loadAll();
    }
  }

  async function removeHardware(id) {
    setHardware((hs) => hs.filter((h) => h.id !== id));
    try {
      await deleteHardware(id);
    } catch (e) {
      toast.error("Couldn't delete", e.message, () => removeHardware(id));
      loadAll();
    }
  }

  return (
    <>
      {/* Hardware / BOM has its own menu item, so the roadmap tabs only show on the roadmap pages. */}
      {tab !== "hardware" && (
      <div className="main-inner" style={{ paddingBottom: 0 }}>
        <div className="tabs tab-track" ref={tabsRef}>
          <button className={"tab-btn" + (tab === "inbox" ? " active" : "")} onClick={() => setTab("inbox")}>
            <Inbox size={14} /> Inbox
          </button>
          <button className={"tab-btn" + (tab === "roadmap" ? " active" : "")} onClick={() => setTab("roadmap")}>
            <Trello size={14} /> Roadmap
          </button>
          <button className={"tab-btn" + (tab === "changelog" ? " active" : "")} onClick={() => setTab("changelog")}>
            <History size={14} /> Changelog
          </button>
        </div>
      </div>
      )}

      {tab === "inbox" && (
        <FeatureInbox
          items={scoped.features} requests={requests} clients={clients} ready={ready} product={productId ? product : null}
          onAdd={addFeature} onOpen={setOpenId}
        />
      )}
      {tab === "roadmap" && (
        <RoadmapBoard
          items={scoped.features} requests={requests} clients={clients} profiles={profiles} product={productId ? product : null}
          onUpdate={patchFeature} onOpen={setOpenId} onShowChangelog={() => setTab("changelog")}
        />
      )}
      {tab === "changelog" && (
        <ChangelogPanel
          items={scoped.features} releases={scoped.releases} requests={requests} clients={clients} profiles={profiles} products={products}
          product={productId ? product : null} userEmail={userEmail}
          onAddRelease={addRelease} onDeleteRelease={removeRelease} onAssignRelease={assignRelease} onOpen={setOpenId}
        />
      )}
      {tab !== "hardware" && (
        <IdeaDrawer
          item={features.find((f) => f.id === openId) || null}
          requests={requests} clients={clients} profiles={profiles} products={products} ready={ready} productId={productId}
          onClose={() => setOpenId(null)}
          onUpdate={patchFeature} onDelete={removeFeature}
          onAddRequest={addRequest} onUpdateRequest={patchRequest} onRemoveRequest={removeRequest}
        />
      )}
      {tab === "hardware" && (
        <HardwarePanel items={hardware} features={features} clients={clients} onAdd={addHardware} onUpdate={patchHardware} onDelete={removeHardware} />
      )}
    </>
  );
}
