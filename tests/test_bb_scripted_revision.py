"""Focused checks for portable revision fixture setup and explicit trial modes."""
import copy
import json
from pathlib import Path
import subprocess
import tempfile
import unittest

from bb_scripted_revision import configure_revision_fixture, saved_acceptance, saved_verify_checks
from bb_test_instance import REPO


class RevisionFixtureTests(unittest.TestCase):
    def verify_artifact(self):
        checks = json.loads((REPO / "tests/fixtures/greeting-verify-checks.json").read_text())
        result = dict(destination="next", reason="Verified the greeting contract", checks=checks, findings=[])
        acceptance = dict(phase="Verify", run="wfr_fixture_verify", attempt="attempt-fixture",
            call="call-fixture", child="thr_fixture_worker", fingerprint="fixture-fingerprint", result=result)
        record = dict(id="handoff-fixture", acceptances=[acceptance], checks=checks,
            evidence={"Verify": dict(call=acceptance["call"], attempt=acceptance["attempt"], result=result)})
        run = dict(id=acceptance["run"], args=dict(handoff=record["id"], attempt=acceptance["attempt"]))
        call = dict(id=acceptance["call"], runId=run["id"], childThreadId=acceptance["child"], phase="Verify", source="live")
        return record, run, call, dict(checks=checks)

    def test_saved_verify_uses_loop_acceptance_without_stock_payload(self):
        record, run, call, outcome = self.verify_artifact()
        for transport in (None, "Unrelated worker text"):
            with self.subTest(transport=transport):
                call["result"] = transport
                saved = saved_acceptance(record, run, call)
                self.assertEqual(saved, record["acceptances"][0])
                self.assertTrue(saved_verify_checks(record, saved, outcome))

    def test_wrong_stock_identity_cannot_select_an_acceptance(self):
        for field, wrong in (("id", "other-call"), ("runId", "wfr_fixture_other"),
                ("childThreadId", "thr_fixture_other"), ("phase", "Review"), ("source", "replay")):
            with self.subTest(field=field):
                record, run, call, _ = self.verify_artifact()
                call[field] = wrong
                self.assertIsNone(saved_acceptance(record, run, call))
        for field in ("handoff", "attempt"):
            with self.subTest(field=field):
                record, run, call, _ = self.verify_artifact()
                run["args"][field] = "fixture-other"
                self.assertIsNone(saved_acceptance(record, run, call))

    def test_only_one_current_acceptance_can_match(self):
        record, run, call, _ = self.verify_artifact()
        saved = record["acceptances"][0]
        record["acceptances"].append({**saved, "superseded": True})
        self.assertEqual(saved_acceptance(record, run, call), saved)
        record["acceptances"][1].pop("superseded")
        self.assertIsNone(saved_acceptance(record, run, call))
        saved["superseded"] = True
        record["acceptances"][1]["superseded"] = True
        self.assertIsNone(saved_acceptance(record, run, call))

    def test_verify_checks_survive_evidence_and_closeout(self):
        for storage in ("saved", "evidence", "record", "outcome"):
            with self.subTest(storage=storage):
                record, run, call, outcome = self.verify_artifact()
                saved = saved_acceptance(record, run, call)
                locations = dict(saved=saved["result"], evidence=record["evidence"]["Verify"]["result"],
                    record=record, outcome=outcome)
                # Change this copy in isolation; all four start with the same checks.
                if storage == "evidence":
                    record["evidence"]["Verify"]["result"] = copy.deepcopy(locations["evidence"])
                    locations["evidence"] = record["evidence"]["Verify"]["result"]
                locations[storage]["checks"] = locations[storage]["checks"][:-1]
                self.assertFalse(saved_verify_checks(record, saved, outcome))

    def test_verify_evidence_must_reference_the_saved_acceptance(self):
        record, run, call, outcome = self.verify_artifact()
        saved = saved_acceptance(record, run, call)
        saved["acceptanceId"] = "acceptance-fixture"
        self.assertFalse(saved_verify_checks(record, saved, outcome))
        record["evidence"]["Verify"]["acceptanceId"] = saved["acceptanceId"]
        self.assertTrue(saved_verify_checks(record, saved, outcome))

    def test_worker_configuration_does_not_launch_or_inject(self):
        class Instance:
            def __init__(self, root):
                self.root, self.calls = root, []
            def bb(self, *args):
                self.calls.append(args)
        with tempfile.TemporaryDirectory() as temp:
            instance = Instance(Path(temp))
            provider = configure_revision_fixture(instance, notices="single")
            self.assertEqual(provider, "acp-loop-fixture")
            self.assertTrue((instance.root / "greeting-control").exists())
            self.assertFalse((instance.root / "hold-revision-response").exists())
            self.assertEqual(json.loads((instance.root / "revision-config.json").read_text()),
                dict(scope="within", delivery="lost", cliMode="json", notices="single"))
            self.assertTrue(all(call[0] == "plugin" for call in instance.calls))
            configured = json.loads(instance.calls[-1][-1])[0]
            self.assertEqual(configured["env"]["LOOP_FIXTURE_ROOT"], str(instance.root))
            self.assertTrue(Path(configured["args"][0]).is_file())

    def test_bad_variant_fails_before_writing(self):
        class Instance:
            pass
        for options in (dict(scope="unknown"), dict(delivery="unknown"),
                        dict(cli_mode="unknown"), dict(notices="unknown")):
            with self.assertRaises(ValueError):
                configure_revision_fixture(Instance(), **options)

    def test_live_and_scripted_modes_are_exclusive(self):
        result = subprocess.run(["python3", str(REPO / "tests/bb_trial.py"), "--report", "/tmp/unused-revision-report.json",
            "--live-revision", "--revision", "within"], capture_output=True, text=True)
        self.assertEqual(result.returncode, 2)
        self.assertIn("not allowed with argument", result.stderr)


if __name__ == "__main__":
    unittest.main()
