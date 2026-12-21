"""
Knowledge base for the CoreDesk Assistant — Stage 3 (RAG with meaning search).

How it works:
  1. SYNC (when data changes, not on every question): every client file and each part of a
     client record (summary, gathering Q&A, comments…) becomes a "source". New or changed
     sources are read (PDFs and images by Gemini), cut into overlapping chunks, embedded with
     Gemini's embedding model, and stored in Supabase (pgvector). Unchanged ones are skipped.
  2. SEARCH (each question): the question is embedded once, and Supabase returns the chunks
     closest in meaning, merged with plain word matches (hybrid search).

Everything runs as the signed-in user, so Row Level Security applies.
The leading underscore keeps Vercel from turning this file into its own endpoint.
"""
import base64
import hashlib
import json
import math
import re
import time
import urllib.parse
from concurrent.futures import ThreadPoolExecutor

EMBED_DIM = 768
CHUNK_SIZE = 1500          # characters per chunk (~350 tokens)
CHUNK_OVERLAP = 200        # carried into the next chunk so nothing is cut in half
MAX_CHUNKS_PER_SOURCE = 400
EXTRACTOR_VERSION = "2"  # 2: Excel keeps cell values and formulas    # bump to re-read every file after improving extraction

OFFICE_EXT = (".docx", ".pptx", ".xlsx", ".txt", ".md", ".csv", ".json", ".html", ".htm", ".doc")
PDF_EXT = (".pdf",)
IMAGE_EXT = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp"}
MAX_BYTES = {"office": 15_000_000, "pdf": 15_000_000, "image": 8_000_000}
LIBRARY_BUCKET = "knowledge-library"  # team reference documents (Settings → Knowledge library)

PDF_PROMPT = ("Extract ALL the text of this document in reading order, as Markdown. Keep headings, lists and tables "
              "(as Markdown tables). For each chart, drawing or photo write one line: [Figure: what it shows, with any "
              "numbers or labels]. Do not summarise, skip or add anything. Output only the content.")
IMAGE_PROMPT = ("Transcribe every piece of text in this image. Then describe what it shows in 2-5 factual lines "
                "(parts, defects, layout, measurements, labels). Output only that.")


class RateLimited(Exception):
    """Gemini says slow down: stop this round and let the browser continue in a moment."""


# --------------------------------------------------------------------------- chunking

def chunk_text(text, size=CHUNK_SIZE, overlap=CHUNK_OVERLAP):
    """Split text into ~size-character chunks along paragraph and sentence boundaries,
    each starting with the last ~overlap characters of the previous one."""
    text = re.sub(r"[ \t\r\f\v]+", " ", text or "")
    text = re.sub(r"\n\s*\n+", "\n\n", text).strip()
    if not text:
        return []
    if len(text) <= size:
        return [text]
    # Pieces no longer than size: paragraphs, then sentences, then hard cuts.
    pieces = []
    for para in re.split(r"\n\n|\n(?=#|\||- |\* |\d+\. )", text):
        para = para.strip()
        if not para:
            continue
        if len(para) <= size:
            pieces.append(para)
            continue
        for sent in re.split(r"(?<=[.!?;:])\s+|\n", para):
            while len(sent) > size:
                cut = sent.rfind(" ", 0, size)
                cut = cut if cut > size // 2 else size
                pieces.append(sent[:cut].strip())
                sent = sent[cut:].strip()
            if sent.strip():
                pieces.append(sent.strip())

    chunks, cur = [], ""
    for p in pieces:
        if cur and len(cur) + 2 + len(p) > size:
            chunks.append(cur)
            tail = cur[-overlap:]
            sp = tail.find(" ")
            tail = tail[sp + 1:] if 0 <= sp < len(tail) - 1 else tail
            cur = (tail + " … " + p) if overlap else p
            if len(cur) > size:  # a piece that fills a chunk on its own: no room for overlap
                cur = p
        else:
            cur = f"{cur}\n\n{p}" if cur else p
    if cur:
        chunks.append(cur)
    return chunks[:MAX_CHUNKS_PER_SOURCE]


def _norm(v):
    n = math.sqrt(sum(x * x for x in v)) or 1.0
    return [round(x / n, 6) for x in v]


def text_hash(*parts):
    return hashlib.sha1("\x1f".join(str(p) for p in parts).encode("utf-8", "ignore")).hexdigest()


def file_category(name):
    n = name.lower()
    if n.endswith(PDF_EXT):
        return "pdf"
    if n.endswith(tuple(IMAGE_EXT)):
        return "image"
    if n.endswith(OFFICE_EXT):
        return "office"
    return None


# --------------------------------------------------------------------------- what gets indexed

def record_sources(c, label, support=(), comments=(), solution=None):
    """The parts of one client record, each a separate source (so one new comment only re-embeds comments)."""
    cid = c["id"]
    out = []

    def add(key, kind, what, text, when=None):
        text = (text or "").strip()
        if text:
            out.append({"ref": f"{cid}:{key}", "client_id": cid, "kind": kind, "title": f"{label} · {what}",
                        "text": text, "when": when, "hash": text_hash(text)})

    add("summary", "Summary", "Summary", c.get("overview"))
    add("record", "Client record", "Client record", "\n".join(f"{k}: {v}" for k, v in [
        ("Stage", c.get("stage")), ("Priority", c.get("priority")), ("Contact", c.get("contact")),
        ("Industry / use case", c.get("industry")), ("Next action", c.get("next_action"))] if v))
    add("gathering", "Gathering", "Gathering Q&A", "\n\n".join(
        f"Q: {g.get('question') or ''}\nA: {g.get('answer') or '(not answered yet)'}" for g in c.get("gathering") or []))
    add("specs", "Spec", "Specs", "\n\n".join(
        "\n".join(f"{k}: {s.get(k)}" for k in ("problem", "constraints", "scopeIn", "scopeOut", "status", "owner") if s.get(k))
        for s in c.get("specs") or []))
    add("issues", "Issue", "Issues", "\n".join(
        f"- [{'resolved' if i.get('resolved') else 'open'}] {i.get('text') or ''}" for i in c.get("issues") or []))
    add("gtd", "Deployment step", "GTD deployment steps", "\n".join(
        f"- {g.get('label') or ''} ({'done' if g.get('done') else 'not done'}) {g.get('note') or ''}" for g in c.get("gtd") or []))
    add("support", "Live support", "Live support actions", "\n\n".join(
        f"{(s.get('created_at') or '')[:10]} · {s.get('title') or ''} [{s.get('status') or ''}]\n{s.get('details') or ''}" for s in support))
    add("comments", "Comment", "Comments", "\n\n".join(
        f"{(m.get('created_at') or '')[:10]} · {(m.get('user_email') or '').split('@')[0]}: {m.get('body') or ''}" for m in comments))
    if solution:
        add("solution", "Solution file", f"Problem spec v{solution.get('version')}", spec_text(solution.get("data") or {}))
    return out


def spec_text(s):
    lines = [s.get("title") or "", f"Application: {s.get('application') or ''}", f"Problem: {s.get('problem_statement') or ''}"]
    if s.get("business_impact"):
        lines.append(f"Business impact: {s['business_impact']}")
    for p in s.get("parts") or []:
        dims = " × ".join(str(x) for x in (p.get("length_mm"), p.get("width_mm"), p.get("height_mm")) if x)
        lines.append(f"Part: {p.get('name')} {dims + ' mm' if dims else ''} {p.get('material') or ''} {p.get('surface') or ''}".strip())
    for d in s.get("defects") or []:
        lines.append(f"Defect: {d.get('name')} {('≥ ' + str(d['min_size_mm']) + ' mm') if d.get('min_size_mm') else ''} {d.get('notes') or ''}".strip())
    line = s.get("line") or {}
    lines.append("Line: " + ", ".join(f"{k} {v}" for k, v in line.items() if v))
    for k in ("environment", "integration", "constraints"):
        if s.get(k):
            lines.append(f"{k.capitalize()}: {s[k]}")
    lines += [f"Success: {c.get('metric')}: {c.get('target')}" for c in s.get("success_criteria") or []]
    lines += [f"Open question: {q}" for q in s.get("open_questions") or []]
    return "\n".join(x for x in lines if x.strip())


# --------------------------------------------------------------------------- the knowledge base

class KnowledgeBase:
    def __init__(self, supa, http, http_raw, supabase_url, gemini_key, file_text,
                 embed_model="gemini-embedding-001", reader_model="gemini-flash-lite-latest"):
        self.s = supa
        self.http = http
        self.http_raw = http_raw
        self.url = supabase_url
        self.key = gemini_key
        self.file_text = file_text
        self.embed_model = embed_model
        self.reader_model = reader_model

    # ---- Gemini

    def embed(self, texts, task="RETRIEVAL_DOCUMENT"):
        """Embeddings for a list of texts, 100 per request."""
        out = []
        for i in range(0, len(texts), 100):
            batch = texts[i:i + 100]
            body = {"requests": [{"model": f"models/{self.embed_model}", "content": {"parts": [{"text": t[:8000]}]},
                                  "taskType": task, "outputDimensionality": EMBED_DIM} for t in batch]}
            code, data = self.http("POST", f"https://generativelanguage.googleapis.com/v1beta/models/"
                                           f"{self.embed_model}:batchEmbedContents?key={self.key}", body=body, timeout=60)
            if code == 429:
                raise RateLimited("Gemini embedding rate limit")
            if code != 200:
                msg = (data or {}).get("error", {}).get("message") if isinstance(data, dict) else None
                raise RuntimeError(f"Embedding error {code}: {msg or 'request failed'}")
            vecs = [e.get("values") or [] for e in (data or {}).get("embeddings") or []]
            if len(vecs) != len(batch) or any(len(v) != EMBED_DIM for v in vecs):
                raise RuntimeError("Embedding service returned an unexpected shape")
            out += [_norm(v) for v in vecs]
        return out

    def read_with_gemini(self, raw, mime, prompt):
        body = {"contents": [{"role": "user", "parts": [{"inlineData": {"mimeType": mime, "data": base64.b64encode(raw).decode()}},
                                                        {"text": prompt}]}],
                "generationConfig": {"temperature": 0, "maxOutputTokens": 32768}}
        code, data = self.http("POST", f"https://generativelanguage.googleapis.com/v1beta/models/"
                                       f"{urllib.parse.quote(self.reader_model)}:generateContent?key={self.key}", body=body, timeout=180)
        if code == 429:
            raise RateLimited("Gemini reading rate limit")
        if code != 200:
            msg = (data or {}).get("error", {}).get("message") if isinstance(data, dict) else None
            raise RuntimeError(f"Couldn't read the file ({code}): {msg or 'request failed'}")
        cand = ((data or {}).get("candidates") or [{}])[0]
        text = "".join(p.get("text", "") for p in (cand.get("content") or {}).get("parts") or [])
        if cand.get("finishReason") == "MAX_TOKENS":
            text += "\n\n[Document continues — only the first part was read.]"
        return text.strip()

    # ---- Supabase

    def _rest(self, method, path, body=None, prefer="return=minimal", timeout=30):
        h = dict(self.s.h)
        if prefer:
            h["Prefer"] = prefer
        code, data = self.http(method, f"{self.url}/rest/v1/{path}", h, body, timeout=timeout)
        if code >= 300:
            msg = data.get("message") if isinstance(data, dict) else data
            raise RuntimeError(f"Database error {code}: {msg}")
        return data

    def ready(self):
        """True once the knowledge tables exist and hold something."""
        return bool(self.s.select("knowledge_sources", "select=ref&status=eq.ok&limit=1"))

    def table_exists(self):
        code, _ = self.http("GET", f"{self.url}/rest/v1/knowledge_sources?select=ref&limit=1", self.s.h, timeout=10)
        return code == 200

    def search(self, query, terms, client_ids=None, kinds=None, limit=12):
        vec = self.embed([query], task="RETRIEVAL_QUERY")[0]
        body = {"query_text": " or ".join(terms[:12]), "query_embedding": vec, "match_count": limit,
                "filter_client_ids": list(client_ids) if client_ids else None,
                "filter_kinds": list(kinds) if kinds else None}
        rows = self._rest("POST", "rpc/search_knowledge", body, prefer=None, timeout=20)
        return rows or []

    # ---- sync

    def list_files(self, client_ids):
        def files_of(cid):
            code, listed = self.http("POST", f"{self.url}/storage/v1/object/list/client-files", self.s.h,
                                     {"prefix": cid, "limit": 1000, "offset": 0, "sortBy": {"column": "name", "order": "asc"}}, timeout=15)
            return cid, (listed if code == 200 and isinstance(listed, list) else [])
        out = []
        with ThreadPoolExecutor(max_workers=12) as pool:
            for cid, listed in pool.map(files_of, client_ids):
                for f in listed:
                    name = f.get("name") or ""
                    if name and not name.startswith(".") and f.get("id"):  # folders have no id
                        out.append((cid, name, (f.get("metadata") or {}).get("size") or 0))
        return out

    def list_library(self):
        """[(path, size)] of every file in the team library (one folder level deep)."""
        def ls(prefix):
            code, listed = self.http("POST", f"{self.url}/storage/v1/object/list/{LIBRARY_BUCKET}", self.s.h,
                                     {"prefix": prefix, "limit": 1000, "offset": 0, "sortBy": {"column": "name", "order": "asc"}}, timeout=15)
            if code != 200 or not isinstance(listed, list):
                # Unknown is not empty: never let a failed listing wipe the library from the index.
                raise RuntimeError(f"Team library unavailable ({code})")
            return listed
        out, folders = [], []
        for f in ls(""):
            name = f.get("name") or ""
            if not name or name.startswith("."):
                continue
            if f.get("id"):
                out.append((name, (f.get("metadata") or {}).get("size") or 0))
            else:
                folders.append(name)
        for d in folders[:50]:
            out += [(f"{d}/{f['name']}", (f.get("metadata") or {}).get("size") or 0)
                    for f in ls(d + "/") if f.get("id") and not (f.get("name") or "").startswith(".")]
        return out

    def library_source(self, path, size):
        shown = re.sub(r"^\d{10,}-", "", path.split("/")[-1])
        folder = path.rsplit("/", 1)[0] + " / " if "/" in path else ""
        return {"ref": f"lib:{path}", "client_id": None, "kind": "Library", "title": f"Team library · {folder}{shown}",
                "path": path, "bucket": LIBRARY_BUCKET, "name": shown, "size": size,
                "hash": text_hash("lib", path, size, EXTRACTOR_VERSION)}

    def file_source(self, cid, label, name, size):
        shown = re.sub(r"^\d{10,}-", "", name)
        path = f"{cid}/{name}"
        return {"ref": f"file:{path}", "client_id": cid, "kind": "File", "title": f"{label} · File: {shown}",
                "path": path, "name": shown, "size": size, "hash": text_hash(path, size, EXTRACTOR_VERSION)}

    def extract(self, src):
        """Text of a file source ('' if there's nothing readable)."""
        cat = file_category(src["name"])
        if not cat:
            return f"File name: {src['name']} (this file type isn't read)"
        if src["size"] and src["size"] > MAX_BYTES[cat]:
            return f"File name: {src['name']} (too large to read: {src['size'] // 1_000_000} MB)"
        raw = self.http_raw(f"{self.url}/storage/v1/object/authenticated/{src.get('bucket') or 'client-files'}/{urllib.parse.quote(src['path'])}",
                            self.s.h, timeout=60, max_bytes=MAX_BYTES[cat])
        if raw is None:
            raise RuntimeError("Couldn't download the file")
        if cat == "office":
            text = self.file_text(src["name"], raw)
        elif cat == "pdf":
            text = self.read_with_gemini(raw, "application/pdf", PDF_PROMPT)
        else:
            text = self.read_with_gemini(raw, IMAGE_EXT[next(e for e in IMAGE_EXT if src["name"].lower().endswith(e))], IMAGE_PROMPT)
        return f"File name: {src['name']}\n\n{text}" if text else ""

    def store(self, src, text, email):
        """Chunk, embed and save one source, replacing its old chunks."""
        chunks = chunk_text(text)
        vecs = self.embed([f"{src['title']}\n{c}" for c in chunks]) if chunks else []
        self._rest("POST", "knowledge_sources?on_conflict=ref", {
            "ref": src["ref"], "client_id": src["client_id"], "kind": src["kind"], "title": src["title"], "hash": src["hash"],
            "chunks": len(chunks), "status": "ok" if chunks else "empty", "error": "", "indexed_by_email": email,
            "indexed_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}, prefer="resolution=merge-duplicates,return=minimal")
        rows = [{"source_ref": src["ref"], "chunk_index": i, "client_id": src["client_id"], "kind": src["kind"],
                 "title": src["title"] + (f" (part {i + 1})" if len(chunks) > 1 else ""), "content": c,
                 "source_when": src.get("when"), "embedding": v} for i, (c, v) in enumerate(zip(chunks, vecs))]
        for i in range(0, len(rows), 50):
            self._rest("POST", "knowledge_chunks?on_conflict=source_ref,chunk_index", rows[i:i + 50],
                       prefer="resolution=merge-duplicates,return=minimal", timeout=60)
        self._rest("DELETE", f"knowledge_chunks?source_ref=eq.{urllib.parse.quote(src['ref'], safe='')}&chunk_index=gte.{len(chunks)}")
        return len(chunks)

    def mark_error(self, src, err, email):
        self._rest("POST", "knowledge_sources?on_conflict=ref", {
            "ref": src["ref"], "client_id": src["client_id"], "kind": src["kind"], "title": src["title"], "hash": src["hash"],
            "chunks": 0, "status": "error", "error": str(err)[:300], "indexed_by_email": email,
            "indexed_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}, prefer="resolution=merge-duplicates,return=minimal")

    def sync(self, clients, label, email, deadline, retry_errors=False, scope_client=None, library_only=False):
        """Bring the index up to date for these clients (and the team library on a full sync, or only the
        library when library_only). Stops at the deadline; call again to continue."""
        if library_only:
            clients = []
        ids = [c["id"] for c in clients]
        id_filter = f"&client_id=eq.{scope_client}" if scope_client else ""
        none = lambda: []  # noqa: E731
        with ThreadPoolExecutor(max_workers=6) as pool:
            sel = lambda *a: pool.submit(self.s.select, *a) if ids else pool.submit(none)  # noqa: E731
            f_support = sel("live_support_actions", f"select=client_id,title,status,details,created_at{id_filter}&order=created_at.desc&limit=3000")
            f_comments = sel("comments", f"select=client_id,user_email,body,created_at{id_filter}&order=created_at.asc&limit=5000")
            f_solution = sel("solution_sections", f"select=client_id,section,version,data{id_filter}&section=eq.problem&order=version.desc&limit=2000")
            f_files = pool.submit(self.list_files, ids) if ids else pool.submit(none)
            f_lib = pool.submit(_safe, self.list_library) if (library_only or not scope_client) else pool.submit(lambda: ([], None))
            have_filter = "&kind=eq.Library" if library_only else id_filter
            f_have = pool.submit(self.s.select, "knowledge_sources", f"select=ref,hash,status,kind,client_id{have_filter}&limit=20000")
            support, comments, solution, files, have = (f.result() for f in (f_support, f_comments, f_solution, f_files, f_have))
            library, lib_err = f_lib.result()
        if lib_err is not None:  # library bucket missing or unreadable: leave its index entries alone
            have = [h for h in have if h.get("kind") != "Library"]

        by_client = lambda rows: {cid: [r for r in rows if r.get("client_id") == cid] for cid in ids}  # noqa: E731
        sup, com = by_client(support), by_client(comments)
        latest_spec = {}
        for r in solution:
            latest_spec.setdefault(r.get("client_id"), r)

        wanted = []
        for c in clients:
            wanted += record_sources(c, label(c), sup.get(c["id"], []), com.get(c["id"], []), latest_spec.get(c["id"]))
        labels = {c["id"]: label(c) for c in clients}
        wanted += [self.file_source(cid, labels[cid], name, size) for cid, name, size in files]
        wanted += [self.library_source(path, size) for path, size in library or []]

        have_by_ref = {h["ref"]: h for h in have}
        todo = [w for w in wanted if w["ref"] not in have_by_ref or have_by_ref[w["ref"]]["hash"] != w["hash"]
                or (retry_errors and have_by_ref[w["ref"]].get("status") == "error")]
        wanted_refs = {w["ref"] for w in wanted}
        # Gone from CoreDesk (file deleted, client deleted, notes cleared): drop from the index too.
        stale = [h["ref"] for h in have if h["ref"] not in wanted_refs]

        stats = {"indexed": 0, "removed": 0, "failed": [], "rate_limited": False}
        for ref in stale:
            self._rest("DELETE", f"knowledge_sources?ref=eq.{urllib.parse.quote(ref, safe='')}")
            stats["removed"] += 1

        # Records first (quick), then files, smallest first.
        records = [w for w in todo if "path" not in w]
        files_todo = sorted((w for w in todo if "path" in w), key=lambda w: w["size"] or 0)
        try:
            for src in records:
                if time.monotonic() > deadline:
                    break
                self.store(src, src["text"], email)
                stats["indexed"] += 1
            pending = [w for w in files_todo]
            while pending and time.monotonic() < deadline:
                batch, pending = pending[:3], pending[3:]
                with ThreadPoolExecutor(max_workers=3) as pool:
                    texts = list(pool.map(lambda s: _safe(self.extract, s), batch))
                for src, (text, err) in zip(batch, texts):
                    if isinstance(err, RateLimited):
                        raise err
                    if err:
                        self.mark_error(src, err, email)
                        stats["failed"].append({"title": src["title"], "error": str(err)[:200]})
                        continue
                    self.store(src, text, email)
                    stats["indexed"] += 1
        except RateLimited:
            stats["rate_limited"] = True
        done_refs = stats["indexed"] + len(stats["failed"])
        stats["remaining"] = max(0, len(todo) - done_refs)
        stats["done"] = stats["remaining"] == 0
        return stats

    def totals(self, scope_client=None):
        rows = self.s.select("knowledge_sources", "select=kind,status,chunks,title,error,indexed_at" +
                             (f"&client_id=eq.{scope_client}" if scope_client else "") + "&limit=20000")
        files = [r for r in rows if r.get("kind") == "File"]
        return {
            "sources": len(rows),
            "chunks": sum(r.get("chunks") or 0 for r in rows),
            "files": len(files),
            "library": len([r for r in rows if r.get("kind") == "Library" and r.get("status") == "ok"]),
            "pdfs": len([r for r in files if (r.get("title") or "").lower().endswith(".pdf") and r.get("status") == "ok"]),
            "errors": [{"title": r["title"], "error": r.get("error")} for r in rows if r.get("status") == "error"][:20],
            "last_indexed": max((r.get("indexed_at") or "" for r in rows), default=None),
        }


def _safe(fn, *a):
    try:
        return fn(*a), None
    except Exception as e:  # noqa: BLE001 — reported per file
        return None, e


def merge_hits(primary, secondary, limit=12, key=lambda h: (h.get("client_id"), re.sub(r"\W+", "", (h.get("text") or "")[:120]).lower())):
    """Reciprocal-rank merge of two ranked lists, dropping near-duplicates."""
    scored = {}
    for lst in (primary, secondary):
        for rank, h in enumerate(lst):
            k = key(h)
            if k not in scored:
                scored[k] = [0.0, h]
            scored[k][0] += 1.0 / (50 + rank)
    return [h for _, h in sorted(scored.values(), key=lambda x: -x[0])][:limit]
