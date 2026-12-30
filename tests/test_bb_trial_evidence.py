"""Packaged trial evidence rejects correction turns and misattributed errors."""
import copy
import hashlib
import unittest

from bb_trial_evidence import failed_turn_proof, phase_observation
from test_bb_live_probe import event


class TrialEvidenceTests(unittest.TestCase):
    def setUp(self):
        self.attempt = {
            "workerId": "thr_fixture_worker", "promptDigest": hashlib.sha256(b"fixture assignment").hexdigest(),
            "selection": {"model": "fixture", "reasoningLevel": "medium"},
            "completion": {"requestId": "fixture-request", "turnId": "turn-fixture-1", "kind": "failed",
                           "error": "BB worker turn failed.", "providerCause": "Fixture refusal (fixture)"},
        }
        self.events = [
            event("client/turn/requested", 1, requestId="fixture-request", source="spawn",
                  originPluginId="openspec-loop", execution=self.attempt["selection"],
                  input=[{"type": "text", "text": "fixture assignment"}]),
            event("turn/started", 2),
            event("turn/input/accepted", 3, clientRequestId="fixture-request"),
            event("provider/error", 4, detail="Fixture refusal", errorInfo={"category": "fixture"}),
            event("turn/completed", 5, status="failed"),
        ]

    def test_exact_request_and_worker_turn(self):
        prompt, terminal = phase_observation(None, self.attempt, events=self.events)
        self.assertEqual(prompt, "fixture assignment")
        self.assertTrue(all(failed_turn_proof(self.attempt, self.events, terminal, "Fixture refusal").values()))

    def test_second_request_or_turn_is_not_validation_in_the_same_call(self):
        for kind in ("client/turn/requested", "turn/input/accepted", "turn/started", "turn/completed"):
            with self.subTest(kind=kind), self.assertRaises(AssertionError):
                phase_observation(None, self.attempt, events=self.events + [event(kind, 6, "turn-fixture-2")])

    def test_unrelated_or_ambiguous_provider_errors_are_rejected_without_exposing_raw_data(self):
        for changes in ([event("provider/error", 4, "turn-fixture-2", detail="Fixture refusal")],
                        [self.events[3], event("provider/error", 4, detail="private diagnostic")]):
            rows = self.events[:3] + changes + self.events[-1:]
            proof = failed_turn_proof(self.attempt, rows, rows[-1], "Fixture refusal")
            self.assertFalse(proof["providerCauseMatches"])
            self.assertNotIn("private diagnostic", str(proof))

    def test_same_assignment_on_different_request_or_turn_does_not_bind(self):
        for index, field, value in ((0, "requestId", "other-request"),
                                    (0, "originPluginId", "workflows"),
                                    (2, "clientRequestId", "other-request")):
            with self.subTest(field=field), self.assertRaises(AssertionError):
                rows = copy.deepcopy(self.events)
                rows[index]["data"][field] = value
                phase_observation(None, self.attempt, events=rows)

    def test_verify_timing_uses_first_call_and_saved_acceptance_with_separate_commands(self):
        from bb_trial_evidence import verification_timing
        runs = [dict(phase="Verify", runId=run, dispatch=dict(startedAt=start))
                for run, start in (("first", 10), ("second", 60))]
        findings = dict(phase="Verify", at=40, result=dict(destination="escalate", findings=[{}]))
        clean = dict(phase="Verify", at=95, result=dict(destination="next", findings=[]))
        commands = [dict(action="verify-command", runId="first", start=start, end=end, status=0,
                         command="private-command") for start, end in [(17, 26), (12, 21)]]
        times = verification_timing(runs, [findings, clean], commands)
        self.assertEqual((times["firstFindingMs"], times["cleanAcceptanceMs"]), (30, 85))
        self.assertEqual([row["elapsedMs"] for row in times["commands"]], [9, 9])
        self.assertEqual(times["commandOverlapMs"], 4)
        self.assertNotIn("private-command", str(times))
        self.assertEqual(verification_timing(runs[:1], [clean], [])["firstFindingMs"], "absent")
        self.assertEqual(verification_timing(runs[:1], [findings], [])["cleanAcceptanceMs"], "not-reached")
        del runs[0]["dispatch"]["startedAt"]
        del commands[0]["end"]
        times = verification_timing(runs, [findings, clean], commands)
        for key in ("firstFindingMs", "cleanAcceptanceMs", "commandOverlapMs"):
            self.assertEqual(times[key], "unavailable")

    def test_cli_and_failed_observations_cannot_stand_in_for_rendering(self):
        from bb_trial_evidence import observed_widget
        from types import SimpleNamespace
        self.assertEqual(observed_widget(object(), "repair", []), "unavailable")
        for value in (True, 0, 2):
            with self.assertRaises(AssertionError):
                observed_widget(SimpleNamespace(observe_widget=lambda *_: value), "repair", [])
        self.assertEqual(observed_widget(SimpleNamespace(observe_widget=lambda *_: 1), "repair", []), 1)

    def test_interventions_require_complete_histories_and_known_actors(self):
        from bb_trial_evidence import interaction_counts
        from bb_live_probe import classify_interventions
        events = [event("client/turn/requested", 1), event("client/turn/requested", 2, actor={"kind": "user"}),
                  event("system/permissionGrant/lifecycle", 3, interaction={
                      "id": "test", "resolution": {"actor": {"kind": "user"}}})]
        attribution = classify_interventions({"parent": events})
        self.assertEqual(interaction_counts(attribution, False, 2, 3), {})
        self.assertEqual(interaction_counts(attribution, True, 2, 3), dict(
            scriptedOwnerInputs=2, injectedNoticeInputs=3, humanInputs=1, nativeInteractions=1))
        events.append(event("client/turn/requested", 4))
        self.assertEqual(interaction_counts(classify_interventions({"parent": events}), True, 2, 3),
                         dict(scriptedOwnerInputs=2, injectedNoticeInputs=3))


class DecisionEvidenceTests(unittest.TestCase):
    def setUp(self):
        import json
        self.reference = dict(handoff="delivery", run="execution", attempt="first",
                              decision="question", receipt="opening")
        self.request = event("client/turn/requested", 4, requestId="response", source="tell",
            initiator="system", systemMessageKind="tool-result-delivered",
            systemMessageSubject=dict(kind="tool-call", toolName="openspec_loop_decision"),
            target=dict(kind="new-turn"), input=[dict(type="text", text="BB message\n\n" + json.dumps(self.reference))])
        self.rows = [self.request, event("turn/started", 5),
                     event("turn/input/accepted", 6, clientRequestId="response")]

    def test_receipt_is_neither_a_completion_nor_an_unattributed_wake(self):
        from bb_trial_evidence import decision_delivery
        from bb_live_probe import original_notice_request
        self.assertEqual(decision_delivery(self.rows, self.reference), "idle")
        other = event("client/turn/requested", 3, requestId="other", target={"kind": "new-turn"})
        for rows in [self.rows[:2], self.rows[1:], self.rows * 2, [other, *self.rows],
                     [*self.rows, event("client/turn/rejected", 7, requestId="response")]]:
            self.assertEqual(decision_delivery(rows, self.reference), "unknown")
        self.assertEqual(decision_delivery(self.rows, {**self.reference, "receipt": "stale"}), "unknown")
        self.request["data"]["originPluginId"] = "openspec-loop"
        self.assertFalse(original_notice_request(self.request))
        self.rows[1] = event("turn/started", 2)
        self.request["data"]["target"] = {"kind": "auto"}
        self.assertEqual(decision_delivery(self.rows, self.reference), "active")
        self.request["data"]["initiator"] = "user"
        self.assertEqual(decision_delivery(self.rows, self.reference), "unknown")

    def test_decision_is_an_intervention_even_if_tool_result_was_delivered(self):
        import json
        from bb_live_probe import classify_interventions
        start = event("client/turn/requested", 1, requestId="start")
        interaction = dict(id="private-id", status="resolved", resolution={"kind": "plugin_submitted"},
            origin=dict(kind="plugin", pluginId="openspec-loop", rendererId="openspec-loop-decision"))
        submit = event("system/interaction/lifecycle", 2, interaction=interaction)
        attribution = classify_interventions({"owner": [start, submit, self.request]})
        self.assertEqual(attribution["count"], "unknown")
        self.assertEqual([item["kind"] for item in attribution["items"]], ["decision-response", "decision-result"])
        self.assertNotIn("private-id", json.dumps(attribution))
        self.assertNotIn("opening", json.dumps(attribution))

    def test_native_approvals_stay_separate_from_responses_and_actor_evidence(self):
        from bb_live_probe import classify_interventions
        grant = event("system/interaction/lifecycle", 1, interaction={
            "id": "permission", "status": "resolved", "resolution": {"decision": "allow_once"}})
        denied = event("system/interaction/lifecycle", 2, interaction={
            "id": "refused", "status": "resolved", "resolution": {"decision": "deny"}})
        attribution = classify_interventions({"owner": [grant, grant, denied, self.request]})
        self.assertEqual(attribution["observedApprovals"], 1)
        self.assertEqual(attribution["count"], "unknown")
        self.assertEqual(attribution["knownHumanCount"], 0)

    def test_final_widget_timeout_keeps_verified_interaction_evidence(self):
        from bb_decision import DecisionTrial
        from bb_live_probe import classify_interventions
        from bb_trial_evidence import interaction_counts
        from contextlib import nullcontext
        from pathlib import Path
        from types import SimpleNamespace
        from unittest.mock import Mock, patch
        response = dict(source="composer", receipt="opening", text="Hello")
        final = dict(outcome=dict(archive="archive"), decisions=[dict(id="question", source="human",
            receipt="opening", answer="Hello", interpretation="Use this greeting",
            presentations=[dict(openings=[dict(response=response)])])])
        runs = [dict(workerId="worker")]
        events = [dict(action="decision-tools", parent=parent, thread=thread)
                  for parent, thread in [(True, "owner"), (False, "worker")]]
        pending = event("system/interaction/lifecycle", 2, interaction=dict(id="form", status="pending"))
        resolved = event("system/interaction/lifecycle", 3, interaction=dict(id="form", status="resolved",
                         resolution=dict(kind="plugin_submitted")))
        approval = event("system/permissionGrant/lifecycle", 2, interactionId="approval", status="resolved",
                         resolution=dict(decision="allow_once", actor=dict(kind="system")))
        for case in ("timeout", "timeout with approval", "rendered", "missing worker", "missing lifecycle"):
            with self.subTest(case=case):
                timeout = case.startswith("timeout")
                widget = Mock(return_value=1, side_effect=TimeoutError if timeout else None)
                instance = SimpleNamespace(checkout=Path("fixture"), observe_widget=widget)
                counts = dict(renderedPreviews="unavailable", interventionCount="unknown")
                revision = dict(interventionCount="unknown")
                driver = SimpleNamespace(instance=instance, report=dict(deliveryCounts=counts, revision=revision),
                                         parent="owner")
                trial = DecisionTrial("idle", driver, lambda name, passed: self.assertTrue(passed, name))
                trial.ids, trial.reference = ["form"], self.reference
                trial.answer, trial.value = "Hello", dict(text="Hello")
                trial.summary.update(receipts=1, resolutions=1, resumptions=1, humanResponses=0, scriptedResponses=1)
                history = [pending, *([] if case == "missing lifecycle" else [resolved]), *self.rows]
                with patch.object(Path, "read_text", return_value="Hello, Ada! sole field is message"), \
                        patch("bb_decision.subprocess.check_output", return_value="Hello, Ada!\n"):
                    if case == "missing lifecycle":
                        with self.assertRaisesRegex(AssertionError, "nativeFormLifecycle"):
                            trial.verify(history, events, final, runs)
                        self.assertEqual(trial.summary["cancellations"], "unknown")
                        widget.assert_not_called()
                        continue
                    parent = trial.verify(history, events, final, runs)
                complete = case != "missing worker"
                worker = [approval] if case == "timeout with approval" else []
                attribution = classify_interventions({"parent": parent, "worker": worker})
                counts.update(interaction_counts(attribution, complete))
                if complete:
                    counts["interventionCount"] = attribution["count"]
                with self.assertRaises(TimeoutError) if timeout else nullcontext():
                    trial.verify_release(runs, attribution, complete)
                widget.assert_called_once_with("released", runs)
                self.assertEqual(trial.summary["cancellations"], 0)
                self.assertEqual(trial.summary["approvals"], len(worker) if complete else "unknown")
                self.assertEqual(trial.summary["renderedPreviews"], "unavailable" if timeout else 1)
                self.assertEqual(counts["renderedPreviews"], trial.summary["renderedPreviews"])
                self.assertEqual(counts["interventionCount"], 1 if complete else "unknown")
                self.assertEqual(revision["interventionCount"], counts["interventionCount"])
                if complete:
                    self.assertEqual(counts["scriptedOwnerInputs"], 1)
                    self.assertEqual(counts["nativeInteractions"], 1 + len(worker))
                    self.assertEqual(revision["scriptedOwnerAnswerInputs"], 1)

    def test_partial_decision_trace_survives_missing_starter_and_later_failure(self):
        from bb_decision import DecisionTrial
        from types import SimpleNamespace
        import json
        report = {}
        trial = DecisionTrial("idle", SimpleNamespace(instance=None, report=report), None)
        trial.reference = self.reference
        trial.value = {"opening": "opening", "text": "Private greeting"}
        record = dict(id="delivery", decisions=[dict(id="question", run="execution", attempt="first",
            presentations=[dict(openings=[dict(opening="opening", response=dict(source="composer",
                receipt="opening", text="Private greeting"))])],
            source="human", answer="Private greeting", receipt="opening", interpretation="Private meaning",
            reserved=dict(run="next", attempt="second", call="call"))],
            executions=[dict(id="next", attempt="second", call="call", phase="Revise")])
        trial.observe_saved(record)
        self.assertEqual(report["decision"]["delivery"], "unknown")
        self.assertEqual(report["decision"]["renderedForms"], "unavailable")
        for key in ["receipts", "resolutions", "resumptions"]:
            self.assertEqual(report["decision"][key], 1)
        self.assertNotIn("Private", json.dumps(report))
        other = DecisionTrial("idle", SimpleNamespace(instance=None, report={}), None)
        other.reference, other.value = self.reference, trial.value
        other.observe_saved({**record, "id": "later"})
        self.assertEqual(other.summary["receipts"], "unknown")
