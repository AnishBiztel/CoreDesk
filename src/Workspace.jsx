import { useState, useEffect, useRef, useMemo, useDeferredValue } from "react";
import { supabase } from "./supabaseClient";
import {
  fetchClients, insertClient, updateClientRow, softDeleteClient, bulkInsertClients,
  logActivity, emptyClient, emptySpec, ensureShape, fetchWorkspaceSettings,
} from "./lib/api";
import { fetchCompanies, insertCompany, renameCompany as renameCompanyRow } from "./lib/companyApi";
import { fetchProducts, templatesForProduct } from "./lib/productsApi";
import { initials, uid } from "./lib/helpers";
import { isAdminProfile } from "./lib/roles";
import { refreshWhenIdle } from "./lib/editGuard";
import { useToast } from "./components/Toast";
import { useConfirm } from "./components/ConfirmDialog";
import { SidebarSkeleton, DashboardSkeleton } from "./components/Skeleton";
import Dashboard from "./components/Dashboard";
import ClientsList from "./components/ClientsList";
import SchedulePanel from "./components/schedule/SchedulePanel";
import ClientDetail from "./components/ClientDetail";
import TrashPanel from "./components/TrashPanel";
import AddDepartmentModal from "./components/AddDepartmentModal";
import ProductWorkspace from "./components/product/ProductWorkspace";
import LiveSupportPage from "./components/LiveSupportPage";
import Settings from "./Settings";
import AssistantPage from "./components/AssistantPage";
import { SUPPORT_STAGES } from "./lib/constants";
import TopNav from "./components/TopNav";
import Logo from "./components/Logo";
import ClientDrawer from "./components/ClientDrawer";

export default function Workspace({ session, profile }) {
  const [clients, setClients] = useState(null);
  const [companies, setCompanies] = useState([]);
  const [products, setProducts] = useState([]);
  // "all" or a product id — filters Dashboard, Clients, Pipeline and Live Support.
  const [productFilter, setProductFilterState] = useState(() => {
    try { return localStorage.getItem("cd.productFilter") || "all"; } catch { return "all"; }
  });
  function setProductFilter(v) {
    setProductFilterState(v);
    try { localStorage.setItem("cd.productFilter", v); } catch { /* ignore */ }
  }
  const [addDeptFor, setAddDeptFor] = useState(null); // { companyId, companyName } | null
  const [selectedId, setSelectedId] = useState(null);
  const [forceTabFor, setForceTabFor] = useState(null); // { clientId, tab } | null
  const [assistantDraft, setAssistantDraft] = useState(""); // text to pre-fill in the Assistant box
  const [mainView, setMainView] = useState("dashboard"); // dashboard | client | trash | product
  const [topNavTab, setTopNavTab] = useState("overview");
  const [productInitialTab, setProductInitialTab] = useState("inbox");
  const [query, setQuery] = useState("");
  const [stageFilter, setStageFilter] = useState("All");
  const [saveState, setSaveState] = useState("idle");
  const [templates, setTemplates] = useState(null);
  const fileInputRef = useRef(null);
  const userEmail = session?.user?.email || "";
  const isAdmin = isAdminProfile(profile);
  const toast = useToast();
  const confirmDialog = useConfirm();

  async function loadClients() {
    try {
      setClients(await fetchClients());
      setSaveState("synced");
    } catch (e) {
      setSaveState("error");
    }
  }

  function loadProducts() {
    fetchProducts().then(setProducts).catch(() => setProducts([])); // table may not exist yet — products just stay off
  }

  function loadCompanies() {
    fetchCompanies().then(setCompanies).catch(() => {}); // table may not exist yet — grouping just stays off
  }

  useEffect(() => {
    loadClients();
    loadCompanies();
    loadProducts();
    fetchWorkspaceSettings()
      .then((ws) =>
        setTemplates({
          gatheringQuestions: ws?.gathering_questions?.length ? ws.gathering_questions : undefined,
          gtdSteps: ws?.gtd_steps?.length ? ws.gtd_steps : undefined,
        })
      )
      .catch(() => setTemplates({}));

    const channel = supabase
      .channel("clients-changes")
      .on("postgres_changes", { event: "*", schema: "public", table: "clients" }, () => refreshWhenIdle(loadClients))
      .on("postgres_changes", { event: "*", schema: "public", table: "companies" }, () => refreshWhenIdle(loadCompanies))
      .on("postgres_changes", { event: "*", schema: "public", table: "products" }, () => refreshWhenIdle(loadProducts))
      .subscribe();
    return () => supabase.removeChannel(channel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Deferred so fast typing in the search box never waits on re-filtering/
  // re-rendering the table — React keeps the input itself snappy and lets
  // the (usually sub-millisecond, but not guaranteed) list update catch up
  // a beat behind.
  const deferredQuery = useDeferredValue(query);

  const companiesById = useMemo(
    () => Object.fromEntries(companies.map((co) => [co.id, co])),
    [companies]
  );

  // A saved filter for a product that no longer exists falls back to "all".
  const activeProductFilter = productFilter !== "all" && products.some((p) => p.id === productFilter) ? productFilter : "all";

  // Clients of the selected product (or every client) — the base for every page.
  const productClients = useMemo(() => {
    if (!clients) return clients;
    if (activeProductFilter === "all") return clients;
    return clients.filter((c) => c.productId === activeProductFilter);
  }, [clients, activeProductFilter]);

  const filtered = useMemo(() => {
    const q = deferredQuery.trim().toLowerCase();
    return (productClients || [])
      .filter((c) => {
        if (stageFilter === "All") return true;
        if (stageFilter === "Churned") return c.churned;
        // Live Support clients have already been deployed, so the Deployed
        // filter includes them too (each still shows its own stage pill).
        if (stageFilter === "Deployed") return !c.churned && SUPPORT_STAGES.includes(c.stage);
        return !c.churned && c.stage === stageFilter;
      })
      .filter((c) => {
        if (!q) return true;
        const companyName = companiesById[c.companyId]?.name || "";
        const inClient = (c.name + " " + c.industry + " " + c.contact + " " + companyName + " " + c.departmentName).toLowerCase().includes(q);
        const inSpecs = c.specs.some((s) => (s.problem + " " + s.constraints).toLowerCase().includes(q));
        const inGathering = (c.gathering || []).some((g) => (g.question + " " + g.answer).toLowerCase().includes(q));
        const inGtd = (c.gtd || []).some((g) => (g.label + " " + g.note).toLowerCase().includes(q));
        return inClient || inSpecs || inGathering || inGtd;
      })
      .sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt));
  }, [productClients, stageFilter, deferredQuery, companiesById]);

  if (clients === null) {
    return (
      <div className="app-root">
        <div className="navrail navrail-wide">
          <div className="navrail-brand">
            <Logo size={24} />
            <span className="navrail-brand-name">CoreDesk</span>
          </div>
        </div>
        <div className="app-shell">
          <div className="sidebar">
            <SidebarSkeleton />
          </div>
          <div className="main">
            <DashboardSkeleton />
          </div>
        </div>
      </div>
    );
  }

  const selected = clients.find((c) => c.id === selectedId) || null;

  const totalClients = clients.length;
  const activeClients = clients.filter((c) => !c.churned).length;
  const openIssues = clients.reduce((sum, c) => sum + c.issues.filter((i) => !i.resolved).length, 0);
  const pendingSpecs = clients.reduce(
    (sum, c) => sum + c.specs.filter((s) => s.status === "Draft" || s.status === "Reviewed with Eng").length,
    0
  );

  function selectClient(id) {
    // Opens the client in the slide-over drawer — doesn't navigate away from
    // whatever table/list view is currently showing.
    setSelectedId(id);
  }

  async function updateClient(id, patch, activity) {
    const current = clients.find((c) => c.id === id);
    if (!current) return;
    const stageChanged = "stage" in patch && patch.stage !== current.stage;
    const merged = {
      ...current,
      ...patch,
      updatedAt: new Date().toISOString(),
      stageEnteredAt: stageChanged ? new Date().toISOString() : current.stageEnteredAt,
    };
    setClients((cs) => cs.map((c) => (c.id === id ? merged : c)));
    setSaveState("saving");
    try {
      await updateClientRow(id, merged);
      setSaveState("synced");
      if (stageChanged) {
        logActivity(id, userEmail, "stage_change", `moved the stage from ${current.stage} to ${patch.stage}`);
      }
      if ("churned" in patch && patch.churned !== current.churned) {
        logActivity(id, userEmail, "churn_toggle", patch.churned ? "marked the client as churned" : "un-marked the client as churned");
      }
      if (activity) logActivity(id, userEmail, activity.action, activity.detail);
    } catch (e) {
      setSaveState("error");
    }
  }

  // New clients go to the product being viewed, else the first product.
  function defaultProductId() {
    if (activeProductFilter !== "all") return activeProductFilter;
    return products[0]?.id || null;
  }

  function templatesFor(productId) {
    const p = products.find((x) => x.id === productId);
    return templatesForProduct(p, templates || {});
  }

  async function addClient() {
    const companyId = uid();
    const productId = defaultProductId();
    const c = emptyClient(templatesFor(productId), companyId, "", productId);
    setClients((cs) => [c, ...cs]);
    selectClient(c.id);
    setSaveState("saving");
    try {
      await insertCompany(companyId, "");
      setCompanies((cos) => [...cos, { id: companyId, name: "" }]);
      await insertClient(c, session?.user?.id);
      setSaveState("synced");
      logActivity(c.id, userEmail, "created", "created this client");
    } catch (e) {
      setSaveState("error");
    }
  }

  // Opens the "new department" modal for an existing company — used when a client
  // already has a second project/department (e.g. a new plant at an existing account).
  function openAddDepartment(companyId, companyName, productId) {
    setAddDeptFor({ companyId, companyName: companyName || "", productId: productId || null });
  }

  async function submitAddDepartment({ companyName, departmentName, stage, productId }) {
    const { companyId } = addDeptFor;
    setAddDeptFor(null);
    setSaveState("saving");
    try {
      if (companyName !== companiesById[companyId]?.name) {
        await renameCompanyRow(companyId, companyName);
        setCompanies((cos) => cos.map((co) => (co.id === companyId ? { ...co, name: companyName } : co)));
      }
      const pid = productId || defaultProductId();
      const c = emptyClient(templatesFor(pid), companyId, departmentName, pid);
      c.name = companyName;
      c.stage = stage;
      setClients((cs) => [c, ...cs]);
      selectClient(c.id);
      // New projects start on the Gathering (onboarding info) tab instead of
      // Overview, so there's no extra click to get to the info that needs filling in.
      setForceTabFor({ clientId: c.id, tab: "gathering" });
      await insertClient(c, session?.user?.id);
      setSaveState("synced");
      logActivity(c.id, userEmail, "created", `created this department under ${companyName}`);
    } catch (e) {
      setSaveState("error");
      toast.error("Couldn't add department", e.message);
    }
  }

  async function renameCompany(companyId, name) {
    setCompanies((cos) => cos.map((co) => (co.id === companyId ? { ...co, name } : co)));
    try {
      await renameCompanyRow(companyId, name);
    } catch (e) {
      toast.error("Couldn't rename company", e.message);
      loadCompanies();
    }
  }

  async function deleteClient(id) {
    const client = clients.find((c) => c.id === id);
    setClients((cs) => cs.filter((c) => c.id !== id));
    if (selectedId === id) {
      setSelectedId(null);
      setMainView("dashboard");
    }
    try {
      await softDeleteClient(id);
      logActivity(id, userEmail, "deleted", `moved "${client?.name || "this client"}" to Trash`);
    } catch (e) {
      toast.error("Couldn't delete client", e.message, () => deleteClient(id));
      loadClients();
    }
  }

  function addSpec(clientId) {
    const s = emptySpec();
    const client = clients.find((c) => c.id === clientId);
    updateClient(clientId, { specs: [s, ...client.specs] }, { action: "spec_added", detail: "added a new spec" });
  }

  function updateSpec(clientId, specId, patch) {
    const client = clients.find((c) => c.id === clientId);
    const prevSpec = client.specs.find((s) => s.id === specId);
    const specs = client.specs.map((s) => (s.id === specId ? { ...s, ...patch, updatedAt: new Date().toISOString() } : s));
    const activity =
      patch.status && patch.status !== prevSpec.status
        ? { action: "spec_status_change", detail: `changed a spec's status to "${patch.status}"` }
        : null;
    updateClient(clientId, { specs }, activity);
  }

  function deleteSpec(clientId, specId) {
    const client = clients.find((c) => c.id === clientId);
    updateClient(clientId, { specs: client.specs.filter((s) => s.id !== specId) }, { action: "spec_deleted", detail: "deleted a spec" });
  }

  function addGatheringQuestion(clientId, question = "") {
    const client = clients.find((c) => c.id === clientId);
    const q = { id: uid(), question, answer: "", updatedAt: "" };
    updateClient(clientId, { gathering: [...(client.gathering || []), q] });
  }

  function updateGatheringItem(clientId, itemId, patch) {
    const client = clients.find((c) => c.id === clientId);
    const gathering = (client.gathering || []).map((q) => (q.id === itemId ? { ...q, ...patch, updatedAt: new Date().toISOString() } : q));
    updateClient(clientId, { gathering });
  }

  function deleteGatheringItem(clientId, itemId) {
    const client = clients.find((c) => c.id === clientId);
    updateClient(clientId, { gathering: (client.gathering || []).filter((q) => q.id !== itemId) });
  }

  function addIssue(clientId, text) {
    if (!text.trim()) return;
    const client = clients.find((c) => c.id === clientId);
    updateClient(
      clientId,
      { issues: [{ id: uid(), text, resolved: false, createdAt: new Date().toISOString() }, ...client.issues] },
      { action: "issue_added", detail: `logged an issue: "${text.slice(0, 60)}"` }
    );
  }

  function toggleIssue(clientId, issueId) {
    const client = clients.find((c) => c.id === clientId);
    const issue = client.issues.find((i) => i.id === issueId);
    updateClient(
      clientId,
      { issues: client.issues.map((i) => (i.id === issueId ? { ...i, resolved: !i.resolved } : i)) },
      { action: "issue_toggled", detail: `marked an issue as ${!issue.resolved ? "resolved" : "open"}` }
    );
  }

  function deleteIssue(clientId, issueId) {
    const client = clients.find((c) => c.id === clientId);
    updateClient(clientId, { issues: client.issues.filter((i) => i.id !== issueId) });
  }

  function updateGtdStep(clientId, stepId, patch) {
    const client = clients.find((c) => c.id === clientId);
    const gtd = (client.gtd || []).map((s) => (s.id === stepId ? { ...s, ...patch } : s));
    updateClient(clientId, { gtd });
  }

  function toggleGtdStep(clientId, stepId) {
    const client = clients.find((c) => c.id === clientId);
    const step = (client.gtd || []).find((s) => s.id === stepId);
    updateGtdStep(clientId, stepId, { done: !step.done, completedAt: !step.done ? new Date().toISOString() : "" });
    logActivity(clientId, userEmail, "gtd_step", `${!step.done ? "completed" : "reopened"} GTD step "${step.label}"`);
  }

  function exportData() {
    const blob = new Blob([JSON.stringify(clients, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "coredesk-backup-" + new Date().toISOString().slice(0, 10) + ".json";
    a.click();
    URL.revokeObjectURL(url);
  }

  function importData(e) {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const data = JSON.parse(reader.result);
        if (!Array.isArray(data)) return toast.error("Not a valid backup", "That file doesn't look like a tracker backup.");

        const existingNames = new Set(clients.map((c) => (c.name || "").trim().toLowerCase()).filter(Boolean));
        const incoming = data.map(ensureShape);
        const duplicates = incoming.filter((c) => c.name && existingNames.has(c.name.trim().toLowerCase()));
        const toAdd = incoming.filter((c) => !c.name || !existingNames.has(c.name.trim().toLowerCase()));

        if (toAdd.length === 0) {
          return toast.info("Nothing to restore", "Every client in this file already exists here by name.");
        }

        const dupNote = duplicates.length ? ` (${duplicates.length} skipped as already-existing: ${duplicates.map((d) => d.name).slice(0, 3).join(", ")}${duplicates.length > 3 ? "…" : ""})` : "";
        const ok = await confirmDialog(
          `Restore ${toAdd.length} client(s) into the shared workspace?${dupNote}`,
          { title: "Restore backup?", danger: false, confirmLabel: "Restore" }
        );
        if (!ok) return;
        const shaped = toAdd.map((c) => ({ ...c, id: uid(), companyId: c.companyId || uid() }));
        setSaveState("saving");
        try {
          await Promise.all(shaped.map((c) => insertCompany(c.companyId, c.name)));
        } catch { /* best-effort: rows still insert, just ungrouped if this fails */ }
        const rows = shaped.map((c) => ({ id: c.id, name: c.name, contact: c.contact, industry: c.industry, stage: c.stage, churned: c.churned, priority: c.priority, overview: c.overview, next_action: c.nextAction, next_action_date: c.nextActionDate || null, last_contact: c.lastContact || null, issues: c.issues, specs: c.specs, gtd: c.gtd, gathering: c.gathering, created_by: session?.user?.id || null, created_at: new Date().toISOString(), stage_entered_at: new Date().toISOString(), company_id: c.companyId, department_name: c.departmentName || "" }));
        await bulkInsertClients(rows);
        setSaveState("synced");
        toast.success("Restore complete", `${shaped.length} client(s) added${duplicates.length ? `, ${duplicates.length} skipped as duplicates` : ""}.`);
        loadClients();
      } catch (err) {
        toast.error("Couldn't read that file", "Make sure it's a valid backup export.");
      }
    };
    reader.readAsText(file);
    e.target.value = "";
  }

  async function handleLogout() {
    await supabase.auth.signOut();
  }

  function handleTopNavigate(tabKey, searchText) {
    setTopNavTab(tabKey);
    if (tabKey === "roadmap") {
      setProductInitialTab("roadmap");
      setMainView("product");
      setSelectedId(null);
    } else if (tabKey === "hardware") {
      setProductInitialTab("hardware");
      setMainView("product");
      setSelectedId(null);
    } else if (tabKey === "assistant") {
      setMainView("assistant");
      setSelectedId(null);
    } else if (tabKey === "support") {
      setMainView("support");
      setSelectedId(null);
    } else if (tabKey === "schedule") {
      setMainView("schedule");
      setSelectedId(null);
    } else if (tabKey === "clients") {
      setMainView("clientsList");
      setSelectedId(null);
      if (searchText) setQuery(searchText);
    } else {
      setMainView("dashboard");
      setSelectedId(null);
      if (searchText) setQuery(searchText);
    }
  }


  return (
    <div className="app-root">
      <TopNav
        activeTab={topNavTab}
        onNavigate={handleTopNavigate}
        userEmail={userEmail}
        userName={profile?.full_name || ""}
        onOpenSettings={() => { setMainView("settings"); setSelectedId(null); }}
        onNewClient={addClient}
        syncState={saveState}
        onExport={exportData}
        onImport={importData}
        fileInputRef={fileInputRef}
        onOpenTrash={() => { setMainView("trash"); setSelectedId(null); }}
        trashActive={mainView === "trash"}
        onLogout={handleLogout}
        products={products}
        productFilter={activeProductFilter}
        setProductFilter={setProductFilter}
      />
      <div className="app-shell">
        <div className="main">
          {mainView === "trash" && <TrashPanel isAdmin={isAdmin} onChanged={loadClients} />}
          {mainView === "assistant" && (
            <AssistantPage
              session={session}
              userEmail={userEmail}
              clients={clients}
              updateClient={updateClient}
              onOpenClient={(id, tab) => { selectClient(id); if (tab) setForceTabFor({ clientId: id, tab }); }}
              initialInput={assistantDraft}
              onInitialInputUsed={() => setAssistantDraft("")}
            />
          )}
          {mainView === "settings" && (
            <Settings session={session} profile={profile} embedded onBack={() => setMainView("dashboard")} />
          )}
          {mainView === "product" && <ProductWorkspace key={productInitialTab} session={session} initialTab={productInitialTab} products={products} productFilter={activeProductFilter} />}
          {mainView === "dashboard" && (
            <Dashboard
              allClients={productClients}
              filtered={filtered}
              onSelect={selectClient}
              onAddClient={addClient}
              updateClient={updateClient}
              toggleIssue={toggleIssue}
            />
          )}
          {mainView === "schedule" && (
            <SchedulePanel clients={clients} session={session} onOpenClient={(id) => { setTopNavTab("clients"); selectClient(id); }} />
          )}
          {mainView === "support" && (
            <LiveSupportPage
              clients={productClients}
              userEmail={userEmail}
              userId={session?.user?.id}
              isAdmin={isAdmin}
              onOpenClient={(id) => { selectClient(id); setForceTabFor({ clientId: id, tab: "support" }); }}
            />
          )}
          {mainView === "clientsList" && (
            <ClientsList
              filtered={filtered}
              allClients={clients}
              products={products}
              companiesById={companiesById}
              onSelect={selectClient}
              onAddClient={addClient}
              query={query}
              setQuery={setQuery}
              stageFilter={stageFilter}
              setStageFilter={setStageFilter}
            />
          )}
        </div>

      </div>

      <ClientDrawer open={!!selected} onClose={() => setSelectedId(null)}>
        {selected && (
          <ClientDetail
            client={selected}
            products={products}
            userEmail={userEmail}
            userId={session?.user?.id}
            isAdmin={isAdmin}
            updateClient={updateClient}
            addSpec={addSpec}
            updateSpec={updateSpec}
            deleteSpec={deleteSpec}
            addGatheringQuestion={addGatheringQuestion}
            updateGatheringItem={updateGatheringItem}
            deleteGatheringItem={deleteGatheringItem}
            addIssue={addIssue}
            toggleIssue={toggleIssue}
            deleteIssue={deleteIssue}
            updateGtdStep={updateGtdStep}
            toggleGtdStep={toggleGtdStep}
            onDeleteClient={(id) => { deleteClient(id); setSelectedId(null); }}
            onAddDepartment={openAddDepartment}
            onClose={() => setSelectedId(null)}
            forceTab={forceTabFor && forceTabFor.clientId === selected.id ? forceTabFor.tab : null}
            onForceTabApplied={() => setForceTabFor(null)}
            onAskAssistant={(text) => { setAssistantDraft(text); handleTopNavigate("assistant"); }}
          />
        )}
      </ClientDrawer>

      {addDeptFor && (
        <AddDepartmentModal
          companyName={addDeptFor.companyName}
          products={products}
          defaultProductId={addDeptFor.productId || defaultProductId()}
          onSave={submitAddDepartment}
          onClose={() => setAddDeptFor(null)}
        />
      )}
    </div>
  );
}
