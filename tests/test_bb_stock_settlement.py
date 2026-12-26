"""Replay stock settlement observations without starting BB services."""
from contextlib import redirect_stderr, redirect_stdout
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import shutil
import sqlite3
import subprocess
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch


SPEC = importlib.util.spec_from_file_location("stock_integration", Path(__file__).with_name("stock-integration.py"))
stock = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(stock)
PARENT = "thr_fixture_parent"
HANDOFF = "handoff-fixture"
INITIAL = ("Review", "Apply", "Verify", "Archive")
RESUMED = ("Revise", "Review", "Apply", "Verify", "Archive")
LEGACY = "Cannot scan for detached processes: EACCES: permission denied, readlink '/proc/765432/cwd'"
DENIAL = "Linux process coverage incomplete: pid=765432 operation=fd-link code=EPERM fd=33"
PRIVATE = "fixture-secret /fixture/private/path thr_fixture_private"


class Clock:
    now = 0

    def monotonic(self):
        return self.now

    def sleep(self, seconds):
        self.now += seconds


def report(run, phase, **fields):
    observed = dict(action="parent-report", thread=PARENT, handoff=HANDOFF, notification=run, workflowId=run,
                    attempt="attempt-" + run, phase=phase, stockStatus="succeeded", checkoutReleased=False,
                    injected=False)
    return {**observed, **fields}


def write_trace(root, rows, tail=""):
    (root / "events.jsonl").write_text("".join(json.dumps(row) + "\n" for row in rows) + tail)


def chain(phases, predecessor=None, prefix="run-"):
    histories, bindings = {}, []
    for index, phase in enumerate(phases):
        run = prefix + str(index)
        attempt = "attempt-" + run
        histories[run] = [dict(type="run", id=run, originThreadId=PARENT, resumedFromRunId=predecessor,
                               phase=phase, status="succeeded",
                               args=dict(handoff=HANDOFF, attempt=attempt, entry=phase.lower()))]
        if index:
            bindings.append(report(predecessor, phase, workflowId=run, attempt=attempt, stockStatus="running"))
        predecessor = run
    seed = dict(handoff=HANDOFF, workflowId=prefix + "0", attempt="attempt-" + prefix + "0")
    return seed, histories, bindings


class StockWaitTests(unittest.TestCase):
    def setUp(self):
        temp = self.enterContext(tempfile.TemporaryDirectory())
        self.root = Path(temp)
        self.clock = Clock()
        self.enterContext(patch.object(stock, "time", self.clock))

    def wait(self, case, phases, seed, history, **options):
        self.diagnostics = stock.StockDiagnostics(case)
        with self.diagnostics.capture():
            completed, _ = stock.wait_stock_phases(self.root, history, PARENT, seed, phases, self.diagnostics, **options)
            return completed

    def test_incident_replays_stop_at_verify_and_resumed_revise_before_polling(self):
        cases = [
            ("archive-dispatch", INITIAL, None, "run-2", "Verify", 2, LEGACY, "failed-archive-dispatch"),
            ("apply-drift", RESUMED, "answered-apply", "run-0", "Revise", 0, DENIAL, "confirmed-archive-release"),
        ]
        for case, phases, prior, run, phase, count, denial, expected in cases:
            with self.subTest(case=case):
                seed, proof, bindings = chain(phases, prior)
                write_trace(self.root, bindings[:count] + [report(run, phase, settlement=denial)], '{"partial":')
                history = Mock(side_effect=lambda run, timeout: proof[run])
                with self.assertRaises(stock.StockWaitFailure) as failure:
                    self.wait(case, phases, seed, history, predecessor=prior)
                self.assertEqual(self.clock.now, 0)
                self.assertEqual(failure.exception.category, "settlement")
                self.assertEqual([call.args[0] for call in history.call_args_list], list(proof)[:count + 1])
                self.assertEqual(self.diagnostics.failure["phase"], phase)
                self.assertEqual(self.diagnostics.failure["stockStatus"], "succeeded")
                self.assertIs(self.diagnostics.failure["checkoutReleased"], False)
                self.assertEqual(self.diagnostics.failure["expected"], expected)
                self.assertEqual(self.diagnostics.failure["trace"], "unavailable")

    def test_proven_successor_supersedes_blocker_in_either_record_order(self):
        seed, proof, bindings = chain(INITIAL)
        blocker = report("run-2", "Verify", settlement=LEGACY)
        failed = report("run-3", "Archive", stockStatus="failed", failedDispatch=True)
        for tail in ([blocker, bindings[-1], failed], [bindings[-1], failed, blocker]):
            write_trace(self.root, bindings[:-1] + tail)
            self.assertEqual(self.wait("archive-dispatch", INITIAL, seed, lambda run, timeout: proof[run]), failed)
        self.assertEqual(self.clock.now, 0)

    def test_failed_dispatch_requires_zero_calls(self):
        seed, proof, bindings = chain(INITIAL)
        failed = report("run-3", "Archive", stockStatus="failed", failedDispatch=True)
        write_trace(self.root, bindings + [{**failed, "failedDispatch": False}])
        history = lambda run, timeout: proof[run]
        with self.assertRaises(TimeoutError):
            self.wait("archive-dispatch", INITIAL, seed, history, timeout=.4)
        write_trace(self.root, bindings + [failed])
        self.assertEqual(self.wait("archive-dispatch", INITIAL, seed, history), failed)
        archive = dict(proof["run-3"][0], status="failed", error="unavailable-fixture-model is not available")
        self.assertEqual(stock.failed_archive_dispatch([archive]), archive)
        with self.assertRaises(AssertionError):
            stock.failed_archive_dispatch([archive, {"type": "call"}])

    def test_final_histories_must_match_the_proven_bindings(self):
        cases = [
            ("archive-dispatch", INITIAL, None, "run-3", dict(stockStatus="failed", failedDispatch=True)),
            ("apply-drift", RESUMED, "answered-apply", "run-2",
             dict(disposition="confirmed-archive", checkoutReleased=True)),
        ]
        for case, phases, prior, changed_run, fields in cases:
            with self.subTest(case=case):
                seed, proof, bindings = chain(phases, prior)
                archive = report(f"run-{len(phases) - 1}", "Archive", **fields)
                write_trace(self.root, [*bindings, {"action": "native-invocation"}, archive])
                original = proof[changed_run][0]
                changed = dict(original, resumedFromRunId="unrelated-run")
                changed_history = iter(([original], [changed]))

                def history(run, timeout):
                    return next(changed_history) if run == changed_run else proof[run]

                with self.assertRaisesRegex(stock.StockWaitFailure, "^lineage$"):
                    self.wait(case, phases, seed, history, predecessor=prior)

    def test_clearance_after_fixture_error_cannot_update_diagnostics(self):
        seed, proof, bindings = chain(INITIAL)
        gate = dict(action="waiting", kind="gate-error", runId="run-2", stage="Verify")
        cleared = dict(action="cleared", runId="run-2", stage="Verify")
        write_trace(self.root, [*bindings[:-1], gate, {"action": "error"}, cleared])
        with self.assertRaisesRegex(stock.StockWaitFailure, "^fixture$"):
            self.wait("archive-dispatch", INITIAL, seed, lambda run, timeout: proof[run])
        self.assertEqual(self.diagnostics.failure["clearance"], "gate-error")

    def test_oversized_trace_cannot_hide_a_conflicting_archive_binding(self):
        padding = {"padding": "x" * (1024 * 1024)}
        cases = [
            ("archive-dispatch", INITIAL, None, dict(stockStatus="failed", failedDispatch=True)),
            ("apply-drift", RESUMED, "answered-apply", dict(disposition="confirmed-archive", checkoutReleased=True)),
        ]
        for case, phases, prior, fields in cases:
            with self.subTest(case=case):
                seed, proof, bindings = chain(phases, prior)
                archive = report(f"run-{len(phases) - 1}", "Archive", **fields)
                if case == "archive-dispatch":
                    proof[archive["workflowId"]][0].update(status="failed",
                                                          error="unavailable-fixture-model is not available")
                conflict = dict(bindings[-1], workflowId="other-archive", attempt="other-attempt")
                write_trace(self.root, [*bindings, {"action": "native-invocation"}, archive, padding, conflict])
                with self.assertRaisesRegex(stock.StockWaitFailure, "^trace-oversize$"):
                    self.wait(case, phases, seed, lambda run, timeout: proof[run], predecessor=prior, timeout=.4)
                self.assertEqual(self.clock.now, 0)
                self.assertEqual(self.diagnostics.failure["phase"], "Archive")
                self.assertEqual(self.diagnostics.failure["trace"], "unavailable")

        seed, proof, bindings = chain(INITIAL)
        blocker = report("run-2", "Verify", settlement=LEGACY)
        write_trace(self.root, [*bindings[:-1], blocker, padding])
        with self.assertRaisesRegex(stock.StockWaitFailure, "^settlement$"):
            self.wait("archive-dispatch", INITIAL, seed, lambda run, timeout: proof[run])
        self.assertEqual(self.diagnostics.failure["successor"], "unavailable")

    def test_partial_append_must_finish_before_archive_success(self):
        seed, proof, bindings = chain(INITIAL)
        failed = report("run-3", "Archive", stockStatus="failed", failedDispatch=True)
        write_trace(self.root, [*bindings, failed], '{"action":"fixture-event"}')

        def finish(seconds):
            self.clock.now += seconds
            with (self.root / "events.jsonl").open("a") as trace:
                trace.write("\n")

        self.clock.sleep = Mock(side_effect=finish)
        self.assertEqual(self.wait("archive-dispatch", INITIAL, seed, lambda run, timeout: proof[run], timeout=.4),
                         failed)
        self.clock.sleep.assert_called_once_with(.3)

    def test_unreadable_final_trace_preserves_progress(self):
        seed, proof, bindings = chain(INITIAL)
        trace = self.root / "events.jsonl"
        write_trace(self.root, [*bindings[:-1], report("run-2", "Verify"),
                                dict(action="cleared", runId="run-2", stage="Verify")])

        def lose_trace(seconds):
            self.clock.now += seconds
            trace.unlink(missing_ok=True)

        self.clock.sleep = lose_trace
        with self.assertRaises(TimeoutError):
            self.wait("archive-dispatch", INITIAL, seed, lambda run, timeout: proof[run], timeout=.4)
        for field, value in dict(phase="Verify", stockStatus="succeeded", checkoutReleased=False,
                                 clearance="cleared", trace="unavailable").items():
            self.assertEqual(self.diagnostics.failure[field], value, field)

    def test_stock_fork_and_wrong_loop_binding_cannot_hide_a_blocker(self):
        seed, proof, bindings = chain(INITIAL)
        failed = report("run-3", "Archive", stockStatus="failed", failedDispatch=True)
        blocker = report("run-2", "Verify", settlement=LEGACY)
        bad_bindings = [
            {},
            {**bindings[-1], "thread": "thr_fixture_other"},
            {**bindings[-1], "handoff": "different-handoff"},
            {**bindings[-1], "notification": "run-1"},
            {**bindings[-1], "attempt": "attempt-run-2"},
            {**bindings[-1], "injected": True},
        ]
        for bad in bad_bindings:
            write_trace(self.root, bindings[:-1] + [bad, failed, blocker])
            history = Mock(side_effect=lambda run, timeout: proof[run])
            with self.assertRaisesRegex(stock.StockWaitFailure, "^settlement$"):
                self.wait("archive-dispatch", INITIAL, seed, history)
            self.assertEqual([call.args[0] for call in history.call_args_list], list(proof)[:-1])

        for field in ("resumedFromRunId", "originThreadId", "attempt", "handoff"):
            altered = {**proof["run-3"][0], "args": proof["run-3"][0]["args"].copy()}
            (altered["args"] if field in ("attempt", "handoff") else altered)[field] = "unrelated-fixture"
            write_trace(self.root, bindings + [failed, blocker])
            with self.assertRaisesRegex(stock.StockWaitFailure, "^settlement$"):
                self.wait("archive-dispatch", INITIAL, seed,
                          lambda run, timeout: [altered] if run == "run-3" else proof[run])

    def test_resume_anchor_and_reports_use_the_exact_attempt(self):
        seed, proof, bindings = chain(RESUMED, "answered-apply", prefix="resume-")
        prior_blocker = report("answered-apply", "Apply", settlement=LEGACY)
        false_blocker = report("resume-0", "Revise", attempt="attempt-answered-apply", settlement=LEGACY)
        final = report("resume-4", "Archive", disposition="confirmed-archive", checkoutReleased=True)
        write_trace(self.root, [prior_blocker, false_blocker, *bindings, {"action": "native-invocation"}, final])
        history = Mock(side_effect=lambda run, timeout: proof[run])
        expected = self.wait("apply-drift", RESUMED, seed, history, predecessor="answered-apply",
                             earlier_attempts=["attempt-answered-apply"])
        self.assertEqual(expected, final)
        with self.assertRaisesRegex(stock.StockWaitFailure, "^lineage$"):
            self.wait("apply-drift", RESUMED, seed, history, predecessor="unrelated-apply")
        with self.assertRaisesRegex(stock.StockWaitFailure, "^lineage$"):
            self.wait("apply-drift", RESUMED, seed, history, predecessor="answered-apply",
                      earlier_attempts=[seed["attempt"]])

    def test_settling_after_transient_gate_error_waits_for_same_run_release(self):
        seed, proof, bindings = chain(RESUMED, "answered-apply")
        held = report("run-4", "Archive", disposition="confirmed-archive", settling={"run": "run-4"})
        final = {**held, "settling": None, "checkoutReleased": True}
        native = dict(action="native-invocation")
        gate = dict(action="waiting", kind="gate-error", runId="run-4", stage="Archive", reason=DENIAL)
        cleared = dict(action="cleared", runId="run-4", stage="Archive")
        rows = [*bindings, gate, cleared, native, held]
        write_trace(self.root, rows)

        def finish(seconds):
            self.assertEqual(seconds, .3)
            self.clock.now += seconds
            write_trace(self.root, rows + [{**final, "attempt": "different-attempt"}, final])

        self.clock.sleep = Mock(side_effect=finish)
        history = Mock(side_effect=lambda run, timeout: proof[run])
        self.assertEqual(self.wait("apply-drift", RESUMED, seed, history, predecessor="answered-apply"), final)
        self.clock.sleep.assert_called_once()
        self.assertEqual(history.call_count, 2 * len(RESUMED))
        write_trace(self.root, rows + [native, final])
        with self.assertRaises(AssertionError):
            self.wait("apply-drift", RESUMED, seed, history, predecessor="answered-apply")

    def test_wait_budget_caps_sleep_and_history_and_keeps_optionally_unverified_blocker(self):
        seed, proof, bindings = chain(INITIAL)
        write_trace(self.root, [])
        sleeps = []
        sleep = self.clock.sleep
        self.clock.sleep = lambda seconds: (sleeps.append(seconds), sleep(seconds))
        history = Mock(side_effect=lambda run, timeout: proof[run])
        with self.assertRaises(TimeoutError):
            self.wait("archive-dispatch", INITIAL, seed, history, timeout=.4)
        self.assertEqual(self.clock.now, .4)
        self.assertEqual(sleeps, [.3, .4 - .3])
        history.assert_called_once_with("run-0", timeout=.4)

        write_trace(self.root, bindings + [report("run-2", "Verify", settlement=LEGACY)])

        def expire_optional(run, timeout):
            if run == "run-3":
                self.assertAlmostEqual(timeout, .25)
                self.clock.now += timeout
                raise subprocess.TimeoutExpired("private-history", timeout)
            return proof[run]

        with self.assertRaisesRegex(stock.StockWaitFailure, "^settlement$"):
            self.wait("archive-dispatch", INITIAL, seed, expire_optional, timeout=.25)
        self.assertEqual(self.diagnostics.failure["successor"], "unavailable")


def fixture_db(root, record):
    path = root / "instance/plugins/openspec-loop/data.db"
    path.parent.mkdir(parents=True)
    with sqlite3.connect(path) as db:
        db.execute("CREATE TABLE workflow_handoffs(id TEXT, body TEXT)")
        db.execute("CREATE TABLE workflow_archive_holds(host TEXT, root TEXT, handoff TEXT, intent TEXT)")
        db.execute("INSERT INTO workflow_handoffs VALUES (?, ?)", (HANDOFF, json.dumps(record)))
    return path


class Fixture:
    def __init__(self, root, bb, history):
        self.checkout = root / "project"
        self.checkout.mkdir()
        self.url, self.env, self.cleanup = "http://example.com", {}, {}
        self.base, self.project_id = {}, "fixture-project"
        self.machine = {"id": "fixture-host"}
        self.bb, self.history = bb, history

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


class StockCloseTests(unittest.TestCase):
    def test_saved_escalation_before_move_and_idempotence_only_after_success(self):
        for failure in (None, "native-archive", "close"):
            with self.subTest(failure=failure), tempfile.TemporaryDirectory() as temp:
                root = Path(temp)
                record = dict(id=HANDOFF, hostId="fixture-host", workflowId="archive", assessed=True,
                              args=dict(attempt="attempt-archive"),
                              latest=dict(phase="Archive", attempt="attempt-archive", child="thr_fixture_archive",
                                          call="call-fixture", result=dict(destination="escalate"), at=10))
                if failure:
                    record["latest"]["acceptanceId"] = "acceptance-fixture"
                acceptance = {key: value for key, value in record["latest"].items() if key != "at"}
                acceptance.update(run="archive", meaning="fixture")
                record["acceptances"] = [
                    {**acceptance, "superseded": True},
                    {**acceptance, "run": "earlier-archive"},
                    {**acceptance, "acceptanceId": "earlier-acceptance"},
                    {**acceptance, "attempt": "earlier-attempt"},
                    {**acceptance, "call": "another-call"},
                    {**acceptance, "child": "thr_fixture_other"},
                ]
                db_path = fixture_db(root, record)

                def save(**fields):
                    with sqlite3.connect(db_path) as db:
                        db.execute("UPDATE workflow_handoffs SET body=?", (json.dumps({**record, **fields}),))

                (root / "submission.json").write_text(json.dumps(dict(handoff=HANDOFF, workflowId="review", submit=False)))
                if failure != "close":
                    write_trace(root, [report("archive", "Archive")])
                operations = []
                clock = Clock()
                closed = dict(phase="Archive", runPhase="Archive", disposition="owner-closed",
                              checkoutReleased=True, stockStatus="succeeded", ownerClosure={"phase": "Archive"})

                def wait(seconds):
                    self.assertEqual(operations, [])
                    operations.append("escalation-saved")
                    clock.sleep(seconds)
                    record["acceptances"].append(acceptance)
                    save()

                def command(argv, **kwargs):
                    operations.append("move-fixture")
                    self.assertTrue(stock.saved_archive_escalation(stock.fixture_record(root, HANDOFF)))
                    self.assertEqual(argv[:3], ["openspec", "archive", "show-greeting"])
                    if failure == "native-archive":
                        raise subprocess.CalledProcessError(1, argv, PRIVATE, PRIVATE)
                    # The parent can report completion after the saved escalation.
                    write_trace(root, [report("archive", "Archive")])
                    shutil.rmtree(instance.checkout / "openspec/changes/show-greeting")

                def explicit_close(env, cwd, *argv):
                    self.assertEqual(argv, ("openspec-loop", "close", "review"))
                    operations.append("explicit-close")
                    if failure == "close":
                        return subprocess.CompletedProcess(argv, 1, PRIVATE, DENIAL)
                    save(closed=True, closedAt=int(clock.now * 1000), ownerClosure=closed["ownerClosure"])
                    return subprocess.CompletedProcess(argv, 0, json.dumps(closed), "")

                def bb(*argv, **kwargs):
                    if argv[0] == "thread":
                        return {"id": PARENT}
                    if argv[0] == "workflows":
                        return [{"id": "review"}]
                    if argv[:2] == ("openspec-loop", "start"):
                        operations.append("start-next")
                        return dict(workflowId="new", handoff="next-handoff")
                    if argv[0] == "openspec-loop":
                        operations.append((argv[1], argv[2]))
                        return closed

                history = Mock(return_value=[dict(args={}, sourceHash=hashlib.sha256(b"").hexdigest())])
                instance = Fixture(root, bb, history)
                with (patch.object(stock, "DisposableBB", return_value=instance),
                      patch.object(stock, "fixture_package", return_value=root),
                      patch.object(stock, "APP", stock.REPO),
                      patch.object(stock, "raw_bb", side_effect=explicit_close),
                      patch.object(stock, "time", SimpleNamespace(monotonic=clock.monotonic, sleep=wait, time=lambda: clock.now)),
                      patch.object(stock.subprocess, "check_output", return_value=""),
                      patch.object(stock.subprocess, "run", side_effect=command),
                      redirect_stdout(io.StringIO())):
                    diagnostics = stock.StockDiagnostics("close-archive")
                    if failure is None:
                        stock.run(root, "close-archive", diagnostics)
                    else:
                        error_type = subprocess.CalledProcessError if failure == "native-archive" else stock.StockWaitFailure
                        with self.assertRaises(error_type):
                            stock.run(root, "close-archive", diagnostics)
                        self.assertEqual(diagnostics.failure["wait"], failure)
                        self.assertEqual(diagnostics.failure["category"], "command")
                        self.assertEqual(diagnostics.failure["phase"], "Archive")
                        self.assertEqual(diagnostics.failure["stockStatus"], "succeeded")
                        self.assertIs(diagnostics.failure["checkoutReleased"], False)
                        self.assertEqual(diagnostics.failure["priorProgress"], "archive-escalation")
                if failure == "native-archive":
                    self.assertEqual(operations, ["escalation-saved", "move-fixture"])
                    continue
                self.assertEqual(operations[:3], ["escalation-saved", "move-fixture", "explicit-close"])
                if failure:
                    self.assertEqual(len(operations), 3)
                    self.assertFalse(stock.fixture_record(root, HANDOFF).get("closed"))
                else:
                    self.assertEqual(operations[3:], ["start-next", ("status", "review"), ("status", HANDOFF),
                                                     ("close", "review"), ("close", HANDOFF),
                                                     ("resume", "review"), ("resume", HANDOFF)])


def cli_replay(case, diagnostic, *, interrupt=False):
    def run(root, selected, evidence):
        if interrupt:
            raise SystemExit(143)
        if selected == "close-archive":
            evidence.observe("Archive", report("archive", "Archive"))
            cmd = Mock(return_value=subprocess.CompletedProcess([], 1, PRIVATE, diagnostic))
            with evidence.capture():
                stock.close_stock_archive(cmd, "review", evidence)
        seed, proof, bindings = chain(INITIAL)
        blocker = report("run-2", "Verify", settlement=diagnostic)
        write_trace(root, bindings + [blocker], '{"partial":' + PRIVATE)
        # Exercise the actual Workflows history subprocess. A failed child emits on both streams.
        cli = root / "history.mjs"
        cli.write_text(f"process.stdout.write({json.dumps(PRIVATE)});"
                       f"process.stderr.write({json.dumps(PRIVATE)}); process.exitCode = 1;")
        instance = SimpleNamespace(checkout=root, env={}, base={})

        def history(run, timeout):
            if run == "run-3":
                with patch("bb_test_instance.CLI", cli):
                    return stock.DisposableBB.history(instance, run, timeout=timeout)
            return proof[run]

        try:
            with evidence.capture():
                stock.wait_stock_phases(root, history, PARENT, seed, INITIAL, evidence)
        finally:
            write_trace(root, bindings + [report("run-3", "Archive", stockStatus="failed", failedDispatch=True)])
            evidence.cleanup.update(servicesStopped=True, portsClosed=False, errors=[PRIVATE])
            raise OSError(PRIVATE)

    with patch.object(stock, "run", run):
        return stock.main(["--case", case])


class StockOutputTests(unittest.TestCase):
    def test_apply_drift_failure_identifies_the_operation_and_verified_progress(self):
        for failure, category in (("submission", "timeout"), ("initial-apply", "timeout"), ("running-apply", "timeout"),
                                  ("held-status", "settlement"), ("answer", "command"), ("resume", "command")):
            with self.subTest(failure=failure):
                seed, proof, bindings = chain(("Review", "Apply"))
                for rows in proof.values():
                    phase = rows[0]["phase"]
                    rows.append(dict(type="call", id=phase, phase=phase, source="live", status="succeeded"))
                decision = dict(id="decision-fixture", planRevision=True, evidence=PRIVATE)
                applied = report("run-1", "Apply", decision=decision)
                status = {**applied, "stopReason": dict(kind="revision", evidence=PRIVATE)}
                if failure == "held-status":
                    status["settlement"] = LEGACY
                record = dict(id=HANDOFF, workflowId="run-1", args=dict(attempt=applied["attempt"]),
                              latest=dict(call="Apply", result=dict(destination="next"), stop=True))
                operations = []

                def bb(*args, **kwargs):
                    if args[0] == "thread":
                        return {"id": PARENT}
                    if args[0] == "workflows":
                        return [{"id": seed["workflowId"]}]
                    if args[:2] == ("openspec-loop", "status"):
                        return status
                    if args[0] == "openspec-loop":
                        operations.append(args[1])
                        if args[1] == failure:
                            raise RuntimeError(PRIVATE)

                def instance(root, **kwargs):
                    if failure != "submission":
                        (root / "submission.json").write_text(json.dumps({**seed, "submit": False}))
                    if failure == "initial-apply":
                        write_trace(root, [report("run-0", "Review"),
                                           report("run-0", "Review", injected=True, checkoutReleased=True)])
                    if failure == "running-apply":
                        proof["run-1"][0]["status"] = "running"
                        write_trace(root, bindings)
                    if failure in ("held-status", "answer", "resume"):
                        write_trace(root, [*bindings, applied])
                        fixture_db(root, dict(record, hostId="fixture-host"))
                    proof[seed["workflowId"]][0]["sourceHash"] = hashlib.sha256(b"").hexdigest()
                    return Fixture(root, bb, lambda run, *args, **kwargs: proof[run])

                out, err = io.StringIO(), io.StringIO()
                with (patch.object(stock, "stop_on_signals"),
                      patch.object(stock, "DisposableBB", side_effect=instance),
                      patch.object(stock, "fixture_package", return_value=stock.REPO),
                      patch.object(stock, "APP", stock.REPO),
                      patch.object(stock.subprocess, "check_output", return_value=""),
                      patch.object(stock, "fixture_dispatches", return_value=[{}, {}]),
                      patch.object(stock, "plugin_route", return_value=dict(exitCode=1, stdout=decision["id"])),
                      patch("bb_test_instance.time", Clock()), patch.object(stock, "time", Clock()),
                      redirect_stdout(out), redirect_stderr(err)):
                    self.assertEqual(stock.main(["--case", "apply-drift"]), 1)
                self.assertEqual(out.getvalue(), "")
                for sentinel in PRIVATE.split():
                    self.assertNotIn(sentinel, err.getvalue())
                summary = json.loads(err.getvalue())
                self.assertEqual(summary["wait"], "initial-apply" if failure == "running-apply" else failure)
                self.assertEqual(summary["category"], category)
                if failure == "held-status":
                    self.assertEqual(summary["source"], "status")
                    self.assertEqual(summary["processCoverage"], dict(operation="cwd", code="EACCES"))
                if failure != "submission":
                    self.assertEqual(summary["phase"], "Review" if failure == "initial-apply" else "Apply")
                    self.assertEqual(summary["stockStatus"], "running" if failure == "running-apply" else "succeeded")
                    self.assertIs(summary["checkoutReleased"], False)
                else:
                    self.assertEqual(summary["phase"], "unavailable")
                self.assertEqual(operations, {"answer": ["answer"], "resume": ["answer", "resume"]}.get(failure, []))

    def invoke_cli(self, command, env=None):
        result = subprocess.run([sys.executable, "-c", "from test_bb_stock_settlement import *\n" + command],
                                cwd=Path(__file__).parent, env=env, capture_output=True, text=True, timeout=10)
        for sentinel in ("fixture-secret", "/fixture/private/path", "thr_fixture_private", "765432", "fd=33"):
            self.assertNotIn(sentinel, result.stdout + result.stderr)
        return result

    def test_cli_freezes_blocker_when_optional_history_and_cleanup_fail(self):
        result = self.invoke_cli('raise SystemExit(cli_replay("archive-dispatch", DENIAL + " " + PRIVATE))')
        self.assertEqual(result.returncode, 1)
        self.assertEqual(result.stdout, "")
        summary = json.loads(result.stderr)
        self.assertEqual(summary["category"], "settlement")
        self.assertEqual(summary["phase"], "Verify")
        self.assertEqual(summary["successor"], "unavailable")
        self.assertEqual(summary["processCoverage"], dict(operation="fd-link", code="EPERM"))
        self.assertTrue(summary["cleanupFailed"])
        self.assertEqual(summary["cleanup"], dict(servicesStopped=True, portsClosed=False, temporaryRootRemoved=True))

    def test_close_command_failure_reports_allowlisted_context_only(self):
        for diagnostic, expected in [(LEGACY, dict(operation="cwd", code="EACCES")),
                                     (DENIAL, dict(operation="fd-link", code="EPERM")),
                                     ("Linux process coverage incomplete: pid=765432 operation=fd-table code=unknown",
                                      dict(operation="fd-table", code="unknown")),
                                     ("Linux process coverage incomplete: pid=765432 operation=fd-list code=PRIVATE",
                                      dict(operation="fd-list", code="unknown")),
                                     ("arbitrary command error", "unavailable")]:
            with self.subTest(expected=expected):
                result = self.invoke_cli(f'raise SystemExit(cli_replay("close-archive", {diagnostic!r} + " " + PRIVATE))')
                self.assertEqual(result.returncode, 1)
                self.assertEqual(result.stdout, "")
                summary = json.loads(result.stderr)
                self.assertEqual(summary["category"], "command")
                self.assertEqual(summary["phase"], "Archive")
                self.assertEqual(summary["stockStatus"], "succeeded")
                self.assertIs(summary["checkoutReleased"], False)
                self.assertEqual(summary["wait"], "close")
                self.assertEqual(summary["processCoverage"], expected)

    def test_signal_exit_still_unwinds_without_failure_summary(self):
        result = self.invoke_cli('raise SystemExit(cli_replay("close-archive", DENIAL, interrupt=True))')
        self.assertEqual(result.returncode, 143)
        self.assertEqual(result.stdout + result.stderr, "")

    def test_setup_command_failure_keeps_git_output_private(self):
        with tempfile.TemporaryDirectory() as temp:
            git = Path(temp) / "git"
            git.write_text("#!/bin/sh\necho 'fixture-secret'\necho '/fixture/private/path' >&2\nexit 1\n")
            git.chmod(0o700)
            env = {**os.environ, "PATH": temp + os.pathsep + os.environ["PATH"]}
            result = self.invoke_cli('raise SystemExit(stock.main(["--case", "close-archive"]))', env)
        self.assertEqual(result.returncode, 1)
        self.assertEqual(result.stdout, "")
        summary = json.loads(result.stderr)
        self.assertEqual(summary["wait"], "setup")
        self.assertEqual(summary["category"], "command")
        self.assertTrue(summary["cleanup"]["temporaryRootRemoved"])
