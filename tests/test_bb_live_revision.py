"""Unpaid evidence, native boundary, and driver tests for revision continuation."""
import copy
import json
from pathlib import Path
import tempfile
import sqlite3
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

from bb_live_revision import (PHASES, CHILD, PARENT, FIXTURE_SELECTION, PERMISSION_MODE, ROLE_PROVIDERS,
                              assess, assignment, parent_archive_receipt, permission_compatibility, run_live_revision,
                              terminal_settlement_blocker, verification_timing, outcome_audit,
                              capture_acceptances, public_outcome_evidence)
from test_bb_live_probe import event, notice


def command(text, when, turn):
    return event("item/completed", when, turn, item={"type": "commandExecution", "id": "fixture-command-" + str(when),
                 "command": text, "status": "completed", "exitCode": 0})


def valid_evidence(*, revision=False):
    parent = "thr_fixture_parent"
    events = {parent: [event("client/turn/requested", 1, initiator="user"), event("turn/started", 5),
        command("bb openspec-loop start show-greeting --json", 8, "turn-fixture-1"),
        event("turn/completed", 20)]}
    runs, calls, acceptances = [], [], {}
    checks = ["fixture-check-" + str(n) for n in range(7)]
    phases = PHASES[:2] if revision else PHASES
    fault = []
    final = {} if revision else {"disposition": "confirmed-archive", "checkoutReleased": True,
                                "outcome": {"checks": checks.copy()}}
    for index, phase in enumerate(phases):
        run = "loop_fixture_run_" + str(index)
        created, finished, received, wake, advanced, ended = (
            10 + index * 100, 30 + index * 100, 40 + index * 100, 50 + index * 100, 60 + index * 100, 120 + index * 100)
        status = "failed" if revision and phase == "Apply" else "completed"
        args = {"handoff": "fixture-handoff", "attempt": "fixture-attempt-" + str(index), "entry": phase.lower()}
        runs.append(dict(id=run, status=status, createdAt=created, finishedAt=finished, originThreadId=parent,
            notificationOutcome="sent", sourceHash="fixture-source", args=args,
            resumedFromRunId="loop_fixture_run_" + str(index - 1) if index else None))
        turn = "turn-fixture-" + str(index + 2)
        incoming = notice(run, received)
        request_id = "creq_fixture_notice_" + str(index)
        incoming["data"]["requestId"] = request_id
        advanced_event = command("bb openspec-loop advance " + run + " --json", advanced, turn)
        events[parent].extend([incoming, event("turn/started", wake, turn),
            event("turn/input/accepted", wake + 1, turn, clientRequestId=request_id),
            advanced_event, event("turn/completed", ended, turn)])
        if phase == "Archive":
            advanced_event["data"]["item"]["aggregatedOutput"] = "Final output:\n" + json.dumps({"runId": run, **final})
        child = "thr_fixture_child_" + str(index)
        selected = CHILD if phase == "Verify" else FIXTURE_SELECTION
        call = dict(id="fixture-call-" + str(index), runId=run, phase=phase, source="live", status=status,
                    createdAt=created + 1, startedAt=created + 2, finishedAt=finished,
                    childThreadId=child, resolvedProvider=selected["provider"], resolvedModel=selected["model"],
                    resolvedReasoningLevel=selected["reasoningLevel"])
        calls.append(call)
        fault.append({"action": "cleared", "stage": phase, "runId": run})
        if phase != "Archive":
            result = {"destination": "escalate" if status == "failed" else "next", "reason": phase + " evidence",
                      "findings": [], "checks": checks if phase == "Verify" else []}
            saved = dict(handoff=args["handoff"], attempt=args["attempt"], run=run, call=call["id"], child=child,
                         phase=phase, fingerprint="f"*64, result=result, acceptedAt=finished-1,
                         matchesPhaseEvidence=True, matchesSavedChecks=phase == "Verify", ownerDecisionPending=status == "failed")
            acceptances[call["id"]] = saved
            if status == "failed":
                saved.update(revision={"id": "fixture-decision", "source": "requested"}, requested={"planRevision": True})
                decision = {"id": "fixture-decision", "kind": "scope", "planRevision": True}
                advanced_event["data"]["item"]["aggregatedOutput"] = json.dumps({
                    "runId": run, "disposition": "pending", "decision": decision, "checkoutReleased": False})
                fault.extend([{"action": "accepted-revision", "runId": run, "thread": child,
                               "destination": "escalate", "planRevision": True},
                              {"action": "response-dropped-after-acceptance", "thread": child}])
        else:
            fault.append({"action": "native-invocation"})
        events[child] = [event("client/turn/requested", created + 1), event("turn/started", created + 2),
                         event("turn/completed", finished)]
    effective = {parent: [PARENT.copy() for _ in range(len(runs) + 1)], "thr_fixture_child_2": [CHILD.copy()]}
    for rows in events.values():
        for row in rows:
            if row.get("type") == "client/turn/requested":
                row["data"]["execution"] = {"permissionMode": PERMISSION_MODE}
    return dict(parent=parent, events=events, runs=runs, calls=calls, eventsComplete=True, threadCount=len(events),
        effective=effective, fixtureResult=True, archiveArtifacts=True, exactWorkerTurns=True, acceptances=acceptances,
        final=final, fault=fault, revisionProbe=revision)


def add_notice_receipts(evidence):
    for call in evidence["calls"]:
        call["attemptEvidence"] = {
            "runId": call["runId"], "ownerThreadId": evidence["parent"],
            "completion": {"at": call["finishedAt"]},
            "notice": {"state": "sent", "at": call["finishedAt"] + 5, "messageSequence": call["finishedAt"] + 10}}
    return evidence


def coalesced_evidence():
    observed=valid_evidence()
    parent=observed['parent']
    original=observed['events'][parent]
    rows=[*original[:4],event('turn/started',50,'turn-fixture-2'),event('turn/completed',520,'turn-fixture-2')]
    for index,run in enumerate(observed['runs']):
        incoming=copy.deepcopy(next(row for row in original if row.get('type')=='client/turn/requested' and
                                    run['id'] in json.dumps(row.get('data',{}))))
        request='creq_fixture_notice_'+str(index)
        incoming['data']['requestId']=request
        when=51 if index==0 else incoming['createdAt']+1
        accepted=event('turn/input/accepted',when,'turn-fixture-2',clientRequestId=request)
        executed=copy.deepcopy(next(row for row in original if row.get('type')=='item/completed' and
                                    run['id'] in row.get('data',{}).get('item',{}).get('command','')))
        executed['scope']['turnId']='turn-fixture-2'
        rows.extend([incoming,accepted,executed])
    observed['events'][parent]=sorted(rows,key=lambda row:row['seq'])
    observed['effective'][parent]=[PARENT.copy() for _ in range(2)]
    return observed


class EvidenceTests(unittest.TestCase):
    def test_revision_notices_are_attributed_without_resolving_the_owner_gate(self):
        evidence = add_notice_receipts(valid_evidence(revision=True))
        result = assess(evidence)
        self.assertTrue(result["assertions"]["completionNoticeAttribution"])
        self.assertEqual(result["interventionCount"], 0)
        self.assertEqual(result["status"], "blocked")
        self.assertEqual(result["observedCause"], "owner-decision-required")
        self.assertTrue(result["assertions"]["unansweredOwnerDecisionHeld"])

    def assert_loses_evidence(self, assertion, mutate):
        evidence = valid_evidence()
        self.assertIs(assess(evidence)["assertions"][assertion], True)
        mutate(evidence)
        self.assertIsNot(assess(evidence)["assertions"][assertion], True)

    def test_complete_phase_chain_retains_outcomes_without_crediting_notice_delivery(self):
        evidence = valid_evidence()
        evidence["calls"][2]["result"] = {"untrusted": "private transport"}
        result = assess(evidence)
        self.assertEqual(result["status"], "inconclusive", result)
        self.assertIsNone(result["assertions"]["completionNoticeAttribution"])
        self.assertEqual(result["workerCallsByRun"], [1, 1, 1, 1])
        self.assertEqual([row["destination"] for row in result["savedOutcomes"]], ["next"] * 3)
        self.assertEqual(result["effectiveSelections"][0]["observed"][0], PARENT)
        self.assertEqual(result["effectiveSelections"][1]["observed"], [CHILD])
        self.assertEqual(result["interventionCount"], "unknown")
        for forbidden in ("thr_fixture", "loop_fixture", "fixture-source", "private transport", "Verify evidence"):
            self.assertNotIn(forbidden, json.dumps(result))

    def test_saved_verify_identity_destination_and_checks_are_required(self):
        for field in ("handoff", "attempt", "run", "call", "child", "phase"):
            self.assert_loses_evidence("savedPhaseOutcomes",
                                      lambda e: e["acceptances"]["fixture-call-2"].update({field: "fixture-other"}))
        self.assert_loses_evidence("savedPhaseOutcomes",
                                  lambda e: e["acceptances"]["fixture-call-2"]["result"].update(destination="iterate"))
        self.assert_loses_evidence("sevenAcceptedVerifyChecksPreserved",
                                  lambda e: e["acceptances"]["fixture-call-2"]["result"]["checks"].pop())
        self.assert_loses_evidence("savedPhaseOutcomes", lambda e: e.update(acceptances={}))
        self.assert_loses_evidence("sevenAcceptedVerifyChecksPreserved",
                                  lambda e: e["final"]["outcome"]["checks"].reverse())

    def test_public_tool_observations_are_redacted_and_optional(self):
        evidence = valid_evidence()
        rows = evidence["events"]["thr_fixture_child_2"]
        rows[2:2] = [
            event("item/completed", 215, item={"type": "toolCall", "tool": "openspec_loop_phase",
                  "arguments": {"action": "opened"}, "result": {"accepted": True}}),
            event("item/completed", 216, item={"type": "toolCall", "tool": "openspec_loop_phase",
                  "arguments": {"action": "result", "result": {"destination": "next", "reason": "Private text"}},
                  "result": {"content": [{"text": '{"accepted":true}'}]}, "error": "fixture@example.invalid"})]
        proof = public_outcome_evidence(evidence)
        worker = proof["workers"][0]
        self.assertEqual(worker["opened"], [True])
        self.assertEqual(worker["submissions"], [{"accepted": True, "destination": "next"}])
        self.assertNotIn("fixture@example.invalid", json.dumps(proof))
        self.assertNotIn("Private text", json.dumps(proof))

    def test_native_revision_observes_lost_acceptance_and_unanswered_owner_gate(self):
        evidence = valid_evidence(revision=True)
        result = assess(evidence)
        self.assertEqual(result["status"], "inconclusive", result)
        self.assertTrue(result["assertions"]["unansweredOwnerDecisionHeld"])
        self.assertTrue(result["assertions"]["acceptedApplyResponseLost"])
        self.assertEqual(result["phaseOrder"], ["Review", "Apply"])
        self.assertEqual(result["verificationTiming"]["firstIndependentVerify"], "not-reached")
        self.assertEqual(result["interventionCount"], "unknown")
        self.assertEqual([row["destination"] for row in outcome_audit(evidence)], ["next", "escalate"])
        for assertion, mutate in (
                ("acceptedApplyResponseLost", lambda e: e["fault"].pop()),
                ("unansweredOwnerDecisionHeld", lambda e: e["acceptances"]["fixture-call-1"]["revision"].update(id="fixture-other")),
                ("unansweredOwnerDecisionHeld", lambda e: e["acceptances"]["fixture-call-1"].update(ownerDecisionPending=False)),
                ("unansweredOwnerDecisionHeld", lambda e: e["fault"].append({"action": "cleared", "stage": "Revise"})),
                ("oneLiveCallPerRun", lambda e: e["calls"].append(copy.deepcopy(e["calls"][1])))):
            altered = copy.deepcopy(evidence)
            mutate(altered)
            self.assertFalse(assess(altered)["assertions"][assertion])

    def test_exact_advance_and_successor_lineage_are_observed_independently(self):
        self.assert_loses_evidence("parentAdvancesEachExactCompletedRun", lambda e:
            e["events"][e["parent"]][7]["data"]["item"].update(command="bb openspec-loop advance loop_fixture_run_0-other --json"))
        self.assert_loses_evidence("oneSuccessorPerCompletedRun",
                                  lambda e: e["runs"][1].update(resumedFromRunId="loop_fixture_other"))
        self.assert_loses_evidence("oneLiveCallPerRun", lambda e: e["runs"][1]["args"].update(entry="revise"))

    def test_actions_inside_coalesced_turn_do_not_prove_a_notice_trigger(self):
        evidence = coalesced_evidence()
        result = assess(evidence)
        self.assertTrue(result["assertions"]["parentAdvancesEachExactCompletedRun"])
        self.assertIsNone(result["assertions"]["completionNoticeAttribution"])
        self.assertEqual([row["delivery"] for row in result["completionProof"]], ["unavailable"] * 4)
        self.assertEqual(result["interventionCount"], "unknown")

    def test_unrelated_loop_origin_spawn_cannot_prove_parent_wake(self):
        evidence = valid_evidence()
        request = evidence["events"][evidence["parent"]][4]["data"]
        request.update(source="spawn", target={"kind": "thread-start"})
        request["input"][0]["text"] = "Unrelated plugin assignment"
        result = assess(evidence)
        self.assertEqual(result["status"], "inconclusive")
        self.assertEqual(result["interventionCount"], "unknown")
        self.assertTrue(result["assertions"]["parentAdvancesEachExactCompletedRun"])

    def test_approval_or_extra_input_is_still_counted(self):
        for thread in ("thr_fixture_parent", "thr_fixture_child_2"):
            evidence = valid_evidence()
            evidence["events"][thread].append(event("client/turn/requested", 900, initiator="user"))
            evidence["events"][thread].append(event("system/interaction/lifecycle", 901,
                interaction={"id": "fixture-approval", "status": "resolved", "resolution": {"decision": "approved"}}))
            interventions = assess(evidence)["interventions"]
            self.assertEqual(interventions["knownHumanCount"], 1)
            self.assertEqual(interventions["unknownCount"], 5)

    def test_missing_native_evidence_stays_visible(self):
        self.assert_loses_evidence("nativeSelection-0", lambda e: e.update(effective={}))
        self.assert_loses_evidence("nativeSelection-1", lambda e: e["effective"]["thr_fixture_child_2"][0].update(reasoningLevel="medium"))
        self.assert_loses_evidence("frozenWorkerSelections", lambda e: e["calls"][2].update(resolvedProvider="acp-loop-fixture"))
        self.assert_loses_evidence("completeEventHistory", lambda e: e.update(eventsComplete=None))
        self.assert_loses_evidence("noFallback", lambda e: e["events"][e["parent"]].append(event("provider/modelFallback", 901)))
        self.assert_loses_evidence("noUnexpectedThreads", lambda e: e.update(threadCount=9))
        self.assert_loses_evidence("appliedPermission-0", lambda e: e["events"][e["parent"]][0]["data"]["execution"].update(permissionMode="auto"))

    def test_conflicting_worker_terminals_leave_provider_refusal_unknown(self):
        evidence = valid_evidence()
        call = evidence["calls"][0]
        rows = evidence["events"][call["childThreadId"]]
        request = "fixture-worker-request"
        rows[0]["data"]["requestId"] = request
        rows[2:] = [event("turn/input/accepted", 15, clientRequestId=request),
                    event("provider/error", 20, errorInfo={"httpStatusCode": 403}),
                    event("turn/completed", 30, status="failed")]
        call["attemptEvidence"] = {"completion": {"kind": "failed", "at": 30,
            "requestId": request, "turnId": "turn-fixture-1"}}
        self.assertIn("providerAccess", assess(evidence)["missingEvidence"])

        rows.append(event("turn/completed", 31, status="completed"))
        result = assess(evidence)
        self.assertEqual(result["status"], "inconclusive")
        self.assertNotIn("providerAccess", result["missingEvidence"])
        self.assertIn("providerAccessAttribution", result["missingEvidence"])

    def test_parent_confirmation_must_come_from_successful_advance(self):
        evidence = valid_evidence()
        parent = evidence["events"][evidence["parent"]]
        run = evidence["runs"][-1]["id"]
        self.assertIsNotNone(parent_archive_receipt(parent, evidence["runs"][-1], evidence["parent"]))
        self.assert_loses_evidence("parentConfirmedBeforeObserver",
                                  lambda e: e["events"][e["parent"]][-2]["data"]["item"].pop("aggregatedOutput"))
        self.assert_loses_evidence("parentConfirmedBeforeObserver", lambda e:
            e["events"][e["parent"]][-2]["data"]["item"].update(command="bb openspec-loop status " + run))
        self.assert_loses_evidence("archiveArtifactsAndCanonicalSpec", lambda e: e.update(archiveArtifacts=False))

    def test_exact_advance_and_archive_receipt_require_typed_command_success(self):
        for status, exit_code in (("completed", 0), ("interrupted", None), ("completed", None),
                                  ("interrupted", 0), ("completed", False), ("completed", 1)):
            with self.subTest(status=status, exit_code=exit_code):
                evidence = valid_evidence()
                parent = evidence["parent"]
                rows = evidence["events"][parent]
                item = rows[-2]["data"]["item"]
                item["status"] = status
                if exit_code is None:
                    item.pop("exitCode")
                else:
                    item["exitCode"] = exit_code
                expected = status == "completed" and type(exit_code) is int and exit_code == 0
                self.assertEqual(parent_archive_receipt(rows, evidence["runs"][-1], parent) is not None, expected)
                assertions = assess(evidence)["assertions"]
                self.assertIs(assertions["parentConfirmedBeforeObserver"], expected)
                self.assertIs(assertions["parentAdvancesEachExactCompletedRun"], expected)

    def test_terminal_blocker_is_observed_even_when_downstream_outputs_cannot_exist(self):
        evidence = valid_evidence(revision=True)
        command_event = evidence["events"][evidence["parent"]][-2]["data"]["item"]
        command_event["aggregatedOutput"] = json.dumps({
            "runId": evidence["runs"][-1]["id"], "disposition": "pending", "checkoutReleased": False,
            "settlement": "Unresolved automatic retry"})
        threads = [{"id": evidence["parent"], "status": "idle", "queuedWork": "none", "hasPendingInteraction": False,
                    "activity": {"activeBackgroundAgentCount": 0, "activeBackgroundCommandCount": 0, "activeWorkflowCount": 0}}]
        self.assertTrue(terminal_settlement_blocker(evidence, threads, True))
        self.assertFalse(terminal_settlement_blocker(evidence, threads, False))
        command_event["exitCode"] = 1
        self.assertTrue(terminal_settlement_blocker(evidence, threads, True))
        threads[0]["activity"]["activeBackgroundCommandCount"] = 1
        self.assertFalse(terminal_settlement_blocker(evidence, threads, True))

    def test_later_archive_release_supersedes_the_prior_advance_refusal(self):
        evidence = valid_evidence()
        parent, archive = evidence["parent"], evidence["runs"][-1]
        rows = evidence["events"][parent]
        threads = [{"id": parent, "status": "idle", "queuedWork": "none", "hasPendingInteraction": False,
                    "activity": {"activeBackgroundAgentCount": 0, "activeBackgroundCommandCount": 0, "activeWorkflowCount": 0}}]
        previous_end = next(row for row in rows if row["type"] == "turn/completed" and row["createdAt"] == 320)
        previous_end.update(createdAt=337, seq=337)
        turn = previous_end["scope"]["turnId"]
        release = rows[-2]
        refusal = command(release["data"]["item"]["command"], 335, turn)
        item = refusal["data"]["item"]
        start = event("item/started", 333, turn, item={**item, "status": "pending"})
        item.update(exitCode=1, aggregatedOutput='{"error":"Fixture advance refused"}')
        start["data"]["item"].pop("exitCode")
        rows.extend([start, refusal])
        rows.remove(release)
        rows.sort(key=lambda row: row["seq"])
        self.assertTrue(terminal_settlement_blocker(evidence, threads, True))
        refusals = public_outcome_evidence(evidence)["parentRefusals"]
        self.assertEqual(len(refusals), 1)
        rows.insert(-1, release)
        release_item = release["data"]["item"]
        output = release_item["aggregatedOutput"]
        release_item["aggregatedOutput"] = json.dumps({"runId": "loop_fixture_other", **evidence["final"]})
        self.assertTrue(terminal_settlement_blocker(evidence, threads, True))
        self.assertIsNone(parent_archive_receipt(rows, archive, parent))
        release_item["aggregatedOutput"] = output + "\n" + json.dumps({"runId": archive["id"],
            "disposition": "pending", "checkoutReleased": False})
        self.assertTrue(terminal_settlement_blocker(evidence, threads, True))
        self.assertIsNone(parent_archive_receipt(rows, archive, parent))
        release_item["aggregatedOutput"] = output
        duplicate = copy.deepcopy(release)
        duplicate.update(createdAt=361, seq=361)
        duplicate["data"]["item"].update(exitCode=1, aggregatedOutput="{}")
        rows.insert(-1, duplicate)
        self.assertTrue(terminal_settlement_blocker(evidence, threads, True))
        self.assertIsNone(parent_archive_receipt(rows, archive, parent))
        rows.remove(duplicate)

        release_item["aggregatedOutput"] = json.dumps({"runId": archive["id"], "disposition": "pending",
            "checkoutReleased": False, "settling": {"run": archive["id"], "since": archive["finishedAt"]}})
        self.assertFalse(terminal_settlement_blocker(evidence, threads, True))
        self.assertIsNone(parent_archive_receipt(rows, archive, parent))
        self.assertEqual(public_outcome_evidence(evidence)["parentRefusals"], refusals)
        release_item["aggregatedOutput"] = output

        self.assertIs(parent_archive_receipt(rows, archive, parent)["checkoutReleased"], True)
        self.assertEqual(public_outcome_evidence(evidence)["parentRefusals"], refusals)
        evidence["terminalBlocker"] = terminal_settlement_blocker(evidence, threads, True)
        self.assertEqual(assess(evidence)["status"], "inconclusive")

        later = command(release_item["command"], 370, release["scope"]["turnId"])
        later["data"]["item"].update(aggregatedOutput=json.dumps({"runId": archive["id"],
            "disposition": "pending", "checkoutReleased": False, "settlement": "Unresolved worker settlement"}))
        rows.insert(-1, later)
        self.assertTrue(terminal_settlement_blocker(evidence, threads, True))

    def test_verification_timing_uses_accepted_loop_timestamp(self):
        evidence = valid_evidence()
        timing = verification_timing(evidence)
        self.assertEqual(timing["cleanIntervalSeconds"], .017)
        self.assertEqual(timing["actionableFinding"], "absent")
        evidence["acceptances"]["fixture-call-2"]["acceptedAt"] = None
        self.assertEqual(verification_timing(evidence)["cleanIntervalSeconds"], "unavailable")


class BoundaryTests(unittest.TestCase):
    def test_durable_acceptance_read_binds_exact_attempt_without_reconciliation(self):
        evidence = valid_evidence()
        call = evidence["calls"][2]
        witness = evidence["acceptances"].pop(call["id"])
        entry = {name: witness[name] for name in ("run", "phase", "child", "attempt", "call", "fingerprint", "result")}
        record = {"id": witness["handoff"], "owner": evidence["parent"], "acceptances": [entry], "checks": entry["result"]["checks"],
                  "evidence": {"Verify": entry}, "latest": {**entry, "at": witness["acceptedAt"]}}
        with tempfile.TemporaryDirectory() as root:
            root = Path(root)
            path = root / "instance/plugins/openspec-loop/data.db"
            path.parent.mkdir(parents=True)
            with sqlite3.connect(path) as db:
                db.execute("CREATE TABLE workflow_handoffs(body TEXT)")
                db.execute("INSERT INTO workflow_handoffs(body) VALUES (?)", (json.dumps(record),))
            from bb_test_instance import DisposableBB
            instance = SimpleNamespace(root=root)
            instance.loop_records = lambda owner: DisposableBB.loop_records(instance, owner)
            self.assertEqual(capture_acceptances(instance, evidence),
                             {call["id"]: {**witness, "continuationGranted": False}})
            record["request"] = {"continuePhases": True}
            with sqlite3.connect(path) as db:
                db.execute("UPDATE workflow_handoffs SET body=?", (json.dumps(record),))
            self.assertEqual(capture_acceptances(instance, evidence),
                             {call["id"]: {**witness, "continuationGranted": True}})
            entry.update(child="thr_fixture_foreign")
            with sqlite3.connect(path) as db:
                db.execute("UPDATE workflow_handoffs SET body=?", (json.dumps(record),))
            self.assertEqual(capture_acceptances(instance, evidence), {})

    def test_permission_compatibility_is_required_for_every_role(self):
        rows = [{"id": provider, "available": True, "capabilities": {"permissionModes": ["accept-edits", "full"]}}
                for provider in set(ROLE_PROVIDERS.values())]
        instance = SimpleNamespace(machine={"id": "fixture-machine"}, bb=lambda *a: rows)
        self.assertTrue(permission_compatibility(instance)["compatible"])
        rows[0]["capabilities"]["permissionModes"] = ["full"]
        self.assertFalse(permission_compatibility(instance)["compatible"])

    def test_incompatible_mode_blocks_before_paid_parent_preparation(self):
        with tempfile.TemporaryDirectory() as root:
            calls = []
            def bb(*args):
                calls.append(args)
                return [{"id": provider, "available": True, "capabilities": {"permissionModes": ["full"]}}
                        for provider in set(ROLE_PROVIDERS.values())]
            instance = SimpleNamespace(root=Path(root), checkout=Path(root), machine={"id": "fixture-machine"}, bb=bb)
            with patch("bb_live_revision.preflight", return_value=None), patch("bb_live_revision.prepare", return_value="fixture-source"):
                report = {}
                run_live_revision(instance, report)
            self.assertEqual(report["status"], "blocked")
            self.assertEqual(report["live"]["paidLaunches"], 0)
            self.assertEqual(len(calls), 1)
            self.assertEqual(calls[0][:2], ("provider", "list"))

    def test_no_native_login_context_blocks_without_preparing_or_launching(self):
        with tempfile.TemporaryDirectory() as root:
            instance = SimpleNamespace(env={}, root=Path(root), checkout=Path(root))
            with patch("bb_live_revision.prepare") as setup:
                report = {}
                run_live_revision(instance, report)
            self.assertEqual(report["status"], "blocked")
            self.assertEqual(report["live"]["paidLaunches"], 0)
            setup.assert_not_called()
            self.assertEqual(list(Path(root).iterdir()), [])

    def test_assignment_is_a_realistic_delivery_request_without_coaching(self):
        text = assignment()
        self.assertIn("installed openspec-loop skill", text)
        self.assertIn("show-greeting", text)
        self.assertIn("through native archive", text)
        for internal in ("advance", "receipt", "END YOUR TURN", "limit", "gpt-6", "fixture", "json"):
            self.assertNotIn(internal, text)

    def test_revision_driver_stops_at_gate_without_answer_resume_or_status(self):
        self.check_native_driver()

    def test_revision_driver_waits_for_inflight_receipt_at_owner_gate(self):
        self.check_native_driver(receipt="sending")

    def test_revision_driver_reads_receipt_saved_during_parent_history_read(self):
        self.check_native_driver(receipt="before-claim")

    def test_brief_driver_waits_for_parent_history_to_reach_archive_receipt(self):
        self.check_native_driver(brief=True)

    def check_native_driver(self, *, receipt=None, brief=False):
        observed = valid_evidence(revision=not brief)
        delivery = None
        if brief:
            add_notice_receipts(observed)
            delivery = Mock(timeout_limit=480, parent_turn_limit=10)
            delivery.assignment.return_value = assignment()
            delivery.finished_without_workflow.return_value = False
            delivery.assess.side_effect = lambda evidence, base: base
        elif receipt:
            add_notice_receipts(observed)
            pending = copy.deepcopy(observed)
            attempt = pending["calls"][-1]["attemptEvidence"]
            if receipt == "sending":
                pending["runs"][-1]["notificationOutcome"] = "sending"
                attempt["notice"] = {"state": "sending", "at": 135}
            else:
                pending["runs"][-1]["notificationOutcome"] = None
                del attempt["notice"]
        else:
            for call in observed["calls"]:
                call["attemptEvidence"] = {"workerId": call["childThreadId"]}
        with tempfile.TemporaryDirectory() as root:
            calls = []
            sent = False
            def bb(*args, **kwargs):
                nonlocal sent
                calls.append(args)
                if args[:2] == ("environment", "create"):
                    return {"id": "fixture-environment"}
                if args[:2] == ("provider", "list"):
                    return [{"id": provider, "available": True, "capabilities": {"permissionModes": [PERMISSION_MODE]}}
                            for provider in set(ROLE_PROVIDERS.values())]
                if args[:2] == ("plugin", "list"):
                    return {"plugins": [{"id": "provider-retry", "enabled": True, "status": "running"}]}
                if args[:2] == ("thread", "spawn"):
                    return {"id": observed["parent"]}
                if args[:3] == ("thread", "queue", "list"):
                    return [] if sent else [{"id": "fixture-assignment"}]
                if args[:3] == ("thread", "queue", "send"):
                    sent = True
                if args[:2] == ("thread", "list"):
                    return [{"id": thread, "status": "idle", "queuedWork": "none", "hasPendingInteraction": False}
                            for thread in observed["events"]]
                if args[:2] in (("thread", "stop"), ("plugin", "enable")):
                    return {}
                if args[:3] != ("thread", "queue", "send"):
                    self.fail(f"Unexpected driver command {args[:2]}")

            parent_reads = 0
            def journal(instance, parent):
                # A pre-claim snapshot becomes current with the gate history.
                # An in-flight reply lands one observation later.
                available_after = 3 if receipt == "sending" else 2
                snapshot = pending if receipt and parent_reads < available_after else observed
                return snapshot["runs"], snapshot["calls"]

            def thread_events(thread):
                nonlocal parent_reads
                rows = observed["events"][thread]
                if thread == observed["parent"]:
                    parent_reads += 1
                    if parent_reads == 1:
                        # Brief delivery initially looks idle after Verify, before the Archive notice.
                        return rows[:-5] if brief else rows[:-2]
                return rows

            instance = SimpleNamespace(root=Path(root), checkout=Path(root), project_id="fixture-project",
                machine={"id": "fixture-machine"}, bb=bb, thread_events=thread_events)
            with patch("bb_live_revision.native_phase_rows", side_effect=journal), patch("bb_live_revision.preflight", return_value=None), patch("bb_live_revision.prepare"), patch(
                "bb_live_revision.effective_selections", side_effect=lambda i, t, e: observed["effective"][t]), patch(
                "bb_trial.fixture_events", return_value=observed["fault"]), patch(
                "bb_live_revision.capture_acceptances", return_value=observed["acceptances"]), patch(
                "bb_trial_evidence.phase_observation"), patch("bb_trial.greeting_outputs"), patch(
                "bb_live_revision.time.sleep") as waits:
                report = {}
                run_live_revision(instance, report, timeout=3, delivery=delivery)
            if brief:
                self.assertEqual(parent_reads, 2)
                for check in ("completionNoticeAttribution", "parentConfirmedBeforeObserver",
                              "confirmedArchive", "checkoutReleased"):
                    self.assertTrue(report["live"]["assertions"][check], check)
                self.assertEqual(report["live"]["interventionCount"], 0)
            elif receipt:
                self.assertEqual(report["status"], "blocked", report)
                self.assertTrue(report["live"]["assertions"]["completionNoticeAttribution"])
                self.assertEqual(report["live"]["interventionCount"], 0)
            else:
                waits.assert_called_once_with(.25)
                self.assertEqual(report["status"], "inconclusive", report)
            if not brief:
                self.assertEqual(report["live"]["stopReason"], "owner-decision-required")
                self.assertTrue(report["live"]["assertions"]["unansweredOwnerDecisionHeld"])
            self.assertEqual(sum(c[:3] == ("thread", "queue", "send") for c in calls), 1)
            self.assertFalse(any(c[0] == "openspec-loop" or c[:2] == ("thread", "tell") for c in calls))
            self.assertEqual(sum(c[:2] == ("thread", "stop") for c in calls), len(observed["events"]))
            self.assertFalse(any(c[0] == "workflows" for c in calls))
