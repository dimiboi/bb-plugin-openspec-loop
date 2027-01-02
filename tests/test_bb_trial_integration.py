"""Scripted real-instance regressions for source choice and failed trial receipts."""
import json
import os
from pathlib import Path
import signal
import subprocess
import sys
import shutil
import tempfile
import unittest

from bb_test_instance import DisposableBB, REPO, disposable_processes, fixture_events, until
from bb_trial import execute, run_scripted, verify_greeting


class TrialIntegrationTests(unittest.TestCase):
    def test_selected_sources_and_broken_greeting(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            sources = []
            for name in ("a", "b"):
                source = root / name
                shutil.copytree(REPO, source, ignore=shutil.ignore_patterns(".git", "dist", "node_modules", "__pycache__"))
                (source / "node_modules").symlink_to(REPO / "node_modules", target_is_directory=True)
                sources.append(source)
            assignment = sources[1] / "src/assignment.ts"
            assignment.write_text(assignment.read_text().replace(
                'Read-only independent review.',
                'Read-only independent review of the selected comparison copy.', 1))
            first = execute(sources[0], root / "a.json")
            second = execute(sources[1], root / "b.json")
            self.assertEqual(first["status"], "passed", first)
            self.assertEqual(second["status"], "passed", second)
            self.assertEqual(first["fixture"], second["fixture"])
            self.assertNotEqual(first["package"]["sha256"], second["package"]["sha256"])
            self.assertNotEqual(first["scripted"]["reviewDirectionSha256"], second["scripted"]["reviewDirectionSha256"])
            for report in (first, second):
                self.assertEqual(report["package"]["sha256"], report["package"]["installedSha256"])
                counts = report["deliveryCounts"]
                self.assertEqual((counts["receivedDirectives"], counts["assistantDirectives"]), (1, 1))
                self.assertEqual((counts["assistantMessages"], counts["finalDispositions"]), (2, 1))
                self.assertEqual((counts["workerTurns"], counts["fixtureReports"], counts["acceptedNotices"]), (4, 1, 1))
                self.assertEqual((counts["renderedPreviews"], counts["interventionCount"]), ("unavailable", 0))
                self.assertEqual(counts["advanceReceipts"], 1 + counts["settlementRechecks"])
                self.assertEqual(counts["delegatedTransitions"], 3)
                self.assertTrue(report["cleanup"]["portsClosed"])
                self.assertTrue(report["cleanup"]["servicesStopped"])
            def broken(instance, report, timeout):
                run_scripted(instance, report, timeout)
                (instance.checkout / "greet.mjs").write_text('console.log("wrong greeting");\n')
                report["milestone"] = "checking-broken-greeting"
                verify_greeting(instance.checkout, report)
            path = root / "broken.json"
            failed = execute(sources[0], path, scenario=broken)
            self.assertEqual(failed["status"], "failed")
            self.assertEqual(failed["failure"]["assertion"], "greetingOutputs")
            self.assertEqual(failed["failure"]["lastMilestone"], "checking-broken-greeting")
            self.assertFalse(failed["scripted"]["assertions"]["greetingOutputs"])
            self.assertEqual(failed["partialEvidence"]["nativeArchiveInvocations"], 1)
            self.assertEqual(failed["scripted"]["childDispatches"], 4)
            self.assertTrue(failed["cleanup"]["portsClosed"])
            self.assertNotIn("wrong greeting", path.read_text())

    def test_sigterm_while_accepted_revision_reply_is_held(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            report = root / "interrupted.json"
            with (root / "runner.log").open("w") as log:
                process = subprocess.Popen([sys.executable, str(REPO / "tests/bb_trial.py"),
                    "--revision", "within", "--report", str(report), "--timeout", "90"],
                    env={**os.environ, "TMPDIR": temp}, stdout=log, stderr=log, start_new_session=True)
            scratch = None
            try:
                def held_revision():
                    for path in root.glob("loop-trial-*"):
                        if (path / "hold-revision-response").exists() and (path / "accepted-revision").exists():
                            try:
                                if any(row["action"] == "accepted-revision" for row in fixture_events(path)):
                                    return path
                            except json.JSONDecodeError:
                                pass
                    if process.poll() is not None:
                        self.fail("Revision trial exited before the held response")
                    return None
                scratch = until(held_revision, 120)
                os.killpg(process.pid, signal.SIGTERM)
                self.assertEqual(process.wait(30), 128 + signal.SIGTERM)
                partial = json.loads(report.read_text())
                self.assertTrue(partial["interrupted"])
                self.assertEqual(partial["cleanup"], {"portsClosed": True, "servicesStopped": True,
                                                     "workersStopped": True, "temporaryRootRemoved": True})
                self.assertFalse(scratch.exists())
                self.assertEqual(disposable_processes(scratch), [])
            finally:
                if process.poll() is None:
                    os.killpg(process.pid, signal.SIGTERM)
                    try:
                        process.wait(30)
                    except subprocess.TimeoutExpired:
                        os.killpg(process.pid, signal.SIGKILL)
                        process.wait()

    def test_partial_startup_report(self):
        class BrokenStartup(DisposableBB):
            def launch_daemon(self, log="daemon.log"):
                raise RuntimeError("secret-fixture-value")
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "setup.json"
            report = execute(REPO, path, instance_factory=BrokenStartup)
            self.assertEqual(report["status"], "failed")
            self.assertEqual(report["failure"]["lastMilestone"], "starting-services")
            self.assertEqual(report["partialEvidence"]["fixtureEventCount"], 0)
            self.assertTrue(report["cleanup"]["portsClosed"])
            self.assertTrue(report["cleanup"]["servicesStopped"])
            self.assertNotIn("secret-fixture-value", path.read_text())


if __name__ == "__main__":
    unittest.main()
