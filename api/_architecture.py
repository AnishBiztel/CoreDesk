"""
Solution design for the CoreDesk Assistant — Stage 2: the Architect.

The AI proposes the system (components + connections) in a fixed shape (Pydantic). Code then:
* checks it against the locked Problem spec and simple engineering rules — bandwidth on every
  link (camera data flowing through switches into the PC), components left unconnected, camera
  count vs the calculator, missing lighting / trigger / reject path;
* lays out the diagram (columns: Capture → Connect → Process → Act & report) so the drawing is
  deterministic, and writes the same diagram as Mermaid text for export.
Nothing is saved until the user locks it into the client's Solution file.
"""
import re

from _solution import HAVE_PYDANTIC, LINKS, _fmt_errors

if HAVE_PYDANTIC:
    from typing import List, Literal
    from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator, model_validator


# --------------------------------------------------------------------------- reference data

COMPONENT_TYPES = {
    # type: (label, column)
    "camera": ("Camera", 0),
    "lighting": ("Lighting", 0),
    "trigger_sensor": ("Trigger sensor", 0),
    "encoder": ("Encoder", 0),
    "network_switch": ("Network switch", 1),
    "io_module": ("I/O module", 1),
    "frame_grabber": ("Frame grabber", 1),
    "edge_pc": ("Edge PC", 2),
    "gpu_server": ("GPU server", 2),
    "storage": ("Storage", 2),
    "plc": ("PLC", 3),
    "reject_mechanism": ("Reject mechanism", 3),
    "hmi": ("HMI / display", 3),
    "stack_light": ("Stack light / alarm", 3),
    "mes": ("MES / traceability", 3),
    "cloud": ("Cloud / dashboard", 3),
    "other": ("Other", 2),
}
COLUMNS = ["Capture", "Connect", "Process", "Act & report"]
COMPUTE = {"edge_pc", "gpu_server", "cloud"}

# Usable capacity in MB/s (image links from the calculator; others nominal).
LINK_CAPACITY = dict(LINKS) | {"CoaXPress": 1250, "Ethernet": 110, "Wi-Fi": 30}
LINK_TYPES = ["GigE", "5GigE", "10GigE", "USB3", "CoaXPress", "Ethernet", "Digital I/O", "Profinet", "EtherNet/IP",
              "Modbus TCP", "OPC UA", "RS-232", "Wi-Fi", "Power/PoE", "Other"]
SIGNAL_LINKS = {"Digital I/O", "Profinet", "EtherNet/IP", "Modbus TCP", "OPC UA", "RS-232"}


# --------------------------------------------------------------------------- schema

if HAVE_PYDANTIC:
    class _Base(BaseModel):
        model_config = ConfigDict(extra="ignore", str_strip_whitespace=True)

    class Component(_Base):
        id: str = Field(min_length=1, max_length=40)
        type: Literal[tuple(COMPONENT_TYPES)]
        name: str = Field(min_length=1, max_length=80)
        qty: int = Field(default=1, ge=1, le=64)
        model: str = ""
        specs: str = ""
        why: str = ""

        @field_validator("id")
        @classmethod
        def _slug(cls, v):
            return re.sub(r"[^a-z0-9_]+", "_", v.lower()).strip("_") or "c"

    class Connection(_Base):
        source: str = Field(min_length=1, alias="from")
        target: str = Field(min_length=1, alias="to")
        link: Literal[tuple(LINK_TYPES)] = "Other"
        purpose: str = ""
        model_config = ConfigDict(extra="ignore", str_strip_whitespace=True, populate_by_name=True)

        @field_validator("source", "target")
        @classmethod
        def _slug(cls, v):
            return re.sub(r"[^a-z0-9_]+", "_", v.lower()).strip("_")

    class Architecture(_Base):
        client_id: str = Field(min_length=1)
        title: str = Field(min_length=3)
        overview: str = Field(min_length=20)
        components: List[Component] = Field(min_length=2)
        connections: List[Connection] = []
        data_flow: List[str] = []
        assumptions: List[str] = []
        risks: List[str] = []
        open_questions: List[str] = []

        @field_validator("data_flow", "assumptions", "risks", "open_questions")
        @classmethod
        def _no_blank(cls, v):
            return [s.strip() for s in v if s and s.strip()]

        @model_validator(mode="after")
        def _consistent(self):
            ids = [c.id for c in self.components]
            dup = sorted({i for i in ids if ids.count(i) > 1})
            if dup:
                raise ValueError(f"component ids must be unique; repeated: {', '.join(dup)}")
            known = set(ids)
            bad = sorted({e for c in self.connections for e in (c.source, c.target) if e not in known})
            if bad:
                raise ValueError(f"connections refer to unknown component ids: {', '.join(bad)} (known: {', '.join(ids)})")
            if not any(c.type in COMPUTE for c in self.components):
                raise ValueError("add the computer that runs the AI (type edge_pc, gpu_server or cloud)")
            if not self.connections:
                raise ValueError("add connections between the components")
            return self


def validate_architecture(raw):
    """(architecture_dict, None) when valid, else (None, [error strings]) for the AI to fix and retry."""
    if not HAVE_PYDANTIC:
        return None, ["The Architecture feature isn't installed on the server (pydantic missing)."]
    try:
        out = Architecture.model_validate(raw or {}).model_dump(by_alias=True)
    except ValidationError as e:
        return None, _fmt_errors(e)
    for c in out["connections"]:  # keep plain keys for the browser
        c["from"], c["to"] = c.pop("from", c.get("source")), c.pop("to", c.get("target"))
        c.pop("source", None), c.pop("target", None)
    return out, None


# --------------------------------------------------------------------------- checks (in code)

def check_architecture(arch, spec=None, spec_calc=None, spec_version=None):
    """Engineering checks. Returns {checks: [{level, text}], traffic: {edge_index: MB/s}, summary}."""
    comps = {c["id"]: c for c in arch["components"]}
    conns = arch["connections"]
    checks = []
    ok = lambda t: checks.append({"level": "ok", "text": t})
    warn = lambda t: checks.append({"level": "warn", "text": t})
    summary = (spec_calc or {}).get("summary") or {}
    cams = [c for c in comps.values() if c["type"] == "camera"]
    n_cams = sum(c["qty"] for c in cams)

    if spec is None:
        warn("No locked Problem spec for this client — numbers here aren't checked against agreed requirements. Lock the spec first.")
    else:
        ok(f"Built on Problem spec v{spec_version}." if spec_version else "Built on the locked Problem spec.")

    # Camera count vs the calculator.
    need = summary.get("cameras")
    if need and n_cams and n_cams < need:
        warn(f"The spec's numbers need {need} camera(s) of {summary.get('camera', 'the chosen sensor')}; the design has {n_cams}.")
    elif need and n_cams:
        ok(f"{n_cams} camera(s) — the calculation needs {need}.")
    if not cams and spec and (spec.get("application") != "Process monitoring"):
        warn("No camera in the design.")

    # Bandwidth: each camera's data flows downstream; every link it crosses carries it.
    total = summary.get("data_rate_mb_s")
    per_cam_unit = (total / need) if (total and need) else None
    traffic = {}
    if per_cam_unit:
        out_edges = {}
        for i, e in enumerate(conns):
            if e["link"] not in SIGNAL_LINKS and e["link"] != "Power/PoE":
                out_edges.setdefault(e["from"], []).append(i)
        for cam in cams:
            rate = per_cam_unit * cam["qty"]
            seen, stack = set(), [cam["id"]]
            while stack:
                node = stack.pop()
                for i in out_edges.get(node, []):
                    if i in seen:
                        continue
                    seen.add(i)
                    # Each camera of a group has its own cable; links further on carry the whole group.
                    traffic[i] = traffic.get(i, 0) + (per_cam_unit if node == cam["id"] else rate)
                    if comps[conns[i]["to"]]["type"] not in COMPUTE:  # data stops at the computer
                        stack.append(conns[i]["to"])
        over = []
        for i, mbps in traffic.items():
            e = conns[i]
            cap = LINK_CAPACITY.get(e["link"])
            if cap and mbps > cap * 0.8:
                over.append(f"{comps[e['from']]['name']} → {comps[e['to']]['name']} carries ~{round(mbps)} MB/s on {e['link']} "
                            f"(usable ≈ {cap} MB/s; keep under 80%)")
        for t in over:
            warn("Bandwidth: " + t + ".")
        if traffic and not over:
            ok(f"Bandwidth fits: busiest link carries ~{round(max(traffic.values()))} MB/s.")
    elif cams:
        warn("Bandwidth not checked — the spec has no frame rate / data rate yet (needs parts per minute and part size).")

    # Structure.
    linked = {e["from"] for e in conns} | {e["to"] for e in conns}
    loose = [c["name"] for c in comps.values() if c["id"] not in linked]
    if loose:
        warn("Not connected to anything: " + ", ".join(loose) + ".")
    types = {c["type"] for c in comps.values()}
    if cams and "lighting" not in types:
        warn("No lighting — controlled lighting is usually what makes inspection reliable.")
    line = (spec or {}).get("line") or {}
    if cams and line.get("motion") in ("moving", "indexed") and not types & {"trigger_sensor", "encoder", "plc"}:
        warn("Moving/indexed line but nothing triggers the cameras (trigger sensor, encoder or PLC).")
    if (spec or {}).get("application") in ("Defect inspection", "Assembly verification") and not types & {"plc", "reject_mechanism", "hmi", "stack_light"}:
        warn("No path to act on an NG result (PLC, reject mechanism, HMI or stack light).")
    if spec and summary.get("max_exposure_us") and summary["max_exposure_us"] < 100 and not any(
            re.search(r"strobe|pulse|overdrive", (c.get("specs") or "") + " " + (c.get("name") or ""), re.I)
            for c in comps.values() if c["type"] == "lighting"):
        warn(f"Exposure must be ≤ {summary['max_exposure_us']} µs — specify strobed / overdrive lighting.")

    return {"checks": checks, "traffic": {str(k): round(v, 1) for k, v in traffic.items()},
            "summary": {"cameras": n_cams, "components": sum(c["qty"] for c in comps.values()),
                        "links": len(conns), "warnings": len([c for c in checks if c["level"] == "warn"])},
            "spec_version": spec_version}


# --------------------------------------------------------------------------- Mermaid export

def _mm(s):
    return re.sub(r'["<>{}\[\]|]', "", s or "")


def to_mermaid(arch):
    L = ["flowchart LR"]
    by_col = {}
    for c in arch["components"]:
        by_col.setdefault(COMPONENT_TYPES[c["type"]][1], []).append(c)
    for col in sorted(by_col):
        L.append(f'  subgraph col{col}["{COLUMNS[col]}"]')
        for c in by_col[col]:
            qty = f" ×{c['qty']}" if c["qty"] > 1 else ""
            model = f"<br/>{_mm(c['model'])}" if c.get("model") else ""
            L.append(f'    {c["id"]}["{_mm(c["name"])}{qty}{model}"]')
        L.append("  end")
    for e in arch["connections"]:
        label = _mm(e["link"] + (f": {e['purpose']}" if e.get("purpose") else ""))[:60]
        arrow = "-.->" if e["link"] in SIGNAL_LINKS or e["link"] == "Power/PoE" else "-->"
        L.append(f'  {e["from"]} {arrow}|"{label}"| {e["to"]}')
    return "\n".join(L)


# --------------------------------------------------------------------------- tool definition

ARCH_TOOL = {
    "name": "draft_architecture",
    "description": "Design the client's system architecture (the Solution file's Architecture section): the hardware and software "
                   "components and how they connect — cameras, lighting, triggers, switches, edge PC / GPU, PLC, reject, HMI, MES. "
                   "Base it on the locked Problem spec (read it with get_solution_file first) and the vision_calculator results. "
                   "The server validates it (fix errors and call again), checks bandwidth and completeness in code, draws the "
                   "diagram and shows it to the user, who can lock it. Not saved until locked. Unknowns go in open_questions — "
                   "don't invent the client's PLC brand, network or MES.",
    "parameters": {
        "type": "object",
        "properties": {
            "client_id": {"type": "string"},
            "title": {"type": "string", "description": "e.g. 'Battery casing inspection — station architecture'"},
            "overview": {"type": "string", "description": "3-5 sentences: how the system works end to end and why this design"},
            "components": {"type": "array", "items": {"type": "object", "properties": {
                "id": {"type": "string", "description": "Short unique id, e.g. cam1, light1, switch, pc, plc"},
                "type": {"type": "string", "enum": list(COMPONENT_TYPES)},
                "name": {"type": "string", "description": "e.g. 'Top camera', 'Dome light'"},
                "qty": {"type": "integer", "description": "How many (default 1)"},
                "model": {"type": "string", "description": "Generic spec or class, e.g. '1.6 MP IMX273 GigE' — no vendor part numbers unless recorded in CoreDesk"},
                "specs": {"type": "string", "description": "Key specs: lens, exposure, wavelength, RAM/GPU, I/O count…"},
                "why": {"type": "string", "description": "One line: why it's needed"},
            }, "required": ["id", "type", "name"]}},
            "connections": {"type": "array", "items": {"type": "object", "properties": {
                "from": {"type": "string", "description": "Component id the data/signal comes from"},
                "to": {"type": "string", "description": "Component id it goes to"},
                "link": {"type": "string", "enum": LINK_TYPES},
                "purpose": {"type": "string", "description": "e.g. 'images', 'trigger', 'OK/NG result', 'strobe sync'"},
            }, "required": ["from", "to", "link"]}},
            "data_flow": {"type": "array", "items": {"type": "string"}, "description": "Numbered steps from part arriving to result logged"},
            "assumptions": {"type": "array", "items": {"type": "string"}},
            "risks": {"type": "array", "items": {"type": "string"}, "description": "Technical risks with mitigation"},
            "open_questions": {"type": "array", "items": {"type": "string"}},
        },
        "required": ["client_id", "title", "overview", "components", "connections"],
    },
}
