"""Focused lifecycle, seed, report and source-selection checks; never paid models."""
from contextlib import nullcontext
import importlib.util
import io
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

from bb_scripted_delivery import DeliveryFailure, ScriptedDelivery, delivery_counts
from bb_scripted_revision import wait_for_apply
from bb_test_instance import DisposableBB, NODE, REPO, WaitTimeout, copy_package
from bb_trial import (collect_scripted, execute, failure_summary, fingerprint, fixture_events,
                      greeting_outputs, main, run_scripted, seed)


class FixtureTeardownFailure:
    """Local replacement for the disposable instance, with no services."""
    def __init__(self, root, source, extra_env):
        self.root, self.package = root, source
        self.checkout = root / "checkout"
        self.checkout.mkdir()
        self.cleanup = {"portsClosed": True, "servicesStopped": True}

    def __enter__(self):
        return self

    def __exit__(self, kind, value, traceback):
        self.cleanup["servicesStopped"] = False
        self.cleanup["errors"] = ["fixture@example.invalid"]
        raise OSError("private-cleanup-sentinel")

    def install(self):
        pass


def fail_revision(instance, report, timeout, **options):
    class FixtureDeliveryFailure(RuntimeError):
        operation = "bb openspec-loop status"

    report["milestone"] = "waiting-for-apply"
    report["delivery"] = dict(wait="apply-acceptance", phase="Review", executionState="completed",
        category="settlement", notice="observed", accepted="observed", fixtureReport="observed",
        reply="unavailable", successor="absent", injected="absent", checkoutReleased=False)
    report["deliveryCounts"] = dict(assistantDirectives=1, assistantMessages="private-count",
                                     renderedPreviews=False, unknown="private-count")
    instance.trial_parent = "thr_fixture_private"
    (instance.root / "events.jsonl").write_text(
        '{"action":"cleared","stage":"Review"}\n{"message":"private-trace-sentinel')
    raise FixtureDeliveryFailure("settlement window expired: secret-fixture-credential")


def attempt(run, owner="thr_fixture_parent", handoff="fixture-handoff", **fields):
    return dict({"runId": run, "state": "completed", "handoffId": handoff,
                 "ownerThreadId": owner, "attempt": run + "-attempt", "callId": run + "-call"}, **fields)


class TrialTests(unittest.TestCase):
    def test_partial_trace_exposes_review_blocker_during_apply_wait_and_freeze(self):
        run = "loop_fixture_review"
        parent = "thr_fixture_parent"
        handoff = "fixture-handoff"
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            instance = SimpleNamespace(root=root, loop_attempts=Mock(return_value=[attempt(run, parent, handoff)]),
                                       thread_events=Mock(return_value=[]))
            report = {}
            delivery = ScriptedDelivery(instance, report, 1, fixture_events)
            delivery.parent = parent
            (root / "submission.json").write_text(json.dumps(dict(handoff=handoff, runId=run)))
            records = [dict(action="cleared", stage="Review", runId=run),
                       dict(action="parent-report", thread=parent, handoff=handoff, notification=run,
                            runId=run, settlement="blocked", checkoutReleased=False)]
            (root / "events.jsonl").write_text("".join(json.dumps(row) + "\n" for row in records) + '{"action":')
            with patch("bb_scripted_delivery.time.sleep", side_effect=DeliveryFailure("timeout")) as sleep:
                with self.assertRaises(DeliveryFailure) as raised:
                    wait_for_apply(delivery, run)
            delivery.freeze(raised.exception)

        self.assertEqual(raised.exception.category, "settlement")
        sleep.assert_not_called()
        data = report["delivery"]
        self.assertEqual(data["wait"], "apply-acceptance")
        self.assertEqual(data["phase"], "Review")
        self.assertEqual(data["fixtureReport"], "observed")
        self.assertEqual(data["injected"], "unavailable")
        self.assertIs(data["checkoutReleased"], False)

    def test_parent_startup_failure_before_submission(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            instance = SimpleNamespace(root=root, checkout=root, project_id="fixture", machine={"id": "fixture"},
                                       bb=Mock(return_value={"id": "thr_fixture_parent"}))
            (root / "events.jsonl").write_text('{"action":"error"}\n')
            report = {}
            with patch("bb_trial.configure_greeting_fixture"):
                with self.assertRaises(DeliveryFailure) as raised:
                    run_scripted(instance, report, timeout=1)
            self.assertFalse((root / "submission.json").exists())

        self.assertEqual(raised.exception.category, "fixture")
        self.assertEqual(report["delivery"]["wait"], "submission")

    def test_parent_spawn_timeout_before_submission(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            instance = SimpleNamespace(root=root, checkout=root, project_id="fixture", machine={"id": "fixture"},
                                       bb=Mock(side_effect=subprocess.TimeoutExpired("bb", 1)))
            report = {}
            with patch("bb_trial.configure_greeting_fixture"):
                with self.assertRaises(subprocess.TimeoutExpired):
                    run_scripted(instance, report, timeout=1)

            instance.bb.assert_called_once()
            self.assertEqual(instance.bb.call_args.args[:2], ("thread", "spawn"))
            data = report["delivery"]
            self.assertEqual((data["wait"], data["category"]), ("submission", "timeout"))

    def test_completed_submission_transitions_before_processing_same_poll_failure(self):
        run = "loop_fixture_review"
        parent = "thr_fixture_parent"
        handoff = "fixture-handoff"
        blocker = dict(action="parent-report", thread=parent, handoff=handoff, notification=run,
                       runId=run, settlement="blocked", checkoutReleased=False)
        for event, category in ((blocker, "settlement"), (dict(action="error"), "fixture")):
            with self.subTest(category=category), tempfile.TemporaryDirectory() as temp:
                root = Path(temp)
                bb = Mock(return_value={"id": parent})
                journal = Mock(return_value=[attempt(run, parent, handoff, phase="Review")])
                instance = SimpleNamespace(root=root, checkout=root, project_id="fixture",
                                           machine={"id": "fixture"}, bb=bb, loop_attempts=journal, thread_events=Mock(return_value=[]))
                (root / "submission.json").write_text(json.dumps(dict(handoff=handoff, runId=run)))
                trace = [dict(action="cleared", stage="Review", runId=run), event]
                (root / "events.jsonl").write_text("".join(json.dumps(row) + "\n" for row in trace))
                report = {}
                with patch("bb_trial.configure_greeting_fixture"):
                    with self.assertRaises(DeliveryFailure) as raised:
                        run_scripted(instance, report, timeout=1)

                self.assertEqual(raised.exception.category, category)
                self.assertEqual(report["delivery"]["wait"], "archive-release")
                self.assertEqual(report["delivery"]["phase"], "Review")
                bb.assert_called_once()
                self.assertEqual(journal.call_count, 2 if category == "settlement" else 1)

    def test_archive_wait_timeout_keeps_the_submitted_review_before_clearance(self):
        run = "loop_fixture_review"
        parent = "thr_fixture_parent"
        handoff = "fixture-handoff"
        unrelated = "loop_fixture_unrelated"
        for journal_available in (True, False):
            with self.subTest(journal_available=journal_available), tempfile.TemporaryDirectory() as temp:
                root = Path(temp)
                journal = Mock(return_value=[attempt(run, parent, handoff, state="running")],
                               side_effect=None if journal_available else TimeoutError())
                bb = Mock(return_value={"id": parent})
                instance = SimpleNamespace(root=root, checkout=root, project_id="fixture",
                                           machine={"id": "fixture"}, bb=bb, loop_attempts=journal, thread_events=Mock(return_value=[]))
                (root / "submission.json").write_text(json.dumps(dict(handoff=handoff, runId=run)))
                trace = [dict(action="waiting", stage="Review", runId=run, kind="pending"),
                         dict(action="waiting", stage="Verify", runId=unrelated, kind="pending")]
                (root / "events.jsonl").write_text("".join(json.dumps(row) + "\n" for row in trace))
                report = {}
                with patch("bb_trial.configure_greeting_fixture"), patch(
                        "bb_scripted_delivery.time.sleep", side_effect=DeliveryFailure("timeout")):
                    with self.assertRaisesRegex(DeliveryFailure, "^timeout$"):
                        run_scripted(instance, report, timeout=1)

                data = report["delivery"]
                self.assertEqual((data["wait"], data["category"], data["phase"]),
                                 ("archive-release", "timeout", "Review"))
                self.assertEqual(data["executionState"], "running" if journal_available else "unavailable")
                self.assertEqual(data["notice"], "absent")
                bb.assert_called_once()
                journal.assert_called_once_with(parent, handoff)

    def test_archive_wait_keeps_later_clearance_and_specific_waits_keep_their_run(self):
        review, apply = "loop_fixture_review", "loop_fixture_apply"
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            instance = SimpleNamespace(root=root, loop_attempts=Mock(return_value=[
                attempt(review), attempt(apply, state="running")]),
                thread_events=Mock(return_value=[]))
            (root / "submission.json").write_text(json.dumps(dict(handoff="fixture-handoff", runId=review)))
            events = [dict(action="cleared", stage="Review", runId=review),
                      dict(action="cleared", stage="Apply", runId=apply)]
            report = {}
            delivery = ScriptedDelivery(instance, report, 10, lambda _: events)
            delivery.parent = "thr_fixture_parent"
            delivery.wait("submission", lambda _: True)
            for name, run, phase, status in (
                    ("archive-release", None, "Apply", "running"),
                    ("review-completion", review, "Review", "completed")):
                with self.subTest(wait=name), patch("bb_scripted_delivery.time.sleep",
                                                     side_effect=DeliveryFailure("timeout")):
                    with self.assertRaisesRegex(DeliveryFailure, "^timeout$") as raised:
                        delivery.completion(name, run)
                    delivery.freeze(raised.exception)
                    data = report["delivery"]
                    self.assertEqual((data["wait"], data["phase"], data["executionState"]), (name, phase, status))

    def test_seed_repeatable_and_json_requires_apply(self):
        with tempfile.TemporaryDirectory() as temp:
            a, b = Path(temp) / "a", Path(temp) / "b"
            seed(a)
            seed(b)
            self.assertEqual(fingerprint(a), fingerprint(b))
            subprocess.run([NODE, "--test", "greet.test.mjs"], cwd=a, check=True, capture_output=True)
            with self.assertRaises(subprocess.CalledProcessError):
                greeting_outputs(a)

    def test_partial_startup_retains_original_error_and_closes_ports(self):
        with tempfile.TemporaryDirectory() as temp:
            instance = DisposableBB(Path(temp))
            original = RuntimeError("fixture startup failure")
            with patch.object(instance, "launch_daemon", side_effect=original):
                with self.assertRaises(RuntimeError) as raised:
                    with instance:
                        self.fail("startup unexpectedly succeeded")
            self.assertIs(raised.exception, original)
            self.assertEqual(instance.cleanup, {"portsClosed": True, "servicesStopped": True})

    def test_caller_exception_after_readiness_closes_ports(self):
        with tempfile.TemporaryDirectory() as temp:
            instance = DisposableBB(Path(temp))
            original = AssertionError("fixture caller failure")
            with self.assertRaises(AssertionError) as raised:
                with instance:
                    self.assertTrue(instance.project_id)
                    raise original
            self.assertIs(raised.exception, original)
            self.assertEqual(instance.cleanup, {"portsClosed": True, "servicesStopped": True})

    def test_startup_timeout_survives_cleanup_port_probe_error(self):
        with tempfile.TemporaryDirectory() as temp:
            instance = DisposableBB(Path(temp))
            startup = WaitTimeout("fixture startup timeout")
            service = nullcontext(Mock(poll=Mock(return_value=0)))
            with (patch("bb_test_instance.service", return_value=service),
                  patch("bb_test_instance.time", Mock(monotonic=Mock(side_effect=[0, 0, 9]))),
                  patch.object(instance, "listening", side_effect=startup),
                  patch.object(instance, "services_closed", side_effect=OSError("fixture probe failure")) as probe):
                with self.assertRaises(WaitTimeout) as raised:
                    with instance:
                        self.fail("startup unexpectedly succeeded")
            self.assertIs(raised.exception, startup)
            self.assertEqual(instance.cleanup, {"portsClosed": None, "servicesStopped": True, "errors": ["OSError"]})
            probe.assert_called_once_with()

    def test_failures_preserve_partial_report_without_error_text(self):
        class FakeInstance:
            def __init__(self, root, source, extra_env):
                self.root, self.source = root, source
                self.checkout = root / "checkout"
                self.checkout.mkdir()
                self.cleanup = {"portsClosed": True, "servicesStopped": True}
            def __enter__(self):
                return self
            def __exit__(self, *args):
                return False
            def install(self):
                self.package = copy_package(self.root, self.source)
        with tempfile.TemporaryDirectory() as temp:
            source = Path(temp) / "source"
            source.mkdir()
            (source / "package.json").write_text("{}")
            (source / "marker.txt").write_text("build A")
            def fail(instance, report, timeout):
                report["observations"] = {"firstAssertion": True}
                raise AssertionError("secret-credential fixture@example.invalid /private/path")
            report_path = Path(temp) / "report.json"
            first = execute(source, report_path, instance_factory=FakeInstance, scenario=fail)
            self.assertEqual(first["observations"], {"firstAssertion": True})
            self.assertTrue(first["cleanup"]["portsClosed"])
            self.assertEqual(first["package"]["sha256"], first["package"]["installedSha256"])
            self.assertNotIn("secret-credential", report_path.read_text())
            (source / "marker.txt").write_text("build B")
            second = execute(source, report_path, instance_factory=FakeInstance, scenario=fail)
            self.assertEqual(first["fixture"], second["fixture"])
            self.assertNotEqual(first["package"], second["package"])
            def setup_failure(*args, **kwargs):
                raise RuntimeError("secret-credential")
            failed = execute(source, report_path, instance_factory=setup_failure)
            self.assertEqual(failed["failure"]["stage"], "setup")
            self.assertTrue(failed["cleanup"]["portsClosed"])
            self.assertNotIn("secret-credential", report_path.read_text())

    def test_summary_allows_only_defined_values(self):
        report = {"status": "failed", "scenario": "scripted-apply-revision", "variant": "delivered",
                  "failure": {"stage": "execution", "operation": "bb openspec-loop status"},
                  "delivery": {"wait": "owner-resume", "phase": "Apply", "executionState": "failed",
                               "category": "resume-refused", "fixtureReport": "observed", "accepted": "absent",
                               "reply": {"payload": "private-value"}, "successor": ["private-value"],
                               "injected": "private-value", "checkoutReleased": 1, "answerRecorded": True,
                               "notice": "observed", "settlement": "settlement window expired"},
                  "cleanup": {"portsClosed": False, "servicesStopped": "private-value", "temporaryRootRemoved": True},
                  "secondaryFailures": ["service-teardown", "private-value"]}
        summary = failure_summary(report)
        self.assertEqual(summary, {"status": "failed", "scenario": "scripted-apply-revision", "variant": "delivered",
            "failureStage": "execution", "delivery": {"wait": "owner-resume", "phase": "Apply",
                "executionState": "failed", "category": "resume-refused", "notice": "observed", "accepted": "absent",
                "fixtureReport": "observed", "reply": "unavailable", "successor": "unavailable",
                "successorPhase": "unavailable", "successorStatus": "unavailable", "successorClearance": "unavailable",
                "injected": "unavailable", "checkoutReleased": "unavailable", "answerRecorded": True},
            "cleanup": {"portsClosed": False, "servicesStopped": "unavailable", "temporaryRootRemoved": True},
            "secondaryFailures": ["service-teardown"]})
        report["delivery"].update(wait="private-value", phase="private-value", executionState="private-value",
                                  successorPhase="private-value", successorStatus="private-value", successorClearance="private-value",
                                  category="settlement")
        delivery = failure_summary(report)["delivery"]
        self.assertEqual(delivery["category"], "settlement")
        for key in ("wait", "phase", "executionState", "successorPhase", "successorStatus", "successorClearance"):
            self.assertEqual(delivery[key], "unavailable")

    def test_packaged_review_failure_reports_cleanup_without_command_payloads(self):
        spec = importlib.util.spec_from_file_location("review", REPO / "tests/review-integration.py")
        review = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(review)

        def fail(root, case, cleanup):
            cleanup.update(servicesStopped=True, portsClosed=False, errors=["private"])
            raise AssertionError("private receipt")

        with patch.object(review, "run", fail), patch.object(review, "disposable_workers_stopped", return_value=True), \
                patch("sys.stdout", new_callable=io.StringIO) as stdout:
            self.assertEqual(review.main(["--case", "lost-admission"]), 1)
        self.assertNotIn("private", stdout.getvalue())
        result = json.loads(stdout.getvalue())
        self.assertEqual(result["category"], "assertion")
        self.assertEqual(result["cleanup"], {"servicesStopped": True, "portsClosed": False,
                                             "workersStopped": True, "temporaryRootRemoved": True})

    def test_missing_transcript_and_partial_items_do_not_count_as_silence(self):
        for history in (None, [], [{"type": "turn/completed"},
            {"type": "item/started", "data": {"item": {"type": "agentMessage"}}}]):
            counts = delivery_counts(None, "thr_fixture_parent", "fixture", history)
            self.assertTrue(all(n == "unavailable" for n in counts.values()))
        trace = [dict(action="start-receipt", thread="thr_fixture_parent", handoff="fixture",
                      previewDirective="private-payload")]
        counts = delivery_counts(trace, "thr_fixture_parent", "fixture")
        self.assertEqual(counts["receivedDirectives"], 1)
        self.assertEqual(counts["assistantDirectives"], "unavailable")
        self.assertNotIn("private-payload", json.dumps(counts))

    def test_success_summary_allowlists_counts_independently_of_rendering(self):
        trial = dict(status="passed", scenario="scripted-greeting", cleanup={"portsClosed": True},
                     verifyTiming=dict(firstFindingMs="absent", cleanAcceptanceMs=83, commandOverlapMs=True,
                                       commands=[dict(verify=1, elapsedMs=9, exitCode=0, command="plain", text="private"),
                                                 dict(verify=2, elapsedMs="private", command="private")], raw="private"),
                     deliveryCounts=dict(receivedDirectives=1, assistantMessages=2, workerTurns=4,
                                         renderedPreviews=True, injectedReports=-1, other="private"))
        with patch("sys.stdout", new_callable=io.StringIO) as stdout, patch("bb_trial.execute", return_value=trial), \
                patch("sys.argv", ["bb_trial.py", "--report", "private-report.json"]):
            self.assertEqual(main(), 0)
        self.assertNotIn("private", stdout.getvalue())
        counts = json.loads(stdout.getvalue())["deliveryCounts"]
        self.assertEqual((counts["receivedDirectives"], counts["assistantMessages"], counts["workerTurns"]), (1, 2, 4))
        self.assertEqual((counts["renderedPreviews"], counts["injectedReports"]), ("unavailable", "unavailable"))
        self.assertEqual(json.loads(stdout.getvalue())["verifyTiming"], dict(
            firstFindingMs="absent", cleanAcceptanceMs=83, commandOverlapMs="unavailable",
            commands=[dict(verify=1, elapsedMs=9, exitCode=0, command="plain"),
                      dict(verify=2, elapsedMs="unavailable", exitCode="unavailable", command="unavailable")]))

    def test_rendered_idle_requires_the_browser_and_both_observations(self):
        from bb_rendered_decision import RenderedDecision
        trial = dict(status="passed", scenario="scripted-apply-revision", cleanup={})
        with patch("bb_scripted_revision.run_scripted_revision") as revision:
            with patch("sys.stdout", new_callable=io.StringIO), patch("bb_trial.execute", return_value=trial) as run, \
                    patch("sys.argv", ["bb_rendered_decision.py", "--decision", "idle", "--report", "fixture.json"]):
                self.assertEqual(main(rendered_idle=RenderedDecision), 0)
            self.assertIs(run.call_args.kwargs["instance_factory"], RenderedDecision)
            scenario = run.call_args.kwargs["scenario"]
            instance = Mock(spec=RenderedDecision)
            with self.assertRaisesRegex(AssertionError, "browserObserver"):
                scenario(object(), trial, 300)
            revision.assert_not_called()
            trial["decision"] = dict(pendingPreviews=1, renderedForms=1, renderedPreviews="unavailable")
            with self.assertRaisesRegex(AssertionError, "observedBothViews"):
                scenario(instance, trial, 300)
            trial["decision"]["renderedPreviews"] = 1
            scenario(instance, trial, 300)
            revision.assert_called_with(instance, trial, 300, variant="verify", decision="idle")

    def test_failed_release_retains_only_safe_decision_counts_and_timing(self):
        report = dict(status="failed", cleanup={}, verifyTiming=dict(cleanAcceptanceMs=83, raw="private"),
            decision=dict(receipts=1, humanResponses=0, scriptedResponses=1, approvals=True,
                          delivery="idle", interpretation="private", renderedPreviews="private"))
        summary = failure_summary(report)
        self.assertEqual(summary["decision"]["receipts"], 1)
        self.assertEqual(summary["decision"]["approvals"], "unavailable")
        self.assertEqual(summary["decision"]["delivery"], "idle")
        self.assertEqual(summary["verifyTiming"]["cleanAcceptanceMs"], 83)
        self.assertNotIn("private", json.dumps(summary))

    def test_rendered_continuation_checks_require_release_and_repair_observation(self):
        from bb_rendered_decision import RenderedDecision
        for mode in ([], ["--uncertain-apply"], ["--repair"], ["--revision", "combined"]):
            trial = dict(status="passed", scenario="scripted-greeting", cleanup={},
                         deliveryCounts=dict(renderedPreviews="unavailable"), revision=dict(repairPreviews="unavailable"))
            with (self.subTest(mode=mode), patch("bb_trial.run_scripted"),
                  patch("bb_scripted_revision.run_scripted_revision"), patch("sys.stdout", new_callable=io.StringIO),
                  patch("bb_trial.execute", return_value=trial) as run,
                  patch("sys.argv", ["bb_rendered_decision.py", "--report", "fixture.json", *mode])):
                self.assertEqual(main(rendered_idle=RenderedDecision), 0)
                scenario = run.call_args.kwargs["scenario"]
                instance = Mock(spec=RenderedDecision)
                with self.assertRaisesRegex(AssertionError, "observedHeld" if "--uncertain-apply" in mode else "observedRelease"):
                    scenario(instance, trial, 300)
                trial["deliveryCounts"]["renderedPreviews"] = 1
                if "--revision" in mode:
                    with self.assertRaisesRegex(AssertionError, "observedRepair"):
                        scenario(instance, trial, 300)
                    trial["revision"]["repairPreviews"] = 1
                scenario(instance, trial, 300)

    def test_secondary_failure_after_success_has_a_summary(self):
        def finish(instance, report, timeout):
            report["status"] = "passed"

        with tempfile.TemporaryDirectory() as temp:
            report = execute(REPO, Path(temp) / "report.json",
                             instance_factory=FixtureTeardownFailure, scenario=finish)
        summary = failure_summary(report)
        self.assertEqual(summary["status"], "failed")
        self.assertEqual(summary["scenario"], "scripted-greeting")
        self.assertEqual(summary["variant"], "default")
        self.assertEqual(summary["failureStage"], "teardown")
        self.assertEqual(summary["secondaryFailures"], ["service-teardown"])
        self.assertIs(summary["cleanup"]["temporaryRootRemoved"], True)

    def test_trial_command_scopes_the_failure_summary(self):
        for mode, name in (([], "scripted-greeting"), (["--repair"], "scripted-greeting"),
                           (["--brief-delivery"], "scripted-brief-delivery"),
                           (["--brief-guidance-control"], "unpaid-parent-guidance-transport"),
                           (["--same-call-validation"], "scripted-same-call-validation")):
            with self.subTest(mode=mode), patch("sys.stdout", new_callable=io.StringIO) as stdout, \
                    patch("sys.argv", ["bb_trial.py", "--report", "local-report.json", *mode]), \
                    patch("bb_trial.execute") as run:
                run.side_effect = lambda *args, **kwargs: {
                    "status": "failed", "scenario": kwargs["scenario_name"] or "scripted-greeting",
                    "variant": kwargs["variant"], "cleanup": {}}
                self.assertEqual(main(), 1)
                printed = json.loads(stdout.getvalue())
                if name:
                    self.assertEqual(printed["scenario"], name)
                    self.assertEqual(printed["variant"], "repair" if "--repair" in mode else "default")
                    self.assertNotIn("report", printed)
                else:
                    self.assertEqual(printed, {"status": "failed", "report": "local-report.json"})

    def test_scoped_delivery_failure_does_not_repeat_history_collection(self):
        with tempfile.TemporaryDirectory() as temp, patch("bb_trial.collect_scripted") as collect:
            report = execute(REPO, Path(temp) / "report.json",
                             instance_factory=FixtureTeardownFailure, scenario=fail_revision)
        collect.assert_not_called()
        self.assertEqual(report["failure"]["type"], "FixtureDeliveryFailure")

    def test_ci_trial_failure_after_teardown(self):
        with tempfile.TemporaryDirectory(prefix="private-report-sentinel-") as temp:
            root = Path(temp)
            (root / "sitecustomize.py").write_text(
                "import os\n"
                "try:\n"
                "    import bb_test_instance, bb_scripted_revision\n"
                "    from test_bb_trial import FixtureTeardownFailure, fail_revision\n"
                "    bb_test_instance.TrialBB = FixtureTeardownFailure\n"
                "    bb_scripted_revision.run_scripted_revision = fail_revision\n"
                "except BaseException:\n"
                "    os._exit(95)\n"
            )
            result = subprocess.run(["bash", ".github/verify.sh", "trial-revision-within"], cwd=REPO,
                env={**os.environ, "PYTHONPATH": os.pathsep.join((temp, str(REPO / "tests"))), "RUNNER_TEMP": temp},
                text=True, capture_output=True, timeout=30)
            self.assertEqual(result.returncode, 1, result.stdout + result.stderr)
            summary = json.loads(result.stdout.splitlines()[-1])
            report_path = root / "report.json"
            local = json.loads(report_path.read_text())
            for sentinel in (str(report_path), "private-report-sentinel", "private-count", "private-trace-sentinel",
                             "private-cleanup-sentinel", "secret-fixture-credential", "thr_fixture_private",
                             "fixture@example.invalid"):
                self.assertNotIn(sentinel, result.stdout + result.stderr)
                self.assertNotIn(sentinel, report_path.read_text())
        self.assertEqual(summary, failure_summary(local))
        self.assertEqual(summary["deliveryCounts"]["assistantDirectives"], 1)
        self.assertEqual(summary["deliveryCounts"]["renderedPreviews"], "unavailable")
        self.assertEqual(summary["scenario"], "scripted-apply-revision")
        self.assertEqual(summary["variant"], "within")
        self.assertEqual(summary["delivery"]["wait"], "apply-acceptance")
        self.assertEqual(summary["delivery"]["category"], "settlement")
        self.assertEqual(summary["secondaryFailures"], ["service-teardown", "fixture-trace"])
        self.assertEqual(summary["cleanup"], {"portsClosed": True, "servicesStopped": False, "temporaryRootRemoved": True})
        self.assertEqual(local["failure"], {"type": "FixtureDeliveryFailure", "stage": "execution",
                                           "lastMilestone": "waiting-for-apply", "operation": "bb openspec-loop status"})
        self.assertEqual(local["partialEvidence"]["fixtureEventCount"], "unavailable")

    def test_private_environment_filters_operator_provider_state(self):
        with tempfile.TemporaryDirectory() as temp, patch.dict(os.environ, {
            "OPENAI_API_KEY": "secret-fixture-value", "CODEX_HOME": "/operator/private",
            "EXAMPLE_API_KEY": "secret-unrelated-fixture",
            "BB_THREAD_ID": "thr_fixture_operator", "XDG_CONFIG_HOME": "/operator/config"}):
            instance = DisposableBB(Path(temp))
            self.assertEqual(instance.env["HOME"], str(Path(temp).resolve() / "home"))
            for key in ["OPENAI_API_KEY", "EXAMPLE_API_KEY", "CODEX_HOME", "BB_THREAD_ID", "XDG_CONFIG_HOME"]:
                self.assertNotIn(key, instance.env)
            self.assertNotIn("secret-fixture-value", json.dumps(instance.env))
            self.assertNotIn("secret-unrelated-fixture", json.dumps(instance.env))

    def test_missing_child_history_cannot_report_zero_interventions(self):
        class Instance:
            trial_parent = "thr_fixture_parent"
            omit_history = True
            def loop_attempts(self, *args):
                attempts = [{"workerId": f"thr_fixture_child_{n}", "runId": f"loop_fixture_run_{n}"} for n in range(3)]
                attempts.append({"workerId": "thr_fixture_child_3"})
                return attempts
            def thread_events(self, thread):
                if self.omit_history and thread == "thr_fixture_child_3":
                    return []
                return [{"type": "client/turn/requested", "data": {}},
                        {"type": "turn/started", "data": {}},
                        {"type": "turn/completed", "data": {}}]
        with tempfile.TemporaryDirectory() as temp:
            instance = Instance()
            instance.root = Path(temp)
            (instance.root / "submission.json").write_text('{"runId":"loop_fixture_run","handoff":"fixture-handoff"}')
            for omit_history in (True, False):
                with self.subTest(omit_history=omit_history):
                    instance.omit_history = omit_history
                    report = {}
                    collect_scripted(instance, report)
                    self.assertEqual(report["scripted"]["interventionCount"], "unknown")
                    self.assertEqual(report["scripted"]["parentWakeUps"], 0)
                    self.assertEqual(report["scripted"]["interventionEvidence"], "incomplete")


if __name__ == "__main__":
    unittest.main()
