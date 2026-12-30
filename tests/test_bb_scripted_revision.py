"""Focused checks for portable revision fixture setup and explicit trial modes."""
import copy
import hashlib
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from types import SimpleNamespace
from unittest.mock import Mock, patch
from urllib.error import URLError

from bb_scripted_delivery import DeliveryFailure, ScriptedDelivery
from test_bb_live_probe import event, notice

from bb_scripted_revision import (configure_revision_fixture, run_scripted_revision, saved_acceptance,
                                  saved_verify_checks, wait_for_apply, wait_for_revise_clearance)
from bb_test_instance import NODE, REPO


class DeliveryTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name)
        self.run_id = "loop_fixture_review"
        self.parent = "thr_fixture_parent"
        self.handoff = "fixture-handoff"
        (root / "submission.json").write_text(json.dumps(dict(handoff=self.handoff, runId=self.run_id)))
        self.events = []
        self.rows = []
        self.attempts = [dict(runId=self.run_id, phase="Review", state="completed", completion={"at":2},
                              handoffId=self.handoff, ownerThreadId=self.parent, attempt="first", callId="first-call")]
        self.instance = SimpleNamespace(root=root, bb=Mock(),
            loop_attempts=Mock(return_value=self.attempts), thread_events=Mock(return_value=self.rows))
        self.report = {}
        self.driver = ScriptedDelivery(self.instance, self.report, 1, lambda _: self.events.copy())
        self.driver.parent = self.parent
        self.receipt = dict(thread=self.parent, action="parent-report", notification=self.run_id,
            runId=self.run_id, handoff=self.handoff, injected=False, checkoutReleased=False)

    def bind(self):
        child = dict(runId="loop_fixture_apply", predecessor=self.run_id, ownerThreadId=self.parent,
                     reservedAt=10, handoffId=self.handoff, attempt="second", callId="second-call")
        self.attempts.append(child)
        return child

    def snapshot(self):
        self.driver.wait("apply-completion", lambda _: True, self.run_id)
        self.driver.freeze(DeliveryFailure("timeout"))
        self.instance.bb.assert_not_called()
        return self.report["delivery"]

    def test_notice_accepted_report_reply_and_binding_are_separate(self):
        self.events.append(dict(self.receipt, injected=True))
        data = self.snapshot()
        self.assertEqual((data["injected"], data["notice"], data["fixtureReport"]), ("observed", "absent", "absent"))
        incoming = notice(self.run_id, 3)
        incoming["data"]["requestId"] = "request"
        self.rows.append(incoming)
        self.assertEqual(self.snapshot()["accepted"], "absent")
        self.rows.extend([event("turn/started", 4), event("turn/input/accepted", 5, clientRequestId="request")])
        data = self.snapshot()
        self.assertEqual((data["notice"], data["accepted"], data["fixtureReport"]), ("observed", "observed", "absent"))
        self.events.append(dict(self.receipt, replyDigest=hashlib.sha256(b"our reply").hexdigest()))
        self.bind()
        data = self.snapshot()
        self.assertEqual((data["fixtureReport"], data["reply"], data["successor"]), ("observed", "absent", "observed"))
        self.rows.append(event("item/completed", 6, item={"type": "agentMessage", "text": "other input"}))
        self.assertEqual(self.snapshot()["reply"], "unavailable")
        self.rows.append(event("item/completed", 7, item={"type": "agentMessage", "text": "our reply"}))
        self.assertEqual(self.snapshot()["reply"], "observed")
        self.rows.insert(-1, event("turn/input/accepted", 6, clientRequestId="another"))
        self.assertEqual(self.snapshot()["reply"], "unavailable")

    def test_clearance_failure_keeps_owner_and_successor_evidence_separate(self):
        from bb_trial import delivery_details
        self.attempts[0].update(phase="Apply", state="failed")
        child = self.bind()
        child.update(state="running", completion={})
        self.events.extend([dict(self.receipt, decision={"id": "expected"}),
            dict(action="owner-decision-answered", thread=self.parent, runId=self.run_id, decision="expected"),
            dict(action="waiting", stage="Revise", runId=child["runId"], kind="gate-error", reason="private"),
            dict(action="cleared", stage="Verify", runId="loop_fixture_unrelated"),
            dict(action="error", message="private")])
        with self.assertRaises(DeliveryFailure) as failure:
            self.driver.wait("revise-clearance", lambda _: False, self.run_id)
        self.driver.freeze(failure.exception)
        data = delivery_details(self.report["delivery"])
        self.assertEqual((data["phase"], data["executionState"], data["answerRecorded"]), ("Apply", "failed", True))
        self.assertEqual((data["successorPhase"], data["successorStatus"], data["successorClearance"]),
                         ("Revise", "running", "gate-error"))
        self.assertNotIn("private", json.dumps(data))
        child.update(dispatchedAt=101, phase="Revise")
        with patch("bb_scripted_delivery.time.time", return_value=.1):
            self.driver.freeze(failure.exception)
        data = delivery_details(self.report["delivery"])
        self.assertEqual(data["successor"], "observed")
        for key in ("successorPhase", "successorStatus", "successorClearance"):
            self.assertEqual(data[key], "unavailable")
        self.events[1]["decision"] = "different"
        child["ownerThreadId"] = "thr_fixture_other"
        self.driver.freeze(failure.exception)
        data = delivery_details(self.report["delivery"])
        for key in ("answerRecorded", "successorPhase", "successorStatus", "successorClearance"):
            self.assertEqual(data[key], "unavailable")

    def test_snapshot_keeps_new_valid_records_and_running_execution_state(self):
        self.driver.wait("apply-completion", lambda _: True, self.run_id)
        self.attempts[0].update(state="running", completion={})
        self.events.append(dict(self.receipt, injected=True))
        self.driver.freeze(DeliveryFailure("timeout"))
        data = self.report["delivery"]
        self.assertEqual((data["injected"], data["executionState"], data["phase"]), ("observed", "running", "Review"))
        trace = self.instance.root / "events.jsonl"
        trace.write_text(json.dumps(self.events[0]) + '\n{"action":')
        self.driver.events = []
        from bb_trial import fixture_events
        self.driver.read_events = fixture_events
        self.driver.freeze(DeliveryFailure("timeout"))
        data = self.report["delivery"]
        self.assertEqual((data["injected"], data["fixtureReport"]), ("observed", "unavailable"))

    def test_failed_wait_is_frozen_before_worker_release(self):
        root = self.instance.root
        self.instance.checkout = root
        self.instance.machine = {"id": "fixture"}
        self.instance.project_id = "fixture"
        def bb(*args, **kwargs):
            if args[:2] == ("thread", "spawn"):
                self.assertTrue((root / "delivery-deadline").exists())
                return {"id": self.parent}
            self.assertEqual(args[0], "plugin")

        def history(*args, **kwargs):
            self.assertTrue((root / "hold-revision-response").exists())
            self.assertTrue((root / "hold-first-revise").exists())
            return [notice(self.run_id)]

        self.instance.bb = bb
        self.instance.thread_events = history
        self.events.append(dict(self.receipt, failure="settlement", settlement="private diagnostic"))
        with patch("bb_scripted_revision.fixture_events", return_value=self.events):
            with self.assertRaisesRegex(DeliveryFailure, "settlement"):
                run_scripted_revision(self.instance, self.report, timeout=1)
        self.assertFalse((root / "hold-revision-response").exists())
        self.assertFalse((root / "hold-first-revise").exists())
        self.assertEqual(self.report["delivery"]["notice"], "observed")
        self.assertNotIn("private diagnostic", json.dumps(self.report))

    def test_refused_resume_records_the_answer_and_stops_before_revise(self):
        self.events.append(dict(self.receipt, action="owner-failure", failure="resume-refused", answerRecorded=True))
        with self.assertRaisesRegex(DeliveryFailure, "resume-refused") as failure:
            wait_for_revise_clearance(self.driver, self.run_id)
        self.driver.freeze(failure.exception)
        self.assertTrue(self.report["delivery"]["answerRecorded"])
        self.assertEqual(self.report["delivery"]["wait"], "owner-resume")

    def test_revise_clearance_waits_for_the_direct_successor(self):
        child = self.bind()
        child.update(runId="loop_fixture_revise", phase="Revise", state="running")
        unrelated = "loop_fixture_unrelated"
        self.attempts.append(dict(runId=unrelated, predecessor="loop_fixture_other"))
        self.events.extend([
            dict(action="owner-decision-answered", thread=self.parent, runId=self.run_id, decision="expected"),
            dict(action="cleared", stage="Revise", runId=unrelated),
            dict(action="waiting", stage="Revise", runId=child["runId"], kind="pending"),
        ])
        direct = dict(action="cleared", stage="Revise", runId=child["runId"])

        def finish_clearance(_):
            self.instance.bb.assert_not_called()
            self.events.append(direct)

        with patch("bb_scripted_delivery.time.sleep", side_effect=finish_clearance) as poll:
            self.assertEqual(wait_for_revise_clearance(self.driver, self.run_id), direct)
        poll.assert_called_once()
        self.instance.bb.assert_not_called()
        self.assertIn(child["runId"], self.driver.runs)
        self.assertNotIn(unrelated, self.driver.runs)
        # A later wait must not spend its budget inspecting the rejected clearance again.
        self.instance.loop_attempts.side_effect = TimeoutError()
        self.assertTrue(self.driver.wait("active-replay", lambda _: True, self.run_id))
        self.assertEqual(self.instance.loop_attempts.call_count, 2)

    def test_earlier_unrelated_clearance_cannot_enable_its_parent_failure(self):
        child = self.bind()
        child.update(runId="loop_fixture_revise", phase="Revise", state="running")
        unrelated = "loop_fixture_unrelated"
        self.attempts.append(dict(runId=unrelated, predecessor="loop_fixture_other"))
        direct = dict(action="cleared", stage="Revise", runId=child["runId"])
        self.events.append(dict(action="cleared", stage="Revise", runId=unrelated))
        self.driver.wait("decision-replay", lambda _: True, self.run_id)
        self.events.extend([
            dict(action="owner-decision-answered", thread=self.parent, runId=self.run_id, decision="expected"),
            dict(self.receipt, notification=unrelated, runId=unrelated, failure="blocked"),
            direct,
        ])
        self.assertEqual(wait_for_revise_clearance(self.driver, self.run_id), direct)
        self.assertNotIn(unrelated, self.driver.runs)

    def test_revise_clearance_requires_matching_saved_attempt(self):
        child = self.bind()
        child.update(runId="loop_fixture_revise", phase="Revise", state="running")
        self.events.extend([dict(action="owner-decision-answered", thread=self.parent, runId=self.run_id),
                            dict(action="cleared", stage="Revise", runId=child["runId"])])
        for field, value in (("ownerThreadId", "thr_fixture_other"), ("handoffId", "other"),
                             ("callId", "first-call")):
            with self.subTest(field=field):
                self.instance.loop_attempts.return_value = [self.attempts[0], dict(child, **{field: value})]
                with self.assertRaisesRegex(DeliveryFailure, "^lineage$"):
                    wait_for_revise_clearance(self.driver, self.run_id)
                self.assertNotIn(child["runId"], self.driver.runs)

    def test_revise_clearance_proof_must_arrive_before_the_deadline(self):
        child = self.bind()
        child.update(runId="loop_fixture_revise", phase="Revise", state="running")
        self.events.extend([dict(action="owner-decision-answered", thread=self.parent, runId=self.run_id),
                            dict(action="cleared", stage="Revise", runId=child["runId"])])
        with patch("bb_scripted_delivery.time.monotonic") as clock:
            clock.return_value = 10
            self.driver.deadline = 11

            def finish_history(*args):
                clock.return_value = 11
                return self.attempts

            self.instance.loop_attempts.side_effect = finish_history
            with self.assertRaisesRegex(DeliveryFailure, "^timeout$"):
                wait_for_revise_clearance(self.driver, self.run_id)
        self.assertNotIn(child["runId"], self.driver.runs)

    def test_delegated_failure_before_clearance_needs_exact_parent_lineage(self):
        (self.instance.root / "grant-continuation").touch()
        self.attempts[0]["continuePhases"] = True
        child = self.bind()
        child.update(phase="Apply", state="failed", trigger="delegated", continuePhases=True)
        for run in ("loop_fixture_unrelated", child["runId"]):
            self.events.append(dict(self.receipt, notification=run, runId=run, failure="blocked"))
        with self.assertRaisesRegex(DeliveryFailure, "blocked") as raised:
            self.driver.wait("archive-release", lambda _: True)
        self.driver.freeze(raised.exception)
        self.assertNotIn("loop_fixture_unrelated", self.driver.runs)
        self.assertEqual(self.report["delivery"]["phase"], "Apply")
        self.assertEqual(self.report["deliveryCounts"]["delegatedTransitions"], "unavailable")
        self.instance.bb.assert_not_called()

    def test_workerless_hold_interrupts_archive_wait_and_retains_exact_predecessor(self):
        from bb_trial import delivery_details
        (self.instance.root / "grant-continuation").touch()
        self.attempts[0]["continuePhases"] = True
        child = self.bind()
        child.update(phase="Apply", state="held", trigger="delegated", continuePhases=True,
                     holdNotice=dict(state="sent", at=12, messageSequence=15))
        run = child["runId"]
        execution = dict(child, current=True)
        self.events.append(dict(self.receipt, notification=run, runId=run, attempt=child["attempt"],
            execution=execution, failure="launch-held", settlement="no worker"))
        self.rows.extend([event("client/turn/requested", 15, requestId="hold", originPluginId="openspec-loop",
            source="tell", input=[dict(type="text", visibility="agent-only",
            text=f"OpenSpec Loop Apply run {run} has no verified worker. Checkout held.")]),
            event("turn/started", 16), event("turn/input/accepted", 17, clientRequestId="hold")])
        with patch("bb_scripted_delivery.time.sleep", side_effect=AssertionError("waited for completion")):
            with self.assertRaisesRegex(DeliveryFailure, "^launch-held$") as caught:
                self.driver.completion("archive-release")
        self.driver.freeze(caught.exception)
        data = delivery_details(self.report["delivery"])
        self.assertEqual((data["priorPhase"], data["priorState"]), ("Review", "completed"))
        self.assertEqual((data["phase"], data["executionState"], data["checkoutReleased"]), ("Apply", "held", False))
        self.assertEqual((data["holdNotice"], data["holdAccepted"], data["notice"]), ("observed", "observed", "absent"))
        self.assertEqual(self.report["deliveryCounts"]["advanceReceipts"], 0)
        self.instance.bb.assert_not_called()

    def test_unrelated_or_superseded_hold_cannot_interrupt_a_wait(self):
        self.attempts[0]["continuePhases"] = True
        child = self.bind()
        child.update(phase="Apply", state="held", trigger="delegated", continuePhases=True)
        for override in (dict(attempt="stale"), dict(notification="loop_fixture_other"),
                         dict(execution=dict(child, callId="other-call")), dict(checkoutReleased=True)):
            self.events.append(dict(self.receipt, notification=child["runId"], runId=child["runId"],
                attempt=child["attempt"], execution=child, failure="launch-held") | override)
        self.assertTrue(self.driver.wait("archive-release", lambda _: True))
        self.assertNotIn(child["runId"], self.driver.runs)
        self.assertIsNone(self.driver.launch_binding)

    def test_owner_resumed_run_failure_stops_before_clearance(self):
        from bb_trial import delivery_details
        self.attempts[0].update(phase="Apply", state="failed")
        child = self.bind()
        child.update(runId="loop_fixture_revise", phase="Revise", state="failed", dispatchedAt=12, completion={"at":20})
        self.events.extend([
            dict(self.receipt, decision={"id": "expected"}),
            dict(action="owner-decision-answered", thread=self.parent, runId=self.run_id, decision="expected"),
            dict(self.receipt, notification="loop_fixture_unrelated", runId="loop_fixture_unrelated",
                 failure="inspection"),
        ])
        self.assertTrue(self.driver.wait("revise-clearance", lambda _: True, self.run_id))
        self.instance.loop_attempts.assert_called_once()
        self.instance.bb.assert_not_called()
        self.assertTrue(self.driver.wait("revise-clearance", lambda _: True, self.run_id))
        self.instance.loop_attempts.assert_called_once()
        self.events.append(dict(self.receipt, notification=child["runId"], runId=child["runId"], failure="blocked"))
        with self.assertRaisesRegex(DeliveryFailure, "^blocked$") as failure:
            wait_for_revise_clearance(self.driver, self.run_id)
        self.assertIn(child["runId"], self.driver.runs)
        self.assertNotIn("loop_fixture_unrelated", self.driver.runs)
        self.instance.loop_attempts.side_effect = subprocess.TimeoutExpired("bb", 1)
        self.driver.freeze(failure.exception)
        data = delivery_details(self.report["delivery"])
        self.assertEqual((data["phase"], data["executionState"], data["answerRecorded"]), ("Apply", "failed", True))
        self.assertEqual(data["successor"], "observed")
        self.assertEqual((data["successorPhase"], data["successorStatus"], data["successorClearance"]),
                         ("Revise", "failed", "unavailable"))
        with patch("bb_scripted_delivery.time.time", return_value=.015):
            self.driver.freeze(failure.exception)
        data = delivery_details(self.report["delivery"])
        self.assertEqual((data["successor"], data["successorPhase"], data["successorStatus"]),
                         ("observed", "Revise", "unavailable"))
        with patch("bb_scripted_delivery.time.time", return_value=.009):
            self.driver.freeze(failure.exception)
        data = delivery_details(self.report["delivery"])
        self.assertEqual((data["successor"], data["successorPhase"]), ("absent", "unavailable"))
        self.events.insert(-1, dict(action="waiting", stage="Revise", runId=child["runId"], kind="pending"))
        self.driver.freeze(failure.exception)
        self.assertEqual(delivery_details(self.report["delivery"])["successorClearance"], "pending")
        self.assertEqual(self.instance.loop_attempts.call_count, 2)
        self.instance.bb.assert_not_called()
        self.instance.bb.assert_not_called()

    def test_owner_resumed_failure_requires_direct_attempt_identity(self):
        child = self.bind()
        self.events.extend([
            dict(action="owner-decision-answered", thread=self.parent, runId=self.run_id, decision="expected"),
            dict(self.receipt, notification=child["runId"], runId=child["runId"], failure="blocked"),
        ])
        for field, value in (("ownerThreadId", "thr_fixture_other"), ("handoffId", "other"),
                             ("callId", "first-call")):
            with self.subTest(field=field):
                self.instance.loop_attempts.return_value = [self.attempts[0], dict(child, **{field: value})]
                with self.assertRaisesRegex(DeliveryFailure, "^lineage$"):
                    self.driver.wait("revise-clearance", lambda _: True, self.run_id)
                self.assertNotIn(child["runId"], self.driver.runs)

    def test_attempt_read_failure_preserves_category_and_predecessor_evidence(self):
        self.events.extend([
            dict(action="cleared", stage="Review", runId=self.run_id),
            dict(self.receipt, runId="loop_fixture_apply", phase="Apply", executionState="running"),
            dict(action="cleared", stage="Apply", runId="loop_fixture_apply"),
        ])
        for error, category in ((subprocess.TimeoutExpired("bb", 1), "timeout"),
                                (RuntimeError("attempt read failed"), "command")):
            with self.subTest(category=category):
                self.instance.loop_attempts.reset_mock()
                self.instance.loop_attempts.side_effect = error
                with self.assertRaisesRegex(DeliveryFailure, "^" + category + "$") as failure:
                    self.driver.wait("apply-acceptance", lambda _: True)
                self.instance.loop_attempts.assert_called_once()
                self.driver.freeze(failure.exception)
                data = self.report["delivery"]
                self.assertEqual((data["phase"], data["executionState"], data["successor"], data["category"]),
                                 ("Review", "unavailable", "unavailable", category))

    def test_failed_replay_tracks_the_original_run_not_the_latest_worker(self):
        self.events.extend([self.receipt, dict(self.receipt, injected=True),
                            dict(action="cleared", stage="Revise", runId="loop_fixture_revise")])
        self.driver.wait("revise-clearance", lambda _: True)
        replay = f"OpenSpec Loop Review run {self.run_id} ended (completed)."

        def bb(*args, **kwargs):
            self.assertEqual(args[:2], ("thread", "tell"))
            self.events.append(dict(self.receipt, injected=True, notice=replay, failure="command"))

        self.instance.bb = bb
        with self.assertRaisesRegex(DeliveryFailure, "command") as failure:
            self.driver.replay("active-replay", replay, self.run_id)
        self.driver.freeze(failure.exception)
        data = self.report["delivery"]
        self.assertEqual((data["wait"], data["phase"], data["injected"]), ("active-replay", "Review", "observed"))
        for error, category in ((RuntimeError("timed out"), "fixture"),
                                (subprocess.TimeoutExpired("bb", 1), "timeout")):
            with self.subTest(error=type(error)):
                self.instance.bb = Mock(side_effect=error)
                with self.assertRaises(type(error)) as failed_send:
                    self.driver.replay("active-replay", replay, self.run_id)
                self.driver.freeze(failed_send.exception)
                data = self.report["delivery"]
                self.assertEqual((data["category"], data["injected"]), (category, "absent"))

    def test_completion_history_failure_preserves_category(self):
        self.events.append(self.receipt)
        for error, category in ((TimeoutError(), "timeout"),
                                (URLError(TimeoutError()), "timeout"),
                                (URLError(ConnectionRefusedError("timed out")), "fixture"),
                                (DeliveryFailure("settlement"), "settlement"),
                                (AssertionError(), "assertion")):
            with self.subTest(error=repr(error)):
                self.instance.thread_events.side_effect = error
                with self.assertRaises(type(error)) as failure:
                    self.driver.completion("review-completion", self.run_id)
                self.driver.freeze(failure.exception)
                data = self.report["delivery"]
                self.assertEqual((data["wait"], data["category"], data["notice"]),
                                 ("review-completion", category, "unavailable"))

    def test_partial_sources_and_late_events_cannot_rewrite_failure(self):
        self.instance.thread_events.side_effect = TimeoutError()
        self.instance.loop_attempts.side_effect = RuntimeError()
        data = self.snapshot()
        self.assertEqual((data["notice"], data["successor"]), ("unavailable", "unavailable"))
        self.instance.thread_events.side_effect = self.instance.loop_attempts.side_effect = None
        self.rows.append(notice(self.run_id, 500))
        self.bind()["reservedAt"] = 500
        with patch("bb_scripted_delivery.time.time", return_value=.4):
            data = self.snapshot()
        self.events.append(self.receipt)
        self.assertEqual((data["notice"], data["successor"], data["fixtureReport"]), ("absent", "absent", "absent"))
        self.assertEqual(data["wait"], "apply-completion")

    def test_coordinator_through_scripted_parent_and_revision_wait(self):
        root = self.instance.root
        samples = json.loads(subprocess.check_output([NODE, "--experimental-strip-types", "--disable-warning=ExperimentalWarning",
            str(REPO / "tests/fixtures/replay-review.mjs"), str(root)], timeout=25))
        for state, sample in samples.items():
            with self.subTest(state=state):
                (root / "submission.json").write_text(json.dumps(sample["start"]))
                self.instance.loop_attempts.return_value = sample["runs"]
                driver = ScriptedDelivery(self.instance, {}, 1, lambda _: sample["events"])
                driver.parent = "parent"
                receipts = [e["receipt"] for e in sample["events"] if e["action"] == "advance-receipt"]
                first = sample["start"]["runId"]
                if state == "scan-error":
                    self.assertEqual(len(receipts), 2)
                    self.assertTrue(all(r["settlement"] and not r["checkoutReleased"] for r in receipts))
                    with self.assertRaisesRegex(DeliveryFailure, "settlement"):
                        wait_for_apply(driver, first)
                else:
                    if state == "overlap":
                        self.assertEqual(len(receipts), 2)
                        self.assertTrue(all(not r.get("settlement") and not r["checkoutReleased"] for r in receipts))
                    if state == "finishing":
                        self.assertEqual(len(receipts), 3)
                        self.assertTrue(all(r["settling"]["run"] == first for r in receipts[:2]))
                    self.assertEqual(len(sample["runs"]), 2)
                    self.assertEqual(wait_for_apply(driver, first)["runId"], sample["runs"][1]["runId"])

    def test_upstream_blocker_preempts_later_success_until_a_proven_successor(self):
        self.events.append(dict(self.receipt, settlement="opaque"))
        with self.assertRaisesRegex(DeliveryFailure, "settlement"):
            self.driver.wait("apply-acceptance", lambda _: True)
        child = self.bind()
        child["handoffId"] = "another"
        with self.assertRaisesRegex(DeliveryFailure, "settlement"):
            self.driver.wait("apply-acceptance", lambda _: True)
        child["handoffId"] = self.handoff
        self.assertTrue(self.driver.wait("apply-acceptance", lambda _: True))

    def test_changed_binding_requires_direct_lineage(self):
        self.events.append(dict(self.receipt, runId="loop_fixture_other"))
        self.bind()
        with self.assertRaisesRegex(DeliveryFailure, "lineage"):
            self.driver.wait("apply-acceptance", lambda _: True)

    def test_held_archive_is_not_success(self):
        self.events.append(dict(self.receipt, disposition="confirmed-archive", settlement="process scan failed"))
        with self.assertRaisesRegex(DeliveryFailure, "settlement"):
            self.driver.completion("archive-release")
        self.instance.loop_attempts.assert_called_once_with(self.parent, self.handoff)

    def test_only_a_genuine_matching_notice_can_complete_the_wait(self):
        self.events.extend([dict(self.receipt, injected=True), dict(self.receipt, thread="thr_fixture_unrelated"),
                            dict(self.receipt, notification="loop_fixture_old")])
        self.rows.append(notice(self.run_id))
        self.driver.timeout = .02
        self.driver.arm()
        with self.assertRaisesRegex(DeliveryFailure, "timeout"):
            self.driver.completion("apply-completion", self.run_id)
        self.driver.arm()
        self.events.append(self.receipt)
        self.rows.clear()
        with self.assertRaisesRegex(DeliveryFailure, "timeout"):
            self.driver.completion("apply-completion", self.run_id)

    def test_accepted_input_needs_the_exact_saved_send_and_attempt(self):
        self.events.append(dict(self.receipt, attempt="first", execution={"callId": "first-call"}))
        self.rows.extend([notice(self.run_id), event("turn/started", 51),
                          event("turn/input/accepted", 52, clientRequestId="fixture-notice-" + self.run_id)])
        for seq, call in ((45, "first-call"), (50, "other-call")):
            self.attempts[0].update(notice={"state": "sent", "at": 49, "messageSequence": seq}, callId=call)
            with self.subTest(seq=seq, call=call), patch("bb_scripted_delivery.time.sleep",
                    side_effect=DeliveryFailure("timeout")), self.assertRaisesRegex(DeliveryFailure, "timeout"):
                self.driver.completion("apply-completion", self.run_id)
        self.instance.bb.assert_not_called()

    def test_shared_budget_is_armed_before_observations(self):
        with patch("bb_scripted_delivery.time.monotonic") as clock:
            clock.return_value = 10
            self.driver.arm()
            path = self.instance.root / "delivery-deadline"
            original = path.read_text()
            self.receipt.update(attempt="first", execution={"callId": "first-call"})
            self.attempts[0]["notice"] = {"state": "sent", "at": 49, "messageSequence": 50}
            self.events.append(self.receipt)
            self.rows.extend([notice(self.run_id), event("turn/started", 51),
                              event("turn/input/accepted", 52, clientRequestId="fixture-notice-" + self.run_id)])
            self.driver.wait("submission", lambda _: True)
            clock.return_value = 10.99
            self.assertEqual(self.driver.completion("apply-completion", self.run_id), self.receipt)
            clock.return_value = 11
            with self.assertRaisesRegex(DeliveryFailure, "timeout"):
                self.driver.wait("archive-release", lambda _: True)
            self.assertEqual(original, path.read_text())


class RevisionFixtureTests(unittest.TestCase):
    def verify_artifact(self):
        checks = json.loads((REPO / "tests/fixtures/greeting-verify-checks.json").read_text())
        result = dict(destination="next", reason="Verified the greeting contract", checks=checks, findings=[])
        acceptance = dict(phase="Verify", run="loop_fixture_verify", attempt="attempt-fixture",
            call="call-fixture", child="thr_fixture_worker", fingerprint="fixture-fingerprint", result=result)
        record = dict(id="handoff-fixture", acceptances=[acceptance], checks=checks,
            evidence={"Verify": dict(call=acceptance["call"], attempt=acceptance["attempt"], result=result)})
        run = dict(runId=acceptance["run"], handoffId=record["id"], attempt=acceptance["attempt"],
                   callId=acceptance["call"], workerId=acceptance["child"], phase="Verify")
        return record, run, dict(checks=checks)

    def test_saved_verify_uses_loop_acceptance_without_stock_payload(self):
        record, run, outcome = self.verify_artifact()
        for transport in (None, "Unrelated worker text"):
            with self.subTest(transport=transport):
                run["result"] = transport
                saved = saved_acceptance(record, run)
                self.assertEqual(saved, record["acceptances"][0])
                self.assertTrue(saved_verify_checks(record, saved, outcome))

    def test_wrong_execution_identity_cannot_select_an_acceptance(self):
        for field in ("runId", "callId", "workerId", "phase", "handoffId", "attempt"):
            with self.subTest(field=field):
                record, run, _ = self.verify_artifact()
                run[field] = "fixture-other"
                self.assertIsNone(saved_acceptance(record, run))

    def test_only_one_current_acceptance_can_match(self):
        record, run, _ = self.verify_artifact()
        saved = record["acceptances"][0]
        record["acceptances"].append({**saved, "superseded": True})
        self.assertEqual(saved_acceptance(record, run), saved)
        record["acceptances"][1].pop("superseded")
        self.assertIsNone(saved_acceptance(record, run))
        saved["superseded"] = True
        record["acceptances"][1]["superseded"] = True
        self.assertIsNone(saved_acceptance(record, run))

    def test_verify_checks_survive_evidence_and_closeout(self):
        for storage in ("saved", "evidence", "record", "outcome"):
            with self.subTest(storage=storage):
                record, run, outcome = self.verify_artifact()
                saved = saved_acceptance(record, run)
                locations = dict(saved=saved["result"], evidence=record["evidence"]["Verify"]["result"],
                    record=record, outcome=outcome)
                # Change this copy in isolation; all four start with the same checks.
                if storage == "evidence":
                    record["evidence"]["Verify"]["result"] = copy.deepcopy(locations["evidence"])
                    locations["evidence"] = record["evidence"]["Verify"]["result"]
                locations[storage]["checks"] = locations[storage]["checks"][:-1]
                self.assertFalse(saved_verify_checks(record, saved, outcome))

    def test_verify_evidence_must_reference_the_saved_acceptance(self):
        record, run, outcome = self.verify_artifact()
        saved = saved_acceptance(record, run)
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


class RevisionFailureTests(unittest.TestCase):
    def test_owner_failure_preserves_answer_evidence(self):
        run = "loop_fixture_apply"
        parent = "thr_fixture_parent"
        handoff = "fixture-handoff"
        failure = dict(action="owner-failure", thread=parent, runId=run, handoff=handoff)
        with tempfile.TemporaryDirectory() as temp:
            instance = SimpleNamespace(root=Path(temp), thread_events=Mock(return_value=[]),
                bb=Mock(return_value=[dict(id=run, status="failed")]))
            for states, expected in (([False], False), (["unavailable", False], "unavailable"),
                    (["unavailable", True, False], True)):
                with self.subTest(states=states):
                    report = {}
                    driver = ScriptedDelivery(instance, report, 1,
                        lambda _: [dict(failure, answerRecorded=state) for state in states])
                    driver.parent, driver.run, driver.handoff = parent, run, handoff
                    driver.freeze(DeliveryFailure("deadline"))
                    self.assertEqual(report["delivery"]["answerRecorded"], expected)

    def test_initialization_interruption_preserves_signal_exit_and_removes_holds(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)

            def interrupt():
                self.assertTrue((root / "hold-revision-response").exists())
                self.assertTrue((root / "hold-first-revise").exists())
                raise SystemExit(143)

            instance = SimpleNamespace(root=root, bb=Mock())
            with patch("bb_scripted_revision.configure_revision_fixture"), patch.object(ScriptedDelivery, "arm", side_effect=interrupt):
                with self.assertRaises(SystemExit) as stopped:
                    run_scripted_revision(instance, {})
            self.assertEqual(stopped.exception.code, 143)
            self.assertFalse((root / "hold-revision-response").exists())
            self.assertFalse((root / "hold-first-revise").exists())
            instance.bb.assert_not_called()

    def test_spawn_interruption_preserves_signal_exit_and_removes_holds(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)

            def spawn(*args, **kwargs):
                self.assertEqual(args[:2], ("thread", "spawn"))
                self.assertTrue((root / "hold-revision-response").exists())
                self.assertTrue((root / "hold-first-revise").exists())
                raise SystemExit(143)

            instance = SimpleNamespace(root=root, checkout=root, project_id="fixture-project",
                machine={"id": "fixture-machine"}, bb=spawn)
            with patch("bb_scripted_revision.configure_revision_fixture"):
                with self.assertRaises(SystemExit) as stopped:
                    run_scripted_revision(instance, {})
            self.assertEqual(stopped.exception.code, 143)
            self.assertFalse((root / "hold-revision-response").exists())
            self.assertFalse((root / "hold-first-revise").exists())


class RevisitControls(unittest.TestCase):
    def test_interruption_releases_combined_repair_hold(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            marker = root / "hold-first-repair"

            def interrupt():
                self.assertTrue(marker.exists())
                raise SystemExit(143)

            with patch.object(ScriptedDelivery, "arm", side_effect=interrupt):
                with self.assertRaises(SystemExit) as stopped:
                    run_scripted_revision(SimpleNamespace(root=root, bb=Mock()), {}, variant="combined")
            self.assertEqual(stopped.exception.code, 143)
            self.assertFalse(marker.exists())

    def test_hosted_revisit_variants_have_exact_worker_and_closeout_expectations(self):
        from bb_scripted_revision import revisit_plan
        from bb_trial import REVISIT_VARIANTS
        for variant in REVISIT_VARIANTS:
            with self.subTest(variant=variant):
                phases, outcomes = zip(*revisit_plan(variant))
                self.assertEqual(phases[0], "Review")
                self.assertEqual(phases.count("Verify"), {"eighth": 8, "twice": 3}.get(variant, 2))
                self.assertEqual(phases.count("Review"), 1 + phases.count("Revise"))
                self.assertEqual(outcomes.count("escalate"), int(variant in ("combined", "verify", "eighth")))
                for index, outcome in enumerate(outcomes):
                    if outcome == "escalate":
                        self.assertEqual(phases[index+1:index+5], ("Revise", "Review", "Apply", "Verify"))
                if variant in ("eighth", "unchanged"):
                    self.assertNotIn("Archive", phases)
                    self.assertEqual((phases[-1], outcomes[-1]), ("Verify", "iterate"))
                else:
                    self.assertEqual((phases[-2:], outcomes[-2:]), (("Verify", "Archive"), ("next", None)))

    def test_repair_rejects_replaced_finding_and_wrong_grant(self):
        from bb_scripted_revision import check_revisit
        review = dict(phase="Review", call="review", result=dict(destination="next"))
        apply = dict(phase="Apply", call="apply", result=dict(destination="next"))
        verify = dict(phase="Verify", call="verify", attempt="first", child="thr_fixture_verify", run="loop_fixture_verify",
                      fingerprint="before", result=dict(destination="iterate", findings=[dict(location="greet.mjs")]))
        repair = dict(phase="Apply", call="repair", result=dict(destination="next"))
        saved = [review, apply, verify, repair]
        runs = [dict(phase=a["phase"], runId="loop_fixture_" + a["call"], workerId="thr_fixture_" + a["call"],
                     answers=[]) for a in saved]
        events = [dict(action="revisit-input", runId=r["runId"], thread=r["workerId"], answers=[],
                       calls=[dict(review, match={"meaning": True}), dict(apply, match={"full": True}), copy.deepcopy(verify)],
                       evidence=dict(Review="review", Apply="apply"), rechecks={"Verify": dict(verdict="verify", repairs=[])})
                  for r in runs]

        def inspect():
            check_revisit("twice", runs, saved, events, {}, lambda name, passed: self.assertTrue(passed, name))

        # Each defect must fail at its own check before any later missing evidence.
        events[-1]["calls"][-1]["result"]["findings"] = []
        with self.assertRaisesRegex(AssertionError, "exactVerifyFindingAt3"):
            inspect()
        events[-1]["calls"][-1] = verify
        events[-1]["evidence"]["Review"] = "apply"
        with self.assertRaisesRegex(AssertionError, "freshReviewAt3"):
            inspect()


if __name__ == "__main__":
    unittest.main()
