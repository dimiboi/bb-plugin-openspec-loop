"""Approval and independent evidence required before omitting a notice."""
import copy
import unittest

from bb_live_probe import assess
from bb_trial_evidence import delegated_edge
from test_bb_live_probe import attributed_evidence
from bb_live_revision import assess as assess_delivery
from test_bb_live_revision import add_notice_receipts, valid_evidence


def dispatch(attempt):
    identity = {"requestId": "request-" + attempt["runId"], "turnId": "turn-" + attempt["runId"]}
    attempt["completion"].update(identity)
    attempt.update(dispatch=identity, dispatchObservation={"kind": "observed"})


class DelegationTests(unittest.TestCase):
    def setUp(self):
        self.first, self.second = attributed_evidence()["attempts"]
        dispatch(self.first)
        self.first.update(continuePhases=True, trigger="start", notice={"state": "delegated", "at": 71})
        self.second.update(continuePhases=True, trigger="delegated", reservedAt=50)
        self.acceptance = {"run": self.first["runId"], "attempt": self.first["attempt"],
            "child": self.first["workerId"], "call": self.first["callId"],
            "phase": "Review", "result": {"destination": "next"}}

    def test_only_the_proved_link_can_omit_an_advance(self):
        def proved(**kw):
            return delegated_edge(self.first, self.second, self.acceptance, admitted=kw.get("grant", True),
                                  workers_verified=kw.get("workers", True))
        self.assertTrue(proved())
        self.assertFalse(proved(grant=False))
        self.assertFalse(proved(workers=False))
        for obj, change in (
                (self.first, {"notice": {}}), (self.first, {"notice": {"state": "sent"}}),
                (self.first, {"continuePhases": False}), (self.first, {"cancellation": {"state": "requested"}}),
                (self.first, {"completion": {"kind": "failed", "at": 40}}),
                (self.first, {"latePermission": {"denied": True}}),
                (self.first, {"dispatch": {}}), (self.first, {"dispatchObservation": {"kind": "conflict"}}),
                (self.first, {"notice": {"state": "delegated", "at": 58}}),
                (self.acceptance, {"child": "thr_fixture_wrong"}), (self.acceptance, {"stop": True}),
                (self.acceptance, {"result": {"destination": "iterate"}}),
                (self.second, {"trigger": "resume"}), (self.second, {"predecessor": None}),
                (self.second, {"continuePhases": False}), (self.second, {"dispatchedAt": 39}),
                (self.second, {"handoffId": "later"}), (self.second, {"workerId": self.first["workerId"]})):
            with self.subTest(change=change):
                old = copy.deepcopy(obj)
                obj.update(change)
                self.assertFalse(proved())
                obj.clear()
                obj.update(old)

    def test_stock_probe_rejects_delegated_dispatch_even_with_matching_command(self):
        evidence = attributed_evidence()
        evidence["attempts"][1]["trigger"] = "delegated"
        self.assertFalse(assess(evidence)["assertions"]["exactAttemptChain"])

    def test_full_delivery_exempts_only_proved_edges_and_preserves_every_extra_input(self):
        evidence = add_notice_receipts(valid_evidence())
        parent_events = evidence["events"][evidence["parent"]]
        extra = parent_events[4:9]
        del parent_events[4:-5]
        parent_events[2]["data"]["item"]["command"] += " --continue-phases"
        for i, (run, call) in enumerate(zip(evidence["runs"], evidence["calls"])):
            attempt = call["attemptEvidence"]
            attempt.update(trigger="delegated" if i else "start", continuePhases=True,
                predecessor=run["resumedFromRunId"], callId=call["id"], workerId=call["childThreadId"],
                handoffId=run["args"]["handoff"], attempt=run["args"]["attempt"], phase=call["phase"],
                reservedAt=run["createdAt"], dispatchedAt=call["startedAt"])
            attempt["completion"]["kind"] = "completed"
            dispatch(attempt)
            if i < 3:
                evidence["acceptances"][call["id"]]["continuationGranted"] = True
                attempt["notice"] = {"state": "delegated", "at": evidence["calls"][i+1]["startedAt"] + 1}
        result = assess_delivery(evidence)
        self.assertEqual(result["status"], "passed", result)
        self.assertEqual([p["delivery"] for p in result["completionProof"]], ["delegated"] * 3 + ["accepted"])
        self.assertEqual([p["advanceObserved"] for p in result["completionProof"]], [False] * 3 + [True])
        for obj, key in ((evidence, "exactWorkerTurns"), (evidence, "eventsComplete"),
                (evidence["calls"][-1]["attemptEvidence"], "notice"),
                (evidence["calls"][1]["attemptEvidence"], "workerId"),
                (next(iter(evidence["acceptances"].values())), "continuationGranted")):
            old = obj.pop(key)
            self.assertNotEqual(assess_delivery(evidence)["status"], "passed")
            obj[key] = old
        parent_events[4:4] = extra
        result = assess_delivery(evidence)
        self.assertNotEqual(result["status"], "passed")
        self.assertNotEqual(result["interventionCount"], 0)
