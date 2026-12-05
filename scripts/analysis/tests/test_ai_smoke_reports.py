"""Phase 1D.1a: the smoke comparison / manifest report scripts (standard library only).

Uses a slice of the committed experiment results in docs/reports/ai-smoke-results/.
"""
import importlib.util
import json
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
REPORTS = ROOT / "scripts" / "reports"
RESULTS = ROOT / "docs" / "reports" / "ai-smoke-results"


def load(name):
    spec = importlib.util.spec_from_file_location(name, REPORTS / f"{name}.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


class SmokeReportTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.paths = {}
        for label in ("A-IN", "C-IN"):
            doc = json.loads((RESULTS / f"{label}.json").read_text(encoding="utf-8"))
            doc["matches"] = doc["matches"][:6] + [m for m in doc["matches"] if m["group"] == "EXTREME"][:2]
            p = Path(cls.tmp.name) / f"{label}.json"
            p.write_text(json.dumps(doc), encoding="utf-8")
            cls.paths[label] = p

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def compare(self, out):
        mod = load("ai_smoke_compare")
        argv = ["x", str(out), f"A={self.paths['A-IN']}", f"C={self.paths['C-IN']}"]
        old = sys.argv
        try:
            sys.argv = argv
            mod.main()
        finally:
            sys.argv = old
        return out.read_text(encoding="utf-8")

    def test_compare_is_deterministic_and_complete(self):
        a = self.compare(Path(self.tmp.name) / "a.md")
        b = self.compare(Path(self.tmp.name) / "b.md")
        self.assertEqual(a, b)
        self.assertIn("Engineering Smoke Test — Not Balance Evidence.", a)
        for heading in ("Main metrics — MATRIX", "Main metrics — EXTREME", "Paired outcome transitions A → C", "Card usage — C"):
            self.assertIn(heading, a)
        self.assertIn("| Matches | 8 | 8 | 0 |", a)

    def test_manifest_keeps_repro_fields_and_optionally_results(self):
        mod = load("ai_smoke_manifest")
        out = Path(self.tmp.name) / "m.json"
        self.assertEqual(mod.main(["x", str(self.paths["A-IN"]), str(out)]), 0)
        m = json.loads(out.read_text(encoding="utf-8"))
        self.assertEqual(len(m["matches"]), 8)
        first = m["matches"][0]
        for k in ("matchId", "matchSeed", "agentSeed", "strategies", "deployments", "firstSeat"):
            self.assertIn(k, first)
        self.assertNotIn("result", first)
        self.assertEqual(mod.main(["x", str(self.paths["A-IN"]), str(out), "--with-results"]), 0)
        self.assertIn("result", json.loads(out.read_text(encoding="utf-8"))["matches"][0])


if __name__ == "__main__":
    unittest.main()
