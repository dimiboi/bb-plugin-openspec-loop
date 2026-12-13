"""Focused lifecycle, seed, report and source-selection checks; never paid models."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest
from unittest.mock import patch

from bb_test_instance import DisposableBB, NODE, REPO, copy_package
from bb_trial import collect_scripted, execute, fingerprint, greeting_outputs, seed


class TrialTests(unittest.TestCase):
    def test_seed_repeatable_and_json_requires_apply(self):
        with tempfile.TemporaryDirectory() as temp:
            a, b = Path(temp) / "a", Path(temp) / "b"
            seed(a)
            seed(b)
            self.assertEqual(fingerprint(a), fingerprint(b))
            subprocess.run([NODE, "--test", "greet.test.mjs"], cwd=a, check=True, capture_output=True)
            with self.assertRaises(subprocess.CalledProcessError):
                greeting_outputs(a)

    def test_partial_startup_retains_original_error_and_closes_ports(self):
        with tempfile.TemporaryDirectory() as temp:
            instance = DisposableBB(Path(temp))
            original = RuntimeError("fixture startup failure")
            with patch.object(instance, "launch_daemon", side_effect=original):
                with self.assertRaises(RuntimeError) as raised:
                    with instance:
                        self.fail("startup unexpectedly succeeded")
            self.assertIs(raised.exception, original)
            self.assertEqual(instance.cleanup, {"portsClosed": True, "servicesStopped": True})

    def test_caller_exception_after_readiness_closes_ports(self):
        with tempfile.TemporaryDirectory() as temp:
            instance = DisposableBB(Path(temp))
            original = AssertionError("fixture caller failure")
            with self.assertRaises(AssertionError) as raised:
                with instance:
                    self.assertTrue(instance.project_id)
                    raise original
            self.assertIs(raised.exception, original)
            self.assertEqual(instance.cleanup, {"portsClosed": True, "servicesStopped": True})

    def test_failures_preserve_partial_report_without_error_text(self):
        class FakeInstance:
            def __init__(self, root, source, extra_env):
                self.root, self.source = root, source
                self.checkout = root / "checkout"
                self.checkout.mkdir()
                self.cleanup = {"portsClosed": True, "servicesStopped": True}
            def __enter__(self):
                return self
            def __exit__(self, *args):
                return False
            def install(self):
                self.package = copy_package(self.root, self.source)
        with tempfile.TemporaryDirectory() as temp:
            source = Path(temp) / "source"
            source.mkdir()
            (source / "package.json").write_text("{}")
            (source / "marker.txt").write_text("build A")
            def fail(instance, report, timeout):
                report["observations"] = {"firstAssertion": True}
                raise AssertionError("secret-credential fixture@example.invalid /private/path")
            report_path = Path(temp) / "report.json"
            first = execute(source, report_path, instance_factory=FakeInstance, scenario=fail)
            self.assertEqual(first["observations"], {"firstAssertion": True})
            self.assertTrue(first["cleanup"]["portsClosed"])
            self.assertEqual(first["package"]["sha256"], first["package"]["installedSha256"])
            self.assertNotIn("secret-credential", report_path.read_text())
            (source / "marker.txt").write_text("build B")
            second = execute(source, report_path, instance_factory=FakeInstance, scenario=fail)
            self.assertEqual(first["fixture"], second["fixture"])
            self.assertNotEqual(first["package"], second["package"])
            def setup_failure(*args, **kwargs):
                raise RuntimeError("secret-credential")
            failed = execute(source, report_path, instance_factory=setup_failure)
            self.assertEqual(failed["failure"]["stage"], "setup")
            self.assertTrue(failed["cleanup"]["portsClosed"])
            self.assertNotIn("secret-credential", report_path.read_text())

    def test_private_environment_filters_operator_provider_state(self):
        with tempfile.TemporaryDirectory() as temp, patch.dict(os.environ, {
            "OPENAI_API_KEY": "secret-fixture-value", "CODEX_HOME": "/operator/private",
            "EXAMPLE_API_KEY": "secret-unrelated-fixture",
            "BB_THREAD_ID": "thr_fixture_operator", "XDG_CONFIG_HOME": "/operator/config"}):
            instance = DisposableBB(Path(temp))
            self.assertEqual(instance.env["HOME"], str(Path(temp).resolve() / "home"))
            for key in ["OPENAI_API_KEY", "EXAMPLE_API_KEY", "CODEX_HOME", "BB_THREAD_ID", "XDG_CONFIG_HOME"]:
                self.assertNotIn(key, instance.env)
            self.assertNotIn("secret-fixture-value", json.dumps(instance.env))
            self.assertNotIn("secret-unrelated-fixture", json.dumps(instance.env))

    def test_missing_child_history_cannot_report_zero_interventions(self):
        class Instance:
            trial_parent = "thr_fixture_parent"
            def history(self, *args):
                return [{"type": "call", "childThreadId": f"thr_fixture_child_{n}"} for n in range(4)]
            def thread_events(self, thread):
                if thread == "thr_fixture_child_3":
                    return []
                return [{"type": "client/turn/requested", "data": {}},
                        {"type": "turn/started", "data": {}},
                        {"type": "turn/completed", "data": {}}]
        with tempfile.TemporaryDirectory() as temp:
            instance = Instance()
            instance.root = Path(temp)
            (instance.root / "submission.json").write_text('{"workflowId":"wfr_fixture_run"}')
            report = {}
            collect_scripted(instance, report)
            self.assertEqual(report["scripted"]["interventionCount"], "unknown")
            self.assertEqual(report["scripted"]["parentWakeUps"], 0)
            self.assertEqual(report["scripted"]["interventionEvidence"], "incomplete")


if __name__ == "__main__":
    unittest.main()
