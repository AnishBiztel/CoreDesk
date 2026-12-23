// Roadmap maths: an idea's score, its tags and how money and dates read. No React here.

export const LEVELS = [1, 2, 3, 4, 5];
export const VALUE_WORDS = { 1: "Tiny", 2: "Small", 3: "Medium", 4: "Big", 5: "Huge" };
export const EFFORT_WORDS = { 1: "Hours", 2: "Days", 3: "A week or two", 4: "A month", 5: "Months" };

export const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

export const requestsOf = (featureId, requests) => requests.filter((r) => r.feature_id === featureId);
export const dealTotal = (reqs) => reqs.reduce((t, r) => t + (Number(r.deal_value) || 0), 0);
export const clientCount = (reqs) => new Set(reqs.map((r) => r.client_id)).size;

// Score out of 100, so ideas can be ranked:
//   value against effort  up to 60  (unscored ideas count as 3 and 3)
//   clients who asked      up to 30  (7.5 each, 4 or more is full)
//   deal value at stake    up to 10  (₹ 20 lakh or more is full)
export function scoreParts(item, reqs = []) {
  const value = item.value_score || 3;
  const effort = item.effort_score || 3;
  return {
    work: ((value - effort + 4) / 8) * 60,
    clients: Math.min(clientCount(reqs), 4) * 7.5,
    deals: Math.min(dealTotal(reqs) / 20, 1) * 10,
  };
}
export function ideaScore(item, reqs = []) {
  const p = scoreParts(item, reqs);
  return Math.round(p.work + p.clients + p.deals);
}
export const scoreTier = (score) => (score >= 75 ? "high" : score >= 50 ? "mid" : "low");

// Worth a lot, cheap to build.
export const isQuickWin = (item) =>
  !!item.value_score && !!item.effort_score && item.value_score >= 3 && item.effort_score <= 2 && item.value_score > item.effort_score;
export const isPromised = (item) => !!item.promise_date && item.status !== "Shipped";
export const isLate = (item, today = todayIso()) => isPromised(item) && item.promise_date < today;
export const isPastTarget = (item, today = todayIso()) => !!item.target_date && item.status !== "Shipped" && item.target_date < today;

// "₹ 18.5 L" (amounts are kept in lakh).
export function lakh(n) {
  const v = Number(n) || 0;
  if (!v) return "—";
  return `₹ ${v.toLocaleString("en-IN", { maximumFractionDigits: 2 })} L`;
}

// "20 Dec", or "20 Dec 2027" outside this year.
export function shortDate(iso) {
  if (!iso) return "";
  const d = new Date(`${String(iso).slice(0, 10)}T00:00:00`);
  if (Number.isNaN(d.getTime())) return "";
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(sameYear ? {} : { year: "numeric" }) });
}

export function personName(email, profiles = []) {
  if (!email) return "";
  const p = profiles.find((x) => (x.email || "").toLowerCase() === email.toLowerCase());
  return p?.full_name || email.split("@")[0];
}
export function initials(name) {
  const parts = String(name || "").trim().split(/[\s._-]+/).filter(Boolean);
  if (!parts.length) return "?";
  return (parts.length === 1 ? parts[0].slice(0, 2) : parts[0][0] + parts[1][0]).toUpperCase();
}

// Ideas in score order, best first; ties go to the newest.
export function rankIdeas(items, requests) {
  return items
    .map((item) => {
      const reqs = requestsOf(item.id, requests);
      return { item, reqs, score: ideaScore(item, reqs) };
    })
    .sort((a, b) => b.score - a.score || String(b.item.created_at).localeCompare(String(a.item.created_at)));
}

// The email to a client when features they asked for ship.
export function shippedEmail({ clientName, productName, features, signer }) {
  const n = features.length;
  const product = productName || "our product";
  const subject = n === 1 ? `Now live in ${product}: ${features[0]}` : `Now live in ${product}: ${n} things you asked for`;
  const body = [
    `Hi ${clientName || "there"},`,
    "",
    n === 1 ? `A feature you asked for is now live in ${product}:` : `${n} features you asked for are now live in ${product}:`,
    ...features.map((f) => `• ${f}`),
    "",
    "Reply to this email if you'd like a quick walkthrough.",
    "",
    "Thanks,",
    signer || "",
  ].join("\n").trim();
  return { subject, body };
}

// "Sahyadri Pharma (Packaging)": the department tells apart two clients of one company.
export function clientLabel(c) {
  if (!c) return "Unknown client";
  const name = c.name || "Untitled client";
  return c.departmentName ? `${name} (${c.departmentName})` : name;
}

// The person to greet in an email: the contact's name without the email or a job title in brackets.
export function contactName(contact) {
  return String(contact || "")
    .replace(/[^\s<>(),;]+@[^\s<>(),;]+/g, "")
    .replace(/\([^)]*\)|<[^>]*>/g, "")
    .replace(/^[\s,;·-]+|[\s,;·-]+$/g, "")
    .trim();
}

// First email address written in a client's contact field, if any.
export const emailIn = (text) => (String(text || "").match(/[^\s<>(),;]+@[^\s<>(),;]+\.[a-z]{2,}/i) || [""])[0];
