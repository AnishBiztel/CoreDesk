"""Checks for the knowledge base's chunking, record splitting and result merging.
Run:  python -m unittest discover -s tests"""
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "api"))
import _knowledge as kb  # noqa: E402


class Chunking(unittest.TestCase):
    def test_short_text_is_one_chunk(self):
        self.assertEqual(kb.chunk_text("Glare from tube lights."), ["Glare from tube lights."])
        self.assertEqual(kb.chunk_text("   \n\n  "), [])

    def test_long_text_splits_on_paragraphs_with_overlap(self):
        paras = [f"Paragraph {i}. " + ("word " * 60).strip() + "." for i in range(20)]
        chunks = kb.chunk_text("\n\n".join(paras))
        self.assertGreater(len(chunks), 3)
        self.assertTrue(all(len(c) <= kb.CHUNK_SIZE + 10 for c in chunks))
        # Every paragraph survives somewhere, and later chunks start with the end of the previous one.
        joined = " ".join(chunks)
        for i in range(20):
            self.assertIn(f"Paragraph {i}.", joined)
        self.assertIn(" … ", chunks[1])

    def test_one_huge_paragraph_is_cut_at_words(self):
        chunks = kb.chunk_text("lighting " * 1000)
        self.assertGreater(len(chunks), 4)
        self.assertTrue(all(not c.startswith("ghting") for c in chunks))

    def test_hash_changes_with_content(self):
        self.assertNotEqual(kb.text_hash("a"), kb.text_hash("b"))
        self.assertEqual(kb.text_hash("a", 1), kb.text_hash("a", 1))

    def test_file_categories(self):
        self.assertEqual(kb.file_category("Report.PDF"), "pdf")
        self.assertEqual(kb.file_category("line.jpg"), "image")
        self.assertEqual(kb.file_category("notes.docx"), "office")
        self.assertIsNone(kb.file_category("video.mp4"))


class Records(unittest.TestCase):
    def test_record_parts_are_separate_sources(self):
        c = {"id": "c1", "overview": "Battery casing inspection", "stage": "POC", "gathering": [{"question": "Lighting?", "answer": "Tube lights"}],
             "issues": [{"text": "Glare", "resolved": False}], "specs": [], "gtd": []}
        src = kb.record_sources(c, "Ather", comments=[{"user_email": "a@b.c", "body": "Reflective surface", "created_at": "2026-12-01"}],
                                solution={"version": 2, "data": {"title": "Casing inspection", "problem_statement": "Scratches",
                                                                 "defects": [{"name": "Scratch", "min_size_mm": 0.3}]}})
        refs = {s["ref"]: s for s in src}
        self.assertEqual(set(refs), {"c1:summary", "c1:record", "c1:gathering", "c1:issues", "c1:comments", "c1:solution"})
        self.assertIn("Q: Lighting?\nA: Tube lights", refs["c1:gathering"]["text"])
        self.assertIn("≥ 0.3 mm", refs["c1:solution"]["text"])
        self.assertEqual(refs["c1:solution"]["kind"], "Solution file")


class Merge(unittest.TestCase):
    def test_merge_prefers_items_in_both_lists_and_dedupes(self):
        a = [{"client_id": "c", "text": "Glare from tube lights"}, {"client_id": "c", "text": "Report on lighting"}]
        b = [{"client_id": "c", "text": "Report on lighting"}, {"client_id": "c", "text": "Something else"}]
        out = kb.merge_hits(a, b)
        self.assertEqual(out[0]["text"], "Report on lighting")
        self.assertEqual(len(out), 3)


if __name__ == "__main__":
    unittest.main()
