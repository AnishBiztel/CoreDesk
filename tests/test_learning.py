import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "api"))
import _learning as L  # noqa: E402


class FakeSources:
    def __init__(self):
        self.n = 0

    def add(self, *a, **k):
        self.n += 1
        return f"S{self.n}"


class LearningTests(unittest.TestCase):
    def test_prompt_block_marks_client_lessons(self):
        text = L.prompt_block([{"stage": "Approach", "text": "Use dome lights on shiny parts."},
                               {"stage": "General", "text": "Reports as PDF.", "client_id": "c1"}],
                              lambda cid: "Ather" if cid == "c1" else "")
        self.assertIn("- [Approach] Use dome lights on shiny parts.", text)
        self.assertIn("- [General · only for Ather] Reports as PDF.", text)
        self.assertEqual(L.prompt_block([], lambda c: ""), "")

    def test_example_result_trims_and_cites(self):
        rows = [{"kind": "document", "title": "Proposal", "text": "x" * 9000, "client_id": None,
                 "created_by_email": "anish@biztel.ai", "created_at": "2026-12-01T10:00:00", "similarity": 0.812}]
        out = L.example_result(rows, FakeSources(), lambda c: "")
        ex = out["examples"][0]
        self.assertEqual(ex["source"], "S1")
        self.assertEqual(ex["approved_by"], "anish")
        self.assertEqual(ex["approved_on"], "2026-12-01")
        self.assertTrue(ex["text"].endswith("[…]") and len(ex["text"]) < 6100)
        self.assertEqual(L.example_result([], FakeSources(), lambda c: "")["examples"], [])

    def test_parse_json_tolerates_fences(self):
        self.assertEqual(L.parse_json('```json\n{"lessons": []}\n```'), {"lessons": []})
        self.assertEqual(L.parse_json('Here: {"lessons": [{"text": "a"}]} done'), {"lessons": [{"text": "a"}]})

    def test_tools_are_well_formed(self):
        self.assertIn("Approach", L.LESSON_TOOL["parameters"]["properties"]["stage"]["enum"])
        self.assertEqual(L.EXAMPLES_TOOL["parameters"]["properties"]["kind"]["enum"], list(L.EXAMPLE_KINDS))


if __name__ == "__main__":
    unittest.main()
