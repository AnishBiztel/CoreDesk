import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "api"))
import _architecture as A  # noqa: E402
import _solution as S  # noqa: E402

BASE = {
    "client_id": "c1", "title": "Casing inspection station",
    "overview": "Two cameras image the casing under a dome light; an edge PC runs the model and tells the PLC OK/NG.",
    "components": [
        {"id": "Cam 1", "type": "camera", "name": "Top camera", "qty": 2, "model": "1.6 MP GigE"},
        {"id": "light", "type": "lighting", "name": "Dome light", "specs": "strobed"},
        {"id": "sw", "type": "network_switch", "name": "PoE switch"},
        {"id": "pc", "type": "edge_pc", "name": "Edge PC"},
        {"id": "plc", "type": "plc", "name": "Line PLC"},
    ],
    "connections": [
        {"from": "cam_1", "to": "sw", "link": "GigE", "purpose": "images"},
        {"from": "sw", "to": "pc", "link": "GigE", "purpose": "images"},
        {"from": "pc", "to": "plc", "link": "Digital I/O", "purpose": "OK/NG"},
        {"from": "plc", "to": "cam_1", "link": "Digital I/O", "purpose": "trigger"},
        {"from": "pc", "to": "light", "link": "Digital I/O", "purpose": "strobe"},
    ],
}
SPEC = {"application": "Defect inspection", "line": {"motion": "moving"}}


class ArchitectureTests(unittest.TestCase):
    def test_valid_and_ids_normalised(self):
        a, err = A.validate_architecture(BASE)
        self.assertIsNone(err)
        self.assertEqual(a["components"][0]["id"], "cam_1")
        self.assertEqual(a["connections"][0]["from"], "cam_1")
        self.assertNotIn("source", a["connections"][0])

    def test_unknown_ids_and_no_computer_rejected(self):
        bad = dict(BASE, connections=BASE["connections"] + [{"from": "pc", "to": "mes", "link": "Ethernet"}])
        _, err = A.validate_architecture(bad)
        self.assertTrue(any("unknown component ids: mes" in e for e in err), err)
        no_pc = dict(BASE, components=[c for c in BASE["components"] if c["id"] != "pc"], connections=[{"from": "cam_1", "to": "sw", "link": "GigE"}])
        _, err = A.validate_architecture(no_pc)
        self.assertTrue(any("edge_pc" in e for e in err), err)

    def test_bandwidth_through_switch(self):
        a, _ = A.validate_architecture(BASE)
        calc = {"summary": {"cameras": 2, "data_rate_mb_s": 180, "camera": "IMX273"}}
        r = A.check_architecture(a, SPEC, calc, 3)
        texts = " ".join(c["text"] for c in r["checks"])
        # both cameras (2 × 90) cross the single switch→PC GigE link: 180 > 88 usable
        self.assertIn("PoE switch → Edge PC carries ~180 MB/s on GigE", texts)
        self.assertIn("Built on Problem spec v3", texts)
        self.assertEqual(r["traffic"]["1"], 180)

    def test_fits_and_structure_warnings(self):
        a, _ = A.validate_architecture(BASE)
        r = A.check_architecture(a, SPEC, {"summary": {"cameras": 2, "data_rate_mb_s": 40}}, 1)
        texts = " ".join(c["text"] for c in r["checks"])
        self.assertIn("Bandwidth fits", texts)
        self.assertEqual(r["summary"]["warnings"], 0, texts)
        bare = dict(BASE, components=[c for c in BASE["components"] if c["id"] not in ("light", "plc")],
                    connections=[c for c in BASE["connections"] if "plc" not in (c["from"], c["to"]) and c["to"] != "light"])
        a2, err = A.validate_architecture(bare)
        self.assertIsNone(err)
        texts = " ".join(c["text"] for c in A.check_architecture(a2, SPEC, None, 1)["checks"])
        self.assertIn("No lighting", texts)
        self.assertIn("nothing triggers", texts)
        self.assertIn("NG result", texts)
        self.assertIn("Bandwidth not checked", texts)

    def test_no_spec_and_camera_shortfall(self):
        a, _ = A.validate_architecture(BASE)
        texts = " ".join(c["text"] for c in A.check_architecture(a, None)["checks"])
        self.assertIn("No locked Problem spec", texts)
        texts = " ".join(c["text"] for c in A.check_architecture(a, SPEC, {"summary": {"cameras": 4}}, 1)["checks"])
        self.assertIn("need 4 camera(s)", texts)

    def test_mermaid(self):
        a, _ = A.validate_architecture(BASE)
        m = A.to_mermaid(a)
        self.assertTrue(m.startswith("flowchart LR"))
        self.assertIn('cam_1["Top camera ×2<br/>1.6 MP GigE"]', m)
        self.assertIn('pc -.->|"Digital I/O: OK/NG"| plc', m)
        self.assertIn('subgraph col0["Capture"]', m)

    def test_spec_calc_integration(self):
        spec = {"parts": [{"name": "casing", "length_mm": 200, "width_mm": 150}], "defects": [{"name": "dent", "min_size_mm": 0.5}],
                "line": {"motion": "moving", "speed_m_min": 30, "parts_per_minute": 60}, "application": "Defect inspection"}
        calc = S.calc_from_spec(dict(spec, line={"motion": "moving", "speed_mm_s": 500, "parts_per_minute": 60}))
        a, _ = A.validate_architecture(BASE)
        r = A.check_architecture(a, spec, calc, 1)
        self.assertTrue(r["checks"])


if __name__ == "__main__":
    unittest.main()
