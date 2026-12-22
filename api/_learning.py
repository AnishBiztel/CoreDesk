"""
Learning memory for the CoreDesk Assistant.

The AI model never changes. Instead CoreDesk remembers what the team approved and corrected, and hands
the relevant parts back to the model on every task:

  * lessons   — short rules learned from corrections ("Torque comes from the tool, not vision").
                Active ones go into the agent's instructions; the closest in meaning when there are many.
  * examples  — approved work (locked specs / architectures, saved documents, emails). The agent looks up
                the most similar ones before drafting, and follows their structure and depth.
  * feedback / corrections — raw material. An admin turns them into suggested lessons with one click.

Everything runs as the signed-in user, so Row Level Security decides who may approve or delete.
The leading underscore keeps Vercel from turning this file into its own endpoint.
"""
import json
import re
from datetime import datetime, timezone

STAGES = ["General", "Requirements", "Approach", "Proposal", "POC", "Quote", "Vendors", "Emails"]
EXAMPLE_KINDS = {"problem": "Problem spec", "architecture": "Architecture", "document": "Document", "email": "Email"}
MAX_PROMPT_LESSONS = 25        # lessons put into the instructions per request
LESSON_MAX_CHARS = 600
EXAMPLE_TEXT_LIMIT = 20000     # stored
EXAMPLE_READ_LIMIT = 6000      # handed to the agent per example
UUID_RE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", re.I)

LESSON_TOOL = {
    "name": "propose_lesson",
    "description": "Propose saving a LESSON the Assistant should follow in all future work. Use it when the user corrects you "
                   "or states a rule, preference, standard or BIZTEL practice that applies beyond this one answer "
                   "(e.g. 'torque checks come from the tool, not vision', 'always quote prices excluding GST'). "
                   "Not for one-off facts about a client — those go in update_client / update_gathering. "
                   "Shown to the user as a card; saved only when they click Save.",
    "parameters": {
        "type": "object",
        "properties": {
            "text": {"type": "string", "description": "One short, general, actionable sentence (max ~220 characters)"},
            "stage": {"type": "string", "enum": STAGES, "description": "Which part of the work it applies to"},
            "client_id": {"type": "string", "description": "Only if the rule is about one client (e.g. their standards); else empty"},
            "why": {"type": "string", "description": "What the user said that taught this"},
        },
        "required": ["text", "stage"],
    },
}

EXAMPLES_TOOL = {
    "name": "find_past_examples",
    "description": "Find BIZTEL's past APPROVED work most similar to the task: locked Problem specs, locked architectures, "
                   "saved documents (proposals, PRDs, POC plans) and emails the team approved. Call it before drafting a "
                   "spec, an architecture or a proposal / PRD / POC plan, and follow their structure, depth and wording. "
                   "Never copy another client's facts.",
    "parameters": {
        "type": "object",
        "properties": {
            "kind": {"type": "string", "enum": list(EXAMPLE_KINDS), "description": "Which kind of work"},
            "query": {"type": "string", "description": "What the task is about, e.g. 'bearing presence check on gearbox assembly line'"},
            "exclude_client_id": {"type": "string", "description": "Optional: skip this client's own work"},
        },
        "required": ["kind", "query"],
    },
}


def clean_text(s, limit):
    return re.sub(r"\s+", " ", str(s or "")).strip()[:limit]


class Learning:
    """Reads and writes the learning tables through the knowledge base's REST + embedding helpers."""

    def __init__(self, kb):
        self.kb = kb
        self.s = kb.s

    # ---- reading

    def lessons_for(self, query):
        """Active lessons for this request: all of them while there are few, else the closest in meaning."""
        few = self.s.select("agent_lessons", f"select=id,text,stage,client_id,uses&status=eq.active"
                                             f"&order=uses.desc,created_at.desc&limit={MAX_PROMPT_LESSONS + 1}")
        if len(few) <= MAX_PROMPT_LESSONS or not (query or "").strip():
            return few[:MAX_PROMPT_LESSONS]
        try:
            vec = self.kb.embed([query[:4000]], task="RETRIEVAL_QUERY")[0]
        except Exception:
            vec = None
        rows = self.kb._rest("POST", "rpc/match_lessons", {"query_embedding": vec, "match_count": MAX_PROMPT_LESSONS},
                             prefer=None, timeout=15)
        return rows or few[:MAX_PROMPT_LESSONS]

    def bump(self, ids):
        if ids:
            self.kb._rest("POST", "rpc/bump_lessons", {"ids": list(ids)}, prefer=None, timeout=10)

    def find_examples(self, kind, query, exclude_client=None, limit=2):
        kind = kind if kind in EXAMPLE_KINDS else None
        exclude = exclude_client if exclude_client and UUID_RE.match(str(exclude_client)) else None
        try:
            vec = self.kb.embed([(query or kind or "example")[:4000]], task="RETRIEVAL_QUERY")[0]
            rows = self.kb._rest("POST", "rpc/match_examples", {"query_embedding": vec, "filter_kind": kind,
                                                               "match_count": limit, "exclude_client": exclude},
                                 prefer=None, timeout=15)
        except Exception:
            # Meaning search unavailable (busy / not set up): fall back to the newest ones.
            q = "select=id,kind,client_id,title,text,created_by_email,created_at&order=created_at.desc&limit=" + str(limit)
            if kind:
                q += f"&kind=eq.{kind}"
            if exclude:
                q += f"&client_id=neq.{exclude}"
            rows = self.s.select("agent_examples", q)
        return rows or []

    # ---- writing

    def add_lesson(self, p, email, is_admin):
        text = clean_text(p.get("text"), LESSON_MAX_CHARS)
        if len(text) < 5:
            return {"error": "bad_lesson", "message": "Write the lesson as one clear sentence."}
        stage = p.get("stage") if p.get("stage") in STAGES else "General"
        cid = p.get("client_id") if p.get("client_id") and UUID_RE.match(str(p["client_id"])) else None
        source = p.get("source") if p.get("source") in ("chat", "edits", "feedback", "manual") else "chat"
        dup = self._duplicate(text)
        if dup:
            return {"duplicate": True, "lesson": dup,
                    "message": "A lesson like this is already saved." + ("" if dup.get("status") == "active" else " It's waiting for an admin.")}
        status = "active" if is_admin and not p.get("propose_only") else "proposed"
        row = {"text": text, "stage": stage, "client_id": cid, "status": status, "source": source,
               "why": clean_text(p.get("why"), 400), "evidence": p.get("evidence") if isinstance(p.get("evidence"), dict) else {},
               "created_by_email": email, "approved_by_email": email if status == "active" else "",
               "embedding": self._embed_one(text)}
        out = self.kb._rest("POST", "agent_lessons", row, prefer="return=representation")
        saved = (out or [{}])[0]
        saved.pop("embedding", None)
        return {"lesson": saved, "status": status}

    def update_lesson(self, p, email):
        lid = str(p.get("id") or "")
        if not UUID_RE.match(lid):
            return {"error": "bad_request", "message": "Which lesson?"}
        patch = {"updated_at": datetime.now(timezone.utc).isoformat()}
        if "text" in p:
            text = clean_text(p.get("text"), LESSON_MAX_CHARS)
            if len(text) < 5:
                return {"error": "bad_lesson", "message": "Write the lesson as one clear sentence."}
            patch["text"] = text
            patch["embedding"] = self._embed_one(text)
        if p.get("stage") in STAGES:
            patch["stage"] = p["stage"]
        if p.get("status") in ("active", "retired", "proposed"):
            patch["status"] = p["status"]
            if p["status"] == "active":
                patch["approved_by_email"] = email
        out = self.kb._rest("PATCH", f"agent_lessons?id=eq.{lid}", patch, prefer="return=representation")
        if not out:
            return {"error": "not_allowed", "message": "Only admins can change lessons."}
        out[0].pop("embedding", None)
        return {"lesson": out[0]}

    def add_example(self, p, email):
        kind = p.get("kind")
        if kind not in EXAMPLE_KINDS:
            return {"error": "bad_request", "message": "Unknown kind of work."}
        text = str(p.get("text") or "").strip()[:EXAMPLE_TEXT_LIMIT]
        if len(text) < 40:
            return {"skipped": True}
        title = clean_text(p.get("title"), 200) or EXAMPLE_KINDS[kind]
        cid = p.get("client_id") if p.get("client_id") and UUID_RE.match(str(p["client_id"])) else None
        row = {"kind": kind, "client_id": cid, "ref": clean_text(p.get("ref"), 200) or None, "title": title, "text": text,
               "content": p.get("content") if isinstance(p.get("content"), dict) else {}, "created_by_email": email,
               "embedding": self._embed_one(f"{EXAMPLE_KINDS[kind]}: {title}\n{text[:7000]}")}
        try:
            self.kb._rest("POST", "agent_examples", row)
        except RuntimeError as e:
            if "409" in str(e) or "duplicate" in str(e).lower():
                return {"skipped": True, "reason": "already saved"}
            raise
        return {"saved": True}

    def suggest(self, ask_json, email):
        """Turn unreviewed corrections and 👎 comments into suggested lessons for an admin to approve."""
        corr = self.s.select("agent_corrections", "select=id,kind,title,before_text,after_text,chat_notes,change_ratio"
                                                  "&reviewed=eq.false&order=created_at.desc&limit=10")
        fb = self.s.select("agent_feedback", "select=id,question,answer,comment&reviewed=eq.false&rating=eq.-1"
                                             "&order=created_at.desc&limit=12")
        fb = [f for f in fb if (f.get("comment") or "").strip()]
        if not corr and not fb:
            return {"suggested": 0, "message": "Nothing new to learn from yet — edits to drafts and 👎 comments show up here."}
        existing = self.s.select("agent_lessons", "select=text&status=in.(active,proposed)&limit=150")
        parts = ["Lessons already saved (don't repeat them):"]
        parts += [f"- {x['text']}" for x in existing] or ["- (none)"]
        for i, c in enumerate(corr, 1):
            parts.append(f"\n### Correction c{i} — {EXAMPLE_KINDS.get(c.get('kind'), c.get('kind'))}: {c.get('title') or ''}")
            if (c.get("chat_notes") or "").strip():
                parts.append(f"What the user asked for in between:\n{c['chat_notes'][:1500]}")
            parts.append(f"BEFORE (the Assistant's draft):\n{(c.get('before_text') or '')[:3000]}")
            parts.append(f"AFTER (what the team approved):\n{(c.get('after_text') or '')[:3000]}")
        for i, f in enumerate(fb, 1):
            parts.append(f"\n### Feedback f{i} (thumbs down)\nQuestion: {(f.get('question') or '')[:800]}\n"
                         f"Answer given: {(f.get('answer') or '')[:1500]}\nWhat was wrong: {f.get('comment')[:600]}")
        system = ("You turn reviewers' corrections of an AI assistant into short reusable lessons. The assistant works for "
                  "BIZTEL AI, which builds vision / AI inspection and process-monitoring solutions for manufacturers: "
                  "requirements, solution approach and hardware architecture, proposals, POCs, BOMs and quotes, vendor emails.")
        prompt = ("\n".join(parts) + "\n\nWrite lessons ONLY for changes that show a reusable rule, preference or BIZTEL practice "
                  "that should apply to future work. Ignore one-off client facts, typo fixes and pure rewording. Each lesson: one "
                  "imperative sentence, specific, at most 220 characters. Don't repeat saved lessons. At most 8 lessons; an "
                  f"empty list is fine. stage must be one of {STAGES}.\n"
                  'Return JSON: {"lessons": [{"text": "...", "stage": "...", "from": ["c1", "f2"], "why": "what in the edit shows it"}]}')
        out = ask_json(system, prompt)
        made = 0
        for item in (out or {}).get("lessons") or []:
            if not isinstance(item, dict):
                continue
            src = item.get("from") or []
            r = self.add_lesson({"text": item.get("text"), "stage": item.get("stage"), "why": item.get("why"),
                                 "source": "feedback" if all(str(s).startswith("f") for s in src) and src else "edits",
                                 "evidence": {"from": src}, "propose_only": True}, email, is_admin=True)
            made += 1 if r.get("lesson") and not r.get("duplicate") else 0
        if corr:
            self.kb._rest("PATCH", "agent_corrections?id=in.(" + ",".join(c["id"] for c in corr) + ")", {"reviewed": True})
        if fb:
            self.kb._rest("PATCH", "agent_feedback?id=in.(" + ",".join(f["id"] for f in fb) + ")", {"reviewed": True})
        return {"suggested": made, "read": {"corrections": len(corr), "feedback": len(fb)},
                "message": f"{made} lesson{'' if made == 1 else 's'} suggested — approve the ones that are right." if made
                else "Read the recent edits and feedback; nothing in them looks like a reusable rule."}

    # ---- helpers

    def _embed_one(self, text):
        try:
            return self.kb.embed([text], task="RETRIEVAL_DOCUMENT")[0]
        except Exception:
            return None  # still saved; it just won't be ranked by meaning until edited

    def _duplicate(self, text):
        key = re.sub(r"\W+", " ", text.lower()).strip()
        for row in self.s.select("agent_lessons", "select=id,text,stage,status&status=in.(active,proposed)&limit=500"):
            if re.sub(r"\W+", " ", (row.get("text") or "").lower()).strip() == key:
                return row
        return None


def prompt_block(lessons, client_label):
    """The lessons as a block for the system prompt."""
    if not lessons:
        return ""
    lines = []
    for l in lessons:
        who = client_label(l.get("client_id")) if l.get("client_id") else ""
        lines.append(f"- [{l.get('stage') or 'General'}{' · only for ' + who if who else ''}] {l.get('text')}")
    return ("Lessons learned from BIZTEL's own reviews — the team approved these after correcting earlier work. Follow them; "
            "they override general knowledge (but not CoreDesk facts or the user's latest instruction). When one shaped your "
            "answer, you may say \"(team lesson)\".\n" + "\n".join(lines))


def example_result(rows, src, client_label):
    if not rows:
        return {"examples": [], "note": "No approved examples of this kind yet — draft from the rules and CoreDesk data."}
    out = []
    for r in rows:
        who = client_label(r.get("client_id")) if r.get("client_id") else ""
        title = f"Past approved {EXAMPLE_KINDS.get(r.get('kind'), 'work').lower()} · {r.get('title') or ''}"
        text = r.get("text") or ""
        out.append({"source": src.add("Past example", title, r.get("client_id"), who or None, text[:400]),
                    "kind": r.get("kind"), "title": r.get("title"), "client": who or None,
                    "approved_by": (r.get("created_by_email") or "").split("@")[0], "approved_on": str(r.get("created_at") or "")[:10],
                    "similarity": round(float(r["similarity"]), 2) if r.get("similarity") is not None else None,
                    "text": text[:EXAMPLE_READ_LIMIT] + ("\n[…]" if len(text) > EXAMPLE_READ_LIMIT else "")})
    return {"examples": out, "note": "Follow their structure, depth and style. Their facts belong to other clients — don't copy them."}


def parse_json(text):
    text = (text or "").strip()
    text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text)
    try:
        return json.loads(text)
    except Exception:
        m = re.search(r"\{.*\}", text, re.S)
        return json.loads(m.group(0)) if m else {}
