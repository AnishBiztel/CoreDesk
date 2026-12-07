import LiveSupportPanel from "./LiveSupportPanel";

// Top-level "Live Support" page: every client currently in the Live Support
// stage, with one shared action log so nothing slips through between visits.
export default function LiveSupportPage({ clients, userEmail, userId, isAdmin, onOpenClient }) {
  const live = clients
    .filter((c) => c.stage === "Live Support" && !c.churned)
    .sort((a, b) => (a.name || "").localeCompare(b.name || ""));

  return (
    <div className="main-inner">
      <nav className="breadcrumb" aria-label="Breadcrumb">
        <span>Home</span> <span className="breadcrumb-sep">/</span> <span className="breadcrumb-current">Live Support</span>
      </nav>

      <div className="page-header">
        <div>
          <h1 className="page-title">Live Support</h1>
          <div className="page-sub">
            {live.length} client{live.length === 1 ? "" : "s"} in live support · every action logged here, per client
          </div>
        </div>
      </div>

      {live.length === 0 ? (
        <div className="no-items">No clients are in the Live Support stage yet. Move a client to Live Support and it shows up here.</div>
      ) : (
        <LiveSupportPanel
          clients={live}
          userEmail={userEmail}
          userId={userId}
          isAdmin={isAdmin}
          onOpenClient={onOpenClient}
        />
      )}
    </div>
  );
}
