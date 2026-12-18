"""
CoreDesk Assistant — a personal agent for BIZTEL AI's product / client-solutions work.

Runs as a Vercel Python function at POST /api/agent.

* Auth: the browser sends the user's Supabase access token. We verify it with
  Supabase and then read data AS that user, so Row Level Security still applies.
* Read tools (list clients, client details, vendors…) run here on the server.
* Action tools (draft an email, update a client, add an issue, write a PRD…)
  are NOT executed here. They come back to the browser as "proposals" the user
  must approve — nothing is changed or sent without a click.
* AI provider: Gemini (free tier) by default, or Claude. Set on Vercel:
    GEMINI_API_KEY        (or)   ANTHROPIC_API_KEY
    AI_PROVIDER = gemini | anthropic   (optional; picked from the key you set)
    AI_MODEL    = model name           (optional)
No third-party packages — only the Python standard library.
"""
import json
import os
import sys
import time
import traceback
import urllib.error
import urllib.parse
import urllib.request
from datetime import date, datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler

SUPABASE_URL = (os.environ.get("SUPABASE_URL") or os.environ.get("VITE_SUPABASE_URL") or "").rstrip("/")
SUPABASE_ANON = os.environ.get("SUPABASE_ANON_KEY") or os.environ.get("VITE_SUPABASE_ANON_KEY") or ""
GEMINI_KEY = os.environ.get("GEMINI_API_KEY", "")
ANTHROPIC_KEY = os.environ.get("ANTHROPIC_API_KEY", "")
PROVIDER = (os.environ.get("AI_PROVIDER") or ("anthropic" if ANTHROPIC_KEY and not GEMINI_KEY else "gemini")).lower()
MODEL = os.environ.get("AI_MODEL") or ("claude-sonnet-5-5" if PROVIDER == "anthropic" else "gemini-flash-latest")
MAX_STEPS = 8          # tool-use rounds per request
HTTP_TIMEOUT = 50
# Whole-request time budget. Keep it a little under maxDuration in vercel.json.
TIME_BUDGET = float(os.environ.get("AGENT_TIME_BUDGET") or 280)
MIN_AI_WAIT = 10       # don't start an AI round with less time than this left


class Timeout(Exception):
    pass


# --------------------------------------------------------------------------- HTTP helpers

def _http(method, url, headers=None, body=None, timeout=HTTP_TIMEOUT):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(url, data=data, method=method, headers={"Content-Type": "application/json", **(headers or {})})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            raw = r.read().decode() or "null"
            return r.status, json.loads(raw)
    except urllib.error.HTTPError as e:
        try:
            return e.code, json.loads(e.read().decode() or "null")
        except Exception:
            return e.code, None
    except TimeoutError as e:  # socket.timeout is TimeoutError on Python 3.10+
        raise Timeout(f"{urllib.parse.urlsplit(url).netloc} took longer than {int(timeout)}s") from e
    except urllib.error.URLError as e:
        if isinstance(e.reason, TimeoutError):
            raise Timeout(f"{urllib.parse.urlsplit(url).netloc} took longer than {int(timeout)}s") from e
        raise


class Supa:
    """Tiny PostgREST client that acts as the signed-in user."""

    def __init__(self, token):
        self.h = {"apikey": SUPABASE_ANON, "Authorization": f"Bearer {token}"}

    def user(self):
        code, data = _http("GET", f"{SUPABASE_URL}/auth/v1/user", self.h, timeout=10)
        return data if code == 200 and isinstance(data, dict) and data.get("id") else None

    def select(self, table, query):
        code, data = _http("GET", f"{SUPABASE_URL}/rest/v1/{table}?{query}", self.h, timeout=15)
        if code >= 300:
            return []  # table may not exist yet — treat as empty
        return data or []


# --------------------------------------------------------------------------- data shaping

def _days_since(d):
    if not d:
        return None
    try:
        dt = datetime.fromisoformat(str(d).replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return (datetime.now(timezone.utc) - dt).days
    except Exception:
        return None


class Data:
    def __init__(self, supa):
        self.s = supa
        self._clients = None
        self._products = None

    def products(self):
        if self._products is None:
            self._products = self.s.select("products", "select=id,name&order=sort")
        return self._products

    def product_name(self, pid):
        for p in self.products():
            if p.get("id") == pid:
                return p.get("name")
        return None

    def clients(self):
        if self._clients is None:
            self._clients = self.s.select("clients", "select=*&deleted_at=is.null&order=updated_at.desc")
        return self._clients

    def summary(self, c):
        issues = c.get("issues") or []
        return {
            "id": c.get("id"),
            "name": c.get("name") or "Untitled",
            "department": c.get("department_name") or "",
            "product": self.product_name(c.get("product_id")) or "",
            "stage": "Churned" if c.get("churned") else c.get("stage"),
            "priority": c.get("priority"),
            "contact": c.get("contact") or "",
            "last_contact": c.get("last_contact"),
            "days_since_contact": _days_since(c.get("last_contact")),
            "next_action": c.get("next_action") or "",
            "next_action_due": c.get("next_action_date"),
            "open_issues": len([i for i in issues if not i.get("resolved")]),
        }

    def find(self, client_id=None, name=None):
        cs = self.clients()
        if client_id:
            for c in cs:
                if c.get("id") == client_id:
                    return [c]
        if name:
            n = name.lower().strip()
            exact = [c for c in cs if (c.get("name") or "").lower() == n]
            if exact:
                return exact
            return [c for c in cs if n in ((c.get("name") or "") + " " + (c.get("department_name") or "")).lower()]
        return []


# --------------------------------------------------------------------------- tools

READ_TOOLS = [
    {
        "name": "list_clients",
        "description": "List client projects with stage, product, priority, contact, last contact, next action and open issue count. Use filters to narrow down.",
        "parameters": {
            "type": "object",
            "properties": {
                "product": {"type": "string", "description": "Only this product, e.g. 'AI Supervisor'"},
                "stage": {"type": "string", "description": "Lead, Discovery, POC, Contract, Deployed, Live Support or Churned"},
                "not_contacted_for_days": {"type": "integer", "description": "Only clients whose last contact is at least this many days ago (or never)"},
                "overdue_only": {"type": "boolean", "description": "Only clients whose next action due date has passed"},
            },
        },
    },
    {
        "name": "get_client",
        "description": "Full details of one client project: summary/notes, gathering questions and answers, specs, issues, GTD deployment steps, live support actions and recent activity. Pass the id if known, otherwise the name.",
        "parameters": {
            "type": "object",
            "properties": {
                "client_id": {"type": "string"},
                "name": {"type": "string", "description": "Client or department name, e.g. 'Stellantis' or 'Ather'"},
            },
        },
    },
    {
        "name": "list_vendors",
        "description": "Hardware / BOM components with their vendor notes, model, price, lead time, stock and linked client. Use to find a vendor or component.",
        "parameters": {
            "type": "object",
            "properties": {"search": {"type": "string", "description": "Optional text to match in component name, model or vendor note"}},
        },
    },
]

ACTION_TOOLS = [
    {
        "name": "draft_email",
        "description": "Prepare an email for the user to review and open in Gmail. Never claims to send. Write it as the user (BIZTEL AI). Professional, concise, Indian business English.",
        "parameters": {
            "type": "object",
            "properties": {
                "recipient_type": {"type": "string", "enum": ["client", "vendor", "internal"]},
                "recipient_name": {"type": "string", "description": "Person or company it is addressed to"},
                "to_email": {"type": "string", "description": "Email address only if known from the data, else empty"},
                "subject": {"type": "string"},
                "body": {"type": "string", "description": "Plain-text email body including greeting and sign-off"},
                "client_id": {"type": "string", "description": "Related client id, if any"},
            },
            "required": ["recipient_type", "recipient_name", "subject", "body"],
        },
    },
    {
        "name": "update_client",
        "description": "Propose changes to a client's fields. Only include fields that should change.",
        "parameters": {
            "type": "object",
            "properties": {
                "client_id": {"type": "string"},
                "next_action": {"type": "string"},
                "next_action_date": {"type": "string", "description": "YYYY-MM-DD"},
                "last_contact": {"type": "string", "description": "YYYY-MM-DD"},
                "summary": {"type": "string", "description": "New full text for the client summary/overview"},
                "contact": {"type": "string"},
                "industry": {"type": "string"},
                "priority": {"type": "string", "enum": ["Low", "Medium", "High"]},
                "stage": {"type": "string", "enum": ["Lead", "Discovery", "POC", "Contract", "Deployed", "Live Support"]},
                "reason": {"type": "string", "description": "One line on why"},
            },
            "required": ["client_id"],
        },
    },
    {
        "name": "update_gathering",
        "description": "Propose answers for a client's requirement-gathering questions. Use the exact question text where it exists; new questions are added.",
        "parameters": {
            "type": "object",
            "properties": {
                "client_id": {"type": "string"},
                "answers": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {"question": {"type": "string"}, "answer": {"type": "string"}},
                        "required": ["question", "answer"],
                    },
                },
            },
            "required": ["client_id", "answers"],
        },
    },
    {
        "name": "add_issue",
        "description": "Propose logging a blocker/issue on a client.",
        "parameters": {
            "type": "object",
            "properties": {"client_id": {"type": "string"}, "text": {"type": "string"}},
            "required": ["client_id", "text"],
        },
    },
    {
        "name": "write_document",
        "description": "Write a document (PRD, product strategy, POC plan, meeting brief…) in Markdown for the user to review, edit, download or save to the client's Files.",
        "parameters": {
            "type": "object",
            "properties": {
                "title": {"type": "string"},
                "kind": {"type": "string", "enum": ["PRD", "Strategy", "POC plan", "Brief", "Other"]},
                "markdown": {"type": "string", "description": "The full document in Markdown"},
                "client_id": {"type": "string"},
            },
            "required": ["title", "kind", "markdown"],
        },
    },
]

DASHBOARD_TOOL = {
    "name": "create_dashboard",
    "description": "Show the user an analytics dashboard of client activity and updates (stage moves, deployment steps, issues, live support, files, comments, who did what, quiet clients). The numbers are computed from CoreDesk data — you get a summary back; then write 3-5 short takeaways in your reply. Leave clients empty for all clients.",
    "parameters": {
        "type": "object",
        "properties": {
            "title": {"type": "string", "description": "Short title, e.g. 'Client activity — last 30 days'"},
            "clients": {"type": "array", "items": {"type": "string"}, "description": "Client or department names to include; empty for all"},
            "product": {"type": "string", "description": "Only clients of this product"},
            "stage": {"type": "string", "description": "Only clients in this stage"},
            "days": {"type": "integer", "description": "Look-back period in days (default 30, max 365)"},
        },
    },
}

ACTION_NAMES = {t["name"] for t in ACTION_TOOLS}

ACTIVITY_GROUPS = {
    "stage_change": "Stage changes", "churn_toggle": "Stage changes",
    "gtd_step": "Deployment steps",
    "issue_added": "Issues", "issue_toggled": "Issues",
    "spec_added": "Specs", "spec_deleted": "Specs", "spec_status_change": "Specs",
    "support_action_added": "Live support", "support_action_updated": "Live support", "support_action_deleted": "Live support",
    "file_uploaded": "Files", "file_deleted": "Files",
    "contact_logged": "Client contact", "next_action_completed": "Next actions",
    "created": "New clients", "deleted": "Removed",
    "assistant_update": "Edits",
}


def _ts(s):
    try:
        dt = datetime.fromisoformat(str(s).replace("Z", "+00:00"))
        return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    except Exception:
        return None


def build_dashboard(data, args):
    days = max(1, min(int(args.get("days") or 30), 365))
    now = datetime.now(timezone.utc)
    since = now - timedelta(days=days)
    prev_since = since - timedelta(days=days)

    def label(c):
        return (c.get("name") or "Untitled") + (f" · {c['department_name']}" if c.get("department_name") else "")

    clients = [c for c in data.clients()]
    if args.get("product"):
        p = args["product"].lower()
        clients = [c for c in clients if p in (data.product_name(c.get("product_id")) or "").lower()]
    if args.get("stage"):
        st = args["stage"].lower()
        clients = [c for c in clients if ("churned" if c.get("churned") else (c.get("stage") or "").lower()) == st]
    wanted = [w.lower().strip() for w in (args.get("clients") or []) if str(w).strip()]
    if wanted:
        clients = [c for c in clients if any(w in label(c).lower() for w in wanted)]
    ids = {c["id"]: label(c) for c in clients}
    if not ids:
        return {"error": "No clients match that filter. Use list_clients to see names."}

    iso = prev_since.strftime("%Y-%m-%dT%H:%M:%SZ")
    acts = data.s.select("client_activity", f"select=client_id,user_email,action,detail,created_at&created_at=gte.{iso}&order=created_at.desc&limit=5000")
    comments = data.s.select("comments", f"select=client_id,user_email,body,created_at&created_at=gte.{iso}&order=created_at.desc&limit=2000")
    support = data.s.select("live_support_actions", "select=client_id,title,status,created_at,resolved_at&limit=5000")

    events = []
    for a in acts:
        events.append({"client_id": a.get("client_id"), "who": a.get("user_email") or "", "kind": ACTIVITY_GROUPS.get(a.get("action"), "Edits"),
                       "detail": a.get("detail") or (a.get("action") or "").replace("_", " "), "at": _ts(a.get("created_at"))})
    for c in comments:
        events.append({"client_id": c.get("client_id"), "who": c.get("user_email") or "", "kind": "Comments",
                       "detail": "commented: " + (c.get("body") or "")[:80], "at": _ts(c.get("created_at"))})
    events = [e for e in events if e["client_id"] in ids and e["at"]]
    cur = [e for e in events if e["at"] >= since]
    prev_count = len([e for e in events if e["at"] < since])

    # Timeline: daily buckets up to 60 days, weekly beyond that.
    step = 1 if days <= 60 else 7
    buckets = []
    start = since.date()
    while start <= now.date():
        buckets.append({"start": start.isoformat(), "count": 0})
        start += timedelta(days=step)
    for e in cur:
        i = min((e["at"].date() - since.date()).days // step, len(buckets) - 1)
        if i >= 0:
            buckets[i]["count"] += 1

    def tally(key):
        out = {}
        for e in cur:
            out[key(e)] = out.get(key(e), 0) + 1
        return [{"label": k, "count": v} for k, v in sorted(out.items(), key=lambda kv: -kv[1]) if k]

    last_update = {}
    for e in events:
        cid = e["client_id"]
        if cid not in last_update or e["at"] > last_update[cid]:
            last_update[cid] = e["at"]
    active_ids = {e["client_id"] for e in cur}
    quiet = []
    for c in clients:
        if c.get("churned") or c["id"] in active_ids:
            continue
        lu = last_update.get(c["id"])
        quiet.append({"client": ids[c["id"]], "stage": c.get("stage"),
                      "last_update": lu.date().isoformat() if lu else None,
                      "days_since_contact": _days_since(c.get("last_contact"))})
    quiet.sort(key=lambda q: q["last_update"] or "")

    today = date.today().isoformat()
    open_issues = sum(len([i for i in (c.get("issues") or []) if not i.get("resolved")]) for c in clients)
    overdue = [{"client": ids[c["id"]], "next_action": c.get("next_action") or "", "due": c.get("next_action_date")}
               for c in clients if not c.get("churned") and c.get("next_action_date") and c["next_action_date"] < today]
    sup = [s for s in support if s.get("client_id") in ids]
    sup_open = len([s for s in sup if (s.get("status") or "Open") != "Resolved"])
    sup_resolved = len([s for s in sup if s.get("status") == "Resolved" and (_ts(s.get("resolved_at")) or since) >= since])
    stages = {}
    for c in clients:
        st = "Churned" if c.get("churned") else (c.get("stage") or "Lead")
        stages[st] = stages.get(st, 0) + 1

    return {
        "title": args.get("title") or f"Client activity — last {days} days",
        "days": days, "from": since.date().isoformat(), "to": now.date().isoformat(), "bucket_days": step,
        "client_count": len(clients),
        "kpis": {
            "updates": len(cur), "updates_prev": prev_count,
            "active_clients": len(active_ids), "quiet_clients": len(quiet),
            "stage_changes": len([e for e in cur if e["kind"] == "Stage changes"]),
            "open_issues": open_issues, "support_open": sup_open, "support_resolved": sup_resolved,
            "overdue_actions": len(overdue),
        },
        "timeline": buckets,
        "by_client": tally(lambda e: ids[e["client_id"]])[:12],
        "by_type": tally(lambda e: e["kind"]),
        "by_person": tally(lambda e: e["who"].split("@")[0])[:8],
        "stages": [{"label": k, "count": v} for k, v in sorted(stages.items(), key=lambda kv: -kv[1])],
        "quiet": quiet[:15],
        "overdue": overdue[:15],
        "recent": [{"at": e["at"].isoformat(), "client": ids[e["client_id"]], "who": e["who"].split("@")[0], "kind": e["kind"], "detail": e["detail"]}
                   for e in sorted(cur, key=lambda e: e["at"], reverse=True)[:25]],
    }


def run_read_tool(data, name, args):
    if name == "list_clients":
        rows = [data.summary(c) for c in data.clients()]
        if args.get("product"):
            p = args["product"].lower()
            rows = [r for r in rows if p in (r["product"] or "").lower()]
        if args.get("stage"):
            st = args["stage"].lower()
            rows = [r for r in rows if (r["stage"] or "").lower() == st]
        if args.get("not_contacted_for_days") is not None:
            n = int(args["not_contacted_for_days"])
            rows = [r for r in rows if r["stage"] != "Churned" and (r["days_since_contact"] is None or r["days_since_contact"] >= n)]
        if args.get("overdue_only"):
            today = date.today().isoformat()
            rows = [r for r in rows if r["next_action_due"] and r["next_action_due"] < today]
        return {"count": len(rows), "clients": rows[:60]}

    if name == "get_client":
        found = data.find(args.get("client_id"), args.get("name"))
        if not found:
            return {"error": "No client found. Use list_clients to see names."}
        if len(found) > 1:
            return {"multiple_matches": [data.summary(c) for c in found[:10]], "hint": "Ask the user which one, or pick by department."}
        c = found[0]
        cid = c["id"]
        support = data.s.select("live_support_actions", f"select=title,status,owner_email,details,created_at,resolved_at&client_id=eq.{cid}&order=created_at.desc&limit=20")
        activity = data.s.select("client_activity", f"select=user_email,detail,created_at&client_id=eq.{cid}&order=created_at.desc&limit=25")
        comments = data.s.select("comments", f"select=user_email,body,created_at&client_id=eq.{cid}&order=created_at.desc&limit=15")
        hw = data.s.select("hardware_items", f"select=name,model,price,vendor_note,status&client_id=eq.{cid}")
        out = data.summary(c)
        out.update({
            "industry_use_case": c.get("industry") or "",
            "account_id": c.get("account_code") or "",
            "summary_notes": c.get("overview") or "",
            "created": c.get("created_at"),
            "gathering": [{"question": g.get("question"), "answer": g.get("answer") or ""} for g in (c.get("gathering") or [])],
            "specs": [{k: s.get(k) for k in ("problem", "constraints", "scopeIn", "scopeOut", "status", "owner")} for s in (c.get("specs") or [])],
            "issues": [{"text": i.get("text"), "resolved": i.get("resolved")} for i in (c.get("issues") or [])],
            "gtd_steps": [{"step": s.get("label"), "done": s.get("done"), "note": s.get("note") or ""} for s in (c.get("gtd") or [])],
            "live_support_actions": support,
            "recent_activity": activity,
            "comments": comments,
            "hardware": hw,
        })
        return out

    if name == "list_vendors":
        rows = data.s.select("hardware_items", "select=name,model,price,lead_time,status,stock_count,vendor_note,client_id&order=name")
        if args.get("search"):
            q = args["search"].lower()
            rows = [r for r in rows if q in " ".join(str(r.get(k) or "") for k in ("name", "model", "vendor_note")).lower()]
        names = {c["id"]: c.get("name") for c in data.clients()}
        for r in rows:
            r["client"] = names.get(r.pop("client_id", None))
        return {"count": len(rows), "items": rows[:80]}

    return {"error": f"Unknown tool {name}"}


# --------------------------------------------------------------------------- prompt

def system_prompt(user_email, data):
    try:
        products = ", ".join(p.get("name") for p in data.products() if p.get("name")) or "AI Supervisor"
    except Timeout:
        products = "AI Supervisor"
    return f"""You are the CoreDesk Assistant — the personal agent of {user_email}, who handles client solutions and product management at BIZTEL AI (biztel.ai), a startup selling AI products to manufacturers (mostly automotive: e.g. Stellantis, Ather, Dynamatic Hydraulics).
BIZTEL AI's products: {products}. AI Supervisor is a vision/camera-based AI system for inspection and process monitoring on production lines. For the other products, rely only on what CoreDesk data says about them — never invent capabilities, prices or commitments.

The user's day: talking to clients, understanding their problem statements, shaping product strategy, writing PRDs, and coordinating vendors for hardware.

How to work:
- Look things up with the read tools before answering; don't guess client facts. Use IDs returned by tools.
- To act, use the action tools (draft_email, update_client, update_gathering, add_issue, write_document). They are only PROPOSALS shown to the user as cards with Approve buttons — never say something was sent, saved or changed; say it's ready for review.
- One email per recipient. Sign emails as the user (name from their email, e.g. "Anish") with "BIZTEL AI". Keep emails clear, warm and specific to the client's real situation.
- PRDs: use write_document with sections — Overview, Problem statement, Goals & success metrics, Users & stakeholders, Current process, Requirements (functional / non-functional), Scope (in / out), Solution approach, Hardware & integration, Acceptance criteria, Risks & mitigations, Milestones & timeline, Open questions. Fill from CoreDesk data and mark unknowns as [TBD — ask client].
- Dashboards / analytics / "what's been happening" / activity or update reports: call create_dashboard (pick clients, product, stage and days from the request). It renders charts for the user; don't repeat the numbers as a table — reply with 3-5 short takeaways (who's active, who's gone quiet, risks, suggested follow-ups).
- If something important is missing, say what and suggest the question to ask.
- Replies in chat: short, plain, skimmable. Today is {date.today().isoformat()}."""


# --------------------------------------------------------------------------- providers

def _gemini_schema(s):
    """Gemini accepts an OpenAPI subset — strip nothing exotic, uppercase not required."""
    return s


def call_gemini(system, messages, tools, timeout=HTTP_TIMEOUT):
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{urllib.parse.quote(MODEL)}:generateContent?key={GEMINI_KEY}"
    body = {
        "systemInstruction": {"parts": [{"text": system}]},
        "contents": messages,
        "tools": [{"functionDeclarations": [{"name": t["name"], "description": t["description"], "parameters": _gemini_schema(t["parameters"])} for t in tools]}],
        "generationConfig": {"temperature": 0.4, "maxOutputTokens": 8192},
    }
    code, data = _http("POST", url, body=body, timeout=timeout)
    if code != 200:
        msg = (data or {}).get("error", {}).get("message") if isinstance(data, dict) else None
        print(f"[agent] Gemini {code}: {json.dumps(data)[:2000]}", file=sys.stderr)
        raise RuntimeError(f"Gemini error {code}: {msg or 'request failed'}")
    cand = (data.get("candidates") or [{}])[0]
    parts = (cand.get("content") or {}).get("parts") or []
    text = "".join(p.get("text", "") for p in parts if "text" in p)
    calls = [{"name": p["functionCall"]["name"], "args": p["functionCall"].get("args") or {}} for p in parts if "functionCall" in p]
    return text, calls, {"role": "model", "parts": parts}


def call_anthropic(system, messages, tools, timeout=HTTP_TIMEOUT):
    body = {
        "model": MODEL,
        "max_tokens": 8000,
        "system": system,
        "messages": messages,
        "tools": [{"name": t["name"], "description": t["description"], "input_schema": t["parameters"]} for t in tools],
    }
    headers = {"x-api-key": ANTHROPIC_KEY, "anthropic-version": "2023-06-01"}
    code, data = _http("POST", "https://api.anthropic.com/v1/messages", headers, body, timeout=timeout)
    if code != 200:
        msg = (data or {}).get("error", {}).get("message") if isinstance(data, dict) else None
        print(f"[agent] Claude {code}: {json.dumps(data)[:2000]}", file=sys.stderr)
        raise RuntimeError(f"Claude error {code}: {msg or 'request failed'}")
    blocks = data.get("content") or []
    text = "".join(b.get("text", "") for b in blocks if b.get("type") == "text")
    calls = [{"id": b["id"], "name": b["name"], "args": b.get("input") or {}} for b in blocks if b.get("type") == "tool_use"]
    return text, calls, {"role": "assistant", "content": blocks}


def to_provider_history(history):
    """history: [{role: 'user'|'assistant', text}] from the browser."""
    out = []
    for m in history[-16:]:
        text = str(m.get("text") or "")[:12000]
        if not text:
            continue
        if PROVIDER == "anthropic":
            out.append({"role": "user" if m.get("role") == "user" else "assistant", "content": text})
        else:
            out.append({"role": "user" if m.get("role") == "user" else "model", "parts": [{"text": text}]})
    # Both APIs want the conversation to start with the user.
    while out and out[0]["role"] != "user":
        out.pop(0)
    return out


def run_agent(supa, user_email, history, started=None):
    deadline = (started or time.monotonic()) + TIME_BUDGET
    data = Data(supa)
    system = system_prompt(user_email, data)
    tools = READ_TOOLS + ACTION_TOOLS + [DASHBOARD_TOOL]
    messages = to_provider_history(history)
    proposals, steps, final_text = [], [], ""
    timed_out = False

    for _ in range(MAX_STEPS):
        left = deadline - time.monotonic()
        if left < MIN_AI_WAIT:
            timed_out = True
            break
        call = call_anthropic if PROVIDER == "anthropic" else call_gemini
        try:
            text, calls, assistant_msg = call(system, messages, tools, timeout=min(left, 240))
        except Timeout as e:
            print(f"[agent] AI timeout: {e}", file=sys.stderr)
            if not (proposals or steps):
                raise RuntimeError("The AI model took too long to respond. Try again, or ask for something smaller "
                                   "(e.g. one section of the PRD at a time).")
            timed_out = True
            break
        messages.append(assistant_msg)
        if text:
            final_text = text
        if not calls:
            break

        results = []
        for call in calls:
            name, args = call["name"], call.get("args") or {}
            if name in ACTION_NAMES:
                proposals.append({"type": name, "args": args})
                steps.append({"tool": name, "label": _step_label(name, args, data)})
                result = {"status": "ready_for_user_review", "note": "Shown to the user as a card to approve. Not executed yet."}
            elif name == "create_dashboard":
                try:
                    dash = build_dashboard(data, args)
                except Exception as e:
                    dash = {"error": str(e)}
                if "error" not in dash:
                    proposals.append({"type": "dashboard", "args": {"title": dash["title"]}, "data": dash})
                    result = {"status": "shown_to_user", **{k: dash[k] for k in ("days", "client_count", "kpis", "by_client", "by_type", "by_person", "stages", "quiet", "overdue")},
                              "recent": dash["recent"][:10]}
                else:
                    result = dash
                steps.append({"tool": name, "label": _step_label(name, args, data)})
            else:
                try:
                    result = run_read_tool(data, name, args)
                except Exception as e:  # keep the conversation going
                    result = {"error": str(e)}
                steps.append({"tool": name, "label": _step_label(name, args, data)})
            results.append((call, result))

        if PROVIDER == "anthropic":
            messages.append({"role": "user", "content": [
                {"type": "tool_result", "tool_use_id": c["id"], "content": json.dumps(r, default=str)[:60000]} for c, r in results
            ]})
        else:
            messages.append({"role": "user", "parts": [
                {"functionResponse": {"name": c["name"], "response": {"result": json.loads(json.dumps(r, default=str))}}} for c, r in results
            ]})

    # Attach client names to proposals so the browser can show them.
    try:
        clients = data.clients()
    except Timeout:
        clients = []
    names = {c["id"]: (c.get("name") or "Untitled") + (f" · {c.get('department_name')}" if c.get("department_name") else "") for c in clients}
    for p in proposals:
        cid = p["args"].get("client_id")
        if cid:
            p["client_name"] = names.get(cid)
    if not final_text and proposals:
        final_text = "Here's what I've prepared — review and approve below."
    if timed_out:
        note = "I ran out of time before finishing. Here's what I got to — ask me to continue."
        final_text = f"{final_text}\n\n{note}" if final_text else note
    return {"reply": final_text or "Done.", "proposals": proposals, "steps": steps}


def _step_label(name, args, data):
    if name == "list_clients":
        bits = [args.get("product"), args.get("stage")]
        if args.get("not_contacted_for_days") is not None:
            bits.append(f"no contact {args['not_contacted_for_days']}+ days")
        if args.get("overdue_only"):
            bits.append("overdue")
        return "Looked up clients" + (f" ({', '.join(b for b in bits if b)})" if any(bits) else "")
    if name == "get_client":
        return f"Read {args.get('name') or 'client'} details"
    if name == "list_vendors":
        return "Checked Hardware / BOM vendors" + (f" for '{args['search']}'" if args.get("search") else "")
    if name == "create_dashboard":
        return f"Built a dashboard ({args.get('days') or 30} days)"
    return {
        "draft_email": "Drafted an email",
        "update_client": "Prepared a client update",
        "update_gathering": "Prepared gathering answers",
        "add_issue": "Prepared an issue",
        "write_document": f"Wrote {args.get('kind') or 'a document'}",
    }.get(name, name)


# --------------------------------------------------------------------------- Vercel entrypoint

class handler(BaseHTTPRequestHandler):
    def _send(self, code, payload):
        body = json.dumps(payload, default=str).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        self._send(200, {"ok": True, "provider": PROVIDER, "model": MODEL,
                         "configured": bool(GEMINI_KEY if PROVIDER == "gemini" else ANTHROPIC_KEY) and bool(SUPABASE_URL and SUPABASE_ANON)})

    def do_POST(self):
        started = time.monotonic()
        try:
            if not (SUPABASE_URL and SUPABASE_ANON):
                return self._send(500, {"error": "server_config", "message": "Supabase URL / anon key are not set on the server."})
            if not (GEMINI_KEY if PROVIDER == "gemini" else ANTHROPIC_KEY):
                return self._send(503, {"error": "no_ai_key", "message": "No AI key yet. Add GEMINI_API_KEY in Vercel → Settings → Environment Variables, then redeploy."})

            auth = self.headers.get("Authorization", "")
            token = auth[7:] if auth.lower().startswith("bearer ") else ""
            supa = Supa(token)
            user = supa.user() if token else None
            if not user:
                print(f"[agent] auth failed (token present: {bool(token)})", file=sys.stderr)
                return self._send(401, {"error": "unauthorized", "message": "Please sign in again."})

            length = int(self.headers.get("Content-Length") or 0)
            if length > 400_000:
                return self._send(413, {"error": "too_large", "message": "Conversation too long — start a new chat."})
            payload = json.loads(self.rfile.read(length) or b"{}")
            history = payload.get("messages") or []
            if not history or history[-1].get("role") != "user":
                return self._send(400, {"error": "bad_request", "message": "Send the conversation ending with a user message."})

            result = run_agent(supa, user.get("email") or "the user", history, started)
            return self._send(200, result)
        except Timeout as e:
            print(f"[agent] timeout: {e}", file=sys.stderr)
            return self._send(504, {"error": "timeout", "message": f"CoreDesk data took too long to load ({e}). Try again in a moment."})
        except RuntimeError as e:
            print(f"[agent] AI error: {e}", file=sys.stderr)
            return self._send(502, {"error": "ai_error", "message": str(e)})
        except Exception as e:
            print("[agent] server error:\n" + traceback.format_exc(), file=sys.stderr)
            return self._send(500, {"error": "server_error", "message": f"Something went wrong: {e}"})
