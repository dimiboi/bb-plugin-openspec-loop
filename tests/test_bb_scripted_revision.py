"""Focused checks for portable revision fixture setup and explicit trial modes."""
import copy
import hashlib
import json
from pathlib import Path
import subprocess
import tempfile
import unittest

from bb_scripted_revision import compact_verify_artifact, configure_revision_fixture, unopened_verify_artifact
from bb_test_instance import REPO


class RevisionFixtureTests(unittest.TestCase):
    def verify_artifact(self):
        checks = json.loads((REPO / "tests/fixtures/greeting-verify-checks.json").read_text())
        result = dict(kind="clean", evidence="Verified the greeting contract", checks=checks, findings=[])
        latest = dict(phase="Verify", attempt="attempt-fixture", call="call-fixture", child="thr_fixture_worker",
            fingerprint="fixture-fingerprint", result=result)
        record = dict(id="handoff-fixture", latest=latest, checks=checks, evidence={"Verify": {"result": result}})
        run = dict(id="run-fixture", args=dict(handoff=record["id"], attempt=latest["attempt"], step="Verify", resultTransport="ack-v1"))
        payload = dict(version=1, handoff=record["id"], attempt=latest["attempt"], run=run["id"], call=latest["call"],
            worker=latest["child"], phase="Verify", fingerprint=latest["fingerprint"], result=result)
        digest = hashlib.sha256(json.dumps(payload, sort_keys=True, separators=(",", ":")).encode()).hexdigest()
        call = dict(id=latest["call"], childThreadId=latest["child"], phase="Verify", source="live",
            result=dict(receipt="loop-ack-v1:" + digest))
        return record, run, call, dict(checks=checks)

    def test_compact_receipt_binds_all_seven_accepted_checks(self):
        self.assertTrue(all(compact_verify_artifact(*self.verify_artifact()).values()))

    def test_final_outcome_cannot_drop_the_seventh_check(self):
        record, run, call, outcome = copy.deepcopy(self.verify_artifact())
        outcome["checks"] = outcome["checks"][:6]
        observed = compact_verify_artifact(record, run, call, outcome)
        self.assertTrue(observed["compactVerifyReceipt"])
        self.assertFalse(observed["allAcceptedVerifyChecksPreserved"])

    def test_edited_check_invalidates_compact_receipt(self):
        record, run, call, outcome = copy.deepcopy(self.verify_artifact())
        record["latest"]["result"]["checks"][6] = "Changed seventh accepted check"
        self.assertFalse(compact_verify_artifact(record, run, call, outcome)["compactVerifyReceipt"])

    def test_full_verdict_and_wrong_worker_are_not_compact_proof(self):
        record, run, call, outcome = self.verify_artifact()
        call["result"] = record["latest"]["result"]
        self.assertFalse(compact_verify_artifact(record, run, call, outcome)["compactVerifyReceipt"])
        record, run, call, outcome = self.verify_artifact()
        call["childThreadId"] = "thr_fixture_other"
        self.assertFalse(compact_verify_artifact(record, run, call, outcome)["verifyReceiptIdentity"])

    def test_retry_prefix_and_old_multifield_ack_are_not_interchangeable(self):
        record, run, call, outcome = self.verify_artifact()
        receipt = call["result"]["receipt"]
        call["result"] = dict(receipt=receipt.replace("loop-ack-v1:", "loop-retry-v1:"))
        self.assertFalse(compact_verify_artifact(record, run, call, outcome)["compactVerifyReceipt"])
        call["result"] = dict(kind="loop-ack", version=1, digest=receipt.split(":")[1], retryable=False)
        self.assertFalse(compact_verify_artifact(record, run, call, outcome)["compactVerifyReceipt"])

    def test_missing_digest_cannot_grant_opened_or_result_authority(self):
        record = dict(workflowId="run-fixture", clearance=dict(phase="Verify", call="call-fixture", child="thr_fixture_worker"),
            latest=dict(call="earlier-call"), writerEvidence=dict(grants=[dict(run="run-fixture", call="call-fixture",
                child="thr_fixture_worker", phase="Verify")]))
        self.assertTrue(unopened_verify_artifact(record, "thr_fixture_worker", "run-fixture"))
        opened = copy.deepcopy(record)
        opened["clearance"]["opened"] = True
        self.assertFalse(unopened_verify_artifact(opened, "thr_fixture_worker", "run-fixture"))
        accepted = copy.deepcopy(record)
        accepted["latest"]["call"] = "call-fixture"
        self.assertFalse(unopened_verify_artifact(accepted, "thr_fixture_worker", "run-fixture"))
        self.assertFalse(unopened_verify_artifact(record, "thr_fixture_other", "run-fixture"))
        witnessed = copy.deepcopy(record)
        witnessed["continuation"] = dict(accepted=[dict(call="call-fixture")])
        self.assertFalse(unopened_verify_artifact(witnessed, "thr_fixture_worker", "run-fixture"))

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
