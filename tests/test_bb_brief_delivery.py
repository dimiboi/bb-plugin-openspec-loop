"""Unpaid controls for brief fixtures, provenance and native failure evidence."""
from contextlib import closing
import copy
import hashlib
import json
from pathlib import Path
import shutil
import sqlite3
import subprocess
import tempfile
import time
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from bb_brief_delivery import BRIEF, GUIDANCE_MARKER, NativeBriefDelivery, native_activation_witness, plan_scope, run_native_brief, seed_brief
from bb_live_revision import PERMISSION_MODE, ROLE_PROVIDERS, PARENT, assess, run_live_revision
from bb_test_instance import NODE
from bb_scripted_delivery import directive, verify_delivery
from bb_trial import FIXTURE, canonical_greeting_contract, fingerprint, run_scripted
from test_bb_live_probe import event
from test_bb_live_revision import add_notice_receipts, command, valid_evidence


def native_evidence():
    observed = valid_evidence()
    observed["parentTurnLimit"] = 10
    observed["brief"] = {"noSeededPlan": True, "briefSha256": "fixture-digest", "reviewSnapshot": {
        "completePlan": True, "beforeAnyApply": True, "openTasks": True,
        "implementationUnchanged": True, "canonicalUnchanged": True,
        "durableParentPreparationBeforeArtifacts": True, "preparationRecordsAcceptanceScope": True,
        "acceptanceScope": {"plainAcceptance": True, "jsonAcceptance": True, "formatterReuse": True,
                            "noNewDependencies": True, "bothModesTested": True}}}
    observed["brief"]["activation"] = {"entryInstructionsPresent": True, "skillOpenedBeforePreparation": True}
    parent = observed["parent"]
    prep = command("bb openspec-loop prepare show-greeting --brief 'Agreed acceptance' --json", 6, "turn-fixture-1")
    prep["data"]["item"]["aggregatedOutput"] = json.dumps({
        "preparation": True, "owner": parent, "change": "show-greeting", "id": "fixture-preparation"})
    write = command("python3 -c 'Path(\"openspec/changes/show-greeting/proposal.md\").write_text(plan)'", 8, "turn-fixture-1")
    message = event("item/completed", 365, "turn-fixture-5",
                    item={"type": "agentMessage", "text": "Archived successfully; verification passed."})
    observed["events"][parent].extend([prep, write, message])
    observed["events"][parent].sort(key=lambda row: row["createdAt"])
    return observed


class BriefDeliveryTests(unittest.TestCase):
    def test_attributed_notices_allow_native_brief_delivery_to_pass(self):
        evidence = add_notice_receipts(native_evidence())
        result = NativeBriefDelivery.assess(evidence, assess(evidence))
        self.assertEqual(result["status"], "passed", result)
        self.assertTrue(result["assertions"]["parentConfirmedBeforeObserver"])
        self.assertEqual(result["interventionCount"], 0)
        for forbidden in ("messageSequence", "thr_fixture", "loop_fixture", "creq_fixture", "createdAt"):
            self.assertNotIn(forbidden, json.dumps(result))

    def test_contradictory_notice_times_leave_attribution_unknown(self):
        for defect in ("exchanged-sequences", "request-before-claim"):
            with self.subTest(defect=defect):
                evidence = add_notice_receipts(native_evidence())
                review, apply = [call["attemptEvidence"]["notice"] for call in evidence["calls"][:2]]
                if defect == "exchanged-sequences":
                    review["messageSequence"], apply["messageSequence"] = apply["messageSequence"], review["messageSequence"]
                else:
                    apply["at"] = apply["messageSequence"] + 1
                result = NativeBriefDelivery.assess(evidence, assess(evidence))
                self.assertEqual(result["status"], "inconclusive", result)
                self.assertIsNone(result["assertions"]["completionNoticeAttribution"])
                self.assertEqual(result["interventionCount"], "unknown")
                self.assertGreaterEqual(result["interventions"]["unknownCount"], 1)

    def test_seed_has_working_baseline_and_no_active_change_or_parent_prompt(self):
        with tempfile.TemporaryDirectory() as root:
            a, b = Path(root) / "a", Path(root) / "b"
            seed_brief(a)
            seed_brief(b)
            self.assertEqual(fingerprint(a), fingerprint(b))
            self.assertFalse((a / "openspec/changes").exists())
            self.assertFalse((a / "AGENTS.md").exists())
            self.assertFalse((a / ".agents").exists())
            subprocess.run([NODE, "--test", "greet.test.mjs"], cwd=a, check=True, capture_output=True)
            self.assertEqual(subprocess.check_output([NODE, "greet.mjs", "Ada"], cwd=a, text=True), "Hello, Ada!\n")
            self.assertNotEqual(subprocess.run([NODE, "greet.mjs", "--json", "Ada"], cwd=a, capture_output=True).returncode, 0)

    def test_only_normal_brief_and_explicit_delivery_reach_native_parent(self):
        self.assertEqual(NativeBriefDelivery.assignment(), BRIEF + "\n")
        self.assertTrue(BRIEF.endswith("Deliver this."))
        for coaching in ("bb openspec-loop", "skill", "receipt", "Review", "archive", "fixture", "prepare"):
            self.assertNotIn(coaching, BRIEF)
        self.assertEqual(NativeBriefDelivery.timeout_limit, 480)

    def test_independently_named_requirement_and_multiple_tasks_are_valid(self):
        with tempfile.TemporaryDirectory() as root:
            change = Path(root) / "plan"
            shutil.copytree(FIXTURE / "openspec/changes/show-greeting", change)
            (change / "tasks.md").write_text("- [ ] Reuse the existing formatter\n- [ ] Test plain output\n- [ ] Test JSON output\n")
            delta = change / "specs/greeting/spec.md"
            delta.write_text(delta.read_text().replace("JSON greeting", "Structured output"))
            self.assertTrue(all(plan_scope(change).values()), plan_scope(change))
            baseline = (FIXTURE / "openspec/specs/greeting/spec.md").read_text()
            self.assertTrue(canonical_greeting_contract(baseline + delta.read_text()))
            (change / "design.md").write_text("Use a new dependency.\n")
            self.assertFalse(plan_scope(change)["noNewDependencies"])

    def test_scripted_brief_artifacts_pass_the_ordinary_saved_outcome_driver(self):
        observed = add_notice_receipts(valid_evidence())
        runs, calls = observed["runs"], observed["calls"]
        parent = observed["parent"]
        with tempfile.TemporaryDirectory() as root:
            root = Path(root)
            checkout = root / "checkout"
            seed_brief(checkout)
            archive = checkout / "openspec/changes/archive/fixture-show-greeting"
            shutil.copytree(FIXTURE / "openspec/changes/show-greeting", archive)
            delta = (archive / "specs/greeting/spec.md").read_text().replace("JSON greeting", "Structured greeting output")
            canonical = checkout / "openspec/specs/greeting/spec.md"
            canonical.write_text(canonical.read_text() + "\n" + delta)
            handoff = runs[0]["args"]["handoff"]
            submission = dict(runId=runs[0]["id"], handoff=handoff, previewDirective=directive(handoff))
            (root / "submission.json").write_text(json.dumps(submission))
            source = "Read-only fixture Review direction"
            attempts = [dict(runId=run["id"], handoffId=handoff, ownerThreadId=parent,
                             attempt=run["args"]["attempt"], callId=call["id"], workerId=call["childThreadId"],
                             predecessor=run["resumedFromRunId"], state=run["status"], phase=call["phase"],
                             trigger="advance" if run["resumedFromRunId"] else "start", continuePhases=False,
                             reservedAt=run["createdAt"], dispatchedAt=call["startedAt"],
                             completion=call["attemptEvidence"]["completion"], notice=call["attemptEvidence"]["notice"],
                             selection={"provider": "acp-loop-fixture", "model": "fixture",
                                        "reasoningLevel": "medium"}) for run, call in zip(runs, calls)]
            record = {"id": handoff, "owner": parent, "request": {}, "closed": True,
                      "acceptances": list(observed["acceptances"].values())}
            db_path = root / "instance/plugins/openspec-loop/data.db"
            db_path.parent.mkdir(parents=True)
            with closing(sqlite3.connect(db_path)) as db:
                db.execute("CREATE TABLE workflow_archive_holds(handoff TEXT)")
            boundaries = []
            for attempt in attempts:
                meta = dict(loopWorker=1, handoffId=handoff, attemptId=attempt["attempt"],
                            callId=attempt["callId"], runId=attempt["runId"], ownerThreadId=parent)
                boundaries.extend([dict(action="spawn-request", at=attempt["dispatchedAt"],
                                        phase=attempt["phase"], metadata=meta),
                                   dict(action="spawn-created", worker=attempt["workerId"],
                                        phase=attempt["phase"], metadata=meta)])
            (root / "boundary.jsonl").write_text("".join(json.dumps(e) + "\n" for e in boundaries))
            history = observed["events"][parent]
            acknowledgement = f"Expect a completion notice. bb openspec-loop advance {runs[0]['id']} --json\n\n{directive(handoff)}"
            final = "Archive confirmed. Checkout released."
            history.extend([event("item/completed", 9, item=dict(type="agentMessage", text=acknowledgement)),
                            event("item/completed", 365, "turn-fixture-5", item=dict(type="agentMessage", text=final))])
            history.sort(key=lambda e: e["seq"])
            events = [dict(submission, thread=parent, action="start-receipt"), {"action": "native-invocation"}]
            for i, current in enumerate(attempts):
                run = current["runId"]
                target = attempts[min(i + 1, len(attempts) - 1)]
                context = dict(handoff=handoff, notification=run, thread=parent, injected=False)
                receipt = dict(runId=target["runId"], attempt=target["attempt"], execution=target)
                if i == len(attempts) - 1:
                    receipt.update(observed["final"])
                    receipt["outcome"]["archive"] = str(archive)
                    receipt["replyDigest"] = hashlib.sha256(final.encode()).hexdigest()
                events.extend([dict(action="cleared", stage=current["phase"], runId=run),
                    dict(context, action="advance-receipt", receipt=receipt, batch=0,
                         startedAt=current["completion"]["at"] + 20, endedAt=target["dispatchedAt"] + 80),
                    dict(context, **receipt, action="parent-report", notice=f"run {run} ended (completed).")])

            instance = SimpleNamespace(root=root, checkout=checkout, package=checkout, project_id="fixture-project",
                machine={"id": "fixture-machine"}, bb=lambda *args, **kwargs: {"id": parent},
                loop_records=lambda owner: [record], loop_attempts=lambda owner, handoff: attempts,
                thread_events=lambda thread, **kwargs: observed["events"][thread])
            report = {"variant": "explicit"}
            with patch("bb_trial.fixture_events", return_value=events), patch("bb_trial.subprocess.check_output",
                    return_value=source), patch("bb_trial.greeting_outputs", return_value={"text": "Hello, Ada!\n"}), patch(
                    "bb_trial_evidence.phase_observation", return_value=("header\n\nReview show-greeting\n" + source, {})):
                run_scripted(instance, report)
            self.assertEqual(report["status"], "passed", report)
            self.assertTrue(report["assertions"]["savedOutcomes"])
            self.assertTrue(report["scripted"]["assertions"]["ordinaryChecksPreserved"])
            counts = report["deliveryCounts"]
            self.assertEqual((counts["receivedDirectives"], counts["assistantDirectives"], counts["finalDispositions"]), (1, 1, 1))
            self.assertEqual((counts["workerTurns"], counts["advanceReceipts"], counts["fixtureReports"]), (4, 4, 4))
            self.assertEqual((counts["workerLaunches"], counts["parentTransitions"], counts["delegatedTransitions"],
                              counts["parentCloseouts"], counts["archiveReleases"]), (4, 3, 0, 1, 1))
            from bb_scripted_delivery import scripted_transitions
            late = copy.deepcopy(events)
            late[3]["endedAt"] = attempts[1]["dispatchedAt"] - 1
            with self.assertRaises(AssertionError):
                scripted_transitions(instance, record, attempts, record["acceptances"], late, granted=False)
            self.assertEqual((counts["assistantMessages"], counts["renderedPreviews"]), (2, "unavailable"))
            self.assertEqual((counts["acceptedNotices"], counts["parentWakeUps"], counts["interventionCount"]), (4, 0, 0))
            extra = event("item/completed", 65, "turn-fixture-2", item=dict(type="agentMessage", text="Apply started"))
            for trace, transcript in [(events, history + [extra]), (events[1:], history), (events, history[:-2]),
                                      (events, []), (events + [events[-1]], history)]:
                with self.assertRaises(AssertionError):
                    verify_delivery(trace, transcript, parent, submission, attempts)
            events[-2]["notification"] = "loop_fixture_stale"
            with self.assertRaises(AssertionError):
                verify_delivery(events, history, parent, submission, attempts)

    def test_parent_provenance_and_meaningful_receipt_without_product_wording(self):
        evidence = native_evidence()
        result = NativeBriefDelivery.assess(evidence, assess(evidence))
        self.assertEqual(result["status"], "inconclusive")
        self.assertIn("completionNoticeAttribution", result["missingEvidence"])
        self.assertTrue(all(result["briefDelivery"]["assertions"].values()))

    def test_first_write_or_scaffold_before_claim_cannot_be_hidden_by_later_write(self):
        for text in ("mkdir -p openspec/changes/show-greeting", "cat > openspec/changes/show-greeting/proposal.md <<'EOF'"):
            evidence = native_evidence()
            evidence["events"][evidence["parent"]].append(command(text, 4, "turn-fixture-1"))
            result = NativeBriefDelivery.assess(evidence, assess(evidence))
            self.assertFalse(result["assertions"]["actualParentPreparedBeforePlanWrites"])
            self.assertNotEqual(result["status"], "passed")

    def test_read_only_cat_does_not_count_as_authorship(self):
        evidence = native_evidence()
        rows = evidence["events"][evidence["parent"]]
        for row in rows:
            item = row.get("data", {}).get("item", {})
            if "write_text" in item.get("command", ""):
                item["command"] = "cat openspec/changes/show-greeting/proposal.md"
        result = NativeBriefDelivery.assess(evidence, assess(evidence))
        self.assertFalse(result["assertions"]["actualParentPreparedBeforePlanWrites"])

    def test_tool_envelope_absolute_patch_is_parent_authorship(self):
        evidence = native_evidence()
        for row in evidence["events"][evidence["parent"]]:
            item = row.get("data", {}).get("item", {})
            if "write_text" in item.get("command", ""):
                row["data"]["item"] = {"type": "toolCall", "tool": "functions.exec", "arguments": {
                    "code": 'await tools.apply_patch("*** Add File: /workspace/openspec/changes/show-greeting/proposal.md")'},
                    "result": {"content": [{"type": "text", "text": "{}"}]}}
        result = NativeBriefDelivery.assess(evidence, assess(evidence))
        self.assertTrue(result["assertions"]["actualParentPreparedBeforePlanWrites"])

    def test_missing_scope_or_foreign_receipt_cannot_pass(self):
        for field in ("formatterReuse", "jsonAcceptance", "noNewDependencies"):
            evidence = native_evidence()
            evidence["brief"]["reviewSnapshot"]["acceptanceScope"][field] = False
            result = NativeBriefDelivery.assess(evidence, assess(evidence))
            self.assertFalse(result["assertions"]["nativePlanCarriesAgreedAcceptanceAndConstraints"])
        evidence = native_evidence()
        for row in evidence["events"][evidence["parent"]]:
            item = row.get("data", {}).get("item", {})
            if "prepare show-greeting" in item.get("command", ""):
                item["aggregatedOutput"] = item["aggregatedOutput"].replace(evidence["parent"], "thr_fixture_foreign")
        result = NativeBriefDelivery.assess(evidence, assess(evidence))
        self.assertFalse(result["assertions"]["actualParentPreparedBeforePlanWrites"])

    def test_extra_owner_input_is_an_intervention(self):
        evidence = native_evidence()
        evidence["events"][evidence["parent"]].append(event("client/turn/requested", 250, initiator="user"))
        result = NativeBriefDelivery.assess(evidence, assess(evidence))
        self.assertEqual(result["interventions"]["knownHumanCount"], 1)
        self.assertEqual(result["interventionCount"], "unknown")

    def test_no_authentication_cannot_launch_paid_parent(self):
        instance = SimpleNamespace(env={})
        with patch("bb_live_revision.prepare") as prepare:
            report = {}
            run_native_brief(instance, report)
        self.assertEqual(report["scenario"], "native-brief-to-delivery")
        self.assertEqual(report["status"], "blocked")
        self.assertEqual(report["live"]["paidLaunches"], 0)
        prepare.assert_not_called()

    def test_snapshot_is_passive_and_retains_only_safe_artifact_witnesses(self):
        with tempfile.TemporaryDirectory() as root:
            root = Path(root)
            checkout = root / "checkout"
            seed_brief(checkout)
            instance = SimpleNamespace(root=root, checkout=checkout)
            observer, evidence = NativeBriefDelivery(), {"parent": "thr_fixture_parent"}
            observer.prepared(instance, evidence, {"roles": {}})
            change = checkout / "openspec/changes/show-greeting"
            shutil.copytree(FIXTURE / "openspec/changes/show-greeting", change)
            (change / "tasks.md").write_text("- [ ] Reuse the existing formatter and test plain and JSON outputs\n")
            database = root / "instance/plugins/openspec-loop/data.db"
            database.parent.mkdir(parents=True)
            with closing(sqlite3.connect(database)) as db, db:
                db.execute("CREATE TABLE workflow_preparations(body TEXT)")
                # Legitimate parent paraphrase, not the exact driver assignment.
                db.execute("INSERT INTO workflow_preparations VALUES (?)", (json.dumps({
                    "owner": evidence["parent"], "request": {"change": "show-greeting"}, "reservedAt": 0,
                    "brief": "Preserve plain Ada greeting; JSON sole message key for Ada."}),))
            (root / "events.jsonl").write_text(json.dumps({"action": "cleared", "stage": "Review"}) + "\n")
            before = fingerprint(checkout)
            observer.observe(instance, evidence)
            self.assertEqual(fingerprint(checkout), before)
            snapshot = evidence["brief"]["reviewSnapshot"]
            self.assertTrue(snapshot["durableParentPreparationBeforeArtifacts"])
            self.assertTrue(snapshot["preparationRecordsAcceptanceScope"])
            self.assertTrue(all(snapshot["acceptanceScope"].values()))
            self.assertNotIn(str(root), json.dumps(evidence["brief"]))
            self.assertNotIn("Preserve plain Ada", json.dumps(evidence["brief"]))
            self.assertTrue(observer.ready_to_release(evidence))

    def test_partial_failure_artifacts_and_results_survive_as_redacted_witnesses(self):
        with tempfile.TemporaryDirectory() as root:
            root = Path(root)
            checkout = root / "checkout"
            seed_brief(checkout)
            change = checkout / "openspec/changes/show-greeting"
            change.mkdir(parents=True)
            (change / "proposal.md").write_text("private fixture content; incomplete planning")
            result = NativeBriefDelivery.terminal(SimpleNamespace(checkout=checkout, env={}), {})
            self.assertEqual(result["activeArtifacts"][0]["path"], "proposal.md")
            self.assertTrue(result["greetingChecks"]["plain"]["passed"])
            self.assertFalse(result["greetingChecks"]["json"]["passed"])
            serialized = json.dumps(result)
            self.assertNotIn("private fixture content", serialized)
            self.assertNotIn(str(root), serialized)

    def test_idle_direct_implementation_is_a_definitive_failure_without_waiting(self):
        with tempfile.TemporaryDirectory() as root:
            root = Path(root)
            checkout = root / "checkout"
            seed_brief(checkout)
            instance = SimpleNamespace(root=root, checkout=checkout)
            observer, evidence = NativeBriefDelivery(), {"parent": "thr_fixture_parent", "runs": [], "calls": []}
            observer.prepared(instance, evidence, {"roles": {}})
            database = root / "instance/plugins/openspec-loop/data.db"
            database.parent.mkdir(parents=True)
            with closing(sqlite3.connect(database)) as db, db:
                db.execute("CREATE TABLE workflow_preparations(body TEXT)")
            self.assertFalse(observer.finished_without_workflow(instance, evidence, True))
            (checkout / "greet.mjs").write_text("// direct implementation\n")
            self.assertFalse(observer.finished_without_workflow(instance, evidence, False))
            self.assertTrue(observer.finished_without_workflow(instance, evidence, True))
            result = observer.assess(evidence, assess(evidence))
            self.assertEqual(result["status"], "failed")
            self.assertEqual(result["observedCause"], "direct-implementation-without-loop")
            self.assertEqual(result["briefDelivery"]["directImplementation"]["changedProductFiles"], ["greet.mjs"])
            self.assertNotIn(str(root), json.dumps(result))

    def test_native_activation_witness_correlates_instructions_and_full_installed_skill_read(self):
        with tempfile.TemporaryDirectory() as root:
            root = Path(root)
            native = "00000000-0000-0000-0000-000000000001"
            home = root / "native"
            (home / "sessions").mkdir(parents=True)
            (home / "sessions" / ("rollout-" + native + ".jsonl")).write_text(json.dumps({
                "type": "response_item", "payload": {"type": "message", "role": "developer", "content": [{
                    "text": GUIDANCE_MARKER + "\n- openspec-loop: (file: fixture-skill)"}]}}) + "\n")
            package = root / "package"
            skill = package / "skills/openspec-loop/SKILL.md"
            skill.parent.mkdir(parents=True)
            skill.write_text("---\nname: openspec-loop\n---\nComplete installed skill body.\n")
            read = command("bb skill show fixture-loop --json", 5, "turn-fixture-1")
            read["data"]["item"]["aggregatedOutput"] = json.dumps({"content": skill.read_text()})
            prepare = command("bb openspec-loop prepare show-greeting --brief scope --json", 8, "turn-fixture-1")
            prepare["data"]["item"]["aggregatedOutput"] = json.dumps({"preparation": True, "owner": "thr_fixture_parent"})
            evidence = {"parent": "thr_fixture_parent", "events": {"thr_fixture_parent": [
                event("thread/identity", 1, providerThreadId=native), read, prepare]}}
            instance = SimpleNamespace(env={"CODEX_HOME": str(home)}, package=package)
            result = native_activation_witness(instance, evidence)
            self.assertTrue(all(result.values()), result)
            self.assertNotIn(str(root), json.dumps(result))
            read["createdAt"] = read["seq"] = 10
            self.assertFalse(native_activation_witness(instance, evidence)["skillOpenedBeforePreparation"])

    def test_driver_settled_direct_edit_stops_without_another_poll_or_message(self):
        with tempfile.TemporaryDirectory() as root:
            root = Path(root)
            checkout = root / "checkout"
            seed_brief(checkout)
            database = root / "instance/plugins/openspec-loop/data.db"
            database.parent.mkdir(parents=True)
            with closing(sqlite3.connect(database)) as db, db:
                db.execute("CREATE TABLE workflow_preparations(body TEXT)")
            parent = "thr_fixture_parent"
            rows = [event("client/turn/requested", 1, initiator="user", execution={"permissionMode": PERMISSION_MODE}),
                    event("turn/started", 2), event("item/completed", 3, item={"type": "fileChange", "status": "completed",
                        "changes": [{"path": str(checkout / "greet.mjs"), "kind": "update"}]}),
                    event("item/completed", 4, item={"type": "agentMessage", "text": "Implemented and tested."}),
                    event("turn/completed", 5)]
            calls, sent = [], False
            def bb(*args, **kwargs):
                nonlocal sent
                calls.append(args)
                if args[:2] == ("provider", "list"):
                    return [{"id": provider, "available": True, "capabilities": {"permissionModes": [PERMISSION_MODE]}}
                            for provider in set(ROLE_PROVIDERS.values())]
                if args[:2] == ("plugin", "list"):
                    return [{"id": "provider-retry", "enabled": True, "status": "running"}]
                if args[:2] == ("environment", "create"):
                    return {"id": "fixture-environment"}
                if args[:2] == ("thread", "spawn"):
                    return {"id": parent}
                if args[:3] == ("thread", "queue", "list"):
                    return [] if sent else [{"id": "fixture-assignment"}]
                if args[:3] == ("thread", "queue", "send"):
                    sent = True
                    file = checkout / "greet.mjs"
                    file.write_text(file.read_text() + "\n// direct edit without Loop\n")
                if args[:2] == ("thread", "list"):
                    return [{"id": parent, "status": "idle", "queuedWork": "none", "hasPendingInteraction": False}]
                return {}
            instance = SimpleNamespace(root=root, checkout=checkout, env={}, project_id="fixture-project",
                machine={"id": "fixture-machine"}, bb=bb, thread_events=lambda thread: rows)
            with patch("bb_live_revision.native_phase_rows", return_value=([], [])) as read, patch("bb_live_revision.preflight", return_value=None), patch("bb_live_revision.prepare"), patch(
                    "bb_live_revision.effective_selections", return_value=[PARENT.copy()]), patch(
                    "bb_live_revision.capture_acceptances", return_value={}), patch(
                    "bb_brief_delivery.native_activation_witness", return_value={}), patch(
                    "bb_live_revision.time", wraps=time) as clock:
                clock.sleep.side_effect = AssertionError("Unexpected repeat observation")
                report = {}
                run_live_revision(instance, report, timeout=1, delivery=NativeBriefDelivery())
            self.assertEqual(report["status"], "failed", report)
            self.assertEqual(report["live"]["stopReason"], "direct-implementation-without-loop")
            read.assert_called_once_with(instance, parent)
            self.assertFalse(any(call[:2] in (("thread", "tell"), ("thread", "retry"), ("workflows", "run")) for call in calls))
            terminal = report["live"]["terminalEvidence"]
            self.assertIn("greetingChecks", terminal, terminal)
            self.assertTrue(terminal["greetingChecks"]["plain"]["passed"])


if __name__ == "__main__":
    unittest.main()
