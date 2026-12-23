// Sample data for screenshots only: fictional companies, dates counted from today.
const NOW = new Date();
const day = (d) => new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate() + d, 9, 30).toISOString();
const pad = (n) => String(n).padStart(2, "0");
const date = (d) => { const x = new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate() + d); return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}`; };
const U = "11111111-1111-4111-8111-111111111111";
const steps = ["survey", "procurement", "install", "network", "calibration", "uat", "golive", "training", "support"];
const labels = ["Site survey & requirements confirmed", "Hardware procured (camera, lens, lighting, mounting)", "On-site installation", "Network & integration setup", "Model calibration & testing", "UAT with client", "Go-live", "Client training & handoff", "Post-deployment support plan in place"];
const gtd = (n) => steps.map((id, i) => ({ id, label: labels[i], done: i < n, note: "", completedAt: i < n ? day(-30 + i * 3) : "" }));
const gq = ["What defects must be caught?", "Line speed (parts per minute)?", "Lighting conditions on the line?", "Where does the reject signal go (PLC model)?", "Who signs off UAT?"];
const gathering = (n) => gq.map((q, i) => ({ id: "g" + i, question: q, answer: i < n ? ["Scratches, dents and missing labels", "120 ppm", "Mixed daylight; enclosure needed", "Siemens S7-1200 over Profinet", "Plant quality head"][i] : "", updatedAt: i < n ? day(-5) : "" }));
const P1 = "p-vision", P2 = "p-robo";
const companies = [
  { id: "co1", name: "Kestrel Auto Components" }, { id: "co2", name: "Sahyadri Pharma" }, { id: "co3", name: "Northfield Foods" },
  { id: "co4", name: "Meridian Electronics" }, { id: "co5", name: "Ostara Textiles" }, { id: "co6", name: "Vantage Bearings" },
];
const mk = (i, o) => ({
  id: `c${i}`, contact: "", industry: "Manufacturing", churned: false, priority: "Medium", overview: "", next_action: "", next_action_date: null,
  last_contact: date(-3), issues: [], specs: [], gtd: gtd(0), gathering: gathering(0), created_at: day(-60 + i), updated_at: day(-i),
  stage_entered_at: day(-14 + i), deleted_at: null, created_by: U, department_name: "", account_code: "", product_id: P1, ...o,
});
const clients = [
  mk(1, { name: "Kestrel Auto Components", company_id: "co1", department_name: "Brake line QC", stage: "POC", priority: "High", contact: "R. Kulkarni (Plant Head)", overview: "Surface defect detection on brake calipers, 2 stations.", next_action: "Share POC accuracy report", next_action_date: date(1), gtd: gtd(4), gathering: gathering(4), account_code: "KAC-014",
    issues: [{ id: "i1", text: "False rejects at shift change lighting", resolved: false, createdAt: day(-2) }, { id: "i2", text: "Camera mount vibration", resolved: true, createdAt: day(-9) }],
    specs: [{ id: "s1", problem: "Detect scratches > 0.5 mm on caliper face", constraints: "120 ppm, no line stop", scopeIn: "2 stations", scopeOut: "Paint defects", status: "Reviewed with Eng", owner: "Anish", updatedAt: day(-3) }] }),
  mk(2, { name: "Kestrel Auto Components", company_id: "co1", department_name: "Assembly", stage: "Discovery", contact: "S. Menon", next_action: "Site visit for assembly line", next_action_date: date(3), gathering: gathering(2), product_id: P2 }),
  mk(3, { name: "Sahyadri Pharma", company_id: "co2", department_name: "Packaging", stage: "Contract", priority: "High", contact: "Dr. A. Rao", industry: "Pharma", overview: "Blister pack completeness + label OCR.", next_action: "Legal review of MSA", next_action_date: date(-1), gtd: gtd(2), gathering: gathering(5),
    specs: [{ id: "s2", problem: "Missing tablet detection in blister", constraints: "GMP validation", scopeIn: "Line 3", scopeOut: "Line 1-2", status: "Approved", owner: "Chetak", updatedAt: day(-6) }] }),
  mk(4, { name: "Northfield Foods", company_id: "co3", department_name: "Bottling", stage: "Deployed", industry: "Food & Beverage", contact: "M. D'Souza, mdsouza@northfield.example", gtd: gtd(9), gathering: gathering(5), next_action: "Monthly review call", next_action_date: date(6) }),
  mk(5, { name: "Meridian Electronics", company_id: "co4", department_name: "PCB inspection", stage: "Live Support", industry: "Electronics", contact: "K. Iyer", gtd: gtd(9), gathering: gathering(5),
    issues: [{ id: "i3", text: "Model drift on new board revision", resolved: false, createdAt: day(-1) }] }),
  mk(6, { name: "Ostara Textiles", company_id: "co5", department_name: "Fabric QC", stage: "Lead", industry: "Textiles", contact: "", priority: "Low", next_action: "Intro call", next_action_date: date(2) }),
  mk(7, { name: "Vantage Bearings", company_id: "co6", department_name: "Final inspection", stage: "POC", industry: "Manufacturing", contact: "P. Shah", gtd: gtd(3), gathering: gathering(3), next_action: "Collect 500 sample images", next_action_date: date(0), product_id: P2,
    issues: [{ id: "i4", text: "Robot gripper misses on oily parts", resolved: false, createdAt: day(-4) }] }),
  mk(8, { name: "Sahyadri Pharma", company_id: "co2", department_name: "Warehouse", stage: "Lead", industry: "Pharma", priority: "Medium", contact: "" }),
  mk(9, { name: "Northfield Foods", company_id: "co3", department_name: "Canning", stage: "Discovery", industry: "Food & Beverage", contact: "L. Fernandes", gathering: gathering(1), next_action: "Send questionnaire", next_action_date: date(-2) }),
];
const chats = [
  { id: "ch1", user_id: U, user_email: "demo@example.com", title: "POC accuracy plan for Kestrel", title_locked: false, client_ids: ["c1"], messages: [], message_count: 6, search_text: "", pinned: true, created_at: day(-1), updated_at: day(0) },
  { id: "ch2", user_id: U, user_email: "demo@example.com", title: "Blister pack camera options", title_locked: false, client_ids: ["c3"], messages: [], message_count: 4, search_text: "", pinned: false, created_at: day(-2), updated_at: day(-1) },
  { id: "ch3", user_id: U, user_email: "demo@example.com", title: "Weekly pipeline summary", title_locked: false, client_ids: [], messages: [], message_count: 2, search_text: "", pinned: false, created_at: day(-8), updated_at: day(-7) },
];
// A small made-up BOM workbook, with formulas, as saved in bom_sheets.
const T = (v) => ({ v, m: v, ct: { fa: "General", t: "g" }, bl: 1 });
const N = (v) => ({ v, m: String(v), ct: { fa: "General", t: "n" } });
const F = (f, v) => ({ f, v, m: String(v), ct: { fa: "General", t: "n" } });
const parts = [["Camera 5MP", "Vendor A", 2, 30000], ["Edge processor", "Vendor B", 1, 150000], ["PoE switch", "Vendor A", 1, 10000], ["Cables and mounts", "Vendor C", 1, 6000]];
const SAMPLE_SHEET = [{
  name: "Line 3", id: "tab1", order: 0, status: 1, row: 100, column: 26,
  config: { columnlen: { 0: 180, 1: 110 } },
  celldata: [
    ...["Item", "Vendor", "Qty", "Unit price", "Total"].map((h, c) => ({ r: 0, c, v: T(h) })),
    ...parts.flatMap(([item, vendor, qty, price], i) => [
      { r: i + 1, c: 0, v: { v: item, m: item, ct: { fa: "General", t: "g" } } },
      { r: i + 1, c: 1, v: { v: vendor, m: vendor, ct: { fa: "General", t: "g" } } },
      { r: i + 1, c: 2, v: N(qty) }, { r: i + 1, c: 3, v: N(price) },
      { r: i + 1, c: 4, v: F(`=C${i + 2}*D${i + 2}`, qty * price) },
    ]),
    { r: 6, c: 3, v: T("Total") },
    { r: 6, c: 4, v: { ...F("=SUM(E2:E5)", parts.reduce((t, p) => t + p[2] * p[3], 0)), bl: 1 } },
  ],
}];

// Roadmap ideas (deal values are in lakh) and the clients who asked for them.
const fi = (id, title, status, o = {}) => ({
  id, title, description: "", priority: "Medium", status, notes: "", release_id: null, created_by: U, created_at: day(-10), updated_at: day(-2),
  product_id: P1, value_score: null, effort_score: null, owner_email: "", target_date: null, promise_client_id: null, promise_date: null, ...o,
});
const fr = (feature_id, client_id, deal_value, note = "") => ({ id: `${feature_id}-${client_id}`, feature_id, client_id, deal_value, note, created_by: U, created_at: day(-5) });

export const FIXTURES = {
  profiles: [{ id: U, email: "demo@example.com", full_name: "Demo User", role: "admin", owner: true, created_at: day(-90) }, { id: "u3", email: "lead@example.com", role: "admin", owner: false, created_at: day(-85) }, { id: "u2", email: "teammate@example.com", role: "member", owner: false, created_at: day(-80) }],
  workspace_settings: [{ id: 1, gathering_questions: gq, gtd_steps: [], updated_at: day(-10) }],
  companies, clients,
  products: [{ id: P1, name: "Vision Inspection", color: "#2563EB", gathering_questions: [], gtd_steps: [], sort: 0, created_at: day(-100) }, { id: P2, name: "RoboArm", color: "#0D9488", gathering_questions: [], gtd_steps: [], sort: 1, created_at: day(-100) }],
  client_activity: clients.slice(0, 6).flatMap((c, i) => [
    { id: `a${i}a`, client_id: c.id, user_email: "demo@example.com", action: "stage_change", detail: `moved the stage to ${c.stage}`, created_at: day(-i) },
    { id: `a${i}b`, client_id: c.id, user_email: "teammate@example.com", action: "issue_added", detail: "updated the next action", created_at: day(-i - 1) },
  ]),
  comments: [],
  schedule_events: [
    { id: "e1", title: "Kestrel POC review", event_type: "Meeting", client_id: "c1", start_date: date(1), end_date: null, start_time: "11:00", end_time: "12:00", priority: "High", notes: "", done: false, created_by: U, created_at: day(-3), updated_at: day(-3) },
    { id: "e2", title: "Vantage sample collection", event_type: "Site visit", client_id: "c7", start_date: date(0), end_date: null, start_time: "15:00", end_time: null, priority: "Medium", notes: "", done: false, created_by: U, created_at: day(-3), updated_at: day(-3) },
    { id: "e3", title: "Sahyadri MSA follow-up", event_type: "Task", client_id: "c3", start_date: date(-1), end_date: null, start_time: null, end_time: null, priority: "High", notes: "", done: false, created_by: U, created_at: day(-3), updated_at: day(-3) },
  ],
  releases: [
    { id: "r2", version: "v1.0", release_date: date(-2), summary: "Faster start-up and a nightly report.", product_id: P1, created_at: day(-2) },
    { id: "r1", version: "v0.9", release_date: date(-12), summary: "Works in low light.", product_id: P1, created_at: day(-12) },
  ],
  feature_items: [
    fi("f1", "Multi-camera sync", "Now", { value_score: 4, effort_score: 3, owner_email: "demo@example.com", target_date: date(6) }),
    fi("f2", "Operator reject dashboard", "Next", { value_score: 4, effort_score: 2, owner_email: "teammate@example.com", promise_client_id: "c3", promise_date: date(12), target_date: date(10) }),
    fi("f3", "Edge model OTA updates", "Inbox", { value_score: 3, effort_score: 4 }),
    fi("f4", "Shift-wise defect report (PDF)", "Inbox", { value_score: 3, effort_score: 1, created_at: day(-3) }),
    fi("f5", "PLC reject signal over Profinet", "Now", { value_score: 5, effort_score: 3, owner_email: "lead@example.com", target_date: date(-2), promise_client_id: "c1", promise_date: date(-3) }),
    fi("f6", "Label OCR for pharma packs", "Later", { value_score: 4, effort_score: 5 }),
    fi("f7", "Auto-retrain from operator feedback", "Inbox", { created_at: day(-1) }),
    fi("f8", "Night-shift low-light mode", "Shipped", { value_score: 3, effort_score: 2, release_id: "r1" }),
    fi("f9", "Export reject images to CSV", "Shipped", { value_score: 2, effort_score: 1 }),
    fi("f10", "Gripper force presets", "Next", { product_id: P2, value_score: 3, effort_score: 2 }),
  ],
  feature_requests: [
    fr("f1", "c1", 6.5), fr("f1", "c7", 4),
    fr("f2", "c3", 8, "Needed before their audit"), fr("f2", "c5", 3.5), fr("f2", "c9", 2),
    fr("f4", "c4", 1.5),
    fr("f5", "c1", 12, "Blocks go-live on line 3"), fr("f5", "c4", 5),
    fr("f6", "c3", 9), fr("f6", "c8", null),
    fr("f7", "c5", null),
    fr("f8", "c4", null), fr("f8", "c9", null),
    fr("f9", "c1", null),
    fr("f10", "c2", 3), fr("f10", "c7", null),
  ],
  hardware_items: [
    { id: "h1", name: "Area-scan camera 5MP", model: "GigE 5MP", stock_count: 4, vendor_note: "", lead_time: "2 weeks", status: "In Stock", price: 85000, linked_feature_id: null, client_id: null, created_by: U, created_at: day(-20), updated_at: day(-2) },
    { id: "h2", name: "Ring light 120mm", model: "RL-120", stock_count: 1, vendor_note: "", lead_time: "1 week", status: "To Be Procured", price: 12000, linked_feature_id: null, client_id: "c1", created_by: U, created_at: day(-20), updated_at: day(-3) },
  ],
  agent_chats: chats,
  bom_sheets: [{ id: "bs1", title: "BOM - Line 3 inspection", client_id: "c1", updated_at: day(-1), updated_by_email: "demo@example.com", sheets: SAMPLE_SHEET }],
  agent_lessons: [], agent_examples: [], agent_feedback: [], agent_corrections: [], assistant_audit: [], knowledge_sources: [], solution_sections: [],
};
export const USER = { id: U, email: "demo@example.com", user_metadata: {} };
