#!/usr/bin/env python3
"""Tests fuer scripts/flaky_report.py: Zaehlung ueber mehrere Laeufe, Startwerte, abgebrochene Laeufe.

    python3 scripts/tests/test_flaky_report.py
"""
import importlib.util
import io
import json
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path

SCRIPT = Path(__file__).resolve().parent.parent / "flaky_report.py"
_spec = importlib.util.spec_from_file_location("flaky_report", SCRIPT)
fr = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(fr)

TRX = ('<TestRun xmlns="http://microsoft.com/schemas/VisualStudio/TeamTest/2010"><Results>{}</Results></TestRun>')
OK = '<UnitTestResult testName="A.Gut" outcome="Passed" />'
BAD = ('<UnitTestResult testName="A.Wackelt" outcome="Failed"><Output><ErrorInfo><Message>Zeit | um\nStapel</Message>'
       '</ErrorInfo></Output></UnitTestResult>')


class FlakyReport(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.dir = Path(self._tmp.name)
        self.addCleanup(self._tmp.cleanup)

    def karma(self, project, seed, failed=(), passed=5, aborted=False, delay=0):
        (self.dir / f"karma-{project}-{seed}-{delay}.json").write_text(json.dumps({
            "seed": str(seed), "delayMs": delay, "passed": passed, "aborted": aborted,
            "failed": [{"test": t, "message": "Expected 1 to be 2."} for t in failed]}), encoding="utf-8")

    def run_main(self):
        out = io.StringIO()
        with redirect_stdout(out):
            code = fr.main([str(self.dir), "--summary", str(self.dir / "summary.md")])
        self.assertEqual((self.dir / "summary.md").read_text(encoding="utf-8").strip(), out.getvalue().strip())
        return code, out.getvalue()

    def test_counts_red_runs_per_test_and_names_the_seeds(self):
        self.karma("app", 11, ["Trainer wackelt"])
        self.karma("app", 12)
        self.karma("app", 13, ["Trainer wackelt", "Liste"], delay=1500)
        self.karma("leaguehub", 14)
        code, text = self.run_main()
        self.assertEqual(code, 1)
        self.assertIn("| app | Trainer wackelt | 2 von 3 | Startwert 11; Startwert 13, 1500 ms verzögert | Expected 1 to be 2. |", text)
        self.assertIn("| app | Liste | 1 von 3 |", text)
        self.assertLess(text.index("Trainer wackelt"), text.index("| Liste |"))
        self.assertIn("Läufe: app 3, leaguehub 1", text)

    def test_reads_server_results(self):
        (self.dir / "server-1.trx").write_text(TRX.format(OK + BAD), encoding="utf-8")
        (self.dir / "server-2.trx").write_text(TRX.format(OK), encoding="utf-8")
        code, text = self.run_main()
        self.assertEqual(code, 1)
        self.assertIn("| server | A.Wackelt | 1 von 2 | Lauf server-1 | Zeit \\| um |", text)

    def test_all_green(self):
        self.karma("app", 1)
        code, text = self.run_main()
        self.assertEqual(code, 0)
        self.assertIn("Kein Test war rot.", text)

    def test_a_run_without_a_result_is_not_green(self):
        self.karma("app", 1, passed=0, aborted=True)
        self.karma("kidhub", 2, passed=0)
        (self.dir / "server-1.trx").write_text("<halb", encoding="utf-8")
        code, text = self.run_main()
        self.assertEqual(code, 1)
        for line in ("- app, Startwert 1", "- kidhub, Startwert 2", "- server-1.trx: nicht lesbar"):
            self.assertIn(line, text)

    def test_no_results_at_all(self):
        self.assertEqual(self.run_main()[0], 2)


if __name__ == "__main__":
    unittest.main()
