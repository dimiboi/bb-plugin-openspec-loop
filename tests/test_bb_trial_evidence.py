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
