"""
Solution design for the CoreDesk Assistant — Stage 1: the Problem spec and vision calculators.

* Calculations live here, in code, never in the AI: field of view, pixels per mm, camera
  resolution, lens focal length / working distance, maximum exposure on a moving line,
  frame rate and data rate. Every number comes with the formula that produced it.
* The Problem spec has a fixed shape (Pydantic). The AI must fill it; if it doesn't, it
  gets the exact errors back and tries again. Nothing is saved until the user locks it.

The leading underscore keeps Vercel from turning this file into its own endpoint.
The calculators use only the standard library; the spec needs pydantic (requirements.txt).
"""
import math

try:
    from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator, model_validator
    from typing import List, Literal, Optional
    HAVE_PYDANTIC = True
except Exception:  # the calculators still work without it
    HAVE_PYDANTIC = False


# --------------------------------------------------------------------------- reference data

# Common global-shutter machine-vision sensors (generic; any camera brand using them matches).
SENSORS = [
    {"name": "0.4 MP (IMX287)", "w": 728, "h": 544, "pixel_um": 6.9},
    {"name": "1.6 MP (IMX273)", "w": 1440, "h": 1080, "pixel_um": 3.45},
    {"name": "2.3 MP (IMX174)", "w": 1920, "h": 1200, "pixel_um": 5.86},
    {"name": "3.2 MP (IMX265)", "w": 2048, "h": 1536, "pixel_um": 3.45},
    {"name": "5.0 MP (IMX264)", "w": 2448, "h": 2048, "pixel_um": 3.45},
    {"name": "8.9 MP (IMX267)", "w": 4096, "h": 2160, "pixel_um": 3.45},
    {"name": "12.3 MP (IMX304)", "w": 4096, "h": 3000, "pixel_um": 3.45},
    {"name": "20 MP (IMX183)", "w": 5472, "h": 3648, "pixel_um": 2.4},
    {"name": "24.5 MP (IMX540)", "w": 5328, "h": 4608, "pixel_um": 2.74},
]
STANDARD_FOCAL_MM = [4, 6, 8, 12, 16, 25, 35, 50, 75, 100]
# Practical sustained throughput of common camera links, MB/s (8-bit pixels).
LINKS = [("GigE", 110), ("USB3", 380), ("5GigE", 550), ("10GigE", 1100)]


def _r(x, n=2):
    if x is None:
        return None
    v = round(x) if abs(x) >= 100 else round(x, n)
    return int(v) if v == int(v) else v  # 10 rather than 10.0


def _pos(v):
    """A positive float, or None for missing / zero / nonsense."""
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    return f if f > 0 and math.isfinite(f) else None


# --------------------------------------------------------------------------- calculators

def vision_calc(args):
    """Compute everything the given inputs allow. Returns summary numbers, explained rows,
    warnings, assumptions and what's missing for the rest."""
    a = args or {}
    rows, warnings, assumptions, missing = [], [], [], []
    summary = {}

    def row(group, label, value, unit="", formula=""):
        rows.append({"group": group, "label": label, "value": value, "unit": unit, "formula": formula})

    length = _pos(a.get("part_length_mm"))
    width = _pos(a.get("part_width_mm"))
    if length and width and width > length:
        length, width = width, length
    if length and not width:
        width = length
        assumptions.append("Part width not given; treated the part as square.")
    try:
        margin = float(a["margin_pct"]) if a.get("margin_pct") is not None else 10.0
    except (TypeError, ValueError):
        margin = 10.0
    if not (0 <= margin <= 200):
        margin = 10.0
    defect = _pos(a.get("smallest_defect_mm"))
    ppd = _pos(a.get("pixels_per_defect"))
    if not ppd:
        ppd = 3.0
        assumptions.append("3 pixels across the smallest defect (a common minimum for reliable detection; "
                           "measurement or OCR usually needs more).")
    wd = _pos(a.get("working_distance_mm"))
    focal = _pos(a.get("focal_length_mm"))
    speed = _pos(a.get("line_speed_mm_s"))
    speed_note = None
    if not speed and _pos(a.get("line_speed_m_min")):
        speed = _pos(a.get("line_speed_m_min")) * 1000 / 60
        speed_note = f"{_r(_pos(a.get('line_speed_m_min')), 2)} m/min × 1000 ÷ 60"
    blur = _pos(a.get("max_blur_px")) or 1.0
    ppm_parts = _pos(a.get("parts_per_minute"))
    images_per_part = _pos(a.get("images_per_part")) or 1.0

    # 1. Field of view
    fov_l = fov_w = None
    if length:
        fov_l, fov_w = length * (1 + margin / 100), width * (1 + margin / 100)
        row("Field of view", "Required field of view", f"{_r(fov_l, 1)} × {_r(fov_w, 1)}", "mm",
            f"part {_r(length, 1)} × {_r(width, 1)} mm + {_r(margin, 0)}% margin")
        summary["fov_mm"] = [_r(fov_l, 1), _r(fov_w, 1)]
    else:
        missing.append("part size (length × width in mm)")

    # 2. Resolution
    need_ppm = need_l = need_s = None
    if defect:
        need_ppm = ppd / defect
        row("Resolution", "Pixels per mm needed", _r(need_ppm, 2), "px/mm",
            f"{_r(ppd, 1)} px ÷ smallest defect {_r(defect, 3)} mm")
        summary["required_px_per_mm"] = _r(need_ppm, 2)
    else:
        missing.append("smallest defect size (mm)")
    if fov_l and need_ppm:
        need_l, need_s = math.ceil(fov_l * need_ppm - 1e-6), math.ceil(fov_w * need_ppm - 1e-6)
        mp = need_l * need_s / 1e6
        row("Resolution", "Sensor resolution needed", f"{need_l} × {need_s} ({_r(mp, 1)} MP)", "px",
            "field of view × pixels per mm, each side")
        summary["required_resolution_px"] = [need_l, need_s]

    # 3. Camera choice
    sensor = None
    cams = 1
    if need_l:
        fits = [s for s in SENSORS if s["w"] >= need_l and s["h"] >= need_s]
        if fits:
            sensor = fits[0]
            row("Camera", "Smallest standard sensor that fits", sensor["name"], "",
                f"{sensor['w']} × {sensor['h']} px, {sensor['pixel_um']} µm pixels ≥ {need_l} × {need_s} needed")
        else:
            sensor = SENSORS[-1]
            cams = math.ceil(need_l / sensor["w"]) * math.ceil(need_s / sensor["h"])
            row("Camera", "Cameras needed", cams, "",
                f"no single standard sensor reaches {need_l} × {need_s}; tiles of {sensor['name']}")
            warnings.append(f"One camera can't cover this at the needed resolution: about {cams} cameras "
                            f"({sensor['name']}), or a line-scan camera, or inspect in several shots.")
        summary["camera"] = sensor["name"]
        summary["cameras"] = cams

    # Achieved resolution with the chosen sensor (whole part in view, so the tighter axis decides)
    eff_ppm = need_ppm
    if sensor and fov_l and cams == 1:
        eff_ppm = min(sensor["w"] / fov_l, sensor["h"] / fov_w)
        row("Camera", "Pixels per mm achieved", _r(eff_ppm, 2), "px/mm",
            f"min({sensor['w']} ÷ {_r(fov_l, 1)}, {sensor['h']} ÷ {_r(fov_w, 1)})")
        row("Camera", "Smallest defect covers", _r(eff_ppm * defect, 1), "px", "pixels per mm × smallest defect")
        summary["achieved_px_per_mm"] = _r(eff_ppm, 2)

    # 4. Lens
    if sensor and fov_l and cams == 1:
        sw, sh = sensor["w"] * sensor["pixel_um"] / 1000, sensor["h"] * sensor["pixel_um"] / 1000
        mag = min(sw / fov_l, sh / fov_w)  # magnification that fits the whole field of view
        row("Lens", "Sensor size", f"{_r(sw, 2)} × {_r(sh, 2)}", "mm", "pixels × pixel size")
        row("Lens", "Magnification", _r(mag, 4), "×", "sensor size ÷ field of view (tighter axis)")
        if wd:
            f_exact = wd * mag / (1 + mag)
            row("Lens", "Ideal focal length", _r(f_exact, 1), "mm",
                f"working distance {_r(wd, 0)} × m ÷ (1 + m)  (thin-lens)")
            shorter = [f for f in STANDARD_FOCAL_MM if f <= f_exact]
            if shorter:
                f = shorter[-1]
                m2 = f / (wd - f)
                real_l, real_w = sw / m2, sh / m2
                row("Lens", "Standard lens", f, "mm", "nearest standard focal length that still fits the part")
                row("Lens", "Field of view with it", f"{_r(real_l, 1)} × {_r(real_w, 1)}", "mm",
                    f"sensor size ÷ ({f} ÷ ({_r(wd, 0)} − {f}))")
                eff_ppm = min(sensor["w"] / real_l, sensor["h"] / real_w)
                row("Lens", "Pixels per mm with it", _r(eff_ppm, 2), "px/mm", "sensor pixels ÷ field of view")
                summary["lens_mm"] = f
                summary["achieved_px_per_mm"] = _r(eff_ppm, 2)
                if need_ppm and eff_ppm < need_ppm:
                    warnings.append(f"With the {f} mm lens at {_r(wd, 0)} mm the resolution drops to {_r(eff_ppm, 2)} px/mm "
                                    f"(need {_r(need_ppm, 2)}). Move the camera closer, or use the next sensor size up.")
            else:
                warnings.append("The working distance is too short for standard lenses; increase it or use a macro / telecentric lens.")
        else:
            opts = []
            for f in STANDARD_FOCAL_MM:
                d = f * (1 + mag) / mag
                if 50 <= d <= 3000:
                    opts.append(f"{f} mm → {_r(d, 0)} mm")
            if focal:
                d = focal * (1 + mag) / mag
                row("Lens", "Working distance needed", _r(d, 0), "mm", f"{_r(focal, 1)} mm × (1 + m) ÷ m")
                summary["working_distance_mm"] = _r(d, 0)
                summary["lens_mm"] = focal
            elif opts:
                row("Lens", "Lens → working distance", "; ".join(opts[:5]), "", "focal length × (1 + m) ÷ m  (thin-lens)")
                missing.append("working distance (mm) to pick one lens")
        lpmm = 1000 / (2 * sensor["pixel_um"])
        row("Lens", "Lens must resolve at least", _r(lpmm, 0), "lp/mm", f"1000 ÷ (2 × {sensor['pixel_um']} µm pixel)")

    # 5. Motion blur → exposure
    if speed:
        if speed_note:
            row("Motion", "Line speed", _r(speed, 1), "mm/s", speed_note)
        if eff_ppm:
            px_per_s = speed * eff_ppm
            t_max = blur / px_per_s * 1e6
            row("Motion", "Maximum exposure", _r(t_max, 1), "µs",
                f"{_r(blur, 1)} px blur ÷ ({_r(speed, 1)} mm/s × {_r(eff_ppm, 2)} px/mm)")
            summary["max_exposure_us"] = _r(t_max, 1)
            if t_max < 20:
                warnings.append(f"Exposure must be under {_r(t_max, 1)} µs: needs a strobed, high-power light "
                                "(or stop the part / slow the line).")
            elif t_max < 100:
                warnings.append(f"Short exposure ({_r(t_max, 1)} µs): plan strobed or high-intensity lighting.")
            if not sensor:
                assumptions.append("Exposure uses the required pixels per mm; recheck once the camera is chosen.")
            assumptions.append("Global-shutter camera assumed for moving parts (rolling shutter distorts them).")
        else:
            missing.append("smallest defect size (to work out maximum exposure)")

    # 6. Throughput
    if ppm_parts:
        per_part_ms = 60000 / ppm_parts
        fps = ppm_parts * images_per_part / 60
        row("Throughput", "Time per part", _r(per_part_ms, 0), "ms", f"60 000 ÷ {_r(ppm_parts, 1)} parts/min")
        row("Throughput", "Frame rate needed", _r(fps, 2), "fps",
            f"{_r(ppm_parts, 1)} parts/min × {_r(images_per_part, 0)} image(s) ÷ 60")
        summary["time_per_part_ms"] = _r(per_part_ms, 0)
        summary["min_fps"] = _r(fps, 2)
        if sensor:
            mbps = sensor["w"] * sensor["h"] * fps * cams / 1e6
            link = next((n for n, cap in LINKS if mbps <= cap * 0.8), None)
            row("Throughput", "Image data rate", _r(mbps, 1), "MB/s",
                f"{sensor['w']} × {sensor['h']} px × {_r(fps, 2)} fps × {cams} camera(s), 8-bit")
            row("Throughput", "Camera link", link or "faster than 10GigE", "", "first link with ≥ 20% headroom")
            summary["data_rate_mb_s"] = _r(mbps, 1)
            if not link:
                warnings.append("Image data rate is beyond a single 10GigE link; reduce resolution, frame rate or use several cameras/PCs.")
            if per_part_ms < 100:
                warnings.append(f"Only {_r(per_part_ms, 0)} ms per part for capture + AI + PLC signal: check the model's inference time on the target PC.")

    if not rows:
        missing = missing or ["part size, smallest defect size, line speed or parts per minute"]
    return {"summary": summary, "rows": rows, "warnings": warnings, "assumptions": assumptions,
            "missing": sorted(set(missing))}


# --------------------------------------------------------------------------- Problem spec schema

APPLICATIONS = ["Defect inspection", "Assembly verification", "Measurement", "Process monitoring", "OCR / code reading", "Other"]
MOTIONS = ["moving", "indexed", "stopped", "manual", "unknown"]

if HAVE_PYDANTIC:
    class _Base(BaseModel):
        model_config = ConfigDict(extra="ignore", str_strip_whitespace=True)

    class Part(_Base):
        name: str = Field(min_length=1)
        length_mm: Optional[float] = Field(default=None, gt=0)
        width_mm: Optional[float] = Field(default=None, gt=0)
        height_mm: Optional[float] = Field(default=None, gt=0)
        material: str = ""
        surface: str = ""
        variants: Optional[int] = Field(default=None, ge=1)

    class Defect(_Base):
        name: str = Field(min_length=1)
        min_size_mm: Optional[float] = Field(default=None, gt=0)
        notes: str = ""

    class Line(_Base):
        motion: Literal["moving", "indexed", "stopped", "manual", "unknown"] = "unknown"
        speed_mm_s: Optional[float] = Field(default=None, gt=0)
        speed_m_min: Optional[float] = Field(default=None, gt=0)
        parts_per_minute: Optional[float] = Field(default=None, gt=0)
        station: str = ""

        @model_validator(mode="after")
        def _speed(self):
            if self.speed_mm_s is None and self.speed_m_min is not None:
                self.speed_mm_s = round(self.speed_m_min * 1000 / 60, 2)
            return self

    class Criterion(_Base):
        metric: str = Field(min_length=1)
        target: str = Field(min_length=1)

    class ProblemSpec(_Base):
        client_id: str = Field(min_length=1)
        title: str = Field(min_length=3)
        problem_statement: str = Field(min_length=20)
        business_impact: str = ""
        application: Literal["Defect inspection", "Assembly verification", "Measurement", "Process monitoring", "OCR / code reading", "Other"]
        parts: List[Part] = []
        defects: List[Defect] = []
        line: Line = Line()
        environment: str = ""
        integration: str = ""
        success_criteria: List[Criterion] = []
        constraints: str = ""
        pixels_per_defect: Optional[float] = Field(default=None, gt=0)
        assumptions: List[str] = []
        open_questions: List[str] = []

        @field_validator("assumptions", "open_questions")
        @classmethod
        def _no_blank(cls, v):
            return [s.strip() for s in v if s and s.strip()]

        @model_validator(mode="after")
        def _complete_enough(self):
            if not self.success_criteria and not self.open_questions:
                raise ValueError("add success_criteria, or an open question asking the client how success is measured")
            if self.application != "Process monitoring" and not self.parts and not self.open_questions:
                raise ValueError("list the parts inspected, or add an open question about them")
            return self


def _fmt_errors(e):
    out = []
    for err in e.errors()[:12]:
        loc = ".".join(str(x) for x in err.get("loc", ())) or "spec"
        out.append(f"{loc}: {err.get('msg')}")
    return out


def validate_spec(raw):
    """(spec_dict, None) when valid, else (None, [error strings]) for the AI to fix and retry."""
    if not HAVE_PYDANTIC:
        return None, ["The Problem spec feature isn't installed on the server (pydantic missing)."]
    try:
        return ProblemSpec.model_validate(raw or {}).model_dump(), None
    except ValidationError as e:
        return None, _fmt_errors(e)


def calc_from_spec(spec):
    """Run the calculators on the numbers in a validated spec."""
    parts = [p for p in spec.get("parts") or [] if p.get("length_mm")]
    part = max(parts, key=lambda p: p["length_mm"] * (p.get("width_mm") or p["length_mm"]), default=None)
    sizes = [d["min_size_mm"] for d in spec.get("defects") or [] if d.get("min_size_mm")]
    line = spec.get("line") or {}
    args = {
        "part_length_mm": part and part["length_mm"],
        "part_width_mm": part and part.get("width_mm"),
        "smallest_defect_mm": min(sizes) if sizes else None,
        "pixels_per_defect": spec.get("pixels_per_defect"),
        "line_speed_mm_s": line.get("speed_mm_s") if line.get("motion") in ("moving", "unknown") else None,
        "parts_per_minute": line.get("parts_per_minute"),
    }
    out = vision_calc(args)
    if part:
        out["assumptions"].insert(0, f"Sized for the largest part: {part['name']}.")
    return out


# --------------------------------------------------------------------------- tool definitions

CALC_TOOL = {
    "name": "vision_calculator",
    "description": "Exact camera / lens / lighting numbers for a vision inspection station, computed in code: field of view, "
                   "pixels per mm, sensor resolution and a standard camera, lens focal length and working distance, maximum "
                   "exposure on a moving line (motion blur), time per part, frame rate and data rate. ALWAYS use this instead of "
                   "doing such maths yourself. Give whatever numbers are known; it computes what it can and says what's missing. "
                   "The table is shown to the user.",
    "parameters": {
        "type": "object",
        "properties": {
            "part_length_mm": {"type": "number", "description": "Longest side of the area to inspect, mm"},
            "part_width_mm": {"type": "number", "description": "Other side, mm"},
            "margin_pct": {"type": "number", "description": "Extra field of view around the part for positioning (default 10)"},
            "smallest_defect_mm": {"type": "number", "description": "Smallest defect or feature that must be seen, mm"},
            "pixels_per_defect": {"type": "number", "description": "Pixels across the smallest defect (default 3; measurement/OCR often 5-10)"},
            "working_distance_mm": {"type": "number", "description": "Lens-to-part distance, if known"},
            "focal_length_mm": {"type": "number", "description": "Lens focal length, if already chosen"},
            "line_speed_mm_s": {"type": "number", "description": "Speed of the part while imaged, mm/s"},
            "line_speed_m_min": {"type": "number", "description": "Or the speed in m/min"},
            "max_blur_px": {"type": "number", "description": "Allowed motion blur in pixels (default 1)"},
            "parts_per_minute": {"type": "number", "description": "Line throughput"},
            "images_per_part": {"type": "number", "description": "Images taken of each part (default 1)"},
            "client_id": {"type": "string", "description": "Related client id, if any"},
        },
    },
}

SPEC_TOOL = {
    "name": "draft_problem_spec",
    "description": "Write the client's Problem spec (the first section of their Solution file) in a fixed structure. Fill it from "
                   "CoreDesk data you looked up; put anything unknown in open_questions and any guess in assumptions — never "
                   "invent numbers. The server validates it (if invalid you get the errors: fix and call again), runs the vision "
                   "calculators on its numbers, and shows it to the user, who can lock it ('spec lock'). Not saved until locked.",
    "parameters": {
        "type": "object",
        "properties": {
            "client_id": {"type": "string"},
            "title": {"type": "string", "description": "e.g. 'Battery casing surface inspection'"},
            "problem_statement": {"type": "string", "description": "2-4 sentences: what goes wrong today, where, and what must be detected or monitored"},
            "business_impact": {"type": "string", "description": "Scrap, rework, warranty, complaints, manpower — with figures only if recorded"},
            "application": {"type": "string", "enum": APPLICATIONS},
            "parts": {"type": "array", "items": {"type": "object", "properties": {
                "name": {"type": "string"},
                "length_mm": {"type": "number"}, "width_mm": {"type": "number"}, "height_mm": {"type": "number"},
                "material": {"type": "string"}, "surface": {"type": "string", "description": "e.g. shiny, matte, transparent, oily"},
                "variants": {"type": "integer", "description": "Number of variants/models"},
            }, "required": ["name"]}},
            "defects": {"type": "array", "items": {"type": "object", "properties": {
                "name": {"type": "string"}, "min_size_mm": {"type": "number"}, "notes": {"type": "string"},
            }, "required": ["name"]}},
            "line": {"type": "object", "properties": {
                "motion": {"type": "string", "enum": MOTIONS},
                "speed_mm_s": {"type": "number"}, "speed_m_min": {"type": "number"},
                "parts_per_minute": {"type": "number"}, "station": {"type": "string", "description": "Where on the line"},
            }},
            "environment": {"type": "string", "description": "Ambient light, dust, oil, vibration, space for mounting"},
            "integration": {"type": "string", "description": "PLC, MES, reject mechanism, HMI, network"},
            "success_criteria": {"type": "array", "items": {"type": "object", "properties": {
                "metric": {"type": "string"}, "target": {"type": "string"},
            }, "required": ["metric", "target"]}},
            "constraints": {"type": "string", "description": "Budget, timeline, standards (e.g. IATF 16949)"},
            "pixels_per_defect": {"type": "number", "description": "Only if the use case needs more than the default 3"},
            "assumptions": {"type": "array", "items": {"type": "string"}},
            "open_questions": {"type": "array", "items": {"type": "string"}},
        },
        "required": ["client_id", "title", "problem_statement", "application"],
    },
}

SOLUTION_READ_TOOL = {
    "name": "get_solution_file",
    "description": "Read a client's Solution file: the latest locked version of each section (Problem spec now; Architecture, "
                   "BOM and Quotes later). Use before drafting or changing a spec, and for questions about the agreed requirements.",
    "parameters": {
        "type": "object",
        "properties": {"client_id": {"type": "string"}, "name": {"type": "string", "description": "Client name if the id isn't known"}},
    },
}

SECTION_LABELS = {"problem": "Problem spec", "architecture": "Architecture", "bom": "BOM", "quotes": "Quotes"}


def latest_sections(rows):
    """rows ordered by version desc → {section: latest row} plus version counts."""
    out = {}
    for r in rows:
        s = r.get("section")
        if s not in out:
            out[s] = dict(r, versions=0)
        out[s]["versions"] += 1
    return out
