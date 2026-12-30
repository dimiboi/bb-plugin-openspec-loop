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
