import { useEffect, useMemo, useState } from "react";
import { Check, MessageCircle } from "../lib/icons";
import { STAGES, PRIORITY_COLORS, STUCK_STAGE_DAYS, STALE_DAYS } from "../lib/constants";
import { daysSince, timeAgo } from "../lib/helpers";
import { daysFromToday, formatTime, parseISODate, toISODate } from "../lib/dates";
import { fetchEvents } from "../lib/scheduleApi";
import StageLabel from "./ui/StageLabel";
import ProjectStatusChart from "./ProjectStatusChart";
import DueDate from "./ui/DueDate";

// Stages where a client is still being won or built; long stays here mean something is stuck.
const MOVING_STAGES = ["Lead", "Discovery", "POC", "Contract"];

function clientName(c) {
  return c.name || "Untitled client";
}

function Dept({ c }) {
  return c.departmentName ? <span className="today-dept"> · {c.departmentName}</span> : null;
}

// One titled list on the Today page. Shows a quiet line when there is nothing to do.
function Section({ title, count, tone, empty, children }) {
  return (
    <section className="today-section">
      <header className="today-section-head">
        <h2>{title}</h2>
        {count > 0 && <span className="today-count" data-tone={tone}>{count}</span>}
      </header>
      {count > 0 ? <div className="today-list">{children}</div> : <div className="today-empty">{empty}</div>}
    </section>
  );
}

export default function Dashboard({ allClients, filtered, onSelect, updateClient, toggleIssue }) {
  const [events, setEvents] = useState(null);

  useEffect(() => {
    let alive = true;
    fetchEvents()
      .then((rows) => alive && setEvents(rows || []))
      .catch(() => alive && setEvents([])); // schedule table not set up yet: just show nothing
    return () => { alive = false; };
  }, []);

  const active = useMemo(() => allClients.filter((c) => !c.churned), [allClients]);

  const overdue = useMemo(
    () => active
      .filter((c) => c.nextActionDate && daysFromToday(c.nextActionDate) < 0)
      .sort((a, b) => String(a.nextActionDate).localeCompare(String(b.nextActionDate))),
    [active]
  );

  const dueSoon = useMemo(
    () => active
      .filter((c) => { const d = daysFromToday(c.nextActionDate); return d !== null && d >= 0 && d <= 7; })
      .sort((a, b) => String(a.nextActionDate).localeCompare(String(b.nextActionDate))),
    [active]
  );

  const openIssues = useMemo(
    () => active
      .flatMap((c) => c.issues.filter((i) => !i.resolved).map((issue) => ({ c, issue })))
      .sort((a, b) => String(b.issue.createdAt || "").localeCompare(String(a.issue.createdAt || ""))),
    [active]
  );

  // Clients going quiet: no contact for a while, or sitting in one stage too long.
  const quiet = useMemo(
    () => active
      .map((c) => {
        const sinceContact = c.lastContact ? daysSince(c.lastContact) : null;
        const inStage = daysSince(c.stageEnteredAt);
        const reasons = [];
        if (sinceContact !== null && sinceContact > STALE_DAYS) reasons.push(`No contact for ${sinceContact} days`);
        if (MOVING_STAGES.includes(c.stage) && inStage !== null && inStage > STUCK_STAGE_DAYS) reasons.push(`In ${c.stage} for ${inStage} days`);
        return { c, reasons, stale: sinceContact !== null && sinceContact > STALE_DAYS, weight: Math.max(sinceContact || 0, inStage || 0) };
      })
      .filter((x) => x.reasons.length)
      .sort((a, b) => b.weight - a.weight),
    [active]
  );

  const todayISO = toISODate(new Date());
  const todaysEvents = useMemo(
    () => (events || [])
      .filter((e) => !e.done && e.start_date <= todayISO && (e.end_date || e.start_date) >= todayISO)
      .sort((a, b) => String(a.start_time || "").localeCompare(String(b.start_time || ""))),
    [events, todayISO]
  );
  const clientsById = useMemo(() => Object.fromEntries(allClients.map((c) => [c.id, c])), [allClients]);

  const churnedCount = allClients.length - active.length;
  const issueCount = openIssues.length;
  const specsPending = allClients.reduce((sum, c) => sum + c.specs.filter((s) => s.status === "Draft" || s.status === "Reviewed with Eng").length, 0);
  const pastLead = active.filter((c) => c.stage !== "Lead").length;
  const velocity = active.length ? Math.round((pastLead / active.length) * 100) : 0;
  const columns = churnedCount ? [...STAGES, "Churned"] : STAGES;
  const byStage = (stage) => filtered.filter((c) => (stage === "Churned" ? c.churned : !c.churned && c.stage === stage));

  const todayLabel = parseISODate(todayISO).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });

  return (
    <div className="main-inner today">
      <div className="page-header">
        <div>
          <h1 className="page-title">Overview</h1>
          <div className="page-sub">{todayLabel}</div>
        </div>
      </div>

      {/* One set of numbers (the old top boxes and the right-hand panel showed the same ones). */}
      <div className="kpi-row">
        <div className="kpi-card kpi-card-neutral">
          <div className="kpi-num num">{active.length}</div>
          <div className="kpi-label">Active clients{churnedCount ? ` · ${allClients.length} in total` : ""}</div>
        </div>
        <div className={"kpi-card " + (issueCount ? "kpi-card-red" : "kpi-card-neutral")}>
          <div className="kpi-num num">{issueCount}</div>
          <div className="kpi-label">Open issue{issueCount === 1 ? "" : "s"}</div>
        </div>
        <div className="kpi-card kpi-card-neutral">
          <div className="kpi-num num">{specsPending}</div>
          <div className="kpi-label">Spec{specsPending === 1 ? "" : "s"} waiting for review or approval</div>
        </div>
        <div className="kpi-card kpi-card-neutral" title="Share of active clients that have moved past the Lead stage">
          <div className="kpi-num num">{velocity}%</div>
          <div className="kpi-label">Pipeline velocity · past Lead</div>
        </div>
      </div>

      <ProjectStatusChart clients={allClients} />

      <h2 className="today-heading">Needs attention</h2>
      <div className="today-grid">
        <Section title="Overdue" count={overdue.length} tone="danger" empty="Nothing overdue.">
          {overdue.map((c) => (
            <button key={c.id} type="button" className="today-row" onClick={() => onSelect(c.id)}>
              <span className="today-row-main">
                <span className="today-row-title">{c.nextAction || "Next action"}</span>
                <span className="today-row-sub">{clientName(c)}<Dept c={c} /></span>
              </span>
              <DueDate date={c.nextActionDate} overdueStyle="count" />
            </button>
          ))}
        </Section>

        <Section title="Today's schedule" count={todaysEvents.length} empty={events === null ? "Loading…" : "Nothing scheduled today."}>
          {todaysEvents.map((e) => {
            const c = clientsById[e.client_id];
            return (
              <button key={e.id} type="button" className="today-row" onClick={() => c && onSelect(c.id)} disabled={!c}>
                <span className="today-time num">{e.start_time ? formatTime(e.start_time) : "All day"}</span>
                <span className="today-row-main">
                  <span className="today-row-title">{e.title || e.event_type}</span>
                  <span className="today-row-sub">{e.event_type}{c ? <> · {clientName(c)}</> : null}</span>
                </span>
              </button>
            );
          })}
        </Section>

        <Section title="Due in the next 7 days" count={dueSoon.length} empty="Nothing due this week.">
          {dueSoon.map((c) => (
            <button key={c.id} type="button" className="today-row" onClick={() => onSelect(c.id)}>
              <span className="today-row-main">
                <span className="today-row-title">{c.nextAction || "Next action"}</span>
                <span className="today-row-sub">{clientName(c)}<Dept c={c} /></span>
              </span>
              <DueDate date={c.nextActionDate} />
            </button>
          ))}
        </Section>

        <Section title="Open issues" count={openIssues.length} tone="danger" empty="No open issues.">
          {openIssues.map(({ c, issue }) => (
            <div key={issue.id} className="today-row" role="button" tabIndex={0} onClick={() => onSelect(c.id)}
              onKeyDown={(e) => { if (e.key === "Enter") onSelect(c.id); }}>
              <span className="today-row-main">
                <span className="today-row-title">{issue.text}</span>
                <span className="today-row-sub">{clientName(c)}<Dept c={c} />{issue.createdAt ? ` · ${timeAgo(issue.createdAt)}` : ""}</span>
              </span>
              <button type="button" className="btn btn-sm btn-ghost today-action"
                onClick={(e) => { e.stopPropagation(); toggleIssue(c.id, issue.id); }}>
                <Check size={13} /> Resolve
              </button>
            </div>
          ))}
        </Section>

        <Section title="Going quiet" count={quiet.length} empty="Every client has recent contact and is moving.">
          {quiet.map(({ c, reasons, stale }) => (
            <div key={c.id} className="today-row" role="button" tabIndex={0} onClick={() => onSelect(c.id)}
              onKeyDown={(e) => { if (e.key === "Enter") onSelect(c.id); }}>
              <span className="today-row-main">
                <span className="today-row-title">{clientName(c)}<Dept c={c} /></span>
                <span className="today-row-sub">{reasons.join(" · ")}</span>
              </span>
              {stale && (
                <button type="button" className="btn btn-sm btn-ghost today-action"
                  onClick={(e) => {
                    e.stopPropagation();
                    updateClient(c.id, { lastContact: new Date().toISOString() }, { action: "contact_logged", detail: "logged contact from Today" });
                  }}>
                  <MessageCircle size={13} /> Log contact
                </button>
              )}
            </div>
          ))}
        </Section>
      </div>

      <div className="pipeline-head">
        <span className="pipeline-title">Pipeline</span>
        <span className="pipeline-sub">By stage · click a client to open it</span>
      </div>
      <div className="kanban today-kanban">
        {columns.map((stage) => {
          const cards = byStage(stage);
          return (
            <div className="kanban-col" key={stage}>
              <div className="kanban-col-head">
                <div className="kanban-col-title"><StageLabel stage={stage} churned={stage === "Churned"} /></div>
                <span className="kanban-col-count">{cards.length}</span>
              </div>
              <div className="kanban-cards">
                {cards.length === 0 && <div className="kanban-empty-col">None</div>}
                {cards.map((c) => {
                  const dur = daysSince(c.stageEnteredAt);
                  const stuck = dur !== null && dur > STUCK_STAGE_DAYS && MOVING_STAGES.includes(c.stage) && !c.churned;
                  const issues = c.issues.filter((i) => !i.resolved).length;
                  const late = !c.churned && c.nextActionDate && daysFromToday(c.nextActionDate) < 0;
                  return (
                    <button type="button" className="kanban-card" key={c.id} onClick={() => onSelect(c.id)}>
                      <div className="kanban-card-name">
                        {c.priority === "High" && <span className="priority-dot" style={{ background: PRIORITY_COLORS.High }} title="High priority" />}
                        <span>{clientName(c)}</span>
                      </div>
                      {c.departmentName && <div className="kanban-card-dept">{c.departmentName}</div>}
                      <div className="kanban-card-meta">
                        {dur !== null && <span className={stuck ? "stuck-flag" : ""}>{dur} day{dur === 1 ? "" : "s"}</span>}
                        {late && <span className="overdue-flag">Overdue</span>}
                        {issues > 0 && <span className="overdue-flag">{issues} issue{issues === 1 ? "" : "s"}</span>}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
