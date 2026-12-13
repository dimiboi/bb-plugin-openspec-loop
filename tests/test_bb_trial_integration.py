"""Scripted real-instance regressions for source choice and failed trial receipts."""
from pathlib import Path
import shutil
import tempfile
import unittest

from bb_test_instance import DisposableBB, REPO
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
            workflow = sources[1] / "src/workflow.ts"
            workflow.write_text(workflow.read_text().replace(
                'description: "Take an agreed OpenSpec change',
                'description: "Selected comparison copy: take an agreed OpenSpec change', 1))
            first = execute(sources[0], root / "a.json")
            second = execute(sources[1], root / "b.json")
            self.assertEqual(first["status"], "passed", first)
            self.assertEqual(second["status"], "passed", second)
            self.assertEqual(first["fixture"], second["fixture"])
            self.assertNotEqual(first["package"]["sha256"], second["package"]["sha256"])
            self.assertNotEqual(first["scripted"]["workflowSourceSha256"], second["scripted"]["workflowSourceSha256"])
            for report in (first, second):
                self.assertEqual(report["package"]["sha256"], report["package"]["installedSha256"])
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
