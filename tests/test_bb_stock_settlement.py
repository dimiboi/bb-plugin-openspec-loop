"""Regression checks for the packaged matrix driver."""
import contextlib
import importlib.util
import io
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import ANY, Mock, patch

SPEC = importlib.util.spec_from_file_location("packaged_integration", Path(__file__).with_name("stock-integration.py"))
MATRIX = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MATRIX)


class MatrixSettlementTests(unittest.TestCase):
    def delivery(self, *receipts):
        delivery = object.__new__(MATRIX.Delivery)
        delivery.progress = {}
        delivery.cli = Mock(side_effect=receipts)
        delivery.retained = Mock()
        return delivery

    def test_exact_hard_blocker_ends_archive_wait_at_verify(self):
        for phase in ("Verify", "Revise"):
            with self.subTest(phase=phase):
                current = self.receipt("loop_fixture", phase)
                blocker = {**current, "settlement": "unsettled predecessor", "checkoutReleased": False}
                delivery = self.delivery(blocker)
                with self.assertRaises(AssertionError):
                    delivery.advance(current, "Archive" if phase == "Verify" else "Review")
                self.assertEqual(delivery.cli.call_count, 1)
                self.assertEqual(delivery.cli.call_args.args, ("advance", current["runId"]))
                delivery.retained.assert_not_called()
                self.assertEqual(delivery.progress, {
                    "operation": "advance", "phase": phase, "hardSettlement": True, "checkoutReleased": False,
                })

    def test_transient_reporting_turn_rechecks_same_run_in_one_budget(self):
        since = 1000000
        current = self.receipt("loop_fixture", "Verify", completion={"kind": "completed", "at": since})
        settling = {**current, "settling": {"run": current["runId"], "since": since}}
        archive = self.receipt("loop_fixture_archive", "Archive", current["runId"])
        delivery = self.delivery(settling, archive)
        with patch.object(MATRIX.time, "sleep"), patch.object(MATRIX.time, "time", lambda: 1000):
            self.assertEqual(delivery.advance(current, "Archive"), archive)
        self.assertEqual([call.args for call in delivery.cli.call_args_list], [("advance", current["runId"])] * 2)
        delivery.retained.assert_called_once_with(archive, "Archive", current["runId"], deadline=ANY)

    def test_a_response_for_another_attempt_needs_exact_retained_ancestry(self):
        current = self.receipt("loop_fixture", "Revise")
        foreign = self.receipt("loop_fixture_foreign", "Review", "loop_other")
        delivery = self.delivery(foreign)
        delivery.retained.side_effect = AssertionError("different predecessor")
        with self.assertRaisesRegex(AssertionError, "different predecessor"):
            delivery.advance(current, "Review")
        self.assertEqual(delivery.cli.call_count, 1)
        self.assertEqual(delivery.cli.call_args.args, ("advance", current["runId"]))

    @staticmethod
    def receipt(run, phase, predecessor=None, *, completion=None, **fields):
        execution = {"runId": run, "handoffId": "fixture-handoff", "ownerThreadId": "thr_fixture_owner",
                     "attempt": run + "-attempt", "callId": run + "-call", "workerId": run + "-worker",
                     "phase": phase, "predecessor": predecessor}
        if completion:
            execution["completion"] = completion
        return {"runId": run, "handoff": "fixture-handoff", "attempt": execution["attempt"],
                "phase": phase, "execution": execution, "checkoutReleased": False, **fields}

    def test_advance_discards_a_successor_returned_after_the_deadline(self):
        current = self.receipt("loop_verify", "Verify")
        successor = self.receipt("loop_archive", "Archive", current["runId"])
        delivery = self.delivery()
        now = [100.0]
        def slow_cli(*args, **kwargs):
            now[0] += 60
            return successor
        delivery.cli.side_effect = slow_cli
        with patch.object(MATRIX.time, "monotonic", lambda: now[0]), self.assertRaises(MATRIX.WaitTimeout):
            delivery.advance(current, "Archive")
        delivery.retained.assert_not_called()
        self.assertEqual(delivery.cli.call_args.kwargs["timeout"], 35)

    def test_advance_stops_after_cli_timeout(self):
        current = self.receipt("loop_verify", "Verify")
        delivery = self.delivery()
        delivery.cli.side_effect = subprocess.TimeoutExpired("advance", 35)
        with self.assertRaises(MATRIX.WaitTimeout):
            delivery.advance(current, "Archive")
        self.assertEqual(delivery.cli.call_count, 1)
        delivery.retained.assert_not_called()

    def test_advance_does_not_attribute_a_blocker_to_a_conflicting_attempt(self):
        current = self.receipt("loop_verify", "Verify")
        blocker = {**current, "settlement": "unsettled predecessor",
                   "execution": {**current["execution"], "callId": "conflicting-call"}}
        delivery = self.delivery(blocker)
        with self.assertRaises(AssertionError):
            delivery.advance(current, "Archive")
        self.assertEqual(delivery.cli.call_count, 1)
        self.assertNotIn("hardSettlement", delivery.progress)

    def test_archive_wait_accepts_later_release_within_the_original_budget(self):
        since = 1000000
        archive = self.receipt("loop_archive", "Archive", "loop_verify",
                               completion={"kind": "completed", "at": since})
        settling = {**archive, "disposition": "confirmed-archive", "settling": {"run": archive["runId"], "since": since}}
        released = {**archive, "disposition": "confirmed-archive", "checkoutReleased": True}
        delivery = self.delivery(settling, released)
        delivery.finish = Mock(return_value=archive)
        delivery.notice = Mock()
        delivery.trace = Mock(return_value=([], True))
        now = [100.0]
        def finish(*args, **kwargs):
            now[0] += 30
            return archive
        delivery.finish.side_effect = finish
        def sleep(seconds):
            now[0] += seconds
        with patch.object(MATRIX.time, "monotonic", lambda: now[0]), patch.object(MATRIX.time, "time", lambda: 1000), \
                patch.object(MATRIX.time, "sleep", side_effect=sleep):
            result = MATRIX.archive_done(delivery, archive)
        self.assertEqual(result, released)
        self.assertEqual([call.args for call in delivery.cli.call_args_list], [("advance", archive["runId"])] * 2)
        first, second = [call.kwargs["timeout"] for call in delivery.cli.call_args_list]
        self.assertEqual(first, 50)
        self.assertAlmostEqual(second, 49.7)

    def test_archive_wait_refuses_a_late_release(self):
        archive = self.receipt("loop_archive", "Archive", "loop_verify")
        released = {**archive, "disposition": "confirmed-archive", "checkoutReleased": True}
        now = [100.0]
        def slow_cli(*args, **kwargs):
            now[0] += 81
            return released
        delivery = self.delivery()
        delivery.cli.side_effect = slow_cli
        delivery.finish = Mock(return_value=archive)
        delivery.notice = Mock()
        delivery.trace = Mock(return_value=([], True))
        with patch.object(MATRIX.time, "monotonic", lambda: now[0]), self.assertRaises(MATRIX.WaitTimeout):
            MATRIX.archive_done(delivery, archive)
        self.assertEqual(delivery.cli.call_count, 1)

    def test_archive_wait_never_rechecks_a_hard_blocker_or_conflicting_attempt(self):
        since = 1000000
        archive = self.receipt("loop_archive", "Archive", "loop_verify",
                               completion={"kind": "completed", "at": since})
        settling = {**archive, "disposition": "confirmed-archive", "settling": {"run": archive["runId"], "since": since}}
        for refused in ({**settling, "settlement": "unsettled predecessor"},
                        {**settling, "settling": {**settling["settling"], "run": "loop_other"}},
                        {**settling, "execution": {**archive["execution"], "handoffId": "foreign-handoff"}},
                        {**settling, "execution": {**archive["execution"], "attempt": "foreign-attempt"}}):
            with self.subTest(receipt=refused):
                delivery = self.delivery(refused)
                delivery.finish = Mock(return_value=archive)
                delivery.notice = Mock()
                delivery.trace = Mock(return_value=([], True))
                with self.assertRaises(AssertionError):
                    MATRIX.archive_done(delivery, archive)
                self.assertEqual(delivery.cli.call_count, 1)

    def test_advance_exhausts_the_same_budget_when_settling_persists(self):
        since = 1000000
        current = self.receipt("loop_verify", "Verify", completion={"kind": "completed", "at": since})
        settling = {**current, "settling": {"run": current["runId"], "since": since}}
        delivery = self.delivery(settling)
        now = [100.0]
        def fills_budget(*args, **kwargs):
            now[0] += 34.9
            return settling
        delivery.cli.side_effect = fills_budget
        with patch.object(MATRIX.time, "monotonic", lambda: now[0]), \
                patch.object(MATRIX.time, "time", lambda: 1000), \
                patch.object(MATRIX.time, "sleep", side_effect=lambda seconds: now.__setitem__(0, now[0] + seconds)), \
                self.assertRaises(MATRIX.WaitTimeout):
            delivery.advance(current, "Archive")
        self.assertEqual(delivery.cli.call_count, 1)

    def test_trace_accepts_complete_records_before_a_partial_tail(self):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp)
            (path / "events.jsonl").write_bytes(b'{"action":"waiting"}\n{"action"')
            delivery = self.delivery()
            delivery.root = path
            self.assertEqual(delivery.trace(), ([{"action": "waiting"}], False))

    def test_failure_retains_first_operation_and_cleanup_without_diagnostic_contents(self):
        log = io.StringIO()

        def run(root, case, control, progress, cleanup):
            progress.update(operation="close", priorProgress="archive-escalation", checkoutReleased=False)
            cleanup.update(portsClosed=True, servicesStopped=True, workersStopped=True)
            raise RuntimeError("EACCES reading /proc/123/cwd, omitted from public reports")

        with patch.object(MATRIX, "stop_on_signals"), patch.object(MATRIX, "run", run), \
                patch.dict(MATRIX.os.environ, {"LOOP_PACKAGED_DEBUG_DIR": ""}), contextlib.redirect_stdout(log):
            self.assertEqual(MATRIX.main(["--case", "close-archive"]), 1)
        summary = json.loads(log.getvalue())
        self.assertNotIn("/proc/123/cwd", log.getvalue())
        self.assertEqual(summary["operation"], "close")
        self.assertEqual(summary["expected"], "owner-closed")
        self.assertFalse(summary["checkoutReleased"])
        self.assertTrue(all(summary["cleanup"].values()))

    def failure(self, run, case="close-archive"):
        stdout, stderr = io.StringIO(), io.StringIO()
        with patch.object(MATRIX, "stop_on_signals"), patch.object(MATRIX, "run", run), \
                contextlib.redirect_stdout(stdout), contextlib.redirect_stderr(stderr):
            args = ["--case", case]
            if case == "archive-dispatch":
                args += ["--control", "rejected"]
            self.assertEqual(MATRIX.main(args), 1)
        self.assertEqual(stderr.getvalue(), "")
        self.assertNotIn("private-fixture-marker", stdout.getvalue())
        self.assertNotIn("/proc/123/cwd", stdout.getvalue())
        return json.loads(stdout.getvalue())

    def test_move_failure_retains_proved_archive_escalation(self):
        def run(root, case, control, progress, cleanup):
            current = self.receipt("loop_archive", "Archive")
            execution = current["execution"]
            acceptance = dict(run=current["runId"], attempt=current["attempt"], call=execution["callId"],
                              child=execution["workerId"], phase="Archive", result={"destination": "escalate"})
            execution["acceptance"] = acceptance
            execution["state"] = "completed"
            delivery = self.delivery()
            delivery.root, delivery.checkout, delivery.progress = root, root, progress
            delivery.handoff = current["handoff"]
            delivery.instance = Mock(env={})
            delivery.start = Mock()
            delivery.through = Mock(return_value=current)
            delivery.finish = Mock(return_value=current)
            delivery.notice = Mock()
            delivery.event = Mock()
            delivery.refuse = Mock()
            delivery.native = Mock(return_value=[])
            delivery.saved = Mock(return_value=({"acceptances": [acceptance], "latest": acceptance,
                                                 "executions": [{"attachment": {"workerId": "prior"}},
                                                                {"id": current["runId"]}]}, []))
            original = subprocess.run
            def invoke(args, **kwargs):
                if args[:2] == ["openspec", "archive"]:
                    raise subprocess.CalledProcessError(1, args, stderr=b"private-fixture-marker")
                return original(args, **kwargs)
            with patch.object(MATRIX.subprocess, "run", side_effect=invoke):
                MATRIX.closed_case(delivery, case)

        report = self.failure(run)
        self.assertEqual(report["operation"], "native-archive")
        self.assertEqual(report["priorProgress"], "archive-escalation")
        self.assertEqual((report["phase"], report["state"], report["checkoutReleased"]),
                         ("Archive", "completed", False))
        self.assertEqual(report["category"], "command")

    def test_process_coverage_formats_project_only_operation_and_errno(self):
        for diagnostic in (
            "Linux process coverage incomplete: pid=123 operation=cwd code=EACCES private-fixture-marker",
            "Cannot scan for detached processes: EACCES: permission denied, readlink '/proc/123/cwd' private-fixture-marker",
        ):
            with self.subTest(diagnostic=diagnostic):
                def run(root, case, control, progress, cleanup):
                    progress.update(operation="close", priorProgress="archive-escalation", checkoutReleased=False)
                    raise RuntimeError(diagnostic)
                report = self.failure(run)
                self.assertEqual(report["category"], "process-scan-denied")
                self.assertEqual(report["processCoverage"], {"operation": "cwd", "code": "EACCES"})

    def test_unreadable_trace_keeps_named_wait_and_last_verified_execution(self):
        def run(root, case, control, progress, cleanup):
            delivery = self.delivery()
            delivery.root, delivery.progress = root, progress
            progress.update(phase="Verify", state="completed", checkoutReleased=False, trace="complete")
            with patch.object(MATRIX, "until", side_effect=lambda poll, **_: poll() or
                              self.raise_timeout()):
                delivery.event("waiting")
        report = self.failure(run, "archive-dispatch")
        self.assertEqual(report["operation"], "wait-waiting")
        self.assertEqual(report["category"], "timeout")
        self.assertEqual(report["trace"], "unavailable")
        self.assertEqual((report["phase"], report["state"]), ("Verify", "completed"))

    def test_failure_is_frozen_before_late_observations_and_teardown_error(self):
        def run(root, case, control, progress, cleanup):
            try:
                with MATRIX.capture_failure(progress):
                    progress.update(operation="advance", phase="Verify", state="completed",
                                    hardSettlement=True, checkoutReleased=False, trace="unavailable")
                    raise AssertionError("private-fixture-marker")
            finally:
                progress.update(operation="status", phase="Archive", checkoutReleased=True)
                (root / "events.jsonl").write_text('{"action":"native-invocation"}\n')
                (root / "boundary.jsonl").write_text('{"action":"spawn-request"')
                progress["afterFailure"] = MATRIX.passive_counts(root)
                cleanup.update(workersStopped=False)
                raise OSError("private-fixture-marker")
        report = self.failure(run, "archive-dispatch")
        self.assertEqual((report["operation"], report["phase"], report["category"]),
                         ("advance", "Verify", "settlement"))
        self.assertFalse(report["checkoutReleased"])
        self.assertEqual(report["trace"], "unavailable")
        self.assertEqual(report["afterFailure"], {"trace": "complete", "boundary": "unavailable", "nativeInvocations": 1})
        self.assertTrue(report["cleanupFailed"])

    def test_setup_command_failure_keeps_both_streams_private(self):
        def run(root, case, control, progress, cleanup):
            with patch.object(MATRIX.subprocess, "check_output",
                              side_effect=subprocess.CalledProcessError(
                                  1, ["node", "/private-fixture-marker"], output="private-fixture-marker",
                                  stderr="private-fixture-marker")) as command:
                try:
                    MATRIX.resolve_picker_route(root, "fixture", [], None, [])
                finally:
                    self.assertEqual(command.call_args.kwargs["stderr"], subprocess.PIPE)
        report = self.failure(run)
        self.assertEqual((report["operation"], report["category"]), ("setup", "command"))
        self.assertEqual(report["checkoutReleased"], "unavailable")

    def test_unrecognized_diagnostic_cannot_supply_process_context(self):
        self.assertEqual(MATRIX.linux_coverage("EACCES somewhere near /proc/123/cwd"), "unavailable")
        self.assertEqual(MATRIX.linux_coverage(
            "Linux process coverage incomplete: pid=123 operation=cwd code=EACCESprivate"), "unavailable")
        self.assertEqual(MATRIX.linux_coverage(
            'Linux process coverage incomplete: pid=123 operation=fd-link code=EBADF"'),
            {"operation": "fd-link", "code": "EBADF"})

    @staticmethod
    def raise_timeout():
        raise MATRIX.WaitTimeout("private-fixture-marker")

    def test_worker_teardown_waits_for_an_observed_process_to_exit(self):
        with patch("bb_test_instance.disposable_processes", side_effect=[[123], []]) as processes, \
                patch("bb_test_instance.time.sleep"):
            self.assertTrue(MATRIX.disposable_workers_stopped(Path("scratch")))
        self.assertEqual(processes.call_count, 2)

    def test_worker_teardown_fails_when_a_process_survives_the_deadline(self):
        with patch("bb_test_instance.disposable_processes", return_value=[123]), \
                patch("bb_test_instance.time.monotonic", side_effect=[0, 9]):
            self.assertFalse(MATRIX.disposable_workers_stopped(Path("scratch")))

    def test_signal_preserves_exit_status_and_removes_temporary_root(self):
        roots = []

        def run(root, *_):
            roots.append(root)
            raise SystemExit(143)

        with patch.object(MATRIX, "stop_on_signals"), patch.object(MATRIX, "run", run):
            with self.assertRaises(SystemExit) as result:
                MATRIX.main(["--case", "fresh"])
        self.assertEqual(result.exception.code, 143)
        self.assertEqual(len(roots), 1)
        self.assertFalse(roots[0].exists())
