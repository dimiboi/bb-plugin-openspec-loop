"""Focused, unpaid evidence and boundary tests for the opt-in live probe."""
import copy
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from types import SimpleNamespace
from unittest.mock import patch

from bb_live_probe import (CHILD, PARENT, FIXTURE, _fixture_result, _generate_skills, _seed, assess,
                           classify_interventions, effective_selections, preflight, run_live)
from bb_test_instance import NODE, REPO
from bb_trial import execute, fingerprint, seed


def event(kind, when, turn="turn-fixture-1", **data):
    return {"type": kind, "createdAt": when, "seq": when,
            "scope": {"turnId": turn}, "data": data}


def notice(run="loop_fixture_first", when=50):
    return event("client/turn/requested", when, originPluginId="openspec-loop", source="tell",
                 requestId="fixture-notice-" + run, initiator="user",
                 input=[{"type": "text", "visibility": "agent-only",
                         "text": f"OpenSpec Loop Review run {run} ended (completed)."}])


def valid_evidence():
    parent, c1, c2 = "thr_fixture_parent", "thr_fixture_first", "thr_fixture_second"
    first, second = "loop_fixture_first", "loop_fixture_second"
    wake = "turn-fixture-2"
    advance = {"type": "commandExecution", "id": "fixture-advance",
               "command": "bb openspec-loop advance " + first + " --json"}
    events = {parent: [event("client/turn/requested", 1, source="spawn", initiator="user"),
                       event("turn/started", 10), event("turn/completed", 30, status="completed"),
                       notice(), event("turn/started", 60, wake),
                       event("turn/input/accepted", 61, wake, clientRequestId="fixture-notice-" + first),
                       event("item/started", 62, wake, item={**advance, "status": "pending"}),
                       event("item/completed", 80, wake, item={**advance, "status": "completed", "exitCode": 0}),
                       event("turn/completed", 90, wake, status="completed")],
              c1: [event("client/turn/requested", 21), event("turn/started", 22),
                   event("turn/completed", 39, status="completed")],
              c2: [event("client/turn/requested", 71), event("turn/started", 75),
                   event("turn/completed", 95, status="completed")]}
    attempts = [dict(runId=run, phase=phase, handoffId="fixture-handoff", attempt=run + "-attempt",
                     callId=run + "-call", workerId=worker, predecessor=predecessor,
                     dispatchedAt=dispatch, completion={"at": end, "kind": "completed"},
                     ownerThreadId=parent, notice={"state": "sent"}, selection=CHILD.copy())
                for run, phase, worker, predecessor, dispatch, end in (
                    (first, "Review", c1, None, 20, 40), (second, "Apply", c2, first, 70, 100))]
    return dict(parent=parent, events=events, attempts=attempts, eventsComplete=True, exactWorkerTurns=True,
                acceptedResults=True, barrierReleasedAt=35, fixtureResult=True, threadCount=3,
                effective={parent: [PARENT.copy(), PARENT.copy()], c1: [CHILD.copy()], c2: [CHILD.copy()]})


def attributed_evidence(*, steer_apply=False):
    evidence = valid_evidence()
    parent = evidence["parent"]
    rows = evidence["events"][parent]
    rows[0]["data"].update(requestId="fixture-launch", target={"kind": "thread-start"})
    rows.append(event("turn/input/accepted", 11, clientRequestId="fixture-launch"))
    rows[3]["data"]["target"] = {"kind": "new-turn"}
    apply_turn = "turn-fixture-2" if steer_apply else "turn-fixture-3"
    incoming = notice("loop_fixture_second", 110)
    incoming["data"]["target"] = ({"kind": "steer", "expectedTurnId": apply_turn}
                                  if steer_apply else {"kind": "new-turn"})
    rows.extend([incoming, event("turn/input/accepted", 122, apply_turn,
                                 clientRequestId="fixture-notice-loop_fixture_second")])
    if steer_apply:
        rows[8].update(createdAt=130, seq=130)
    else:
        rows.extend([event("turn/started", 120, apply_turn),
                     event("turn/completed", 130, apply_turn, status="completed")])
        evidence["effective"][parent].append(PARENT.copy())
    rows.sort(key=lambda row: row["seq"])
    for attempt, sequence in zip(evidence["attempts"], (50, 110)):
        attempt["notice"].update(at=sequence - 5, messageSequence=sequence)
    return evidence


class EvidenceTests(unittest.TestCase):
    def test_attributed_review_wakeup_and_apply_delivery(self):
        for steer in (False, True):
            with self.subTest(steer=steer):
                evidence = attributed_evidence(steer_apply=steer)
                result = assess(evidence)
                self.assertEqual(result["status"], "passed", result)
                self.assertTrue(result["assertions"]["reviewWakeUp"])
                self.assertEqual(result["interventionCount"], 0)
                for row in evidence["events"][evidence["parent"]]:
                    if row["type"] == "client/turn/requested":
                        row["data"]["input"] = [{"type": "text", "text": "Different prose"}]
                self.assertEqual(assess(evidence), result)

    def test_apply_steering_an_unexplained_third_turn_cannot_pass(self):
        evidence = attributed_evidence()
        rows = evidence["events"][evidence["parent"]]
        request = next(row for row in rows if row["seq"] == 110)
        request.update(seq=121, createdAt=121)
        request["data"]["target"] = {"kind": "steer", "expectedTurnId": "turn-fixture-3"}
        evidence["attempts"][1]["notice"]["messageSequence"] = 121
        rows.sort(key=lambda row: row["seq"])
        result = assess(evidence)
        self.assertTrue(result["assertions"]["completionNoticeAttribution"])
        self.assertTrue(result["assertions"]["applyNoticeTurnEnded"])
        self.assertEqual(result["status"], "inconclusive")
        self.assertEqual(result["interventionCount"], "unknown")

    def test_unproven_receipts_do_not_exempt_a_parent_request(self):
        for defect in ("missing", "wrong-sequence", "wrong-owner", "retry", "retry-attempt",
                       "reused", "duplicate-sequence", "duplicate-request", "wrong-acceptance"):
            with self.subTest(defect=defect):
                observed = attributed_evidence()
                review, apply = observed["attempts"]
                rows = observed["events"][observed["parent"]]
                request = next(row for row in rows if row["seq"] == 50)
                if defect == "missing":
                    review["notice"].pop("messageSequence")
                elif defect == "wrong-sequence":
                    review["notice"]["messageSequence"] = 60
                elif defect == "wrong-owner":
                    review["ownerThreadId"] = "thr_fixture_other"
                elif defect == "retry":
                    request["data"]["retryOfRequestId"] = "fixture-earlier-request"
                elif defect == "retry-attempt":
                    request["data"]["retryAttempt"] = 1
                elif defect == "reused":
                    apply["notice"]["messageSequence"] = 50
                elif defect == "duplicate-sequence":
                    rows.append(event("item/started", 50))
                elif defect == "duplicate-request":
                    rows.append({**request, "seq": 200, "createdAt": 200})
                else:
                    next(row for row in rows if row["seq"] == 61)["data"]["clientRequestId"] = "fixture-other"
                result = assess(observed)
                self.assertIsNone(result["assertions"]["completionNoticeAttribution"])
                self.assertIsNone(result["assertions"]["reviewWakeUp"])
                self.assertEqual(result["interventionCount"], "unknown")
                self.assertGreaterEqual(result["interventions"]["unknownCount"], 1)

    def test_awakened_turn_must_have_one_proven_starting_request(self):
        for defect in ("competing-start", "unresolved-request", "unlinked-acceptance", "steered"):
            with self.subTest(defect=defect):
                observed = attributed_evidence(steer_apply=True)
                rows = observed["events"][observed["parent"]]
                if defect in ("competing-start", "unresolved-request"):
                    rows.append(event("client/turn/requested", 45, requestId="fixture-competitor",
                                      initiator="user", target={"kind": "new-turn"}))
                    if defect == "competing-start":
                        rows.append(event("turn/input/accepted", 60.5, "turn-fixture-2",
                                          clientRequestId="fixture-competitor"))
                elif defect == "unlinked-acceptance":
                    rows.append(event("turn/input/accepted", 62.5, "turn-fixture-2", clientRequestId="fixture-missing"))
                else:
                    request = next(row for row in rows if row["seq"] == 50)
                    request.update(seq=60.5, createdAt=60.5)
                    request["data"]["target"] = {"kind": "steer", "expectedTurnId": "turn-fixture-2"}
                    observed["attempts"][0]["notice"]["messageSequence"] = 60.5
                    # BB sequences are integers even if event times fall within the same millisecond.
                    for row in rows:
                        row["seq"] = int(row["seq"] * 2)
                    for attempt in observed["attempts"]:
                        attempt["notice"]["messageSequence"] = int(attempt["notice"]["messageSequence"] * 2)
                rows.sort(key=lambda row: row["seq"])
                result = assess(observed)
                self.assertTrue(result["assertions"]["completionNoticeAttribution"])
                self.assertTrue(result["assertions"]["dispatchInsideExactAdvance"])
                self.assertTrue(result["assertions"]["dispatchingAdvanceSucceeded"])
                self.assertIsNone(result["assertions"]["reviewWakeUp"])
                self.assertNotEqual(result["status"], "passed")

    def test_resolved_or_separately_targeted_requests_do_not_obscure_the_start(self):
        for route in ("accepted-before-yield", "rejected-before-start", "targeted-prior-turn"):
            with self.subTest(route=route):
                observed = attributed_evidence()
                rows = observed["events"][observed["parent"]]
                request_id = "fixture-earlier-input"
                when = 15 if route == "accepted-before-yield" else 45
                target = {"kind": "new-turn"} if route == "rejected-before-start" else {
                    "kind": "steer", "expectedTurnId": "turn-fixture-1"}
                rows.append(event("client/turn/requested", when, requestId=request_id, target=target))
                if route == "accepted-before-yield":
                    rows.append(event("turn/input/accepted", 16, clientRequestId=request_id))
                elif route == "rejected-before-start":
                    rows.append(event("client/turn/rejected", 46, requestId=request_id))
                rows.sort(key=lambda row: row["seq"])
                self.assertTrue(assess(observed)["assertions"]["reviewWakeUp"])

    def test_advance_must_succeed_after_review_acceptance_on_the_awakened_turn(self):
        for defect in ("early", "other-turn", "failed", "error", "no-exit-code"):
            with self.subTest(defect=defect):
                observed = attributed_evidence()
                rows = observed["events"][observed["parent"]]
                start = next(row for row in rows if row["seq"] == 62)
                end = next(row for row in rows if row["seq"] == 80)
                if defect == "early":
                    start.update(seq=61, createdAt=60.5)
                    next(row for row in rows if row["type"] == "turn/input/accepted"
                         and row["data"]["clientRequestId"] == "fixture-notice-loop_fixture_first").update(seq=62)
                elif defect == "other-turn":
                    for row, when in ((start, 123), (end, 128)):
                        row.update(seq=when, createdAt=when, scope={"turnId": "turn-fixture-3"})
                    request = next(row for row in rows if row["seq"] == 110)
                    request["data"] = {"requestId": "fixture-follow-up", "initiator": "user", "target": {"kind": "new-turn"}}
                    next(row for row in rows if row["seq"] == 122)["data"]["clientRequestId"] = "fixture-follow-up"
                    observed["attempts"][1].update(dispatchedAt=125, completion={"at": 140}, notice={})
                elif defect == "failed":
                    end["data"]["item"].update(status="failed", exitCode=1)
                elif defect == "error":
                    end["data"]["item"]["error"] = {"message": "fixture error"}
                else:
                    end["data"]["item"].pop("exitCode")
                rows.sort(key=lambda row: row["seq"])
                result = assess(observed)
                self.assertTrue(result["assertions"]["dispatchInsideExactAdvance"])
                self.assertFalse(result["assertions"]["advanceAfterReviewOnAwakenedTurn"])
                self.assertNotEqual(result["status"], "passed")

    def test_missing_or_ambiguous_apply_keeps_review_and_known_interventions(self):
        for defect in ("no-request", "ambiguous"):
            for known in (False, True):
                with self.subTest(defect=defect, known=known):
                    observed = attributed_evidence()
                    parent = observed["parent"]
                    rows = observed["events"][parent]
                    if defect == "no-request":
                        rows[:] = [row for row in rows if row["seq"] < 110]
                    else:
                        rows.append(event("turn/input/accepted", 124, "turn-fixture-3",
                                          clientRequestId="fixture-notice-loop_fixture_second"))
                    if known:
                        rows.append(event("client/turn/requested", 135, initiator="user"))
                        rows.append(event("system/interaction/lifecycle", 140, interaction={
                            "id": "fixture-approval", "resolution": {"actor": {"kind": "user"}}}))
                        rows.append(event("system/interaction/lifecycle", 141, interaction={
                            "id": "fixture-pending", "status": "pending"}))
                    result = assess(observed)
                    self.assertTrue(result["assertions"]["reviewWakeUp"])
                    self.assertTrue(result["assertions"]["advanceAfterReviewOnAwakenedTurn"])
                    self.assertEqual(result["status"], "inconclusive")
                    self.assertEqual(result["interventionCount"], "unknown")
                    self.assertEqual(result["interventions"]["unknownCount"], int(defect == "ambiguous"))
                    self.assertEqual(result["interventions"]["knownHumanCount"], 2 if known else 0)
                    self.assertEqual(result["interventions"]["knownInterventionCount"], 2 if known else 0)
                    self.assertEqual(result["interventions"]["pendingCount"], int(known))

    def test_complete_execution_facts_leave_notice_attribution_unknown(self):
        result = assess(valid_evidence())
        self.assertEqual(result["status"], "inconclusive", result)
        self.assertTrue(result["assertions"]["dispatchInsideExactAdvance"])
        self.assertIsNone(result["assertions"]["completionNoticeAttribution"])
        self.assertEqual(result["interventionCount"], "unknown")
        self.assertEqual(result["notificationOutcomes"], ["sent", "sent"])
        self.assertEqual(result["effectiveSelections"][1]["observed"], [CHILD])
        self.assertFalse(result["usage"]["available"])
        serialized = json.dumps(result)
        for forbidden in ("thr_fixture", "loop_fixture", "fixture-notice", '"input":', "Hello", "createdAt"):
            self.assertNotIn(forbidden, serialized)

    def assert_loses_evidence(self, assertion, change):
        evidence = valid_evidence()
        self.assertIs(assess(evidence)["assertions"][assertion], True)
        change(evidence)
        self.assertIsNot(assess(evidence)["assertions"][assertion], True)

    def test_observed_no_second_dispatch_is_behavioral_failure(self):
        observed = valid_evidence()
        observed["attempts"].pop()
        observed["events"].pop("thr_fixture_second")
        observed["effective"].pop("thr_fixture_second")
        observed["threadCount"] = 2
        del observed["events"][observed["parent"]][3:]
        result = assess(observed)
        self.assertEqual(result["status"], "failed", result)
        self.assertEqual(result["outcome"], "observed-behavioral-failure")
        self.assertNotIn("continuationChain", result["missingEvidence"])
        observed["events"][observed["parent"]].append(event("client/turn/requested", 140,
            initiator="user", input=[{"type": "text", "text": "Continue"}]))
        self.assertEqual(assess(observed)["status"], "failed")
        self.assertEqual(assess(observed)["interventionCount"], 1)
        observed["eventsComplete"] = None
        self.assertEqual(assess(observed)["status"], "inconclusive")


    def test_completion_wording_does_not_determine_attribution(self):
        observed = valid_evidence()
        request = observed["events"][observed["parent"]][3]
        original = assess(observed)
        request["data"]["input"][0]["text"] = "Changed notice wording"
        self.assertEqual(assess(observed), original)
        request["data"]["input"][0]["text"] = "OpenSpec Loop Verify run loop_fixture_other ended (completed)."
        self.assertEqual(assess(observed), original)

    def test_unrelated_loop_origin_spawn_cannot_prove_notice_delivery(self):
        observed = valid_evidence()
        request = observed["events"][observed["parent"]][3]["data"]
        request.update(source="spawn", target={"kind": "thread-start"})
        request["input"][0]["text"] = "Unrelated plugin assignment"
        result = assess(observed)
        self.assertEqual(result["status"], "inconclusive")
        self.assertEqual(result["interventionCount"], "unknown")
        self.assertTrue(result["assertions"]["dispatchInsideExactAdvance"])

    def test_notice_lookalike_or_ambiguous_request_is_unattributed(self):
        for defect in ("echo", "duplicate-acceptance", "unaccepted"):
            with self.subTest(defect=defect):
                observed = valid_evidence()
                rows = observed["events"][observed["parent"]]
                if defect == "echo":
                    for row in rows[6:8]:
                        item = row["data"]["item"]
                        item["command"] = "echo '" + item["command"] + "'"
                elif defect == "duplicate-acceptance":
                    duplicate = copy.deepcopy(rows[5])
                    duplicate.update(createdAt=61.5, seq=61.5)
                    rows.append(duplicate)
                else:
                    rows.pop(5)
                result = assess(observed)
                self.assertEqual(result["status"], "inconclusive")
                self.assertEqual(result["interventionCount"], "unknown")
                self.assertEqual(result["assertions"]["dispatchInsideExactAdvance"], defect != "echo")

    def test_second_dispatch_must_be_inside_observed_exact_advance(self):
        for dispatched_at in (45, 91):
            self.assert_loses_evidence("dispatchInsideExactAdvance",
                                      lambda e: e["attempts"][1].update(dispatchedAt=dispatched_at))

    def test_second_dispatch_requires_the_matching_command_end(self):
        assertion = "dispatchInsideExactAdvance"
        evidence = valid_evidence()
        self.assertIs(assess(evidence)["assertions"][assertion], True)
        rows = evidence["events"][evidence["parent"]]
        start, end = rows[-3:-1]
        with self.subTest(defect="completed-before-dispatch"):
            rows[-2] = {**end, "createdAt": 66, "seq": 66}
            self.assertIs(assess(evidence)["assertions"][assertion], False)

        wrong_item = {**end["data"]["item"], "id": "fixture-other-item"}
        for defect, window in (
                ("missing-start", [end]),
                ("missing-end", [start]),
                ("wrong-item", [start, {**end, "data": {"item": wrong_item}}]),
                ("other-turn", [start, {**end, "scope": {"turnId": "turn-fixture-1"}}]),
                ("duplicate", [start, end, {**end, "createdAt": 82, "seq": 82}]),
                ("same-time", [start, {**end, "createdAt": 70, "seq": 70}])):
            with self.subTest(defect=defect):
                rows[6:-1] = window
                result = assess(evidence)
                self.assertIsNone(result["assertions"][assertion])
                self.assertIn(assertion, result["missingEvidence"])

    def test_exact_advance_start_must_be_unique_across_worker_completion(self):
        assertion = "dispatchInsideExactAdvance"
        evidence = valid_evidence()
        rows = evidence["events"][evidence["parent"]]
        evidence["attempts"][0]["completion"]["at"] = 64
        start = rows[-3]
        earlier = {**start, "createdAt": 62, "seq": 62}
        start.update(createdAt=67, seq=67)
        self.assertIs(assess(evidence)["assertions"][assertion], True)
        rows.insert(-3, earlier)
        self.assertIsNone(assess(evidence)["assertions"][assertion])

    def test_wrong_parent_and_reused_child_are_detected(self):
        self.assert_loses_evidence("sameParent", lambda e: e["attempts"][1].update(ownerThreadId="thr_fixture_other"))
        self.assert_loses_evidence("distinctChildren", lambda e: e["attempts"][1].update(workerId=e["attempts"][0]["workerId"]))

    def test_notification_outcome_uses_loop_send_state_only(self):
        for state in ("sending", "unavailable"):
            self.assert_loses_evidence("completionSendRecorded", lambda e: e["attempts"][0].update(notice={"state": state}))

    def test_driver_nudge_and_human_input_stay_visible(self):
        self.assert_loses_evidence("noDriverNudge", lambda e: e.update(driverNudges=1))
        observed = valid_evidence()
        rows = observed["events"][observed["parent"]]
        rows.append(event("client/turn/requested", 55, initiator="user"))
        self.assertEqual(assess(observed)["interventions"]["knownHumanCount"], 1)
        rows[3]["data"]["originPluginId"] = "workflows"
        self.assertEqual(assess(observed)["interventions"]["knownHumanCount"], 2)

    def test_no_yield_or_premature_barrier_is_detected(self):
        self.assert_loses_evidence("barrierAfterYield", lambda e: e.update(barrierReleasedAt=25))
        self.assert_loses_evidence("firstTurnYielded", lambda e: e["events"][e["parent"]].pop(2))
        self.assert_loses_evidence("firstTurnYielded", lambda e: e["events"][e["parent"]][2]["data"].update(status="failed"))

    def test_wrong_or_missing_effective_selections_are_detected(self):
        self.assert_loses_evidence("effectiveSelection-0", lambda e: e["effective"][e["parent"]][1].update(model="substitute"))
        self.assert_loses_evidence("effectiveSelection-1", lambda e: e["effective"]["thr_fixture_first"][0].update(reasoningLevel="medium"))
        self.assert_loses_evidence("effectiveSelection-2", lambda e: e["effective"]["thr_fixture_second"][0].update(provider="other"))
        self.assert_loses_evidence("effectiveSelection-0", lambda e: e["effective"].pop(e["parent"]))

    def test_error_prose_leaves_provider_access_unattributed(self):
        for error in ({"message": "401 Unauthorized: secret"},
                      {"message": "The model does not exist or you do not have access to it"}):
            observed = valid_evidence()
            observed["events"]["thr_fixture_first"].append(event("turn/completed", 133,
                status="failed", error=error))
            result = assess(observed)
            self.assertEqual(result["status"], "inconclusive")
            self.assertIn("providerAccessAttribution", result["missingEvidence"])
            self.assertNotIn("providerAccess", result["missingEvidence"])
            self.assertNotIn("secret", json.dumps(result))

    def test_structured_access_requires_the_unique_exact_failed_turn(self):
        for evidence_kind in ("exact", "empty-metadata", "null-metadata", "other-turn", "ambiguous", "other-cause",
                              "cause-before-request", "start-before-request", "cause-before-acceptance",
                              "contradictory-terminal", "duplicate-terminal", "saved-terminal-time-mismatch"):
            with self.subTest(evidence=evidence_kind):
                observed = valid_evidence()
                worker = observed["events"]["thr_fixture_first"]
                parsed = {"other-cause": {"category": "internal", "httpStatusCode": 500},
                          "empty-metadata": {}, "null-metadata": None}.get(
                              evidence_kind, {"category": "unauthorized", "httpStatusCode": 403})
                worker[0]["data"]["requestId"] = "fixture-worker-request"
                failure = event("provider/error", 37, "wrong-turn" if evidence_kind == "other-turn"
                                else "turn-fixture-1", errorInfo=parsed, message="private diagnostic")
                worker[2:] = [event("turn/input/accepted", 36, clientRequestId="fixture-worker-request"),
                              failure, event("turn/completed", 39, status="failed",
                                             error={"message": "arbitrary failure"})]
                if evidence_kind == "ambiguous":
                    worker.insert(3, {**failure, "seq": 38, "createdAt": 38, "data": {"message": ""}})
                if evidence_kind == "cause-before-request":
                    worker[1].update(seq=18, createdAt=18)
                    failure.update(seq=20, createdAt=20)
                if evidence_kind == "start-before-request":
                    worker[1].update(seq=20, createdAt=20)
                if evidence_kind == "cause-before-acceptance":
                    failure.update(seq=35, createdAt=35)
                observed["attempts"][0]["completion"] = {"kind": "failed", "at": 39,
                    "requestId": "fixture-worker-request", "turnId": "turn-fixture-1"}
                if evidence_kind in ("contradictory-terminal", "duplicate-terminal"):
                    status = "completed" if evidence_kind == "contradictory-terminal" else "failed"
                    worker.append(event("turn/completed", 40, status=status))
                if evidence_kind == "saved-terminal-time-mismatch":
                    observed["attempts"][0]["completion"]["at"] = 40
                result = assess(observed)
                self.assertEqual("providerAccess" in result["missingEvidence"], evidence_kind == "exact")
                self.assertEqual("providerAccessAttribution" in result["missingEvidence"],
                                 evidence_kind not in ("exact", "other-cause"))
                self.assertNotIn("private diagnostic", json.dumps(result))


    def test_unavailable_event_history_and_result_stay_visible(self):
        self.assert_loses_evidence("effectiveSelection-0", lambda e: e.update(effective={}))
        self.assert_loses_evidence("completeEventHistory", lambda e: e.update(eventsComplete=None))
        self.assert_loses_evidence("fixtureResult", lambda e: e.update(fixtureResult=None))
        self.assert_loses_evidence("fixtureResult", lambda e: e.update(fixtureResult=False))
        self.assert_loses_evidence("completionSendRecorded", lambda e: e["attempts"][0].pop("notice"))

    def test_extra_work_and_retries_are_detected(self):
        self.assert_loses_evidence("twoPhaseAttempts", lambda e: e["attempts"].append(copy.deepcopy(e["attempts"][0])))
        self.assert_loses_evidence("exactWorkerTurns", lambda e: e.update(exactWorkerTurns=False))
        self.assert_loses_evidence("noUnexpectedThreads", lambda e: e.update(threadCount=4))
        self.assert_loses_evidence("noRetries", lambda e: e["events"]["thr_fixture_first"].append(event("turn/started", 110)))

    def test_wrong_predecessor_and_provider_fallback_are_detected(self):
        self.assert_loses_evidence("exactAttemptChain", lambda e: e["attempts"][1].update(predecessor="loop_fixture_other"))
        self.assert_loses_evidence("noFallback", lambda e: e["events"]["thr_fixture_first"].append(event("provider/modelFallback", 16)))

    def test_human_and_unattributed_approvals_in_parent_or_children(self):
        for role in ("thr_fixture_parent", "thr_fixture_first", "thr_fixture_second"):
            for actor in (None, {"kind": "user"}):
                with self.subTest(role=role, actor=actor):
                    e = valid_evidence()
                    resolution = {"decision": "approved", "grantedPermissions": {"network": True}}
                    if actor:
                        resolution["actor"] = actor
                    e["events"][role].append(event("system/interaction/lifecycle", 80, interaction={
                        "id": "fixture-approval", "status": "resolved", "origin": {"kind": "provider"},
                        "payload": {"kind": "approval"}, "resolution": resolution}))
                    result = assess(e)
                    self.assertEqual(result["interventionCount"], "unknown")
                    self.assertEqual(result["interventions"]["knownHumanCount"], int(bool(actor)))
                    self.assertEqual(result["interventions"]["unknownCount"], 1 if actor else 2)

    def test_additional_inputs_distinguish_human_driver_agent_and_unknown(self):
        cases = [({"initiator": "user"}, 1, 0),
                 ({"initiator": "agent"}, 0, 0),
                 ({"initiator": "system"}, 0, 0),
                 ({"actor": {"kind": "driver"}}, 0, 0),
                 ({"actor": {"kind": "human"}}, 1, 0),
                 ({}, 0, 1)]
        for origin, humans, unknown in cases:
            with self.subTest(origin=origin):
                observed = valid_evidence()
                observed["events"][observed["parent"]].append(event("client/turn/requested", 140, **origin))
                result = assess(observed)
                attribution = result["interventions"]
                self.assertEqual(attribution["count"], "unknown")
                self.assertEqual(attribution["knownHumanCount"], humans)
                self.assertEqual(attribution["unknownCount"], 1 + unknown)
                self.assertEqual(attribution["knownInterventionCount"], 0 if unknown else 1)


    def test_approval_lifecycle_deduplicates_and_accounts_pending(self):
        events = [event("system/interaction/lifecycle", 1, interaction={"id": "fixture", "status": "pending"})]
        self.assertEqual(classify_interventions({"parent": events})["count"], "unknown")
        resolved = event("system/interaction/lifecycle", 2, interaction={"id": "fixture", "status": "resolved",
            "resolution": {"decision": "approved"}})
        events.extend([resolved, copy.deepcopy(resolved)])
        result = classify_interventions({"parent": events})
        self.assertEqual(result["unknownCount"], 1)
        self.assertEqual(result["pendingCount"], 0)
        resolved["data"]["interaction"]["resolution"]["actor"] = {"kind": "automation"}
        self.assertEqual(classify_interventions({"parent": [resolved]})["automatedCount"], 1)
        self.assertEqual(classify_interventions({"parent": [resolved]})["count"], 0)


class BoundaryTests(unittest.TestCase):
    def instance(self, root):
        return SimpleNamespace(root=Path(root), checkout=Path(root), env={"CODEX_HOME": str(Path(root) / "native")},
                               machine={"id": "fixture-machine"}, project_id="fixture-project")

    def expected_preference_requests(self, instance):
        return [{"projectId": instance.project_id, "phases": [phase], "selection": CHILD}
                for phase in ("Review", "Apply")]

    def test_missing_native_context_blocks_before_any_launch(self):
        with tempfile.TemporaryDirectory() as root:
            instance = self.instance(root)
            instance.env = {}
            report = {}
            run_live(instance, report)
            self.assertEqual(report["status"], "blocked")
            self.assertEqual(report["live"]["childDispatches"], 0)
            self.assertEqual(report["live"]["blockedReason"], "native-login-context-unavailable")
            self.assertEqual(list(Path(root).iterdir()), [])

    def test_failed_native_login_blocks_with_sanitized_reason(self):
        with tempfile.TemporaryDirectory() as root:
            instance = self.instance(root)
            with patch("bb_live_probe.shutil.which", return_value="codex"), patch(
                    "bb_live_probe.subprocess.run", return_value=SimpleNamespace(returncode=1, stdout="secret", stderr="token")):
                report = {}
                run_live(instance, report)
            self.assertEqual(report["status"], "blocked")
            self.assertNotIn("secret", json.dumps(report))
            self.assertNotIn("token", json.dumps(report))
            self.assertEqual(list(Path(root).iterdir()), [])

    def test_api_key_native_login_is_blocked_before_any_dispatch(self):
        with tempfile.TemporaryDirectory() as root:
            instance = self.instance(root)
            with patch("bb_live_probe.shutil.which", return_value="codex"), patch(
                    "bb_live_probe.subprocess.run", return_value=SimpleNamespace(returncode=0,
                     stdout="Logged in using an API key: private-value", stderr="")):
                report = {}
                run_live(instance, report)
            self.assertEqual(report["status"], "blocked")
            self.assertEqual(report["live"]["blockedReason"], "native-chatgpt-login-unavailable")
            self.assertEqual(report["live"]["childDispatches"], 0)
            self.assertNotIn("private-value", json.dumps(report))
            self.assertEqual(list(Path(root).iterdir()), [])


    def catalog_instance(self, root, model=None):
        instance = self.instance(root)
        calls = []
        def bb(*args, **kwargs):
            calls.append(args)
            if args[:2] == ("provider", "list"):
                return [{"id": "codex"}]
            if args[:2] == ("provider", "models"):
                return [model] if model else []
            return {}
        instance.bb = bb
        return instance, calls

    def test_unavailable_selection_never_substitutes_or_spawns(self):
        with tempfile.TemporaryDirectory() as root:
            instance, calls = self.catalog_instance(root)
            with patch("bb_live_probe.shutil.which", return_value="codex"), patch(
                    "bb_live_probe.subprocess.run", return_value=SimpleNamespace(returncode=0, stdout="", stderr="Logged in using ChatGPT")), patch("bb_live_probe.time.sleep"):
                report = {}
                run_live(instance, report)
            self.assertEqual(report["live"]["blockedReason"], "model-unavailable")
            self.assertFalse(any(c[:2] == ("thread", "spawn") for c in calls))
            self.assertEqual(calls[-1][-1], "gpt-6-luna")
            self.assertTrue(report["live"]["authentication"]["available"])
            self.assertFalse(report["live"]["authentication"]["catalogAvailable"])

    def test_catalog_requires_both_reasoning_levels_and_accepts_default_tier(self):
        with tempfile.TemporaryDirectory() as root:
            model = {"id": "gpt-6-luna", "supportedReasoningEfforts": [{"reasoningEffort": "low"}, {"reasoningEffort": "medium"}],
                     "supportedServiceTiers": [{"id": "fast"}]}
            instance, _ = self.catalog_instance(root, model)
            with patch("bb_live_probe.shutil.which", return_value="codex"), patch(
                    "bb_live_probe.subprocess.run", return_value=SimpleNamespace(returncode=0, stdout="Logged in using ChatGPT", stderr="")):
                self.assertIsNone(preflight(instance))
                model["supportedReasoningEfforts"].pop()
                self.assertEqual(preflight(instance), "reasoning-unavailable")

    def test_cold_catalog_retries_only_exact_selection_without_launching(self):
        with tempfile.TemporaryDirectory() as root:
            instance = self.instance(root)
            calls = []
            def bb(*args):
                calls.append(args)
                if args[:2] == ("provider", "list"):
                    return [{"id": "codex"}]
                if args[:2] == ("provider", "models"):
                    if len([c for c in calls if c[:2] == ("provider", "models")]) == 1:
                        return []
                    return [{"id": "gpt-6-luna", "supportedReasoningEfforts": ["low", "medium"]}]
                return {}
            instance.bb = bb
            with patch("bb_live_probe.shutil.which", return_value="codex"), patch(
                    "bb_live_probe.subprocess.run", return_value=SimpleNamespace(returncode=0, stdout="Logged in using ChatGPT", stderr="")), patch(
                    "bb_live_probe.time.sleep"):
                diagnostics = {}
                self.assertIsNone(preflight(instance, diagnostics))
            self.assertTrue(diagnostics["available"])
            self.assertTrue(diagnostics["catalogAvailable"])
            self.assertEqual(diagnostics["catalogAttempts"], 2)
            self.assertTrue(all(c[-1] == "gpt-6-luna" for c in calls if c[:2] == ("provider", "models")))
            self.assertFalse(any(c[:2] == ("thread", "spawn") for c in calls))


    def test_correlated_native_effective_selections_ignore_transcripts_and_auth(self):
        with tempfile.TemporaryDirectory() as root:
            instance = self.instance(root)
            instance.bb = lambda *a: {"providerId": "codex"}
            home = Path(instance.env["CODEX_HOME"])
            sessions = home / "sessions/fixture"
            sessions.mkdir(parents=True)
            native = "11111111-2222-3333-4444-555555555555"
            (home / "auth.json").write_text("must never be opened")
            (sessions / "rollout-unrelated.jsonl").write_text("must never be opened")
            correlated = sessions / ("rollout-fixture-" + native + ".jsonl")
            correlated.write_text("\n".join(json.dumps(x) for x in [
                {"type": "session_meta", "payload": {"id": native, "model_provider": "openai"}},
                {"type": "response_item", "payload": {"text": "private transcript"}},
                {"type": "turn_context", "payload": {"model": "gpt-6-luna", "effort": "medium"}}]) + "\n")
            events = [event("thread/identity", 1, providerThreadId=native)]
            self.assertEqual(effective_selections(instance, "thr_fixture_parent", events), [PARENT])
            self.assertEqual(effective_selections(instance, "thr_fixture_parent", []), [])
            archived = home / "archived_sessions"
            archived.mkdir()
            correlated.rename(archived / correlated.name)
            self.assertEqual(effective_selections(instance, "thr_fixture_parent", events), [PARENT])
            self.assertEqual((home / "auth.json").read_text(), "must never be opened")

    def test_full_driver_orchestration_is_unpaid_and_never_nudges_parent(self):
        for steer_apply in (False, True):
            with self.subTest(steer_apply=steer_apply):
                self.check_driver_orchestration(steer_apply)

    def test_driver_reconciles_stale_inventory_after_apply_notice_turn_ends(self):
        self.check_driver_orchestration(steer_apply=True, stale_inventory=True)

    def test_driver_stops_journal_worker_when_intervention_precedes_inventory_refresh(self):
        self.check_driver_orchestration(steer_apply=True, stale_inventory=True, intervention=True)

    def check_driver_orchestration(self, steer_apply, *, stale_inventory=False, intervention=False):
        with tempfile.TemporaryDirectory() as root:
            instance = self.instance(root)
            instance.checkout = instance.root / "checkout"
            instance.env.update(HOME=str(instance.root / "home"), PATH=os.environ["PATH"])
            seed(instance.checkout)
            user = Path(instance.env["CODEX_HOME"])
            user.mkdir()
            (user / "config.toml").write_text("# existing user settings")
            before = fingerprint(user)
            plan = instance.checkout / "openspec"

            def seed_with_snapshot(instance):
                barrier = _seed(instance)
                instance.plan_snapshot = fingerprint(plan)
                return barrier

            observed = attributed_evidence(steer_apply=steer_apply)
            parent = observed["parent"]
            apply_worker = observed["attempts"][1]["workerId"]
            calls = []
            setup = []
            all_threads = [{"id": t} for t in observed["events"]]
            stale_threads = [thread for thread in all_threads if thread["id"] != apply_worker]
            inventories = iter([stale_threads, stale_threads, all_threads] if stale_inventory else [all_threads] * 2)
            def bb(*args, **kwargs):
                calls.append(args)
                if args[:5] == ("plugin", "rpc", "call", "openspec-loop", "savePreferences"):
                    setup.append(("save", json.loads(Path(args[args.index("--input-file") + 1]).read_text())))
                if args[:2] == ("environment", "create"):
                    return {"id": "fixture-environment"}
                if args[:2] == ("thread", "spawn"):
                    subprocess.run([NODE, str(REPO / "tests/fixtures/live-probe-skills.mjs"), str(instance.checkout),
                                    str(instance.root / "skill-setup/project/.agents/skills")],
                                   env=instance.env, check=True, timeout=10)
                    setup.append(("spawn", args))
                    self.assertEqual(args[args.index("--environment") + 1], "fixture-environment")
                    self.assertNotIn("--machine", args)
                    return {"thread": {"id": parent}}
                if args[:2] == ("thread", "list"):
                    return next(inventories)
                return {}
            instance.bb = bb
            observed["events"]["thr_fixture_first"].append(event("item/started", 24,
                item={"command": "node tests/fixtures/bb-live/step.mjs fixture-release"}))
            final_history = observed["events"][parent]
            first_history = final_history[:-1]
            if intervention:
                final_history.insert(-1, event("client/turn/requested", 125, "turn-fixture-2",
                                               initiator="user", requestId="fixture-human-steer"))
            parent_histories = iter([first_history, final_history] + ([final_history] if stale_inventory else []))
            instance.thread_events = lambda t, **kwargs: next(parent_histories) if t == parent else observed["events"][t]
            attempts = observed["attempts"]
            attempt_snapshots = iter([attempts[:1], attempts, attempts])
            instance.loop_attempts = lambda owner: next(attempt_snapshots)
            instance.loop_records = lambda owner: [{"id": "fixture-handoff"}]
            with patch("bb_live_probe.preflight", return_value=None), patch(
                    "bb_live_probe._seed", side_effect=seed_with_snapshot), patch(
                    "bb_live_probe.effective_selections", side_effect=lambda i, t, e: observed["effective"][t]), patch(
                    "bb_live_probe._fixture_result", return_value=True), patch("bb_live_probe.time.time_ns", return_value=35_000_000), patch(
                    "bb_trial_evidence.phase_observation") as phase_observation, patch(
                    "bb_scripted_revision.saved_acceptance", return_value={"result": {"destination": "next"}}):
                report = {}
                run_live(instance, report)
            self.assertEqual(fingerprint(plan), instance.plan_snapshot)
            self.assertEqual(fingerprint(user), before)
            subprocess.run([NODE, str(REPO / "tests/fixtures/live-probe-preferences.mjs")],
                           cwd=REPO, check=True, timeout=10,
                           input=json.dumps({"projectId": instance.project_id, "selection": CHILD,
                                             "requests": [payload for kind, payload in setup if kind == "save"]}),
                           text=True)
            self.assertEqual(setup[:2], [("save", request) for request in self.expected_preference_requests(instance)])
            self.assertEqual([kind for kind, _ in setup], ["save", "save", "spawn"])
            spawn = setup[2][1]
            prompt = Path(spawn[spawn.index("--prompt-file") + 1]).read_text()
            self.assertIn("Authorize only Review and Apply", prompt)
            self.assertIn("Start Review once", prompt)
            self.assertIn("Emit only the initial Review preview once on its own line", prompt)
            self.assertEqual(prompt.lower().count("preview"), 1)
            self.assertIn("Do not monitor, sleep or poll", prompt)
            self.assertIn("bb openspec-loop advance <completed-review-run-id> --json", prompt)
            self.assertIn("exact completed Review run ID to launch Apply", prompt)
            self.assertIn("end your turn quietly", prompt)
            self.assertIn("On Apply completion report its outcome without advancing again", prompt)
            self.assertEqual(prompt.count("bb openspec-loop advance"), 1)
            for flag, value in (("--project", instance.project_id), ("--provider", PARENT["provider"]),
                                ("--model", PARENT["model"]), ("--reasoning-level", PARENT["reasoningLevel"]),
                                ("--service-tier", "default"), ("--permission-mode", "accept-edits")):
                self.assertEqual(spawn[spawn.index(flag) + 1], value)
            self.assertEqual(calls[0], ("plugin", "disable", "provider-retry"))
            live = report["live"]
            self.assertTrue(live["assertions"]["applyNoticeTurnEnded"])
            self.assertEqual(live["parentTurns"], 2 if steer_apply else 3)
            self.assertEqual(live["childDispatches"], 2)
            inventory_reads = sum(c[:2] == ("thread", "list") for c in calls)
            self.assertEqual(inventory_reads, 3 if stale_inventory and not intervention else 2)
            if intervention:
                self.assertEqual(live["stopReason"], "intervention-observed-or-needed")
                self.assertEqual(live["interventions"]["knownHumanCount"], 1)
            else:
                self.assertEqual(report["status"], "passed", report)
                self.assertTrue(live["assertions"]["noUnexpectedThreads"])
                self.assertTrue(live["assertions"]["fixtureResult"])
                self.assertIn(apply_worker, [call.args[1]["workerId"] for call in phase_observation.call_args_list])
                self.assertEqual(live["interventionCount"], 0)
            self.assertFalse(any(c[:2] in (("thread", "tell"), ("thread", "retry"), ("workflows", "run")) for c in calls))
            self.assertFalse(any(c[0] == "workflows" for c in calls))
            stops = [c[2] for c in calls if c[:2] == ("thread", "stop")]
            self.assertCountEqual(stops, observed["events"].keys())
            self.assertNotIn("thr_fixture", json.dumps(report))

    def check_setup_failure(self, failed_save=None, clock=None):
        with tempfile.TemporaryDirectory() as temp:
            source = Path(temp) / "source"
            source.mkdir()
            (source / "package.json").write_text("{}")
            report_path = Path(temp) / "report.json"
            calls, requests, exited = [], [], []

            class FixtureInstance:
                def __init__(self, root, source, extra_env):
                    self.root, self.package = root, source
                    self.checkout = root / "checkout"
                    self.env = {"PATH": os.environ["PATH"], "CODEX_HOME": str(root / "native")}
                    self.machine = {"id": "fixture-machine"}
                    self.project_id = "fixture-project"
                    self.cleanup = {}

                def __enter__(self):
                    return self

                def __exit__(self, *args):
                    exited.append(self)
                    self.cleanup.update(portsClosed=True, servicesStopped=True)

                def install(self):
                    pass

                def bb(self, *args):
                    calls.append(args)
                    if args[:5] == ("plugin", "rpc", "call", "openspec-loop", "savePreferences"):
                        requests.append(json.loads(Path(args[args.index("--input-file") + 1]).read_text()))
                        if len(requests) == failed_save:
                            raise RuntimeError(f"private-diagnostic for {self.project_id} at {self.root}")
                    if args[:2] == ("environment", "create"):
                        if clock is not None:
                            clock.return_value = 180
                        return {"id": "fixture-environment"}
                    return {}

            with patch("bb_live_probe.preflight", return_value=None):
                report = execute(source, report_path, live=True, instance_factory=FixtureInstance)
            self.assertEqual(len(exited), 1)
            instance = exited[0]
            self.assertEqual(report["status"], "inconclusive")
            live = report["live"]
            self.assertEqual(live["outcome"], "blocked/inconclusive")
            self.assertEqual(live["parentTurns"], 0)
            self.assertEqual(live["childDispatches"], 0)
            self.assertEqual(live["controls"], [])
            self.assertIn("continuationChain", live["missingEvidence"])
            self.assertEqual(report["cleanup"], {"portsClosed": True, "servicesStopped": True,
                                                 "temporaryRootRemoved": True})
            self.assertFalse(instance.root.exists())
            persisted = report_path.read_text()
            for private in ("private-diagnostic", instance.project_id, str(instance.root)):
                self.assertNotIn(private, persisted)
            self.assertFalse(any(args[:2] == ("thread", "spawn") for args in calls))
            return live, instance, calls, requests

    def test_setup_deadline_at_environment_creation_prevents_paid_launch(self):
        with patch("bb_live_probe.time.monotonic", return_value=0) as clock:
            live, instance, calls, requests = self.check_setup_failure(clock=clock)
        self.assertEqual(requests, self.expected_preference_requests(instance))
        self.assertEqual(calls[-1][:2], ("environment", "create"))
        self.assertEqual(live["lastOperation"], "check-launch-deadline")
        self.assertEqual(live["stopReason"], "setup-timeout")

    def test_failed_preference_save_stops_setup_and_runs_disposable_teardown(self):
        for failed_save, phase in enumerate(("Review", "Apply"), start=1):
            with self.subTest(phase=phase):
                live, instance, calls, requests = self.check_setup_failure(failed_save)
                self.assertEqual(requests, self.expected_preference_requests(instance)[:failed_save])
                self.assertEqual(calls[0], ("plugin", "disable", "provider-retry"))
                self.assertEqual([args[:5] for args in calls[1:]],
                                 [("plugin", "rpc", "call", "openspec-loop", "savePreferences")] * failed_save)
                self.assertEqual(live["lastOperation"], "configure-loop")
                self.assertEqual(live["exceptionType"], "RuntimeError")
                self.assertEqual(live["stopReason"], "probe-observation-unavailable")

    def test_generator_failure_prevents_launch(self):
        with patch("bb_live_probe._generate_skills", side_effect=RuntimeError("private-diagnostic")):
            live, _, calls, _ = self.check_setup_failure()
        self.assertEqual(live["lastOperation"], "generate-skills")
        self.assertNotIn("failedSkill", live)
        self.assertEqual(calls, [])

    def test_each_project_skill_must_be_readable_even_with_a_user_copy(self):
        for phase, workflow in (("Revise", "update"), ("Apply", "apply"), ("Verify", "verify")):
            name = f"openspec-{workflow}-change"
            for failure in ("missing", "unreadable"):
                def broken_skills(instance, deadline):
                    generated = _generate_skills(instance, deadline)
                    skill = generated / name / "SKILL.md"
                    user = Path(instance.env["CODEX_HOME"]) / "skills" / name
                    user.mkdir(parents=True)
                    skill.rename(user / "SKILL.md")
                    if failure == "unreadable":
                        skill.mkdir()  # A directory cannot be read as a file, even as root.
                    return generated

                with self.subTest(phase=phase, failure=failure), patch(
                        "bb_live_probe._generate_skills", side_effect=broken_skills):
                    live, _, calls, _ = self.check_setup_failure()
                    self.assertEqual(live["lastOperation"], "provision-skills")
                    self.assertEqual(live["failedPhase"], phase)
                    self.assertEqual(live["failedSkill"], name)
                    self.assertEqual(calls, [])

    def test_usage_when_available_is_sanitized_and_missing_is_distinct(self):
        observed = valid_evidence()
        observed["events"][observed["parent"]].append(event("thread/tokenUsage/updated", 131,
            tokenUsage={"total": {"inputTokens": 12, "outputTokens": 0, "secret": "do not report"}}))
        usage = assess(observed)["usage"]
        self.assertTrue(usage["available"])
        self.assertFalse(usage["complete"])
        self.assertEqual(usage["byRole"][0]["tokens"], {"inputTokens": 12, "outputTokens": 0})
        self.assertNotIn("secret", json.dumps(usage))
        self.assertEqual(usage["unavailableRoles"], ["child-1", "child-2"])


    def test_review_barrier_is_read_only_and_greeting_outputs_are_independent(self):
        from shutil import copyfile
        with tempfile.TemporaryDirectory() as root:
            instance = self.instance(root)
            seed(instance.checkout)
            barrier = _seed(instance)
            helper = instance.checkout / "tests/fixtures/bb-live/step.mjs"
            child = subprocess.Popen([NODE, str(helper), str(barrier)], cwd=root,
                                     stdout=subprocess.PIPE, stderr=subprocess.PIPE)
            try:
                with self.assertRaises(subprocess.TimeoutExpired):
                    child.communicate(timeout=.2)
                self.assertFalse(_fixture_result(instance.checkout))
                barrier.touch()
                child.communicate(timeout=5)
                self.assertEqual(child.returncode, 0)
                copyfile(FIXTURE.parent / "greeting-applied.mjs", instance.checkout / "greet.mjs")
                self.assertTrue(_fixture_result(instance.checkout))
                (instance.checkout / "greet.mjs").write_text('console.log("wrong");')
                self.assertFalse(_fixture_result(instance.checkout))
            finally:
                if child.poll() is None:
                    child.kill()
                    child.communicate()


if __name__ == "__main__":
    unittest.main()
