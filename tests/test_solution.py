"""Golden checks for the Assistant's vision calculators and Problem spec.
Run:  python -m unittest discover -s tests      (or: pytest tests)
Numbers were worked out by hand; if a change moves them, it must be on purpose."""
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "api"))
import _solution as sol  # noqa: E402


def rows(out):
    return {r["label"]: r["value"] for r in out["rows"]}


class VisionCalc(unittest.TestCase):
    def test_fov_resolution_camera(self):
        out = sol.vision_calc({"part_length_mm": 200, "part_width_mm": 150, "smallest_defect_mm": 0.5})
        s = out["summary"]
        self.assertEqual(s["fov_mm"], [220.0, 165.0])            # +10% margin
        self.assertEqual(s["required_px_per_mm"], 6.0)           # 3 px / 0.5 mm
        self.assertEqual(s["required_resolution_px"], [1320, 990])
        self.assertEqual(s["camera"], "1.6 MP (IMX273)")         # 1440 × 1080 is the first that fits
        self.assertAlmostEqual(s["achieved_px_per_mm"], 6.55, places=2)
        self.assertIn("working distance (mm) to pick one lens", out["missing"])

    def test_lens_at_working_distance(self):
        out = sol.vision_calc({"part_length_mm": 200, "part_width_mm": 150, "smallest_defect_mm": 0.5,
                               "working_distance_mm": 500})
        r = rows(out)
        self.assertEqual(r["Ideal focal length"], 11.0)          # 500 × m / (1 + m), m = 4.968 / 220
        self.assertEqual(out["summary"]["lens_mm"], 8)           # largest standard lens ≤ 11 mm
        self.assertAlmostEqual(out["summary"]["achieved_px_per_mm"], 4.71, places=2)
        self.assertTrue(any("resolution drops" in w for w in out["warnings"]))

    def test_motion_blur_and_throughput(self):
        out = sol.vision_calc({"part_length_mm": 200, "part_width_mm": 150, "smallest_defect_mm": 0.5,
                               "line_speed_m_min": 30, "parts_per_minute": 60})
        s = out["summary"]
        # 30 m/min = 500 mm/s; 1 px ÷ (500 × 6.545 px/mm) = 305.6 µs, shown as 306
        self.assertEqual(s["max_exposure_us"], 306)
        self.assertEqual(s["time_per_part_ms"], 1000)
        self.assertEqual(s["min_fps"], 1.0)
        self.assertEqual(rows(out)["Camera link"], "GigE")

    def test_fast_line_warns_about_lighting(self):
        out = sol.vision_calc({"part_length_mm": 50, "part_width_mm": 50, "smallest_defect_mm": 0.05,
                               "line_speed_mm_s": 2000})
        self.assertTrue(any("strobed" in w for w in out["warnings"]))

    def test_too_big_for_one_camera(self):
        out = sol.vision_calc({"part_length_mm": 1000, "part_width_mm": 800, "smallest_defect_mm": 0.1})
        self.assertGreater(out["summary"]["cameras"], 1)
        self.assertTrue(any("One camera can't cover" in w for w in out["warnings"]))

    def test_partial_inputs_say_what_is_missing(self):
        out = sol.vision_calc({"parts_per_minute": 120})
        self.assertEqual(out["summary"]["time_per_part_ms"], 500)
        self.assertIn("part size (length × width in mm)", out["missing"])
        self.assertIn("smallest defect size (mm)", out["missing"])

    def test_bad_values_are_ignored_not_crashing(self):
        out = sol.vision_calc({"part_length_mm": "abc", "smallest_defect_mm": -1, "margin_pct": "x"})
        self.assertEqual(out["rows"], [])
        self.assertTrue(out["missing"])


@unittest.skipUnless(sol.HAVE_PYDANTIC, "pydantic not installed")
class ProblemSpec(unittest.TestCase):
    GOOD = {
        "client_id": "c1", "title": "Casing surface inspection",
        "problem_statement": "Scratches and dents on battery casings reach the customer; manual checks miss them.",
        "application": "Defect inspection",
        "parts": [{"name": "Battery casing", "length_mm": 300, "width_mm": 200, "material": "aluminium", "surface": "shiny"}],
        "defects": [{"name": "Scratch", "min_size_mm": 0.3}, {"name": "Dent", "min_size_mm": 1}],
        "line": {"motion": "moving", "speed_m_min": 12, "parts_per_minute": 20},
        "success_criteria": [{"metric": "Detection rate", "target": "≥ 99%"}],
        "open_questions": ["", "  "],
        "made_up_field": "ignored",
    }

    def test_valid_spec_and_calc(self):
        spec, errs = sol.validate_spec(self.GOOD)
        self.assertIsNone(errs)
        self.assertEqual(spec["line"]["speed_mm_s"], 200.0)      # 12 m/min converted in code
        self.assertEqual(spec["open_questions"], [])             # blanks dropped
        self.assertNotIn("made_up_field", spec)
        calc = sol.calc_from_spec(spec)
        self.assertEqual(calc["summary"]["required_px_per_mm"], 10.0)  # smallest defect 0.3 mm
        self.assertIn("max_exposure_us", calc["summary"])

    def test_invalid_spec_returns_fixable_errors(self):
        bad = dict(self.GOOD, application="Magic", problem_statement="short",
                   parts=[{"name": "x", "length_mm": -5}])
        spec, errs = sol.validate_spec(bad)
        self.assertIsNone(spec)
        text = " ".join(errs)
        for field in ("application", "problem_statement", "parts.0.length_mm"):
            self.assertIn(field, text)

    def test_needs_success_criteria_or_question(self):
        spec, errs = sol.validate_spec(dict(self.GOOD, success_criteria=[], open_questions=[]))
        self.assertIsNone(spec)
        self.assertTrue(any("success" in e for e in errs))


class Sections(unittest.TestCase):
    def test_latest_sections(self):
        rows_ = [{"section": "problem", "version": 3}, {"section": "problem", "version": 2}, {"section": "bom", "version": 1}]
        out = sol.latest_sections(rows_)
        self.assertEqual(out["problem"]["version"], 3)
        self.assertEqual(out["problem"]["versions"], 2)
        self.assertEqual(out["bom"]["versions"], 1)


if __name__ == "__main__":
    unittest.main()
