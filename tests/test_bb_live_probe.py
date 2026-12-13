"""Focused, unpaid evidence and boundary tests for the opt-in live probe."""
import copy
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from types import SimpleNamespace
from unittest.mock import patch

from bb_live_probe import (CHILD, PARENT, FIXTURE, _fixture_result, _seed, assess,
                           classify_interventions, effective_selections, preflight, run_live)
from bb_test_instance import NODE


def event(kind, when, turn="turn-fixture-1", **data):
    return {"type": kind, "createdAt": when, "seq": when,
            "scope": {"turnId": turn}, "data": data}


def notice(run="wfr_fixture_first", when=50):
    return event("client/turn/requested", when, originPluginId="workflows",
                 initiator="user", input=[{"type": "text", "visibility": "agent-only",
                 "text": "[BB workflow finished · " + run + "]\n\nRun " + run + " succeeded."}])


def valid_evidence():
    parent, c1, c2 = "thr_fixture_parent", "thr_fixture_first", "thr_fixture_second"
    first, second = "wfr_fixture_first", "wfr_fixture_second"
    events = {parent: [event("client/turn/requested", 1, source="spawn", initiator="user"),
                       event("turn/started", 10), event("turn/completed", 30, status="completed"),
                       notice(), event("turn/started", 60, "turn-fixture-2"),
                       event("turn/completed", 90, "turn-fixture-2", status="completed")],
              c1: [event("client/turn/requested", 11), event("turn/started", 15),
                   event("turn/completed", 39, status="completed")],
              c2: [event("client/turn/requested", 71), event("turn/started", 75),
                   event("turn/completed", 95, status="completed")]}
    runs = [dict(id=first, name="live-first", sourceHash="fixture-first", createdAt=20, finishedAt=40,
                 status="succeeded", originThreadId=parent, notificationOutcome="delivered"),
            dict(id=second, name="live-second", sourceHash="fixture-second", createdAt=70, finishedAt=100,
                 status="succeeded", originThreadId=parent, notificationOutcome="delivered")]
    calls = [dict(runId=run, childThreadId=child, status="succeeded", resolvedProvider="codex",
                  resolvedModel="gpt-6-luna", resolvedReasoningLevel="low")
             for run, child in ((first, c1), (second, c2))]
    return dict(parent=parent, events=events, runs=runs, calls=calls, eventsComplete=True,
                barrierReleasedAt=35, fixtureResult=True, threadCount=3,
                sourceHashes={"live-first": "fixture-first", "live-second": "fixture-second"},
                effective={parent: [PARENT.copy(), PARENT.copy()], c1: [CHILD.copy()], c2: [CHILD.copy()]})


class EvidenceTests(unittest.TestCase):
    def test_complete_chain_passes_without_raw_records(self):
        result = assess(valid_evidence())
        self.assertEqual(result["status"], "passed", result)
        self.assertEqual(result["outcome"], "continued")
        self.assertEqual(result["interventionCount"], 0)
        self.assertEqual(result["notificationOutcomes"], ["delivered", "delivered"])
        self.assertEqual(result["effectiveSelections"][1]["observed"], [CHILD])
        self.assertFalse(result["usage"]["available"])
        serialized = json.dumps(result)
        for forbidden in ("thr_fixture", "wfr_fixture", "input", "Hello", "createdAt"):
            self.assertNotIn(forbidden, serialized)

    def assert_rejected(self, change):
        evidence = valid_evidence()
        change(evidence)
        self.assertNotEqual(assess(evidence)["status"], "passed")

    def test_missing_completion_cannot_pass(self):
        self.assert_rejected(lambda e: e["events"][e["parent"]].pop(3))

    def test_observed_no_second_dispatch_is_behavioral_failure(self):
        observed = valid_evidence()
        observed["runs"].pop()
        observed["calls"].pop()
        observed["events"].pop("thr_fixture_second")
        observed["effective"].pop("thr_fixture_second")
        observed["threadCount"] = 2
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


    def test_completion_from_another_run_cannot_pass(self):
        self.assert_rejected(lambda e: e["events"][e["parent"]].__setitem__(3, notice("wfr_fixture_other")))

    def test_second_dispatch_before_wakeup_cannot_pass(self):
        self.assert_rejected(lambda e: e["runs"][1].update(createdAt=45))

    def test_second_dispatch_after_wake_turn_cannot_pass(self):
        self.assert_rejected(lambda e: e["runs"][1].update(createdAt=91))

    def test_wrong_parent_cannot_pass(self):
        self.assert_rejected(lambda e: e["runs"][1].update(originThreadId="thr_fixture_other"))

    def test_reused_child_cannot_pass(self):
        self.assert_rejected(lambda e: e["calls"][1].update(childThreadId=e["calls"][0]["childThreadId"]))

    def test_notification_outcome_uses_stock_delivered_enum(self):
        self.assertEqual(assess(valid_evidence())["status"], "passed")
        self.assert_rejected(lambda e: e["runs"][0].update(notificationOutcome="sent"))
        self.assert_rejected(lambda e: e["runs"][0].update(notificationOutcome="abandoned"))


    def test_driver_nudge_cannot_pass(self):
        self.assert_rejected(lambda e: e.update(driverNudges=1))
        self.assert_rejected(lambda e: e["events"][e["parent"]].append(
            event("client/turn/requested", 55, initiator="user", input=[{"type": "text", "text": "Continue"}])))

    def test_spoofed_human_completion_cannot_pass(self):
        self.assert_rejected(lambda e: e["events"][e["parent"]][3]["data"].pop("originPluginId"))
        self.assert_rejected(lambda e: e["events"][e["parent"]][3]["data"]["input"][0].pop("visibility"))

    def test_no_yield_or_premature_barrier_cannot_pass(self):
        self.assert_rejected(lambda e: e.update(barrierReleasedAt=25))
        self.assert_rejected(lambda e: e["events"][e["parent"]].pop(2))
        self.assert_rejected(lambda e: e["events"][e["parent"]][2]["data"].update(status="failed"))

    def test_wrong_or_missing_effective_selections_cannot_pass(self):
        self.assert_rejected(lambda e: e["effective"][e["parent"]][1].update(model="substitute"))
        self.assert_rejected(lambda e: e["effective"]["thr_fixture_first"][0].update(reasoningLevel="medium"))
        self.assert_rejected(lambda e: e["effective"]["thr_fixture_second"][0].update(provider="other"))
        evidence = valid_evidence()
        evidence["effective"].pop(evidence["parent"])
        result = assess(evidence)
        self.assertEqual(result["status"], "inconclusive")
        self.assertIn("effectiveSelection-0", result["missingEvidence"])

    def test_access_rejection_after_native_context_is_blocked_and_sanitized(self):
        for error in ({"message": "401 Unauthorized: secret"},
                      {"message": "The model does not exist or you do not have access to it"}):
            observed = valid_evidence()
            observed["events"]["thr_fixture_first"].append(event("turn/completed", 133,
                status="failed", error=error))
            result = assess(observed)
            self.assertEqual(result["status"], "blocked")
            self.assertEqual(result["outcome"], "blocked/inconclusive")
            self.assertIn("providerAccess", result["missingEvidence"])
            self.assertNotIn("secret", json.dumps(result))


    def test_history_preferences_alone_do_not_prove_effective_model(self):
        self.assert_rejected(lambda e: e.update(effective={}))

    def test_unavailable_event_history_and_result_cannot_pass(self):
        self.assert_rejected(lambda e: e.update(eventsComplete=None))
        self.assert_rejected(lambda e: e.update(fixtureResult=None))
        self.assert_rejected(lambda e: e.update(fixtureResult=False))
        self.assert_rejected(lambda e: e["runs"][0].pop("notificationOutcome"))

    def test_extra_work_and_retries_cannot_pass(self):
        self.assert_rejected(lambda e: e["calls"].append(copy.deepcopy(e["calls"][0])))
        self.assert_rejected(lambda e: e["calls"][0].update(providerRetryAttempts=1))
        self.assert_rejected(lambda e: e.update(threadCount=4))
        self.assert_rejected(lambda e: e["events"]["thr_fixture_first"].append(event("turn/started", 110)))

    def test_source_changes_and_provider_fallback_cannot_pass(self):
        self.assert_rejected(lambda e: e["runs"][0].update(sourceHash="different"))
        self.assert_rejected(lambda e: e["events"]["thr_fixture_first"].append(event("provider/modelFallback", 16)))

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
                    self.assertNotEqual(result["status"], "passed")
                    self.assertEqual(result["interventionCount"], 1 if actor else "unknown")
                    self.assertEqual(result["interventions"]["unknownCount"], 0 if actor else 1)

    def test_additional_inputs_distinguish_human_driver_agent_and_unknown(self):
        cases = [({"initiator": "user"}, 1, 1, 0),
                 ({"initiator": "agent"}, 1, 0, 0),
                 ({"initiator": "system"}, 1, 0, 0),
                 ({"actor": {"kind": "driver"}}, 1, 0, 0),
                 ({"actor": {"kind": "human"}}, 1, 1, 0),
                 ({}, "unknown", 0, 1)]
        for origin, count, humans, unknown in cases:
            with self.subTest(origin=origin):
                observed = valid_evidence()
                observed["events"][observed["parent"]].append(event("client/turn/requested", 140, **origin))
                result = assess(observed)
                attribution = result["interventions"]
                self.assertEqual(attribution["count"], count)
                self.assertEqual(attribution["knownHumanCount"], humans)
                self.assertEqual(attribution["unknownCount"], unknown)
                self.assertEqual(attribution["knownInterventionCount"], 0 if unknown else 1)
                self.assertEqual(result["status"], "inconclusive" if unknown else "failed")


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
        with tempfile.TemporaryDirectory() as root:
            instance = self.instance(root)
            observed = valid_evidence()
            parent = observed["parent"]
            observed["events"][parent].extend([
                notice("wfr_fixture_second", 110),
                event("turn/started", 120, "turn-fixture-3"),
                event("turn/completed", 130, "turn-fixture-3", status="completed")])
            observed["effective"][parent].append(PARENT.copy())
            calls = []
            def bb(*args, **kwargs):
                calls.append(args)
                if args[:2] == ("environment", "create"):
                    return {"id": "fixture-environment"}
                if args[:2] == ("thread", "spawn"):
                    self.assertEqual(args[args.index("--environment") + 1], "fixture-environment")
                    self.assertNotIn("--machine", args)
                    return {"thread": {"id": parent}}
                if args[:3] == ("thread", "queue", "list"):
                    return [{"id": "fixture-assignment"}]
                if args[:2] == ("workflows", "list"):
                    return observed["runs"]
                if args[:2] == ("thread", "list"):
                    return [{"id": t} for t in observed["events"]]
                return {}
            instance.bb = bb
            instance.thread_events = lambda t: observed["events"][t]
            instance.history = lambda r, **kw: [dict(type="run", **next(x for x in observed["runs"] if x["id"] == r)),
                                               dict(type="call", **next(x for x in observed["calls"] if x["runId"] == r))]
            def seed(i):
                directory = i.checkout / ".live-probe"
                directory.mkdir()
                (directory / "ready").write_text("ready")
                return observed["sourceHashes"]
            with patch("bb_live_probe.preflight", return_value=None), patch("bb_live_probe._seed", side_effect=seed), patch(
                    "bb_live_probe.effective_selections", side_effect=lambda i, t, e: observed["effective"][t]), patch(
                    "bb_live_probe._fixture_result", return_value=True), patch("bb_live_probe.time.time_ns", return_value=35_000_000):
                report = {}
                run_live(instance, report)
            self.assertEqual(report["status"], "passed", report)
            self.assertFalse(any(c[:2] in (("thread", "tell"), ("thread", "retry"), ("workflows", "run")) for c in calls))
            self.assertEqual(len([c for c in calls if c[:2] == ("workflows", "validate")]), 2)
            self.assertEqual(len([c for c in calls if c[:2] == ("thread", "stop")]), 3)
            self.assertEqual(len([c for c in calls if c[:2] == ("workflows", "stop")]), 2)
            self.assertEqual(len([c for c in calls if c[:3] == ("thread", "queue", "send")]), 1)
            self.assertNotIn("thr_fixture", json.dumps(report))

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


    def test_fixture_barrier_and_independent_verification_with_pinned_node(self):
        with tempfile.TemporaryDirectory() as root:
            instance = self.instance(root)
            hashes = _seed(instance)
            self.assertEqual(len(hashes), 2)
            helper = instance.checkout / "tests/fixtures/bb-live/step.mjs"
            child = subprocess.Popen([NODE, str(helper), "produce"], cwd=root, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
            try:
                import time
                deadline = time.monotonic() + 5
                while not (Path(root) / ".live-probe/ready").is_file() and time.monotonic() < deadline:
                    time.sleep(.02)
                self.assertIsNone(child.poll())
                self.assertFalse(_fixture_result(Path(root)))
                (Path(root) / ".live-probe/release").write_text("release\n")
                child.communicate(timeout=5)
                self.assertEqual(child.returncode, 0)
                subprocess.run([NODE, str(helper), "verify"], cwd=root, check=True, capture_output=True)
                self.assertTrue(_fixture_result(Path(root)))
                (Path(root) / ".live-probe/greeting.json").write_text('{"message":"wrong"}')
                failed = subprocess.run([NODE, str(helper), "verify"], cwd=root, capture_output=True)
                self.assertNotEqual(failed.returncode, 0)
            finally:
                if child.poll() is None:
                    child.kill()
                    child.communicate()


if __name__ == "__main__":
    unittest.main()
